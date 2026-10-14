// Task 94a mockups: partner sign-in, partner home (empty), staff Partners list, staff partner detail. Run:
//   node partners.mjs <out dir>          writes mock-partner-*.html
//   node partners-render.mjs <out dir> <png dir>
import { writeFileSync } from "node:fs";
import { CSS, icon, loadIcons, logoDark, logoWhite, page } from "./partners-base.mjs";

await loadIcons(["house", "users", "square-kanban", "star", "workflow", "circle-check", "receipt", "file-pen-line", "settings", "gauge", "search", "list-checks", "bell", "menu", "chevrons-up-down", "chart-no-axes-combined", "hand-coins", "compass", "badge-check", "handshake", "copy", "mail", "log-out", "circle-pause", "plus", "triangle-alert", "chevron-right", "send", "inbox", "arrow-left", "user-round"]);

const out = process.argv[2];

// ---------------------------------------------------------------- partner side

const PORTAL_CSS = `
body{background:var(--background)}
.pp-top{display:flex;align-items:center;gap:1rem;height:4rem;padding:0 2rem;background:var(--card);border-bottom:1px solid var(--border)}
.pp-top img{height:28px;width:auto;display:block}
.pp-top .prog{font-family:var(--font-heading);font-weight:600;font-size:1rem;padding-left:1rem;border-left:1px solid var(--border);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pp-top .who{margin-left:auto;display:flex;align-items:center;gap:.75rem;color:var(--muted-foreground)}
.pp-main{max-width:64rem;margin:0 auto;padding:2.5rem 2rem 4rem}
.signin{min-height:100vh;display:flex;flex-direction:column;justify-content:center;padding:2.5rem 1rem}
.signin .col{width:100%;max-width:400px;margin:0 auto;display:flex;flex-direction:column;gap:1.5rem}
.signin img{height:32px;width:auto;align-self:center}
.signin .card{padding:1.5rem;display:flex;flex-direction:column;gap:1.25rem}
.signin h1{font-family:var(--font-heading);font-size:1.5rem;line-height:2rem;font-weight:500}
.signin .btn{height:2.75rem;font-size:.9375rem}
.foot{color:var(--muted-foreground);font-size:.8125rem;text-align:center}
.home-grid{display:grid;grid-template-columns:minmax(0,1fr) 20rem;gap:1.5rem;align-items:start;margin-top:1.75rem}
.empty{padding:2.75rem 2rem;display:flex;flex-direction:column;align-items:flex-start;gap:.5rem}
.empty .tile{display:flex;align-items:center;justify-content:center;width:2.75rem;height:2.75rem;border-radius:var(--radius);background:var(--brand-soft);color:oklch(0.45 0.09 70);margin-bottom:.5rem}
.empty p.t{font-weight:600;font-size:1rem}
.empty p.s{color:var(--muted-foreground);max-width:52ch}
.sect{padding:1.25rem}
.sect h2{margin-bottom:.875rem}
dl.kv{display:grid;grid-template-columns:7rem minmax(0,1fr);gap:.625rem 1rem}
dl.kv dt{color:var(--muted-foreground)}
dl.kv dd{overflow-wrap:anywhere}
@media (max-width:767px){
  .pp-top{padding:0 1rem;height:3.5rem}.pp-top img{height:24px}.pp-top .prog{display:none}
  .pp-main{padding:1.5rem 1rem 3rem}
  .home-grid{grid-template-columns:1fr}
  .page-title{font-size:1.5rem;line-height:2rem}
}
`;

