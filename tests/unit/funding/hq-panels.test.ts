import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FundingNumbers, LenderScorecard, type MoneyFigures, numberCells, StuckFiles, UpkeepList, VaultAlerts, vaultBursts } from "@/components/funding/hq-panels";
import { claimProblems } from "@/lib/funding/claims";
import { FEES_COLLECTED_LABEL, type LenderStat, scorecardRows } from "@/lib/funding/hq";

// The Funding HQ panels (Funding Task 29, carries 3-6): tiles named by their figure, "none yet" for an empty one, the scorecard as a table
// with column headers and no combined score, and nothing that names a tool.
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const empty = { fundedMonthCents: 0, fundedYearCents: 0, completeDocs7d: { complete: 0, total: 0 }, medianDaysToFund: null };
const tiles = { fundedMonthCents: 5_000_000, fundedYearCents: 12_000_000, completeDocs7d: { complete: 3, total: 5 }, medianDaysToFund: 0 };
const money: MoneyFigures = {
  fees_invoiced_cents: 0, fees_collected_cents: 120_050, fees_outstanding_cents: 500_000, commissions_expected_cents: 150_000, commissions_received_cents: 0,
  commissions_late: 0, hasFees: true, hasCommissions: true,
};
const names = (cells: ReturnType<typeof numberCells>) => cells.map((c) => `${c.label}${c.period ? `, ${c.period}` : ""} ${c.value}`);

describe("numberCells", () => {
  it("without the money power: the four file tiles only, empty ones none yet", () => {
    expect(names(numberCells(7, empty, null, true))).toEqual([
      "Funded this month none yet",
      "Funded this year none yet",
      "Complete documents within 7 days, links made this month none yet",
      "Median days from application to funded, this year none yet",
    ]);
    expect(names(numberCells(7, tiles, null, true))).toEqual([
      "Funded this month $50,000",
      "Funded this year $120,000",
      "Complete documents within 7 days, links made this month 3 of 5",
      "Median days from application to funded, this year 0 days",
    ]);
  });

  it("with it: the fee and commission tiles, a true 0 as $0, and none yet with no rows at all", () => {
    expect(names(numberCells(7, tiles, money, true)).slice(4)).toEqual([
      "Fees invoiced, this month $0",
      `${FEES_COLLECTED_LABEL}, this month $1,200.50`,
      "Fees outstanding $5,000",
      "Commissions expected, due this month $1,500",
      "Commissions received, this month $0",
      "Commissions late 0",
    ]);
    const none = numberCells(7, tiles, { ...money, hasFees: false, hasCommissions: false }, true).slice(4);
    expect(none.map((c) => c.value)).toEqual(Array(6).fill("none yet"));
  });

  it("without the lender hub: the fee tiles stay, the three commission tiles go (plans spec §9.4)", () => {
    expect(names(numberCells(7, tiles, money, false)).slice(4)).toEqual([
      "Fees invoiced, this month $0",
      `${FEES_COLLECTED_LABEL}, this month $1,200.50`,
      "Fees outstanding $5,000",
    ]);
    expect(numberCells(7, tiles, null, false)).toEqual(numberCells(7, tiles, null, true));
  });

  it("every tile is one link whose name holds its figure", () => {
    const html = renderToStaticMarkup(createElement(FundingNumbers, { cells: numberCells(7, tiles, money, true) }));
    expect(html.match(/<a /g)).toHaveLength(10);
    expect(html).toContain('aria-label="Funded this month $50,000. Go to the files funded this year"');
    expect(html).toContain('href="/clients/7/funding#funded"');
    expect(claimProblems(textOf(html))).toEqual([]);
  });

  it("a tile whose figure the list under its link does not itemize says so, and the documents tile names the stuck files", () => {
    const [, , docs, , ...fees] = numberCells(7, tiles, money, true);
    expect(docs).toMatchObject({ href: "/clients/7/funding#stuck", action: "Go to the stuck files; that list does not show these links" });
    expect(fees).toHaveLength(6);
    for (const cell of fees) expect(cell, cell.label).toMatchObject({ href: "/clients/7/funding#funded", action: expect.stringContaining("does not itemize this figure") });
    const html = renderToStaticMarkup(createElement(FundingNumbers, { cells: [fees[2]!] }));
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
      rows: scorecardRows([stat({}), stat({ lender_id: 2, name: "Old Lender", status: "offboarded", submitted: 0, approved: 0, offers: 0, funded: 0, open_commissions: 1 })]),
    }),
  );

  it("is a table with a caption, column headers and a row header per lender, inside a card that scrolls", () => {
    expect(html).toContain('<div class="card overflow-x-auto"><table');
    expect(html).toMatch(/<caption[^>]*>Lender scorecard, submissions sent from Jan 1, 2026 to Oct 10, 2026<\/caption>/);
    expect(html.match(/<th scope="col">/g)).toHaveLength(11);
    expect(html.match(/<th scope="row">/g)).toHaveLength(2);
  });

  it("shows components with their counts, an offboarded lender in words, and never a score or the open commissions", () => {
    const text = textOf(html);
    expect(text).toContain("3 of 5 (60%)");
    expect(text).toContain("Offboarded: records kept");
    expect(text).not.toMatch(/\bscore\b|rank|grade|987|654/i);
    expect(claimProblems(text)).toEqual([]);
  });
});

