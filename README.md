# Procurement Management API

A backend API for an organization's procurement operations. The API supports supplier and catalogue management and procurement workflows, including requisition review, purchase-order approval, goods receipt, inventory movements, and audit history.

> **Current status:** Authentication and authorization, supplier and catalogue APIs, requisition drafting/submission/approval/rejection, purchase-order creation and approval, and atomic goods-receipt/inventory posting are implemented. Global JWT, role, and permission guards protect business routes. Purchase orders can only be created from approved requisitions; requisition and purchase-order decisions are restricted by separate permissions, requester self-decision is prohibited, order-line references and price snapshots are protected by database constraints, totals are calculated by the server, and important workflow actions are audited.

## Technology stack

- **Runtime:** Node.js `>=22.22.3`
- **Language and framework:** TypeScript, NestJS 11
- **Database:** PostgreSQL
- **Data access:** Prisma 7 with the PostgreSQL driver adapter (`@prisma/adapter-pg`)
- **Configuration:** `@nestjs/config` with Zod-based environment validation
- **Caching:** Redis cache-aside for product/category list and detail reads (optional `REDIS_URL`)
- **Authentication:** Node.js `crypto` (`scrypt` password hashing and HMAC-SHA-256 JWT signing)
- **Request validation:** `class-validator`, `class-transformer`, and a global NestJS `ValidationPipe`
- **API documentation:** Swagger/OpenAPI through `@nestjs/swagger`

## Architecture

The backend uses a **modular monolith**. Business capabilities are separated into NestJS modules within one deployable application; they are not independent microservices.

| Module        | Responsibility                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| `auth`        | Registration, password hashing, JWT issuance, refresh rotation/replay detection, and session revocation  |
| `users`       | User accounts and user-facing operations                                                                 |
| `suppliers`   | Supplier records and contacts                                                                            |
| `products`    | Product catalog and categories                                                                           |
| `procurement` | Requisitions, purchase orders, and approval workflows                                                    |
| `inventory`   | Goods receipts, stock balances, and inventory movements; receipt posting is transactional and idempotent |
| `audit`       | Audit history for important business actions                                                             |
| `common`      | Cross-cutting concerns shared between modules                                                            |
| `health`      | Process liveness and database readiness endpoints                                                        |
| `prisma`      | Shared Prisma Client service and database access                                                         |
| `config`      | Environment parsing and validation                                                                       |

The domain modules are kept separate for maintainability, but they run in the same NestJS application and share the PostgreSQL database through Prisma. Microservices, message brokers, and distributed deployment are deliberately out of scope at this stage.

## Local setup

### Prerequisites

- Node.js `22.22.3` or newer (see the `engines` field in `package.json`).
- npm.
- A running PostgreSQL instance.
- A local development database named `procurement_db`.
- A separate, empty local database named `procurement_db_test` if you intend to run PostgreSQL integration tests. Never use the development database for integration tests.
- Optional Redis instance for catalogue cache-aside behavior. Without Redis, catalogue reads bypass the cache.

### 1. Get the project and install dependencies

Run commands from the repository root:

```powershell
npm ci
```

Use `npm install` instead if you intentionally need to update the dependency lockfile. Keep `package.json` and `package-lock.json` together in commits.

### 2. Configure environment variables

Create your local environment file from the committed example:

```powershell
Copy-Item .env.example .env
```

