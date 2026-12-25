import { describe, expect, it, jest } from '@jest/globals';
import { validate } from 'class-validator';
import {
  CreateCourseSectionDto,
  UpdateCourseSectionCreditsDto,
} from '@sis/shared-dtos';
import { NotFoundAppException } from '@sis/shared-errors';
import { Repository } from 'typeorm';
import { CourseSection } from '../src/course-section/course-section.entity';
import { CourseSectionService } from '../src/course-section/course-section.service';

describe('CourseSectionService credits', () => {
  it('allows an unset credit value when creating a section', async () => {
    const dto = Object.assign(new CreateCourseSectionDto(), {
      courseCode: 'BIO101',
      title: 'Biology',
      termId: '2025-Spring',
      instructorUserId: 'faculty-1',
      capacity: 25,
    });

    expect(await validate(dto)).toHaveLength(0);
  });

  it.each([0, 30.01, 3.125])('rejects invalid credit value %s', async (credits) => {
    const dto = Object.assign(new UpdateCourseSectionCreditsDto(), { credits });

    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('creates sections without assuming a credit value', async () => {
    const section = { id: 'section-1', credits: null } as CourseSection;
    const repo = {
      create: jest.fn((_values: Partial<CourseSection>) => section),
      save: jest.fn(async (_section: CourseSection) => section),
    } as unknown as Repository<CourseSection>;
    const service = new CourseSectionService(repo);

    await service.create({
      courseCode: 'BIO101',
      title: 'Biology',
      termId: '2025-Spring',
      instructorUserId: 'faculty-1',
      capacity: 25,
    });

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ credits: null }),
    );
  });

  it('updates credits on an existing section', async () => {
    const section = { id: 'section-1', credits: 3.5 } as CourseSection;
    const repo = {
      findOne: jest.fn(async (_options: object) => section),
      update: jest.fn(async () => ({ affected: 1 })),
    } as unknown as Repository<CourseSection>;
    const service = new CourseSectionService(repo);

    const updated = await service.updateCredits('section-1', { credits: 3.5 });

    expect(updated.credits).toBe(3.5);
    expect(repo.update).toHaveBeenCalledWith({ id: 'section-1' }, { credits: 3.5 });
  });

  it('rejects a credit update for a missing section', async () => {
    const repo = {
      findOne: jest.fn(async () => null),
      update: jest.fn(async () => ({ affected: 0 })),
    } as unknown as Repository<CourseSection>;
    const service = new CourseSectionService(repo);

    await expect(service.updateCredits('missing', { credits: 3.5 }))
      .rejects.toBeInstanceOf(NotFoundAppException);
  });
});
