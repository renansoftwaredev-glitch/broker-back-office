import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  BASIS_WORDS,
  CATALOG,
  CATALOG_BASES,
  CATALOG_CHECKED,
  catalogRowSchema,
  catalogStale,
  isProposalSource,
  prefillCents,
  priceLabel,
  type CatalogRow,
} from "@/lib/proposals/catalog";
import { MODULE_KEYS } from "@/lib/proposals/modules";

const row = (id: string): CatalogRow => {
  const r = CATALOG.find((x) => x.id === id);
  if (!r) throw new Error(`no catalog row ${id}`);
  return r;
};

// ---- The research file's section 1, parsed here so the JSON can be held to it. "same" repeats the cell of the row above.
type MdRow = { group: string; tool: string; category: string; plan: string; price: string; unit: string; replace: string; url: string; basis: string };
const md = readFileSync("docs/research/pricing/software-prices-2026.md", "utf8");
const summary = md.slice(md.indexOf("## 1. Summary table"), md.indexOf("## 2. Typical stacks"));
const mdRows: MdRow[] = [];
{
  let group = "";
  let prev: string[] = [];
  for (const line of summary.split(/\r?\n/)) {
    const heading = /^### (.+)$/.exec(line);
    if (heading) group = heading[1]!.trim();
    if (!line.startsWith("| ") || line.startsWith("| Tool")) continue;
    const cells = line.split("|").slice(1, -1).map((c, i) => (c.trim() === "same" ? prev[i]! : c.trim()));
    prev = cells;
    mdRows.push({
      group,
      tool: cells[0]!,
      category: cells[1]!,
      plan: cells[2]!,
      price: cells[3]!,
      unit: cells[4]!,
      replace: cells[5]!,
      url: /\]\((https:[^)]+)\)/.exec(cells[6]!)![1]!,
      basis: /^(VS|NP|V|D|T)\b/.exec(cells[7]!)![1]!,
    });
  }
}
// The fit a research "Replace or connect" cell means: REPLACE (partial...) stays, CONNECT (partial overlap...) is connect_partial.
const fitOf = (cell: string): CatalogRow["fit"] =>
  cell.startsWith("REPLACE (partial") ? "stays" : cell.startsWith("REPLACE") ? "replace" : cell.includes("(partial overlap") ? "connect_partial" : "connect";
const kebab = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const planParts = (plan: string) => plan.split(" / ").map((p) => p.trim());
// The figures before the cell's first ";", outside parentheses, after any "NP-to-us ...; T:" lead-in (Clio Manage).
const priceText = (cell: string) => cell.replace(/^NP-to-us[^;]*;\s*T:\s*/, "");
const figures = (cell: string): number[] =>
  priceText(cell)
    .replace(/\([^)]*\)/g, "")
    .split(";")[0]!
    .replace(/^(?:from|about)\s+/, "")
    .split(" / ")
    .flatMap((item) => {
      const m = /^(?:from |about )?([\d,]+(?:\.\d+)?)/.exec(item.trim());
      return m ? [parseFloat(m[1]!.replace(/,/g, ""))] : [];
    });
const billedAnnually = (cell: string) => {
  const head = priceText(cell).split(";")[0]!;
  return /annual/.test(head.replace(/\([^)]*\)/g, "")) || /\((?:annual [\d,]+\/yr|billed annually|annual commitment|annual|15% off annual)\)/.test(head);
};
// The research row, and the plan's place in it, that a JSON row comes from.
function source(r: CatalogRow): { m: MdRow; split: boolean; i: number } {
  const same = mdRows.filter((m) => m.tool === r.tool && m.category === r.category);
  const exact = same.filter((m) => planParts(m.plan).includes(r.plan) || m.plan === r.plan);
  const loose = same.filter((m) => planParts(m.plan).some((p) => r.plan.endsWith(` ${p}`) || (/^\d+$/.test(p) && r.plan.startsWith(`${p} `))));
  const hits = exact.length === 1 ? exact : exact.length === 0 ? loose : [];
  if (hits.length !== 1) throw new Error(`${r.id}: ${hits.length} research rows match`);
  const m = hits[0]!;
  const parts = planParts(m.plan);
  const split = parts.length > 1 && figures(m.price).length === parts.length;
  const i = split ? parts.findIndex((p) => p === r.plan || r.plan.endsWith(` ${p}`) || (/^\d+$/.test(p) && r.plan.startsWith(`${p} `))) : 0;
  return { m, split, i };
}

