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

export default nextConfig;
