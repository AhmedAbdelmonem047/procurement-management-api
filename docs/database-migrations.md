# Database migrations and deterministic seed

## Source of truth

From D26 onward, `prisma/schema.prisma` plus the committed `prisma/migrations/`
folder define the application database schema. Files in `database/sql-practice/`
are preserved as learning/reference material. Do not run `setup.sql` or replay
the SQL-practice scripts against the application database after the first Prisma
migration has been applied.

## Seed scope

`prisma/seed.ts` inserts the baseline RBAC roles, permission codes, and
role-permission grants. It is safe to run repeatedly: it uses natural-key
upserts and does not delete custom records. It deliberately creates no users,
passwords, refresh tokens, suppliers, or product fixtures. Create real user
accounts through the authentication workflow rather than committing a default
credential.

Prisma ORM 7 runs the seed only when `prisma db seed` is invoked explicitly;
`migrate dev` and `migrate reset` do not trigger it automatically.

## One-time local setup (Windows / PowerShell)

Prerequisites: Node.js `22.22.3` or newer, npm, PostgreSQL client tools
(`pg_dump` and `pg_restore`) on `PATH`, a disposable local PostgreSQL database
named `procurement_db`, and a private `.env` containing `DATABASE_URL`.

1. Confirm the SQL-practice work is committed. The project archive used for
   D26 showed those SQL files in Git history, but also contained uncommitted
   edits to several SQL files and related notes. Review and commit the edits
   you intend to keep before continuing:

   ```powershell
   git status --short
   git log --oneline -- database/sql-practice
   git diff -- database/sql-practice docs/normalization-decisions.md docs/query-performance.md
   ```

   The inspected repository snapshot already had the SQL-practice files tracked
   and committed in its history, but the current working tree also contained
   edits to those scripts and notes. Review and commit the edits you intend to
   keep before continuing:

   ```powershell
   git add database/sql-practice docs/normalization-decisions.md docs/query-performance.md
   git diff --cached --stat
   git diff --cached
   git commit -m "docs(db): finalize SQL learning materials"
   git push
   ```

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
  fresh development database.
- Never edit an already-applied migration. Make a new migration for every
  subsequent schema change.
- Never run the reset script against shared, staging, or production databases.

## D26-T5 verification

`prisma/sql/verify-initial-schema.sql` is the repeatable, read-only catalog check
for the initial migration. It validates FK column mappings, PK/unique keys, all
40 named CHECK constraints with `convalidated = true`, the partial unique
contact index, and the seeded baseline counts. Run it after migration and seed;
it must print a `PASS` row.
