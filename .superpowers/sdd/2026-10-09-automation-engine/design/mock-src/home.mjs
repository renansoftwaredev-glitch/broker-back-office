import { icon, page, shell } from "./base.mjs";

const steps = [
  { done: true, t: "Add your business details", d: "Name, phone, address and hours. Messages use them." },
  { done: true, t: "Bring in your contacts", d: "42 contacts imported from a spreadsheet." },
  { done: false, now: true, t: "Set up texting", d: "Connect a Twilio account or texting through GoHighLevel. Until then, texts go out as emails.", cta: "Set up texting", time: "About 10 minutes, then carrier approval" },
  { done: false, t: "Choose who emails come from", d: "Connect Google or Resend so emails come from your business.", cta: "Choose a sender", time: "About 5 minutes" },
  { done: false, t: "Switch on your first workflow", d: "Speed to lead texts every new lead within a minute. It is ready once texting is.", cta: "Open Speed to lead", time: "2 minutes" },
];

const css = `
.grid{display:grid;grid-template-columns:minmax(0,1fr) 22rem;gap:1.5rem;align-items:start}
.gs{padding:1.5rem}
.gs-head{display:flex;align-items:flex-start;justify-content:space-between;gap:1rem;margin-bottom:1rem}
.bar{height:6px;border-radius:3px;background:var(--secondary);overflow:hidden;margin:.75rem 0 .25rem}
.bar i{display:block;height:100%;width:40%;background:var(--brand);border-radius:3px}
.steps{list-style:none;display:flex;flex-direction:column}
.st{display:grid;grid-template-columns:1.75rem 1fr auto;gap:.75rem;align-items:start;padding:.875rem 0;border-top:1px solid var(--border)}
.st .mark{display:flex;align-items:center;justify-content:center;width:1.5rem;height:1.5rem;border-radius:50%;border:1.5px solid var(--input);margin-top:1px}
.st.done .mark{background:var(--success);border-color:var(--success);color:#fff}
.st.done b{color:var(--muted-foreground);text-decoration:line-through;text-decoration-color:var(--input)}
.st.now{background:var(--brand-soft);margin:0 -.75rem;padding:1rem .75rem;border-top-color:transparent;border-radius:var(--radius)}
.st.now .mark{border-color:var(--brand);color:var(--brand)}
.st b{font-weight:600}
.st p{color:var(--muted-foreground);margin-top:.125rem;max-width:56ch}
.st .time{font-size:.75rem;color:var(--muted-foreground);margin-top:.375rem;display:flex;align-items:center;gap:.25rem}
.today{display:flex;flex-direction:column;gap:1rem}
.tcard{padding:1.125rem 1.25rem}
.tcard h2{display:flex;align-items:center;justify-content:space-between}
.trow{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.625rem 0;border-top:1px solid var(--border)}
.trow:first-of-type{border-top:0}
.big{font-size:1.75rem;font-weight:600;letter-spacing:-.02em;line-height:2.25rem}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:1rem;margin-top:1.5rem}
.kpi{padding:1rem 1.25rem}
.kpi .meta{display:block}
.links{display:flex;gap:1rem;margin-top:.75rem;font-weight:500}
.links a{display:inline-flex;align-items:center;gap:.25rem;text-decoration:underline;text-underline-offset:3px}
/* the find-anything palette, shown at #palette */
.pal-wrap{display:none;position:fixed;inset:0;z-index:30;background:oklch(0.205 0.035 263 / .45);padding:12vh 1rem 1rem}
.pal-wrap:target{display:block}
.pal{max-width:40rem;margin:0 auto;background:var(--card);border-radius:.75rem;box-shadow:0 24px 60px -12px oklch(0.205 0.032 262 / .45);overflow:hidden}
.pal-in{display:flex;align-items:center;gap:.75rem;padding:0 1rem;height:3.5rem;border-bottom:1px solid var(--border)}
.pal-in input{flex:1;border:0;outline:0;font-size:1rem;background:transparent}
.pal-list{max-height:26rem;overflow:auto;padding:.5rem}
.pal-list h3{font-size:.72rem;font-weight:600;color:var(--muted-foreground);padding:.5rem .625rem .25rem}
.pi{display:flex;align-items:center;gap:.75rem;width:100%;text-align:left;padding:.5rem .625rem;border-radius:.4rem}
.pi.hl{background:var(--accent)}
.pi .tile{display:flex;align-items:center;justify-content:center;width:1.875rem;height:1.875rem;border-radius:.4rem;background:var(--secondary);flex-shrink:0}
.pi b{font-weight:500}.pi small{display:block;color:var(--muted-foreground);font-size:.78rem}
.pi .go{margin-left:auto;color:var(--muted-foreground);font-size:.75rem}
.pal-foot{display:flex;gap:1rem;padding:.5rem 1rem;border-top:1px solid var(--border);font-size:.75rem;color:var(--muted-foreground)}
@media (max-width:1100px){.grid{grid-template-columns:minmax(0,1fr)}}
@media (max-width:767px){.big{font-size:1.375rem;line-height:1.875rem}.kpis{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.kpis .kpi:last-child{grid-column:span 2}.st{grid-template-columns:1.75rem 1fr}.st .btn{grid-column:2;justify-self:start;margin-top:.25rem}.st.now{margin:0 -.5rem;padding:1rem .5rem}.gs{padding:1.25rem}.pal-wrap{padding:0}.pal{border-radius:0;height:100%}}
`;

