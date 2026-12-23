'use client';

import { useEffect, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import ProtectedRoute from '@/components/ProtectedRoute';
import { ApiError, apiCallWithAuth } from '@/lib/api';
import {
  decodeAuthToken,
  getApplicationRoles,
  useAuthHydrate,
  useAuthStore,
} from '@/store/auth';

interface StudentProfile {
  userId: string;
  legalFirstName: string;
  legalLastName: string;
  dateOfBirth: string;
  phoneNumber: string | null;
  homeAddress: string | null;
  studentIdNumber?: string | null;
}

interface CreateProfileRequest {
  userId: string;
  legalFirstName: string;
  legalLastName: string;
  dateOfBirth: string;
  phoneNumber?: string;
  homeAddress?: string;
}

interface UpdateProfileRequest {
  phoneNumber?: string | null;
  homeAddress?: string;
}

type LoadState = 'loading' | 'ready' | 'missing' | 'error';

const cardStyle: CSSProperties = {
  background: '#fff',
  border: '1px solid #dee2e6',
  borderRadius: '8px',
  marginBottom: '1.5rem',
  padding: '1.5rem',
};

const fieldStyle: CSSProperties = {
  boxSizing: 'border-box',
  marginTop: '0.35rem',
  padding: '0.65rem',
  width: '100%',
};

const labelStyle: CSSProperties = {
  display: 'block',
  fontWeight: 600,
  marginBottom: '1rem',
};

function errorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) {
    return 'Your session has expired. Please sign in again.';
  }
  return error instanceof Error ? error.message : 'An unexpected error occurred.';
}

