// Funding HQ's reads (Task F1-2c, funding spec §17.2): hq.ts calls funding_hq_route, funding_hq_money and funding_scorecard with the
// caller's client, and says the "needs you" items in words. No registrations item and no state words (Renan, 2026-11-07).
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Database } from "@/lib/database.types";
import { claimProblems } from "@/lib/funding/claims";
import { FOOTER_MISSING } from "@/lib/funding/footer";
import { fundingBoardHref, type HqRoute, hqMoney, hqNeeds, hqRoute, hqScorecard, type StuckReason } from "@/lib/funding/hq";

// A client whose rpc answers `data` (or `error`) and records each call.
function fakeDb(data: unknown, error: { code: string; message: string } | null = null) {
  const calls: [string, unknown][] = [];
  const db = { rpc: async (name: string, args: unknown) => (calls.push([name, args]), { data: error ? null : data, error }) };
  return { db: db as unknown as SupabaseClient<Database>, calls };
}

const empty: HqRoute = {
  today: "2026-11-08",
  money: true,
  open: { files: 0, asked_cents: 0 },
  phases: [],
  funded_month: { files: 0, cents: 0 },
  stuck: { files: 0, oldest: null },
  late_commissions: { files: 0, newest: null },
  needs: { new_applications: 0, message_fallbacks: 0, broker_address_missing: false, renewals: [], renewals_older: 0 },
};
const busy: HqRoute = {
  ...empty,
  stuck: { files: 2, oldest: { opportunity_id: 11, name: "Bakery file", stage: "Docs Needed", phase: "documents", days: 9, reasons: ["stage"] } },
  late_commissions: {
    files: 2,
    newest: { opportunity_id: 12, name: "Plumbing file", lender: "Lakeshore Capital", cents: 240000, due_on: "2026-10-27", late_on: "2026-11-03" },
  },
  needs: {
    new_applications: 3,
    message_fallbacks: 2,
    broker_address_missing: true,
    renewals: [
      { opportunity_id: 13, name: "Cafe file", check_on: "2026-11-03", lender: "Harbor Capital", paid_bp: 6100, paid_pct: 61, basis: "confirmed", confirmed_on: "2026-11-02" },
      { opportunity_id: 14, name: "Salon file", check_on: "2026-11-08", lender: null, paid_bp: null, paid_pct: null, basis: null, confirmed_on: null },
      { opportunity_id: 15, name: "Garage file", check_on: "2026-11-20", lender: "Bayview Funding", paid_bp: 3407, paid_pct: 34, basis: "estimate", confirmed_on: null },
    ],
    renewals_older: 0,
  },
};

afterEach(() => vi.restoreAllMocks());

describe("the reads", () => {
  test("the route: the client, and an owner only when one is chosen", async () => {
    const { db, calls } = fakeDb(busy);
    expect(await hqRoute(db, 7)).toBe(busy);
    await hqRoute(db, 7, "u-1");
    expect(calls).toEqual([
      ["funding_hq_route", { p_client_id: 7 }],
      ["funding_hq_route", { p_client_id: 7, p_owner: "u-1" }],
    ]);
  });

  test("the money and the scorecard: the client and the period", async () => {
    const money = { months: [], to_invoice: { files: 0, cents: 0 } };
    const card = { lenders: [] };
    const a = fakeDb(money);
    const b = fakeDb(card);
    expect(await hqMoney(a.db, 7, "2026-10-01", "2026-11-08")).toBe(money);
    expect(await hqScorecard(b.db, 7, "2026-01-01", "2026-11-08")).toBe(card);
    expect([...a.calls, ...b.calls]).toEqual([
      ["funding_hq_money", { p_client_id: 7, p_from: "2026-10-01", p_to: "2026-11-08" }],
      ["funding_scorecard", { p_client_id: 7, p_from: "2026-01-01", p_to: "2026-11-08" }],
    ]);
  });

  test("a failed read is an error, and only its code is logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = fakeDb(null, { code: "CR007", message: "row values could be here" });
    await expect(hqMoney(db, 7, "2026-10-01", "2026-11-08")).rejects.toThrow("Could not load Funding HQ's money.");
    await expect(hqRoute(db, 7)).rejects.toThrow("Could not load Funding HQ's route.");
    await expect(hqScorecard(db, 7, "2026-10-01", "2026-11-08")).rejects.toThrow("Could not load the lender scorecard.");
    expect(log.mock.calls.map((c) => c[1])).toEqual([{ code: "CR007" }, { code: "CR007" }, { code: "CR007" }]);
  });
});

