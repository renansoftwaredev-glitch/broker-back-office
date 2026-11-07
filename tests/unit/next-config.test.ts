import { expect, test, vi } from "vitest";
import nextConfig from "../../next.config";

// Task 92-2 (C10): one Content-Security-Policy for every page. Scripts, styles, fonts, workers and frames come from the app itself (inline
// is allowed: Next writes inline scripts and React inline styles, and no nonce is used, so pages stay static where they can); images may
// be data:, blob: or https: (a business's logo); fetches go to the app and to Supabase (sign-in, signed file links); no plugins, no other
// <base>; never framed by another site. `next dev` also needs 'unsafe-eval' (React's dev tools); a production build never sends it.
// Task R4b-2: the app's pages also reach the browser dialer's hosts, exactly as Twilio's "Network connectivity requirements" page lists them
// for the Voice JavaScript SDK 2.x (https://www.twilio.com/docs/voice/sdks/network-connectivity-requirements): the signalling gateway, by
// default "roaming" and then the edge it answered from (the SDK reconnects there), the Insights gateway (global, then the account's home
// region), and the SDK's sounds (fetched, then played). Media is UDP, which CSP does not cover; the chunderw hosts are for SDKs before 2.3.
const TWILIO_CONNECT = [
  ...["roaming", "ashburn", "umatilla", "sao-paulo", "frankfurt", "dublin", "sydney", "singapore", "tokyo"].map((edge) => `wss://voice-js.${edge}.twilio.com`),
  "https://eventgw.twilio.com",
  ...["au1", "ie1", "us1"].map((region) => `https://eventgw.${region}.twilio.com`),
  "https://sdk.twilio.com",
].join(" ");
const policy = (ancestors: string, dev = false, supabase = "", objects = "'none'", calls = false) =>
  [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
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

// F5: `next dev` overrides Cache-Control, so the e2e cannot see "private"; this checks the config, and docs/go-live.md checks production.
const PRIVATE = [
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "private, no-store" },
  { key: "Content-Security-Policy", value: policy("'none'") }, // no framing: no clickjacked consent
  { key: "X-Frame-Options", value: "DENY" }, // the same, for browsers that predate frame-ancestors
];
// The document link (/d/, fix round 1, I3 ruling): its disclosure PDF is shown in a blob: frame, which inherits this page's policy, and the
// browser's PDF viewer is a plugin there, so plugins from the app and blob: are allowed on this link only.
const DOCUMENT_LINK = PRIVATE.map((h) => (h.key === "Content-Security-Policy" ? { ...h, value: policy("'none'", false, "", "'self' blob:") } : h));
// Every other page and route (Task 92-2, C09 and C10): the policy, and never framed. Task R4b-2: the microphone for the app itself only
// (calls in the browser); every other permission as the browser's default.
const APP = [
  { key: "Content-Security-Policy", value: policy("'none'", false, "", "'none'", true) },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "microphone=(self)" },
];

// The signer's PDF: shown in the signer page's own frame, so frame-ancestors 'self'; never sniffed. Its Content-Type and Content-Disposition
// are the route's own (a config header would overwrite the type of its 409 text; signing-signer.spec.ts checks both answers).
const SIGNING_DOCUMENT = [
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "private, no-store" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
];

const BOOKING = [...PRIVATE.filter((h) => h.key !== "X-Robots-Tag" && h.key !== "Referrer-Policy"), { key: "Referrer-Policy", value: "same-origin" }];
// Task R5b-3: a calendar's own booking page may be shown inside any site's frame (the embed code); browsers that know frame-ancestors
// ignore X-Frame-Options when it is set
const EMBED = BOOKING.map((h) => (h.key === "Content-Security-Policy" ? { ...h, value: policy("*") } : h));

