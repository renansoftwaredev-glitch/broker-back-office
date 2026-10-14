// Shared pieces for the Trifecta design mockups: tokens, base CSS, lucide icons (from release-1's lucide-react), the app shell.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ICONS = "C:/Users/Renan/Desktop/AI CRM Platform Worktrees/lane2/node_modules/lucide-react/dist/esm/icons/";
const cache = {};
export async function loadIcons(names) {
  for (const n of names) {
    const mod = await import(pathToFileURL(ICONS + n + ".mjs").href);
    cache[n] = mod.__iconData.node;
  }
}
export function icon(name, cls = "ic") {
  const node = cache[name];
  if (!node) throw new Error("icon not loaded: " + name);
  const inner = node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
  return `<svg class="${cls}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
}

const logo = readFileSync("C:/Users/Renan/Desktop/AI CRM Platform Worktrees/lane2/public/brand/logo-horizontal-white.png").toString("base64");
const mark = readFileSync("C:/Users/Renan/Desktop/AI CRM Platform Worktrees/lane2/public/brand/logo-mark-white.png").toString("base64");

export const CSS = `
:root{
  color-scheme:light;
  /* existing app tokens (src/app/globals.css), unchanged */
  --background:oklch(0.982 0.004 260);--foreground:oklch(0.205 0.032 262);--card:oklch(1 0 0);
  --primary:oklch(0.255 0.045 262);--primary-foreground:oklch(0.985 0.003 260);
  --secondary:oklch(0.955 0.007 260);--muted:oklch(0.962 0.006 260);--muted-foreground:oklch(0.48 0.024 262);
  --accent:oklch(0.952 0.009 260);--destructive:oklch(0.515 0.175 27);--destructive-soft:oklch(0.962 0.022 27);
  --success:oklch(0.47 0.105 158);--success-soft:oklch(0.958 0.03 158);--brand:oklch(0.53 0.1 72);--brand-soft:oklch(0.962 0.025 82);
  --border:oklch(0.912 0.008 262);--input:oklch(0.64 0.02 262);--ring:oklch(0.53 0.1 72);
  --sidebar:oklch(0.205 0.035 263);--sidebar-foreground:oklch(0.86 0.016 262);--sidebar-primary:oklch(0.82 0.09 82);
  --sidebar-accent:oklch(0.27 0.04 263);--sidebar-accent-foreground:oklch(0.985 0.003 260);--sidebar-border:oklch(0.3 0.035 263);--sidebar-muted:oklch(0.7 0.022 262);
  --elev-xs:0 1px 2px oklch(0.205 0.032 262 / 0.05);
  --elev-sm:0 1px 2px oklch(0.205 0.032 262 / 0.04),0 2px 8px -2px oklch(0.205 0.032 262 / 0.07);
  --elev-md:0 2px 4px -1px oklch(0.205 0.032 262 / 0.06),0 10px 24px -6px oklch(0.205 0.032 262 / 0.12);
  --edge:inset 0 1px 0 oklch(1 0 0 / 0.12);
  --radius:0.5rem;
  /* proposed additions (direction.md, "Tokens") */
  --warning:oklch(0.52 0.13 48);--warning-soft:oklch(0.965 0.03 60);
  --info:oklch(0.48 0.09 250);--info-soft:oklch(0.962 0.02 250);
  --surface-2:oklch(0.972 0.006 262);
  --flow-line:oklch(0.82 0.012 262);
  --font-sans:"Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  --font-heading:"Petrona",Georgia,serif;
}
*{box-sizing:border-box;margin:0;padding:0;border-color:var(--border)}
html{font-family:var(--font-sans);font-size:16px;-webkit-font-smoothing:antialiased}
body{background:var(--background);color:var(--foreground);font-size:.875rem;line-height:1.25rem;min-height:100vh}
::selection{background:var(--brand-soft);color:var(--foreground)}
a{color:inherit;text-decoration:none}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
input,textarea,select{font:inherit;color:inherit;caret-color:var(--brand)}
:focus-visible{outline:2px solid var(--ring);outline-offset:2px}
.ic{width:18px;height:18px;flex-shrink:0}
.ic-sm{width:16px;height:16px;flex-shrink:0}
.ic-xs{width:14px;height:14px;flex-shrink:0}
.page-title{font-family:var(--font-heading);font-size:1.875rem;line-height:2.25rem;font-weight:500;letter-spacing:-.012em;text-wrap:balance}
.section-title{font-family:var(--font-heading);font-size:1.125rem;line-height:1.5rem;font-weight:600;letter-spacing:-.005em}
.meta{color:var(--muted-foreground);font-size:.8125rem;line-height:1.25rem}
.intro{color:var(--muted-foreground);font-size:.9375rem;line-height:1.5rem;max-width:62ch;margin-top:.25rem}
.card{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--elev-sm),var(--edge)}
.num{font-variant-numeric:tabular-nums}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;height:2.25rem;padding:0 .875rem;border-radius:calc(var(--radius)*.8);font-weight:500;font-size:.875rem;white-space:nowrap;border:1px solid transparent;transition:background-color .15s,border-color .15s}
.btn-primary{background:var(--primary);color:var(--primary-foreground)}
.btn-primary:hover{background:oklch(0.3 0.05 262)}
.btn-outline{background:var(--card);border-color:var(--border);box-shadow:var(--elev-xs)}
.btn-outline:hover{background:var(--accent)}
.btn-ghost:hover{background:var(--accent)}
.btn-sm{height:2rem;padding:0 .625rem;font-size:.8125rem}
.btn-icon{width:2.25rem;padding:0}
.btn[disabled]{opacity:.5;cursor:not-allowed}
.chip{display:inline-flex;align-items:center;gap:.3rem;height:1.375rem;padding:0 .5rem;border-radius:999px;font-size:.75rem;font-weight:500;line-height:1;white-space:nowrap}
.chip-on{background:var(--success-soft);color:var(--success)}
.chip-off{background:var(--secondary);color:var(--muted-foreground)}
.chip-draft{background:var(--info-soft);color:var(--info)}
.chip-warn{background:var(--warning-soft);color:var(--warning)}
.chip-bad{background:var(--destructive-soft);color:var(--destructive)}
.chip-brand{background:var(--brand-soft);color:oklch(0.45 0.09 70)}
.dot{width:6px;height:6px;border-radius:50%;background:currentColor}
.switch{position:relative;display:inline-block;width:2.5rem;height:1.375rem;border-radius:999px;background:var(--input);flex-shrink:0}
.switch::after{content:"";position:absolute;top:3px;left:3px;width:1rem;height:1rem;border-radius:50%;background:#fff;box-shadow:var(--elev-xs)}
.switch.on{background:var(--primary)}.switch.on::after{left:auto;right:3px}
.field{display:flex;flex-direction:column;gap:.375rem}
.label{font-size:.8125rem;font-weight:500}
.hint{font-size:.8125rem;color:var(--muted-foreground)}
.input{height:2.25rem;border:1px solid var(--input);border-radius:calc(var(--radius)*.8);padding:0 .75rem;background:var(--card);width:100%}
.textarea{border:1px solid var(--input);border-radius:calc(var(--radius)*.8);padding:.625rem .75rem;background:var(--card);width:100%;min-height:6.5rem;line-height:1.375rem}
.select{display:flex;align-items:center;justify-content:space-between;gap:.5rem;height:2.25rem;border:1px solid var(--input);border-radius:calc(var(--radius)*.8);padding:0 .625rem 0 .75rem;background:var(--card);width:100%}
.token{display:inline-flex;align-items:center;padding:0 .375rem;margin:0 .0625rem;border-radius:.3rem;background:var(--brand-soft);color:oklch(0.42 0.09 70);font-weight:500;font-size:.8125rem;line-height:1.25rem;border:1px solid oklch(0.88 0.05 80)}
.kbd{display:inline-flex;align-items:center;height:1.25rem;padding:0 .3rem;border:1px solid var(--border);border-bottom-width:2px;border-radius:.25rem;font-size:.6875rem;font-weight:500;color:var(--muted-foreground);background:var(--card)}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

/* shell */
.shell{display:flex;min-height:100vh}
.side{width:16rem;flex-shrink:0;background:var(--sidebar);color:var(--sidebar-foreground)}
.side-in{position:sticky;top:0;height:100vh;display:flex;flex-direction:column;gap:1rem;padding:1rem .75rem}
.side.rail{width:4.5rem}.rail .side-in{align-items:center}
.side .logo img{height:34px;width:auto;display:block}
.switcher{display:flex;align-items:center;gap:.75rem;width:100%;padding:.5rem;border:1px solid var(--sidebar-border);border-radius:var(--radius);background:var(--sidebar-accent);text-align:left}
.mono{display:flex;align-items:center;justify-content:center;width:2.5rem;height:2.5rem;border-radius:var(--radius);background:var(--sidebar);font-family:var(--font-heading);font-weight:600;color:var(--sidebar-primary);flex-shrink:0}
.switcher b{display:block;color:var(--sidebar-accent-foreground);font-size:.875rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.switcher small{display:block;color:var(--sidebar-muted);font-size:.75rem}
.nav{display:flex;flex-direction:column;gap:1.125rem;overflow-y:auto;flex:1;min-height:0}
.nav h3{padding:0 .75rem .375rem;font-size:.6875rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--sidebar-muted)}
.nav ul{list-style:none;display:flex;flex-direction:column;gap:2px}
.nav a{display:flex;align-items:center;gap:.75rem;height:2.25rem;padding:0 .75rem;border-radius:calc(var(--radius)*.8);font-weight:500;color:var(--sidebar-foreground)}
.nav a .ic{color:var(--sidebar-muted)}
.nav a:hover{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.nav a[aria-current]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground);box-shadow:inset 0 0 0 1px var(--sidebar-border)}
.nav a[aria-current] .ic{color:var(--sidebar-primary)}
.nav .count{margin-left:auto;font-size:.6875rem;font-weight:600;padding:0 .4rem;height:1.125rem;line-height:1.125rem;border-radius:999px;background:var(--sidebar-primary);color:var(--sidebar)}
.side-foot{flex:none!important;overflow:visible!important;border-top:1px solid var(--sidebar-border);padding-top:.75rem;width:100%}
.rail .nav a{width:2.75rem;justify-content:center;padding:0}.rail .nav ul{align-items:center}
.main{flex:1;min-width:0;display:flex;flex-direction:column}
.top{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:.75rem;height:4rem;padding:0 2rem;background:oklch(1 0 0 / .85);backdrop-filter:blur(8px);border-bottom:1px solid var(--border)}
.find{display:flex;align-items:center;gap:.5rem;height:2.25rem;width:min(28rem,100%);padding:0 .5rem 0 .75rem;border:1px solid var(--border);border-radius:calc(var(--radius)*.8);background:var(--surface-2);color:var(--muted-foreground)}
.find>span:not(.kbd){flex:1;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.find .kbd{flex:none}
.top .spacer{flex:1}
.avatar{display:flex;align-items:center;justify-content:center;width:2rem;height:2rem;border-radius:50%;background:var(--secondary);font-size:.75rem;font-weight:600}
.badge-wrap{position:relative}
.badge-wrap i{min-width:1.125rem;height:1.125rem;padding:0 .3rem;border-radius:999px;background:var(--brand-soft);color:oklch(0.42 0.09 70);font-style:normal;font-size:.6875rem;font-weight:700;line-height:1.125rem;text-align:center}
.content{padding:2rem;max-width:84rem;width:100%}
.mtop{display:none}
.page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:1rem;flex-wrap:wrap;margin-bottom:1.5rem}
@media (max-width:767px){
  .side{display:none}
  .top{display:none}
  .mtop{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:.5rem;height:3.5rem;padding:0 1rem;background:oklch(1 0 0 / .92);backdrop-filter:blur(8px);border-bottom:1px solid var(--border)}
  .mtop .where{flex:1;min-width:0;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .content{padding:1.25rem 1rem 6rem}
  .page-title{font-size:1.5rem;line-height:2rem}
  .hide-m{display:none!important}
}
@media (min-width:768px){.only-m{display:none!important}}
`;

export function shell({ title, active, body, rail = false, client = true, mobileTitle, mobileRight = "" }) {
  const item = (key, label, ic, extra = "") => `<li><a href="#" ${active === key ? 'aria-current="page"' : ""} ${rail ? `title="${label}"` : ""}>${icon(ic)}${rail ? `<span class="sr-only">${label}</span>` : `<span>${label}</span>${extra}`}</a></li>`;
  const group = (label, items) => `<div>${rail ? "" : `<h3>${label}</h3>`}<ul>${items.join("")}</ul></div>`;
  const nav = client
    ? [
        `<div><ul>${item("home", "Home", "house")}</ul></div>`,
        group("Customers", [item("contacts", "Contacts", "users"), item("deals", "Deals", "square-kanban"), item("inbox", "Conversations", "message-square-text"), item("reviews", "Reviews", "star")]),
        group("Automate", [item("workflows", "Workflows", "workflow", '<span class="count">1</span>')]),
        group("Get paid", [item("payments", "Payments", "receipt"), item("documents", "Documents", "file-pen-line")]),
      ].join("")
    : "";
  const sw = client
    ? `<button class="switcher" aria-label="Switch client. Current client: Northside Heating &amp; Air">${rail ? `<span class="mono" style="width:2.5rem">NH</span>` : `<span class="mono">NH</span><span style="min-width:0;flex:1"><b>Northside Heating &amp; Air</b><small>Chicago · HVAC</small></span>${icon("chevrons-up-down", "ic-sm")}`}</button>`
    : "";
  return `<div class="shell">
<aside class="side${rail ? " rail" : ""}"><div class="side-in">
  <a class="logo" href="#"><img alt="Trifecta home" src="data:image/png;base64,${rail ? mark : logo}"></a>
  ${sw}
  <nav class="nav" aria-label="Main">${nav}</nav>
  <div class="side-foot nav"><ul>${item("settings", "Settings", "settings")}${item("hq", "Agency HQ", "gauge")}</ul></div>
</div></aside>
<div class="main">
  <header class="top">
    <button class="find" aria-label="Find anything (Control K)">${icon("search", "ic-sm")}<span>Find a contact, deal, workflow or page…</span><span class="kbd">Ctrl K</span></button>
    <span class="spacer"></span>
    <span class="chip chip-off">Demo data</span>
    <a class="btn btn-ghost btn-sm badge-wrap" href="#">${icon("list-checks", "ic-sm")}My tasks<i>3</i></a>
    <button class="btn btn-ghost btn-icon" aria-label="Notifications">${icon("bell", "ic-sm")}</button>
    <span class="avatar">RC</span>
  </header>
  <header class="mtop">
    <button class="btn btn-ghost btn-icon" aria-label="Open the menu">${icon("menu", "ic-sm")}</button>
    <span class="where">${mobileTitle ?? title}</span>
    ${mobileRight}
    <button class="btn btn-ghost btn-icon" aria-label="Find anything">${icon("search", "ic-sm")}</button>
  </header>
  ${body}
</div>
</div>`;
}

export function page(title, css, html) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Petrona:wght@500;600&display=swap" rel="stylesheet">
<style>${CSS}${css}</style></head><body>${html}</body></html>`;
}

export const logoDark = readFileSync("C:/Users/Renan/Desktop/AI CRM Platform Worktrees/lane2/public/brand/logo-horizontal-dark.png").toString("base64");
export const logoWhite = logo;
