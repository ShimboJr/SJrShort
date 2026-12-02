import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.SKIP_ENV_VALIDATION = "1";
});

import {
  recordClickEvent,
  type AnalyticsRedisClient,
} from "@/lib/analytics/parse";
import { CACHE_TTLS, REDIS_KEYS } from "@/lib/config";
import { createLink, type InsertedLinkRow } from "@/lib/links/create";
import {
  IsolateLruCache,
  toCachedLinkEntry,
} from "@/lib/redirect/cache";
import { handleRedirectRequest } from "@/lib/redirect/handler";
import { createEdgeResolver } from "@/lib/redirect/resolver";
import type { CachedLinkEntry } from "@/lib/redirect/types";

interface StreamRecord {
  id: string;
  fields: Record<string, string>;
}

/**
 * Lightweight in-memory Redis harness supporting GET/SET/DEL/INCR/XADD for
 * deterministic end-to-end redirect integration tests.
 */
function createMemoryRedis() {
  const kv = new Map<string, unknown>();
  const streams = new Map<string, StreamRecord[]>();

  return {
    kv,
    streams,
    async get<T = unknown>(key: string): Promise<T | null> {
      return (kv.has(key) ? (kv.get(key) as T) : null);
    },
    async set(
      key: string,
      value: unknown,
      opts?: { nx?: boolean; ex?: number },
    ): Promise<string | null> {
      if (opts?.nx && kv.has(key)) return null;
      kv.set(key, value);
      return "OK";
    },
    async del(key: string): Promise<number> {
      return kv.delete(key) ? 1 : 0;
    },
    async incr(key: string): Promise<number> {
      const next = Number(kv.get(key) ?? 0) + 1;
      kv.set(key, next);
      return next;
    },
    async xadd(
      key: string,
      _id: "*",
      entries: Record<string, string>,
    ): Promise<string> {
      const list = streams.get(key) ?? [];
      const streamId = `${Date.now()}-${list.length}`;
      list.push({ id: streamId, fields: entries });
      streams.set(key, list);
      return streamId;
    },
  };
}

