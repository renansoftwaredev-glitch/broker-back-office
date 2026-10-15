// Task 98 batch 1 mocks (design audit 2026-10-15): Industry packs list, one pack's setup page (HVAC), and Agency HQ.
// Data is the seeded demo (release/r2, Oct 15 2026): pack counts and "helps with" lines from each pack's roi.estimates[].need, the HVAC
// ready-made workflows from src/lib/automation/goals.ts, HQ numbers and flags from the demo agency. Run: node 98-batch1.mjs <out dir>
import { readFileSync, writeFileSync } from "node:fs";
const LOGO = readFileSync("C:/Users/Renan/Desktop/AI CRM Platform Automations/public/brand/logo-horizontal-white.png").toString("base64");
import { icon, loadIcons, page } from "./base-local.mjs";

await loadIcons([
  "house", "users", "square-kanban", "workflow", "file-pen-line", "receipt", "settings", "search", "star", "gauge", "list-checks", "bell", "menu",
  "chevrons-up-down", "building", "tag", "user-cog", "package", "scroll-text", "landmark", "shield-alert", "plus", "arrow-left", "fan", "droplets",
  "hammer", "scale", "bot", "credit-card", "briefcase", "calendar-check", "store", "phone-missed", "zap", "mail", "clock", "circle-check",
  "triangle-alert", "chevron-right", "check", "info", "kanban", "text-cursor-input", "tags", "list-filter", "hourglass", "calendar-clock",
  "arrow-up-right", "file-text", "circle-dollar-sign", "chevron-down", "ellipsis-vertical", "layers", "stethoscope", "dumbbell", "utensils",
  "lock", "hand-coins", "activity", "star", "message-square-text", "users-round", "x",
]);

const out = process.argv[2];

// ---------- agency shell (the built Task 96 agency menu) ----------
function agencyShell({ active, body, mobileTitle }) {
  const item = (key, label, ic) => `<li><a href="#" ${active === key ? 'aria-current="page"' : ""}>${icon(ic)}<span>${label}</span></a></li>`;
  return `<div class="shell">
<aside class="side"><div class="side-in">
  <a class="logo" href="#"><img alt="Trifecta home" src="data:image/png;base64,${LOGO}"></a>
  <button class="switcher" aria-label="Choose a client"><span class="mono">${icon("building", "ic-sm")}</span><span style="min-width:0;flex:1"><b>Choose a client</b></span>${icon("chevrons-up-down", "ic-sm")}</button>
  <nav class="nav" aria-label="Main">
    <div><ul>${item("hq", "HQ", "gauge")}${item("clients", "Clients", "building")}${item("tasks", "My tasks", "list-checks")}</ul></div>
    <div><h3>Run the agency</h3><ul>${item("plans", "Plans and prices", "tag")}${item("team", "Team", "user-cog")}${item("packs", "Industry packs", "package")}</ul></div>
    <div><h3>Records and compliance</h3><ul>${item("audit", "Audit log", "scroll-text")}${item("rules", "State rules", "landmark")}${item("incidents", "Incidents", "shield-alert")}</ul></div>
  </nav>
</div></aside>
<div class="main">
  <header class="top">
    <button class="find" aria-label="Find anything (Control K)">${icon("search", "ic-sm")}<span>Find a contact, deal, workflow or page…</span><span class="kbd">Ctrl K</span></button>
    <span class="spacer"></span>
    <span class="chip chip-off">Demo data</span>
    <a class="btn btn-ghost btn-sm" href="#">${icon("list-checks", "ic-sm")}My tasks</a>
    <button class="btn btn-ghost btn-icon" aria-label="Notifications">${icon("bell", "ic-sm")}</button>
    <span class="avatar">RC</span>
  </header>
  <header class="mtop">
    <button class="btn btn-ghost btn-icon" aria-label="Open the menu">${icon("menu", "ic-sm")}</button>
    <span class="where">${mobileTitle}</span>
    <button class="btn btn-ghost btn-icon" aria-label="Find anything">${icon("search", "ic-sm")}</button>
  </header>
  ${body}
</div>
</div>`;
}

const SHARED = `
.content{display:flex;flex-direction:column;gap:1.75rem}
.head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:.75rem 1.5rem}
.back{display:inline-flex;align-items:center;gap:.25rem;color:var(--muted-foreground);font-size:.875rem;margin-bottom:.5rem}
.tile{display:flex;align-items:center;justify-content:center;width:2.25rem;height:2.25rem;border-radius:calc(var(--radius)*.8);background:var(--secondary);color:var(--foreground);flex-shrink:0}
.tile.brand{background:var(--brand-soft);color:oklch(0.45 0.09 70)}
.tile.warn{background:var(--warning-soft);color:var(--warning)}
.tile.bad{background:var(--destructive-soft);color:var(--destructive)}
.tile.info{background:var(--info-soft);color:var(--info)}
.sec-head{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;flex-wrap:wrap;margin-bottom:.75rem}
.link{text-decoration:underline;text-underline-offset:4px;font-weight:500}
.searchbox{display:flex;align-items:center;gap:.5rem;height:2.25rem;width:18rem;max-width:100%;padding:0 .75rem;border:1px solid var(--input);border-radius:calc(var(--radius)*.8);background:var(--card);color:var(--muted-foreground)}
.pinned{display:none}
@media (max-width:767px){
  .pinned{display:flex;position:fixed;left:0;right:0;bottom:0;padding:.75rem 1rem;background:oklch(1 0 0 / .94);backdrop-filter:blur(8px);border-top:1px solid var(--border);z-index:6}
  .pinned .btn{flex:1;height:2.75rem}
  .head .btn-primary{display:none}
  .searchbox{width:100%}
}
`;

