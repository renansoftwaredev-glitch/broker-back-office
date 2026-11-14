import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// Every editor spec (`*.editor.spec.ts`) in Chromium, Firefox and WebKit (Task QF-7): the signing writer passed in Chromium and was broken
// for a person, and QA-3 found faults that only Firefox or WebKit show. tests/unit/editor-specs.test.ts keeps these specs on real input
// (the mouse and page.keyboard). The main config still runs them, in Chromium, with the rest of the suite. `npm run test:e2e:editors`.
export default defineConfig({
  ...base,
  testMatch: /\.editor\.spec\.ts$/,
  // budgets for a loaded PC (EN844: a game keeps the CPU at 100% during gates); a spec's own longer test timeout stays
  timeout: 120_000,
  expect: { ...base.expect, timeout: 15_000 },
  // a failure keeps its trace (test-results/), so a load flake shows why: AUT-026 once in Firefox (QF-7 review Minor 6)
  use: { ...base.use, trace: "retain-on-failure", actionTimeout: 45_000, navigationTimeout: 45_000 },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
