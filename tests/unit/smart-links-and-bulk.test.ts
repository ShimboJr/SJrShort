import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.SKIP_ENV_VALIDATION = "1";
});

import type { LinkRules } from "@/lib/db/schema";
import {
  buildErrorReportCsv,
  escapeCsvField,
  parseImportCsv,
} from "@/lib/links/csv";
import { checkDestinationHealth } from "@/lib/links/health";
import {
  hashLinkPassword,
  validateLinkPasswordInput,
  verifyLinkPassword,
} from "@/lib/links/password";
import {
  buildBotUserAgent,
  extractHtmlTitle,
  fetchPageTitle,
  safeFetchFollowingRedirects,
  validateSafeFetchTarget,
} from "@/lib/links/title-fetcher";
import { handleRedirectRequest } from "@/lib/redirect/handler";
import {
  appendUtmToUrl,
  applyRules,
  buildDeepLinkBridgeHtml,
  detectDeviceOs,
  evaluateRules,
  parseAcceptLanguage,
} from "@/lib/redirect/rules";
import { validateLinkRules } from "@/lib/redirect/rules-schema";
import type { CachedLinkEntry } from "@/lib/redirect/types";
import {
  buildUnlockSetCookieHeader,
  getUnlockCookieName,
  parseCookieHeader,
  signUnlockCookie,
  verifyUnlockCookie,
} from "@/lib/redirect/unlock-cookie";
import type { DnsLookupFn } from "@/lib/webhooks/ssrf";

function makeEntry(overrides: Partial<CachedLinkEntry> = {}): CachedLinkEntry {
  return {
    id: 42,
    u: "https://example.com/default",
    t: 302,
    s: "active",
    e: null,
    m: null,
    p: false,
    r: null,
    f: null,
    ...overrides,
  };
}

describe("P09 — Rule Schema Validation", () => {
  const urlOpts = {
    baseUrl: "https://sjrshort.com",
    checkBlockedDomain: async () => false,
  };

  it("validates a complete smart rule set and normalizes URLs", async () => {
    const res = await validateLinkRules(
      {
        schedule: {
          start: "2026-01-01T00:00:00Z",
          end: "2027-01-01T00:00:00Z",
        },
        devices: {
          ios: "https://EXAMPLE.COM/ios",
          android: "https://example.com/android",
          desktop: "https://example.com/desktop",
        },
        geo: [{ countries: ["ng", "gh"], url: "https://ng.example.com" }],
        languages: [{ langs: ["fr", "fr-ca"], url: "https://fr.example.com" }],
        ab: [
          { url: "https://example.com/a", weight: 70 },
          { url: "https://example.com/b", weight: 30 },
        ],
        deepLink: {
          ios: "myapp://item/1",
          android: "myapp://item/1",
          fallback: "https://example.com/app",
        },
        appendUtm: {
          source: "whatsapp",
          medium: "messaging",
          campaign: "launch",
        },
      },
      urlOpts,
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.rules?.devices?.ios).toBe("https://example.com/ios");
      expect(res.rules?.geo?.[0]?.countries).toEqual(["NG", "GH"]);
      expect(res.rules?.languages?.[0]?.langs).toEqual(["fr", "fr-CA"]);
      expect(res.byteSize).toBeGreaterThan(0);
      expect(res.byteSize).toBeLessThanOrEqual(4096);
    }
  });

  it("rejects invalid weights, duplicates, unsafe URLs, javascript deep links, and >4KB rule sets", async () => {
    // Weights not summing to 100
    const badWeights = await validateLinkRules(
      {
        ab: [
          { url: "https://example.com/a", weight: 60 },
          { url: "https://example.com/b", weight: 30 },
        ],
      },
      urlOpts,
    );
    expect(badWeights.ok).toBe(false);

    // Duplicate country across geo rules
    const dupGeo = await validateLinkRules(
      {
        geo: [
          { countries: ["NG"], url: "https://example.com/1" },
          { countries: ["NG", "GH"], url: "https://example.com/2" },
        ],
      },
      urlOpts,
    );
    expect(dupGeo.ok).toBe(false);

    // Duplicate A/B URL
    const dupAb = await validateLinkRules(
      {
        ab: [
          { url: "https://example.com/same", weight: 50 },
          { url: "https://example.com/same", weight: 50 },
        ],
      },
      urlOpts,
    );
    expect(dupAb.ok).toBe(false);

    // Blocked javascript: deep link
    const jsDeep = await validateLinkRules(
      {
        deepLink: {
          ios: "javascript://alert(1)",
          fallback: "https://example.com",
        },
      },
      urlOpts,
    );
    expect(jsDeep.ok).toBe(false);

    // Unsafe destination URL inside rules
    const badUrl = await validateLinkRules(
      { devices: { ios: "http://127.0.0.1/admin" } },
      urlOpts,
    );
    expect(badUrl.ok).toBe(false);

    // Oversized rule set (> 4 KB)
    const hugePath = "a".repeat(600);
    const oversized = await validateLinkRules(
      {
        geo: Array.from({ length: 8 }, (_, i) => ({
          countries: [`A${String.fromCharCode(65 + i)}`],
          url: `https://example.com/${hugePath}-${i}`,
        })),
      },
      urlOpts,
    );
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) {
      expect(oversized.code).toBe("RULES_TOO_LARGE");
    }
  });
});

