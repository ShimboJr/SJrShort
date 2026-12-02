import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { WEBHOOK_EVENTS } from "@/lib/config";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { createUserWebhook, listUserWebhooks } from "@/lib/webhooks/delivery";

export const runtime = "nodejs";

const createWebhookSchema = z
  .object({
    url: z.string().trim().min(1, "Webhook URL is required.").max(2048),
    events: z
      .array(z.enum(WEBHOOK_EVENTS))
      .min(1, "Select at least one event."),
  })
  .strict();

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
    const items = await listUserWebhooks(user.id);
    return NextResponse.json(
      { items },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/webhooks] GET failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to load webhooks.", 500);
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse(
      "FORBIDDEN_ORIGIN",
      "Cross-origin requests are not allowed.",
      403,
    );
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Invalid JSON body.", 400);
  }

  const parsed = createWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid webhook payload.",
      400,
    );
  }

  try {
    const res = await createUserWebhook(user.id, parsed.data);
    if (!res.ok) {
      return apiErrorResponse(res.code, res.message, res.httpStatus);
    }
    return NextResponse.json(
      { webhook: res.webhook, secret: res.secret },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/webhooks] POST failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to create webhook.", 500);
  }
}

