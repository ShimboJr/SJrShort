import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "@/lib/auth/auth.config";
import { evaluateProtectedRoute } from "@/lib/auth/policy";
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
 * Runs ONLY on `/dashboard/**` and `/admin/**` using the edge-safe split
 * Auth.js config (JWT-only, zero DB imports) and attaches per-request CSP
 * nonces and security headers. Never invoked for `/:code` redirects,
 * `/api/health`, API endpoints, or static assets.
 */
export const proxy = auth((request) => {
  const { pathname, search } = request.nextUrl;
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
});

export const config = {
  matcher: ["/dashboard/:path*", "/admin/:path*"],
};
