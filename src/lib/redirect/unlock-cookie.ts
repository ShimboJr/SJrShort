import { LINK_RULES_CONFIG } from "@/lib/config";
import { constantTimeEqual } from "@/lib/http/crypto";

const textEncoder = new TextEncoder();

export function getUnlockCookieName(code: string): string {
  return `unlock_${code}`;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function computeHmacSignature(
  payload: string,
  secret: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(`sjr-unlock-cookie:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    textEncoder.encode(payload),
  );
  return bytesToBase64Url(new Uint8Array(sigBuf));
}

/**
 * Extracts a single named cookie value from an HTTP `Cookie` header.
 * Strictly Edge-safe.
 */
export function parseCookieHeader(
  cookieHeader: string | null,
  name: string,
): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      return part.slice(eqIdx + 1).trim();
    }
  }
  return null;
}

/**
 * Signs a short-lived HMAC-SHA256 unlock token bound to `(code, linkId, exp)`.
 * Edge- and Node-compatible via Web Crypto API.
 */
export async function signUnlockCookie(
  code: string,
  linkId: number,
  secret: string,
  ttlSeconds: number = LINK_RULES_CONFIG.unlockCookieTtlSeconds,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  const exp = nowSec + ttlSeconds;
  const payload = `unlock:${code}:${linkId}:${exp}`;
  const sig = await computeHmacSignature(payload, secret);
  return `${exp}.${sig}`;
}

/**
 * Verifies an unlock cookie's expiry and HMAC-SHA256 signature in constant time.
 * Zero DB / zero network — safe to run on the Edge redirect hot path.
 */
export async function verifyUnlockCookie(
  cookieValue: string | null,
  code: string,
  linkId: number,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!cookieValue) return false;
  const dotIdx = cookieValue.indexOf(".");
  if (dotIdx <= 0) return false;

  const expStr = cookieValue.slice(0, dotIdx);
  const providedSig = cookieValue.slice(dotIdx + 1);
  if (!/^\d+$/.test(expStr) || !providedSig) return false;

  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= nowSec) return false;

  const payload = `unlock:${code}:${linkId}:${exp}`;
  const expectedSig = await computeHmacSignature(payload, secret);
  return constantTimeEqual(providedSig, expectedSig);
}

/**
 * Builds the `Set-Cookie` header string for a path-scoped, HttpOnly, SameSite=Lax
 * unlock cookie.
 */
export function buildUnlockSetCookieHeader(
  code: string,
  signedValue: string,
  options?: { secure?: boolean; maxAgeSeconds?: number },
): string {
  const name = getUnlockCookieName(code);
  const maxAge =
    options?.maxAgeSeconds ?? LINK_RULES_CONFIG.unlockCookieTtlSeconds;
  const parts = [
    `${name}=${signedValue}`,
    `Path=/${encodeURIComponent(code)}`,
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (options?.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

