import type { MetadataRoute } from "next";
import { getSiteBaseUrl } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = getSiteBaseUrl();

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/dashboard",
          "/admin",
          "/api",
          "/preview",
          "/unlock",
          "/blocked",
          "/expired",
          "/disabled",
        ],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}

