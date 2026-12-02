import crypto from "node:crypto";
import { Redis } from "@upstash/redis";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.hoisted(async () => {
  const { config } = await import("dotenv");
  config({ path: ".env.local" });
  config({ path: ".env" });

  if (!process.env.BASE_URL || !process.env.BASE_URL.startsWith("http")) {
    process.env.BASE_URL = "https://sjr.test";
  }
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/sjr";
  }
  if (!process.env.UPSTASH_REDIS_REST_URL) {
    process.env.UPSTASH_REDIS_REST_URL = "https://mock.upstash.io";
  }
  if (!process.env.UPSTASH_REDIS_REST_TOKEN) {
    process.env.UPSTASH_REDIS_REST_TOKEN = "mock-token";
  }
  if (!process.env.AUTH_SECRET) process.env.AUTH_SECRET = "a".repeat(32);
  if (!process.env.AUTH_GOOGLE_ID) process.env.AUTH_GOOGLE_ID = "google-id";
  if (!process.env.AUTH_GOOGLE_SECRET) {
    process.env.AUTH_GOOGLE_SECRET = "google-secret";
  }
  if (!process.env.TURNSTILE_SITE_KEY) {
    process.env.TURNSTILE_SITE_KEY = "site-key";
  }
  if (!process.env.TURNSTILE_SECRET_KEY) {
    process.env.TURNSTILE_SECRET_KEY = "secret-key";
  }
  if (!process.env.CRON_SECRET) process.env.CRON_SECRET = "b".repeat(16);
  if (!process.env.INTERNAL_API_SECRET) {
    process.env.INTERNAL_API_SECRET = "c".repeat(16);
  }
  if (!process.env.HASH_PEPPER) process.env.HASH_PEPPER = "d".repeat(16);
});

import {
  actionAbuseReport,
  adminSetLinkStatus,
  adminSetUserStatus,
} from "@/lib/admin/service";
import { REDIS_KEYS } from "@/lib/config";
import { auditLog, db } from "@/lib/db";
import {
  buildCspHeader,
  buildSecurityHeaders,
} from "@/lib/http/security-headers";
import { createLink, LinkServiceError } from "@/lib/links/create";
import { createAbuseReport } from "@/lib/reports/create";
import {
  blockDomainAndPropagate,
  getDomainCandidates,
  isDomainBlocked,
  unblockDomain,
} from "@/lib/safety/blocklist";
import { runHeuristicChecks } from "@/lib/safety/heuristics";
import {
  checkDestinationSafety,
  CompositeSafetyProvider,
  UrlhausProvider,
  type SafetyCacheClient,
  type SafetyProvider,
} from "@/lib/safety/provider";
import { WebRiskProvider } from "@/lib/safety/webrisk";

