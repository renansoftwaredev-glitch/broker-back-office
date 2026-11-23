import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import type { PlaceholderContext } from "@/lib/automation/placeholders";
import type { BranchWhen, ConditionFacts } from "@/lib/automation/conditions";
import { splitPath, splitSeed } from "@/lib/automation/split";
import { type GateDecision, simulateRun, type TestLookups } from "@/lib/automation/test-run";

// Sunday 2026-10-11 15:00 UTC, 10:00 AM in Chicago
const NOW = new Date("2026-10-11T15:00:00Z");

const def = (nodes: WorkflowNode[], settings: Partial<WorkflowDefinition["settings"]> = {}): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_manual01", kind: "manual", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, ...settings },
  goals: [],
  nodes,
});

const context: PlaceholderContext = {
  client: { name: "Acme Heating", timezone: "America/Chicago", booking_url: null, review_url: "https://g.page/acme" },
  location: { phone: "+13125550100", address: "1 Main St" },
  contact: { first_name: "Wendy" },
  appointment: null,
  invoice: null,
  owner: null,
  drafts: {},
  event: {},
  vars: {},
};

// Wendy, with no tags and no deal; a test run has no trigger
const facts = (over: Partial<ConditionFacts> = {}): ConditionFacts => ({
  now: NOW.getTime(),
  zone: "America/Chicago",
  contact: { email: "wendy@example.test", phone: null, source: "web", tags: [], created_at: "2026-10-01T15:00:00Z", custom: {} },
  deal: null,
  appointment: null,
  invoice: null,
  call: null,
  run: { trigger: null },
  ...over,
});

const send: GateDecision = { decision: "send", first_sms: false };
function lookups(over: Partial<TestLookups> = {}): TestLookups {
  return {
    facts: facts(),
    gate: vi.fn(async () => send),
    closedUntil: vi.fn(async () => null),
    subject: { workflowId: 7, type: "contact", id: 42 }, // in slot 42 of the split n_split1 below
    context,
    zone: "America/Chicago",
    now: NOW,
    ...over,
  };
}

const email = (id: string, subject: string, body: string, extra: Partial<Extract<WorkflowNode, { type: "action" }>> = {}): WorkflowNode => ({
  id, type: "action", kind: "send_email", params: { subject, body }, purpose: "transactional", ...extra,
});
const text = (id: string, body: string, extra: Partial<Extract<WorkflowNode, { type: "action" }>> = {}): WorkflowNode => ({
  id, type: "action", kind: "send_sms", params: { body }, purpose: "transactional", ...extra,
});
const task = (id: string, title: string): WorkflowNode => ({ id, type: "action", kind: "create_task", params: { title } });
const vip: BranchWhen = { any: [{ all: [{ field: "contact.tags", op: "contains", value: "vip" }] }] };

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error("no network in a test run")));
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => vi.unstubAllGlobals());

test("a branch is chosen from the contact's data and the other is skipped", async () => {
  const flow = def([
    { id: "n_branch01", type: "if_else", branches: [{ label: "VIP", when: vip, nodes: [task("n_vip00001", "Call the VIP")] }], else: [task("n_other001", "Send the brochure")] },
    task("n_after001", "Follow up with {{contact.first_name}}"),
  ]);
  const yes = await simulateRun(flow, lookups({ facts: facts({ contact: { tags: ["vip"] } }) }));
  expect(yes.map((s) => [s.nodeId, s.kind, s.text])).toEqual([
    ["n_branch01", "branch", "Path «VIP» matches"],
    ["n_vip00001", "step_done", 'Would create the task "Call the VIP"'],
    ["n_after001", "step_done", 'Would create the task "Follow up with Wendy"'],
    ["", "completed", "The run would end here."],
  ]);
  expect(yes[0]!.detail).toEqual({ branch: 0 });
  const no = await simulateRun(flow, lookups());
  expect(no.map((s) => s.nodeId)).toEqual(["n_branch01", "n_other001", "n_after001", ""]);
  expect(no[0]).toMatchObject({ text: "No path matches: goes to Otherwise", detail: { branch: "else" } });
});

// Task 75: the test shows the path the executor would really take for this contact (split.ts: a hash of the workflow, step and record)
const splitFlow = (percents: number[]) =>
  def([
    { id: "n_split1", type: "split", paths: percents.map((percent, i) => ({ id: `p_path${"abc"[i]}001`, label: `Path ${"ABC"[i]}`, percent, nodes: i < 2 ? [task(`n_path${i}000`, `Task ${"ABC"[i]}`)] : [] })) },
    task("n_after001", "After"),
  ]);