Edit `.env` and replace `CHANGE_ME` in `DATABASE_URL` with the password for your local PostgreSQL user. Generate independent values for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` using the command shown in `.env.example`. Start Redis locally or remove/comment out `REDIS_URL` when you do not want to run Redis. `DATABASE_URL_TEST` is used only by the guarded integration-test runner; configure it only after creating the separate `procurement_db_test` database described in [integration testing](docs/integration-testing.md). Keep `.env` local; it is ignored by Git. Never put real credentials or signing secrets in source code or commit them.

The application currently validates these variables:

| Variable                                       | Purpose                                                                                                                                                                                                  | Example/default                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `NODE_ENV`                                     | Runtime environment: `development`, `test`, or `production`                                                                                                                                              | `development`                                                                      |
| `PORT`                                         | HTTP port, integer from 1 to 65535                                                                                                                                                                       | `3000`                                                                             |
| `REDIS_URL`                                    | Optional Redis URL for catalogue caching (`redis://` or `rediss://`)                                                                                                                                     | `redis://localhost:6379/0`                                                         |
| `GOODS_RECEIPT_OVER_RECEIPT_TOLERANCE_PERCENT` | Cumulative delivered-quantity tolerance above the ordered amount (0–100)                                                                                                                                 | `0` (strict ordered quantity)                                                      |
| `IDEMPOTENCY_KEY_TTL_SECONDS`                  | Completed receipt-key retention window (60–2592000 seconds)                                                                                                                                              | `86400` (24 hours)                                                                 |
| `DATABASE_URL`                                 | PostgreSQL connection URL for normal application use                                                                                                                                                     | `postgresql://postgres:CHANGE_ME@localhost:5432/procurement_db?schema=public`      |
| `DATABASE_URL_TEST`                            | Test-runner-only URL for the dedicated local integration database. It must target `procurement_db_test` on loopback and explicitly select `schema=public`; it is not used by normal application runtime. | `postgresql://postgres:CHANGE_ME@localhost:5432/procurement_db_test?schema=public` |
| `JWT_ACCESS_SECRET`                            | Unique access-token signing secret, at least 32 characters                                                                                                                                               | Generate a random 48-byte value                                                    |
| `JWT_REFRESH_SECRET`                           | Different refresh-token signing secret, at least 32 characters                                                                                                                                           | Generate another random 48-byte value                                              |
| `JWT_ACCESS_TTL_SECONDS`                       | Access-token lifetime in seconds (60–3600)                                                                                                                                                               | `900` (15 minutes)                                                                 |
| `JWT_REFRESH_TTL_SECONDS`                      | Refresh-token lifetime in seconds (300–2592000)                                                                                                                                                          | `604800` (7 days)                                                                  |

### 3. Generate Prisma Client

```powershell
npm run prisma:generate
```

The generated client is written to `src/generated/prisma/`. It is generated from `prisma/schema.prisma` and is excluded from Git; regenerate it after installing dependencies or changing the Prisma schema.

### 4. Apply database migrations and seed RBAC permissions

Apply the committed migration history, then seed the baseline roles and permissions:

```powershell
npm run db:deploy
npm run db:seed
```

Run `npm run db:seed` again after changes to the baseline permission codes or role grants. Requisition permissions separate creation, own-record reads, all-record reads, submission, cancellation, and approval. Buyers can manage only their own requisitions; approvers can inspect all requisitions and decide submitted records; admins receive every permission. The seed updates the canonical role-permission grants but does not create users or assign roles to newly registered accounts. The guarded integration runner applies migrations and the seed automatically to `procurement_db_test`.

### 5. Start the development server

```powershell
npm run start:dev
```

The API listens on `http://localhost:3000` by default. Change `PORT` in `.env` if another port is required.

### 6. Run local checks

```powershell
npm run typecheck
npm run build
npm run test:auth
npm run test:supplier-catalog
npm run test:procurement
npm run test:requisitions
npm run test:requisition-approval
npm run test:purchase-orders
npm run test:goods-receipts
npm run test:catalog-cache
npm run test:inventory
npm run test:http
npm run test:unit
npm run test:coverage
npm run test:e2e
npm run test:all
npm run format
npm run format:check
npm run check
```

The build and test scripts generate Prisma Client before running. `test:auth` covers authentication and authorization; `test:supplier-catalog` covers supplier and catalogue services, HTTP authorization, and Swagger examples; `test:procurement` runs requisition service/requester HTTP/approval HTTP, purchase-order, and status-transition regression suites; `test:requisitions` runs focused service and requester/approval HTTP tests for the requisition lifecycle; `test:requisition-approval` runs focused service and HTTP authorization tests for requisition decisions; `test:purchase-orders` runs focused purchase-order creation, authorization, and lifecycle-transition suites; `test:goods-receipts` covers receipt DTOs, service behavior, and HTTP authorization; `test:catalog-cache` covers Redis catalogue cache-aside behavior; and `test:inventory` runs the goods-receipt and catalogue-cache suites. `test:http` runs every focused HTTP controller/authorization spec; `test:unit` runs the complete fast Node.js test suite under `test/*.spec.ts`; `test:coverage` runs that suite with Node's built-in coverage reporting for `src/**/*.ts`, excluding generated Prisma Client files. `test:e2e` is the documented alias for the guarded PostgreSQL integration workflow, while `test:all` runs `check` (Prisma validation, TypeScript checking, and all fast unit tests) followed by that database-backed suite. `format` applies Prettier to TypeScript files and the Prisma CLI formatter to `schema.prisma`; `format:check` checks both without modifying files. The Prisma schema is intentionally handled by `prisma format`, not by Prettier’s built-in parsers.