it("stuck files link to their deals with each reason; upkeep and vault alerts say who, when and how many, never what", () => {
  const stuck = renderToStaticMarkup(
    createElement(StuckFiles, { clientId: 7, files: [{ id: 41, name: "Bakery", stage: "Docs Needed", reasons: ["9 days in Docs Needed", "1 lender condition overdue"] }] }),
  );
  expect(stuck).toContain('href="/clients/7/opportunities/41"');
  expect(textOf(stuck)).toContain("9 days in Docs Needed 1 lender condition overdue");
  expect(textOf(renderToStaticMarkup(createElement(StuckFiles, { clientId: 7, files: [] })))).toContain("No file is stuck.");
  expect(textOf(renderToStaticMarkup(createElement(UpkeepList, { alerts: [] })))).toContain("Nothing to follow up on.");
  const vaultHtml = renderToStaticMarkup(
    createElement(VaultAlerts, { clientId: 7, bursts: [{ key: "u1-2026-10-10T19:00:00Z", who: "dave@example.com", hour: "2026-10-10T19:00:00Z", opens: 21 }], timeZone: "America/Chicago" }),
  );
  const vault = textOf(vaultHtml);
  expect(vault).toContain("dave@example.com: 21 opens in the hour from Oct 10, 2026, 2:00 PM CDT");
  // Task 36 (FR58): the alerts open the full access log
  expect(vaultHtml).toMatch(/<a [^>]*href="\/clients\/7\/settings\/vault-log"[^>]*>See the full vault access log<\/a>/);
  expect(vault).toContain("More than 20 vault opens by one team member, or through client links, in one hour");
  expect(claimProblems(vault + stuck)).toEqual([]);
});

it("vault bursts: a link, a member, a former member and an empty email read in words, and each row has its own key", () => {
  const hour = "2026-10-10T19:00:00Z";
  const burst = (user_id: string | null, opens = 21) => ({ user_id, hour, opens });
  const emails = new Map([["u1", "dave@example.com"], ["u3", ""]]);
  const list = vaultBursts([burst(null), burst("u1"), burst("u2"), burst("u3"), burst("u4")], emails);
  expect(list.map((b) => b.who)).toEqual(["Client link", "dave@example.com", "Former team member", "Former team member", "Former team member"]);
  expect(new Set(list.map((b) => b.key)).size).toBe(5); // two former members in one hour do not collide
  expect(list[0]!.key).toBe(`link-${hour}`);
  const html = textOf(renderToStaticMarkup(createElement(VaultAlerts, { clientId: 7, bursts: list, timeZone: "America/Chicago" })));
  expect(html).toContain("Former team member: 21 opens");
  expect(html).not.toMatch(/(^|\s): 21 opens/);
});
