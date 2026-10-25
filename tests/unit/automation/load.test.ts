import { beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/data/team", () => ({ getClientTeam: async () => [] }));
vi.mock("@/lib/data/load", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data/load")>()),
  getClient: async () => ({ id: 7, agency_id: 1, name: "Acme Heating", timezone: "America/Chicago", pack_key: "hvac", pack_version: 1, tag_options: [] }),
  getClientPowers: async () => ({ admin: true, money: false, vault: false }),
}));

import { loadContactRuns, loadRunLog, loadWorkflows, parseRunFilters, splitCounts } from "@/lib/automation/load";
import { fake } from "../actions/fake-supabase";

const manual = { id: "t_manual01", kind: "manual", params: {} };
const tag = { id: "t_tagvip01", kind: "contact.tag_added", params: { tag: "vip" } };
const email = { id: "n_email001", type: "action", kind: "send_email", params: { subject: "Hi", body: "Thanks" }, purpose: "transactional" };
const text = { id: "n_text0001", type: "action", kind: "send_sms", params: { body: "On our way" }, purpose: "transactional" };
const definition = (triggers: unknown[], nodes: unknown[]) => ({ schema: 1, triggers, settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false }, goals: [], nodes });

const live = definition([manual], [email]);
const edited = definition([manual, tag], [email, text]);

beforeEach(() => {
  fake.reset();
  fake.ok("workflows.select", [
    { id: 1, name: "Changed since", enabled: true, draft: edited, current_version_id: 10 },
    { id: 2, name: "Never published", enabled: false, draft: edited, current_version_id: null },
    { id: 3, name: "As published", enabled: false, draft: live, current_version_id: 11 },
  ]);
  fake.ok("workflow_versions.select", [
    { id: 10, version: 2, definition: live },
    { id: 11, version: 1, definition: live },
  ]);
  fake.ok("rpc.workflow_run_counts", []);
  facts({ messaging_settings: { email_provider: "microsoft", sms_provider: "telnyx", a2p_status: "submitted" } });
});

// The client's sending facts: one read of the client with its settings embedded (clientFacts, Task 99).
function facts(embedded: { messaging_settings?: unknown; connections?: unknown[] }) {
  fake.ok("clients.select", {
    name: "Acme Heating", timezone: "America/Chicago", booking_url: null, review_url: null,
    locations: [], messaging_settings: null, connections: [], webhook_endpoints: [], payment_settings: null, ...embedded,
  });
}

test("a published workflow is described by its live version, and a changed draft is marked (EN54)", async () => {
  const [changed, draftOnly, same] = await loadWorkflows(7);
  // the live version: one trigger and an email step; the draft's second trigger and text step are not live yet
  expect(changed).toMatchObject({ version: 2, starts: "When you start it from a contact", steps: 1, needs: ["Connect Microsoft to send email"], unpublished: true });
  // never published: its draft, which is all there is
  expect(draftOnly).toMatchObject({
    version: null,
    starts: 'When you start it from a contact, or the tag "vip" is added to a contact', // Task 95b: one line, the client's names
    steps: 2,
    needs: ["Connect Microsoft to send email", "Set up texting for this client (email goes until then)", "Texts go by email until the texting registration is approved"], // C200 fix round 1 (I1): the text follows its email
    unpublished: false,
  });
  expect(same).toMatchObject({ version: 1, unpublished: false });
});

test("a draft that only differs in shape (defaults left out, keys in another order) has no unpublished changes (Task 13 carry)", async () => {
  fake.ok("workflows.select", [{ id: 3, name: "As published", enabled: false, draft: { nodes: live.nodes, triggers: live.triggers, schema: 1 }, current_version_id: 11 }]);
  const [same] = await loadWorkflows(7);
  expect(same).toMatchObject({ version: 1, unpublished: false });
});

test("a client with Google connected and Gmail chosen is Ready for email (Task 21 built the Gmail sender)", async () => {
  const gmail = { email_provider: "gmail", sms_provider: "telnyx", a2p_status: "submitted" };
  facts({ messaging_settings: gmail, connections: [{ provider: "google", status: "connected", scopes: ["https://www.googleapis.com/auth/gmail.send"] }] });
  const [changed] = await loadWorkflows(7);
  expect(changed!.needs).toEqual([]);
  // Task 22 review M2: Gmail's permission taken away (carry 8b) leaves the connection on, but email is not ready
  facts({ messaging_settings: gmail, connections: [{ provider: "google", status: "connected", scopes: ["https://www.googleapis.com/auth/calendar.events"] }] });
  const [noGmail] = await loadWorkflows(7);
  expect(noGmail!.needs).toEqual(["Connect Google to send email"]);
});

