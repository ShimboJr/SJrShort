import { NextResponse } from "next/server";
import { flushClicksPipeline } from "@/lib/analytics/flush";
import { apiErrorResponse } from "@/lib/http/api";
import { isAuthorizedCronRequest } from "@/lib/http/cron";

export const runtime = "nodejs";
export const maxDuration = 60;

async function handleFlush(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return apiErrorResponse("UNAUTHORIZED", "Invalid cron credentials.", 401);
  }

  try {
    const metrics = await flushClicksPipeline();
    const status = metrics.errors.length > 0 ? 500 : 200;
    return NextResponse.json(metrics, {
      status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/cron/flush-clicks] unexpected error:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Flush job failed.", 500);
  }
}

export async function GET(request: Request) {
  return handleFlush(request);
}

export async function POST(request: Request) {
  return handleFlush(request);
}

