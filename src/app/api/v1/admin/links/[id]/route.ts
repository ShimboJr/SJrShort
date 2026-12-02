import { NextResponse } from "next/server";
import { z } from "zod";
import { adminDeleteLink, adminSetLinkStatus } from "@/lib/admin/service";
import { AuthGuardError, requireAdmin } from "@/lib/auth/guards";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const patchAdminLinkSchema = z
  .object({
    status: z.enum(["active", "disabled", "blocked"]),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export async function PATCH(request: Request, context: RouteContext) {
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
    return apiErrorResponse("NOT_FOUND", "Link not found.", 404);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Invalid JSON body.", 400);
  }

  const parsed = patchAdminLinkSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid payload.",
      400,
    );
  }

  try {
    const updated = await adminSetLinkStatus({
      linkId: Number(id),
      status: parsed.data.status,
      actorId: admin.id,
      note: parsed.data.note,
    });
    if (!updated) {
      return apiErrorResponse("NOT_FOUND", "Link not found.", 404);
    }
    return NextResponse.json(updated, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/v1/admin/links/:id] PATCH failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to update link.", 500);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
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
    return apiErrorResponse("NOT_FOUND", "Link not found.", 404);
  }

  try {
    const ok = await adminDeleteLink({
      linkId: Number(id),
      actorId: admin.id,
    });
    if (!ok) {
      return apiErrorResponse("NOT_FOUND", "Link not found.", 404);
    }
    return NextResponse.json(
      { deleted: true },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/admin/links/:id] DELETE failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to delete link.", 500);
  }
}

