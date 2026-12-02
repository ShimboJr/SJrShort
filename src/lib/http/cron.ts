import crypto from "node:crypto";
import { serverEnv } from "@/lib/env";

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies cron endpoint authorization against `CRON_SECRET`.
 * Supports standard `Authorization: Bearer <CRON_SECRET>` (used by Vercel Cron
 * and external schedulers) as well as `x-cron-secret: <CRON_SECRET>`.
 */
export function isAuthorizedCronRequest(request: Request): boolean {
  const expected = serverEnv.CRON_SECRET;
  if (!expected) return false;

  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1] && safeEqual(match[1].trim(), expected)) {
      return true;
    }
  }

  const cronHeader = request.headers.get("x-cron-secret");
  if (cronHeader && safeEqual(cronHeader.trim(), expected)) {
    return true;
  }

  return false;
}

