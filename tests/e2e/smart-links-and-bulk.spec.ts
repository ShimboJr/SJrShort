import crypto from "node:crypto";
import { config as loadEnv } from "dotenv";
import { expect, test } from "@playwright/test";
import { encode } from "next-auth/jwt";
import postgres from "postgres";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

const RUN_ID = crypto.randomBytes(3).toString("hex");
const SMART_USER = {
  id: crypto.randomUUID(),
  email: `e2e-p09-user-${RUN_ID}@example.com`,
  name: "E2E Smart Links User",
  role: "user" as const,
};

let userToken = "";

function createDbSql() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required for E2E setup");
  return postgres(url, { prepare: false, ssl: "require", max: 1 });
}

async function mintSessionToken(user: {
  id: string;
  email: string;
  name: string;
  role: "user" | "admin";
}): Promise<string> {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is required");

  return encode({
    secret,
    salt: "authjs.session-token",
    token: {
      id: user.id,
      sub: user.id,
      email: user.email,
      name: user.name,
      picture: null,
      role: user.role,
    },
  });
}

test.beforeAll(async () => {
  const sql = createDbSql();
  try {
    await sql`
      INSERT INTO users (id, email, name, role, status)
      VALUES (${SMART_USER.id}, ${SMART_USER.email}, ${SMART_USER.name}, 'user', 'active')
    `;
  } finally {
    await sql.end();
  }

  userToken = await mintSessionToken(SMART_USER);
});

test.afterAll(async () => {
  const sql = createDbSql();
  try {
    await sql`DELETE FROM users WHERE id = ${SMART_USER.id}`;
  } finally {
    await sql.end();
  }
});

