import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { getClientIp, hashIp } from "@/lib/http/ip";
import { checkReportRateLimit } from "@/lib/ratelimit";
import { ABUSE_REASONS, createAbuseReport } from "@/lib/reports/create";
import { verifyTurnstileToken } from "@/lib/safety/turnstile";

const MAX_BODY_BYTES = 8 * 1024;

const reportBodySchema = z.object({
  linkOrCode: z.string().trim().min(1, "Please provide the short link or code."),
  reason: z.enum(ABUSE_REASONS),
  details: z
    .string()
    .trim()
    .max(2000, "Details must be at most 2,000 characters.")
    .optional(),
  reporterEmail: z
    .union([z.literal(""), z.email("Please enter a valid email address.")])
    .optional(),
  turnstileToken: z.string().optional(),
});

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse(
      "FORBIDDEN_ORIGIN",
      "Cross-origin requests are not allowed.",
      403,
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return apiErrorResponse(
      "INVALID_CONTENT_TYPE",
      "Content-Type must be application/json.",
      415,
    );
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return apiErrorResponse("INVALID_REQUEST", "Could not read request body.", 400);
  }

  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return apiErrorResponse(
      "PAYLOAD_TOO_LARGE",
      "Report payload is too large.",
      413,
    );
  }

  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(rawBody);
  } catch {
    return apiErrorResponse("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const parsed = reportBodySchema.safeParse(jsonBody);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Invalid abuse report payload.",
      400,
    );
  }

  const clientIp = getClientIp(request);
  const ipHash = await hashIp(clientIp);

  const turnstile = await verifyTurnstileToken(
    parsed.data.turnstileToken,
    clientIp,
  );
  if (!turnstile.ok) {
    const status = turnstile.code === "TURNSTILE_REQUIRED" ? 400 : 403;
    return apiErrorResponse(turnstile.code, turnstile.message, status);
  }

  try {
    const rateLimit = await checkReportRateLimit(ipHash);
    if (!rateLimit.allowed) {
      return apiErrorResponse(
        "RATE_LIMITED",
        "Too many abuse reports submitted. Please try again later.",
        429,
        {
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      );
    }
  } catch (err) {
    console.error("[api/v1/reports] Rate limiter error:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Rate limiting service temporarily unavailable.",
      500,
    );
  }

  try {
    const result = await createAbuseReport({
      linkOrCode: parsed.data.linkOrCode,
      reason: parsed.data.reason,
      details: parsed.data.details,
      reporterEmail: parsed.data.reporterEmail || null,
      reporterIpHash: ipHash,
    });

    if (!result.ok) {
      return apiErrorResponse(result.code, result.message, result.httpStatus);
    }

    return NextResponse.json(
      {
        id: result.id,
        code: result.code,
        status: result.status,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/v1/reports] Unexpected error:", err);
    return apiErrorResponse(
      "INTERNAL_ERROR",
      "Failed to submit abuse report.",
      500,
    );
  }
}

