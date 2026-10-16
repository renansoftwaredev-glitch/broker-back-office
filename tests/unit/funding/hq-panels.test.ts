import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FundingNumbers, LenderScorecard, type MoneyFigures, numberCells, vaultBursts } from "@/components/funding/hq-panels";
import { claimProblems } from "@/lib/funding/claims";
import { FEES_COLLECTED_LABEL, fundingNeeds, type LenderStat, scorecardRows } from "@/lib/funding/hq";

// The Funding HQ panels (Funding Task 29, carries 3-6; Task 98-3a): at most four tiles named by their figure, an empty one in a small
// "Nothing yet" line (never a $0 tile), the scorecard as a data list with column headers and no combined score, and nothing that names a tool.
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const empty = { fundedMonthCents: 0, fundedYearCents: 0, completeDocs7d: { complete: 0, total: 0 }, medianDaysToFund: null };
const tiles = { fundedMonthCents: 5_000_000, fundedYearCents: 12_000_000, completeDocs7d: { complete: 3, total: 5 }, medianDaysToFund: 0 };
const money: MoneyFigures = {
  fees_invoiced_cents: 0, fees_collected_cents: 120_050, fees_outstanding_cents: 500_000, commissions_expected_cents: 150_000, commissions_received_cents: 0,
  commissions_late: 0, hasFees: true, hasCommissions: true,
};
const names = (cells: ReturnType<typeof numberCells>) => cells.map((c) => `${c.label}${c.period ? `, ${c.period}` : ""} ${c.value}`);

describe("numberCells", () => {
  it("without the money power: the four file tiles only, in their order; an empty one is marked empty, a median of 0 reads Same day", () => {
    expect(numberCells(7, empty, null, true).map((c) => [c.label, c.empty])).toEqual([
      ["Funded this month", true],
      ["Funded this year", true],
      ["Complete documents within 7 days", true],
      ["Median days from application to funded", true],
    ]);
    expect(names(numberCells(7, tiles, null, true))).toEqual([
      "Funded this month $50,000",
      "Funded this year $120,000",
      "Complete documents within 7 days, links made this month 3 of 5",
      "Median days from application to funded, this year Same day",
    ]);
  });

  it("with it: what is owed first, then the files, then this month's flows; a 0 is empty whether or not rows exist", () => {
    const cells = numberCells(7, tiles, money, true);
    expect(cells.map((c) => c.label)).toEqual([
      "Funded this month", "Funded this year", "Fees outstanding", "Commissions late", "Complete documents within 7 days", "Median days from application to funded",
      FEES_COLLECTED_LABEL, "Fees invoiced", "Commissions expected", "Commissions received",
    ]);
    expect(cells.filter((c) => c.empty).map((c) => c.label)).toEqual(["Commissions late", "Fees invoiced", "Commissions received"]);
    const none = numberCells(7, tiles, { ...money, hasFees: false, hasCommissions: false }, true);
    expect(none.filter((c) => c.empty)).toHaveLength(6);
    expect(cells.find((c) => c.label === "Fees outstanding")!.value).toBe("$5,000");
  });

  it("without the lender hub: the fee tiles stay, the three commission tiles go (plans spec §9.4)", () => {
    expect(numberCells(7, tiles, money, false).map((c) => c.label)).toEqual([
      "Funded this month", "Funded this year", "Fees outstanding", "Complete documents within 7 days", "Median days from application to funded", FEES_COLLECTED_LABEL, "Fees invoiced",
    ]);
    expect(numberCells(7, tiles, null, false)).toEqual(numberCells(7, tiles, null, true));
  });

  it("at most four full-size tiles, each one link named by its figure; the rest on one small line, the empty ones as Nothing yet", () => {
    const html = renderToStaticMarkup(createElement(FundingNumbers, { cells: numberCells(7, tiles, money, true) }));
    expect(html.match(/data-slot="tile"/g)).toHaveLength(4);
    expect(html).toContain('aria-label="Funded this month $50,000. Go to the files funded this year"');
    expect(html).toContain('href="/clients/7/funding#funded"');
    const text = textOf(html).replace(/ \./g, "."); // a tag before the full stop is no space on screen
    expect(text).toContain(`Also: Median days from application to funded, this year: Same day · ${FEES_COLLECTED_LABEL}, this month: $1,200.50 · Commissions expected, due this month: $1,500.`);
    expect(text).toContain("Nothing yet: Commissions late · Fees invoiced, this month · Commissions received, this month.");
    expect(text).not.toMatch(/\$0(?![\d,.])/); // never a $0
    expect(html.match(/<a /g)).toHaveLength(7); // the four tiles and the three figures on the Also line
    expect(claimProblems(text)).toEqual([]);
  });

  it("with every figure empty, no tile at all: one Nothing yet line", () => {
    const html = renderToStaticMarkup(createElement(FundingNumbers, { cells: numberCells(7, empty, null, true) }));
    expect(html).not.toContain('data-slot="tile"');
    expect(textOf(html)).toContain("Nothing yet: Funded this month · Funded this year · Complete documents within 7 days, links made this month · Median days from application to funded, this year.");
  });

  it("a tile whose figure the list under its link does not itemize says so, and the documents tile opens what needs you", () => {
    const cells = numberCells(7, tiles, money, true);
    expect(cells.find((c) => c.label === "Complete documents within 7 days")).toMatchObject({ href: "/clients/7/funding#needs", action: "Go to what needs you; that list does not show these links" });
    const fees = cells.filter((c) => /^(Fees|Commissions)/.test(c.label));
    expect(fees).toHaveLength(6);
    for (const cell of fees) expect(cell, cell.label).toMatchObject({ href: "/clients/7/funding#funded", action: expect.stringContaining("does not itemize this figure") });
    const html = renderToStaticMarkup(createElement(FundingNumbers, { cells: [fees[0]!] }));
    expect(html).toContain('aria-label="Fees outstanding $5,000. Go to the files funded this year; that list does not itemize this figure"');
    expect(claimProblems(textOf(html))).toEqual([]);
  });
});

