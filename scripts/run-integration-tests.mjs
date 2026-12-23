import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import pg from "pg";
const { Client } = pg;
import {
  REQUIRED_TEST_DATABASE_NAME,
  validateTestDatabaseEnvironment,
} from "./test-db-safety.mjs";
import {
  isAllowedPostgresServerAddress,
  isPostgresLoopbackAddress,
} from "./postgres-address-safety.mjs";

const projectRoot = process.cwd();
const prismaPackageJsonPath = resolve(
  projectRoot,
  "node_modules",
  "prisma",
  "package.json",
);
const prismaPackage = JSON.parse(readFileSync(prismaPackageJsonPath, "utf8"));
const prismaBin =
  typeof prismaPackage.bin === "string"
    ? prismaPackage.bin
    : prismaPackage.bin?.prisma;

if (typeof prismaBin !== "string" || prismaBin.length === 0) {
  throw new Error(
    "The installed Prisma package does not declare its CLI binary.",
  );
}

// Resolve Prisma's executable from its declared `bin` entry. Do not use
// require.resolve("prisma"): Prisma 7's package exports can resolve that
// package name to a type entry rather than the CLI executable.
const prismaCli = resolve(dirname(prismaPackageJsonPath), prismaBin);
if (!existsSync(prismaCli)) {
  throw new Error(
    `The Prisma CLI declared by the installed package was not found: ${prismaCli}`,
  );
}

// Nest's runtime dependency injection relies on TypeScript decorator metadata.
// tsx/esbuild transpilation of the integration spec does not emit that metadata
// for application classes imported from src/. Build the app with the project's
// TypeScript/Nest compiler, then load the emitted JavaScript from dist/ below.
const nestPackageJsonPath = resolve(
  projectRoot,
  "node_modules",
  "@nestjs",
  "cli",
  "package.json",
);
if (!existsSync(nestPackageJsonPath)) {
  throw new Error(`Nest CLI package was not found: ${nestPackageJsonPath}`);
}
const nestPackage = JSON.parse(readFileSync(nestPackageJsonPath, "utf8"));
const nestBin =
  typeof nestPackage.bin === "string" ? nestPackage.bin : nestPackage.bin?.nest;
if (typeof nestBin !== "string" || nestBin.length === 0) {
  throw new Error(
    "The installed Nest CLI package does not declare its nest binary.",
  );
}
const nestCli = resolve(dirname(nestPackageJsonPath), nestBin);
if (!existsSync(nestCli)) {
  throw new Error(
    `The Nest CLI declared by the installed package was not found: ${nestCli}`,
  );
}

const applicationTables = [
  "users",
  "roles",
  "permissions",
  "user_roles",
  "role_permissions",
  "refresh_sessions",
  "suppliers",
  "supplier_contacts",
  "categories",
  "products",
  "supplier_products",
  "purchase_requisitions",
  "purchase_requisition_items",
  "purchase_orders",
  "purchase_order_items",
  "purchase_order_approvals",
  "goods_receipts",
  "goods_receipt_items",
  "inventory_balances",
  "inventory_movements",
  "idempotency_records",
  "audit_logs",
];

const knownTables = new Set([...applicationTables, "_prisma_migrations"]);

function childEnvironment(databaseUrl) {
  const environment = {
    ...process.env,
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    DATABASE_URL_TEST: databaseUrl,
    JWT_ACCESS_SECRET:
      "integration-test-access-secret-not-valid-outside-local-tests",
    JWT_REFRESH_SECRET:
      "integration-test-refresh-secret-not-valid-outside-local-tests",
    JWT_ACCESS_TTL_SECONDS: "900",
    JWT_REFRESH_TTL_SECONDS: "604800",
    GOODS_RECEIPT_OVER_RECEIPT_TOLERANCE_PERCENT: "0",
    IDEMPOTENCY_KEY_TTL_SECONDS: "86400",
  };

  // Integration tests must not contact a developer's Redis instance.
  delete environment.REDIS_URL;
  return environment;
}

