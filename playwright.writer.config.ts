import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// The document writer's spec in Chromium, Firefox and WebKit (Task QF-5 fix round 1, M3): the writer was only ever tested in Chromium, and
// the browsers edit text differently. The signing specs whose Firefox and WebKit faults C504 fixed (QF-7) run here too, so those fixes and
// signing-write's Firefox-only branches stay checked (QF-7 review Minor 8). The rest of the suite stays in Chromium (playwright.config.ts).
// `npm run test:e2e:writer`.
export default defineConfig({
  ...base,
  testMatch: /[\\/](signing-writer|signing|signing-fields|signing-write)\.spec\.ts$/,
  // budgets for a loaded PC (EN844: a game keeps the CPU at 100% during gates); a spec's own longer test timeout stays
  timeout: 120_000,
  expect: { ...base.expect, timeout: 15_000 },
  use: { ...base.use, actionTimeout: 45_000, navigationTimeout: 45_000 },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
