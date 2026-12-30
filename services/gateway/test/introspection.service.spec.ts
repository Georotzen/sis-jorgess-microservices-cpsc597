import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import axios, { AxiosHeaders } from 'axios';
import { IntrospectionService } from '../src/auth/introspection.service';

const start = 1_800_000_000_000;
const originalTtl = process.env.INTROSPECTION_CACHE_TTL_MS;

function response(data: object) {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config: { headers: new AxiosHeaders() },
  };
}

describe('IntrospectionService cache expiry', () => {
  beforeEach(() => {
    process.env.INTROSPECTION_CACHE_TTL_MS = '10000';
    jest.useFakeTimers().setSystemTime(start);
  });

  afterEach(() => {
    if (originalTtl === undefined) {
      delete process.env.INTROSPECTION_CACHE_TTL_MS;
    } else {
      process.env.INTROSPECTION_CACHE_TTL_MS = originalTtl;
    }
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('uses the cache before token expiry and re-introspects at expiry', async () => {
    const post = jest.spyOn(axios, 'post')
      .mockResolvedValueOnce(response({ active: true, sub: 'student', exp: start / 1000 + 2 }))
      .mockResolvedValueOnce(response({ active: false }));
    const service = new IntrospectionService();

    await expect(service.introspect('token')).resolves.toMatchObject({ userId: 'student' });
    jest.setSystemTime(start + 1999);
    await expect(service.introspect('token')).resolves.toMatchObject({ userId: 'student' });
    expect(post).toHaveBeenCalledTimes(1);
    jest.setSystemTime(start + 2000);
    await expect(service.introspect('token')).resolves.toBeNull();
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('still expires the cache at its configured TTL when the token lasts longer', async () => {
    const post = jest.spyOn(axios, 'post')
      .mockResolvedValueOnce(response({ active: true, sub: 'student', exp: start / 1000 + 60 }))
      .mockResolvedValueOnce(response({ active: false }));
    const service = new IntrospectionService();

    await expect(service.introspect('token')).resolves.toMatchObject({ userId: 'student' });
    jest.setSystemTime(start + 9999);
    await expect(service.introspect('token')).resolves.toMatchObject({ userId: 'student' });
    expect(post).toHaveBeenCalledTimes(1);
    jest.setSystemTime(start + 10000);
    await expect(service.introspect('token')).resolves.toBeNull();
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('does not cache active responses without an expiry', async () => {
    const post = jest.spyOn(axios, 'post')
      .mockResolvedValue(response({ active: true, sub: 'student' }));
    const service = new IntrospectionService();

    await expect(service.introspect('token')).resolves.toMatchObject({ userId: 'student' });
    await expect(service.introspect('token')).resolves.toMatchObject({ userId: 'student' });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('does not cache when caching is disabled', async () => {
    process.env.INTROSPECTION_CACHE_TTL_MS = '0';
    const post = jest.spyOn(axios, 'post')
      .mockResolvedValue(response({ active: true, sub: 'student', exp: start / 1000 + 60 }));
    const service = new IntrospectionService();

    await expect(service.introspect('token')).resolves.toMatchObject({ userId: 'student' });
    await expect(service.introspect('token')).resolves.toMatchObject({ userId: 'student' });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it.each([start / 1000 - 1, start / 1000, 'invalid', null])(
    'rejects an active response with expired or invalid exp %s',
    async (exp) => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const post = jest.spyOn(axios, 'post')
        .mockResolvedValue(response({ active: true, sub: 'student', exp }));
      const service = new IntrospectionService();

      await expect(service.introspect('token')).resolves.toBeNull();
      await expect(service.introspect('token')).resolves.toBeNull();
      expect(post).toHaveBeenCalledTimes(2);
    },
  );
});
