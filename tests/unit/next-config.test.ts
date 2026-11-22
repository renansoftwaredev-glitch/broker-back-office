import { expect, test } from "vitest";
import nextConfig from "../../next.config";

// Task 92-2 (C10), Task QF-4 (QA-2 SL1): every page's Content-Security-Policy comes from the proxy now, with a nonce made per request
// (src/lib/csp.ts, tests/unit/csp.test.ts). The config keeps the other headers, the signer's PDF's own policy, and a policy for the /api
// routes (the proxy does not run on them): they answer data, never a page, so nothing loads and nothing frames them.
const API_CSP = "default-src 'none'; frame-ancestors 'none'";

// F5: `next dev` overrides Cache-Control, so the e2e cannot see "private"; this checks the config, and docs/go-live.md checks production.
const PRIVATE = [
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "private, no-store" },
  { key: "X-Frame-Options", value: "DENY" }, // never framed: no clickjacked consent (frame-ancestors is in the proxy's policy)
];
// Every page and route (Task 92-2, C09): never framed. Task R4b-2: the microphone for the app itself only (calls in the browser); every other
// permission as the browser's default. Task QF-4 (QA-2 SL6): the browser never guesses a type, and another site learns the origin only.
const APP = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "microphone=(self)" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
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

test("the /p/, /d/, /s/, /i/, /e/, /partners/, /c/ and /b/ routes send the privacy and no-framing headers, no x-powered-by, and dev logs no server-function arguments", async () => {
  expect(await nextConfig.headers!()).toEqual([
    { source: "/:path*", headers: APP }, // first: a later rule's header of the same name wins (the link rules below)
    { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: API_CSP }] }, // QF-4: the routes the proxy skips
    { source: "/p/:token", headers: PRIVATE },
    { source: "/d/:path*", headers: PRIVATE }, // the document link page and its routes (Funding Task 12)
    { source: "/s/:token", headers: PRIVATE }, // the signer page (Task 84a, I1)
    { source: "/s/:token/:action(view|consent|sign|paper|decline|hand-off|fit)", headers: PRIVATE }, // Task 87: hand-off; Task ES-2a: fit
    { source: "/s/:token/document", headers: SIGNING_DOCUMENT }, // the PDF, framed by the signer page only
    { source: "/i/:token", headers: PRIVATE }, // the customer's invoice (Task 34a)
    { source: "/e/:path*", headers: PRIVATE }, // the customer's estimate and its answer route (Task 36)
    // the customer's pay page (Task 41) sends its own policy, with its own nonce and Authorize.net's form; it keeps its no-referrer
    // (QF-4: the app's strict-origin-when-cross-origin would win over the route's own)
    { source: "/pay/:token", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    // the partner portal (Task 94a): same-origin, so its form posts keep their Origin header (no-referrer sends "Origin: null")
    { source: "/partners/:path*", headers: [...PRIVATE.filter((h) => h.key !== "Referrer-Policy"), { key: "Referrer-Policy", value: "same-origin" }] },
    // Task F1-2a (funding spec §11.5, I11): the online application and its send route get the partner pages' set, noindex kept
    { source: "/apply/:path*", headers: [...PRIVATE.filter((h) => h.key !== "Referrer-Policy"), { key: "Referrer-Policy", value: "same-origin" }] },
    { source: "/c/:path*", headers: PRIVATE }, // the connect invite link, its start, callbacks and result (Task 69)
    // the booking pages (Task R5b-2): no X-Robots-Tag (the calendar's own robots meta: noindex unless it lets search engines list it), and
    // same-origin, as the partner pages; the confirmation link is never indexed. Which may be framed (R5b-3) is the proxy's policy now.
    { source: "/b/:path*", headers: BOOKING },
    { source: "/b/:kind(t|confirm|cancel|reschedule|pay)/:token", headers: [...BOOKING, { key: "X-Robots-Tag", value: "noindex, nofollow" }] },
  ]);
  expect(nextConfig.poweredByHeader).toBe(false);
  expect(nextConfig.logging).toMatchObject({ serverFunctions: false }); // F25: recordProposalView(token) would print the token
});