test("a split shows the path this contact always takes", async () => {
  const flow = splitFlow([50, 50]);
  const steps = await simulateRun(flow, lookups()); // contact 42 is in slot 22: the first path at 50/50
  expect(steps.map((s) => [s.nodeId, s.kind, s.text])).toEqual([
    ["n_split1", "branch", "Would take Path A (50%): this contact always takes this path"],
    ["n_path0000", "step_done", 'Would create the task "Task A"'],
    ["n_after001", "step_done", 'Would create the task "After"'],
    ["", "completed", "The run would end here."],
  ]);
  expect(steps[0]!.detail).toEqual({ branch: 0, path: "p_patha001", split: true }); // the same line a live run writes (the log keeps the path's id)
  // another contact, in slot 59, takes the other path; the same contact takes the same one every time
  const other = await simulateRun(flow, lookups({ subject: { workflowId: 7, type: "contact", id: 45 } }));
  expect(other.map((s) => s.nodeId)).toEqual(["n_split1", "n_path1000", "n_after001", ""]);
  expect(other[0]).toMatchObject({ text: "Would take Path B (50%): this contact always takes this path", detail: { branch: 1, path: "p_pathb001", split: true } });
  expect(await simulateRun(flow, lookups())).toEqual(steps);
});

test("the test takes the path the executor takes, whatever the shares are", async () => {
  for (const percents of [[50, 50], [70, 30], [1, 99], [34, 33, 33]]) {
    for (let id = 1; id <= 40; id++) {
      const steps = await simulateRun(splitFlow(percents), lookups({ subject: { workflowId: 7, type: "contact", id } }));
      const branch = splitPath(percents, splitSeed(7, "n_split1", "contact", id));
      expect(steps[0]!.detail, `${percents} contact ${id}`).toEqual({ branch, path: `p_path${"abc"[branch]}001`, split: true });
    }
  }
});

test("a split path with no steps goes straight on", async () => {
  const flow = splitFlow([34, 33, 33]);
  // contact 9 is in slot 77: the third path, which has no steps
  const steps = await simulateRun(flow, lookups({ subject: { workflowId: 7, type: "contact", id: 9 } }));
  expect(steps.map((s) => [s.nodeId, s.text])).toEqual([
    ["n_split1", "Would take Path C (33%): this contact always takes this path"],
    ["n_after001", 'Would create the task "After"'],
    ["", "The run would end here."],
  ]);
});

// Words use the noun of the record the run is for, and a deal workflow tested on a contact with no deal promises nothing
test("a deal workflow's test draws on the deal and says deal; with no deal it is only an example and does not say always", async () => {
  const flow = splitFlow([34, 33, 33]);
  const deal = await simulateRun(flow, lookups({ subject: { workflowId: 7, type: "opportunity", id: 45 } }));
  const branch = splitPath([34, 33, 33], splitSeed(7, "n_split1", "opportunity", 45));
  expect(deal[0]!.detail).toEqual({ branch, path: `p_path${"abc"[branch]}001`, split: true });
  expect(deal[0]!.text).toBe(`Would take Path ${"ABC"[branch]} (${[34, 33, 33][branch]}%): this deal always takes this path`);
  // the contact has no deal: the draw on the contact is a stand-in, and each deal will take its own path
  const none = await simulateRun(flow, lookups({ subject: { workflowId: 7, type: "contact", id: 9, standIn: true } }));
  expect(none[0]!.text).toBe("Would take Path C (33%) as an example: this contact has no deal, and each deal takes its own path.");
  expect(none[0]!.text).not.toMatch(/always/);
  expect(none[0]!.detail).toEqual({ branch: 2, path: "p_pathc001", split: true });
});

// Task 75 re-review (Task 76 carry 8): a whole-business run stops at a split, as the executor stops it (SPLIT_NEEDS_RECORD), and the test
// promises no path
test("a split in a workflow for the whole business fails the test with the executor's words and ends it", async () => {
  const flow = { ...splitFlow([50, 50]), settings: { ...splitFlow([50, 50]).settings, subject: "client" as const } };
  const steps = await simulateRun(flow, lookups({ subject: { workflowId: 7, type: "client", id: 3 } }));
  expect(steps.map((s) => [s.nodeId, s.kind, s.reason, s.text])).toEqual([
    ["n_split1", "failed", "SPLIT_NEEDS_RECORD", "Would fail: a split needs contacts or deals to share out, and this workflow runs for the whole business. The run would stop here."],
  ]);
  expect(steps[0]!.text).not.toMatch(/always/);
});

// Task 76: the other-workflow steps and a calculation are said by their sentence, with the names the builder knows; removing them from
// this workflow (or from all of them) ends the run here, as the executor ends it
test("adding to or removing from another workflow and a calculation are said in words; removing from this one ends the test", async () => {
  const names = {
    field: (object: string, key: string) => (object === "contact" && key === "next_service_date" ? { label: "Next service date", type: "date" } : undefined),
    workflow: (ref: { key: string } | { id: number }) => ("id" in ref && ref.id === 9 ? "Nurture" : undefined),
  };
  const flow = def([
    { id: "n_add00001", type: "action", kind: "workflow.start", params: { workflow: { id: 9 } } },
    { id: "n_calc0001", type: "action", kind: "calc", params: { object: "contact", field: "next_service_date", op: "add_months", amount: 6 } },
    { id: "n_rem00001", type: "action", kind: "workflow.remove", params: { from: { id: 9 } } },
    { id: "n_rem00002", type: "action", kind: "workflow.remove", params: { from: "this" } },
    task("n_after001", "Never"),
  ]);
  const steps = await simulateRun(flow, lookups({ names }));
  expect(steps.map((s) => [s.nodeId, s.kind, s.reason, s.text])).toEqual([
    ["n_add00001", "step_done", undefined, 'Would add them to the workflow "Nurture"'],
    ["n_calc0001", "step_done", undefined, "Would add 6 months to Next service date"],
    ["n_rem00001", "step_done", undefined, 'Would remove them from the workflow "Nurture"'],
    ["n_rem00002", "exited", "REMOVED_BY_STEP", "Would remove them from this workflow. The run would end here."],
  ]);
  const all = await simulateRun(def([{ id: "n_rem00003", type: "action", kind: "workflow.remove", params: { from: "all" } }, task("n_after001", "Never")]), lookups());
  expect(all.map((s) => [s.kind, s.text])).toEqual([["exited", "Would remove them from every workflow, this one too. The run would end here."]]);
});

