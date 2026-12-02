import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { LinkServiceError } from "@/lib/links/create";
import { bulkMutateOwnerLinks } from "@/lib/links/manage";

const bulkBodySchema = z.object({
  action: z.enum(["archive", "unarchive", "delete", "tag", "untag"]),
  ids: z
    .array(z.number().int().positive())
    .min(1, "Select at least one link.")
    .max(200, "At most 200 links per bulk action."),
  tagId: z.number().int().positive().optional(),
});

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

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return apiErrorResponse(
      "INVALID_CONTENT_TYPE",
      "Content-Type must be application/json.",
      415,
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const parsed = bulkBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid bulk payload.",
      400,
    );
  }

  try {
    const res = await bulkMutateOwnerLinks(
      user.id,
      parsed.data.action,
      parsed.data.ids,
      parsed.data.tagId,
    );

    return NextResponse.json(
      { action: parsed.data.action, affected: res.affected },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof LinkServiceError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    console.error("[api/v1/links/bulk] Unexpected error:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Bulk action failed.", 500);
  }
}

