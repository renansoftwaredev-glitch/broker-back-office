// "Notify the team" with alerts in the app and the assigned person (engine Task 82, ruling EN136: no texts to the team yet), end to end
// against the local Supabase: the engine adds the alert once per step key, the member reads it through their own session, a run with nobody
// assigned tells the owners and admins and says so, and Task 21's older step still makes its task and its email. The email sender is a
// fake that records what it was given (and can fail once, to retry the step).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { describeEvent } from "@/lib/automation/describe";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { ProviderError } from "@/lib/automation/errors";
import type { EmailSender } from "@/lib/connectors/email";
import type { TablesInsert } from "@/lib/database.types";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;
let adminMember: Member;

const flow = (nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const notice = (params: Record<string, unknown>): WorkflowNode => ({ id: "n_note0001", type: "action", kind: "internal_notice", params });

type Sent = Parameters<EmailSender["send"]>[0];
// An email sender that records what it sent; the first `failures` calls fail before anything leaves (a retry is safe).
function email(failures = 0): { sender: EmailSender; sent: Sent[] } {
  const sent: Sent[] = [];
  let left = failures;
  return {
    sent,
    sender: {
      async send(input) {
        if (left-- > 0) throw new ProviderError("EMAIL_NETWORK", null, false, null);
        sent.push(input);
        return { providerId: `fake-${randomUUID()}` };
      },
    },
  };
}

const emailOf = async (member: Member) => (await admin.auth.admin.getUserById(member.id)).data.user!.email!;
async function client(name: string): Promise<number> {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: "America/Chicago" }).select("id").single(), "make a client");
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, email_provider: "gmail" }).select("client_id"), "set the email provider");
  return c.id;
}
async function contact(clientId: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", email: "ana@example.test", ...values }).select("id").single(), "make a contact").id;
}
const runOf = async (workflowId: number) => ok(await admin.from("enrollments").select("*").eq("workflow_id", workflowId).single(), "read the run");
const alertsOf = async (clientId: number) =>
  ok(await admin.from("notifications").select("user_id, text, link, repeats").eq("client_id", clientId).order("user_id"), "read the alerts");
async function due(runId: number) {
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", runId).select("id"), "make the run due");
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  adminMember = await fx.member("admin");
  // events left by earlier runs or the demo seed would fill the first ticks' matching: match them now, once
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});

afterEach(async () => {
  await fx.resetClients();
});

afterAll(async () => {
  await fx?.cleanup();
});

test("a new lead alerts the assigned person in the app, once, even when the step is retried", async () => {
  const c = await client("Assigned");
  const staff = await fx.member("staff", [c]);
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([notice({ to: "assigned", channels: ["task", "in_app", "email"], message: "New lead: {{contact.first_name}}" })]));
  const k = await contact(c, { owner_user_id: staff.id });
  const mail = email(1);

  await tick({ providers: { email: mail.sender } }); // the email fails before it leaves: the step is tried again later
  const held = await runOf(workflowId);
  expect([held.status, held.error_code]).toEqual(["active", "TRANSIENT"]);
  expect(await alertsOf(c)).toEqual([{ user_id: staff.id, text: "New lead: Ana", link: `/clients/${c}/contacts/${k}`, repeats: 1 }]);

  await due(held.id);
  await tick({ providers: { email: mail.sender } });
  expect((await runOf(workflowId)).status).toBe("completed");
  expect(await alertsOf(c)).toEqual([{ user_id: staff.id, text: "New lead: Ana", link: `/clients/${c}/contacts/${k}`, repeats: 1 }]);
  expect(ok(await admin.from("tasks").select("title, assignee_user_id").eq("client_id", c), "read the tasks")).toEqual([{ title: "New lead: Ana", assignee_user_id: staff.id }]);
  expect(mail.sent.map((s) => s.to)).toEqual([await emailOf(staff)]);

  // the member reads it through their own session, and nobody else of the agency has it
  expect(ok(await staff.client.from("notifications").select("text, read_at").eq("client_id", c), "read as the member")).toEqual([{ text: "New lead: Ana", read_at: null }]);
  expect(ok(await owner.client.from("notifications").select("id").eq("client_id", c), "read as the owner")).toEqual([]);
});