// ---------- 1. Industry packs list ----------
const PACKS = {
  industries: [
    { key: "hvac", name: "HVAC", ic: "fan", base: "Job / estimate business", w: 10, p: 5, f: 19, used: ["Northside Heating & Air"],
      helps: ["Calls nobody answers (mid-job, nights, summer)", "Unsold replacement estimates", "Maintenance-plan renewals that lapse"] },
    { key: "plumbing", name: "Plumbing", ic: "droplets", base: "Job / estimate business", w: 10, p: 5, f: 19, used: ["Clearflow Plumbing"],
      helps: ["Emergency and after-hours calls", "Water-heater, repipe and sewer quotes not followed up", "Membership renewals"] },
    { key: "roofing", name: "Roofing", ic: "hammer", base: "Job / estimate business", w: 10, p: 3, f: 20, used: ["Summit Roofing"],
      helps: ["Slow first reply on the most expensive leads", "Proposals not followed up", "Claim status calls and storm paperwork"] },
    { key: "law-firm", name: "Law firm", ic: "scale", base: "High-ticket consult business", w: 9, p: 4, f: 19, used: ["Hartley & Cole Law"],
      helps: ["Intake calls nobody answers", "Web forms and chats answered slowly or never", "Admin and intake time"] },
    { key: "ai-agency", name: "AI agency", ic: "bot", base: "B2B services and coaching", w: 14, p: 4, f: 26, used: ["Trifecta"],
      helps: ["Booked calls that never show", "Follow-up after calls and proposals that slips", "Clients who leave without warning"] },
  ],
  bases: [
    { name: "Job / estimate business", ic: "briefcase", w: 10, p: 2, f: 9, helps: ["Calls nobody answers", "Estimates nobody follows up"] },
    { name: "Appointment-based business", ic: "calendar-check", w: 9, p: 3, f: 15, helps: ["Calls nobody answers, worst at lunch", "No-shows"] },
    { name: "High-ticket consult business", ic: "users-round", w: 9, p: 4, f: 8, helps: ["Inquiries nobody answers", "Not-ready leads never nurtured"] },
    { name: "B2B services and coaching", ic: "message-square-text", w: 9, p: 3, f: 14, helps: ["Booked calls that never show", "Follow-up that slips"] },
    { name: "Membership business", ic: "dumbbell", w: 9, p: 5, f: 18, helps: ["Failed payments", "Members who quit in the first months"] },
    { name: "Visit / transaction business (restaurant, retail)", ic: "utensils", w: 9, p: 1, f: 18, helps: ["Calls and carts nobody answers", "First-time guests who never return"] },
  ],
  internal: [
    { name: "Funding brokerage", ic: "hand-coins", w: 10, p: 8, f: 52, used: ["Trifecta Funding"] },
    { name: "Credit repair", ic: "credit-card", w: 9, p: 5, f: 13, used: [] },
  ],
};

const counts = (p) => `<p class="counts meta">${icon("workflow", "ic-xs")}<span><b>${p.w}</b> ready-made workflows</span><span aria-hidden="true">·</span><span><b>${p.p}</b> pipelines</span><span aria-hidden="true">·</span><span><b>${p.f}</b> fields</span></p>`;
const packCard = (p) => `<li class="card pack">
  <div class="pack-top">
    <span class="tile brand">${icon(p.ic)}</span>
    ${p.used?.length ? `<span class="chip chip-on">${icon("circle-check", "ic-xs")}In use · ${p.used.length} client</span>` : ""}
  </div>
  <h3 class="section-title"><a href="#" class="stretch">${p.name}</a></h3>
  <div class="helps"><span class="meta">Helps with</span><ul>${p.helps.map((h) => `<li>${icon("check", "ic-xs")}<span>${h}</span></li>`).join("")}</ul></div>
  <div class="pack-foot">
    ${counts(p)}
    <a href="#" class="btn btn-outline btn-sm">Use for a new client</a>
  </div>
</li>`;
const baseRow = (p) => `<li><span class="tile">${icon(p.ic, "ic-sm")}</span><span class="b-main"><a href="#" class="b-name stretch">${p.name}</a><span class="meta">${p.helps.join(" · ")}</span></span><span class="meta num hide-m">${p.w} workflows · ${p.p} pipeline${p.p === 1 ? "" : "s"}</span><a href="#" class="btn btn-ghost btn-sm b-use">Use${'<span class="sr-only"> ' + p.name + "</span>"}</a></li>`;