describe("Shorten & Redirect Engine integration flows", () => {
  it("create -> redirect hit -> second request served from LRU without DB query", async () => {
    const memRedis = createMemoryRedis();
    const lru = new IsolateLruCache<CachedLinkEntry>(100, CACHE_TTLS.isolateLruMs);
    const dbStore = new Map<string, InsertedLinkRow>();
    const originFetch = vi.fn();

    const created = await createLink(
      { longUrl: "https://example.com/product", ipHash: "ip-hash-1" },
      {
        baseUrl: "https://sjr.test",
        validateUrl: async (url) => ({
          ok: true,
          url,
          hostname: "example.com",
        }),
        generateShortCode: () => "AbC1234",
        insertLink: async (row) => {
          const inserted: InsertedLinkRow = {
            id: 101,
            code: row.code,
            longUrl: row.longUrl,
            redirectType: row.redirectType,
            status: "active",
            expiresAt: null,
            maxClicks: null,
            passwordHash: null,
            rules: null,
            fallbackUrl: null,
            createdAt: new Date("2026-12-01T00:00:00.000Z"),
          };
          dbStore.set(row.code, inserted);
          return inserted;
        },
        cacheLink: async (code, entry) => {
          await memRedis.set(REDIS_KEYS.link(code), entry);
        },
      },
    );

    const resolver = createEdgeResolver({
      lru,
      redisClient: memRedis,
      fetchImpl: originFetch as unknown as typeof fetch,
      origin: "https://sjr.test",
      internalSecret: "test-secret",
    });

    const pendingTasks: Array<Promise<void>> = [];
    const req1 = new Request(
      `https://sjr.test/${created.code}?utm_source=newsletter&utm_medium=email&utm_campaign=launch`,
      {
        headers: {
          "x-forwarded-for": "203.0.113.55",
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0",
          referer: "https://news.ycombinator.com/item?id=1",
          "x-vercel-ip-country": "US",
          "x-vercel-ip-country-region": "CA",
          "x-vercel-ip-city": "San%20Francisco",
        },
      },
    );

    const res1 = await handleRedirectRequest(req1, created.code, {
      method: "GET",
      resolver,
      counterRedis: memRedis,
      scheduleAfter: (task) => {
        pendingTasks.push(Promise.resolve(task()));
      },
      recordClick: (entry, req) =>
        recordClickEvent(entry, req, {
          redisClient: memRedis as unknown as AnalyticsRedisClient,
        }),
    });

    expect(res1.status).toBe(302);
    expect(res1.headers.get("location")).toBe("https://example.com/product");
    expect(res1.headers.get("cache-control")).toBe("no-store");
    expect(res1.headers.get("x-robots-tag")).toBe("noindex");
    expect(originFetch).not.toHaveBeenCalled();

    await Promise.all(pendingTasks);

    // Click event recorded in Redis stream without raw IP
    const clicks = memRedis.streams.get(REDIS_KEYS.clicksStream) ?? [];
    expect(clicks).toHaveLength(1);
    expect(clicks[0].fields).toMatchObject({
      link_id: "101",
      country: "US",
      region: "CA",
      city: "San Francisco",
      referrer_host: "news.ycombinator.com",
      is_bot: "0",
      utm_source: "newsletter",
      utm_medium: "email",
      utm_campaign: "launch",
    });
    expect(clicks[0].fields.visitor_hash).toMatch(/^[a-f0-9]{16}$/);
    expect(JSON.stringify(clicks[0].fields)).not.toContain("203.0.113.55");

    // Second request served straight from isolate LRU (no Redis or origin hit)
    const outcome2 = await resolver.resolveWithMeta!(created.code);
    expect(outcome2.source).toBe("lru");
    expect(originFetch).not.toHaveBeenCalled();
  });

  it("delete Redis key -> miss path hits origin resolver and repopulates Redis", async () => {
    const memRedis = createMemoryRedis();
    const lru = new IsolateLruCache<CachedLinkEntry>(100, CACHE_TTLS.isolateLruMs);
    const dbRow: InsertedLinkRow = {
      id: 202,
      code: "MiSs123",
      longUrl: "https://example.org/repopulated",
      redirectType: 301,
      status: "active",
      expiresAt: null,
      maxClicks: null,
      passwordHash: null,
      rules: null,
      fallbackUrl: null,
      createdAt: new Date(),
    };

    const originFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { code: string };
      if (body.code === dbRow.code) {
        const entry = toCachedLinkEntry(dbRow);
        await memRedis.set(REDIS_KEYS.link(body.code), entry);
        return new Response(JSON.stringify({ entry }), { status: 200 });
      }
      await memRedis.set(REDIS_KEYS.notFound(body.code), "1");
      return new Response(JSON.stringify({ entry: null }), { status: 200 });
    });

    const resolver = createEdgeResolver({
      lru,
      redisClient: memRedis,
      fetchImpl: originFetch as unknown as typeof fetch,
      origin: "https://sjr.test",
      internalSecret: "secret-123",
    });

    // Miss on both LRU & Redis -> calls origin -> repopulates Redis & LRU
    const first = await resolver.resolveWithMeta!(dbRow.code);
    expect(first.source).toBe("origin");
    expect(first.entry?.u).toBe("https://example.org/repopulated");
    expect(originFetch).toHaveBeenCalledTimes(1);
    expect(memRedis.kv.has(REDIS_KEYS.link(dbRow.code))).toBe(true);

    // Clear LRU only -> next resolve hits Redis, NOT origin
    lru.clear();
    const second = await resolver.resolveWithMeta!(dbRow.code);
    expect(second.source).toBe("redis");
    expect(originFetch).toHaveBeenCalledTimes(1);
  });

  it("unknown code -> 404 and populates l404 negative cache for subsequent lookups", async () => {
    const memRedis = createMemoryRedis();
    const lru = new IsolateLruCache<CachedLinkEntry>(100, CACHE_TTLS.isolateLruMs);
    const originFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const { code } = JSON.parse(String(init?.body)) as { code: string };
      await memRedis.set(REDIS_KEYS.notFound(code), "1");
      return new Response(JSON.stringify({ entry: null }), { status: 200 });
    });

    const resolver = createEdgeResolver({
      lru,
      redisClient: memRedis,
      fetchImpl: originFetch as unknown as typeof fetch,
      origin: "https://sjr.test",
      internalSecret: "secret",
    });

    const res1 = await handleRedirectRequest(
      new Request("https://sjr.test/NoSuch1"),
      "NoSuch1",
      { method: "GET", resolver, counterRedis: memRedis },
    );
    expect(res1.status).toBe(404);
    expect(originFetch).toHaveBeenCalledTimes(1);

    // Second request short-circuits on Redis l404 negative cache
    const outcome2 = await resolver.resolveWithMeta!("NoSuch1");
    expect(outcome2).toEqual({ entry: null, source: "negative-cache" });
    expect(originFetch).toHaveBeenCalledTimes(1);

    // Invalid regex code rejects immediately without touching Redis or origin
    const badRes = await handleRedirectRequest(
      new Request("https://sjr.test/ab"),
      "ab",
      { method: "GET", resolver, counterRedis: memRedis },
    );
    expect(badRes.status).toBe(404);
    expect(originFetch).toHaveBeenCalledTimes(1);
  });

  it("routes disabled, blocked, expired, fallback, max_clicks, and password links correctly", async () => {
    const memRedis = createMemoryRedis();
    const now = 1_700_000_000_000;

    const entries: Record<string, CachedLinkEntry> = {
      dis0001: {
        id: 1,
        u: "https://example.com",
        t: 302,
        s: "disabled",
        e: null,
        m: null,
        p: false,
        r: null,
      },
      blk0001: {
        id: 2,
        u: "https://example.com",
        t: 302,
        s: "blocked",
        e: null,
        m: null,
        p: false,
        r: null,
      },
      exp0001: {
        id: 3,
        u: "https://example.com",
        t: 302,
        s: "active",
        e: now - 1000,
        m: null,
        p: false,
        r: null,
      },
      exp0002: {
        id: 4,
        u: "https://example.com",
        t: 302,
        s: "expired",
        e: null,
        m: null,
        p: false,
        r: null,
        f: "https://fallback.example.com/offer-ended",
      },
      pwd0001: {
        id: 5,
        u: "https://example.com/secret",
        t: 302,
        s: "active",
        e: null,
        m: null,
        p: true,
        r: null,
      },
      cap0001: {
        id: 6,
        u: "https://example.com/limited",
        t: 302,
        s: "active",
        e: null,
        m: 2,
        p: false,
        r: null,
      },
    };

    const resolver = {
      resolve: async (code: string) => entries[code] ?? null,
    };

    const dis = await handleRedirectRequest(
      new Request("https://sjr.test/dis0001"),
      "dis0001",
      { method: "GET", resolver, counterRedis: memRedis, now },
    );
    expect(dis.status).toBe(302);
    expect(dis.headers.get("location")).toBe("/disabled");

    const blk = await handleRedirectRequest(
      new Request("https://sjr.test/blk0001"),
      "blk0001",
      { method: "GET", resolver, counterRedis: memRedis, now },
    );
    expect(blk.status).toBe(302);
    expect(blk.headers.get("location")).toBe("/blocked/blk0001");

    const exp = await handleRedirectRequest(
      new Request("https://sjr.test/exp0001"),
      "exp0001",
      { method: "GET", resolver, counterRedis: memRedis, now },
    );
    expect(exp.status).toBe(302);
    expect(exp.headers.get("location")).toBe("/expired");

    const expFallback = await handleRedirectRequest(
      new Request("https://sjr.test/exp0002"),
      "exp0002",
      { method: "GET", resolver, counterRedis: memRedis, now },
    );
    expect(expFallback.status).toBe(302);
    expect(expFallback.headers.get("location")).toBe(
      "https://fallback.example.com/offer-ended",
    );

    const pwd = await handleRedirectRequest(
      new Request("https://sjr.test/pwd0001"),
      "pwd0001",
      { method: "GET", resolver, counterRedis: memRedis, now },
    );
    expect(pwd.status).toBe(302);
    expect(pwd.headers.get("location")).toBe("/unlock/pwd0001");

    // max_clicks = 2: first 2 GETs redirect, 3rd expires
    const cap1 = await handleRedirectRequest(
      new Request("https://sjr.test/cap0001"),
      "cap0001",
      {
        method: "GET",
        resolver,
        counterRedis: memRedis,
        now,
        recordClick: async () => {},
      },
    );
    const cap2 = await handleRedirectRequest(
      new Request("https://sjr.test/cap0001"),
      "cap0001",
      {
        method: "GET",
        resolver,
        counterRedis: memRedis,
        now,
        recordClick: async () => {},
      },
    );
    const cap3 = await handleRedirectRequest(
      new Request("https://sjr.test/cap0001"),
      "cap0001",
      {
        method: "GET",
        resolver,
        counterRedis: memRedis,
        now,
        recordClick: async () => {},
      },
    );

    expect(cap1.headers.get("location")).toBe("https://example.com/limited");
    expect(cap2.headers.get("location")).toBe("https://example.com/limited");
    expect(cap3.headers.get("location")).toBe("/expired");
  });

  it("does not count HEAD requests as clicks or increment max_clicks, and swallows analytics errors", async () => {
    const memRedis = createMemoryRedis();
    const recordClickSpy = vi.fn(async () => {});
    const entry: CachedLinkEntry = {
      id: 77,
      u: "https://example.com/head-test",
      t: 302,
      s: "active",
      e: null,
      m: 1,
      p: false,
      r: null,
    };
    const resolver = { resolve: async () => entry };

    // HEAD should redirect without counting clicks or incrementing cc:{id}
    const headRes = await handleRedirectRequest(
      new Request("https://sjr.test/HeAd123", { method: "HEAD" }),
      "HeAd123",
      {
        method: "HEAD",
        resolver,
        counterRedis: memRedis,
        recordClick: recordClickSpy,
      },
    );
    expect(headRes.status).toBe(302);
    expect(headRes.headers.get("location")).toBe("https://example.com/head-test");
    expect(recordClickSpy).not.toHaveBeenCalled();
    expect(memRedis.kv.has(REDIS_KEYS.clickCounter(77))).toBe(false);

    // Analytics failure on GET must never break the redirect
    const scheduled: Array<Promise<void>> = [];
    const getRes = await handleRedirectRequest(
      new Request("https://sjr.test/HeAd123"),
      "HeAd123",
      {
        method: "GET",
        resolver,
        counterRedis: memRedis,
        scheduleAfter: (task) => {
          scheduled.push(Promise.resolve(task()));
        },
        recordClick: async () => {
          throw new Error("Redis stream unavailable");
        },
      },
    );
    expect(getRes.status).toBe(302);
    expect(getRes.headers.get("location")).toBe("https://example.com/head-test");
    await expect(Promise.all(scheduled)).resolves.toBeDefined();
  });
});