// ---- Rows that differ from the research file on purpose. The file marks every DOUBTFUL row V; each is `unverified` with a note
// (rulings PG5a and PG6: when in doubt, it is not a proposal source). DERIVED rows are D: a computed figure from V inputs.
const DOUBTFUL = [
  "hubspot-customer-platform-starter", // 7 and 20 labelled both ways (3.1)
  "hubspot-customer-platform-professional", // 1,300 or 1,450, ambiguous (3.1)
  "keap-single-plan", // 299 x 12 is not 2,988
  "ringcentral-ai-receptionist", // script-rendered price table (3.2)
  "nextiva-core", // basis "V / D" with no stated derivation
  "thryv-starter", // 99 x 0.85 reading not stated in the file
  "thryv-signature",
  "jobber-connect", // only the 1-user tier was read (3.6)
  "jobber-grow",
  "jobber-plus", // the 15-user tier price would mis-prefill a small shop
  "tidio-starter", // "mo-to-mo" label versus 290 / 12
  "tidio-growth", // 49.17 looks like annual / 12 too
  "callrail-lead-tracking", // the file contradicts itself: 50 against "55+" and "yearly up to 10% off"
  "callrail-lead-tracking-complete",
  "callrail-lead-conversion",
  "callrail-lead-conversion-complete",
  "callrail-ai-voice-assistant",
  "companycam-core", // "about" figures that look derived
  "companycam-crew",
  "companycam-scale",
];
const DERIVED = ["highlevel-gohighlevel-starter", "highlevel-unlimited", "highlevel-agency-pro-saas-mode"];

test("every row is complete: a unique id, a basis, an https link, a caption and the check date", () => {
  expect(CATALOG.length).toBeGreaterThan(100);
  expect(CATALOG.every((r) => r.checked === CATALOG_CHECKED)).toBe(true);
  for (const r of CATALOG) {
    expect(r.url.startsWith("https://"), r.id).toBe(true);
    expect(r.price_cents === null || (Number.isInteger(r.price_cents) && r.price_cents >= 0), r.id).toBe(true);
    expect(BASIS_WORDS[r.basis], r.id).toBeTruthy();
  }
  expect(new Set(CATALOG.map((r) => r.id)).size).toBe(CATALOG.length);
});

test("the row shape is strict: no extra field, no missing one", () => {
  const withoutBilled = Object.fromEntries(Object.entries(CATALOG[0]!).filter(([key]) => key !== "billed"));
  expect(catalogRowSchema.safeParse(CATALOG[0]).success).toBe(true);
  expect(catalogRowSchema.safeParse({ ...CATALOG[0], extra: 1 }).success).toBe(false);
  expect(catalogRowSchema.safeParse(withoutBilled).success).toBe(false);
  expect(catalogRowSchema.safeParse({ ...CATALOG[0], per_user: "yes" }).success).toBe(false);
});

