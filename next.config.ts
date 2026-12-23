import type { NextConfig } from "next";
import directoryLegacySlugRedirects from "./data/directory-legacy-slug-redirects.json";

const directorySlugRedirects = Object.entries(directoryLegacySlugRedirects as Record<string, string>).map(
  ([fromSlug, toSlug]) => ({
    source: `/directory/${fromSlug}`,
    destination: `/directory/${toSlug}`,
    permanent: true as const,
  })
);

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/**",
      },
    ],
  },
  // Short social profile links: mezcalomano.com/ig and /tt show the link-in-bio page (address stays short)
  // and count the visit for that platform, same as /bio?s=ig and /bio?s=tt. See src/app/bio/page.tsx.
  rewrites: async () => ({
    beforeFiles: [
      { source: "/ig", destination: "/bio?s=ig" },
      { source: "/tt", destination: "/bio?s=tt" },
    ],
    afterFiles: [],
    fallback: [],
  }),
  redirects: async () => [
    { source: "/buy", destination: "https://shop.mezcalomano.com/products/discovery-deck", permanent: false },
    { source: "/shop", destination: "https://shop.mezcalomano.com/products/discovery-deck", permanent: false },
    { source: "/matrix", destination: "/directory", permanent: true },
    { source: "/matrix/", destination: "/directory", permanent: true },
    { source: "/diaries", destination: "/small-pours", permanent: true },
    { source: "/diaries/:slug", destination: "/small-pours/:slug", permanent: true },
    { source: "/small-pours/gifts-for-mezcal-lovers", destination: "/small-pours/gifts-for-tequila-lovers", permanent: true },
    ...directorySlugRedirects,
  ],
};

export default nextConfig;
