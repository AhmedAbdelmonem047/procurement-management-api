import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";

import {
  ExternalApiClient,
  ExternalApiHttpError,
  ExternalApiNetworkError,
  ExternalApiResponseError,
  ExternalApiSchemaRequiredError,
  ExternalApiTimeoutError,
  ExternalApiValidationError,
} from "../dist/src/external-api-client.js";
import { ProductResponseSchema } from "../dist/src/schemas.js";

const BASE_URL = "https://unit-test.example/api/";
const BasicProductSchema = z.object({
  id: z.number().int(),
  name: z.string(),
});
const DeletedProductSchema = z.object({
  id: z.number().int(),
  deleted: z.boolean(),
});
const UnknownJsonSchema = z.unknown();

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

test("returns parsed and validated JSON for a successful GET request", async () => {
  const expected = { id: 7, name: "Office chair" };

  await withMockedFetch(
    async (input, init) => {
      assert.equal(new URL(input).toString(), `${BASE_URL}products/7`);
      assert.equal(init.method, "GET");
      assert.equal(init.body, undefined);
      return jsonResponse(expected);
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });
      const result = await client.get("products/7", {
        responseSchema: BasicProductSchema,
      });

      assert.deepEqual(result, expected);
    },
  );
});

test("sends POST with a JSON body and validates the parsed response", async () => {
  const requestBody = { name: "Keyboard", price: 1200 };
  const expectedResponse = { id: 31, ...requestBody };

  await withMockedFetch(
    async (input, init) => {
      assert.equal(new URL(input).toString(), `${BASE_URL}products`);
      assert.equal(init.method, "POST");
      assert.equal(init.headers.get("content-type"), "application/json");
      assert.equal(init.headers.get("accept"), "application/json");
      assert.deepEqual(JSON.parse(init.body), requestBody);
      return jsonResponse(expectedResponse, { status: 201 });
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });
      const result = await client.post("products", requestBody, {
        responseSchema: ProductResponseSchema,
      });

      assert.deepEqual(result, expectedResponse);
    },
  );
});

test("sends PUT with a JSON body and preserves common and request headers", async () => {
  const requestBody = { name: "Ergonomic chair", price: 4500 };
  const expectedResponse = { id: 7, ...requestBody };

  await withMockedFetch(
    async (input, init) => {
      assert.equal(new URL(input).toString(), `${BASE_URL}products/7`);
      assert.equal(init.method, "PUT");
      assert.equal(init.headers.get("content-type"), "application/json");
      assert.equal(init.headers.get("x-client-name"), "http-client-exercise");
      assert.equal(init.headers.get("x-request-source"), "unit-test");
      assert.deepEqual(JSON.parse(init.body), requestBody);
      return jsonResponse(expectedResponse);
    },
    async () => {
      const client = new ExternalApiClient({
        baseUrl: BASE_URL,
        headers: { "X-Client-Name": "http-client-exercise" },
      });
      const result = await client.put("products/7", requestBody, {
        headers: { "X-Request-Source": "unit-test" },
        responseSchema: ProductResponseSchema,
      });

      assert.deepEqual(result, expectedResponse);
    },
  );
});

test("sends PATCH with a JSON body and allows a content-type override", async () => {
  const requestBody = { price: 1350 };
  const expectedResponse = { id: 7, name: "Keyboard", price: 1350 };

  await withMockedFetch(
    async (_input, init) => {
      assert.equal(init.method, "PATCH");
      assert.equal(
        init.headers.get("content-type"),
        "application/vnd.example.product+json",
      );
      assert.deepEqual(JSON.parse(init.body), requestBody);
      return jsonResponse(expectedResponse);
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });
      const result = await client.patch("products/7", requestBody, {
        headers: { "Content-Type": "application/vnd.example.product+json" },
        responseSchema: ProductResponseSchema,
      });

      assert.deepEqual(result, expectedResponse);
    },
  );
});

test("sends DELETE without a body and accepts an empty 204 response", async () => {
  await withMockedFetch(
    async (input, init) => {
      assert.equal(new URL(input).toString(), `${BASE_URL}products/7`);
      assert.equal(init.method, "DELETE");
      assert.equal(init.body, undefined);
      return new Response(null, { status: 204 });
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });
      const result = await client.delete("products/7");

      assert.equal(result, undefined);
    },
  );
});

