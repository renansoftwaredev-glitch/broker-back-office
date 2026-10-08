import { describe, expect, it } from "vitest";
import { clientFlags, FLAG_LABELS, type FlagInput, NO_LEADS_DAYS } from "@/lib/hq/flags";

const TODAY = "2026-10-08";
const base: FlagInput = {
  client_since: "2026-01-01",
  last_lead_on: TODAY,
  oldest_overdue_on: null,
  last_sync_status: "done",
  billing_status: null,
  term_ends_on: null,
  started_on: null,
  went_live_on: null,
};

describe("clientFlags", () => {
  it("a healthy client has no flags", () => expect(clientFlags(base, TODAY)).toEqual([]));

  it("no new leads: 14 days without a lead flags, 13 does not, none ever flags", () => {
    expect(clientFlags({ ...base, last_lead_on: "2026-09-24" }, TODAY)).toEqual(["no_leads"]);
    expect(clientFlags({ ...base, last_lead_on: "2026-09-25" }, TODAY)).toEqual([]);
    expect(clientFlags({ ...base, last_lead_on: null }, TODAY)).toEqual(["no_leads"]);
  });

  it("no new leads waits until the client has been live 30 days", () => {
    expect(clientFlags({ ...base, last_lead_on: null, client_since: "2026-09-09" }, TODAY)).toEqual([]);
    expect(clientFlags({ ...base, last_lead_on: null, client_since: "2026-09-08" }, TODAY)).toEqual(["no_leads"]);
  });

  it("with a billing record, live means went_live_on", () => {
    const billed = { ...base, billing_status: "active" as const, last_lead_on: null, client_since: "2025-01-01" };
    expect(clientFlags({ ...billed, went_live_on: null }, TODAY)).toEqual([]);
    expect(clientFlags({ ...billed, went_live_on: "2026-09-09" }, TODAY)).toEqual([]);
    expect(clientFlags({ ...billed, went_live_on: "2026-09-08" }, TODAY)).toEqual(["no_leads"]);
  });

  it("the no-leads window fits inside the lead history that agency_hq_summary reads (about 60 days)", () => {
    expect(NO_LEADS_DAYS).toBeLessThanOrEqual(60);
  });

  it("overdue work: more than 3 days, not 3", () => {
    expect(clientFlags({ ...base, oldest_overdue_on: "2026-10-05" }, TODAY)).toEqual([]);
    expect(clientFlags({ ...base, oldest_overdue_on: "2026-10-04" }, TODAY)).toEqual(["overdue_work"]);
  });

  it("sync failed only when the newest job failed", () => {
    expect(clientFlags({ ...base, last_sync_status: "failed" }, TODAY)).toEqual(["sync_failed"]);
    for (const s of ["cancelled", "running", "queued", null]) expect(clientFlags({ ...base, last_sync_status: s }, TODAY)).toEqual([]);
  });

  it("payment problem on past_due only", () => {
    const live = { ...base, went_live_on: "2026-01-01" };
    expect(clientFlags({ ...live, billing_status: "past_due" }, TODAY)).toEqual(["payment_problem"]);
    for (const s of ["active", "paused", "canceled"] as const) expect(clientFlags({ ...live, billing_status: s }, TODAY)).toEqual([]);
  });

  it("renewal due: term ends today through 30 days out, never for canceled", () => {
    const billed = { ...base, billing_status: "active" as const, went_live_on: "2026-01-01" };
    expect(clientFlags({ ...billed, term_ends_on: "2026-10-07" }, TODAY)).toEqual([]);
    expect(clientFlags({ ...billed, term_ends_on: "2026-10-08" }, TODAY)).toEqual(["renewal_due"]);
    expect(clientFlags({ ...billed, term_ends_on: "2026-11-07" }, TODAY)).toEqual(["renewal_due"]);
    expect(clientFlags({ ...billed, term_ends_on: "2026-11-08" }, TODAY)).toEqual([]);
    expect(clientFlags({ ...billed, billing_status: "canceled", term_ends_on: "2026-10-20" }, TODAY)).toEqual([]);
    expect(clientFlags({ ...billed, billing_status: "paused", term_ends_on: "2026-10-20" }, TODAY)).toEqual(["renewal_due"]);
  });

  it("onboarding slow: on the 10th business day after the start, not the 9th", () => {
    const onboarding = { ...base, billing_status: "active" as const, started_on: "2026-10-05", went_live_on: null };
    expect(clientFlags(onboarding, "2026-10-16")).toEqual([]);
    expect(clientFlags(onboarding, "2026-10-19")).toEqual(["onboarding_slow"]);
    expect(clientFlags({ ...onboarding, went_live_on: "2026-10-12" }, "2026-10-30")).toEqual([]);
  });

  it("onboarding slow skips weekends, ignores canceled clients and a start date still ahead", () => {
    const onboarding = { ...base, billing_status: "active" as const, started_on: "2026-10-03", went_live_on: null }; // a Saturday
    expect(clientFlags(onboarding, "2026-10-16")).toEqual(["onboarding_slow"]); // Mon the 5th is the first business day after it
    expect(clientFlags(onboarding, "2026-10-15")).toEqual([]);
    expect(clientFlags({ ...onboarding, billing_status: "canceled" }, "2026-10-30")).toEqual([]);
    expect(clientFlags({ ...onboarding, started_on: "2026-12-01" }, "2026-10-30")).toEqual([]);
  });

  it("billing flags never fire without a billing record", () =>
    expect(clientFlags({ ...base, billing_status: null, term_ends_on: "2026-10-10", started_on: "2026-01-01" }, TODAY)).toEqual([]));

  it("several flags come in the fixed order", () =>
    expect(clientFlags({ ...base, last_sync_status: "failed", oldest_overdue_on: "2026-09-01", last_lead_on: null }, TODAY)).toEqual([
      "no_leads",
      "overdue_work",
      "sync_failed",
    ]));
});

describe("FLAG_LABELS", () => {
  it("names each flag in words, in output order", () =>
    expect(Object.values(FLAG_LABELS)).toEqual(["No new leads", "Overdue work", "Sync failed", "Payment problem", "Renewal due", "Onboarding slow"]));
});
