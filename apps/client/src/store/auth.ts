'use client';

import { create } from 'zustand';
import { useEffect, useState } from 'react';

const APPLICATION_ROLES = ['student', 'faculty', 'administrator'] as const;

export type ApplicationRole = (typeof APPLICATION_ROLES)[number];

export interface AuthTokenClaims {
  sub: string;
  exp?: number;
  email?: string;
  name?: string;
  realm_access?: {
    roles?: unknown;
  };
}

interface User {
  id: string;
  email: string;
  name: string;
  roles?: ApplicationRole[];
  role?: string;
}

export function decodeAuthToken(token: string): AuthTokenClaims {
  const payloadSegment = token.split('.')[1];
  if (!payloadSegment) {
    throw new Error('Access token is missing its payload.');
  }

  const base64 = payloadSegment.replace(/-/g, '+').replace(/_/g, '/');
  const paddedBase64 = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const payload = JSON.parse(atob(paddedBase64)) as Partial<AuthTokenClaims>;

  if (typeof payload.sub !== 'string') {
    throw new Error('Access token is missing its subject claim.');
  }

  return payload as AuthTokenClaims;
}

export function getApplicationRoles(claims: AuthTokenClaims): ApplicationRole[] {
  const roles = claims.realm_access?.roles;
  if (!Array.isArray(roles)) return [];

  return roles.filter(
    (role): role is ApplicationRole =>
      typeof role === 'string' && APPLICATION_ROLES.some((applicationRole) => applicationRole === role),
  );
}

interface AuthStore {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  error: string | null;
  isHydrated: boolean;
  setUser: (user: User | null) => void;
  setToken: (token: string | null) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  logout: () => void;
  hydrate: () => void;
}

export const useAuthStore = create<AuthStore>((set) => ({
  user: null,
  token: null,
  isLoading: false,
  error: null,
  isHydrated: false,
  setUser: (user) => {
    set({ user });
    if (user) {
      localStorage.setItem('auth_user', JSON.stringify(user));
    } else {
      localStorage.removeItem('auth_user');
    }
  },
  setToken: (token) => {
    set({ token });
    if (token) {
      localStorage.setItem('auth_token', token);
    } else {
      localStorage.removeItem('auth_token');
    }
  },
  setLoading: (loading) => set({ isLoading: loading }),
  setError: (error) => set({ error }),
  logout: () => {
    set({ user: null, token: null, error: null });
    localStorage.removeItem('auth_user');
    localStorage.removeItem('auth_token');
  },
  hydrate: () => {
    if (typeof window !== 'undefined') {
      const user = localStorage.getItem('auth_user');
      const token = localStorage.getItem('auth_token');
      set({
        user: user ? JSON.parse(user) : null,
        token,
        isHydrated: true,
      });
    }
  },
}));

// Hook to hydrate store on app load
export function useAuthHydrate() {
  const isHydratedInStore = useAuthStore((state) => state.isHydrated);
  const hydrate = useAuthStore((state) => state.hydrate);
  const [isClient, setIsClient] = useState(false);

  useEffect(() => {
    hydrate();
    setIsClient(true);
    const handleStorage = (event: StorageEvent) => {
      if (event.key === 'auth_user' || event.key === 'auth_token' || event.key === null) {
        hydrate();
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [hydrate]);

  // Return true only when both client-side AND store is hydrated
  return isClient && isHydratedInStore;
}
