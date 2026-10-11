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

import { loadWorkflows } from "@/lib/automation/load";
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

test("with no sending settings, email asks for a sender to be chosen and texts default to Twilio (EN55)", async () => {
  fake.ok("messaging_settings.select", null);
  const [, draftOnly] = await loadWorkflows(7);
  expect(draftOnly!.needs).toEqual(["Choose an email sender in the sending settings", "Connect Twilio to send texts", "Texts wait for A2P approval"]);
});
