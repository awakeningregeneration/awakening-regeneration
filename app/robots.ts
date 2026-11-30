import type { MetadataRoute } from "next";

const SITE_URL = "https://www.canarycommons.org";

// Deliberately lightweight: block the clearly private/token/admin
// surfaces, leave everything else — including /map and the listings
// data it loads — fully crawlable. Seeder handle routes ([handle],
// [handle]/admin, /place, /place/bulk, /login, /join, /start,
// /map-view) are intentionally NOT pattern-blocked here: robots.txt
// can't distinguish a real seeder handle from any other path segment,
// and every one of those routes already redirects an unauthenticated
// visitor (which is what a crawler is) straight to a login page, so
// there's no real content at risk of being indexed either way.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/contributor/submit"],
        disallow: [
          "/api/",
          "/edit/",
          "/listings/",
          "/steward/",
          "/founders/confirmation",
          "/contributor/",
          "/resource/",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
