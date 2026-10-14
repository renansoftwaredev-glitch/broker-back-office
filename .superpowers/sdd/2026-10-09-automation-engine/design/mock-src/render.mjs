import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const require = createRequire("C:/Users/Renan/Desktop/AI CRM Platform Worktrees/release-1/package.json");
const { chromium } = require("@playwright/test");
const dir = process.argv[2], shots = process.argv[3];
const list = [["mock-workflows-list", ""], ["mock-workflow-start", ""], ["mock-workflow-builder", ""], ["mock-step-picker", ""], ["mock-navigation-home", ""], ["mock-navigation-home", "#palette", "mock-command-palette"]];
const b = await chromium.launch();
for (const [vp, w, h, mob] of [["desktop", 1440, 900, false], ["mobile", 390, 844, true]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: mob, hasTouch: mob });
  const p = await ctx.newPage();
  for (const [f, hash, alias] of list) {
    await p.goto(pathToFileURL(`${dir}/${f}.html`).href + hash, { waitUntil: "networkidle" });
    await p.evaluate(() => document.fonts.ready);
    const sw = await p.evaluate(() => document.documentElement.scrollWidth);
    if (sw > w) console.log("OVERFLOW", f, vp, sw);
    if (mob && !hash && f !== "mock-step-picker") {
      const h2 = await p.evaluate(() => document.documentElement.scrollHeight);
      await p.setViewportSize({ width: w, height: h2 });
      await p.screenshot({ path: `${shots}/${alias ?? f}-${vp}.png` });
      await p.setViewportSize({ width: w, height: h });
    } else await p.screenshot({ path: `${shots}/${alias ?? f}-${vp}.png`, fullPage: !hash && !mob });
  }
  await ctx.close();
}
await b.close();
console.log("rendered");
