export interface SecurityHeaderOptions {
  nonce?: string;
  isProduction?: boolean;
}

/**
 * Builds a strict Content-Security-Policy allowing only self, Cloudflare
 * Turnstile (`challenges.cloudflare.com`), and Google OAuth / profile avatars.
 * Uses a per-request nonce when provided (authenticated dynamic routes).
 */
export function buildCspHeader(options: SecurityHeaderOptions = {}): string {
  const isProd = options.isProduction ?? process.env.NODE_ENV === "production";
  const scriptTokens = [
    "'self'",
    "https://challenges.cloudflare.com",
    "https://va.vercel-scripts.com",
  ];

  if (options.nonce) {
    scriptTokens.push(`'nonce-${options.nonce}'`, "'strict-dynamic'");
  } else {
    // Static prerendered marketing pages require Next.js inline hydration/theme scripts
    scriptTokens.push("'unsafe-inline'");
  }

  if (!isProd) {
    // Required by Next.js / React Fast Refresh in local development only
    scriptTokens.push("'unsafe-eval'");
  }

  const directives = [
    "default-src 'self'",
    `script-src ${scriptTokens.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://lh3.googleusercontent.com",
    "font-src 'self' data:",
    "connect-src 'self' https://challenges.cloudflare.com https://accounts.google.com https://vitals.vercel-insights.com https://va.vercel-scripts.com https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://*.ingest.de.sentry.io",
    "frame-src https://challenges.cloudflare.com https://accounts.google.com",
    "form-action 'self' https://accounts.google.com",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ];

  if (isProd) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}

/**
 * Returns the full set of HTTP security headers applied to responses.
 * HSTS (`max-age=63072000; includeSubDomains; preload`) is emitted in production only.
 */
export function buildSecurityHeaders(
  options: SecurityHeaderOptions = {},
): Array<{ key: string; value: string }> {
  const isProd = options.isProduction ?? process.env.NODE_ENV === "production";

  const headers: Array<{ key: string; value: string }> = [
    {
      key: "Content-Security-Policy",
      value: buildCspHeader({ nonce: options.nonce, isProduction: isProd }),
    },
    {
      key: "X-Content-Type-Options",
      value: "nosniff",
    },
    {
      key: "Referrer-Policy",
      value: "strict-origin-when-cross-origin",
    },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
    },
    {
      key: "X-Frame-Options",
      value: "DENY",
    },
  ];

  if (isProd) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains; preload",
    });
  }

  return headers;
}

