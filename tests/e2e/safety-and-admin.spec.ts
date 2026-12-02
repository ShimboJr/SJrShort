import crypto from "node:crypto";
import { config as loadEnv } from "dotenv";
import { expect, test } from "@playwright/test";
import { Redis } from "@upstash/redis";
import { encode } from "next-auth/jwt";
import postgres from "postgres";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

const RUN_ID = crypto.randomBytes(3).toString("hex");
const ADMIN_USER = {
  id: crypto.randomUUID(),
  email: `e2e-p07-admin-${RUN_ID}@example.com`,
  name: "E2E Admin",
  role: "admin" as const,
};
const REGULAR_USER = {
  id: crypto.randomUUID(),
  email: `e2e-p07-user-${RUN_ID}@example.com`,
  name: "E2E Regular User",
  role: "user" as const,
};

const BLOCK_DOMAIN = `e2e-blk-${RUN_ID}.example`;
const BLOCK_LINK_ALIAS = `p07-blk-${RUN_ID}`;

let adminToken = "";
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
      VALUES
        (${ADMIN_USER.id}, ${ADMIN_USER.email}, ${ADMIN_USER.name}, 'admin', 'active'),
        (${REGULAR_USER.id}, ${REGULAR_USER.email}, ${REGULAR_USER.name}, 'user', 'active')
    `;
  } finally {
    await sql.end();
  }

  adminToken = await mintSessionToken(ADMIN_USER);
  userToken = await mintSessionToken(REGULAR_USER);
});

test.afterAll(async () => {
  const sql = createDbSql();
  try {
    await sql`DELETE FROM blocked_domains WHERE domain = ${BLOCK_DOMAIN}`;
    await sql`DELETE FROM audit_log WHERE actor_id = ${ADMIN_USER.id}::uuid OR target_id = ${BLOCK_DOMAIN}`;
    await sql`DELETE FROM users WHERE id IN (${ADMIN_USER.id}, ${REGULAR_USER.id})`;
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
    await redis.srem("blocked:domains", BLOCK_DOMAIN);
    await redis.del("blocked:domains:synced", `l:${BLOCK_LINK_ALIAS}`, `l404:${BLOCK_LINK_ALIAS}`);
  }
});

test.describe("P07 — Abuse Protection, Security Hardening & Admin Console E2E", () => {
  test("rejects documented test-malware URL, enforces admin 404 matrix, propagates domain block to Edge redirect immediately, renders responsive Admin Console, and serves security headers + security.txt", async ({
    browser,
    baseURL,
    request,
  }) => {
    test.setTimeout(120_000);
    const origin = baseURL ?? "http://localhost:3095";
    const hostname = new URL(origin).hostname;

    const adminContext = await browser.newContext({
      viewport: { width: 1280, height: 860 },
    });
    await adminContext.addCookies([
      {
        name: "authjs.session-token",
        value: adminToken,
        domain: hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const userContext = await browser.newContext({
      viewport: { width: 1280, height: 860 },
    });
    await userContext.addCookies([
      {
        name: "authjs.session-token",
        value: userToken,
        domain: hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const adminPage = await adminContext.newPage();

    try {
      // 1. Security headers & /.well-known/security.txt
      const homeRes = await request.get(`${origin}/`);
      expect(homeRes.status()).toBe(200);
      expect(homeRes.headers()["x-content-type-options"]).toBe("nosniff");
      expect(homeRes.headers()["referrer-policy"]).toBe(
        "strict-origin-when-cross-origin",
      );
      expect(homeRes.headers()["content-security-policy"]).toContain(
        "frame-ancestors 'none'",
      );

      const secTxtRes = await request.get(`${origin}/.well-known/security.txt`);
      expect(secTxtRes.status()).toBe(200);
      const secTxt = await secTxtRes.text();
      expect(secTxt).toContain("Contact: mailto:");
      expect(secTxt).toContain("Canonical:");

      // 2. Submitting Google's documented test-malware URL is rejected immediately (UNSAFE_URL)
      const malwareRes = await userContext.request.post(
        `${origin}/api/v1/links`,
        {
          data: {
            url: "https://testsafebrowsing.appspot.com/s/malware.html",
          },
        },
      );
      expect(malwareRes.status()).toBe(400);
      const malwareBody = (await malwareRes.json()) as {
        error?: { code?: string };
      };
      expect(malwareBody.error?.code).toBe("UNSAFE_URL");

      // 3. Admin authorization matrix: anonymous & regular user get 404 (NOT 403)
      expect((await request.get(`${origin}/admin`)).status()).toBe(404);
      expect((await request.get(`${origin}/api/v1/admin/overview`)).status()).toBe(
        404,
      );

      expect((await userContext.request.get(`${origin}/admin`)).status()).toBe(
        404,
      );
      expect(
        (await userContext.request.get(`${origin}/api/v1/admin/overview`)).status(),
      ).toBe(404);
      expect(
        (await userContext.request.get(`${origin}/api/v1/admin/audit`)).status(),
      ).toBe(404);

      // 4. Create active link to a subdomain, then block root domain via Admin API
      //    and verify Edge redirect immediately serves /blocked/<code>!
      const createSubRes = await userContext.request.post(
        `${origin}/api/v1/links`,
        {
          data: {
            url: `https://sub.${BLOCK_DOMAIN}/landing`,
            title: "Subdomain Target",
            alias: BLOCK_LINK_ALIAS,
          },
        },
      );
      expect(createSubRes.status()).toBe(201);

      const blockDomainRes = await adminContext.request.post(
        `${origin}/api/v1/admin/blocklist`,
        {
          data: {
            list: "blocklist",
            domains: BLOCK_DOMAIN,
            reason: "E2E domain block propagation test",
          },
        },
      );
      expect(blockDomainRes.status()).toBe(201);
      const blockSummary = (await blockDomainRes.json()) as {
        affectedLinks: number;
      };
      expect(blockSummary.affectedLinks).toBeGreaterThanOrEqual(1);

      // Immediately hit Edge redirect route -> MUST redirect to /blocked/<code>!
      const edgeAfterBlock = await request.get(`${origin}/${BLOCK_LINK_ALIAS}`, {
        maxRedirects: 0,
      });
      expect(edgeAfterBlock.status()).toBe(302);
      expect(edgeAfterBlock.headers()["location"]).toBe(
        `/blocked/${BLOCK_LINK_ALIAS}`,
      );

      // Creating a new link to another subdomain of BLOCK_DOMAIN is rejected immediately
      const newSubRes = await userContext.request.post(
        `${origin}/api/v1/links`,
        {
          data: {
            url: `https://other.${BLOCK_DOMAIN}/page`,
          },
        },
      );
      expect(newSubRes.status()).toBe(400);
      const newSubBody = (await newSubRes.json()) as {
        error?: { code?: string };
      };
      expect(newSubBody.error?.code).toBe("BLOCKED_DOMAIN");

      // 5. Admin Console UI loads cleanly for admin across all tabs + mobile 360px
      await adminPage.goto(`${origin}/admin`);
      await expect(adminPage.getByText("SJr Short Admin")).toBeVisible();
      await expect(adminPage.getByText("System Health")).toBeVisible();

      await adminPage.getByTestId("admin-tab-blocklist").click();
      await expect(adminPage.getByText(BLOCK_DOMAIN)).toBeVisible();

      await adminPage.getByTestId("admin-tab-audit").click();
      await expect(adminPage.getByText("domain.block").first()).toBeVisible();

      await adminPage.getByTestId("admin-tab-settings").click();
      await expect(
        adminPage.getByText("Rate-limit budgets (read-only)"),
      ).toBeVisible();

      // Verify zero horizontal overflow at 360px
      await adminPage.setViewportSize({ width: 360, height: 844 });
      await adminPage.getByTestId("admin-tab-overview").click();
      await expect(adminPage.getByText("System Health")).toBeVisible();
      const overflow360 = await adminPage.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow360).toBeLessThanOrEqual(0);
    } finally {
      await adminContext.close();
      await userContext.close();
    }
  });
});

