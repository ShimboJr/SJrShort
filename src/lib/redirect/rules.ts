import type { LinkRules, LinkUtm } from "@/lib/db/schema";
import type { CachedLinkEntry } from "./types";

export type DeviceTarget = "ios" | "android" | "desktop";

export interface RuleEvaluationContext {
  country?: string;
  device?: DeviceTarget;
  acceptLanguage?: string;
  userAgent?: string;
  visitorHash?: string;
  now?: number;
}

export type MatchedRuleKind =
  | "expired"
  | "schedule"
  | "geo"
  | "device"
  | "language"
  | "ab"
  | "deeplink"
  | "default";

export interface RuleEvaluationResult {
  action: "redirect" | "expired" | "deeplink";
  destination: string;
  matchedRule: MatchedRuleKind;
  /** 1-based A/B variant index when an A/B rule was selected (e.g. 1 -> `ab:1`). */
  abVariantIndex?: number;
  /** Native mobile app URI when `action === "deeplink"`. */
  deepLinkUri?: string;
  /** HTTP(S) fallback destination when `action === "deeplink"`. */
  deepLinkFallback?: string;
}

const IOS_UA_REGEX = /iPhone|iPad|iPod|CriOS|FxiOS/i;
const ANDROID_UA_REGEX = /Android/i;

/**
 * Classifies User-Agent into `ios` | `android` | `desktop` using a fast regex
 * (zero allocations / no heavy UA parser on the Edge redirect hot path).
 */
export function detectDeviceOs(userAgent: string): DeviceTarget {
  if (!userAgent) return "desktop";
  if (IOS_UA_REGEX.test(userAgent)) return "ios";
  if (ANDROID_UA_REGEX.test(userAgent)) return "android";
  return "desktop";
}

/**
 * Parses an HTTP `Accept-Language` header into lowercase language tags sorted
 * by descending quality (`q`) factor.
 * Example: `"fr-CA,fr;q=0.9,en;q=0.8"` -> `["fr-ca", "fr", "en"]`.
 */
export function parseAcceptLanguage(header: string): string[] {
  if (!header) return [];
  const entries: Array<{ tag: string; q: number; idx: number }> = [];
  const parts = header.split(",");
  for (let idx = 0; idx < parts.length; idx += 1) {
    const raw = parts[idx]?.trim();
    if (!raw) continue;
    const segments = raw.split(";");
    const tag = segments[0]?.trim().toLowerCase() ?? "";
    if (!tag || tag === "*") continue;
    let q = 1;
    for (let j = 1; j < segments.length; j += 1) {
      const seg = segments[j]?.trim().toLowerCase() ?? "";
      if (seg.startsWith("q=")) {
        const parsed = Number(seg.slice(2));
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
          q = parsed;
        }
      }
    }
    if (q > 0) {
      entries.push({ tag, q, idx });
    }
  }
  entries.sort((a, b) => b.q - a.q || a.idx - b.idx);
  return entries.map((e) => e.tag);
}

/**
 * Deterministic, fast FNV-1a 32-bit hash mapped to `[0, 99]` for sticky A/B
 * bucketing on the Edge hot path (zero async overhead).
 */
export function hashVisitorBucket(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 100;
}

function isSafeHttpUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length === 0 || url.length > 2048) {
    return false;
  }
  return url.startsWith("https://") || url.startsWith("http://");
}