const stat = (over: Partial<LenderStat>): LenderStat => ({
  lender_id: 1, name: "Example Capital", status: "active", has_active_agreement: true, submitted: 5, approved: 3, offers: 2, funded: 1, withdrawn: 0,
  median_days_to_decision: 2, median_days_to_funding: 6.5, stips_per_deal: 1.4, decline_codes: { credit: 1 }, last_contact_on: null, next_review_on: null,
  volume_minimum_cents: null, funded_30d_cents: 0, open_commissions: 987_654, ...over,
});

describe("LenderScorecard", () => {
  const html = renderToStaticMarkup(
    createElement(LenderScorecard, {
      clientId: 7,
      period: "from Jan 1, 2026 to Oct 10, 2026",
      rows: scorecardRows([
        stat({}),
        stat({ lender_id: 2, name: "Old Lender", status: "offboarded", submitted: 0, approved: 0, offers: 0, funded: 0, open_commissions: 1 }),
        stat({ lender_id: 3, name: "Quiet Lender", submitted: 0, approved: 0, offers: 0, funded: 0, withdrawn: 0, stips_per_deal: null, decline_codes: {} }),
      ]),
    }),
  );

  it("is a data list with a caption, column headers and a row header per lender", () => {
    expect(html).toContain('class="data-table data-list"');
    expect(html).toMatch(/<caption[^>]*>Lender scorecard, submissions sent from Jan 1, 2026 to Oct 10, 2026<\/caption>/);
    expect(html.match(/role="columnheader"/g)).toHaveLength(10);
    expect(html.match(/role="rowheader"/g)).toHaveLength(3);
  });

  it("shows components with their counts, the status words under the name, and never a score or the open commissions", () => {
    const text = textOf(html);
    expect(text).toContain("3 of 5 (60%)");
    expect(text).toContain("Offboarded: records kept");
    expect(text).not.toMatch(/score|rank|grade|987|654/i);
    expect(claimProblems(text)).toEqual([]);
  });

  it("a lender with no submissions in the period says so once, across its row", () => {
    const quiet = html.slice(html.indexOf("Quiet Lender"));
    expect(quiet.match(/colSpan="9"|colspan="9"/g)).toHaveLength(1);
    expect(textOf(quiet).match(/No submissions in this period/g)).toHaveLength(1);
    expect(textOf(quiet)).not.toContain("no submissions");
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
