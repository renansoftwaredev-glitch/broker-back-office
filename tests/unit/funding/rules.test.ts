import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { NOTICE_RECIPIENTS, noticeDeadlines, parseConsumers } from "@/lib/funding/incidents";
import { capText, PRODUCTS, STATE_RULES, STATES } from "@/lib/funding/rules";

// The state rules are the machine copy of the compliance research's §3.1 (Funding Task 17); every one keeps its source and basis.
const research = readFileSync("docs/research/funding/compliance-and-data.md", "utf8");
const rule = (state: string) => STATE_RULES.find((r) => r.state === state)!;

describe("state rules", () => {
  test("eleven state rules, each URL found in the research file and verified 2026-10-08", () => {
    expect(STATE_RULES.map((r) => r.state)).toEqual(["CA", "NY", "UT", "VA", "GA", "FL", "CT", "KS", "MO", "TX", "LA"]);
    for (const r of STATE_RULES) {
      expect(research, r.state).toContain(r.source_url);
      expect(r.last_verified_on, r.state).toBe("2026-10-08");
      // the basis tag, in the research's own tags, said in words
      expect(r.notes, r.state).toMatch(/Basis: (V|V-x|V\/3P|S|3P)\b/);
      expect(r.law.length, r.state).toBeGreaterThan(0);
      expect(research, `${r.state} law`).toContain(r.law);
      expect(r.products.length, r.state).toBeGreaterThan(0);
      for (const product of r.products) expect(PRODUCTS, r.state).toContain(product);
      expect(Object.keys(STATES), r.state).toContain(r.state);
      // a cap and its inclusiveness come together; no cap, no inclusiveness
      expect(r.max_amount_cents === null, r.state).toBe(r.max_inclusive === null);
    }
    expect(new Set(STATE_RULES.map((r) => r.state)).size).toBe(11); // one rule per state: the table's key with the agency
  });

  test("who discloses is the research's own words, except MO, whose cell points at another column", () => {
    for (const r of STATE_RULES.filter((r) => r.state !== "MO")) expect(research, r.state).toContain(r.disclosure_by);
    expect(research).toContain("Provider (more than 5 transactions a year) discloses at or before consummation, using labelled items. Broker registers (below).");
    expect(rule("MO").disclosure_by).toBe("Provider (more than 5 transactions a year) discloses at or before consummation, using labelled items. Broker registers.");
  });

  test("what the research did not read, or read only second hand, is said in the basis", () => {
    expect(rule("CA").notes).toMatch(/Fin\. Code 22800-22806 itself was not read/);
    expect(rule("CA").notes).toMatch(/SB 362 rests on a third-party article \(V\/3P\) and a search excerpt \(S\) only/);
    expect(rule("NY").notes).toMatch(/FSL 802 exemptions were read on FindLaw, a third-party mirror \(V\/3P\)/);
  });

  test("thresholds are CD §3.1's: CA 50000000 inclusive, NY 250000000, TX under 100000000, LA no cap", () => {
    expect([rule("CA").max_amount_cents, rule("CA").max_inclusive, rule("CA").retention_years]).toEqual([50_000_000, true, 4]);
    expect([rule("NY").max_amount_cents, rule("NY").max_inclusive, rule("NY").retention_years]).toEqual([250_000_000, true, 4]);
    expect([rule("UT").max_amount_cents, rule("UT").max_inclusive]).toEqual([100_000_000, true]);
    expect([rule("TX").max_amount_cents, rule("TX").max_inclusive]).toEqual([100_000_000, false]);
    expect([rule("LA").max_amount_cents, rule("LA").max_inclusive]).toEqual([null, null]);
    expect([capText(rule("CA")), capText(rule("TX")), capText(rule("LA")), capText(rule("NY"))]).toEqual([
      "$500,000 or less", "Less than $1,000,000", "No dollar cap", "$2,500,000 or less",
    ]);
    expect([rule("CT").max_amount_cents, rule("VA").max_amount_cents]).toEqual([25_000_000, 50_000_000]);
    for (const state of ["GA", "FL", "KS", "MO"]) expect([rule(state).max_amount_cents, rule(state).max_inclusive], state).toEqual([50_000_000, true]);
    // sales-based only in VA, CT and TX; brokers register in VA, CT, MO and TX; UT's registration is the provider's
    for (const state of ["VA", "CT", "TX"]) expect(rule(state).products, state).toEqual(["sales_based"]);
    expect(STATE_RULES.filter((r) => r.broker_registration).map((r) => r.state)).toEqual(["VA", "CT", "MO", "TX"]);
    expect(rule("MO").notes).toContain("$10,000 surety bond");
    expect(rule("TX").notes).toContain("2026-12-31");
    expect(rule("UT").notes).toContain("Providers register through NMLS");
    // unverified facts say so in words
    for (const state of ["GA", "MO", "CT"]) expect(rule(state).notes, state).toMatch(/unverified|not read/);
  });
});

