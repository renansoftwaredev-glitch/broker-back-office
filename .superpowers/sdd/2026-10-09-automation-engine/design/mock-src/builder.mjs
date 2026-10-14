import { icon, page, shell } from "./base.mjs";

// Shared by the builder and the step-picker mock: the builder chrome, the flow, and a slot for the right-hand panel.
export const builderCss = `
.bhead{display:flex;align-items:center;gap:1rem;flex-wrap:wrap;padding:1rem 2rem .75rem;background:var(--card);border-bottom:1px solid var(--border)}
.bname{display:flex;flex-direction:column;gap:.25rem;min-width:0;flex:1}
.crumb{display:inline-flex;align-items:center;gap:.25rem;color:var(--muted-foreground);font-size:.8125rem;font-weight:500}
.title-row{display:flex;align-items:center;gap:.625rem;flex-wrap:wrap}
.title-row h1{font-family:var(--font-heading);font-size:1.5rem;line-height:2rem;font-weight:500;letter-spacing:-.01em}
.edit-name{color:var(--muted-foreground)}
.saved{display:inline-flex;align-items:center;gap:.25rem;color:var(--muted-foreground);font-size:.8125rem}
.bactions{display:flex;align-items:center;gap:.5rem}
.onoff{display:flex;align-items:center;gap:.5rem;padding-left:.75rem;margin-left:.25rem;border-left:1px solid var(--border);font-size:.8125rem;color:var(--muted-foreground)}
.btabs{display:flex;gap:1.25rem;padding:0 2rem;background:var(--card);border-bottom:1px solid var(--border)}
.btabs a{height:2.5rem;display:inline-flex;align-items:center;gap:.375rem;color:var(--muted-foreground);font-weight:500;border-bottom:2px solid transparent;margin-bottom:-1px}
.btabs a[aria-current]{color:var(--foreground);border-color:var(--brand)}
.btabs .chip{height:1.125rem}
.canvas{display:grid;grid-template-columns:minmax(0,1fr) 26rem;min-height:calc(100vh - 11rem)}
.flowwrap{padding:2rem 2rem 4rem;background:var(--surface-2);overflow:auto}
.flow{display:flex;flex-direction:column;align-items:center;max-width:44rem;margin:0 auto}
.node{position:relative;width:100%;max-width:26rem;text-align:left;display:flex;gap:.75rem;align-items:flex-start;padding:.875rem 1rem;background:var(--card);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--elev-sm),var(--edge);transition:border-color .15s,box-shadow .15s}
.node:hover{border-color:var(--flow-line);box-shadow:var(--elev-md)}
.node.sel{border-color:var(--brand);box-shadow:0 0 0 3px oklch(0.53 0.1 72 / .18),var(--elev-md)}
.tile{display:flex;align-items:center;justify-content:center;width:2.25rem;height:2.25rem;border-radius:.5rem;background:var(--secondary);color:var(--primary);flex-shrink:0}
.ntext{display:flex;flex-direction:column;gap:.125rem;min-width:0;flex:1}
.ntext b{font-weight:600;font-size:.9375rem}
.ntext p{color:var(--muted-foreground);line-height:1.25rem;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.nstat{font-size:.75rem;color:var(--muted-foreground);white-space:nowrap}
.trigger{border-color:oklch(0.86 0.05 80);background:linear-gradient(var(--brand-soft),var(--card) 70%)}
.trigger .tile{background:var(--brand);color:#fff}
.trigger .starts{font-size:.75rem;font-weight:600;color:oklch(0.45 0.09 70)}
.line{width:2px;height:1.25rem;background:var(--flow-line)}
.add{display:flex;align-items:center;justify-content:center;width:1.75rem;height:1.75rem;border-radius:50%;background:var(--card);border:1px solid var(--flow-line);color:var(--muted-foreground);box-shadow:var(--elev-xs);transition:all .15s}
.add:hover,.add.on{background:var(--primary);border-color:var(--primary);color:var(--primary-foreground);transform:scale(1.08)}
.wait{display:inline-flex;align-items:center;gap:.5rem;height:2.25rem;padding:0 1rem 0 .75rem;border-radius:999px;background:var(--card);border:1px dashed var(--input);font-weight:500;box-shadow:var(--elev-xs)}
.wait .ic-sm{color:var(--muted-foreground)}
.lanes{display:grid;grid-template-columns:1fr 1fr;gap:1.5rem;width:100%;position:relative;padding-top:1.25rem}
.lanes::before{content:"";position:absolute;top:0;left:25%;right:25%;height:1.25rem;border:2px solid var(--flow-line);border-bottom:0;border-radius:.75rem .75rem 0 0}
.lane{display:flex;flex-direction:column;align-items:center}
.lane-label{display:inline-flex;align-items:center;gap:.375rem;height:1.625rem;padding:0 .625rem;border-radius:999px;font-size:.75rem;font-weight:600;background:var(--card);border:1px solid var(--border)}
.lane-label.yes{color:var(--success);border-color:oklch(0.85 0.05 158)}
.lane-label.no{color:var(--warning);border-color:oklch(0.86 0.06 60)}
.end{display:inline-flex;align-items:center;gap:.375rem;height:1.875rem;padding:0 .75rem;border-radius:999px;background:var(--secondary);color:var(--muted-foreground);font-size:.8125rem;font-weight:500}
.panel{border-left:1px solid var(--border);background:var(--card);display:flex;flex-direction:column;min-height:0;position:sticky;top:4rem;max-height:calc(100vh - 4rem);overflow:auto}
.phead{display:flex;align-items:center;gap:.75rem;padding:1rem 1.25rem;border-bottom:1px solid var(--border)}
.phead h2{font-family:var(--font-heading);font-size:1.125rem;font-weight:600;line-height:1.5rem}
.pbody{display:flex;flex-direction:column;gap:1.25rem;padding:1.25rem}
.pfoot{margin-top:auto;padding:.875rem 1.25rem;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:.5rem}
.mob-bar{display:none}
@media (max-width:1100px){.canvas{grid-template-columns:1fr}.panel{display:none}}
@media (max-width:767px){
  .bhead{padding:.875rem 1rem .5rem}.bactions .hide-m{display:none}
  .btabs{padding:0 1rem;overflow-x:auto}
  .flowwrap{padding:1.25rem 1rem 7rem}
  .node{max-width:none}
  .lanes{grid-template-columns:1fr;gap:1rem;padding-top:0}
  .lanes::before{display:none}
  .lane{align-items:stretch;border-left:2px solid var(--flow-line);padding-left:.875rem;margin-left:.5rem}
  .lane .line{margin-left:1rem}.lane .add{margin-left:.6rem}.lane .lane-label{align-self:flex-start}.lane .end{align-self:flex-start}
  .mob-bar{display:flex;gap:.5rem;position:fixed;left:0;right:0;bottom:0;z-index:6;padding:.75rem 1rem;background:var(--card);border-top:1px solid var(--border);box-shadow:0 -6px 16px -8px oklch(0.205 0.032 262 / .15)}
  .mob-bar .btn{flex:1;height:2.75rem}
}
`;

