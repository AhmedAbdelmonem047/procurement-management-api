# ExternalApiClient — standalone TypeScript learning exercise

This directory contains a small, independent TypeScript HTTP-client exercise. It is a learning/reference utility only: **it is not part of the Procurement Management API and must not be imported into the production NestJS application.** Keep its source, examples, tests, dependencies and scripts inside `learning-notes/http-client/`.

## Scope

The exercise demonstrates:

- A configurable absolute HTTP/HTTPS base URL.
- Typed JSON `GET`, `POST`, `PUT`, `PATCH` and `DELETE` methods.
- Separate TypeScript request and response interfaces for the example product contract.
- Runtime validation of every non-empty successful JSON response with a caller-supplied Zod schema.
- Separate errors for network failures, timeouts, non-2xx HTTP statuses, malformed JSON, schema-validation failures and missing response schemas.
- Safe relative path templates using `{parameterName}` placeholders.
- Encoded path parameters and query parameters, including repeated query keys for arrays.
- Page/limit request parameters and Zod-validated paginated response metadata.
- Automated unit tests using mocked `fetch`; the test suite makes no real external API calls.

## Requirements and setup

- Node.js 18 or newer (global `fetch`, `Headers`, `Response`, `AbortController` and `node:test` are used).
- npm.

Run these commands from this directory:

```bash
npm install
npm run typecheck
npm test
```

Zod is a runtime dependency because the HTTP client uses it to validate untrusted responses. TypeScript is a development dependency. `npm test` builds the exercise and runs the Node.js test runner. All tests replace `globalThis.fetch` with mocks, so they do not require internet access or a running external API.

## Base URL and client configuration

Create the client with an absolute `baseUrl` and optional common headers and timeout:

```typescript
import { ExternalApiClient } from "../src/external-api-client.js";

const client = new ExternalApiClient({
  baseUrl: "https://api.example.com/v1",
  headers: {
    "X-Client-Name": "procurement-api-learning-exercise",
  },
  timeoutMs: 5_000,
});
```

| Configuration | Purpose                                     | Default / rule                                                                                       |
| ------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `baseUrl`     | Base address used to resolve request paths. | Required; must be an absolute `http:` or `https:` URL. Query strings and fragments are not accepted. |
| `headers`     | Headers sent with every request.            | Defaults to `Accept: application/json`.                                                              |
| `timeoutMs`   | Maximum time allowed for a request.         | `10_000` milliseconds (10 seconds). Must be a positive integer no greater than `2_147_483_647`.      |

The client normalizes the base URL to end with `/`. A request path is relative to that base path. Absolute URLs, protocol-relative paths, missing path parameters and paths that escape the configured base path are rejected.

## Request and response contracts

The example interfaces are in `src/contracts.ts`:

```typescript
export interface CreateProductRequest {
  name: string;
  price: number;
}

export interface UpdateProductRequest {
  name?: string;
  price?: number;
}

export interface ProductResponse {
  id: number;
  name: string;
  price: number;
}
```

Interfaces provide compile-time checking for code written in TypeScript. They do not validate data received over the network. The matching runtime response schema is defined in `src/schemas.ts`:

```typescript
import { z } from "zod";

export const ProductResponseSchema = z
  .object({
    id: z.number().int().positive(),
    name: z.string().min(1),
    price: z.number().nonnegative(),
  })
  .strict();
```

Pass a Zod schema as `responseSchema` for every method that expects a JSON response. The client parses the response as JSON and then calls `safeParseAsync`. It returns the validated data, not the unchecked `JSON.parse` value. A schema mismatch raises `ExternalApiValidationError` with the HTTP status, response body and Zod issues.

The schema is selected by the caller because different endpoints return different response contracts. The client does not assume that every response is a product.

## Supported request methods

All methods accept request options for headers, path parameters, query parameters and a timeout override. Methods that return JSON also require a `responseSchema`.

| Method        | Signature shape                                   | Behavior                                                                                                        |
| ------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| GET           | `get<TResponse>(path, options)`                   | Sends no request body and validates the JSON response.                                                          |
| POST          | `post<TRequest, TResponse>(path, body, options)`  | Serializes a typed request body and validates the JSON response.                                                |
| PUT           | `put<TRequest, TResponse>(path, body, options)`   | Serializes a typed request body and validates the JSON response.                                                |
| PATCH         | `patch<TRequest, TResponse>(path, body, options)` | Serializes a typed request body and validates the JSON response.                                                |
| DELETE        | `delete<TResponse>(path, options)`                | Sends no request body. A JSON response requires a schema; an empty successful response resolves to `undefined`. |
| Paginated GET | `getPaginated<TItem>(path, itemSchema, options?)` | Adds page/limit parameters and validates each item and pagination metadata.                                     |

