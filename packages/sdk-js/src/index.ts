/**
 * Zero-dependency TypeScript client for the SJr Short Public REST API (v1).
 * Types mirror the OpenAPI 3.1 contract served at `/api/v1/openapi.json`.
 */

export type LinkStatus = "active" | "disabled" | "archived" | "blocked";
export type AnalyticsRange = "24h" | "7d" | "30d" | "90d" | "all";

export interface PublicLink {
  id: number;
  code: string;
  short_url: string;
  long_url: string;
  title: string | null;
  status: LinkStatus;
  tags: string[];
  created_at: string;
  expires_at: string | null;
  click_count: number;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface RateLimitInfo {
  limit: number | null;
  remaining: number | null;
  reset: number | null;
}

export interface CreateLinkInput {
  url: string;
  alias?: string;
  title?: string;
  tags?: string[];
  expires_at?: string;
  max_clicks?: number;
}

export interface UpdateLinkInput {
  title?: string | null;
  long_url?: string;
  status?: "active" | "disabled" | "archived";
  alias?: string;
  tags?: string[];
  notes?: string | null;
}

export interface ListLinksParams {
  query?: string;
  status?: LinkStatus;
  tag?: string;
  sort?: "created_at" | "clicks" | "title";
  order?: "asc" | "desc";
  cursor?: string;
  limit?: number;
}

export interface ListLinksResponse {
  data: PublicLink[];
  next_cursor: string | null;
}

export interface BulkCreateResponse {
  data: Array<{ index: number; link: PublicLink }>;
  errors: Array<{
    index: number;
    url: string;
    code: string;
    message: string;
  }>;
  summary: {
    total: number;
    succeeded: number;
    failed: number;
  };
}

export interface DimensionBreakdownItem {
  value: string;
  clicks: number;
  percentage: number;
}

export interface LinkStatsResponse {
  link: {
    id: number;
    code: string;
    title: string | null;
    longUrl: string;
    totalClicks: number;
    lastClickAt: string | null;
    createdAt: string;
  };
  range: AnalyticsRange;
  summary: {
    clicks: number;
    uniqueVisitors: number;
    botClicks: number;
    topCountry: string | null;
    topReferrer: string | null;
  };
  timeseries: Array<{
    bucket: string;
    clicks: number;
    uniqueVisitors: number;
  }>;
  breakdowns: {
    country: DimensionBreakdownItem[];
    region: DimensionBreakdownItem[];
    city: DimensionBreakdownItem[];
    referrer: DimensionBreakdownItem[];
    device: DimensionBreakdownItem[];
    os: DimensionBreakdownItem[];
    browser: DimensionBreakdownItem[];
  };
}

export interface OverviewStatsResponse {
  range: AnalyticsRange;
  summary: {
    totalLinks: number;
    activeLinks: number;
    clicks: number;
    uniqueVisitors: number;
    botClicks: number;
    topCountry: string | null;
    topReferrer: string | null;
  };
  timeseries: Array<{
    bucket: string;
    clicks: number;
    uniqueVisitors: number;
  }>;
  topLinks: Array<{
    id: number;
    code: string;
    title: string | null;
    longUrl: string;
    clicks: number;
    totalClicks: number;
  }>;
  topCountries: DimensionBreakdownItem[];
  topReferrers: DimensionBreakdownItem[];
}

export interface RequestOptions {
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export interface SjrClientOptions {
  apiKey: string;
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
}

export class SjrApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly rateLimit: RateLimitInfo;

