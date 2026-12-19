# Unit-testing strategy

## Test runner and commands

The project uses Node.js's built-in `node:test` runner with TypeScript loaded
through `tsx`. It intentionally does not use Jest. Assertions use
`node:assert/strict`, and suites are stored in `test/*.spec.ts`.

```powershell
npm run test:unit
npm run test:requisitions
npm run test:auth
npm run test:supplier-catalog
npm run test:procurement
npm run test:goods-receipts
npm run test:catalog-cache
npm run test:inventory
npm run test:coverage
npm run test:http
npm run format:check
npm run check
npm run test:e2e
npm run test:all
```

`npm run test:unit` is the complete fast suite. Focused commands are useful
while changing a single domain area. `npm run test:coverage` uses Node's
built-in test coverage instrumentation and excludes generated Prisma Client
files from the source coverage set.

## Test boundaries

Fast tests do not connect to PostgreSQL or Redis. Prisma is replaced at the
service boundary with deterministic test doubles. Redis cache tests use a
controlled cache client/double. This keeps business-rule and failure-path
checks repeatable and independent of local infrastructure.

Where Nest dependency injection matters, tests use a `TestingModule` or an
explicitly configured Nest application. HTTP authorization tests run the
actual controller and production guards with a deterministic JWT service and
a database-user stub. The PostgreSQL integration runner builds the real
application with the Nest/TypeScript compiler before loading it, so Nest's
decorator metadata is preserved.

## What belongs in unit tests

- DTO validation, unknown-field rejection, integer and BIGINT boundaries.
- Service invariants, state transitions, ownership checks, draft line add/update/remove,
  and permission boundaries at the service/controller boundary.
- Prisma call arguments, transaction sequencing, row-lock ordering, and
  rollback behavior simulated by rejected mock operations.
- Cache hits, misses, invalidation, and cache bypass behavior.
- Error mapping and edge cases that do not require PostgreSQL semantics.

## What belongs in integration tests

Unit tests do not prove actual SQL constraints, transaction isolation, row
locks, database triggers, Prisma migrations, or persisted state across HTTP
requests. Those guarantees are tested by `npm run test:integration` (also
available as `npm run test:e2e`) against the guarded local
`procurement_db_test` database. See [PostgreSQL integration testing](integration-testing.md).

## Completion commands

Use the following before merging an implementation/testing change:

```powershell
npm run check
npm run test:e2e
```

`npm run check` validates the Prisma schema, TypeScript types, and the complete
fast test suite. Run `npm run format:check` separately to verify Prettier
formatting without modifying files. `npm run test:e2e` runs the separate guarded
PostgreSQL-backed HTTP/workflow suite, and `npm run test:all` runs both suites. The integration runner
will truncate application rows in `procurement_db_test`; it never targets the
ordinary development database when the safety checks are configured correctly.
