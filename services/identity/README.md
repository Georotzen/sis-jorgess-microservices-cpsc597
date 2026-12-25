# Identity Service

TODO: describe responsibilities, endpoints, and database ownership for the identity service.

## Tests

`pnpm --filter @sis/identity test` type-checks the source and tests before
running Jest. The Jest transform uses Node16 module resolution with isolated
modules; the separate type check preserves type checking.
