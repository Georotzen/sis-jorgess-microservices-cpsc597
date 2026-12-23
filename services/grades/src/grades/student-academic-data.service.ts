import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import axios from 'axios';
import type {
  AcademicSummaryEnrollment,
  AcademicSummarySection,
} from './academic-summary';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isPresent<T>(value: T | null): value is T {
  return value !== null;
}

function parseEnrollment(value: unknown): AcademicSummaryEnrollment | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.courseSectionId !== 'string' ||
    typeof value.status !== 'string' ||
    typeof value.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(value.createdAt))
  ) {
    return null;
  }
  return {
    id: value.id,
    courseSectionId: value.courseSectionId,
    status: value.status,
    createdAt: value.createdAt,
  };
}

function parseSection(value: unknown): AcademicSummarySection | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.courseCode !== 'string'
  ) {
    return null;
  }
  const credits = value.credits === undefined ? null : value.credits;
  if (
    credits !== null &&
    (typeof credits !== 'number' || !Number.isFinite(credits) || credits <= 0)
  ) {
    return null;
  }
  return { id: value.id, courseCode: value.courseCode, credits };
}

@Injectable()
export class StudentAcademicDataService {
  private readonly enrollmentServiceUrl =
    process.env.ENROLLMENT_SERVICE_URL ?? 'http://enrollment:3005';

  async getStudentAcademicData(
    authorizationHeader: string | undefined,
  ): Promise<{
    enrollments: AcademicSummaryEnrollment[];
    sections: AcademicSummarySection[];
  }> {
    if (!authorizationHeader) {
      throw new ServiceUnavailableException(
        'Credentials are required to load academic summary data.',
      );
    }

    let enrollmentData: unknown;
    let sectionData: unknown;
    try {
      [enrollmentData, sectionData] = await Promise.all([
        axios.get<unknown>(`${this.enrollmentServiceUrl}/enrollment/me`, {
          headers: { authorization: authorizationHeader },
          timeout: 5000,
        }).then((response) => response.data),
        axios.get<unknown>(`${this.enrollmentServiceUrl}/enrollment/sections`, {
          headers: { authorization: authorizationHeader },
          timeout: 5000,
        }).then((response) => response.data),
      ]);
    } catch {
      throw new ServiceUnavailableException(
        'Could not load enrollment data for the academic summary.',
      );
    }

    if (!Array.isArray(enrollmentData) || !Array.isArray(sectionData)) {
      throw new ServiceUnavailableException(
        'Enrollment returned an invalid academic summary response.',
      );
    }
    const enrollments = enrollmentData.map(parseEnrollment);
    const sections = sectionData.map(parseSection);
    if (!enrollments.every(isPresent) || !sections.every(isPresent)) {
      throw new ServiceUnavailableException(
        'Enrollment returned malformed academic summary records.',
      );
    }

    return {
      enrollments: enrollments.filter(isPresent),
      sections: sections.filter(isPresent),
    };
  }
}
