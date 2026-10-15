import { expect, test } from "vitest";
import nextConfig from "../../next.config";

// F5: `next dev` overrides Cache-Control, so the e2e cannot see "private"; this checks the config, and docs/go-live.md checks production.
const PRIVATE = [
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "private, no-store" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }, // no framing: no clickjacked consent
  { key: "X-Frame-Options", value: "DENY" }, // the same, for browsers that predate frame-ancestors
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

test("the /p/, /d/, /s/, /i/, /e/, /partners/ and /c/ routes send the privacy and no-framing headers, no x-powered-by, and dev logs no server-function arguments", async () => {
  expect(await nextConfig.headers!()).toEqual([
    { source: "/p/:token", headers: PRIVATE },
    { source: "/d/:path*", headers: PRIVATE }, // the document link page and its routes (Funding Task 12)
    { source: "/s/:token", headers: PRIVATE }, // the signer page (Task 84a, I1)
    { source: "/s/:token/:action(view|consent|sign|paper|decline|hand-off)", headers: PRIVATE }, // Task 87: hand-off
    { source: "/s/:token/document", headers: SIGNING_DOCUMENT }, // the PDF, framed by the signer page only
    { source: "/i/:token", headers: PRIVATE }, // the customer's invoice (Task 34a)
    { source: "/e/:path*", headers: PRIVATE }, // the customer's estimate and its answer route (Task 36)
    // the partner portal (Task 94a): same-origin, so its form posts keep their Origin header (no-referrer sends "Origin: null")
    { source: "/partners/:path*", headers: [...PRIVATE.filter((h) => h.key !== "Referrer-Policy"), { key: "Referrer-Policy", value: "same-origin" }] },
    { source: "/c/:path*", headers: PRIVATE }, // the connect invite link, its start, callbacks and result (Task 69)
  ]);
  expect(nextConfig.poweredByHeader).toBe(false);
  expect(nextConfig.logging).toMatchObject({ serverFunctions: false }); // F25: recordProposalView(token) would print the token
});
