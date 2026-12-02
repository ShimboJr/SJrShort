import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/lib/http/security-headers";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  serverExternalPackages: ["postgres"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    const isProduction = process.env.NODE_ENV === "production";
    return [
      {
        source: "/(.*)",
        headers: buildSecurityHeaders({ isProduction }),
      },
    ];
  },
  async redirects() {
    // When production BASE_URL is a custom apex domain (e.g. https://sjrshort.com),
    // redirect ONLY marketing pages from `www.<apex>` to apex (308).
    // Short-link paths (`/:code`) are NEVER redirected across hosts.
    const rawBase = process.env.BASE_URL;
    if (!rawBase || process.env.VERCEL_ENV === "preview") {
      return [];
    }
    try {
      const parsed = new URL(rawBase);
      const apex = parsed.hostname.toLowerCase();
      if (
        !apex ||
        apex === "localhost" ||
        apex === "127.0.0.1" ||
        apex.endsWith(".vercel.app")
      ) {
        return [];
      }
      const marketingPaths = [
        "/",
        "/signin",
        "/api-docs",
        "/report",
        "/privacy",
        "/terms",
        "/acceptable-use",
        "/bot",
      ];
      return marketingPaths.map((source) => ({
        source,
        has: [{ type: "host" as const, value: `www.${apex}` }],
        destination: `${parsed.origin}${source}`,
        permanent: true,
      }));
    } catch {
      return [];
    }
  },
  async rewrites() {
    return [
      {
        // Matches a short code followed by a literal "+" (e.g. /abc1234+) and
        // rewrites to the link preview info page without changing the URL.
        source: "/:code([A-Za-z0-9_-]{3,32})\\+",
        destination: "/preview/:code",
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  silent: !process.env.CI,
  telemetry: false,
  sourcemaps: {
    disable: !process.env.SENTRY_AUTH_TOKEN,
  },
  webpack: {
    treeshake: {
      removeDebugLogging: true,
    },
  },
});
