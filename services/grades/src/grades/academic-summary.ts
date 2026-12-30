export interface AcademicSummaryGrade {
  courseSectionId: string;
  letterGrade: string;
  updatedAt: string;
}

export interface AcademicSummaryEnrollment {
  id: string;
  courseSectionId: string;
  status: string;
  createdAt: string;
}

export interface AcademicSummarySection {
  id: string;
  courseCode: string;
  credits: number | null;
}

export interface StudentAcademicSummary {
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

const GRADE_POINTS: Record<string, number> = {
  A: 4,
  'A-': 3.7,
  'B+': 3.3,
  B: 3,
  'B-': 2.7,
  'C+': 2.3,
  C: 2,
  'C-': 1.7,
  D: 1,
  F: 0,
};

const PASSING_GRADES = new Set(['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D']);

interface CourseAttempt {
  grade: AcademicSummaryGrade;
  section: AcademicSummarySection;
  attemptedAt: number;
}

function latestByDate<T extends { id: string; createdAt: string }>(
  current: T | undefined,
  candidate: T,
): T {
  if (!current) return candidate;
  const currentTime = Date.parse(current.createdAt);
  const candidateTime = Date.parse(candidate.createdAt);
  return candidateTime > currentTime ||
    (candidateTime === currentTime && candidate.id.localeCompare(current.id) > 0)
    ? candidate
    : current;
}

function isLaterAttempt(candidate: CourseAttempt, current: CourseAttempt): boolean {
  return candidate.attemptedAt > current.attemptedAt ||
    (candidate.attemptedAt === current.attemptedAt &&
      candidate.section.id.localeCompare(current.section.id) > 0);
}

function creditsFor(
  courseCodes: string[],
  sectionsByCourseCode: Map<string, AcademicSummarySection>,
): { total: number; missing: string[] } {
  let total = 0;
  const missing: string[] = [];
  for (const courseCode of courseCodes) {
    const credits = sectionsByCourseCode.get(courseCode)?.credits;
    if (credits === null || credits === undefined) {
      missing.push(courseCode);
    } else {
      total += credits;
    }
  }
  return { total: Math.round(total * 100) / 100, missing };
}

export function calculateStudentAcademicSummary(
  grades: AcademicSummaryGrade[],
  enrollments: AcademicSummaryEnrollment[],
  sections: AcademicSummarySection[],
): StudentAcademicSummary {
  const sectionsById = new Map(sections.map((section) => [section.id, section]));
  const latestEnrollmentBySection = new Map<string, AcademicSummaryEnrollment>();
  for (const enrollment of enrollments) {
    latestEnrollmentBySection.set(
      enrollment.courseSectionId,
      latestByDate(latestEnrollmentBySection.get(enrollment.courseSectionId), enrollment),
    );
  }

  const latestGradeBySection = new Map<string, AcademicSummaryGrade>();
  for (const grade of grades) {
    const current = latestGradeBySection.get(grade.courseSectionId);
    if (!current || Date.parse(grade.updatedAt) > Date.parse(current.updatedAt)) {
      latestGradeBySection.set(grade.courseSectionId, grade);
    }
  }

  const latestAttemptByCourse = new Map<string, CourseAttempt>();
  const latestPassingAttemptByCourse = new Map<string, CourseAttempt>();
  const missingCourseSectionIds = new Set<string>();
  let missingGradedSection = false;
  let missingPassingSection = false;

  for (const grade of latestGradeBySection.values()) {
    const section = sectionsById.get(grade.courseSectionId);
    if (!section) {
      missingCourseSectionIds.add(grade.courseSectionId);
      missingGradedSection = true;
      if (PASSING_GRADES.has(grade.letterGrade)) missingPassingSection = true;
      continue;
    }
    const enrollment = latestEnrollmentBySection.get(section.id);
    const attemptedAt = enrollment
      ? Date.parse(enrollment.createdAt)
      : Date.parse(grade.updatedAt);
    const attempt = { grade, section, attemptedAt };
    const courseCode = section.courseCode.trim().toUpperCase();
    const currentAttempt = latestAttemptByCourse.get(courseCode);
    if (!currentAttempt || isLaterAttempt(attempt, currentAttempt)) {
      latestAttemptByCourse.set(courseCode, attempt);
    }
    if (PASSING_GRADES.has(grade.letterGrade)) {
      const currentPassingAttempt = latestPassingAttemptByCourse.get(courseCode);
      if (!currentPassingAttempt || isLaterAttempt(attempt, currentPassingAttempt)) {
        latestPassingAttemptByCourse.set(courseCode, attempt);
      }
    }
  }

  const gpaAttempts = [...latestAttemptByCourse.entries()]
    .filter(([, attempt]) => GRADE_POINTS[attempt.grade.letterGrade] !== undefined);
  const gpaCourseCodes = gpaAttempts.map(([courseCode]) => courseCode);
  const gpaUnits = creditsFor(
    gpaCourseCodes,
    new Map(gpaAttempts.map(([courseCode, attempt]) => [courseCode, attempt.section])),
  );
  const missingGpaCreditCourseCodes = gpaUnits.missing;
  const weightedPoints = gpaAttempts.reduce((sum, [, attempt]) => {
    const credits = attempt.section.credits;
    return credits == null ? sum : sum + GRADE_POINTS[attempt.grade.letterGrade] * credits;
  }, 0);
  const gpaIncomplete = missingGpaCreditCourseCodes.length > 0 ||
    missingGradedSection;
  const gpa = gpaIncomplete || gpaUnits.total === 0
    ? null
    : Math.round((weightedPoints / gpaUnits.total) * 100) / 100;

  const earnedCourseCodes = [...latestPassingAttemptByCourse.keys()];
  const earnedUnits = creditsFor(
    earnedCourseCodes,
    new Map(
      [...latestPassingAttemptByCourse].map(([courseCode, attempt]) => [
        courseCode,
        attempt.section,
      ]),
    ),
  );

  const latestEnrollmentByCourse = new Map<string, AcademicSummaryEnrollment>();
  const missingSectionEnrollments: AcademicSummaryEnrollment[] = [];
  for (const enrollment of latestEnrollmentBySection.values()) {
    const section = sectionsById.get(enrollment.courseSectionId);
    if (!section) {
      missingCourseSectionIds.add(enrollment.courseSectionId);
      missingSectionEnrollments.push(enrollment);
      continue;
    }
    const courseCode = section.courseCode.trim().toUpperCase();
    latestEnrollmentByCourse.set(
      courseCode,
      latestByDate(latestEnrollmentByCourse.get(courseCode), enrollment),
    );
  }
  const inProgressAttempts = [...latestEnrollmentByCourse.entries()].flatMap(
    ([courseCode, enrollment]) => {
      const section = sectionsById.get(enrollment.courseSectionId);
      const grade = latestGradeBySection.get(enrollment.courseSectionId);
      if (
        !section ||
        enrollment.status !== 'enrolled' ||
        (grade && grade.letterGrade !== 'I')
      ) {
        return [];
      }
      return [{ courseCode, section, enrollment }];
    },
  );
  const inProgressCourseCodes = inProgressAttempts.map(({ courseCode }) => courseCode);
  const inProgressUnits = creditsFor(
    inProgressCourseCodes,
    new Map(inProgressAttempts.map(({ courseCode, section }) => [courseCode, section])),
  );
  const earnedIncomplete = earnedUnits.missing.length > 0 || missingPassingSection;
  const inProgressIncomplete = inProgressUnits.missing.length > 0 ||
    missingSectionEnrollments.some((enrollment) => {
      const grade = latestGradeBySection.get(enrollment.courseSectionId);
      if (enrollment.status === 'enrolled' && (!grade || grade.letterGrade === 'I')) {
        return true;
      }
      // An unknown course code could identify a later attempt of a known in-progress course.
      return inProgressAttempts.some((attempt) =>
        latestByDate(attempt.enrollment, enrollment) === enrollment,
      );
    });

  return {
    gpa,
    gpaStatus: gpaIncomplete
      ? 'incomplete'
      : gpaAttempts.length === 0
        ? 'not_available'
        : 'calculated',
    gpaCredits: gpaIncomplete ? null : gpaUnits.total,
    gpaCourseCount: gpaAttempts.length,
    earnedCredits: earnedIncomplete ? null : earnedUnits.total,
    earnedCourseCount: earnedCourseCodes.length,
    earnedCreditsIncomplete: earnedIncomplete,
    inProgressCredits: inProgressIncomplete ? null : inProgressUnits.total,
    inProgressCourseCount: inProgressCourseCodes.length,
    inProgressCreditsIncomplete: inProgressIncomplete,
    missingGpaCreditCourseCodes,
    missingEarnedCreditCourseCodes: earnedUnits.missing,
    missingInProgressCreditCourseCodes: inProgressUnits.missing,
    missingCourseSectionIds: [...missingCourseSectionIds],
  };
}
