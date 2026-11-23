import { describe, expect, it } from "vitest";
import { MINUTES, timeGivenBack, timeWords } from "@/lib/results/minutes";
import { addMonths, change, defaultMonth, type MonthResults, monthChoices, monthPeriod, monthWords, parseResults, readMonth, resultsEmail, shownMonth, sourceKey, sourceLabel } from "@/lib/results/month";

const NOW = new Date("2026-10-15T15:00:00Z");
const CHICAGO = "America/Chicago";

const results = (over: Partial<MonthResults> = {}): MonthResults => ({
  month: "2026-09-01",
  money: true,
  leads: { total: 42, sources: [{ source: "Google Ads", leads: 14 }, { source: "Website form", leads: 11 }, { source: "Facebook ad", leads: 8 }, { source: null, leads: 9 }] },
  revenue: { cents: 1_843_000, invoices: 11, sources: [{ source: "Google Ads", cents: 794_000, invoices: 4 }] },
  recovered: { cents: 185_000, payments: 3 },
  installments: { cents: 50_000, payments: 2 },
  done: { messages: 214, messages_one_to_one: 150, texts: 120, text_back: 6, review_replies: 9, review_replies_auto: 4, approvals: 3, appointments: 7 },
  funding: null,
  calls: { intents: {}, urgent: 0 }, // AIO-1 B11
  ...over,
});

describe("months", () => {
  it("defaults to the last full month on the client's own calendar", () => {
    expect(defaultMonth(NOW, CHICAGO)).toBe("2026-09");
    // 1 AM on November 1 UTC is still October 31 in Chicago
    expect(defaultMonth(new Date("2026-11-01T01:00:00Z"), CHICAGO)).toBe("2026-09");
    expect(defaultMonth(new Date("2026-11-01T01:00:00Z"), "Asia/Tokyo")).toBe("2026-10");
  });
  it("reads a month from the address only within the last 24 months and this one", () => {
    expect(readMonth("2026-10", NOW, CHICAGO)).toBe("2026-10");
    expect(readMonth("2024-10", NOW, CHICAGO)).toBe("2024-10");
    for (const bad of ["2024-09", "2026-11", "2026-13", "2026-1", "x", ""]) expect(readMonth(bad, NOW, CHICAGO)).toBe("2026-09");
  });
  it("steps months across years and names them", () => {
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2025-12", 1)).toBe("2026-01");
    expect(monthWords("2026-09")).toBe("September 2026");
    const choices = monthChoices(NOW, CHICAGO);
    expect(choices[0]).toEqual({ value: "2026-10", label: "October 2026 (so far)" });
    expect(choices[1]).toEqual({ value: "2026-09", label: "September 2026" });
    expect(choices).toHaveLength(25);
  });
});

describe("the leads link", () => {
  it("names a month only when the page shows it, and its instants in the client's zone", () => {
    expect(shownMonth("2026-09", NOW, CHICAGO)).toBe("2026-09");
    expect(shownMonth("2026-11", NOW, CHICAGO)).toBeNull();
    expect(monthPeriod("2025-06", CHICAGO)).toEqual({ start: "2025-06-01T05:00:00.000Z", end: "2025-07-01T05:00:00.000Z" });
  });
  it("carries a source as the key search_contacts matches (pgTAP search_contacts uses the same value)", () => {
    expect(sourceKey("Google Ads")).toBe("746b549f50629a50");
  });
});

describe("parseResults", () => {
  it("takes the database's shape and refuses another", () => {
    expect(parseResults(results())).toEqual(results());
    expect(() => parseResults({ ...results(), leads: { total: -1, sources: [] } })).toThrow();
  });
});

describe("change and source words", () => {
  it("says how a number moved, in words", () => {
    expect(change(42, 35)).toBe("up 7");
    expect(change(3, 5)).toBe("down 2");
    expect(change(4, 4)).toBe("no change");
    expect(sourceLabel(null)).toBe("No source");
  });
});

describe("time given back (an estimate)", () => {
  it("is each automated action times its minutes, in one place", () => {
    // one-to-one (transactional) sends only: nobody writes a newsletter one by one (EN227 c)
    expect(MINUTES.map((m) => [m.key, m.minutes])).toEqual([["messages_one_to_one", 2], ["review_replies_auto", 5], ["appointments", 3]]);
    const time = timeGivenBack(results().done);
    expect(time.rows.map((r) => r.total)).toEqual([300, 20, 21]);
    expect(time.minutes).toBe(341);
    expect(timeWords(341)).toBe("5 h 41 min");
    expect(timeWords(45)).toBe("45 min");
    expect(timeWords(120)).toBe("2 h");
  });
  it("every assumption says why", () => {
    for (const m of MINUTES) expect(m.why.length).toBeGreaterThan(20);
  });
});

