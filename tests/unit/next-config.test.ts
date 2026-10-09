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

test("the /p/ and /d/ routes send the privacy and no-framing headers, no x-powered-by, and dev logs no server-function arguments", async () => {
  expect(await nextConfig.headers!()).toEqual([
    { source: "/p/:token", headers: PRIVATE },
    { source: "/d/:path*", headers: PRIVATE }, // the document link page and its routes (Funding Task 12)
  ]);
  expect(nextConfig.poweredByHeader).toBe(false);
  expect(nextConfig.logging).toMatchObject({ serverFunctions: false }); // F25: recordProposalView(token) would print the token
});
