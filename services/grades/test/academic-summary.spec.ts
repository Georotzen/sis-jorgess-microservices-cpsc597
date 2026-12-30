import { describe, expect, it } from '@jest/globals';
import {
  AcademicSummaryEnrollment,
  AcademicSummaryGrade,
  AcademicSummarySection,
  calculateStudentAcademicSummary,
} from '../src/grades/academic-summary';

function enrollment(
  id: string,
  courseSectionId: string,
  status: string,
  createdAt: string,
): AcademicSummaryEnrollment {
  return { id, courseSectionId, status, createdAt };
}

function grade(
  courseSectionId: string,
  letterGrade: string,
  updatedAt = '2025-01-20T00:00:00.000Z',
): AcademicSummaryGrade {
  return { courseSectionId, letterGrade, updatedAt };
}

function section(
  id: string,
  courseCode: string,
  credits: number | null,
): AcademicSummarySection {
  return { id, courseCode, credits };
}

describe('calculateStudentAcademicSummary', () => {
  it('calculates credit-weighted GPA using the latest attempt per course code', () => {
    const summary = calculateStudentAcademicSummary(
      [grade('section-a', 'A-'), grade('section-b', 'B+')],
      [
        enrollment('enrollment-a', 'section-a', 'completed', '2024-08-20T00:00:00.000Z'),
        enrollment('enrollment-b', 'section-b', 'completed', '2024-08-20T00:00:00.000Z'),
      ],
      [section('section-a', 'BIO101', 3), section('section-b', 'CHEM101', 4)],
    );

    expect(summary.gpa).toBe(3.47);
    expect(summary.gpaCredits).toBe(7);
    expect(summary.gpaCourseCount).toBe(2);
    expect(summary.earnedCredits).toBe(7);
  });

  it('uses the latest repeated attempt for GPA and keeps previously earned credits', () => {
    const summary = calculateStudentAcademicSummary(
      [grade('old-attempt', 'A'), grade('new-attempt', 'F')],
      [
        enrollment('old-enrollment', 'old-attempt', 'completed', '2024-01-10T00:00:00.000Z'),
        enrollment('new-enrollment', 'new-attempt', 'completed', '2025-01-10T00:00:00.000Z'),
      ],
      [section('old-attempt', 'MATH101', 3), section('new-attempt', 'MATH101', 3)],
    );

    expect(summary.gpa).toBe(0);
    expect(summary.gpaCourseCount).toBe(1);
    expect(summary.earnedCredits).toBe(3);
    expect(summary.earnedCourseCount).toBe(1);
  });

  it('excludes a latest W from GPA without falling back to an older grade', () => {
    const summary = calculateStudentAcademicSummary(
      [grade('old-attempt', 'A'), grade('latest-attempt', 'W')],
      [
        enrollment('old-enrollment', 'old-attempt', 'completed', '2024-01-10T00:00:00.000Z'),
        enrollment('latest-enrollment', 'latest-attempt', 'dropped', '2025-01-10T00:00:00.000Z'),
      ],
      [section('old-attempt', 'HIST101', 3), section('latest-attempt', 'HIST101', 3)],
    );

    expect(summary.gpa).toBeNull();
    expect(summary.gpaStatus).toBe('not_available');
    expect(summary.gpaCourseCount).toBe(0);
    expect(summary.earnedCredits).toBe(3);
  });

  it('excludes I grades from GPA', () => {
    const summary = calculateStudentAcademicSummary(
      [grade('section-i', 'I')],
      [enrollment('enrollment-i', 'section-i', 'completed', '2025-01-10T00:00:00.000Z')],
      [section('section-i', 'ART101', 3)],
    );

    expect(summary.gpa).toBeNull();
    expect(summary.gpaStatus).toBe('not_available');
    expect(summary.earnedCredits).toBe(0);
  });

  it('marks GPA and credit totals incomplete when relevant course units are missing', () => {
    const summary = calculateStudentAcademicSummary(
      [grade('graded-section', 'B')],
      [
        enrollment('graded-enrollment', 'graded-section', 'completed', '2024-08-20T00:00:00.000Z'),
        enrollment('active-enrollment', 'active-section', 'enrolled', '2025-01-10T00:00:00.000Z'),
      ],
      [
        section('graded-section', 'ENG101', null),
        section('active-section', 'ENG102', null),
      ],
    );

    expect(summary.gpaStatus).toBe('incomplete');
    expect(summary.gpa).toBeNull();
    expect(summary.earnedCredits).toBeNull();
    expect(summary.inProgressCredits).toBeNull();
    expect(summary.missingGpaCreditCourseCodes).toEqual(['ENG101']);
    expect(summary.missingEarnedCreditCourseCodes).toEqual(['ENG101']);
    expect(summary.missingInProgressCreditCourseCodes).toEqual(['ENG102']);
  });

  it('marks earned credits incomplete when a passing grade has no matching section', () => {
    const summary = calculateStudentAcademicSummary(
      [grade('known', 'B'), grade('missing', 'A')],
      [
        enrollment('known-enrollment', 'known', 'completed', '2024-08-20T00:00:00.000Z'),
        enrollment('missing-enrollment', 'missing', 'completed', '2024-08-20T00:00:00.000Z'),
      ],
      [section('known', 'ENG101', 3)],
    );

    expect(summary.gpaStatus).toBe('incomplete');
    expect(summary.earnedCredits).toBeNull();
    expect(summary.earnedCreditsIncomplete).toBe(true);
    expect(summary.earnedCourseCount).toBe(1);
    expect(summary.inProgressCredits).toBe(0);
    expect(summary.inProgressCreditsIncomplete).toBe(false);
    expect(summary.missingCourseSectionIds).toEqual(['missing']);
  });

  it('does not report zero earned credits for an unmatched passing grade', () => {
    const summary = calculateStudentAcademicSummary([grade('missing', 'A')], [], []);

    expect(summary.earnedCredits).toBeNull();
    expect(summary.earnedCreditsIncomplete).toBe(true);
    expect(summary.missingCourseSectionIds).toEqual(['missing']);
  });

  it.each(['F', 'W', 'I'])(
    'preserves earned credits when a missing section has non-passing grade %s',
    (letterGrade) => {
      const summary = calculateStudentAcademicSummary(
        [grade('known', 'A'), grade('missing', letterGrade)],
        [],
        [section('known', 'ENG101', 3)],
      );

      expect(summary.gpaStatus).toBe('incomplete');
      expect(summary.earnedCredits).toBe(3);
      expect(summary.earnedCreditsIncomplete).toBe(false);
      expect(summary.missingCourseSectionIds).toEqual(['missing']);
    },
  );

  it.each([undefined, 'I'])(
    'marks in-progress credits incomplete for a missing enrolled section with grade %s',
    (letterGrade) => {
      const summary = calculateStudentAcademicSummary(
        letterGrade ? [grade('missing', letterGrade)] : [],
        [enrollment('active', 'missing', 'enrolled', '2025-01-10T00:00:00.000Z')],
        [],
      );

      expect(summary.inProgressCredits).toBeNull();
      expect(summary.inProgressCreditsIncomplete).toBe(true);
      expect(summary.earnedCredits).toBe(0);
      expect(summary.missingCourseSectionIds).toEqual(['missing']);
    },
  );

  it.each([
    ['2025-02-10T00:00:00.000Z', true],
    ['2024-12-10T00:00:00.000Z', false],
  ])(
    'accounts for a missing dropped section dated %s when selecting in-progress courses',
    (missingDate, incomplete) => {
      const summary = calculateStudentAcademicSummary(
        [],
        [
          enrollment('active', 'known', 'enrolled', '2025-01-10T00:00:00.000Z'),
          enrollment('dropped', 'missing', 'dropped', missingDate),
        ],
        [section('known', 'CS101', 3)],
      );

      expect(summary.inProgressCredits).toBe(incomplete ? null : 3);
      expect(summary.inProgressCreditsIncomplete).toBe(incomplete);
      expect(summary.gpaStatus).toBe('not_available');
      expect(summary.earnedCredits).toBe(0);
      expect(summary.missingCourseSectionIds).toEqual(['missing']);
    },
  );

  it('counts only the latest actively enrolled course as in progress', () => {
    const summary = calculateStudentAcademicSummary(
      [],
      [
        enrollment('current', 'current-section', 'enrolled', '2025-01-10T00:00:00.000Z'),
        enrollment('waitlist', 'waitlist-section', 'waitlisted', '2025-01-10T00:00:00.000Z'),
      ],
      [
        section('current-section', 'CS101', 3),
        section('waitlist-section', 'CS102', 4),
      ],
    );

    expect(summary.inProgressCredits).toBe(3);
    expect(summary.inProgressCourseCount).toBe(1);
    expect(summary.inProgressCreditsIncomplete).toBe(false);
  });
});