export default function StudentProfilePage() {
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const isHydrated = useAuthHydrate();
  const roles = token
    ? getApplicationRoles(decodeAuthToken(token))
    : (user?.roles ?? (user?.role ? [user.role] : []));
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [createForm, setCreateForm] = useState({
    legalFirstName: '',
    legalLastName: '',
    dateOfBirth: '',
    phoneNumber: '',
    homeAddress: '',
  });
  const [editForm, setEditForm] = useState({
    phoneNumber: '',
    homeAddress: '',
  });

  useEffect(() => {
    if (!isHydrated) return;

    const userId = user?.id;
    if (!userId) {
      setLoadState('error');
      setLoadError('Could not identify the signed-in user. Please sign in again.');
      return;
    }

    let active = true;
    setLoadState('loading');
    setLoadError(null);
    setProfile(null);

    apiCallWithAuth<StudentProfile>('/student-profile/me')
      .then((result) => {
        if (!active) return;
        if (result.userId !== userId) {
          throw new Error('The profile service returned a profile for a different user.');
        }
        setProfile(result);
        setEditForm({
          phoneNumber: result.phoneNumber ?? '',
          homeAddress: result.homeAddress ?? '',
        });
        setLoadState('ready');
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 404) {
          setProfile(null);
          setLoadState('missing');
          return;
        }
        setLoadError(errorMessage(error));
        setLoadState('error');
      });

    return () => {
      active = false;
    };
  }, [isHydrated, user?.id, reloadCount]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user?.id) {
      setCreateError('Could not identify the signed-in user. Please sign in again.');
      return;
    }

    setIsCreating(true);
    setCreateError(null);
    setNotice(null);

    const payload: CreateProfileRequest = {
      userId: user.id,
      legalFirstName: createForm.legalFirstName.trim(),
      legalLastName: createForm.legalLastName.trim(),
      dateOfBirth: createForm.dateOfBirth,
    };
    if (createForm.phoneNumber.trim()) {
      payload.phoneNumber = createForm.phoneNumber.trim();
    }
    if (createForm.homeAddress.trim()) {
      payload.homeAddress = createForm.homeAddress.trim();
    }

    try {
      const created = await apiCallWithAuth<StudentProfile>(
        '/student-profile',
        'POST',
        payload,
      );
      setProfile(created);
      setEditForm({
        phoneNumber: created.phoneNumber ?? '',
        homeAddress: created.homeAddress ?? '',
      });
      setLoadState('ready');
      setNotice('Your student profile was created.');
    } catch (error: unknown) {
      setCreateError(errorMessage(error));
    } finally {
      setIsCreating(false);
    }
  }

  function startEditing() {
    if (!profile) return;
    setEditForm({
      phoneNumber: profile.phoneNumber ?? '',
      homeAddress: profile.homeAddress ?? '',
    });
    setSaveError(null);
    setNotice(null);
    setIsEditing(true);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile) return;

    const updates: UpdateProfileRequest = {};
    const phoneNumber = editForm.phoneNumber.trim();
    const homeAddress = editForm.homeAddress.trim();

    if (phoneNumber !== (profile.phoneNumber ?? '')) {
      updates.phoneNumber = phoneNumber || null;
    }
    if (homeAddress !== (profile.homeAddress ?? '')) {
      updates.homeAddress = homeAddress;
    }
    if (Object.keys(updates).length === 0) {
      setIsEditing(false);
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    setNotice(null);
    try {
      const updated = await apiCallWithAuth<StudentProfile>(
        '/student-profile/me',
        'PATCH',
        updates,
      );
      setProfile(updated);
      setEditForm({
        phoneNumber: updated.phoneNumber ?? '',
        homeAddress: updated.homeAddress ?? '',
      });
      setIsEditing(false);
      setNotice('Your profile was updated.');
    } catch (error: unknown) {
      setSaveError(errorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }

  const containerStyle: CSSProperties = {
    margin: '0 auto',
    maxWidth: '900px',
    padding: '2rem',
  };

  return (
    <ProtectedRoute>
      <main style={containerStyle}>
        <h1>Student Profile</h1>

        {loadState === 'loading' && (
          <p role="status" aria-live="polite">Loading your profile...</p>
        )}

        {loadState === 'error' && (
          <section style={cardStyle} role="alert">
            <p>{loadError}</p>
            {loadError?.includes('session has expired') && (
              <a href="/login/">Sign in again</a>
            )}
            <button type="button" onClick={() => setReloadCount((count) => count + 1)}>
              Retry
            </button>
          </section>
        )}

        {loadState === 'missing' && (
          <section style={cardStyle}>
            <h2>Create your student profile</h2>
            <p>
              Enter your legal name and date of birth to create your profile.
              These fields are sensitive and cannot be changed through self-service.
            </p>
            {createError && <p role="alert">{createError}</p>}
            <form onSubmit={handleCreate}>
              <label htmlFor="legal-first-name" style={labelStyle}>
                Legal first name
                <input
                  id="legal-first-name"
                  autoComplete="given-name"
                  maxLength={100}
                  required
                  value={createForm.legalFirstName}
                  onChange={(event) => setCreateForm({ ...createForm, legalFirstName: event.target.value })}
                  style={fieldStyle}
                />
              </label>
              <label htmlFor="legal-last-name" style={labelStyle}>
                Legal last name
                <input
                  id="legal-last-name"
                  autoComplete="family-name"
                  maxLength={100}
                  required
                  value={createForm.legalLastName}
                  onChange={(event) => setCreateForm({ ...createForm, legalLastName: event.target.value })}
                  style={fieldStyle}
                />
              </label>
              <label htmlFor="date-of-birth" style={labelStyle}>
                Date of birth
                <input
                  id="date-of-birth"
                  type="date"
                  required
                  value={createForm.dateOfBirth}
                  onChange={(event) => setCreateForm({ ...createForm, dateOfBirth: event.target.value })}
                  style={fieldStyle}
                />
              </label>
              <label htmlFor="create-phone-number" style={labelStyle}>
                Phone number (optional)
                <input
                  id="create-phone-number"
                  type="tel"
                  autoComplete="tel"
                  value={createForm.phoneNumber}
                  onChange={(event) => setCreateForm({ ...createForm, phoneNumber: event.target.value })}
                  style={fieldStyle}
                />
              </label>
              <label htmlFor="create-home-address" style={labelStyle}>
                Home address (optional)
                <textarea
                  id="create-home-address"
                  autoComplete="street-address"
                  maxLength={255}
                  value={createForm.homeAddress}
                  onChange={(event) => setCreateForm({ ...createForm, homeAddress: event.target.value })}
                  style={{ ...fieldStyle, minHeight: '5rem' }}
                />
              </label>
              <button type="submit" disabled={isCreating}>
                {isCreating ? 'Creating profile...' : 'Create profile'}
              </button>
            </form>
          </section>
        )}

        {loadState === 'ready' && profile && (
          <>
            {notice && <p role="status" aria-live="polite">{notice}</p>}
            <section style={cardStyle}>
              <h2>Account information</h2>
              <dl>
                <dt>Full name</dt>
                <dd>{user?.name || 'Not provided'}</dd>
                <dt>Email</dt>
                <dd>{user?.email || 'Not provided'}</dd>
                <dt>User ID</dt>
                <dd>{profile.userId}</dd>
                <dt>Roles</dt>
                <dd>{roles.length > 0 ? roles.join(', ') : 'Not provided'}</dd>
              </dl>
            </section>

            <section style={cardStyle}>
              <div style={{ alignItems: 'center', display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                <h2>Personal information</h2>
                {!isEditing && (
                  <button type="button" onClick={startEditing}>Edit contact information</button>
                )}
              </div>

              {isEditing ? (
                <form onSubmit={handleSave}>
                  <p>
                    Legal name and date of birth require an administrator-assisted correction.
                  </p>
                  {saveError && <p role="alert">{saveError}</p>}
                  <label htmlFor="edit-phone-number" style={labelStyle}>
                    Phone number
                    <input
                      id="edit-phone-number"
                      type="tel"
                      autoComplete="tel"
                      value={editForm.phoneNumber}
                      onChange={(event) => setEditForm({ ...editForm, phoneNumber: event.target.value })}
                      style={fieldStyle}
                    />
                  </label>
                  <label htmlFor="edit-home-address" style={labelStyle}>
                    Home address
                    <textarea
                      id="edit-home-address"
                      autoComplete="street-address"
                      maxLength={255}
                      value={editForm.homeAddress}
                      onChange={(event) => setEditForm({ ...editForm, homeAddress: event.target.value })}
                      style={{ ...fieldStyle, minHeight: '5rem' }}
                    />
                  </label>
                  <button type="submit" disabled={isSaving}>
                    {isSaving ? 'Saving...' : 'Save changes'}
                  </button>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => {
                      setIsEditing(false);
                      setSaveError(null);
                    }}
                    style={{ marginLeft: '0.5rem' }}
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <dl>
                  <dt>Legal first name</dt>
                  <dd>{profile.legalFirstName}</dd>
                  <dt>Legal last name</dt>
                  <dd>{profile.legalLastName}</dd>
                  <dt>Date of birth</dt>
                  <dd>{profile.dateOfBirth}</dd>
                  <dt>Phone number</dt>
                  <dd>{profile.phoneNumber || 'Not provided'}</dd>
                  <dt>Home address</dt>
                  <dd>{profile.homeAddress || 'Not provided'}</dd>
                  {profile.studentIdNumber && (
                    <>
                      <dt>Student ID number</dt>
                      <dd>{profile.studentIdNumber}</dd>
                    </>
                  )}
                </dl>
              )}
            </section>
          </>
        )}
      </main>
    </ProtectedRoute>
  );
}
