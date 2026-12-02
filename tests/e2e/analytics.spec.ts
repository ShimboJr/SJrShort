import crypto from "node:crypto";
import { config as loadEnv } from "dotenv";
import { expect, test } from "@playwright/test";
import { Redis } from "@upstash/redis";
import { encode } from "next-auth/jwt";
import postgres from "postgres";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

const RUN_ID = crypto.randomBytes(3).toString("hex");
const USER_A = {
  id: crypto.randomUUID(),
  email: `e2e-p06-a-${RUN_ID}@example.com`,
  name: "E2E Analytics A",
};
const USER_B = {
  id: crypto.randomUUID(),
  email: `e2e-p06-b-${RUN_ID}@example.com`,
  name: "E2E Analytics B",
};
const LINK_ALIAS = `p06-e2e-${RUN_ID}`;

let userAToken = "";
let userBToken = "";

function createDbSql() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required for E2E setup");
  return postgres(url, { prepare: false, ssl: "require", max: 1 });
}

async function mintSessionToken(user: {
  id: string;
  email: string;
  name: string;
}): Promise<string> {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is required for E2E auth setup");

  return encode({
    secret,
    salt: "authjs.session-token",
    token: {
      id: user.id,
      sub: user.id,
      email: user.email,
      name: user.name,
      picture: null,
      role: "user",
    },
  });
}

test.beforeAll(async () => {
  const sql = createDbSql();
  try {
    await sql`
      INSERT INTO users (id, email, name, role, status)
      VALUES
        (${USER_A.id}, ${USER_A.email}, ${USER_A.name}, 'user', 'active'),
        (${USER_B.id}, ${USER_B.email}, ${USER_B.name}, 'user', 'active')
    `;
  } finally {
    await sql.end();
  }

  userAToken = await mintSessionToken(USER_A);
  userBToken = await mintSessionToken(USER_B);
});

test.afterAll(async () => {
  const sql = createDbSql();
  try {
    await sql`DELETE FROM users WHERE id IN (${USER_A.id}, ${USER_B.id})`;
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
    await redis.del(`l:${LINK_ALIAS}`, `l404:${LINK_ALIAS}`);
  }
});