test("messages render with real data; a missing value is shown as the step's failure", async () => {
  const flow = def([
    email("n_mail0001", "Thanks for your request", "Hi {{contact.first_name}}, call us at {{business.phone}}."),
    email("n_mail0002", "Book a time", "Book here: {{business.booking_link}}", { on_fail: { mode: "continue" } }),
    text("n_text0001", "See you soon, {{contact.first_name}}"),
  ]);
  const steps = await simulateRun(flow, lookups({ gate: vi.fn(async () => ({ decision: "send", first_sms: true }) as GateDecision) }));
  expect(steps[0]).toMatchObject({ kind: "step_done", text: "Would send this email.", rendered: { subject: "Thanks for your request", body: "Hi Wendy, call us at +13125550100." }, detail: { channel: "email" } });
  expect(steps[1]).toMatchObject({
    kind: "step_failed",
    reason: "MISSING_VALUE",
    detail: { key: "business.booking_link", then: "continue" },
    text: "Would fail: a value in the message is empty (business.booking_link). Goes on to the next step.",
  });
  // a first text gets the business name and the opt-out line, as it would go out
  expect(steps[2]).toMatchObject({ kind: "step_done", rendered: { body: "Acme Heating: See you soon, Wendy Reply STOP to opt out." } });
});

test("a closed gate shows the hold and the next open time", async () => {
  const flow = def([text("n_text0001", "Your technician is on the way")]);
  const gate = vi
    .fn<TestLookups["gate"]>()
    .mockResolvedValueOnce({ decision: "hold", reason: "QUIET_HOURS", until: "2026-10-12T14:00:00.000Z", first_sms: false })
    .mockResolvedValue(send);
  const steps = await simulateRun(flow, lookups({ gate }));
  expect(steps.map((s) => [s.kind, s.reason ?? null, s.text])).toEqual([
    ["held", "QUIET_HOURS", "Held: quiet hours. It would go out Mon 9:00 AM America/Chicago."],
    ["step_done", null, "Would send this text Mon 9:00 AM America/Chicago."],
    ["completed", null, "The run would end here."],
  ]);
  // the second question is asked for the time the hold ends
  expect(gate.mock.calls.map((call) => call[4].toISOString())).toEqual([NOW.toISOString(), "2026-10-12T14:00:00.000Z"]);
  expect(steps[0]!.detail).toEqual({ until: "2026-10-12T14:00:00.000Z" });
});

test("a block follows the step's on_fail: a task by default, the email fallback, or on for someone who opted out", async () => {
  const blocked = (reason: string, fallback: GateDecision["fallback"]): GateDecision => ({ decision: "block", reason, fallback, first_sms: false });
  const steps = await simulateRun(def([text("n_text0001", "Hi"), task("n_after001", "Next")]), lookups({ gate: vi.fn(async () => blocked("NO_CONSENT", "email")) }));
  expect(steps[0]).toMatchObject({
    kind: "blocked",
    reason: "NO_CONSENT",
    detail: { channel: "sms", then: "task" },
    text: "Would not send: no SMS consent. A task would be made: «Text not sent: no SMS consent. Contact them another way.»",
  });
  expect(steps[1]).toMatchObject({ nodeId: "n_after001", kind: "step_done" });

  const optedOut = await simulateRun(def([text("n_text0001", "Hi")]), lookups({ gate: vi.fn(async () => blocked("OPTED_OUT", "email")) }));
  expect(optedOut[0]).toMatchObject({ detail: { channel: "sms", then: "none" }, text: "Would not send: they opted out. The run goes on." });

  const stop = await simulateRun(def([email("n_mail0001", "Hi", "Hi", { on_fail: { mode: "stop" } }), task("n_after001", "Next")]), lookups({ gate: vi.fn(async () => blocked("NO_CONSENT", "task")) }));
  expect(stop.map((s) => [s.kind, s.text])).toEqual([["blocked", "Would not send: no email consent. The run would stop here."]]);
});