## PostgreSQL Docker service

The local PostgreSQL 18 Compose service uses the named volume
`procurement-postgres-data`, so its database files survive container restarts
and recreation. It maps to `localhost:5433` by default to avoid a conflict with
an existing native PostgreSQL service. See [the Docker PostgreSQL guide](docs/docker-postgres.md)
for setup, persistence verification, and `docker exec`/logs/process-inspection
commands.

GitHub Actions runs the unit suite with coverage and builds the NestJS application in one job, then provisions an isolated PostgreSQL 18 service for the guarded integration/E2E workflow. Sanitized test and coverage logs are uploaded as workflow artifacts. See [the integration-testing guide](docs/integration-testing.md) for the CI database safeguards.

## PostgreSQL integration testing

The fast unit tests use service-boundary mocks. The integration suite is separate: it builds the NestJS application with the TypeScript/Nest compiler, starts the compiled application, sends real HTTP requests, and uses a real local PostgreSQL database through Prisma 7 and `@prisma/adapter-pg`.

Use `npm run test:e2e` as the public alias for `npm run test:integration`; use `npm run test:all` to run fast unit tests and then the PostgreSQL-backed suite.

### Create the dedicated test database

Create an empty database named exactly `procurement_db_test`. When using the
PostgreSQL Compose service, create it inside the container:

```powershell
docker compose exec postgres psql -U postgres -d postgres -c "CREATE DATABASE procurement_db_test OWNER postgres;"
```

For native PostgreSQL listening on port `5432`, use pgAdmin or run:

```powershell
createdb -h localhost -p 5432 -U postgres procurement_db_test
```

Add the test connection to your uncommitted `.env` file. Use host port `5433`
for the Compose service shown above, or `5432` for native PostgreSQL:

```dotenv
DATABASE_URL_TEST="postgresql://postgres:YOUR_PASSWORD@localhost:5433/procurement_db_test?schema=public"
```

Keep `DATABASE_URL` pointing to `procurement_db`. Do not use the development database as the integration target. The test database user must own the migrated tables and be allowed to create objects in `public`, because the requisition-audit and inventory-movement rollback integration tests create and remove temporary trigger/function pairs in the test database.

### Safety and cleanup behavior

Run the safety checks before the integration suite:

```powershell
npm run test:integration:guard
```

The guard tests the runner's refusal rules without connecting to or modifying a database. The integration runner then independently validates its target before migrations, seeding, or cleanup. It refuses to proceed unless:

- `DATABASE_URL_TEST` is a PostgreSQL URL targeting the exact database name `procurement_db_test`.
- The URL explicitly selects `?schema=public` and does not contain unsupported connection overrides or duplicate schema parameters.
- The host is local (`localhost`, `127.0.0.1`, or `::1`); remote hosts are refused.
- The test target is different from `DATABASE_URL`. The check is deliberately conservative and also rejects a matching database name through another host alias.
- `NODE_ENV=production` is not active.
- After connecting, PostgreSQL reports the expected database name and configured port. Native local PostgreSQL must report a loopback server address; a local Docker service needs the explicit `POSTGRES_TEST_ALLOW_CONTAINER_ADDRESS=true` opt-in because it may report its private bridge address. GitHub Actions allows the service-container address only in its own runner environment. The database URL itself must always remain loopback-only.
- The `public` schema contains the expected application tables and `_prisma_migrations`; unexpected or missing tables cause the runner to stop before truncation.

**Every integration run clears application data in `procurement_db_test`. Never store development, personal, or otherwise valuable data in this database.** The runner does not drop the database, schema, or tables. It truncates only a fixed allow-list of application tables with identity restart and without `CASCADE`; unexpected dependent tables cause cleanup to fail rather than being silently removed. It also removes only the specifically named temporary trigger/function pairs used by the requisition-audit and inventory-movement rollback tests. Cleanup runs before fixtures are seeded and again after the integration process exits, including when tests fail. Migration history is retained.