const packsCss = SHARED + `
.toolbar{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}
.seg{display:flex;gap:1.25rem;border-bottom:1px solid var(--border)}
.seg a{padding:.5rem 0;font-weight:500;color:var(--muted-foreground);display:flex;gap:.375rem;align-items:baseline;border-bottom:2px solid transparent;margin-bottom:-1px}
.seg a[aria-current]{color:var(--foreground);border-color:var(--foreground)}
.seg small{font-size:.75rem;color:var(--muted-foreground)}
.packs{list-style:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem}
.pack{position:relative;display:flex;flex-direction:column;gap:.75rem;padding:1.25rem;transition:box-shadow .15s,border-color .15s}
.pack:hover{box-shadow:var(--elev-md);border-color:oklch(0.86 0.01 262)}
.pack-top{display:flex;align-items:flex-start;justify-content:space-between;gap:.5rem}
.stretch::after{content:"";position:absolute;inset:0}
.pack .btn,.base .b-use{position:relative;z-index:1}
.helps{display:flex;flex-direction:column;gap:.375rem}
.helps ul{list-style:none;display:flex;flex-direction:column;gap:.25rem}
.helps li{display:flex;gap:.5rem;align-items:flex-start;line-height:1.25rem}
.helps li .ic-xs{margin-top:3px;color:var(--success)}
.pack-foot{margin-top:auto;display:flex;flex-direction:column;gap:.75rem;padding-top:.75rem;border-top:1px solid var(--border)}
.counts{display:flex;align-items:center;gap:.375rem;flex-wrap:wrap}
.counts b{color:var(--foreground);font-weight:600}
.counts span{white-space:nowrap}
.pack-foot .btn{align-self:flex-start}
.base{list-style:none;padding:0}
.base li{position:relative;display:grid;grid-template-columns:2.25rem minmax(0,1fr) auto auto;gap:.875rem;align-items:center;padding:.875rem 1.25rem;border-bottom:1px solid var(--border)}
.base li:last-child{border-bottom:0}
.base li:hover{background:var(--surface-2)}
.b-main{display:flex;flex-direction:column;gap:.125rem;min-width:0}
.b-name{font-weight:600;font-size:.9375rem}
.quiet summary{display:flex;align-items:center;gap:.5rem;cursor:pointer;list-style:none;font-weight:500;padding:.25rem 0}
.quiet summary::-webkit-details-marker{display:none}
.lock{color:var(--muted-foreground)}
@media (max-width:1279px){.packs{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:767px){
  .packs{grid-template-columns:minmax(0,1fr)}
  .base li{grid-template-columns:2.25rem minmax(0,1fr) auto;padding:.875rem 1rem}
  .seg{gap:1rem;overflow:visible;flex-wrap:wrap}
}
`;
const packsBody = `<main class="content">
  <div class="head">
    <div>
      <h1 class="page-title">Industry packs</h1>
      <p class="intro">The setup a new client starts with: ready-made workflows, pipelines and fields for its kind of business. Each client gets its own copy, so you can change it later.</p>
    </div>
    <a href="#" class="btn btn-primary">${icon("plus", "ic-sm")}New client</a>
  </div>
  <div class="toolbar">
    <h2 id="ind" class="section-title">Industries <span class="meta" style="font-family:var(--font-sans)">5</span></h2>
    <label class="searchbox">${icon("search", "ic-sm")}<span>Search packs, like “dental” or “roof”</span></label>
  </div>
  <section aria-labelledby="ind" style="margin-top:-1rem">
    <ul class="packs">${PACKS.industries.map(packCard).join("")}</ul>
  </section>
  <section aria-labelledby="gen">
    <div class="sec-head"><div><h2 id="gen" class="section-title">General starting points</h2><p class="meta">Pick one when no industry above fits. Each is the base an industry pack is built on.</p></div></div>
    <ul class="card base">${PACKS.bases.map(baseRow).join("")}</ul>
  </section>
  <details class="quiet">
    <summary>${icon("chevron-right", "ic-sm")}<span>Trifecta only (2)</span><span class="meta">Funding brokerage, Credit repair: for Trifecta's own businesses, never offered to clients</span></summary>
  </details>
</main>
<div class="pinned"><a href="#" class="btn btn-primary">${icon("plus", "ic-sm")}New client</a></div>`;
writeFileSync(`${out}/mock-98-packs.html`, page("Industry packs", packsCss, agencyShell({ active: "packs", body: packsBody, mobileTitle: "Industry packs" })));

