import { icon, page, shell } from "./base.mjs";

const strip = (ics) => `<span class="strip" aria-hidden="true">${ics.map((i, n) => `${n ? '<span class="link"></span>' : ""}<span class="node${n === 0 ? " first" : ""}">${icon(i, "ic-xs")}</span>`).join("")}</span>`;
const goals = [
  { goal: "Answer every new lead within a minute", name: "Speed to lead", steps: 6, when: "When a new lead arrives", then: "text them, wait for a reply, and tell your team if they go quiet", ics: ["zap", "message-square-text", "clock", "list-checks"], state: "added" },
  { goal: "Never lose a missed call", name: "Answer a missed call", steps: 3, when: "When a call is missed", then: "text the caller back and create a call-back task", ics: ["phone-missed", "message-square-text", "list-checks"], state: "ready" },
  { goal: "Cut no-shows", name: "Appointment reminders", steps: 9, when: "When an appointment is booked", then: "remind them the day before and an hour before", ics: ["calendar", "clock", "message-square-text", "clock", "message-square-text"], state: "needs", needs: "Needs texting set up" },
  { goal: "Get paid faster", name: "Invoice chaser", steps: 7, when: "When an invoice is past due", then: "send a friendly reminder every 3 days, then flag it", ics: ["receipt", "mail", "clock", "mail", "flag"], state: "needs", needs: "Needs an email sender" },
  { goal: "Get more 5-star reviews", name: "Review request", steps: 4, when: "When a job is won", then: "ask for a review the next morning", ics: ["square-kanban", "clock", "message-square-text", "star"], state: "needs", needs: "Needs your review link" },
  { goal: "Start each day knowing what matters", name: "Daily summary", steps: 1, when: "Every day at 7:00 AM", then: "email you new leads, due tasks and money owed", ics: ["clock", "mail"], state: "ready" },
];
const card = (g) => `<li class="tpl card">
  <div class="tpl-top">${strip(g.ics)}${g.state === "added" ? `<span class="chip chip-on">${icon("check", "ic-xs")}In use</span>` : g.state === "ready" ? `<span class="chip chip-on">Ready to use</span>` : `<span class="chip chip-warn">${g.needs}</span>`}</div>
  <h3 class="tpl-goal">${g.goal}</h3>
  <p class="tpl-sentence"><b>${g.when}</b>, ${g.then}.</p>
  <div class="tpl-foot"><span class="meta">${g.name} · ${g.steps} ${g.steps === 1 ? "step" : "steps"}</span>
  ${g.state === "added" ? `<a class="btn btn-outline btn-sm" href="#">Open it</a>` : `<span style="display:flex;gap:.375rem"><button class="btn btn-ghost btn-sm">Preview</button><button class="btn btn-primary btn-sm">Use this</button></span>`}</div>
</li>`;

const triggers = [
  ["Contacts", "users", [["A new lead arrives", "From a form, an ad, a webhook or a GHL sync"], ["A contact is added", "Any way a contact gets into the CRM"], ["A tag is added or removed", "For example: tagged “maintenance plan”"]]],
  ["Deals", "square-kanban", [["A deal moves to a stage", "For example: moved to Won or Estimate sent"], ["A deal has not moved", "It sat in one stage for a number of days"]]],
  ["Calls and messages", "message-square-text", [["They reply", "A text or email reply comes in"], ["A call is missed", "Nobody picked up one of your numbers"]]],
  ["Appointments", "calendar", [["An appointment is booked or moved", "From your calendar or booking link"], ["Someone does not show up", "An appointment is marked as a no-show"]]],
  ["Money", "receipt", [["A payment comes in", "Any provider you connected"], ["An invoice is past due", "Checked every hour"]]],
  ["Time and by hand", "clock", [["On a schedule", "Every day or every month at a set time"], ["You start it", "From a contact page, or for a list of contacts"]]],
];

