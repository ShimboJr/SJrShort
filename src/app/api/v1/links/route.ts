import { after, NextResponse } from "next/server";
import { z } from "zod";
import { triggerOpportunisticFlush } from "@/lib/analytics/flush";
import {
  authenticateV1Request,
  checkIdempotencyReplay,
  handlePublicApiOptions,
  saveIdempotencyResult,
} from "@/lib/api/auth";
import {
  resolveOrCreateOwnerTagIds,
  toPublicLinkDto,
} from "@/lib/api/public-dto";
import type { Actor } from "@/lib/auth/actor";
import { apiErrorResponse } from "@/lib/http/api";
import { getClientIp, hashIp } from "@/lib/http/ip";
import { createLink, LinkServiceError } from "@/lib/links/create";
import {
  getOwnerLinkById,
  listOwnerLinks,
  type LinkSortField,
  type SortOrder,
} from "@/lib/links/manage";
import { prefillLinkTitleAsync } from "@/lib/links/title-fetcher";
import { qrStyleSchema } from "@/lib/links/validation";
import { checkCreateRateLimit } from "@/lib/ratelimit";
import { linkRulesSchema } from "@/lib/redirect/rules-schema";
import type { CachedLinkStatus } from "@/lib/redirect/types";
import { verifyTurnstileToken } from "@/lib/safety/turnstile";
import { dispatchWebhookEvent } from "@/lib/webhooks/delivery";

export const runtime = "nodejs";

const MAX_ANON_BODY_BYTES = 4 * 1024; // 4 KB for anonymous requests
const MAX_AUTH_BODY_BYTES = 350 * 1024; // Allows optional <=200 KB base64 QR logo

const createLinkBodySchema = z.object({
  url: z.string().min(1, "URL is required"),
  turnstileToken: z.string().optional(),
  alias: z.string().optional(),
  title: z
    .string()
    .trim()
    .max(200, "Title must be at most 200 characters")
    .optional(),
  notes: z
    .string()
    .trim()
    .max(2000, "Notes must be at most 2,000 characters")
    .optional(),
  tags: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
  tagIds: z.array(z.number().int().positive()).max(50).optional(),
  expires_at: z.string().optional(),
  expiresAt: z.string().nullable().optional(),
  max_clicks: z.number().int().positive().max(100_000_000).optional(),
  maxClicks: z.number().int().positive().max(100_000_000).nullable().optional(),
  fallback_url: z.string().trim().max(2048).nullable().optional(),
  fallbackUrl: z.string().trim().max(2048).nullable().optional(),
  password: z.string().max(128).nullable().optional(),
  rules: linkRulesSchema.nullable().optional(),
  qrStyle: qrStyleSchema.nullable().optional(),
});

const VALID_STATUSES = new Set([
  "all",
  "active",
  "disabled",
  "blocked",
  "expired",
  "archived",
]);
const VALID_SORTS = new Set<LinkSortField>(["createdAt", "clickCount", "title"]);

export async function OPTIONS(request: Request) {
  return handlePublicApiOptions(request);
}

export async function GET(request: Request) {
  const auth = await authenticateV1Request(request, {
    requiredScope: "links:read",
  });
  if (!auth.ok) return auth.response;
  if (auth.kind === "anonymous") {
    return apiErrorResponse("UNAUTHORIZED", "Authentication required.", 401);
  }

  const { searchParams } = new URL(request.url);
  const query = searchParams.get("query") ?? undefined;
  const rawStatus = searchParams.get("status") ?? "all";
  const status = VALID_STATUSES.has(rawStatus)
    ? (rawStatus as CachedLinkStatus | "all")
    : "all";

  const rawTag = searchParams.get("tag") ?? "";
  const tagIds = rawTag
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);

  const rawSort = searchParams.get("sort") ?? "createdAt";
  const sort: LinkSortField = VALID_SORTS.has(rawSort as LinkSortField)
    ? (rawSort as LinkSortField)
    : "createdAt";

  const rawOrder = searchParams.get("order") ?? "desc";
  const order: SortOrder = rawOrder === "asc" ? "asc" : "desc";

  const cursor = searchParams.get("cursor") ?? null;
  const rawLimit = Number(searchParams.get("limit") ?? "25");
  const limit = Number.isFinite(rawLimit)
    ? Math.min(100, Math.max(1, Math.trunc(rawLimit)))
    : 25;

  const rawFrom = searchParams.get("from");
  const rawTo = searchParams.get("to");
  const fromDate = rawFrom ? new Date(rawFrom) : null;
  const toDate = rawTo ? new Date(rawTo) : null;

  try {
    if (auth.kind === "session") {
      await triggerOpportunisticFlush({ scheduleAfter: after });
    }

    const result = await listOwnerLinks(auth.userId, {
      query,
      status,
      tagIds,
      from: fromDate && !Number.isNaN(fromDate.getTime()) ? fromDate : null,
      to: toDate && !Number.isNaN(toDate.getTime()) ? toDate : null,
      sort,
      order,
      cursor,
      limit,
    });

    if (auth.kind === "api_key") {
      return NextResponse.json(
        {
          data: result.items.map(toPublicLinkDto),
          next_cursor: result.nextCursor,
        },
        {
          status: 200,
          headers: {
            "Cache-Control": "no-store",
            ...auth.responseHeaders,
          },
        },
      );
    }

    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/v1/links] List error:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to load links.",
      500,
      auth.responseHeaders,
    );
  }
}

