import { after, NextResponse } from "next/server";
import { triggerOpportunisticFlush } from "@/lib/analytics/flush";
import { getOverviewStats } from "@/lib/analytics/query";
import {
  authenticateV1Request,
  handlePublicApiOptions,
} from "@/lib/api/auth";
import { apiErrorResponse } from "@/lib/http/api";

export const runtime = "nodejs";

export async function OPTIONS(request: Request) {
  return handlePublicApiOptions(request);
}

export async function GET(request: Request) {
  const auth = await authenticateV1Request(request, {
    requiredScope: "stats:read",
  });
  if (!auth.ok) return auth.response;
  if (auth.kind === "anonymous") {
    return apiErrorResponse("UNAUTHORIZED", "Authentication required.", 401);
  }

  const url = new URL(request.url);
  try {
    let flushed = false;
    if (auth.kind === "session") {
      flushed = await triggerOpportunisticFlush({ scheduleAfter: after });
    }

    const overview = await getOverviewStats(
      auth.userId,
      {
        range: url.searchParams.get("range"),
        from: url.searchParams.get("from"),
        to: url.searchParams.get("to"),
        tz: url.searchParams.get("tz"),
        includeBots: url.searchParams.get("includeBots"),
      },
      flushed ? { skipCache: true } : undefined,
    );

    return NextResponse.json(overview, {
      status: 200,
      headers: {
        "Cache-Control": "private, no-cache",
        ...auth.responseHeaders,
      },
    });
  } catch (err) {
    console.error("[api/v1/stats/overview] GET failed:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to load overview analytics.",
      500,
      auth.responseHeaders,
    );
  }
}