describe("P09 — Pure Rule Evaluation (applyRules / evaluateRules)", () => {
  it("handles empty rules and malformed cache entries gracefully by falling back to default URL", () => {
    const empty = makeEntry({ r: null });
    expect(evaluateRules(empty, {}).destination).toBe("https://example.com/default");

    // Corrupted non-object rule value in Redis
    const malformed = makeEntry({
      r: "not-an-object" as unknown as LinkRules,
    });
    expect(evaluateRules(malformed, {}).destination).toBe(
      "https://example.com/default",
    );

    // Corrupted inner fields
    const partialCorrupt = makeEntry({
      r: { geo: [{ countries: null as unknown as string[], url: "javascript:alert(1)" }] },
    });
    expect(evaluateRules(partialCorrupt, { country: "NG" }).destination).toBe(
      "https://example.com/default",
    );
  });

  it("enforces schedule windows with fallback URL or /expired", () => {
    const entry = makeEntry({
      f: "https://example.com/ended",
      r: {
        schedule: {
          start: "2026-06-01T00:00:00Z",
          end: "2026-06-10T00:00:00Z",
        },
      },
    });

    // Before start
    const before = evaluateRules(entry, { now: Date.parse("2026-05-31T23:59:59Z") });
    expect(before.action).toBe("expired");
    expect(before.matchedRule).toBe("schedule");
    expect(before.destination).toBe("https://example.com/ended");

    // Inside window
    const inside = evaluateRules(entry, { now: Date.parse("2026-06-05T12:00:00Z") });
    expect(inside.action).toBe("redirect");
    expect(inside.destination).toBe("https://example.com/default");

    // After end
    const after = evaluateRules(entry, { now: Date.parse("2026-06-10T00:00:01Z") });
    expect(after.action).toBe("expired");
    expect(after.destination).toBe("https://example.com/ended");
  });

  it("enforces exact precedence: geo > device > language > A/B > default", () => {
    const entry = makeEntry({
      r: {
        geo: [{ countries: ["NG", "GH"], url: "https://example.com/geo" }],
        devices: {
          ios: "https://example.com/ios",
          android: "https://example.com/android",
        },
        languages: [{ langs: ["fr", "fr-CA"], url: "https://example.com/fr" }],
        ab: [
          { url: "https://example.com/ab1", weight: 50 },
          { url: "https://example.com/ab2", weight: 50 },
        ],
      },
    });

    // Geo beats device, language, and A/B
    const geoWin = evaluateRules(entry, {
      country: "NG",
      device: "ios",
      acceptLanguage: "fr-CA,fr;q=0.9",
      visitorHash: "v1",
    });
    expect(geoWin.matchedRule).toBe("geo");
    expect(geoWin.destination).toBe("https://example.com/geo");

    // Device beats language and A/B when geo doesn't match
    const devWin = evaluateRules(entry, {
      country: "US",
      device: "ios",
      acceptLanguage: "fr-CA",
      visitorHash: "v1",
    });
    expect(devWin.matchedRule).toBe("device");
    expect(devWin.destination).toBe("https://example.com/ios");

    // Language beats A/B when geo & device don't match
    const langWin = evaluateRules(entry, {
      country: "US",
      device: "desktop",
      acceptLanguage: "en-US;q=0.5, fr-CA;q=0.9",
      visitorHash: "v1",
    });
    expect(langWin.matchedRule).toBe("language");
    expect(langWin.destination).toBe("https://example.com/fr");

    // A/B runs when geo, device, and language don't match
    const abWin = evaluateRules(entry, {
      country: "US",
      device: "desktop",
      acceptLanguage: "en-US",
      visitorHash: "v1",
    });
    expect(abWin.matchedRule).toBe("ab");
    expect([1, 2]).toContain(abWin.abVariantIndex);
  });

  it("detects iOS, Android, and desktop User-Agents and parses Accept-Language q-weights", () => {
    expect(
      detectDeviceOs(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
      ),
    ).toBe("ios");
    expect(
      detectDeviceOs("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120.0"),
    ).toBe("android");
    expect(
      detectDeviceOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0"),
    ).toBe("desktop");

    expect(parseAcceptLanguage("en;q=0.7, fr-CA;q=0.9, de;q=0.8")).toEqual([
      "fr-ca",
      "de",
      "en",
    ]);
  });

  it("distributes sticky A/B traffic accurately across 10,000 visitors within tolerance", () => {
    const entry = makeEntry({
      r: {
        ab: [
          { url: "https://example.com/control", weight: 70 },
          { url: "https://example.com/treatment", weight: 30 },
        ],
      },
    });

    let countA = 0;
    let countB = 0;

    for (let i = 0; i < 10_000; i += 1) {
      const visitorHash = `visitor_${i.toString(16)}_salt`;
      const r1 = evaluateRules(entry, { visitorHash });
      const r2 = evaluateRules(entry, { visitorHash });
      // 100% sticky for the same visitor
      expect(r1.destination).toBe(r2.destination);
      expect(r1.abVariantIndex).toBe(r2.abVariantIndex);

      if (r1.abVariantIndex === 1) countA += 1;
      else if (r1.abVariantIndex === 2) countB += 1;
    }

    const ratioA = countA / 10_000;
    const ratioB = countB / 10_000;
    expect(countA + countB).toBe(10_000);
    // Within ±2.5% of 70% / 30%
    expect(ratioA).toBeGreaterThan(0.675);
    expect(ratioA).toBeLessThan(0.725);
    expect(ratioB).toBeGreaterThan(0.275);
    expect(ratioB).toBeLessThan(0.325);
  });

  it("merges UTM params without overriding existing query parameters", () => {
    const merged = appendUtmToUrl(
      "https://example.com/page?utm_source=existing&ref=123",
      {
        source: "should-not-override",
        medium: "email",
        campaign: "spring",
        term: "promo",
        content: "cta",
      },
    );
    const parsed = new URL(merged);
    expect(parsed.searchParams.get("utm_source")).toBe("existing");
    expect(parsed.searchParams.get("ref")).toBe("123");
    expect(parsed.searchParams.get("utm_medium")).toBe("email");
    expect(parsed.searchParams.get("utm_campaign")).toBe("spring");
    expect(parsed.searchParams.get("utm_term")).toBe("promo");
    expect(parsed.searchParams.get("utm_content")).toBe("cta");
  });

  it("serves deep link bridge on matching mobile OS and normal redirect on desktop", () => {
    const entry = makeEntry({
      r: {
        deepLink: {
          ios: "myapp://product/42",
          fallback: "https://example.com/product/42",
        },
        appendUtm: { source: "app" },
      },
    });

    const ios = evaluateRules(entry, { device: "ios" });
    expect(ios.action).toBe("deeplink");
    expect(ios.deepLinkUri).toBe("myapp://product/42");
    expect(ios.deepLinkFallback).toBe("https://example.com/product/42?utm_source=app");

    const html = buildDeepLinkBridgeHtml(ios.deepLinkUri!, ios.deepLinkFallback!);
    expect(html).toContain("myapp://product/42");
    expect(html).toContain('meta name="robots" content="noindex,nofollow"');

    const desktop = evaluateRules(entry, { device: "desktop" });
    expect(desktop.action).toBe("redirect");
    expect(desktop.destination).toBe("https://example.com/default?utm_source=app");

    // Request wrapper works end to end
    const req = new Request("https://sjrshort.com/abc1234", {
      headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)" },
    });
    expect(applyRules(entry, req)).toBe(
      "https://example.com/product/42?utm_source=app",
    );
  });
});