function runNode(args, label, environment) {
  console.info(`\n[integration] ${label}`);
  const result = spawnSync(process.execPath, args, {
    cwd: projectRoot,
    env: environment,
    stdio: "inherit",
    windowsHide: true,
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${label} failed with exit code ${result.status ?? "unknown"}.`,
    );
  }
}

async function connectToTestDatabase(databaseUrl) {
  const clientUrl = new URL(databaseUrl);
  // `schema=public` is a Prisma URL option, not a pg protocol parameter.
  clientUrl.searchParams.delete("schema");
  const client = new Client({
    connectionString: clientUrl.toString(),
    application_name: "procurement-local-integration-tests",
    connectionTimeoutMillis: 5_000,
  });
  await client.connect();

  const result = await client.query(
    `SELECT current_database() AS database_name,
            inet_server_addr()::text AS server_address,
            inet_server_port() AS server_port`,
  );
  const identity = result.rows[0];

  if (identity?.database_name !== REQUIRED_TEST_DATABASE_NAME) {
    await client.end();
    throw new Error(
      `Connected PostgreSQL database was '${identity?.database_name}', not '${REQUIRED_TEST_DATABASE_NAME}'. Refusing to continue.`,
    );
  }

  if (!isAllowedPostgresServerAddress(identity?.server_address)) {
    await client.end();
    throw new Error(
      `PostgreSQL server address '${identity?.server_address}' is not loopback. Set POSTGRES_TEST_ALLOW_CONTAINER_ADDRESS=true only for a trusted local Docker PostgreSQL service, or run this job in GitHub Actions.`,
    );
  }

  const requestedPort = Number(new URL(databaseUrl).port || 5432);
  // A Docker-published host port (for example localhost:5433) is translated
  // to PostgreSQL's container listening port (5432). PostgreSQL reports the
  // latter through inet_server_port(), so the two ports are not expected to
  // match when an explicitly allowed local Docker bridge address is used.
  // Keep the strict equality check for native loopback PostgreSQL connections.
  const isExplicitLocalDockerConnection =
    process.env.POSTGRES_TEST_ALLOW_CONTAINER_ADDRESS === "true" &&
    !isPostgresLoopbackAddress(identity?.server_address);

  if (
    identity?.server_port !== requestedPort &&
    !isExplicitLocalDockerConnection
  ) {
    await client.end();
    throw new Error(
      `PostgreSQL server port '${identity?.server_port}' does not match the requested local port '${requestedPort}'. For a Docker-published host port, set POSTGRES_TEST_ALLOW_CONTAINER_ADDRESS=true only for your trusted local Compose database. Refusing to continue.`,
    );
  }

  return client;
}

async function readPublicBaseTables(client) {
  const result = await client.query(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
      ORDER BY table_name`,
  );
  return new Set(result.rows.map((row) => row.table_name));
}

async function assertNoUnexpectedTables(client) {
  const actualTables = await readPublicBaseTables(client);
  const unexpected = [...actualTables].filter((name) => !knownTables.has(name));
  if (unexpected.length > 0) {
    throw new Error(
      `The target database already contains unexpected public tables: ${unexpected.join(", ")}. Refusing to apply migrations or change this database.`,
    );
  }
}

async function assertExpectedSchema(client) {
  const actualTables = await readPublicBaseTables(client);
  const missing = [...knownTables].filter((name) => !actualTables.has(name));
  const unexpected = [...actualTables].filter((name) => !knownTables.has(name));

  if (missing.length > 0 || unexpected.length > 0) {
    throw new Error(
      `The test database schema is not the expected migrated schema. Missing tables: ${missing.join(", ") || "none"}. Unexpected tables: ${unexpected.join(", ") || "none"}. Refusing to truncate an unknown schema.`,
    );
  }
}

async function clearApplicationData(client) {
  await assertExpectedSchema(client);
  const qualifiedTables = applicationTables
    .map((name) => `public."${name}"`)
    .join(", ");
  await client.query("BEGIN");
  try {
    // Remove only the exact temporary trigger/functions owned by integration
    // rollback tests, so an interrupted run cannot poison the next run.
    await client.query(
      "DROP TRIGGER IF EXISTS integration_test_fail_requisition_approval_audit ON public.audit_logs",
    );
    await client.query(
      "DROP FUNCTION IF EXISTS public.integration_test_fail_requisition_approval_audit()",
    );
    await client.query(
      "DROP TRIGGER IF EXISTS integration_test_fail_inventory_movement ON public.inventory_movements",
    );
    await client.query(
      "DROP FUNCTION IF EXISTS public.integration_test_fail_inventory_movement()",
    );
    // No CASCADE: an unknown dependent table must cause a refusal, not be
    // silently cleared as a side effect of the test reset.
    await client.query(`TRUNCATE TABLE ${qualifiedTables} RESTART IDENTITY`);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

async function main() {
  const testDatabaseUrl = validateTestDatabaseEnvironment(process.env);
  const environment = childEnvironment(testDatabaseUrl);
  const client = await connectToTestDatabase(testDatabaseUrl);
  let migrationsApplied = false;
  let testExitCode = 0;

  try {
    // Inspect the database before even applying migrations. A same-named local
    // database containing unrelated public tables is not a valid test target.
    await assertNoUnexpectedTables(client);
    runNode([prismaCli, "generate"], "Generate Prisma Client", environment);
    runNode(
      [nestCli, "build"],
      "Build Nest application with TypeScript decorator metadata",
      environment,
    );
    runNode(
      [prismaCli, "migrate", "deploy"],
      "Apply Prisma migrations",
      environment,
    );
    migrationsApplied = true;

    // This cleanup touches only the fixed application-table allow-list in the
    // verified procurement_db_test database. It never drops schemas/tables.
    await clearApplicationData(client);
    runNode(
      ["--import", "tsx", "prisma/seed.ts"],
      "Seed deterministic RBAC baseline",
      environment,
    );

    const integrationFiles = [
      "test/integration/procurement.integration.spec.ts",
    ];
    try {
      runNode(
        [
          "--import",
          "tsx",
          "--test",
          "--test-reporter=spec",
          ...integrationFiles,
        ],
        "Run PostgreSQL-backed HTTP and workflow tests",
        environment,
      );
    } catch (error) {
      testExitCode = 1;
      console.error(error instanceof Error ? error.message : error);
    }
  } finally {
    if (migrationsApplied) {
      console.info("\n[integration] Clear test fixtures and application data");
      try {
        await clearApplicationData(client);
      } catch (error) {
        testExitCode = 1;
        console.error(
          "Integration database cleanup failed:",
          error instanceof Error ? error.message : error,
        );
      }
    }
    await client.end();
  }

  if (testExitCode !== 0) process.exitCode = testExitCode;
}

main().catch((error) => {
  console.error("Integration test setup refused or failed:");
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
