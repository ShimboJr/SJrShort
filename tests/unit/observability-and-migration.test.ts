import { describe, expect, it, vi } from "vitest";
import {
  evaluateCanonicalHostRedirect,
  isCanonicalRedirectEligiblePath,
} from "@/lib/http/canonical-host";
import { logJson } from "@/lib/observability/logger";
import {
  redactSensitiveText,
  scrubSentryEvent,
} from "@/lib/observability/sentry-scrub";

describe("P10 — Sentry PII Scrubbing & Structured Logger", () => {
  it("redacts API keys, webhook secrets, Bearer headers, and token query params", () => {
    expect(
      redactSensitiveText(
        "https://sjrshort.com/api/v1/links?manageToken=secret123&ok=1",
      ),
    ).toBe("https://sjrshort.com/api/v1/links?manageToken=[REDACTED]&ok=1");

    expect(
      redactSensitiveText("Bearer sjr_live_AbCdEfGhIjKlMnOpQrStUvWxYz012345"),
    ).toBe("Bearer [REDACTED]");

    expect(
      redactSensitiveText(
        "Failed key sjr_live_1234567890abcdef and whsec_0123456789abcdef",
      ),
    ).toBe("Failed key sjr_live_[REDACTED] and whsec_[REDACTED]");
  });

  it("scrubs sensitive headers, cookies, raw IP, and exception/breadcrumb secrets from Sentry events", () => {
    const rawEvent = {
      message: "Token sjr_live_AbCdEfGh12345678 failed",
      user: { id: "u-1", ip_address: "203.0.113.42" },
      request: {
        url: "https://sjrshort.com/api/v1/links?token=abc123",
        query_string: "manageToken=xyz999",
        cookies: { "authjs.session-token": "secret-jwt" },
        headers: {
          Authorization: "Bearer sjr_live_AbCdEfGh12345678",
          Cookie: "authjs.session-token=secret",
          "x-manage-token": "raw-manage-token",
          "x-forwarded-for": "203.0.113.42",
          "user-agent": "Mozilla/5.0",
        },
      },
      exception: {
        values: [
          { value: "Invalid webhook secret whsec_0123456789abcdef012345" },
        ],
      },
      breadcrumbs: [
        {
          message: "GET /api/v1/links?secret=topsecret",
          data: { url: "https://sjrshort.com/?api_key=k123" },
        },
      ],
    };

    const scrubbed = scrubSentryEvent(rawEvent);
    expect(scrubbed.user.ip_address).toBeUndefined();
    expect(scrubbed.request.cookies).toBeUndefined();
    expect(scrubbed.request.headers.Authorization).toBe("[REDACTED]");
    expect(scrubbed.request.headers.Cookie).toBe("[REDACTED]");
    expect(scrubbed.request.headers["x-manage-token"]).toBe("[REDACTED]");
    expect(scrubbed.request.headers["x-forwarded-for"]).toBe("[REDACTED]");
    expect(scrubbed.request.headers["user-agent"]).toBe("Mozilla/5.0");
    expect(scrubbed.request.url).toContain("token=[REDACTED]");
    expect(scrubbed.request.query_string).toContain("manageToken=[REDACTED]");
    expect(scrubbed.message).not.toContain("AbCdEfGh12345678");
    expect(scrubbed.exception.values[0]?.value).not.toContain("0123456789abcdef");
    expect(scrubbed.breadcrumbs[0]?.message).toContain("secret=[REDACTED]");
    expect(scrubbed.breadcrumbs[0]?.data?.url).toContain("api_key=[REDACTED]");
  });

  it("redacts sensitive keys in structured JSON logs", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      logJson("info", "test.event", {
        requestId: "req-1",
        password: "secret",
        apiKey: "sjr_live_1234567890",
        url: "https://sjrshort.com/?token=abc",
      });
      expect(spy).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(String(spy.mock.calls[0]?.[0])) as Record<
        string,
        unknown
      >;
      expect(logged.requestId).toBe("req-1");
      expect(logged.password).toBe("[REDACTED]");
      expect(logged.apiKey).toBe("[REDACTED]");
      expect(logged.url).toBe("https://sjrshort.com/?token=[REDACTED]");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("P10 — Canonical Domain Migration Redirect Policy", () => {
  const apex = "https://sjrshort.com";

  it("redirects marketing & dashboard pages from www and *.vercel.app to apex", () => {
    expect(
      evaluateCanonicalHostRedirect(
        "https://www.sjrshort.com/",
        apex,
        "production",
      ),
    ).toBe("https://sjrshort.com/");

    expect(
      evaluateCanonicalHostRedirect(
        "https://sjr-short.vercel.app/dashboard/developers?tab=keys",
        apex,
        "production",
      ),
    ).toBe("https://sjrshort.com/dashboard/developers?tab=keys");

    expect(
      evaluateCanonicalHostRedirect(
        "https://sjr-short.vercel.app/api-docs",
        apex,
        "production",
      ),
    ).toBe("https://sjrshort.com/api-docs");

    expect(
      evaluateCanonicalHostRedirect(
        "https://www.sjrshort.com/admin",
        apex,
        "production",
      ),
    ).toBe("https://sjrshort.com/admin");
  });

  it("NEVER redirects short-link paths, canary, preview, unlock, or API endpoints across hosts", () => {
    const neverRedirectPaths = [
      "/AbC1234",
      "/my-custom-alias",
      "/health-canary",
      "/preview/AbC1234",
      "/unlock/AbC1234",
      "/blocked/AbC1234",
      "/api/health",
      "/api/v1/links",
    ];

    for (const p of neverRedirectPaths) {
      expect(
        isCanonicalRedirectEligiblePath(p),
        `path ${p} must not be canonical-redirect eligible`,
      ).toBe(false);
      expect(
        evaluateCanonicalHostRedirect(
          `https://sjr-short.vercel.app${p}`,
          apex,
          "production",
        ),
      ).toBeNull();
      expect(
        evaluateCanonicalHostRedirect(
          `https://www.sjrshort.com${p}`,
          apex,
          "production",
        ),
      ).toBeNull();
    }
  });

  it("does not redirect on preview deployments, localhost, or when already on apex", () => {
    expect(
      evaluateCanonicalHostRedirect("https://sjrshort.com/", apex, "production"),
    ).toBeNull();
    expect(
      evaluateCanonicalHostRedirect(
        "https://sjr-short-git-feat.vercel.app/",
        apex,
        "preview",
      ),
    ).toBeNull();
    expect(
      evaluateCanonicalHostRedirect(
        "http://localhost:3000/",
        "http://localhost:3000",
        "development",
      ),
    ).toBeNull();
  });
});