test("with no sending settings, email asks for a sender to be chosen and texts ask for texting (EN55)", async () => {
  facts({ messaging_settings: null });
  const [, draftOnly] = await loadWorkflows(7);
  expect(draftOnly!.needs).toEqual(["Choose an email sender in the sending settings", "Set up texting for this client (email goes until then)", "Texts go by email until the texting registration is approved"]);
});

test("the run log reads only known filters from its address: codes, numbers and real dates (Task 14)", () => {
  expect(parseRunFilters({ status: "failed", version: "3", from: "2026-10-01", to: "2026-10-11", size: "50", run: "12", view: "steps", step: "n_mail0001", result: "held" })).toEqual({
    view: "steps", status: "failed", version: 3, from: "2026-10-01", to: "2026-10-11", size: 50, run: 12, step: "n_mail0001", result: "held",
  });
  // anything else is dropped: a name, a made-up status, a day that does not exist, a page size not offered
  expect(parseRunFilters({ status: "Wendy", version: "-1", from: "2026-02-30", to: "tomorrow", size: "1000", run: "x", step: "Wendy", result: ["held", "done"], q: "Wendy" })).toEqual({
    view: "runs", status: null, version: null, from: null, to: null, size: 25, run: null, step: null, result: "held",
  });
});

// Task 75: the card's counts per path come from one grouped query (workflow_split_counts), not a read of every run.
test("splitCounts gives the runs per path id of one split (EN72): a renamed or moved path keeps its count, a path with none is simply absent", async () => {
  fake.ok("rpc.workflow_split_counts", [{ path_id: "p_firstpath", runs: 52 }, { path_id: "p_thirdpath", runs: 3 }]);
  expect(await splitCounts(9, "n_split001")).toEqual({ p_firstpath: 52, p_thirdpath: 3 });
  expect(fake.all("rpc.workflow_split_counts")).toHaveLength(1);
  expect(fake.one("rpc.workflow_split_counts").payload).toEqual({ p_workflow_id: 9, p_node_id: "n_split001" });
  fake.ok("rpc.workflow_split_counts", []);
  expect(await splitCounts(9, "n_split001")).toEqual({});
});

test("splitCounts does not hide a database error as zeros", async () => {
  fake.fail("rpc.workflow_split_counts", { code: "42501", message: "raw database text" });
  await expect(splitCounts(9, "n_split001")).rejects.toThrow();
});

// Task 78: the list leaves the trash out, except in its Deleted view, where each workflow says when it was deleted and when it goes for good
// (90 days later, in the client's zone); every row carries its folder and its trigger kinds for the filters.
test("loadWorkflows reads the trash only for the Deleted view, with the folder, the trigger kinds and the dates in words", async () => {
  await loadWorkflows(7);
  expect(fake.one("workflows.select").filters).toContainEqual(["is", "deleted_at", null]);

  fake.ok("workflows.select", [
    { id: 4, name: "Old promo", enabled: false, draft: edited, current_version_id: null, folder_id: 40, deleted_at: "2026-10-09T15:00:00Z" },
    { id: 5, name: "Kept", enabled: false, draft: live, current_version_id: null, folder_id: null, deleted_at: null },
  ]);
  const [gone, kept] = await loadWorkflows(7, { deleted: true });
  expect(fake.all("workflows.select")[1]!.filters).not.toContainEqual(["is", "deleted_at", null]);
  expect(gone).toMatchObject({ folderId: 40, kinds: ["manual", "contact.tag_added"], deleted: "Deleted Oct 9 · removed for good Jan 7" });
  expect(kept).toMatchObject({ folderId: null, kinds: ["manual"], deleted: null });
});

// Task 77 M4 (ride-along): a cancelled bulk add with contacts still waiting (an event the matcher held during the cancel and gave back) can be
// cancelled again.
test("a cancelled bulk add that still has contacts waiting can be cancelled again", async () => {
  fake.ok("workflows.select", { id: 5, name: "Review request", draft: live, enabled: true, enabled_at: null, current_version_id: 11, trigger_kinds: ["manual"] });
  fake.ok("rpc.workflow_set_aside_events", []);
  fake.ok("enrollments.select", []);
  fake.ok("enrollment_jobs.select", [{ id: 3, selection_label: "Last year", total: 5, created_at: "2026-10-10T10:00:00Z", cancelled_at: "2026-10-10T11:00:00Z", cancelled_contacts: 2 }]);
  fake.ok("rpc.enrollment_job_status", [{ pending: 1, started: 2, skipped: 0, next_at: null }]);
  const { bulk } = await loadRunLog(7, 5, parseRunFilters({}));
  expect(bulk).toEqual([expect.objectContaining({ id: 3, waiting: 1, state: "Cancelled: 2 not added", canCancel: true })]);
});

