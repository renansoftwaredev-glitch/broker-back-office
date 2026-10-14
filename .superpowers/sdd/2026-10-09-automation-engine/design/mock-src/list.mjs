import { icon, page, shell } from "./base.mjs";

const rows = [
  { name: "Speed to lead", when: "When a new lead arrives", steps: 6, status: "on", runs: "3 runs this month", failed: 0, setup: ["Texts go by email until texting is approved"], last: "Yesterday, 6:13 PM" },
  { name: "Answer a missed call", when: "When a call is missed", steps: 3, status: "off", runs: "Not run yet", setup: [], last: "" },
  { name: "Appointment reminders", when: "When an appointment is booked or moved", steps: 9, status: "off", runs: "Not run yet", setup: ["Set up texting", "Choose who emails come from"], last: "" },
  { name: "New lead follow-up", when: "When a new lead arrives", steps: 5, status: "draft", runs: "Draft, not published", setup: [], last: "" },
  { name: "Invoice chaser", when: "When an invoice is past due", steps: 7, status: "off", runs: "Not run yet", setup: ["Set up texting", "Choose who emails come from"], last: "" },
  { name: "Review request", when: "When a deal is won", steps: 4, status: "off", runs: "Not run yet", setup: ["Add your review link", "Set up texting"], last: "" },
  { name: "Daily summary", when: "Every day at 7:00 AM", steps: 1, status: "off", runs: "Not run yet", setup: [], last: "" },
];
const statusChip = (s) =>
  s === "on" ? `<span class="chip chip-on"><span class="dot"></span>On</span>` : s === "draft" ? `<span class="chip chip-draft"><span class="dot"></span>Draft</span>` : `<span class="chip chip-off"><span class="dot"></span>Off</span>`;
const setupChip = (r) =>
  r.status === "draft" ? `<span class="meta">Publish to switch it on</span>` : r.setup.length === 0 ? `<span class="ready">${icon("circle-check", "ic-xs")}Ready</span>` : `<a class="chip chip-warn" href="#" title="${r.setup.join(". ")}">${icon("circle-alert", "ic-xs")}${r.setup.length} to set up</a>`;

const row = (r) => `<li class="wf">
  <a class="wf-main" href="#">
    <span class="wf-icon">${icon(r.when.startsWith("Every") ? "clock" : r.when.includes("call") ? "phone-missed" : r.when.includes("invoice") ? "receipt" : r.when.includes("deal") ? "square-kanban" : r.when.includes("appointment") ? "calendar" : "zap", "ic-sm")}</span>
    <span class="wf-text"><b>${r.name}</b><span class="meta">${r.when} · ${r.steps} ${r.steps === 1 ? "step" : "steps"}</span></span>
  </a>
  <span class="wf-status">${statusChip(r.status)}</span>
  <span class="wf-runs meta num">${r.runs}${r.last ? `<br>Last: ${r.last}` : ""}</span>
  <span class="wf-setup">${setupChip(r)}</span>
  <span class="wf-act"><span class="switch${r.status === "on" ? " on" : ""}" role="switch" aria-checked="${r.status === "on"}" aria-label="${r.name} is ${r.status === "on" ? "on" : "off"}" ${r.status === "draft" ? 'aria-disabled="true" style="opacity:.45"' : ""}></span>
  <button class="btn btn-ghost btn-icon btn-sm" aria-label="More for ${r.name}">${icon("ellipsis-vertical", "ic-sm")}</button></span>
</li>`;

