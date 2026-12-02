import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ALIAS_REGEX, LINK_RULES_CONFIG, REDIS_KEYS } from "@/lib/config";
import { db, links } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { apiErrorResponse, isSameOriginRequest } from "@/lib/http/api";
import { getClientIp, hashIp } from "@/lib/http/ip";
import { verifyLinkPassword } from "@/lib/links/password";
import { checkUnlockRateLimit } from "@/lib/ratelimit";
import {
  buildUnlockSetCookieHeader,
  signUnlockCookie,
} from "@/lib/redirect/unlock-cookie";
import { redis } from "@/lib/redis";

export const runtime = "nodejs";

const unlockBodySchema = z
  .object({
    password: z
      .string()
      .min(1, "Password is required.")
      .max(LINK_RULES_CONFIG.maxPasswordLength),
  })
  .strict();

interface RouteContext {
  params: Promise<{ code: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return apiErrorResponse(
      "FORBIDDEN_ORIGIN",
      "Cross-origin requests are not allowed.",
      403,
    );
  }

  const { code } = await context.params;
  if (!ALIAS_REGEX.test(code)) {
    return apiErrorResponse("NOT_FOUND", "Link not found.", 404);
  }

  const clientIp = getClientIp(request);
  const ipHash = await hashIp(clientIp);
  const lockKey = REDIS_KEYS.unlockLockoutUntil(ipHash, code);
  const failKey = REDIS_KEYS.unlockFailures(ipHash, code);
  const nowSec = Math.floor(Date.now() / 1000);

  // 1. Check active exponential lockout
  try {
    const lockedUntil = await redis.get<number | string>(lockKey);
    const lockedEpoch = lockedUntil ? Number(lockedUntil) : 0;
    if (Number.isFinite(lockedEpoch) && lockedEpoch > nowSec) {
      const retryAfter = Math.max(1, lockedEpoch - nowSec);
      return apiErrorResponse(
        "RATE_LIMITED",
        `Too many failed attempts. Try again in ${retryAfter} seconds.`,
        429,
        { "Retry-After": String(retryAfter) },
      );
    }
  } catch {
    // Non-fatal
  }

  // 2. Per-minute sliding window (5 attempts / min per IP + code)
  const rl = await checkUnlockRateLimit(ipHash, code);
  if (!rl.allowed) {
    return apiErrorResponse(
      "RATE_LIMITED",
      "Too many unlock attempts. Please wait a minute and try again.",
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

  const parsed = unlockBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      parsed.error.issues[0]?.message ?? "Password is required.",
      400,
    );
  }

  const rows = await db
    .select({
      id: links.id,
      status: links.status,
      passwordHash: links.passwordHash,
      expiresAt: links.expiresAt,
      fallbackUrl: links.fallbackUrl,
    })
    .from(links)
    .where(eq(links.code, code))
    .limit(1);

  const link = rows[0];
  if (!link || link.status === "archived" || link.status === "blocked") {
    return apiErrorResponse("NOT_FOUND", "Link not found.", 404);
  }

  if (link.status === "disabled") {
    return apiErrorResponse("LINK_DISABLED", "This link has been disabled.", 410);
  }

  if (
    link.status === "expired" ||
    (link.expiresAt && Date.now() >= link.expiresAt.getTime())
  ) {
    return apiErrorResponse("LINK_EXPIRED", "This link has expired.", 410);
  }

  if (!link.passwordHash) {
    // Not password protected; just send them straight to the short URL
    return NextResponse.json(
      { ok: true, redirectTo: `/${encodeURIComponent(code)}` },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  }

  const valid = await verifyLinkPassword(parsed.data.password, link.passwordHash);
  if (!valid) {
    let retryAfter: number | undefined;
    try {
      const fails = await redis.incr(failKey);
      await redis.expire(failKey, LINK_RULES_CONFIG.unlockLockoutMaxSeconds);
      if (fails >= LINK_RULES_CONFIG.unlockAttemptsPerMinute) {
        const exponent = Math.min(
          8,
          fails - LINK_RULES_CONFIG.unlockAttemptsPerMinute,
        );
        const lockoutSec = Math.min(
          LINK_RULES_CONFIG.unlockLockoutMaxSeconds,
          LINK_RULES_CONFIG.unlockLockoutBaseSeconds * 2 ** exponent,
        );
        await redis.set(lockKey, String(nowSec + lockoutSec), {
          ex: lockoutSec,
        });
        retryAfter = lockoutSec;
      }
    } catch {
      // Non-fatal
    }

    if (retryAfter) {
      return apiErrorResponse(
        "RATE_LIMITED",
        `Too many failed password attempts. Locked for ${retryAfter} seconds.`,
        429,
        { "Retry-After": String(retryAfter) },
      );
    }

    return apiErrorResponse(
      "INVALID_PASSWORD",
      "Incorrect password. Please try again.",
      401,
    );
  }

  // Password matched: clear failure counters and issue signed HttpOnly cookie
  await redis.del(failKey, lockKey).catch(() => {});

  const signed = await signUnlockCookie(code, link.id, serverEnv.AUTH_SECRET);
  const isHttps =
    request.url.startsWith("https://") ||
    request.headers.get("x-forwarded-proto") === "https";
  const setCookie = buildUnlockSetCookieHeader(code, signed, {
    secure: isHttps,
  });

  return NextResponse.json(
    { ok: true, redirectTo: `/${encodeURIComponent(code)}` },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
        "Set-Cookie": setCookie,
      },
    },
  );
}

