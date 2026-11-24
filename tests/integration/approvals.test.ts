// The approval step (Task 32) end to end against the local Supabase: a run waits at an approval with a task for the approver, a person
// decides with enrollment_approve (their own aal2 session), and the next tick sends the approved text, ends the run, or (when nobody
// decided in time) makes an escalation task and never sends. Approval never skips a gate: an approved text still passes the copy rules,
// and a draft written again after its approval is never sent (EN23).
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { WorkflowDefinition, WorkflowNode, WorkflowTrigger } from "@/lib/automation/definition";
import type { Json, TablesInsert } from "@/lib/database.types";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;

const created: WorkflowTrigger = { id: "t_created1", kind: "contact.created", params: {} };
const flow = (nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers: [created],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const approval = (onTimeout: WorkflowNode[] = []): WorkflowNode => ({
  id: "n_appr0001",
  type: "approval",
  approver: { role: "owner_or_admin" },
  reviews: ["reply"],
  timeout_hours: 72,
  on_timeout: onTimeout,
});
const email = (id: string, body: string): WorkflowNode => ({ id, type: "action", kind: "send_email", params: { subject: "Thanks", body }, purpose: "transactional", on_fail: { mode: "continue" } });
const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });
const DRAFT = "Thanks for the kind words, Ana!";

async function client(name: string, values: Partial<TablesInsert<"clients">> = {}) {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, ...values }).select("id").single(), "make a client");
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, email_provider: "gmail" }).select("client_id"), "set the email provider");
  return c;
}

// A run of `nodes` for Ana, parked at the approval with an AI draft in its vars (as Task 33's ai_draft step leaves it).
async function waiting(name: string, nodes: WorkflowNode[], values: Partial<TablesInsert<"clients">> = {}) {
  const c = await client(name, values);
  const { workflowId } = await publishWorkflow(fx, c, flow(nodes));
  ok(await admin.from("contacts").insert({ client_id: c.id, first_name: "Ana", email: "ana@example.test" }).select("id"), "make a contact");
  await tick();
  const run = ok(await admin.from("enrollments").select("*").eq("workflow_id", workflowId).single(), "read the run");
  ok(await admin.from("enrollments").update({ vars: { ...(run.vars as Record<string, Json>), draft_reply: DRAFT } }).eq("id", run.id).select("id"), "write the draft");
  return { c, runId: run.id };
}
const runOf = async (id: number) => ok(await admin.from("enrollments").select("*").eq("id", id).single(), "read the run");
const tasksOf = async (clientId: number) => ok(await admin.from("tasks").select("title, done_at").eq("client_id", clientId).order("id"), "read the tasks");
const since = async (runId: number) => ((await runOf(runId)).wait as { since: string }).since;
const history = async (runId: number) => ok(await admin.from("enrollment_events").select("kind, reason_code").eq("enrollment_id", runId).order("id"), "read the history");
const decide = async (runId: number, approve: boolean, edits: Record<string, string> = {}) => {
  const { error } = await owner.client.rpc("enrollment_approve", { p_enrollment_id: runId, p_node_id: "n_appr0001", p_since: await since(runId), p_approve: approve, p_edits: edits });
  if (error) throw new Error(`could not decide: ${error.code}`);
};
// Nobody decided: the run is claimed at its time (the claim reads the database's clock).
async function timeOut(runId: number) {
  const past = new Date(Date.now() - 1_000).toISOString();
  const { wait } = await runOf(runId);
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: { ...(wait as Record<string, Json>), timeout_at: past } }).eq("id", runId).select("id"), "time it out");
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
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

test("a run waits at the approval with a task for the approver", async () => {
  const { c, runId } = await waiting("Waits", [approval(), email("n_mail0001", "{{draft.reply}}")]);
  const run = await runOf(runId);
  expect([run.status, run.node_id, (run.wait as { event?: string }).event]).toEqual(["active", "n_appr0001", "approval.decided"]);
  expect(Date.parse(run.next_run_at!) - Date.now()).toBeGreaterThan(71 * 3_600_000);
  expect(await tasksOf(c.id)).toEqual([{ title: "Approve a message for Ana", done_at: null }]);
  expect((await history(runId)).map((e) => `${e.kind}:${e.reason_code ?? ""}`)).toEqual(["started:", "step_done:", "waiting:APPROVAL_WAIT"]);
});

