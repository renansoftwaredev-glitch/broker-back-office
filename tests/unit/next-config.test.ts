import { expect, test } from "vitest";
import nextConfig from "../../next.config";

// F5: `next dev` overrides Cache-Control, so the e2e cannot see "private"; this checks the config, and docs/go-live.md checks production.
test("the /p/ route sends the three privacy headers, and dev logs no server-function arguments", async () => {
  expect(await nextConfig.headers!()).toEqual([
    {
      source: "/p/:token",
      headers: [
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Cache-Control", value: "private, no-store" },
      ],
    },
  ]);
  expect(nextConfig.logging).toMatchObject({ serverFunctions: false }); // F25: recordProposalView(token) would print the token
});
