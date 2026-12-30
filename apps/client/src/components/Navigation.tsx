'use client';

import { useRouter } from 'next/navigation';
import { useAuthHydrate, useAuthStore } from '@/store/auth';
import { logoutBrowserSession } from '@/lib/api';
import { useState } from 'react';

export default function Navigation() {
  const router = useRouter();
  const isHydrated = useAuthHydrate();
  const user = useAuthStore((state) => state.user);
  const clearLocalSession = useAuthStore((state) => state.logout);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await logoutBrowserSession();
      router.push('/login/');
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : 'Logout failed');
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <nav style={{
      background: '#333',
      padding: '1rem 2rem',
      color: 'white',
    }}>
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        maxWidth: '1200px',
        margin: '0 auto',
      }}>
        <div style={{ fontSize: '1.25rem', fontWeight: 'bold' }}>
          SIS Portal
        </div>
        
        {isHydrated && user && (
          <div style={{ display: 'flex', gap: '2rem' }}>
            <button onClick={() => router.push('/dashboard/')} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer' }}>Dashboard</button>
            <button onClick={() => router.push('/student-profile/')} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer' }}>Student Profile</button>
            <button onClick={() => router.push('/enrollment/')} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer' }}>Enrollment</button>
            <button onClick={() => router.push('/grades/')} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer' }}>Grades</button>
          </div>
        )}

        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
          {isHydrated && user ? (
            <>
              <span>{user.email}</span>
              {logoutError && (
                <span role="alert">
                  Server logout failed: {logoutError}. The server session may still be active.{' '}
                  <button onClick={() => { clearLocalSession(); router.push('/login/'); }}>
                    Clear local session only
                  </button>
                </span>
              )}
              <button
                onClick={handleLogout}
                disabled={loggingOut}
                style={{
                  padding: '0.5rem 1rem',
                  background: '#dc3545',
                  color: 'white',
                  border: 'none',
                  borderRadius: '4px',
                  cursor: 'pointer',
                }}
              >
                {loggingOut ? 'Logging out...' : 'Logout'}
              </button>
            </>
          ) : isHydrated ? (
            <>
              <button onClick={() => router.push('/login/')} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer' }}>
                Login
              </button>
              <button onClick={() => router.push('/register/')} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer' }}>
                Register
              </button>
            </>
          ) : null}
        </div>
      </div>
    </nav>
  );
}
