import { Table } from 'typeorm';
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialStudentProfileSchema1700000000000 implements MigrationInterface {
  name = 'InitialStudentProfileSchema1700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(
      new Table({
        name: 'student_profiles',
        columns: [
          { name: 'user_id', type: 'uuid', isPrimary: true },
          { name: 'legal_first_name', type: 'text' },
          { name: 'legal_last_name', type: 'text' },
          { name: 'date_of_birth', type: 'text' },
          { name: 'phone_number', type: 'text', isNullable: true },
          { name: 'home_address', type: 'text', isNullable: true },
          {
            name: 'student_id_number',
            type: 'character varying',
            isNullable: true,
            isUnique: true,
          },
          { name: 'created_at', type: 'timestamp without time zone', default: 'now()' },
          { name: 'updated_at', type: 'timestamp without time zone', default: 'now()' },
        ],
      }),
      true,
    );
  }

  async down(): Promise<void> {
    throw new Error('Student-profile migrations are forward-only to protect personal data.');
  }
}