test.describe("P09 — Smart Links, Rules, Password Gate, Click Cap & 1,000-Row CSV Import E2E", () => {
  test("configures smart rules in Advanced tab (desktop & mobile), simulates rules, and verifies live Edge routing", async ({
    browser,
    baseURL,
    request,
  }) => {
    const origin = baseURL ?? "http://127.0.0.1:3000";
    const smartAlias = `p09-smart-${RUN_ID}`;
    const context = await browser.newContext({
      viewport: { width: 1280, height: 850 },
    });
    await context.addCookies([
      {
        name: "authjs.session-token",
        value: userToken,
        url: origin,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const page = await context.newPage();
    await page.goto(`${origin}/dashboard`, { waitUntil: "networkidle" });

    // Open Create Link sheet
    await page.getByTestId("topbar-create-link-btn").click();
    await page
      .locator("#editor-long-url")
      .fill("https://example.com/default-landing");
    await page.locator("#editor-alias").fill(smartAlias);

    // Switch to Advanced tab
    await page.getByRole("tab", { name: "Advanced" }).click();

    // Enable Device routing and set iOS target
    await page.getByRole("switch", { name: "Enable device routing" }).click();
    await page.getByLabel("iOS URL").fill("https://example.com/ios-landing");

    // Enable Country routing (NG default chip is already selected)
    await page.getByRole("switch", { name: "Enable country routing" }).click();
    await page
      .getByLabel("Geo rule 1 destination URL")
      .fill("https://example.com/ng-landing");

    // Enable UTM builder & apply WhatsApp preset
    await page.getByRole("switch", { name: "Enable UTM builder" }).click();
    await page.getByRole("button", { name: "WhatsApp" }).click();
    await expect(page.getByTestId("utm-preview-url")).toContainText(
      "utm_source=whatsapp",
    );

    // Run "Test this link" simulator for NG -> should match geo + append UTM
    await page.getByRole("button", { name: "Simulate" }).click();
    await expect(page.getByTestId("rule-sim-result")).toContainText(
      "matched: geo",
    );
    await expect(page.getByTestId("rule-sim-result")).toContainText(
      "https://example.com/ng-landing",
    );

    // Save link
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId(`link-row-${smartAlias}`)).toBeVisible({
      timeout: 15_000,
    });

    // Verify live Edge redirect for NG country header
    const ngRes = await request.get(`${origin}/${smartAlias}`, {
      maxRedirects: 0,
      headers: { "x-vercel-ip-country": "NG" },
    });
    expect(ngRes.status()).toBe(302);
    expect(ngRes.headers()["location"]).toBe(
      "https://example.com/ng-landing?utm_source=whatsapp&utm_medium=messaging&utm_campaign=share",
    );

    // Verify live Edge redirect for iOS User-Agent (non-NG country)
    const iosRes = await request.get(`${origin}/${smartAlias}`, {
      maxRedirects: 0,
      headers: {
        "x-vercel-ip-country": "US",
        "user-agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
      },
    });
    expect(iosRes.status()).toBe(302);
    expect(iosRes.headers()["location"]).toBe(
      "https://example.com/ios-landing?utm_source=whatsapp&utm_medium=messaging&utm_campaign=share",
    );

    // Verify Advanced tab responsiveness on 360px mobile viewport
    await page.setViewportSize({ width: 360, height: 780 });
    await page.getByTestId("topbar-create-link-btn").click();
    await page.getByRole("tab", { name: "Advanced" }).click();
    await page.waitForTimeout(150);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(mobileOverflow).toBeLessThanOrEqual(2);

    await context.close();
  });

  test("enforces password protection end-to-end and exact click cap (10 of 50 concurrent requests)", async ({
    browser,
    baseURL,
    request,
  }) => {
    const origin = baseURL ?? "http://127.0.0.1:3000";
    const pwAlias = `p09-pw-${RUN_ID}`;
    const capAlias = `p09-cap-${RUN_ID}`;

    const context = await browser.newContext();
    await context.addCookies([
      {
        name: "authjs.session-token",
        value: userToken,
        url: origin,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    // 1. Create password-protected link
    const createPw = await context.request.post(`${origin}/api/v1/links`, {
      headers: { "Content-Type": "application/json", Origin: origin },
      data: {
        url: "https://example.com/secret-vault",
        alias: pwAlias,
        password: "open-sesame",
      },
    });
    expect(createPw.status()).toBe(201);

    // Unauthenticated hit redirects to /unlock/:code
    const lockedRes = await request.get(`${origin}/${pwAlias}`, {
      maxRedirects: 0,
    });
    expect(lockedRes.status()).toBe(302);
    expect(lockedRes.headers()["location"]).toBe(`/unlock/${pwAlias}`);

    // Wrong password -> 401
    const wrongPw = await request.post(`${origin}/api/unlock/${pwAlias}`, {
      headers: { "Content-Type": "application/json", Origin: origin },
      data: { password: "wrong-password" },
    });
    expect(wrongPw.status()).toBe(401);

    // Correct password via UI form on /unlock/:code -> unlocks and sets signed cookie
    const unlockContext = await browser.newContext();
    const unlockPage = await unlockContext.newPage();
    await unlockPage.goto(`${origin}/unlock/${pwAlias}`, {
      waitUntil: "networkidle",
    });
    await expect(
      unlockPage.getByRole("heading", { name: /Enter password to continue/i }),
    ).toBeVisible();

    // Prevent browser from leaving localhost after unlock redirect
    await unlockPage.route("https://example.com/**", (route) =>
      route.fulfill({ status: 200, body: "mock destination" }),
    );

    const [unlockApiRes] = await Promise.all([
      unlockPage.waitForResponse((r) => r.url().includes(`/api/unlock/${pwAlias}`)),
      (async () => {
        await unlockPage.getByLabel("Link password").fill("open-sesame");
        await unlockPage.getByRole("button", { name: "Unlock link" }).click();
      })(),
    ]);
    expect(unlockApiRes.status()).toBe(200);

    // Browser automatically follows /<pwAlias> with the HttpOnly cookie -> lands on destination!
    await unlockPage.waitForURL("https://example.com/secret-vault", {
      timeout: 15_000,
    });
    const cookies = await unlockContext.cookies(`${origin}/${pwAlias}`);
    const unlockCookie = cookies.find((c) => c.name === `unlock_${pwAlias}`);
    expect(unlockCookie).toBeDefined();
    expect(unlockCookie?.httpOnly).toBe(true);

    // Also confirm direct Edge GET with the signed cookie returns 302 to destination
    const unlockedRes = await request.get(`${origin}/${pwAlias}`, {
      maxRedirects: 0,
      headers: { Cookie: `${unlockCookie!.name}=${unlockCookie!.value}` },
    });
    expect(unlockedRes.status()).toBe(302);
    expect(unlockedRes.headers()["location"]).toBe(
      "https://example.com/secret-vault",
    );
    await unlockContext.close();

    // 2. Click cap concurrency test: 50 concurrent requests with maxClicks=10 -> exactly 10 redirects!
    const createCap = await context.request.post(`${origin}/api/v1/links`, {
      headers: { "Content-Type": "application/json", Origin: origin },
      data: {
        url: "https://example.com/flash-deal",
        alias: capAlias,
        maxClicks: 10,
        fallbackUrl: "https://example.com/deal-ended",
      },
    });
    expect(createCap.status()).toBe(201);

    const concurrent = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        request.get(`${origin}/${capAlias}?req=${i}`, { maxRedirects: 0 }),
      ),
    );
    const dealHits = concurrent.filter(
      (r) => r.headers()["location"] === "https://example.com/flash-deal",
    );
    const fallbackHits = concurrent.filter(
      (r) => r.headers()["location"] === "https://example.com/deal-ended",
    );
    expect(dealHits.length).toBe(10);
    expect(fallbackHits.length).toBe(40);

    await context.close();
  });

  test("imports 1,000-row CSV with accurate report, idempotent re-import, streamed CSV/JSON export, and /bot page", async ({
    browser,
    baseURL,
  }) => {
    const origin = baseURL ?? "http://127.0.0.1:3000";
    const context = await browser.newContext();
    await context.addCookies([
      {
        name: "authjs.session-token",
        value: userToken,
        url: origin,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    // Build 1,000 rows: 998 valid unique + 1 duplicate + 1 invalid URL
    const rows = [
      ...Array.from({ length: 998 }, (_, i) => ({
        rowNumber: i + 2,
        url: `https://example.com/csv-${RUN_ID}/${i}`,
        title: `CSV Link ${i}`,
        tags: [`batch-${RUN_ID}`],
      })),
      // Duplicate of row 2
      {
        rowNumber: 1000,
        url: `https://example.com/csv-${RUN_ID}/0`,
        title: "CSV Link 0",
        tags: [`batch-${RUN_ID}`],
      },
      // Bad URL
      {
        rowNumber: 1001,
        url: "javascript:alert(1)",
        title: "Bad Row",
      },
    ];

    const importRes = await context.request.post(`${origin}/api/v1/links/import`, {
      headers: { "Content-Type": "application/json", Origin: origin },
      data: { rows },
      timeout: 60_000,
    });
    expect(importRes.status()).toBe(200);
    const importJson = (await importRes.json()) as {
      summary: { total: number; created: number; skipped: number; errors: number };
      results: Array<{ status: string }>;
    };
    expect(importJson.summary).toEqual({
      total: 1000,
      created: 998,
      skipped: 1,
      errors: 1,
    });
    expect(importJson.results.length).toBe(1000);

    // Re-importing the first 5 rows skips them idempotently
    const replayRes = await context.request.post(`${origin}/api/v1/links/import`, {
      headers: { "Content-Type": "application/json", Origin: origin },
      data: { rows: rows.slice(0, 5) },
    });
    expect(replayRes.status()).toBe(200);
    const replayJson = (await replayRes.json()) as {
      summary: { created: number; skipped: number; errors: number };
    };
    expect(replayJson.summary.created).toBe(0);
    expect(replayJson.summary.skipped).toBe(5);

    // Streamed CSV & JSON exports
    const csvExport = await context.request.get(
      `${origin}/api/v1/links/export?format=csv`,
    );
    expect(csvExport.status()).toBe(200);
    expect(csvExport.headers()["content-type"]).toContain("text/csv");
    const csvText = await csvExport.text();
    expect(csvText).toContain(`https://example.com/csv-${RUN_ID}/0`);

    const jsonExport = await context.request.get(
      `${origin}/api/v1/links/export?format=json`,
    );
    expect(jsonExport.status()).toBe(200);
    const jsonData = (await jsonExport.json()) as {
      links: Array<{ long_url: string }>;
    };
    expect(jsonData.links.length).toBeGreaterThanOrEqual(998);

    // Visit /dashboard/import and /bot pages
    const page = await context.newPage();
    await page.goto(`${origin}/dashboard/import`, {
      waitUntil: "domcontentloaded",
    });
    await expect(
      page.getByRole("heading", { name: /Bulk Import & Export/i }),
    ).toBeVisible();

    await page.goto(`${origin}/bot`, { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /About SJRShortBot/i }),
    ).toBeVisible();

    await context.close();
  });
});

