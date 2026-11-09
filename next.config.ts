import type { NextConfig } from "next";

// The Content-Security-Policy of every page (Task 92-2, C10): scripts, styles, fonts, workers (pdf.js) and frames from the app itself;
// images also data:, blob: (photos, the QR code) and https: (a business's logo); fetches to the app and to Supabase (sign-in, the signed
// links of vault files); no plugins (but on the document link, below); no other <base>. `next dev` also needs 'unsafe-eval' (React's dev
// tools); a production build never.
// ponytail: 'unsafe-inline' scripts, because Next writes inline scripts and a nonce would make every page dynamic (and the proxy skips the
// link pages); it still refuses scripts from any other site and eval. Move to a nonce from the proxy when every page renders per request.
// Task R4a-3: the inbox's live updates open a socket to Supabase Realtime, which http(s): does not cover, so its ws(s): origin too.
const origin = URL.canParse(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "") ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin : null;
const supabase = origin ? ` ${origin} ${origin.replace(/^http/, "ws")}` : "";
// Task R4b-2: the app's pages (not the private links) also reach the browser dialer's hosts, exactly as Twilio's "Network connectivity
// requirements" page lists them for the Voice JavaScript SDK 2.x: the signalling socket (the "roaming" default, then the edge that answered,
// where the SDK reconnects), the Insights gateway (global, then the account's home region) and the SDK's sounds (fetched, then played).
const TWILIO_CONNECT = [
  ...["roaming", "ashburn", "umatilla", "sao-paulo", "frankfurt", "dublin", "sydney", "singapore", "tokyo"].map((edge) => `wss://voice-js.${edge}.twilio.com`),
  "https://eventgw.twilio.com",
  ...["au1", "ie1", "us1"].map((region) => `https://eventgw.${region}.twilio.com`),
  "https://sdk.twilio.com",
].join(" ");
const policy = (ancestors: "'none'" | "'self'" | "*", objects = "'none'", calls = false) =>
  [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    ...(calls ? ["media-src 'self' https://sdk.twilio.com"] : []),
    `connect-src 'self'${supabase}${calls ? ` ${TWILIO_CONNECT}` : ""}`,
    "frame-src 'self' blob:",
    "worker-src 'self' blob:",
    `object-src ${objects}`,
    "base-uri 'self'",
    `frame-ancestors ${ancestors}`,
  ].join("; ");

// Every page and route (Task 92-2, C09 and C10; T89 security M1 and M2): the policy, and never shown inside another site's frame. Task
// R4b-2: the microphone for the app itself (calls in the browser), never for a frame of another site; every other permission as it was.
const APP = [
  { key: "Content-Security-Policy", value: policy("'none'", "'none'", true) },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "microphone=(self)" },
];

// A private link is never indexed, never passed on as a referrer, never kept by a shared cache, and never shown inside another site's
// frame (a framed consent box could be ticked by a click meant for something else). `next dev` sets its own `Cache-Control: no-store` on
// every page, so only a production build sends this one (F5; docs/go-live.md §6 checks it).
const PRIVATE_LINK = [
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "private, no-store" },
  { key: "Content-Security-Policy", value: policy("'none'") },
  { key: "X-Frame-Options", value: "DENY" },
];

// The document link (/d/<token> and its routes): its disclosure PDF is shown in a blob: frame, which inherits this page's policy, and the
// browser's PDF viewer is a plugin there, so plugins from the app and blob: are allowed on this link only (Task 92-2 fix round 1, I3 ruling).
const DOCUMENT_LINK = PRIVATE_LINK.map((h) => (h.key === "Content-Security-Policy" ? { ...h, value: policy("'none'", "'self' blob:") } : h));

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

// The public booking pages (/b/<client>/<calendar> and the confirmation link /b/confirm/<token>, Task R5b-2): a private link's headers but
// two. No X-Robots-Tag: a calendar may let search engines list its page (its own robots meta, noindex by default; a page that is not
// available never is); the confirmation link keeps it. And same-origin, as the partner pages, so a form post keeps its Origin header.
const BOOKING_PAGES = [...PRIVATE_LINK.filter((h) => h.key !== "X-Robots-Tag" && h.key !== "Referrer-Policy"), { key: "Referrer-Policy", value: "same-origin" }];

// Task R5b-3, the embed code: a calendar's own booking page (/b/<client>/<calendar>) may be shown inside any site's frame, because
// businesses put it on their own sites; it needs no cookie and no top-level navigation. Never a token page (/b/t/, /b/confirm/,
// /b/cancel/, /b/reschedule/, /b/pay/: those link parts are kept from every client), a private link or the app. Browsers that know frame-ancestors
// ignore X-Frame-Options when it is set (CSP 3), so the DENY stays for those that do not, which then show the page on its own.
const EMBEDDED_BOOKING = BOOKING_PAGES.map((h) => (h.key === "Content-Security-Policy" ? { ...h, value: policy("*") } : h));
const TOKEN_PAGES = "/b/:kind(t|confirm|cancel|reschedule|pay)/:token"; // Task R5d-1: and the pay page

const nextConfig: NextConfig = {
  // The proposal link (/p/<token>), the document link (/d/<token>) with its upload and authorization routes, the signer link
  // (/s/<token>) with its routes, the invoice link (/i/<token>, Task 34a) and the estimate link (/e/<token>, Task 36). APP comes first: a later
  // rule's header of the same name wins, so each link rule keeps its own (the signer's PDF may be framed by the signer page).
  async headers() {
    return [
      { source: "/:path*", headers: APP },
      { source: "/p/:token", headers: PRIVATE_LINK },
      { source: "/d/:path*", headers: DOCUMENT_LINK },
      { source: "/s/:token", headers: PRIVATE_LINK },
      { source: "/s/:token/:action(view|consent|sign|paper|decline|hand-off)", headers: PRIVATE_LINK },
      { source: "/s/:token/document", headers: SIGNING_DOCUMENT },
      { source: "/i/:token", headers: PRIVATE_LINK }, // the customer's invoice (Task 34a)
      { source: "/e/:path*", headers: PRIVATE_LINK }, // the customer's estimate and its answer route (Task 36)
      { source: "/partners/:path*", headers: PARTNER_PAGES }, // the partner portal (Task 94a)
      // the online application and its send route (Task F1-2a, funding spec §11.5, I11): the partner pages' set, so the form post keeps its
      // Origin header (no-referrer sends "Origin: null", which the send route refuses), noindex kept
      { source: "/apply/:path*", headers: PARTNER_PAGES },
      { source: "/c/:path*", headers: PRIVATE_LINK }, // the connect invite link, its start, callbacks and result (Task 69)
      { source: "/b/:path*", headers: BOOKING_PAGES }, // the public booking page and its posts (Task R5b-2)
      { source: "/b/:client((?!(?:t|confirm|cancel|reschedule|pay)/)[^/]+)/:calendar", headers: EMBEDDED_BOOKING }, // Task R5b-3: the embed
      { source: "/b/:client((?!(?:t|confirm|cancel|reschedule|pay)/)[^/]+)/g/:group", headers: EMBEDDED_BOOKING }, // Task R5c-1: a group's page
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
  // so file tracing cannot see its import of pdfjs-dist: the files it loads are listed here for that route
  outputFileTracingIncludes: { "/api/statement-worker": ["./node_modules/pdfjs-dist/package.json", "./node_modules/pdfjs-dist/legacy/build/*.mjs"] },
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
