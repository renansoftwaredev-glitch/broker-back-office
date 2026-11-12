import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// The document writer's spec in Chromium, Firefox and WebKit (Task QF-5 fix round 1, M3): the writer was only ever tested in Chromium, and
// the browsers edit text differently. The rest of the suite stays in Chromium (playwright.config.ts). `npm run test:e2e:writer`.
export default defineConfig({
  ...base,
  testMatch: /signing-writer\.spec\.ts$/,
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
