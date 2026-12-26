import { Table, TableIndex } from 'typeorm';
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialAuditSchema1700000000000 implements MigrationInterface {
  name = 'InitialAuditSchema1700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    await queryRunner.createTable(
      new Table({
        name: 'audit_records',
        columns: [
          { name: 'id', type: 'uuid', isPrimary: true, default: 'uuid_generate_v4()' },
          { name: 'event_id', type: 'character varying', isUnique: true },
          { name: 'event_type', type: 'character varying' },
          { name: 'actor_user_id', type: 'character varying' },
          { name: 'subject_user_id', type: 'character varying', isNullable: true },
          { name: 'source_service', type: 'character varying' },
          { name: 'metadata', type: 'jsonb', isNullable: true },
          { name: 'correlation_id', type: 'character varying' },
          { name: 'occurred_at', type: 'timestamp with time zone' },
          { name: 'recorded_at', type: 'timestamp without time zone', default: 'now()' },
        ],
      }),
      true,
    );
    const table = await queryRunner.getTable('audit_records');
    if (!table) {
      throw new Error('Audit records table was not created.');
    }
    for (const columns of [
      ['event_type', 'occurred_at'],
      ['subject_user_id'],
      ['actor_user_id'],
    ]) {
      const indexName = queryRunner.connection.namingStrategy.indexName(
        'audit_records',
        columns,
      );
      if (!table.indices.some((index) => index.name === indexName)) {
        await queryRunner.createIndex(
          'audit_records',
          new TableIndex({ name: indexName, columnNames: columns }),
        );
      }
    }
  }

  async down(): Promise<void> {
    throw new Error('Audit migrations are forward-only to preserve the audit trail.');
  }
}