### GET example

```typescript
import { z } from "zod";

import { ProductResponseSchema } from "../src/schemas.js";

const ProductListSchema = z.object({
  items: z.array(ProductResponseSchema),
});

type ProductListResponse = z.infer<typeof ProductListSchema>;

const result: ProductListResponse = await client.get("products", {
  responseSchema: ProductListSchema,
  query: {
    search: "office supplies",
    active: true,
    tag: ["catalog", "search"],
  },
});
```

### POST, PUT and PATCH examples

The first generic parameter describes the request body; the second describes the validated response:

```typescript
import type {
  CreateProductRequest,
  ProductResponse,
  UpdateProductRequest,
} from "../src/contracts.js";
import { ProductResponseSchema } from "../src/schemas.js";

const createInput: CreateProductRequest = {
  name: "Keyboard",
  price: 1200,
};

const created: ProductResponse = await client.post<
  CreateProductRequest,
  ProductResponse
>("products", createInput, {
  responseSchema: ProductResponseSchema,
});

const replaced = await client.put<CreateProductRequest, ProductResponse>(
  "products/{productId}",
  { name: "Mechanical keyboard", price: 1800 },
  {
    pathParams: { productId: created.id },
    responseSchema: ProductResponseSchema,
  },
);

const updateInput: UpdateProductRequest = { price: 1600 };
const updated = await client.patch<UpdateProductRequest, ProductResponse>(
  "products/{productId}",
  updateInput,
  {
    pathParams: { productId: created.id },
    responseSchema: ProductResponseSchema,
  },
);
```

The client serializes the supplied body with `JSON.stringify`. It adds `Content-Type: application/json` when no content type is already present. A configured common content type or a per-request override is preserved. A body that cannot be serialized as JSON is rejected before `fetch` is called.

### DELETE example

A DELETE endpoint may return no content:

```typescript
const emptyDeletion = await client.delete("products/{productId}", {
  pathParams: { productId: 31 },
});
// Empty successful response, such as HTTP 204: undefined.
```

For an endpoint that returns JSON, supply its schema:

```typescript
const DeleteResponseSchema = z.object({
  id: z.number().int(),
  deleted: z.boolean(),
});

const deletion = await client.delete("products/{productId}", {
  pathParams: { productId: 31 },
  responseSchema: DeleteResponseSchema,
});
```

A non-empty successful JSON response without a schema raises `ExternalApiSchemaRequiredError`; the client will not treat unchecked JSON as trusted data.

## URL path and query handling

Use `{name}` placeholders for values that belong in individual path segments:

```typescript
const product = await client.get("products/{productId}", {
  pathParams: { productId: "office/chair 7" },
  responseSchema: ProductResponseSchema,
});
```

The value is percent-encoded as one path segment, so a slash or space in a parameter cannot add another path segment. Missing placeholders, unused path parameters, invalid placeholders, empty values, dot segments and paths escaping the configured base path are rejected before `fetch` is called.

Query parameters can be supplied in the path or through `options.query`:

```typescript
const response = await client.get("products?active=false&tag=old", {
  query: {
    active: true,
    tag: ["catalog", "search"],
    page: 2,
    omitted: null,
  },
  responseSchema: ProductListSchema,
});
```

Behavior:

- Query values can be strings, numbers, booleans, arrays of those values, `null` or `undefined`.
- Query values are URL-encoded. Numbers and booleans are converted to strings.
- Array values create repeated keys, for example `tag=catalog&tag=search`.
- `null` and `undefined` values are omitted.
- An `options.query` value replaces existing values for the same key in the path query string.
- Path parameters are encoded separately and never interpreted as query parameters.

## Pagination

`getPaginated` is a convenience method for APIs that use `page` and `limit` query parameters and return this response shape:

```typescript
{
  items: ProductResponse[];
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
  };
}
```

Example:

```typescript
const page = await client.getPaginated(
  "categories/{categoryId}/products",
  ProductResponseSchema,
  {
    pathParams: { categoryId: 4 },
    page: 2,
    limit: 10,
    query: { sort: "name", direction: "asc" },
  },
);

console.log(page.items);
console.log(page.pagination.totalPages);
```

`page` and `limit` default to `1` and `20`. Both must be positive integers. The pagination options (including their defaults) override `page` or `limit` values in `query`. The generated Zod response schema validates every item and the pagination metadata before the method returns. APIs with a different pagination envelope should use `get` with their own response schema instead.