test("every JSON row matches its research row: tool, category, group, plan, unit, link, date, price, billing and basis", () => {
  expect(mdRows.length).toBeGreaterThan(80); // 91 research rows make 150 plans
  for (const r of CATALOG) {
    const { m, split, i } = source(r);
    expect(r.tool, r.id).toBe(m.tool);
    expect(r.category, r.id).toBe(m.category);
    expect(r.group, r.id).toBe(m.group);
    expect(r.unit, r.id).toBe(m.unit);
    expect(r.url, r.id).toBe(m.url);
    expect(r.checked, r.id).toBe(CATALOG_CHECKED);
    expect(r.fit, `${r.id} fit`).toBe(fitOf(m.replace));
    if (!split) expect(r.plan, r.id).toBe(m.plan);
    // price: the plan's own figure, or the annual total divided by 12, or the list price less 15% for annual billing
    const fig = split ? figures(m.price)[i] : figures(m.price)[0];
    const annualTotal = /\(annual ([\d,]+)\/yr\)/.exec(m.price);
    const expected =
      fig === undefined ? null : annualTotal ? Math.round((parseFloat(annualTotal[1]!.replace(/,/g, "")) * 100) / 12) : /\(15% off annual\)/.test(m.price) ? Math.round(fig * 85) : Math.round(fig * 100);
    expect(r.price_cents, `${r.id} price`).toBe(expected);
    expect(r.billed, `${r.id} billed`).toBe(billedAnnually(m.price) ? "annual" : "monthly");
    // basis: the file's code, except the pinned rows
    const basis = DOUBTFUL.includes(r.id) ? "unverified" : DERIVED.includes(r.id) ? "D" : m.basis;
    expect(r.basis, `${r.id} basis`).toBe(basis);
    if (DOUBTFUL.includes(r.id)) expect(m.basis, `${r.id}: the file marks it V`).toBe("V");
  }
});

test("every research row and every tool of the summary table is in the JSON", () => {
  const hit = new Set(CATALOG.map((r) => source(r).m));
  expect(mdRows.filter((m) => !hit.has(m)).map((m) => `${m.tool} ${m.plan}`)).toEqual([]);
  const tools = new Set(mdRows.map((m) => m.tool));
  expect([...tools].filter((t) => !CATALOG.some((r) => r.tool === t))).toEqual([]);
});

test("one JSON row per plan part of every research row, with the documented id", () => {
  // a research row makes one JSON row per plan when its figures split by plan, else one row with the whole plan text
  const expected = new Map<string, number>();
  for (const [index, m] of mdRows.entries()) {
    const parts = planParts(m.plan);
    const count = parts.length > 1 && figures(m.price).length === parts.length ? parts.length : 1;
    for (let i = 0; i < count; i++) expected.set(`${index}:${i}`, 0);
  }
  for (const r of CATALOG) {
    const { m, i } = source(r);
    const key = `${mdRows.indexOf(m)}:${i}`;
    expect(expected.has(key), `${r.id}: ${key}`).toBe(true);
    expected.set(key, expected.get(key)! + 1);
  }
  expect([...expected].filter(([, n]) => n !== 1).map(([key]) => key)).toEqual([]);
  expect(CATALOG.length).toBe(expected.size);
  // id: kebab case of tool and plan; the later of two clashing ids also takes the category (smith-ai-pro-ai-receptionist)
  for (const [index, r] of CATALOG.entries()) {
    const plain = kebab(`${r.tool} ${r.plan}`);
    if (r.id === plain) continue;
    expect(r.id, r.id).toBe(`${plain}-${kebab(r.category)}`);
    expect(CATALOG.slice(0, index).some((e) => e.id === plain), `${r.id} clashes with an earlier ${plain}`).toBe(true);
  }
});

test("the catalog is frozen, rows and their arrays too", () => {
  expect(Object.isFrozen(CATALOG)).toBe(true);
  expect(() => (CATALOG as CatalogRow[]).push(CATALOG[0]!)).toThrow(TypeError);
  for (const r of CATALOG) {
    expect(Object.isFrozen(r), r.id).toBe(true);
    expect(Object.isFrozen(r.modules), r.id).toBe(true);
    if (r.derived_from) expect(Object.isFrozen(r.derived_from), r.id).toBe(true);
  }
  expect(() => Object.assign(row("quo-business"), { price_cents: 1 })).toThrow(TypeError);
});

test("only the pinned rows are unverified or derived, and each says why", () => {
  expect(CATALOG.filter((r) => r.basis === "unverified").map((r) => r.id).sort()).toEqual([...DOUBTFUL].sort());
  expect(CATALOG.filter((r) => r.basis === "D").map((r) => r.id).sort()).toEqual([...DERIVED].sort());
  for (const r of CATALOG) {
    expect(r.note !== undefined, r.id).toBe(DOUBTFUL.includes(r.id) || DERIVED.includes(r.id));
    expect(r.derived_from !== undefined, r.id).toBe(r.basis === "D");
  }
});

