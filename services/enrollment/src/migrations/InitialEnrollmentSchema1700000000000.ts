import { Table, TableIndex } from 'typeorm';
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialEnrollmentSchema1700000000000 implements MigrationInterface {
  name = 'InitialEnrollmentSchema1700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    await queryRunner.createTable(
      new Table({
        name: 'course_sections',
        columns: [
          { name: 'id', type: 'uuid', isPrimary: true, default: 'uuid_generate_v4()' },
          { name: 'course_code', type: 'character varying' },
          { name: 'title', type: 'character varying' },
          { name: 'term_id', type: 'character varying' },
          { name: 'instructor_user_id', type: 'character varying' },
          { name: 'capacity', type: 'integer' },
          { name: 'enrolled_count', type: 'integer', default: 0 },
          { name: 'credits', type: 'numeric', precision: 5, scale: 2, isNullable: true },
          { name: 'created_at', type: 'timestamp without time zone', default: 'now()' },
          { name: 'updated_at', type: 'timestamp without time zone', default: 'now()' },
        ],
      }),
      true,
    );
    await queryRunner.createTable(
      new Table({
        name: 'enrollments',
        columns: [
          { name: 'id', type: 'uuid', isPrimary: true, default: 'uuid_generate_v4()' },
          { name: 'student_id', type: 'character varying' },
          { name: 'course_section_id', type: 'character varying' },
          { name: 'term_id', type: 'character varying' },
          {
            name: 'status',
            type: 'enum',
            enum: ['pending', 'enrolled', 'waitlisted', 'dropped', 'completed'],
            default: "'pending'",
          },
          { name: 'created_at', type: 'timestamp without time zone', default: 'now()' },
          { name: 'updated_at', type: 'timestamp without time zone', default: 'now()' },
        ],
      }),
      true,
    );
    const columns = ['student_id', 'course_section_id'];
    const indexName = queryRunner.connection.namingStrategy.indexName(
      'enrollments',
      columns,
    );
    const table = await queryRunner.getTable('enrollments');
    if (!table?.indices.some((index) => index.name === indexName)) {
      await queryRunner.createIndex(
        'enrollments',
        new TableIndex({ name: indexName, columnNames: columns }),
      );
    }
  }

  async down(): Promise<void> {
    throw new Error('Enrollment migrations are forward-only to protect student records.');
  }
}
