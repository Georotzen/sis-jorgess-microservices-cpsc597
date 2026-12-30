import { describe, expect, it, jest } from '@jest/globals';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AuthenticatedUser } from '@sis/shared-dtos';
import type { Request, Response } from 'express';
import type { AddressInfo } from 'node:net';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';

describe('browser session endpoints', () => {
  const credentials = { email: 'student@example.test', password: 'Password123!' };
  const tokens = { accessToken: 'access', refreshToken: 'refresh', expiresIn: 60, tokenType: 'Bearer' as const };
  const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/identity/session' };

  function setup(cookie?: string, header = '1') {
    const service = {
      login: jest.fn(async () => tokens),
      refresh: jest.fn(async (_dto: { refreshToken: string }) => ({ ...tokens, refreshToken: 'rotated' })),
      logout: jest.fn(async (_dto: { refreshToken: string }, _userId: string) => undefined),
    };
    const request = {
      get: (name: string) => name === 'X-SIS-Session' ? header : undefined,
      headers: { cookie },
      user: { userId: 'user-1', username: 'student', email: 'student@example.test', roles: [] },
    } as unknown as Request & { user: AuthenticatedUser };
    const response = {
      set: jest.fn(),
      cookie: jest.fn(),
      clearCookie: jest.fn(),
    };
    return {
      service,
      request,
      response,
      controller: new AuthController(service as unknown as AuthService),
      res: response as unknown as Response,
    };
  }

  it('sets an HttpOnly cookie without returning the refresh token', async () => {
    const { controller, request, response, res } = setup();
    expect(await controller.sessionLogin(credentials, request, res)).toEqual({
      accessToken: 'access', expiresIn: 60, tokenType: 'Bearer',
    });
    expect(response.cookie).toHaveBeenCalledWith('sis_refresh', 'refresh', cookieOptions);
  });

  it('rotates the cookie during refresh and revokes it on logout', async () => {
    const { controller, service, request, response, res } = setup('other=x; sis_refresh=refresh');
    await controller.sessionRefresh(request, res);
    expect(service.refresh).toHaveBeenCalledWith({ refreshToken: 'refresh' });
    expect(response.cookie).toHaveBeenCalledWith('sis_refresh', 'rotated', cookieOptions);
    await controller.sessionLogout(request, res);
    expect(service.logout).toHaveBeenCalledWith({ refreshToken: 'refresh' }, 'user-1');
    expect(response.clearCookie).toHaveBeenCalledWith('sis_refresh', cookieOptions);
  });

  it('rejects missing CSRF headers and ambiguous cookies', async () => {
    const missingHeader = setup('sis_refresh=refresh', '');
    await expect(missingHeader.controller.sessionRefresh(missingHeader.request, missingHeader.res))
      .rejects.toBeInstanceOf(ForbiddenException);
    const duplicateCookie = setup('sis_refresh=a; sis_refresh=b');
    await expect(duplicateCookie.controller.sessionRefresh(duplicateCookie.request, duplicateCookie.res))
      .rejects.toBeInstanceOf(UnauthorizedException);
    expect(duplicateCookie.service.refresh).not.toHaveBeenCalled();
  });

  it('does not clear the cookie when revocation fails', async () => {
    const { controller, service, request, response, res } = setup('sis_refresh=refresh');
    service.logout.mockRejectedValueOnce(new Error('Keycloak unavailable'));
    await expect(controller.sessionLogout(request, res)).rejects.toThrow('Keycloak unavailable');
    expect(response.clearCookie).not.toHaveBeenCalled();
  });

  it('serves the browser session flow over HTTP', async () => {
    const { service } = setup();
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: service }],
    }).overrideGuard(JwtAuthGuard).useValue({
      canActivate: (context: { switchToHttp: () => { getRequest: () => { user: object } } }) => {
        context.switchToHttp().getRequest().user = { userId: 'user-1' };
        return true;
      },
    }).compile();
    const app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    try {
      const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/identity/session`;
      const login = await fetch(`${base}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sis-session': '1' },
        body: JSON.stringify(credentials),
      });
      expect(login.status).toBe(200);
      expect(login.headers.get('cache-control')).toBe('no-store');
      expect(await login.json()).not.toHaveProperty('refreshToken');
      const cookie = login.headers.get('set-cookie');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('SameSite=Strict');
      expect(cookie).toContain('Path=/identity/session');
      const refresh = await fetch(`${base}/refresh`, {
        method: 'POST',
        headers: { cookie: cookie!.split(';')[0], 'x-sis-session': '1' },
      });
      expect(refresh.status).toBe(200);
      expect(refresh.headers.get('set-cookie')).toContain('sis_refresh=rotated');
      const logout = await fetch(`${base}/logout`, {
        method: 'POST',
        headers: { cookie: 'sis_refresh=rotated', 'x-sis-session': '1' },
      });
      expect(logout.status).toBe(204);
      expect(logout.headers.get('set-cookie')).toContain('sis_refresh=;');
      expect(service.logout).toHaveBeenCalledWith({ refreshToken: 'rotated' }, 'user-1');
    } finally {
      await app.close();
    }
  });
});
