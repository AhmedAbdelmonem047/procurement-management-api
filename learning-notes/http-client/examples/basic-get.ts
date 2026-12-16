import { z } from "zod";

import { ExternalApiClient } from "../src/external-api-client.js";

const HttpBinGetResponseSchema = z.object({
  args: z.record(z.string(), z.string()),
  headers: z.record(z.string(), z.string()),
  url: z.string().url(),
});

interface HttpBinGetResponse {
  args: Record<string, string>;
  headers: Record<string, string>;
  url: string;
}

const client = new ExternalApiClient({
  baseUrl: "https://httpbin.org",
  headers: {
    "X-Client-Name": "procurement-api-learning-exercise",
  },
  timeoutMs: 5_000,
});

const response: HttpBinGetResponse = await client.get<HttpBinGetResponse>(
  "/get",
  {
    responseSchema: HttpBinGetResponseSchema,
    query: {
      search: "office supplies",
      page: 1,
      active: true,
    },
    headers: {
      "X-Request-Source": "http-client example",
    },
  },
);

console.log(`Requested URL: ${response.url}`);
console.log("Query parameters:", response.args);
console.log("Common header:", response.headers["X-Client-Name"]);
console.log("Per-request header:", response.headers["X-Request-Source"]);