function isSafeAppUri(uri: unknown): uri is string {
  if (typeof uri !== "string" || uri.length === 0 || uri.length > 2048) {
    return false;
  }
  const colonIdx = uri.indexOf(":");
  if (colonIdx <= 0) return false;
  const scheme = uri.slice(0, colonIdx).toLowerCase();
  if (
    scheme === "javascript" ||
    scheme === "data" ||
    scheme === "vbscript" ||
    scheme === "file"
  ) {
    return false;
  }
  return /^[a-zA-Z][a-zA-Z0-9+.-]{1,31}:\/\/[^\s<>"'`]+$/.test(uri);
}

/**
 * Appends configured UTM parameters to `destination` WITHOUT overriding any
 * existing `utm_*` query parameters already present on the destination URL.
 */
export function appendUtmToUrl(
  destination: string,
  utm?: LinkUtm | null,
): string {
  if (!utm || typeof utm !== "object") return destination;
  const pairs: Array<[string, string | undefined]> = [
    ["utm_source", utm.source],
    ["utm_medium", utm.medium],
    ["utm_campaign", utm.campaign],
    ["utm_term", utm.term],
    ["utm_content", utm.content],
  ];
  const hasAny = pairs.some(([, v]) => typeof v === "string" && v.trim() !== "");
  if (!hasAny) return destination;

  try {
    const parsed = new URL(destination);
    for (const [key, val] of pairs) {
      if (typeof val !== "string") continue;
      const trimmed = val.trim();
      if (!trimmed) continue;
      if (!parsed.searchParams.has(key)) {
        parsed.searchParams.set(key, trimmed);
      }
    }
    return parsed.toString();
  } catch {
    return destination;
  }
}

function matchGeoRule(
  rules: LinkRules,
  country: string,
): string | null {
  if (!country || !Array.isArray(rules.geo)) return null;
  const upper = country.trim().toUpperCase();
  if (!upper) return null;
  for (const rule of rules.geo) {
    if (!rule || typeof rule !== "object" || !Array.isArray(rule.countries)) {
      continue;
    }
    for (const c of rule.countries) {
      if (typeof c === "string" && c.toUpperCase() === upper) {
        return isSafeHttpUrl(rule.url) ? rule.url : null;
      }
    }
  }
  return null;
}

function matchDeviceRule(
  rules: LinkRules,
  device: DeviceTarget,
): string | null {
  if (!rules.devices || typeof rules.devices !== "object") return null;
  const candidate = rules.devices[device];
  return isSafeHttpUrl(candidate) ? candidate : null;
}

function matchLanguageRule(
  rules: LinkRules,
  acceptLanguage: string,
): string | null {
  if (!acceptLanguage || !Array.isArray(rules.languages)) return null;
  const preferred = parseAcceptLanguage(acceptLanguage);
  if (preferred.length === 0) return null;

  // Match highest-priority visitor language first (exact match e.g. fr-ca, then primary subtag e.g. fr)
  for (const lang of preferred) {
    const primary = lang.split("-")[0] ?? lang;
    for (const rule of rules.languages) {
      if (!rule || typeof rule !== "object" || !Array.isArray(rule.langs)) {
        continue;
      }
      const lowerRuleLangs = rule.langs
        .filter((l): l is string => typeof l === "string")
        .map((l) => l.toLowerCase());
      if (lowerRuleLangs.includes(lang) || lowerRuleLangs.includes(primary)) {
        return isSafeHttpUrl(rule.url) ? rule.url : null;
      }
    }
  }
  return null;
}

function matchAbVariant(
  rules: LinkRules,
  visitorHash: string,
): { url: string; variantIndex: number } | null {
  if (!Array.isArray(rules.ab) || rules.ab.length === 0) return null;

  const valid = rules.ab.filter(
    (v) =>
      v &&
      typeof v === "object" &&
      isSafeHttpUrl(v.url) &&
      typeof v.weight === "number" &&
      Number.isFinite(v.weight) &&
      v.weight > 0,
  );
  if (valid.length === 0) return null;

  const totalWeight = valid.reduce((sum, v) => sum + v.weight, 0);
  if (totalWeight <= 0) return null;

  const bucket = hashVisitorBucket(visitorHash || "anonymous");
  // Map bucket (0..99) against cumulative weights scaled to totalWeight
  const threshold = (bucket / 100) * totalWeight;
  let cumulative = 0;
  for (let i = 0; i < valid.length; i += 1) {
    const item = valid[i]!;
    cumulative += item.weight;
    if (threshold < cumulative) {
      return { url: item.url, variantIndex: i + 1 };
    }
  }

  const last = valid[valid.length - 1]!;
  return { url: last.url, variantIndex: valid.length };
}

/**
 * Pure, deterministic rule evaluator executed entirely from the cached Redis
 * entry (`entry.r`) with zero database or network calls.
 *
 * Evaluation order (per P09 §2):
 *   1. Schedule window (`schedule.start` / `schedule.end`) -> expired/fallback
 *   2. Geo rule (first matching country)
 *   3. Device rule (`ios` | `android` | `desktop`)
 *   4. Language rule (from `Accept-Language`)
 *   5. A/B split (`hash(visitorHash) % 100` against cumulative weights)
 *   6. Deep link bridge (on mobile OS when `deepLink` has matching OS URI)
 *   7. Append UTM params to final HTTP(S) destination without overriding existing ones
 *   8. Default `entry.u`
 *
 * Malformed or corrupted rule structures gracefully fall back to `entry.u`.
 */
export function evaluateRules(
  entry: CachedLinkEntry,
  ctx: RuleEvaluationContext,
): RuleEvaluationResult {
  const defaultUrl = entry.u;
  const expiredFallback = entry.f || "/expired";
  const now = ctx.now ?? Date.now();

  try {
    const rules = entry.r;
    if (!rules || typeof rules !== "object") {
      return {
        action: "redirect",
        destination: defaultUrl,
        matchedRule: "default",
      };
    }

    // 1. Schedule window check
    if (rules.schedule && typeof rules.schedule === "object") {
      if (typeof rules.schedule.start === "string") {
        const startMs = Date.parse(rules.schedule.start);
        if (Number.isFinite(startMs) && now < startMs) {
          return {
            action: "expired",
            destination: expiredFallback,
            matchedRule: "schedule",
          };
        }
      }
      if (typeof rules.schedule.end === "string") {
        const endMs = Date.parse(rules.schedule.end);
        if (Number.isFinite(endMs) && now >= endMs) {
          return {
            action: "expired",
            destination: expiredFallback,
            matchedRule: "schedule",
          };
        }
      }
    }

    const device: DeviceTarget =
      ctx.device ?? detectDeviceOs(ctx.userAgent ?? "");
    const country = (ctx.country ?? "").trim().toUpperCase();
    const acceptLanguage = ctx.acceptLanguage ?? "";

    // 2. Geo rule (first match)
    let chosenUrl: string | null = matchGeoRule(rules, country);
    let matchedRule: MatchedRuleKind = chosenUrl ? "geo" : "default";
    let abVariantIndex: number | undefined;

    // 3. Device rule
    if (!chosenUrl) {
      chosenUrl = matchDeviceRule(rules, device);
      if (chosenUrl) matchedRule = "device";
    }

    // 4. Language rule
    if (!chosenUrl) {
      chosenUrl = matchLanguageRule(rules, acceptLanguage);
      if (chosenUrl) matchedRule = "language";
    }

    // 5. A/B split (sticky per visitorHash)
    if (!chosenUrl) {
      const abMatch = matchAbVariant(rules, ctx.visitorHash ?? "");
      if (abMatch) {
        chosenUrl = abMatch.url;
        matchedRule = "ab";
        abVariantIndex = abMatch.variantIndex;
      }
    }

    // 6. Deep link handling (mobile OS with configured URI)
    if (rules.deepLink && typeof rules.deepLink === "object") {
      const osUri =
        device === "ios"
          ? rules.deepLink.ios
          : device === "android"
            ? rules.deepLink.android
            : undefined;
      if (isSafeAppUri(osUri)) {
        const baseFallback =
          chosenUrl ??
          (isSafeHttpUrl(rules.deepLink.fallback)
            ? rules.deepLink.fallback
            : defaultUrl);
        const finalFallback = appendUtmToUrl(baseFallback, rules.appendUtm);
        return {
          action: "deeplink",
          destination: finalFallback,
          matchedRule: matchedRule === "default" ? "deeplink" : matchedRule,
          ...(abVariantIndex !== undefined ? { abVariantIndex } : {}),
          deepLinkUri: osUri,
          deepLinkFallback: finalFallback,
        };
      }
    }

    // 7 & 8. Append UTM without overriding existing ones, or default URL
    const baseDestination = chosenUrl ?? defaultUrl;
    const finalDestination = appendUtmToUrl(baseDestination, rules.appendUtm);

    return {
      action: "redirect",
      destination: finalDestination,
      matchedRule,
      ...(abVariantIndex !== undefined ? { abVariantIndex } : {}),
    };
  } catch {
    // Corrupted cache payload must never break redirect availability.
    return {
      action: "redirect",
      destination: defaultUrl,
      matchedRule: "default",
    };
  }
}

/**
 * Extracts geo/device/language headers from an incoming HTTP `Request` and
 * evaluates rules purely from the cached entry.
 */
export function evaluateRulesForRequest(
  entry: CachedLinkEntry,
  request: Request,
  opts?: { visitorHash?: string; now?: number },
): RuleEvaluationResult {
  const country = (
    request.headers.get("x-vercel-ip-country") ??
    request.headers.get("cf-ipcountry") ??
    ""
  )
    .trim()
    .toUpperCase()
    .slice(0, 2);

  const userAgent = request.headers.get("user-agent") ?? "";
  const acceptLanguage = request.headers.get("accept-language") ?? "";

  // Derive a fast deterministic visitor seed if caller didn't supply one
  const visitorHash =
    opts?.visitorHash ||
    `${request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? ""}|${userAgent}`;

  return evaluateRules(entry, {
    country,
    userAgent,
    acceptLanguage,
    visitorHash,
    now: opts?.now,
  });
}

/**
 * Convenience wrapper returning the resolved redirect destination URL.
 */
export function applyRules(
  entry: CachedLinkEntry,
  request: Request,
  opts?: { visitorHash?: string; now?: number },
): string {
  return evaluateRulesForRequest(entry, request, opts).destination;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Builds a minimal, XSS-safe HTML bridge page for mobile deep links that
 * attempts the native app URI and falls back to the HTTPS destination.
 */
export function buildDeepLinkBridgeHtml(
  appUri: string,
  fallbackUrl: string,
): string {
  const safeAppHref = escapeHtmlAttr(appUri);
  const safeFallbackHref = escapeHtmlAttr(fallbackUrl);
  const jsonApp = JSON.stringify(appUri).replaceAll("<", "\\u003c");
  const jsonFallback = JSON.stringify(fallbackUrl).replaceAll("<", "\\u003c");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <meta http-equiv="refresh" content="2;url=${safeFallbackHref}" />
  <title>Opening app…</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:16px}
    .card{max-width:360px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;text-align:center}
    a.btn{display:inline-block;margin-top:12px;padding:10px 18px;border-radius:8px;background:#4f46e5;color:#fff;text-decoration:none;font-weight:600;font-size:14px}
    p{font-size:14px;color:#64748b;margin:8px 0 0}
  </style>
</head>
<body>
  <div class="card">
    <h1 style="font-size:18px;margin:0">Opening app…</h1>
    <p>If the app doesn&apos;t open automatically, you&apos;ll be redirected to the web page.</p>
    <a class="btn" href="${safeAppHref}">Open app</a>
    <p style="margin-top:14px"><a href="${safeFallbackHref}" style="color:#4f46e5">Continue in browser</a></p>
  </div>
  <script>
    (function(){
      var app=${jsonApp};
      var fb=${jsonFallback};
      var hidden=false;
      document.addEventListener("visibilitychange",function(){if(document.hidden)hidden=true;});
      window.location.href=app;
      setTimeout(function(){if(!hidden)window.location.replace(fb);},1200);
    })();
  </script>
</body>
</html>`;
}