test("validates a JSON response returned by DELETE", async () => {
  const expected = { id: 7, deleted: true };

  await withMockedFetch(
    async (_input, init) => {
      assert.equal(init.method, "DELETE");
      return jsonResponse(expected);
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });
      const result = await client.delete("products/7", {
        responseSchema: DeletedProductSchema,
      });

      assert.deepEqual(result, expected);
    },
  );
});

test("rejects a non-empty DELETE response when no response schema is supplied", async () => {
  await withMockedFetch(
    async () => jsonResponse({ id: 7, deleted: true }),
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      await assert.rejects(client.delete("products/7"), (error) => {
        assert.ok(error instanceof ExternalApiSchemaRequiredError);
        assert.equal(error.status, 200);
        return true;
      });
    },
  );
});

test("rejects a successful JSON response whose fields have invalid types", async () => {
  await withMockedFetch(
    async () => jsonResponse({ id: 7, name: "Keyboard", price: "1200" }),
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      await assert.rejects(
        client.get("products/7", { responseSchema: ProductResponseSchema }),
        (error) => {
          assert.ok(error instanceof ExternalApiValidationError);
          assert.equal(error.status, 200);
          assert.ok(error.issues.some((issue) => issue.path.includes("price")));
          return true;
        },
      );
    },
  );
});

test("rejects a successful JSON response with a missing required field", async () => {
  await withMockedFetch(
    async () => jsonResponse({ name: "Keyboard", price: 1200 }),
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      await assert.rejects(
        client.get("products/7", { responseSchema: ProductResponseSchema }),
        (error) => {
          assert.ok(error instanceof ExternalApiValidationError);
          assert.ok(error.issues.some((issue) => issue.path.includes("id")));
          return true;
        },
      );
    },
  );
});

test("requires a response schema before accepting a non-empty JSON response", async () => {
  await withMockedFetch(
    async () => jsonResponse({ ok: true }),
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      // This deliberately omits the required schema to verify runtime protection.
      await assert.rejects(client.get("untyped-response", {}), (error) => {
        assert.ok(error instanceof ExternalApiSchemaRequiredError);
        return true;
      });
    },
  );
});

test("encodes path parameters and query values and preserves repeated query keys", async () => {
  await withMockedFetch(
    async (input) => {
      const url = new URL(input);
      assert.equal(url.pathname, "/api/products/office%2Fchairs");
      assert.equal(url.searchParams.get("keep"), "yes");
      assert.deepEqual(url.searchParams.getAll("tag"), ["sale", "clearance"]);
      assert.equal(url.searchParams.get("search"), "office chairs & desks");
      assert.equal(url.searchParams.get("active"), "true");
      assert.equal(url.searchParams.has("omit"), false);
      return jsonResponse({ id: 7, name: "Office chair" });
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });
      await client.get("products/{productName}?keep=yes&tag=old", {
        pathParams: { productName: "office/chairs" },
        query: {
          tag: ["sale", "clearance"],
          search: "office chairs & desks",
          active: true,
          omit: null,
        },
        responseSchema: BasicProductSchema,
      });
    },
  );
});

test("rejects missing and unused path parameters before calling fetch", async () => {
  let fetchCalls = 0;

  await withMockedFetch(
    async () => {
      fetchCalls += 1;
      return jsonResponse({ id: 7, name: "Office chair" });
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      await assert.rejects(
        client.get("products/{productId}", {
          responseSchema: BasicProductSchema,
        }),
        /Missing path parameter: productId/,
      );
      await assert.rejects(
        client.get("products/{productId}", {
          pathParams: { productId: 7, unused: "value" },
          responseSchema: BasicProductSchema,
        }),
        /Unused path parameter: unused/,
      );
      assert.equal(fetchCalls, 0);
    },
  );
});

test("rejects path traversal outside the configured base URL path", async () => {
  let fetchCalls = 0;

  await withMockedFetch(
    async () => {
      fetchCalls += 1;
      return jsonResponse({ id: 7, name: "Office chair" });
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      await assert.rejects(
        client.get("../admin", { responseSchema: UnknownJsonSchema }),
        /must remain within the configured base URL path/,
      );
      await assert.rejects(
        client.get("products/{id}", {
          pathParams: { id: ".." },
          responseSchema: UnknownJsonSchema,
        }),
        /cannot be a dot segment/,
      );
      assert.equal(fetchCalls, 0);
    },
  );
});