test("replace rows name their modules; connect and stays rows name none", () => {
  for (const r of CATALOG) {
    expect(r.fit === "replace", r.id).toBe(r.modules.length > 0);
    for (const m of r.modules) expect(MODULE_KEYS, r.id).toContain(m);
  }
});

test("Podium needs inbox, campaigns and calendar; HubSpot Sales Hub needs only crm", () => {
  for (const r of CATALOG.filter((r) => r.tool === "Podium")) expect([...r.modules].sort()).toEqual(["calendar", "campaigns", "inbox"]);
  expect(row("hubspot-sales-hub-professional").modules).toEqual(["crm"]);
});

// "from" and "about" in the research file's $/mo cell make a starting price, not an exact one.
const FROM_ROWS = [
  "hubspot-customer-platform-starter", // the file advises "from 20 per seat per month list price"
  "keap-single-plan",
  "ringcentral-ai-receptionist",
  "callrail-ai-voice-assistant",
  "mailchimp-essentials",
  "mailchimp-standard",
  "mailchimp-premium",
  "constant-contact-lite",
  "constant-contact-standard",
  "constant-contact-premium",
  "tidio-growth",
  "companycam-core",
  "companycam-crew",
  "companycam-scale",
];

test("price_kind is from for the figures the research file words as from or about, exact otherwise", () => {
  expect(CATALOG.filter((r) => r.price_kind === "from").map((r) => r.id).sort()).toEqual([...FROM_ROWS].sort());
  expect(row("tidio-starter").price_kind).toBe("exact"); // only Growth says "from"
  expect(row("quo-business").price_kind).toBe("exact");
  // any research row whose cell (before the first ";", outside parentheses) says from or about, with a price, has a "from" row
  for (const m of mdRows) {
    const head = m.price.replace(/\([^)]*\)/g, "").split(";")[0]!;
    if (/\b(from|about)\s+\d/.test(head) && !m.price.startsWith("NP")) expect(CATALOG.some((r) => r.tool === m.tool && r.price_kind === "from"), m.tool).toBe(true);
  }
});

test("priceLabel: starting list price or list price, and billed annually when the figure is an annual plan's month", () => {
  expect(priceLabel(row("keap-single-plan"))).toBe("Starting list price (billed annually)");
  expect(priceLabel(row("mailchimp-standard"))).toBe("Starting list price");
  expect(priceLabel(row("quo-business"))).toBe("List price (billed annually)");
  expect(priceLabel(row("callrail-lead-tracking"))).toBe("List price");
  expect(priceLabel({ ...row("quo-business"), price_kind: "from" })).toBe("Starting list price (billed annually)");
  expect(priceLabel({ ...row("quo-business"), billed: "monthly" })).toBe("List price");
  expect(priceLabel({ ...row("mailchimp-standard"), price_kind: "exact", billed: "annual" })).toBe("List price (billed annually)");
});

test("billed: annual when the file states an annual plan's monthly equivalent, monthly when it does not say so", () => {
  for (const id of ["highlevel-gohighlevel-starter", "highlevel-unlimited", "quo-business", "dropbox-sign-standard", "housecall-pro-basic", "docusign-personal", "rocket-matter-pro", "roofr-scale"]) {
    expect(row(id).billed, id).toBe("annual");
  }
  for (const id of ["callrail-lead-tracking", "nextiva-scale", "mailchimp-standard", "google-workspace-business-standard", "quickbooks-online-plus", "tidio-growth", "highlevel-ai-employee-growth"]) {
    expect(row(id).billed, id).toBe("monthly");
  }
});

