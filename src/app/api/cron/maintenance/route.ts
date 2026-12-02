import { NextResponse } from "next/server";
import { runDailyMaintenance } from "@/lib/analytics/maintenance";
import { apiErrorResponse } from "@/lib/http/api";
import { isAuthorizedCronRequest } from "@/lib/http/cron";

export const runtime = "nodejs";
export const maxDuration = 60;

async function handleMaintenance(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return apiErrorResponse("UNAUTHORIZED", "Invalid cron credentials.", 401);
  }

  try {
    const result = await runDailyMaintenance();
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/cron/maintenance] unexpected error:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Maintenance job failed.", 500);
  }
}

export async function GET(request: Request) {
  return handleMaintenance(request);
}

export async function POST(request: Request) {
  return handleMaintenance(request);
}

