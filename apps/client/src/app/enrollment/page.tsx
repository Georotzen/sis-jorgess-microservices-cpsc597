'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  decodeAuthToken,
  getApplicationRoles,
  useAuthHydrate,
  useAuthStore,
} from '@/store/auth';
import ProtectedRoute from '@/components/ProtectedRoute';
import { apiCallWithAuth } from '@/lib/api';

interface Enrollment {
  id: string;
  courseSectionId: string;
  termId: string;
  status: string;
  createdAt: string;
}

interface CourseSection {
  id: string;
  courseCode: string;
  title: string;
  termId: string;
  capacity: number;
  enrolledCount: number;
  credits: number | null;
}

interface CreateCourseSectionRequest {
  courseCode: string;
  title: string;
  termId: string;
  instructorUserId: string;
  capacity: number;
  credits: number;
}

export default function EnrollmentPage() {
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const isHydrated = useAuthHydrate();
  const roles = token
    ? getApplicationRoles(decodeAuthToken(token))
    : (user?.roles ?? (user?.role ? [user.role] : []));
  const canManageSections = roles.some(
    (role) => role === 'faculty' || role === 'administrator',
  );
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [sections, setSections] = useState<CourseSection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [enrollError, setEnrollError] = useState<string | null>(null);
  const [enrollNotice, setEnrollNotice] = useState<string | null>(null);
  const [enrollingSectionId, setEnrollingSectionId] = useState<string | null>(null);
  const [droppingEnrollmentId, setDroppingEnrollmentId] = useState<string | null>(null);
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [sectionNotice, setSectionNotice] = useState<string | null>(null);
  const [isCreatingSection, setIsCreatingSection] = useState(false);
  const [creditSectionId, setCreditSectionId] = useState('');
  const [creditValue, setCreditValue] = useState('');
  const [creditError, setCreditError] = useState<string | null>(null);
  const [creditNotice, setCreditNotice] = useState<string | null>(null);
  const [isUpdatingCredits, setIsUpdatingCredits] = useState(false);
  const [sectionForm, setSectionForm] = useState({
    courseCode: '',
    title: '',
    termId: '',
    instructorUserId: '',
    capacity: '30',
    credits: '',
  });
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    if (!isHydrated || !user) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      apiCallWithAuth<Enrollment[]>('/enrollment/me'),
      apiCallWithAuth<CourseSection[]>('/enrollment/sections'),
    ])
      .then(([enrollmentRows, sectionRows]) => {
        if (!Array.isArray(enrollmentRows) || !Array.isArray(sectionRows)) {
          throw new Error('Enrollment service returned an unexpected response.');
        }
        if (!cancelled) {
          setEnrollments(enrollmentRows);
          setSections(sectionRows);
          setCreditSectionId((current) =>
            sectionRows.some((section) => section.id === current)
              ? current
              : sectionRows[0]?.id ?? '',
          );
          setCreditValue((current) =>
            current || sectionRows[0]?.credits?.toString() || '',
          );
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load enrollments.');
          setEnrollments([]);
          setSections([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, isHydrated, reloadCount]);

  async function enrollInSection(section: CourseSection) {
    if (!user?.id) {
      setEnrollError('Could not identify the signed-in user. Please sign in again.');
      return;
    }

    setEnrollingSectionId(section.id);
    setEnrollError(null);
    setEnrollNotice(null);

    try {
      const created = await apiCallWithAuth<Enrollment>('/enrollment', 'POST', {
        studentId: user.id,
        courseSectionId: section.id,
        termId: section.termId,
      });
      setEnrollments((current) => [...current, created]);
      if (created.status === 'enrolled') {
        setSections((current) =>
          current.map((item) =>
            item.id === section.id
              ? { ...item, enrolledCount: item.enrolledCount + 1 }
              : item,
          ),
        );
      }
      setEnrollNotice(
        created.status === 'waitlisted'
          ? `Added to the waitlist for ${section.courseCode}.`
          : `Enrolled in ${section.courseCode}.`,
      );
    } catch (err: unknown) {
      setEnrollError(err instanceof Error ? err.message : 'Failed to enroll in course.');
    } finally {
      setEnrollingSectionId(null);
    }
  }

  async function dropEnrollment(enrollment: Enrollment) {
    setDroppingEnrollmentId(enrollment.id);
    setEnrollError(null);
    setEnrollNotice(null);

    try {
      const updated = await apiCallWithAuth<Enrollment>(
        `/enrollment/${enrollment.id}/status`,
        'PATCH',
        { status: 'dropped' },
      );
      setEnrollments((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      if (enrollment.status === 'enrolled') {
        setSections((current) =>
          current.map((section) =>
            section.id === enrollment.courseSectionId
              ? { ...section, enrolledCount: Math.max(0, section.enrolledCount - 1) }
              : section,
          ),
        );
      }
      setEnrollNotice('Enrollment dropped.');
    } catch (err: unknown) {
      setEnrollError(err instanceof Error ? err.message : 'Failed to drop enrollment.');
    } finally {
      setDroppingEnrollmentId(null);
    }
  }

  async function createCourseSection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user?.id) {
      setSectionError('Could not identify the signed-in user. Please sign in again.');
      return;
    }

    const capacity = Number(sectionForm.capacity);
    if (!Number.isInteger(capacity) || capacity < 1) {
      setSectionError('Capacity must be a whole number greater than zero.');
      return;
    }
    const credits = Number(sectionForm.credits);
    if (
      !Number.isFinite(credits) ||
      credits < 0.01 ||
      credits > 30 ||
      Math.abs(credits * 100 - Math.round(credits * 100)) > 1e-8
    ) {
      setSectionError('Credits must be between 0.01 and 30, with at most two decimal places.');
      return;
    }

    setIsCreatingSection(true);
    setSectionError(null);
    setSectionNotice(null);
    const payload: CreateCourseSectionRequest = {
      courseCode: sectionForm.courseCode.trim(),
      title: sectionForm.title.trim(),
      termId: sectionForm.termId.trim(),
      instructorUserId: sectionForm.instructorUserId.trim() || user.id,
      capacity,
      credits,
    };

    try {
      const created = await apiCallWithAuth<CourseSection>(
        '/enrollment/sections',
        'POST',
        payload,
      );
      setSections((current) => [...current, created]);
      setSectionForm({
        courseCode: '',
        title: '',
        termId: '',
        instructorUserId: '',
        capacity: '30',
        credits: '',
      });
      setSectionNotice(`Created course section ${created.courseCode}.`);
    } catch (err: unknown) {
      setSectionError(err instanceof Error ? err.message : 'Failed to create course section.');
    } finally {
      setIsCreatingSection(false);
    }
  }

  async function updateCourseCredits(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const credits = Number(creditValue);
    if (
      !creditSectionId ||
      !Number.isFinite(credits) ||
      credits < 0.01 ||
      credits > 30 ||
      Math.abs(credits * 100 - Math.round(credits * 100)) > 1e-8
    ) {
      setCreditError('Select a section and enter credits from 0.01 to 30 with at most two decimal places.');
      return;
    }

    setIsUpdatingCredits(true);
    setCreditError(null);
    setCreditNotice(null);
    try {
      const updated = await apiCallWithAuth<CourseSection>(
        `/enrollment/sections/${encodeURIComponent(creditSectionId)}/credits`,
        'PATCH',
        { credits },
      );
      setSections((current) =>
        current.map((section) => section.id === updated.id ? updated : section),
      );
      setCreditValue(updated.credits?.toString() ?? '');
      setCreditNotice(`Updated credits for ${updated.courseCode}.`);
    } catch (err: unknown) {
      setCreditError(err instanceof Error ? err.message : 'Failed to update course credits.');
    } finally {
      setIsUpdatingCredits(false);
    }
  }

  const sectionsById = new Map(sections.map((section) => [section.id, section]));

  return (
    <ProtectedRoute>
      <div style={{ padding: '2rem', maxWidth: '1200px', margin: '0 auto' }}>
        <h1>Enrollment</h1>

        {loading && (
          <div style={{ padding: '2rem', background: '#f8f9fa', borderRadius: '8px', textAlign: 'center' }}>
            <p>Loading enrollments...</p>
          </div>
        )}

        {!loading && error && (
          <div
            role="alert"
            style={{
              padding: '1.5rem',
              background: '#fff3cd',
              border: '1px solid #ffc107',
              borderRadius: '8px',
              marginBottom: '2rem',
            }}
          >
            <p style={{ marginTop: 0 }}>{error}</p>
            <button type="button" onClick={() => setReloadCount((count) => count + 1)}>
              Retry
            </button>
          </div>
        )}

        {!loading && !error && (
          <>
            {canManageSections && (
              <section style={{ background: '#fff', border: '1px solid #dee2e6', borderRadius: '8px', marginBottom: '2rem', padding: '1.5rem' }}>
                <h2>Create course section</h2>
                {sectionError && <p role="alert">{sectionError}</p>}
                {sectionNotice && <p role="status" aria-live="polite">{sectionNotice}</p>}
                <form onSubmit={createCourseSection}>
                  <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
                    <label>
                      Course code
                      <input
                        required
                        value={sectionForm.courseCode}
                        onChange={(event) => setSectionForm({ ...sectionForm, courseCode: event.target.value })}
                      />
                    </label>
                    <label>
                      Course name
                      <input
                        required
                        value={sectionForm.title}
                        onChange={(event) => setSectionForm({ ...sectionForm, title: event.target.value })}
                      />
                    </label>
                    <label>
                      Term ID
                      <input
                        required
                        value={sectionForm.termId}
                        onChange={(event) => setSectionForm({ ...sectionForm, termId: event.target.value })}
                      />
                    </label>
                    <label>
                      Instructor user ID (optional; defaults to you)
                      <input
                        value={sectionForm.instructorUserId}
                        onChange={(event) => setSectionForm({ ...sectionForm, instructorUserId: event.target.value })}
                      />
                    </label>
                    <label>
                      Capacity
                      <input
                        type="number"
                        min="1"
                        step="1"
                        required
                        value={sectionForm.capacity}
                        onChange={(event) => setSectionForm({ ...sectionForm, capacity: event.target.value })}
                      />
                    </label>
                    <label>
                      Credits
                      <input
                        type="number"
                        min="0.01"
                        max="30"
                        step="0.01"
                        required
                        value={sectionForm.credits}
                        onChange={(event) => setSectionForm({ ...sectionForm, credits: event.target.value })}
                      />
                    </label>
                  </div>
                  <button type="submit" disabled={isCreatingSection}>
                    {isCreatingSection ? 'Creating section...' : 'Create section'}
                  </button>
                </form>
                <h3>Update credits for an existing section</h3>
                {creditError && <p role="alert">{creditError}</p>}
                {creditNotice && <p role="status" aria-live="polite">{creditNotice}</p>}
                <form onSubmit={updateCourseCredits}>
                  <label>
                    Course section
                    <select
                      required
                      value={creditSectionId}
                      onChange={(event) => {
                        const selected = sections.find((section) => section.id === event.target.value);
                        setCreditSectionId(event.target.value);
                        setCreditValue(selected?.credits?.toString() ?? '');
                      }}
                    >
                      <option value="" disabled>Select a section</option>
                      {sections.map((section) => (
                        <option key={section.id} value={section.id}>
                          {section.courseCode} — {section.termId}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Credits
                    <input
                      type="number"
                      min="0.01"
                      max="30"
                      step="0.01"
                      required
                      value={creditValue}
                      onChange={(event) => setCreditValue(event.target.value)}
                    />
                  </label>
                  <button type="submit" disabled={isUpdatingCredits || sections.length === 0}>
                    {isUpdatingCredits ? 'Updating credits...' : 'Update credits'}
                  </button>
                </form>
              </section>
            )}

          <section style={{ background: '#fff', border: '1px solid #dee2e6', borderRadius: '8px', marginBottom: '2rem', padding: '1.5rem' }}>
            <h2>Available course sections</h2>
            {enrollError && <p role="alert">{enrollError}</p>}
            {enrollNotice && <p role="status" aria-live="polite">{enrollNotice}</p>}
            {sections.length === 0 ? (
              <p>No course sections are currently available.</p>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#f8f9fa', borderBottom: '2px solid #dee2e6' }}>
                    <th style={{ padding: '1rem', textAlign: 'left' }}>Course Code</th>
                    <th style={{ padding: '1rem', textAlign: 'left' }}>Course Name</th>
                    <th style={{ padding: '1rem', textAlign: 'left' }}>Credits</th>
                    <th style={{ padding: '1rem', textAlign: 'left' }}>Term</th>
                    <th style={{ padding: '1rem', textAlign: 'left' }}>Availability</th>
                    <th style={{ padding: '1rem', textAlign: 'left' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sections.map((section) => {
                    const activeEnrollment = enrollments.find(
                      (enrollment) =>
                        enrollment.courseSectionId === section.id &&
                        ['pending', 'enrolled', 'waitlisted'].includes(enrollment.status),
                    );
                    const isFull = section.enrolledCount >= section.capacity;
                    const isEnrolling = enrollingSectionId === section.id;

                    return (
                      <tr key={section.id} style={{ borderBottom: '1px solid #dee2e6' }}>
                        <td style={{ padding: '1rem' }}>{section.courseCode}</td>
                        <td style={{ padding: '1rem' }}>{section.title}</td>
                        <td style={{ padding: '1rem' }}>
                          {section.credits === null || section.credits === undefined
                            ? 'Not set'
                            : section.credits}
                        </td>
                        <td style={{ padding: '1rem' }}>{section.termId}</td>
                        <td style={{ padding: '1rem' }}>
                          {isFull
                            ? 'Full - waitlist available'
                            : `${section.capacity - section.enrolledCount} seats available`}
                        </td>
                        <td style={{ padding: '1rem' }}>
                          <button
                            type="button"
                            disabled={isEnrolling || Boolean(activeEnrollment)}
                            onClick={() => void enrollInSection(section)}
                          >
                            {isEnrolling
                              ? 'Enrolling...'
                              : activeEnrollment?.status === 'waitlisted'
                                ? 'Waitlisted'
                                : activeEnrollment?.status === 'pending'
                                  ? 'Pending'
                                  : activeEnrollment
                                    ? 'Enrolled'
                                    : isFull
                                      ? 'Join waitlist'
                                      : 'Enroll'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
          </>
        )}

        {!loading && !error && enrollments.length > 0 && (
          <div style={{ background: '#fff', border: '1px solid #dee2e6', borderRadius: '8px', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: '#f8f9fa', borderBottom: '2px solid #dee2e6' }}>
                  <th style={{ padding: '1rem', textAlign: 'left', fontWeight: 'bold' }}>Course Code</th>
                  <th style={{ padding: '1rem', textAlign: 'left', fontWeight: 'bold' }}>Course Name</th>
                  <th style={{ padding: '1rem', textAlign: 'left', fontWeight: 'bold' }}>Status</th>
                  <th style={{ padding: '1rem', textAlign: 'left', fontWeight: 'bold' }}>Enrolled Date</th>
                  <th style={{ padding: '1rem', textAlign: 'left', fontWeight: 'bold' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {enrollments.map((enrollment) => {
                  const section = sectionsById.get(enrollment.courseSectionId);
                  const isEnrolled = enrollment.status === 'enrolled';

                  return (
                    <tr key={enrollment.id} style={{ borderBottom: '1px solid #dee2e6' }}>
                      <td style={{ padding: '1rem' }}>{section?.courseCode ?? enrollment.courseSectionId}</td>
                      <td style={{ padding: '1rem' }}>{section?.title ?? 'Section details unavailable'}</td>
                      <td style={{ padding: '1rem' }}>
                        <span
                          style={{
                            background: isEnrolled ? '#d4edda' : '#e2e3e5',
                            color: isEnrolled ? '#155724' : '#383d41',
                            padding: '0.25rem 0.75rem',
                            borderRadius: '4px',
                            textTransform: 'capitalize',
                          }}
                        >
                          {enrollment.status}
                        </span>
                      </td>
                      <td style={{ padding: '1rem', fontSize: '0.9rem', color: '#666' }}>
                        {new Date(enrollment.createdAt).toLocaleDateString()}
                      </td>
                      <td style={{ padding: '1rem' }}>
                        {['pending', 'enrolled', 'waitlisted'].includes(enrollment.status) && (
                          <button
                            type="button"
                            disabled={droppingEnrollmentId === enrollment.id}
                            onClick={() => void dropEnrollment(enrollment)}
                          >
                            {droppingEnrollmentId === enrollment.id ? 'Dropping...' : 'Drop'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!loading && enrollments.length === 0 && !error && (
          <div
            style={{
              padding: '2rem',
              background: '#f8f9fa',
              borderRadius: '8px',
              textAlign: 'center',
              border: '1px solid #dee2e6',
            }}
          >
            <p style={{ color: '#666' }}>No enrollments found. You are not currently enrolled in any courses.</p>
          </div>
        )}
      </div>
    </ProtectedRoute>
  );
}
