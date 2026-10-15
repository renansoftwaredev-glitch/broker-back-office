import { expect, test } from "vitest";
import type { FundingFile } from "@/lib/funding/hq";
import { needsYou, stuckFiles } from "@/lib/hq/attention";
import type { FlagKey } from "@/lib/hq/flags";
import type { HqListClient } from "@/lib/hq/summary";

const client = (id: number, name: string, flags: FlagKey[], over: Partial<HqListClient> = {}): HqListClient => ({
  client_id: id,
  name,
  pack_key: null,
  pack_version: null,
  timezone: "UTC",
  today: "2026-10-15",
  client_since: "2026-01-01",
  leads_7d: 0,
  leads_week: 0,
  last_lead_on: null,
  open_value_cents: 0,
  won_month_cents: 0,
  collected_month_cents: 0,
  overdue_tasks: 0,
  oldest_overdue_on: null,
  last_sync_status: null,
  funding_stuck: 0,
  workflow_problems: 0,
  billing_status: null,
  monthly_fee_cents: null,
  term_ends_on: null,
  started_on: null,
  went_live_on: null,
  flags,
  pack: null,
  billable: true,
  ...over,
});

test("Needs you: one line per flag and deadline, most urgent first, each with the place to fix it", () => {
  const items = needsYou(
    [
      client(1, "Summit", ["renewal_due"], { billing_status: "active", monthly_fee_cents: 99_700, term_ends_on: "2026-11-03" }),
      client(2, "Clearflow", ["overdue_work", "workflow_failing", "payment_problem"], {
        billing_status: "past_due", monthly_fee_cents: 49_700, workflow_problems: 1, overdue_tasks: 4, oldest_overdue_on: "2026-10-09",
      }),
      client(3, "Funding", ["funding_stuck"], { funding_stuck: 1 }),
    ],
    [{ clientId: 3, clientName: "Funding", text: "Texas: register your business with the state by Dec 31, 2026", pastDue: false, appliesTo: null }],
    [{ clientId: 3, dealId: 77, name: "Inventory loan", why: "8 days in Docs Needed" }],
  );
  expect(items.map((i) => [i.who, i.title, i.sentence, i.action.label, i.action.href])).toEqual([
    ["Clearflow", "Payment past due", "Their $497.00 monthly fee is past due.", "Open billing", "/clients/2/settings/billing"],
    ["Clearflow", "A workflow is failing", "1 problem in its workflows. The workflow list says what and where to fix it.", "Open workflows", "/clients/2/workflows"],
    ["Funding", "Texas: register your business with the state by Dec 31, 2026", "Funding HQ has the official source and marks it done.", "Open deadlines", "/clients/3/funding#deadlines"],
    ["Funding", "1 funding file stuck", "Inventory loan: 8 days in Docs Needed.", "Open the file", "/clients/3/opportunities/77"],
    ["Clearflow", "4 overdue tasks", "The oldest was due Oct 9, 2026.", "Open client", "/clients/2"],
    ["Summit", "Renewal due Nov 3, 2026", "$997.00 a month. The term ends in 19 days.", "Open billing", "/clients/1/settings/billing"],
  ]);
  expect(items.map((i) => i.tone)).toEqual(["danger", "danger", "warning", "warning", "warning", "info"]);
});

test("a past-due deadline goes before the ones still to come, and several stuck files open Funding HQ", () => {
  const items = needsYou(
    [client(3, "Funding", ["funding_stuck"], { funding_stuck: 2 })],
    [
      { clientId: 3, clientName: "Funding", text: "Utah: register by Jan 1, 2027", pastDue: false, appliesTo: "For brokers." },
      { clientId: 3, clientName: "Funding", text: "Texas: register by Oct 1, 2026", pastDue: true, appliesTo: null },
    ],
    [
      { clientId: 3, dealId: 1, name: "A", why: "9 days in Review" },
      { clientId: 3, dealId: 2, name: "B", why: "No lender decision since Oct 1, 2026" },
    ],
  );
  // one line for the client's deadlines, the past-due one named first
  expect(items.map((i) => i.title)).toEqual(["Past due. Texas: register by Oct 1, 2026", "2 funding files stuck"]);
  expect(items[0]!.sentence).toBe("Also due: Utah: register by Jan 1, 2027.");
  expect(items[1]!.sentence).toBe("A: 9 days in Review. And 1 more.");
  expect(items[1]!.action).toEqual({ label: "Open Funding HQ", href: "/clients/3/funding" });
});

test("stuckFiles keeps each stuck open file with its first reason and skips a file whose dates cannot be read", () => {
  const file = (over: Partial<FundingFile>): FundingFile => ({
    client_id: 3, opportunity_id: 1, name: "Loan", pipeline_key: "business_funding", stage_name: "Docs Needed", stage_kind: "open", created_on: "2026-09-01",
    closed_on: null, entered_stage_at: "2026-10-01T12:00:00Z", today: "2026-10-15", follow_up_due_at: null, decided: true, link_created_at: null, docs_requested: 0,
    docs_received: 0, docs_complete_at: null, overdue_stips: 0, offer_expires_on: null, offer_chosen: false, funded_cents: null, funded_on: null, time_zone: "UTC", ...over,
  });
  const now = new Date("2026-10-15T15:00:00Z");
  expect(stuckFiles([file({}), file({ opportunity_id: 2, entered_stage_at: "2026-10-14T12:00:00Z" }), file({ opportunity_id: 3, time_zone: "Not/AZone" })], now)).toEqual([
    { clientId: 3, dealId: 1, name: "Loan", why: "14 days in Docs Needed" },
  ]);
});