const add = (label, on = false) => `<div class="line"></div><button class="add${on ? " on" : ""}" aria-label="Add a step ${label}">${icon("plus", "ic-xs")}</button><div class="line"></div>`;
const step = ({ ic, title, text, stat, sel = false, n }) => `<button class="node${sel ? " sel" : ""}" aria-label="Step ${n}: ${title}" ${sel ? 'aria-pressed="true"' : ""}><span class="tile">${icon(ic, "ic-sm")}</span><span class="ntext"><b>${title}</b><p>${text}</p></span><span class="nstat">${stat}</span></button>`;

export function flow(pickerAt = null) {
  return `<div class="flow" role="list" aria-label="Steps, in order">
  <div class="node trigger" role="listitem"><span class="tile">${icon("zap", "ic-sm")}</span><span class="ntext"><span class="starts">Starts when</span><b>A new lead arrives</b><p>From any source · for everyone</p></span><button class="btn btn-ghost btn-sm" style="height:1.75rem">Change</button></div>
  ${add("after the trigger", pickerAt === 0)}
  <div role="listitem" style="width:100%;display:flex;justify-content:center">${step({ n: 1, ic: "message-square-text", title: "Send a text", text: "“Hi <span class=\"token\">First name</span>, thanks for reaching out to <span class=\"token\">Business name</span>. When is a good time to call?”", stat: "3 sent", sel: pickerAt === null })}</div>
  ${add("after Send a text", pickerAt === 1)}
  <div role="listitem" class="wait">${icon("clock", "ic-sm")}Wait up to 1 day for a reply</div>
  <div class="lanes" role="group" aria-label="What happens next">
    <div class="lane">
      <span class="lane-label yes">${icon("check", "ic-xs")}They replied</span>
      <div class="line"></div>
      <span class="end">${icon("circle-check", "ic-xs")}Stop here</span>
    </div>
    <div class="lane">
      <span class="lane-label no">${icon("clock", "ic-xs")}No reply after 1 day</span>
      ${add("in No reply after 1 day")}
      ${step({ n: 2, ic: "mail", title: "Send an email", text: "“Still need help with your heating, <span class=\"token\">First name</span>?”", stat: "1 sent" })}
      ${add("after Send an email")}
      ${step({ n: 3, ic: "list-checks", title: "Create a task", text: "Call <span class=\"token\">First name</span>: no reply after a day. For the contact’s owner, due in 2 hours.", stat: "1 made" })}
      ${add("at the end", pickerAt === 3)}
      <span class="end">${icon("flag", "ic-xs")}End</span>
    </div>
  </div>
</div>`;
}

