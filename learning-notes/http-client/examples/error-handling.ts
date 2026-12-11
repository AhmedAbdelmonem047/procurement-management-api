import { z } from "zod";

import {
  ExternalApiClient,
  ExternalApiHttpError,
  ExternalApiNetworkError,
  ExternalApiResponseError,
  ExternalApiTimeoutError,
  ExternalApiValidationError,
} from "../src/external-api-client.js";

const AnyJsonSchema = z.unknown();

async function showErrorCategory(
  label: string,
  request: () => Promise<unknown>,
): Promise<void> {
  try {
    await request();
    console.log(`${label}: request unexpectedly succeeded.`);
  } catch (error) {
    if (error instanceof ExternalApiTimeoutError) {
      console.log(`${label}: timeout after ${error.timeoutMs} ms.`);
    } else if (error instanceof ExternalApiNetworkError) {
      console.log(`${label}: network failure (${error.message})`);
    } else if (error instanceof ExternalApiHttpError) {
      console.log(`${label}: HTTP ${error.status} ${error.statusText}`);
    } else if (error instanceof ExternalApiResponseError) {
      console.log(
        `${label}: invalid JSON (content type: ${error.contentType ?? "not supplied"}).`,
      );
    } else if (error instanceof ExternalApiValidationError) {
      console.log(
        `${label}: response schema mismatch (${error.issues.length} issue(s)).`,
      );
    } else {
      throw error;
    }
  }
}

const unavailableService = new ExternalApiClient({
  // Port 1 is used only to demonstrate a refused local TCP connection.
  baseUrl: "http://127.0.0.1:1",
  timeoutMs: 2_000,
});

const httpBin = new ExternalApiClient({
  baseUrl: "https://httpbin.org",
  timeoutMs: 5_000,
});

await showErrorCategory("Network error", () =>
  unavailableService.get("unavailable", { responseSchema: AnyJsonSchema }),
);
await showErrorCategory("HTTP error", () =>
  httpBin.get("/status/503", { responseSchema: AnyJsonSchema }),
);
await showErrorCategory("Malformed response", () =>
  httpBin.get("/html", { responseSchema: AnyJsonSchema }),
);
