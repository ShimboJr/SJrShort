import { NextResponse } from "next/server";
import { getAccountDeletePreview } from "@/lib/account/delete";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { apiErrorResponse } from "@/lib/http/api";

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
    const preview = await getAccountDeletePreview(user.id, user.email);
    return NextResponse.json(preview, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/v1/me/delete-preview] Unexpected error:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to compute account deletion preview.",
      500,
    );
  }
}

