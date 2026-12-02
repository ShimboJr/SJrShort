import { redactSensitiveText } from "./sentry-scrub";

export type LogLevel = "info" | "warn" | "error";

const REDACT_FIELD_REGEX =
  /password|secret|token|cookie|authorization|apikey|api_key|pepper|rawip/i;

function sanitizeFields(
  fields?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!fields) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (REDACT_FIELD_REGEX.test(k)) {
      out[k] = "[REDACTED]";
    } else if (typeof v === "string") {
      out[k] = redactSensitiveText(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function getOrCreateRequestId(request?: Request): string {
  const existing =
    request?.headers.get("x-request-id") ??
    request?.headers.get("x-vercel-id");
  if (existing && existing.trim().length > 0) {
    return existing.trim().slice(0, 128);
  }
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function logJson(
  level: LogLevel,
  event: string,
  fields?: Record<string, unknown>,
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(sanitizeFields(fields) ?? {}),
  };
  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

/**
 * In-isolate sampled redirect counter: aggregates redirect outcomes in memory
 * and emits ONE structured JSON log every `FLUSH_EVERY_COUNT` (1,000) redirects
 * or `FLUSH_EVERY_MS` (60s) — never logging per individual redirect.
 */
const FLUSH_EVERY_COUNT = 1_000;
const FLUSH_EVERY_MS = 60_000;

let sampleWindowStart = Date.now();
let sampleTotal = 0;
let sample3xx = 0;
let sample404 = 0;
let sample5xx = 0;
let sampleDeepLink = 0;
let sampleLocked = 0;

export function recordRedirectSampledMetric(
  status: number,
  kind: "redirect" | "404" | "5xx" | "deeplink" | "locked",
  now: number = Date.now(),
): void {
  sampleTotal += 1;
  if (kind === "redirect" || (status >= 300 && status < 400 && kind !== "locked")) {
    sample3xx += 1;
  } else if (kind === "404") {
    sample404 += 1;
  } else if (kind === "5xx") {
    sample5xx += 1;
  } else if (kind === "deeplink") {
    sampleDeepLink += 1;
  } else if (kind === "locked") {
    sampleLocked += 1;
  }

  if (
    sampleTotal >= FLUSH_EVERY_COUNT ||
    now - sampleWindowStart >= FLUSH_EVERY_MS
  ) {
    const windowMs = Math.max(1, now - sampleWindowStart);
    logJson("info", "redirect.sampled_metrics", {
      windowMs,
      total: sampleTotal,
      redirects: sample3xx,
      notFound: sample404,
      errors5xx: sample5xx,
      deepLinks: sampleDeepLink,
      passwordGates: sampleLocked,
    });
    sampleWindowStart = now;
    sampleTotal = 0;
    sample3xx = 0;
    sample404 = 0;
    sample5xx = 0;
    sampleDeepLink = 0;
    sampleLocked = 0;
  }
}

