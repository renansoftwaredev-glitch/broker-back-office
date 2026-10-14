// Task 94b mockups: the partner's "Refer a business" form, "My referrals", and the owner's referral link page. Run:
//   node partners-94b.mjs <out dir>                     writes mock-partner-refer.html, mock-partner-referrals.html, mock-referral-link.html
//   node partners-94b.mjs <out dir> <png dir>           also renders them at 1440 and 390
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { icon, loadIcons, logoDark, page } from "./partners-base.mjs";

await loadIcons(["house", "send", "list", "log-out", "copy", "search", "inbox", "circle-check", "circle-dot", "badge-check", "circle-dollar-sign", "circle-x", "chevron-left", "chevron-right", "shield-check", "info", "triangle-alert"]);
const [out, shots] = process.argv.slice(2);

const CSS = `
body{background:var(--background)}
.pp-top{display:flex;align-items:center;gap:1rem;height:4rem;padding:0 2rem;background:var(--card);border-bottom:1px solid var(--border)}
.pp-top img{height:28px;width:auto;display:block}
.pp-top .prog{font-family:var(--font-heading);font-weight:600;font-size:1rem;padding-left:1rem;border-left:1px solid var(--border);white-space:nowrap}
.pp-top .who{margin-left:auto;display:flex;align-items:center;gap:.75rem;color:var(--muted-foreground)}
.pp-nav{display:flex;gap:.25rem;padding:0 1.5rem;background:var(--card);border-bottom:1px solid var(--border);overflow-x:auto}
.pp-nav a{display:inline-flex;align-items:center;gap:.5rem;height:2.75rem;padding:0 .75rem;font-weight:500;color:var(--muted-foreground);border-bottom:2px solid transparent;white-space:nowrap}
.pp-nav a[aria-current]{color:var(--foreground);border-bottom-color:var(--brand)}
.pp-main{max-width:64rem;margin:0 auto;padding:2.5rem 2rem 4rem}
.form{display:grid;grid-template-columns:1fr 1fr;gap:1rem 1.25rem;padding:1.5rem}
.full{grid-column:1/-1}
.form h2{grid-column:1/-1;margin-top:.5rem}
.form h2:first-child{margin-top:0}
.tick{display:flex;gap:.75rem;align-items:flex-start;padding:.875rem 1rem;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface-2);line-height:1.375rem}
.box{width:1.125rem;height:1.125rem;flex-shrink:0;margin-top:.125rem;border:1.5px solid var(--input);border-radius:.25rem;background:var(--card)}
.box.on{background:var(--primary);border-color:var(--primary);position:relative}
.box.on::after{content:"";position:absolute;left:5px;top:1px;width:5px;height:10px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}
.err{color:var(--destructive);font-size:.8125rem;display:flex;gap:.375rem;align-items:center}
.input.bad,.textarea.bad{border-color:var(--destructive);box-shadow:0 0 0 1px var(--destructive)}
.note{display:flex;gap:.625rem;align-items:flex-start;padding:.75rem 1rem;border-radius:var(--radius);background:var(--info-soft);color:oklch(0.38 0.08 250)}
.actions{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}
.word{display:inline-flex;align-items:center;gap:.3rem;height:1.5rem;padding:0 .5rem;border-radius:999px;font-size:.75rem;font-weight:500;white-space:nowrap}
.w-rec{background:var(--secondary);color:var(--secondary-foreground,var(--foreground))}
.w-rev{background:var(--info-soft);color:var(--info)}
.w-app{background:var(--brand-soft);color:oklch(0.42 0.09 70)}
.w-fun{background:var(--success-soft);color:var(--success)}
.w-no{background:var(--secondary);color:var(--muted-foreground)}
table{width:100%;border-collapse:collapse}
th{height:2.5rem;padding:0 1rem;text-align:left;font-size:.78125rem;font-weight:500;color:var(--muted-foreground);border-bottom:1px solid var(--border);background:var(--surface-2)}
td{height:3.25rem;padding:.5rem 1rem;border-bottom:1px solid var(--border)}
tr:last-child td{border-bottom:0}
.tools{display:flex;gap:.75rem;align-items:center;margin:1.5rem 0 1rem}
.tools .input{max-width:22rem;height:2.5rem}
.pager{display:flex;justify-content:space-between;align-items:center;padding:.75rem 1rem;border-top:1px solid var(--border)}
.status{display:flex;gap:.5rem;align-items:center;padding:.75rem 1rem;border-radius:var(--radius);background:var(--success-soft);color:var(--success);margin-top:1.25rem}
.public{max-width:40rem;margin:0 auto;padding:2.5rem 1rem 4rem;display:flex;flex-direction:column;gap:1.5rem}
.public img{height:32px;width:auto;align-self:center}
.lead{font-size:.9375rem;line-height:1.5rem;color:var(--muted-foreground)}
@media (max-width:767px){
  .pp-top{padding:0 1rem;height:3.5rem}.pp-top img{height:24px}.pp-top .prog,.hide-m{display:none}
  .pp-nav{padding:0 .5rem}
  .pp-main{padding:1.5rem 1rem 3rem}
  .form{grid-template-columns:1fr;padding:1.25rem}
  .page-title{font-size:1.5rem;line-height:2rem}
  table,thead,tbody,tr,td{display:block}thead{display:none}
  tbody tr{padding:.75rem 1rem;border-bottom:1px solid var(--border)}td{height:auto;padding:.125rem 0;border:0}
  .tools .input{max-width:none}
}`;