describe("P09 — Password Flow, Unlock Cookie Tampering & Click-Cap Race", () => {
  it("hashes and verifies passwords with bcrypt and rejects passwords < 4 chars", async () => {
    expect(validateLinkPasswordInput("abc")).toContain("at least 4");
    expect(validateLinkPasswordInput("abcd")).toBeNull();

    const hash = await hashLinkPassword("my-secret-pw");
    expect(hash).toMatch(/^\$2[aby]\$/);
    expect(await verifyLinkPassword("my-secret-pw", hash)).toBe(true);
    expect(await verifyLinkPassword("wrong-pw", hash)).toBe(false);
  });

  it("verifies valid HMAC unlock cookies and rejects tampered, expired, or cross-link cookies", async () => {
    const secret = "test-unlock-secret-123456";
    const nowSec = 1_750_000_000;
    const token = await signUnlockCookie("sec1234", 42, secret, 3600, nowSec);

    expect(
      await verifyUnlockCookie(token, "sec1234", 42, secret, nowSec + 100),
    ).toBe(true);

    // Tampered signature
    const tamperedSig = `${token.slice(0, -4)}XXXX`;
    expect(
      await verifyUnlockCookie(tamperedSig, "sec1234", 42, secret, nowSec + 100),
    ).toBe(false);

    // Tampered expiry
    const [, sig] = token.split(".");
    expect(
      await verifyUnlockCookie(
        `${nowSec + 99999}.${sig}`,
        "sec1234",
        42,
        secret,
        nowSec + 100,
      ),
    ).toBe(false);

    // Expired
    expect(
      await verifyUnlockCookie(token, "sec1234", 42, secret, nowSec + 4000),
    ).toBe(false);

    // Cross-link replay rejected
    expect(
      await verifyUnlockCookie(token, "other99", 42, secret, nowSec + 100),
    ).toBe(false);
    expect(
      await verifyUnlockCookie(token, "sec1234", 99, secret, nowSec + 100),
    ).toBe(false);

    const header = buildUnlockSetCookieHeader("sec1234", token, { secure: true });
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/sec1234");
    expect(header).toContain("Secure");

    const parsed = parseCookieHeader(
      `foo=bar; ${getUnlockCookieName("sec1234")}=${token}`,
      getUnlockCookieName("sec1234"),
    );
    expect(parsed).toBe(token);
  });

  it("gates password-protected redirects at the Edge and honors valid signed unlock cookies", async () => {
    const secret = "edge-secret-test";
    const now = 1_750_000_000_000;
    const entry = makeEntry({ p: true, u: "https://example.com/secret-doc" });
    const resolver = { resolve: async () => entry };
    const recordClick = vi.fn(async () => {});

    // No cookie -> 302 /unlock/pw12345
    const lockedRes = await handleRedirectRequest(
      new Request("https://sjrshort.com/pw12345"),
      "pw12345",
      { method: "GET", resolver, recordClick, unlockSecret: secret, now },
    );
    expect(lockedRes.status).toBe(302);
    expect(lockedRes.headers.get("Location")).toBe("/unlock/pw12345");
    expect(recordClick).not.toHaveBeenCalled();

    // Tampered cookie -> 302 /unlock/pw12345
    const badRes = await handleRedirectRequest(
      new Request("https://sjrshort.com/pw12345", {
        headers: { Cookie: "unlock_pw12345=9999999999.badsignature" },
      }),
      "pw12345",
      { method: "GET", resolver, recordClick, unlockSecret: secret, now },
    );
    expect(badRes.status).toBe(302);
    expect(badRes.headers.get("Location")).toBe("/unlock/pw12345");

    // Valid signed cookie -> 302 destination
    const validToken = await signUnlockCookie(
      "pw12345",
      entry.id,
      secret,
      3600,
      Math.floor(now / 1000),
    );
    const unlockedRes = await handleRedirectRequest(
      new Request("https://sjrshort.com/pw12345", {
        headers: { Cookie: `unlock_pw12345=${validToken}` },
      }),
      "pw12345",
      { method: "GET", resolver, recordClick, unlockSecret: secret, now },
    );
    expect(unlockedRes.status).toBe(302);
    expect(unlockedRes.headers.get("Location")).toBe(
      "https://example.com/secret-doc",
    );
  });

  it("enforces exact click cap under concurrency: 50 concurrent requests with cap 10 -> exactly 10 redirects", async () => {
    const entry = makeEntry({
      id: 777,
      m: 10,
      u: "https://example.com/limited-offer",
      f: "https://example.com/sold-out",
    });
    const resolver = { resolve: async () => entry };
    const counts = new Map<string, number>();
    const atomicCounterRedis = {
      async incr(key: string) {
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        return next;
      },
      async get<T = number | string>(key: string) {
        return (counts.get(key) ?? null) as T | null;
      },
    };

    const responses = await Promise.all(
      Array.from({ length: 50 }, (_, idx) =>
        handleRedirectRequest(
          new Request(`https://sjrshort.com/cap1234?i=${idx}`),
          "cap1234",
          {
            method: "GET",
            resolver,
            counterRedis: atomicCounterRedis,
            recordClick: async () => {},
          },
        ),
      ),
    );

    const activeRedirects = responses.filter(
      (r) => r.headers.get("Location") === "https://example.com/limited-offer",
    );
    const expiredRedirects = responses.filter(
      (r) => r.headers.get("Location") === "https://example.com/sold-out",
    );

    expect(activeRedirects.length).toBe(10);
    expect(expiredRedirects.length).toBe(40);
  });
});