test("with nobody assigned the alert goes to owners and admins and the run says so", async () => {
  const c = await client("Nobody");
  const elsewhere = await fx.member("staff"); // owns the second contact, but does not reach this client
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([notice({ to: "assigned", channels: ["in_app"], message: "New lead: {{contact.first_name}}" })]));
  await contact(c);
  await contact(c, { first_name: "Bo", email: "bo@example.test", owner_user_id: elsewhere.id });
  await tick();

  const alerts = await alertsOf(c);
  expect(alerts.map((a) => [a.user_id, a.text]).sort()).toEqual(
    [
      [owner.id, "New lead: Ana"],
      [owner.id, "New lead: Bo"],
      [adminMember.id, "New lead: Ana"],
      [adminMember.id, "New lead: Bo"],
    ].sort(),
  );
  const runs = ok(await admin.from("enrollments").select("id, status").eq("workflow_id", workflowId), "read the runs");
  expect(runs.map((r) => r.status)).toEqual(["completed", "completed"]);
  const done = ok(await admin.from("enrollment_events").select("kind, reason_code, detail, node_id").in("enrollment_id", runs.map((r) => r.id)).eq("kind", "step_done"), "read the history");
  expect(done.map((e) => e.reason_code)).toEqual(["ASSIGNED_NONE", "ASSIGNED_NONE"]);
  const line = done[0]!;
  expect(describeEvent({ ...line, detail: line.detail as Record<string, unknown>, created_at: new Date().toISOString(), test: false }, { stepLabel: () => "Notify the team", zone: null })).toBe(
    "Done: Notify the team (nobody is assigned, so owners and admins were told)",
  );
  expect(ok(await admin.from("tasks").select("id").eq("client_id", c), "read the tasks")).toEqual([]); // no task was asked for
});

test("an older Notify the team step still makes a task and an email", async () => {
  const c = await client("Older");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([notice({ to: "owners_and_admins" })]));
  const k = await contact(c);
  const mail = email();
  await tick({ providers: { email: mail.sender } });

  expect((await runOf(workflowId)).status).toBe("completed");
  expect(ok(await admin.from("tasks").select("title, contact_id, assignee_user_id").eq("client_id", c), "read the tasks")).toEqual([
    { title: 'Follow up: the workflow "Test workflow" asked the team', contact_id: k, assignee_user_id: null },
  ]);
  expect(mail.sent.map((s) => s.to).sort()).toEqual([await emailOf(owner), await emailOf(adminMember)].sort());
  expect(mail.sent[0]!.subject).toBe('Notice from the workflow "Test workflow"');
  expect(await alertsOf(c)).toEqual([]);
});

// review M1: the same words merge only for the same page, so each lead's alert opens that lead (same text and link: team_alerts.test.sql)
test("three leads in a burst with the same words are three alerts, each opening its own lead", async () => {
  const c = await client("Burst");
  await publishWorkflow(fx, { id: c }, flow([notice({ to: { user_id: owner.id }, channels: ["in_app"], message: "A new lead came in" })]));
  await contact(c);
  await contact(c, { first_name: "Bo", email: "bo@example.test" });
  await contact(c, { first_name: "Cy", email: "cy@example.test" });
  await tick();

  const leads = ok(await admin.from("contacts").select("id").eq("client_id", c).order("id"), "read the contacts");
  const alerts = await alertsOf(c);
  expect(alerts.map((a) => [a.text, a.repeats])).toEqual([["A new lead came in", 1], ["A new lead came in", 1], ["A new lead came in", 1]]);
  expect(alerts.map((a) => a.link).sort()).toEqual(leads.map((k) => `/clients/${c}/contacts/${k.id}`).sort());
});

test("the task and the alert never keep a link token, even one the message asks for", async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("LINK_TOKEN_SECRET", "integration-alerts-link-secret-0123456789");
  try {
    const c = await client("Redacted");
    await publishWorkflow(fx, { id: c }, flow([notice({ to: { user_id: owner.id }, channels: ["task", "in_app"], message: "Their link: {{unsubscribe.link}}" })]));
    await contact(c);
    await tick();

    const [task] = ok(await admin.from("tasks").select("title").eq("client_id", c), "read the tasks");
    const [alert] = await alertsOf(c);
    expect([task!.title, alert!.text]).toEqual(["Their link: [unsubscribe link]", "Their link: [unsubscribe link]"]);
  } finally {
    vi.unstubAllEnvs();
  }
});
