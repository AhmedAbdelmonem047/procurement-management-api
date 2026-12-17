import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Prisma } from "../src/generated/prisma/client.js";
import { CatalogCacheService } from "../src/common/cache/catalog-cache.service.js";
import type { RedisCacheService } from "../src/common/cache/redis-cache.service.js";

function createRedisStub() {
  const values = new Map<string, string>();
  return {
    values,
    redis: {
      isEnabled: true,
      async getRaw(key: string) {
        return values.get(key) ?? null;
      },
      async getJson<T>(key: string): Promise<T | null> {
        const value = values.get(key);
        return value === undefined ? null : (JSON.parse(value) as T);
      },
      async setJson(key: string, value: unknown) {
        values.set(key, JSON.stringify(value));
      },
      async increment(key: string) {
        values.set(key, String(Number(values.get(key) ?? "0") + 1));
      },
    },
  };
}

describe("Catalog cache-aside behavior", () => {
  test("loads from the source once, then restores BigInt, Date, and Decimal types from cache", async () => {
    const { redis } = createRedisStub();
    const cache = new CatalogCacheService(
      redis as unknown as RedisCacheService,
    );
    let loads = 0;
    const loader = async () => {
      loads += 1;
      return {
        id: 12n,
        createdAt: new Date("2026-12-17T10:00:00.000Z"),
        unitPrice: new Prisma.Decimal("145.75"),
      };
    };

    const first = await cache.remember("products:detail", "12", loader);
    const second = await cache.remember("products:detail", "12", loader);

    assert.equal(loads, 1);
    assert.equal(first.id, 12n);
    assert.equal(second.id, 12n);
    assert.ok(second.createdAt instanceof Date);
    assert.ok(second.unitPrice instanceof Prisma.Decimal);
    assert.equal(second.unitPrice.toFixed(2), "145.75");
  });

  test("a catalog mutation invalidates prior list and detail cache entries", async () => {
    const { redis } = createRedisStub();
    const cache = new CatalogCacheService(
      redis as unknown as RedisCacheService,
    );
    let loads = 0;
    const loader = async () => ({ id: ++loads });

    assert.deepEqual(
      await cache.remember("products:list", { page: 1 }, loader),
      { id: 1 },
    );
    assert.deepEqual(
      await cache.remember("products:list", { page: 1 }, loader),
      { id: 1 },
    );
    await cache.invalidate();
    assert.deepEqual(
      await cache.remember("products:list", { page: 1 }, loader),
      { id: 2 },
    );
    assert.equal(loads, 2);
  });

  test("bypasses Redis when no Redis URL is configured", async () => {
    const redis = {
      isEnabled: false,
      async getRaw() {
        throw new Error("Redis should not be called");
      },
      async getJson() {
        throw new Error("Redis should not be called");
      },
      async setJson() {
        throw new Error("Redis should not be called");
      },
      async increment() {
        throw new Error("Redis should not be called");
      },
    };
    const cache = new CatalogCacheService(
      redis as unknown as RedisCacheService,
    );
    let loads = 0;
    const result = await cache.remember(
      "categories:list",
      {},
      async () => ++loads,
    );
    await cache.invalidate();
    assert.equal(result, 1);
    assert.equal(loads, 1);
  });
});
