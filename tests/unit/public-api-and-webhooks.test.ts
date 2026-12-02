import { describe, expect, it, vi } from "vitest";

const { mockVerifyApiKey, mockCheckApiKeyRateLimit, mockRedisGet, mockRedisSet } =
  vi.hoisted(() => {
    process.env.SKIP_ENV_VALIDATION = "1";
    return {
      mockVerifyApiKey: vi.fn(),
      mockCheckApiKeyRateLimit: vi.fn(),
      mockRedisGet: vi.fn(),
      mockRedisSet: vi.fn(),
    };
  });

vi.mock("@/lib/auth/auth", () => ({
  auth: vi.fn(async () => null),
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  const noopChain = () => ({
    values: () => ({ catch: () => Promise.resolve() }),
    set: () => ({ where: () => ({ catch: () => Promise.resolve() }) }),
    from: () => ({ where: () => ({ limit: () => Promise.resolve([]) }) }),
  });
  return {
    ...actual,
    db: {
      insert: noopChain,
      update: noopChain,
      select: noopChain,
    },
  };
});

vi.mock("@/lib/api/keys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/keys")>();
  return {
    ...actual,
    verifyApiKey: mockVerifyApiKey,
  };
});

vi.mock("@/lib/ratelimit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ratelimit")>();
  return {
    ...actual,
    checkApiKeyRateLimit: mockCheckApiKeyRateLimit,
  };
});

vi.mock("@/lib/redis", () => ({
  redis: {
    get: mockRedisGet,
    set: mockRedisSet,
    zadd: vi.fn(async () => 1),
    zrange: vi.fn(async () => []),
    zrem: vi.fn(async () => 1),
  },
}));

import { createClient, SjrApiError } from "../../packages/sdk-js/src/index";
import {
  authenticateV1Request,
  buildCorsHeaders,
  buildRateLimitHeaders,
  checkIdempotencyReplay,
  extractBearerToken,
  handlePublicApiOptions,
  saveIdempotencyResult,
} from "@/lib/api/auth";
import {
  generateApiKeyParts,
  hashApiKey,
  normalizeScopes,
} from "@/lib/api/keys";
import { buildOpenApiSpec } from "@/lib/api/openapi";
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  executeWebhookDelivery,
  generateWebhookSecret,
  getNextRetryDelaySeconds,
  signWebhookPayload,
  verifyWebhookSignature,
} from "@/lib/webhooks/delivery";
import {
  isPrivateOrReservedIp,
  validateWebhookDestination,
  type DnsLookupFn,
} from "@/lib/webhooks/ssrf";

