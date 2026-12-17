import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";
import { RedisCacheService } from "./redis-cache.service.js";

const CATALOG_GENERATION_KEY = "procurement:catalog:generation";
const CATALOG_CACHE_TTL_SECONDS = 60;
const CACHE_TYPE_MARKER = "__procurementCacheType";

@Injectable()
export class CatalogCacheService {
  constructor(private readonly redis: RedisCacheService) {}

  async remember<T>(
    resource: string,
    parameters: unknown,
    loader: () => Promise<T>,
  ): Promise<T> {
    if (!this.redis.isEnabled) return loader();

    const generation = (await this.redis.getRaw(CATALOG_GENERATION_KEY)) ?? "0";
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(parameters ?? null))
      .digest("hex");
    const cacheKey = `procurement:catalog:v${generation}:${resource}:${fingerprint}`;
    const cached = await this.redis.getJson<unknown>(cacheKey);
    if (cached !== null) return decodeCacheValue(cached) as T;

    const value = await loader();
    await this.redis.setJson(
      cacheKey,
      encodeCacheValue(value),
      CATALOG_CACHE_TTL_SECONDS,
    );
    return value;
  }

  /** A generation bump invalidates every list/detail cache without Redis SCAN. */
  async invalidate(): Promise<void> {
    // Keep cache invalidation a no-op when Redis is not configured or is in
    // its temporary fail-open cooldown. The next cache miss will read from
    // PostgreSQL, so there is no Redis state to invalidate in that case.
    if (!this.redis.isEnabled) return;
    await this.redis.increment(CATALOG_GENERATION_KEY);
  }
}

function encodeCacheValue(value: unknown): unknown {
  if (typeof value === "bigint") {
    return { [CACHE_TYPE_MARKER]: "bigint", value: value.toString() };
  }
  if (value instanceof Date) {
    return { [CACHE_TYPE_MARKER]: "date", value: value.toISOString() };
  }
  if (Array.isArray(value)) return value.map(encodeCacheValue);
  if (value && typeof value === "object") {
    // Do not rely on constructor.name: Prisma's bundled Decimal runtime can
    // expose a minified constructor name depending on the generated client.
    if (value instanceof Prisma.Decimal) {
      return { [CACHE_TYPE_MARKER]: "decimal", value: value.toString() };
    }
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        encodeCacheValue(nested),
      ]),
    );
  }
  return value;
}

function decodeCacheValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeCacheValue);
  if (!value || typeof value !== "object") return value;

  const record = value as Record<string, unknown>;
  const type = record[CACHE_TYPE_MARKER];
  if (type === "bigint" && typeof record.value === "string") {
    return BigInt(record.value);
  }
  if (type === "date" && typeof record.value === "string") {
    return new Date(record.value);
  }
  if (type === "decimal" && typeof record.value === "string") {
    return new Prisma.Decimal(record.value);
  }
  return Object.fromEntries(
    Object.entries(record).map(([key, nested]) => [
      key,
      decodeCacheValue(nested),
    ]),
  );
}