const signIn = page(
  "Partner sign-in · Trifecta",
  PORTAL_CSS,
  `<main class="signin"><div class="col">
  <img alt="Trifecta" src="data:image/png;base64,${logoDark}">
  <div class="card">
    <div style="display:flex;flex-direction:column;gap:.25rem">
      <h1>Partner sign-in</h1>
      <p class="meta">Trifecta Funding partner portal</p>
    </div>
    <form style="display:flex;flex-direction:column;gap:1rem">
      <div class="field"><label class="label" for="email">Email</label><input class="input" id="email" type="email" autocomplete="email" style="height:2.75rem" value=""></div>
      <button class="btn btn-primary" type="button">${icon("mail", "ic-sm")}Email me a sign-in link</button>
      <p class="hint">No password needed. We'll email you a link that works for 15 minutes.</p>
    </form>
  </div>
  <p class="foot">Not a partner yet? Ask your contact at Trifecta Funding.</p>
</div></main>`,
);

const home = page(
  "Home · Trifecta Funding partners",
  PORTAL_CSS,
  `<header class="pp-top">
  <img alt="Trifecta" src="data:image/png;base64,${logoDark}">
  <span class="prog">Trifecta Funding</span>
  <div class="who"><span class="hide-m">Dana Whitfield</span><button class="btn btn-outline btn-sm" type="button">${icon("log-out", "ic-xs")}Sign out</button></div>
</header>
<main class="pp-main">
  <h1 class="page-title">Welcome, Dana</h1>
  <p class="intro">This is your partner portal for Trifecta Funding.</p>
  <div class="home-grid">
    <section class="card" aria-labelledby="ref-h">
      <h2 id="ref-h" class="sr-only">Your referrals</h2>
      <div class="empty">
        <span class="tile">${icon("inbox")}</span>
        <p class="t">Your referrals will show here</p>
        <p class="s">Each business you refer will be listed here with where it stands.</p>
      </div>
    </section>
    <section class="card sect" aria-labelledby="me-h">
      <h2 id="me-h" class="section-title">Your details</h2>
      <dl class="kv">
        <dt>Partner</dt><dd>Lakeshore Capital Advisors</dd>
        <dt>Partner code</dt><dd class="num">P-0003</dd>
        <dt>Your email</dt><dd>dana@lakeshore.example.com</dd>
      </dl>
      <p class="meta" style="margin-top:1rem">To change these, contact Trifecta Funding.</p>
    </section>
  </div>
</main>`,
);

// ---------------------------------------------------------------- staff side

const STAFF_CSS = `
.addr{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap;padding:.75rem 1rem;margin-bottom:1rem}
.addr code{font-family:var(--font-sans);font-weight:500;overflow-wrap:anywhere}
.warn{display:flex;gap:.625rem;align-items:flex-start;padding:.75rem 1rem;margin-bottom:1rem;border-radius:var(--radius);background:var(--warning-soft);color:oklch(0.42 0.11 48)}
.warn a{text-decoration:underline;text-underline-offset:2px;font-weight:500}
table{width:100%;border-collapse:collapse}
th{height:2.5rem;padding:0 1rem;text-align:left;font-size:.78125rem;font-weight:500;color:var(--muted-foreground);border-bottom:1px solid var(--border);background:var(--surface-2)}
td{height:3.25rem;padding:.5rem 1rem;border-bottom:1px solid var(--border);vertical-align:middle}
tr:last-child td{border-bottom:0}
tbody tr:hover{background:oklch(0.985 0.004 260)}
td a.name{font-weight:500}
td a.name:hover{text-decoration:underline;text-underline-offset:2px}
.sub{display:block;color:var(--muted-foreground);font-size:.78125rem}
.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:1.5rem;align-items:start}
.sect{padding:1.25rem;display:flex;flex-direction:column;gap:.875rem}
dl.kv{display:grid;grid-template-columns:7.5rem minmax(0,1fr);gap:.625rem 1rem}
dl.kv dt{color:var(--muted-foreground)}
.disc{display:flex;align-items:center;gap:.5rem;font-weight:500;padding-top:.75rem;border-top:1px solid var(--border)}
.back{display:inline-flex;align-items:center;gap:.25rem;color:var(--muted-foreground);font-size:.875rem;margin-bottom:.5rem}
.badge{display:inline-flex;align-items:center;gap:.25rem;height:1.5rem;padding:0 .5rem;border-radius:999px;font-size:.75rem;font-weight:500}
.b-on{background:var(--success-soft);color:var(--success)}.b-off{background:var(--secondary);color:var(--muted-foreground)}
@media (max-width:767px){
  table,thead,tbody,tr,td{display:block}thead{display:none}
  tbody tr{padding:.75rem 1rem;border-bottom:1px solid var(--border)}td{height:auto;padding:.125rem 0;border:0}
  .cols{grid-template-columns:1fr}
}
`;

