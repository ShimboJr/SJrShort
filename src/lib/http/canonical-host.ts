/**
 * Marketing and application paths eligible for 308 canonical host redirects
 * from `www.<apex>` or `*.vercel.app` to the production apex domain (`BASE_URL`).
 *
 * CRITICAL: Short-link paths (`/:code`), `/health-canary`, `/preview/:code`,
 * `/unlock/:code`, `/blocked/:code`, and `/api/*` are NEVER redirected between
 * hosts because doing so would add an extra HTTP hop and break click/analytics
 * accuracy.
 */
const CANONICAL_REDIRECT_EXACT_PATHS = new Set([
  "/",
  "/signin",
  "/api-docs",
  "/report",
  "/privacy",
  "/terms",
  "/acceptable-use",
  "/bot",
]);

const CANONICAL_REDIRECT_PREFIXES = ["/dashboard", "/admin"];

export function isCanonicalRedirectEligiblePath(pathname: string): boolean {
  if (CANONICAL_REDIRECT_EXACT_PATHS.has(pathname)) {
    return true;
  }
  return CANONICAL_REDIRECT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * Computes a 308 redirect URL when a user visits a marketing or dashboard route
 * on `www.<apex>` or a `*.vercel.app` alias while production `BASE_URL` is a
 * custom apex domain (e.g. `https://sjrshort.com`).
 *
 * Returns `null` for:
 * - Short-link paths (`/:code`), API routes, static assets
 * - Preview deployments (`vercelEnv === "preview"`)
 * - Local development (`localhost` / `127.0.0.1`)
 * - Requests already on the canonical apex host
 */
export function evaluateCanonicalHostRedirect(
  requestUrl: string | URL,
  baseUrl?: string,
  vercelEnv: string | undefined = process.env.VERCEL_ENV,
): string | null {
  if (!baseUrl || vercelEnv === "preview") {
    return null;
  }

  let req: URL;
  let canonical: URL;
  try {
    req = typeof requestUrl === "string" ? new URL(requestUrl) : requestUrl;
    canonical = new URL(baseUrl);
  } catch {
    return null;
  }

  const targetHost = canonical.hostname.toLowerCase();
  const currentHost = req.hostname.toLowerCase();

  // Only redirect when BASE_URL is a real custom apex domain
  if (
    !targetHost ||
    targetHost === "localhost" ||
    targetHost === "127.0.0.1" ||
    targetHost.endsWith(".vercel.app")
  ) {
    return null;
  }

  if (currentHost === targetHost) {
    return null;
  }

  // Only redirect from `www.<targetHost>` or `*.vercel.app`
  const isAlternateProductionHost =
    currentHost === `www.${targetHost}` || currentHost.endsWith(".vercel.app");

  if (!isAlternateProductionHost) {
    return null;
  }

  if (!isCanonicalRedirectEligiblePath(req.pathname)) {
    return null;
  }

  const dest = new URL(`${req.pathname}${req.search}`, canonical.origin);
  return dest.toString();
}