describe("P09 — CSV Import Edge Cases", () => {
  it("handles UTF-8 BOM, CRLF, quoted commas, escaped quotes, and formula neutralization", () => {
    const csv =
      '\uFEFFurl,alias,title,tags,expires_at\r\n' +
      '"https://example.com/a,1",my-alias,"Hello, ""World""","tag1;tag2",2027-01-01T00:00:00Z\r\n' +
      "https://example.com/b,,,,\r\n\r\n";

    const res = parseImportCsv(csv);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.totalRows).toBe(2);
      expect(res.rows[0]).toEqual({
        rowNumber: 2,
        url: "https://example.com/a,1",
        alias: "my-alias",
        title: 'Hello, "World"',
        tags: ["tag1", "tag2"],
        expires_at: "2027-01-01T00:00:00Z",
      });
      expect(res.rows[1]).toEqual({
        rowNumber: 3,
        url: "https://example.com/b",
      });
    }

    expect(escapeCsvField("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    const errCsv = buildErrorReportCsv([
      {
        rowNumber: 2,
        url: "javascript:alert(1)",
        alias: null,
        status: "error",
        reason: "Unsupported scheme",
      },
      {
        rowNumber: 3,
        url: "https://example.com/ok",
        alias: "ok1",
        status: "created",
        code: "ok1",
        shortUrl: "https://sjrshort.com/ok1",
      },
    ]);
    expect(errCsv).toContain("javascript:alert(1)");
    expect(errCsv).not.toContain("https://example.com/ok");
  });

  it("rejects empty files, missing url column, and files > 1,000 rows", () => {
    expect(parseImportCsv("").ok).toBe(false);
    expect(parseImportCsv("alias,title\nabc,Hello").ok).toBe(false);

    const header = "url\n";
    const tooMany =
      header +
      Array.from({ length: 1001 }, (_, i) => `https://example.com/${i}`).join(
        "\n",
      );
    const bigRes = parseImportCsv(tooMany);
    expect(bigRes.ok).toBe(false);
    if (!bigRes.ok) {
      expect(bigRes.code).toBe("TOO_MANY_ROWS");
    }
  });
});

