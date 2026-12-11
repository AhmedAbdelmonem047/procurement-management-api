export type QueryParamPrimitive = string | number | boolean;

export type QueryParamValue =
  | QueryParamPrimitive
  | readonly QueryParamPrimitive[]
  | null
  | undefined;

export type QueryParams = Readonly<Record<string, QueryParamValue>>;

export interface ExternalApiClientConfig {
  baseUrl: string;
  /** Headers included with every request unless overridden per request. */
  headers?: HeadersInit;
  /** Default request timeout in milliseconds. Defaults to 10 seconds. */
  timeoutMs?: number;
}

export interface ExternalApiRequestOptions {
  /** Per-request headers override common headers with the same name. */
  headers?: HeadersInit;
  /** Query parameters added to the request URL. Arrays produce repeated keys. */
  query?: QueryParams;
  /** Overrides the client's default timeout for this request. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Base class for errors raised while making or interpreting an API request. */
export abstract class ExternalApiClientError extends Error {
  readonly url: string;

  protected constructor(message: string, url: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.url = url;
  }
}

/** The request could not obtain or finish reading an HTTP response. */
export class ExternalApiNetworkError extends ExternalApiClientError {
  constructor(url: string, cause?: unknown) {
    super(
      `Network request to ${url} failed before a complete HTTP response was received.`,
      url,
      cause,
    );
  }
}

/** The request was aborted because its configured timeout elapsed. */
export class ExternalApiTimeoutError extends ExternalApiClientError {
  readonly timeoutMs: number;

  constructor(url: string, timeoutMs: number, cause?: unknown) {
    super(`Request to ${url} timed out after ${timeoutMs} ms.`, url, cause);
    this.timeoutMs = timeoutMs;
  }
}

/** The server returned a non-2xx HTTP status. */
export class ExternalApiHttpError extends ExternalApiClientError {
  readonly status: number;
  readonly statusText: string;
  readonly responseBody: string;

  constructor(
    url: string,
    status: number,
    statusText: string,
    responseBody: string,
  ) {
    const statusDescription = statusText ? ` ${statusText}` : "";
    super(
      `External API returned HTTP ${status}${statusDescription} for ${url}.`,
      url,
    );
    this.status = status;
    this.statusText = statusText;
    this.responseBody = responseBody;
  }
}

/** The server returned a successful status, but its body was not valid JSON. */
export class ExternalApiResponseError extends ExternalApiClientError {
  readonly status: number;
  readonly contentType: string | null;
  readonly responseBody: string;

  constructor(
    url: string,
    status: number,
    contentType: string | null,
    responseBody: string,
    cause?: unknown,
  ) {
    super(
      `External API returned an invalid JSON response (HTTP ${status}) for ${url}.`,
      url,
      cause,
    );
    this.status = status;
    this.contentType = contentType;
    this.responseBody = responseBody;
  }
}

/**
 * A deliberately small, standalone HTTP client used by the learning exercise.
 * It demonstrates shared headers, query parameters, timeouts and request errors.
 */
export class ExternalApiClient {
  private readonly baseUrl: URL;
  private readonly defaultHeaders: Headers;
  private readonly timeoutMs: number;

  constructor(config: ExternalApiClientConfig) {
    let parsedBaseUrl: URL;

    try {
      parsedBaseUrl = new URL(config.baseUrl);
    } catch {
      throw new TypeError(
        "ExternalApiClient baseUrl must be a valid absolute URL.",
      );
    }

    if (
      parsedBaseUrl.protocol !== "http:" &&
      parsedBaseUrl.protocol !== "https:"
    ) {
      throw new TypeError("ExternalApiClient baseUrl must use HTTP or HTTPS.");
    }

    if (parsedBaseUrl.search || parsedBaseUrl.hash) {
      throw new TypeError(
        "ExternalApiClient baseUrl must not include a query string or fragment.",
      );
    }

    // Keep a trailing slash so relative paths are appended to any base path.
    parsedBaseUrl.pathname = `${parsedBaseUrl.pathname.replace(/\/+$/, "")}/`;
    this.baseUrl = parsedBaseUrl;

    this.defaultHeaders = new Headers({ Accept: "application/json" });
    if (config.headers !== undefined) {
      new Headers(config.headers).forEach((value, name) => {
        this.defaultHeaders.set(name, value);
      });
    }

    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.validateTimeout(this.timeoutMs);
  }

  /** Make a typed GET request and return its JSON body. */
  async get<TResponse>(
    path: string,
    options: ExternalApiRequestOptions = {},
  ): Promise<TResponse> {
    const url = this.buildUrl(path, options.query);
    const headers = this.buildHeaders(options.headers);
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;

    this.validateTimeout(timeoutMs);

    const timeoutController = new AbortController();
    const timeoutHandle = setTimeout(
      () => timeoutController.abort(),
      timeoutMs,
    );

    try {
      let response: Response;

      try {
        response = await fetch(url, {
          method: "GET",
          headers,
          signal: timeoutController.signal,
        });
      } catch (cause) {
        if (timeoutController.signal.aborted) {
          throw new ExternalApiTimeoutError(url.toString(), timeoutMs, cause);
        }

        throw new ExternalApiNetworkError(url.toString(), cause);
      }

      let responseBody: string;

      try {
        responseBody = await response.text();
      } catch (cause) {
        if (timeoutController.signal.aborted) {
          throw new ExternalApiTimeoutError(url.toString(), timeoutMs, cause);
        }

        throw new ExternalApiNetworkError(url.toString(), cause);
      }

      if (!response.ok) {
        throw new ExternalApiHttpError(
          url.toString(),
          response.status,
          response.statusText,
          responseBody,
        );
      }

      try {
        return JSON.parse(responseBody) as TResponse;
      } catch (cause) {
        throw new ExternalApiResponseError(
          url.toString(),
          response.status,
          response.headers.get("content-type"),
          responseBody,
          cause,
        );
      }
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  private buildUrl(path: string, query?: QueryParams): URL {
    const normalizedPath = path.trim();

    if (!normalizedPath) {
      throw new TypeError("Request path must not be empty.");
    }

    if (
      /^[a-z][a-z\d+.-]*:/i.test(normalizedPath) ||
      normalizedPath.startsWith("//")
    ) {
      throw new TypeError(
        "Request path must be relative to the configured baseUrl.",
      );
    }

    const relativePath = normalizedPath.replace(/^\/+/, "");
    const url = new URL(relativePath, this.baseUrl);

    if (query !== undefined) {
      for (const [key, value] of Object.entries(query)) {
        // Explicit options replace any value already present in the path query.
        url.searchParams.delete(key);

        if (value === null || value === undefined) {
          continue;
        }

        if (Array.isArray(value)) {
          for (const item of value) {
            url.searchParams.append(key, String(item));
          }
        } else {
          url.searchParams.append(key, String(value));
        }
      }
    }

    return url;
  }

  private buildHeaders(requestHeaders?: HeadersInit): Headers {
    const headers = new Headers(this.defaultHeaders);

    if (requestHeaders !== undefined) {
      new Headers(requestHeaders).forEach((value, name) => {
        headers.set(name, value);
      });
    }

    return headers;
  }

  private validateTimeout(timeoutMs: number): void {
    if (
      !Number.isInteger(timeoutMs) ||
      timeoutMs <= 0 ||
      timeoutMs > MAX_TIMEOUT_MS
    ) {
      throw new RangeError(
        `timeoutMs must be a positive integer no greater than ${MAX_TIMEOUT_MS}.`,
      );
    }
  }
}
