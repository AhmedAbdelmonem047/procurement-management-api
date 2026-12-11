import { z } from "zod";

import type { PaginatedResponse } from "./contracts.js";
import { createPaginatedResponseSchema } from "./schemas.js";

export type QueryParamPrimitive = string | number | boolean;

export type QueryParamValue =
  | QueryParamPrimitive
  | readonly QueryParamPrimitive[]
  | null
  | undefined;

export type QueryParams = Readonly<Record<string, QueryParamValue>>;

export type PathParamValue = string | number;
export type PathParams = Readonly<Record<string, PathParamValue>>;

export type ExternalApiHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ExternalApiClientConfig {
  baseUrl: string;
  /** Headers included with every request unless overridden per request. */
  headers?: HeadersInit;
  /** Default request timeout in milliseconds. Defaults to 10 seconds. */
  timeoutMs?: number;
}

export interface ExternalApiRequestOptions<TResponse = unknown> {
  /** Per-request headers override common headers with the same name. */
  headers?: HeadersInit;
  /** Values used to safely replace `{name}` placeholders in the relative path. */
  pathParams?: PathParams;
  /** Query parameters added to the request URL. Arrays produce repeated keys. */
  query?: QueryParams;
  /** Zod schema used to validate an untrusted, successful JSON response. */
  responseSchema?: z.ZodType<TResponse>;
  /** Overrides the client's default timeout for this request. */
  timeoutMs?: number;
}

export type ValidatedExternalApiRequestOptions<TResponse> =
  ExternalApiRequestOptions<TResponse> & {
    responseSchema: z.ZodType<TResponse>;
  };

export interface PaginatedRequestOptions<TItem> extends Omit<
  ExternalApiRequestOptions<PaginatedResponse<TItem>>,
  "responseSchema"
