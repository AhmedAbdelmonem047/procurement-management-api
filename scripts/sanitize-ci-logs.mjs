import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { extname, join, relative } from "node:path";

const [sourceDirectory, destinationDirectory] = process.argv.slice(2);

if (!sourceDirectory || !destinationDirectory) {
  throw new Error(
    "Usage: node scripts/sanitize-ci-logs.mjs <source-directory> <destination-directory>",
  );
}

mkdirSync(destinationDirectory, { recursive: true });

// Values are read only from environment variables that are actually supplied
// to the sanitizer process. Do not print these values or dump the environment.
const secretEnvironmentKeys = [
  "DATABASE_URL",
  "DATABASE_URL_TEST",
  "DATABASE_URL_DOCKER",
  "POSTGRES_PASSWORD",
  "JWT_ACCESS_SECRET",
  "JWT_REFRESH_SECRET",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "DOCKERHUB_TOKEN",
  "NPM_TOKEN",
  "REGISTRY_PASSWORD",
  "REGISTRY_TOKEN",
  "CR_PAT",
];

const configuredSecrets = secretEnvironmentKeys
  .map((key) => process.env[key])
  .filter((value) => typeof value === "string" && value.length >= 4);

function sanitize(content) {
  let sanitized = content;

  for (const secret of configuredSecrets) {
    sanitized = sanitized.replaceAll(secret, "[REDACTED]");
  }

  return (
    sanitized
      // Redact credentials embedded in PostgreSQL connection URLs.
      .replace(
        /(postgres(?:ql)?:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi,
        "$1[REDACTED]@",
      )
      // Redact bearer/basic authorization values.
      .replace(
        /(\bAuthorization\s*:\s*(?:Bearer|Basic)\s+)[^\s]+/gi,
        "$1[REDACTED]",
      )
      // Redact common environment/config assignments, including registry tokens.
      .replace(
        /(["']?)([A-Z0-9_]*(?:DATABASE_URL|PASSWORD|PASSWD|TOKEN|SECRET|API_KEY|PRIVATE_KEY|CLIENT_SECRET|ACCESS_KEY)[A-Z0-9_]*)\1(\s*[:=]\s*)(?:"(?:\\.|[^"])*"|'[^']*'|[^\s,;]+)/gi,
        '$1$2$1$3"[REDACTED]"',
      )
      // Redact common JSON fields even when their names are lower camel case.
      .replace(
        /("(?:password|passwd|token|secret|authorization|refreshToken|accessToken|clientSecret|apiKey)"\s*:\s*)"(?:\\.|[^"])*"/gi,
        '$1"[REDACTED]"',
      )
      // Redact compact JWTs and recognizable GitHub access-token formats.
      .replace(
        /\b[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g,
        "[REDACTED_JWT]",
      )
      .replace(/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_GITHUB_TOKEN]")
      .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/gi, "[REDACTED_GITHUB_TOKEN]")
  );
}

function copySanitizedLogs(source, destination) {
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const sourcePath = join(source, entry.name);
    const destinationPath = join(destination, entry.name);

    if (entry.isDirectory()) {
      mkdirSync(destinationPath, { recursive: true });
      copySanitizedLogs(sourcePath, destinationPath);
      continue;
    }

    if (!entry.isFile() || ![".log", ".txt"].includes(extname(entry.name))) {
      continue;
    }

    const output = sanitize(readFileSync(sourcePath, "utf8"));
    writeFileSync(destinationPath, output, "utf8");
    console.info(`Sanitized ${relative(source, sourcePath)}`);
  }
}

if (existsSync(sourceDirectory)) {
  copySanitizedLogs(sourceDirectory, destinationDirectory);
} else {
  console.info(`No CI log directory was created at ${sourceDirectory}.`);
}
