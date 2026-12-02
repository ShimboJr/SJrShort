import { NextResponse } from "next/server";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { sendTestWebhookEvent } from "@/lib/webhooks/delivery";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse("FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed.", 403);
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

  const { id } = await context.params;
  if (!/^\d+$/.test(id)) {
    return apiErrorResponse("NOT_FOUND", "Webhook not found.", 404);
  }

  const outcome = await sendTestWebhookEvent(user.id, Number(id));
  if (!outcome) {
    return apiErrorResponse("NOT_FOUND", "Webhook not found.", 404);
  }

  return NextResponse.json(outcome, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}

