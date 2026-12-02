import { NextResponse } from "next/server";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { apiErrorResponse } from "@/lib/http/api";
import { checkAliasAvailability } from "@/lib/links/manage";
import { checkAliasRateLimit } from "@/lib/ratelimit";

export async function GET(request: Request) {
  let user;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  try {
    const rl = await checkAliasRateLimit(user.id);
    if (!rl.allowed) {
      return apiErrorResponse(
        "RATE_LIMITED",
        "Too many alias checks. Please wait a moment.",
        429,
        { "Retry-After": String(rl.retryAfterSeconds) },
      );
    }
  } catch (err) {
    console.error("[api/v1/links/check-alias] Rate limit error:", err);
  }

  const { searchParams } = new URL(request.url);
  const alias = searchParams.get("alias") ?? "";

  try {
    const result = await checkAliasAvailability(alias);
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/v1/links/check-alias] Lookup failed:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to check alias availability.",
      500,
    );
  }
}

