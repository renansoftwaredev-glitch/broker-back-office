// Task R6a-7 (Screen decisions 4, 5, 13; EN428 C3; EN434 M1): the prospecting screens' actions check their input first, act through the
// member's own session (the definers check them again), and answer in words. Approve all shown approves only the emails the page opened;
// Start moves a draft through Review to Running and kicks the run's first find call; a refused start says what is missing; Erase can remove
// the CRM records the lead made; Do not contact blocks the address, the website's domain and the number.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ admin: true }) }));
vi.mock("@/lib/sync/scoped-db", () => ({ scopedDb: (admin: unknown, clientId: number) => ({ admin, clientId }) }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));
const later = vi.hoisted(() => ({ jobs: [] as (() => Promise<void>)[] }));
vi.mock("next/server", () => ({ after: (job: () => Promise<void>) => void later.jobs.push(job) }));
const find = vi.hoisted(() => ({ findRun: vi.fn() }));
vi.mock("@/lib/outreach/find-run", () => find);
const preview = vi.hoisted(() => ({ previewRun: vi.fn() }));
vi.mock("@/lib/outreach/preview", () => preview);

import { CODE_MESSAGES } from "@/lib/actions/common";
import { eraseLead } from "@/lib/actions/outreach";
import { approveFirstEmails, doNotCall, doNotContact, moveProspectingRun, previewRunAction, startRun } from "@/lib/actions/prospecting";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  refresh.mockClear();
  later.jobs.length = 0;
  find.findRun.mockReset().mockResolvedValue({ pulled: 0, finished: 0, didntMakeIt: {}, gate: "ok" });
  preview.previewRun.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

test("Approve all shown approves exactly the opened emails, each through outreach_draft_approve", async () => {
  expect(await approveFirstEmails({ clientId: 7, checkIds: [31, 32, 33] })).toEqual({ ok: true, data: { approved: 3, refused: [] } });
  expect(fake.all("rpc.outreach_draft_approve").map((c) => c.payload)).toEqual([31, 32, 33].map((id) => ({ p_client_id: 7, p_check_id: id })));
  expect(refresh).toHaveBeenCalledOnce();
});

test("an email refused on the way says why in words, and the others are still approved", async () => {
  fake.failOnce("rpc.outreach_draft_approve", failure("OB024"));
  expect(await approveFirstEmails({ clientId: 7, checkIds: [31, 32] })).toEqual({ ok: true, data: { approved: 1, refused: [{ checkId: 31, error: CODE_MESSAGES.OB024 }] } });
});

test("Approve all shown takes 1 to 20 emails, never more than the page shows", async () => {
  expect(await approveFirstEmails({ clientId: 7, checkIds: [] })).toMatchObject({ ok: false });
  expect(await approveFirstEmails({ clientId: 7, checkIds: Array.from({ length: 21 }, (_, i) => i + 1) })).toMatchObject({ ok: false });
  expect(fake.all("rpc.outreach_draft_approve")).toEqual([]);
});

test("Start moves a draft through Review to Running and kicks the run's first find call", async () => {
  fake.ok("outbound_runs.select", { status: "draft" });
  expect(await startRun({ clientId: 7, runId: 4 })).toEqual({ ok: true, data: { problems: [] } });
  expect(fake.all("rpc.outbound_run_move").map((c) => (c.payload as { p_to: string }).p_to)).toEqual(["review", "running"]);
  expect(later.jobs).toHaveLength(1);
  await later.jobs[0]!();
  expect(find.findRun.mock.calls[0]!.slice(0, 2)).toEqual([{ admin: { admin: true }, clientId: 7 }, 4]); // scopedDb for the run's own client
});

test("a refused start says what is missing in words, and kicks nothing", async () => {
  fake.ok("outbound_runs.select", { status: "review" });
  fake.fail("rpc.outbound_run_move", failure("OB004"));
  fake.ok("rpc.outbound_run_start_problems", ["postal_address", "sequence"]);
  const result = await startRun({ clientId: 7, runId: 4 });
  expect(result).toEqual({ ok: true, data: { problems: ["A postal address for the email footer. Add it in Settings, Sending.",
    "An email sequence that starts by hand, published, with the first email as its first step."] } });
  expect(later.jobs).toEqual([]);
});