test("per_user: true only for plans priced per user or per seat (DocuSign Personal and Dropbox Sign Essentials are not)", () => {
  expect(row("docusign-personal").per_user).toBe(false); // "Personal flat; others per user"
  expect(row("docusign-standard").per_user).toBe(true);
  expect(row("docusign-business-pro").per_user).toBe(true);
  expect(row("dropbox-sign-essentials").per_user).toBe(false); // "Essentials 1 user; Standard per user"
  expect(row("dropbox-sign-standard").per_user).toBe(true);
  for (const id of ["quo-business", "calendly-standard", "hubspot-sales-hub-professional", "mycase-pro", "google-workspace-business-starter"]) expect(row(id).per_user, id).toBe(true);
  // flat plans that include some users, and per-plan or per-location prices, are not multiplied
  for (const id of ["housecall-pro-max", "jobber-core", "jobtread-single-plan", "keap-single-plan", "hubspot-customer-platform-professional", "highlevel-ai-employee-unlimited", "podium-core", "lawpay-monthly", "eagleview-bid-perfect"]) {
    expect(row(id).per_user, id).toBe(false);
  }
  for (const r of CATALOG) {
    if (r.per_user) expect(r.unit, r.id).toMatch(/per (user|seat)/);
    if (/^per (user|seat)$/.test(r.unit)) expect(r.per_user, r.id).toBe(true);
  }
});

test("the split and price rules: the lower annual figure, in cents (F10, F11)", () => {
  expect(row("highlevel-gohighlevel-starter").price_cents).toBe(8083); // 970 a year / 12
  expect(row("highlevel-unlimited").price_cents).toBe(24750); // 2,970 a year / 12
  expect(row("highlevel-agency-pro-saas-mode").price_cents).toBe(41417); // 4,970 a year / 12
  expect(row("keap-single-plan").price_cents).toBe(24900); // 2,988 a year / 12, not "from 299"
  expect(row("quo-business").price_cents).toBe(2300); // 23 annual, not 33 month to month
  expect(row("dropbox-sign-essentials").price_cents).toBe(1005);
  expect(row("dropbox-sign-standard").price_cents).toBe(1750); // split before the ";"
  expect(row("hubspot-customer-platform-starter").price_cents).toBe(2000); // list price, not the "from 7" promo
  expect(row("highlevel-ai-employee-unlimited").price_cents).toBe(9700); // shared prefix kept
  expect(row("highlevel-unlimited").plan).toBe("Unlimited");
  expect(row("smith-ai-pro").category).toBe("Live (human-first)");
  expect(row("smith-ai-pro-ai-receptionist").category).toBe("AI receptionist"); // id clash: category appended to the later row
  expect(row("podium-core").price_cents).toBe(39900);
  expect(row("clio-manage-top-tier").price_cents).toBe(14900);
});

test("no usable figure means null, never a guess", () => {
  for (const id of ["highlevel-voice-ai-usage", "clio-grow-standalone", "servicetitan-starter-essentials-the-works", "podium-core-pro-signature"]) {
    expect(row(id).price_cents, id).toBeNull();
  }
  for (const r of CATALOG.filter((r) => r.basis === "NP")) expect(r.price_cents, r.id).toBeNull();
});

test("HighLevel's three plans are D: the annual total divided by 12, from V inputs, and still proposal sources", () => {
  for (const id of DERIVED) {
    const r = row(id);
    expect(r.basis, id).toBe("D");
    expect(r.derived_from, id).toEqual(["V"]);
    expect(r.note, id).toBe("annual total ÷ 12");
    expect(isProposalSource(r), id).toBe(true);
    expect(prefillCents(r), id).toBe(r.price_cents);
  }
  expect(row("highlevel-ai-employee-growth").basis).toBe("V"); // read directly, not computed
});

test("the basis captions: V is the vendor pricing page, D says it was derived from its figures", () => {
  expect(BASIS_WORDS.V).toBe("vendor pricing page");
  expect(BASIS_WORDS.D).toBe("derived from vendor pricing page figures");
  expect(BASIS_WORDS[row("quo-business").basis]).toBe("vendor pricing page");
  expect(BASIS_WORDS[row("highlevel-unlimited").basis]).toBe("derived from vendor pricing page figures");
  expect(BASIS_WORDS.VS).toBe("vendor page, search excerpt");
  expect(BASIS_WORDS.T).toBe("third-party figure");
  expect(BASIS_WORDS.NP).toBe("not published");
});

