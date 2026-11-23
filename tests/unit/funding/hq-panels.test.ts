import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FundedFiles, FundingNumbers, type MoneyFigures, numberCells, vaultBursts } from "@/components/funding/hq-panels";
import { claimProblems } from "@/lib/funding/claims";
import { FEES_COLLECTED_LABEL, FEES_COLLECTED_MEANING, fundingNeeds } from "@/lib/funding/hq";

// The Funding HQ panels (Funding Task 29, carries 3-6; Task 98-3a): at most four tiles named by their figure, an empty one in a small
// "Nothing yet" line (never a $0 tile), and nothing that names a tool. (F1-9: the lender scorecard is the route's, src/components/funding/hq/.)
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const empty = { fundedMonthCents: 0, fundedYearCents: 0, completeDocs7d: { complete: 0, total: 0 }, medianDaysToFund: null };
const tiles = { fundedMonthCents: 5_000_000, fundedYearCents: 12_000_000, completeDocs7d: { complete: 3, total: 5 }, medianDaysToFund: 0 };
const money: MoneyFigures = {
  fees_invoiced_cents: 0, fees_collected_cents: 120_050, fees_outstanding_cents: 500_000, commissions_expected_cents: 150_000, commissions_received_cents: 0,
  commissions_late: 0, hasFees: true, hasCommissions: true,
};
const names = (cells: ReturnType<typeof numberCells>) => cells.map((c) => `${c.label}${c.period ? `, ${c.period}` : ""} ${c.value}`);
// the files funded this month and this year (fix round 1 M4: what a member without the money grant reads in place of the dollars)
const counts = { month: 2, year: 5 };
const none = { month: 0, year: 0 };

describe("numberCells", () => {
  it("without the money power: the four file tiles only, in their order, funded as files, never dollars (EN719 M4); an empty one is marked empty, a median of 0 reads Same day", () => {
    expect(numberCells(7, empty, null, true, none).map((c) => [c.label, c.empty])).toEqual([
      ["Funded this month", true],
      ["Funded this year", true],
      ["Complete documents within 7 days", true],
      ["Median days from application to funded", true],
    ]);
    expect(names(numberCells(7, tiles, null, true, counts))).toEqual([
      "Funded this month 2 files",
      "Funded this year 5 files",
      "Complete documents within 7 days, links made this month 3 of 5",
      "Median days from application to funded, this year Same day",
    ]);
  });

  it("with it: what is owed first, then the files, then this month's flows; a 0 is empty whether or not rows exist", () => {
    const cells = numberCells(7, tiles, money, true, counts);
    expect(cells.slice(0, 2).map((c) => c.value)).toEqual(["$50,000", "$120,000"]); // a money holder reads the funded dollars
    expect(cells.map((c) => c.label)).toEqual([
      "Funded this month", "Funded this year", "Fees outstanding", "Commissions late", "Complete documents within 7 days", "Median days from application to funded",
      FEES_COLLECTED_LABEL, "Fees invoiced", "Commissions expected", "Commissions received",
    ]);
    expect(cells.filter((c) => c.empty).map((c) => c.label)).toEqual(["Commissions late", "Fees invoiced", "Commissions received"]);
    const noRows = numberCells(7, tiles, { ...money, hasFees: false, hasCommissions: false }, true, counts);
    expect(noRows.filter((c) => c.empty)).toHaveLength(6);
    expect(cells.find((c) => c.label === "Fees outstanding")!.value).toBe("$5,000");
  });

  it("without the lender hub: the fee tiles stay, the three commission tiles go (plans spec §9.4)", () => {
    expect(numberCells(7, tiles, money, false, counts).map((c) => c.label)).toEqual([
      "Funded this month", "Funded this year", "Fees outstanding", "Complete documents within 7 days", "Median days from application to funded", FEES_COLLECTED_LABEL, "Fees invoiced",
    ]);
    expect(numberCells(7, tiles, null, false, counts)).toEqual(numberCells(7, tiles, null, true, counts));
  });

  it("at most four full-size tiles, each one link named by its figure; the rest on one small line, the empty ones as Nothing yet", () => {
    const html = renderToStaticMarkup(createElement(FundingNumbers, { cells: numberCells(7, tiles, money, true, counts) }));
    expect(html.match(/data-slot="tile"/g)).toHaveLength(4);
    expect(html).toContain('aria-label="Funded this month $50,000. Go to the files funded this year"');
    expect(html).toContain('href="/clients/7/funding#funded"');
    const text = textOf(html).replace(/ \./g, "."); // a tag before the full stop is no space on screen
    expect(text).toContain(`Also: Median days from application to funded, this year: Same day · ${FEES_COLLECTED_LABEL}, this month: $1,200.50 · Commissions expected, due this month: $1,500.`);
    expect(text).toContain("Nothing yet: Commissions late · Fees invoiced, this month · Commissions received, this month.");
    expect(text).toContain(`${FEES_COLLECTED_LABEL}: ${FEES_COLLECTED_MEANING}`); // F2-A: late fees paid count too
    expect(text).not.toMatch(/\$0(?![\d,.])/); // never a $0
    expect(html.match(/<a /g)).toHaveLength(7); // the four tiles and the three figures on the Also line
    expect(claimProblems(text)).toEqual([]);
  });

  it("with every figure empty, no tile at all: one Nothing yet line", () => {
    const html = renderToStaticMarkup(createElement(FundingNumbers, { cells: numberCells(7, empty, null, true, none) }));
    expect(html).not.toContain('data-slot="tile"');
    expect(textOf(html)).toContain("Nothing yet: Funded this month · Funded this year · Complete documents within 7 days, links made this month · Median days from application to funded, this year.");
  });

  it("a tile whose figure the list under its link does not itemize says so, and the documents tile opens what needs you", () => {
    const cells = numberCells(7, tiles, money, true, counts);
    expect(cells.find((c) => c.label === "Complete documents within 7 days")).toMatchObject({ href: "/clients/7/funding#needs", action: "Go to what needs you; that list does not show these links" });
    const fees = cells.filter((c) => /^(Fees|Commissions)/.test(c.label));
    expect(fees).toHaveLength(6);
    for (const cell of fees) expect(cell, cell.label).toMatchObject({ href: "/clients/7/funding#funded", action: expect.stringContaining("does not itemize this figure") });
    const html = renderToStaticMarkup(createElement(FundingNumbers, { cells: [fees[0]!] }));
    expect(html).toContain('aria-label="Fees outstanding $5,000. Go to the files funded this year; that list does not itemize this figure"');
    expect(claimProblems(textOf(html))).toEqual([]);
  });
});

