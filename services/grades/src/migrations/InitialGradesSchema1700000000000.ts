import { Table, TableIndex } from 'typeorm';
import type { MigrationInterface, QueryRunner } from 'typeorm';

const letterGrades = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F', 'I', 'W'];

export class InitialGradesSchema1700000000000 implements MigrationInterface {
  name = 'InitialGradesSchema1700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    await queryRunner.createTable(
      new Table({
        name: 'grade_records',
        columns: [
          { name: 'id', type: 'uuid', isPrimary: true, default: 'uuid_generate_v4()' },
          { name: 'student_id', type: 'character varying' },
          { name: 'course_section_id', type: 'character varying' },
          { name: 'changed_by_user_id', type: 'character varying' },
          {
            name: 'previous_grade',
            type: 'enum',
            enum: letterGrades,
            isNullable: true,
          },
          { name: 'new_grade', type: 'enum', enum: letterGrades },
          { name: 'comment', type: 'text', isNullable: true },
          {
            name: 'changed_at',
            type: 'timestamp without time zone',
            default: 'clock_timestamp()',
          },
        ],
      }),
      true,
    );
    const columns = ['student_id', 'course_section_id'];
    const indexName = queryRunner.connection.namingStrategy.indexName(
      'grade_records',
      columns,
    );
    const table = await queryRunner.getTable('grade_records');
    if (!table?.indices.some((index) => index.name === indexName)) {
      await queryRunner.createIndex(
        'grade_records',
        new TableIndex({ name: indexName, columnNames: columns }),
      );
    }
  }

  async down(): Promise<void> {
    throw new Error('Grades migrations are forward-only to preserve grade history.');
  }
}