test("Thryv's 15% off annual prices are kept for reference but are not a proposal source", () => {
  for (const [id, cents] of [["thryv-starter", 8415], ["thryv-signature", 33915]] as const) {
    expect(row(id).price_cents, id).toBe(cents); // 99 x 0.85 and 399 x 0.85
    expect(isProposalSource(row(id)), id).toBe(false);
  }
});

test("isProposalSource: only V, and D built wholly from V (ruling PG5a)", () => {
  const base = row("quo-business"); // V, 2300
  expect(isProposalSource(base)).toBe(true);
  expect(prefillCents(base)).toBe(2300);
  for (const basis of CATALOG_BASES.filter((b) => b !== "V" && b !== "D")) {
    expect(isProposalSource({ ...base, basis }), basis).toBe(false);
    expect(prefillCents({ ...base, basis }), basis).toBeNull();
  }
  const d = { ...base, basis: "D" as const };
  expect(isProposalSource(d)).toBe(false); // a derived price that names no inputs
  expect(isProposalSource({ ...d, derived_from: [] })).toBe(false);
  expect(isProposalSource({ ...d, derived_from: ["V", "V"] })).toBe(true);
  expect(isProposalSource({ ...d, derived_from: ["V", "VS"] })).toBe(false);
  expect(isProposalSource({ ...d, derived_from: ["V", "D"] })).toBe(false);
  expect(prefillCents({ ...d, derived_from: ["V", "T"] })).toBeNull();
});

test("V and D-from-V prices prefill the lower annual figure; VS, T, NP and unverified never prefill", () => {
  expect(prefillCents(row("highlevel-gohighlevel-starter"))).toBe(8083);
  expect(prefillCents(row("quo-business"))).toBe(2300);
  expect(prefillCents(row("dropbox-sign-essentials"))).toBe(1005);
  expect(prefillCents(row("dropbox-sign-standard"))).toBe(1750);
  expect(prefillCents(row("highlevel-voice-ai-usage"))).toBeNull(); // V, but usage pricing has no figure
  // VS: search excerpts of the vendor's domain
  for (const id of ["ringcentral-ringex-core", "dialpad-connect-standard", "grasshopper-true-solo", "wix-core", "pandadoc-starter", "constant-contact-lite"]) {
    expect(row(id).basis, id).toBe("VS");
    expect(prefillCents(row(id)), id).toBeNull();
  }
  expect(prefillCents(row("podium-core"))).toBeNull(); // T
  expect(prefillCents(row("clio-manage-essentials"))).toBeNull(); // T
  expect(prefillCents(row("servicetitan-starter-essentials-the-works"))).toBeNull(); // NP
  // doubtful figures: kept in the catalog, never prefilled
  for (const id of DOUBTFUL) {
    expect(row(id).basis, id).toBe("unverified");
    expect(prefillCents(row(id)), id).toBeNull();
  }
  // across the whole catalog: a prefilled price is always V, or D from V inputs
  for (const r of CATALOG) {
    if (prefillCents(r) === null) continue;
    expect(r.basis === "V" || (r.basis === "D" && r.derived_from!.every((b) => b === "V")), r.id).toBe(true);
  }
});

test("a from price that is V still prefills; a doubtful one does not", () => {
  expect(prefillCents(row("mailchimp-premium"))).toBe(35000);
  expect(prefillCents(row("mailchimp-standard"))).toBe(2000);
  expect(prefillCents(row("tidio-growth"))).toBeNull();
  expect(prefillCents(row("mailchimp-essentials"))).toBe(1300);
  expect(prefillCents(row("callrail-ai-voice-assistant"))).toBeNull();
  expect(prefillCents(row("keap-single-plan"))).toBeNull();
  expect(prefillCents(row("companycam-crew"))).toBeNull();
  expect(prefillCents(row("ringcentral-ai-receptionist"))).toBeNull();
  expect(prefillCents(row("constant-contact-lite"))).toBeNull(); // VS
});

test("the catalog is stale after 90 days", () => {
  expect(catalogStale("2027-01-06")).toBe(false);
  expect(catalogStale("2027-01-07")).toBe(true);
});
