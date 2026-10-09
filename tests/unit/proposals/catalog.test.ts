import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  BASIS_WORDS,
  CATALOG,
  CATALOG_BASES,
  catalogRow,
  catalogRowSchema,
  catalogStale,
  isProposalSource,
  prefillCents,
  type CatalogRow,
} from "@/lib/proposals/catalog";
import { MODULE_KEYS } from "@/lib/proposals/modules";

const row = (id: string): CatalogRow => {
  const r = catalogRow(id);
  if (!r) throw new Error(`no catalog row ${id}`);
  return r;
};
const md = readFileSync("docs/research/pricing/software-prices-2026.md", "utf8");
const summary = md.slice(md.indexOf("## 1. Summary table"), md.indexOf("## 2. Typical stacks"));
const mdRows = summary.split(/\r?\n/).filter((l) => l.startsWith("| ") && !l.startsWith("| Tool")).map((l) => l.split("|").map((c) => c.trim()));

test("every row is complete: a unique id, a basis, an https link and the check date", () => {
  expect(CATALOG.length).toBeGreaterThan(100);
  for (const r of CATALOG) {
    expect(catalogRowSchema.safeParse(r).success, r.id).toBe(true);
    expect(r.url.startsWith("https://"), r.id).toBe(true);
    expect(r.checked, r.id).toBe("2026-10-08");
    expect(r.price_cents === null || (Number.isInteger(r.price_cents) && r.price_cents >= 0), r.id).toBe(true);
    expect(BASIS_WORDS[r.basis], r.id).toBeTruthy();
  }
  expect(new Set(CATALOG.map((r) => r.id)).size).toBe(CATALOG.length);
  expect(catalogRowSchema.safeParse({ ...CATALOG[0], extra: 1 }).success).toBe(false);
});

test("every tool of the markdown summary table is in the JSON", () => {
  const tools = new Set(mdRows.map((c) => c[1]!));
  expect([...tools].filter((t) => !CATALOG.some((r) => r.tool === t))).toEqual([]);
});

test("a row's basis is the research file's code for its tool, unless the row says why not (note or derived_from)", () => {
  const codes = new Map<string, Set<string>>();
  for (const c of mdRows) codes.set(c[1]!, (codes.get(c[1]!) ?? new Set()).add(/^(VS|NP|V|D|T)\b/.exec(c[8]!)![1]!));
  for (const r of CATALOG) if (!r.note && !r.derived_from) expect(codes.get(r.tool)?.has(r.basis), `${r.id} ${r.basis}`).toBe(true);
  for (const r of CATALOG) if (r.note) expect(r.basis === "unverified" || r.basis === "D", r.id).toBe(true);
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

test("the split and price rules: the lower annual figure, in cents (F10, F11)", () => {
  expect(row("highlevel-gohighlevel-starter").price_cents).toBe(8083); // 970 a year / 12
  expect(row("highlevel-unlimited").price_cents).toBe(24750); // 2,970 a year / 12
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

test("a 15% off annual price is derived (D) from inputs the research file marks V", () => {
  expect(row("thryv-starter").price_cents).toBe(8415); // 99 x 0.85
  expect(row("thryv-signature").price_cents).toBe(33915); // 399 x 0.85
  const derived = CATALOG.filter((r) => r.basis === "D");
  expect(derived.map((r) => r.id)).toEqual(["thryv-starter", "thryv-signature"]);
  for (const r of CATALOG) expect(r.derived_from !== undefined, r.id).toBe(r.basis === "D");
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
  expect(prefillCents(row("thryv-starter"))).toBe(8415);
  expect(prefillCents(row("highlevel-voice-ai-usage"))).toBeNull(); // V, but usage pricing has no figure
  // VS: search excerpts of the vendor's domain
  for (const id of ["ringcentral-ringex-core", "dialpad-connect-standard", "grasshopper-true-solo", "wix-core", "pandadoc-starter", "constant-contact-lite"]) {
    expect(row(id).basis, id).toBe("VS");
    expect(prefillCents(row(id)), id).toBeNull();
  }
  expect(prefillCents(row("podium-core"))).toBeNull(); // T
  expect(prefillCents(row("clio-manage-essentials"))).toBeNull(); // T
  expect(prefillCents(row("servicetitan-starter-essentials-the-works"))).toBeNull(); // NP
  // weak figures the research file flags: kept, but not proposal sources
  expect(row("hubspot-customer-platform-starter").basis).toBe("unverified");
  expect(prefillCents(row("hubspot-customer-platform-starter"))).toBeNull();
  for (const id of ["jobber-connect", "jobber-grow"]) {
    expect(row(id).basis, id).toBe("unverified");
    expect(prefillCents(row(id)), id).toBeNull();
  }
  // across the whole catalog: a prefilled price is always V, or D from V inputs
  for (const r of CATALOG) {
    if (prefillCents(r) === null) continue;
    expect(r.basis === "V" || (r.basis === "D" && r.derived_from!.every((b) => b === "V")), r.id).toBe(true);
  }
});

test("the catalog is stale after 90 days", () => {
  expect(catalogStale("2027-01-06")).toBe(false);
  expect(catalogStale("2027-01-07")).toBe(true);
});