describe("needs you", () => {
  // Task QF-2 (QA-1 F2): the board the route's stops open: the Business funding pipeline at a phase; with no such pipeline, the first one
  test("the route's board link", () => {
    expect(fundingBoardHref(7, 12, "apply")).toBe("/clients/7/pipelines?pipeline=12&phase=apply");
    expect(fundingBoardHref(7, null, "documents")).toBe("/clients/7/pipelines?phase=documents");
  });

  test("every item, in order, one action each", () => {
    expect(hqNeeds(7, busy, 12)).toEqual([
      {
        key: "stuck-11",
        kind: "funding_stuck",
        tone: "warning",
        who: "Docs Needed",
        title: "Bakery file",
        sentence: "9 days in Docs Needed. 1 more file is stuck.",
        action: { label: "Open the file", href: "/clients/7/opportunities/11" },
      },
      {
        key: "late-12",
        kind: "payment_problem",
        tone: "danger",
        who: "Lakeshore Capital",
        title: "Plumbing file",
        sentence: "$2,400 commission, late since Nov 4, 2026. 1 more is late.",
        action: { label: "Record the payout", href: "/clients/7/opportunities/12" },
      },
      {
        key: "renewal-13",
        kind: "renewal_due",
        tone: "info",
        who: "Harbor Capital",
        title: "Cafe file",
        sentence: "Renewal check was due Nov 3, 2026.",
        action: { label: "Open the file", href: "/clients/7/opportunities/13" },
      },
      {
        key: "renewal-14",
        kind: "renewal_due",
        tone: "info",
        who: "Renewal check",
        title: "Salon file",
        sentence: "Renewal check due Nov 8, 2026.",
        action: { label: "Open the file", href: "/clients/7/opportunities/14" },
      },
      {
        key: "renewal-15",
        kind: "renewal_due",
        tone: "info",
        who: "Bayview Funding",
        title: "Garage file",
        sentence: "Renewal check due Nov 20, 2026.",
        action: { label: "Open the file", href: "/clients/7/opportunities/15" },
      },
      {
        key: "new-applications",
        kind: "overdue_work",
        tone: "info",
        who: "Online application",
        title: "3 new applications",
        sentence: "3 files from the online application wait in New Application.",
        action: { label: "Open the deals", href: "/clients/7/pipelines?pipeline=12&phase=apply" }, // Task QF-2 (QA-1 F2): as the route's Apply stop
      },
      {
        key: "message-fallbacks",
        kind: "overdue_work",
        tone: "warning",
        who: "Client messages",
        title: "Messages that fell back to a task",
        sentence: "2 client messages could not be sent and wait as tasks.",
        action: { label: "Open the tasks", href: "/tasks?client=7" },
      },
      {
        key: "broker-address",
        kind: "upkeep",
        tone: "warning",
        who: "Broker profile",
        title: "No business address",
        sentence: FOOTER_MISSING,
        action: { label: "Open the broker profile", href: "/clients/7/funding/profile" },
      },
    ]);
  });

  test("one of each says it once", () => {
    const one: HqRoute = {
      ...busy,
      stuck: { files: 1, oldest: busy.stuck.oldest },
      late_commissions: { files: 1, newest: busy.late_commissions!.newest },
      needs: { new_applications: 1, message_fallbacks: 1, broker_address_missing: false, renewals: [], renewals_older: 0 },
    };
    expect(hqNeeds(7, one).map((n) => n.sentence)).toEqual([
      "9 days in Docs Needed.",
      "$2,400 commission, late since Nov 4, 2026.",
      "1 file from the online application waits in New Application.",
      "1 client message could not be sent and waits as a task.",
    ]);
  });

  test("without the money grant there is no late commission to show, and nothing waiting is nothing", () => {
    const noMoney: HqRoute = { ...busy, money: false, funded_month: { files: 0 } };
    delete noMoney.late_commissions;
    expect(hqNeeds(7, noMoney).map((n) => n.kind)).not.toContain("payment_problem");
    expect(hqNeeds(7, empty)).toEqual([]);
  });

  test("the stuck card says each reason the oldest stuck file has, in stuckReasons' order (INV §2.6)", () => {
    const oldest = { ...busy.stuck.oldest!, stage: "Submitted", phase: "lenders" as const, days: 2 };
    const card = (reasons: StuckReason[], files = 1) => hqNeeds(7, { ...empty, stuck: { files, oldest: { ...oldest, reasons } } })[0]!.sentence;
    expect(card(["no_decision"])).toBe("No lender decision after the follow-up time.");
    expect(card(["documents"])).toBe("Documents incomplete more than 7 days after the link.");
    expect(card(["stip"])).toBe("A lender condition is overdue.");
    expect(card(["offer_expiring"])).toBe("An offer expires within 2 days and the client has not chosen.");
    expect(card(["stage", "no_decision", "documents", "stip", "offer_expiring"], 4)).toBe(
      "2 days in Submitted. No lender decision after the follow-up time. Documents incomplete more than 7 days after the link. A lender condition is overdue. An offer expires within 2 days and the client has not chosen. 3 more files are stuck.",
    );
  });

  test("every new fixed word of the stuck and renewal cards passes the claims check (spec §21, re-review R-M1)", () => {
    const oldest = { ...busy.stuck.oldest!, stage: "Submitted", phase: "lenders" as const, days: 9 };
    const all: StuckReason[] = ["stage", "no_decision", "documents", "stip", "offer_expiring"];
    const r = (id: number, check_on: string) => ({ opportunity_id: id, name: `File ${id}`, check_on, lender: null, paid_bp: null, paid_pct: null, basis: null, confirmed_on: null });
    const cards = [
      ...[...all.map((reason) => [reason]), all].flatMap((reasons) =>
        [1, 2, 4].flatMap((files) => hqNeeds(7, { ...empty, stuck: { files, oldest: { ...oldest, reasons } } })),
      ),
      ...hqNeeds(7, { ...empty, needs: { ...empty.needs, renewals: [r(1, "2026-11-01"), r(2, "2026-11-30")], renewals_older: 1 } }),
      ...hqNeeds(7, { ...empty, needs: { ...empty.needs, renewals: [], renewals_older: 1 } }),
    ];
    expect(cards).toHaveLength(20);
    for (const n of cards) {
      expect([n.who, n.title, n.sentence, n.action.label].flatMap((words) => claimProblems(words ?? "")), `${n.key}: ${n.sentence}`).toEqual([]);
    }
  });

  test("renewals: one card each up to 3, else one summary card that counts the older checks too (review M1)", () => {
    const r = (id: number, check_on: string) => ({ opportunity_id: id, name: `File ${id}`, check_on, lender: null, paid_bp: null, paid_pct: null, basis: null, confirmed_on: null });
    const withRenewals = (renewals: HqRoute["needs"]["renewals"], renewals_older: number) => hqNeeds(7, { ...empty, needs: { ...empty.needs, renewals, renewals_older } });
    expect(withRenewals([r(1, "2026-11-01"), r(2, "2026-11-08"), r(3, "2026-11-30")], 0).map((n) => n.key)).toEqual(["renewal-1", "renewal-2", "renewal-3"]);
    const summary = {
      key: "renewals",
      kind: "renewal_due",
      tone: "info",
      who: "Renewal checks",
      title: "4 renewal checks",
      sentence: "1 past due and 3 due within 30 days.",
      action: { label: "See the renewals", href: "/clients/7/funding#renewals" },
    };
    expect(withRenewals([r(1, "2026-11-01"), r(2, "2026-11-08"), r(3, "2026-11-30"), r(4, "2026-12-01")], 0)).toEqual([summary]);
    expect(withRenewals([r(5, "2026-11-20")], 2)).toEqual([{ ...summary, title: "3 renewal checks", sentence: "2 past due and 1 due within 30 days." }]);
    expect(withRenewals([], 5)).toEqual([{ ...summary, title: "5 renewal checks", sentence: "5 past due." }]);
    expect(withRenewals([r(1, "2026-11-08"), r(2, "2026-11-09"), r(3, "2026-11-10"), r(4, "2026-11-11")], 0)[0]!.sentence).toBe("4 due within 30 days.");
    for (const n of withRenewals([r(1, "2026-11-01"), r(2, "2026-11-30"), r(3, "2026-12-01"), r(4, "2026-12-02")], 1)) {
      expect([...claimProblems(n.title), ...claimProblems(n.sentence)], n.key).toEqual([]);
    }
  });

  test("no registrations or state item, and every word passes the claims check", () => {
    const items = hqNeeds(7, busy);
    for (const n of items) {
      expect(`${n.key} ${n.who} ${n.title} ${n.sentence} ${n.action.label}`).not.toMatch(/registration|\bstates?\b|deadline/i);
      expect([...claimProblems(n.title), ...claimProblems(n.sentence)], n.key).toEqual([]);
    }
  });
});