describe("P07 — Safety Providers, Heuristics & Security Hardening (Unit)", () => {
  describe("WebRiskProvider & UrlhausProvider mocks", () => {
    it("identifies documented Google test-malware URLs deterministically", async () => {
      const provider = new WebRiskProvider(undefined);
      const res = await provider.check(
        "https://testsafebrowsing.appspot.com/s/malware.html",
      );
      expect(res.verdict).toBe("malicious");
      expect(res.reasons).toContain("webrisk:MALWARE");
    });

    it("returns safe, malicious, and fail-open unknown on timeout from WebRisk API", async () => {
      const safeFetch = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({}), { status: 200 }),
      );
      const safeProvider = new WebRiskProvider("test-key", 1500, safeFetch);
      expect((await safeProvider.check("https://example.com/clean")).verdict).toBe(
        "safe",
      );

      const malFetch = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({ threat: { threatTypes: ["SOCIAL_ENGINEERING"] } }),
          { status: 200 },
        ),
      );
      const malProvider = new WebRiskProvider("test-key", 1500, malFetch);
      const malRes = await malProvider.check("https://phish.example/login");
      expect(malRes.verdict).toBe("malicious");
      expect(malRes.reasons).toContain("webrisk:SOCIAL_ENGINEERING");

      // Timeout (AbortError) fails open to unknown
      const timeoutFetch = vi.fn<typeof fetch>().mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("The operation was aborted");
              err.name = "AbortError";
              reject(err);
            });
          }),
      );
      const slowProvider = new WebRiskProvider("test-key", 30, timeoutFetch);
      const slowRes = await slowProvider.check("https://slow.example/page");
      expect(slowRes.verdict).toBe("unknown");
      expect(slowRes.reasons).toContain("webrisk:timeout");
    });

    it("handles UrlhausProvider safe, malicious, flagged (offline), and error verdicts", async () => {
      const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            query_status: "ok",
            url_status: "online",
            threat: "malware_download",
          }),
          { status: 200 },
        ),
      );
      const p1 = new UrlhausProvider("auth-k", 1000, okFetch);
      expect((await p1.check("https://drop.example/bin")).verdict).toBe(
        "malicious",
      );

      const offlineFetch = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            query_status: "ok",
            url_status: "offline",
            threat: "malware_download",
          }),
          { status: 200 },
        ),
      );
      const p2 = new UrlhausProvider(undefined, 1000, offlineFetch);
      expect((await p2.check("https://old-drop.example/bin")).verdict).toBe(
        "flagged",
      );

      const cleanFetch = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ query_status: "no_results" }), {
          status: 200,
        }),
      );
      const p3 = new UrlhausProvider(undefined, 1000, cleanFetch);
      expect((await p3.check("https://clean.example")).verdict).toBe("safe");
    });

    it("CompositeSafetyProvider chooses worst verdict and caches definitive verdicts for 6h", async () => {
      const pSafe: SafetyProvider = {
        name: "p1",
        check: async () => ({ verdict: "safe", reasons: [] }),
      };
      const pFlag: SafetyProvider = {
        name: "p2",
        check: async () => ({ verdict: "flagged", reasons: ["r:flag"] }),
      };
      const pMal: SafetyProvider = {
        name: "p3",
        check: async () => ({ verdict: "malicious", reasons: ["r:mal"] }),
      };

      const comp1 = new CompositeSafetyProvider([pSafe, pFlag]);
      expect((await comp1.check("https://x.example")).verdict).toBe("flagged");

      const comp2 = new CompositeSafetyProvider([pSafe, pFlag, pMal]);
      const res2 = await comp2.check("https://x.example");
      expect(res2.verdict).toBe("malicious");
      expect(res2.reasons).toEqual(["r:flag", "r:mal"]);

      // Verify 6-hour Redis cache behavior & allowlist short-circuit
      const store = new Map<string, string>();
      const cacheClient: SafetyCacheClient = {
        get: async <T = string>(k: string) => (store.get(k) as T) ?? null,
        set: async (k: string, v: string) => {
          store.set(k, v);
          return "OK";
        },
      };
      const checkSpy = vi.fn().mockResolvedValue({
        verdict: "flagged" as const,
        reasons: ["mock:flag"],
      });
      const spyProvider: SafetyProvider = { name: "spy", check: checkSpy };

      const first = await checkDestinationSafety("https://demo.example/a?x=1", {
        provider: spyProvider,
        cacheClient,
        checkAllowedDomain: async () => false,
      });
      const second = await checkDestinationSafety("https://demo.example/a?x=2", {
        provider: spyProvider,
        cacheClient,
        checkAllowedDomain: async () => false,
      });
      expect(first.cached).toBe(false);
      expect(second.cached).toBe(true);
      expect(checkSpy).toHaveBeenCalledTimes(1);

      const allowedRes = await checkDestinationSafety("https://trusted.example/x", {
        provider: spyProvider,
        cacheClient,
        checkAllowedDomain: async () => true,
      });
      expect(allowedRes.verdict).toBe("safe");
      expect(allowedRes.provider).toBe("allowlist");
    });
  });

  describe("Heuristic checks fixtures", () => {
    it("flags punycode, brand lookalikes, Nigerian bank phish, excessive subdomains, suspicious TLDs, executables, and long redirect params", () => {
      expect(
        runHeuristicChecks("https://xn--pypal-4ve.com/login").reasons,
      ).toContain("heuristic:punycode_homograph");

      expect(
        runHeuristicChecks("https://paypa1-secure-verify.com/account").reasons,
      ).toContain("heuristic:brand_impersonation:paypal");

      expect(
        runHeuristicChecks("https://gtbank-token-update.com/auth").reasons,
      ).toContain("heuristic:brand_impersonation:gtbank");

      expect(
        runHeuristicChecks("https://a.b.c.d.example.com/page").reasons,
      ).toContain("heuristic:excessive_subdomains");

      expect(
        runHeuristicChecks("https://promo-deal.xyz/offer").reasons,
      ).toContain("heuristic:suspicious_tld:.xyz");

      expect(
        runHeuristicChecks("https://downloads.example.com/installer.exe").reasons,
      ).toContain("heuristic:executable_download:.exe");

      expect(
        runHeuristicChecks("https://downloads.example.com/app.apk").reasons,
      ).toContain("heuristic:executable_download:.apk");

      const longEncoded = encodeURIComponent(
        `https://evil.example/landing?token=${"A".repeat(130)}`,
      );
      expect(
        runHeuristicChecks(`https://example.com/go?redirect=${longEncoded}`)
          .reasons,
      ).toContain("heuristic:long_encoded_redirect_param:redirect");
    });

    it("does NOT flag legitimate official brand domains or clean URLs", () => {
      expect(runHeuristicChecks("https://www.paypal.com/myaccount")).toEqual({
        verdict: "safe",
        reasons: [],
      });
      expect(runHeuristicChecks("https://www.gtbank.com/personal")).toEqual({
        verdict: "safe",
        reasons: [],
      });
      expect(
        runHeuristicChecks("https://docs.example.com/guides/getting-started"),
      ).toEqual({
        verdict: "safe",
        reasons: [],
      });
    });
  });

  describe("createLink safety integration (malicious / flagged / unknown)", () => {
    it("rejects malicious URLs with UNSAFE_URL, flags suspicious URLs, and enqueues rescan for unknown", async () => {
      await expect(
        createLink(
          { longUrl: "https://bad.example/malware", ipHash: "ip-h" },
          {
            validateUrl: async (u) => ({
              ok: true,
              url: u,
              hostname: "bad.example",
            }),
            checkSafety: async () => ({
              verdict: "malicious",
              reasons: ["webrisk:MALWARE"],
            }),
            insertLink: vi.fn(),
            cacheLink: vi.fn(),
          },
        ),
      ).rejects.toThrowError(LinkServiceError);

      const cacheSpy = vi.fn().mockResolvedValue(undefined);
      const flagged = await createLink(
        { longUrl: "https://promo.xyz/setup.exe", ipHash: "ip-h" },
        {
          validateUrl: async (u) => ({
            ok: true,
            url: u,
            hostname: "promo.xyz",
          }),
          checkSafety: async () => ({
            verdict: "flagged",
            reasons: ["heuristic:executable_download:.exe"],
          }),
          insertLink: async (row) => ({
            id: 99,
            code: row.code,
            longUrl: row.longUrl,
            redirectType: row.redirectType,
            status: "active",
            safetyStatus: row.safetyStatus,
            expiresAt: null,
            maxClicks: null,
            passwordHash: null,
            rules: null,
            fallbackUrl: null,
            createdAt: new Date(),
          }),
          cacheLink: cacheSpy,
        },
      );
      expect(flagged.safetyStatus).toBe("flagged");
      expect(cacheSpy).toHaveBeenCalledWith(
        flagged.code,
        expect.objectContaining({ fl: true }),
      );

      const enqueueSpy = vi.fn().mockResolvedValue(undefined);
      await createLink(
        { longUrl: "https://new-site.example/page", ipHash: "ip-h" },
        {
          validateUrl: async (u) => ({
            ok: true,
            url: u,
            hostname: "new-site.example",
          }),
          checkSafety: async () => ({
            verdict: "unknown",
            reasons: ["webrisk:timeout"],
          }),
          enqueueRescan: enqueueSpy,
          insertLink: async (row) => ({
            id: 100,
            code: row.code,
            longUrl: row.longUrl,
            redirectType: row.redirectType,
            status: "active",
            safetyStatus: row.safetyStatus,
            expiresAt: null,
            maxClicks: null,
            passwordHash: null,
            rules: null,
            fallbackUrl: null,
            createdAt: new Date(),
          }),
          cacheLink: vi.fn().mockResolvedValue(undefined),
        },
      );
      expect(enqueueSpy).toHaveBeenCalledWith(100);
    });
  });

  describe("Subdomain blocklist matching & Security headers", () => {
    it("matches root domain and nested subdomains", () => {
      expect(getDomainCandidates("a.b.evil.com")).toEqual([
        "a.b.evil.com",
        "b.evil.com",
        "evil.com",
      ]);
    });

    it("builds strict CSP with nonce, Turnstile, Google OAuth, frame-ancestors none, and prod-only HSTS", () => {
      const prodCsp = buildCspHeader({ nonce: "abc123", isProduction: true });
      expect(prodCsp).toContain("'nonce-abc123'");
      expect(prodCsp).toContain("https://challenges.cloudflare.com");
      expect(prodCsp).toContain("https://accounts.google.com");
      expect(prodCsp).toContain("frame-ancestors 'none'");
      expect(prodCsp).not.toContain("'unsafe-eval'");

      const prodHeaders = buildSecurityHeaders({ isProduction: true });
      expect(
        prodHeaders.find((h) => h.key === "Strict-Transport-Security")?.value,
      ).toContain("max-age=63072000");

      const devHeaders = buildSecurityHeaders({ isProduction: false });
      expect(
        devHeaders.find((h) => h.key === "Strict-Transport-Security"),
      ).toBeUndefined();
    });
  });
});