test("the /p/, /d/, /s/, /i/, /e/, /partners/, /c/ and /b/ routes send the privacy and no-framing headers, no x-powered-by, and dev logs no server-function arguments", async () => {
  expect(await nextConfig.headers!()).toEqual([
    { source: "/:path*", headers: APP }, // first: a later rule's header of the same name wins (the link rules below)
    { source: "/p/:token", headers: PRIVATE },
    { source: "/d/:path*", headers: DOCUMENT_LINK }, // the document link page and its routes (Funding Task 12)
    { source: "/s/:token", headers: PRIVATE }, // the signer page (Task 84a, I1)
    { source: "/s/:token/:action(view|consent|sign|paper|decline|hand-off)", headers: PRIVATE }, // Task 87: hand-off
    { source: "/s/:token/document", headers: SIGNING_DOCUMENT }, // the PDF, framed by the signer page only
    { source: "/i/:token", headers: PRIVATE }, // the customer's invoice (Task 34a)
    { source: "/e/:path*", headers: PRIVATE }, // the customer's estimate and its answer route (Task 36)
    // the partner portal (Task 94a): same-origin, so its form posts keep their Origin header (no-referrer sends "Origin: null")
    { source: "/partners/:path*", headers: [...PRIVATE.filter((h) => h.key !== "Referrer-Policy"), { key: "Referrer-Policy", value: "same-origin" }] },
    // Task F1-2a (funding spec §11.5, I11): the online application and its send route get the partner pages' set, noindex kept
    { source: "/apply/:path*", headers: [...PRIVATE.filter((h) => h.key !== "Referrer-Policy"), { key: "Referrer-Policy", value: "same-origin" }] },
    { source: "/c/:path*", headers: PRIVATE }, // the connect invite link, its start, callbacks and result (Task 69)
    // the booking pages (Task R5b-2): no X-Robots-Tag (the calendar's own robots meta: noindex unless it lets search engines list it), and
    // same-origin, as the partner pages; the confirmation link is never indexed
    { source: "/b/:path*", headers: BOOKING },
    // Task R5b-3: a calendar's own page may be framed by any site (never the token pages); the token pages are never indexed
    { source: "/b/:client((?!(?:t|confirm|cancel|reschedule|pay)/)[^/]+)/:calendar", headers: EMBED },
    { source: "/b/:client((?!(?:t|confirm|cancel|reschedule|pay)/)[^/]+)/g/:group", headers: EMBED }, // Task R5c-1: a group's page, embedded the same way
    { source: "/b/:kind(t|confirm|cancel|reschedule|pay)/:token", headers: [...BOOKING, { key: "X-Robots-Tag", value: "noindex, nofollow" }] },
  ]);
  expect(nextConfig.poweredByHeader).toBe(false);
  expect(nextConfig.logging).toMatchObject({ serverFunctions: false }); // F25: recordProposalView(token) would print the token
});

test("next dev allows eval for React's dev tools, and fetches may go to Supabase's own address and its Realtime socket", async () => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:56321/");
  try {
    const { default: config } = await import("../../next.config"); // evaluated again after resetModules
    const [app] = await config.headers!();
    // Task R4a-3: the inbox's live updates open a socket to Supabase Realtime (ws: beside http:, wss: beside https:)
    expect(app!.headers[0]).toEqual({ key: "Content-Security-Policy", value: policy("'none'", true, " http://127.0.0.1:56321 ws://127.0.0.1:56321", "'none'", true) });
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a hosted Supabase gets its secure Realtime socket", async () => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  try {
    const { default: config } = await import("../../next.config");
    const [app] = await config.headers!();
    expect(app!.headers[0]!.value).toContain("connect-src 'self' https://abc.supabase.co wss://abc.supabase.co wss://voice-js.roaming.twilio.com ");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("the embed rule frames a calendar's own booking page only: never a token page, a private link or the app (Task R5b-3)", async () => {
  // Next's own matcher for header sources (it has no types of its own)
  const { pathToRegexp } = (await import("next/dist/compiled/path-to-regexp" as string)) as { pathToRegexp: (path: string, keys: unknown[], options: object) => RegExp };
  const rules = await nextConfig.headers!();
  const framed = rules.filter((r) => r.headers.some((h) => h.key === "Content-Security-Policy" && h.value.endsWith("frame-ancestors *")));
  expect(framed.map((r) => r.source)).toEqual(["/b/:client((?!(?:t|confirm|cancel|reschedule|pay)/)[^/]+)/:calendar", "/b/:client((?!(?:t|confirm|cancel|reschedule|pay)/)[^/]+)/g/:group"]);
  const re = pathToRegexp(framed[0]!.source, [], {});
  const token = "A".repeat(43);
  expect(["/b/northside/diagnostic-visit", "/b/tt/x", "/b/cancelled/x"].map((p) => re.test(p))).toEqual([true, true, true]);
  // Task R5d-1: the pay page (/b/pay/<token>) is a token page too
  expect([`/b/t/${token}`, `/b/confirm/${token}`, `/b/cancel/${token}`, `/b/reschedule/${token}`, `/b/pay/${token}`, "/b/a/cal/extra", `/p/${token}`, "/clients/1"].map((p) => re.test(p))).toEqual(
    [false, false, false, false, false, false, false, false],
  );
  // Task R5c-1: a group's page (/b/<client>/g/<group>), never a token page's path
  const group = pathToRegexp(framed[1]!.source, [], {});
  expect(["/b/northside/g/book-with-us", `/b/t/g/${token}`, "/b/northside/g", "/b/northside/g/x/y", "/b/northside/visits"].map((p) => group.test(p))).toEqual([true, false, false, false, false]);
});
