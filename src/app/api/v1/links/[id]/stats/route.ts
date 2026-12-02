import { after, NextResponse } from "next/server";
import { triggerOpportunisticFlush } from "@/lib/analytics/flush";
import { getLinkStats } from "@/lib/analytics/query";
import {
  authenticateV1Request,
  handlePublicApiOptions,
} from "@/lib/api/auth";
import { resolveOwnerLinkId } from "@/lib/api/public-dto";
import { apiErrorResponse } from "@/lib/http/api";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function OPTIONS(request: Request) {
  return handlePublicApiOptions(request);
}

export async function GET(request: Request, context: RouteContext) {
  const auth = await authenticateV1Request(request, {
    requiredScope: "stats:read",
  });
  if (!auth.ok) return auth.response;
  if (auth.kind === "anonymous") {
    return apiErrorResponse("UNAUTHORIZED", "Authentication required.", 401);
  }

  const { id: idOrCode } = await context.params;
  const resolved = await resolveOwnerLinkId(auth.userId, idOrCode);
  if (!resolved) {
    return apiErrorResponse(
      "NOT_FOUND",
      "Short link not found.",
      404,
      auth.responseHeaders,
    );
  }

  const url = new URL(request.url);
  try {
    let flushed = false;
    if (auth.kind === "session") {
      flushed = await triggerOpportunisticFlush({ scheduleAfter: after });
    }

    const stats = await getLinkStats(
      auth.userId,
      resolved.id,
      {
        range: url.searchParams.get("range"),
        from: url.searchParams.get("from"),
        to: url.searchParams.get("to"),
        tz: url.searchParams.get("tz"),
        includeBots: url.searchParams.get("includeBots"),
      },
      flushed ? { skipCache: true } : undefined,
    );

    if (!stats) {
      return apiErrorResponse(
        "NOT_FOUND",
        "Short link not found.",
        404,
        auth.responseHeaders,
      );
    }

    return NextResponse.json(stats, {
      status: 200,
      headers: {
        "Cache-Control": "private, no-cache",
        ...auth.responseHeaders,
      },
    });
  } catch (err) {
    console.error("[api/v1/links/:id/stats] GET failed:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to load link analytics.",
      500,
      auth.responseHeaders,
    );
  }
}
