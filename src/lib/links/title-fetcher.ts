import dns from "node:dns/promises";
import net from "node:net";
import { and, eq, isNull } from "drizzle-orm";
import { LINK_HEALTH_CONFIG } from "@/lib/config";
import { db, links } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { isPrivateOrReservedIp, type DnsLookupFn } from "@/lib/webhooks/ssrf";

const defaultLookup: DnsLookupFn = async (hostname) =>
  dns.lookup(hostname, { all: true, verbatim: true });

export type SafeFetchTargetResult =
  | { ok: true; url: string; hostname: string; resolvedIps: string[] }
  | { ok: false; code: string; message: string };

/**
 * Validates an outbound `http(s)` fetch URL against SSRF rules:
 * - Only `http:` or `https:`
 * - Rejects embedded credentials, IP literals, localhost, `*.local`, `*.internal`
 * - Resolves DNS and rejects if ANY returned IP is private, loopback, link-local,
 *   CGNAT, multicast, or IPv6 ULA.
 */
export async function validateSafeFetchTarget(
  rawUrl: string,
  deps?: { lookup?: DnsLookupFn },
): Promise<SafeFetchTargetResult> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, code: "INVALID_URL", message: "Invalid URL." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, code: "INVALID_URL", message: "Malformed URL." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "UNSUPPORTED_SCHEME",
      message: "Only http:// and https:// URLs are allowed.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: "CREDENTIALS_BLOCKED",
      message: "Credentials in URL are not allowed.",
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const unbracketed =
    hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;

  if (
    !unbracketed ||
    unbracketed === "localhost" ||
    unbracketed.endsWith(".localhost") ||
    unbracketed.endsWith(".local") ||
    unbracketed.endsWith(".internal")
  ) {
    return {
      ok: false,
      code: "SSRF_BLOCKED",
      message: "Local and internal hosts are blocked.",
    };
  }

  if (net.isIP(unbracketed) !== 0) {
    return {
      ok: false,
      code: "SSRF_BLOCKED",
      message: "Direct IP literal targets are blocked.",
    };
  }

  const lookupFn = deps?.lookup ?? defaultLookup;
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(unbracketed);
  } catch {
    return {
      ok: false,
      code: "DNS_FAILED",
      message: "Could not resolve hostname.",
    };
  }

  if (!records || records.length === 0) {
    return {
      ok: false,
      code: "DNS_FAILED",
      message: "Hostname returned no DNS records.",
    };
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      return {
        ok: false,
        code: "SSRF_BLOCKED",
        message: "Destination resolves to a private or reserved network.",
      };
    }
  }

  return {
    ok: true,
    url: parsed.toString(),
    hostname: unbracketed,
    resolvedIps: records.map((r) => r.address),
  };
}

export function buildBotUserAgent(baseUrl: string = serverEnv.BASE_URL): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return `SJRShortBot/1.0 (+${cleanBase}/bot)`;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&nbsp;", " ")
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

/**
 * Extracts OpenGraph `og:title` (preferred) or HTML `<title>` from a partial
 * HTML document string.
 */
export function extractHtmlTitle(html: string): string | null {
  if (!html) return null;

  // 1. OpenGraph og:title (either property-first or content-first)
  const ogPatterns = [
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["'][^>]*>/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["'][^>]*>/i,
    /<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["'][^>]*>/i,
  ];
  for (const pattern of ogPatterns) {
    const match = html.match(pattern);
    if (match?.[1]) {
      const cleaned = decodeHtmlEntities(match[1]).replace(/\s+/g, " ").trim();
      if (cleaned) return cleaned.slice(0, 200);
    }
  }

  // 2. Fallback to <title>...</title>
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) {
    const cleaned = decodeHtmlEntities(titleMatch[1])
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned) return cleaned.slice(0, 200);
  }

  return null;
}

export interface SafeHttpFetchDeps {
  fetchFn?: typeof fetch;
  lookup?: DnsLookupFn;
  baseUrl?: string;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
}

/**
 * Executes an SSRF-safe HTTP request that validates DNS on the initial URL AND
 * on every redirect hop (up to `maxRedirects`, default 3).
 */
