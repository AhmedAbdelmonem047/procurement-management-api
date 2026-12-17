# Redis catalogue cache

## Configuration

Set `REDIS_URL` to a `redis://` or `rediss://` URL, for example:

```dotenv
REDIS_URL=redis://localhost:6379/0
```

Username/password ACL credentials and a numeric database path are supported.
If `REDIS_URL` is omitted, catalogue reads go directly to PostgreSQL. Redis
connection and command failures are fail-open: the request continues using
PostgreSQL and cache operations do not make a successful database mutation
fail. After a Redis failure, cache access is bypassed for 30 seconds before the
client attempts to reconnect, avoiding repeated connection delays during an
outage.

The Redis integration uses RESP2 commands needed by this API (`GET`, `SET EX`,
`INCR`, and `DEL`) and no additional npm runtime dependency. It opens a short-
lived connection per command, applies authentication/database selection from
the URL, and closes the socket after the response. PostgreSQL remains the
source of truth.

## Cache-aside behavior

The following read endpoints use a 60-second cache when Redis is configured:

- `GET /products` and `GET /products/:id`
- `GET /categories` and `GET /categories/:id`

Cache keys include a SHA-256 fingerprint of the read parameters and a shared
catalog generation number. A successful mutation increments the generation,
which makes all previous product/category list and detail entries unreachable
without requiring Redis `SCAN` or wildcard deletion.

The generation is invalidated after product/category creation, update, or
archive; supplier-offer creation, update, or removal; and supplier name/status
updates that are projected into cached product details. Cache entries also
expire after 60 seconds as a safety bound. Redis values preserve the runtime
representations of Prisma BigInt IDs, Date values, and Decimal values.

## Verification

Run:

```powershell
npm run test:catalog-cache
```

The tests cover cache hits, typed-value restoration, generation-based
invalidation, and direct PostgreSQL fallback when Redis is not configured.
