DO $$
BEGIN
  LOCK TABLE "grade_records" IN ACCESS EXCLUSIVE MODE;
  CREATE SEQUENCE "grade_records_revision_seq";
  ALTER TABLE "grade_records" ADD COLUMN "revision" bigint;

  WITH ordered AS (
    SELECT "id", row_number() OVER (ORDER BY "changed_at", "id") AS revision
    FROM "grade_records"
  )
  UPDATE "grade_records" AS grade
  SET "revision" = ordered.revision
  FROM ordered
  WHERE grade."id" = ordered."id";

  PERFORM setval(
    'grade_records_revision_seq',
    COALESCE((SELECT MAX("revision") FROM "grade_records"), 1),
    EXISTS (SELECT 1 FROM "grade_records")
  );
  ALTER SEQUENCE "grade_records_revision_seq" OWNED BY "grade_records"."revision";
  ALTER TABLE "grade_records"
    ALTER COLUMN "revision" SET DEFAULT nextval('grade_records_revision_seq'::regclass),
    ALTER COLUMN "revision" SET NOT NULL,
    ALTER COLUMN "changed_at" SET DEFAULT clock_timestamp();
  CREATE UNIQUE INDEX "UQ_grade_records_revision" ON "grade_records" ("revision");
END $$;