The runner applies checked-in Prisma migrations with `prisma migrate deploy`, runs the deterministic RBAC seed, and then executes the integration suite. The seed creates the baseline roles and permissions (currently 4 roles, 21 permissions, and 40 role-permission grants); it does not create default users, passwords, or refresh tokens. The test application process runs with `NODE_ENV=test`, receives the validated test URL as `DATABASE_URL`, and does not inherit the development Redis URL.

### Run the integration suite

```powershell
npm run test:integration
```

The command runs the guard first and then performs these steps:

1. Validate `DATABASE_URL_TEST` and the actual PostgreSQL database identity.
2. Generate Prisma Client.
3. Build the NestJS application with the Nest/TypeScript compiler so emitted decorator metadata is available for Nest dependency injection. The integration spec loads application modules from `dist/`; it does not import application modules from `src/` through `tsx`.
4. Apply pending migrations with `prisma migrate deploy`.
5. Clear the allow-listed application tables and apply the deterministic RBAC seed.
6. Run real HTTP and database-backed integration tests.
7. Clear application rows again, retaining the database, schema, tables, and migration history.

The integration suite covers registration/login and duplicate-account handling; database-backed RBAC and supplier/catalogue endpoints; requester-facing requisition creation, draft item add/update/remove, owner-scoped reads, submission, cancellation, approval/rejection and audit persistence through authenticated HTTP; concurrent decision protection; purchase-order creation/approval and goods receipt; inventory movement/balance consistency; idempotent receipt replay; and PostgreSQL transaction rollback when a requisition-audit or inventory-movement insert is forced to fail. The complete requisition-to-receipt workflow now starts through the public HTTP API rather than calling the requisition service directly.

## Authentication and authorization

With the application running, the authentication module exposes:

| Method | URL              | Purpose                                                                                              |
| ------ | ---------------- | ---------------------------------------------------------------------------------------------------- |
| `POST` | `/auth/register` | Create an account. The password is stored as a salted scrypt hash, never as plaintext.               |
| `POST` | `/auth/login`    | Verify credentials and issue an access JWT plus a refresh JWT.                                       |
| `POST` | `/auth/refresh`  | Rotate a refresh JWT, revoke the old session, and issue a new token pair.                            |
| `POST` | `/auth/logout`   | Revoke the refresh session represented by the supplied refresh JWT.                                  |
| `GET`  | `/users/me`      | Return the authenticated user and current database-backed roles/permissions. Requires an access JWT. |

Registration and login accept `email` and `password`. Emails are normalized to lowercase. Passwords must contain 12–128 characters. Login rejects unknown, inactive, and password-mismatch accounts with the same `401` response.

Access JWTs are signed with `JWT_ACCESS_SECRET`; refresh JWTs use the separate `JWT_REFRESH_SECRET`. Both use HS256 and include issuer, audience, subject, token type, issue time, expiry, and a unique token ID. Login and refresh store only a SHA-256 digest of each refresh JWT in `refresh_sessions`, along with its expiry and available user-agent/IP metadata. The raw refresh token is returned only in the HTTP response.

Send `POST /auth/refresh` with `{ "refreshToken": "<current-refresh-token>" }` to rotate a session. The old session is revoked and its `replaced_by_session_id` points to the new session. Rotation is serialized with a PostgreSQL row lock inside a transaction, so concurrent attempts cannot both succeed. Reuse of a previously rotated token is treated as a replay: all of that user’s still-active refresh sessions are revoked. Send the same JSON shape to `POST /auth/logout` to revoke the represented session and any sessions rotated from it; independent sessions on other devices remain signed in. Both endpoints return `401` for invalid, expired, or revoked tokens.

Logout revokes refresh-token renewal for that session. Already-issued access JWTs remain cryptographically valid until expiry, but every protected request reloads the account status and roles/permissions from PostgreSQL. The global `JwtAuthGuard` rejects inactive/deleted accounts; role and permission changes are effective on the next request. This does not invalidate the JWT cryptographically or add an access-token denylist.

The scrypt hash format stores its algorithm parameters and random salt with the derived key, allowing password verification without storing the original password. Keep the two JWT secrets private and independently generated.

