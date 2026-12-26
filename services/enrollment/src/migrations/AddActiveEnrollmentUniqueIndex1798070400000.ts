import { TableIndex } from 'typeorm';
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddActiveEnrollmentUniqueIndex1798070400000 implements MigrationInterface {
  name = 'AddActiveEnrollmentUniqueIndex1798070400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const index = new TableIndex({
      name: 'UQ_enrollments_active_student_section',
      columnNames: ['student_id', 'course_section_id'],
      isUnique: true,
      where: `"status" IN ('pending', 'enrolled', 'waitlisted')`,
    });
    const table = await queryRunner.getTable('enrollments');
    if (!table) {
      throw new Error('Cannot add the active-enrollment index before the enrollments table exists.');
    }
    if (!table.indices.some((existing) => existing.name === index.name)) {
      await queryRunner.createIndex('enrollments', index);
    }
  }

  async down(): Promise<void> {
    throw new Error('Enrollment migrations are forward-only to protect student records.');
  }
}