// ---------- 2. One pack's setup (HVAC) ----------
const WF = [
  ["Win new leads", "zap", "Answer every new lead right away", "When a new lead arrives", ", open a deal, text them, follow up if they do not reply in 15 minutes, and give your team a call task.", 6],
  ["Win new leads", "phone-missed", "Never lose a missed call", "When a call is missed", ", tell your team at once, create a call-back task, then text the caller back.", 4],
  ["Keep appointments", "calendar-check", "Cut no-shows", "When an appointment is booked or moved", ", confirm it, then remind them the day before and 2 hours before.", 9],
  ["Keep appointments", "calendar-clock", "Win back a no-show", "When someone does not show up", ", email them to choose a new time and give your team a call task.", 5],
  ["Get paid", "receipt", "Get paid faster", "When an invoice is past due", ", send a reminder at once, after 6 days and after 13 days, then give your team a call task.", 7],
  ["Get paid", "circle-dollar-sign", "Thank every payment", "When a payment comes in", ", email the customer a receipt.", 1],
  ["Get paid", "kanban", "Send the bill when the job is done", "When a job moves to Completed", ", email a payment link for the deal's value and move the deal to Invoiced.", 5],
  ["Get reviews", "star", "Ask every happy customer for a review", "When a deal is won", ", ask for a review the next day, and once more 3 days later.", 4],
  ["Get reviews", "message-square-text", "Answer every new review", "When a new Google review comes in", ", draft a reply, wait for an owner or admin to approve or edit it, then post it under the review.", 3],
  ["Keep the team on track", "clock", "Start each day knowing what matters", "Every day at 7:00 AM", ", email the owners and admins yesterday's leads and won deals and today's tasks.", 1],
];
const PIPES = [
  ["Service and install", ["New Lead", "Dispatched / Diagnostic Booked", "Diagnostic Complete", "Repair Quoted / Replacement Estimate", "Options Presented (Good / Better / Best)", "Financing Pending"], "Sold", "Lost"],
  ["Job delivery", ["Scheduled", "In Progress", "Completed", "Invoiced"], "Paid", "Cancelled"],
  ["Maintenance memberships", ["Offered", "Enrolled", "Tune-Up 1 Scheduled", "Tune-Up 1 Done", "Tune-Up 2 Scheduled", "Tune-Up 2 Done", "Renewal Due (60 / 30 / 0 Days)", "Win-Back"], "Renewed", "Lapsed"],
  ["Unsold estimates", ["Estimate Open", "Follow-Up 1 (24 Hours)", "Follow-Up 2 (3 Days)", "Follow-Up 3 (7 Days)", "Nurture (30 / 60 / 90 Days)", "Re-engaged"], "Sold", "Lost"],
  ["Financing", ["Application Sent", "Counter Offer", "Approved"], "Funded", "Declined"],
];
const FIELDS_C = [["Property type", "Choice: Single-family, Townhome, Condo, Multi-family, Commercial"], ["Owner or renter", "Choice: Owner, Renter"], ["Last service", "Date"], ["Equipment type", "Several choices: AC, Heat pump, Furnace, Boiler, Mini-split, Water heater"], ["Equipment brand", "Choice: Carrier, Trane, Lennox, Goodman, Rheem, Other"], ["Equipment install year", "Number"]];
const FIELDS_D = [["Service address", "Text"], ["Financing status", "Choice: Not offered, Applied, Approved, Declined, Funded"], ["Estimate sent on", "Date"], ["Lost reason", "Choice: Price, Timing, Went with competitor, Financing declined, No response"], ["Emergency call", "Yes or no"]];
const TAGS = ["New lead", "Estimate sent", "Repeat customer", "Referral", "Review requested", "Reviewed", "Do not contact", "Web lead", "Maintenance member", "Financing applicant", "Replacement candidate", "Emergency call"];
const LISTS = [["New in the last 7 days", "Contacts added in the last 7 days"], ["Past customers 12+ months", "Last service more than a year ago"], ["Served, review not requested", "Last service filled in, no review asked for yet"], ["Maintenance plan members", "Contacts on a maintenance plan"]];
const MIND = [["TCPA consent before marketing texts and calls", "Get written consent before automated marketing texts."], ["Scrub numbers against Do Not Call lists", "Check national and state lists before cold outreach."], ["Financing ads follow Regulation Z", "Ads that quote payments must show the full terms."], ["Show the license number in ads", "Many states require the contractor license in ads."]];

