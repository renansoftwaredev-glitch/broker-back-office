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

// The signer's PDF (/s/<token>/document, Task 84a, I1): the same, except that the signer page's own frame may show it, and the browser never
// sniffs a type. Content-Type and Content-Disposition come from the route: a header here would also overwrite the type of its refusals
// (the 409 "This file has changed" text and the 404), since a config header wins over the route's own.
const SIGNING_DOCUMENT = [
  ...PRIVATE_LINK.filter((h) => h.key !== "Content-Security-Policy" && h.key !== "X-Frame-Options"),
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
];

// The partner portal (/partners/<code>/..., Task 94a): as a private link, except the referrer policy: same-origin keeps the Origin header on
// its form posts (no-referrer makes browsers send "Origin: null", which the Origin check refuses) and still never tells another site the
// address (a sign-in link's token is in the path).
const PARTNER_PAGES = [...PRIVATE_LINK.filter((h) => h.key !== "Referrer-Policy"), { key: "Referrer-Policy", value: "same-origin" }];

const nextConfig: NextConfig = {
  // The proposal link (/p/<token>), the document link (/d/<token>) with its upload and authorization routes, the signer link
  // (/s/<token>) with its routes, the invoice link (/i/<token>, Task 34a) and the estimate link (/e/<token>, Task 36).
  async headers() {
    return [
      { source: "/p/:token", headers: PRIVATE_LINK },
      { source: "/d/:path*", headers: PRIVATE_LINK },
      { source: "/s/:token", headers: PRIVATE_LINK },
      { source: "/s/:token/:action(view|consent|sign|paper|decline|hand-off)", headers: PRIVATE_LINK },
      { source: "/s/:token/document", headers: SIGNING_DOCUMENT },
      { source: "/i/:token", headers: PRIVATE_LINK }, // the customer's invoice (Task 34a)
      { source: "/e/:path*", headers: PRIVATE_LINK }, // the customer's estimate and its answer route (Task 36)
      { source: "/partners/:path*", headers: PARTNER_PAGES }, // the partner portal (Task 94a)
      { source: "/c/:path*", headers: PRIVATE_LINK }, // the connect invite link, its start, callbacks and result (Task 69)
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
