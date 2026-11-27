import type { NextConfig } from "next";

// Task QF-4 (QA-2 SL1): every page's Content-Security-Policy comes from the proxy (src/lib/csp.ts), with a nonce made for that request. The
// config keeps the other headers, the signer's PDF's own policy, and this one for the /api routes, which the proxy skips: they answer data,
// never a page, so nothing loads and nothing frames them.
const API_CSP = "default-src 'none'; frame-ancestors 'none'";

// Every page and route (Task 92-2, C09; T89 security M1 and M2): never shown inside another site's frame. Task R4b-2: the microphone for the
// app itself (calls in the browser), never for a frame of another site; every other permission as it was. Task QF-4 (QA-2 SL6): the browser
// never guesses a type, and another site learns the origin only (the link pages below send less).
const APP = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "microphone=(self)" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

// A private link is never indexed, never passed on as a referrer, never kept by a shared cache, and never shown inside another site's
// frame (a framed consent box could be ticked by a click meant for something else). `next dev` sets its own `Cache-Control: no-store` on
// every page, so only a production build sends this one (F5; docs/go-live.md §6 checks it).
const PRIVATE_LINK = [
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "private, no-store" },
  { key: "X-Frame-Options", value: "DENY" },
];

// The signer's PDF (/s/<token>/document, Task 84a, I1): the same, except that the signer page's own frame may show it, and the browser never
// sniffs a type. Content-Type and Content-Disposition come from the route: a header here would also overwrite the type of its refusals
// (the 409 "This file has changed" text and the 404), since a config header wins over the route's own.
const SIGNING_DOCUMENT = [
  ...PRIVATE_LINK.filter((h) => h.key !== "X-Frame-Options"),
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
];

// The partner portal (/partners/<code>/..., Task 94a): as a private link, except the referrer policy: same-origin keeps the Origin header on
// its form posts (no-referrer makes browsers send "Origin: null", which the Origin check refuses) and still never tells another site the
// address (a sign-in link's token is in the path).
const PARTNER_PAGES = [...PRIVATE_LINK.filter((h) => h.key !== "Referrer-Policy"), { key: "Referrer-Policy", value: "same-origin" }];

// The public booking pages (/b/<client>/<calendar> and the confirmation link /b/confirm/<token>, Task R5b-2): a private link's headers but
// two. No X-Robots-Tag: a calendar may let search engines list its page (its own robots meta, noindex by default; a page that is not
// available never is); the confirmation link keeps it. And same-origin, as the partner pages, so a form post keeps its Origin header.
// Task R5b-3, the embed code: which booking pages another site may frame is the proxy's policy (frame-ancestors *, src/lib/csp.ts); browsers
// that know frame-ancestors ignore X-Frame-Options when it is set (CSP 3), so the DENY stays for those that do not, which then show the page
// on its own.
const BOOKING_PAGES = [...PRIVATE_LINK.filter((h) => h.key !== "X-Robots-Tag" && h.key !== "Referrer-Policy"), { key: "Referrer-Policy", value: "same-origin" }];
const TOKEN_PAGES = "/b/:kind(t|confirm|cancel|reschedule|pay)/:token"; // Task R5d-1: and the pay page

