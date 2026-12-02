import { isbot } from "isbot";
import { REDIS_KEYS } from "@/lib/config";
import { randomHex, sha256Hex } from "@/lib/http/crypto";
import { getClientIp } from "@/lib/http/ip";
import type { CachedLinkEntry } from "@/lib/redirect/types";
import { redis } from "@/lib/redis";

const DAILY_SALT_TTL_SECONDS = 48 * 60 * 60; // 48 hours
const CLICKS_STREAM_MAXLEN = 1_000_000;

/**
 * In-isolate cache for daily hashing salts (`YYYYMMDD -> salt`).
 * Eliminates the `GET salt:{yyyymmdd}` Redis roundtrip on every warm redirect,
 * cutting per-redirect Redis command volume in half (from 2 commands to 1).
 */
const isolateSaltCache = new Map<string, string>();
const MAX_ISOLATE_SALT_ENTRIES = 3;

export interface GeoInfo {
  country: string;
  region: string;
  city: string;
}

export interface AnalyticsRedisClient {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    opts?: { nx?: boolean; ex?: number },
  ): Promise<string | null>;
  xadd(
    key: string,
    id: "*",
    entries: Record<string, string>,
    opts?: {
      trim?: {
        type: "MAXLEN";
        comparison: "~";
        threshold: number;
      };
    },
  ): Promise<string>;
}

/**
 * Formats a Date as UTC `YYYYMMDD` for daily salt rotation.
 */
export function formatUtcYyyymmdd(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

/**
 * Returns the daily visitor-hashing salt from Redis `salt:{yyyymmdd}`.
 * If missing, generates a cryptographically random value and writes it with
 * `SET NX EX 172800` (48h TTL). Edge-safe.
 */
export async function getDailySalt(
  redisClient: Pick<AnalyticsRedisClient, "get" | "set"> = redis,
  date: Date = new Date(),
): Promise<string> {
  const day = formatUtcYyyymmdd(date);
  const useIsolateCache = redisClient === (redis as unknown);
  if (useIsolateCache) {
    const cached = isolateSaltCache.get(day);
    if (cached) return cached;
  }

  const key = REDIS_KEYS.dailySalt(day);

  const cacheLocally = (val: string): string => {
    if (useIsolateCache) {
      if (isolateSaltCache.size >= MAX_ISOLATE_SALT_ENTRIES) {
        const oldest = isolateSaltCache.keys().next().value;
        if (oldest !== undefined) isolateSaltCache.delete(oldest);
      }
      isolateSaltCache.set(day, val);
    }
    return val;
  };

  const existing = await redisClient.get(key);
  if (typeof existing === "string" && existing.length > 0) {
    return cacheLocally(existing);
  }

  const candidate = randomHex(32);
  const setResult = await redisClient.set(key, candidate, {
    nx: true,
    ex: DAILY_SALT_TTL_SECONDS,
  });

  if (setResult === "OK") {
    return cacheLocally(candidate);
  }

  // Another isolate raced and created the salt first; read its value.
  const winner = await redisClient.get(key);
  if (typeof winner === "string" && winner.length > 0) {
    return cacheLocally(winner);
  }

  return cacheLocally(candidate);
}

function safeDecodeHeader(value: string | null): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

/**
 * Extracts coarse geo metadata from request headers.
 * Currently reads Vercel Edge geo headers; kept isolated so Cloudflare
 * (`cf-ipcountry`, `cf-region`, `cf-ipcity`) can be swapped in later.
 */
export function getGeo(request: Request): GeoInfo {
  const country = (request.headers.get("x-vercel-ip-country") ?? "")
    .trim()
    .toUpperCase()
    .slice(0, 2);
  const region = safeDecodeHeader(
    request.headers.get("x-vercel-ip-country-region"),
  );
  const city = safeDecodeHeader(request.headers.get("x-vercel-ip-city"));

  return { country, region, city };
}

/**
 * Extracts only the lowercase hostname from the Referer header.
 */
export function extractReferrerHost(referer: string | null): string {
  if (!referer) return "";
  try {
    return new URL(referer).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Extracts UTM parameters from the incoming short-link request URL.
 * When `?qr=1` is present and no explicit `utm_medium` was passed, sets
 * `utm_medium = "qr"` on the click event only (never modifies destination).
 */
export function extractUtmParams(
  requestUrl: URL,
  abVariantIndex?: number,
): {
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_content?: string;
} {
  const explicitMedium = (requestUrl.searchParams.get("utm_medium") ?? "").slice(
    0,
    128,
  );
  const explicitContent = (
    requestUrl.searchParams.get("utm_content") ?? ""
  ).slice(0, 128);
  const isQrScan = requestUrl.searchParams.get("qr") === "1";
  const content =
    explicitContent ||
    (abVariantIndex !== undefined ? `ab:${abVariantIndex}` : "");

  return {
    utm_source: (requestUrl.searchParams.get("utm_source") ?? "").slice(0, 128),
    utm_medium: explicitMedium || (isQrScan ? "qr" : ""),
    utm_campaign: (requestUrl.searchParams.get("utm_campaign") ?? "").slice(
      0,
      128,
    ),
    ...(content ? { utm_content: content } : {}),
  };
}

/**
 * Computes a cookie-less, privacy-preserving visitor hash:
 * `sha256(ip + userAgent + dailySalt)` truncated to 16 hex characters.
 * Raw IPs are never stored.
 */
export async function computeVisitorHash(
  ip: string,
  userAgent: string,
  dailySalt: string,
): Promise<string> {
  const digest = await sha256Hex(`${ip}${userAgent}${dailySalt}`);
  return digest.slice(0, 16);
}

/**
 * Pushes a click event to the Redis `clicks` stream with approximate trimming
 * (`MAXLEN ~ 1000000`). Wrapped in try/catch so analytics failure can never
 * interfere with or throw on the redirect path.
 */
export async function recordClickEvent(
  entry: CachedLinkEntry,
  request: Request,
  deps?: {
    redisClient?: AnalyticsRedisClient;
    now?: Date;
    abVariantIndex?: number;
  },
): Promise<void> {
  try {
    const redisClient = deps?.redisClient ?? (redis as unknown as AnalyticsRedisClient);
    const now = deps?.now ?? new Date();
    const requestUrl = new URL(request.url);
    const ip = getClientIp(request);
    const ua = (request.headers.get("user-agent") ?? "").slice(0, 512);
    const geo = getGeo(request);
    const referrerHost = extractReferrerHost(request.headers.get("referer"));
    const utm = extractUtmParams(requestUrl, deps?.abVariantIndex);
    const dailySalt = await getDailySalt(redisClient, now);
    const visitorHash = await computeVisitorHash(ip, ua, dailySalt);
    const botFlag = isbot(ua) ? "1" : "0";

    await redisClient.xadd(
      REDIS_KEYS.clicksStream,
      "*",
      {
        link_id: String(entry.id),
        ts: now.toISOString(),
        country: geo.country,
        region: geo.region,
        city: geo.city,
        ua,
        referrer_host: referrerHost,
        visitor_hash: visitorHash,
        is_bot: botFlag,
        utm_source: utm.utm_source,
        utm_medium: utm.utm_medium,
        utm_campaign: utm.utm_campaign,
        ...(utm.utm_content ? { utm_content: utm.utm_content } : {}),
      },
      {
        trim: {
          type: "MAXLEN",
          comparison: "~",
          threshold: CLICKS_STREAM_MAXLEN,
        },
      },
    );
  } catch {
    // Analytics failure must NEVER affect the redirect.
  }
}