export async function POST(request: Request) {
  const auth = await authenticateV1Request(request, {
    requiredScope: "links:write",
    allowAnonymous: true,
    mutating: true,
  });
  if (!auth.ok) return auth.response;

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return apiErrorResponse(
      "INVALID_CONTENT_TYPE",
      "Content-Type must be application/json.",
      415,
      auth.responseHeaders,
    );
  }

  const isAuthenticated = auth.kind === "api_key" || auth.kind === "session";
  const maxBytes = isAuthenticated ? MAX_AUTH_BODY_BYTES : MAX_ANON_BODY_BYTES;

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return apiErrorResponse(
        "PAYLOAD_TOO_LARGE",
        `Request body must not exceed ${maxBytes} bytes.`,
        413,
        auth.responseHeaders,
      );
    }
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return apiErrorResponse(
      "INVALID_REQUEST",
      "Could not read request body.",
      400,
      auth.responseHeaders,
    );
  }

  if (Buffer.byteLength(rawBody, "utf8") > maxBytes) {
    return apiErrorResponse(
      "PAYLOAD_TOO_LARGE",
      `Request body must not exceed ${maxBytes} bytes.`,
      413,
      auth.responseHeaders,
    );
  }

  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(rawBody);
  } catch {
    return apiErrorResponse(
      "INVALID_JSON",
      "Request body must be valid JSON.",
      400,
      auth.responseHeaders,
    );
  }

  const parsed = createLinkBodySchema.safeParse(jsonBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return apiErrorResponse(
      "INVALID_REQUEST",
      firstIssue?.message ?? "Invalid request payload.",
      400,
      auth.responseHeaders,
      parsed.error.issues,
    );
  }

  // Idempotency-Key replay check for authenticated callers (24h TTL in Redis)
  let idempotencyKey: string | null = null;
  if (isAuthenticated) {
    const idemp = await checkIdempotencyReplay(
      auth.userId,
      request,
      auth.responseHeaders,
    );
    if (idemp.replayResponse) {
      return idemp.replayResponse;
    }
    idempotencyKey = idemp.redisKey;
  }

  const clientIp = getClientIp(request);
  const ipHash = await hashIp(clientIp);

  if (auth.kind === "anonymous") {
    const turnstile = await verifyTurnstileToken(
      parsed.data.turnstileToken,
      clientIp,
    );
    if (!turnstile.ok) {
      const status = turnstile.code === "TURNSTILE_REQUIRED" ? 400 : 403;
      return apiErrorResponse(turnstile.code, turnstile.message, status);
    }
  }

  // Rate limit for session / anonymous callers (API key callers were already checked)
  let rlHeaders: Record<string, string> = { ...auth.responseHeaders };
  if (auth.kind !== "api_key") {
    const actor: Actor =
      auth.kind === "session"
        ? {
            type: "user",
            userId: auth.userId,
            email: auth.email,
            role: auth.role,
          }
        : { type: "anonymous" };
    try {
      const rateLimit = await checkCreateRateLimit(actor, ipHash);
      rlHeaders = {
        ...rlHeaders,
        "X-RateLimit-Limit": String(rateLimit.limit),
        "X-RateLimit-Remaining": String(rateLimit.remaining),
        "X-RateLimit-Reset": String(Math.ceil(rateLimit.reset / 1000)),
      };
      if (!rateLimit.allowed) {
        return apiErrorResponse(
          "RATE_LIMITED",
          "Too many link creation requests. Please try again later.",
          429,
          {
            ...rlHeaders,
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        );
      }
    } catch (err) {
      console.error("[api/v1/links] Rate limiter error:", err);
      return apiErrorResponse(
        "INTERNAL_ERROR",
        "Rate limiting service temporarily unavailable.",
        500,
      );
    }
  }

  try {
    let resolvedTagIds = parsed.data.tagIds ?? [];
    if (isAuthenticated && parsed.data.tags && parsed.data.tags.length > 0) {
      const byNameIds = await resolveOrCreateOwnerTagIds(
        auth.userId,
        parsed.data.tags,
      );
      resolvedTagIds = [...new Set([...resolvedTagIds, ...byNameIds])];
    }

    const rawExpires = parsed.data.expiresAt ?? parsed.data.expires_at ?? null;
    const expiresAt =
      isAuthenticated && rawExpires ? new Date(rawExpires) : null;
    const rawMaxClicks =
      parsed.data.maxClicks ?? parsed.data.max_clicks ?? null;
    const rawFallbackUrl =
      parsed.data.fallbackUrl ?? parsed.data.fallback_url ?? null;

    const created = await createLink({
      longUrl: parsed.data.url,
      ownerId: isAuthenticated ? auth.userId : null,
      alias: parsed.data.alias,
      title: parsed.data.title,
      notes: isAuthenticated ? parsed.data.notes : null,
      tagIds: isAuthenticated ? resolvedTagIds : undefined,
      qrStyle: isAuthenticated ? parsed.data.qrStyle : null,
      expiresAt:
        expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null,
      maxClicks: isAuthenticated ? rawMaxClicks : null,
      fallbackUrl: isAuthenticated ? rawFallbackUrl : null,
      password: isAuthenticated ? (parsed.data.password ?? null) : null,
      rules: isAuthenticated ? (parsed.data.rules ?? null) : null,
      ipHash,
    });

    if (isAuthenticated && !parsed.data.title?.trim()) {
      after(async () => {
        await prefillLinkTitleAsync(created.id, created.longUrl);
      });
    }

    if (isAuthenticated) {
      const fullDto = await getOwnerLinkById(auth.userId, created.id);
      const publicObj = fullDto
        ? toPublicLinkDto(fullDto)
        : {
            id: created.id,
            code: created.code,
            short_url: created.shortUrl,
            long_url: created.longUrl,
            title: parsed.data.title ?? null,
            status: "active",
            tags: parsed.data.tags ?? [],
            created_at: created.createdAt.toISOString(),
            expires_at: expiresAt?.toISOString() ?? null,
            click_count: 0,
          };

      // Dispatch `link.created` webhook asynchronously
      void dispatchWebhookEvent(auth.userId, "link.created", {
        link: publicObj,
      });

      const responseBody =
        auth.kind === "api_key"
          ? publicObj
          : {
              ...publicObj,
              shortUrl: created.shortUrl,
              longUrl: created.longUrl,
              createdAt: created.createdAt.toISOString(),
            };

      await saveIdempotencyResult(idempotencyKey, 201, responseBody);

      return NextResponse.json(responseBody, {
        status: 201,
        headers: {
          "Cache-Control": "no-store",
          ...rlHeaders,
        },
      });
    }

    return NextResponse.json(
      {
        id: created.id,
        code: created.code,
        shortUrl: created.shortUrl,
        longUrl: created.longUrl,
        createdAt: created.createdAt.toISOString(),
        ...(created.manageToken ? { manageToken: created.manageToken } : {}),
      },
      {
        status: 201,
        headers: {
          "Cache-Control": "no-store",
          ...rlHeaders,
        },
      },
    );
  } catch (err) {
    if (err instanceof LinkServiceError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus, rlHeaders);
    }

    console.error("[api/v1/links] Unexpected error:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "An unexpected error occurred while creating the short link.",
      500,
      rlHeaders,
    );
  }
}
