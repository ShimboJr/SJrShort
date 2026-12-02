import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/auth";
import {
  API_KEY_CONFIG,
  API_KEY_SCOPES,
  REDIS_KEYS,
  type ApiKeyScope,
} from "@/lib/config";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { sha256Hex } from "@/lib/http/crypto";
import {
  checkApiKeyRateLimit,
  type RateLimitCheckOutcome,
} from "@/lib/ratelimit";
import { redis } from "@/lib/redis";
import { verifyApiKey } from "./keys";

export type V1AuthContext =
  | {
      ok: true;
      kind: "api_key";
      userId: string;
      email: string;
      role: "user" | "admin";
      apiKeyId: number;
      scopes: ApiKeyScope[];
      corsAllowed: boolean;
      rateLimit: RateLimitCheckOutcome;
      responseHeaders: Record<string, string>;
    }
  | {
      ok: true;
      kind: "session";
      userId: string;
      email: string;
      role: "user" | "admin";
      scopes: ApiKeyScope[];
      corsAllowed: false;
      responseHeaders: Record<string, string>;
    }
  | {
      ok: true;
      kind: "anonymous";
      corsAllowed: false;
      responseHeaders: Record<string, string>;
    }
  | {
      ok: false;
      response: NextResponse;
    };

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export function buildCorsHeaders(allowStar: boolean): Record<string, string> {
  if (!allowStar) return {};
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Authorization, Content-Type, Idempotency-Key",
    "Access-Control-Expose-Headers":
      "X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After, Idempotent-Replayed",
    Vary: "Origin, Authorization",
  };
}

export function buildRateLimitHeaders(
  rl: RateLimitCheckOutcome,
): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(rl.limit),
    "X-RateLimit-Remaining": String(rl.remaining),
    "X-RateLimit-Reset": String(Math.ceil(rl.reset / 1000)),
  };
}

/**
 * Handles CORS preflight (`OPTIONS`) for public API endpoints.
 * Allows `*` only when no cookies are sent.
 */
export function handlePublicApiOptions(request: Request): Response {
  const hasCookie = Boolean(request.headers.get("cookie"));
  if (hasCookie) {
    return new Response(null, { status: 204 });
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...buildCorsHeaders(true),
      "Access-Control-Max-Age": "86400",
    },
  });
}

/**
 * Authenticates `/api/v1/*` requests via either `Authorization: Bearer <key>`
 * or Auth.js session cookie, enforces scopes, per-key rate limits, CSRF for
 * cookie-based mutations, and CORS rules (allow `*` only for cookie-free API key calls).
 */
