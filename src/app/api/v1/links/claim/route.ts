import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { ALIAS_REGEX } from "@/lib/config";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { claimAnonymousLinks } from "@/lib/links/claim";
import { checkClaimRateLimit } from "@/lib/ratelimit";

const MAX_CLAIM_ITEMS = 100;

const claimBodySchema = z.object({
  items: z
    .array(
      z.object({
        code: z.string().regex(ALIAS_REGEX, "Invalid short code format"),
        manageToken: z.string().min(1, "manageToken is required").max(256),
      }),
    )
    .min(1, "At least one item is required")
    .max(MAX_CLAIM_ITEMS, `At most ${MAX_CLAIM_ITEMS} items per request`),
});

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse(
      "FORBIDDEN_ORIGIN",
      "Cross-origin requests are not allowed.",
      403,
    );
  }

  let user;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return apiErrorResponse(
      "INVALID_CONTENT_TYPE",
      "Content-Type must be application/json.",
      415,
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const parsed = claimBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid claim payload.",
      400,
    );
  }

  const rateLimit = await checkClaimRateLimit(user.id);
  if (!rateLimit.allowed) {
    return apiErrorResponse(
      "RATE_LIMITED",
      "Too many link claim attempts. Please try again later.",
      429,
      { "Retry-After": String(rateLimit.retryAfterSeconds) },
    );
  }

  try {
    const results = await claimAnonymousLinks(user.id, parsed.data.items);
    return NextResponse.json(
      { results },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/links/claim] Unexpected error:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to claim links.",
      500,
    );
  }
}