## Shared request behavior

- Per-request headers override common headers with the same name; all other common headers remain.
- JSON body methods set `Content-Type: application/json` only when no content type is already present.
- A per-request `timeoutMs` overrides the configured default for that request.
- The timeout covers obtaining the response and reading its body.
- All methods use the same URL, network, timeout, HTTP status and JSON parsing logic.
- Successful JSON responses are never returned without passing their supplied Zod schema.

## Error handling

The client exposes dedicated errors. Callers should use `instanceof` rather than parsing message text.

| Error class                      | When it is thrown                                                                        | Useful properties                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `ExternalApiNetworkError`        | Fetch fails or the response body cannot be read before a complete response is available. | `url`, `cause`                                                    |
| `ExternalApiTimeoutError`        | The configured timeout expires while obtaining or reading the response.                  | `url`, `timeoutMs`, `cause`                                       |
| `ExternalApiHttpError`           | The server returns a non-2xx HTTP status, including 4xx and 5xx.                         | `url`, `status`, `statusText`, `responseBody`                     |
| `ExternalApiResponseError`       | The server returns a successful status, but the body is not valid JSON.                  | `url`, `status`, `contentType`, `responseBody`, `cause`           |
| `ExternalApiValidationError`     | Valid JSON does not match the supplied Zod schema.                                       | `url`, `status`, `contentType`, `responseBody`, `issues`, `cause` |
| `ExternalApiSchemaRequiredError` | A non-empty successful JSON response is received without a schema.                       | `url`, `status`, `responseBody`                                   |

The client checks the HTTP status before parsing JSON. A 503 response containing an HTML error page is therefore an `ExternalApiHttpError`, not a JSON or schema error. Malformed JSON is classified as `ExternalApiResponseError`; valid JSON with a missing field or wrong type is classified as `ExternalApiValidationError`.

## Abstraction, design boundaries and limitations

`ExternalApiClient` is a deliberately small wrapper around Node.js's built-in `fetch`. It centralizes the request behavior used by the five HTTP methods rather than duplicating URL, header, timeout and error handling in each method.

The implementation is split into these responsibilities:

| Component                               | Responsibility                                                                                                                                                              |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ExternalApiClientConfig`               | Supplies the absolute base URL, common headers and default timeout.                                                                                                         |
| `get`, `post`, `put`, `patch`, `delete` | Expose typed method-specific entry points. POST, PUT and PATCH serialize a JSON request body; DELETE supports either an empty response or a schema-validated JSON response. |
| Shared private request pipeline         | Builds the URL and merged headers, applies the timeout, calls `fetch`, checks the HTTP status, parses JSON and validates it.                                                |
| `src/contracts.ts`                      | Defines compile-time TypeScript request, response and pagination interfaces.                                                                                                |
| `src/schemas.ts`                        | Defines reusable Zod schemas and the paginated-response schema builder.                                                                                                     |
| `getPaginated`                          | Reuses GET with a generated Zod schema for the `{ items, pagination }` response envelope.                                                                                   |
| Error classes                           | Distinguish network, timeout, HTTP status, malformed JSON, schema-validation and missing-schema failures.                                                                   |

The TypeScript interfaces and Zod schemas serve different purposes. TypeScript checks code during compilation; it cannot guarantee that a remote server returned the expected shape. The client therefore requires a caller-supplied Zod schema for every non-empty successful JSON response. The validated Zod output is what the method returns.

### Deliberate limitations

This exercise demonstrates a JSON-oriented client abstraction; it is not a complete general-purpose HTTP library or a production-ready integration. In particular:

- **Request-body validation is not implemented.** `TRequest` gives compile-time typing to POST, PUT and PATCH inputs, and the client checks that the body can be JSON-serialized. It does not run a Zod schema against outgoing request data.
- **JSON responses are the supported response format.** The client reads a response body as text and parses successful non-empty bodies as JSON. It does not provide raw-text, binary, file-download, multipart-upload or streaming-response APIs.
- **Pagination supports one convention.** `getPaginated` uses `page` and `limit` query parameters and expects `{ items, pagination }` with `page`, `limit`, `totalItems` and `totalPages`. Cursor-based pagination or a different response envelope is not built in; use `get` with an endpoint-specific Zod schema for a different shape.
- **No authentication lifecycle is included.** Callers can supply common or per-request headers, but the client does not acquire credentials, refresh tokens, or implement an authentication flow.
- **No retry or resilience policy is included.** Failed requests are surfaced through the documented errors. The client does not retry, apply exponential backoff, implement a circuit breaker, rate-limit requests or cache responses.
- **No application-level observability layer is included.** Structured logging, metrics, tracing, request correlation, and telemetry are outside this exercise.
- **The caller does not supply an abort signal.** The client creates an `AbortController` for its configured timeout; custom caller cancellation and coordinated cancellation are not part of this API.

These omissions are intentional learning boundaries, not guarantees that the features are unnecessary in a real integration. A production client would need requirements-specific decisions about authentication and secret handling, retry safety (especially for writes), rate limits, observability, cancellation, data formats, and operational failure modes before it could be considered production-ready.

### Production isolation boundary

All code, examples, tests, dependencies and scripts for this exercise must remain under `learning-notes/http-client/`. The exercise must not be imported by or registered in the production NestJS module tree. Do not add `ExternalApiClient` as a provider, inject it into procurement services, add its dependencies to the root production package, or make procurement endpoints call HTTPBin or another external API as part of this task.

The manual HTTPBin examples are standalone demonstrations only. The automated test suite uses mocked `fetch`, so it can verify the client contract without depending on an external service. The future Procurement API should implement its own required domain behavior and should not acquire an unrelated external-service dependency from this learning exercise.

## Examples

Build the exercise and run the basic HTTPBin request:

```bash
npm run build
node dist/examples/basic-get.js
```

Run the error-category demonstration:

```bash
npm run demo:errors
```

The manual examples call `https://httpbin.org`; they require internet access and depend on that third-party service being reachable. They are illustrative examples, not unit tests. A DNS, TLS, routing, connection-reset or service-availability problem can make them fail even when the local client build and mocked unit tests pass. The network-error demonstration uses a deliberately unavailable local port at `127.0.0.1:1`.

