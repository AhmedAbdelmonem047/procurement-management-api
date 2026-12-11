import assert from "node:assert/strict";
import test from "node:test";

import {
  ExternalApiClient,
  ExternalApiHttpError,
  ExternalApiNetworkError,
  ExternalApiResponseError,
  ExternalApiTimeoutError,
} from "../dist/src/external-api-client.js";

const BASE_URL = "https://unit-test.example/api/";

async function withMockedFetch(mockFetch, run) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;

  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function jsonResponse(payload, init = {}) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

test("returns parsed JSON for a successful response", async () => {
  const expected = { id: 7, name: "Office chair" };

  await withMockedFetch(
    async (input, init) => {
      assert.equal(new URL(input).toString(), `${BASE_URL}products/7`);
      assert.equal(init.method, "GET");
      return jsonResponse(expected);
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });
      const result = await client.get("products/7");

      assert.deepEqual(result, expected);
    },
  );
});

test("classifies an aborted request as a timeout", async () => {
  await withMockedFetch(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        const signal = init.signal;

        const rejectAsAborted = () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        };

        if (signal.aborted) {
          rejectAsAborted();
          return;
        }

        signal.addEventListener("abort", rejectAsAborted, { once: true });
      }),
    async () => {
      const client = new ExternalApiClient({
        baseUrl: BASE_URL,
        timeoutMs: 20,
      });

      await assert.rejects(client.get("slow-resource"), (error) => {
        assert.ok(error instanceof ExternalApiTimeoutError);
        assert.equal(error.timeoutMs, 20);
        assert.equal(error.url, `${BASE_URL}slow-resource`);
        return true;
      });
    },
  );
});

test("classifies a 4xx response as an HTTP error", async () => {
  await withMockedFetch(
    async () =>
      new Response(JSON.stringify({ message: "Product not found" }), {
        status: 404,
        statusText: "Not Found",
        headers: { "content-type": "application/json" },
      }),
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      await assert.rejects(client.get("products/999"), (error) => {
        assert.ok(error instanceof ExternalApiHttpError);
        assert.equal(error.status, 404);
        assert.equal(error.statusText, "Not Found");
        assert.match(error.responseBody, /Product not found/);
        return true;
      });
    },
  );
});

test("classifies a 5xx response as an HTTP error", async () => {
  await withMockedFetch(
    async () =>
      new Response("Service temporarily unavailable", {
        status: 503,
        statusText: "Service Unavailable",
        headers: { "content-type": "text/plain" },
      }),
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      await assert.rejects(client.get("reports"), (error) => {
        assert.ok(error instanceof ExternalApiHttpError);
        assert.equal(error.status, 503);
        assert.equal(error.statusText, "Service Unavailable");
        assert.equal(error.responseBody, "Service temporarily unavailable");
        return true;
      });
    },
  );
});

test("classifies a fetch rejection as a network error", async () => {
  await withMockedFetch(
    async () => {
      throw new TypeError("fetch failed");
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      await assert.rejects(client.get("unreachable"), (error) => {
        assert.ok(error instanceof ExternalApiNetworkError);
        assert.equal(error.url, `${BASE_URL}unreachable`);
        assert.ok(error.cause instanceof TypeError);
        return true;
      });
    },
  );
});

test("classifies invalid JSON in a successful response as a response error", async () => {
  await withMockedFetch(
    async () =>
      new Response("<html>not JSON</html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      await assert.rejects(client.get("malformed"), (error) => {
        assert.ok(error instanceof ExternalApiResponseError);
        assert.equal(error.status, 200);
        assert.equal(error.contentType, "text/html; charset=utf-8");
        assert.equal(error.responseBody, "<html>not JSON</html>");
        return true;
      });
    },
  );
});
