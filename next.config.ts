import type { NextConfig } from "next";

// A private link is never indexed, never passed on as a referrer, never kept by a shared cache, and never shown inside another site's
// frame (a framed consent box could be ticked by a click meant for something else). `next dev` sets its own `Cache-Control: no-store` on
// every page, so only a production build sends this one (F5; docs/go-live.md §6 checks it).
const PRIVATE_LINK = [
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "private, no-store" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
];

const nextConfig: NextConfig = {
  // The proposal link (/p/<token>), and the document link (/d/<token>) with its upload and authorization routes.
  async headers() {
    return [
      { source: "/p/:token", headers: PRIVATE_LINK },
      { source: "/d/:path*", headers: PRIVATE_LINK },
    ];
  },
  // No "X-Powered-By: Next.js": a client's page says nothing about how it is built (spec §7).
  poweredByHeader: false,
  // `next dev` would print every Server Function call with its arguments, and recordProposalView's argument is the link token (F25).
  logging: { serverFunctions: false },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
