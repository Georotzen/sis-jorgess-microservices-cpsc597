import { Table } from 'typeorm';
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialIdentitySchema1700000000000 implements MigrationInterface {
  name = 'InitialIdentitySchema1700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(
      new Table({
        name: 'users',
        columns: [
          { name: 'id', type: 'uuid', isPrimary: true },
          { name: 'email', type: 'character varying', isUnique: true },
          { name: 'full_name', type: 'character varying' },
          { name: 'is_active', type: 'boolean', default: true },
          { name: 'created_at', type: 'timestamp without time zone', default: 'now()' },
        ],
      }),
      true,
    );
  }

  async down(): Promise<void> {
    throw new Error('Identity migrations are forward-only to protect user data.');
  }
}