test.describe("P06 — Click Pipeline & Analytics E2E", () => {
  test("click short link -> flush -> visible stats in overview & detail pages, CSV export, settings notifications, responsive 360px/1440px, and User B 404 isolation", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const origin = baseURL ?? "http://localhost:3095";
    const hostname = new URL(origin).hostname;
    const cronSecret = process.env.CRON_SECRET ?? "";

    const contextA = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    await contextA.addCookies([
      {
        name: "authjs.session-token",
        value: userAToken,
        domain: hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const contextB = await browser.newContext({
      viewport: { width: 1280, height: 860 },
    });
    await contextB.addCookies([
      {
        name: "authjs.session-token",
        value: userBToken,
        domain: hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const page = await contextA.newPage();

    try {
      // 1. User A creates a short link
      const createRes = await contextA.request.post(`${origin}/api/v1/links`, {
        data: {
          url: "https://example.com/p06-analytics-target",
          title: "Analytics Showcase Link",
          alias: LINK_ALIAS,
        },
      });
      expect(createRes.status()).toBe(201);
      const created = (await createRes.json()) as { id: number; code: string };

      // 2. Simulate 2 real clicks (1 normal link, 1 ?qr=1 scan) against the Edge redirect route
      const click1 = await contextA.request.get(`${origin}/${LINK_ALIAS}`, {
        maxRedirects: 0,
        headers: {
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
          referer: "https://github.com/sjr-short",
          "x-vercel-ip-country": "US",
          "x-vercel-ip-city": "New%20York",
        },
      });
      expect(click1.status()).toBe(302);

      const click2 = await contextA.request.get(
        `${origin}/${LINK_ALIAS}?qr=1`,
        {
          maxRedirects: 0,
          headers: {
            "user-agent":
              "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148 Safari/604.1",
            "x-vercel-ip-country": "GB",
            "x-vercel-ip-city": "London",
          },
        },
      );
      expect(click2.status()).toBe(302);

      // Give fire-and-forget after() a short moment to complete XADD
      await page.waitForTimeout(800);

      // 3. Trigger flush-clicks cron endpoint with Bearer CRON_SECRET
      const flushRes = await contextA.request.post(
        `${origin}/api/cron/flush-clicks`,
        {
          headers: {
            Authorization: `Bearer ${cronSecret}`,
          },
        },
      );
      const flushBodyText = await flushRes.text();
      expect(flushRes.status(), `Flush failed: ${flushBodyText}`).toBe(200);
      const flushMetrics = JSON.parse(flushBodyText) as {
        processed: number;
        insertedEvents: number;
        errors: string[];
      };
      expect(flushMetrics.errors).toEqual([]);
      expect(flushMetrics.processed).toBeGreaterThanOrEqual(2);

      // 4. Verify /api/health reports lastFlushAt & streamLag
      const healthRes = await contextA.request.get(`${origin}/api/health`);
      expect(healthRes.status()).toBe(200);
      const health = (await healthRes.json()) as {
        status: string;
        lastFlushAt: string | null;
        streamLag: number;
      };
      expect(health.status).toBe("ok");
      expect(health.lastFlushAt).toBeTruthy();
      expect(typeof health.streamLag).toBe("number");

      // 5. Verify User B cannot read User A's link stats or CSV export (404)
      const bStats = await contextB.request.get(
        `${origin}/api/v1/links/${created.id}/stats?range=7d`,
      );
      expect(bStats.status()).toBe(404);

      const bCsv = await contextB.request.get(
        `${origin}/api/v1/links/${created.id}/export.csv`,
      );
      expect(bCsv.status()).toBe(404);

      // 6. Visit Analytics Overview page (/dashboard/analytics) at 1440px
      await page.goto(`${origin}/dashboard/analytics`);
      await expect(
        page.getByRole("heading", { name: "Click Analytics" }),
      ).toBeVisible();
      await expect(page.getByTestId("overview-kpi-clicks")).toContainText("2");
      await expect(page.getByTestId(`top-link-${LINK_ALIAS}`)).toBeVisible();

      // 7. Navigate to Link Detail page (/dashboard/links/[id])
      await page.goto(`${origin}/dashboard/links/${created.id}`);
      await expect(
        page.getByRole("heading", { name: "Analytics Showcase Link" }),
      ).toBeVisible();
      await expect(page.getByTestId("detail-kpi-clicks")).toContainText("2");
      await expect(page.getByText("QR scans vs Direct links")).toBeVisible();
      await expect(page.getByText("Activity heatmap (24 × 7)")).toBeVisible();
      await expect(page.getByText("github.com")).toBeVisible();

      // Verify Export CSV download
      const csvDownloadPromise = page.waitForEvent("download");
      await page.getByTestId("export-csv-aggregates-btn").click();
      const csvDownload = await csvDownloadPromise;
      expect(csvDownload.suggestedFilename()).toBe(
        `sjr-${LINK_ALIAS}-aggregates.csv`,
      );

      // 8. Check responsiveness at 360px (zero horizontal scroll & chart min-height >= 220px)
      await page.setViewportSize({ width: 360, height: 844 });
      await page.goto(`${origin}/dashboard/links/${created.id}`);
      await expect(page.getByTestId("detail-kpi-clicks")).toBeVisible();

      const overflow360 = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow360).toBeLessThanOrEqual(0);

      const chartBox = await page
        .getByRole("img", { name: /Clicks over time area chart/i })
        .boundingBox();
      expect(chartBox?.height ?? 0).toBeGreaterThanOrEqual(220);

      // 9. Verify Settings notification switches are enabled & persist via API
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto(`${origin}/dashboard/settings`);
      const milestoneSwitch = page.getByRole("switch", {
        name: /Link click milestones/i,
      });
      await expect(milestoneSwitch).toBeEnabled();
      await milestoneSwitch.click();
      await expect(
        page.getByText("Notification preferences saved"),
      ).toBeVisible();
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});

