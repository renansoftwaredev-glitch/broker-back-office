import { describe, expect, it, vi } from "vitest";
import type { BillingStatus } from "@/lib/hq/flags";
import type { FundingFile } from "@/lib/funding/hq";
import { billableClientIds, filterHq, type HqRow, parseShow, summarizeHq, toHqRows, withFundingStuck } from "@/lib/hq/summary";

let nextId = 1;
const row = (over: Partial<HqRow> = {}): HqRow => ({
  client_id: nextId++,
  name: "Client",
  pack_key: null,
  pack_version: null,
  timezone: "America/Chicago",
  today: "2026-10-08",
  client_since: "2026-01-01",
  leads_7d: 0,
  leads_week: 0,
  last_lead_on: "2026-10-08",
  open_value_cents: 0,
  won_month_cents: 0,
  collected_month_cents: 0,
  overdue_tasks: 0,
  oldest_overdue_on: null,
  last_sync_status: "done",
  funding_stuck: 0,
  workflow_problems: 0,
  billing_status: null,
  monthly_fee_cents: null,
  term_ends_on: null,
  started_on: null,
  went_live_on: null,
  ...over,
});
const failing = { last_sync_status: "failed" };
const overdue = { oldest_overdue_on: "2026-09-01" };
const billed = (billing_status: BillingStatus, monthly_fee_cents: number | null, over: Partial<HqRow> = {}) =>
  row({ billing_status, monthly_fee_cents, went_live_on: "2026-01-01", ...over });
const names = (rows: { name: string }[]) => rows.map((r) => r.name);

describe("summarizeHq", () => {
  it("rows sort by number of flags, then by name", () => {
    const { clients } = summarizeHq(
      [row({ name: "Cy" }), row({ name: "Bea", ...failing }), row({ name: "Al", ...failing }), row({ name: "Zed (2 flags)", ...failing, ...overdue })],
      true,
    );
    expect(names(clients)).toEqual(["Zed (2 flags)", "Al", "Bea", "Cy"]);
    expect(clients[0]!.flags).toEqual(["overdue_work", "sync_failed"]);
  });

  it("ties on flags and name fall back to client id; names compare as English text, not by code unit", () => {
    expect(summarizeHq([row({ client_id: 9, name: "Same" }), row({ client_id: 4, name: "Same" })], true).clients.map((c) => c.client_id)).toEqual([4, 9]);
    expect(names(summarizeHq([row({ name: "B" }), row({ name: "a" })], true).clients)).toEqual(["a", "B"]);
  });

  it("each client's flags are judged against its own local date", () => {
    // 2026-10-05 is 3 days before the Chicago date and 4 before the Tokyo one.
    const stale = { oldest_overdue_on: "2026-10-05" };
    const { clients } = summarizeHq([row({ name: "Chicago", today: "2026-10-08", ...stale }), row({ name: "Tokyo", today: "2026-10-09", ...stale })], true);
    expect(clients.find((c) => c.name === "Chicago")!.flags).toEqual([]);
    expect(clients.find((c) => c.name === "Tokyo")!.flags).toEqual(["overdue_work"]);
  });

  it("one row with an unreadable date gets no flags and is logged by name only; the other rows still flag, sort and total", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const bad = row({ name: "Bad dates", last_lead_on: "10000-01-01", oldest_overdue_on: "-000100-01-01", ...failing });
      const { clients, tiles } = summarizeHq([bad, row({ name: "Fine", ...failing })], true);
      expect(clients.find((c) => c.name === "Bad dates")!.flags).toEqual([]);
      expect(clients.find((c) => c.name === "Fine")!.flags).toEqual(["sync_failed"]);
      expect(tiles.attention).toBe(1);
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/10000|Bad dates/); // the error name, never the value or the client
      expect(log.mock.calls[0]![1]).toEqual({ code: "RangeError" });
    } finally {
      log.mockRestore();
    }
  });

  it("MRR sums active and past_due fees only; a client with no billing row adds nothing", () => {
    const rows = [billed("active", 49_700), billed("past_due", 30_000), billed("paused", 9_900), billed("canceled", 5_000), row({ monthly_fee_cents: null })];
    expect(summarizeHq(rows, true).tiles.mrrCents).toBe(79_700);
  });

  it("an active client with no fee value adds nothing and never makes NaN", () => {
    expect(summarizeHq([billed("active", null), billed("active", 100)], true).tiles.mrrCents).toBe(100);
  });

  it("renewals counts clients with the renewal flag; attention counts clients with any flag", () => {
    const rows = [billed("active", 100, { term_ends_on: "2026-10-20" }), billed("past_due", 100), row(failing), row()];
    expect(summarizeHq(rows, true).tiles).toMatchObject({ renewals: 1, attention: 3 });
  });

  it("staff tiles have no money: mrrCents and renewals are null", () => {
    const { tiles } = summarizeHq([row(failing), row()], false);
    expect(tiles).toMatchObject({ mrrCents: null, renewals: null, attention: 1 });
  });

  it("an empty agency is all zeros", () =>
    expect(summarizeHq([], true).tiles).toEqual({ mrrCents: 0, renewals: 0, attention: 0, wonCents: 0, collectedCents: 0, newLeads: 0 }));

  it("won and new leads sum across clients", () => {
    const { tiles } = summarizeHq([row({ won_month_cents: 250, leads_week: 1 }), row({ won_month_cents: 70, leads_week: 2 })], true);
    expect(tiles).toMatchObject({ wonCents: 320, newLeads: 3 });
  });

  // Task 24: the clients' collections, for everyone; a client whose payments the viewer may not read (null, EN10) adds nothing
  it("collected sums the clients the viewer may read, staff included", () => {
    const rows = [row({ collected_month_cents: 50_000 }), row({ collected_month_cents: null }), row({ collected_month_cents: 1_250 })];
    expect(summarizeHq(rows, false).tiles.collectedCents).toBe(51_250);
    expect(summarizeHq(rows, true).tiles.collectedCents).toBe(51_250);
  });
});

