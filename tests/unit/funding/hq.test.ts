import { expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { FEES_COLLECTED_LABEL, FEES_COLLECTED_MEANING, type FundingFile, fundingNeeds, fundingTiles, type LenderStat, scorecardRows, stuckReasons, upkeepAlerts } from "@/lib/funding/hq";
import { DOCS_COMPLETE_DAYS, OFFER_EXPIRING_DAYS, STUCK_STAGE_DAYS, UPKEEP_CONTACT_DAYS, UPKEEP_DUE_DAYS } from "@/lib/funding/thresholds";

// Task 28 (spec §9.3; FB §7; carries 1-9): stuck files, the Funding HQ tiles, the lender scorecard and upkeep, from the facts the three SQL
// functions return. A Chicago client on Oct 10, 2026 at noon there; times are given in UTC so the client's zone decides the day.

const now = new Date("2026-10-10T17:00:00Z");
const file = (over: Partial<FundingFile> = {}): FundingFile => ({
  client_id: 1,
  opportunity_id: 10,
  name: "Bakery term loan",
  pipeline_key: "business_funding",
  stage_name: "Docs Needed",
  stage_kind: "open",
  created_on: "2026-10-01",
  closed_on: null,
  entered_stage_at: "2026-10-09T15:00:00Z",
  today: "2026-10-10",
  follow_up_due_at: null,
  decided: false,
  link_created_at: null,
  docs_requested: 0,
  docs_received: 0,
  docs_complete_at: null,
  overdue_stips: 0,
  offer_expires_on: null,
  offer_chosen: false,
  funded_cents: null,
  funded_on: null,
  time_zone: "America/Chicago",
  ...over,
});

const stat = (over: Partial<LenderStat> = {}): LenderStat => ({
  lender_id: 1,
  name: "Example Capital (Demo)",
  status: "active",
  has_active_agreement: true,
  submitted: 0,
  approved: 0,
  offers: 0,
  funded: 0,
  withdrawn: 0,
  median_days_to_decision: null,
  median_days_to_funding: null,
  stips_per_deal: null,
  decline_codes: {},
  last_contact_on: "2026-10-01",
  next_review_on: null,
  volume_minimum_cents: null,
  funded_30d_cents: 0,
  open_commissions: 0,
  ...over,
});

test("the thresholds are Task 3's", () => {
  expect([STUCK_STAGE_DAYS, DOCS_COMPLETE_DAYS, OFFER_EXPIRING_DAYS, UPKEEP_CONTACT_DAYS, UPKEEP_DUE_DAYS]).toEqual([7, 7, 2, 30, 30]);
});

test("a deal 8 days in Docs Needed is stuck, 7 is not", () => {
  expect(stuckReasons(file({ entered_stage_at: "2026-10-02T15:00:00Z" }), now)).toEqual([{ reason: "stage", text: "8 days in Docs Needed" }]);
  expect(stuckReasons(file({ entered_stage_at: "2026-10-03T15:00:00Z" }), now)).toEqual([]);
  // 22:00 on Oct 2 in Chicago is Oct 3 in UTC: the client's day counts (carry 2)
  expect(stuckReasons(file({ entered_stage_at: "2026-10-03T03:00:00Z" }), now)).toEqual([{ reason: "stage", text: "8 days in Docs Needed" }]);
  // a closed deal is never stuck
  expect(stuckReasons(file({ entered_stage_at: "2026-09-01T15:00:00Z", stage_kind: "won", stage_name: "Funded" }), now)).toEqual([]);
  expect(stuckReasons(file({ entered_stage_at: "2026-09-01T15:00:00Z", stage_kind: "lost", stage_name: "Changed Mind" }), now)).toEqual([]);
});

test("no lender decision after the follow-up date is stuck", () => {
  const due = "2026-10-09T22:00:00Z"; // 17:00 on Oct 9 in Chicago
  expect(stuckReasons(file({ follow_up_due_at: due }), now)).toEqual([{ reason: "no_decision", text: "No lender decision since Oct 9, 2026" }]);
  expect(stuckReasons(file({ follow_up_due_at: due, decided: true }), now)).toEqual([]);
  expect(stuckReasons(file({ follow_up_due_at: "2026-10-10T22:00:00Z" }), now)).toEqual([]);
  expect(stuckReasons(file({ follow_up_due_at: now.toISOString() }), now)).toEqual([]); // due this instant: not past it yet
  // 03:00 UTC on Oct 10 is Oct 9 in Chicago
  expect(stuckReasons(file({ follow_up_due_at: "2026-10-10T03:00:00Z" }), now)[0]?.text).toBe("No lender decision since Oct 9, 2026");
});

test("an offer expiring in 2 days without a choice is stuck", () => {
  const expiring = [{ reason: "offer_expiring", text: "An offer expires Oct 12, 2026 and the client has not chosen" }];
  expect(stuckReasons(file({ offer_expires_on: "2026-10-12" }), now)).toEqual(expiring);
  expect(stuckReasons(file({ offer_expires_on: "2026-10-10" }), now)[0]?.reason).toBe("offer_expiring"); // expires today
  expect(stuckReasons(file({ offer_expires_on: "2026-10-13" }), now)).toEqual([]);
  expect(stuckReasons(file({ offer_expires_on: "2026-10-12", offer_chosen: true }), now)).toEqual([]);
});

test("documents incomplete more than 7 days after the link, and an overdue condition, make a file stuck", () => {
  const link = { docs_requested: 3, docs_received: 2 };
  expect(stuckReasons(file({ ...link, link_created_at: "2026-10-02T15:00:00Z" }), now)).toEqual([
    { reason: "documents", text: "Documents incomplete 8 days after the link: 2 of 3 received" },
  ]);
  expect(stuckReasons(file({ ...link, link_created_at: "2026-10-03T15:00:00Z" }), now)).toEqual([]);
  // 03:00 UTC on Oct 2 is Oct 1 in Chicago: 9 days, not 8
  expect(stuckReasons(file({ ...link, link_created_at: "2026-10-02T03:00:00Z" }), now)[0]?.text).toBe(
    "Documents incomplete 9 days after the link: 2 of 3 received",
  );
  expect(
    stuckReasons(file({ docs_requested: 3, docs_received: 3, link_created_at: "2026-09-01T15:00:00Z", docs_complete_at: "2026-09-20T15:00:00Z" }), now),
  ).toEqual([]);
  expect(stuckReasons(file({ overdue_stips: 1 }), now)).toEqual([{ reason: "stip", text: "1 lender condition overdue" }]);
  expect(stuckReasons(file({ overdue_stips: 2 }), now)[0]?.text).toBe("2 lender conditions overdue");
  // every reason at once, in a fixed order
  const all = file({
    ...link,
    entered_stage_at: "2026-09-30T15:00:00Z",
    follow_up_due_at: "2026-10-09T22:00:00Z",
    link_created_at: "2026-10-01T15:00:00Z",
    overdue_stips: 1,
    offer_expires_on: "2026-10-11",
  });
  expect(stuckReasons(all, now).map((r) => r.reason)).toEqual(["stage", "no_decision", "documents", "stip", "offer_expiring"]);
});

test("complete documents within 7 days counts a link completed on day 7, not day 8", () => {
  const link = { link_created_at: "2026-10-01T15:00:00Z", docs_requested: 2 };
  const tiles = fundingTiles(
    [
      file({ ...link, docs_received: 2, docs_complete_at: "2026-10-09T03:00:00Z" }), // 22:00 on Oct 8 in Chicago: day 7
      file({ ...link, docs_received: 2, docs_complete_at: "2026-10-09T15:00:00Z" }), // day 8
      file({ ...link, docs_received: 1 }), // incomplete, its window closed on Oct 8
      file({ link_created_at: "2026-09-30T15:00:00Z", docs_requested: 2, docs_received: 2, docs_complete_at: "2026-10-01T15:00:00Z" }), // last month
      // 03:00 UTC on Oct 1 is Sep 30 in Chicago: last month too
      file({ link_created_at: "2026-10-01T03:00:00Z", docs_requested: 2, docs_received: 2, docs_complete_at: "2026-10-02T15:00:00Z" }),
      file(), // no link
    ],
    "2026-10-10",
  );
  expect(tiles.completeDocs7d).toEqual({ complete: 1, total: 3 });
  expect(fundingTiles([], "2026-10-10").completeDocs7d).toEqual({ complete: 0, total: 0 });
});

test("complete documents within 7 days leaves out a link still inside its 7 days, unless its documents are all in", () => {
  const files = [
    file({ link_created_at: "2026-10-03T15:00:00Z", docs_requested: 2, docs_received: 1 }), // day 7 today, incomplete: neither side
    file({ link_created_at: "2026-10-02T15:00:00Z", docs_requested: 2, docs_received: 1 }), // day 8 today, incomplete: counts against
    file({ link_created_at: "2026-10-05T15:00:00Z", docs_requested: 2, docs_received: 2, docs_complete_at: "2026-10-07T15:00:00Z" }), // complete early
  ];
  expect(fundingTiles(files, "2026-10-10").completeDocs7d).toEqual({ complete: 1, total: 2 });
  expect(fundingTiles([files[0]!], "2026-10-10").completeDocs7d).toEqual({ complete: 0, total: 0 });
  expect(fundingTiles([files[0]!], "2026-10-11").completeDocs7d).toEqual({ complete: 0, total: 1 }); // its window closed yesterday
});

test("funded volume this month and year to date, and the median days from application to funded", () => {
  const won = { stage_kind: "won", stage_name: "Funded" } as const;
  const files = [
    file({ ...won, created_on: "2026-09-25", funded_on: "2026-10-05", funded_cents: 5_000_000 }), // 10 days
    file({ ...won, created_on: "2026-09-01", funded_on: "2026-09-15", funded_cents: 2_000_000 }), // 14 days
    file({ ...won, created_on: "2025-12-01", funded_on: "2025-12-20", funded_cents: 1_000_000 }), // last year
    file({ funded_on: "2026-10-06", funded_cents: 9_000_000 }), // reopened: no longer won, not counted
  ];
  expect(fundingTiles(files, "2026-10-10")).toEqual({
    fundedMonthCents: 5_000_000,
    fundedYearCents: 7_000_000,
    completeDocs7d: { complete: 0, total: 0 },
    medianDaysToFund: 12,
  });
  expect(fundingTiles([file()], "2026-10-10").medianDaysToFund).toBeNull();
});

test("the fees collected tile says it books payments by the last payment date (one paid_on per fee, m7)", () => {
  expect(FEES_COLLECTED_LABEL).toBe("Fees collected (by last payment date)");
  // F2-A fix round 1 (EN894, minor 10): its meaning agrees with the label
  expect(FEES_COLLECTED_MEANING).toBe("Our fees and late fees paid, each counted on the day of its last payment.");
});

test("approval rate is approved over submitted, and a lender with no submissions says so", () => {
  const [row] = scorecardRows([stat({ submitted: 5, approved: 3, offers: 2, funded: 1, withdrawn: 1 })]);
  expect(row).toMatchObject({
    name: "Example Capital (Demo)",
    submitted: "5",
    approvalRate: "3 of 5 (60%)",
    offerRate: "2 of 5 (40%)",
    fundedRate: "1 of 5 (20%)",
    withdrawn: "1",
  });
  expect(scorecardRows([stat({ submitted: 3, approved: 2 })])[0]?.approvalRate).toBe("2 of 3 (67%)");
  const [none] = scorecardRows([stat()]);
  expect([none?.approvalRate, none?.offerRate, none?.fundedRate, none?.stipsPerDeal]).toEqual(Array(4).fill("no submissions"));
  // components only: no combined score
  expect(Object.keys(row!).filter((k) => /score|rank|grade/i.test(k))).toEqual([]);
});

test("the scorecard says the medians, conditions and decline reasons in words", () => {
  const [row] = scorecardRows([
    stat({ submitted: 4, median_days_to_decision: 1, median_days_to_funding: 6.5, stips_per_deal: 1.5, decline_codes: { stacking: 1, credit: 2 } }),
  ]);
  expect(row).toMatchObject({
    daysToDecision: "1 day",
    daysToFunding: "6.5 days",
    stipsPerDeal: "1.5",
    declineReasons: "Credit 2, Stacking 1",
    status: "Active",
  });
  const [empty] = scorecardRows([stat({ submitted: 1, decline_codes: { not_a_code: 1 } })]);
  expect(empty).toMatchObject({ daysToDecision: "no decisions yet", daysToFunding: "none funded yet", declineReasons: "Not stated 1" });
  expect(scorecardRows([stat({ submitted: 1 })])[0]?.declineReasons).toBe("none");
  expect(scorecardRows([stat({ has_active_agreement: false })])[0]?.status).toBe("Active — no signed agreement on file yet");
  expect(scorecardRows([stat({ status: "paused" })])[0]?.status).toBe("Paused: left out of matching; open files continue");
});

test("an offboarded lender still appears in money stats while a commission is open", () => {
  const rows = scorecardRows([
    stat({ name: "Open Capital (Demo)", status: "offboarded", open_commissions: 1 }),
    stat({ name: "Closed Capital (Demo)", status: "offboarded" }),
    stat({ name: "Old Capital (Demo)", status: "offboarded", submitted: 2 }), // records in the period are kept
    stat({ name: "Prospect Capital (Demo)", status: "prospect" }),
    stat({ name: "Applying Capital (Demo)", status: "applying" }),
  ]);
  expect(rows.map((r) => [r.name, r.status])).toEqual([
    ["Open Capital (Demo)", "Offboarded: records kept"],
    ["Old Capital (Demo)", "Offboarded: records kept"],
  ]);
});

test("a lender not contacted in 31 days and insurance expiring in 30 days raise upkeep alerts", () => {
  expect(upkeepAlerts([stat({ last_contact_on: "2026-09-09" })], { insurance_expires_on: "2026-11-09" }, "2026-10-10")).toEqual([
    { lender: "Example Capital (Demo)", lenderId: 1, text: "Last contact with Example Capital (Demo) was 31 days ago, on Sep 9, 2026" },
    { lender: null, lenderId: null, text: "Insurance expires Nov 9, 2026" },
  ]);
  expect(upkeepAlerts([stat({ last_contact_on: "2026-09-10" })], { insurance_expires_on: "2026-11-10" }, "2026-10-10")).toEqual([]);
  expect(upkeepAlerts([stat({ last_contact_on: null })], { insurance_expires_on: null }, "2026-10-10")).toEqual([
    { lender: "Example Capital (Demo)", lenderId: 1, text: "No contact with Example Capital (Demo) on record" },
  ]);
});

test("a review date within 30 days, volume below an agreement's minimum and expired insurance raise upkeep alerts; other lenders do not", () => {
  const today = "2026-10-10";
  expect(upkeepAlerts([stat({ next_review_on: "2026-11-09" })], { insurance_expires_on: null }, today)).toEqual([
    { lender: "Example Capital (Demo)", lenderId: 1, text: "Review of Example Capital (Demo) is due Nov 9, 2026" },
  ]);
  expect(upkeepAlerts([stat({ next_review_on: "2026-10-01" })], { insurance_expires_on: null }, today)[0]?.text).toBe(
    "Review of Example Capital (Demo) was due Oct 1, 2026",
  );
  expect(upkeepAlerts([stat({ next_review_on: "2026-11-10" })], { insurance_expires_on: null }, today)).toEqual([]);
  expect(upkeepAlerts([stat({ volume_minimum_cents: 10_000_000, funded_30d_cents: 4_000_000 })], { insurance_expires_on: null }, today)).toEqual([
    { lender: "Example Capital (Demo)", lenderId: 1, text: "$40,000 funded with Example Capital (Demo) in the last 30 days, below the agreement's volume minimum of $100,000" },
  ]);
  expect(upkeepAlerts([stat({ volume_minimum_cents: 10_000_000, funded_30d_cents: 10_000_000 })], { insurance_expires_on: null }, today)).toEqual([]);
  // insurance is in date only while it expires after today (Task 19 M8)
  expect(upkeepAlerts([], { insurance_expires_on: "2026-10-10" }, today)).toEqual([{ lender: null, lenderId: null, text: "Insurance expired Oct 10, 2026" }]);
  // upkeep is for active lenders: a prospect, a paused or an offboarded one raises nothing
  const quiet = { last_contact_on: null, next_review_on: "2026-10-01", volume_minimum_cents: 1, funded_30d_cents: 0 };
  expect(
    upkeepAlerts(
      (["prospect", "applying", "paused", "offboarded"] as const).map((status) => stat({ ...quiet, status })),
      { insurance_expires_on: null },
      today,
    ),
  ).toEqual([]);
});

test("every stuck, upkeep and scorecard text passes the claims check and shows no code", () => {
  const texts = [
    FEES_COLLECTED_LABEL,
    ...stuckReasons(
      file({
        entered_stage_at: "2026-09-30T15:00:00Z",
        follow_up_due_at: "2026-10-09T22:00:00Z",
        link_created_at: "2026-10-01T15:00:00Z",
        docs_requested: 3,
        docs_received: 1,
        overdue_stips: 2,
        offer_expires_on: "2026-10-11",
      }),
      now,
    ).map((r) => r.text),
    ...upkeepAlerts(
      [
        stat({ last_contact_on: "2026-08-01", next_review_on: "2026-10-01", volume_minimum_cents: 10_000_000 }),
        stat({ last_contact_on: null, next_review_on: "2026-10-20" }),
      ],
      { insurance_expires_on: "2026-10-01" },
      "2026-10-10",
    ).map((a) => a.text),
    upkeepAlerts([], { insurance_expires_on: "2026-10-20" }, "2026-10-10")[0]!.text,
    ...scorecardRows([
      stat({ submitted: 2, approved: 1, median_days_to_decision: 2, median_days_to_funding: 8, stips_per_deal: 1, decline_codes: { credit: 1, cash_flow: 1, time_in_business: 1, industry: 1, state: 1, stacking: 1, incomplete: 1, other: 1 } }),
      stat({ status: "offboarded", open_commissions: 1 }),
      stat({ status: "paused", has_active_agreement: false }),
      stat({ has_active_agreement: false }),
    ]).flatMap((r) => Object.values(r).filter((v): v is string => typeof v === "string")),
  ];
  expect(texts.length).toBeGreaterThan(20);
  for (const text of texts) {
    expect(claimProblems(text), text).toEqual([]);
    expect(text, text).not.toMatch(/_|\bnull\b|undefined|NaN/);
  }
});

// Task 98-3a: Funding HQ's "Needs you" lines (besides the state deadlines, which carry their own buttons): a vault alert first, then each
// stuck file with all its reasons, then upkeep; each line has one button to the place that fixes it, and says who, when and how many for a
// vault alert, never what was opened.
test("fundingNeeds: vault alerts, stuck files and upkeep as one line each, with one action to the place that fixes it", () => {
  const lines = fundingNeeds(7, {
    stuck: [{ id: 41, name: "Bakery", stage: "Docs Needed", reasons: ["9 days in Docs Needed", "1 lender condition overdue"] }],
    upkeep: [
      { lender: "Sample Funding (Demo)", lenderId: 12, text: "No contact with Sample Funding (Demo) on record" },
      { lender: null, lenderId: null, text: "Insurance expires Nov 9, 2026" },
    ],
    bursts: [{ key: "u1-2026-10-10T19:00:00Z", who: "dave@example.com", hour: "2026-10-10T19:00:00Z", opens: 21 }],
    timeZone: "America/Chicago",
  });
  expect(lines.map((l) => [l.kind, l.tone, l.who, l.title, l.sentence, l.action?.label, l.action?.href])).toEqual([
    ["vault_alert", "danger", "Vault alert", "dave@example.com", "21 vault opens in the hour from Oct 10, 2026, 2:00 PM CDT. More than 20 in one hour is flagged.", "Open the vault log", "/clients/7/settings/vault-log"],
    ["funding_stuck", "warning", "Docs Needed", "Bakery", "9 days in Docs Needed. 1 lender condition overdue.", "Open the file", "/clients/7/opportunities/41"],
    ["upkeep", "info", "Upkeep", "Sample Funding (Demo)", "No contact with Sample Funding (Demo) on record.", "Open the lender", "/clients/7/funding/lenders/12"],
    ["upkeep", "info", "Upkeep", "Broker profile", "Insurance expires Nov 9, 2026.", "Open the broker profile", "/clients/7/funding/profile"],
  ]);
  expect(new Set(lines.map((l) => l.key)).size).toBe(4);
  for (const line of lines) expect(claimProblems(`${line.title} ${line.sentence} ${line.action?.label}`), line.key).toEqual([]);
  expect(fundingNeeds(7, { stuck: [], upkeep: [], bursts: [], timeZone: "UTC" })).toEqual([]);
});
