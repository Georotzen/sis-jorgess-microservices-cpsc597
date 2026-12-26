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

Before deploying against an existing grades database, schedule a maintenance
window, stop grade writes, and back up the database. The versioned TypeORM
migration runs on service startup, locks the grade table, and backfills the
revision atomically before the service accepts traffic. See
[database migration operations](../../docs/database-migrations.md).

The backfill orders existing records by their recorded timestamp and ID. It
preserves the prior timestamp-based ordering where timestamps differ, but cannot
recover the true order of records whose timestamps were already incorrect.
New development databases run the same versioned migrations before schema
synchronization; production synchronization remains disabled.
