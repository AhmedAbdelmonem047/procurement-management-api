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

const secretEnvironmentKeys = [
  "DATABASE_URL",
  "DATABASE_URL_TEST",
  "POSTGRES_PASSWORD",
  "JWT_ACCESS_SECRET",
  "JWT_REFRESH_SECRET",
];
const configuredSecrets = secretEnvironmentKeys
  .map((key) => process.env[key])
  .filter((value) => typeof value === "string" && value.length >= 4);

function sanitize(content) {
  let sanitized = content;

  for (const secret of configuredSecrets) {
    sanitized = sanitized.replaceAll(secret, "[REDACTED]");
  }

  return sanitized
    .replace(
      /(postgres(?:ql)?:\/\/)[^\s/@:]+:[^\s/@]+@/gi,
      "$1[REDACTED]:[REDACTED]@",
    )
    .replace(/(\bAuthorization\s*:\s*Bearer\s+)[^\s]+/gi, "$1[REDACTED]")
    .replace(
      /\b[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g,
      "[REDACTED_JWT]",
    )
    .replace(
      /("(?:password|token|secret|authorization|refreshToken|accessToken)"\s*:\s*)"(?:\\.|[^"])*"/gi,
      '$1"[REDACTED]"',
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