The global guards require a Bearer access JWT on all matched routes unless they are explicitly decorated with `@Public()`. Use `@Roles(...)` for direct role restrictions, `@Permissions(...)` to require all listed permission codes, `@AnyPermissions(...)` to require at least one, and `@CurrentUser()` to access the authenticated principal. The role/permission assignments are read from PostgreSQL for every protected request. See [authentication and authorization policies](docs/authorization.md) for the role-to-permission matrix and ownership rules.

## Supplier and catalogue API

The supplier and catalogue modules expose protected CRUD-style endpoints for suppliers, supplier contacts, categories, products, and supplier-specific product offers. The endpoint matrix, filters, pagination format, archive rules, and error envelope are documented in [the supplier and catalogue API guide](docs/catalog-api.md). These routes use the existing `suppliers.*` and `catalog.*` RBAC permissions. Product/category list and detail reads use an optional 60-second Redis cache; successful catalogue mutations invalidate the shared cache generation. See [Redis catalogue cache](docs/catalog-cache.md).

## Goods receipt and inventory posting

Warehouse users submit receipts through `POST /purchase-orders/:purchaseOrderId/goods-receipts` with a required `Idempotency-Key` header. Accepted and rejected quantities are validated cumulatively against purchase-order lines; only accepted quantities create inventory movements and increase stock. Receipt creation, items, movements, balances, purchase-order state, audit records, and the persisted idempotency response commit in one PostgreSQL transaction. The key is scoped to the authenticated receiver and purchase order, and a different payload under an unexpired key returns `409 Conflict`. See [goods receipt and inventory posting](docs/goods-receipt-workflow.md).

## API documentation and health checks

With the application running in a non-production environment:

| Purpose            | Method | URL                                  |
| ------------------ | ------ | ------------------------------------ |
| Swagger UI         | `GET`  | `http://localhost:3000/docs`         |
| OpenAPI JSON       | `GET`  | `http://localhost:3000/docs-json`    |
| API liveness       | `GET`  | `http://localhost:3000/health`       |
| Database readiness | `GET`  | `http://localhost:3000/health/ready` |

- `GET /health` confirms that the API process is running. It does not prove that PostgreSQL is reachable.
- `GET /health/ready` executes a lightweight query against PostgreSQL. It returns a successful response when the database is reachable and HTTP `503 Service Unavailable` when it is not.
- Swagger UI and its OpenAPI JSON endpoint are intentionally disabled when `NODE_ENV=production`.

Global DTO validation transforms incoming payloads, removes no unknown properties silently, and rejects non-whitelisted properties. DTO-specific validation rules are added with the corresponding endpoints.

## Database and SQL learning materials

The SQL exercises under `database/sql-practice/` and their supporting notes are preserved as learning/reference material. They are not run automatically by NestJS and are not applied to the application database during startup.

The Prisma schema and committed Prisma migrations are the application schema source of truth. The SQL-practice scripts remain preserved reference material and must not be replayed over the Prisma-managed application schema. See [database migrations and seed](docs/database-migrations.md) for the guarded first-migration workflow. The RBAC seed creates baseline roles and permissions only; it does not create a default user or credential.

## Existing project documentation

- [Initial database design](docs/database-design.md)
- [Entity relationship diagram](docs/erd.md)
- [Normalization decisions](docs/normalization-decisions.md)
- [Prisma schema decisions](docs/prisma-schema-decisions.md)
- [Procurement status transitions](docs/procurement-status-transitions.md)
- [Requisition workflow and approval](docs/requisition-workflow.md)
- [Purchase-order workflow, roles, segregation of duties, and audit events](docs/purchase-order-workflow.md)
- [Goods receipt and inventory posting](docs/goods-receipt-workflow.md)
- [Redis catalogue cache](docs/catalog-cache.md)
- [Database migrations and deterministic seed](docs/database-migrations.md)
- [PostgreSQL Docker service and named-volume persistence](docs/docker-postgres.md)
- [PostgreSQL integration testing and database safety](docs/integration-testing.md)
- [Unit-testing strategy](docs/testing-unit-strategy.md)
- [Query performance notes](docs/query-performance.md)
- [SQL practice guide](database/sql-practice/README.md)
- [Published Docker image and deployment](docs/docker-image.md)

## Security and contribution notes

- Keep real environment files and credentials out of Git. Update `.env.example` when the application's required environment variables change, using placeholders rather than real secrets.
- Do not edit an already-applied Prisma migration. Represent subsequent schema changes with new migrations.
- Keep the application modular, but do not introduce microservices or infrastructure without a demonstrated requirement.
- Add business behavior, DTOs, and tests within the relevant module as the project roadmap progresses.