export async function authenticateV1Request(
  request: Request,
  options: {
    requiredScope?: ApiKeyScope;
    allowAnonymous?: boolean;
    mutating?: boolean;
  } = {},
): Promise<V1AuthContext> {
  const bearer = extractBearerToken(request);
  const hasCookie = Boolean(request.headers.get("cookie"));

  // 1. API Key authentication path
  if (bearer) {
    // Allow CORS * ONLY for key-authenticated requests without cookies.
    const corsAllowed = !hasCookie;
    const corsHeaders = buildCorsHeaders(corsAllowed);

    if (hasCookie && options.mutating && !isSameOriginRequest(request)) {
      return {
        ok: false,
        response: apiErrorResponse(
          "FORBIDDEN_ORIGIN",
          "Cross-origin requests with cookies are not allowed.",
          403,
        ),
      };
    }

    const verified = await verifyApiKey(bearer);
    if (!verified) {
      return {
        ok: false,
        response: apiErrorResponse(
          "INVALID_API_KEY",
          "Invalid or revoked API key.",
          401,
          corsHeaders,
        ),
      };
    }

    // Per-key rate limit check (emit X-RateLimit-* headers on every response)
    let rateLimit: RateLimitCheckOutcome;
    try {
      rateLimit = await checkApiKeyRateLimit(verified.keyId);
    } catch {
      return {
        ok: false,
        response: apiErrorResponse(
          "INTERNAL_ERROR",
          "Rate limiting service temporarily unavailable.",
          500,
          corsHeaders,
        ),
      };
    }

    const rlHeaders = buildRateLimitHeaders(rateLimit);
    const responseHeaders = { ...corsHeaders, ...rlHeaders };

    if (!rateLimit.allowed) {
      return {
        ok: false,
        response: apiErrorResponse(
          "RATE_LIMITED",
          "API key rate limit exceeded. Please retry later.",
          429,
          {
            ...responseHeaders,
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        ),
      };
    }

    if (
      options.requiredScope &&
      !verified.scopes.includes(options.requiredScope)
    ) {
      return {
        ok: false,
        response: apiErrorResponse(
          "INSUFFICIENT_SCOPE",
          `This API key is missing the required "${options.requiredScope}" scope.`,
          403,
          responseHeaders,
        ),
      };
    }

    return {
      ok: true,
      kind: "api_key",
      userId: verified.userId,
      email: verified.email,
      role: verified.role,
      apiKeyId: verified.keyId,
      scopes: verified.scopes,
      corsAllowed,
      rateLimit,
      responseHeaders,
    };
  }

  // 2. Session-cookie / anonymous path: enforce same-origin on mutating methods
  if (options.mutating && !isSameOriginRequest(request)) {
    return {
      ok: false,
      response: apiErrorResponse(
        "FORBIDDEN_ORIGIN",
        "Cross-origin requests are not allowed.",
        403,
      ),
    };
  }

  const session = await auth();
  if (session?.user?.id) {
    return {
      ok: true,
      kind: "session",
      userId: session.user.id,
      email: session.user.email,
      role: session.user.role === "admin" ? "admin" : "user",
      scopes: [...API_KEY_SCOPES],
      corsAllowed: false,
      responseHeaders: {},
    };
  }

  if (options.allowAnonymous) {
    return {
      ok: true,
      kind: "anonymous",
      corsAllowed: false,
      responseHeaders: {},
    };
  }

  return {
    ok: false,
    response: apiErrorResponse(
      "UNAUTHORIZED",
      "Provide a valid Authorization: Bearer <api_key> header or sign in.",
      401,
    ),
  };
}

interface StoredIdempotencyRecord {
  status: number;
  body: unknown;
}

/**
 * Checks/stores `Idempotency-Key` header in Redis for 24 hours scoped to the
 * authenticated caller, replaying identical status + JSON body on retries.
 */
export async function checkIdempotencyReplay(
  userId: string,
  request: Request,
  extraHeaders: Record<string, string> = {},
): Promise<{
  redisKey: string | null;
  replayResponse: NextResponse | null;
}> {
  const rawKey = request.headers.get("idempotency-key")?.trim();
  if (!rawKey) {
    return { redisKey: null, replayResponse: null };
  }

  const keyHash = (await sha256Hex(rawKey.slice(0, 128))).slice(0, 32);
  const redisKey = REDIS_KEYS.idempotency(userId, keyHash);

  try {
    const cached = await redis.get<string | StoredIdempotencyRecord>(redisKey);
    if (cached) {
      const parsed =
        typeof cached === "string"
          ? (JSON.parse(cached) as StoredIdempotencyRecord)
          : cached;
      if (parsed && typeof parsed.status === "number") {
        return {
          redisKey,
          replayResponse: NextResponse.json(parsed.body, {
            status: parsed.status,
            headers: {
              "Cache-Control": "no-store",
              "Idempotent-Replayed": "true",
              ...extraHeaders,
            },
          }),
        };
      }
    }
  } catch {
    // Non-fatal: proceed normally.
  }

  return { redisKey, replayResponse: null };
}

export async function saveIdempotencyResult(
  redisKey: string | null,
  status: number,
  body: unknown,
): Promise<void> {
  if (!redisKey) return;
  try {
    await redis.set(redisKey, JSON.stringify({ status, body }), {
      ex: API_KEY_CONFIG.idempotencyTtlSeconds,
    });
  } catch {
    // Non-fatal.
  }
}

