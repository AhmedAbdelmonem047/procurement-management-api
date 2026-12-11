import { ExternalApiClient } from "../src/external-api-client.js";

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

const response = await client.get<HttpBinGetResponse>("/get", {
  query: {
    search: "office supplies",
    page: 1,
    active: true,
  },
  headers: {
    "X-Request-Source": "D23-T2 example",
  },
});

console.log(`Requested URL: ${response.url}`);
console.log("Query parameters:", response.args);
console.log("Common header:", response.headers["X-Client-Name"]);
console.log("Per-request header:", response.headers["X-Request-Source"]);
