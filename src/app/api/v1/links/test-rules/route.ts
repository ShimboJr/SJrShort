import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { serverEnv } from "@/lib/env";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { evaluateRules } from "@/lib/redirect/rules";
import { linkRulesSchema, validateLinkRules } from "@/lib/redirect/rules-schema";
import type { CachedLinkEntry } from "@/lib/redirect/types";

export const runtime = "nodejs";

const testRulesRequestSchema = z
  .object({
    longUrl: z.string().trim().min(1).max(2048),
    fallbackUrl: z.string().trim().max(2048).nullable().optional(),
    expiresAt: z.string().nullable().optional(),
    rules: linkRulesSchema.nullable().optional(),
    device: z.enum(["ios", "android", "desktop"]).default("desktop"),
    country: z.string().trim().max(2).optional().default(""),
    acceptLanguage: z.string().trim().max(128).optional().default(""),
    visitorHash: z.string().trim().max(64).optional().default("test-visitor-1"),
    now: z.string().optional(),
  })
  .strict();

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse(
      "FORBIDDEN_ORIGIN",
      "Cross-origin requests are not allowed.",
      403,
    );
  }

  try {
    await requireUser();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return apiErrorResponse(err.code, err.message, err.httpStatus);
    }
    throw err;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Invalid JSON body.", 400);
  }

  const parsed = testRulesRequestSchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid rule simulation input.",
      400,
    );
  }

  const data = parsed.data;
  const validatedRules = await validateLinkRules(data.rules ?? null, {
    baseUrl: serverEnv.BASE_URL,
  });
  if (!validatedRules.ok) {
    return apiErrorResponse(validatedRules.code, validatedRules.message, 400);
  }

  const nowMs = data.now && Number.isFinite(Date.parse(data.now))
    ? Date.parse(data.now)
    : Date.now();
  const expiresMs =
    data.expiresAt && Number.isFinite(Date.parse(data.expiresAt))
      ? Date.parse(data.expiresAt)
      : null;

  const mockEntry: CachedLinkEntry = {
    id: 0,
    u: data.longUrl,
    t: 302,
    s: "active",
    e: expiresMs,
    m: null,
    p: false,
    r: validatedRules.rules,
    f: data.fallbackUrl || null,
  };

  if (expiresMs !== null && nowMs >= expiresMs) {
    return NextResponse.json(
      {
        action: "expired",
        destination: mockEntry.f || "/expired",
        matchedRule: "expired",
        ruleByteSize: validatedRules.byteSize,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  }

  const result = evaluateRules(mockEntry, {
    country: data.country,
    device: data.device,
    acceptLanguage: data.acceptLanguage,
    visitorHash: data.visitorHash,
    now: nowMs,
  });

  return NextResponse.json(
    {
      ...result,
      ruleByteSize: validatedRules.byteSize,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