function staffShell({ title, body }) {
  const item = (label, ic, current = false) => `<li><a href="#" ${current ? 'aria-current="page"' : ""}>${icon(ic)}<span>${label}</span></a></li>`;
  return `<div class="shell">
<aside class="side"><div class="side-in">
  <a class="logo" href="#"><img alt="Trifecta home" src="data:image/png;base64,${logoWhite}"></a>
  <button class="switcher" aria-label="Switch client. Current client: Trifecta Funding"><span class="mono">TF</span><span style="min-width:0;flex:1"><b>Trifecta Funding</b><small>Miami · Funding</small></span>${icon("chevrons-up-down", "ic-sm")}</button>
  <nav class="nav" aria-label="Main">
    <div><ul>${item("Home", "house")}</ul></div>
    <div><h3>Funding</h3><ul>${item("Funding HQ", "chart-no-axes-combined")}${item("Lenders", "hand-coins")}${item("Programs", "compass")}${item("Partners", "handshake", true)}${item("Broker profile", "badge-check")}</ul></div>
    <div><h3>Customers</h3><ul>${item("Contacts", "users")}${item("Deals", "square-kanban")}${item("Reviews", "star")}</ul></div>
    <div><h3>Automate</h3><ul>${item("Workflows", "workflow")}${item("Approvals", "circle-check")}</ul></div>
    <div><h3>Get paid</h3><ul>${item("Payments", "receipt")}${item("Documents", "file-pen-line")}</ul></div>
  </nav>
  <div class="side-foot nav"><ul>${item("Settings", "settings")}${item("Agency HQ", "gauge")}</ul></div>
</div></aside>
<div class="main">
  <header class="top">
    <button class="find" aria-label="Find anything (Control K)">${icon("search", "ic-sm")}<span>Find a contact, deal, workflow or page…</span><span class="kbd">Ctrl K</span></button>
    <span class="spacer"></span>
    <a class="btn btn-ghost btn-sm badge-wrap" href="#">${icon("list-checks", "ic-sm")}My tasks<i>3</i></a>
    <button class="btn btn-ghost btn-icon" aria-label="Notifications">${icon("bell", "ic-sm")}</button>
    <span class="avatar">RC</span>
  </header>
  <header class="mtop"><button class="btn btn-ghost btn-icon" aria-label="Open the menu">${icon("menu", "ic-sm")}</button><span class="where">${title}</span><button class="btn btn-ghost btn-icon" aria-label="Find anything">${icon("search", "ic-sm")}</button></header>
  <main class="content">${body}</main>
</div></div>`;
}

const rows = [
  ["Lakeshore Capital Advisors", "P-0003", "ISO or broker", "Dana Whitfield", "dana@lakeshore.example.com", "Oct 13, 2026", true],
  ["Meridian Bookkeeping", "P-0002", "Accountant or bookkeeper", "Priya Raman", "priya@meridianbooks.example.com", "Never", true],
  ["Northgate Growth Agency", "P-0001", "Agency or consultant", "Marcus Bell", "marcus@northgate.example.net", "Sep 30, 2026", false],
];
const badge = (on) => (on ? `<span class="badge b-on">${icon("circle-check", "ic-xs")}Active</span>` : `<span class="badge b-off">${icon("circle-pause", "ic-xs")}Paused</span>`);

