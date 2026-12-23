import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  AuditEventType,
  AuthenticatedUser,
  EnterGradeDto,
  Role,
} from '@sis/shared-dtos';
import { GradeRecord } from './grade-record.entity';
import { AuditPublisherService } from '../audit/audit-publisher.service';
import { InstructorVerificationService } from '../instructor-verification/instructor-verification.service';
import { calculateStudentAcademicSummary } from './academic-summary';
import type { StudentAcademicSummary } from './academic-summary';
import { StudentAcademicDataService } from './student-academic-data.service';

@Injectable()
export class GradesService {
  constructor(
    @InjectRepository(GradeRecord)
    private readonly repo: Repository<GradeRecord>,
    private readonly instructorVerification: InstructorVerificationService,
    private readonly audit: AuditPublisherService,
    private readonly studentAcademicData: StudentAcademicDataService,
  ) {}

  /**
   * Administrators bypass the instructor-of-record check (an explicit
   * override capability, same shape as Student Profile/Enrollment's
   * "Administrator may act on anyone's behalf" rule) — Faculty must
   * pass it every time, since role alone doesn't prove section
   * ownership.
   */
  async enterGrade(
    dto: EnterGradeDto,
    user: AuthenticatedUser,
    authorizationHeader: string | undefined,
  ): Promise<GradeRecord> {
    if (!user.roles.includes(Role.ADMINISTRATOR)) {
      await this.instructorVerification.assertInstructorOfRecord(
        dto.courseSectionId,
        user.userId,
        authorizationHeader,
      );
    }
    await this.instructorVerification.assertStudentEligible(
      dto.courseSectionId,
      dto.studentId,
      dto.letterGrade,
      authorizationHeader,
    );

    const record = await this.repo.manager.transaction(async (manager) => {
      // The advisory transaction lock also covers the first grade, where
      // there is no existing row to lock. The transaction releases it on
      // commit or rollback. JSON encoding avoids ambiguous key separators.
      await manager.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [JSON.stringify([dto.studentId, dto.courseSectionId])],
      );

      const previous = await manager.findOne(GradeRecord, {
        where: {
          studentId: dto.studentId,
          courseSectionId: dto.courseSectionId,
        },
        order: { changedAt: 'DESC', id: 'DESC' },
      });

      const record = manager.create(GradeRecord, {
        studentId: dto.studentId,
        courseSectionId: dto.courseSectionId,
        changedByUserId: user.userId,
        previousGrade: previous?.newGrade ?? null,
        newGrade: dto.letterGrade,
        comment: dto.comment ?? null,
      });
      return manager.save(record);
    });

    await this.audit.publish(
      record.previousGrade == null
        ? AuditEventType.GRADE_ENTERED
        : AuditEventType.GRADE_MODIFIED,
      {
        actorUserId: user.userId,
        subjectUserId: dto.studentId,
        metadata: { courseSectionId: dto.courseSectionId },
      },
    );

    return record;
  }

  private getLatestRecord(
    studentId: string,
    courseSectionId: string,
  ): Promise<GradeRecord | null> {
    return this.repo.findOne({
      where: { studentId, courseSectionId },
      order: { changedAt: 'DESC' },
    });
  }

  /** Current grade for one student+section, or null if never entered. */
  getCurrentGrade(studentId: string, courseSectionId: string): Promise<GradeRecord | null> {
    return this.getLatestRecord(studentId, courseSectionId);
  }

  /**
   * All of a student's current grades, one row per section they've ever
   * been graded in — computed as the latest record per courseSectionId,
   * not a raw dump of every historical row.
   */
  async getCurrentGradesForStudent(studentId: string): Promise<GradeRecord[]> {
    const all = await this.repo.find({
      where: { studentId },
      order: { changedAt: 'DESC' },
    });
    const latestPerSection = new Map<string, GradeRecord>();
    for (const record of all) {
      if (!latestPerSection.has(record.courseSectionId)) {
        latestPerSection.set(record.courseSectionId, record);
      }
    }
    return [...latestPerSection.values()];
  }

  async getAcademicSummary(
    studentId: string,
    authorizationHeader: string | undefined,
  ): Promise<StudentAcademicSummary> {
    const [grades, academicData] = await Promise.all([
      this.getCurrentGradesForStudent(studentId),
      this.studentAcademicData.getStudentAcademicData(authorizationHeader),
    ]);
    return calculateStudentAcademicSummary(
      grades.map((record) => ({
        courseSectionId: record.courseSectionId,
        letterGrade: record.newGrade,
        updatedAt: record.changedAt.toISOString(),
      })),
      academicData.enrollments,
      academicData.sections,
    );
  }

  /** Full immutable history for one student+section, oldest first. */
  getHistory(studentId: string, courseSectionId: string): Promise<GradeRecord[]> {
    return this.repo.find({
      where: { studentId, courseSectionId },
      order: { changedAt: 'ASC' },
    });
  }
}