const goals = [...new Set(WF.map((w) => w[0]))];
const setupCss = SHARED + `
.layout{display:grid;grid-template-columns:13rem minmax(0,1fr);gap:2rem;align-items:start}
.toc{position:sticky;top:5.5rem;display:flex;flex-direction:column;gap:2px}
.toc h2{font-size:.75rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);padding:0 .625rem .375rem}
.toc a{display:flex;justify-content:space-between;align-items:center;height:2rem;padding:0 .625rem;border-radius:calc(var(--radius)*.8);color:var(--muted-foreground);font-weight:500}
.toc a[aria-current]{background:var(--card);color:var(--foreground);box-shadow:var(--elev-xs);border:1px solid var(--border)}
.toc a small{font-size:.75rem}
.secs{display:flex;flex-direction:column;gap:1.25rem;min-width:0}
.sec{padding:1.25rem 1.5rem}
.sec>header{display:flex;align-items:flex-start;gap:.75rem;margin-bottom:1rem}
.sec>header p{margin-top:.125rem}
.helps-band{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem}
.helps-band div{display:flex;gap:.75rem;align-items:flex-start;padding:1rem;border-radius:var(--radius);background:var(--surface-2);border:1px solid var(--border)}
.helps-band b{display:block;font-weight:600;line-height:1.25rem}
.helps-band .meta{display:block}
.wf-group h3{font-size:.75rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);margin:1rem 0 .25rem}
.wf-group:first-of-type h3{margin-top:0}
.wf{list-style:none}
.wf li{display:grid;grid-template-columns:2.25rem minmax(0,1fr) auto;gap:.875rem;align-items:start;padding:.75rem 0;border-bottom:1px solid var(--border)}
.wf li:last-child{border-bottom:0}
.wf b{font-weight:600;font-size:.9375rem}
.wf p{color:var(--muted-foreground);margin-top:.125rem;max-width:68ch}
.wf p strong{color:var(--foreground);font-weight:500}
.pipe{padding:.875rem 0;border-bottom:1px solid var(--border)}
.pipe:last-child{border-bottom:0}
.pipe-h{display:flex;justify-content:space-between;align-items:baseline;gap:1rem;margin-bottom:.625rem}
.pipe-h b{font-weight:600;font-size:.9375rem}
.stages{list-style:none;display:flex;flex-wrap:wrap;gap:.375rem;counter-reset:s}
.stages li{display:inline-flex;align-items:center;gap:.375rem;height:1.875rem;padding:0 .625rem;border-radius:999px;background:var(--surface-2);border:1px solid var(--border);font-size:.8125rem;counter-increment:s}
.stages li::before{content:counter(s);font-size:.6875rem;font-weight:600;color:var(--muted-foreground);font-variant-numeric:tabular-nums}
.stages li.won{background:var(--success-soft);border-color:transparent;color:var(--success);font-weight:500}
.stages li.lost{background:var(--destructive-soft);border-color:transparent;color:var(--destructive);font-weight:500}
.stages li.won::before,.stages li.lost::before{content:none}
.more{display:inline-flex;align-items:center;gap:.375rem;font-weight:500;margin-top:.75rem}
.fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.5rem}
.fields h3{font-weight:600;margin-bottom:.25rem}
.fields dl{display:grid;grid-template-columns:minmax(8rem,auto) minmax(0,1fr);column-gap:1rem}
.fields dt,.fields dd{padding:.5rem 0;border-bottom:1px solid var(--border)}
.fields dt{font-weight:500}.fields dd{color:var(--muted-foreground)}
.tagchips{list-style:none;display:flex;flex-wrap:wrap;gap:.375rem}
.tagchips li{display:inline-flex;align-items:center;gap:.25rem;height:1.625rem;padding:0 .625rem;border-radius:999px;background:var(--secondary);font-size:.8125rem;font-weight:500}
.lists{list-style:none}
.lists li{display:flex;justify-content:space-between;gap:1rem;padding:.625rem 0;border-bottom:1px solid var(--border)}
.lists li:last-child{border-bottom:0}
.lists b{font-weight:600}
.mind{list-style:none;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.75rem}
.mind li{display:flex;gap:.625rem;padding:.875rem 1rem;border:1px solid var(--border);border-radius:var(--radius)}
.mind b{display:block;font-weight:600;line-height:1.25rem}
.note{display:flex;gap:.5rem;align-items:flex-start;color:var(--muted-foreground);font-size:.8125rem;margin-top:.75rem}
@media (max-width:1100px){.layout{grid-template-columns:minmax(0,1fr)}.toc{display:none}.helps-band{grid-template-columns:minmax(0,1fr)}}
@media (max-width:767px){
  .sec{padding:1rem}
  .fields,.mind{grid-template-columns:minmax(0,1fr)}
  .fields dl{grid-template-columns:minmax(0,1fr)}
  .fields dt{border-bottom:0;padding-bottom:0}.fields dd{padding-top:.125rem}
  .wf li{grid-template-columns:2.25rem minmax(0,1fr)}
  .wf li .chip{grid-column:2;justify-self:start}
  .jump{display:flex!important}
}
.jump{display:none;flex-wrap:wrap;gap:.375rem}
.jump a{display:inline-flex;align-items:center;height:2rem;padding:0 .75rem;border-radius:999px;border:1px solid var(--border);background:var(--card);font-weight:500;font-size:.8125rem}
`;
const sec = (id, title, ic, intro, inner, count) => `<section class="card sec" id="${id}" aria-labelledby="${id}-h">
  <header><span class="tile">${icon(ic, "ic-sm")}</span><div><h2 id="${id}-h" class="section-title">${title}${count ? ` <span class="meta" style="font-family:var(--font-sans);font-weight:500">${count}</span>` : ""}</h2><p class="meta">${intro}</p></div></header>
  ${inner}
</section>`;
const setupBody = `<main class="content">
  <div class="head">
    <div>
      <a href="#" class="back">${icon("arrow-left", "ic-sm")}Industry packs</a>
      <div style="display:flex;align-items:center;gap:.75rem"><span class="tile brand" style="width:2.75rem;height:2.75rem">${icon("fan")}</span><h1 class="page-title">HVAC</h1></div>
      <p class="intro">What a new heating and cooling client gets on day one. Their copy can change later; this pack stays as it is.</p>
      <p class="meta" style="margin-top:.375rem">Version 5 · Published Oct 15, 2026 · Built on Job / estimate business · Used by <a class="link" href="#">Northside Heating &amp; Air</a></p>
    </div>
    <a href="#" class="btn btn-primary">${icon("plus", "ic-sm")}Use for a new client</a>
  </div>
  <nav class="jump" aria-label="On this page"><a href="#workflows">Workflows 10</a><a href="#pipelines">Pipelines 5</a><a href="#fields">Fields 19</a><a href="#tags">Tags 12</a><a href="#lists">Saved lists 8</a><a href="#mind">Keep in mind 9</a></nav>
  <div class="layout">
    <nav class="toc" aria-label="On this page">
      <h2>On this page</h2>
      <a href="#helps" aria-current="true">What it helps with</a>
      <a href="#workflows">Ready-made workflows <small>10</small></a>
      <a href="#pipelines">Pipelines <small>5</small></a>
      <a href="#fields">Fields <small>19</small></a>
      <a href="#tags">Tags <small>12</small></a>
      <a href="#lists">Saved lists <small>8</small></a>
      <a href="#mind">Keep in mind <small>9</small></a>
    </nav>
    <div class="secs">
      <section id="helps" aria-label="What it helps with" class="helps-band">
        <div><span class="tile warn">${icon("phone-missed", "ic-sm")}</span><span><b>Calls nobody answers</b><span class="meta">Mid-job, nights and the summer rush</span></span></div>
        <div><span class="tile warn">${icon("file-text", "ic-sm")}</span><span><b>Unsold replacement estimates</b><span class="meta">Quotes that go quiet after the visit</span></span></div>
        <div><span class="tile warn">${icon("calendar-clock", "ic-sm")}</span><span><b>Maintenance plans that lapse</b><span class="meta">Renewals nobody chases</span></span></div>
      </section>
      ${sec("workflows", "Ready-made workflows", "workflow", "Added to the client switched off. Nothing runs until someone switches it on.",
        goals.map((g) => `<div class="wf-group"><h3>${g}</h3><ul class="wf">${WF.filter((w) => w[0] === g).map(([, ic, t, when, rest, n]) => `<li><span class="tile">${icon(ic, "ic-sm")}</span><div><b>${t}</b><p><strong>${when}</strong>${rest}</p></div><span class="chip chip-off">${n} step${n === 1 ? "" : "s"}</span></li>`).join("")}</ul></div>`).join(""), "10")}
      ${sec("pipelines", "Pipelines", "kanban", "Where each deal stands. Deals move left to right; the last two stages close a deal as won or lost.",
        PIPES.slice(0, 2).map(([n, st, won, lost]) => `<div class="pipe"><div class="pipe-h"><b>${n}</b><span class="meta">${st.length + 2} stages</span></div><ol class="stages">${st.map((s) => `<li>${s}</li>`).join("")}<li class="won">${icon("circle-check", "ic-xs")}${won}</li><li class="lost">${icon("x", "ic-xs")}${lost}</li></ol></div>`).join("") +
        `<button class="more">${icon("chevron-down", "ic-sm")}Show 3 more pipelines: Maintenance memberships, Unsold estimates, Financing</button>`, "5")}
      ${sec("fields", "Fields", "text-cursor-input", "Extra details kept on each contact and deal.",
        `<div class="fields"><div><h3>On each contact <span class="meta">14</span></h3><dl>${FIELDS_C.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("")}</dl><button class="more">${icon("chevron-down", "ic-sm")}Show all 14</button></div><div><h3>On each deal <span class="meta">5</span></h3><dl>${FIELDS_D.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("")}</dl></div></div>`, "19")}
      ${sec("tags", "Tags", "tags", "Labels for sorting contacts.", `<ul class="tagchips">${TAGS.map((t) => `<li>${t}</li>`).join("")}</ul>`, "12")}
      ${sec("lists", "Saved lists", "list-filter", "Ready-made filters on the Contacts page.",
        `<ul class="lists">${LISTS.map(([a, b]) => `<li><b>${a}</b><span class="meta">${b}</span></li>`).join("")}</ul><button class="more">${icon("chevron-down", "ic-sm")}Show all 8</button>`, "8")}
      ${sec("mind", "Keep in mind", "info", "Rules to check for this industry. They are reminders only: the CRM does not check them for you.",
        `<ul class="mind">${MIND.map(([a, b]) => `<li>${icon("info", "ic-sm")}<span><b>${a}</b><span class="meta">${b}</span></span></li>`).join("")}</ul><button class="more">${icon("chevron-down", "ic-sm")}Show all 9</button>`, "9")}
    </div>
  </div>
</main>
<div class="pinned"><a href="#" class="btn btn-primary">${icon("plus", "ic-sm")}Use for a new client</a></div>`;
writeFileSync(`${out}/mock-98-pack-setup.html`, page("HVAC pack", setupCss, agencyShell({ active: "packs", body: setupBody, mobileTitle: "HVAC" })));

