import { NextResponse } from "next/server";
import { flushApiKeyLastUsed } from "@/lib/api/keys";
import { apiErrorResponse } from "@/lib/http/api";
import { isAuthorizedCronRequest } from "@/lib/http/cron";
import { processDueWebhookRetries } from "@/lib/webhooks/delivery";

export const runtime = "nodejs";
export const maxDuration = 60;

async function handleWebhooksCron(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return apiErrorResponse("UNAUTHORIZED", "Invalid cron credentials.", 401);
  }

  try {
    const [retryStats, keysFlushed] = await Promise.all([
      processDueWebhookRetries(),
      flushApiKeyLastUsed(),
    ]);
    return NextResponse.json(
      { ...retryStats, apiKeysLastUsedFlushed: keysFlushed },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/cron/webhooks] failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Webhooks cron failed.", 500);
  }
}

export async function GET(request: Request) {
  return handleWebhooksCron(request);
}

export async function POST(request: Request) {
  return handleWebhooksCron(request);
}

