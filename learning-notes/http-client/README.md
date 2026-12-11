# ExternalApiClient — standalone TypeScript learning exercise

This directory contains a small, independent TypeScript HTTP-client exercise. It is a learning/reference utility only: **it is not part of the Procurement Management API and must not be imported into the production NestJS application.** Keep its source, examples, tests, dependencies and scripts inside `learning-notes/http-client/`.

## Scope

The exercise currently demonstrates:

- A configurable absolute HTTP/HTTPS base URL.
- A typed JSON `GET` request using Node.js's built-in `fetch`.
- Common headers and per-request header overrides.
- URL query parameters, including repeated keys for array values.
- A default request timeout and a per-request timeout override.
- Separate error classes for network failures, timeouts, non-2xx HTTP responses and invalid JSON responses.
- Automated tests using mocked `fetch` implementations.

Only `GET` is implemented at this stage. Additional HTTP methods and runtime schema validation are intentionally outside the current D23 exercise.

## Requirements and setup

- Node.js 18 or newer (global `fetch`, `Headers`, `Response`, `AbortController` and `node:test` are used).
- npm.

Run these commands from this directory:

```bash
npm install
npm run typecheck
npm test
```

`npm test` builds the TypeScript files and runs the Node.js test runner. The tests mock `globalThis.fetch`, so they do not require internet access or a running external API.

## Base URL and client configuration

Create the client with an absolute `baseUrl` and optional common headers and timeout:

```typescript
import { ExternalApiClient } from "../src/external-api-client.js";

const client = new ExternalApiClient({
  baseUrl: "https://httpbin.org",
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

The client normalizes the base URL to end with `/`. Request paths must be relative; a leading slash is removed before resolution, so `baseUrl: "https://api.example.com/v1"` with path `"/products"` resolves to `https://api.example.com/v1/products`. Absolute request URLs and protocol-relative paths are rejected.

## GET request options

`get<TResponse>(path, options?)` accepts query parameters, request-specific headers and an optional timeout override:

```typescript
interface ProductSearchResponse {
  items: Array<{ id: number; name: string }>;
}

const result = await client.get<ProductSearchResponse>("/products", {
  query: {
    search: "office supplies",
    page: 1,
    active: true,
    tag: ["catalog", "search"],
  },
  headers: {
    "X-Request-Source": "product-search-example",
  },
  timeoutMs: 3_000,
});
```

Behavior:

- Per-request headers override common headers with the same name; all other common headers remain.
- Query values can be strings, numbers, booleans, arrays of those values, `null` or `undefined`.
- Query values are URL-encoded. Numbers and booleans are converted to strings.
- Array values create repeated keys, for example `tag=catalog&tag=search`.
- `null` and `undefined` values are omitted.
- A query option replaces any existing value for the same key in the path's query string.
- A per-request `timeoutMs` overrides the configured default for that request.
- The timeout covers both obtaining the response and reading its body.

The generic `TResponse` provides compile-time TypeScript typing only. It does **not** validate the shape of untrusted JSON at runtime; runtime schema validation is a separate future exercise.

## Error handling

The client throws dedicated error classes. Callers should use `instanceof` rather than parsing error-message text.

| Error class                | When it is thrown                                                                        | Useful properties                                       |
| -------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `ExternalApiNetworkError`  | Fetch fails or the response body cannot be read before a complete response is available. | `url`, `cause`                                          |
| `ExternalApiTimeoutError`  | The configured timeout expires while obtaining or reading the response.                  | `url`, `timeoutMs`, `cause`                             |
| `ExternalApiHttpError`     | The server returns a non-2xx HTTP status, including 4xx and 5xx.                         | `url`, `status`, `statusText`, `responseBody`           |
| `ExternalApiResponseError` | The server returns a successful status, but the response body is not valid JSON.         | `url`, `status`, `contentType`, `responseBody`, `cause` |

The client reads the response body as text and checks the HTTP status before parsing JSON. Therefore, a 503 response containing an HTML error page is an `ExternalApiHttpError`, not an `ExternalApiResponseError`. A successful empty response (such as HTTP 204) is not valid JSON for this `get<TResponse>()` method and raises `ExternalApiResponseError`.

Example:

```typescript
import {
  ExternalApiHttpError,
  ExternalApiNetworkError,
  ExternalApiResponseError,
  ExternalApiTimeoutError,
} from "../src/external-api-client.js";

try {
  const result = await client.get<ProductSearchResponse>("/products");
  console.log(result);
} catch (error) {
  if (error instanceof ExternalApiTimeoutError) {
    console.error(`Request timed out after ${error.timeoutMs} ms.`);
  } else if (error instanceof ExternalApiNetworkError) {
    console.error("Could not reach or read from the API.", error.cause);
  } else if (error instanceof ExternalApiHttpError) {
    console.error(`API returned HTTP ${error.status}.`, error.responseBody);
  } else if (error instanceof ExternalApiResponseError) {
    console.error("API returned invalid JSON.", error.cause);
  } else {
    throw error;
  }
}
```

Check `ExternalApiTimeoutError` before `ExternalApiNetworkError`; the two classes represent different failure categories.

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

The basic example and parts of the error demonstration call `https://httpbin.org`; they require internet access and depend on that third-party service being reachable. They are illustrative manual examples, not unit tests. A DNS, TLS, routing, connection-reset or service-availability problem can make them fail even when the local client build and mocked unit tests pass. The network-error demonstration uses a deliberately unavailable local port at `127.0.0.1:1`.

## Unit tests

Run:

```bash
npm test
```

The suite uses Node.js's built-in `node:test` and `node:assert/strict`; it does not add a testing-framework dependency. `globalThis.fetch` is replaced with controlled mocks, so no real network requests are made.

The six tests cover:

1. A successful JSON response is parsed and returned.
2. An aborted request is classified as `ExternalApiTimeoutError`.
3. A 4xx response is classified as `ExternalApiHttpError` and retains its status and body.
4. A 5xx response is classified as `ExternalApiHttpError` and retains its status and body.
5. A rejected fetch is classified as `ExternalApiNetworkError`.
6. Invalid JSON in a successful response is classified as `ExternalApiResponseError`.

The network and malformed-JSON tests are regression checks for the D23-T3 error handling; the first four cases cover the required D23-T4 scenarios.

## Directory structure

```text
learning-notes/http-client/
├── examples/
│   ├── basic-get.ts
│   └── error-handling.ts
├── src/
│   └── external-api-client.ts
├── tests/
│   └── external-api-client.test.mjs
├── .gitignore
├── package.json
├── README.md
└── tsconfig.json
```

`node_modules/`, `dist/` and `coverage/` are ignored by the local `.gitignore`.

## Repository isolation and commit

Keep every exercise file under `learning-notes/http-client/`. Do not import `ExternalApiClient` into `src/`, NestJS modules, providers, controllers or any production feature. Do not add this exercise as a dependency of the production application.

From the root of the existing repository, review the changes and stage only this directory:

```bash
git status --short
git add learning-notes/http-client/
git diff --cached --stat
git diff --cached -- learning-notes/http-client/
git commit -m "Document standalone external API client exercise"
git push
```

Keep your existing `feature/procurement-api` branch. If unrelated files are already modified, leave them unstaged; verify the staged diff contains only `learning-notes/http-client/` before committing.
