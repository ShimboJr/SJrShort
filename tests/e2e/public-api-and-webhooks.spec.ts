import crypto from "node:crypto";
import { config as loadEnv } from "dotenv";
import { expect, test } from "@playwright/test";
import { encode } from "next-auth/jwt";
import postgres from "postgres";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

const RUN_ID = crypto.randomBytes(3).toString("hex");
const DEV_USER = {
  id: crypto.randomUUID(),
  email: `e2e-p08-dev-${RUN_ID}@example.com`,
  name: "E2E Developer",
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
      VALUES (${DEV_USER.id}, ${DEV_USER.email}, ${DEV_USER.name}, 'user', 'active')
    `;
  } finally {
    await sql.end();
  }

  userToken = await mintSessionToken(DEV_USER);
});

test.afterAll(async () => {
  const sql = createDbSql();
  try {
    await sql`DELETE FROM users WHERE id = ${DEV_USER.id}`;
  } finally {
    await sql.end();
  }
});

test.describe("P08 — Public REST API, API Keys, Webhooks & /api-docs E2E", () => {
  test("creates API key in /dashboard/developers UI, uses it via Bearer auth, enforces scopes, idempotency, CORS, bulk-create & revocation", async ({
    browser,
    baseURL,
    request,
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

    const page = await context.newPage();
    await page.goto(`${origin}/dashboard/developers`, {
      waitUntil: "domcontentloaded",
    });

    await expect(
      page.getByRole("heading", { name: "Developers" }),
    ).toBeVisible();
    await expect(page.getByText("API Usage & Rate Limits")).toBeVisible();

    // Open Create API key dialog
    await page.getByRole("button", { name: "Create API key" }).click();
    await page.getByLabel("Key name").fill(`E2E Full Key ${RUN_ID}`);
    await page.getByRole("button", { name: "Generate key" }).click();

    // Verify one-time key reveal & checkbox gate
    const revealedInput = page.getByTestId("revealed-api-key");
    await expect(revealedInput).toBeVisible();
    const fullApiKey = await revealedInput.inputValue();
    expect(fullApiKey).toMatch(/^sjr_live_[A-Za-z0-9]{32}$/);

    const doneBtn = page.getByRole("button", { name: "Done" });
    await expect(doneBtn).toBeDisabled();

    await page.getByTestId("confirm-key-stored").click();
    await expect(doneBtn).toBeEnabled();
    await doneBtn.click();

    // Confirm key appears in table with prefix only (plaintext not displayed)
    await expect(page.getByText(`E2E Full Key ${RUN_ID}`).first()).toBeVisible();
    await expect(
      page.getByText(`${fullApiKey.slice(0, 12)}••••••••`).first(),
    ).toBeVisible();

    // Assert plaintext key is NEVER stored in Postgres
    const sql = createDbSql();
    try {
      const rows = await sql`
        SELECT prefix, key_hash FROM api_keys WHERE user_id = ${DEV_USER.id}::uuid
      `;
      expect(rows.length).toBeGreaterThanOrEqual(1);
      for (const r of rows) {
        expect(r.prefix).toBe(fullApiKey.slice(0, 12));
        expect(r.key_hash).not.toBe(fullApiKey);
        expect(String(r.key_hash)).toMatch(/^[0-9a-f]{64}$/);
      }
    } finally {
      await sql.end();
    }

    // --- Cookie-free Bearer API calls (cURL equivalent) ---
    const idemKey = `e2e-idem-${RUN_ID}`;
    const createRes = await request.post(`${origin}/api/v1/links`, {
      headers: {
        Authorization: `Bearer ${fullApiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idemKey,
      },
      data: {
        url: "https://example.com/p08-api-test",
        title: "P08 API Link",
        tags: [`api-${RUN_ID}`],
      },
    });
    expect(createRes.status()).toBe(201);
    expect(createRes.headers()["access-control-allow-origin"]).toBe("*");
    expect(createRes.headers()["x-ratelimit-limit"]).toBe("60");
    expect(Number(createRes.headers()["x-ratelimit-remaining"])).toBeLessThan(60);

    const createdLink = (await createRes.json()) as {
      id: number;
      code: string;
      short_url: string;
      long_url: string;
      title: string;
      status: string;
      tags: string[];
      created_at: string;
      expires_at: string | null;
      click_count: number;
    };
    expect(createdLink.code).toBeTruthy();
    expect(createdLink.short_url).toContain(`/${createdLink.code}`);
    expect(createdLink.long_url).toBe("https://example.com/p08-api-test");
    expect(createdLink.tags).toContain(`api-${RUN_ID}`);
    expect(createdLink.click_count).toBe(0);

    // Idempotency replay returns identical link without creating a duplicate
    const replayRes = await request.post(`${origin}/api/v1/links`, {
      headers: {
        Authorization: `Bearer ${fullApiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idemKey,
      },
      data: {
        url: "https://example.com/p08-api-test",
        title: "P08 API Link",
        tags: [`api-${RUN_ID}`],
      },
    });
    expect(replayRes.status()).toBe(201);
    expect(replayRes.headers()["idempotent-replayed"]).toBe("true");
    const replayedLink = (await replayRes.json()) as { id: number; code: string };
    expect(replayedLink.id).toBe(createdLink.id);
    expect(replayedLink.code).toBe(createdLink.code);

    // GET /api/v1/links -> { data, next_cursor }
    const listRes = await request.get(`${origin}/api/v1/links`, {
      headers: { Authorization: `Bearer ${fullApiKey}` },
    });
    expect(listRes.status()).toBe(200);
    expect(listRes.headers()["access-control-allow-origin"]).toBe("*");
    const listJson = (await listRes.json()) as {
      data: Array<{ code: string }>;
      next_cursor: string | null;
    };
    expect(listJson.data.some((l) => l.code === createdLink.code)).toBe(true);

    // GET + PATCH by :code
    const getByCodeRes = await request.get(
      `${origin}/api/v1/links/${createdLink.code}`,
      { headers: { Authorization: `Bearer ${fullApiKey}` } },
    );
    expect(getByCodeRes.status()).toBe(200);

    const patchByCodeRes = await request.patch(
      `${origin}/api/v1/links/${createdLink.code}`,
      {
        headers: {
          Authorization: `Bearer ${fullApiKey}`,
          "Content-Type": "application/json",
        },
        data: { title: "P08 Updated via Code" },
      },
    );
    expect(patchByCodeRes.status()).toBe(200);
    const patched = (await patchByCodeRes.json()) as { title: string };
    expect(patched.title).toBe("P08 Updated via Code");

    // GET /api/v1/links/:code/stats and /api/v1/stats/overview
    const statsRes = await request.get(
      `${origin}/api/v1/links/${createdLink.code}/stats?range=7d`,
      { headers: { Authorization: `Bearer ${fullApiKey}` } },
    );
    expect(statsRes.status()).toBe(200);

    const overviewRes = await request.get(
      `${origin}/api/v1/stats/overview?range=7d`,
      { headers: { Authorization: `Bearer ${fullApiKey}` } },
    );
    expect(overviewRes.status()).toBe(200);

    // Bulk create with partial failure
    const bulkRes = await request.post(`${origin}/api/v1/links/bulk-create`, {
      headers: {
        Authorization: `Bearer ${fullApiKey}`,
        "Content-Type": "application/json",
      },
      data: {
        items: [
          { url: "https://example.com/bulk-good", title: "Bulk Good" },
          { url: "javascript:alert(1)", title: "Bulk Bad" },
        ],
      },
    });
    expect(bulkRes.status()).toBe(200);
    const bulkJson = (await bulkRes.json()) as {
      data: Array<{ index: number; link: { code: string } }>;
      errors: Array<{ index: number; code: string; url: string }>;
      summary: { total: number; succeeded: number; failed: number };
    };
    expect(bulkJson.summary.total).toBe(2);
    expect(bulkJson.summary.succeeded).toBe(1);
    expect(bulkJson.summary.failed).toBe(1);
    expect(bulkJson.data[0]?.index).toBe(0);
    expect(bulkJson.errors[0]?.index).toBe(1);

    // DELETE by :code
    const delRes = await request.delete(
      `${origin}/api/v1/links/${createdLink.code}`,
      { headers: { Authorization: `Bearer ${fullApiKey}` } },
    );
    expect(delRes.status()).toBe(200);

    // --- Scope enforcement + Revocation + CORS with Cookie ---
    const readOnlyCreate = await context.request.post(`${origin}/api/v1/keys`, {
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
      },
      data: {
        name: `Read-Only Key ${RUN_ID}`,
        scopes: ["links:read"],
      },
    });
    expect(readOnlyCreate.status()).toBe(201);
    const readOnlyPayload = (await readOnlyCreate.json()) as {
      item: { id: number };
      key: string;
    };

    // Allowed: links:read
    const roList = await request.get(`${origin}/api/v1/links`, {
      headers: { Authorization: `Bearer ${readOnlyPayload.key}` },
    });
    expect(roList.status()).toBe(200);

    // Denied: links:write
    const roWrite = await request.post(`${origin}/api/v1/links`, {
      headers: {
        Authorization: `Bearer ${readOnlyPayload.key}`,
        "Content-Type": "application/json",
      },
      data: { url: "https://example.com/should-fail" },
    });
    expect(roWrite.status()).toBe(403);
    const roWriteJson = (await roWrite.json()) as { error: { code: string } };
    expect(roWriteJson.error.code).toBe("INSUFFICIENT_SCOPE");

    // Denied: stats:read
    const roStats = await request.get(`${origin}/api/v1/stats/overview`, {
      headers: { Authorization: `Bearer ${readOnlyPayload.key}` },
    });
    expect(roStats.status()).toBe(403);

    // CORS * is NOT emitted when a Cookie header is also sent
    const withCookieCors = await request.get(`${origin}/api/v1/links`, {
      headers: {
        Authorization: `Bearer ${readOnlyPayload.key}`,
        Cookie: "some=cookie",
      },
    });
    expect(withCookieCors.status()).toBe(200);
    expect(withCookieCors.headers()["access-control-allow-origin"]).toBeUndefined();

    // Revoke read-only key -> subsequent request gets 401
    const revokeRes = await context.request.delete(
      `${origin}/api/v1/keys/${readOnlyPayload.item.id}`,
      { headers: { Origin: origin } },
    );
    expect(revokeRes.status()).toBe(200);

    const revokedCall = await request.get(`${origin}/api/v1/links`, {
      headers: { Authorization: `Bearer ${readOnlyPayload.key}` },
    });
    expect(revokedCall.status()).toBe(401);
    const revokedJson = (await revokedCall.json()) as { error: { code: string } };
    expect(revokedJson.error.code).toBe("INVALID_API_KEY");

    // --- Webhook SSRF rejection ---
    for (const badUrl of [
      "http://example.com/webhook",
      "https://127.0.0.1/webhook",
      "https://localhost/webhook",
    ]) {
      const hookRes = await context.request.post(`${origin}/api/v1/webhooks`, {
        headers: { "Content-Type": "application/json", Origin: origin },
        data: { url: badUrl, events: ["link.created"] },
      });
      expect(hookRes.status(), `expected SSRF rejection for ${badUrl}`).toBe(400);
    }

    await context.close();
  });

  test("serves OpenAPI 3.1 JSON and renders interactive /api-docs cleanly on desktop and mobile", async ({
    page,
    request,
    baseURL,
  }) => {
    const origin = baseURL ?? "http://127.0.0.1:3000";

    const specRes = await request.get(`${origin}/api/v1/openapi.json`);
    expect(specRes.status()).toBe(200);
    const spec = (await specRes.json()) as {
      openapi: string;
      paths: Record<string, unknown>;
    };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/api/v1/links"]).toBeDefined();
    expect(spec.paths["/api/v1/links/bulk-create"]).toBeDefined();

    // Desktop 1280px
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${origin}/api-docs`, { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /SJR Short API Reference/i }),
    ).toBeVisible();
    await expect(page.getByText("/api/v1/links").first()).toBeVisible();

    // Switch code tab to Python
    await page.getByRole("button", { name: "Python" }).first().click();
    await expect(page.getByText(/import requests/).first()).toBeVisible();

    // Mobile 360px — zero horizontal page overflow
    await page.setViewportSize({ width: 360, height: 780 });
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(2);
  });
});

