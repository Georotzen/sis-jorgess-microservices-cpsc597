# Database migrations

The identity, student-profile, enrollment, grades, and audit services each own
their database schema and versioned TypeORM migrations under
`services/<service>/src/migrations`.

Each service runs its pending migrations while its TypeORM data source starts.
The service does not become ready until migrations finish. In production,
`synchronize` remains disabled; migrations are the only application-managed
schema creation and upgrade path. Development keeps synchronization enabled
after migrations to preserve the existing workflow.

The database account used by a service must be allowed to create and alter its
schema, including tables, indexes, enum types, sequences, and (where not already
installed) the `uuid-ossp` extension. Enrollment's
active-enrollment migration fails if duplicate active records exist; inspect
and resolve them before deployment. The grades revision migration takes an
exclusive lock and backfills existing rows, so deployments to an existing
grades database require a backup, a maintenance window, and stopped grade
writes. Its historical order is inferred from `changed_at` and `id`.

Run one new instance per service/database while pending migrations are being
applied. Once the service is ready, it can be scaled normally. The SQL files
retained in enrollment and grades migrations directories predate this runner;
do not apply those files separately. Their schema changes are included in the
versioned TypeORM migrations. Migrations are forward-only to protect persisted
records; fix or reverse a schema change with a new migration rather than
reverting one.