describe("P08 — API Keys", () => {
  it("generates sjr_live_<32 base62 chars>, 12-char prefix, and peppered SHA-256 hash", async () => {
    const a = await generateApiKeyParts("test-pepper-1");
    const b = await generateApiKeyParts("test-pepper-1");

    expect(a.plaintext).toMatch(/^sjr_live_[A-Za-z0-9]{32}$/);
    expect(a.prefix).toBe(a.plaintext.slice(0, 12));
    expect(a.prefix.length).toBe(12);
    expect(a.keyHash).toMatch(/^[0-9a-f]{64}$/);
    // Plaintext is never equal to or contained in the stored hash
    expect(a.keyHash).not.toContain(a.plaintext);
    expect(a.keyHash).not.toContain(a.plaintext.slice(9));
    // Unique random tokens
    expect(a.plaintext).not.toBe(b.plaintext);
    expect(a.keyHash).not.toBe(b.keyHash);
  });

  it("hashes deterministically with the same pepper and differs with another pepper", async () => {
    const raw = "sjr_live_AbCdEfGhIjKlMnOpQrStUvWxYz012345";
    const h1 = await hashApiKey(raw, "pepper-a");
    const h2 = await hashApiKey(raw, "pepper-a");
    const h3 = await hashApiKey(raw, "pepper-b");

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("normalizes and deduplicates valid API scopes while dropping unknown ones", () => {
    expect(
      normalizeScopes([
        "links:read",
        "links:write",
        "links:read",
        "admin:all",
        "stats:read",
      ]),
    ).toEqual(["links:read", "links:write", "stats:read"]);
  });

  it("extracts Bearer tokens and sets CORS * only when cookie-free", () => {
    const reqBearer = new Request("https://example.com/api/v1/links", {
      headers: { Authorization: "Bearer sjr_live_123456" },
    });
    expect(extractBearerToken(reqBearer)).toBe("sjr_live_123456");

    const reqMissing = new Request("https://example.com/api/v1/links");
    expect(extractBearerToken(reqMissing)).toBeNull();

    expect(buildCorsHeaders(true)["Access-Control-Allow-Origin"]).toBe("*");
    expect(buildCorsHeaders(false)["Access-Control-Allow-Origin"]).toBeUndefined();

    const optNoCookie = handlePublicApiOptions(
      new Request("https://example.com/api/v1/links", { method: "OPTIONS" }),
    );
    expect(optNoCookie.status).toBe(204);
    expect(optNoCookie.headers.get("Access-Control-Allow-Origin")).toBe("*");

    const optWithCookie = handlePublicApiOptions(
      new Request("https://example.com/api/v1/links", {
        method: "OPTIONS",
        headers: { Cookie: "authjs.session-token=abc" },
      }),
    );
    expect(optWithCookie.status).toBe(204);
    expect(optWithCookie.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("formats X-RateLimit-Limit, Remaining, and Reset headers in epoch seconds", () => {
    const headers = buildRateLimitHeaders({
      allowed: true,
      limit: 60,
      remaining: 57,
      reset: 1_750_000_000_500,
      retryAfterSeconds: 60,
    });
    expect(headers).toEqual({
      "X-RateLimit-Limit": "60",
      "X-RateLimit-Remaining": "57",
      "X-RateLimit-Reset": "1750000001",
    });
  });

  it("enforces scopes, revoked keys (401), rate limits (429 + Retry-After), and idempotency replay", async () => {
    // 1. Revoked / unknown key -> 401
    mockVerifyApiKey.mockResolvedValueOnce(null);
    const revoked = await authenticateV1Request(
      new Request("https://sjrshort.com/api/v1/links", {
        headers: { Authorization: "Bearer sjr_live_revokedkey" },
      }),
      { requiredScope: "links:read" },
    );
    expect(revoked.ok).toBe(false);
    if (!revoked.ok) {
      expect(revoked.response.status).toBe(401);
      expect(revoked.response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    }

    // 2. Valid key lacking required scope -> 403 INSUFFICIENT_SCOPE
    mockVerifyApiKey.mockResolvedValueOnce({
      keyId: 7,
      userId: "user-1",
      email: "dev@example.com",
      role: "user",
      scopes: ["links:read"],
      prefix: "sjr_live_abc",
    });
    mockCheckApiKeyRateLimit.mockResolvedValueOnce({
      allowed: true,
      limit: 60,
      remaining: 59,
      reset: 1_750_000_060_000,
      retryAfterSeconds: 60,
    });
    const forbidden = await authenticateV1Request(
      new Request("https://sjrshort.com/api/v1/links", {
        method: "POST",
        headers: { Authorization: "Bearer sjr_live_readonly" },
      }),
      { requiredScope: "links:write", mutating: true },
    );
    expect(forbidden.ok).toBe(false);
    if (!forbidden.ok) {
      expect(forbidden.response.status).toBe(403);
      const body = (await forbidden.response.json()) as { error: { code: string } };
      expect(body.error.code).toBe("INSUFFICIENT_SCOPE");
    }

    // 3. Rate-limited key -> 429 + Retry-After + X-RateLimit-* headers
    mockVerifyApiKey.mockResolvedValueOnce({
      keyId: 7,
      userId: "user-1",
      email: "dev@example.com",
      role: "user",
      scopes: ["links:read", "links:write"],
      prefix: "sjr_live_abc",
    });
    mockCheckApiKeyRateLimit.mockResolvedValueOnce({
      allowed: false,
      limit: 60,
      remaining: 0,
      reset: 1_750_000_060_000,
      retryAfterSeconds: 42,
    });
    const limited = await authenticateV1Request(
      new Request("https://sjrshort.com/api/v1/links", {
        headers: { Authorization: "Bearer sjr_live_busy" },
      }),
      { requiredScope: "links:read" },
    );
    expect(limited.ok).toBe(false);
    if (!limited.ok) {
      expect(limited.response.status).toBe(429);
      expect(limited.response.headers.get("Retry-After")).toBe("42");
      expect(limited.response.headers.get("X-RateLimit-Remaining")).toBe("0");
    }

    // 4. Idempotency replay stores & returns cached payload with Idempotent-Replayed: true
    mockRedisGet.mockResolvedValueOnce(null);
    const firstCheck = await checkIdempotencyReplay(
      "user-1",
      new Request("https://sjrshort.com/api/v1/links", {
        method: "POST",
        headers: { "Idempotency-Key": "key-xyz" },
      }),
      { "X-RateLimit-Limit": "60" },
    );
    expect(firstCheck.replayResponse).toBeNull();
    expect(firstCheck.redisKey).toBeTruthy();

    mockRedisSet.mockResolvedValueOnce("OK");
    await saveIdempotencyResult(firstCheck.redisKey, 201, {
      id: 99,
      code: "idem123",
    });
    expect(mockRedisSet).toHaveBeenCalledTimes(1);

    mockRedisGet.mockResolvedValueOnce({
      status: 201,
      body: { id: 99, code: "idem123" },
    });
    const replayed = await checkIdempotencyReplay(
      "user-1",
      new Request("https://sjrshort.com/api/v1/links", {
        method: "POST",
        headers: { "Idempotency-Key": "key-xyz" },
      }),
      { "X-RateLimit-Limit": "60" },
    );
    expect(replayed.replayResponse).not.toBeNull();
    expect(replayed.replayResponse?.status).toBe(201);
    expect(replayed.replayResponse?.headers.get("Idempotent-Replayed")).toBe("true");
    expect(await replayed.replayResponse?.json()).toEqual({ id: 99, code: "idem123" });
  });
});

describe("P08 — Webhooks: Signing, Encryption, Retries & SSRF", () => {
  it("encrypts and decrypts webhook secrets with AES-256-GCM", () => {
    const secret = generateWebhookSecret();
    expect(secret).toMatch(/^whsec_[0-9a-f]{48}$/);

    const encoded = encryptWebhookSecret(secret, "master-secret-test");
    expect(encoded).not.toContain(secret);
    expect(decryptWebhookSecret(encoded, "master-secret-test")).toBe(secret);

    expect(() =>
      decryptWebhookSecret(encoded, "wrong-master-secret"),
    ).toThrow();
  });

  it("signs payloads with X-SJR-Signature and verifies in constant time", () => {
    const secret = "whsec_0123456789abcdef0123456789abcdef";
    const ts = 1_750_000_000;
    const body = JSON.stringify({
      id: "evt_123",
      type: "link.created",
      data: { code: "abc1234" },
    });

    const sig = signWebhookPayload(secret, ts, body);
    expect(sig).toMatch(/^t=1750000000,v1=[0-9a-f]{64}$/);

    // Valid signature within 5-min window
    expect(
      verifyWebhookSignature(secret, sig, body, { nowSeconds: ts + 120 }),
    ).toBe(true);

    // Tampered body fails
    expect(
      verifyWebhookSignature(secret, sig, `${body} `, { nowSeconds: ts + 10 }),
    ).toBe(false);

    // Wrong secret fails
    expect(
      verifyWebhookSignature("whsec_wrong", sig, body, { nowSeconds: ts + 10 }),
    ).toBe(false);

    // Expired timestamp fails (> 300s)
    expect(
      verifyWebhookSignature(secret, sig, body, { nowSeconds: ts + 400 }),
    ).toBe(false);

    // Malformed signature fails
    expect(
      verifyWebhookSignature(secret, "invalid-header", body, { nowSeconds: ts }),
    ).toBe(false);
  });

  it("follows the exact retry backoff schedule: 1m, 5m, 30m, 2h, 12h, then stop", () => {
    expect(getNextRetryDelaySeconds(1)).toBe(60);
    expect(getNextRetryDelaySeconds(2)).toBe(300);
    expect(getNextRetryDelaySeconds(3)).toBe(1800);
    expect(getNextRetryDelaySeconds(4)).toBe(7200);
    expect(getNextRetryDelaySeconds(5)).toBe(43200);
    expect(getNextRetryDelaySeconds(6)).toBeNull();
    expect(getNextRetryDelaySeconds(0)).toBeNull();
  });

  it("identifies all private, loopback, link-local, CGNAT, and ULA IP addresses", () => {
    const privateIps = [
      "127.0.0.1",
      "127.255.255.254",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.5",
      "::ffff:169.254.169.254",
    ];
    for (const ip of privateIps) {
      expect(isPrivateOrReservedIp(ip), `expected ${ip} to be private`).toBe(true);
    }

    const publicIps = [
      "93.184.216.34",
      "1.1.1.1",
      "8.8.8.8",
      "172.32.0.1",
      "192.169.1.1",
      "2606:2800:220:1:248:1893:25c8:1946",
    ];
    for (const ip of publicIps) {
      expect(isPrivateOrReservedIp(ip), `expected ${ip} to be public`).toBe(false);
    }
  });

  it("blocks SSRF webhook destinations (non-HTTPS, IP literals, localhost, private DNS)", async () => {
    const publicDns: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];
    const privateDns: DnsLookupFn = async () => [{ address: "10.0.0.42", family: 4 }];
    const mixedDns: DnsLookupFn = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "169.254.169.254", family: 4 },
    ];
    const ipv6LoopbackDns: DnsLookupFn = async () => [{ address: "::1", family: 6 }];

    const rejectedCases: Array<{ url: string; lookup: DnsLookupFn }> = [
      { url: "http://hooks.example.com/events", lookup: publicDns },
      { url: "https://user:pass@hooks.example.com/events", lookup: publicDns },
      { url: "https://127.0.0.1/hook", lookup: publicDns },
      { url: "https://169.254.169.254/latest/meta-data", lookup: publicDns },
      { url: "https://[::1]/hook", lookup: publicDns },
      { url: "https://8.8.8.8/hook", lookup: publicDns },
      { url: "https://localhost/hook", lookup: publicDns },
      { url: "https://db.internal/hook", lookup: publicDns },
      { url: "https://printer.local/hook", lookup: publicDns },
      { url: "https://rebind.example.com/hook", lookup: privateDns },
      { url: "https://dualhomed.example.com/hook", lookup: mixedDns },
      { url: "https://v6local.example.com/hook", lookup: ipv6LoopbackDns },
    ];

    for (const c of rejectedCases) {
      const res = await validateWebhookDestination(c.url, { lookup: c.lookup });
      expect(res.ok, `expected ${c.url} to be rejected`).toBe(false);
    }

    const okRes = await validateWebhookDestination(
      "https://hooks.example.com/sjr",
      { lookup: publicDns },
    );
    expect(okRes).toEqual({
      ok: true,
      url: "https://hooks.example.com/sjr",
      hostname: "hooks.example.com",
      resolvedIps: ["93.184.216.34"],
    });
  });

  it("delivers signed webhook payloads with redirect:error and verifiable X-SJR-Signature", async () => {
    const secret = "whsec_abcdef0123456789abcdef0123456789abcdef0123456789";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = "";
    let capturedRedirect: RequestRedirect | undefined;

    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = String(init?.body ?? "");
      capturedRedirect = init?.redirect;
      return new Response(JSON.stringify({ received: true }), { status: 200 });
    });

    const fixedNow = 1_750_000_000_000;
    const outcome = await executeWebhookDelivery(
      {
        webhookId: -1, // non-existent ID; DB log catch keeps unit test isolated
        userId: "00000000-0000-0000-0000-000000000000",
        url: "https://hooks.example.com/sjr",
        secret,
        eventId: "evt_unit_test_1",
        eventType: "link.created",
        data: { code: "xyz1234", long_url: "https://example.com" },
        attempt: 1,
        allowRetryQueue: false,
      },
      {
        fetchFn: mockFetch,
        lookup: async () => [{ address: "93.184.216.34", family: 4 }],
        now: fixedNow,
      },
    );

    expect(outcome.success).toBe(true);
    expect(outcome.statusCode).toBe(200);
    expect(capturedRedirect).toBe("error");
    expect(capturedHeaders["X-SJR-Event"]).toBe("link.created");
    expect(capturedHeaders["X-SJR-Delivery"]).toBe("evt_unit_test_1");
    expect(
      verifyWebhookSignature(
        secret,
        capturedHeaders["X-SJR-Signature"] ?? "",
        capturedBody,
        { nowSeconds: Math.floor(fixedNow / 1000) },
      ),
    ).toBe(true);
  });
});

describe("P08 — OpenAPI 3.1 Spec", () => {
  it("generates a valid OpenAPI 3.1.0 document from Zod schemas covering all public endpoints", () => {
    const spec = buildOpenApiSpec("https://sjrshort.com") as {
      openapi: string;
      info: { title: string; version: string };
      servers: Array<{ url: string }>;
      components: {
        securitySchemes: Record<string, { type: string; scheme: string }>;
        schemas: Record<string, { type?: string; properties?: Record<string, unknown> }>;
      };
      paths: Record<string, Record<string, unknown>>;
    };

    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info.title).toContain("SJR Short");
    expect(spec.servers[0]?.url).toBe("https://sjrshort.com");
    expect(spec.components.securitySchemes.BearerAuth).toMatchObject({
      type: "http",
      scheme: "bearer",
    });

    const requiredPaths = [
      "/api/v1/links",
      "/api/v1/links/{code}",
      "/api/v1/links/bulk-create",
      "/api/v1/links/{code}/stats",
      "/api/v1/stats/overview",
      "/api/v1/webhooks",
    ];
    for (const p of requiredPaths) {
      expect(spec.paths[p], `missing OpenAPI path ${p}`).toBeDefined();
    }

    expect(spec.components.schemas.Link?.type).toBe("object");
    expect(spec.components.schemas.Link?.properties).toHaveProperty("short_url");
    expect(spec.components.schemas.Link?.properties).toHaveProperty("click_count");
    expect(spec.components.schemas.CreateLinkRequest?.properties).toHaveProperty("url");
    expect(spec.components.schemas.BulkCreateResponse?.properties).toHaveProperty("summary");
    expect(spec.components.schemas.BulkCreateResponse?.properties).toHaveProperty("errors");
  });
});

