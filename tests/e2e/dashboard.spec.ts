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
  email: `e2e-user-a-${RUN_ID}@example.com`,
  name: "E2E User A",
};
const USER_B = {
  id: crypto.randomUUID(),
  email: `e2e-user-b-${RUN_ID}@example.com`,
  name: "E2E User B",
};

const ALIAS_PRIMARY = `e2e-p05-${RUN_ID}`;
const ALIAS_SECONDARY = `e2e-p05b-${RUN_ID}`;
const createdCodesToCleanup: string[] = [ALIAS_PRIMARY, ALIAS_SECONDARY];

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
    // Cascade deletes links, tags, link_tags owned by these temporary users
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
    const keys = createdCodesToCleanup.flatMap((code) => [
      `l:${code}`,
      `l404:${code}`,
    ]);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  }
});

test.describe("P05 — Authenticated Dashboard E2E", () => {
  test("create link with alias check & tag, edit destination with immediate edge redirect update, bulk archive, QR Studio download, mobile card list, delete, and user A vs user B 404 isolation", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const origin = baseURL ?? "http://localhost:3095";
    const hostname = new URL(origin).hostname;

    const contextA = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      permissions: ["clipboard-read", "clipboard-write"],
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
      // 1. Load /dashboard (authenticated as User A)
      await page.goto(`${origin}/dashboard`);
      await expect(
        page.getByRole("heading", { name: "Links", exact: true }),
      ).toBeVisible();

      // 2. Open Create link sheet & test alias availability (reserved -> available)
      await page.getByTestId("topbar-create-link-btn").click();
      await expect(
        page.getByRole("heading", { name: "Create link" }),
      ).toBeVisible();

      await page
        .locator("#editor-long-url")
        .fill("https://example.com/p05-initial-target");
      await page.locator("#editor-title").fill("P05 Launch Link");

      // Reserved alias check
      await page.locator("#editor-alias").fill("admin");
      await expect(page.getByTestId("alias-availability-status")).toContainText(
        /reserved/i,
      );

      // Available alias check
      await page.locator("#editor-alias").fill(ALIAS_PRIMARY);
      await expect(page.getByTestId("alias-availability-status")).toContainText(
        /available/i,
      );

      // Create tag on-type
      await page.locator("#editor-tags-input").fill("launch-e2e");
      await page
        .getByRole("button", { name: /Create “launch-e2e”/i })
        .click();
      await expect(
        page.getByRole("button", { name: "Remove tag launch-e2e" }),
      ).toBeVisible();

      // Submit creation
      await page.getByRole("button", { name: "Save", exact: true }).click();

      // Verify row appears in desktop table
      const primaryRow = page.getByTestId(`link-row-${ALIAS_PRIMARY}`);
      await expect(primaryRow).toBeVisible();
      await expect(primaryRow).toContainText("P05 Launch Link");
      await expect(primaryRow).toContainText("launch-e2e");

      // Create a second link via User A API for bulk archive + delete tests
      const createSecondRes = await contextA.request.post(
        `${origin}/api/v1/links`,
        {
          data: {
            url: "https://example.com/p05-second-target",
            title: "Second Link",
            alias: ALIAS_SECONDARY,
          },
        },
      );
      expect(createSecondRes.status()).toBe(201);
      const secondLink = (await createSecondRes.json()) as {
        id: number;
        code: string;
      };

      // Fetch primary link ID for access-control check
      const listRes = await contextA.request.get(
        `${origin}/api/v1/links?query=${encodeURIComponent(ALIAS_PRIMARY)}`,
      );
      expect(listRes.status()).toBe(200);
      const listPayload = (await listRes.json()) as {
        items: Array<{ id: number; code: string }>;
      };
      const primaryLinkId = listPayload.items.find(
        (i) => i.code === ALIAS_PRIMARY,
      )?.id;
      expect(primaryLinkId).toBeTruthy();

      // 3. Access-control isolation: User B MUST receive 404 on User A's link (GET, PATCH, DELETE)
      const bGet = await contextB.request.get(
        `${origin}/api/v1/links/${primaryLinkId}`,
      );
      expect(bGet.status()).toBe(404);

      const bPatch = await contextB.request.patch(
        `${origin}/api/v1/links/${primaryLinkId}`,
        { data: { title: "Hijacked" } },
      );
      expect(bPatch.status()).toBe(404);

      const bDelete = await contextB.request.delete(
        `${origin}/api/v1/links/${primaryLinkId}`,
      );
      expect(bDelete.status()).toBe(404);

      // 4. Verify taken alias check in Create sheet
      await page.getByTestId("topbar-create-link-btn").click();
      await page.locator("#editor-alias").fill(ALIAS_PRIMARY);
      await expect(page.getByTestId("alias-availability-status")).toContainText(
        /already taken/i,
      );
      // Clear alias so sheet closes cleanly without dirty confirm
      await page.locator("#editor-alias").fill("");
      await page.keyboard.press("Escape");

      // 5. Edit destination via Edit sheet -> verify Edge redirect reflects new destination immediately
      await page
        .getByRole("button", { name: `Actions for ${ALIAS_PRIMARY}` })
        .click();
      await page.getByRole("menuitem", { name: "Edit" }).click();
      await expect(
        page.getByRole("heading", { name: "Edit link" }),
      ).toBeVisible();

      await page
        .locator("#editor-long-url")
        .fill("https://example.com/p05-updated-immediately");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Edit link" }),
      ).toHaveCount(0);

      // Immediately hit Edge redirect route (no redirects followed)
      const edgeRes = await contextA.request.get(`${origin}/${ALIAS_PRIMARY}`, {
        maxRedirects: 0,
      });
      expect(edgeRes.status()).toBe(302);
      expect(edgeRes.headers()["location"]).toBe(
        "https://example.com/p05-updated-immediately",
      );

      // Verify ?qr=1 redirects to the exact destination without leaking qr=1
      const qrEdgeRes = await contextA.request.get(
        `${origin}/${ALIAS_PRIMARY}?qr=1`,
        { maxRedirects: 0 },
      );
      expect(qrEdgeRes.status()).toBe(302);
      expect(qrEdgeRes.headers()["location"]).toBe(
        "https://example.com/p05-updated-immediately",
      );

      // 6. Bulk archive on the second link
      await page.reload();
      const secondaryRow = page.getByTestId(`link-row-${ALIAS_SECONDARY}`);
      await expect(secondaryRow).toBeVisible();

      await page.getByRole("checkbox", { name: `Select ${ALIAS_SECONDARY}` }).click();
      const bulkBar = page.getByTestId("bulk-action-bar");
      await expect(bulkBar).toBeVisible();
      await bulkBar.getByRole("button", { name: "Archive" }).click();

      // Verify status badge updated to archived (CSS-capitalized)
      await expect(secondaryRow).toContainText(/archived/i);

      // 7. Delete the second link via confirm dialog
      await page
        .getByRole("button", { name: `Actions for ${ALIAS_SECONDARY}` })
        .click();
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await expect(
        page.getByRole("heading", { name: "Delete link permanently?" }),
      ).toBeVisible();
      await page
        .getByLabel("Confirm link code to delete")
        .fill(ALIAS_SECONDARY);
      await page.getByRole("button", { name: "Delete permanently" }).click();
      await expect(secondaryRow).toHaveCount(0);
      expect(secondLink.id).toBeGreaterThan(0);

      // 8. QR Studio page: contrast warning, PNG & SVG downloads, save style
      await page.goto(`${origin}/dashboard/qr`);
      await expect(
        page.getByRole("heading", { name: "QR Codes" }),
      ).toBeVisible();
      await page.getByTestId(`open-qr-studio-${ALIAS_PRIMARY}`).click();
      await expect(
        page.getByRole("heading", { name: "QR Studio" }),
      ).toBeVisible();

      // Trigger low-contrast warning (< 3:1)
      const fgHexInput = page.getByLabel("Foreground hex color");
      await fgHexInput.fill("#E2E8F0");
      await expect(page.getByRole("alert")).toContainText(/low contrast/i);

      // Restore high-contrast foreground and download PNG & SVG
      await fgHexInput.fill("#0F172A");
      const pngPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: "PNG", exact: true }).click();
      const pngDownload = await pngPromise;
      expect(pngDownload.suggestedFilename()).toBe(`sjr-${ALIAS_PRIMARY}.png`);

      const svgPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: "SVG", exact: true }).click();
      const svgDownload = await svgPromise;
      expect(svgDownload.suggestedFilename()).toBe(`sjr-${ALIAS_PRIMARY}.svg`);

      await page.getByRole("button", { name: "Save style" }).click();
      await page.keyboard.press("Escape");

      // 9. Secondary dashboard pages render cleanly
      await page.goto(`${origin}/dashboard/settings`);
      await expect(
        page.getByRole("heading", { name: "Settings" }),
      ).toBeVisible();
      await expect(page.getByText(USER_A.email)).toBeVisible();

      await page.goto(`${origin}/dashboard/developers`);
      await expect(
        page.getByRole("heading", { name: /Developers/i }),
      ).toBeVisible();

      await page.goto(`${origin}/dashboard/analytics`);
      await expect(
        page.getByRole("heading", { name: /Click Analytics/i }),
      ).toBeVisible();

      // 10. Mobile card list (<md at 390px) with zero horizontal scroll
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${origin}/dashboard`);
      const mobileList = page.getByTestId("mobile-links-card-list");
      await expect(mobileList).toBeVisible();
      await expect(mobileList).toContainText(ALIAS_PRIMARY);

      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
