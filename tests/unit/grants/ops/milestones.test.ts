import { describe, expect, it } from "vitest";
import { MILESTONE_WORDS, milestonePlan } from "@/lib/grants/ops/milestones";
import { effectiveDeadline } from "@/lib/grants/status";
import { zonedParts } from "@/lib/grants/time";

// The three deadlines below are the ones supabase/tests/grants_p5_milestones.test.sql plans with private.grant_milestone_dates, so the
// TS plan and the SQL plan are checked on the same dates (Review Focus 1).
const NY = "America/New_York";
const base = { closeDate: null, closeTz: NY, basis: "stated" as const, rolling: false, now: new Date("2027-02-01T12:00:00Z") };
const plan = (over: Partial<Parameters<typeof milestonePlan>[0]>) => {
  const result = milestonePlan({ closeAt: null, ...base, ...over });
  if ("error" in result) throw new Error(result.error);
  return result;
};

describe("milestonePlan", () => {
  it("plans 14, 7, 4 and 2 days before a stated deadline, each at the deadline's wall time in its zone", () => {
    const result = plan({ closeAt: "2027-03-15T21:00:00Z", closeDate: "2027-03-15" });
    expect(result.map((m) => [m.kind, m.offsetDays])).toEqual([["client_documents", 14], ["internal", 7], ["client_approval", 4], ["submit_by", 2]]);
    expect(result.map((m) => zonedParts(m.dueAt, NY))).toEqual([
      { date: "2027-03-01", time: "17:00" }, { date: "2027-03-08", time: "17:00" }, { date: "2027-03-11", time: "17:00" }, { date: "2027-03-13", time: "17:00" },
    ]);
    // the deadline (03-15) is after the 2027-03-14 change (21:00 UTC); every milestone is before it, so 17:00 is 22:00 UTC
    expect(result.map((m) => m.dueAt)).toEqual(["2027-03-01T22:00:00.000Z", "2027-03-08T22:00:00.000Z", "2027-03-11T22:00:00.000Z", "2027-03-13T22:00:00.000Z"]);
  });

  it("keeps the wall time across a clock change, so the instant is an hour off a naive subtraction", () => {
    const closeAt = "2027-03-23T21:00:00Z"; // 17:00 New York, after the 2027-03-14 change
    const docs = plan({ closeAt, closeDate: "2027-03-23" })[0]!;
    expect(docs).toMatchObject({ kind: "client_documents", offsetDays: 14, dueAt: "2027-03-09T22:00:00.000Z" });
    expect(zonedParts(docs.dueAt, NY)).toEqual({ date: "2027-03-09", time: "17:00" });
    const naive = Date.parse(closeAt) - 14 * 86_400_000;
    expect(Date.parse(docs.dueAt) - naive).toBe(3_600_000);
  });

  it("keeps the seconds of a deadline such as 11:59:59 PM", () => {
    const result = plan({ closeAt: "2027-03-16T03:59:59Z", closeDate: "2027-03-15" }); // 23:59:59 New York
    expect(result.at(-1)!.dueAt).toBe("2027-03-14T04:59:59.000Z"); // 03-13 23:59:59 New York
  });

  it("plans at 09:00 in the grant's zone when the deadline time is unknown", () => {
    const result = plan({ closeDate: "2027-03-15", basis: "unknown" });
    expect(result).toHaveLength(4);
    expect(result.map((m) => zonedParts(m.dueAt, NY).time)).toEqual(["09:00", "09:00", "09:00", "09:00"]);
    expect(result.map((m) => m.dueAt)).toEqual(["2027-03-01T14:00:00.000Z", "2027-03-08T14:00:00.000Z", "2027-03-11T14:00:00.000Z", "2027-03-13T14:00:00.000Z"]);
  });

  it("plans nothing for a rolling grant or one with no date (GR502)", () => {
    expect(milestonePlan({ ...base, closeAt: null, basis: "unknown", rolling: true })).toEqual({ error: "GR502" });
    expect(milestonePlan({ ...base, closeAt: null })).toEqual({ error: "GR502" });
    expect(milestonePlan({ ...base, closeAt: null, basis: "unknown" })).toEqual({ error: "GR502" });
  });

  // Fix round 1 (ruling T2-b): the funder's deadline is effectiveDeadline's, the agency's approved review first (the TS twin of
  // private.grant_ops_deadline); rolling only explains a missing date, as in deadlineWords, so a reviewed deadline on a rolling record plans.
  it("plans from the reviewed deadline effectiveDeadline gives, over the record's unknown time, rolling or not", () => {
    const record = { close_date: "2027-03-15", close_at: null, close_tz: null, close_time_basis: "unknown" as const, rolling: true };
    const e = effectiveDeadline({ ...record, reviewed_deadline: { at: "2027-03-15T22:00:00Z", tz: "America/Chicago" } })!; // 17:00 Central
    const result = plan({ closeAt: e.at.toISOString(), closeDate: record.close_date, closeTz: e.tz ?? record.close_tz ?? NY, basis: e.basis, rolling: record.rolling });
    // the same four instants supabase/tests/grants_p5_milestones.test.sql gets for this review: 17:00 Central, CST before the 03-14 change
    expect(result.map((m) => m.dueAt)).toEqual(["2027-03-01T23:00:00.000Z", "2027-03-08T23:00:00.000Z", "2027-03-11T23:00:00.000Z", "2027-03-13T23:00:00.000Z"]);
  });

  it("leaves out every date already past", () => {
    const at = (now: string) => plan({ closeAt: "2027-03-15T21:00:00Z", closeDate: "2027-03-15", now: new Date(now) }).map((m) => m.kind);
    // the brief's 2027-03-10: client approval (03-11) is still ahead, so two remain
    expect(at("2027-03-10T12:00:00Z")).toEqual(["client_approval", "submit_by"]);
    expect(at("2027-03-12T12:00:00Z")).toEqual(["submit_by"]);
    expect(at("2027-03-13T22:00:00Z")).toEqual([]); // a date at exactly now is past
  });
});

describe("MILESTONE_WORDS", () => {
  it("names every kind in the words of the task title (spec §5.2)", () => {
    expect(MILESTONE_WORDS).toEqual({
      client_documents: "client documents due",
      internal: "internal review done",
      client_approval: "client approval received",
      submit_by: "submit by",
      follow_up: "funder follow-up",
      report_due: "award report due",
    });
  });
});