const nextConfig: NextConfig = {
  // Release 10.23 gate finding 2: the build type-checks the app (src) only, about 3.4 GB of heap where the whole project with its tests now
  // needs about 5.6 GB, more than Node's default 4 GB. `npm run typecheck` still checks everything, tests included.
  typescript: { tsconfigPath: "tsconfig.build.json" },
  // The proposal link (/p/<token>), the document link (/d/<token>) with its upload and authorization routes, the signer link
  // (/s/<token>) with its routes, the invoice link (/i/<token>, Task 34a) and the estimate link (/e/<token>, Task 36). APP comes first: a later
  // rule's header of the same name wins, so each link rule keeps its own (the signer's PDF may be framed by the signer page).
  async headers() {
    return [
      { source: "/:path*", headers: APP },
      { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: API_CSP }] },
      { source: "/p/:token", headers: PRIVATE_LINK },
      { source: "/d/:path*", headers: PRIVATE_LINK },
      { source: "/s/:token", headers: PRIVATE_LINK },
      { source: "/s/:token/:action(view|consent|sign|paper|decline|hand-off|fit)", headers: PRIVATE_LINK },
      { source: "/s/:token/document", headers: SIGNING_DOCUMENT },
      { source: "/i/:token", headers: PRIVATE_LINK }, // the customer's invoice (Task 34a)
      { source: "/e/:path*", headers: PRIVATE_LINK }, // the customer's estimate and its answer route (Task 36)
      // the customer's pay page (Task 41) writes its own policy (its own nonce, Authorize.net's form host) and headers; this keeps its
      // no-referrer, which the app's strict-origin-when-cross-origin above would otherwise replace (a config header wins over a route's)
      { source: "/pay/:token", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/partners/:path*", headers: PARTNER_PAGES }, // the partner portal (Task 94a)
      // the online application and its send route (Task F1-2a, funding spec §11.5, I11): the partner pages' set, so the form post keeps its
      // Origin header (no-referrer sends "Origin: null", which the send route refuses), noindex kept
      { source: "/apply/:path*", headers: PARTNER_PAGES },
      { source: "/c/:path*", headers: PRIVATE_LINK }, // the connect invite link, its start, callbacks and result (Task 69)
      { source: "/b/:path*", headers: BOOKING_PAGES }, // the public booking page and its posts (Task R5b-2)
      // the token pages (one-time, confirmation, reschedule and cancel links) are never indexed and never framed
      { source: TOKEN_PAGES, headers: [...BOOKING_PAGES, { key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },
  // No "X-Powered-By: Next.js": a client's page says nothing about how it is built (spec §7).
  poweredByHeader: false,
  // `next dev` would print every Server Function call with its arguments, and recordProposalView's argument is the link token (F25).
  logging: { serverFunctions: false },
  // Task R6a-2 (EN430): the Overture import's DuckDB is a native module (its platform binding is about 96 MB): never bundled, loaded with
  // Node's own require, and only inside the import (src/lib/outreach/sources/overture.ts)
  serverExternalPackages: ["@duckdb/node-api"],
  // Task F1-3b (C404): the statement worker's scan opens each PDF in a worker thread whose code is a string (src/lib/funding/statement-scan.ts),
  // so file tracing cannot see its import of pdfjs-dist: the files it loads are listed here for that route. Grants Task 7: the grant worker's
  // fact extraction reads PDFs through the same scan (src/lib/grants/extract/text.ts), so its route lists them too
  // Task ES-2a: the signed copy and the fit check read their fonts and HarfBuzz's subsetter from disk (src/lib/signing/fonts.ts). "/**"
  // puts the Latin and script fonts and the wasm (about 2 MB) in every function, since the send action's dry run can stamp on any page.
  // C606: the 14 MB CJK font is read only to stamp a signed copy, by src/lib/signing/cjk-font.ts, which only the modules that stamp import
  // (the send action's dry run and the signer's last step), so the tracer puts it in their routes alone; the fit and print checks on every
  // other send path read the font's widths table (NotoSansCJKjp-metrics.json, bundled), and fonts.ts names each file by its whole path (the
  // tracer took a folder's path whole). Traced routes holding the CJK font, 2026-11-23: 118 of 198 before, 15 after (the pages with the send,
  // template and partner document forms, the contact and deal pages, /d/<token> with its sign route, and /s/<token>'s consent, fit and sign).
  outputFileTracingIncludes: {
    "/api/statement-worker": ["./node_modules/pdfjs-dist/package.json", "./node_modules/pdfjs-dist/legacy/build/*.mjs"],
    "/api/grants/worker": ["./node_modules/pdfjs-dist/package.json", "./node_modules/pdfjs-dist/legacy/build/*.mjs"],
    "/**": ["./src/assets/fonts/NotoSans-*.ttf", "./src/assets/fonts/GreatVibes-Regular.ttf", "./node_modules/harfbuzzjs/dist/harfbuzz-subset.wasm"],
  },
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
