import { config as loadEnv } from "dotenv";
import { expect, test } from "@playwright/test";
import { Redis } from "@upstash/redis";
import postgres from "postgres";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

const FLAGGED_CODE = "e2eFlg01";
const MALICIOUS_CODE = "e2eMal01";
const createdCodesToCleanup: string[] = [];

function createDbSql() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required for E2E setup");
  return postgres(url, { prepare: false, ssl: "require", max: 1 });
}

test.beforeAll(async () => {
  const sql = createDbSql();
  try {
    await sql`
      INSERT INTO links (code, long_url, status, safety_status)
      VALUES
        (${FLAGGED_CODE}, 'https://example.com/flagged-target', 'blocked', 'flagged'),
        (${MALICIOUS_CODE}, 'https://example.com/malicious-target', 'blocked', 'malicious')
      ON CONFLICT (code) DO UPDATE
        SET status = EXCLUDED.status, safety_status = EXCLUDED.safety_status
    `;
  } finally {
    await sql.end();
  }
});

test.afterAll(async () => {
  const allCodes = [FLAGGED_CODE, MALICIOUS_CODE, ...createdCodesToCleanup];
  const sql = createDbSql();
  try {
    await sql`DELETE FROM links WHERE code = ANY(${allCodes})`;
  } finally {
    await sql.end();
  }

  if (
    process.env.UPSTASH_REDIS_REST_URL &&
    process.env.UPSTASH_REDIS_REST_TOKEN
  ) {
    const redis = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN,
    });
    const keys = allCodes.flatMap((code) => [`l:${code}`, `l404:${code}`]);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  }
});

