import crypto from "node:crypto";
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
  aggregateClickBatch,
  commitClickBatchToPostgres,
  compareStreamIds,
  flushClicksPipeline,
  normalizeStreamClickEntry,
  type FlushRedisClient,
  type RawClickStreamEntry,
} from "@/lib/analytics/flush";
import { getPartitionRetentionCutoff } from "@/lib/analytics/maintenance";
import {
  buildZeroFilledSeries,
  computePercentChange,
  escapeCsvField,
  getLinkStats,
  resolveStatsWindow,
  sanitizeTimeZone,
} from "@/lib/analytics/query";
import {
  normalizeCountryCode,
  normalizeGeoValue,
  normalizeReferrerHost,
  parseClickUserAgent,
} from "@/lib/analytics/ua";
import {
  BrevoEmailProvider,
  parseSenderAddress,
} from "@/lib/notifications/email";

describe("P06 — Analytics Unit Tests", () => {
  describe("UA, Referrer, and Geo normalization", () => {
    it("parses desktop, mobile, tablet, bot, and empty UAs cleanly", () => {
      const chromeDesktop = parseClickUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        false,
      );
      expect(chromeDesktop.device).toBe("desktop");
      expect(chromeDesktop.browser).toContain("Chrome");
      expect(chromeDesktop.os).toContain("Windows");

      const iphone = parseClickUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
        false,
      );
      expect(iphone.device).toBe("mobile");
      expect(iphone.os).toBe("iOS");

      const bot = parseClickUserAgent("Googlebot/2.1", true);
      expect(bot).toEqual({ device: "bot", os: "Unknown", browser: "Bot" });

      const empty = parseClickUserAgent("", false);
      expect(empty).toEqual({
        device: "other",
        os: "Unknown",
        browser: "Unknown",
      });
    });

    it("normalizes referrers and missing geo values", () => {
      expect(normalizeReferrerHost("")).toBe("direct");
      expect(normalizeReferrerHost("   ")).toBe("direct");
      expect(normalizeReferrerHost("https://www.Twitter.com/post/123")).toBe(
        "twitter.com",
      );
      expect(normalizeReferrerHost("news.ycombinator.com")).toBe(
        "news.ycombinator.com",
      );
      expect(normalizeGeoValue("")).toBe("Unknown");
      expect(normalizeGeoValue("  Lagos  ")).toBe("Lagos");
      expect(normalizeCountryCode("ng")).toBe("NG");
      expect(normalizeCountryCode("")).toBeNull();
    });
  });

  describe("aggregateClickBatch rollup correctness against a known fixture", () => {
    it("rolls up human clicks, unique visitors, bot clicks, and excludes bots from dimension rollups", () => {
      const rawEntries: RawClickStreamEntry[] = [
        {
          id: "1733140000000-0",
          fields: {
            link_id: "42",
            ts: "2026-12-01T10:00:00.000Z",
            country: "US",
            region: "California",
            city: "San Francisco",
            ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36",
            referrer_host: "github.com",
            visitor_hash: "vis-1",
            is_bot: "0",
            utm_source: "",
            utm_medium: "",
            utm_campaign: "",
          },
        },
        {
          id: "1733140000001-0",
          fields: {
            link_id: "42",
            ts: "2026-12-01T11:00:00.000Z",
            country: "US",
            region: "California",
            city: "San Francisco",
            ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36",
            referrer_host: "",
            visitor_hash: "vis-1", // same visitor -> 1 unique
            is_bot: "0",
            utm_source: "",
            utm_medium: "qr",
            utm_campaign: "",
          },
        },
        {
          id: "1733140000002-0",
          fields: {
            link_id: "42",
            ts: "2026-12-01T12:00:00.000Z",
            country: "",
            region: "",
            city: "",
            ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148 Safari/604.1",
            referrer_host: "github.com",
            visitor_hash: "vis-2", // second unique visitor
            is_bot: "0",
            utm_source: "",
            utm_medium: "",
            utm_campaign: "",
          },
        },
        {
          id: "1733140000003-0",
          fields: {
            link_id: "42",
            ts: "2026-12-01T13:00:00.000Z",
            country: "DE",
            region: "Berlin",
            city: "Berlin",
            ua: "Googlebot/2.1",
            referrer_host: "google.com",
            visitor_hash: "bot-1",
            is_bot: "1",
            utm_source: "",
            utm_medium: "",
            utm_campaign: "",
          },
        },
      ];

      const normalized = rawEntries
        .map(normalizeStreamClickEntry)
        .filter((x): x is NonNullable<typeof x> => x !== null);
      const agg = aggregateClickBatch(normalized);

      expect(agg.daily).toHaveLength(1);
      expect(agg.daily[0]).toMatchObject({
        linkId: 42,
        day: "2026-12-01",
        clicks: 3,
        botClicks: 1,
      });
      expect(agg.daily[0]!.visitorHashes.sort()).toEqual(["vis-1", "vis-2"]);

      // Bot country DE must NOT appear in link_stats_dim_daily
      const countryDims = agg.dims.filter((d) => d.dim === "country");
      expect(countryDims).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ value: "US", clicks: 2 }),
          expect.objectContaining({ value: "Unknown", clicks: 1 }),
        ]),
      );
      expect(countryDims.find((d) => d.value === "DE")).toBeUndefined();

      // Referrers include github.com (2) and direct (1)
      const refDims = agg.dims.filter((d) => d.dim === "referrer");
      expect(refDims).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ value: "github.com", clicks: 2 }),
          expect.objectContaining({ value: "direct", clicks: 1 }),
        ]),
      );

      expect(agg.linkTotals).toEqual([
        {
          linkId: 42,
          clicks: 3,
          lastClickAt: new Date("2026-12-01T13:00:00.000Z"),
        },
      ]);
    });
  });

  describe("Concurrent flush protection (Redis lock)", () => {
    it("skips immediately when clicks:flush:lock is already held", async () => {
      const mockRedis: FlushRedisClient = {
        get: vi.fn().mockResolvedValue("other-worker-token"),
        set: vi.fn().mockResolvedValue(null), // NX fails -> lock held
        del: vi.fn().mockResolvedValue(0),
        xlen: vi.fn().mockResolvedValue(125),
        xrange: vi.fn().mockResolvedValue({}),
        xdel: vi.fn().mockResolvedValue(0),
      };

      const metrics = await flushClicksPipeline({
        redisClient: mockRedis,
        streamKey: "test:locked:clicks",
      });

      expect(metrics.skippedDueToLock).toBe(true);
      expect(metrics.processed).toBe(0);
      expect(metrics.lag).toBe(125);
      expect(mockRedis.xrange).not.toHaveBeenCalled();
    });
  });

  describe("Stats ranges, time zones, zero-filling, CSV escaping, and partition cutoff", () => {
    it("resolves hourly granularity for <= 7d and daily for > 7d, with timezone validation", () => {
      const now = new Date("2026-12-02T12:00:00.000Z");

      const w24h = resolveStatsWindow({ range: "24h", tz: "America/New_York" }, now);
      expect(w24h.granularity).toBe("hour");
      expect(w24h.tz).toBe("America/New_York");

      const w7d = resolveStatsWindow({ range: "7d", tz: "Asia/Tokyo" }, now);
      expect(w7d.granularity).toBe("hour");
      expect(w7d.tz).toBe("Asia/Tokyo");

      const w30d = resolveStatsWindow({ range: "30d", tz: "Invalid/Zone" }, now);
      expect(w30d.granularity).toBe("day");
      expect(w30d.tz).toBe("UTC");

      expect(sanitizeTimeZone("Europe/London")).toBe("Europe/London");
      expect(sanitizeTimeZone("Not/A/TZ")).toBe("UTC");
      expect(computePercentChange(150, 100)).toBe(50);
      expect(computePercentChange(50, 100)).toBe(-50);
      expect(computePercentChange(10, 0)).toBe(100);
      expect(computePercentChange(0, 0)).toBeNull();
    });

    it("fills missing hourly and daily buckets with zeros", () => {
      const start = new Date("2026-12-01T00:00:00.000Z");
      const end = new Date("2026-12-01T03:00:00.000Z");
      const measured = new Map([
        [
          "2026-12-01T01:00",
          { clicks: 7, uniqueVisitors: 5, botClicks: 1 },
        ],
      ]);
      const series = buildZeroFilledSeries(start, end, "UTC", "hour", measured);
      expect(series).toHaveLength(4);
      expect(series.map((s) => s.clicks)).toEqual([0, 7, 0, 0]);
    });

    it("compares Redis stream IDs monotonically and escapes CSV safely", () => {
      expect(compareStreamIds("1733140000000-0", "1733140000000-1")).toBe(-1);
      expect(compareStreamIds("1733140000001-0", "1733140000000-99")).toBe(1);
      expect(compareStreamIds("1733140000000-5", "1733140000000-5")).toBe(0);

      expect(escapeCsvField("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
      expect(escapeCsvField('hello, "world"')).toBe('"hello, ""world"""');
    });

    it("computes the 24-month raw partition retention cutoff accurately", () => {
      const cutoff = getPartitionRetentionCutoff(
        new Date("2026-12-02T00:00:00.000Z"),
        24,
      );
      expect(cutoff.label).toBe("2024_12");
    });

    it("sends transactional emails via Brevo REST API v3", async () => {
      expect(
        parseSenderAddress("SJr Short <notifications@sjrshort.com>"),
      ).toEqual({
        name: "SJr Short",
        email: "notifications@sjrshort.com",
      });
      expect(parseSenderAddress("alerts@sjrshort.com")).toEqual({
        email: "alerts@sjrshort.com",
      });

      const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ messageId: "<brevo-msg-123>" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const provider = new BrevoEmailProvider(
        "xkeysib-test-key",
        "SJr Short <notifications@sjrshort.com>",
        mockFetch,
      );

      const result = await provider.send({
        to: "user@example.com",
        subject: "Milestone reached",
        html: "<p>Congrats</p>",
        text: "Congrats",
      });

      expect(result).toEqual({
        sent: true,
        provider: "brevo",
        id: "<brevo-msg-123>",
      });
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, init] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.brevo.com/v3/smtp/email");
      expect(init?.method).toBe("POST");
      expect((init?.headers as Record<string, string>)["api-key"]).toBe(
        "xkeysib-test-key",
      );
      expect(JSON.parse(String(init?.body))).toEqual({
        sender: { name: "SJr Short", email: "notifications@sjrshort.com" },
        to: [{ email: "user@example.com" }],
        subject: "Milestone reached",
        htmlContent: "<p>Congrats</p>",
        textContent: "Congrats",
      });
    });
  });
});

