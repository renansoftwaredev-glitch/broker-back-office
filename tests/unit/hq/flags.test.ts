import { describe, expect, it } from "vitest";
import { BILLING_STATUSES, clientFlags, FLAG_LABELS, type FlagInput, isBillingStatus, NO_LEADS_DAYS } from "@/lib/hq/flags";

const TODAY = "2026-10-08";
const base: FlagInput = {
  client_since: "2026-01-01",
  last_lead_on: TODAY,
  oldest_overdue_on: null,
  last_sync_status: "done",
  funding_stuck: 0,
  workflow_problems: 0,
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

  it("with a billing record, live means went_live_on; a start date with no go-live means not live yet", () => {
    const billed = { ...base, billing_status: "active" as const, last_lead_on: null, client_since: "2025-01-01" };
    expect(clientFlags({ ...billed, started_on: "2026-10-07", went_live_on: null }, TODAY)).toEqual([]);
    expect(clientFlags({ ...billed, went_live_on: "2026-09-09" }, TODAY)).toEqual([]);
    expect(clientFlags({ ...billed, went_live_on: "2026-09-08" }, TODAY)).toEqual(["no_leads"]);
  });

  it("a billing record with a status and a fee only (both dates empty) is live since client_since, so no new leads can fire", () => {
    const billed = { ...base, billing_status: "active" as const, last_lead_on: null, started_on: null, went_live_on: null };
    expect(clientFlags({ ...billed, client_since: "2026-09-08" }, TODAY)).toEqual(["no_leads"]);
    expect(clientFlags({ ...billed, client_since: "2026-09-09" }, TODAY)).toEqual([]);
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

  it("funding files stuck fires when any file is stuck, after sync failed in the fixed order", () => {
    expect(clientFlags({ ...base, funding_stuck: 1 }, TODAY)).toEqual(["funding_stuck"]);
    expect(clientFlags({ ...base, funding_stuck: 0 }, TODAY)).toEqual([]);
    const live = { ...base, went_live_on: "2026-01-01", billing_status: "past_due" as const };
    expect(clientFlags({ ...live, last_sync_status: "failed", funding_stuck: 3 }, TODAY)).toEqual(["sync_failed", "funding_stuck", "payment_problem"]);
  });

  it("workflow failing fires at one problem, not at zero, and sits after sync failed", () => {
    expect(clientFlags({ ...base, workflow_problems: 0 }, TODAY)).toEqual([]);
    expect(clientFlags({ ...base, workflow_problems: 1, last_sync_status: "failed" }, TODAY)).toEqual(["sync_failed", "workflow_failing"]);
  });

  it("workflow failing sits after funding files stuck and before payment problem", () => {
    const live = { ...base, went_live_on: "2026-01-01", billing_status: "past_due" as const };
    expect(clientFlags({ ...live, funding_stuck: 1, workflow_problems: 5 }, TODAY)).toEqual(["funding_stuck", "workflow_failing", "payment_problem"]);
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

  it("onboarding slow skips weekends, and ignores a start date still ahead", () => {
    const onboarding = { ...base, billing_status: "active" as const, started_on: "2026-10-03", went_live_on: null }; // a Saturday
    expect(clientFlags(onboarding, "2026-10-16")).toEqual(["onboarding_slow"]); // Mon the 5th is the first business day after it
    expect(clientFlags(onboarding, "2026-10-15")).toEqual([]);
    expect(clientFlags({ ...onboarding, started_on: "2026-12-01" }, "2026-10-30")).toEqual([]);
  });

  it("onboarding slow holds on a weekend today once 10 business days have passed, and not before", () => {
    const onboarding = { ...base, billing_status: "active" as const, started_on: "2026-10-02", went_live_on: null }; // a Friday
    expect(clientFlags(onboarding, "2026-10-17")).toEqual(["onboarding_slow"]); // Saturday: Oct 5 to 16 holds 10 business days
    expect(clientFlags(onboarding, "2026-10-18")).toEqual(["onboarding_slow"]); // Sunday
    expect(clientFlags({ ...onboarding, started_on: "2026-10-05" }, "2026-10-17")).toEqual([]); // Saturday, only 9 so far
  });

  it("onboarding slow applies to every open billing status and never to canceled", () => {
    const onboarding = { ...base, started_on: "2026-10-05", went_live_on: null };
    const today = "2026-10-19";
    expect(clientFlags({ ...onboarding, billing_status: "active" }, today)).toEqual(["onboarding_slow"]);
    expect(clientFlags({ ...onboarding, billing_status: "paused" }, today)).toEqual(["onboarding_slow"]);
    expect(clientFlags({ ...onboarding, billing_status: "past_due" }, today)).toEqual(["payment_problem", "onboarding_slow"]);
    expect(clientFlags({ ...onboarding, billing_status: "canceled" }, today)).toEqual([]);
  });

  it("a canceled client has no flags at all, whatever else is wrong", () => {
    const canceled = { ...base, billing_status: "canceled" as const, went_live_on: "2026-01-01" };
    expect(clientFlags({ ...canceled, last_lead_on: null, oldest_overdue_on: "2026-10-03" }, TODAY)).toEqual([]);
    expect(clientFlags({ ...canceled, last_sync_status: "failed", term_ends_on: "2026-10-20", funding_stuck: 2 }, TODAY)).toEqual([]);
  });

  it("billing flags never fire without a billing record", () =>
    expect(clientFlags({ ...base, billing_status: null, term_ends_on: "2026-10-10", started_on: "2026-01-01" }, TODAY)).toEqual([]));

  it("several flags come in the fixed order, FLAG_LABELS order", () => {
    // no_leads needs a go-live date and onboarding_slow needs none, so no client has all eight at once; two clients between them have all eight.
    const trouble = {
      ...base, billing_status: "past_due" as const, last_lead_on: null, oldest_overdue_on: "2026-09-01", last_sync_status: "failed", funding_stuck: 2, workflow_problems: 1,
      term_ends_on: "2026-10-20",
    };
    const live = clientFlags({ ...trouble, started_on: "2026-07-01", went_live_on: "2026-08-01" }, TODAY);
    const onboarding = clientFlags({ ...trouble, started_on: "2026-09-01", went_live_on: null }, TODAY);
    expect(live).toEqual(["no_leads", "overdue_work", "sync_failed", "funding_stuck", "workflow_failing", "payment_problem", "renewal_due"]);
    expect(onboarding).toEqual(["overdue_work", "sync_failed", "funding_stuck", "workflow_failing", "payment_problem", "renewal_due", "onboarding_slow"]);
    expect([...new Set([...live, ...onboarding])]).toEqual(Object.keys(FLAG_LABELS));
  });
});

describe("FLAG_LABELS", () => {
  it("names each flag in words, in output order", () =>
    expect(Object.values(FLAG_LABELS)).toEqual(["No new leads", "Overdue work", "Sync failed", "Funding files stuck", "Workflow failing", "Payment problem", "Renewal due", "Onboarding slow"]));
});

it("isBillingStatus accepts the four statuses and nothing else", () => {
  for (const status of BILLING_STATUSES) expect(isBillingStatus(status)).toBe(true);
  for (const other of ["", "Active", "unpaid", "past due", "constructor"]) expect(isBillingStatus(other)).toBe(false);
});
