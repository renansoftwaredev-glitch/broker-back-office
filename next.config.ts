import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A proposal link (/p/<token>) is private: never indexed, never passed on as a referrer, never kept by a shared cache. `next dev` sets
  // its own `Cache-Control: no-store` on every page, so only a production build sends this one (F5; docs/go-live.md §6 checks it).
  async headers() {
    return [
      {
        source: "/p/:token",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
    ];
  },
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
