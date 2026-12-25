# Enrollment Service

TODO: describe responsibilities, endpoints, and database ownership for the enrollment service.

## Tests

`pnpm --filter @sis/enrollment test` type-checks the source and tests before
running Jest. The integration test requires PostgreSQL and RabbitMQ.
Configure `TEST_DATABASE_HOST`, `TEST_DATABASE_PORT`, `TEST_DATABASE_USER`,
`TEST_DATABASE_PASSWORD`, `TEST_DATABASE_NAME`, and `RABBITMQ_URL` to use
disposable test services. The test drops the schema in the configured database;
never point it at a database containing data you need.

## Active enrollment uniqueness

A student may have historical dropped or completed records for a section, but
only one pending, enrolled, or waitlisted record. New development databases
receive the partial unique index through TypeORM synchronization.

Before restarting the service against any existing database, back it up and
check for duplicate active records. Development synchronization attempts to
create the index at startup and will fail if duplicates remain. For production,
schedule a maintenance window before making schema changes:

```sql
SELECT student_id, course_section_id, COUNT(*)
FROM enrollments
WHERE status IN ('pending', 'enrolled', 'waitlisted')
GROUP BY student_id, course_section_id
HAVING COUNT(*) > 1;
```

Resolve any duplicates and reconcile section counts before applying
`migrations/20261224-active-enrollment-unique.sql` with `psql` against the
enrollment database. Do not remove historical records automatically. Production
disables TypeORM synchronization, so deploying the service alone does not apply
the index. The index creation fails if duplicate active records remain.
