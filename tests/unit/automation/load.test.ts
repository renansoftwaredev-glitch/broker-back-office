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
}));

import { loadWorkflows, parseRunFilters, splitCounts } from "@/lib/automation/load";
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
  fake.ok("clients.select", { name: "Acme Heating", timezone: "America/Chicago", booking_url: null, review_url: null });
  fake.ok("locations.select", null);
  fake.ok("messaging_settings.select", { email_provider: "microsoft", sms_provider: "telnyx", a2p_status: "submitted" });
  fake.ok("connections.select", []);
  fake.ok("webhook_endpoints.select", []);
});

test("a published workflow is described by its live version, and a changed draft is marked (EN54)", async () => {
  const [changed, draftOnly, same] = await loadWorkflows(7);
  // the live version: one trigger and an email step; the draft's second trigger and text step are not live yet
  expect(changed).toMatchObject({ version: 2, triggers: ["Started from a contact"], needs: ["Connect Microsoft to send email"], unpublished: true });
  // never published: its draft, which is all there is
  expect(draftOnly).toMatchObject({
    version: null,
    triggers: ["Started from a contact", "Tag added: vip"],
    needs: ["Connect Microsoft to send email", "Connect Telnyx to send texts", "Texts wait for A2P approval"],
    unpublished: false,
  });
  expect(same).toMatchObject({ version: 1, unpublished: false });
});

test("a draft that only differs in shape (defaults left out, keys in another order) has no unpublished changes (Task 13 carry)", async () => {
  fake.ok("workflows.select", [{ id: 3, name: "As published", enabled: false, draft: { nodes: live.nodes, triggers: live.triggers, schema: 1 }, current_version_id: 11 }]);
  const [same] = await loadWorkflows(7);
  expect(same).toMatchObject({ version: 1, unpublished: false });
});

test("with no sending settings, email asks for a sender to be chosen and texts default to Twilio (EN55)", async () => {
  fake.ok("messaging_settings.select", null);
  const [, draftOnly] = await loadWorkflows(7);
  expect(draftOnly!.needs).toEqual(["Choose an email sender in the sending settings", "Connect Twilio to send texts", "Texts wait for A2P approval"]);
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
