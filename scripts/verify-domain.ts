/**
 * Post-deployment & domain-migration verification script.
 *
 * Verifies health, Edge canary redirect, optional live short code resolution
 * (with zero cross-host hops), Google OAuth provider configuration, OpenAPI 3.1
 * spec, security headers, `security.txt`, `sitemap.xml`, `robots.txt`, and
 * optional canonical 308 redirect from legacy/www hosts on marketing pages.
 *
 * Usage:
 *   pnpm exec tsx scripts/verify-domain.ts --primary https://sjrshort.com --legacy https://sjr-short.vercel.app [--code AbC1234] [--expect-canonical-redirect]
 */

interface CheckResult {
  host: string;
  name: string;
  ok: boolean;
  detail: string;
}

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return undefined;
  return process.argv[idx + 1];
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

async function runHostChecks(
  baseUrl: string,
  options: {
    code?: string;
    isLegacy?: boolean;
    primaryBase?: string;
    expectCanonicalRedirect?: boolean;
  },
): Promise<CheckResult[]> {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const results: CheckResult[] = [];

  async function record(
    name: string,
    fn: () => Promise<{ ok: boolean; detail: string }>,
  ) {
    try {
      const res = await fn();
      results.push({ host: cleanBase, name, ...res });
    } catch (err) {
      results.push({
        host: cleanBase,
        name,
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 1. /api/health
  await record("GET /api/health", async () => {
    const res = await fetch(`${cleanBase}/api/health`, { redirect: "manual" });
    const json = (await res.json().catch(() => ({}))) as {
      status?: string;
      components?: Record<string, { status?: string }>;
    };
    const ok = res.status === 200 && json.status === "ok";
    return {
      ok,
      detail: `HTTP ${res.status}, status=${json.status ?? "unknown"}`,
    };
  });

  // 2. /health-canary Edge redirect (must be 302 -> /status-ok with no-store & noindex)
  await record("GET /health-canary (Edge 302)", async () => {
    const res = await fetch(`${cleanBase}/health-canary`, {
      redirect: "manual",
    });
    const loc = res.headers.get("location") ?? "";
    const cc = res.headers.get("cache-control") ?? "";
    const robots = res.headers.get("x-robots-tag") ?? "";
    const ok =
      res.status === 302 &&
      loc.endsWith("/status-ok") &&
      cc.includes("no-store") &&
      robots.includes("noindex");
    return {
      ok,
      detail: `HTTP ${res.status} -> ${loc} (Cache-Control=${cc}, X-Robots-Tag=${robots})`,
    };
  });

  // 3. Optional real short code check (must resolve directly without cross-host hop!)
  if (options.code) {
    await record(`GET /${options.code} (no cross-host hop)`, async () => {
      const res = await fetch(
        `${cleanBase}/${encodeURIComponent(options.code!)}`,
        { redirect: "manual" },
      );
      const loc = res.headers.get("location") ?? "";
      const hoppedToPrimary =
        Boolean(options.primaryBase) &&
        loc.startsWith(options.primaryBase!.replace(/\/+$/, ""));
      const ok =
        (res.status === 301 || res.status === 302 || res.status === 307 || res.status === 308) &&
        Boolean(loc) &&
        !hoppedToPrimary;
      return {
        ok,
        detail: `HTTP ${res.status} -> ${loc}${hoppedToPrimary ? " (UNEXPECTED CROSS-HOST HOP!)" : ""}`,
      };
    });

    // QR param redirect check (`?qr=1`)
    await record(`GET /${options.code}?qr=1 (QR scan path)`, async () => {
      const res = await fetch(
        `${cleanBase}/${encodeURIComponent(options.code!)}?qr=1`,
        { redirect: "manual" },
      );
      const ok = res.status === 302 || res.status === 301;
      return { ok, detail: `HTTP ${res.status} -> ${res.headers.get("location") ?? ""}` };
    });
  }

  // 4. Security headers on home page (or canonical 308 if legacy host with apex migration active)
  await record("GET / (headers / canonical redirect)", async () => {
    const res = await fetch(`${cleanBase}/`, { redirect: "manual" });
    if (options.isLegacy && options.expectCanonicalRedirect && options.primaryBase) {
      const loc = res.headers.get("location") ?? "";
      const ok =
        res.status === 308 &&
        loc.startsWith(options.primaryBase.replace(/\/+$/, ""));
      return { ok, detail: `HTTP ${res.status} -> ${loc}` };
    }
    const csp = res.headers.get("content-security-policy");
    const nosniff = res.headers.get("x-content-type-options");
    const frame = res.headers.get("x-frame-options");
    const ok =
      res.status === 200 &&
      Boolean(csp) &&
      nosniff === "nosniff" &&
      frame === "DENY";
    return {
      ok,
      detail: `HTTP ${res.status}, CSP=${Boolean(csp)}, nosniff=${nosniff}, XFO=${frame}`,
    };
  });

  // 5. Public REST API OpenAPI 3.1 contract
  await record("GET /api/v1/openapi.json", async () => {
    const res = await fetch(`${cleanBase}/api/v1/openapi.json`);
    const json = (await res.json().catch(() => ({}))) as {
      openapi?: string;
      servers?: Array<{ url?: string }>;
    };
    const ok = res.status === 200 && json.openapi === "3.1.0";
    return {
      ok,
      detail: `HTTP ${res.status}, openapi=${json.openapi}, server=${json.servers?.[0]?.url ?? "none"}`,
    };
  });

  // 6. Google OAuth provider callback check
  await record("GET /api/auth/providers (Google OAuth)", async () => {
    const res = await fetch(`${cleanBase}/api/auth/providers`);
    const json = (await res.json().catch(() => ({}))) as {
      google?: { callbackUrl?: string };
    };
    const cb = json.google?.callbackUrl ?? "";
    const ok = res.status === 200 && cb.endsWith("/api/auth/callback/google");
    return { ok, detail: `HTTP ${res.status}, callbackUrl=${cb}` };
  });

  // 7. /.well-known/security.txt, /robots.txt, /sitemap.xml
  for (const path of ["/.well-known/security.txt", "/robots.txt", "/sitemap.xml"]) {
    await record(`GET ${path}`, async () => {
      const res = await fetch(`${cleanBase}${path}`);
      const text = await res.text();
      return {
        ok: res.status === 200 && text.trim().length > 0,
        detail: `HTTP ${res.status} (${text.length} bytes)`,
      };
    });
  }

  return results;
}

async function main() {
  const primary =
    getArg("--primary") ?? process.env.PRIMARY_URL ?? process.env.BASE_URL;
  const legacy = getArg("--legacy") ?? process.env.LEGACY_URL;
  const code = getArg("--code") ?? process.env.CANARY_CODE;
  const expectCanonicalRedirect = hasFlag("--expect-canonical-redirect");

  if (!primary) {
    console.error(
      "Usage: tsx scripts/verify-domain.ts --primary <URL> [--legacy <URL>] [--code <shortCode>] [--expect-canonical-redirect]",
    );
    process.exit(1);
  }

  const allResults: CheckResult[] = [];
  allResults.push(
    ...(await runHostChecks(primary, { code, isLegacy: false })),
  );

  if (legacy) {
    allResults.push(
      ...(await runHostChecks(legacy, {
        code,
        isLegacy: true,
        primaryBase: primary,
        expectCanonicalRedirect,
      })),
    );
  }

  let failed = 0;
  for (const r of allResults) {
    const badge = r.ok ? "PASS" : "FAIL";
    console.log(`[${badge}] (${r.host}) ${r.name} — ${r.detail}`);
    if (!r.ok) failed += 1;
  }

  console.log(
    `\nSummary: ${allResults.length - failed}/${allResults.length} checks passed.`,
  );
  if (failed > 0) {
    process.exit(1);
  }
}

void main();

