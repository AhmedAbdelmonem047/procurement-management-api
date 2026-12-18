import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { connect as connectTcp, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";

type RedisReply = string | number | null;

/**
 * Small RESP2 client for the cache commands used by this application.
 * It deliberately has no package dependency: one short-lived connection is
 * opened per operation, authenticated/selected from REDIS_URL, then closed.
 * PostgreSQL remains the source of truth; cache failures are fail-open.
 */
@Injectable()
export class RedisCacheService {
  private readonly logger = new Logger(RedisCacheService.name);
  private readonly redisUrl?: URL;
  private lastWarningAt = 0;
  private retryAfter = 0;
  private readonly retryDelayMs = 30_000;

  constructor(configService: ConfigService) {
    const configuredUrl = configService.get<string>("REDIS_URL");
    if (configuredUrl) {
      this.redisUrl = new URL(configuredUrl);
    }
  }

  get isEnabled(): boolean {
    return this.redisUrl !== undefined && Date.now() >= this.retryAfter;
  }

  async getRaw(key: string): Promise<string | null> {
    if (!this.isEnabled) return null;

    try {
      const result = await this.execute(["GET", key]);
      return typeof result === "string" ? result : null;
    } catch (error) {
      this.warnUnavailable(error);
      return null;
    }
  }

  async getJson<T>(key: string): Promise<T | null> {
    const value = await this.getRaw(key);
    if (value === null) return null;

    try {
      return JSON.parse(value) as T;
    } catch (error) {
      this.warnUnavailable(error, "A cached JSON value could not be parsed");
      await this.delete(key);
      return null;
    }
  }

  async setJson(
    key: string,
    value: unknown,
    ttlSeconds: number,
  ): Promise<void> {
    if (!this.isEnabled) return;
    if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1) {
      throw new Error("Redis cache TTL must be a positive integer");
    }

    try {
      await this.execute([
        "SET",
        key,
        JSON.stringify(encodeCacheValue(value)),
        "EX",
        String(ttlSeconds),
      ]);
    } catch (error) {
      this.warnUnavailable(error);
    }
  }

  async increment(key: string): Promise<void> {
    if (!this.isEnabled) return;

    try {
      await this.execute(["INCR", key]);
    } catch (error) {
      this.warnUnavailable(error);
    }
  }

  async delete(key: string): Promise<void> {
    if (!this.isEnabled) return;

    try {
      await this.execute(["DEL", key]);
    } catch (error) {
      this.warnUnavailable(error);
    }
  }

  private async execute(command: string[]): Promise<RedisReply> {
    const url = this.redisUrl;
    if (!url) return null;

    const host = url.hostname;
    const port = Number(url.port || (url.protocol === "rediss:" ? 6380 : 6379));
    const secure = url.protocol === "rediss:";
    const socket: Socket = secure
      ? connectTls({ host, port, servername: host })
      : connectTcp({ host, port });

    socket.setTimeout(3_000, () => {
      socket.destroy(new Error("Redis connection timed out"));
    });

    const reader = new RespReader(socket);
    const connectEvent = secure ? "secureConnect" : "connect";

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => {
          socket.off(connectEvent, onConnect);
          reject(error);
        };
        const onConnect = () => {
          socket.off("error", onError);
          resolve();
        };
        socket.once("error", onError);
        socket.once(connectEvent, onConnect);
      });

      const startupCommands: string[][] = [];
      const password = url.password ? decodeURIComponent(url.password) : "";
      const username = url.username ? decodeURIComponent(url.username) : "";
      if (password) {
        startupCommands.push(
          username ? ["AUTH", username, password] : ["AUTH", password],
        );
      }

      const databasePath = url.pathname.replace(/^\//, "");
      if (databasePath && databasePath !== "0") {
        if (!/^\d+$/.test(databasePath)) {
          throw new Error(
            "REDIS_URL database path must be a non-negative integer",
          );
        }
        startupCommands.push(["SELECT", databasePath]);
      }

      const commands = [...startupCommands, command];
      socket.write(commands.map(encodeCommand).join(""));

      let result: RedisReply = null;
      for (let index = 0; index < commands.length; index += 1) {
        result = await reader.read();
      }
      return result;
    } finally {
      socket.end();
      if (!socket.destroyed) {
        socket.destroy();
      }
    }
  }

  private warnUnavailable(
    error: unknown,
    message = "Redis cache is unavailable; continuing without cache",
  ): void {
    const now = Date.now();
    this.retryAfter = now + this.retryDelayMs;
    if (now - this.lastWarningAt < 30_000) return;
    this.lastWarningAt = now;
    this.logger.warn(
      `${message}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

class RespReader {
  private buffer = Buffer.alloc(0);
  private readonly waiters: Array<{
    resolve: (value: RedisReply) => void;
    reject: (error: Error) => void;
  }> = [];
  private failure?: Error;

  constructor(socket: Socket) {
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drain();
    });
    socket.on("error", (error: Error) => this.fail(error));
    socket.on("close", () => {
      if (this.waiters.length > 0) {
        this.fail(
          new Error("Redis connection closed before a response was received"),
        );
      }
    });
  }

  read(): Promise<RedisReply> {
    return new Promise((resolve, reject) => {
      if (this.failure) {
        reject(this.failure);
        return;
      }
      this.waiters.push({ resolve, reject });
      this.drain();
    });
  }

  private drain(): void {
    while (this.waiters.length > 0) {
      const parsed = parseRespReply(this.buffer);
      if (!parsed.complete) return;

      this.buffer = this.buffer.subarray(parsed.bytesRead);
      const waiter = this.waiters.shift();
      if (!waiter) return;
      if (parsed.error) waiter.reject(parsed.error);
      else waiter.resolve(parsed.value ?? null);
    }
  }

  private fail(error: Error): void {
    this.failure = error;
    while (this.waiters.length > 0) {
      this.waiters.shift()?.reject(error);
    }
  }
}

function parseRespReply(buffer: Buffer): {
  complete: boolean;
  bytesRead: number;
  value?: RedisReply;
  error?: Error;
} {
  if (buffer.length < 3) return { complete: false, bytesRead: 0 };

  const lineEnd = buffer.indexOf("\r\n");
  if (lineEnd < 0) return { complete: false, bytesRead: 0 };
  const type = buffer[0];
  const line = buffer.toString("utf8", 1, lineEnd);
  const payloadStart = lineEnd + 2;

  if (type === 43)
    return { complete: true, bytesRead: payloadStart, value: line };
  if (type === 45) {
    return {
      complete: true,
      bytesRead: payloadStart,
      error: new Error(`Redis command failed: ${line}`),
    };
  }
  if (type === 58) {
    const value = Number(line);
    if (!Number.isSafeInteger(value)) {
      return {
        complete: true,
        bytesRead: payloadStart,
        error: new Error("Redis returned an invalid integer"),
      };
    }
    return { complete: true, bytesRead: payloadStart, value };
  }
  if (type === 36) {
    const length = Number(line);
    if (!Number.isInteger(length) || length < -1) {
      return {
        complete: true,
        bytesRead: payloadStart,
        error: new Error("Redis returned an invalid bulk-string length"),
      };
    }
    if (length === -1)
      return { complete: true, bytesRead: payloadStart, value: null };
    const totalLength = payloadStart + length + 2;
    if (buffer.length < totalLength) return { complete: false, bytesRead: 0 };
    if (
      buffer.toString("utf8", payloadStart + length, totalLength) !== "\r\n"
    ) {
      return {
        complete: true,
        bytesRead: totalLength,
        error: new Error("Redis returned a malformed bulk string"),
      };
    }
    return {
      complete: true,
      bytesRead: totalLength,
      value: buffer.toString("utf8", payloadStart, payloadStart + length),
    };
  }

  return {
    complete: true,
    bytesRead: payloadStart,
    error: new Error(
      `Redis returned an unsupported RESP2 value type: ${String.fromCharCode(type)}`,
    ),
  };
}

function encodeCommand(arguments_: string[]): string {
  return `*${arguments_.length}\r\n${arguments_
    .map((argument) => `$${Buffer.byteLength(argument)}\r\n${argument}\r\n`)
    .join("")}`;
}

function encodeCacheValue(value: unknown): unknown {
  if (typeof value === "bigint") {
    return { __procurementCacheType: "bigint", value: value.toString() };
  }
  if (value instanceof Date) {
    return { __procurementCacheType: "date", value: value.toISOString() };
  }
  if (Array.isArray(value)) return value.map(encodeCacheValue);
  if (value && typeof value === "object") {
    const candidate = value as {
      constructor?: { name?: string };
      toString?: () => string;
    };
    if (candidate.constructor?.name === "Decimal" && candidate.toString) {
      return { __procurementCacheType: "decimal", value: candidate.toString() };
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