`examples/http-methods.ts` and `examples/pagination.ts` are compile-checked usage examples only. They are not invoked automatically and make no requests during build or type-checking.

## Unit tests

Run:

```bash
npm run typecheck
npm test
```

The suite uses Node.js's built-in `node:test` and `node:assert/strict`. It replaces `globalThis.fetch` with controlled mocks; it does not call HTTPBin or any other external service.

The 21 tests cover:

1. Successful GET response parsing and schema validation.
2. POST method, JSON serialization, content type and schema validation.
3. PUT method, JSON serialization, common headers and schema validation.
4. PATCH method, JSON serialization, content-type override and schema validation.
5. DELETE without a body and empty HTTP 204 response.
6. DELETE with a validated JSON response.
7. Rejection of non-empty DELETE JSON without a schema.
8. Wrong-type response fields rejected by Zod.
9. Missing required response fields rejected by Zod.
10. Rejection of non-empty JSON without a response schema.
11. Encoded path parameters and query values, including repeated keys and query overrides.
12. Missing and unused path parameters rejected before `fetch`.
13. Path traversal outside the configured base path rejected before `fetch`.
14. Page/limit query parameters and paginated response validation.
15. Default pagination values.
16. Invalid page/limit values rejected before `fetch`.
17. Timeout classification.
18. 4xx HTTP error classification and response details.
19. 5xx HTTP error classification and response details.
20. Network error classification.
21. Malformed JSON response classification.

## Directory structure

```text
learning-notes/http-client/
├── examples/
│   ├── basic-get.ts
│   ├── error-handling.ts
│   ├── http-methods.ts
│   └── pagination.ts
├── src/
│   ├── contracts.ts
│   ├── external-api-client.ts
│   └── schemas.ts
├── tests/
│   └── external-api-client.test.mjs
├── .gitignore
├── package.json
├── package-lock.json
├── README.md
└── tsconfig.json
```

`node_modules/`, `dist/` and `coverage/` are ignored by the local `.gitignore`.

## Repository isolation and commit

Keep every exercise file under `learning-notes/http-client/`. Do not import `ExternalApiClient` into `src/`, NestJS modules, providers, controllers or any production feature. Do not add this exercise as a dependency of the production application.

From the root of the existing repository, review and stage only this directory:

```bash
git status --short
git diff --check
git add learning-notes/http-client/README.md
git diff --cached --stat
git diff --cached -- learning-notes/http-client/README.md
```

Commit the verified learning exercise:

```bash
git commit -m "docs(http-client): document abstraction and limits"
git push
```

Keep your existing `feature/procurement-api` branch. If unrelated files are modified, leave them unstaged; verify the staged diff contains only `learning-notes/http-client/` before committing.
