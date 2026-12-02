import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/http/cron";
import { apiErrorResponse } from "@/lib/http/api";
import { runLinkHealthCron } from "@/lib/links/health";

export const runtime = "nodejs";
export const maxDuration = 60;

async function handle(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return apiErrorResponse("UNAUTHORIZED", "Invalid cron credentials.", 401);
  }

  try {
    const summary = await runLinkHealthCron();
    return NextResponse.json(
      { ok: true, ...summary },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/cron/link-health] failed:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Link health check failed.",
      500,
    );
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}