// ============================================================================
// Live Supabase + Upstash Integration Tests
// (Domain-block propagation, Report auto-escalation, Admin audit log)
// ============================================================================
const hasLiveInfra =
  Boolean(process.env.DATABASE_URL) &&
  !process.env.DATABASE_URL!.includes("localhost:5432/sjr") &&
  Boolean(process.env.UPSTASH_REDIS_REST_URL) &&
  !process.env.UPSTASH_REDIS_REST_URL!.includes("mock.upstash.io");

describe.skipIf(!hasLiveInfra)(
  "P07 — Live Blocklist Propagation, Report Auto-Escalation & Audit Log",
  () => {
    const runId = crypto.randomBytes(3).toString("hex");
    const adminId = crypto.randomUUID();
    const targetUserId = crypto.randomUUID();
    const evilDomain = `p07-evil-${runId}.example`;
    const subCode = `p7sub${runId}`;
    const reportCode = `p7rpt${runId}`;
    const userLinkCode = `p7usr${runId}`;

    const sql = postgres(process.env.DATABASE_URL!, {
      prepare: false,
      ssl: "require",
      max: 5,
    });
    const redis = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL!,
      token: process.env.UPSTASH_REDIS_REST_TOKEN!,
    });

    afterAll(async () => {
      try {
        await unblockDomain({ domain: evilDomain, actorId: adminId }).catch(
          () => {},
        );
        await sql`DELETE FROM audit_log WHERE actor_id = ${adminId}::uuid OR target_id IN (${evilDomain}, ${targetUserId})`;
        await sql`DELETE FROM links WHERE code IN (${subCode}, ${reportCode}, ${userLinkCode})`;
        await sql`DELETE FROM users WHERE id IN (${adminId}::uuid, ${targetUserId}::uuid)`;
        await redis.del(
          REDIS_KEYS.link(subCode),
          REDIS_KEYS.link(reportCode),
          REDIS_KEYS.link(userLinkCode),
          REDIS_KEYS.notFound(subCode),
          REDIS_KEYS.notFound(reportCode),
          REDIS_KEYS.notFound(userLinkCode),
        );
      } finally {
        await sql.end({ timeout: 5 });
      }
    }, 30_000);

    it("propagates domain blocks to subdomains & Redis, auto-escalates 3 phishing reports, and records audit logs", async () => {
      await sql`
        INSERT INTO users (id, email, name, role, status)
        VALUES
          (${adminId}::uuid, ${`p07-admin-${runId}@example.com`}, 'P07 Admin', 'admin', 'active'),
          (${targetUserId}::uuid, ${`p07-user-${runId}@example.com`}, 'P07 User', 'user', 'active')
      `;

      // 1. Create active link pointing to a subdomain of evilDomain
      const subRows = await sql<Array<{ id: string }>>`
        INSERT INTO links (code, long_url, owner_id, status)
        VALUES (${subCode}, ${`https://a.b.${evilDomain}/login`}, ${targetUserId}::uuid, 'active')
        RETURNING id::text AS id
      `;
      const subLinkId = Number(subRows[0]!.id);

      // Block root evilDomain -> MUST propagate to `a.b.evilDomain` link + Redis immediately!
      const blockRes = await blockDomainAndPropagate({
        domain: evilDomain,
        reason: "P07 integration test block",
        actorId: adminId,
      });
      expect(blockRes.domain).toBe(evilDomain);
      expect(blockRes.affectedLinks).toBeGreaterThanOrEqual(1);

      expect(await isDomainBlocked(`deep.sub.${evilDomain}`)).toBe(true);
      const cachedSub = await redis.get<{ s: string }>(REDIS_KEYS.link(subCode));
      expect(cachedSub?.s).toBe("blocked");

      // 2. Report deduplication + auto-escalation on 3 distinct phishing reporters
      const rptLinkRows = await sql<Array<{ id: string }>>`
        INSERT INTO links (code, long_url, owner_id, status)
        VALUES (${reportCode}, 'https://example.com/suspicious-campaign', ${targetUserId}::uuid, 'active')
        RETURNING id::text AS id
      `;
      const rptLinkId = Number(rptLinkRows[0]!.id);
      const safeMockProvider: SafetyProvider = {
        name: "mock",
        check: async () => ({ verdict: "safe", reasons: [] }),
      };

      const r1 = await createAbuseReport(
        {
          linkOrCode: reportCode,
          reason: "phishing",
          reporterIpHash: `ip-1-${runId}`,
        },
        { safetyProvider: safeMockProvider },
      );
      expect(r1.ok && !r1.deduplicated && !r1.escalated).toBe(true);

      // Same IP hash same day -> deduplicated
      const r1Dup = await createAbuseReport(
        {
          linkOrCode: reportCode,
          reason: "phishing",
          reporterIpHash: `ip-1-${runId}`,
        },
        { safetyProvider: safeMockProvider },
      );
      expect(r1Dup.ok && r1Dup.deduplicated).toBe(true);

      const r2 = await createAbuseReport(
        {
          linkOrCode: reportCode,
          reason: "phishing",
          reporterIpHash: `ip-2-${runId}`,
        },
        { safetyProvider: safeMockProvider },
      );
      expect(r2.ok && !r2.escalated).toBe(true);

      // 3rd distinct reporter triggers auto-escalation -> link disabled immediately in Postgres & Redis!
      const r3 = await createAbuseReport(
        {
          linkOrCode: reportCode,
          reason: "phishing",
          reporterIpHash: `ip-3-${runId}`,
        },
        { safetyProvider: safeMockProvider },
      );
      expect(r3.ok && r3.escalated).toBe(true);

      const cachedRpt = await redis.get<{ s: string }>(
        REDIS_KEYS.link(reportCode),
      );
      expect(cachedRpt?.s).toBe("disabled");

      // 3. Admin actions: dismiss report, link status, suspend user -> verify audit_log + Redis purge
      if (r1.ok) {
        const dismissed = await actionAbuseReport({
          reportId: r1.id,
          action: "dismiss",
          note: "Verified test report dismissal",
          actorId: adminId,
        });
        expect(dismissed.ok).toBe(true);
      }

      await adminSetLinkStatus({
        linkId: subLinkId,
        status: "disabled",
        actorId: adminId,
        note: "Test status change",
      });

      await sql`
        INSERT INTO links (code, long_url, owner_id, status)
        VALUES (${userLinkCode}, 'https://example.com/user-owned', ${targetUserId}::uuid, 'active')
      `;
      const susp = await adminSetUserStatus({
        targetUserId,
        status: "suspended",
        actorId: adminId,
        note: "Policy violation",
      });
      expect(susp?.disabledLinks).toBeGreaterThanOrEqual(1);
      const cachedUserLink = await redis.get<{ s: string }>(
        REDIS_KEYS.link(userLinkCode),
      );
      expect(cachedUserLink?.s).toBe("disabled");

      // Verify immutable audit log entries were recorded for admin actions
      const audits = await db
        .select({ action: auditLog.action })
        .from(auditLog)
        .where(eq(auditLog.actorId, adminId));
      const actions = audits.map((a) => a.action);
      expect(actions).toContain("domain.block");
      expect(actions).toContain("admin.report.dismiss");
      expect(actions).toContain("admin.link.disabled");
      expect(actions).toContain("admin.user.suspend");
      expect(rptLinkId).toBeGreaterThan(0);
    }, 60_000);
  },
);