test("a wait fast-forwards, and an event wait goes down its timeout path", async () => {
  const flow = def([
    { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 1_440 }, max_days: 90 },
    {
      id: "n_reply001",
      type: "wait",
      wait: { kind: "event", event: "message.replied", timeout_minutes: 15, on_timeout: [task("n_nudge001", "Nudge them")] },
      max_days: 7,
    },
    task("n_after001", "Call them"),
  ]);
  const gate = vi.fn(async () => send);
  const steps = await simulateRun(flow, lookups({ gate }));
  expect(steps.map((s) => [s.nodeId, s.kind, s.text])).toEqual([
    ["n_wait0001", "waiting", "Would wait 1 day, until Mon 10:00 AM America/Chicago."],
    ["n_reply001", "waiting", "Would wait for a reply until Mon 10:15 AM America/Chicago."],
    ["n_reply001", "resumed", "No reply in the test: goes on after 15 minutes."],
    ["n_nudge001", "step_done", 'Would create the task "Nudge them"'],
    ["n_after001", "step_done", 'Would create the task "Call them"'],
    ["", "completed", "The run would end here."],
  ]);
  expect(steps[0]!.detail).toEqual({ until: "2026-10-12T15:00:00.000Z" });
  expect(steps[2]!.reason).toBe("WAIT_TIMEOUT");
});

test("the workflow's closed-day pause holds every step until the business opens", async () => {
  const closedUntil = vi.fn<TestLookups["closedUntil"]>().mockResolvedValueOnce(new Date("2026-10-12T05:00:00Z")).mockResolvedValue(null);
  const steps = await simulateRun(def([task("n_task0001", "Call them")], { pause_on_closed_days: true }), lookups({ closedUntil }));
  expect(steps.slice(0, 2).map((s) => [s.kind, s.reason ?? null, s.text])).toEqual([
    ["held", "CLOSED_DAY", "Would wait until Mon 12:00 AM America/Chicago: the business is closed that day."],
    ["step_done", null, 'Would create the task "Call them"'],
  ]);
});

test("go back steps loop at most their count; an end step ends the run", async () => {
  const flow = def([task("n_task0001", "Try {{contact.first_name}}"), { id: "n_goto0001", type: "go_to", target: "n_task0001", max: 2 }, { id: "n_exit0001", type: "exit" }, task("n_never001", "Never")]);
  const steps = await simulateRun(flow, lookups());
  expect(steps.map((s) => s.nodeId)).toEqual(["n_task0001", "n_goto0001", "n_task0001", "n_goto0001", "n_task0001", "n_goto0001", "n_exit0001"]);
  expect(steps[1]!.text).toBe("Would go back to an earlier step (1 of 2 times).");
  expect(steps[5]!.text).toBe("Would go on: it went back 2 times already.");
  expect(steps.at(-1)).toMatchObject({ kind: "exited", text: "The workflow would end here." });
});

test("a workflow that keeps looping stops the test at 600 steps, which the log keeps; closed days are asked once a day", async () => {
  const goBacks = Array.from({ length: 15 }, (_, i): WorkflowNode => ({ id: `n_back${String(i).padStart(4, "0")}`, type: "go_to", target: "n_reply001", max: 20 }));
  const flow = def(
    [
      { id: "n_reply001", type: "wait", wait: { kind: "event", event: "message.replied", timeout_minutes: 1, on_timeout: [] }, max_days: 1 },
      email("n_mail0001", "Still there?", "Hi {{contact.first_name}}"),
      ...goBacks,
    ],
    { pause_on_closed_days: true },
  );
  // every other question is held a minute, so each pass adds lines faster than it adds visits
  let asked = 0;
  const gate = vi.fn<TestLookups["gate"]>(async (_c, _p, _s, _cc, at) =>
    ++asked % 2 === 1 ? { decision: "hold", reason: "QUIET_HOURS", until: new Date(at.getTime() + 60_000).toISOString() } : send,
  );
  const closedUntil = vi.fn(async () => null);
  const steps = await simulateRun(flow, lookups({ gate, closedUntil }));
  expect(steps.length).toBeLessThanOrEqual(600);
  expect(steps.length).toBeGreaterThan(580);
  expect(steps.at(-1)).toMatchObject({ kind: "paused", reason: "TEST_STOPPED", text: "The test stopped here: the workflow kept looping." });
  expect(closedUntil).toHaveBeenCalledTimes(1); // the whole test stays inside one day of the client's
});

test("nothing is applied: lookups are the only calls", async () => {
  const flow = def(
    [
      { id: "n_branch01", type: "if_else", branches: [{ label: "VIP", when: vip, nodes: [] }], else: [] },
      email("n_mail0001", "Hi", "Hi {{contact.first_name}}"),
      task("n_task0001", "Call"),
      { id: "n_note0001", type: "action", kind: "add_note", params: { text: "Noted" } },
      { id: "n_tag00001", type: "action", kind: "add_tag", params: { tag: "tested" } },
      { id: "n_hook0001", type: "action", kind: "webhook.send", params: { endpoint_id: 4, fields: ["contact.first_name"] } },
    ],
    { pause_on_closed_days: true },
  );
  const l = lookups();
  const steps = await simulateRun(flow, l);
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(l.gate).toHaveBeenCalledTimes(1);
  expect(l.closedUntil).toHaveBeenCalledTimes(1); // before each step like the executor, asked once for the day
  expect(steps.find((s) => s.nodeId === "n_hook0001")?.text).toBe("Would send 1 value to a webhook. Nothing leaves in a test.");
});

