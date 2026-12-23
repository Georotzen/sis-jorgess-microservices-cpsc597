import { describe, expect, it, jest } from '@jest/globals';
import { CreateStudentProfileDto, UpdateStudentProfileDto } from '@sis/shared-dtos';
import { ConflictAppException } from '@sis/shared-errors';
import { Repository } from 'typeorm';
import { StudentProfile } from '../src/student-profile/student-profile.entity';
import { StudentProfileService } from '../src/student-profile/student-profile.service';

describe('StudentProfileService', () => {
  it('rejects duplicate profiles without overwriting existing sensitive data', async () => {
    const existing = { userId: 'student-1' } as StudentProfile;
    const repo = {
      findOne: jest.fn(async (_options: object) => existing),
      create: jest.fn(),
      save: jest.fn(),
    } as unknown as Repository<StudentProfile>;
    const service = new StudentProfileService(repo);
    const dto = {
      userId: 'student-1',
      legalFirstName: 'Taylor',
      legalLastName: 'Student',
      dateOfBirth: '2000-01-01',
    } as CreateStudentProfileDto;

    await expect(service.create(dto)).rejects.toBeInstanceOf(ConflictAppException);

    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('updates contact fields while preserving legal identity fields', async () => {
    const profile = {
      userId: 'student-1',
      legalFirstName: 'Taylor',
      legalLastName: 'Student',
      dateOfBirth: '2000-01-01',
      phoneNumber: null,
      homeAddress: null,
    } as StudentProfile;
    const repo = {
      findOne: jest.fn(async (_options: object) => profile),
      save: jest.fn(async (updated: StudentProfile) => updated),
    } as unknown as Repository<StudentProfile>;
    const service = new StudentProfileService(repo);
    const dto: UpdateStudentProfileDto = {
      phoneNumber: '+16575550123',
      homeAddress: '123 Campus Way',
    };

    const updated = await service.update('student-1', dto);

    expect(updated).toMatchObject({
      legalFirstName: 'Taylor',
      legalLastName: 'Student',
      dateOfBirth: '2000-01-01',
      phoneNumber: '+16575550123',
      homeAddress: '123 Campus Way',
    });
    expect(repo.save).toHaveBeenCalledWith(profile);
  });

  it('returns only the redacted profile summary fields', () => {
    const profile = {
      userId: 'student-1',
      legalFirstName: 'Taylor',
      legalLastName: 'Student',
      dateOfBirth: '2000-01-01',
      phoneNumber: '+16575550123',
      homeAddress: '123 Campus Way',
      studentIdNumber: 'S12345',
    } as StudentProfile;
    const service = new StudentProfileService({} as Repository<StudentProfile>);

    expect(service.toSummary(profile)).toEqual({
      userId: 'student-1',
      studentIdNumber: 'S12345',
      displayName: 'T. Student',
    });
  });
});
