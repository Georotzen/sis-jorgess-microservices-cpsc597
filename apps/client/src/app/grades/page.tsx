'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useAuthStore, useAuthHydrate } from '@/store/auth';
import ProtectedRoute from '@/components/ProtectedRoute';
import { apiCallWithAuth } from '@/lib/api';

const LETTER_GRADES = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F', 'I', 'W'] as const;
type LetterGrade = (typeof LETTER_GRADES)[number];
const GRADEABLE_ENROLLMENT_STATUSES = new Set(['enrolled', 'completed', 'dropped']);

interface Grade {
  studentId: string;
  courseSectionId: string;
  letterGrade: string;
  updatedAt: string;
}

interface GradeHistoryEntry {
  id: string;
  previousGrade: string | null;
  newGrade: string;
  changedByUserId: string;
  comment: string | null;
  changedAt: string;
}

interface CourseSection {
  id: string;
  courseCode: string;
  title: string;
  termId: string;
  instructorUserId: string;
  credits: number | null;
}

interface AcademicSummary {
  gpa: number | null;
  gpaStatus: 'calculated' | 'not_available' | 'incomplete';
  gpaCredits: number | null;
  gpaCourseCount: number;
  earnedCredits: number | null;
  earnedCourseCount: number;
  earnedCreditsIncomplete: boolean;
  inProgressCredits: number | null;
  inProgressCourseCount: number;
  inProgressCreditsIncomplete: boolean;
  missingGpaCreditCourseCodes: string[];
  missingEarnedCreditCourseCodes: string[];
  missingInProgressCreditCourseCodes: string[];
  missingCourseSectionIds: string[];
}

interface Enrollment {
  id: string;
  studentId: string;
  courseSectionId: string;
  status: string;
  updatedAt: string;
}

