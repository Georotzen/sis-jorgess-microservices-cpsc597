# Gateway Service

TODO: describe responsibilities, endpoints, and database ownership for the gateway service.

## Tests

`pnpm --filter @sis/gateway test` type-checks the source and tests before
running Jest. The Jest transform uses Node16 module resolution with isolated
modules; the separate type check preserves type checking.