const list = page(
  "Partners · Trifecta",
  STAFF_CSS,
  staffShell({
    title: "Partners",
    body: `
<div class="page-head">
  <div style="max-width:62ch">
    <h1 class="page-title">Partners</h1>
    <p class="intro">People and firms who send you businesses to fund. They sign in to their own portal with an email link.</p>
    <p class="meta num" style="margin-top:.25rem">3 partners · 2 active</p>
  </div>
  <button class="btn btn-primary" type="button">${icon("plus", "ic-sm")}Add a partner</button>
</div>
<div class="card addr"><span class="meta">Partners sign in at</span><code>https://app.trifecta.example/partners/k3x9q2m7a1bz</code><button class="btn btn-outline btn-sm" type="button">${icon("copy", "ic-xs")}Copy</button></div>
<div class="card" style="overflow:hidden">
<table>
  <thead><tr><th scope="col">Partner</th><th scope="col">Type</th><th scope="col">Person</th><th scope="col">Last sign-in</th><th scope="col">Status</th></tr></thead>
  <tbody>
  ${rows.map(([n, c, k, p, e, s, on]) => `<tr><td><a class="name" href="#">${n}</a><span class="sub num">${c}</span></td><td>${k}</td><td>${p}<span class="sub">${e}</span></td><td class="num">${s}</td><td>${badge(on)}</td></tr>`).join("")}
  </tbody>
</table>
</div>
<div class="card" style="margin-top:1rem;padding:1rem;max-width:48rem"><span class="disc" style="border:0;padding:0">${icon("chevron-right", "ic-sm")}Program settings</span></div>`,
  }),
);

const detail = page(
  "Lakeshore Capital Advisors · Partners · Trifecta",
  STAFF_CSS,
  staffShell({
    title: "Lakeshore Capital Advisors",
    body: `
<a class="back" href="#">${icon("arrow-left", "ic-sm")}Partners</a>
<div class="page-head">
  <div style="max-width:62ch">
    <h1 class="page-title">Lakeshore Capital Advisors</h1>
    <p class="meta num" style="margin-top:.375rem;display:flex;gap:.5rem;align-items:center;flex-wrap:wrap">${badge(true)}<span>P-0003 · ISO or broker · Added Oct 2, 2026</span></p>
  </div>
  <div style="display:flex;gap:.5rem;flex-wrap:wrap">
    <button class="btn btn-outline" type="button">${icon("circle-pause", "ic-sm")}Pause partner</button>
    <button class="btn btn-primary" type="button">${icon("send", "ic-sm")}Send a sign-in link</button>
  </div>
</div>
<div class="cols">
  <section class="card sect" aria-labelledby="s1">
    <h2 id="s1" class="section-title">Sign-in</h2>
    <dl class="kv"><dt>Person</dt><dd>Dana Whitfield</dd><dt>Email</dt><dd>dana@lakeshore.example.com</dd><dt>Last sign-in</dt><dd class="num">Oct 13, 2026, 4:12 PM</dd></dl>
    <span class="disc">${icon("chevron-right", "ic-sm")}Edit person</span>
  </section>
  <section class="card sect" aria-labelledby="s2">
    <h2 id="s2" class="section-title">Details</h2>
    <dl class="kv"><dt>Name</dt><dd>Lakeshore Capital Advisors</dd><dt>Type</dt><dd>ISO or broker</dd><dt>Partner code</dt><dd class="num">P-0003</dd></dl>
    <span class="disc">${icon("chevron-right", "ic-sm")}Edit details</span>
  </section>
  <section class="card sect" aria-labelledby="s3" style="grid-column:1/-1">
    <h2 id="s3" class="section-title">Referrals</h2>
    <p class="meta">Referrals will show here once this partner sends them.</p>
  </section>
</div>`,
  }),
);

for (const [name, html] of Object.entries({ "mock-partner-sign-in.html": signIn, "mock-partner-home.html": home, "mock-partners-list.html": list, "mock-partner-detail.html": detail })) {
  writeFileSync(`${out}/${name}`, html);
  console.log("wrote", name);
}
