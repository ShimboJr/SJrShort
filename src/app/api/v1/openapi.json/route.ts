import { NextResponse } from "next/server";
import { buildCorsHeaders, handlePublicApiOptions } from "@/lib/api/auth";
import { buildOpenApiSpec } from "@/lib/api/openapi";
import { serverEnv } from "@/lib/env";

export const runtime = "nodejs";

export async function OPTIONS(request: Request) {
  return handlePublicApiOptions(request);
}

export async function GET(request: Request) {
  const origin = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return serverEnv.BASE_URL;
    }
  })();

  const spec = buildOpenApiSpec(origin || serverEnv.BASE_URL);
  return NextResponse.json(spec, {
    status: 200,
    headers: {
      "Cache-Control": "public, max-age=300",
      ...buildCorsHeaders(true),
    },
  });
}

