import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "@/lib/auth/auth.config";
import { evaluateProtectedRoute } from "@/lib/auth/policy";
import { evaluateCanonicalHostRedirect } from "@/lib/http/canonical-host";
import { buildSecurityHeaders } from "@/lib/http/security-headers";

const { auth } = NextAuth(authConfig);

function generateEdgeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

/**
 * Next.js 16 Proxy (replaces deprecated `middleware.ts`).
 * - Redirects marketing/dashboard pages on `www` / `*.vercel.app` to the apex
 *   production domain (308) when `BASE_URL` is a custom apex domain.
 * - Protects `/dashboard/**` and `/admin/**` using the edge-safe split Auth.js
 *   config (JWT-only, zero DB imports) with per-request CSP nonces.
 * - NEVER invoked for `/:code` redirects, `/health-canary`, `/api/*`, or static
 *   assets so the Edge redirect hot path stays untouched.
 */
export const proxy = auth((request) => {
  const { pathname, search } = request.nextUrl;

  // 1. Canonical apex host redirect for marketing/dashboard routes only (never /:code)
  const canonicalTarget = evaluateCanonicalHostRedirect(
    request.url,
    process.env.BASE_URL,
    process.env.VERCEL_ENV,
  );
  if (canonicalTarget) {
    return NextResponse.redirect(canonicalTarget, 308);
  }

  // 2. Auth guards for /dashboard/** and /admin/**
  if (pathname.startsWith("/dashboard") || pathname.startsWith("/admin")) {
    const decision = evaluateProtectedRoute(pathname, search, request.auth);

    if (decision.action === "redirect") {
      return NextResponse.redirect(new URL(decision.location, request.url));
    }

    if (decision.action === "not_found") {
      return new NextResponse("Not Found", {
        status: 404,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex",
        },
      });
    }

    const nonce = generateEdgeNonce();
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-nonce", nonce);

    const response = NextResponse.next({
      request: { headers: requestHeaders },
    });

    const isProduction = process.env.NODE_ENV === "production";
    for (const header of buildSecurityHeaders({ nonce, isProduction })) {
      response.headers.set(header.key, header.value);
    }

    return response;
  }

  return NextResponse.next();
});

export const config = {
  matcher: ["/dashboard/:path*", "/admin/:path*"],
};
