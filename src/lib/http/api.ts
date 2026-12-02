import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/env";

export function apiErrorResponse(
  code: string,
  message: string,
  status: number,
  extraHeaders?: HeadersInit,
  details?: unknown,
) {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...extraHeaders,
      },
    },
  );
}

/**
 * Same-origin guard for mutating API endpoints.
 * Rejects cross-site browser requests while allowing non-browser API clients
 * (which omit `Origin` and `Sec-Fetch-Site`).
 */
export function isSameOriginRequest(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite.toLowerCase() === "cross-site") {
    return false;
  }

  const origin = request.headers.get("origin");
  if (!origin) {
    return true;
  }

  try {
    const requestOrigin = new URL(request.url).origin;
    const baseOrigin = new URL(serverEnv.BASE_URL).origin;
    return origin === requestOrigin || origin === baseOrigin;
  } catch {
    return false;
  }
}

