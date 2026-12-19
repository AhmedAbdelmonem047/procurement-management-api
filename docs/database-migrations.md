# Database migrations and deterministic seed

## Source of truth

`prisma/schema.prisma` and the committed `prisma/migrations/` folder define
the application database schema. Files in `database/sql-practice/`
are preserved as learning/reference material. Do not run `setup.sql` or replay
the SQL-practice scripts against the application database after the first Prisma
migration has been applied.

## Seed scope

`prisma/seed.ts` inserts the baseline RBAC roles, permission codes, and
role-permission grants. It is safe to run repeatedly and applies the role
migration plus the canonical role-permission baseline in a single transaction.
Assignments from the previous
`requester`, `procurement_manager`, and `catalog_manager` roles are moved to
`buyer`; `receiver` assignments move to `warehouse`. Grants on the four
canonical roles are replaced with the exact baseline matrix; unrelated custom
roles are left untouched. It deliberately creates no users, passwords, refresh
tokens, suppliers, or product fixtures. Create real user accounts through
the authentication workflow rather than committing a default credential.

Prisma ORM 7 runs the seed only when `prisma db seed` is invoked explicitly;
`migrate dev` and `migrate reset` do not trigger it automatically.

## One-time local setup (Windows / PowerShell)

Prerequisites: Node.js `22.22.3` or newer, npm, PostgreSQL client tools
(`pg_dump` and `pg_restore`) on `PATH`, a disposable local PostgreSQL database
named `procurement_db`, and a private `.env` containing `DATABASE_URL`.

1. Review the working tree and make sure the SQL-practice material and
   database-design notes you intend to keep are committed before changing the
   local database:

   ```powershell
   git status --short
   git diff -- database/sql-practice docs
   ```

   Stage and commit reviewed changes using your normal branch workflow.

2. Create a custom-format backup. The script refuses any host other than
   localhost/127.0.0.1/::1 and any database name other than `procurement_db`:

   ```powershell
   .\scripts\backup-local-db.ps1
   ```

   Verify the backup archive before resetting:

   ```powershell
   pg_restore --list .\backups\procurement_db-before-prisma-YYYYMMDD-HHMMSS.dump
   ```

   Use the actual filename printed by the backup script. Keep the dump outside
   Git; `backups/` is ignored.

3. Generate the initial migration from the Prisma schema, then append the
   SQL-only PostgreSQL CHECK constraints, composite receipt-item FK, and
   partial unique index:

   ```powershell
   .\scripts\prepare-initial-migration.ps1
   ```

   The script first runs `prisma validate`. It then uses Prisma 7's
   `migrate diff --from-empty --to-schema ... --script` command to create
   `prisma/migrations/0_init/migration.sql`. Review that file and confirm it
   creates the expected tables, keys, indexes, and custom SQL constraints.

4. Only after verifying the backup and confirming that `procurement_db` is
   disposable, reset and apply the migration:

   ```powershell
   .\scripts\reset-local-db.ps1 -ConfirmDisposable
   ```

   The script checks the `.env` target, requires the initial migration and a
   backup file, and asks for the exact confirmation `RESET procurement_db`.
   It runs `npx prisma migrate reset` without `--force`.

5. Seed the deterministic RBAC baseline and verify migration status:

   ```powershell
   npm run db:seed
   npm run db:status
   ```

6. Verify all expected foreign keys, primary/unique keys, validated CHECK constraints,
   the partial unique contact index, and the deterministic seed counts directly in PostgreSQL:

   ```powershell
   psql -h localhost -p 5432 -U postgres -d procurement_db `
     -v ON_ERROR_STOP=1 `
     -f .\prisma\sql\verify-initial-schema.sql
   ```

   This read-only verification creates temporary session tables only. Record the
   `PASS` result and keep `docs/erd.md` aligned with the complete 22-model Prisma schema.

## Everyday workflow

- Create and apply development migrations with `npm run db:migrate`.
- Apply the committed migration history in another environment with
  `npm run db:deploy`.
- Run the deterministic baseline seed with `npm run db:seed` when preparing a
  fresh development database and after changes to canonical permission codes or
  role grants. The requisition lifecycle includes `requisitions.read.own`,
  `requisitions.read.all`, `requisitions.submit`, `requisitions.cancel`, and
  `requisitions.approve` with least-privilege grants; rerun the seed on an
  existing local database after canonical permission or role-grant changes.
- Never edit an already-applied migration. Make a new migration for every
  subsequent schema change.
- Never run the reset script against shared, staging, or production databases.

## Initial schema verification

`prisma/sql/verify-initial-schema.sql` is the repeatable, read-only catalog check
for the initial migration. It validates FK column mappings, PK/unique keys, all
40 named CHECK constraints with `convalidated = true`, the partial unique
contact index, and the seeded baseline counts. Run it after migration and seed;
it must print a `PASS` row.