> {
  /** 1-based page number. Defaults to 1. */
  page?: number;
  /** Maximum number of items per page. Defaults to 20. */
  limit?: number;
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

/** A successful JSON response did not satisfy the caller's Zod schema. */
export class ExternalApiValidationError extends ExternalApiClientError {
  readonly status: number;
  readonly contentType: string | null;
  readonly responseBody: string;
  readonly issues: z.ZodError["issues"];

  constructor(
    url: string,
    status: number,
    contentType: string | null,
    responseBody: string,
    issues: z.ZodError["issues"],
    cause?: unknown,
  ) {
    super(
      `External API response did not match the expected schema (HTTP ${status}) for ${url}.`,
      url,
      cause,
    );
    this.status = status;
    this.contentType = contentType;
    this.responseBody = responseBody;
    this.issues = issues;
  }
}

/** A non-empty JSON response cannot be trusted without a runtime schema. */
export class ExternalApiSchemaRequiredError extends ExternalApiClientError {
  readonly status: number;
  readonly responseBody: string;

  constructor(url: string, status: number, responseBody: string) {
    super(
      `A Zod response schema is required to validate the JSON response from ${url}.`,
      url,
    );
    this.status = status;
    this.responseBody = responseBody;
  }
}

/**
 * A deliberately small, standalone HTTP client used by the learning exercise.
 * It demonstrates typed JSON methods, shared headers, query parameters,
 * timeouts and consistent request errors. It is not a production integration.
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

  /** Make a GET request and validate its JSON body with the supplied Zod schema. */
  get<TResponse>(
    path: string,
    options: ValidatedExternalApiRequestOptions<TResponse>,
  ): Promise<TResponse> {
    return this.request<TResponse>("GET", path, options);
  }

  /** Send a typed JSON body with POST and validate the JSON response. */
  post<TRequest, TResponse>(
    path: string,
    body: TRequest,
    options: ValidatedExternalApiRequestOptions<TResponse>,
  ): Promise<TResponse> {
    return this.requestWithBody<TRequest, TResponse>(
      "POST",
      path,
      body,
      options,
    );
  }

  /** Send a typed JSON body with PUT and validate the JSON response. */
  put<TRequest, TResponse>(
    path: string,
    body: TRequest,
    options: ValidatedExternalApiRequestOptions<TResponse>,
  ): Promise<TResponse> {
    return this.requestWithBody<TRequest, TResponse>(
      "PUT",
      path,
      body,
      options,
    );
  }

  /** Send a typed JSON body with PATCH and validate the JSON response. */
  patch<TRequest, TResponse>(
    path: string,
    body: TRequest,
    options: ValidatedExternalApiRequestOptions<TResponse>,
  ): Promise<TResponse> {
    return this.requestWithBody<TRequest, TResponse>(
      "PATCH",
      path,
      body,
      options,
    );
  }

  /**
   * Fetch and validate one page of results. Pagination query parameters are
   * added automatically; page/limit options and defaults override query values.
   */
  async getPaginated<TItemSchema extends z.ZodType>(
    path: string,
    itemSchema: TItemSchema,
    options: PaginatedRequestOptions<z.output<TItemSchema>> = {},
  ): Promise<PaginatedResponse<z.output<TItemSchema>>> {
    const {
      page: requestedPage,
      limit: requestedLimit,
      ...requestOptions
    } = options;
    const page = requestedPage ?? 1;
    const limit = requestedLimit ?? 20;
    this.validatePositiveInteger(page, "page");
    this.validatePositiveInteger(limit, "limit");

    const responseSchema = createPaginatedResponseSchema(itemSchema);

    return this.get<PaginatedResponse<z.output<TItemSchema>>>(path, {
      ...requestOptions,
      query: {
        ...requestOptions.query,
        page,
        limit,
      },
      responseSchema,
    });
  }

  /**
   * Make a DELETE request. Empty successful responses resolve to undefined.
   * A non-empty JSON response must include a Zod responseSchema in options.
   */
  delete<TResponse>(
    path: string,
    options: ValidatedExternalApiRequestOptions<TResponse>,
  ): Promise<TResponse | undefined>;
  delete(path: string, options?: ExternalApiRequestOptions): Promise<undefined>;
  delete<TResponse = unknown>(
    path: string,
    options: ExternalApiRequestOptions<TResponse> = {},
  ): Promise<TResponse | undefined> {
    return this.request<TResponse>("DELETE", path, options, true);
  }

  private requestWithBody<TRequest, TResponse>(
    method: "POST" | "PUT" | "PATCH",
    path: string,
    body: TRequest,
    options: ValidatedExternalApiRequestOptions<TResponse>,
  ): Promise<TResponse> {
    let serializedBody: string | undefined;

    try {
      serializedBody = JSON.stringify(body);
    } catch (cause) {
      throw new TypeError("Request body must be JSON-serializable.", { cause });
    }

    // JSON.stringify can return undefined for unsupported top-level values.
    if (serializedBody === undefined) {
      throw new TypeError("Request body must be JSON-serializable.");
    }

    return this.request<TResponse>(
      method,
      path,
      options,
      false,
      serializedBody,
    );
  }

  /** Shared implementation keeps URL, header, timeout and error behavior consistent. */
  private async request<TResponse>(
    method: ExternalApiHttpMethod,
    path: string,
    options: ExternalApiRequestOptions<TResponse>,
    allowEmptyResponse = false,
    body?: string,
  ): Promise<TResponse> {
    const url = this.buildUrl(path, options.pathParams, options.query);
    const headers = this.buildHeaders(options.headers);

    if (body !== undefined && !headers.has("content-type")) {
      headers.set("Content-Type", "application/json");
    }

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
        const requestInit: RequestInit = {
          method,
          headers,
          signal: timeoutController.signal,
        };

        if (body !== undefined) {
          requestInit.body = body;
        }

        response = await fetch(url, requestInit);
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

      if (allowEmptyResponse && responseBody.length === 0) {
        return undefined as TResponse;
      }

      let parsedJson: unknown;

      try {
        parsedJson = JSON.parse(responseBody) as unknown;
      } catch (cause) {
        throw new ExternalApiResponseError(
          url.toString(),
          response.status,
          response.headers.get("content-type"),
          responseBody,
          cause,
        );
      }

      if (options.responseSchema === undefined) {
        throw new ExternalApiSchemaRequiredError(
          url.toString(),
          response.status,
          responseBody,
        );
      }

      const validation =
        await options.responseSchema.safeParseAsync(parsedJson);
      if (!validation.success) {
        throw new ExternalApiValidationError(
          url.toString(),
          response.status,
          response.headers.get("content-type"),
          responseBody,
          validation.error.issues,
          validation.error,
        );
      }

      return validation.data;
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  private buildUrl(
    path: string,
    pathParams?: PathParams,
    query?: QueryParams,
  ): URL {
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

    // Only replace templates in the pathname; braces in query values are data.
    const suffixIndex = normalizedPath.search(/[?#]/);
    const pathTemplate =
      suffixIndex === -1
        ? normalizedPath
        : normalizedPath.slice(0, suffixIndex);
    const suffix = suffixIndex === -1 ? "" : normalizedPath.slice(suffixIndex);
    const usedParams = new Set<string>();

    const resolvedPath = pathTemplate.replace(
      /\{([^{}]+)\}/g,
      (_placeholder, name: string) => {
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
          throw new TypeError(`Invalid path parameter name: ${name}.`);
        }

        if (pathParams === undefined || !Object.hasOwn(pathParams, name)) {
          throw new TypeError(`Missing path parameter: ${name}.`);
        }

        const value = pathParams[name];
        if (typeof value !== "string" && typeof value !== "number") {
          throw new TypeError(
            `Path parameter ${name} must be a string or number.`,
          );
        }
        if (typeof value === "number" && !Number.isFinite(value)) {
          throw new TypeError(`Path parameter ${name} must be finite.`);
        }

        const stringValue = String(value);
        if (
          !stringValue.trim() ||
          stringValue === "." ||
          stringValue === ".."
        ) {
          throw new TypeError(
            `Path parameter ${name} must be non-empty and cannot be a dot segment.`,
          );
        }

        usedParams.add(name);
        return encodeURIComponent(stringValue);
      },
    );

    if (/[{}]/.test(resolvedPath)) {
      throw new TypeError("Request path contains an invalid path placeholder.");
    }

    if (pathParams !== undefined) {
      for (const name of Object.keys(pathParams)) {
        if (!usedParams.has(name)) {
          throw new TypeError(`Unused path parameter: ${name}.`);
        }
      }
    }

    const relativePath = `${resolvedPath}${suffix}`.replace(/^\/+/, "");
    const url = new URL(relativePath, this.baseUrl);

    // Prevent `../` segments from escaping the configured base path.
    if (
      url.origin !== this.baseUrl.origin ||
      !url.pathname.startsWith(this.baseUrl.pathname)
    ) {
      throw new TypeError(
        "Request path must remain within the configured base URL path.",
      );
    }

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

  private validatePositiveInteger(value: number, name: string): void {
    if (!Number.isInteger(value) || value <= 0) {
      throw new RangeError(`${name} must be a positive integer.`);
    }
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
