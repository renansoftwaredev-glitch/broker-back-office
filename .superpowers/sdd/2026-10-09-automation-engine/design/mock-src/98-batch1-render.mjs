// Renders the Task 98 batch 1 mocks to PNGs at 1440 and 390. Run: node 98-batch1-render.mjs <mocks/98 dir>
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const require = createRequire("C:/Users/Renan/Desktop/AI CRM Platform Automations/package.json");
const { chromium } = require("@playwright/test");
const dir = process.argv[2];
const b = await chromium.launch();
for (const [vp, w, h, mob] of [["1440", 1440, 900, false], ["390", 390, 844, true]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: mob, hasTouch: mob });
  const p = await ctx.newPage();
  for (const name of ["mock-98-packs", "mock-98-pack-setup", "mock-98-hq"]) {
    await p.goto(pathToFileURL(`${dir}/${name}.html`).href, { waitUntil: "networkidle" });
    await p.evaluate(() => document.fonts.ready);
    const sw = await p.evaluate(() => document.documentElement.scrollWidth);
    if (sw > w) console.log("OVERFLOW", name, vp, sw);
    await p.screenshot({ path: `${dir}/${name}-${vp}.png`, fullPage: true });
  }
  await ctx.close();
}
await b.close();
console.log("rendered");
