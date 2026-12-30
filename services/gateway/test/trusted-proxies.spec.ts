import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { describe, expect, it } from '@jest/globals';
import type { NextFunction, Request, Response } from 'express';
import type { AddressInfo } from 'node:net';
import { configureTrustedProxies } from '../src/trusted-proxies';

@Controller('probe')
class ProbeController {
  @Get()
  get() {
    return { ok: true };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 2 }])],
  controllers: [ProbeController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
class TestModule {}

describe('trusted proxy throttling', () => {
  it('uses separate client buckets only for the trusted proxy', async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
    const app = module.createNestApplication<NestExpressApplication>();
    configureTrustedProxies(app, '172.26.74.2');
    app.use((req: Request, _res: Response, next: NextFunction) => {
      Object.defineProperty(req.socket, 'remoteAddress', {
        configurable: true,
        value: req.header('x-test-peer'),
      });
      next();
    });
    await app.listen(0, '127.0.0.1');

    try {
      const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/probe`;
      async function request(peer: string, forwarded: string) {
        const response = await fetch(url, {
          headers: { 'x-test-peer': peer, 'x-forwarded-for': forwarded },
          signal: AbortSignal.timeout(10_000),
        });
        await response.arrayBuffer();
        return response.status;
      }

      const proxy = '172.26.74.2';
      expect(await request(proxy, '192.0.2.1, 198.51.100.10')).toBe(200);
      expect(await request(proxy, '192.0.2.2, 198.51.100.10')).toBe(200);
      expect(await request(proxy, '192.0.2.3, 198.51.100.10')).toBe(429);
      expect(await request(proxy, '192.0.2.1, 198.51.100.11')).toBe(200);
      expect(await request(proxy, '192.0.2.2, 198.51.100.11')).toBe(200);
      expect(await request(proxy, '192.0.2.3, 198.51.100.11')).toBe(429);

      const untrustedPeer = '172.20.0.8';
      expect(await request(untrustedPeer, '198.51.100.20')).toBe(200);
      expect(await request(untrustedPeer, '198.51.100.21')).toBe(200);
      expect(await request(untrustedPeer, '198.51.100.22')).toBe(429);
    } finally {
      await app.close();
    }
  });

  it('disables trust by default and rejects broad or malformed configuration', async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
    const app = module.createNestApplication<NestExpressApplication>();
    try {
      configureTrustedProxies(app, '');
      expect(app.getHttpAdapter().getInstance().get('trust proxy')).toBe(false);
      for (const value of ['true', '*', '0.0.0.0/0', 'nginx', '172.26.74.2,']) {
        expect(() => configureTrustedProxies(app, value)).toThrow('GATEWAY_TRUSTED_PROXY_IPS');
      }
    } finally {
      await app.close();
    }
  });
});
