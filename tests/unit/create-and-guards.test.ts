import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.SKIP_ENV_VALIDATION = "1";
});

import { getDailySalt } from "@/lib/analytics/parse";
import { sha256Hex } from "@/lib/http/crypto";
import {
  createLink,
  LinkServiceError,
  type InsertLinkRowInput,
} from "@/lib/links/create";
import { checkCreateRateLimit } from "@/lib/ratelimit";
import { isDomainBlocked } from "@/lib/safety/blocklist";
import {
  TURNSTILE_DEV_BYPASS_TOKEN,
  verifyTurnstileToken,
} from "@/lib/safety/turnstile";

describe("createLink() collision retry, manage_token, and alias rules", () => {
  it("retries up to 5 times on code collision and writes through to Redis", async () => {
    const candidateCodes = ["dup0001", "dup0002", "dup0003", "win0004"];
    let codeIndex = 0;
    const insertedRows: InsertLinkRowInput[] = [];
    const cached: Array<{ code: string; url: string }> = [];

    const result = await createLink(
      {
        longUrl: "https://example.com/launch",
        ipHash: "hashed-ip",
      },
      {
        baseUrl: "https://sjr.test",
        validateUrl: async (url) => ({
          ok: true,
          url,
          hostname: "example.com",
        }),
        generateShortCode: () => candidateCodes[codeIndex++] ?? "fallback",
        insertLink: async (row) => {
          insertedRows.push(row);
          if (row.code.startsWith("dup")) {
            return null; // Simulate ON CONFLICT DO NOTHING
          }
          return {
            id: 42,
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
        },
        cacheLink: async (code, entry) => {
          cached.push({ code, url: entry.u });
        },
      },
    );

    expect(insertedRows).toHaveLength(4);
    expect(result.code).toBe("win0004");
    expect(result.shortUrl).toBe("https://sjr.test/win0004");
    expect(result.manageToken).toBeDefined();
    expect(result.manageToken!.length).toBeGreaterThanOrEqual(40);

    // Only SHA-256 hash of manageToken is stored, never the plaintext token.
    const expectedHash = await sha256Hex(result.manageToken!);
    expect(insertedRows[3].manageTokenHash).toBe(expectedHash);
    expect(insertedRows[3].manageTokenHash).not.toBe(result.manageToken);
    expect(cached).toEqual([{ code: "win0004", url: "https://example.com/launch" }]);
  });

  it("throws CODE_GENERATION_FAILED (500) after 5 consecutive collisions", async () => {
    const insertSpy = vi.fn(async () => null);

    await expect(
      createLink(
        { longUrl: "https://example.com/collide", ipHash: "hashed-ip" },
        {
          baseUrl: "https://sjr.test",
          validateUrl: async (url) => ({
            ok: true,
            url,
            hostname: "example.com",
          }),
          generateShortCode: () => "same123",
          insertLink: insertSpy,
          cacheLink: async () => {},
        },
      ),
    ).rejects.toMatchObject({
      name: "LinkServiceError",
      code: "CODE_GENERATION_FAILED",
      httpStatus: 500,
    });

    expect(insertSpy).toHaveBeenCalledTimes(5);
  });

  it("enforces auth, regex, reserved list, and conflict handling for custom aliases", async () => {
    const baseDeps = {
      baseUrl: "https://sjr.test",
      validateUrl: async (url: string) => ({
        ok: true as const,
        url,
        hostname: "example.com",
      }),
      insertLink: async () => null,
      cacheLink: async () => {},
    };

    // Anonymous cannot use custom alias
    await expect(
      createLink(
        { longUrl: "https://example.com", alias: "my-link", ipHash: "h" },
        baseDeps,
      ),
    ).rejects.toMatchObject({ code: "ALIAS_REQUIRES_AUTH", httpStatus: 403 });

    // Invalid alias format
    await expect(
      createLink(
        {
          longUrl: "https://example.com",
          ownerId: "user-1",
          alias: "ab",
          ipHash: "h",
        },
        baseDeps,
      ),
    ).rejects.toMatchObject({ code: "INVALID_ALIAS", httpStatus: 400 });

    // Reserved alias
    await expect(
      createLink(
        {
          longUrl: "https://example.com",
          ownerId: "user-1",
          alias: "Admin",
          ipHash: "h",
        },
        baseDeps,
      ),
    ).rejects.toMatchObject({ code: "RESERVED_ALIAS", httpStatus: 400 });

    // Taken alias returns 409 ALIAS_TAKEN
    await expect(
      createLink(
        {
          longUrl: "https://example.com",
          ownerId: "user-1",
          alias: "promo-2026",
          ipHash: "h",
        },
        baseDeps,
      ),
    ).rejects.toBeInstanceOf(LinkServiceError);

    await expect(
      createLink(
        {
          longUrl: "https://example.com",
          ownerId: "user-1",
          alias: "promo-2026",
          ipHash: "h",
        },
        baseDeps,
      ),
    ).rejects.toMatchObject({ code: "ALIAS_TAKEN", httpStatus: 409 });
  });
});

describe("verifyTurnstileToken()", () => {
  it("rejects missing tokens", async () => {
    const res = await verifyTurnstileToken("", "1.2.3.4");
    expect(res).toMatchObject({ ok: false, code: "TURNSTILE_REQUIRED" });
  });

  it("allows dev-bypass only when NODE_ENV !== production", async () => {
    const devRes = await verifyTurnstileToken(
      TURNSTILE_DEV_BYPASS_TOKEN,
      "1.2.3.4",
      { nodeEnv: "development" },
    );
    expect(devRes).toEqual({ ok: true, bypassed: true });

    const prodFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }),
          { status: 200 },
        ),
    );

    const prodRes = await verifyTurnstileToken(
      TURNSTILE_DEV_BYPASS_TOKEN,
      "1.2.3.4",
      {
        nodeEnv: "production",
        secretKey: "real-secret",
        fetchImpl: prodFetch as unknown as typeof fetch,
      },
    );
    expect(prodFetch).toHaveBeenCalledTimes(1);
    expect(prodRes).toMatchObject({ ok: false, code: "TURNSTILE_FAILED" });
  });

  it("verifies valid and invalid tokens with Cloudflare siteverify", async () => {
    const okFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    const okRes = await verifyTurnstileToken("valid-token", "1.2.3.4", {
      nodeEnv: "production",
      secretKey: "secret",
      fetchImpl: okFetch as unknown as typeof fetch,
    });
    expect(okRes).toEqual({ ok: true });

    const errFetch = vi.fn(async () => {
      throw new Error("network down");
    });
    const errRes = await verifyTurnstileToken("valid-token", "1.2.3.4", {
      nodeEnv: "production",
      secretKey: "secret",
      fetchImpl: errFetch as unknown as typeof fetch,
    });
    expect(errRes).toMatchObject({ ok: false, code: "TURNSTILE_FAILED" });
  });
});

