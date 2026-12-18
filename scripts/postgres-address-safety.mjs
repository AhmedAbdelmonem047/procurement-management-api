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
