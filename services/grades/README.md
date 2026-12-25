# Grades Service

TODO: describe responsibilities, endpoints, and database ownership for the grades service.

## Tests

`pnpm --filter @sis/grades test` type-checks the source and tests before
running Jest. The integration test requires PostgreSQL and RabbitMQ.
Configure `TEST_DATABASE_HOST`, `TEST_DATABASE_PORT`, `TEST_DATABASE_USER`,
`TEST_DATABASE_PASSWORD`, `TEST_DATABASE_NAME`, and `RABBITMQ_URL` to use
disposable test services. The test drops the schema in the configured database;
never point it at a database containing data you need.

## Grade history ordering

Grade corrections use a database-generated revision allocated while holding the
student/section advisory lock. Timestamps remain available for display but do
not determine correction order.

Before restarting the updated service against an existing grades database,
schedule a maintenance window, stop grade writes, back up the database, and
apply `migrations/20261224-grade-revision.sql` using `psql` against that
database. This is required in development as well as production: automatic
schema synchronization cannot safely backfill historical order. The script
locks the grade table and runs atomically. Startup refuses to synchronize an
existing grade table without the revision column, avoiding an unsafe automatic
backfill.

The backfill orders existing records by their recorded timestamp and ID. It
preserves the prior timestamp-based ordering where timestamps differ, but cannot
recover the true order of records whose timestamps were already incorrect.
New development databases receive the revision column through synchronization;
production synchronization is disabled, so existing production databases
require the script before deploying the updated service.