// ---------- 3. Agency HQ ----------
const NEEDS = [
  ["bad", "credit-card", "Clearflow Plumbing", "Payment past due", "Their $497 monthly fee did not go through.", "Open billing"],
  ["bad", "workflow", "Clearflow Plumbing", "A workflow is failing", "Speed to lead stopped for 1 contact. The workflow list says why.", "Open workflows"],
  ["warn", "landmark", "Trifecta Funding", "Texas: register by Dec 31, 2026", "For businesses that broker sales-based financing. Official source for Texas.", "Mark as done"],
  ["warn", "hourglass", "Trifecta Funding", "1 funding file stuck", "Inventory for the busy season: Ulrich, 8 days in Docs Needed.", "Open the file"],
  ["warn", "hourglass", "Hartley & Cole Law", "Onboarding is slow", "Signed 21 days ago, setup not finished.", "Open client"],
  ["info", "calendar-clock", "Summit Roofing", "Renewal due Nov 3", "$997 a month, renews in 19 days.", "Open billing"],
];
const CLIENTS = [
  ["Clearflow Plumbing", "Plumbing · Chicago", ["Past due", "bad"], "$497", 6, "$26,541", "$3,770", [["Payment problem", "bad"], ["Workflow failing", "bad"], ["4 overdue tasks", "warn"]]],
  ["Hartley & Cole Law", "Law firm · New York", ["Active", "on"], "$997", 5, "$42,500", "$11,400", [["Onboarding slow", "warn"]]],
  ["Northside Heating & Air", "HVAC · Chicago", ["Active", "on"], "$497", 11, "$88,295", "$20,113", []],
  ["Summit Roofing", "Roofing · Denver", ["Active", "on"], "$997", 8, "$174,930", "$37,310", [["Renewal due", "draft"]]],
  ["Trifecta", "AI agency · Chicago · own account", ["Own", "off"], "None", 6, "$228,326", "$19,922", []],
  ["Trifecta Funding", "Funding · New York · own account", ["Own", "off"], "None", 7, "$520,000", "$50,000", [["1 file stuck", "warn"]]],
];
const hqCss = SHARED + `
.ready{display:flex;align-items:center;gap:1rem;padding:.875rem 1.25rem;flex-wrap:wrap}
.ready .bar{flex:0 0 7rem;height:.375rem;border-radius:999px;background:var(--secondary);overflow:hidden}
.ready .bar i{display:block;height:100%;width:75%;background:var(--brand)}
.ready .txt{flex:1;min-width:14rem}
.ready .txt b{font-weight:600}
.needs{list-style:none}
.needs li{display:grid;grid-template-columns:2.25rem minmax(0,1fr) auto;gap:.875rem;align-items:center;padding:.875rem 1.25rem;border-bottom:1px solid var(--border)}
.needs li:last-child{border-bottom:0}
.needs .who{font-size:.75rem;font-weight:600;letter-spacing:.02em;color:var(--muted-foreground)}
.needs b{display:block;font-weight:600;font-size:.9375rem}
.needs .meta{display:block}
.band{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;background:var(--border);border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;box-shadow:var(--elev-sm)}
.band a{display:flex;flex-direction:column;gap:.25rem;padding:1.125rem 1.25rem;background:var(--card)}
.band a:hover{background:var(--surface-2)}
.band .lab{display:flex;justify-content:space-between;color:var(--muted-foreground);font-size:.8125rem}
.band .val{font-size:1.75rem;line-height:2.125rem;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:separate;border-spacing:0}
th,td{padding:.75rem;text-align:left;border-bottom:1px solid var(--border);vertical-align:middle}
thead th{font-size:.78125rem;font-weight:500;color:var(--muted-foreground);height:2.5rem;padding-top:0;padding-bottom:0;white-space:nowrap;background:var(--surface-2)}
th:first-child,td:first-child{padding-left:1.25rem}th:last-child,td:last-child{padding-right:1.25rem}
tbody tr:last-child>*{border-bottom:0}
tbody tr:hover>*{background:var(--surface-2)}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.cname{font-weight:600;white-space:nowrap}
.cname+.meta{display:block;white-space:nowrap}
.flags{display:flex;gap:.25rem;flex-wrap:wrap}
.ok{color:var(--muted-foreground);display:inline-flex;align-items:center;gap:.25rem}
.sys{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap;padding:.75rem 1.25rem}
.mrows{display:none;list-style:none}
@media (max-width:1100px){.band{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:767px){
  .needs li{grid-template-columns:2.25rem minmax(0,1fr);padding:.875rem 1rem}
  .needs li .btn{grid-column:2;justify-self:start}
  .band a{padding:.875rem 1rem}.band .val{font-size:1.375rem;line-height:1.75rem}
  .tablecard{display:none}
  .mrows{display:block}
  .mrows li{position:relative;padding:.875rem 1rem;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:.375rem}
  .mrows li:last-child{border-bottom:0}
  .mrows .top-line{display:flex;justify-content:space-between;align-items:center;gap:.5rem}
  .mrows .stats{display:flex;gap:1rem;font-size:.8125rem;color:var(--muted-foreground)}
  .mrows .stats b{color:var(--foreground);font-weight:600;font-variant-numeric:tabular-nums}
}
`;
const chip = ([w, t]) => `<span class="chip chip-${t}">${w}</span>`;
const hqBody = `<main class="content">
  <div class="head">
    <div>
      <h1 class="page-title">Agency HQ</h1>
      <p class="intro">What needs you today, then how every client is doing.</p>
      <p class="meta" style="margin-top:.25rem">6 active clients · Thursday, October 15</p>
    </div>
    <a href="#" class="btn btn-primary">${icon("plus", "ic-sm")}New client</a>
  </div>
  <div class="card ready" role="region" aria-label="Get the agency ready">
    <span class="tile brand">${icon("list-checks", "ic-sm")}</span>
    <div class="txt"><b>Get the agency ready: 3 of 4 done.</b> <span class="meta">Next: choose where agency alerts come from (about 2 minutes).</span></div>
    <span class="bar" aria-hidden="true"><i></i></span>
    <a href="#" class="btn btn-outline btn-sm">Choose the email</a>
    <button class="btn btn-ghost btn-sm">Show all steps</button>
  </div>
  <section aria-labelledby="needs-h">
    <div class="sec-head"><h2 id="needs-h" class="section-title">Needs you <span class="meta" style="font-family:var(--font-sans)">6</span></h2><a href="#" class="meta link">See every client's flags</a></div>
    <ul class="card needs">${NEEDS.map(([t, ic, who, what, why, act]) => `<li><span class="tile ${t}">${icon(ic, "ic-sm")}</span><span><span class="who">${who}</span><b>${what}</b><span class="meta">${why}</span></span><a href="#" class="btn btn-outline btn-sm">${act}</a></li>`).join("")}</ul>
  </section>
  <section aria-labelledby="num-h">
    <h2 id="num-h" class="sr-only">Numbers</h2>
    <div class="band">
      <a href="#"><span class="lab">Monthly recurring revenue ${icon("arrow-up-right", "ic-xs")}</span><span class="val">$2,988</span><span class="meta">4 billed clients</span></a>
      <a href="#"><span class="lab">Won for clients this month ${icon("arrow-up-right", "ic-xs")}</span><span class="val">$142,515</span><span class="meta">$0 collected so far</span></a>
      <a href="#"><span class="lab">New leads this week ${icon("arrow-up-right", "ic-xs")}</span><span class="val">43</span><span class="meta">Across 6 clients</span></a>
      <a href="#"><span class="lab">Renewals in the next 30 days ${icon("arrow-up-right", "ic-xs")}</span><span class="val">1</span><span class="meta">Summit Roofing, Nov 3</span></a>
    </div>
  </section>
  <section aria-labelledby="cl-h">
    <div class="sec-head"><h2 id="cl-h" class="section-title">Clients</h2><a href="#" class="meta link">All clients</a></div>
    <div class="card tablecard" style="overflow:hidden">
      <table><thead><tr><th>Client</th><th>Billing</th><th class="n">Monthly fee</th><th class="n">New leads (7 days)</th><th class="n">Open deals</th><th class="n">Won this month</th><th>Needs</th></tr></thead>
      <tbody>${CLIENTS.map(([n, sub, bill, fee, leads, open, won, flags]) => `<tr><td><a href="#" class="cname">${n}</a><span class="meta">${sub}</span></td><td>${chip(bill)}</td><td class="n">${fee}</td><td class="n">${leads}</td><td class="n">${open}</td><td class="n">${won}</td><td>${flags.length ? `<span class="flags">${flags.map(chip).join("")}</span>` : `<span class="ok">${icon("circle-check", "ic-xs")}All good</span>`}</td></tr>`).join("")}</tbody></table>
    </div>
    <ul class="card mrows">${CLIENTS.map(([n, sub, bill, fee, leads, open, won, flags]) => `<li><span class="top-line"><a href="#" class="cname">${n}</a>${chip(bill)}</span><span class="meta">${sub}</span><span class="stats"><span><b>${leads}</b> leads</span><span><b>${open}</b> open</span><span><b>${won}</b> won</span></span>${flags.length ? `<span class="flags">${flags.map(chip).join("")}</span>` : ""}</li>`).join("")}</ul>
  </section>
  <div class="card sys"><span class="ok">${icon("activity", "ic-sm")}</span><span><b style="font-weight:600">System health: all checks passing.</b> <span class="meta">Checked 9:45 AM. No app errors in the last 30 days.</span></span><a href="#" class="meta link" style="margin-left:auto">Details</a></div>
</main>
<div class="pinned"><a href="#" class="btn btn-primary">${icon("plus", "ic-sm")}New client</a></div>`;
writeFileSync(`${out}/mock-98-hq.html`, page("Agency HQ", hqCss, agencyShell({ active: "hq", body: hqBody, mobileTitle: "Agency HQ" })));
console.log("written");
