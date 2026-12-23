import { describe, expect, it, jest } from '@jest/globals';
import {
  AuditEventType,
  AuthenticatedUser,
  EnterGradeDto,
  Role,
} from '@sis/shared-dtos';
import { Repository } from 'typeorm';
import { AuditPublisherService } from '../src/audit/audit-publisher.service';
import { GradeRecord } from '../src/grades/grade-record.entity';
import { GradesService } from '../src/grades/grades.service';
import { InstructorVerificationService } from '../src/instructor-verification/instructor-verification.service';
import { StudentAcademicDataService } from '../src/grades/student-academic-data.service';

describe('GradesService write serialization', () => {
  it('locks the student-section pair before reading and saving grade history', async () => {
    const previous = {
      studentId: 'student-1',
      courseSectionId: 'section-1',
      newGrade: 'B',
    } as GradeRecord;
    const created = { previousGrade: 'B' } as GradeRecord;
    const manager = {
      query: jest.fn(async (_query: string, _params: unknown[]) => []),
      findOne: jest.fn(
        async (_entity: typeof GradeRecord, _options: object) => previous,
      ),
      create: jest.fn(
        (_entity: typeof GradeRecord, _input: object) => created,
      ),
      save: jest.fn(async (_entity: GradeRecord) => created),
    };
    const repo = {
      manager: {
        transaction: jest.fn(async (work: (tx: typeof manager) => Promise<GradeRecord>) =>
          work(manager),
        ),
      },
    } as unknown as Repository<GradeRecord>;
    const verification = {
      assertInstructorOfRecord: jest.fn(),
      assertStudentEligible: jest.fn(),
    } as unknown as InstructorVerificationService;
    const audit = {
      publish: jest.fn(async () => undefined),
    } as unknown as AuditPublisherService;
    const academicData = {} as StudentAcademicDataService;
    const service = new GradesService(repo, verification, audit, academicData);
    const dto: EnterGradeDto = {
      studentId: 'student-1',
      courseSectionId: 'section-1',
      letterGrade: 'A',
    };
    const user: AuthenticatedUser = {
      userId: 'admin-1',
      username: 'admin',
      email: 'admin@example.com',
      roles: [Role.ADMINISTRATOR],
    };

    await service.enterGrade(dto, user, undefined);

    expect(verification.assertStudentEligible).toHaveBeenCalledWith(
      'section-1',
      'student-1',
      'A',
      undefined,
    );
    expect(verification.assertInstructorOfRecord).not.toHaveBeenCalled();
    expect(manager.query).toHaveBeenCalledWith(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      ['["student-1","section-1"]'],
    );
    expect(manager.findOne).toHaveBeenCalledWith(GradeRecord, {
      where: { studentId: 'student-1', courseSectionId: 'section-1' },
      order: { changedAt: 'DESC', id: 'DESC' },
    });
    expect(manager.create).toHaveBeenCalledWith(
      GradeRecord,
      expect.objectContaining({ previousGrade: 'B', newGrade: 'A' }),
    );
    expect(manager.save).toHaveBeenCalledWith(created);
    expect(audit.publish).toHaveBeenCalledWith(
      AuditEventType.GRADE_MODIFIED,
      expect.objectContaining({
        actorUserId: 'admin-1',
        subjectUserId: 'student-1',
        metadata: { courseSectionId: 'section-1' },
      }),
    );
    expect(manager.query.mock.invocationCallOrder[0]).toBeLessThan(
      manager.findOne.mock.invocationCallOrder[0],
    );
    expect(manager.findOne.mock.invocationCallOrder[0]).toBeLessThan(
      manager.save.mock.invocationCallOrder[0],
    );
  });
});
