export const REQUIRED_TEST_DATABASE_NAME = "procurement_db_test";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function parsePostgresUrl(value, variableName) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(
      `${variableName} must be configured before integration tests can run.`,
    );
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${variableName} must be a valid PostgreSQL URL.`);
  }

  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error(`${variableName} must use postgresql:// or postgres://.`);
  }

  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  if (!databaseName) {
    throw new Error(`${variableName} must include a database name.`);
  }

  const schemas = parsed.searchParams.getAll("schema");
  if (schemas.length > 1 || (schemas.length === 1 && schemas[0] !== "public")) {
    throw new Error(`${variableName} must target the public schema only.`);
  }

  const allowedQueryParameters = new Set([
    "schema",
    "sslmode",
    "application_name",
    "connect_timeout",
  ]);
  const disallowedParameters = [...parsed.searchParams.keys()].filter(
    (key) => !allowedQueryParameters.has(key),
  );
  if (disallowedParameters.length > 0) {
    throw new Error(
      `${variableName} contains connection overrides that are not allowed: ${disallowedParameters.join(", ")}.`,
    );
  }

  return {
    parsed,
    databaseName,
    host: parsed.hostname.toLowerCase(),
    port: parsed.port || "5432",
  };
}

function sameDatabase(left, right) {
  const normalizeHost = (host) =>
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]"
      ? "loopback"
      : host;

  return (
    normalizeHost(left.host) === normalizeHost(right.host) &&
    left.port === right.port &&
    left.databaseName === right.databaseName
  );
}

/**
 * Fail-closed guard for every command that migrates, seeds, or truncates the
 * integration database. The database name and loopback host are deliberately
 * fixed; callers cannot override the expected target with another env var.
 */
export function validateTestDatabaseEnvironment(environment = process.env) {
  if (environment.NODE_ENV === "production") {
    throw new Error("Integration tests are disabled when NODE_ENV=production.");
  }

  const testDatabase = parsePostgresUrl(
    environment.DATABASE_URL_TEST,
    "DATABASE_URL_TEST",
  );
  if (testDatabase.parsed.searchParams.getAll("schema").length !== 1) {
    throw new Error(
      "DATABASE_URL_TEST must explicitly specify ?schema=public.",
    );
  }

  if (!LOOPBACK_HOSTS.has(testDatabase.host)) {
    throw new Error(
      "DATABASE_URL_TEST must connect to localhost, 127.0.0.1, or ::1. Remote databases are not permitted.",
    );
  }

  if (testDatabase.databaseName !== REQUIRED_TEST_DATABASE_NAME) {
    throw new Error(
      `DATABASE_URL_TEST must target the dedicated '${REQUIRED_TEST_DATABASE_NAME}' database; refusing to modify '${testDatabase.databaseName}'.`,
    );
  }

  if (environment.DATABASE_URL) {
    const applicationDatabase = parsePostgresUrl(
      environment.DATABASE_URL,
      "DATABASE_URL",
    );
    if (
      sameDatabase(testDatabase, applicationDatabase) ||
      testDatabase.databaseName === applicationDatabase.databaseName
    ) {
      throw new Error(
        "DATABASE_URL_TEST resolves to the same database target/name as DATABASE_URL; refusing to run destructive test setup.",
      );
    }
  }

  return testDatabase.parsed.toString();
}

/**
 * Second fail-closed check inside the integration test process itself. This
 * prevents direct test-file execution from quietly using DATABASE_URL from a
 * developer's .env instead of the validated test database.
 */
export function validateIntegrationRuntimeEnvironment(
  environment = process.env,
) {
  if (environment.NODE_ENV !== "test") {
    throw new Error("The integration application must run with NODE_ENV=test.");
  }

  const testUrl = validateTestDatabaseEnvironment({
    NODE_ENV: environment.NODE_ENV,
    DATABASE_URL_TEST: environment.DATABASE_URL_TEST,
  });
  const runtimeDatabase = parsePostgresUrl(
    environment.DATABASE_URL,
    "DATABASE_URL",
  );
  if (runtimeDatabase.parsed.searchParams.getAll("schema").length !== 1) {
    throw new Error(
      "The integration application's DATABASE_URL must explicitly specify ?schema=public.",
    );
  }
  const expectedDatabase = parsePostgresUrl(testUrl, "DATABASE_URL_TEST");

  if (!sameDatabase(runtimeDatabase, expectedDatabase)) {
    throw new Error(
      "The integration application's DATABASE_URL does not match DATABASE_URL_TEST. Refusing to start NestJS.",
    );
  }

  return runtimeDatabase.parsed.toString();
}
