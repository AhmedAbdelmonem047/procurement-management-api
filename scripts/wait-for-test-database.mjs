import pg from "pg";
import { validateTestDatabaseEnvironment } from "./test-db-safety.mjs";

const { Client } = pg;
const databaseUrl = validateTestDatabaseEnvironment(process.env);
const clientUrl = new URL(databaseUrl);
// `schema=public` is a Prisma URL option, not a PostgreSQL connection option.
clientUrl.searchParams.delete("schema");

const maxAttempts = 30;
const retryDelayMs = 2_000;
let ready = false;
let lastConnectionError;

for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
  const client = new Client({
    connectionString: clientUrl.toString(),
    application_name: "procurement-ci-readiness-check",
    connectionTimeoutMillis: 3_000,
  });
  let connectedDatabaseName;

  try {
    await client.connect();
    const result = await client.query(
      "SELECT current_database() AS database_name",
    );
    connectedDatabaseName = result.rows[0]?.database_name;
  } catch (error) {
    lastConnectionError = error;
  } finally {
    await client.end().catch(() => undefined);
  }

  if (connectedDatabaseName) {
    if (connectedDatabaseName !== "procurement_db_test") {
      throw new Error(
        "The PostgreSQL readiness check connected to an unexpected database.",
      );
    }

    console.info(
      "Dedicated PostgreSQL test database is accepting connections.",
    );
    ready = true;
    break;
  }

  if (attempt < maxAttempts) {
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  }
}

if (!ready) {
  throw new Error(
    `The dedicated PostgreSQL test database did not become ready after ${maxAttempts} attempts.`,
    { cause: lastConnectionError },
  );
}