// ============================================================================
// Live Supabase PostgreSQL Integration Tests
// (Idempotency, Partition Boundary Inserts, Rollup Accuracy & User A vs B Auth)
// ============================================================================
const hasLiveDb =
  Boolean(process.env.DATABASE_URL) &&
  !process.env.DATABASE_URL!.includes("localhost:5432/sjr");

describe.skipIf(!hasLiveDb)("P06 — Live Postgres Flush & Stats Integration", () => {
  const runId = crypto.randomBytes(4).toString("hex");
  const userAId = crypto.randomUUID();
  const userBId = crypto.randomUUID();
  const streamKey = `test:clicks:${runId}`;
  const linkCode = `p06t${runId}`;
  let linkId = 0;

  const sql = postgres(process.env.DATABASE_URL!, {
    prepare: false,
    ssl: "require",
    max: 5,
  });

  const noopRedis: FlushRedisClient = {
    get: async () => null,
    set: async () => "OK",
    del: async () => 1,
    xlen: async () => 0,
    xrange: async () => ({}),
    xdel: async () => 0,
  };

  afterAll(async () => {
    try {
      await sql`DELETE FROM analytics_flush_checkpoints WHERE stream_key = ${streamKey}`;
      await sql`DELETE FROM users WHERE id IN (${userAId}::uuid, ${userBId}::uuid)`;
    } finally {
      await sql.end({ timeout: 5 });
    }
  }, 30_000);

  it("is idempotent on duplicate batches, handles month partition boundaries, and enforces User A vs User B isolation", async () => {
    // 1. Seed User A, User B, and User A's link
    await sql`
      INSERT INTO users (id, email, name, role, status)
      VALUES
        (${userAId}::uuid, ${`p06-a-${runId}@example.com`}, 'P06 A', 'user', 'active'),
        (${userBId}::uuid, ${`p06-b-${runId}@example.com`}, 'P06 B', 'user', 'active')
    `;

    const insertedLink = await sql<Array<{ id: string }>>`
      INSERT INTO links (code, long_url, owner_id, title, status)
      VALUES (${linkCode}, 'https://example.com/p06-test', ${userAId}::uuid, 'P06 Test Link', 'active')
      RETURNING id::text AS id
    `;
    linkId = Number(insertedLink[0]!.id);

    // 2. Batch spanning a month partition boundary (2026-12-31 23:55 UTC & 2027-01-01 00:05 UTC)
    const batch: RawClickStreamEntry[] = [
      {
        id: "1798761300000-0",
        fields: {
          link_id: String(linkId),
          ts: "2026-12-31T23:55:00.000Z",
          country: "US",
          region: "New York",
          city: "New York",
          ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36",
          referrer_host: "twitter.com",
          visitor_hash: "boundary-v1",
          is_bot: "0",
          utm_source: "",
          utm_medium: "",
          utm_campaign: "",
        },
      },
      {
        id: "1798761900000-0",
        fields: {
          link_id: String(linkId),
          ts: "2027-01-01T00:05:00.000Z",
          country: "GB",
          region: "England",
          city: "London",
          ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148 Safari/604.1",
          referrer_host: "",
          visitor_hash: "boundary-v2",
          is_bot: "0",
          utm_source: "",
          utm_medium: "qr",
          utm_campaign: "",
        },
      },
      {
        id: "1798761900001-0",
        fields: {
          link_id: String(linkId),
          ts: "2027-01-01T00:06:00.000Z",
          country: "DE",
          region: "Berlin",
          city: "Berlin",
          ua: "Googlebot/2.1",
          referrer_host: "google.com",
          visitor_hash: "boundary-bot",
          is_bot: "1",
          utm_source: "",
          utm_medium: "",
          utm_campaign: "",
        },
      },
    ];

    // First commit
    const first = await commitClickBatchToPostgres({
      entries: batch,
      streamKey,
      sqlClient: sql,
      redisClient: noopRedis,
    });
    expect(first.insertedEvents).toBe(3);
    expect(first.skippedDuplicates).toBe(0);

    // Second commit on the EXACT same batch (crash-recovery idempotency!)
    const second = await commitClickBatchToPostgres({
      entries: batch,
      streamKey,
      sqlClient: sql,
      redisClient: noopRedis,
    });
    expect(second.insertedEvents).toBe(0);
    expect(second.skippedDuplicates).toBe(3);

    // Verify Postgres state was NOT double-counted
    const linkCheck = await sql<Array<{ click_count: string }>>`
      SELECT click_count::text AS click_count FROM links WHERE id = ${linkId}
    `;
    expect(Number(linkCheck[0]!.click_count)).toBe(2); // 2 human clicks (bot excluded)

    const eventsCount = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM click_events WHERE link_id = ${linkId}
    `;
    expect(Number(eventsCount[0]!.count)).toBe(3);

    // Verify Stats API query with custom range, TZ, QR split, and bots toggle
    const statsA = await getLinkStats(
      userAId,
      linkId,
      {
        range: "custom",
        from: "2026-12-31T00:00:00.000Z",
        to: "2027-01-01T23:59:59.000Z",
        tz: "America/New_York",
        includeBots: "0",
      },
      { sqlClient: sql, skipCache: true },
    );
    expect(statsA).not.toBeNull();
    expect(statsA!.totals).toEqual({
      clicks: 2,
      uniqueVisitors: 2,
      botClicks: 1,
    });
    expect(statsA!.sourceSplit).toEqual({
      qrClicks: 1,
      linkClicks: 1,
      qrPct: 50,
      linkPct: 50,
    });

    // Authorization check: User B MUST NOT read User A's stats
    const statsB = await getLinkStats(
      userBId,
      linkId,
      { range: "7d" },
      { sqlClient: sql, skipCache: true },
    );
    expect(statsB).toBeNull();
  }, 90_000);
});

