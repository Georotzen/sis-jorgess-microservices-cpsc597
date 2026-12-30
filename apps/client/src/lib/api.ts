'use client';

import { decodeAuthToken, getApplicationRoles, useAuthStore } from '@/store/auth';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? '';

async function throwApiError(response: Response): Promise<never> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const parsed = await response.json().catch(() => null);
    const message = parsed?.message ?? parsed?.error?.message ?? JSON.stringify(parsed) ?? response.statusText;
    throw new ApiError(response.status, message);
  }

  const text = await response.text().catch(() => '');
  throw new ApiError(response.status, text || `${response.status} ${response.statusText}`);
}

/**
 * Get the current token synchronously from the store.
 * Falls back to localStorage if store is not yet hydrated.
 */
export function getToken(): string | null {
  return typeof window !== 'undefined'
    ? localStorage.getItem('auth_token')
    : useAuthStore.getState().token;
}

interface BrowserSession {
  accessToken: string;
  expiresIn: number;
  tokenType: string;
}

async function withSessionLock<T>(callback: () => Promise<T>): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks) {
    throw new Error('This browser does not support safe session management.');
  }
  return navigator.locks.request('sis-browser-session', callback);
}

async function sessionRequest(path: string, body?: unknown, token?: string): Promise<BrowserSession | undefined> {
  const headers: Record<string, string> = { 'X-SIS-Session': '1' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${API_BASE}/identity/session/${path}`, {
    method: 'POST',
    credentials: 'include',
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) await throwApiError(response);
  if (response.status === 204) return undefined;
  const result: BrowserSession = await response.json();
  if (typeof result.accessToken !== 'string') {
    throw new Error('The identity service returned an invalid session response.');
  }
  return result;
}

function isExpiring(token: string): boolean {
  try {
    const exp = decodeAuthToken(token).exp;
    return typeof exp !== 'number' || exp * 1000 <= Date.now() + 30_000;
  } catch {
    return true;
  }
}

async function refreshLocked(): Promise<string> {
  const result = await sessionRequest('refresh');
  if (!result) throw new Error('The identity service returned an empty refresh response.');
  const claims = decodeAuthToken(result.accessToken);
  const store = useAuthStore.getState();
  const savedUser = localStorage.getItem('auth_user');
  const user = savedUser ? JSON.parse(savedUser) as typeof store.user : null;
  if (user && user.id !== claims.sub) {
    throw new Error('The browser session belongs to a different user. Sign in again.');
  }
  store.setToken(result.accessToken);
  if (user) {
    store.setUser({
      ...user,
      email: claims.email || user.email,
      name: claims.name || user.name,
      roles: getApplicationRoles(claims),
    });
  }
  return result.accessToken;
}

let refreshInFlight: Promise<string | null> | null = null;

async function getFreshToken(): Promise<string | null> {
  const token = getToken();
  if (!token || !isExpiring(token)) return token;
  if (!refreshInFlight) {
    refreshInFlight = withSessionLock(async () => {
      const current = getToken();
      if (!current) return null;
      if (!isExpiring(current)) return current;
      try {
        return await refreshLocked();
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          useAuthStore.getState().logout();
        }
        throw error;
      }
    }).finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

export async function loginBrowserSession(email: string, password: string): Promise<void> {
  if (typeof window === 'undefined' || !window.isSecureContext) {
    throw new Error('Sign in requires HTTPS (or a secure localhost context).');
  }
  await withSessionLock(async () => {
    const result = await sessionRequest('login', { email, password });
    if (!result) throw new Error('The identity service returned an empty login response.');
    const decoded = decodeAuthToken(result.accessToken);
    const store = useAuthStore.getState();
    store.setToken(result.accessToken);
    store.setUser({
      id: decoded.sub,
      email: decoded.email || email,
      name: decoded.name || email.split('@')[0],
      roles: getApplicationRoles(decoded),
    });
  });
}

export async function logoutBrowserSession(): Promise<void> {
  await withSessionLock(async () => {
    let token = getToken();
    if (!token) throw new Error('No active browser session was found.');
    if (isExpiring(token)) token = await refreshLocked();
    await sessionRequest('logout', undefined, token);
    useAuthStore.getState().logout();
  });
}

/**
 * Make an API call with automatic Authorization header if token is available.
 * Can be called from any client component.
 */
export async function apiCallWithAuth<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET',
  body?: unknown,
): Promise<T> {
  const url = `${API_BASE}${path}`;
  const headers: Record<string, string> = {};

  // Add Authorization header if token is available
  const token = await getFreshToken();
  
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const opts: RequestInit = {
    method,
    credentials: 'include',
    headers,
  };

  if (body !== undefined) {
    if (method === 'GET') {
      throw new Error('GET requests must not include a body');
    }

    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      opts.body = body as BodyInit;
    } else if (typeof Blob !== 'undefined' && body instanceof Blob) {
      opts.body = body as BodyInit;
    } else {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
  }

  const res = await fetch(url, opts);

  if (!res.ok) {
    await throwApiError(res);
  }

  if (res.status === 204) {
    return undefined as unknown as T;
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    return res.json();
  }

  const text = await res.text();
  return text as unknown as T;
}

/**
 * Hook to get the apiCall function with access to the auth store.
 */
export function useApiCall() {
  const token = useAuthStore((state) => state.token); // 'token' is assigned a value but never used. Consider removing it or using it in the function.

  async function apiCall<T>(
    path: string,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET',
    body?: unknown,
  ): Promise<T> {
    return apiCallWithAuth<T>(path, method, body);
  }

  return apiCall;
}

// Default export for backwards compatibility (login/register pages don't need auth)
async function apiCallDefault<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET',
  body?: unknown,
): Promise<T> {
  const url = `${API_BASE}${path}`;
  const headers: Record<string, string> = {};

  const opts: RequestInit = {
    method,
    credentials: 'include',
    headers,
  };

  if (body !== undefined) {
    if (method === 'GET') {
      throw new Error('GET requests must not include a body');
    }

    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      opts.body = body as BodyInit;
    } else if (typeof Blob !== 'undefined' && body instanceof Blob) {
      opts.body = body as BodyInit;
    } else {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
  }

  const res = await fetch(url, opts);

  if (!res.ok) {
    await throwApiError(res);
  }

  if (res.status === 204) {
    return undefined as unknown as T;
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    return res.json();
  }

  const text = await res.text();
  return text as unknown as T;
}

export default apiCallDefault;