const top = (current) => `<header class="pp-top">
  <img alt="Trifecta" src="data:image/png;base64,${logoDark}">
  <span class="prog">Trifecta Funding</span>
  <div class="who"><span class="hide-m">Dana Whitfield</span><button class="btn btn-outline btn-sm" type="button">${icon("log-out", "ic-xs")}Sign out</button></div>
</header>
<nav class="pp-nav" aria-label="Partner portal">
  <a href="#" ${current === "home" ? 'aria-current="page"' : ""}>${icon("house", "ic-sm")}Home</a>
  <a href="#" ${current === "refer" ? 'aria-current="page"' : ""}>${icon("send", "ic-sm")}Refer a business</a>
  <a href="#" ${current === "list" ? 'aria-current="page"' : ""}>${icon("list", "ic-sm")}My referrals</a>
</nav>`;

const field = (label, id, value = "", extra = "") => `<div class="field ${extra}"><label class="label" for="${id}">${label}</label><input class="input" id="${id}" value="${value}" style="height:2.5rem"></div>`;
const ticks = (a, b) => `<label class="tick full"><span class="box on"></span><span>${a}</span></label>
<label class="tick full"><span class="box"></span><span>${b}</span></label>`;

const refer = page(
  "Refer a business · Trifecta Funding partners",
  CSS,
  `${top("refer")}
<main class="pp-main" style="max-width:48rem">
  <h1 class="page-title">Refer a business</h1>
  <p class="intro">Send us a business owner who asked to hear about funding. We email them to confirm, then call them, usually the same day.</p>
  <form class="card form" style="margin-top:1.5rem">
    <h2 class="section-title">The business owner</h2>
    ${field("First name", "f", "Maria")}${field("Last name", "l", "Gonzalez")}
    ${field("Business name", "b", "Gonzalez Landscaping LLC", "full")}
    ${field("Email", "e", "maria@gonzalezlandscaping.example")}
    <div class="field"><label class="label" for="p">Phone</label><input class="input bad" id="p" value="555-01" style="height:2.5rem"><span class="err">${icon("triangle-alert", "ic-xs")}Enter a 10-digit US phone number.</span></div>
    <div class="field full"><label class="label" for="u">What are the funds for?</label><div class="select" style="height:2.5rem"><span>Equipment</span>${icon("chevron-right", "ic-sm")}</div></div>
    <div class="field full"><label class="label" for="n">Notes (optional)</label><textarea class="textarea" id="n">Best time to call is after 3 PM. Needs a second mower and a trailer before spring.</textarea><span class="hint">Do not include Social Security, card or account numbers.</span></div>
    <h2 class="section-title">Before you send</h2>
    ${ticks("This is a business, and the person I am referring owns or runs it.", "The owner asked me to refer them and agreed that Trifecta Funding may contact them by email and phone about funding for their business.")}
    <p class="note full">${icon("info", "ic-sm")}<span>We email the owner to confirm. We never text about funding.</span></p>
    <div class="actions full"><button class="btn btn-primary" type="button" style="height:2.75rem;padding:0 1.25rem">${icon("send", "ic-sm")}Send referral</button></div>
  </form>
</main>`,
);

