import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { db, tags } from "@/lib/db";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const patchTagSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Tag name is required.")
    .max(64, "Tag name must be at most 64 characters."),
});

function parseTagId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export async function PATCH(request: Request, context: RouteContext) {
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

  const { id } = await context.params;
  const tagId = parseTagId(id);
  if (!tagId) {
    return apiErrorResponse("NOT_FOUND", "Tag not found.", 404);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Invalid JSON body.", 400);
  }

  const parsed = patchTagSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid tag name.",
      400,
    );
  }

  try {
    const updated = await db
      .update(tags)
      .set({ name: parsed.data.name })
      .where(and(eq(tags.id, tagId), eq(tags.ownerId, user.id)))
      .returning({
        id: tags.id,
        name: tags.name,
        createdAt: tags.createdAt,
      });

    if (!updated[0]) {
      return apiErrorResponse("NOT_FOUND", "Tag not found.", 404);
    }

    return NextResponse.json(
      {
        id: updated[0].id,
        name: updated[0].name,
        createdAt: updated[0].createdAt.toISOString(),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      return apiErrorResponse("TAG_EXISTS", "A tag with that name already exists.", 409);
    }
    console.error("[api/v1/tags/:id] PATCH failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to update tag.", 500);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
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

  const { id } = await context.params;
  const tagId = parseTagId(id);
  if (!tagId) {
    return apiErrorResponse("NOT_FOUND", "Tag not found.", 404);
  }

  try {
    const deleted = await db
      .delete(tags)
      .where(and(eq(tags.id, tagId), eq(tags.ownerId, user.id)))
      .returning({ id: tags.id });

    if (!deleted[0]) {
      return apiErrorResponse("NOT_FOUND", "Tag not found.", 404);
    }

    return NextResponse.json(
      { deleted: true, id: tagId },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/tags/:id] DELETE failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to delete tag.", 500);
  }
}

