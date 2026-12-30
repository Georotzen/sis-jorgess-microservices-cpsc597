import { jest, describe, it, expect } from '@jest/globals';
import { EnrollmentStatus } from '@sis/shared-dtos';
import { EnrollmentAlreadyExistsException, ErrorCode } from '@sis/shared-errors';
import { HttpStatus } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { ACTIVE_ENROLLMENT_INDEX, Enrollment } from '../src/enrollment/enrollment.entity';
import { CourseSection } from '../src/course-section/course-section.entity';
import { EnrollmentService } from '../src/enrollment/enrollment.service';

describe('EnrollmentService status locking', () => {
  it('locks the enrollment row before reading its status', async () => {
    const enrollment = {
      id: 'enrollment-1',
      courseSectionId: 'section-1',
      status: EnrollmentStatus.ENROLLED,
    } as Enrollment;
    const section = {
      id: 'section-1',
      capacity: 30,
      enrolledCount: 1,
    } as CourseSection;

    const manager = {
      findOne: jest.fn(async (entity: unknown) =>
        entity === Enrollment ? enrollment : section,
      ) as jest.Mock,
      save: jest.fn(async (entity: unknown) => entity),
      create: jest.fn(),
    };
    const dataSource = {
      transaction: jest.fn(async (work: (tx: typeof manager) => Promise<unknown>) =>
        work(manager),
      ),
    };

    const service = new EnrollmentService(
      {} as never,
      dataSource as never,
      { publish: jest.fn() } as never,
    );

    await service.updateStatus(enrollment.id, {
      status: EnrollmentStatus.DROPPED,
    }, 'student-1');

    expect(manager.findOne).toHaveBeenNthCalledWith(1, Enrollment, {
      where: { id: 'enrollment-1' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(manager.findOne).toHaveBeenNthCalledWith(2, CourseSection, {
      where: { id: 'section-1' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(section.enrolledCount).toBe(0);
  });

  it('retains the section lock and does not change capacity for same-status transitions', async () => {
    const enrollment = {
      id: 'enrollment-2',
      courseSectionId: 'section-2',
      status: EnrollmentStatus.WAITLISTED,
    } as Enrollment;

    const manager = {
      findOne: jest.fn(async (entity: unknown) =>
        entity === Enrollment ? enrollment : null,
      ) as jest.Mock,
      save: jest.fn(async (entity: unknown) => entity),
      create: jest.fn(),
    };
    const dataSource = {
      transaction: jest.fn(async (work: (tx: typeof manager) => Promise<unknown>) =>
        work(manager),
      ),
    };
    const service = new EnrollmentService(
      {} as never,
      dataSource as never,
      { publish: jest.fn() } as never,
    );

    await service.updateStatus(enrollment.id, {
      status: EnrollmentStatus.PENDING,
    }, 'faculty-1');

    expect(manager.findOne).toHaveBeenCalledTimes(1);
    expect(manager.save).toHaveBeenCalledWith(enrollment);
  });
});

describe('EnrollmentService capacity waitlisting', () => {
  it('waitlists a student without incrementing a full section counter', async () => {
    const section = {
      id: 'section-full',
      termId: 'term-1',
      capacity: 1,
      enrolledCount: 1,
    } as CourseSection;
    const manager = {
      findOne: jest.fn(async (entity: unknown) =>
        entity === CourseSection ? section : null,
      ) as jest.Mock,
      save: jest.fn(async (entity: unknown) => entity),
      create: jest.fn((_entity: unknown, values: object) => ({
        id: 'enrollment-waitlisted',
        ...values,
      })),
    };
    const dataSource = {
      transaction: jest.fn(async (work: (tx: typeof manager) => Promise<unknown>) =>
        work(manager),
      ),
    };
    const service = new EnrollmentService(
      {} as never,
      dataSource as never,
      { publish: jest.fn() } as never,
    );

    const created = await service.create({
      studentId: 'student-1',
      courseSectionId: section.id,
      termId: 'term-1',
    });

    expect(created.status).toBe(EnrollmentStatus.WAITLISTED);
    expect(section.enrolledCount).toBe(1);
    expect(manager.save).toHaveBeenCalledTimes(1);
    expect(manager.create).toHaveBeenCalledWith(
      Enrollment,
      expect.objectContaining({ status: EnrollmentStatus.WAITLISTED }),
    );
  });
});

describe('EnrollmentService enrollment term', () => {
  it.each([0, 1])('rejects a mismatched term without changes when enrolledCount is %i', async (enrolledCount) => {
    const section = {
      id: 'section-1',
      termId: 'fall-2026',
      capacity: 1,
      enrolledCount,
    } as CourseSection;
    const manager = {
      findOne: jest.fn(async () => section),
      save: jest.fn(),
      create: jest.fn(),
    };
    const audit = { publish: jest.fn() };
    const service = new EnrollmentService(
      {} as never,
      { transaction: async (work: (tx: typeof manager) => Promise<unknown>) => work(manager) } as never,
      audit as never,
    );

    await expect(service.create({
      studentId: 'student-1',
      courseSectionId: section.id,
      termId: 'spring-2027',
    })).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      errorCode: ErrorCode.VALIDATION_FAILED,
      message: "termId must match the course section's term",
    });

    expect(section.enrolledCount).toBe(enrolledCount);
    expect(manager.save).not.toHaveBeenCalled();
    expect(manager.create).not.toHaveBeenCalled();
    expect(audit.publish).not.toHaveBeenCalled();
  });

  it('enrolls a student when the term matches', async () => {
    const section = {
      id: 'section-1',
      termId: 'fall-2026',
      capacity: 1,
      enrolledCount: 0,
    } as CourseSection;
    const manager = {
      findOne: jest.fn(async (entity: unknown) =>
        entity === CourseSection ? section : null,
      ),
      save: jest.fn(async (entity: unknown) => entity),
      create: jest.fn((_entity: unknown, values: object) => values),
    };
    const audit = { publish: jest.fn() };
    const service = new EnrollmentService(
      {} as never,
      { transaction: async (work: (tx: typeof manager) => Promise<unknown>) => work(manager) } as never,
      audit as never,
    );

    const created = await service.create({
      studentId: 'student-1',
      courseSectionId: section.id,
      termId: 'fall-2026',
    });

    expect(created).toMatchObject({ termId: section.termId, status: EnrollmentStatus.ENROLLED });
    expect(section.enrolledCount).toBe(1);
    expect(audit.publish).toHaveBeenCalledTimes(1);
  });
});

describe('EnrollmentService database conflicts', () => {
  it('translates a concurrent active-enrollment constraint violation', async () => {
    const error = new QueryFailedError('INSERT', [], Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: ACTIVE_ENROLLMENT_INDEX,
    }));
    const service = new EnrollmentService(
      {} as never,
      { transaction: async () => { throw error; } } as never,
      {} as never,
    );

    await expect(service.create({
      studentId: 'student-1',
      courseSectionId: 'section-1',
      termId: 'term-1',
    })).rejects.toBeInstanceOf(EnrollmentAlreadyExistsException);
  });

  it('does not mask unrelated database errors', async () => {
    const error = new QueryFailedError('INSERT', [], Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: 'another_constraint',
    }));
    const service = new EnrollmentService(
      {} as never,
      { transaction: async () => { throw error; } } as never,
      {} as never,
    );

    await expect(service.create({
      studentId: 'student-1',
      courseSectionId: 'section-1',
      termId: 'term-1',
    })).rejects.toBe(error);
  });
});
