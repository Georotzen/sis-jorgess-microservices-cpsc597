# Enrollment Service

TODO: describe responsibilities, endpoints, and database ownership for the enrollment service.

## Tests

`pnpm --filter @sis/enrollment test` type-checks the source and tests before
running Jest. The integration test requires PostgreSQL and RabbitMQ.
Configure `TEST_DATABASE_HOST`, `TEST_DATABASE_PORT`, `TEST_DATABASE_USER`,
`TEST_DATABASE_PASSWORD`, `TEST_DATABASE_NAME`, and `RABBITMQ_URL` to use
disposable test services. The test drops the schema in the configured database;
never point it at a database containing data you need.