test.describe("P04 — Public Website E2E", () => {
  test("shorten URL, copy button state, QR download triggers, preview page, reload persistence, and delete with manage token", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: /Shorten links\. Share anywhere\./i }),
    ).toBeVisible();

    // 1. Shorten a valid URL via keyboard (Enter submits)
    const input = page.getByLabel("Long URL to shorten");
    await input.click();
    await input.fill("https://example.com/playwright-e2e-flow");
    await input.press("Enter");

    const resultCard = page.getByTestId("shortener-result-card");
    await expect(resultCard).toBeVisible();

    const shortUrlEl = page.getByTestId("short-url-output");
    const shortUrl = (await shortUrlEl.textContent())?.trim() ?? "";
    expect(shortUrl).toMatch(/\/[A-Za-z0-9]{7}$/);
    const code = shortUrl.split("/").pop()!;
    createdCodesToCleanup.push(code);

    // 2. Copy button morphs to "Copied ✓"
    const copyBtn = page.getByTestId("copy-short-url-btn");
    await copyBtn.click();
    await expect(copyBtn).toContainText("Copied ✓");

    // 3. QR modal opens and triggers PNG & SVG downloads with filename sjr-<code>
    await page.getByTestId("open-qr-btn").click();
    await expect(page.getByRole("heading", { name: "QR Code" })).toBeVisible();

    const pngDownloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download PNG" }).click();
    const pngDownload = await pngDownloadPromise;
    expect(pngDownload.suggestedFilename()).toBe(`sjr-${code}.png`);

    const svgDownloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download SVG" }).click();
    const svgDownload = await svgDownloadPromise;
    expect(svgDownload.suggestedFilename()).toBe(`sjr-${code}.svg`);

    await page.keyboard.press("Escape");

    // 4. Preview page (`/<code>+`) shows full destination, safety badge, and noindex
    await page.goto(`/${code}+`);
    await expect(page.getByTestId("preview-destination-url")).toHaveText(
      "https://example.com/playwright-e2e-flow",
    );
    await expect(page.getByTestId("preview-safety-badge")).toBeVisible();
    const robotsMeta = await page
      .locator('meta[name="robots"]')
      .getAttribute("content");
    expect(robotsMeta).toContain("noindex");

    // 5. Recent links persist across reload
    await page.goto("/");
    const recentList = page.getByTestId("recent-links-list");
    await expect(recentList).toBeVisible();
    await expect(recentList).toContainText(code);

    await page.reload();
    await expect(page.getByTestId("recent-links-list")).toContainText(code);

    // 6. Delete with manage token fires DELETE /api/v1/links/:code with x-manage-token
    const deleteReqPromise = page.waitForRequest(
      (req) =>
        req.method() === "DELETE" &&
        req.url().includes(`/api/v1/links/${code}`),
    );
    const deleteResPromise = page.waitForResponse(
      (res) =>
        res.request().method() === "DELETE" &&
        res.url().includes(`/api/v1/links/${code}`),
    );

    await page.getByRole("button", { name: `Delete ${code}` }).click();
    await expect(page.getByTestId("recent-links-list")).toHaveCount(0);

    const deleteReq = await deleteReqPromise;
    expect(deleteReq.headers()["x-manage-token"]).toBeTruthy();
    const deleteRes = await deleteResPromise;
    expect(deleteRes.status()).toBe(200);
  });

  test("shows inline validation error for invalid URLs", async ({ page }) => {
    await page.goto("/");
    const input = page.getByLabel("Long URL to shorten");
    await input.fill("javascript:alert(1)");
    await page.getByRole("button", { name: "Shorten" }).click();

    const alert = page.locator("#shorten-url-error");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/http and https/i);
  });

  test("handles 429 rate limit with Retry-After countdown", async ({ page }) => {
    await page.route("**/api/v1/links", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "42",
          },
          body: JSON.stringify({
            error: { code: "RATE_LIMITED", message: "Too many requests" },
          }),
        });
      } else {
        await route.continue();
      }
    });

    await page.goto("/");
    await page.getByLabel("Long URL to shorten").fill("https://example.com/rate-test");
    await page.getByRole("button", { name: "Shorten" }).click();

    await expect(page.locator("#shorten-url-error")).toContainText(/wait 4[0-2]s/i);
    await expect(page.getByRole("button", { name: /Wait 4[0-2]s/i })).toBeDisabled();
  });

  test("blocked page shows Continue anyway ONLY for flagged links, never malicious", async ({
    page,
  }) => {
    await page.goto(`/blocked/${FLAGGED_CODE}`);
    await expect(
      page.getByRole("heading", { name: "This link was flagged as unsafe" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Go back" })).toBeVisible();
    await expect(page.getByTestId("blocked-continue-anyway")).toBeVisible();

    await page.goto(`/blocked/${MALICIOUS_CODE}`);
    await expect(
      page.getByRole("heading", { name: "This link was flagged as unsafe" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Go back" })).toBeVisible();
    await expect(page.getByTestId("blocked-continue-anyway")).toHaveCount(0);
  });

  test("responsive viewports (360–1440px) have zero horizontal scroll, >=44px mobile tap targets, and working dark mode toggle", async ({
    page,
  }) => {
    const widths = [360, 390, 768, 1024, 1280, 1440];

    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `Horizontal overflow detected at ${width}px`).toBeLessThanOrEqual(0);

      if (width <= 390) {
        const inputBox = await page.getByLabel("Long URL to shorten").boundingBox();
        const buttonBox = await page.getByRole("button", { name: "Shorten" }).boundingBox();
        const themeBox = await page.getByRole("button", { name: "Toggle color theme" }).boundingBox();
        expect(inputBox?.height ?? 0).toBeGreaterThanOrEqual(48);
        expect(buttonBox?.height ?? 0).toBeGreaterThanOrEqual(48);
        expect(themeBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
    }

    // Dark mode toggle updates html class
    const hadDark = await page.evaluate(() =>
      document.documentElement.classList.contains("dark"),
    );
    await page.getByRole("button", { name: "Toggle color theme" }).click();
    const hasDarkAfter = await page.evaluate(() =>
      document.documentElement.classList.contains("dark"),
    );
    expect(hasDarkAfter).toBe(!hadDark);
  });

  test("secondary pages render cleanly (report, legal, api-docs, interstitials)", async ({
    page,
  }) => {
    const routes = [
      "/report",
      "/terms",
      "/privacy",
      "/acceptable-use",
      "/api-docs",
      "/expired",
      "/disabled",
      "/429",
      "/500",
    ];

    for (const route of routes) {
      const res = await page.goto(route);
      const expectedStatus = route === "/500" ? 500 : 200;
      expect(res?.status(), `Unexpected status for ${route}`).toBe(expectedStatus);
      await expect(page.locator("h1").first()).toBeVisible();
    }
  });
});

