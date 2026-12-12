# Procurement Management API

A backend API for an organization's procurement operations. The planned workflow covers supplier and product management, purchase requisitions, purchase orders, approvals, goods receipt, inventory movements, and audit history.

> **Current status (D26-T1 through D26-T4 preparation):** The Prisma model set, deterministic RBAC seed, SQL-only integrity constraints, and guarded local migration/backup scripts are defined. The first migration must still be generated and applied on the developer workstation against the verified disposable `procurement_db`; that database operation is not performed from this archive-preparation environment.

## Technology stack

- **Runtime:** Node.js `>=22.22.3`
- **Language and framework:** TypeScript, NestJS 11
- **Database:** PostgreSQL
- **Data access:** Prisma 7 with the PostgreSQL driver adapter (`@prisma/adapter-pg`)
- **Configuration:** `@nestjs/config` with Zod-based environment validation
- **Request validation:** `class-validator`, `class-transformer`, and a global NestJS `ValidationPipe`
- **API documentation:** Swagger/OpenAPI through `@nestjs/swagger`

## Architecture

The backend uses a **modular monolith**. Business capabilities are separated into NestJS modules within one deployable application; they are not independent microservices.

| Module        | Responsibility                                         |
| ------------- | ------------------------------------------------------ |
| `auth`        | Authentication and session-related functionality       |
| `users`       | User accounts and user-facing operations               |
| `suppliers`   | Supplier records and contacts                          |
| `products`    | Product catalog and categories                         |
| `procurement` | Requisitions, purchase orders, and approval workflows  |
| `inventory`   | Goods receipt, stock balances, and inventory movements |
| `audit`       | Audit history for important business actions           |
| `common`      | Cross-cutting concerns shared between modules          |
| `health`      | Process liveness and database readiness endpoints      |
| `prisma`      | Shared Prisma Client service and database access       |
| `config`      | Environment parsing and validation                     |

The domain modules are kept separate for maintainability, but they run in the same NestJS application and share the PostgreSQL database through Prisma. Microservices, message brokers, and distributed deployment are deliberately out of scope at this stage.

## Local setup

### Prerequisites

- Node.js `22.22.3` or newer (see the `engines` field in `package.json`).
- npm.
- A running PostgreSQL instance.
- A local database named `procurement_db`.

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

Edit `.env` and replace `CHANGE_ME` in `DATABASE_URL` with the password for your local PostgreSQL user. Keep `.env` local; it is ignored by Git. Never put real credentials in source code or commit them.

The application currently validates these variables:

| Variable       | Purpose                                                                          | Example/default                                                               |
| -------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `NODE_ENV`     | Runtime environment; accepted values are `development`, `test`, and `production` | `development`                                                                 |
| `PORT`         | HTTP port; must be an integer from 1 to 65535                                    | `3000`                                                                        |
| `DATABASE_URL` | PostgreSQL connection URL                                                        | `postgresql://postgres:CHANGE_ME@localhost:5432/procurement_db?schema=public` |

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
```

The build script generates Prisma Client before compiling the NestJS application.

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
- [Database migrations and deterministic seed](docs/database-migrations.md)
- [Query performance notes](docs/query-performance.md)
- [SQL practice guide](database/sql-practice/README.md)

## Security and contribution notes

- Keep real environment files and credentials out of Git. Update `.env.example` when the application's required environment variables change, using placeholders rather than real secrets.
- Do not edit an already-applied Prisma migration. Represent subsequent schema changes with new migrations.
- Keep the application modular, but do not introduce microservices or infrastructure without a demonstrated requirement.
- Add business behavior, DTOs, and tests within the relevant module as the project roadmap progresses.
