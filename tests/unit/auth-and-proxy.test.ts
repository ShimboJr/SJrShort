import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.SKIP_ENV_VALIDATION = "1";
});

vi.mock("next-auth", () => ({
  default: () => ({
    auth: (handler: unknown) => handler,
  }),
}));

vi.mock("next-auth/providers/google", () => ({
  default: () => ({ id: "google", name: "Google", type: "oidc" }),
}));

import nextConfig from "../../next.config";
import {
  evaluateProtectedRoute,
  evaluateSignInEligibility,
  isAdminEmail,
  resolveRoleForEmail,
  sanitizeCallbackUrl,
} from "@/lib/auth/policy";
import { config as proxyConfig } from "@/proxy";

describe("Admin detection from ADMIN_EMAILS", () => {
  const admins = ["admin@example.com", "ops@sjrshort.com"];

  it("identifies admin emails case-insensitively and trims whitespace", () => {
    expect(isAdminEmail("admin@example.com", admins)).toBe(true);
    expect(isAdminEmail("  ADMIN@EXAMPLE.COM  ", admins)).toBe(true);
    expect(resolveRoleForEmail("Ops@SjrShort.com", admins)).toBe("admin");
  });

  it("assigns standard user role for non-admin or missing emails", () => {
    expect(isAdminEmail("regular@example.com", admins)).toBe(false);
    expect(resolveRoleForEmail("regular@example.com", admins)).toBe("user");
    expect(resolveRoleForEmail(null, admins)).toBe("user");
    expect(resolveRoleForEmail("admin@example.com", [])).toBe("user");
  });
});

describe("Suspended-user sign-in rejection", () => {
  it("allows first-time sign-in (no existing user) and active users", () => {
    expect(evaluateSignInEligibility(null)).toEqual({ allowed: true });
    expect(
      evaluateSignInEligibility({ status: "active", deletedAt: null }),
    ).toEqual({ allowed: true });
  });

  it("rejects suspended users with redirect to friendly /signin error state", () => {
    expect(
      evaluateSignInEligibility({ status: "suspended", deletedAt: null }),
    ).toEqual({
      allowed: false,
      redirectPath: "/signin?error=Suspended",
      reason: "suspended",
    });
  });

  it("rejects soft-deleted accounts", () => {
    expect(
      evaluateSignInEligibility({
        status: "active",
        deletedAt: new Date("2026-01-01T00:00:00Z"),
      }),
    ).toMatchObject({
      allowed: false,
      reason: "deleted",
    });
  });
});

describe("sanitizeCallbackUrl()", () => {
  it("preserves safe relative paths with query strings", () => {
    expect(sanitizeCallbackUrl("/dashboard/links?page=2")).toBe(
      "/dashboard/links?page=2",
    );
  });

  it("rejects external URLs and protocol-relative open redirects", () => {
    expect(sanitizeCallbackUrl("https://evil.example/phish")).toBe("/dashboard");
    expect(sanitizeCallbackUrl("//evil.example/phish")).toBe("/dashboard");
    expect(sanitizeCallbackUrl("/\\evil.example")).toBe("/dashboard");
    expect(sanitizeCallbackUrl(undefined)).toBe("/dashboard");
  });
});

describe("Route protection decisions", () => {
  it("redirects anonymous visitors from /dashboard/** while preserving callbackUrl", () => {
    expect(
      evaluateProtectedRoute("/dashboard", "", null),
    ).toEqual({
      action: "redirect",
      location: "/signin?callbackUrl=%2Fdashboard",
    });

    expect(
      evaluateProtectedRoute("/dashboard/links", "?tab=recent", null),
    ).toEqual({
      action: "redirect",
      location: "/signin?callbackUrl=%2Fdashboard%2Flinks%3Ftab%3Drecent",
    });
  });

  it("allows authenticated users on /dashboard/**", () => {
    expect(
      evaluateProtectedRoute("/dashboard/links", "", {
        user: { id: "u-1", role: "user" },
      }),
    ).toEqual({ action: "allow" });
  });

  it("returns 404 (not 403) on /admin/** for non-admins and anonymous visitors", () => {
    expect(evaluateProtectedRoute("/admin", "", null)).toEqual({
      action: "not_found",
    });
    expect(
      evaluateProtectedRoute("/admin/reports", "", {
        user: { id: "u-1", role: "user" },
      }),
    ).toEqual({ action: "not_found" });
  });

  it("allows admin users on /admin/**", () => {
    expect(
      evaluateProtectedRoute("/admin/reports", "", {
        user: { id: "a-1", role: "admin" },
      }),
    ).toEqual({ action: "allow" });
  });
});

describe("Proxy/Middleware matcher isolation", () => {
  const matches = (url: string) =>
    unstable_doesMiddlewareMatch({
      config: proxyConfig,
      nextConfig,
      url,
    });

  it("matches /dashboard/** and /admin/**", () => {
    expect(matches("/dashboard")).toBe(true);
    expect(matches("/dashboard/links")).toBe(true);
    expect(matches("/dashboard/settings/keys")).toBe(true);
    expect(matches("/admin")).toBe(true);
    expect(matches("/admin/abuse")).toBe(true);
  });

  it("NEVER runs on /:code redirects, /api/health, API routes, /signin, or static assets", () => {
    expect(matches("/AbC1234")).toBe(false);
    expect(matches("/my-custom-alias")).toBe(false);
    expect(matches("/AbC1234+")).toBe(false);
    expect(matches("/api/health")).toBe(false);
    expect(matches("/api/v1/links")).toBe(false);
    expect(matches("/api/internal/resolve")).toBe(false);
    expect(matches("/signin")).toBe(false);
    expect(matches("/")).toBe(false);
    expect(matches("/_next/static/chunks/main.js")).toBe(false);
    expect(matches("/favicon.ico")).toBe(false);
  });
});

