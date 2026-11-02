import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { parseDefinition } from "@/lib/automation/definition";
import { connectionProviders, neededConnectors, type Sending } from "@/lib/automation/needs";
import type { Json } from "@/lib/database.types";
import { loadAllPacks } from "@/lib/packs/load";
import { Fixture, localAdmin, type Member, ok } from "./db";

// Engine Task 17, fix round 1, against the local database with the real HVAC pack as loadAllPacks gives it (so as seed:packs stores it),
// under a key of this run's own:
//  * EN64: version 2 applied to a client made on version 1 (the pack as it was: no templates, no web_lead tag) adds only what is missing.
//  * EN63: an installed template's version records the providers a publish of the same definition records (connectionProviders of
//    neededConnectors, with the client's sending settings), and switched on, it raises Task 16's broken-connection reason.
const admin = localAdmin();
const key = `int-hvac-${randomUUID().slice(0, 8)}`;
const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
const v2 = JSON.parse(JSON.stringify({ ...hvac, key })) as Record<string, unknown> & { tags: string[] };
const v1 = { ...v2, version: 1, tags: v2.tags.filter((t) => t !== "web_lead") };
delete (v1 as { workflows?: unknown }).workflows;
let fx: Fixture;
let owner: Member;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  ok(
    await admin.from("packs").insert([1, 2].map((version) => ({ key, version, archetype: hvac.archetype, name: "HVAC (integration)", definition: (version === 1 ? v1 : v2) as unknown as NonNullable<Json> }))).select("id"),
    "store the two versions",
  );
});

afterAll(async () => {
  await fx?.cleanup();
  await admin.from("packs").delete().eq("key", key);
});

// What workflow_publish's p_needs would be for this definition and these sending settings (src/lib/actions/workflows.ts).
function publishNeeds(definition: unknown, sending: Sending): string[] {
  const parsed = parseDefinition(definition, "strict");
  if (!parsed.ok) throw new Error("the template does not parse");
  return connectionProviders(neededConnectors(parsed.def), sending);
}

// The client's workflows, each with its live version.
async function installed(clientId: number) {
  const workflows = ok(await admin.from("workflows").select("id, key, enabled, current_version_id").eq("client_id", clientId).order("key"), "read the workflows");
  const versions = ok(await admin.from("workflow_versions").select("id, version, needs, definition").eq("client_id", clientId), "read the versions");
  return workflows.map(({ current_version_id, ...w }) => ({ ...w, version: versions.find((v) => v.id === current_version_id) }));
}

test("version 2 applied to a client on version 1 adds only the templates and the tag; the version records a publish's providers", async () => {
  const clientId = ok(
    await owner.client.rpc("create_client_with_pack", {
      p_agency_id: fx.agencyId, p_name: "On v1", p_timezone: "America/Chicago", p_location: { name: "Main office" }, p_pack_key: key, p_pack_version: 1,
    }),
    "make the client on version 1",
  );
  expect(await installed(clientId)).toEqual([]);

  const added = ok(await owner.client.rpc("apply_pack", { p_client_id: clientId, p_pack_key: key, p_pack_version: 2 }), "apply version 2");
  expect(added).toEqual({ pipelines: 0, stages: 0, fields: 0, segments: 0, tags: 1 });
  const client = ok(await admin.from("clients").select("pack_version, tag_options").eq("id", clientId).single(), "read the client");
  expect(client.pack_version).toBe(2);
  expect(client.tag_options.at(-1)).toBe("web_lead");

  // every template installed, each switched off (Task 23's four with Speed to lead, Task 83's missed-call template, and Task 26's invoice
  // chaser, payment receipt and payment link when a job is done; Task 33's review reply; Task 35's invoice reminders and deposit; Task 36's estimate follow-up;
  // Task 37's failed payment, payment recovered, plan change and subscription reminder; Task R6b-2's "Win-back, 2 emails"; Task R5d-4's On the way text)
  const all = await installed(clientId);
  expect(all.map((w) => [w.key, w.enabled])).toEqual(
    [
      "appointment_reminders", "daily_digest", "deposit_on_won", "estimate_follow_up", "estimate_viewed_nudge", "failed_payment", "invoice_chaser", "invoice_reminders",
      "low_star_review_alert", "missed_call_text_back", "no_show_rebook", "on_the_way", "payment_link_on_complete", "payment_receipt", "payment_recovered", "plan_change", "referral_ask",
      "renewal_notice_annual", "reply_alert", "review_reply", "review_request", "seasonal_tune_up", "speed_to_lead", "subscription_reminder", "win_back_lost", "winback_2",
    ].map((key) => [key, false]),
  );
  const speed = all.find((w) => w.key === "speed_to_lead");
  const version = speed!.version;
  expect(version).toMatchObject({ version: 1, definition: (v2.workflows as Record<string, { definition: unknown }>).speed_to_lead!.definition });
  expect(version!.needs).toEqual(publishNeeds(version!.definition, null));
  expect(version!.needs).toEqual(["google", "twilio"]); // Task 30: its texts come first

  // switched on, with Google broken, the workflow list and Agency HQ name it (Task 16)
  const switched = await owner.client.rpc("workflow_set_enabled", { p_workflow_id: speed!.id, p_enabled: true });
  expect(switched.error).toBeNull();
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "invalid" }).select("id"), "break Google");
  const problems = ok(await owner.client.rpc("workflow_problems", { p_client_id: clientId }), "read the problems");
  expect(problems).toEqual([{ workflow_id: null, reason: "connection", problems: 1, provider: "google" }]);
  const hq = ok(await owner.client.rpc("agency_hq_summary"), "read Agency HQ");
  expect(hq.find((row) => row.client_id === clientId)?.workflow_problems).toBe(1);
});

test("a client whose sending settings name Resend gets a version that needs Resend, as its publish would", async () => {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Resend sender" }).select("id").single(), "make a client with no pack");
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, email_provider: "resend" }).select("client_id"), "choose Resend");
  ok(await owner.client.rpc("apply_pack", { p_client_id: c.id, p_pack_key: key, p_pack_version: 2 }), "apply version 2");
  const speed = (await installed(c.id)).find((w) => w.key === "speed_to_lead");
  const version = speed!.version;
  expect(version!.needs).toEqual(publishNeeds(version!.definition, { email_provider: "resend", sms_provider: "twilio" }));
  expect(version!.needs).toEqual(["resend", "twilio"]);
});
