import { NextResponse } from "next/server";
import { z } from "zod";
import { createUserApiKey, listUserApiKeys } from "@/lib/api/keys";
import { AuthGuardError, requireUser } from "@/lib/auth/guards";
import { API_KEY_SCOPES } from "@/lib/config";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { checkKeyCreateRateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

const createKeySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Key name is required.")
      .max(80, "Key name must be at most 80 characters."),
    scopes: z
      .array(z.enum(API_KEY_SCOPES))
      .min(1, "Select at least one scope.")
      .max(API_KEY_SCOPES.length),
  })
  .strict();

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
    const data = await listUserApiKeys(user.id);
    return NextResponse.json(data, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/v1/keys] GET failed:", err);
    return apiErrorResponse("INTERNAL_ERROR", "Failed to load API keys.", 500);
  }
}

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

  const rl = await checkKeyCreateRateLimit(user.id);
  if (!rl.allowed) {
    return apiErrorResponse(
      "RATE_LIMITED",
      "Too many API key creations. Please try again later.",
      429,
      { "Retry-After": String(rl.retryAfterSeconds) },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("INVALID_JSON", "Invalid JSON body.", 400);
  }

  const parsed = createKeySchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid API key payload.",
      400,
    );
  }

  try {
    const created = await createUserApiKey(user.id, parsed.data);
    return NextResponse.json(created, {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    return apiErrorResponse(
      "KEY_LIMIT_EXCEEDED",
      err instanceof Error ? err.message : "Could not create API key.",
      400,
    );
  }
}

