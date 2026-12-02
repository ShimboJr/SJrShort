import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.SKIP_ENV_VALIDATION = "1";
});

import { parseClientEnv, parseServerEnv } from "@/lib/env";

const VALID_SERVER_ENV: Record<string, string> = {
  NODE_ENV: "test",
  BASE_URL: "https://sjrshort.com/",
  DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/sjrshort",
  UPSTASH_REDIS_REST_URL: "https://example.upstash.io/",
  UPSTASH_REDIS_REST_TOKEN: "test-redis-token",
  AUTH_SECRET: "test-auth-secret-at-least-32-chars",
  AUTH_GOOGLE_ID: "google-client-id",
  AUTH_GOOGLE_SECRET: "google-client-secret",
  ADMIN_EMAILS: " Admin@Example.com , second@example.com ",
  TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
  TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
  WEBRISK_API_KEY: "",
  CRON_SECRET: "test-cron-secret",
  INTERNAL_API_SECRET: "test-internal-secret",
  SENTRY_DSN: "",
  HASH_PEPPER: "test-hash-pepper",
};

describe("env validation", () => {
  it("parses and normalizes valid server env vars", () => {
    const parsed = parseServerEnv(VALID_SERVER_ENV);

    expect(parsed.BASE_URL).toBe("https://sjrshort.com");
    expect(parsed.UPSTASH_REDIS_REST_URL).toBe("https://example.upstash.io");
    expect(parsed.ADMIN_EMAILS).toEqual([
      "admin@example.com",
      "second@example.com",
    ]);
    expect(parsed.WEBRISK_API_KEY).toBeUndefined();
    expect(parsed.SENTRY_DSN).toBeUndefined();
  });

  it("fails fast when required server variables are missing or invalid", () => {
    expect(() =>
      parseServerEnv({
        ...VALID_SERVER_ENV,
        DATABASE_URL: "mysql://invalid",
      }),
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      parseServerEnv({
        ...VALID_SERVER_ENV,
        BASE_URL: "ftp://sjrshort.com",
      }),
    ).toThrow(/BASE_URL/);

    expect(() =>
      parseServerEnv({
        ...VALID_SERVER_ENV,
        ADMIN_EMAILS: "not-an-email",
      }),
    ).toThrow(/ADMIN_EMAILS/);
  });

  it("parses optional client env vars cleanly", () => {
    expect(parseClientEnv({})).toEqual({
      NEXT_PUBLIC_BASE_URL: undefined,
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
      NEXT_PUBLIC_SENTRY_DSN: undefined,
    });

    expect(
      parseClientEnv({
        NEXT_PUBLIC_BASE_URL: "https://sjrshort.com/",
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site-key",
        NEXT_PUBLIC_SENTRY_DSN: "",
      }),
    ).toEqual({
      NEXT_PUBLIC_BASE_URL: "https://sjrshort.com",
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site-key",
      NEXT_PUBLIC_SENTRY_DSN: undefined,
    });
  });
});
