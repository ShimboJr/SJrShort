import { NextResponse } from "next/server";
import { listAdminReports } from "@/lib/admin/service";
import { AuthGuardError, requireAdmin } from "@/lib/auth/guards";
import { apiErrorResponse } from "@/lib/http/api";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await requireAdmin();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  const url = new URL(request.url);
  try {
    const items = await listAdminReports({
      status: url.searchParams.get("status") ?? undefined,
      reason: url.searchParams.get("reason") ?? undefined,
    });
    return NextResponse.json(
      { items },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/admin/reports] failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to load reports.", 500);
  }
}