  constructor(
    message: string,
    status: number,
    code: string,
    rateLimit: RateLimitInfo,
    details?: unknown,
  ) {
    super(message);
    this.name = "SjrApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.rateLimit = rateLimit;
  }
}

function parseRateLimit(headers: Headers): RateLimitInfo {
  const num = (name: string): number | null => {
    const v = headers.get(name);
    if (!v) return null;
    const parsed = Number(v);
    return Number.isFinite(parsed) ? parsed : null;
  };
  return {
    limit: num("x-ratelimit-limit"),
    remaining: num("x-ratelimit-remaining"),
    reset: num("x-ratelimit-reset"),
  };
}

export function createClient(options: SjrClientOptions) {
  if (!options.apiKey) {
    throw new Error("createClient requires a non-empty apiKey.");
  }
  if (!options.baseUrl) {
    throw new Error("createClient requires a non-empty baseUrl.");
  }

  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetch ?? globalThis.fetch;

  async function request<T>(
    method: string,
    path: string,
    opts?: {
      query?: Record<string, string | number | undefined>;
      body?: unknown;
      idempotencyKey?: string;
      signal?: AbortSignal;
    },
  ): Promise<T> {
    const url = new URL(`${baseUrl}${path}`);
    if (opts?.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.apiKey}`,
      Accept: "application/json",
    };

    let payload: string | undefined;
    if (opts?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(opts.body);
    }

    if (opts?.idempotencyKey) {
      headers["Idempotency-Key"] = opts.idempotencyKey;
    }

    const res = await fetchImpl(url.toString(), {
      method,
      headers,
      body: payload,
      signal: opts?.signal,
    });

    const rateLimit = parseRateLimit(res.headers);
    const json = (await res.json().catch(() => null)) as
      | T
      | ApiErrorBody
      | null;

    if (!res.ok) {
      const errBody = json as ApiErrorBody | null;
      throw new SjrApiError(
        errBody?.error?.message ?? `HTTP ${res.status}`,
        res.status,
        errBody?.error?.code ?? "HTTP_ERROR",
        rateLimit,
        errBody?.error?.details,
      );
    }

    return json as T;
  }

  return {
    links: {
      create(input: CreateLinkInput, reqOpts?: RequestOptions) {
        return request<PublicLink>("POST", "/api/v1/links", {
          body: input,
          idempotencyKey: reqOpts?.idempotencyKey,
          signal: reqOpts?.signal,
        });
      },

      get(codeOrId: string | number, reqOpts?: Pick<RequestOptions, "signal">) {
        return request<PublicLink>(
          "GET",
          `/api/v1/links/${encodeURIComponent(String(codeOrId))}`,
          { signal: reqOpts?.signal },
        );
      },

      list(params?: ListLinksParams, reqOpts?: Pick<RequestOptions, "signal">) {
        return request<ListLinksResponse>("GET", "/api/v1/links", {
          query: params
            ? {
                query: params.query,
                status: params.status,
                tag: params.tag,
                sort: params.sort,
                order: params.order,
                cursor: params.cursor,
                limit: params.limit,
              }
            : undefined,
          signal: reqOpts?.signal,
        });
      },

      update(
        codeOrId: string | number,
        input: UpdateLinkInput,
        reqOpts?: Pick<RequestOptions, "signal">,
      ) {
        return request<PublicLink>(
          "PATCH",
          `/api/v1/links/${encodeURIComponent(String(codeOrId))}`,
          {
            body: input,
            signal: reqOpts?.signal,
          },
        );
      },

      delete(
        codeOrId: string | number,
        reqOpts?: Pick<RequestOptions, "signal">,
      ) {
        return request<{ deleted: boolean; code: string }>(
          "DELETE",
          `/api/v1/links/${encodeURIComponent(String(codeOrId))}`,
          { signal: reqOpts?.signal },
        );
      },

      bulkCreate(items: CreateLinkInput[], reqOpts?: RequestOptions) {
        return request<BulkCreateResponse>(
          "POST",
          "/api/v1/links/bulk-create",
          {
            body: { items },
            idempotencyKey: reqOpts?.idempotencyKey,
            signal: reqOpts?.signal,
          },
        );
      },
    },

    stats: {
      get(
        codeOrId: string | number,
        range: AnalyticsRange = "7d",
        reqOpts?: Pick<RequestOptions, "signal">,
      ) {
        return request<LinkStatsResponse>(
          "GET",
          `/api/v1/links/${encodeURIComponent(String(codeOrId))}/stats`,
          {
            query: { range },
            signal: reqOpts?.signal,
          },
        );
      },

      overview(
        range: AnalyticsRange = "7d",
        reqOpts?: Pick<RequestOptions, "signal">,
      ) {
        return request<OverviewStatsResponse>("GET", "/api/v1/stats/overview", {
          query: { range },
          signal: reqOpts?.signal,
        });
      },
    },
  };
}