describe("filterHq", () => {
  const { clients } = summarizeHq(
    [
      billed("active", 100, { name: "Renewing", term_ends_on: "2026-10-20" }),
      billed("past_due", 100, { name: "Late" }),
      billed("paused", 100, { name: "Paused" }),
      row({ name: "Failing", ...failing }),
      row({ name: "Plain" }),
    ],
    true,
  );

  it("attention keeps flagged clients, renewals the ones with a renewal flag, billed the active and past_due ones", () => {
    expect(names(filterHq(clients, "attention", true)).sort()).toEqual(["Failing", "Late", "Renewing"]);
    expect(names(filterHq(clients, "renewals", true))).toEqual(["Renewing"]);
    expect(names(filterHq(clients, "billed", true)).sort()).toEqual(["Late", "Renewing"]);
  });

  it("no filter keeps everything, in order", () => expect(filterHq(clients, null, true)).toEqual(clients));

  it("staff get rows with every billing column null: money filters show all, attention keeps the non-billing flags", () => {
    // What agency_hq_summary returns to staff: billing_status, monthly_fee_cents, term_ends_on, started_on and went_live_on are all null.
    const staff = summarizeHq(
      [
        row({ name: "Failing", ...failing }),
        row({ name: "Overdue", ...overdue }),
        row({ name: "Quiet", last_lead_on: null }), // client_since 2026-01-01, so no_leads
        row({ name: "Plain" }),
        row({ name: "Fresh", last_lead_on: null, client_since: "2026-10-01" }), // too new for no_leads
      ],
      false,
    ).clients;
    expect(staff.every((c) => c.billing_status === null && c.monthly_fee_cents === null)).toBe(true);
    expect(names(filterHq(staff, "attention", false)).sort()).toEqual(["Failing", "Overdue", "Quiet"]);
    expect(filterHq(staff, "renewals", false)).toEqual(staff);
    expect(filterHq(staff, "billed", false)).toEqual(staff);
    expect(filterHq(staff, null, false)).toEqual(staff);
  });
});

describe("parseShow", () => {
  it("accepts only the three words", () => {
    expect(parseShow("attention")).toBe("attention");
    expect(parseShow("renewals")).toBe("renewals");
    expect(parseShow("billed")).toBe("billed");
    expect(parseShow("x")).toBeNull();
    expect(parseShow("")).toBeNull();
    expect(parseShow(undefined)).toBeNull();
  });

  it("reads the first value when the parameter repeats", () => {
    expect(parseShow(["billed", "x"])).toBe("billed");
    expect(parseShow(["x", "billed"])).toBeNull();
    expect(parseShow([])).toBeNull();
  });
});