const css = `
.back{display:inline-flex;align-items:center;gap:.375rem;color:var(--muted-foreground);font-weight:500;margin-bottom:.75rem}
.back:hover{color:var(--foreground)}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 23rem;gap:2rem;align-items:start}
.goals{display:flex;gap:.5rem;flex-wrap:wrap;margin:1rem 0 1.25rem}
.goal{height:2rem;padding:0 .875rem;border-radius:999px;border:1px solid var(--border);background:var(--card);font-weight:500;font-size:.8125rem}
.goal[aria-pressed=true]{background:var(--primary);color:var(--primary-foreground);border-color:var(--primary)}
.tpls{list-style:none;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}
.tpl{display:flex;flex-direction:column;gap:.625rem;padding:1.125rem 1.25rem 1rem;transition:box-shadow .15s,border-color .15s}
.tpl:hover{border-color:var(--flow-line);box-shadow:var(--elev-md)}
.tpl-top{display:flex;align-items:center;justify-content:space-between;gap:.5rem}
.strip{display:flex;align-items:center}
.strip .node{display:flex;align-items:center;justify-content:center;width:1.625rem;height:1.625rem;border-radius:.4rem;background:var(--secondary);color:var(--primary)}
.strip .node.first{background:var(--brand-soft);color:oklch(0.45 0.09 70)}
.strip .link{width:.625rem;height:1px;background:var(--flow-line)}
.tpl-goal{font-family:var(--font-heading);font-size:1.125rem;line-height:1.5rem;font-weight:600;text-wrap:balance}
.tpl-sentence{color:var(--muted-foreground);line-height:1.375rem}
.tpl-sentence b{color:var(--foreground);font-weight:500}
.tpl-foot{display:flex;align-items:center;justify-content:space-between;gap:.5rem;margin-top:auto;padding-top:.5rem;border-top:1px solid var(--border)}
.scratch{position:sticky;top:5rem;padding:1.25rem}
.sentence{font-family:var(--font-heading);font-size:1.375rem;line-height:1.875rem;font-weight:500;margin:.5rem 0 1rem}
.blank{display:inline-block;min-width:9rem;border-bottom:2px solid var(--brand);color:var(--muted-foreground)}
.tsearch{position:relative;margin-bottom:.75rem}.tsearch .ic-sm{position:absolute;left:.625rem;top:.625rem;color:var(--muted-foreground)}.tsearch .input{padding-left:2rem}
.tgroup{padding:.5rem 0;border-top:1px solid var(--border)}
.tgroup h3{display:flex;align-items:center;gap:.5rem;font-size:.75rem;font-weight:600;color:var(--muted-foreground);margin:.25rem 0 .375rem}
.titem{display:flex;flex-direction:column;width:100%;text-align:left;padding:.4375rem .5rem;border-radius:calc(var(--radius)*.8)}
.titem:hover,.titem.hl{background:var(--accent)}
.titem b{font-weight:500}
.titem span{font-size:.78rem;color:var(--muted-foreground)}
@media (max-width:1100px){.layout{grid-template-columns:minmax(0,1fr)}.scratch{position:static}}
@media (max-width:767px){.tpls{grid-template-columns:1fr}.goals{flex-wrap:nowrap;overflow-x:auto;margin-inline:-1rem;padding-inline:1rem}.goal{flex-shrink:0}}
`;

const body = `<main class="content">
  <a class="back" href="mock-workflows-list.html">${icon("arrow-left", "ic-sm")}Workflows</a>
  <h1 class="page-title">What should happen on its own?</h1>
  <p class="intro">Start from a ready-made workflow for HVAC businesses, or build your own one step at a time. Nothing runs until you switch it on.</p>
  <div class="layout" style="margin-top:1.5rem">
    <section aria-labelledby="ready-h">
      <h2 id="ready-h" class="section-title">Ready-made for Northside Heating &amp; Air</h2>
      <div class="goals" role="group" aria-label="Show workflows that help you">
        <button class="goal" aria-pressed="true">All</button><button class="goal" aria-pressed="false">Win new leads</button><button class="goal" aria-pressed="false">Keep appointments</button><button class="goal" aria-pressed="false">Get paid</button><button class="goal" aria-pressed="false">Get reviews</button><button class="goal" aria-pressed="false">Keep the team on track</button>
      </div>
      <ul class="tpls">${goals.map(card).join("")}</ul>
    </section>
    <aside class="card scratch" aria-labelledby="scratch-h">
      <h2 id="scratch-h" class="section-title">Or build your own</h2>
      <p class="meta">Pick what starts it. You add the steps next.</p>
      <p class="sentence" aria-hidden="true">When <span class="blank">&nbsp;</span>…</p>
      <div class="tsearch">${icon("search", "ic-sm")}<input class="input" aria-label="Search what starts it" placeholder="Search, like “stage” or “reply”"></div>
      <div role="listbox" aria-label="What starts it">
      ${triggers.map(([g, ic, items]) => `<div class="tgroup" role="group" aria-label="${g}"><h3>${icon(ic, "ic-xs")}${g}</h3>${items.map(([t, d], i) => `<button class="titem${g === "Contacts" && i === 0 ? " hl" : ""}" role="option" aria-selected="false"><b>${t}</b><span>${d}</span></button>`).join("")}</div>`).join("")}
      </div>
    </aside>
  </div>
</main>`;

export default page("Start a workflow", css, shell({ title: "New workflow", active: "workflows", body }));