test("a send with nothing connected, or a status-only client's copy that names a tool, does not go", async () => {
  const flow = def([email("n_mail0001", "Hi", "Hi {{contact.first_name}}")]);
  const unconnected = await simulateRun(flow, lookups({ canSend: { email: false, sms: false } }));
  expect(unconnected[0]).toMatchObject({ kind: "step_failed", reason: "CONNECTION_MISSING", rendered: { subject: "Hi", body: "Hi Wendy" } });
  const claims = await simulateRun(def([email("n_mail0001", "Our AI reviewed your file", "Hi")]), lookups({ statusOnly: true }));
  expect(claims[0]).toMatchObject({ kind: "step_failed", reason: "CLIENT_COPY_CLAIM", detail: { then: "task" } });
});

test("the test run takes the branch the contact's deal matches", async () => {
  const bigDeal: BranchWhen = { any: [{ all: [{ field: "deal.value_cents", op: "gte", value: 500000 }] }] };
  const flow = def([{ id: "n_branch01", type: "if_else", branches: [{ label: "Big deal", when: bigDeal, nodes: [task("n_big00001", "Call the owner")] }], else: [task("n_small001", "Send the price list")] }]);
  const deal = (value_cents: number) => facts({ deal: { pipeline_key: "sales", stage_key: "new", stage_kind: "open", status: "open", value_cents, created_at: "2026-10-10T15:00:00Z", custom: {} } });
  const big = await simulateRun(flow, lookups({ facts: deal(600000) }));
  expect(big.map((s) => [s.nodeId, s.text])).toEqual([
    ["n_branch01", "Path «Big deal» matches"],
    ["n_big00001", 'Would create the task "Call the owner"'],
    ["", "The run would end here."],
  ]);
  const small = await simulateRun(flow, lookups({ facts: deal(100) }));
  expect(small.map((s) => s.nodeId)).toEqual(["n_branch01", "n_small001", ""]);
  // no deal at all: the condition is not met
  expect((await simulateRun(flow, lookups())).map((s) => s.nodeId)).toEqual(["n_branch01", "n_small001", ""]);
});

// A branch after a wait is decided at the time the run reaches it, in a test as live (step.ts reads facts with the step's own clock).
test("wait 10 days, then if Contact created more than 30 days ago: a contact made 25 days ago takes the path", async () => {
  const old: BranchWhen = { any: [{ all: [{ field: "contact.created_at", op: "older_than_days", value: 30 }] }] };
  const flow = def([
    { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 10 * 1_440 }, max_days: 90 },
    { id: "n_branch01", type: "if_else", branches: [{ label: "Old", when: old, nodes: [task("n_old00001", "Win them back")] }], else: [] },
  ]);
  const made25DaysAgo = facts({ contact: { email: null, phone: null, source: null, tags: [], created_at: new Date(NOW.getTime() - 25 * 86_400_000).toISOString(), custom: {} } });
  const steps = await simulateRun(flow, lookups({ facts: made25DaysAgo }));
  expect(steps.map((s) => [s.nodeId, s.text])).toEqual([
    ["n_wait0001", "Would wait 10 days, until Wed, Oct 21, 10:00 AM America/Chicago."],
    ["n_branch01", "Path «Old» matches"],
    ["n_old00001", 'Would create the task "Win them back"'],
    ["", "The run would end here."],
  ]);
});

// Task 74. "Contact created more than N days ago" after a wait shows the test's clock moved on through it (carry 2): Wendy was made on
// Oct 1, so 11 days have not passed on Sunday Oct 11 and have by Tuesday Oct 13.
const madeMoreThan = (days: number): BranchWhen => ({ any: [{ all: [{ field: "contact.created_at", op: "older_than_days", value: days }] }] });
const ifOld = (days: number): WorkflowNode => ({ id: "n_branch01", type: "if_else", branches: [{ label: "Old", when: madeMoreThan(days), nodes: [task("n_old00001", "Win them back")] }], else: [] });

