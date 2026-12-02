import { NextResponse } from "next/server";
import { z } from "zod";
import { actionAbuseReport } from "@/lib/admin/service";
import { AuthGuardError, requireAdmin } from "@/lib/auth/guards";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const reportActionSchema = z
  .object({
    action: z.enum(["block_link", "block_domain", "suspend_owner", "dismiss"]),
    note: z
      .string()
      .trim()
      .min(3, "A moderation note (at least 3 characters) is required.")
      .max(1000),
  })
  .strict();

export async function POST(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse("FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed.", 403);
  }

  let admin;
  try {
    admin = await requireAdmin();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  const { id } = await context.params;
  if (!/^\d+$/.test(id)) {
    return apiErrorResponse("NOT_FOUND", "Report not found.", 404);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Invalid JSON body.", 400);
  }

  const parsed = reportActionSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid action payload.",
      400,
    );
  }

  try {
    const res = await actionAbuseReport({
      reportId: Number(id),
      action: parsed.data.action,
      note: parsed.data.note,
      actorId: admin.id,
    });
    if (!res.ok) {
      return apiErrorResponse(res.code, res.message, res.httpStatus);
    }
    return NextResponse.json(res, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/v1/admin/reports/:id/action] failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to process report action.", 500);
  }
}

