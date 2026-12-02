import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { createAccountExportStream } from "@/lib/account/export";
import { apiErrorResponse } from "@/lib/http/api";
import { checkExportRateLimit } from "@/lib/ratelimit";

export async function GET() {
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
    const rateLimit = await checkExportRateLimit(user.id);
    if (!rateLimit.allowed) {
      return apiErrorResponse(
        "RATE_LIMITED",
        "Account exports are limited to once per hour. Please try again later.",
        429,
        {
          "Retry-After": String(rateLimit.retryAfterSeconds),
          "X-RateLimit-Limit": String(rateLimit.limit),
          "X-RateLimit-Remaining": "0",
          "X-RateLimit-Reset": String(rateLimit.reset),
        },
      );
    }
  } catch (err) {
    console.error("[api/v1/me/export] Rate limiter error:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Rate limiting service temporarily unavailable.",
      500,
    );
  }

  const stream = createAccountExportStream(user.id);
  const dateStamp = new Date().toISOString().slice(0, 10);

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="sjr-short-export-${dateStamp}.json"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