describe("P09 — SSRF-Safe Title Fetcher & Link Health Checker", () => {
  const publicDns: DnsLookupFn = async () => [
    { address: "93.184.216.34", family: 4 },
  ];
  const privateDns: DnsLookupFn = async () => [
    { address: "10.0.0.12", family: 4 },
  ];

  it("rejects all SSRF targets including private DNS and private redirect hops", async () => {
    const blockedUrls = [
      "file:///etc/passwd",
      "ftp://example.com/file",
      "http://user:pass@example.com/",
      "http://127.0.0.1/",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/",
      "http://localhost/admin",
      "https://intranet.local/secret",
      "https://metadata.internal/",
    ];

    for (const u of blockedUrls) {
      const check = await validateSafeFetchTarget(u, { lookup: publicDns });
      expect(check.ok, `expected ${u} to be blocked`).toBe(false);
    }

    const privCheck = await validateSafeFetchTarget("https://rebind.example/", {
      lookup: privateDns,
    });
    expect(privCheck.ok).toBe(false);

    // Redirect hop to private IP is blocked!
    const redirectToMetadataFetch: typeof fetch = vi.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data" },
      });
    });
    const hopRes = await safeFetchFollowingRedirects(
      "https://public.example/start",
      "GET",
      {
        fetchFn: redirectToMetadataFetch,
        lookup: publicDns,
        baseUrl: "https://sjrshort.com",
      },
    );
    expect(hopRes.ok).toBe(false);
    if (!hopRes.ok) {
      expect(hopRes.code).toBe("SSRF_BLOCKED");
    }
  });

  it("extracts OpenGraph and HTML titles, sends SJRShortBot UA, and checks link health", async () => {
    expect(buildBotUserAgent("https://sjrshort.com")).toBe(
      "SJRShortBot/1.0 (+https://sjrshort.com/bot)",
    );

    expect(
      extractHtmlTitle(
        '<html><head><meta property="og:title" content="Spring &amp; Summer Launch" /><title>Fallback</title></head></html>',
      ),
    ).toBe("Spring & Summer Launch");
    expect(
      extractHtmlTitle("<html><head><title>  Simple Page &#39;Title&#39; </title></head></html>"),
    ).toBe("Simple Page 'Title'");

    let seenUa = "";
    const okHtmlFetch: typeof fetch = vi.fn(async (_url, init) => {
      seenUa = ((init?.headers ?? {}) as Record<string, string>)["User-Agent"] ?? "";
      return new Response(
        "<html><head><title>Fetched Title</title></head><body>Hi</body></html>",
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    });

    const title = await fetchPageTitle("https://public.example/article", {
      fetchFn: okHtmlFetch,
      lookup: publicDns,
      baseUrl: "https://sjrshort.com",
    });
    expect(title).toBe("Fetched Title");
    expect(seenUa).toBe("SJRShortBot/1.0 (+https://sjrshort.com/bot)");

    // Health check falls back to GET on HEAD 405
    let calls = 0;
    const head405Fetch: typeof fetch = vi.fn(async (_url, init) => {
      calls += 1;
      if (init?.method === "HEAD") return new Response(null, { status: 405 });
      return new Response("ok", { status: 200 });
    });
    const healthy = await checkDestinationHealth("https://public.example/ok", {
      fetchFn: head405Fetch,
      lookup: publicDns,
      baseUrl: "https://sjrshort.com",
    });
    expect(healthy.reachable).toBe(true);
    expect(calls).toBe(2);

    const broken = await checkDestinationHealth("https://public.example/missing", {
      fetchFn: vi.fn(async () => new Response("Not Found", { status: 404 })),
      lookup: publicDns,
      baseUrl: "https://sjrshort.com",
    });
    expect(broken.reachable).toBe(false);
    expect(broken.statusCode).toBe(404);
  });
});

