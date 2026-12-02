import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PUBLIC_PAGES = [
  "/",
  "/api-docs",
  "/report",
  "/privacy",
  "/terms",
  "/acceptable-use",
  "/bot",
  "/signin",
  "/status-ok",
];

test.describe("P10 — Accessibility (axe-core WCAG AA) & Production Readiness", () => {
  test("passes axe-core WCAG 2.0/2.1 AA with zero critical or serious violations on all public pages", async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const origin =
      process.env.PLAYWRIGHT_BASE_URL ?? baseURL ?? "http://127.0.0.1:3000";

    for (const path of PUBLIC_PAGES) {
      await page.goto(`${origin}${path}`, { waitUntil: "load" });

      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();

      const severe = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious",
      );

      expect(
        severe,
        `Accessibility violations on ${path}:\n${JSON.stringify(
          severe.map((v) => ({
            id: v.id,
            impact: v.impact,
            help: v.help,
            nodes: v.nodes.map((n) => n.target),
          })),
          null,
          2,
        )}`,
      ).toEqual([]);
    }
  });

  test("serves extended /api/health component statuses and Edge /health-canary redirect", async ({
    request,
    baseURL,
  }) => {
    const origin =
      process.env.PLAYWRIGHT_BASE_URL ?? baseURL ?? "http://127.0.0.1:3000";

    const healthRes = await request.get(`${origin}/api/health`);
    expect(healthRes.status()).toBe(200);
    const health = (await healthRes.json()) as {
      status: string;
      components: {
        redirectEdge: { status: string; canaryPath: string };
        database: { status: string; latencyMs: number };
        redis: { status: string; latencyMs: number };
        analyticsPipeline: { status: string; streamLag: number };
      };
      crons: Record<string, string | null>;
    };
    expect(health.status).toBe("ok");
    expect(health.components.redirectEdge.canaryPath).toBe("/health-canary");
    expect(health.components.database.status).toBe("operational");
    expect(health.components.redis.status).toBe("operational");
    expect(health.crons).toHaveProperty("lastFlushAt");
    expect(health.crons).toHaveProperty("lastLinkHealthAt");

    const canaryRes = await request.get(`${origin}/health-canary`, {
      maxRedirects: 0,
    });
    expect(canaryRes.status()).toBe(302);
    expect(canaryRes.headers()["location"]).toContain("/status-ok");
    expect(canaryRes.headers()["cache-control"]).toContain("no-store");
    expect(canaryRes.headers()["x-robots-tag"]).toContain("noindex");
    expect(canaryRes.headers()["x-sjr-canary"]).toBe("ok");
  });
});

