import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { WEBHOOK_EVENTS } from "@/lib/config";
import { db, webhooks } from "@/lib/db";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { normalizeWebhookEvents } from "@/lib/webhooks/delivery";
import { validateWebhookDestination } from "@/lib/webhooks/ssrf";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const patchWebhookSchema = z
  .object({
    url: z.string().trim().min(1).max(2048).optional(),
    events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export async function PATCH(request: Request, context: RouteContext) {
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
  const webhookId = Number(id);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Invalid JSON body.", 400);
  }

  const parsed = patchWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid webhook update.",
      400,
    );
  }

  const existing = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, webhookId), eq(webhooks.userId, user.id)))
    .limit(1);

  if (!existing[0]) {
    return apiErrorResponse("NOT_FOUND", "Webhook not found.", 404);
  }

  let nextUrl = existing[0].url;
  if (parsed.data.url !== undefined) {
    const ssrf = await validateWebhookDestination(parsed.data.url);
    if (!ssrf.ok) {
      return apiErrorResponse(ssrf.code, ssrf.message, 400);
    }
    nextUrl = ssrf.url;
  }

  const nextEvents =
    parsed.data.events !== undefined
      ? normalizeWebhookEvents(parsed.data.events)
      : normalizeWebhookEvents(existing[0].events);
  const nextActive = parsed.data.active ?? existing[0].active;

  const updated = await db
    .update(webhooks)
    .set({
      url: nextUrl,
      events: nextEvents,
      active: nextActive,
      ...(nextActive && !existing[0].active
        ? { failureCount: 0, disabledReason: null }
        : {}),
    })
    .where(and(eq(webhooks.id, webhookId), eq(webhooks.userId, user.id)))
    .returning();

  const row = updated[0]!;
  return NextResponse.json(
    {
      id: row.id,
      url: row.url,
      events: normalizeWebhookEvents(row.events),
      active: row.active,
      failureCount: row.failureCount,
      disabledReason: row.disabledReason,
      createdAt: row.createdAt.toISOString(),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

export async function DELETE(request: Request, context: RouteContext) {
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

  const deleted = await db
    .delete(webhooks)
    .where(and(eq(webhooks.id, Number(id)), eq(webhooks.userId, user.id)))
    .returning({ id: webhooks.id });

  if (deleted.length === 0) {
    return apiErrorResponse("NOT_FOUND", "Webhook not found.", 404);
  }

  return NextResponse.json(
    { deleted: true, id: Number(id) },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

