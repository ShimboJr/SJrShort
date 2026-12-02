import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteUserAccount } from "@/lib/account/delete";
import { signOut } from "@/lib/auth/auth";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";

const deleteMeBodySchema = z.object({
  confirmEmail: z.email("Please enter your account email address to confirm."),
});

export async function DELETE(request: Request) {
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

  const parsed = deleteMeBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid confirmation payload.",
      400,
    );
  }

  try {
    const result = await deleteUserAccount({
      userId: user.id,
      userEmail: user.email,
      confirmEmail: parsed.data.confirmEmail,
    });

    if (!result.ok) {
      return apiErrorResponse(result.code, result.message, result.httpStatus);
    }

    // Sign the user out (clears Auth.js session cookies).
    try {
      await signOut({ redirect: false });
    } catch (signOutErr) {
      console.error("[api/v1/me] Post-delete signOut warning:", signOutErr);
    }

    return NextResponse.json(
      {
        deleted: true,
        deletedLinksCount: result.deletedLinksCount,
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (err) {
    console.error("[api/v1/me] Account deletion failed:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to delete account.",
      500,
    );
  }
}