test("an approved draft is sent with the approver's edit", async () => {
  const { c, runId } = await waiting("Approved", [approval(), email("n_mail0001", "{{draft.reply}}")]);
  await decide(runId, true, { reply: "Thanks so much for the kind words, Ana!" });
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toEqual([{ to: "ana@example.test", subject: "Thanks", body: "Thanks so much for the kind words, Ana!" }]);
  expect((await runOf(runId)).status).toBe("completed");
  expect((await tasksOf(c.id))[0]!.done_at).not.toBeNull(); // the approver's task is done
});

test("a rejected draft exits without sending", async () => {
  const { c, runId } = await waiting("Rejected", [approval(), email("n_mail0001", "{{draft.reply}}")]);
  await decide(runId, false);
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  const run = await runOf(runId);
  expect([run.status, run.error_code]).toEqual(["exited", "REJECTED"]);
  expect(await admin.from("messages").select("id").eq("client_id", c.id)).toMatchObject({ data: [] });
});

test("a timed-out approval never sends and makes an escalation task", async () => {
  const { c, runId } = await waiting("Timed out", [approval(), email("n_mail0001", "{{draft.reply}}")]);
  await timeOut(runId);
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  const run = await runOf(runId);
  expect([run.status, run.error_code]).toEqual(["exited", "APPROVAL_TIMEOUT"]);
  expect((await tasksOf(c.id)).map((t) => t.title)).toEqual(["Approve a message for Ana", "Approval timed out: nothing was sent"]);
  // review M2: the escalation task is the client's owner's, and every owner and admin gets one alert in the app
  const escalation = ok(await admin.from("tasks").select("assignee_user_id").eq("client_id", c.id).like("engine_key", "approval-timeout:%").single(), "read the task");
  expect(escalation.assignee_user_id).toBe(owner.id);
  const alerts = ok(await admin.from("notifications").select("user_id, text").eq("client_id", c.id), "read the alerts");
  expect(alerts).toEqual([{ user_id: owner.id, text: "Approval timed out: nothing was sent" }]);
});

test("a timed-out approval's own steps end the run, never rejoining the send after it (ledger l.58)", async () => {
  const { c, runId } = await waiting("Timeout steps", [approval([tag("n_tag00001", "no_answer")]), email("n_mail0001", "{{draft.reply}}")]);
  await timeOut(runId);
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  expect((await runOf(runId)).status).toBe("completed");
  expect(ok(await admin.from("contacts").select("tags").eq("client_id", c.id).single(), "read the contact").tags).toEqual(["no_answer"]);
});

test("a draft written again after its approval is never sent (EN23)", async () => {
  const { c, runId } = await waiting("Rewritten", [approval(), email("n_mail0001", "{{draft.reply}}")]);
  await decide(runId, true);
  const run = await runOf(runId);
  ok(await admin.from("enrollments").update({ vars: { ...(run.vars as Record<string, Json>), draft_reply: "A newer draft nobody read" } }).eq("id", runId).select("id"), "rewrite the draft");
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  expect((await history(runId)).some((e) => e.kind === "step_failed" && e.reason_code === "DRAFT_NOT_APPROVED")).toBe(true);
  expect((await tasksOf(c.id)).map((t) => t.title)).toContain("Email not sent: the draft was not approved, so it was not sent. Contact them another way.");
});

test("an approved edit for a funding client still passes the copy rules", async () => {
  const { c, runId } = await waiting("Funding approval", [approval(), email("n_mail0001", "{{draft.reply}}")], { pack_key: "funding" });
  await decide(runId, true, { reply: "Our AI reviewed your file." });
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  expect((await history(runId)).some((e) => e.kind === "step_failed" && e.reason_code === "CLIENT_COPY_CLAIM")).toBe(true);
  expect(await admin.from("messages").select("id").eq("client_id", c.id)).toMatchObject({ data: [] });
});