const pal = `<div class="pal-wrap" id="palette"><div class="pal" role="dialog" aria-modal="true" aria-label="Find anything">
  <div class="pal-in">${icon("search")}<input aria-label="Find a contact, deal, workflow, page or action" value="mar" role="combobox" aria-expanded="true" aria-controls="pal-list"><span class="kbd">Esc</span></div>
  <div class="pal-list" id="pal-list" role="listbox">
    <h3>Contacts</h3>
    <button class="pi hl" role="option" aria-selected="true"><span class="tile">${icon("users", "ic-sm")}</span><span><b>Marcus Lindqvist</b><small>Contact · (312) 555-0100 · New Lead</small></span><span class="go">Enter</span></button>
    <button class="pi" role="option"><span class="tile">${icon("users", "ic-sm")}</span><span><b>Maria Ortega</b><small>Contact · maria.ortega@example.com</small></span></button>
    <h3>Deals</h3>
    <button class="pi" role="option"><span class="tile">${icon("square-kanban", "ic-sm")}</span><span><b>Marcus web lead</b><small>Deal · Service and install · New Lead · $0.00</small></span></button>
    <h3>Pages and settings</h3>
    <button class="pi" role="option"><span class="tile">${icon("tag", "ic-sm")}</span><span><b>Marketing consent</b><small>Settings · Fields</small></span></button>
    <h3>Do something</h3>
    <button class="pi" role="option"><span class="tile">${icon("plus", "ic-sm")}</span><span><b>New workflow</b><small>Start from ready-made or build your own</small></span></button>
    <button class="pi" role="option"><span class="tile">${icon("user-plus", "ic-sm")}</span><span><b>Add a contact</b></span></button>
  </div>
  <div class="pal-foot"><span><span class="kbd">↑</span> <span class="kbd">↓</span> move</span><span><span class="kbd">Enter</span> open</span><span>Searches this client. Type <span class="kbd">/</span> for all clients.</span></div>
</div></div>`;

const body = `<main class="content">
  <div class="page-head"><div><h1 class="page-title">Good morning, Renan</h1><p class="intro">Northside Heating &amp; Air · Tuesday, October 14 · 7:55 AM in Chicago</p></div>
  <a class="btn btn-outline hide-m" href="#palette">${icon("search", "ic-sm")}Find anything <span class="kbd">Ctrl K</span></a></div>
  <div class="grid">
    <section class="card gs" aria-labelledby="gs-h">
      <div class="gs-head"><div><h2 id="gs-h" class="section-title">Get Northside ready to run on its own</h2>
      <p class="meta">2 of 5 done. Each step unlocks the next. The list goes away when all are done.</p>
      <div class="bar" role="progressbar" aria-valuenow="2" aria-valuemin="0" aria-valuemax="5" aria-label="Setup progress"><i></i></div></div>
      <button class="btn btn-ghost btn-sm hide-m">Hide for now</button></div>
      <ol class="steps">${steps.map((s) => `<li class="st${s.done ? " done" : ""}${s.now ? " now" : ""}"><span class="mark">${s.done ? icon("check", "ic-xs") : s.now ? icon("circle-dot", "ic-xs") : ""}</span><div><b>${s.t}</b><p>${s.d}</p>${s.time && !s.done ? `<span class="time">${icon("clock", "ic-xs")}${s.time}</span>` : ""}</div>${s.cta ? `<a class="btn ${s.now ? "btn-primary" : "btn-outline"} btn-sm" href="#">${s.cta}</a>` : ""}</li>`).join("")}</ol>
    </section>
    <div class="today">
      <section class="card tcard" aria-labelledby="t-h"><h2 id="t-h" class="section-title">Today</h2>
        <div class="trow"><span>New leads this week</span><b class="num">9</b></div>
        <div class="trow"><span>Your tasks due</span><b class="num">0</b></div>
        <div class="trow"><span>Deals waiting on you</span><b class="num">4</b></div>
        <div class="trow"><span style="display:flex;gap:.375rem;align-items:center;color:var(--warning)">${icon("circle-alert", "ic-xs")}Workflows needing attention</span><a href="#" style="font-weight:600;text-decoration:underline">1</a></div>
      </section>
      <section class="card tcard" aria-labelledby="w-h"><h2 id="w-h" class="section-title">Where things are</h2>
        <p class="meta" style="margin-top:.25rem">People are under Customers. Follow-up that runs on its own is in Workflows. Invoices and payment links are in Payments. Connections and your team are in Settings.</p>
        <div class="links"><a href="#palette">Find anything ${icon("arrow-right", "ic-xs")}</a></div>
      </section>
    </div>
  </div>
  <div class="kpis">
    <div class="card kpi"><span class="meta">Open deals</span><span class="big num">$88,294.50</span><span class="meta">23 deals</span></div>
    <div class="card kpi"><span class="meta">Won this month</span><span class="big num">$20,112.50</span><span class="meta">4 deals</span></div>
    <div class="card kpi"><span class="meta">Collected this month</span><span class="big num">$0.00</span><span class="meta">Connect payments to see this</span></div>
  </div>
</main>${pal}`;

export default page("Home and navigation", css, shell({ title: "Home", active: "home", body, mobileTitle: "Northside Heating &amp; Air" }));
