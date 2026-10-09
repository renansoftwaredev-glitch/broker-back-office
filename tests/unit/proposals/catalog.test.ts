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
  priceLabel,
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

// Ruling PG5(a) and PG6 ("when in doubt, it is not a proposal source"): these rows differ from the research file's code on purpose.
// The file marks every one of them V; each carries a note with its reason.
const DOUBTFUL = [
  "hubspot-customer-platform-starter", // 7 and 20 labelled both ways (3.1)
  "hubspot-customer-platform-professional", // 1,300 or 1,450, ambiguous (3.1)
  "ringcentral-ai-receptionist", // script-rendered price table (3.2)
  "thryv-starter", // 99 x 0.85 reading not stated in the file
  "thryv-signature",
  "jobber-connect", // only the 1-user tier was read (3.6)
  "jobber-grow",
];

test("a row's basis is the research file's code for its tool, except the listed doubtful rows (unverified, each with a note)", () => {
  const codes = new Map<string, Set<string>>();
  for (const c of mdRows) codes.set(c[1]!, (codes.get(c[1]!) ?? new Set()).add(/^(VS|NP|V|D|T)\b/.exec(c[8]!)![1]!));
  for (const r of CATALOG) {
    if (DOUBTFUL.includes(r.id)) {
      expect(r.basis, r.id).toBe("unverified");
      expect(r.note, r.id).toBeTruthy();
      expect(codes.get(r.tool)?.has("V"), r.id).toBe(true); // the file does mark it V
    } else {
      expect(r.note, r.id).toBeUndefined();
      expect(codes.get(r.tool)?.has(r.basis), `${r.id} ${r.basis}`).toBe(true);
    }
  }
  expect(CATALOG.filter((r) => r.basis === "unverified").map((r) => r.id).sort()).toEqual([...DOUBTFUL].sort());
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
  for (const c of mdRows) {
    const head = c[4]!.replace(/\([^)]*\)/g, "").split(";")[0]!;
    if (/\b(from|about)\s+\d/.test(head) && !/^NP/.test(c[4]!)) expect(CATALOG.some((r) => r.tool === c[1] && r.price_kind === "from"), c[1]).toBe(true);
  }
});

test("priceLabel: starting list price for from, list price for exact", () => {
  expect(priceLabel(row("keap-single-plan"))).toBe("Starting list price");
  expect(priceLabel(row("mailchimp-standard"))).toBe("Starting list price");
  expect(priceLabel(row("quo-business"))).toBe("List price");
  expect(priceLabel({ ...row("quo-business"), price_kind: "from" })).toBe("Starting list price");
  expect(priceLabel({ ...row("keap-single-plan"), price_kind: "exact" })).toBe("List price");
});

test("a from price that is V still prefills; a doubtful one does not", () => {
  expect(prefillCents(row("keap-single-plan"))).toBe(24900);
  expect(prefillCents(row("companycam-crew"))).toBe(10300);
  expect(prefillCents(row("mailchimp-premium"))).toBe(35000);
  expect(prefillCents(row("ringcentral-ai-receptionist"))).toBeNull();
  expect(prefillCents(row("constant-contact-lite"))).toBeNull(); // VS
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

test("Thryv's 15% off annual prices are kept for reference but are not a proposal source", () => {
  for (const [id, cents] of [["thryv-starter", 8415], ["thryv-signature", 33915]] as const) {
    expect(row(id).price_cents, id).toBe(cents); // 99 x 0.85 and 399 x 0.85
    expect(row(id).basis, id).toBe("unverified");
    expect(isProposalSource(row(id)), id).toBe(false);
  }
  // no catalog row is D now, and only a D row names its inputs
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
  expect(prefillCents(row("thryv-starter"))).toBeNull(); // doubtful reading, unverified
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
  expect(prefillCents(row("hubspot-customer-platform-professional"))).toBeNull();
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
