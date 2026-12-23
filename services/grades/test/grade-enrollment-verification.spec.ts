import { afterEach, describe, expect, it, jest } from '@jest/globals';
import axios, { AxiosHeaders, AxiosResponse } from 'axios';
import { EnrollmentStatus } from '@sis/shared-dtos';
import { ForbiddenActionException } from '@sis/shared-errors';
import { InstructorVerificationService } from '../src/instructor-verification/instructor-verification.service';

describe('InstructorVerificationService student enrollment eligibility', () => {
  const service = new InstructorVerificationService();
  const getRoster = jest.spyOn(axios, 'get');

  const rosterResponse = (data: unknown): AxiosResponse<unknown> => ({
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config: { headers: new AxiosHeaders() },
  });

  afterEach(() => {
    getRoster.mockReset();
  });

  const enrollment = (
    status: EnrollmentStatus,
    overrides: Partial<{
      id: string;
      studentId: string;
      createdAt: string;
      updatedAt: string;
    }> = {},
  ) => ({
    id: overrides.id ?? 'enrollment-1',
    studentId: overrides.studentId ?? 'student-1',
    status,
    createdAt: overrides.createdAt ?? '2026-01-01T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-01-01T00:00:00.000Z',
  });

  it.each([
    [EnrollmentStatus.ENROLLED, 'A'],
    [EnrollmentStatus.COMPLETED, 'A'],
    [EnrollmentStatus.DROPPED, 'W'],
  ] as const)(
    'allows a grade when the latest enrollment status is %s',
    async (status, letterGrade) => {
      getRoster.mockResolvedValue(rosterResponse([enrollment(status)]));

      await expect(
        service.assertStudentEligible(
          'section-1',
          'student-1',
          letterGrade,
          'Bearer test-token',
        ),
      ).resolves.toBeUndefined();
    },
  );

  it.each([
    [EnrollmentStatus.PENDING, 'A'],
    [EnrollmentStatus.WAITLISTED, 'A'],
    [EnrollmentStatus.DROPPED, 'A'],
  ] as const)(
    'rejects grade %s when the latest enrollment state disallows it',
    async (status, letterGrade) => {
      getRoster.mockResolvedValue(rosterResponse([enrollment(status)]));

      await expect(
        service.assertStudentEligible(
          'section-1',
          'student-1',
          letterGrade,
          'Bearer test-token',
        ),
      ).rejects.toBeInstanceOf(ForbiddenActionException);
    },
  );

  it('uses the latest enrollment attempt for the student and forwards the caller token', async () => {
    getRoster.mockResolvedValue(
      rosterResponse([
        enrollment(EnrollmentStatus.ENROLLED, {
          id: 'older-enrollment',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
        enrollment(EnrollmentStatus.DROPPED, {
          id: 'newer-enrollment',
          updatedAt: '2026-02-01T00:00:00.000Z',
        }),
      ]),
    );

    await expect(
      service.assertStudentEligible(
        'section-1',
        'student-1',
        'A',
        'Bearer test-token',
      ),
    ).rejects.toBeInstanceOf(ForbiddenActionException);

    expect(getRoster).toHaveBeenCalledWith(
      'http://enrollment:3005/enrollment/sections/section-1/roster',
      {
        headers: { authorization: 'Bearer test-token' },
        timeout: 5000,
      },
    );
  });

  it('fails closed when enrollment verification is unavailable or returns no matching enrollment', async () => {
    getRoster.mockRejectedValue(new Error('Enrollment unavailable'));
    await expect(
      service.assertStudentEligible(
        'section-1',
        'student-1',
        'A',
        'Bearer test-token',
      ),
    ).rejects.toBeInstanceOf(ForbiddenActionException);

    getRoster.mockResolvedValue(rosterResponse([]));
    await expect(
      service.assertStudentEligible(
        'section-1',
        'student-1',
        'A',
        'Bearer test-token',
      ),
    ).rejects.toBeInstanceOf(ForbiddenActionException);
  });
});
