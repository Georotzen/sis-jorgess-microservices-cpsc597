import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { apiCallWithAuth, loginBrowserSession, logoutBrowserSession } from '../src/lib/api';
import { useAuthStore } from '../src/store/auth';

const jwt = (exp: number) => `header.${Buffer.from(JSON.stringify({ sub: 'user-1', exp })).toString('base64url')}.signature`;
const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('browser sessions', () => {
  const values = new Map<string, string>();
  const fetchMock = jest.spyOn(globalThis, 'fetch');

  beforeEach(() => {
    values.clear();
    fetchMock.mockReset();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { isSecureContext: true } });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { locks: { request: (_name: string, callback: () => Promise<unknown>) => callback() } },
    });
    useAuthStore.getState().logout();
  });

  it('logs in without persisting a refresh token in JavaScript', async () => {
    const token = jwt(Math.floor(Date.now() / 1000) + 3600);
    fetchMock.mockResolvedValueOnce(json({ accessToken: token, expiresIn: 3600, tokenType: 'Bearer' }));
    await loginBrowserSession('student@example.test', 'Password123!');
    expect(values.get('auth_token')).toBe(token);
    expect([...values.keys()]).toEqual(['auth_token', 'auth_user']);
    expect(fetchMock.mock.calls[0][0]).toBe('/identity/session/login');
    expect(fetchMock.mock.calls[0][1]?.credentials).toBe('include');
  });

  it('coalesces expired-token refreshes and sends the new token', async () => {
    const token = jwt(Math.floor(Date.now() / 1000) + 3600);
    useAuthStore.getState().setToken(jwt(1));
    fetchMock.mockResolvedValueOnce(json({ accessToken: token, expiresIn: 3600, tokenType: 'Bearer' }));
    fetchMock.mockImplementation(async () => json([]));
    await Promise.all([apiCallWithAuth('/grades/me'), apiCallWithAuth('/enrollment/me')]);
    expect(fetchMock.mock.calls.filter(([url]) => url === '/identity/session/refresh')).toHaveLength(1);
    expect(values.get('auth_token')).toBe(token);
    for (const [, options] of fetchMock.mock.calls.slice(1)) {
      expect((options?.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
    }
  });

  it('keeps the local session when server logout fails', async () => {
    const token = jwt(Math.floor(Date.now() / 1000) + 3600);
    useAuthStore.getState().setToken(token);
    fetchMock.mockResolvedValueOnce(json({ message: 'Unavailable' }, 503));
    await expect(logoutBrowserSession()).rejects.toThrow('Unavailable');
    expect(values.get('auth_token')).toBe(token);
  });

  it('clears local state only after server logout succeeds', async () => {
    const token = jwt(Math.floor(Date.now() / 1000) + 3600);
    useAuthStore.getState().setToken(token);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await logoutBrowserSession();
    expect(fetchMock.mock.calls[0][0]).toBe('/identity/session/logout');
    expect((fetchMock.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
    expect(values.has('auth_token')).toBe(false);
  });

  it('does not make the API request when refresh is rejected', async () => {
    useAuthStore.getState().setToken(jwt(1));
    fetchMock.mockResolvedValueOnce(json({ message: 'Session expired' }, 401));
    await expect(apiCallWithAuth('/grades/me')).rejects.toThrow('Session expired');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(values.has('auth_token')).toBe(false);
  });
});