test("a recurring wait is described in the chosen zone, not computed", async () => {
  const tuesday: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "recurring", weekdays: [2], at: "09:00" }, max_days: 90 };
  // the contact's zone (Los Angeles) by default
  const steps = await simulateRun(def([tuesday, ifOld(11)]), lookups({ zone: "America/Los_Angeles" }));
  expect(steps.map((s) => [s.nodeId, s.kind, s.text])).toEqual([
    ["n_wait0001", "waiting", "Would wait until the next Tuesday at 9:00 AM (contact's time zone)."],
    ["n_branch01", "branch", "Path «Old» matches"],
    ["n_old00001", "step_done", 'Would create the task "Win them back"'],
    ["", "completed", "The run would end here."],
  ]);
  // the log keeps the time the test's clock moved to: Tuesday 9:00 AM in Los Angeles
  expect(steps[0]!.detail).toEqual({ until: "2026-10-13T16:00:00.000Z" });
  // the business's zone (Chicago)
  const business = await simulateRun(def([tuesday], { timezone: "business" }), lookups({ zone: "America/Los_Angeles" }));
  expect(business[0]).toMatchObject({ text: "Would wait until the next Tuesday at 9:00 AM (business's time zone).", detail: { until: "2026-10-13T14:00:00.000Z" } });
  // several days read as one sentence, in order
  const words = async (wait: Record<string, unknown>) =>
    (await simulateRun(def([{ id: "n_wait0001", type: "wait", wait: { kind: "recurring", ...wait }, max_days: 90 } as WorkflowNode]), lookups()))[0]!.text;
  expect(await words({ weekdays: [4, 2], at: "09:00" })).toBe("Would wait until the next Tuesday or Thursday at 9:00 AM (contact's time zone).");
  expect(await words({ weekdays: [1, 3, 5], at: "17:30" })).toBe("Would wait until the next Monday, Wednesday or Friday at 5:30 PM (contact's time zone).");
  expect(await words({ month_days: [15, 1, 22], at: "00:05" })).toBe("Would wait until the next 1st, 15th or 22nd of the month at 12:05 AM (contact's time zone).");
  // longer than its limit: the run would end, as live
  const tooLong = await simulateRun(def([{ id: "n_wait0001", type: "wait", wait: { kind: "recurring", month_days: [28], at: "09:00" }, max_days: 1 }]), lookups());
  expect(tooLong).toEqual([{ nodeId: "n_wait0001", kind: "exited", reason: "WAIT_MAX", text: "The wait would be longer than its limit, so the run would end here." }]);
});

test("a condition wait not met in the test goes down its gave-up-waiting steps", async () => {
  const won: BranchWhen = { any: [{ all: [{ field: "deal.status", op: "eq", value: "won" }] }] };
  const flow = def([
    { id: "n_wait0001", type: "wait", wait: { kind: "conditions", when: won, recheck_minutes: 60, on_timeout: [task("n_gave0001", "Ask why")] }, max_days: 30 },
    ifOld(30),
  ]);
  const notMet = await simulateRun(flow, lookups());
  expect(notMet.map((s) => [s.nodeId, s.kind, s.text])).toEqual([
    ["n_wait0001", "resumed", "Conditions not met in the test: after 30 days it goes down the 'gave up waiting' steps."],
    ["n_gave0001", "step_done", 'Would create the task "Ask why"'],
    // the give-up steps rejoin the main line, 30 days later on the test's clock: Wendy was made 40 days before
    ["n_branch01", "branch", "Path «Old» matches"],
    ["n_old00001", "step_done", 'Would create the task "Win them back"'],
    ["", "completed", "The run would end here."],
  ]);
  expect(notMet[0]).toMatchObject({ reason: "WAIT_TIMEOUT", detail: { until: "2026-11-10T15:00:00.000Z" } });
  // met: it goes on at once, and the clock stays
  const deal = { pipeline_key: "sales", stage_key: "won", stage_kind: "won", status: "won", value_cents: 100, created_at: "2026-10-10T15:00:00Z", custom: {} };
  const met = await simulateRun(flow, lookups({ facts: facts({ deal }) }));
  expect(met.map((s) => [s.nodeId, s.kind, s.text])).toEqual([
    ["n_wait0001", "resumed", "Conditions met: goes on."],
    ["n_branch01", "branch", "No path matches: goes to Otherwise"],
    ["", "completed", "The run would end here."],
  ]);
  expect(met[0]!.reason).toBe("CONDITION_WAIT");
  // with no steps of its own for giving up, it goes on; EN18: a timeout in minutes decides when
  const plain = await simulateRun(def([{ id: "n_wait0001", type: "wait", wait: { kind: "conditions", when: won, recheck_minutes: 60, timeout_minutes: 120, on_timeout: [] }, max_days: 30 }]), lookups());
  expect(plain[0]).toMatchObject({ text: "Conditions not met in the test: after 2 hours it goes on.", detail: { until: "2026-10-11T17:00:00.000Z" } });
});

test("a test run has no trigger: a condition on it is not met, and the step says so", async () => {
  const byForm: BranchWhen = { any: [{ all: [{ field: "run.trigger", op: "eq", value: "t_manual01" }] }] };
  const flow = def([{ id: "n_branch01", type: "if_else", branches: [{ label: "From the form", when: byForm, nodes: [] }], else: [] }]);
  const steps = await simulateRun(flow, lookups());
  expect(steps[0]).toMatchObject({ kind: "branch", detail: { branch: "else" }, text: "No path matches: goes to Otherwise. No trigger in a test run." });
});

