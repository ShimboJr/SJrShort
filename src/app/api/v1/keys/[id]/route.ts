import { NextResponse } from "next/server";
import { revokeUserApiKey } from "@/lib/api/keys";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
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
  if (!/^\d+$/.test(id)) {
    return apiErrorResponse("NOT_FOUND", "API key not found.", 404);
  }

  try {
    const revoked = await revokeUserApiKey(user.id, Number(id));
    if (!revoked) {
      return apiErrorResponse("NOT_FOUND", "API key not found.", 404);
    }
    return NextResponse.json(
      { revoked: true, id: Number(id) },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/keys/:id] DELETE failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to revoke API key.", 500);
  }
}