test("adds page and limit query parameters and validates pagination metadata", async () => {
  const expectedPage = {
    items: [{ id: 7, name: "Keyboard", price: 1200 }],
    pagination: { page: 2, limit: 10, totalItems: 31, totalPages: 4 },
  };

  await withMockedFetch(
    async (input, init) => {
      const url = new URL(input);
      assert.equal(url.pathname, "/api/categories/4/products");
      assert.equal(url.searchParams.get("page"), "2");
      assert.equal(url.searchParams.get("limit"), "10");
      assert.equal(url.searchParams.get("sort"), "name");
      assert.equal(init.method, "GET");
      return jsonResponse(expectedPage);
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });
      const result = await client.getPaginated(
        "categories/{categoryId}/products",
        ProductResponseSchema,
        {
          pathParams: { categoryId: 4 },
          page: 2,
          limit: 10,
          query: { page: 99, limit: 99, sort: "name" },
        },
      );

      assert.deepEqual(result, expectedPage);
    },
  );
});

test("uses default page and limit values when pagination options are omitted", async () => {
  await withMockedFetch(
    async (input) => {
      const url = new URL(input);
      assert.equal(url.searchParams.get("page"), "1");
      assert.equal(url.searchParams.get("limit"), "20");
      return jsonResponse({
        items: [],
        pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
      });
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });
      const result = await client.getPaginated(
        "products",
        ProductResponseSchema,
      );
      assert.equal(result.pagination.page, 1);
      assert.equal(result.pagination.limit, 20);
    },
  );
});

test("rejects invalid pagination values before calling fetch", async () => {
  let fetchCalls = 0;

  await withMockedFetch(
    async () => {
      fetchCalls += 1;
      return jsonResponse({
        items: [],
        pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
      });
    },
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });
      await assert.rejects(
        client.getPaginated("products", ProductResponseSchema, { page: 1.5 }),
        /page must be a positive integer/,
      );
      await assert.rejects(
        client.getPaginated("products", ProductResponseSchema, { limit: 0 }),
        /limit must be a positive integer/,
      );
      assert.equal(fetchCalls, 0);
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

      await assert.rejects(
        client.get("slow-resource", { responseSchema: UnknownJsonSchema }),
        (error) => {
          assert.ok(error instanceof ExternalApiTimeoutError);
          assert.equal(error.timeoutMs, 20);
          assert.equal(error.url, `${BASE_URL}slow-resource`);
          return true;
        },
      );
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

      await assert.rejects(
        client.get("products/999", { responseSchema: UnknownJsonSchema }),
        (error) => {
          assert.ok(error instanceof ExternalApiHttpError);
          assert.equal(error.status, 404);
          assert.equal(error.statusText, "Not Found");
          assert.match(error.responseBody, /Product not found/);
          return true;
        },
      );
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

      await assert.rejects(
        client.get("reports", { responseSchema: UnknownJsonSchema }),
        (error) => {
          assert.ok(error instanceof ExternalApiHttpError);
          assert.equal(error.status, 503);
          assert.equal(error.statusText, "Service Unavailable");
          assert.equal(error.responseBody, "Service temporarily unavailable");
          return true;
        },
      );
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

      await assert.rejects(
        client.get("unreachable", { responseSchema: UnknownJsonSchema }),
        (error) => {
          assert.ok(error instanceof ExternalApiNetworkError);
          assert.equal(error.url, `${BASE_URL}unreachable`);
          assert.ok(error.cause instanceof TypeError);
          return true;
        },
      );
    },
  );
});

test("classifies malformed JSON separately from schema validation failures", async () => {
  await withMockedFetch(
    async () =>
      new Response("<html>not JSON</html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    async () => {
      const client = new ExternalApiClient({ baseUrl: BASE_URL });

      await assert.rejects(
        client.get("malformed", { responseSchema: UnknownJsonSchema }),
        (error) => {
          assert.ok(error instanceof ExternalApiResponseError);
          assert.equal(error.status, 200);
          assert.equal(error.contentType, "text/html; charset=utf-8");
          assert.equal(error.responseBody, "<html>not JSON</html>");
          return true;
        },
      );
    },
  );
});
