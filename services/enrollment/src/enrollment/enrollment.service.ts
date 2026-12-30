import { HttpStatus, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, In, Not, QueryFailedError, Repository } from "typeorm";
import {
  AppException,
  ErrorCode,
  EnrollmentAlreadyExistsException,
  EnrollmentCapacityExceededException,
  NotFoundAppException,
} from "@sis/shared-errors";
import {
  AuditEventType,
  CreateEnrollmentDto,
  EnrollmentStatus,
  UpdateEnrollmentStatusDto,
} from "@sis/shared-dtos";
import {
  ACTIVE_ENROLLMENT_INDEX,
  ACTIVE_ENROLLMENT_STATUSES,
  Enrollment,
} from "./enrollment.entity";
import { CourseSection } from "../course-section/course-section.entity";
import { AuditPublisherService } from "../audit/audit-publisher.service";

@Injectable()
export class EnrollmentService {
  constructor(
    @InjectRepository(Enrollment)
    private readonly enrollmentRepo: Repository<Enrollment>,
    private readonly dataSource: DataSource,
    private readonly audit: AuditPublisherService,
  ) {}

  /**
   * Enroll a student. No capacity error is thrown here on purpose: if
   * the section is full, the student is created as WAITLISTED instead
   * of rejected outright. EnrollmentCapacityExceededException is
   * reserved for updateStatus(), where a staff member explicitly tries
   * to force someone into ENROLLED — that action should fail loudly if
   * there's genuinely no room, whereas a plain enroll-request shouldn't.
   */
  async create(
    dto: CreateEnrollmentDto,
    actorUserId = dto.studentId,
  ): Promise<Enrollment> {
    const enrollment = await this.withEnrollmentConflict(
      this.dataSource.transaction(async (manager) => {
        // Lock the section row for the rest of this transaction. Without
        // this, two concurrent requests could both read
        // enrolledCount < capacity as true and both get seats, overshooting
        // capacity — Postgres blocks the second transaction's lock
        // acquisition until the first commits or rolls back.
        const section = await manager.findOne(CourseSection, {
          where: { id: dto.courseSectionId },
          lock: { mode: "pessimistic_write" },
        });
        if (!section) {
          throw new NotFoundAppException(
            `Course section ${dto.courseSectionId} not found`,
          );
        }
        if (dto.termId !== section.termId) {
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            "termId must match the course section's term",
            HttpStatus.BAD_REQUEST,
          );
        }

        const existing = await manager.findOne(Enrollment, {
          where: {
            studentId: dto.studentId,
            courseSectionId: dto.courseSectionId,
            status: In(ACTIVE_ENROLLMENT_STATUSES),
          },
        });
        if (existing) {
          throw new EnrollmentAlreadyExistsException();
        }

        const hasRoom = section.enrolledCount < section.capacity;

        if (hasRoom) {
          section.enrolledCount += 1;
          await manager.save(section);
        }

        const enrollment = manager.create(Enrollment, {
          studentId: dto.studentId,
          courseSectionId: dto.courseSectionId,
          termId: dto.termId,
          status: hasRoom
            ? EnrollmentStatus.ENROLLED
            : EnrollmentStatus.WAITLISTED,
        });
        return manager.save(enrollment);
      }),
    );

    await this.audit.publish(AuditEventType.ENROLLMENT_CREATED, {
      actorUserId,
      subjectUserId: enrollment.studentId,
      metadata: { courseSectionId: enrollment.courseSectionId },
    });

    return enrollment;
  }

  async findById(id: string): Promise<Enrollment> {
    const enrollment = await this.enrollmentRepo.findOne({ where: { id } });
    if (!enrollment) {
      throw new NotFoundAppException(`Enrollment ${id} not found`);
    }
    return enrollment;
  }

  findForStudent(studentId: string): Promise<Enrollment[]> {
    return this.enrollmentRepo.find({ where: { studentId } });
  }

  findForSection(courseSectionId: string): Promise<Enrollment[]> {
    return this.enrollmentRepo.find({ where: { courseSectionId } });
  }

  /**
   * Status transitions DO enforce capacity strictly. Moving a student
   * into ENROLLED (e.g. promoting them off the waitlist) locks the
   * section and throws EnrollmentCapacityExceededException if there's
   * no room; moving a student OUT of ENROLLED frees a seat. Transitions
   * that don't cross the ENROLLED boundary (e.g. PENDING -> WAITLISTED)
   * don't touch enrolledCount at all.
   */
  async updateStatus(
    id: string,
    dto: UpdateEnrollmentStatusDto,
    actorUserId: string,
  ): Promise<Enrollment> {
    const { enrollment, previousStatus } = await this.withEnrollmentConflict(
      this.dataSource.transaction(async (manager) => {
        const enrollment = await manager.findOne(Enrollment, {
          where: { id },
          lock: { mode: "pessimistic_write" },
        });
        if (!enrollment) {
          throw new NotFoundAppException(`Enrollment ${id} not found`);
        }

        const previousStatus = enrollment.status;
        const wasEnrolled = enrollment.status === EnrollmentStatus.ENROLLED;
        const willBeEnrolled = dto.status === EnrollmentStatus.ENROLLED;

        if (
          !ACTIVE_ENROLLMENT_STATUSES.includes(previousStatus) &&
          ACTIVE_ENROLLMENT_STATUSES.includes(dto.status)
        ) {
          const existing = await manager.findOne(Enrollment, {
            where: {
              id: Not(id),
              studentId: enrollment.studentId,
              courseSectionId: enrollment.courseSectionId,
              status: In(ACTIVE_ENROLLMENT_STATUSES),
            },
          });
          if (existing) {
            throw new EnrollmentAlreadyExistsException();
          }
        }

        if (wasEnrolled !== willBeEnrolled) {
          const section = await manager.findOne(CourseSection, {
            where: { id: enrollment.courseSectionId },
            lock: { mode: "pessimistic_write" },
          });
          if (!section) {
            throw new NotFoundAppException(
              `Course section ${enrollment.courseSectionId} not found`,
            );
          }

          if (willBeEnrolled) {
            if (section.enrolledCount >= section.capacity) {
              throw new EnrollmentCapacityExceededException();
            }
            section.enrolledCount += 1;
          } else {
            section.enrolledCount = Math.max(0, section.enrolledCount - 1);
          }
          await manager.save(section);
        }

        enrollment.status = dto.status;
        return { enrollment: await manager.save(enrollment), previousStatus };
      }),
    );

    if (
      previousStatus !== enrollment.status &&
      enrollment.status === EnrollmentStatus.DROPPED
    ) {
      await this.audit.publish(AuditEventType.ENROLLMENT_DROPPED, {
        actorUserId,
        subjectUserId: enrollment.studentId,
        metadata: { courseSectionId: enrollment.courseSectionId },
      });
    }

    return enrollment;
  }

  private async withEnrollmentConflict<T>(operation: Promise<T>): Promise<T> {
    try {
      return await operation;
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        error.driverError?.code === "23505" &&
        error.driverError?.constraint === ACTIVE_ENROLLMENT_INDEX
      ) {
        throw new EnrollmentAlreadyExistsException();
      }
      throw error;
    }
  }
}