describe("toHqRows", () => {
  it("starts every row with no stuck funding files (loadHq counts them from funding_files)", () => {
    expect(toHqRows([row({ funding_stuck: 4 })])[0]!.funding_stuck).toBe(0);
  });

  it("keeps the database's count of workflow problems, which flags the client", () => {
    const [hq] = toHqRows([{ ...row(), workflow_problems: 2 }]);
    expect(hq!.workflow_problems).toBe(2);
    expect(summarizeHq([hq!], false).clients[0]!.flags).toEqual(["workflow_failing"]);
  });

  it("keeps a known billing status, and reads an unknown one or none as no billing record", () => {
    const raw = (billing_status: string | null) => ({ ...row(), billing_status });
    expect(toHqRows([raw("past_due"), raw("active"), raw("frozen"), raw("")]).map((r) => r.billing_status)).toEqual(["past_due", "active", null, null]);
    expect(toHqRows([raw(null)])[0]!.billing_status).toBeNull();
  });
});

describe("withFundingStuck", () => {
  // A Business funding file in Docs Needed since `entered` (Chicago, today 2026-10-08): 9 days there is stuck (more than 7), 3 is not.
  const file = (client_id: number, over: Partial<FundingFile> = {}): FundingFile => ({
    client_id, opportunity_id: nextId++, name: "File", pipeline_key: "business_funding", stage_name: "Docs Needed", stage_kind: "open", created_on: "2026-09-01",
    closed_on: null, entered_stage_at: "2026-09-29T15:00:00Z", today: "2026-10-08", follow_up_due_at: null, decided: false, link_created_at: null,
    docs_requested: 0, docs_received: 0, docs_complete_at: null, overdue_stips: 0, offer_expires_on: null, offer_chosen: false, funded_cents: null,
    funded_on: null, time_zone: "America/Chicago", ...over,
  });
  const now = new Date("2026-10-08T17:00:00Z");

  it("counts each client's stuck files; a client with none, or with only closed or fresh files, gets 0", () => {
    const [a, b, c] = [row({ name: "A" }), row({ name: "B" }), row({ name: "C" })];
    const files = [
      file(a.client_id),
      file(a.client_id, { overdue_stips: 1, entered_stage_at: "2026-10-05T15:00:00Z" }),
      file(a.client_id, { entered_stage_at: "2026-10-05T15:00:00Z" }), // 3 days: not stuck
      file(b.client_id, { stage_kind: "won", stage_name: "Funded" }), // closed: never stuck
    ];
    expect(withFundingStuck([a, b, c], files, now).map((r) => [r.name, r.funding_stuck])).toEqual([["A", 2], ["B", 0], ["C", 0]]);
    expect(summarizeHq(withFundingStuck([a], files, now), false).clients[0]!.flags).toEqual(["funding_stuck"]);
  });

  it("a file whose dates cannot be read is not counted and is logged by error name only; the others still count", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const a = row({ name: "A" });
      const out = withFundingStuck([a], [file(a.client_id, { time_zone: "Nowhere/Secret" }), file(a.client_id)], now);
      expect(out[0]!.funding_stuck).toBe(1);
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/Nowhere|Secret|File/);
      expect(log.mock.calls[0]![1]).toEqual({ code: "RangeError" });
    } finally {
      log.mockRestore();
    }
  });
});

describe("billableClientIds", () => {
  // The viewer manages billing in agency 1 and is staff in agency 2.
  const clients = [{ id: 10, agency_id: 1 }, { id: 11, agency_id: 1 }, { id: 20, agency_id: 2 }];
  it("holds the clients of the agencies where the viewer may manage billing, and no others", () => {
    expect([...billableClientIds(clients, (agencyId) => agencyId === 1)].sort()).toEqual([10, 11]);
    expect(billableClientIds(clients, () => false).size).toBe(0);
  });
  it("leaves out a client the list does not hold", () => {
    expect(billableClientIds([], () => true).has(30)).toBe(false);
  });
});
