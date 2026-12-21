# PostgreSQL Integration Testing

## Scope

The integration suite uses a real local PostgreSQL database, the real Prisma
migrations, the real NestJS application module, HTTP requests, and the actual
services. It is separate from the fast mocked unit tests.

The runner covers:

- Registration, login, password persistence, and duplicate-account rejection.
- Database-backed RBAC for buyer, approver, and warehouse users.
- Supplier, category, product, and supplier-offer HTTP endpoints.
- Requester-facing requisition creation, incremental draft item management,
  owner-scoped reads, submission, and cancellation through authenticated HTTP.
- HTTP requisition approval/rejection, purchase-order creation/approval, and
  goods receipt posting.
- Inventory movement/balance consistency and idempotent receipt replay.
- Requisition decision authorization, audit persistence, requester self-decision
  protection, and concurrent approval/rejection serialization.
- A PostgreSQL-triggered failure proving that receipt, movement, balance,
  audit, purchase-order state, and idempotency writes roll back together.

## Create the dedicated database

Create a separate, empty local database named exactly `procurement_db_test`.
Do not point it at the development database. When using the PostgreSQL Compose
service in [the Docker PostgreSQL guide](docker-postgres.md), create it inside
the container:

```powershell
docker compose exec postgres psql -U postgres -d postgres -c "CREATE DATABASE procurement_db_test OWNER postgres;"
```

For a native PostgreSQL server listening on port `5432`, use pgAdmin or run:

```powershell
createdb -h localhost -p 5432 -U postgres procurement_db_test
```

The database owner should be the user in `DATABASE_URL_TEST`. The requisition-audit and
inventory-movement rollback tests create and remove temporary trigger/function
pairs in the test database, so that
user must own the migrated tables and be allowed to create objects in `public`.
**Every integration run truncates all application rows in this dedicated
database. Never put personal or development data in it.**

Add this variable to your uncommitted `.env` file, using the credentials for
the test database:

```dotenv
DATABASE_URL_TEST="postgresql://postgres:YOUR_PASSWORD@localhost:5433/procurement_db_test?schema=public"
```

Keep the ordinary `DATABASE_URL` pointing at your development database. Never
commit `.env` or real database credentials.

## Safety guarantees

Use the project's required Node.js version (22.22.3 or newer) before running
the commands below. Before migrations, seeding, or cleanup, the runner validates
all of the following:

1. `DATABASE_URL_TEST` exists and is a PostgreSQL URL.
2. The URL explicitly selects `?schema=public`.
3. The host is `localhost`, `127.0.0.1`, or `::1`; remote hosts are refused.
4. The database name is exactly `procurement_db_test`.
5. The target is not the same database as `DATABASE_URL`. The guard is
   deliberately conservative: it rejects a matching database name even when
   the development URL uses another host alias, as well as matching local
   host/port/database combinations.
6. `NODE_ENV=production` is refused.
7. After connecting, PostgreSQL itself must report the expected database
   name. Native local PostgreSQL must report a loopback server address and its
   listening port must match the port in `DATABASE_URL_TEST`. A local Docker
   service may report its private bridge address only when
   `POSTGRES_TEST_ALLOW_CONTAINER_ADDRESS=true` is explicitly set in the
   private `.env`; in that case, the URL's published host port may differ from
   PostgreSQL's internal container listening port (for example, host `5433`
   mapped to container `5432`). GitHub Actions service containers are allowed
   by the runner's `GITHUB_ACTIONS=true` environment. In all cases,
   `DATABASE_URL_TEST` itself must still use a loopback host.
8. Before truncation, the `public` schema must contain exactly the expected
   application tables plus Prisma's `_prisma_migrations` table. Unknown or
   missing tables cause the runner to stop.

The runner never drops a database, schema, or table. It removes only the
specifically named temporary trigger/functions used by the requisition-audit and
inventory-movement rollback tests, then truncates a fixed allow-list of application tables with identity restart and
without `CASCADE`. An unknown dependent table therefore makes cleanup fail
rather than being silently truncated. It applies the checked-in Prisma
migrations and runs the deterministic RBAC seed. It repeats the allow-listed
cleanup after the test process exits, including when tests fail.
The next run also starts with cleanup, so a prior interrupted run is repeatable.

The NestJS integration process runs with `NODE_ENV=test`, receives the test
URL as `DATABASE_URL`, and ignores `.env` loading. This prevents the normal
application URL or a developer's Redis URL from leaking into the test app.

## Commands

Run the guard's no-database safety tests first:

```powershell
npm run test:integration:guard
```

Run the PostgreSQL-backed suite with either command:

```powershell
npm run test:integration
npm run test:e2e
```

`test:e2e` is an explicit alias for the same guarded PostgreSQL-backed HTTP
workflow; it does not introduce a second test runner or a separate test suite.

The GitHub Actions workflow runs this alias in a separate job backed by an
isolated PostgreSQL 18 service. The service health check must pass before job
steps start, and `scripts/wait-for-test-database.mjs` confirms that the
`procurement_db_test` connection is accepting queries. The existing integration
runner then generates Prisma Client, builds the Nest application, applies
`prisma migrate deploy`, seeds the deterministic RBAC baseline, runs the
HTTP/workflow integration tests, and clears its allow-listed application rows.
The CI account (`procurement_ci_test`) and password are disposable test-only
values, not development credentials. The CI workflow uploads sanitized test
and coverage logs as artifacts for 14 days.

Test commands are ordinary required workflow steps (not `continue-on-error`)
and are piped through `tee` with `set -o pipefail`. Therefore, a nonzero test
process exit remains a nonzero step exit and fails its job.

The integration command performs these steps automatically:

1. Validate the dedicated test database URL and actual PostgreSQL database identity.
2. Generate Prisma Client.
3. Build the Nest application with the Nest/TypeScript compiler. The integration
   spec itself runs under `tsx`, which is used only to load the test file; app
   modules are imported from `dist/` so Nest receives the real
   `emitDecoratorMetadata` output required for constructor dependency injection.
4. Apply pending migrations with `prisma migrate deploy`.
5. Clear application tables and apply the deterministic role/permission seed.
6. Run the real HTTP and workflow integration suite against the compiled app.
7. Clear application tables again while retaining migrations.

Run the existing fast tests separately with `npm run test:unit`. The integration
runner does not use or reset `DATABASE_URL`; only the child migration/seed/test
processes receive the validated test URL.

## Requisition workflow through HTTP

The integration workflow creates and submits requisitions through the same
authenticated requester HTTP endpoints used by clients. It verifies empty
draft creation, line addition/quantity update/removal, owner-scoped list/detail access,
requester isolation, submission, cancellation, and persisted audit events.
Approvers can read all requisitions and decide submitted records, while buyers
cannot see another requester's record and cannot approve/reject.

The main purchasing workflow then uses those HTTP-created requisitions for
approval, purchase-order creation and approval, and goods receipt posting. A
separate integration test verifies rejection, least-privilege authorization,
and the terminal rejected state; another sends competing approval/rejection
requests and verifies that exactly one decision and one audit event are
committed. PostgreSQL trigger tests force requisition-audit and
inventory-movement writes to fail and verify that the associated status,
receipt, inventory, order, audit, and idempotency writes roll back atomically.
