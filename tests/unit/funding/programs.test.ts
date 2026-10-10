import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { FUNDING_PRODUCTS, LENDER_CLASS_LABELS } from "@/lib/funding/authorizations";
import { claimProblems } from "@/lib/funding/claims";
import { type BrokerFigures, brokerFigures, DIRECTORY, type Gate, gateGap, rankPrograms } from "@/lib/funding/programs";

// The program directory is the machine copy of direct-lender-relationships.md (DL) §2.2 to §3.2 (Funding Task 19). Every URL and every
// number is checked against that file; the shape is checked against the lender_programs table (Task 18) so a later task can insert it as is.
const dl = readFileSync("docs/research/funding/direct-lender-relationships.md", "utf8");
const row = (key: string) => DIRECTORY.find((p) => p.key === key)!;
const OFFERED = [...FUNDING_PRODUCTS];
// A broker who meets every gate; each test changes what it is about.
const f: BrokerFigures = { monthsInBusiness: 30, funded30dCents: 200_000_000, funded90dCents: 500_000_000, submissions30d: 150, lenderRelationships: 2, insured: true, secureSite: true };

const migration = readdirSync(join("supabase", "migrations")).find((n) => n.endsWith("_lenders.sql"));
const sql = readFileSync(join("supabase", "migrations", migration ?? "missing_lenders.sql"), "utf8");
const sqlList = (column: string) => [...(sql.match(new RegExp(`\\b${column} text check \\(${column} in \\(([^)]*)\\)\\)`))?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);

describe("the directory", () => {
  test("19 programs, each with its research URL and verified date", () => {
    expect(DIRECTORY).toHaveLength(19);
    for (const p of DIRECTORY) {
      expect(dl, p.key).toContain(p.url);
      expect(p.verified_on, p.key).toBe("2026-10-08");
      for (const g of p.gates) expect(dl, `${p.key} gate`).toContain(g.url);
    }
  });

  test("the five rows DL §2.2 lists but a broker cannot join are left out", () => {
    for (const p of DIRECTORY) expect(p.name, p.key).not.toMatch(/portal|lendio|smartbiz|referral terms|sba itself/i);
    expect(new Set(DIRECTORY.map((p) => p.lender))).toEqual(
      new Set(["Kapitus", "OnDeck", "Credibly", "Forward Financing", "Fora Financial", "Greenbox Capital", "Rapid Finance", "Direct Merchants Funding", "Fundbox",
        "Bluevine", "Ameris Bank Equipment Finance", "Celtic Bank", "T Bank", "Live Oak Bank", "Biz2Credit", "Lendflow", "Loanable"]),
    );
  });

  test("the three published gates are exactly DL §2.3", () => {
    const gates = (key: string) => row(key).gates.map((g) => [g.kind, g.value]);
    expect(gates("ondeck_partner")).toEqual([["months_in_business", 24], ["monthly_funded_volume_cents", 100_000_000], ["insurance", true], ["secure_site", true]]);
    expect(gates("kapitus_sales_partner")).toEqual([["months_in_business", 12], ["monthly_funded_volume_cents", 50_000_000], ["insurance", true], ["secure_site", true]]);
    expect(gates("forward_financing_iso")).toEqual([["months_in_business", 6], ["monthly_funded_volume_cents", 50_000_000], ["monthly_submissions", 100], ["secure_site", true]]);
    expect(DIRECTORY.filter((p) => p.gates.length > 0).map((p) => p.key).sort()).toEqual(["forward_financing_iso", "kapitus_sales_partner", "ondeck_partner"]);
  });

  test("the seven programs DL §2.3 names have no published gate", () => {
    const { notPublished } = rankPrograms(DIRECTORY, f, OFFERED);
    for (const lender of ["Credibly", "Greenbox Capital", "Direct Merchants Funding", "Ameris Bank Equipment Finance", "Celtic Bank", "T Bank", "Fora Financial"]) {
      const rows = DIRECTORY.filter((p) => p.lender === lender);
      expect(rows.length, lender).toBeGreaterThan(0);
      for (const p of rows) expect(notPublished.map((n) => n.key), p.key).toContain(p.key);
    }
  });

  test("a broker who meets every gate finds exactly the three gated programs open", () => {
    const { open, notPublished, notYet } = rankPrograms(DIRECTORY, f, OFFERED);
    expect(open.map((p) => p.key).sort()).toEqual(["forward_financing_iso", "kapitus_sales_partner", "ondeck_partner"]);
    expect(notYet).toEqual([]);
    expect(notPublished).toHaveLength(16);
  });

  test("every gate is {kind, value, source, url, verified_on} with a real source and an https URL", () => {
    const kinds = ["months_in_business", "monthly_funded_volume_cents", "monthly_submissions", "insurance", "secure_site"];
    for (const p of DIRECTORY) {
      for (const g of p.gates) {
        expect(Object.keys(g).sort(), p.key).toEqual(["kind", "source", "url", "value", "verified_on"]);
        expect(kinds, p.key).toContain(g.kind);
        expect(g.value === true || (Number.isInteger(g.value) && (g.value as number) > 0), `${p.key} ${g.kind}`).toBe(true);
        expect(g.source.trim().length, p.key).toBeGreaterThan(0);
        expect(g.url, p.key).toMatch(/^https:\/\/\S+$/);
        expect(g.verified_on, p.key).toBe("2026-10-08");
      }
    }
  });

  test("a yes-or-no gate is true and a count or amount gate is a number", () => {
    for (const g of DIRECTORY.flatMap((p) => p.gates)) expect(g.kind === "insurance" || g.kind === "secure_site" ? g.value === true : typeof g.value === "number").toBe(true);
  });
});

describe("the rows fit the lender tables (Task 18)", () => {
  test("type is one of the lender_programs.type values and the class is a lender class", () => {
    expect(sqlList("type")).toEqual(["iso", "referral", "marketplace", "bank_referral"]);
    for (const p of DIRECTORY) {
      expect(sqlList("type"), p.key).toContain(p.type);
      expect(Object.keys(LENDER_CLASS_LABELS), p.key).toContain(p.lender_class);
    }
  });

  test("every product of every row is a funding product option, spelled the same", () => {
    for (const p of DIRECTORY) {
      expect(new Set(p.products).size, p.key).toBe(p.products.length);
      for (const product of p.products) expect(FUNDING_PRODUCTS, `${p.key} ${product}`).toContain(product);
    }
  });

  test("merchant cash advance and revenue-based financing are named where the research names them (FR36, FR37)", () => {
    for (const lender of ["Kapitus", "Credibly", "Forward Financing", "Fora Financial", "Greenbox Capital", "Rapid Finance", "Direct Merchants Funding", "Fundbox"]) {
      for (const p of DIRECTORY.filter((r) => r.lender === lender)) expect(p.products, p.key).toEqual(expect.arrayContaining(["Merchant cash advance", "Revenue-based financing"]));
    }
    expect(row("lendflow").products).toEqual([]); // the sources name no product: never guessed
    expect(row("loanable").products).toEqual(["Personal loan"]);
  });

  test("a row has exactly the fields a later task inserts, and the table's own limits hold", () => {
    for (const p of DIRECTORY) {
      expect(Object.keys(p).sort(), p.key).toEqual(
        ["criteria", "gates", "key", "lender", "lender_class", "method", "name", "products", "questions", "reply_hours", "reply_source", "reply_text", "type", "url", "verified_on"],
      );
      expect(p.key, p.key).toMatch(/^[a-z0-9]+(_[a-z0-9]+)*$/);
      expect(p.key.length).toBeLessThanOrEqual(80);
      expect(p.name.trim()).not.toBe("");
      expect(p.name.length).toBeLessThanOrEqual(200);
      expect(p.lender.trim()).not.toBe("");
      expect(p.lender.length).toBeLessThanOrEqual(120);
      expect(p.url.length).toBeLessThanOrEqual(500);
      for (const text of [p.reply_text, p.reply_source, p.method]) expect((text ?? "").length, p.key).toBeLessThanOrEqual(500);
      expect(p.reply_hours === null || (Number.isInteger(p.reply_hours) && p.reply_hours >= 0 && p.reply_hours <= 8760), p.key).toBe(true);
      expect(JSON.stringify(p.gates).length).toBeLessThanOrEqual(20000);
      expect(JSON.stringify(p.questions).length).toBeLessThanOrEqual(20000);
    }
    expect(new Set(DIRECTORY.map((p) => p.key)).size).toBe(19);
  });

  test("every question is {key, label, profile_field}", () => {
    const known = /^(vault:(dob|ssn|ein|broker_kit)|months_in_business|sales_staff|lender_relationships|funded_30d|submissions_30d|trade_references)$/;
    for (const p of DIRECTORY) {
      expect(new Set(p.questions.map((q) => q.key)).size, p.key).toBe(p.questions.length);
      for (const q of p.questions) {
        expect(Object.keys(q).sort(), p.key).toEqual(["key", "label", "profile_field"]);
        expect(q.key).toMatch(/^[a-z0-9]+(_[a-z0-9]+)*$/);
        expect(q.label.trim().length).toBeGreaterThan(0);
        expect(q.profile_field).toMatch(known);
      }
    }
  });
});

describe("what the research states", () => {
  test("Kapitus asks the nine questions of DL §2.2, each answered from the profile or the vault", () => {
    expect(row("kapitus_sales_partner").questions.map((q) => [q.label, q.profile_field])).toEqual([
      ["Owner date of birth", "vault:dob"],
      ["Last 4 digits of the owner's SSN", "vault:ssn"],
      ["Tax ID", "vault:ein"],
      ["Time in business", "months_in_business"],
      ["Number of sales staff", "sales_staff"],
      ["Current lender relationships", "lender_relationships"],
      ["Monthly volume with MCA/short-term and Tier 1 lenders", "funded_30d"],
      ["Anticipated monthly applications", "submissions_30d"],
      ["Two industry references", "trade_references"],
    ]);
  });

  test("the Ameris broker kit is a voided check, a W-9 and a driver's license copy, all vault documents", () => {
    expect(row("ameris_equipment_broker").questions.map((q) => [q.label, q.profile_field])).toEqual([
      ["Voided check", "vault:broker_kit"],
      ["W-9", "vault:broker_kit"],
      ["Driver's license copy", "vault:broker_kit"],
    ]);
    expect(DIRECTORY.filter((p) => p.questions.length > 0).map((p) => p.key).sort()).toEqual(["ameris_equipment_broker", "kapitus_sales_partner"]);
  });

  test("only Greenbox, Fora and Celtic Bank state a reply time, as DL §2.4 says it, with the page it comes from", () => {
    const stated = DIRECTORY.filter((p) => p.reply_text !== null || p.reply_hours !== null || p.reply_source !== null);
    expect(Object.fromEntries(stated.map((p) => [p.key, [p.reply_hours, p.reply_text, p.reply_source]]))).toEqual({
      fora_financial_broker: [4, "4 hours", "https://www.forafinancial.com/partner-with-us/"],
      greenbox_capital_iso: [null, "1 business day", "https://www.greenboxcapital.com/company/iso-program/"], // a business day is not a clock hour: hours stay null
      celtic_bank_referral: [48, "about 48 hours", "https://www.celticbank.com/referral-partners"],
    });
    for (const p of stated) expect(dl, p.key).toContain(p.reply_source!);
  });

  test("Fora and Credibly state the criteria of DL §3.2, each with its page", () => {
    const criteria = (key: string) => row(key).criteria.map((c) => [c.kind, c.value]);
    expect(criteria("fora_financial_broker")).toEqual([["min_months", 6], ["min_score", 570], ["min_annual_revenue_cents", 24_000_000], ["bankruptcy_rule", "no_open"]]);
    expect(row("fora_financial_broker").criteria.find((c) => c.kind === "min_score")!.score_model).toBe("FICO");
    for (const key of ["credibly_funding_partner", "credibly_referral_partner"]) expect(criteria(key)).toEqual([["min_months", 6], ["min_avg_deposits_cents", 2_000_000], ["min_score", 550]]);
    expect(DIRECTORY.filter((p) => p.criteria.length > 0).map((p) => p.lender).sort()).toEqual(["Credibly", "Credibly", "Fora Financial"]);
    for (const c of DIRECTORY.flatMap((p) => p.criteria)) {
      expect(dl, c.kind).toContain(c.url);
      expect(c.url).toMatch(/^https:\/\/\S+$/);
      expect(c.verified_on).toBe("2026-10-08");
      expect(c.source.trim().length).toBeGreaterThan(0);
    }
  });

  test("every URL in the directory starts with https://", () => {
    const urls = DIRECTORY.flatMap((p) => [p.url, ...p.gates.map((g) => g.url), ...p.criteria.map((c) => c.url), ...(p.reply_source ? [p.reply_source] : [])]);
    expect(urls.length).toBeGreaterThan(40);
    for (const url of urls) expect(url).toMatch(/^https:\/\/\S+$/);
  });

  test("no directory text names a tool or promises anything", () => {
    for (const p of DIRECTORY) {
      const texts = [p.name, p.lender, p.reply_text, p.method, ...p.questions.map((q) => q.label), ...p.gates.map((g) => g.source), ...p.criteria.map((c) => c.source)];
      for (const text of texts) if (text !== null) expect(claimProblems(text), `${p.key}: ${text}`).toEqual([]);
    }
  });
});

describe("gaps in words", () => {
  const gate = (kind: Gate["kind"], value: number | true): Gate => ({ kind, value, source: "test", url: "https://example.com/", verified_on: "2026-10-08" });

  test("Kapitus is Not yet, with the spec's sentence", () => {
    const { notYet } = rankPrograms(DIRECTORY, { ...f, funded30dCents: 12_000_000, monthsInBusiness: 18 }, OFFERED);
    expect(notYet.find((p) => p.key === "kapitus_sales_partner")!.gaps).toEqual(["needs $500,000 a month; you funded $120,000 in the last 30 days"]);
    expect(notYet.find((p) => p.key === "ondeck_partner")!.gaps).toEqual([
      "needs 24 months in business; you have 18",
      "needs $1,000,000 a month; you funded $120,000 in the last 30 days",
    ]);
  });

  test("one sentence per kind, null when met", () => {
    expect(gateGap(gate("monthly_funded_volume_cents", 50_000_000), { ...f, funded30dCents: 12_000_000 })).toBe("needs $500,000 a month; you funded $120,000 in the last 30 days");
    expect(gateGap(gate("months_in_business", 12), { ...f, monthsInBusiness: 7 })).toBe("needs 12 months in business; you have 7");
    expect(gateGap(gate("monthly_submissions", 100), { ...f, submissions30d: 40 })).toBe("needs 100 submissions a month; you sent 40 in the last 30 days");
    expect(gateGap(gate("insurance", true), { ...f, insured: false })).toBe("needs business insurance on file");
    expect(gateGap(gate("secure_site", true), { ...f, secureSite: false })).toBe("needs a secure website with a privacy policy");
    expect(gateGap(gate("monthly_funded_volume_cents", 50_000_000), { ...f, funded30dCents: 50_000_000 })).toBeNull(); // exactly the gate meets it
    expect(gateGap(gate("months_in_business", 12), { ...f, monthsInBusiness: 12 })).toBeNull();
    expect(gateGap(gate("monthly_submissions", 100), { ...f, submissions30d: 100 })).toBeNull();
    expect(gateGap(gate("insurance", true), f)).toBeNull();
    expect(gateGap(gate("secure_site", true), f)).toBeNull();
  });

  test("an unknown time in business is a gap that says what to add, never zero", () => {
    expect(gateGap(gate("months_in_business", 12), { ...f, monthsInBusiness: null })).toBe("needs 12 months in business; the formation date is not on file");
  });

  test("a count gate that is not a number is never met", () => {
    expect(gateGap(gate("months_in_business", true), f)).toBe("has a requirement this page cannot read");
    expect(gateGap(gate("monthly_funded_volume_cents", true), f)).toBe("has a requirement this page cannot read");
  });

  test("a program with some gates met lists only the gaps", () => {
    const { notYet } = rankPrograms(DIRECTORY, { ...f, insured: false, submissions30d: 40 }, OFFERED);
    expect(notYet.find((p) => p.key === "forward_financing_iso")!.gaps).toEqual(["needs 100 submissions a month; you sent 40 in the last 30 days"]); // insurance is not one of Forward's gates
    expect(notYet.find((p) => p.key === "ondeck_partner")!.gaps).toEqual(["needs business insurance on file"]);
    expect(notYet.find((p) => p.key === "kapitus_sales_partner")!.gaps).toEqual(["needs business insurance on file"]);
  });
});

describe("ranking", () => {
  const P = (name: string, products: string[], gates: Gate[] = []) => ({ name, gates, products });

  test("no gates is Gates not published, every gate met is Open, anything else is Not yet", () => {
    const met: Gate = { kind: "insurance", value: true, source: "t", url: "https://example.com/", verified_on: "2026-10-08" };
    const unmet: Gate = { ...met, kind: "months_in_business", value: 99 };
    const r = rankPrograms([P("none", []), P("met", [], [met]), P("mixed", [], [met, unmet])], f, []);
    expect(r.notPublished.map((p) => p.name)).toEqual(["none"]);
    expect(r.open.map((p) => p.name)).toEqual(["met"]);
    expect(r.notYet.map((p) => [p.name, p.gaps])).toEqual([["mixed", ["needs 99 months in business; you have 30"]]]);
  });

  test("within a group, more of Trifecta's products come first, then the name", () => {
    const r = rankPrograms([P("B", ["Term loan"]), P("A", []), P("D", ["Term loan", "SBA"]), P("C", ["Term loan"]), P("E", ["Personal loan"])], f, ["Term loan", "SBA"]);
    expect(r.notPublished.map((p) => p.name)).toEqual(["D", "B", "C", "A", "E"]);
  });

  test("a repeated product counts once and a product Trifecta does not offer counts for nothing", () => {
    const r = rankPrograms([P("A", ["Term loan", "Term loan"]), P("B", ["Term loan", "SBA"]), P("C", ["Personal loan", "0% card", "Consolidation loan"])], f, ["Term loan", "SBA", "Term loan"]);
    expect(r.notPublished.map((p) => p.name)).toEqual(["B", "A", "C"]);
  });

  test("the real directory is ordered the same way in every group, and nothing is dropped", () => {
    const offered = ["Equipment", "Line of credit"];
    const r = rankPrograms(DIRECTORY, { ...f, funded30dCents: 0, monthsInBusiness: 3 }, offered);
    expect(r.open.length + r.notPublished.length + r.notYet.length).toBe(19);
    for (const group of [r.open, r.notPublished, r.notYet]) {
      const counts = group.map((p) => new Set(p.products.filter((x) => offered.includes(x))).size);
      group.slice(1).forEach((p, i) => {
        const [before, after] = [counts[i]!, counts[i + 1]!];
        expect(before).toBeGreaterThanOrEqual(after);
        if (before === after) expect(group[i]!.name.localeCompare(p.name, "en")).toBeLessThanOrEqual(0);
      });
    }
    // two offered products (Celtic Bank, the two Credibly programs) come before one (Ameris, Bluevine), each by name
    expect(r.notPublished.slice(0, 5).map((p) => p.key)).toEqual(["celtic_bank_referral", "credibly_funding_partner", "credibly_referral_partner", "ameris_equipment_broker", "bluevine_partner"]);
  });

  test("it does not change the lists it is given", () => {
    const programs = [P("B", []), P("A", [])];
    rankPrograms(programs, f, []);
    expect(programs.map((p) => p.name)).toEqual(["B", "A"]);
  });
});

describe("broker figures", () => {
  const today = "2026-10-09";
  const base = { formed_on: "2025-10-09", insurance_expires_on: "2027-01-01", website: "https://trifectafunding.example", privacy_policy_url: "https://trifectafunding.example/privacy", funded: [], submissions: [], activeLenders: 0 };

  test("months in business are whole months from the formation date, null when it is not on file", () => {
    expect(brokerFigures({ ...base, formed_on: "2026-03-15" }, today).monthsInBusiness).toBe(6); // 15 March to 15 September; the 7th month ends on 15 October
    expect(brokerFigures({ ...base, formed_on: "2026-03-09" }, today).monthsInBusiness).toBe(7); // the day of the month has come
    expect(brokerFigures({ ...base, formed_on: "2024-10-09" }, today).monthsInBusiness).toBe(24);
    expect(brokerFigures({ ...base, formed_on: "2024-10-10" }, today).monthsInBusiness).toBe(23);
    expect(brokerFigures({ ...base, formed_on: "2026-10-09" }, today).monthsInBusiness).toBe(0);
    expect(brokerFigures({ ...base, formed_on: "2027-01-01" }, today).monthsInBusiness).toBe(0); // formed in the future: no months yet
    expect(brokerFigures({ ...base, formed_on: null }, today).monthsInBusiness).toBeNull();
    expect(brokerFigures({ ...base, formed_on: "not a date" }, today).monthsInBusiness).toBeNull();
  });

  test("funded volume is summed over the trailing 30 and 90 days, today counting as the 30th day back", () => {
    const funded = [
      { funded_on: "2026-10-09", cents: 100 }, // today
      { funded_on: "2026-09-10", cents: 200 }, // 29 days back: the 30th day
      { funded_on: "2026-09-09", cents: 400 }, // 30 days back: only in the 90
      { funded_on: "2026-07-12", cents: 800 }, // 89 days back: the 90th day
      { funded_on: "2026-07-11", cents: 1600 }, // 90 days back: out
      { funded_on: "2026-10-10", cents: 3200 }, // tomorrow: not funded yet
    ];
    const r = brokerFigures({ ...base, funded }, today);
    expect(r.funded30dCents).toBe(300);
    expect(r.funded90dCents).toBe(1500);
  });

  test("submissions are counted over the trailing 30 days by the day they were sent (UTC)", () => {
    const submissions = [
      { submitted_at: "2026-10-09T08:00:00+00:00" },
      { submitted_at: "2026-09-10T00:00:00Z" }, // 29 days back
      { submitted_at: "2026-09-09T23:59:59Z" }, // 30 days back: out
      { submitted_at: "2026-09-10T01:00:00+02:00" }, // 2026-09-09 23:00 UTC: out
      { submitted_at: "2026-10-10T00:00:00Z" }, // tomorrow: out
      { submitted_at: "garbage" },
    ];
    expect(brokerFigures({ ...base, submissions }, today).submissions30d).toBe(2);
  });

  test("insurance counts through its expiry date and not after, and a missing date is no insurance", () => {
    expect(brokerFigures({ ...base, insurance_expires_on: "2026-10-09" }, today).insured).toBe(true);
    expect(brokerFigures({ ...base, insurance_expires_on: "2026-10-08" }, today).insured).toBe(false);
    expect(brokerFigures({ ...base, insurance_expires_on: null }, today).insured).toBe(false);
  });

  test("a secure site is an https site with an https privacy policy", () => {
    expect(brokerFigures(base, today).secureSite).toBe(true);
    expect(brokerFigures({ ...base, website: "http://trifectafunding.example" }, today).secureSite).toBe(false);
    expect(brokerFigures({ ...base, website: null }, today).secureSite).toBe(false);
    expect(brokerFigures({ ...base, privacy_policy_url: null }, today).secureSite).toBe(false);
    expect(brokerFigures({ ...base, privacy_policy_url: "   " }, today).secureSite).toBe(false);
    expect(brokerFigures({ ...base, privacy_policy_url: "http://trifectafunding.example/privacy" }, today).secureSite).toBe(false);
    expect(brokerFigures({ ...base, website: "https://" }, today).secureSite).toBe(false);
  });

  test("lender relationships are the active lenders, as given", () => {
    expect(brokerFigures({ ...base, activeLenders: 3 }, today).lenderRelationships).toBe(3);
  });

  test("the figures are computed from records: nothing to type", () => {
    expect(brokerFigures({ ...base, formed_on: null, insurance_expires_on: null, website: null, privacy_policy_url: null }, today)).toEqual({
      monthsInBusiness: null, funded30dCents: 0, funded90dCents: 0, submissions30d: 0, lenderRelationships: 0, insured: false, secureSite: false,
    });
  });
});
