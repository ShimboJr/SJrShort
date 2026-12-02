import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/http/api";
import { isAuthorizedCronRequest } from "@/lib/http/cron";
import { runAsyncRescanBatch } from "@/lib/safety/rescan";

export const runtime = "nodejs";
export const maxDuration = 60;

async function handleRescan(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return apiErrorResponse("UNAUTHORIZED", "Invalid cron credentials.", 401);
  }

  try {
    const result = await runAsyncRescanBatch();
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/cron/rescan-links] unexpected error:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Rescan job failed.", 500);
  }
}

export async function GET(request: Request) {
  return handleRescan(request);
}

export async function POST(request: Request) {
  return handleRescan(request);
}