describe("checkCreateRateLimit()", () => {
  it("allows when both minute and hour sliding windows pass", async () => {
    const now = 1_700_000_000_000;
    const minuteLimiter = {
      limit: vi.fn(async () => ({
        success: true,
        limit: 5,
        remaining: 4,
        reset: now + 60_000,
      })),
    };
    const hourLimiter = {
      limit: vi.fn(async () => ({
        success: true,
        limit: 30,
        remaining: 29,
        reset: now + 3_600_000,
      })),
    };

    const res = await checkCreateRateLimit({ type: "anonymous" }, "ip-hash-1", {
      minuteLimiter,
      hourLimiter,
      now,
    });

    expect(minuteLimiter.limit).toHaveBeenCalledWith("ip-hash-1");
    expect(hourLimiter.limit).toHaveBeenCalledWith("ip-hash-1");
    expect(res.allowed).toBe(true);
    expect(res.remaining).toBe(4);
  });

  it("returns allowed=false with Retry-After when exceeded", async () => {
    const now = 1_700_000_000_000;
    const minuteLimiter = {
      limit: vi.fn(async () => ({
        success: false,
        limit: 5,
        remaining: 0,
        reset: now + 25_000,
      })),
    };
    const hourLimiter = {
      limit: vi.fn(async () => ({
        success: true,
        limit: 30,
        remaining: 20,
        reset: now + 3_600_000,
      })),
    };

    const res = await checkCreateRateLimit(
      { type: "user", userId: "u-99", email: "a@b.com", role: "user" },
      "ip-hash-1",
      { minuteLimiter, hourLimiter, now },
    );

    expect(minuteLimiter.limit).toHaveBeenCalledWith("u-99");
    expect(res.allowed).toBe(false);
    expect(res.retryAfterSeconds).toBe(25);
  });
});

describe("getDailySalt()", () => {
  it("creates salt with SET NX EX 172800 on miss and reuses on hit", async () => {
    const store = new Map<string, string>();
    const setSpy = vi.fn(
      async (key: string, value: string, opts?: { nx?: boolean; ex?: number }) => {
        if (opts?.nx && store.has(key)) return null;
        store.set(key, value);
        return "OK";
      },
    );
    const getSpy = vi.fn(async (key: string) => store.get(key) ?? null);

    const date = new Date("2026-12-02T10:00:00.000Z");
    const first = await getDailySalt({ get: getSpy, set: setSpy }, date);
    const second = await getDailySalt({ get: getSpy, set: setSpy }, date);

    expect(first).toHaveLength(64);
    expect(second).toBe(first);
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(setSpy).toHaveBeenCalledWith("salt:20261202", first, {
      nx: true,
      ex: 172800,
    });
  });
});

describe("isDomainBlocked()", () => {
  it("uses Redis cache without hitting DB when synced", async () => {
    const dbSpy = vi.fn(async () => []);
    const res = await isDomainBlocked("sub.evil.test", {
      checkRedisSynced: async () => true,
      checkRedisMembers: async (candidates) =>
        candidates.includes("evil.test"),
      loadAllFromDb: dbSpy,
    });
    expect(res).toBe(true);
    expect(dbSpy).not.toHaveBeenCalled();
  });

  it("falls back to DB on cold cache and populates Redis", async () => {
    const writeSpy = vi.fn(async () => {});
    const res = await isDomainBlocked("bad.example", {
      checkRedisSynced: async () => false,
      loadAllFromDb: async () => ["bad.example"],
      writeRedisCache: writeSpy,
    });
    expect(res).toBe(true);
    expect(writeSpy).toHaveBeenCalledWith(["bad.example"]);
  });

  it("falls back directly to DB when Redis throws", async () => {
    const res = await isDomainBlocked("phish.example", {
      checkRedisSynced: async () => {
        throw new Error("redis offline");
      },
      checkDbDirectly: async (candidates) =>
        candidates.includes("phish.example"),
    });
    expect(res).toBe(true);
  });
});

