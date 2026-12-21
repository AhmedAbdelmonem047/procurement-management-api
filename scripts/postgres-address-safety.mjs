/**
 * PostgreSQL returns inet values with a network prefix when cast to text.
 * Accept only exact loopback host/prefix pairs; do not broadly strip CIDR
 * suffixes, because that could hide an unexpected address configuration.
 */
const POSTGRES_LOOPBACK_INET_ADDRESSES = new Set([
  "127.0.0.1",
  "127.0.0.1/32",
  "::1",
  "::1/128",
  "0:0:0:0:0:0:0:1",
  "0:0:0:0:0:0:0:1/128",
]);

export function isPostgresLoopbackAddress(value) {
  return (
    typeof value === "string" &&
    POSTGRES_LOOPBACK_INET_ADDRESSES.has(value.trim().toLowerCase())
  );
}

/**
 * GitHub Actions exposes a service container through a loopback port mapping,
 * but PostgreSQL may report its private container-network address from
 * inet_server_addr(). The URL itself is still independently restricted to a
 * loopback host by test-db-safety.mjs. A local Docker Compose database can opt
 * in explicitly through POSTGRES_TEST_ALLOW_CONTAINER_ADDRESS=true; without
 * that opt-in, local runs require the server address itself to be loopback.
 */
export function isAllowedPostgresServerAddress(
  value,
  environment = process.env,
) {
  return (
    isPostgresLoopbackAddress(value) ||
    environment.GITHUB_ACTIONS === "true" ||
    environment.POSTGRES_TEST_ALLOW_CONTAINER_ADDRESS === "true"
  );
}