describe("incident notice clocks", () => {
  const incident = (consumers_by_state: Record<string, number>, texas_registrant = false) => ({ discovered_on: "2026-10-09", consumers_by_state, texas_registrant });
  const recipients = (i: ReturnType<typeof incident>) => noticeDeadlines(i).map((d) => d.recipient);

  test("500 consumers trigger the FTC notice in 30 days; 499 do not", () => {
    expect(noticeDeadlines(incident({ OH: 300, WA: 200 }))).toEqual([
      { recipient: "FTC", due_on: "2026-11-08", basis: expect.stringContaining("as soon as possible and no later than 30 days") },
    ]);
    expect(noticeDeadlines(incident({ OH: 300, WA: 199 }))).toEqual([]);
  });

  test("a Texas registrant with 250 Texas residents owes the OCCC in 30 days", () => {
    expect(noticeDeadlines(incident({ TX: 250 }, true))).toEqual([
      { recipient: "Texas OCCC", due_on: "2026-11-08", basis: expect.stringContaining("250") },
    ]);
    expect(recipients(incident({ TX: 249 }, true))).toEqual([]);
    expect(recipients(incident({ TX: 250 }, false))).toEqual([]); // not a registrant
  });

  test("Florida, California and New York residents each add a 30-day state notice, and New York names DFS with no clock", () => {
    const due = noticeDeadlines(incident({ FL: 1, CA: 2, NY: 3, OH: 600 }, true));
    expect(due.map((d) => [d.recipient, d.due_on ?? d.due_note])).toEqual([
      ["FTC", "2026-11-08"],
      ["Florida", "2026-11-08"],
      ["California", "2026-11-08"],
      ["New York", "2026-11-08"],
      ["New York DFS", "Not stated in the research"],
    ]);
    // a basis whose source the research did not read says so
    expect(due.find((d) => d.recipient === "California")!.basis).toMatch(/search excerpt/);
    expect(recipients(incident({ FL: 0 }))).toEqual([]);
  });

  test("the separate recipients join at their own thresholds: Florida's department at 500, California's attorney general above 500", () => {
    const due = (counts: Record<string, number>) => noticeDeadlines(incident(counts)).map((d) => [d.recipient, d.due_on ?? d.due_note]);
    expect(due({ FL: 499 })).toEqual([["Florida", "2026-11-08"]]);
    expect(due({ FL: 500 })).toEqual([
      ["FTC", "2026-11-08"],
      ["Florida", "2026-11-08"],
      ["Florida Department of Legal Affairs", "2026-11-08"],
    ]);
    expect(due({ CA: 500 })).toEqual([["FTC", "2026-11-08"], ["California", "2026-11-08"]]);
    expect(due({ CA: 501 })).toEqual([
      ["FTC", "2026-11-08"],
      ["California", "2026-11-08"],
      ["California attorney general", "15 days after the resident notice"],
    ]);
    // every recipient a notice can name is one the database accepts as a key of `notices`
    const all = noticeDeadlines(incident({ FL: 600, CA: 600, NY: 1, TX: 300 }, true)).map((d) => d.recipient);
    expect(all).toEqual([...NOTICE_RECIPIENTS]);
  });

  test("consumer counts are read as state codes and whole numbers", () => {
    expect(parseConsumers("TX 300, fl: 12\nNY=1")).toEqual({ ok: true, value: { TX: 300, FL: 12, NY: 1 } });
    expect(parseConsumers("")).toEqual({ ok: true, value: {} });
    expect(parseConsumers("TX 300, TX 2").ok).toBe(false); // a state twice
    expect(parseConsumers("XX 3").ok).toBe(false); // not a state
    expect(parseConsumers("TX -3").ok).toBe(false);
    expect(parseConsumers("TX 1.5").ok).toBe(false);
    expect(parseConsumers("Texas 3").ok).toBe(false);
  });
});