## Purchase requisition API and authorization

The requester-facing lifecycle is exposed through authenticated HTTP endpoints:

| Method   | URL                                                   | Permission                                         |
| -------- | ----------------------------------------------------- | -------------------------------------------------- |
| `GET`    | `/purchase-requisitions`                              | `requisitions.read.own` or `requisitions.read.all` |
| `GET`    | `/purchase-requisitions/:requisitionId`               | `requisitions.read.own` or `requisitions.read.all` |
| `POST`   | `/purchase-requisitions`                              | `requisitions.create`                              |
| `POST`   | `/purchase-requisitions/drafts`                       | `requisitions.create`                              |
| `POST`   | `/purchase-requisitions/:requisitionId/items`         | `requisitions.create`                              |
| `PATCH`  | `/purchase-requisitions/:requisitionId/items/:itemId` | `requisitions.create`                              |
| `DELETE` | `/purchase-requisitions/:requisitionId/items/:itemId` | `requisitions.create`                              |
| `POST`   | `/purchase-requisitions/:requisitionId/submit`        | `requisitions.submit`                              |
| `POST`   | `/purchase-requisitions/:requisitionId/cancel`        | `requisitions.cancel`                              |
| `POST`   | `/purchase-requisitions/:requisitionId/approve`       | `requisitions.approve`                             |
| `POST`   | `/purchase-requisitions/:requisitionId/reject`        | `requisitions.approve`                             |

The list endpoint accepts `page`, `pageSize`, `sortBy`, `sortOrder`, and `status` query parameters. `status` supports `draft`, `submitted`, `approved`, `rejected`, and `cancelled`. Results are sorted by creation date descending by default. The controller derives the requester ID from the authenticated principal. Users with only `requisitions.read.own` see their own records; users with `requisitions.read.all` can inspect all records. A non-owned requisition is returned as `404` to avoid disclosing whether another user's record exists.

Only `buyer` and `admin` receive the baseline create/submit/cancel grants. Buyers are restricted to their own requisitions for reads. `approver` and `admin` receive read-all and approval grants. Warehouse users cannot read or modify requisitions. The client cannot supply a requester ID, actor ID, status, price, or calculated total in a requisition payload.

Successful submission, cancellation, approval, and rejection append an `AuditLog` event in the same PostgreSQL transaction as the status change. If the audit write fails, the state transition rolls back. The approval/rejection service also prevents a requester from deciding their own requisition, even if they hold multiple roles. See [the requisition workflow guide](docs/requisition-workflow.md), [copy-ready HTTP request examples](docs/api-examples/purchase-requisitions.http), and [authorization policy](docs/authorization.md).

## Purchase-order workflow

- Create a draft order from an **approved** requisition: `POST /purchase-requisitions/:requisitionId/purchase-orders` (`purchase_orders.manage`).
- Submit a draft for approval: `POST /purchase-orders/:purchaseOrderId/submit-for-approval` (`purchase_orders.manage`).
- Approve or reject a pending order: `POST /purchase-orders/:purchaseOrderId/approve` or `/reject` (`purchase_orders.approve`).
- Cancel an order before issue: `POST /purchase-orders/:purchaseOrderId/cancel` (`purchase_orders.manage`).

Order lines preserve the supplier/product/requisition references, ordered
quantity, and supplier-offer unit-price snapshot. The authenticated buyer or
admin is recorded as the order creator, and creators cannot approve their own
orders. A
PostgreSQL trigger rejects line updates and deletes. The response includes
server-calculated `lineTotal` values and `totalAmount`; clients cannot provide
prices or totals. See [purchase-order validation](docs/purchase-order-validation.md)
and [the purchase-order workflow guide](docs/purchase-order-workflow.md) for
quantity reservation, role boundaries, state transitions, and audit rules.

Run `npm run test:purchase-orders` for the focused purchase-order creation, server-side calculation, lifecycle, immutability-migration, and HTTP authorization tests. Run `npm run test:procurement` to include requisition regression coverage as well. Run `npm run test:unit` for the complete fast test suite, `npm run test:coverage` for coverage reporting, and `npm run test:integration` for the guarded PostgreSQL-backed HTTP/workflow suite.