const css = `
.summary{display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:1rem}
.attn{display:flex;gap:.75rem;align-items:flex-start;padding:.875rem 1rem;border-radius:var(--radius);background:var(--warning-soft);border:1px solid oklch(0.88 0.06 60);margin-bottom:1.25rem}
.attn .ic{color:var(--warning);margin-top:1px}
.attn b{font-weight:600}
.attn a{font-weight:500;text-decoration:underline;text-underline-offset:3px}
.toolbar{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;margin-bottom:.75rem}
.tabs{display:flex;gap:1.25rem;border-bottom:1px solid var(--border)}
.tabs a{white-space:nowrap;flex-shrink:0;height:2.5rem;display:inline-flex;align-items:center;gap:.375rem;color:var(--muted-foreground);border-bottom:2px solid transparent;margin-bottom:-1px;font-weight:500}
.tabs a[aria-current]{color:var(--foreground);border-color:var(--brand)}
.tabs a span{font-size:.75rem;color:var(--muted-foreground)}
.filters{display:flex;gap:.5rem}
.filters .input{width:16rem;padding-left:2rem}
.searchbox{position:relative}.searchbox .ic-sm{position:absolute;left:.625rem;top:.625rem;color:var(--muted-foreground)}
.list{list-style:none}
.list-head,.wf{display:grid;grid-template-columns:minmax(16rem,2.2fr) 6.5rem 11rem 10rem 6.5rem;align-items:center;gap:1rem;padding:0 1rem}
.list-head{height:2.5rem;font-size:.78rem;font-weight:500;color:var(--muted-foreground);border-bottom:1px solid var(--border)}
.wf{min-height:4.25rem;border-bottom:1px solid var(--border)}
.wf:last-child{border-bottom:0}
.wf:hover{background:var(--surface-2)}
.wf-main{display:flex;align-items:center;gap:.75rem;min-width:0}
.wf-icon{display:flex;align-items:center;justify-content:center;width:2.25rem;height:2.25rem;border-radius:var(--radius);background:var(--secondary);color:var(--primary);flex-shrink:0}
.wf-text{display:flex;flex-direction:column;min-width:0}
.wf-text b{font-weight:600;font-size:.9375rem}
.wf-act{display:flex;align-items:center;gap:.25rem;justify-content:flex-end}
.ready{display:inline-flex;align-items:center;gap:.3rem;color:var(--success);font-size:.8125rem;font-weight:500}
.folder{display:flex;align-items:center;gap:.5rem;padding:.75rem 1rem .25rem;font-size:.78rem;font-weight:600;color:var(--muted-foreground)}
.more-start{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:1rem 1.25rem;margin-top:1.25rem;border:1px dashed var(--flow-line);border-radius:var(--radius);background:var(--card)}
@media (max-width:767px){
  .list-head{display:none}
  .wf{grid-template-columns:1fr auto;grid-template-areas:"main act" "status setup";gap:.5rem .75rem;padding:.875rem 1rem}
  .wf-main{grid-area:main}.wf-act{grid-area:act}.wf-status{grid-area:status}.wf-setup{grid-area:setup;justify-self:end}.wf-runs{display:none}
  .filters{width:100%}.filters .input{width:100%}.searchbox{flex:1}
  .tabs{overflow-x:auto;gap:1rem;width:100%}
  .fab{position:fixed;left:1rem;right:1rem;bottom:1rem;z-index:6;height:3rem;box-shadow:var(--elev-md)}
  .more-start{flex-direction:column;align-items:flex-start}
}
`;

const body = `<main class="content">
  <div class="page-head">
    <div><h1 class="page-title">Workflows</h1>
    <p class="intro">Workflows do your follow-up on their own: texts, emails, tasks and reminders that run when something happens.</p></div>
    <a class="btn btn-primary hide-m" href="mock-workflow-start.html">${icon("plus", "ic-sm")}New workflow</a>
  </div>
  <div class="attn" role="status">${icon("circle-alert")}<p><b>Speed to lead is on, but texts are going out as emails.</b> Texting is not set up for this business yet. <a href="#">Set up texting</a></p></div>
  <div class="toolbar">
    <nav class="tabs" aria-label="Show">
      <a href="#" aria-current="page">All <span>7</span></a><a href="#">On <span>1</span></a><a href="#">Off <span>5</span></a><a href="#">Drafts <span>1</span></a><a href="#">Needs attention <span>1</span></a><a href="#">Deleted</a>
    </nav>
    <div class="filters"><div class="searchbox">${icon("search", "ic-sm")}<input class="input" aria-label="Search workflows" placeholder="Search workflows"></div>
    <button class="btn btn-outline hide-m">${icon("chevron-down", "ic-sm")}Any trigger</button></div>
  </div>
  <section class="card" aria-label="Workflows">
    <div class="list-head" aria-hidden="true"><span>Workflow</span><span>Status</span><span>Runs</span><span>Setup</span><span style="text-align:right">On or off</span></div>
    <ul class="list">${rows.map(row).join("")}</ul>
  </section>
  <div class="more-start"><div><p style="font-weight:600">Need another one?</p><p class="meta">12 more ready-made workflows for HVAC businesses, or build your own in plain steps.</p></div><a class="btn btn-outline" href="mock-workflow-start.html">${icon("layout-template", "ic-sm")}Browse ready-made workflows</a></div>
  <a class="btn btn-primary fab only-m" href="mock-workflow-start.html">${icon("plus", "ic-sm")}New workflow</a>
</main>`;

export default page("Workflows list", css, shell({ title: "Workflows", active: "workflows", body }));