describe("P08 — packages/sdk-js Zero-Dependency Client", () => {
  it("sends Bearer auth, Idempotency-Key, query params, and parses errors with rateLimit info", async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];

    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url,
        method: init?.method ?? "GET",
        headers,
        body: init?.body ? String(init.body) : undefined,
      });

      if (url.endsWith("/api/v1/links") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            id: 1,
            code: "sdk1234",
            short_url: "https://sjrshort.com/sdk1234",
            long_url: "https://example.com",
            title: "Example",
            status: "active",
            tags: ["launch"],
            created_at: "2026-01-01T00:00:00.000Z",
            expires_at: null,
            click_count: 0,
          }),
          {
            status: 201,
            headers: {
              "Content-Type": "application/json",
              "X-RateLimit-Limit": "60",
              "X-RateLimit-Remaining": "59",
              "X-RateLimit-Reset": "1750000060",
            },
          },
        );
      }

      if (url.includes("/api/v1/stats/overview")) {
        return new Response(
          JSON.stringify({
            error: {
              code: "INSUFFICIENT_SCOPE",
              message: "API key requires stats:read scope.",
            },
          }),
          {
            status: 403,
            headers: {
              "Content-Type": "application/json",
              "X-RateLimit-Limit": "60",
              "X-RateLimit-Remaining": "58",
              "X-RateLimit-Reset": "1750000060",
            },
          },
        );
      }

      return new Response(
        JSON.stringify({ data: [], next_cursor: null }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const client = createClient({
      apiKey: "sjr_live_testkey123456789012345678901234",
      baseUrl: "https://sjrshort.com/",
      fetch: mockFetch,
    });

    const created = await client.links.create(
      { url: "https://example.com", title: "Example", tags: ["launch"] },
      { idempotencyKey: "idem-sdk-1" },
    );
    expect(created.code).toBe("sdk1234");
    expect(calls[0]?.headers.Authorization).toBe(
      "Bearer sjr_live_testkey123456789012345678901234",
    );
    expect(calls[0]?.headers["Idempotency-Key"]).toBe("idem-sdk-1");

    const listed = await client.links.list({ limit: 10, status: "active" });
    expect(listed).toEqual({ data: [], next_cursor: null });
    expect(calls[1]?.url).toBe(
      "https://sjrshort.com/api/v1/links?status=active&limit=10",
    );

    await expect(client.stats.overview("7d")).rejects.toMatchObject({
      name: "SjrApiError",
      status: 403,
      code: "INSUFFICIENT_SCOPE",
      rateLimit: { limit: 60, remaining: 58, reset: 1750000060 },
    });

    try {
      await client.stats.overview("7d");
    } catch (err) {
      expect(err).toBeInstanceOf(SjrApiError);
    }
  });
});

