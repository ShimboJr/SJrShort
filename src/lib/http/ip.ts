import { serverEnv } from "@/lib/env";
import { sha256Hex } from "./crypto";

/**
 * Extracts the best-effort client IP from standard proxy headers.
 * Never log or persist the returned value — always hash before storage.
 */
export function getClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  return "127.0.0.1";
}

/**
 * Computes a salted SHA-256 hash of a client IP using `HASH_PEPPER`.
 * Edge-safe; never stores or exposes the raw IP.
 */
export async function hashIp(
  ip: string,
  pepper: string = serverEnv.HASH_PEPPER,
): Promise<string> {
  return sha256Hex(`${ip}${pepper}`);
}