describe("resultsEmail", () => {
  const base = { clientName: "Northside Heating & Air", agencyName: "Trifecta Demo", month: "2026-09", link: "https://app.example/clients/12/results?month=2026-09" };

  it("gives the headline numbers with last month in brackets and the page's link", () => {
    const { subject, body } = resultsEmail({ ...base, packKey: "hvac", results: results(), previous: results({ leads: { total: 35, sources: [] } }) });
    expect(subject).toBe("Northside Heating & Air: your September 2026 results");
    expect(body).toContain("Northside Heating & Air: your September 2026 in numbers, from your own records. August is in brackets.");
    expect(body).not.toContain("Trifecta did"); // the leads and the paid invoices are the business's own (I-2)
    expect(body).toContain("Leads in: 42 (35)");
    expect(body).toContain("Top sources: Google Ads 14, Website form 11, No source 9, and 1 more");
    expect(body).toContain("Revenue from paid invoices: $18,430.00 ($18,430.00)");
    expect(body).toContain("Money recovered after a reminder: $1,850.00 ($1,850.00)");
    expect(body).toContain("Deposits and installments collected: $500.00 ($500.00)");
    expect(body).toContain("- Review replies posted by a workflow: 4 (4)");
    expect(body).toContain("- Missed calls answered by text: 6 (6)");
    expect(body).toContain("Time given back: about 5 h 41 min (5 h 41 min). This is an estimate");
    expect(body).not.toContain("[A]");
    expect(body).toContain(base.link);
    expect(body).toContain('You get this email because you are an owner at Trifecta Demo. To stop it, open the page above and choose "Stop emailing me this".');
  });

  it("for a funding client: its own words, no sources, no revenue or recovery lines, nothing about AI or lenders", () => {
    const funding = results({ revenue: null, recovered: null, installments: null, funding: { applications: 9, funded: 3, fees_cents: 750_000 } });
    const { body } = resultsEmail({ ...base, clientName: "Summit Business Capital", packKey: "funding", results: funding, previous: funding });
    expect(body).toContain("Applications in: 9 (9)");
    expect(body).toContain("Funded deals: 3 (3)");
    expect(body).toContain("Fees collected: $7,500.00 ($7,500.00)");
    expect(body).not.toMatch(/sources|Revenue|recovered|installments/i);
    expect(body).not.toMatch(/\bAI\b|artificial|lender/i);
  });

  // Task F2-P (Ruling EN970): our own agency's funding client gets the money lines too (results_month gives them; only owners, who hold the
  // money power, are sent it); another agency's funding client and credit repair, ours too, do not
  it("for our own funding client: the revenue, recovered and installment lines too", () => {
    const ours = results({ funding: { applications: 9, funded: 3, fees_cents: 750_000 } });
    const { body } = resultsEmail({ ...base, clientName: "Trifecta Funding", packKey: "funding", own: true, results: ours, previous: ours });
    expect(body).toContain("Fees collected: $7,500.00 ($7,500.00)");
    expect(body).toContain("Revenue from paid invoices: $18,430.00 ($18,430.00)");
    expect(body).toContain("Money recovered after a reminder: $1,850.00 ($1,850.00)");
    expect(body).toContain("Deposits and installments collected: $500.00 ($500.00)");
    expect(body).not.toMatch(/sources/i); // a lead tool's free text stays out
    for (const [packKey, own] of [["funding", false], ["credit-repair", true]] as const) {
      expect(resultsEmail({ ...base, packKey, own, results: ours, previous: ours }).body).not.toMatch(/Revenue|recovered|installments/i);
    }
  });

  it("leaves out a money line the reader may not see", () => {
    const { body } = resultsEmail({ ...base, packKey: "hvac", results: results({ revenue: null, recovered: null, installments: null }), previous: results({ revenue: null, recovered: null, installments: null }) });
    expect(body).not.toContain("Revenue");
    expect(body).not.toContain("Money recovered");
    expect(body).not.toContain("installments");
  });
});