test("Resume kicks the run's next find call; Pause does not", async () => {
  expect(await moveProspectingRun({ clientId: 7, runId: 4, to: "paused" })).toEqual({ ok: true, data: null });
  expect(later.jobs).toEqual([]);
  expect(await moveProspectingRun({ clientId: 7, runId: 4, to: "running" })).toEqual({ ok: true, data: null });
  expect(later.jobs).toHaveLength(1);
  fake.fail("rpc.outbound_run_move", failure("OB002"));
  expect(await moveProspectingRun({ clientId: 7, runId: 4, to: "running" })).toEqual({ ok: false, error: CODE_MESSAGES.OB002 });
});

test("the preview runs only on a run the member reaches", async () => {
  preview.previewRun.mockResolvedValue({ candidates: 0, finish: [], flagged: 0, didnt: {}, unchecked: 0, skipped: null });
  fake.ok("outbound_runs.select", null);
  expect(await previewRunAction({ clientId: 7, runId: 4 })).toMatchObject({ ok: false });
  expect(preview.previewRun).not.toHaveBeenCalled();
  fake.ok("outbound_runs.select", { id: 4 });
  expect(await previewRunAction({ clientId: 7, runId: 4 })).toMatchObject({ ok: true, data: { candidates: 0 } });
  expect(preview.previewRun.mock.calls[0]![1]).toBe(4);
});

// fix round 1 (EN462, R9): each preview reads up to 50 businesses' own sites, so one per account every 30 seconds
test("a second preview of the same account within 30 seconds is refused in words; another account's is not", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-10-27T15:00:00Z"));
    preview.previewRun.mockResolvedValue({ candidates: 0, finish: [], flagged: 0, didnt: {}, unchecked: 0, skipped: null });
    fake.ok("outbound_runs.select", { id: 4 });
    expect(await previewRunAction({ clientId: 8, runId: 4 })).toMatchObject({ ok: true });
    expect(await previewRunAction({ clientId: 8, runId: 4 })).toEqual({ ok: false, error: "A preview of this account ran less than 30 seconds ago. Try again in a moment." });
    expect(await previewRunAction({ clientId: 9, runId: 4 })).toMatchObject({ ok: true });
    vi.setSystemTime(new Date("2026-10-27T15:00:31Z"));
    expect(await previewRunAction({ clientId: 8, runId: 4 })).toMatchObject({ ok: true });
    expect(preview.previewRun).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

// fix round 1 (EN462, R2): and why what stayed stayed, for the page to say
test("Erase passes the person's choice about the CRM records and answers what went, and why the rest stayed", async () => {
  fake.ok("rpc.outbound_lead_erase", { contact_removed: true, company_removed: false, contact_kept: null, company_kept: "deal" });
  expect(await eraseLead({ clientId: 7, leadId: 3, removeCrm: true })).toEqual({ ok: true, data: { contactRemoved: true, companyRemoved: false, contactKept: null, companyKept: "deal" } });
  expect(fake.one("rpc.outbound_lead_erase").payload).toEqual({ p_client_id: 7, p_lead_id: 3, p_remove_crm: true });
});

test("Do not contact blocks the address, the website's domain and the number; Do not call only the number", async () => {
  const lead = { email: "office@kestrel.example", companies: { domain: "kestrel.example" }, lead_facts: [{ kind: "phone", value: { phone: "+18135550142" } }] };
  fake.ok("outbound_leads.select", lead);
  expect(await doNotContact({ clientId: 7, leadId: 3 })).toEqual({ ok: true, data: null });
  expect(fake.all("rpc.outbound_block_add").map((c) => c.payload)).toEqual([
    { p_client_id: 7, p_kind: "email", p_value: "office@kestrel.example" },
    { p_client_id: 7, p_kind: "domain", p_value: "kestrel.example" },
    { p_client_id: 7, p_kind: "phone", p_value: "+18135550142" },
  ]);
  fake.reset();
  fake.ok("outbound_leads.select", lead);
  expect(await doNotCall({ clientId: 7, leadId: 3 })).toEqual({ ok: true, data: null });
  expect(fake.all("rpc.outbound_block_add").map((c) => c.payload)).toEqual([{ p_client_id: 7, p_kind: "phone", p_value: "+18135550142" }]);
});
