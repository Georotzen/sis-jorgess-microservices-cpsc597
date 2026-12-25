import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { EnrollmentStatus } from '@sis/shared-dtos';

export const ACTIVE_ENROLLMENT_INDEX = 'UQ_enrollments_active_student_section';
export const ACTIVE_ENROLLMENT_STATUSES = [
  EnrollmentStatus.PENDING,
  EnrollmentStatus.ENROLLED,
  EnrollmentStatus.WAITLISTED,
];

@Entity({ name: 'enrollments' })
@Index(['studentId', 'courseSectionId'])
@Index(ACTIVE_ENROLLMENT_INDEX, ['studentId', 'courseSectionId'], {
  unique: true,
  where: `"status" IN (${ACTIVE_ENROLLMENT_STATUSES.map((status) => `'${status}'`).join(', ')})`,
})
export class Enrollment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** Keycloak sub of the enrolled student — FK to Identity, not a local join. */
  @Column({ name: 'student_id' })
  studentId!: string;

  @Column({ name: 'course_section_id' })
  courseSectionId!: string;

  @Column({ name: 'term_id' })
  termId!: string;

  @Column({ type: 'enum', enum: EnrollmentStatus, default: EnrollmentStatus.PENDING })
  status!: EnrollmentStatus;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