// Task 81: the workflow's sending hours hold a message (never an internal step) until they open, in the workflow's zone
test("a send outside the workflow's sending hours waits for them; a task before it does not", async () => {
  const window = { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" };
  const gate = vi.fn(async () => send);
  const steps = await simulateRun(def([task("n_task0001", "Call"), email("n_mail0001", "Hi", "Hello")], { send_window: window }), lookups({ gate }));
  expect(steps.map((s) => [s.nodeId, s.kind, s.reason ?? null])).toEqual([
    ["n_task0001", "step_done", null],
    ["n_mail0001", "held", "SEND_WINDOW"],
    ["n_mail0001", "step_done", null],
    ["", "completed", null],
  ]);
  expect(steps[1]!.text).toBe("Would wait for this workflow's sending hours (Mon–Fri 9:00 AM–5:00 PM, contact's time zone).");
  expect(steps[1]!.detail).toEqual({ until: "2026-10-12T14:00:00.000Z" }); // Monday 9:00 AM in Chicago
  expect(gate).toHaveBeenCalledWith("email", "transactional", false, null, new Date("2026-10-12T14:00:00.000Z"), "Hello"); // the body: Ruling EN970
  // the business's zone; inside the window nothing waits
  const business = await simulateRun(def([email("n_mail0001", "Hi", "Hello")], { send_window: window, timezone: "business" }), lookups({ zone: "America/Los_Angeles" }));
  expect(business[0]!.text).toBe("Would wait for this workflow's sending hours (Mon–Fri 9:00 AM–5:00 PM, business's time zone).");
  expect(business[0]!.detail).toEqual({ until: "2026-10-12T14:00:00.000Z" });
  const open = await simulateRun(def([email("n_mail0001", "Hi", "Hello")], { send_window: { ...window, weekdays: [0] } }), lookups());
  expect(open.map((s) => s.kind)).toEqual(["step_done", "completed"]);
});

// Task 81 review M2: a gate hold that moves the time outside the sending hours waits for them again, as the live run would
test("quiet hours that end outside the sending hours wait for the next opening", async () => {
  const window = { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" };
  // Monday 9:00 AM Chicago: held by quiet hours until 6:00 PM (outside the window); then it may send
  const gate = vi.fn<TestLookups["gate"]>().mockResolvedValueOnce({ decision: "hold", reason: "QUIET_HOURS", until: "2026-10-12T23:00:00.000Z" }).mockResolvedValue(send);
  const steps = await simulateRun(def([email("n_mail0001", "Hi", "Hello")], { send_window: window }), lookups({ gate }));
  expect(steps.map((s) => [s.kind, s.reason ?? null, s.detail?.until ?? null])).toEqual([
    ["held", "SEND_WINDOW", "2026-10-12T14:00:00.000Z"],
    ["held", "QUIET_HOURS", "2026-10-12T23:00:00.000Z"],
    ["held", "SEND_WINDOW", "2026-10-13T14:00:00.000Z"],
    ["step_done", null, null],
    ["completed", null, null],
  ]);
  expect(gate).toHaveBeenLastCalledWith("email", "transactional", false, null, new Date("2026-10-13T14:00:00.000Z"), "Hello");
});

// Task 81 review M1: the from-name shows in the inbox, so a status-only client's from-name passes the same copy rules as the subject
test("a funding client's from-name with a claim is refused like the same words in the subject", async () => {
  const claim = "Guaranteed Approval Team";
  const inSubject = await simulateRun(def([email("n_mail0001", claim, "Hello")]), lookups({ statusOnly: true }));
  const stepName = await simulateRun(def([email("n_mail0001", "Your file", "Hello", { params: { subject: "Your file", body: "Hello", from_name: claim } })]), lookups({ statusOnly: true }));
  const workflowName = await simulateRun(def([email("n_mail0001", "Your file", "Hello")], { sender: { from_name: claim } }), lookups({ statusOnly: true }));
  for (const steps of [inSubject, stepName, workflowName]) expect(steps[0]).toMatchObject({ kind: "step_failed", reason: "CLIENT_COPY_CLAIM", detail: { then: "task" } });
  // the content gate too (any client): a revenue promise in the from-name
  const promise = await simulateRun(def([email("n_mail0001", "Your file", "Hello")], { sender: { from_name: "Double your revenue" } }), lookups());
  const subjectPromise = await simulateRun(def([email("n_mail0001", "Double your revenue", "Hello")]), lookups());
  expect(promise[0]).toMatchObject({ kind: "step_failed", reason: subjectPromise[0]!.reason });
});

// Task 30 fix round 1 (EN146): as the executor, a text about a visit the gate would hold to the visit's start or later is not held: its
// email goes now, or with no email the step is skipped
test("a visit's text held past the visit's start would send its email now, or be skipped without one", async () => {
  const visit = { ...context, appointment: { starts_at: "2026-10-11T16:00:00Z" } };
  const quiet: GateDecision = { decision: "hold", reason: "QUIET_HOURS", until: "2026-10-11T17:00:00Z" };
  const gate = vi.fn(async (channel: "sms" | "email") => (channel === "sms" ? quiet : send));
  const withEmail = text("n_text0001", "See you soon", { content_class: "appointment", params: { body: "See you soon", email_fallback: { subject: "See you", body: "See you soon" } } });
  const steps = await simulateRun(def([withEmail]), lookups({ gate, context: visit }));
  expect(steps[0]).toMatchObject({ kind: "blocked", reason: "VISIT_STARTS_FIRST", detail: { channel: "sms", then: "email" } });
  expect(steps[1]).toMatchObject({ kind: "step_done", detail: { channel: "email" } });
  expect(steps.some((s) => s.kind === "held")).toBe(false);

  const alone = await simulateRun(def([text("n_text0001", "See you soon", { content_class: "appointment" })]), lookups({ gate, context: visit }));
  expect(alone[0]).toMatchObject({ kind: "skipped", reason: "VISIT_STARTS_FIRST", text: "Skipped: the visit starts before texts may go." });

  // a hold that ends before the visit still holds
  const early = vi.fn(async () => ({ decision: "hold", reason: "QUIET_HOURS", until: "2026-10-11T15:30:00Z" }) as GateDecision);
  const held = await simulateRun(def([text("n_text0001", "See you soon", { content_class: "appointment" })]), lookups({ gate: early, context: visit }));
  expect(held[0]).toMatchObject({ kind: "held", reason: "QUIET_HOURS" });
});

// Task 30 fix round 2: only a visit still ahead counts (N1), and the workflow's own sending hours count too (EN146 scope)
test("a passed visit leaves a hold as it was, and sending hours that open after a visit ahead skip its text", async () => {
  const quiet: GateDecision = { decision: "hold", reason: "QUIET_HOURS", until: "2026-10-12T14:00:00Z" };
  const after = await simulateRun(
    def([text("n_text0001", "Thanks for your visit", { content_class: "appointment" })]),
    lookups({ gate: vi.fn(async () => quiet), context: { ...context, appointment: { starts_at: "2026-10-11T14:00:00Z" } } }),
  );
  expect(after[0]).toMatchObject({ kind: "held", reason: "QUIET_HOURS" });

  const window = { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" }; // opens Monday 14:00 UTC; the visit is Sunday 16:00 UTC
  const steps = await simulateRun(
    def([text("n_text0001", "See you soon", { content_class: "appointment" })], { send_window: window }),
    lookups({ context: { ...context, appointment: { starts_at: "2026-10-11T16:00:00Z" } } }),
  );
  expect(steps[0]).toMatchObject({ kind: "skipped", reason: "VISIT_STARTS_FIRST", text: "Skipped: the visit starts before texts may go." });
});

// Task 32: the test run says the run would wait for a person, then goes on as if approved
test("an approval waits for a person in words, and the test goes on as if approved", async () => {
  const flow = def([
    { id: "n_appr0001", type: "approval", approver: { role: "owner_or_admin" }, reviews: [], timeout_hours: 72, on_timeout: [] },
    task("n_after001", "After"),
  ]);
  const steps = await simulateRun(flow, lookups());
  expect(steps.map((s) => [s.nodeId, s.kind, s.text])).toEqual([
    ["n_appr0001", "waiting", "Would wait up to 3 days for an owner or admin to approve. The test goes on as if approved."],
    ["n_after001", "step_done", 'Would create the task "After"'],
    ["", "completed", "The run would end here."],
  ]);
});

// Task 33: a test never calls the AI; a draft's later steps read a sample in its place
test("an AI draft is never written in a test, and the steps after it read a sample", async () => {
  const flow = def([
    { id: "n_draft001", type: "action", kind: "ai_draft", params: { name: "reply", instructions: "Thank them.", inputs: [] } },
    { id: "n_appr0001", type: "approval", approver: { role: "owner_or_admin" }, reviews: ["reply"], timeout_hours: 72, on_timeout: [] },
    task("n_after001", "Check {{draft.reply}}"),
  ]);
  const steps = await simulateRun(flow, lookups());
  expect(steps.map((s) => [s.nodeId, s.kind, s.text])).toEqual([
    ["n_draft001", "step_done", 'Would draft "reply" for a person to approve. A test never uses the AI.'],
    ["n_appr0001", "waiting", "Would wait up to 3 days for an owner or admin to approve. The test goes on as if approved."],
    ["n_after001", "step_done", `Would create the task "Check A sample of the AI's draft"`],
    ["", "completed", "The run would end here."],
  ]);
});

test("a block in the test run never says it tries again (C142 a)", async () => {
  const steps = await simulateRun(def([text("n_text0001", "Hi")]), lookups({ gate: vi.fn(async (): Promise<GateDecision> => ({ decision: "block", reason: "DB_40001", fallback: "none", first_sms: false })) }));
  expect(steps[0]).toMatchObject({ kind: "blocked", text: "Would not send: the database was busy. The run goes on." });
});

// Task C200 fix round 1 (M2, EN422): a message whose every line drops (here the pay link's sentence, with no payment link) is skipped as the
// engine skips it, never shown as sent empty
test("a message left with nothing once a link's sentence drops is skipped, as the engine skips it", async () => {
  const steps = await simulateRun(def([email("n_mail0001", "Your invoice", "Pay here: {{invoice.pay_link}}"), task("n_after001", "Call")]), lookups());
  expect(steps.map((s) => [s.nodeId, s.kind, s.reason ?? null, s.text])).toEqual([
    ["n_mail0001", "skipped", "NOTHING_LEFT", "Skipped: nothing is left to send once the sentences with links it cannot give are left out."],
    ["n_after001", "step_done", null, 'Would create the task "Call"'],
    ["", "completed", null, "The run would end here."],
  ]);
});
