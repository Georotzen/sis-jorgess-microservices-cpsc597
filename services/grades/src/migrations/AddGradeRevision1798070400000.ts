import { TableIndex } from 'typeorm';
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddGradeRevision1798070400000 implements MigrationInterface {
  name = 'AddGradeRevision1798070400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('LOCK TABLE "grade_records" IN ACCESS EXCLUSIVE MODE');
    await queryRunner.query('CREATE SEQUENCE IF NOT EXISTS "grade_records_revision_seq"');
    await queryRunner.query(
      'ALTER TABLE "grade_records" ADD COLUMN IF NOT EXISTS "revision" bigint',
    );
    await queryRunner.query(`
      WITH ordered AS (
        SELECT "id",
               row_number() OVER (ORDER BY "changed_at", "id")
                 + COALESCE((SELECT MAX("revision") FROM "grade_records"), 0) AS revision
        FROM "grade_records"
        WHERE "revision" IS NULL
      )
      UPDATE "grade_records" AS grade
      SET "revision" = ordered.revision
      FROM ordered
      WHERE grade."id" = ordered."id"
        AND grade."revision" IS NULL
    `);
    await queryRunner.query(`
      SELECT setval(
        'grade_records_revision_seq',
        GREATEST(
          COALESCE((SELECT MAX("revision") FROM "grade_records"), 1),
          (SELECT last_value FROM "grade_records_revision_seq")
        ),
        EXISTS (SELECT 1 FROM "grade_records")
          OR (SELECT is_called FROM "grade_records_revision_seq")
      )
    `);
    await queryRunner.query(
      'ALTER SEQUENCE "grade_records_revision_seq" OWNED BY "grade_records"."revision"',
    );
    await queryRunner.query(`
      ALTER TABLE "grade_records"
        ALTER COLUMN "revision" SET DEFAULT nextval('grade_records_revision_seq'::regclass),
        ALTER COLUMN "revision" SET NOT NULL,
        ALTER COLUMN "changed_at" SET DEFAULT clock_timestamp()
    `);
    const index = new TableIndex({
      name: 'UQ_grade_records_revision',
      columnNames: ['revision'],
      isUnique: true,
    });
    const table = await queryRunner.getTable('grade_records');
    if (!table) {
      throw new Error('Cannot add the grade revision index before grade_records exists.');
    }
    if (!table.indices.some((existing) => existing.name === index.name)) {
      await queryRunner.createIndex('grade_records', index);
    }
  }

  async down(): Promise<void> {
    throw new Error('Grades revision migration is forward-only to preserve grade history.');
  }
}
