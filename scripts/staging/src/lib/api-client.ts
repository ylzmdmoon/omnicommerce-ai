export interface ApiClientOptions {
  baseUrl: URL;
  fetchImplementation?: typeof fetch;
  accessToken?: string;
}

export interface ApiResult<T> {
  status: number;
  body: T;
  etag: string | null;
  version: number | null;
  correlationId: string | null;
}

export interface CommandOptions {
  idempotencyKey: string;
  ifMatch?: string;
  ifNoneMatch?: "*";
  expectedStatus?: number | readonly number[];
}

export class ApiProblemError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly correlationId: string | null,
    readonly path: string,
    message: string
  ) {
    super(message);
    this.name = "ApiProblemError";
  }
}

function strongVersion(etag: string | null): number {
  if (etag === null) throw new Error("API returned an invalid strong ETag: missing");
  const match = /^"v([1-9][0-9]*)"$/u.exec(etag);
  if (match === null) throw new Error(`API returned an invalid strong ETag: ${etag}`);
  return Number(match[1]);
}

function correlation(body: unknown, response: Response): string | null {
  if (body !== null && typeof body === "object") {
    const meta = (body as { meta?: unknown }).meta;
    if (meta !== null && typeof meta === "object") {
      const value = (meta as { correlationId?: unknown }).correlationId;
      if (typeof value === "string") return value;
    }
    const direct = (body as { correlationId?: unknown }).correlationId;
    if (typeof direct === "string") return direct;
  }
  return response.headers.get("x-correlation-id");
}

export class StagingApiClient {
  private readonly fetchImplementation: typeof fetch;
  private accessToken: string | null;

  constructor(private readonly options: ApiClientOptions) {
    this.fetchImplementation = options.fetchImplementation ?? fetch;
    this.accessToken = options.accessToken ?? null;
  }

  setAccessToken(value: string): void {
    this.accessToken = value;
  }

  async login(input: { email: string; password: string; organizationId: string }): Promise<ApiResult<Record<string, unknown>>> {
    const result = await this.requestAuthLogin(input);
    const data = result.body.data;
    if (data === null || typeof data !== "object" || typeof (data as { accessToken?: unknown }).accessToken !== "string") {
      throw new Error("Login response does not contain an access token.");
    }
    this.accessToken = (data as { accessToken: string }).accessToken;
    return result;
  }

  async get<T>(path: string, expectedStatus: number | readonly number[] = 200): Promise<ApiResult<T>> {
    return this.requestVersioned<T>("GET", path, undefined, {}, expectedStatus);
  }

  async command<T>(path: string, body: unknown, options: CommandOptions): Promise<ApiResult<T>> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(options.idempotencyKey)) {
      throw new Error("Staging command Idempotency-Key must be a UUID.");
    }
    if (options.ifMatch !== undefined && !/^"v[1-9][0-9]*"$/u.test(options.ifMatch)) {
      throw new Error("Staging command If-Match must be one strong aggregate ETag.");
    }
    if (options.ifMatch !== undefined && options.ifNoneMatch !== undefined) {
      throw new Error("Staging command cannot combine If-Match and If-None-Match.");
    }
    return this.requestVersioned<T>("POST", path, body, {
      "idempotency-key": options.idempotencyKey,
      ...(options.ifMatch === undefined ? {} : { "if-match": options.ifMatch }),
      ...(options.ifNoneMatch === undefined ? {} : { "if-none-match": options.ifNoneMatch })
    }, options.expectedStatus ?? [200, 201]);
  }

  private async requestAuthLogin(
    input: { email: string; password: string; organizationId: string }
  ): Promise<ApiResult<Record<string, unknown>>> {
    const result = await this.request<Record<string, unknown>>("POST", "/api/v1/auth/login", input, {}, [200]);
    return { ...result, version: null };
  }

  private async requestVersioned<T>(
    method: string,
    path: string,
    body: unknown,
    additionalHeaders: Record<string, string>,
    expectedStatus: number | readonly number[]
  ): Promise<ApiResult<T>> {
    const result = await this.request<T>(method, path, body, additionalHeaders, expectedStatus);
    return { ...result, version: strongVersion(result.etag) };
  }

  private async request<T>(
    method: string,
    path: string,
    body: unknown,
    additionalHeaders: Record<string, string>,
    expectedStatus: number | readonly number[]
  ): Promise<ApiResult<T>> {
    if (!path.startsWith("/api/v1/")) throw new Error("Staging API paths must remain under /api/v1/.");
    const headers: Record<string, string> = { accept: "application/json", ...additionalHeaders };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.accessToken !== null) headers.authorization = `Bearer ${this.accessToken}`;
    const response = await this.fetchImplementation(new URL(path, this.options.baseUrl), {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const text = await response.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error(`API returned non-JSON content with HTTP ${response.status}.`);
      }
    }
    const expected = typeof expectedStatus === "number" ? [expectedStatus] : expectedStatus;
    const correlationId = correlation(parsed, response);
    if (!expected.includes(response.status)) {
      const record = parsed !== null && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
      throw new ApiProblemError(
        response.status,
        typeof record.code === "string" ? record.code : "HTTP_ERROR",
        correlationId,
        path,
        typeof record.message === "string" ? record.message : `Unexpected HTTP ${response.status}`
      );
    }
    if (!/^no-store(?:,|$)/iu.test(response.headers.get("cache-control") ?? "")) {
      throw new Error(`API response for ${path} did not declare Cache-Control: no-store.`);
    }
    const etag = response.headers.get("etag");
    return { status: response.status, body: parsed as T, etag, version: null, correlationId };
  }
}

export function responseData<T>(result: ApiResult<unknown>): T {
  if (result.body === null || typeof result.body !== "object" || !("data" in result.body)) {
    throw new Error("API response does not contain data.");
  }
  return (result.body as { data: T }).data;
}
