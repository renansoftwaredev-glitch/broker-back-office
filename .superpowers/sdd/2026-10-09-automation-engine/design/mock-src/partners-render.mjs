import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const require = createRequire("C:/Users/Renan/Desktop/AI CRM Platform Worktrees/lane2/package.json");
const { chromium } = require("@playwright/test");
const dir = process.argv[2], shots = process.argv[3];
const list = ["mock-partner-sign-in", "mock-partner-home", "mock-partners-list", "mock-partner-detail"];
const b = await chromium.launch();
for (const [vp, w, h, mob] of [["1440", 1440, 900, false], ["390", 390, 844, true]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: mob, hasTouch: mob });
  const p = await ctx.newPage();
  for (const f of list) {
    await p.goto(pathToFileURL(`${dir}/${f}.html`).href, { waitUntil: "networkidle" });
    await p.evaluate(() => document.fonts.ready);
    const sw = await p.evaluate(() => document.documentElement.scrollWidth);
    if (sw > w) console.log("OVERFLOW", f, vp, sw);
    await p.screenshot({ path: `${shots}/${f}-${vp}.png`, fullPage: true });
  }
  await ctx.close();
}
await b.close();
console.log("rendered");