export default function GradesPage() {
  const user = useAuthStore((state) => state.user);
  const isHydrated = useAuthHydrate();
  const isStaff = user?.roles?.some((role) => role === 'faculty' || role === 'administrator') ?? false;
  const isAdministrator = user?.roles?.includes('administrator') ?? false;
  const isStudent = user?.roles?.includes('student') ?? false;
  const [grades, setGrades] = useState<Grade[]>([]);
  const [sections, setSections] = useState<CourseSection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [selectedSectionId, setSelectedSectionId] = useState('');
  const [roster, setRoster] = useState<Enrollment[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [selectedGrade, setSelectedGrade] = useState<LetterGrade>('A');
  const [comment, setComment] = useState('');
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [entryNotice, setEntryNotice] = useState<string | null>(null);
  const [isSubmittingGrade, setIsSubmittingGrade] = useState(false);
  const [gradeHistory, setGradeHistory] = useState<GradeHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyReloadCount, setHistoryReloadCount] = useState(0);
  const [academicSummary, setAcademicSummary] = useState<AcademicSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryReloadCount, setSummaryReloadCount] = useState(0);

  useEffect(() => {
    if (!isHydrated || !user) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      apiCallWithAuth<Grade[]>('/grades/me'),
      apiCallWithAuth<CourseSection[]>('/enrollment/sections'),
    ])
      .then(([gradeRows, sectionRows]) => {
        if (!Array.isArray(gradeRows) || !Array.isArray(sectionRows)) {
          throw new Error('Grades service returned an unexpected response.');
        }
        if (!cancelled) {
          setGrades(gradeRows);
          setSections(sectionRows);
          if (isStaff) {
            const availableSections = isAdministrator
              ? sectionRows
              : sectionRows.filter((section) => section.instructorUserId === user.id);
            setSelectedSectionId((current) =>
              availableSections.some((section) => section.id === current)
                ? current
                : availableSections[0]?.id ?? '',
            );
          }
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load grades.');
          setGrades([]);
          setSections([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, isHydrated, reloadCount, isStaff, isAdministrator]);

  useEffect(() => {
    if (!isHydrated || !user || !isStudent) {
      setAcademicSummary(null);
      setSummaryLoading(false);
      setSummaryError(null);
      return;
    }

    let cancelled = false;
    setSummaryLoading(true);
    setSummaryError(null);
    apiCallWithAuth<AcademicSummary>('/grades/me/summary')
      .then((summary) => {
        if (!cancelled) setAcademicSummary(summary);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSummaryError(err instanceof Error ? err.message : 'Failed to load academic summary.');
          setAcademicSummary(null);
        }
      })
      .finally(() => {
        if (!cancelled) setSummaryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, isHydrated, isStudent, summaryReloadCount]);

  useEffect(() => {
    if (!isHydrated || !isStaff || !selectedSectionId) {
      setRoster([]);
      setSelectedStudentId('');
      setRosterLoading(false);
      return;
    }

    let cancelled = false;
    setRoster([]);
    setSelectedStudentId('');
    setRosterLoading(true);
    setRosterError(null);

    apiCallWithAuth<Enrollment[]>(`/enrollment/sections/${selectedSectionId}/roster`)
      .then((rows) => {
        if (!Array.isArray(rows)) {
          throw new Error('Enrollment service returned an unexpected roster response.');
        }

        const latestByStudent = new Map<string, Enrollment>();
        for (const enrollment of rows) {
          const current = latestByStudent.get(enrollment.studentId);
          if (!current || Date.parse(enrollment.updatedAt) > Date.parse(current.updatedAt)) {
            latestByStudent.set(enrollment.studentId, enrollment);
          }
        }

        const eligibleStudents = [...latestByStudent.values()].filter((enrollment) =>
          GRADEABLE_ENROLLMENT_STATUSES.has(enrollment.status),
        );
        if (!cancelled) {
          setRoster(eligibleStudents);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setRosterError(err instanceof Error ? err.message : 'Failed to load section roster.');
        }
      })
      .finally(() => {
        if (!cancelled) setRosterLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isHydrated, isStaff, selectedSectionId]);

  useEffect(() => {
    if (!isHydrated || !isStaff || !selectedSectionId || !selectedStudentId) {
      setGradeHistory([]);
      setHistoryLoading(false);
      setHistoryError(null);
      return;
    }

    let cancelled = false;
    setGradeHistory([]);
    setHistoryLoading(true);
    setHistoryError(null);

    apiCallWithAuth<GradeHistoryEntry[]>(
      `/grades/${encodeURIComponent(selectedStudentId)}/${encodeURIComponent(selectedSectionId)}/history`,
    )
      .then((rows) => {
        if (!Array.isArray(rows)) {
          throw new Error('Grades service returned an unexpected history response.');
        }
        if (!cancelled) setGradeHistory(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setHistoryError(err instanceof Error ? err.message : 'Failed to load grade history.');
          setGradeHistory([]);
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    isHydrated,
    isStaff,
    selectedSectionId,
    selectedStudentId,
    historyReloadCount,
  ]);

  const sectionsById = new Map(sections.map((section) => [section.id, section]));
  const staffSections = sections.filter(
    (section) => isAdministrator || section.instructorUserId === user?.id,
  );

  async function submitGrade(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEntryError(null);
    setEntryNotice(null);

    if (!selectedSectionId || !selectedStudentId) {
      setEntryError('Select a course section and student before recording a grade.');
      return;
    }

    setIsSubmittingGrade(true);
    try {
      const result = await apiCallWithAuth<{ newGrade: LetterGrade }>('/grades', 'POST', {
        studentId: selectedStudentId,
        courseSectionId: selectedSectionId,
        letterGrade: selectedGrade,
        comment: comment.trim() || undefined,
      });
      setEntryNotice(`Recorded ${result.newGrade} for student ${selectedStudentId}.`);
      setComment('');
      setHistoryReloadCount((count) => count + 1);
    } catch (err: unknown) {
      setEntryError(err instanceof Error ? err.message : 'Failed to record grade.');
    } finally {
      setIsSubmittingGrade(false);
    }
  }

  return (
    <ProtectedRoute>
      <div style={{ padding: '2rem', maxWidth: '1200px', margin: '0 auto' }}>
        <h1>Grades</h1>

        {loading && (
          <div style={{ padding: '2rem', background: '#f8f9fa', borderRadius: '8px', textAlign: 'center' }}>
            <p>Loading grades...</p>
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

        {isStaff && !loading && !error && (
          <section
            style={{
              background: '#fff',
              border: '1px solid #dee2e6',
              borderRadius: '8px',
              padding: '1.5rem',
              marginBottom: '2rem',
            }}
          >
            <h2 style={{ marginTop: 0 }}>Enter a grade</h2>
            <p>Select a section and a currently enrolled, completed, or dropped student. Grade corrections are recorded as new history entries.</p>

            {staffSections.length === 0 ? (
              <p>No course sections are assigned to your account.</p>
            ) : (
              <form onSubmit={submitGrade}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
                  <label>
                    Course section
                    <select
                      value={selectedSectionId}
                      onChange={(event) => {
                        setSelectedSectionId(event.target.value);
                        setEntryError(null);
                        setEntryNotice(null);
                      }}
                      required
                      style={{ display: 'block', width: '100%', padding: '0.6rem', marginTop: '0.35rem' }}
                    >
                      <option value="">Select a section</option>
                      {staffSections.map((section) => (
                        <option key={section.id} value={section.id}>
                          {section.courseCode} — {section.title} ({section.termId})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Student
                    <select
                      value={selectedStudentId}
                      onChange={(event) => {
                        setSelectedStudentId(event.target.value);
                        setEntryError(null);
                        setEntryNotice(null);
                      }}
                      disabled={rosterLoading || roster.length === 0}
                      required
                      style={{ display: 'block', width: '100%', padding: '0.6rem', marginTop: '0.35rem' }}
                    >
                      <option value="">{rosterLoading ? 'Loading roster...' : 'Select a student'}</option>
                      {roster.map((enrollment) => (
                        <option key={enrollment.studentId} value={enrollment.studentId}>
                          {enrollment.studentId} ({enrollment.status})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Letter grade
                    <select
                      value={selectedGrade}
                      onChange={(event) => {
                        const grade = LETTER_GRADES.find((value) => value === event.target.value);
                        if (grade) setSelectedGrade(grade);
                      }}
                      style={{ display: 'block', width: '100%', padding: '0.6rem', marginTop: '0.35rem' }}
                    >
                      {LETTER_GRADES.map((grade) => (
                        <option key={grade} value={grade}>{grade}</option>
                      ))}
                    </select>
                  </label>
                </div>

                {rosterError && <p role="alert" style={{ color: '#b42318' }}>{rosterError}</p>}
                {!rosterLoading && !rosterError && selectedSectionId && roster.length === 0 && (
                  <p>No enrolled, completed, or dropped students are available for this section.</p>
                )}

                <label style={{ display: 'block', marginTop: '1rem' }}>
                  Instructor comment (staff-only, optional)
                  <textarea
                    value={comment}
                    onChange={(event) => setComment(event.target.value)}
                    maxLength={500}
                    rows={3}
                    style={{ display: 'block', width: '100%', padding: '0.6rem', marginTop: '0.35rem' }}
                  />
                </label>

                {entryError && <p role="alert" style={{ color: '#b42318' }}>{entryError}</p>}
                {entryNotice && <p role="status" style={{ color: '#087f5b' }}>{entryNotice}</p>}
                <button
                  type="submit"
                  disabled={isSubmittingGrade || rosterLoading || !selectedSectionId || !selectedStudentId}
                  style={{ marginTop: '1rem', padding: '0.65rem 1rem' }}
                >
                  {isSubmittingGrade ? 'Recording grade...' : 'Record grade'}
                </button>
              </form>
            )}

            <div style={{ marginTop: '2rem', borderTop: '1px solid #dee2e6', paddingTop: '1.5rem' }}>
              <h3 style={{ marginTop: 0 }}>Grade history</h3>
              {!selectedStudentId && <p>Select a student to view grade history.</p>}
              {historyLoading && <p>Loading grade history...</p>}
              {historyError && <p role="alert" style={{ color: '#b42318' }}>{historyError}</p>}
              {!historyLoading && !historyError && selectedStudentId && gradeHistory.length === 0 && (
                <p>No grade history for this student in this section.</p>
              )}
              {!historyLoading && !historyError && gradeHistory.length > 0 && (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: '#f8f9fa', borderBottom: '2px solid #dee2e6' }}>
                        <th style={{ padding: '0.75rem', textAlign: 'left' }}>Changed</th>
                        <th style={{ padding: '0.75rem', textAlign: 'left' }}>Grade change</th>
                        <th style={{ padding: '0.75rem', textAlign: 'left' }}>Changed by</th>
                        <th style={{ padding: '0.75rem', textAlign: 'left' }}>Staff comment</th>
                      </tr>
                    </thead>
                    <tbody>
                      {gradeHistory.map((entry) => (
                        <tr key={entry.id} style={{ borderBottom: '1px solid #dee2e6' }}>
                          <td style={{ padding: '0.75rem' }}>
                            {new Date(entry.changedAt).toLocaleString()}
                          </td>
                          <td style={{ padding: '0.75rem', fontWeight: 'bold' }}>
                            {entry.previousGrade
                              ? `${entry.previousGrade} -> ${entry.newGrade}`
                              : `Initial grade: ${entry.newGrade}`}
                          </td>
                          <td style={{ padding: '0.75rem' }}>{entry.changedByUserId}</td>
                          <td style={{ padding: '0.75rem' }}>{entry.comment || 'None'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}

        {isStudent && !loading && !error && (
          <section
            aria-labelledby="academic-summary-heading"
            style={{
              background: '#fff',
              border: '1px solid #dee2e6',
              borderRadius: '8px',
              padding: '1.5rem',
              marginBottom: '2rem',
            }}
          >
            <h2 id="academic-summary-heading" style={{ marginTop: 0 }}>Academic summary</h2>
            {summaryLoading && <p>Loading academic summary...</p>}
            {summaryError && (
              <div role="alert">
                <p>{summaryError}</p>
                <button type="button" onClick={() => setSummaryReloadCount((count) => count + 1)}>
                  Retry
                </button>
              </div>
            )}
            {!summaryLoading && !summaryError && academicSummary && (
              <>
                <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '1rem' }}>
                  <div>
                    <dt>Credit-weighted GPA</dt>
                    <dd>
                      {academicSummary.gpaStatus === 'calculated'
                        ? academicSummary.gpa?.toFixed(2)
                        : academicSummary.gpaStatus === 'incomplete'
                          ? 'Incomplete'
                          : 'Not available'}
                    </dd>
                    <small>
                      {academicSummary.gpaCredits ?? '—'} GPA credits across {academicSummary.gpaCourseCount} {academicSummary.gpaStatus === 'incomplete' ? 'known courses' : 'courses'}
                    </small>
                  </div>
                  <div>
                    <dt>Earned credits</dt>
                    <dd>{academicSummary.earnedCredits ?? 'Incomplete'}</dd>
                    <small>{academicSummary.earnedCourseCount} {academicSummary.earnedCreditsIncomplete ? 'known courses' : 'courses'} with passing grades</small>
                  </div>
                  <div>
                    <dt>In-progress credits</dt>
                    <dd>{academicSummary.inProgressCredits ?? 'Incomplete'}</dd>
                    <small>{academicSummary.inProgressCourseCount} {academicSummary.inProgressCreditsIncomplete ? 'known currently enrolled courses' : 'currently enrolled courses'}</small>
                  </div>
                </dl>
                {academicSummary.missingGpaCreditCourseCodes.length > 0 && (
                  <p role="status">
                    GPA is incomplete because credits are not set for: {academicSummary.missingGpaCreditCourseCodes.join(', ')}.
                  </p>
                )}
                {academicSummary.missingEarnedCreditCourseCodes.length > 0 && (
                  <p role="status">
                    Earned credits are incomplete because credits are not set for: {academicSummary.missingEarnedCreditCourseCodes.join(', ')}.
                  </p>
                )}
                {academicSummary.missingInProgressCreditCourseCodes.length > 0 && (
                  <p role="status">
                    In-progress credits are incomplete because credits are not set for: {academicSummary.missingInProgressCreditCourseCodes.join(', ')}.
                  </p>
                )}
                {academicSummary.missingCourseSectionIds.length > 0 && (
                  <p role="status">
                    Some grades or enrollments could not be matched to course sections ({academicSummary.missingCourseSectionIds.join(', ')}); ask an administrator to review these records.
                  </p>
                )}
                <p style={{ color: '#666' }}>
                  GPA uses the latest attempt per course code; W and I are excluded without falling back to an older repeat. Progress totals are not a graduation-completion percentage.
                </p>
              </>
            )}
          </section>
        )}

        {isStudent && !loading && grades.length > 0 && (
          <>
            <h2>My grades</h2>
            <div style={{
              background: '#fff',
              border: '1px solid #dee2e6',
              borderRadius: '8px',
              overflow: 'hidden',
            }}>
              <table style={{
                width: '100%',
                borderCollapse: 'collapse',
              }}>
                <thead>
                  <tr style={{ background: '#f8f9fa', borderBottom: '2px solid #dee2e6' }}>
                    <th style={{ padding: '1rem', textAlign: 'left', fontWeight: 'bold' }}>Course Code</th>
                    <th style={{ padding: '1rem', textAlign: 'left', fontWeight: 'bold' }}>Course Name</th>
                    <th style={{ padding: '1rem', textAlign: 'center', fontWeight: 'bold' }}>Grade</th>
                    <th style={{ padding: '1rem', textAlign: 'center', fontWeight: 'bold' }}>Term</th>
                    <th style={{ padding: '1rem', textAlign: 'center', fontWeight: 'bold' }}>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {grades.map((grade) => {
                    const section = sectionsById.get(grade.courseSectionId);

                    return (
                      <tr key={grade.courseSectionId} style={{ borderBottom: '1px solid #dee2e6' }}>
                        <td style={{ padding: '1rem' }}>{section?.courseCode ?? grade.courseSectionId}</td>
                        <td style={{ padding: '1rem' }}>{section?.title ?? 'Section details unavailable'}</td>
                        <td style={{ padding: '1rem', textAlign: 'center', fontWeight: 'bold' }}>
                          <span style={{
                            background: '#e7f3ff',
                            color: '#0056b3',
                            padding: '0.5rem 0.75rem',
                            borderRadius: '4px',
                            fontFamily: 'monospace',
                          }}>
                            {grade.letterGrade}
                          </span>
                        </td>
                        <td style={{ padding: '1rem', textAlign: 'center', fontSize: '0.9rem', color: '#666' }}>
                          {section?.termId ?? 'N/A'}
                        </td>
                        <td style={{ padding: '1rem', textAlign: 'center', fontSize: '0.9rem', color: '#666' }}>
                          {new Date(grade.updatedAt).toLocaleDateString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {isStudent && !loading && grades.length === 0 && !error && (
          <div style={{
            padding: '2rem',
            background: '#f8f9fa',
            borderRadius: '8px',
            textAlign: 'center',
            border: '1px solid #dee2e6',
          }}>
            <p style={{ color: '#666' }}>No grades available yet. Check back after your courses are graded.</p>
          </div>
        )}
      </div>
    </ProtectedRoute>
  );
}
