// Task R5d-4 (D23) end to end against the local Supabase: an owner adds "On the way" and "Arrived" (under Confirmed) through the actions,
// the job-estimate packs' "On the way text" template (packs/base/job-estimate.json, as hvac installs it) is published, and a status set
// through markAppointment starts it once per change, its message going through the send gate like any run's (no texting here, so the
// email fallback; a contact with Do not disturb on email gets nothing). The same status again, or another of the client's own, starts no
// second run. Removing a status an appointment has archives it.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the page refresh; no page here

import { markAppointment } from "@/lib/actions/appointments";
import { removeStatus, saveStatus } from "@/lib/actions/appointment-statuses";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { loadAllPacks } from "@/lib/packs/load";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
const ZONE = "America/Chicago";
const HOUR = 3_600_000;
let fx: Fixture;
let owner: Member;
let clientId: number;
let way: number;
let arrived: number;

const template = loadAllPacks().find((p) => p.key === "hvac")!.workflows!.on_the_way!.definition as WorkflowDefinition;
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};
const iso = (ms: number) => new Date(ms).toISOString();
async function contact(values: { email: string; first_name: string }): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, ...values }).select("id").single(), "make a contact").id;
}
async function appointment(contactId: number): Promise<number> {
  const at = Math.floor((Date.now() + 2 * HOUR) / HOUR) * HOUR;
  return ok(await admin.from("appointments").insert({ client_id: clientId, contact_id: contactId, title: "Furnace repair", starts_at: iso(at), ends_at: iso(at + HOUR) }).select("id").single(), "book it").id;
}
const runs = async (workflowId: number) => ok(await admin.from("enrollments").select("id, status").eq("workflow_id", workflowId).order("id"), "read the runs");

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Northside ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: clientId, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  ok(await admin.from("user_alert_settings").upsert({ user_id: owner.id, email_kinds: [] }, { onConflict: "user_id" }).select("user_id"), "no alert emails");
  // events left by earlier runs or the demo seed would fill the first ticks' matching: match them now, once
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
  session.client = owner.client;
  way = must(await saveStatus({ clientId, name: "On the way", color: "amber", under: "confirmed", sort: 0 })).id;
  arrived = must(await saveStatus({ clientId, name: "Arrived", color: "teal", under: "confirmed", sort: 1 })).id;
});

afterAll(async () => {
  await fx?.cleanup();
});

test("the template's trigger names the status the Settings tab made (its key, on_the_way)", async () => {
  expect(template.triggers).toEqual([{ id: "t_onway01", kind: "appointment.status_changed", params: { status_key: "on_the_way" } }]);
  expect(ok(await admin.from("appointment_statuses").select("key").eq("id", way).single(), "read the key").key).toBe("on_the_way");
});

test("On the way starts the template once per change, and its message goes through the send gate", async () => {
  const { workflowId } = await publishWorkflow(fx, { id: clientId }, template);
  const email = fakeEmail();
  const ana = await contact({ first_name: "Ana", email: "ana@example.test" });
  const id = await appointment(ana);
  await tick({ providers: { email: email.sender } }); // its booking: nothing for this workflow
  expect(await runs(workflowId)).toEqual([]);

  must(await markAppointment({ id, status: "confirmed", customId: way }));
  await tick({ providers: { email: email.sender } });
  expect((await runs(workflowId)).length).toBe(1);
  expect(email.sent).toHaveLength(1); // no texting set up: the step's email, as the gate allowed it
  expect(email.sent[0]!.to).toBe("ana@example.test");
  expect(email.sent[0]!.subject).toBe("We are on our way");
  expect(email.sent[0]!.body).toContain("we are on our way to your appointment");
  const sent = ok(await admin.from("messages").select("channel, purpose, status").eq("client_id", clientId).eq("contact_id", ana), "read the messages");
  expect(sent.map((m) => [m.channel, m.purpose])).toEqual([["email", "transactional"]]);

  // the same status again, then another of the client's own: no second run of this workflow
  must(await markAppointment({ id, status: "confirmed", customId: way }));
  must(await markAppointment({ id, status: "confirmed", customId: arrived }));
  await tick({ providers: { email: email.sender } });
  expect((await runs(workflowId)).length).toBe(1);
  expect(email.sent).toHaveLength(1);

  // set to On the way again (a new change): a second run, as "Runs again: after the last one ends" says
  must(await markAppointment({ id, status: "confirmed", customId: way }));
  await tick({ providers: { email: email.sender } });
  expect((await runs(workflowId)).length).toBe(2);
  expect(email.sent).toHaveLength(2);
});

test("the gate still decides: a contact with Do not disturb on email gets nothing", async () => {
  const { workflowId } = await publishWorkflow(fx, { id: clientId }, template);
  const email = fakeEmail();
  const ben = await contact({ first_name: "Ben", email: "ben@example.test" });
  ok(await admin.from("contact_dnd").insert({ client_id: clientId, contact_id: ben, channel: "email", source: "manual" }).select("id"), "Do not disturb for email");
  const id = await appointment(ben);
  await tick({ providers: { email: email.sender } });
  must(await markAppointment({ id, status: "confirmed", customId: way }));
  await tick({ providers: { email: email.sender } });
  expect((await runs(workflowId)).length).toBe(1); // started, as any status change starts it
  expect(email.sent).toEqual([]); // and the gate kept the message
  expect(ok(await admin.from("messages").select("id").eq("client_id", clientId).eq("contact_id", ben).eq("status", "sent"), "read the messages")).toEqual([]);
});

test("removing a status an appointment has archives it; the appointment keeps it", async () => {
  const kim = await contact({ first_name: "Kim", email: "kim@example.test" });
  const id = await appointment(kim);
  must(await markAppointment({ id, status: "confirmed", customId: arrived }));
  expect(must(await removeStatus({ id: arrived }))).toEqual({ outcome: "archived" });
  expect(ok(await admin.from("appointments").select("custom_status_id").eq("id", id).single(), "read it").custom_status_id).toBe(arrived);
  const again = await markAppointment({ id, status: "confirmed", customId: arrived });
  expect(again).toEqual({ ok: false, error: "That status is no longer offered. Choose another." });
});