const W = { rec: ["Received", "circle-dot"], rev: ["In review", "search"], app: ["Approved", "badge-check"], fun: ["Funded", "circle-dollar-sign"], no: ["Not a fit", "circle-x"] };
const word = (k) => `<span class="word w-${k}">${icon(W[k][1], "ic-xs")}${W[k][0]}</span>`;
const rows = [
  ["Oct 14, 2026", "Maria G.", "Gonzalez Landscaping LLC", "rec"],
  ["Oct 11, 2026", "Darnell P.", "Parker Auto Body", "rev"],
  ["Oct 6, 2026", "Aisha K.", "Kareem Family Dental", "app"],
  ["Sep 28, 2026", "Tom B.", "Brightline Logistics", "fun"],
  ["Sep 19, 2026", "Lena S.", "Sorensen Bakery", "no"],
];
const list = page(
  "My referrals · Trifecta Funding partners",
  CSS,
  `${top("list")}
<main class="pp-main">
  <h1 class="page-title">My referrals</h1>
  <p class="intro">Every business you referred and where it stands. We update this as the file moves.</p>
  <p class="status" role="status">${icon("circle-check", "ic-sm")}Referral sent. We'll email the owner to confirm they want to hear from us.</p>
  <form class="tools"><label class="sr-only" for="q">Search by name or business</label><input class="input" id="q" placeholder="Search by name or business"><button class="btn btn-outline" type="button" style="height:2.5rem">${icon("search", "ic-sm")}Search</button></form>
  <div class="card">
    <table><thead><tr><th>Date</th><th>Owner</th><th>Business</th><th>Status</th></tr></thead>
    <tbody>${rows.map(([d, o, b, k]) => `<tr><td class="num meta">${d}</td><td>${o}</td><td style="font-weight:500">${b}</td><td>${word(k)}</td></tr>`).join("")}</tbody></table>
    <div class="pager"><span class="meta">5 referrals</span><span style="display:flex;gap:.5rem"><button class="btn btn-outline btn-sm" disabled>${icon("chevron-left", "ic-xs")}Newer</button><button class="btn btn-outline btn-sm" disabled>Older${icon("chevron-right", "ic-xs")}</button></span></div>
  </div>
</main>`,
);

const link = page(
  "Trifecta Funding",
  CSS,
  `<main class="public">
  <img alt="Trifecta" src="data:image/png;base64,${logoDark}">
  <div>
    <h1 class="page-title">Lakeshore Capital referred you to Trifecta Funding</h1>
    <p class="lead" style="margin-top:.5rem">Tell us about your business and how to reach you. A funding advisor will contact you by email or phone.</p>
  </div>
  <form class="card form">
    ${field("First name", "f2")}${field("Last name", "l2")}
    ${field("Business name", "b2", "", "full")}
    ${field("Email", "e2")}${field("Phone", "p2")}
    <div class="field full"><label class="label">What are the funds for?</label><div class="select" style="height:2.5rem"><span class="meta">Choose one</span>${icon("chevron-right", "ic-sm")}</div></div>
    <div class="field full"><label class="label">Anything we should know? (optional)</label><textarea class="textarea"></textarea><span class="hint">Do not include Social Security, card or account numbers.</span></div>
    ${ticks("I own or run this business, and I am asking about funding for the business.", "I agree that Trifecta Funding may contact me by email and phone about funding for my business. I can ask them to stop at any time.")}
    <div class="actions full"><button class="btn btn-primary" type="button" style="height:2.75rem;padding:0 1.25rem;width:100%">${icon("send", "ic-sm")}Send my details</button></div>
    <p class="meta full" style="display:flex;gap:.5rem;align-items:center">${icon("shield-check", "ic-xs")}We never text you about funding. Your details go only to Trifecta Funding.</p>
  </form>
</main>`,
);

const files = { "mock-partner-refer": refer, "mock-partner-referrals": list, "mock-referral-link": link };
for (const [name, html] of Object.entries(files)) writeFileSync(`${out}/${name}.html`, html);
console.log("wrote", Object.keys(files).join(", "));

if (shots) {
  const require = createRequire("C:/Users/Renan/Desktop/AI CRM Platform Worktrees/lane2/package.json");
  const { chromium } = require("@playwright/test");
  const b = await chromium.launch();
  for (const [vp, w, h, mob] of [["1440", 1440, 900, false], ["390", 390, 844, true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: mob, hasTouch: mob });
    const p = await ctx.newPage();
    for (const f of Object.keys(files)) {
      await p.goto(pathToFileURL(`${out}/${f}.html`).href, { waitUntil: "networkidle" });
      await p.evaluate(() => document.fonts.ready);
      const sw = await p.evaluate(() => document.documentElement.scrollWidth);
      if (sw > w) console.log("OVERFLOW", f, vp, sw);
      await p.screenshot({ path: `${shots}/${f}-${vp}.png`, fullPage: true });
    }
    await ctx.close();
  }
  await b.close();
  console.log("rendered");
}