// Fix round 1 (EN719) M4: funded dollars are money; on the page without the lender hub, this year's funded files show them to holders only
describe("FundedFiles", () => {
  const files = [{ id: 3, name: "Bakery file", cents: 4_000_000, fundedOn: "Nov 2, 2026", days: 12 }];
  it("a money holder reads each file's funded amount", () => {
    const text = textOf(renderToStaticMarkup(createElement(FundedFiles, { clientId: 7, files, money: true })));
    expect(text).toContain("$40,000");
    expect(text).toContain("Funded");
  });
  it("everyone else: the files, when and how long, with no amount column (absent, not blank)", () => {
    const html = renderToStaticMarkup(createElement(FundedFiles, { clientId: 7, files, money: false }));
    expect(textOf(html)).toContain("Bakery file");
    expect(textOf(html)).toContain("Nov 2, 2026");
    expect(html).not.toContain("$");
    expect(html).not.toMatch(/>Funded</);
  });
});

it("vault bursts: a link, a member, a former member and an empty email read in words, and each row has its own key", () => {
  const hour = "2026-10-10T19:00:00Z";
  const burst = (user_id: string | null, opens = 21) => ({ user_id, hour, opens });
  const emails = new Map([["u1", "dave@example.com"], ["u3", ""]]);
  const list = vaultBursts([burst(null), burst("u1"), burst("u2"), burst("u3"), burst("u4")], emails);
  expect(list.map((b) => b.who)).toEqual(["Client link", "dave@example.com", "Former team member", "Former team member", "Former team member"]);
  expect(new Set(list.map((b) => b.key)).size).toBe(5); // two former members in one hour do not collide
  expect(list[0]!.key).toBe(`link-${hour}`);
  const lines = fundingNeeds(7, { stuck: [], upkeep: [], bursts: list, timeZone: "America/Chicago" });
  expect(lines.map((l) => l.title)).toEqual(["Client link", "dave@example.com", "Former team member", "Former team member", "Former team member"]);
  expect(new Set(lines.map((l) => l.key)).size).toBe(5);
});
