import { describe, expect, it, jest } from '@jest/globals';
import { AuthenticatedUser, Role } from '@sis/shared-dtos';
import { GradesController } from '../src/grades/grades.controller';
import { GradeRecord } from '../src/grades/grade-record.entity';

describe('GradesController record responses', () => {
  it('does not expose the internal revision in grade entry or history', async () => {
    const record = {
      id: 'grade-1',
      revision: '42',
      studentId: 'student-1',
      courseSectionId: 'section-1',
      changedByUserId: 'admin-1',
      previousGrade: null,
      newGrade: 'A',
      comment: null,
      changedAt: new Date('2026-01-01T00:00:00Z'),
    } as GradeRecord;
    const controller = new GradesController({
      enterGrade: jest.fn(async () => record),
      getHistory: jest.fn(async () => [record]),
    } as never);
    const user: AuthenticatedUser = {
      userId: 'admin-1',
      username: 'admin',
      email: 'admin@example.com',
      roles: [Role.ADMINISTRATOR],
    };
    const created = await controller.enterGrade({
      studentId: record.studentId,
      courseSectionId: record.courseSectionId,
      letterGrade: 'A',
    }, { user, headers: {} });
    const history = await controller.getHistory(record.studentId, record.courseSectionId);

    expect(created).not.toHaveProperty('revision');
    expect(history[0]).not.toHaveProperty('revision');
    expect(created).toEqual(history[0]);
    expect(created.newGrade).toBe('A');
  });
});
