'use client';

import { useAuthStore } from '@/store/auth';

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
  let token = useAuthStore.getState().token;
  
  // If token is null in store, try localStorage directly
  if (!token && typeof window !== 'undefined') {
    token = localStorage.getItem('auth_token');
  }
  
  return token;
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
  const token = getToken();
  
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