// Task 31b: a run for a review is named by the review's date and stars (never the reviewer's name), with a link to the Reviews page while
// the review is kept; a purged review reads as no longer kept
test("the run log names a review's run by the review, and a purged one as no longer kept", async () => {
  const run = (id: number, subject_id: number) => ({
    id, contact_id: null, subject_type: "review", subject_id, status: "active", node_id: "n_email001", version_id: 11, trigger_id: "t_review01", started_by: null,
    job_id: null, test: false, next_run_at: null, error_code: null, started_at: "2026-10-14T15:00:00Z", updated_at: "2026-10-14T15:00:00Z",
  });
  fake.ok("workflows.select", { id: 5, name: "Thank reviewers", draft: live, enabled: true, enabled_at: null, current_version_id: 11, trigger_kinds: ["review.received"] });
  fake.ok("rpc.workflow_set_aside_events", []);
  fake.ok("enrollment_jobs.select", []);
  fake.okOnce("enrollments.select", [run(2, 41), run(1, 40)]);
  fake.okOnce("enrollments.select", run(2, 41));
  fake.ok("enrollment_events.select", []);
  fake.ok("reviews.select", [{ id: 41, reviewed_at: "2026-10-14T03:30:00Z", rating: 5 }]);
  const data = await loadRunLog(7, 5, parseRunFilters({ run: "2" }));
  expect(data.runs.map((r) => r.contact)).toEqual(["Review from Oct 13, 2026, 5 of 5", "A review no longer kept (reviews are kept 30 days)"]);
  expect(data.timeline).toMatchObject({ run: { contact: "Review from Oct 13, 2026, 5 of 5" }, reviewLink: "/clients/7/reviews", replyContact: null });
});

// Task 78: a contact's run of a workflow in the trash says so and points to the Deleted list (its run log opens once it is restored).
test("a contact's run of a deleted workflow is named as deleted and links to the Deleted list", async () => {
  fake.ok("enrollments.select", [
    { id: 30, workflow_id: 4, version_id: null, status: "exited", error_code: "WORKFLOW_DELETED", node_id: null, next_run_at: null },
    { id: 31, workflow_id: 5, version_id: null, status: "completed", error_code: null, node_id: null, next_run_at: null },
  ]);
  fake.ok("workflows.select", [
    { id: 4, name: "Old promo", enabled: false, trigger_kinds: ["manual"], deleted_at: "2026-10-09T15:00:00Z" },
    { id: 5, name: "Kept", enabled: true, trigger_kinds: ["manual"], deleted_at: null },
  ]);
  const { runs, startable, open } = await loadContactRuns(7, 12);
  expect(runs).toEqual([
    expect.objectContaining({ workflow: "Old promo (deleted)", status: "Ended: the workflow was deleted", href: "/clients/7/workflows?status=deleted" }),
    expect.objectContaining({ workflow: "Kept", href: "/clients/7/workflows/5/runs?run=31" }),
  ]);
  expect(startable).toEqual([{ id: 5, name: "Kept" }]);
  expect(open).toBe(false); // Task 23: nothing going, so no "Mark replied"
});

// Task 23: "Mark replied" shows on the contact page while one of their runs is still going. Fix round 1 (review M4): whether one is going is
// its own count of the contact's active runs, so a live run older than the 20 listed still counts.
test("a contact with a run still going can be marked as replied, even beyond the 20 runs listed", async () => {
  const done = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, workflow_id: 5, version_id: null, status: "completed", error_code: null, node_id: null, next_run_at: null }));
  fake.okOnce("enrollments.select", done);
  fake.count("enrollments.select", 1);
  fake.ok("workflows.select", [{ id: 5, name: "Speed to lead", enabled: true, trigger_kinds: ["lead.received"], deleted_at: null }]);
  expect((await loadContactRuns(7, 12)).open).toBe(true);
  const counted = fake.all("enrollments.select").find((call) => JSON.stringify(call.filters).includes('"status","active"'));
  expect(counted?.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "contact_id", 12], ["eq", "test", false], ["eq", "status", "active"]]));
});
