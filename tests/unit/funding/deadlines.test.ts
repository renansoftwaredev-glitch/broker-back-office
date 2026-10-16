import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { deadlineLine, deadlineText, isRenewal, parseDeadlines, skippedLine, STATE_DEADLINES } from "@/lib/funding/deadlines";

// State deadlines (engine Task 90): every date is in state-rules.json, with the official source the research read it from; nothing is
// invented. Each date below is checked against the research's own words.
const research = readFileSync("docs/research/funding/compliance-and-data.md", "utf8");

describe("state deadlines from state-rules.json", () => {
  test("the five dated duties the file holds, in its order", () => {
    expect(STATE_DEADLINES.map((d) => [d.state, d.kind, d.due_on ?? d.every_year, d.if_registered])).toEqual([
      ["CA", "annual_report", "03-15", false],
      ["VA", "sales_based_broker", "09-15", true],
      ["CT", "sales_based_broker", "09-15", true],
      ["MO", "commercial_broker", "01-31", true],
      ["TX", "sales_based_broker", "2026-12-31", false],
    ]);
  });

  test("every deadline has an official https source the research cites, and its date in the research's words", () => {
    for (const d of STATE_DEADLINES) {
      expect(d.source_url, d.state).toMatch(/^https:\/\//);
      expect(research, d.state).toContain(d.source_url);
    }
    expect(research).toContain("Providers and brokers register with the OCCC through NMLS by 2026-12-31");
    expect(research).toContain("Covered providers that offer commercial financing file an annual report by March 15 (10 CCR 1062)");
    expect(research).toContain("Registration lapses if the annual $500 is not paid by Sept 15.");
    expect(research).toContain("Providers and brokers register with the Banking Commissioner through NMLS ($1,000 initial, $500 annual by Sept 15)");
    expect(research).toContain("Brokers register with the Division of Finance ($100 initial, $50 renewal by Jan 31)");
    // Texas covers sales-based financing only (MCA-style), and its line says so (review M1)
    expect(research).toContain("Sales-based financing only (MCA-style)");
    expect(STATE_DEADLINES.find((d) => d.state === "TX")!.applies_to).toBe("Only for businesses that broker sales-based financing, such as merchant cash advances.");
  });

  test("a deadline without a source, or without exactly one date, is refused", () => {
    const rule = (deadline: Record<string, unknown>) => [{ state: "TX", deadlines: [deadline] }];
    const good = { kind: "sales_based_broker", what: "register", due_on: "2026-12-31", source_url: "https://example.gov/x" };
    expect(parseDeadlines(rule(good))).toHaveLength(1);
    expect(() => parseDeadlines(rule({ ...good, source_url: undefined }))).toThrow();
    expect(() => parseDeadlines(rule({ ...good, source_url: "http://example.gov/x" }))).toThrow();
    expect(() => parseDeadlines(rule({ ...good, every_year: "12-31" }))).toThrow();
    expect(() => parseDeadlines(rule({ ...good, due_on: undefined }))).toThrow();
    expect(() => parseDeadlines(rule({ ...good, kind: "something_else" }))).toThrow();
    expect(() => parseDeadlines(rule({ ...good, due_on: undefined, every_year: "13-01" }))).toThrow();
    for (const md of ["02-29", "02-30", "02-31", "04-31", "00-10", "12-00"]) expect(() => parseDeadlines(rule({ ...good, due_on: undefined, every_year: md })), md).toThrow();
    for (const md of ["02-28", "01-31", "12-31", "09-30"]) expect(parseDeadlines(rule({ ...good, due_on: undefined, every_year: md })), md).toHaveLength(1);
  });

  test("plain words: Texas: register your business with the state by Dec 31, 2026", () => {
    expect(deadlineText({ state: "TX", what: "register your business with the state" }, "2026-12-31")).toBe(
      "Texas: register your business with the state by Dec 31, 2026",
    );
  });

  test("a renewal of a held registration always applies (C31): VA, CT and MO; Texas's registration and California's report do not renew one", () => {
    expect(["VA", "CT", "MO"].map((state) => isRenewal(state, STATE_DEADLINES.find((d) => d.state === state)!.kind))).toEqual([true, true, true]);
    expect(isRenewal("TX", "sales_based_broker")).toBe(false);
    expect(isRenewal("CA", "annual_report")).toBe(false);
  });
});

test("an HQ line: past due only once its day is over; Agency HQ names the client", () => {
  const row = {
    client_id: 7, client_name: "Trifecta Funding", state: "TX", state_name: "Texas", kind: "sales_based_broker", what: "register your business with the state",
    due_on: "2026-12-31", applies_to: null, source_url: "https://occc.texas.gov/industry/regulated-lenders/commercial-sales-based-finance/",
  };
  expect(deadlineLine(row, { today: "2026-12-31", canMark: true, named: false })).toEqual({
    clientId: 7, clientName: null, state: "TX", stateName: "Texas", kind: "sales_based_broker", text: "Texas: register your business with the state by Dec 31, 2026",
    pastDue: false, renewal: false, appliesTo: null, sourceUrl: row.source_url, canMark: true,
  });
  expect(deadlineLine(row, { today: "2027-01-01", canMark: false, named: true })).toMatchObject({ clientName: "Trifecta Funding", pastDue: true, canMark: false });
  // C26: the database keeps a missed yearly date; the day after it, the line is past due, and a renewal says so
  const fee = { ...row, state: "VA", state_name: "Virginia", what: "pay the annual registration fee", due_on: "2027-09-15" };
  expect(deadlineLine(fee, { today: "2027-09-16", canMark: true, named: false })).toMatchObject({
    text: "Virginia: pay the annual registration fee by Sep 15, 2027", pastDue: true, renewal: true,
  });
});

test("a skipped line says who said it does not apply, and on which day in the client's zone (C32)", () => {
  const row = {
    client_id: 7, client_name: "Trifecta Funding", state: "TX", state_name: "Texas", kind: "sales_based_broker", what: "register your business with the state",
    skipped_by: "u1", skipped_at: "2026-10-17T03:00:00Z",
  };
  const who = (id: string | null) => (id === "u1" ? "owner@example.com" : "a former team member");
  expect(skippedLine(row, { canMark: true, named: false, who, timeZone: "America/Chicago" })).toEqual({
    clientId: 7, clientName: null, state: "TX", kind: "sales_based_broker", text: "Texas: register your business with the state",
    by: "By owner@example.com on Oct 16, 2026", canMark: true,
  });
  expect(skippedLine({ ...row, skipped_by: null }, { canMark: false, named: true, who, timeZone: "UTC" }).by).toBe("By a former team member on Oct 17, 2026");
});
