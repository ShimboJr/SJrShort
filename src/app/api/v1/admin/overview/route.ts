import { NextResponse } from "next/server";
import { getAdminOverview } from "@/lib/admin/service";
import { AuthGuardError, requireAdmin } from "@/lib/auth/guards";
import { apiErrorResponse } from "@/lib/http/api";

export const runtime = "nodejs";

export async function GET() {
  try {
    await requireAdmin();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  try {
    const overview = await getAdminOverview();
    return NextResponse.json(overview, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/v1/admin/overview] failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to load admin overview.", 500);
  }
}

