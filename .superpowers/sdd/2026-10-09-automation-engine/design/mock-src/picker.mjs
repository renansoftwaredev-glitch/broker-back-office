import { icon, page, shell } from "./base.mjs";
import { builderCss, chrome } from "./builder.mjs";

const groups = [
  ["Send a message", [
    ["message-square-text", "Send a text", "A text from your business number. Falls back to email if texting is not ready.", "Set up texting first"],
    ["mail", "Send an email", "From your connected email, with your from name and reply-to address."],
    ["file-pen-line", "Send a document to sign", "A signing link for a document template, with reminders."],
    ["bell", "Notify the team", "A task, email or text to the owner or someone you pick."],
  ]],
  ["Wait or decide", [
    ["clock", "Wait", "For a set time, until a day and hour, or until they reply."],
    ["git-branch", "If / else", "Go one way or another based on their details."],
    ["split", "Split the traffic", "Send a share down each path to compare two versions."],
    ["flag", "End the workflow", "Stop here for this contact."],
  ]],
  ["Update records", [
    ["list-checks", "Create a task", "A to-do for your team, with a due time."],
    ["tag", "Add or remove a tag", "Label the contact so lists and other workflows can find them."],
    ["square-kanban", "Move the deal to a stage", "Keep the board in step with what happened."],
    ["user-plus", "Assign an owner", "One person, or share leads out in turns."],
    ["pencil", "Set a field", "Set a value on the contact or the deal."],
  ]],
  ["Connected apps", [
    ["webhook", "Send a webhook", "Post the record to Zapier, Make, n8n or any web address.", "Add a webhook first"],
    ["calendar", "Create a calendar event", "An event on the business's Google Calendar.", "Connect Google first"],
  ]],
];

const css = `
.pick-head{padding:1rem 1.25rem .75rem;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:.75rem}
.pick-head .row{display:flex;align-items:center;justify-content:space-between;gap:.5rem}
.pick-head h2{font-family:var(--font-heading);font-size:1.125rem;font-weight:600}
.psearch{position:relative}.psearch .ic-sm{position:absolute;left:.75rem;top:.75rem;color:var(--muted-foreground)}
.psearch .input{height:2.5rem;padding-left:2.25rem;border-color:var(--primary);outline:2px solid var(--ring);outline-offset:0}
.popular{display:flex;gap:.375rem;flex-wrap:wrap}
.popular button{display:inline-flex;align-items:center;gap:.375rem;height:1.875rem;padding:0 .625rem;border-radius:999px;border:1px solid var(--border);font-size:.8125rem;font-weight:500;background:var(--card)}
.popular button:hover{background:var(--accent)}
.plist{padding:.5rem .75rem 1rem;display:flex;flex-direction:column;gap:.75rem}
.pgroup h3{font-size:.75rem;font-weight:600;color:var(--muted-foreground);padding:.5rem .5rem .25rem}
.pitem{display:flex;gap:.75rem;align-items:flex-start;width:100%;text-align:left;padding:.625rem .5rem;border-radius:calc(var(--radius)*.8)}
.pitem:hover,.pitem.hl{background:var(--accent)}
.pitem.hl{box-shadow:inset 0 0 0 1px var(--border)}
.pitem .tile{width:2rem;height:2rem}
.pitem b{display:block;font-weight:500}
.pitem span.d{display:block;font-size:.8125rem;color:var(--muted-foreground);line-height:1.125rem;margin-top:.125rem}
.pitem .need{display:inline-flex;align-items:center;gap:.25rem;margin-top:.375rem;font-size:.75rem;font-weight:500;color:var(--warning)}
.pkeys{padding:.625rem 1.25rem;border-top:1px solid var(--border);display:flex;gap:1rem;font-size:.75rem;color:var(--muted-foreground)}
.sheet{display:none}
@media (max-width:1100px){
  .sheet{display:flex;flex-direction:column;position:fixed;inset:auto 0 0 0;max-height:88vh;z-index:20;background:var(--card);border-radius:1rem 1rem 0 0;box-shadow:0 -10px 30px -10px oklch(0.205 0.032 262 / .35);overflow:auto}
  .scrim{position:fixed;inset:0;z-index:19;background:oklch(0.205 0.035 263 / .45)}
  .grab{width:2.5rem;height:4px;border-radius:2px;background:var(--border);margin:.5rem auto 0}
}
`;

const pickerBody = (id) => `<div class="pick-head">
  <div class="row"><h2 id="${id}">Add a step</h2><button class="btn btn-ghost btn-icon btn-sm" aria-label="Close">${icon("x", "ic-sm")}</button></div>
  <p class="meta" style="margin-top:-.5rem">At the end of “No reply after 1 day”, after Create a task.</p>
  <div class="psearch">${icon("search", "ic-sm")}<input class="input" role="combobox" aria-expanded="true" aria-controls="${id}-list" aria-label="Search steps" placeholder="Search, like “text”, “tag” or “wait”"></div>
  <div class="popular" aria-label="Often next"><span class="meta" style="align-self:center">Often next:</span><button>${icon("bell", "ic-xs")}Notify the team</button><button>${icon("tag", "ic-xs")}Add a tag</button><button>${icon("clock", "ic-xs")}Wait</button></div>
</div>
<div class="plist" id="${id}-list" role="listbox" aria-labelledby="${id}">
  ${groups.map(([g, items], gi) => `<div class="pgroup" role="group" aria-label="${g}"><h3>${g}</h3>${items.map(([ic, t, d, need], i) => `<button class="pitem${gi === 0 && i === 0 ? " hl" : ""}" role="option" aria-selected="${gi === 0 && i === 0}"><span class="tile">${icon(ic, "ic-sm")}</span><span><b>${t}</b><span class="d">${d}</span>${need ? `<span class="need">${icon("circle-alert", "ic-xs")}${need}. You can still add it to the draft.</span>` : ""}</span></button>`).join("")}</div>`).join("")}
</div>
<div class="pkeys hide-m"><span><span class="kbd">↑</span> <span class="kbd">↓</span> to move</span><span><span class="kbd">Enter</span> to add</span><span><span class="kbd">Esc</span> to close</span></div>`;

const body = chrome(pickerBody("pick-d"), 3) + `<div class="scrim only-m"></div><section class="sheet" role="dialog" aria-modal="true" aria-labelledby="pick-m"><div class="grab"></div>${pickerBody("pick-m")}</section>`;

export default page("Step picker", builderCss + css, shell({ title: "New lead follow-up", active: "workflows", rail: true, body, mobileTitle: "New lead follow-up" }));