export function chrome(panel, pickerAt = null) {
  return `<div class="bhead">
  <div class="bname">
    <a class="crumb" href="mock-workflows-list.html">${icon("arrow-left", "ic-xs")}Workflows</a>
    <div class="title-row"><h1>New lead follow-up</h1><button class="btn btn-ghost btn-icon btn-sm edit-name" aria-label="Rename">${icon("pencil", "ic-xs")}</button>
    <span class="chip chip-draft"><span class="dot"></span>Draft, not published</span><span class="saved">${icon("check", "ic-xs")}Saved</span></div>
  </div>
  <div class="bactions">
    <button class="btn btn-outline hide-m">${icon("play", "ic-sm")}Test with a contact</button>
    <button class="btn btn-primary hide-m">Publish</button>
    <span class="onoff hide-m"><span class="switch" role="switch" aria-checked="false" aria-disabled="true" aria-label="Off. Publish first to switch it on" style="opacity:.45"></span>Off</span>
    <button class="btn btn-ghost btn-icon" aria-label="More">${icon("ellipsis-vertical", "ic-sm")}</button>
  </div>
</div>
<nav class="btabs" aria-label="Workflow">
  <a href="#" aria-current="page">Build</a><a href="#">Settings</a><a href="#">Run log</a><a href="#">Versions</a>
</nav>
<div class="canvas">
  <div class="flowwrap">${flow(pickerAt)}</div>
  <aside class="panel" aria-label="${pickerAt === null ? "Edit step" : "Add a step"}">${panel}</aside>
</div>
<div class="mob-bar"><button class="btn btn-outline">${icon("play", "ic-sm")}Test</button><button class="btn btn-primary">Publish</button></div>`;
}

const css = `
.composer{border:1px solid var(--input);border-radius:calc(var(--radius)*.8);padding:.625rem .75rem;line-height:1.625rem;min-height:6.5rem}
.composer:focus-within{outline:2px solid var(--ring)}
.tools{display:flex;align-items:center;justify-content:space-between;gap:.5rem;margin-top:.375rem}
.bubble-wrap{background:var(--surface-2);border-radius:var(--radius);padding:.875rem}
.bubble{max-width:85%;padding:.625rem .875rem;border-radius:1rem 1rem 1rem .25rem;background:var(--card);border:1px solid var(--border);line-height:1.375rem}
.radio{display:flex;gap:.625rem;align-items:flex-start;padding:.625rem .75rem;border:1px solid var(--border);border-radius:calc(var(--radius)*.8)}
.radio.sel{border-color:var(--primary);background:var(--surface-2)}
.radio i{width:1rem;height:1rem;border-radius:50%;border:1.5px solid var(--input);flex-shrink:0;margin-top:2px}
.radio.sel i{border:5px solid var(--primary)}
.radio b{font-weight:500;display:block}
details.more{border-top:1px solid var(--border);padding-top:.875rem}
details.more summary{list-style:none;display:flex;align-items:center;justify-content:space-between;cursor:pointer;font-weight:500}
details.more summary::-webkit-details-marker{display:none}
details.more summary span.meta{font-weight:400}
`;

const panel = `<div class="phead"><span class="tile">${icon("message-square-text", "ic-sm")}</span><div style="flex:1"><h2>Send a text</h2><p class="meta">Step 1 of 3</p></div><button class="btn btn-ghost btn-icon btn-sm" aria-label="Close">${icon("x", "ic-sm")}</button></div>
<div class="pbody">
  <div class="field"><span class="label" id="msg-l">Message</span>
    <div class="composer" role="textbox" aria-multiline="true" aria-labelledby="msg-l" tabindex="0">Hi <span class="token">First name</span>, thanks for reaching out to <span class="token">Business name</span>. When is a good time to call? Reply STOP to opt out.</div>
    <div class="tools"><button class="btn btn-outline btn-sm">${icon("user-plus", "ic-xs")}Personalize</button><span class="meta num">118 characters · 1 text</span></div>
  </div>
  <div class="field"><span class="label">Preview for Marcus Lindqvist</span>
    <div class="bubble-wrap"><p class="bubble">Hi Marcus, thanks for reaching out to Northside Heating &amp; Air. When is a good time to call? Reply STOP to opt out.</p></div>
  </div>
  <fieldset class="field" style="border:0"><legend class="label" style="margin-bottom:.375rem">What kind of text is this?</legend>
    <label class="radio sel"><i></i><span><b>About something they asked for</b><span class="meta">Sends to anyone who has not opted out.</span></span></label>
    <label class="radio" style="margin-top:.5rem"><i></i><span><b>Marketing</b><span class="meta">Only sends to contacts who agreed to marketing.</span></span></label>
  </fieldset>
  <details class="more"><summary>If a text cannot go out<span class="meta">Send an email instead ${icon("chevron-down", "ic-xs")}</span></summary></details>
  <details class="more"><summary>If this step fails<span class="meta">Create a task ${icon("chevron-down", "ic-xs")}</span></summary></details>
</div>
<div class="pfoot"><span class="meta num">Last 30 days: 3 sent · 0 held · 0 failed</span><button class="btn btn-ghost btn-sm" style="color:var(--destructive)">${icon("trash", "ic-xs")}Delete</button></div>`;

export default page("Workflow builder", builderCss + css, shell({ title: "New lead follow-up", active: "workflows", rail: true, body: chrome(panel), mobileTitle: "New lead follow-up" }));
