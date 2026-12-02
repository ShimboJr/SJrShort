import { UAParser } from "ua-parser-js";

export type ClickDeviceType = "desktop" | "mobile" | "tablet" | "bot" | "other";

export interface ParsedUserAgent {
  device: ClickDeviceType;
  os: string;
  browser: string;
}

const UA_CACHE_MAX = 2_000;
const uaCache = new Map<string, ParsedUserAgent>();

function mapDeviceType(
  rawType: string | undefined,
  hasOsOrBrowser: boolean,
): ClickDeviceType {
  if (!rawType) {
    return hasOsOrBrowser ? "desktop" : "other";
  }
  const lowered = rawType.toLowerCase();
  if (lowered === "mobile" || lowered === "wearable") return "mobile";
  if (lowered === "tablet") return "tablet";
  if (
    lowered === "smarttv" ||
    lowered === "console" ||
    lowered === "embedded" ||
    lowered === "xr"
  ) {
    return "other";
  }
  return "desktop";
}

/**
 * Parses a User-Agent string into canonical device/os/browser buckets using
 * `ua-parser-js` with an in-memory LRU-like cache for high batch throughput.
 */
export function parseClickUserAgent(
  ua: string | null | undefined,
  isBot: boolean,
): ParsedUserAgent {
  if (isBot) {
    return {
      device: "bot",
      os: "Unknown",
      browser: "Bot",
    };
  }

  const trimmed = (ua ?? "").trim();
  if (!trimmed) {
    return {
      device: "other",
      os: "Unknown",
      browser: "Unknown",
    };
  }

  const cached = uaCache.get(trimmed);
  if (cached) {
    return cached;
  }

  const parsed = UAParser(trimmed);
  const osName = parsed.os.name?.trim() || "Unknown";
  const browserName = parsed.browser.name?.trim() || "Unknown";
  const device = mapDeviceType(
    parsed.device.type,
    osName !== "Unknown" || browserName !== "Unknown",
  );

  const result: ParsedUserAgent = {
    device,
    os: osName,
    browser: browserName,
  };

  if (uaCache.size >= UA_CACHE_MAX) {
    // Evict oldest entry (Map preserves insertion order)
    const firstKey = uaCache.keys().next().value;
    if (firstKey !== undefined) {
      uaCache.delete(firstKey);
    }
  }
  uaCache.set(trimmed, result);

  return result;
}

/**
 * Normalizes a referrer string or hostname to a lowercase host, or `"direct"`
 * when empty/unparseable.
 */
export function normalizeReferrerHost(
  raw: string | null | undefined,
): string {
  const trimmed = (raw ?? "").trim().toLowerCase();
  if (!trimmed) return "direct";

  if (trimmed.includes("://")) {
    try {
      const host = new URL(trimmed).hostname.toLowerCase().replace(/^www\./, "");
      return host || "direct";
    } catch {
      return "direct";
    }
  }

  // Strip leading www. and any trailing path/port
  const host = trimmed.split("/")[0]?.split(":")[0]?.replace(/^www\./, "") ?? "";
  return host || "direct";
}

export function normalizeGeoValue(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  return trimmed ? trimmed.slice(0, 120) : "Unknown";
}

export function normalizeCountryCode(
  raw: string | null | undefined,
): string | null {
  const trimmed = (raw ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(trimmed) ? trimmed : null;
}