test("a page left open from an earlier wait decides nothing (review I1)", async () => {
  const { runId } = await waiting("Stale page", [approval(), email("n_mail0001", "{{draft.reply}}")]);
  const seen = await since(runId);
  // the run came back to the step later (a go_to loop): a new wait, with its own time
  const { wait } = await runOf(runId);
  ok(await admin.from("enrollments").update({ wait: { ...(wait as Record<string, Json>), since: new Date(Date.parse(seen) + 60_000).toISOString() } }).eq("id", runId).select("id"), "wait again");
  const { error } = await owner.client.rpc("enrollment_approve", { p_enrollment_id: runId, p_node_id: "n_appr0001", p_since: seen, p_approve: true, p_edits: { reply: DRAFT } });
  expect(error?.code).toBe("AP001");
  expect((await runOf(runId)).vars).not.toHaveProperty("approved");
});

// ---------------------------------------------------------------- AIO-1 Part B (B1): Needs changes and Escalate

const DRAFT_STEP: WorkflowNode = { id: "n_draft001", type: "action", kind: "ai_draft", params: { name: "reply", instructions: "Thank them for the visit.", inputs: ["contact.first_name"] } };
// the fake Anthropic client: answers `texts` in turn (the last one again after), and from call `failFrom` on fails with no answer
function fakeAi(texts: string[], { failFrom }: { failFrom?: number } = {}) {
  let n = 0;
  const create = vi.fn(async (params: { model: string }) => {
    const at = n++;
    if (failFrom !== undefined && at >= failFrom) throw new Error("connection reset");
    const text = texts[Math.min(at, texts.length - 1)]!;
    return { model: params.model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ text }) }], usage: { input_tokens: 800, output_tokens: 40, iterations: null } };
  });
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}
// a run whose AI draft step wrote the first draft and waits at the approval
async function drafted(name: string, ai: Anthropic) {
  const c = await client(name);
  ok(await admin.from("client_billing").upsert({ client_id: c.id, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "give the AI add-on");
  const { workflowId } = await publishWorkflow(fx, c, flow([DRAFT_STEP, approval(), email("n_mail0001", "{{draft.reply}}")]));
  ok(await admin.from("contacts").insert({ client_id: c.id, first_name: "Ana", email: "ana@example.test" }).select("id"), "make a contact");
  await tick({ providers: { ai } });
  await tick({ providers: { ai } });
  const run = ok(await admin.from("enrollments").select("*").eq("workflow_id", workflowId).single(), "read the run");
  expect([run.node_id, (run.wait as { event?: string }).event]).toEqual(["n_appr0001", "approval.decided"]);
  return { c, runId: run.id };
}
const draftOf = async (runId: number) => ((await runOf(runId)).vars as { draft_reply?: string }).draft_reply;
const waitingFor = async (m: Member, clientId: number) => ok(await m.client.rpc("approvals_waiting", { p_client_id: clientId }), "read the queue");

test("Needs changes: the draft is written again with the note and the draft sent back, waits for a decision again, and then goes as approved", async () => {
  const ai = fakeAi(["Thanks for having us, Ana!", "Thanks so much for having us today, Ana. See you next spring!"]);
  const { c, runId } = await drafted("Sent back", ai.client);
  expect(await draftOf(runId)).toBe("Thanks for having us, Ana!");
  const { error } = await owner.client.rpc("enrollment_send_back", { p_enrollment_id: runId, p_node_id: "n_appr0001", p_since: await since(runId), p_note: "Mention next spring's check." });
  expect(error).toBeNull();
  expect(await waitingFor(owner, c.id)).toEqual([]); // out of the queue until it is written again
  await tick({ providers: { ai: ai.client } });
  expect(await draftOf(runId)).toBe("Thanks so much for having us today, Ana. See you next spring!");
  // fix round 1 (correctness M4): the last draft and the note are input data; the instructions keep only the fixed line
  const asked = ai.create.mock.calls.at(-1)![0] as unknown as { system: string; messages: { content: string }[] };
  expect(asked.system).toContain("Thank them for the visit. A person sent the last draft back for changes");
  expect(asked.system).not.toMatch(/next spring|Thanks for having us/);
  expect(asked.messages[0]!.content).toContain('"approval.note":"Mention next spring\'s check."');
  expect(asked.messages[0]!.content).toContain('"approval.last_draft":"Thanks for having us, Ana!"');
  const queue = await waitingFor(owner, c.id);
  expect(queue.map((a) => [a.drafts, a.escalated])).toEqual([[{ reply: "Thanks so much for having us today, Ana. See you next spring!" }, null]]);
  expect((await tasksOf(c.id)).map((t) => [t.title, t.done_at === null])).toEqual([["Approve a message for Ana", false], ["Approve a message for Ana", true]]);
  expect((await history(runId)).map((e) => e.reason_code).filter((r) => r?.startsWith("APPROVAL_"))).toEqual(["APPROVAL_WAIT", "APPROVAL_SENT_BACK", "APPROVAL_REDRAFTED"]);
  await decide(runId, true, { reply: "Thanks so much for having us today, Ana. See you next spring!" });
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent.map((m) => m.body)).toEqual(["Thanks so much for having us today, Ana. See you next spring!"]);
});

test("a redraft that fails never runs: the approval escalates to an owner with the reason, the old draft kept, nothing sent", async () => {
  const ai = fakeAi(["Thanks for having us, Ana!"], { failFrom: 1 });
  const { c, runId } = await drafted("Redraft fails", ai.client);
  expect((await owner.client.rpc("enrollment_send_back", { p_enrollment_id: runId, p_node_id: "n_appr0001", p_since: await since(runId), p_note: "Warmer, please." })).error).toBeNull();
  const mail = fakeEmail();
  await tick({ providers: { ai: ai.client, email: mail.sender } });
  expect(mail.sent).toHaveLength(0);
  expect(await draftOf(runId)).toBe("Thanks for having us, Ana!");
  const [queued] = await waitingFor(owner, c.id);
  expect(queued!.escalated).toMatchObject({ code: "AI_NO_ANSWER" });
  const adminMember = await fx.member("admin");
  expect(await waitingFor(adminMember, c.id)).toEqual([]); // only an owner decides it now
  const task = ok(await admin.from("tasks").select("title, assignee_user_id").eq("client_id", c.id).is("done_at", null).single(), "read the task");
  expect(task).toEqual({ title: "An approval needs you: its new draft could not be written", assignee_user_id: owner.id });
  expect((await history(runId)).map((e) => e.reason_code).filter((r) => r?.startsWith("APPROVAL_"))).toEqual(["APPROVAL_WAIT", "APPROVAL_SENT_BACK", "APPROVAL_ESCALATED"]);
});

test("Escalate: an admin hands it to the owners with a note; the owner decides it and it goes", async () => {
  const { c, runId } = await waiting("Escalated", [approval(), email("n_mail0001", "{{draft.reply}}")]);
  const adminMember = await fx.member("admin");
  expect((await adminMember.client.rpc("enrollment_escalate", { p_enrollment_id: runId, p_node_id: "n_appr0001", p_since: await since(runId), p_note: "Is this tone right?" })).error).toBeNull();
  expect(await waitingFor(adminMember, c.id)).toEqual([]);
  const [queued] = await waitingFor(owner, c.id);
  expect(queued!.escalated).toMatchObject({ by: adminMember.id, note: "Is this tone right?" });
  expect(ok(await admin.from("tasks").select("title, assignee_user_id").eq("client_id", c.id).is("done_at", null), "read the tasks")).toEqual([{ title: "An approval was escalated to you", assignee_user_id: owner.id }]);
  // a closed-day hold or a Retry that wakes it keeps it an owner's
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", runId).select("id"), "wake it early");
  await tick();
  expect((await waitingFor(owner, c.id))[0]!.escalated).toMatchObject({ note: "Is this tone right?" });
  await decide(runId, true, { reply: DRAFT });
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent.map((m) => m.body)).toEqual([DRAFT]);
  expect(ok(await admin.from("audit_log").select("action, actor_user_id").eq("client_id", c.id).in("action", ["runs.escalated", "runs.approved"]).order("id"), "read the audit log")).toEqual([
    { action: "runs.escalated", actor_user_id: adminMember.id },
    { action: "runs.approved", actor_user_id: owner.id },
  ]);
});
