import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isAllowedPostgresServerAddress,
  isPostgresLoopbackAddress,
} from "./postgres-address-safety.mjs";
import {
  REQUIRED_TEST_DATABASE_NAME,
  validateIntegrationRuntimeEnvironment,
  validateTestDatabaseEnvironment,
} from "./test-db-safety.mjs";

const testUrl = `postgresql://postgres:local-test-only@localhost:5432/${REQUIRED_TEST_DATABASE_NAME}?schema=public`;
const developmentUrl =
  "postgresql://postgres:local-dev-only@localhost:5432/procurement_db?schema=public";

test("accepts the dedicated local test database when it differs from development", () => {
  assert.equal(
    validateTestDatabaseEnvironment({
      NODE_ENV: "test",
      DATABASE_URL: developmentUrl,
      DATABASE_URL_TEST: testUrl,
    }),
    new URL(testUrl).toString(),
  );
});

test("refuses to run without DATABASE_URL_TEST", () => {
  assert.throws(
    () => validateTestDatabaseEnvironment({ NODE_ENV: "test" }),
    /DATABASE_URL_TEST must be configured/,
  );
});

test("refuses the development database even if it is supplied as the test URL", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        DATABASE_URL: developmentUrl,
        DATABASE_URL_TEST: developmentUrl,
      }),
    /dedicated 'procurement_db_test'/,
  );
});

test("refuses a different database name even on localhost", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        DATABASE_URL_TEST:
          "postgresql://postgres:password@localhost:5432/procurement_db?schema=public",
      }),
    /dedicated 'procurement_db_test'/,
  );
});

test("refuses remote database hosts", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        DATABASE_URL_TEST:
          "postgresql://postgres:password@db.example.com:5432/procurement_db_test?schema=public",
      }),
    /must connect to localhost/,
  );
});

test("refuses a non-public schema", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        DATABASE_URL_TEST:
          "postgresql://postgres:password@localhost:5432/procurement_db_test?schema=production",
      }),
    /public schema only/,
  );
});

test("requires the test URL to explicitly select the public schema", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        DATABASE_URL_TEST:
          "postgresql://postgres:password@localhost:5432/procurement_db_test",
      }),
    /must explicitly specify \?schema=public/,
  );
});

test("refuses connection overrides", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        DATABASE_URL_TEST:
          "postgresql://postgres:password@localhost:5432/procurement_db_test?options=-csearch_path%3Dpublic",
      }),
    /connection overrides/,
  );
});

test("refuses to run in production", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        NODE_ENV: "production",
        DATABASE_URL_TEST: testUrl,
      }),
    /disabled when NODE_ENV=production/,
  );
});

test("detects the same database even when localhost uses a different loopback spelling", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        DATABASE_URL:
          "postgresql://postgres:local-dev-only@127.0.0.1:5432/procurement_db_test?schema=public",
        DATABASE_URL_TEST: testUrl,
      }),
    /same database target\/name as DATABASE_URL/,
  );
});

test("integration runtime accepts only when DATABASE_URL is the validated test database", () => {
  assert.equal(
    validateIntegrationRuntimeEnvironment({
      NODE_ENV: "test",
      DATABASE_URL: testUrl,
      DATABASE_URL_TEST: testUrl,
    }),
    new URL(testUrl).toString(),
  );
});

test("integration runtime refuses to start with the development DATABASE_URL", () => {
  assert.throws(
    () =>
      validateIntegrationRuntimeEnvironment({
        NODE_ENV: "test",
        DATABASE_URL: developmentUrl,
        DATABASE_URL_TEST: testUrl,
      }),
    /does not match DATABASE_URL_TEST/,
  );
});

test("integration runtime refuses direct execution outside NODE_ENV=test", () => {
  assert.throws(
    () =>
      validateIntegrationRuntimeEnvironment({
        NODE_ENV: "development",
        DATABASE_URL: testUrl,
        DATABASE_URL_TEST: testUrl,
      }),
    /must run with NODE_ENV=test/,
  );
});

test("integration runtime requires its own URL to select the public schema", () => {
  assert.throws(
    () =>
      validateIntegrationRuntimeEnvironment({
        NODE_ENV: "test",
        DATABASE_URL:
          "postgresql://postgres:password@localhost:5432/procurement_db_test",
        DATABASE_URL_TEST: testUrl,
      }),
    /DATABASE_URL must explicitly specify \?schema=public/,
  );
});

test("conservatively refuses the same database name when development uses another host alias", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        DATABASE_URL:
          "postgresql://postgres:password@db.internal:5432/procurement_db_test?schema=public",
        DATABASE_URL_TEST: testUrl,
      }),
    /same database target\/name as DATABASE_URL/,
  );
});

test("refuses URL query parameters that can override the declared host", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        DATABASE_URL_TEST:
          "postgresql://postgres:password@localhost:5432/procurement_db_test?schema=public&host=db.example.com",
      }),
    /connection overrides that are not allowed: host/,
  );
});

test("refuses duplicate schema parameters", () => {
  assert.throws(
    () =>
      validateTestDatabaseEnvironment({
        DATABASE_URL_TEST:
          "postgresql://postgres:password@localhost:5432/procurement_db_test?schema=public&schema=other",
      }),
    /public schema only/,
  );
});

test("recognizes PostgreSQL IPv4 loopback inet values with and without prefix", () => {
  assert.equal(isPostgresLoopbackAddress("127.0.0.1"), true);
  assert.equal(isPostgresLoopbackAddress("127.0.0.1/32"), true);
});

test("recognizes PostgreSQL IPv6 loopback inet values with /128 prefix", () => {
  assert.equal(isPostgresLoopbackAddress("::1"), true);
  assert.equal(isPostgresLoopbackAddress("::1/128"), true);
  assert.equal(isPostgresLoopbackAddress("0:0:0:0:0:0:0:1/128"), true);
});

test("does not accept non-loopback addresses or unexpected loopback prefixes", () => {
  assert.equal(isPostgresLoopbackAddress("192.168.1.10/32"), false);
  assert.equal(isPostgresLoopbackAddress("10.0.0.5/32"), false);
  assert.equal(isPostgresLoopbackAddress("::1/64"), false);
  assert.equal(isPostgresLoopbackAddress("127.0.0.1/24"), false);
  assert.equal(isPostgresLoopbackAddress("::ffff:127.0.0.1/128"), false);
  assert.equal(isPostgresLoopbackAddress(null), false);
});

test("accepts loopback PostgreSQL server addresses in every environment", () => {
  assert.equal(
    isAllowedPostgresServerAddress("127.0.0.1", { GITHUB_ACTIONS: "false" }),
    true,
  );
});

test("allows a Docker service-network server address only with an explicit environment opt-in", () => {
  assert.equal(
    isAllowedPostgresServerAddress("172.18.0.2", {
      GITHUB_ACTIONS: "true",
    }),
    true,
  );
  assert.equal(
    isAllowedPostgresServerAddress("172.18.0.2", {
      POSTGRES_TEST_ALLOW_CONTAINER_ADDRESS: "true",
    }),
    true,
  );
  assert.equal(
    isAllowedPostgresServerAddress("172.18.0.2", {
      GITHUB_ACTIONS: "false",
    }),
    false,
  );
  assert.equal(isAllowedPostgresServerAddress("172.18.0.2", {}), false);
});
