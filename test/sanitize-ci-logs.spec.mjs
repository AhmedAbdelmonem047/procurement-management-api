import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const sanitizerPath = join(projectRoot, "scripts", "sanitize-ci-logs.mjs");

test("sanitizes configured secrets and common credential formats from CI logs", (t) => {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), "ci-log-sanitizer-"));
  t.after(() => rmSync(temporaryDirectory, { recursive: true, force: true }));

  const sourceDirectory = join(temporaryDirectory, "source");
  const destinationDirectory = join(temporaryDirectory, "sanitized");
  mkdirSync(sourceDirectory, { recursive: true });

  const configuredSecret = "test-access-secret-value-that-must-not-leak";
  const githubToken = `ghp_${"a".repeat(36)}`;
  const jwt = `${"header_value_123"}.${"payload_value_456"}.${"signature_value_789"}`;
  const logContent = [
    `JWT_ACCESS_SECRET=${configuredSecret}`,
    "DATABASE_URL=postgresql://app:database-password@postgres:5432/procurement_db?schema=public",
    "Authorization: Bearer bearer-token-value",
    `GITHUB_TOKEN=${githubToken}`,
    `raw leaked credential: ${githubToken}`,
    `access token from response: ${jwt}`,
    '{"refreshToken":"refresh-token-value","password":"json-password"}',
  ].join("\n");

  writeFileSync(join(sourceDirectory, "application.log"), logContent, "utf8");

  const result = spawnSync(
    process.execPath,
    [sanitizerPath, sourceDirectory, destinationDirectory],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        JWT_ACCESS_SECRET: configuredSecret,
      },
    },
  );

  assert.equal(result.status, 0, result.stderr);

  const sanitizedLog = readFileSync(
    join(destinationDirectory, "application.log"),
    "utf8",
  );

  for (const secret of [
    configuredSecret,
    "database-password",
    "bearer-token-value",
    githubToken,
    jwt,
    "refresh-token-value",
    "json-password",
  ]) {
    assert.equal(
      sanitizedLog.includes(secret),
      false,
      `Expected the sanitizer to remove: ${secret}`,
    );
  }

  assert.match(sanitizedLog, /\[REDACTED\]/);
  assert.match(sanitizedLog, /\[REDACTED_JWT\]/);
  assert.match(sanitizedLog, /\[REDACTED_GITHUB_TOKEN\]/);
});