export async function safeFetchFollowingRedirects(
  initialUrl: string,
  method: "GET" | "HEAD",
  deps: SafeHttpFetchDeps = {},
): Promise<
  | { ok: true; response: Response; finalUrl: string }
  | { ok: false; code: string; message: string; statusCode?: number }
> {
  const fetchFn = deps.fetchFn ?? fetch;
  const maxRedirects =
    deps.maxRedirects ?? LINK_HEALTH_CONFIG.titleFetchMaxRedirects;
  const timeoutMs = deps.timeoutMs ?? LINK_HEALTH_CONFIG.titleFetchTimeoutMs;
  const userAgent = buildBotUserAgent(deps.baseUrl ?? serverEnv.BASE_URL);

  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const check = await validateSafeFetchTarget(currentUrl, {
      lookup: deps.lookup,
    });
    if (!check.ok) {
      return check;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetchFn(check.url, {
        method,
        redirect: "manual",
        headers: {
          "User-Agent": userAgent,
          Accept:
            method === "GET"
              ? "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"
              : "*/*",
        },
        signal: controller.signal,
      });
    } catch (err) {
      return {
        ok: false,
        code: "FETCH_ERROR",
        message: err instanceof Error ? err.message : "Network error",
      };
    } finally {
      clearTimeout(timer);
    }

    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.get("location")
    ) {
      if (hop === maxRedirects) {
        return {
          ok: false,
          code: "TOO_MANY_REDIRECTS",
          message: `Exceeded maximum of ${maxRedirects} redirects.`,
          statusCode: response.status,
        };
      }
      const location = response.headers.get("location")!;
      try {
        currentUrl = new URL(location, check.url).toString();
      } catch {
        return {
          ok: false,
          code: "INVALID_REDIRECT",
          message: "Invalid redirect Location header.",
          statusCode: response.status,
        };
      }
      continue;
    }

    return { ok: true, response, finalUrl: check.url };
  }

  return {
    ok: false,
    code: "TOO_MANY_REDIRECTS",
    message: "Too many redirects.",
  };
}

/**
 * Fetches a page's title / OpenGraph title safely:
 * - SSRF-checked DNS on initial URL + every redirect hop (max 3)
 * - 3 s timeout, 512 KB max body read
 * - `User-Agent: SJRShortBot/1.0 (+<BASE_URL>/bot)`
 */
export async function fetchPageTitle(
  url: string,
  deps: SafeHttpFetchDeps = {},
): Promise<string | null> {
  const result = await safeFetchFollowingRedirects(url, "GET", deps);
  if (!result.ok || !result.response.ok) return null;

  const contentType = (
    result.response.headers.get("content-type") ?? ""
  ).toLowerCase();
  if (
    contentType &&
    !contentType.includes("text/html") &&
    !contentType.includes("application/xhtml+xml")
  ) {
    return null;
  }

  const maxBytes = deps.maxBytes ?? LINK_HEALTH_CONFIG.titleFetchMaxBytes;
  const body = result.response.body;
  if (!body) {
    const text = (await result.response.text()).slice(0, maxBytes);
    return extractHtmlTitle(text);
  }

  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let html = "";

  try {
    while (totalBytes < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - totalBytes;
      const chunk =
        value.byteLength > remaining ? value.subarray(0, remaining) : value;
      totalBytes += chunk.byteLength;
      html += decoder.decode(chunk, { stream: true });
      // Early stop once </head> is reached
      if (html.toLowerCase().includes("</head>")) {
        break;
      }
    }
    html += decoder.decode();
  } catch {
    // Use whatever partial HTML we decoded
  } finally {
    await reader.cancel().catch(() => {});
  }

  return extractHtmlTitle(html);
}

/**
 * Asynchronously prefills `links.title` for a newly created signed-in link if
 * the user didn't supply a title. Never overwrites a non-null title and never
 * throws.
 */
export async function prefillLinkTitleAsync(
  linkId: number,
  longUrl: string,
): Promise<string | null> {
  try {
    const title = await fetchPageTitle(longUrl);
    if (!title) return null;
    await db
      .update(links)
      .set({ title, updatedAt: new Date() })
      .where(and(eq(links.id, linkId), isNull(links.title)));
    return title;
  } catch {
    return null;
  }
}

