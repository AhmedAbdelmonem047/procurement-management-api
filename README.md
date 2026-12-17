# Procurement Management API

A backend API for an organization's procurement operations. The API supports supplier and catalogue management and procurement workflows, with the broader domain model also covering goods receipt, inventory movements, and audit history.

> **Current status:** Authentication and authorization, supplier and catalogue APIs, requisition and purchase-order workflows, and atomic goods-receipt/inventory posting are implemented. Global JWT, role, and permission guards protect business routes. Purchase orders can only be created from approved requisitions; order-line references and price snapshots are protected by database constraints, totals are calculated by the server, and approval/cancellation/receiving actions are audited.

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
- A local database named `procurement_db`.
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

Edit `.env` and replace `CHANGE_ME` in `DATABASE_URL` with the password for your local PostgreSQL user. Generate independent values for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` using the command shown in `.env.example`. Start Redis locally or remove/comment out `REDIS_URL` when you do not want to run Redis. Keep `.env` local; it is ignored by Git. Never put real credentials or signing secrets in source code or commit them.

The application currently validates these variables:

| Variable                                       | Purpose                                                                  | Example/default                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `NODE_ENV`                                     | Runtime environment: `development`, `test`, or `production`              | `development`                                                                 |
| `PORT`                                         | HTTP port, integer from 1 to 65535                                       | `3000`                                                                        |
| `REDIS_URL`                                    | Optional Redis URL for catalogue caching (`redis://` or `rediss://`)     | `redis://localhost:6379/0`                                                    |
| `GOODS_RECEIPT_OVER_RECEIPT_TOLERANCE_PERCENT` | Cumulative delivered-quantity tolerance above the ordered amount (0–100) | `0` (strict ordered quantity)                                                 |
| `IDEMPOTENCY_KEY_TTL_SECONDS`                  | Completed receipt-key retention window (60–2592000 seconds)              | `86400` (24 hours)                                                            |
| `DATABASE_URL`                                 | PostgreSQL connection URL                                                | `postgresql://postgres:CHANGE_ME@localhost:5432/procurement_db?schema=public` |
| `JWT_ACCESS_SECRET`                            | Unique access-token signing secret, at least 32 characters               | Generate a random 48-byte value                                               |
| `JWT_REFRESH_SECRET`                           | Different refresh-token signing secret, at least 32 characters           | Generate another random 48-byte value                                         |
| `JWT_ACCESS_TTL_SECONDS`                       | Access-token lifetime in seconds (60–3600)                               | `900` (15 minutes)                                                            |
| `JWT_REFRESH_TTL_SECONDS`                      | Refresh-token lifetime in seconds (300–2592000)                          | `604800` (7 days)                                                             |

### 3. Generate Prisma Client

```powershell
npm run prisma:generate
```

The generated client is written to `src/generated/prisma/`. It is generated from `prisma/schema.prisma` and is excluded from Git; regenerate it after installing dependencies or changing the Prisma schema.

### 4. Start the development server

```powershell
npm run start:dev
```

The API listens on `http://localhost:3000` by default. Change `PORT` in `.env` if another port is required.

### 5. Run local checks

```powershell
npm run typecheck
npm run build
npm run test:auth
npm run test:supplier-catalog
npm run test:procurement
npm run test:purchase-orders
npm run test:inventory
```

The build and test scripts generate Prisma Client before running. `test:auth` covers authentication and authorization; `test:supplier-catalog` covers supplier and catalogue services, HTTP authorization, and Swagger examples; `test:procurement` runs the requisition and purchase-order regression suites; `test:purchase-orders` runs the focused purchase-order, authorization, and lifecycle-transition suites; and `test:inventory` covers receipt posting/idempotency rollback behavior and catalogue cache-aside behavior.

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
- [Purchase-order workflow, roles, segregation of duties, and audit events](docs/purchase-order-workflow.md)
- [Goods receipt and inventory posting](docs/goods-receipt-workflow.md)
- [Redis catalogue cache](docs/catalog-cache.md)
- [Database migrations and deterministic seed](docs/database-migrations.md)
- [Query performance notes](docs/query-performance.md)
- [SQL practice guide](database/sql-practice/README.md)

## Security and contribution notes

- Keep real environment files and credentials out of Git. Update `.env.example` when the application's required environment variables change, using placeholders rather than real secrets.
- Do not edit an already-applied Prisma migration. Represent subsequent schema changes with new migrations.
- Keep the application modular, but do not introduce microservices or infrastructure without a demonstrated requirement.
- Add business behavior, DTOs, and tests within the relevant module as the project roadmap progresses.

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

Run `npm run test:purchase-orders` for the focused purchase-order creation, server-side calculation, lifecycle, immutability-migration, and HTTP authorization tests. Run `npm run test:procurement` to include requisition regression coverage as well.
