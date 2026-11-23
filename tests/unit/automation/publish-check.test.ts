import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { TRIGGERS } from "@/lib/automation/catalog";
import type { BranchWhen, Condition } from "@/lib/automation/conditions";
import { GOAL_EVENTS, parseDefinition, type WorkflowDefinition, type WorkflowNode } from "@/lib/automation/definition";
import { publishErrors, RUN_CHECKS } from "@/lib/automation/publish-check";
import { defineTrigger } from "@/lib/automation/registry";

// publishErrors reads the registry. These specs exist only while this file runs: a call trigger and an event with values (neither is
// registered yet).
const temporary = [
  defineTrigger({ kind: "test.call", connector: "core", label: "A call", subjects: ["contact"], params: z.strictObject({}), call: true, fields: [], describe: () => "A call comes in" }),
  defineTrigger({ kind: "test.paid", connector: "core", label: "A payment", subjects: ["contact"], params: z.strictObject({}), vars: ["amount"], fields: [], describe: () => "A payment arrives" }),
];
beforeAll(() => {
  TRIGGERS.push(...temporary);
});
afterAll(() => {
  for (const spec of temporary) TRIGGERS.splice(TRIGGERS.indexOf(spec), 1);
});

type Action = Extract<WorkflowNode, { type: "action" }>;
const send = (id: string, body: string, extra: Partial<Action> = {}): WorkflowNode => ({ id, type: "action", kind: "send_email", params: { subject: "Hello", body }, purpose: "transactional", ...extra });
const text = (id: string, body: string, extra: Partial<Action> = {}): WorkflowNode => ({ id, type: "action", kind: "send_sms", params: { body }, purpose: "transactional", ...extra });
const task = (id: string, title = "Call"): WorkflowNode => ({ id, type: "action", kind: "create_task", params: { title } });
const draft = (id: string, name: string): WorkflowNode => ({ id, type: "action", kind: "ai_draft", params: { name, instructions: "Thank them", inputs: [] } });
const reply = (id: string, text: string): WorkflowNode => ({ id, type: "action", kind: "gbp.reply", params: { text } });
const approval = (id: string, reviews: string[], on_timeout: WorkflowNode[] = []): WorkflowNode => ({ id, type: "approval", approver: { role: "owner_or_admin" }, reviews, timeout_hours: 24, on_timeout });
const pause = (id: string, minutes: number, max_days = 90): WorkflowNode => ({ id, type: "wait", wait: { kind: "duration", minutes }, max_days });
const businessDays = (id: string, days: number, max_days: number): WorkflowNode => ({ id, type: "wait", wait: { kind: "business_days", days }, max_days });
const outreach = (id: string, name: string, step: number): WorkflowNode => ({ id, type: "action", kind: "ai_draft", params: { name, mode: "outreach", step } });
const eventWait = (id: string, event: string, on_timeout: WorkflowNode[] = []): WorkflowNode => ({ id, type: "wait", wait: { kind: "event", event, on_timeout }, max_days: 90 });
const exit = (id: string): WorkflowNode => ({ id, type: "exit" });
const goTo = (id: string, target: string): WorkflowNode => ({ id, type: "go_to", target, max: 3 });
const ifElse = (id: string, branches: WorkflowNode[][], elseNodes: WorkflowNode[] = [], when: BranchWhen = { any: [{ all: [] }] }): WorkflowNode => ({
  id,
  type: "if_else",
  branches: branches.map((nodes, i) => ({ label: `Branch ${i + 1}`, when, nodes })),
  else: elseNodes,
});
// An A/B split: one path per share, each with the steps given for it (none by default)
const split = (id: string, percents: number[], steps: WorkflowNode[][] = []): WorkflowNode => ({
  id,
  type: "split",
  paths: percents.map((percent, i) => ({ id: `p_path000${i}`, label: `Path ${String.fromCharCode(65 + i)}`, percent, nodes: steps[i] ?? [] })),
});
const condition = (field: string, op: Condition["op"], value?: string | number): BranchWhen => ({ any: [{ all: [{ field, op, ...(value === undefined ? {} : { value }) }] }] });
const conditionWait = (id: string, when: BranchWhen): WorkflowNode => ({ id, type: "wait", wait: { kind: "conditions", when, recheck_minutes: 60, on_timeout: [] }, max_days: 30 });
const trigger = (id: string, kind: string, params: unknown = {}) => ({ id, kind, params });
const def = (nodes: WorkflowNode[], extra: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({
  schema: 1,
  triggers: [trigger("t_new0001", "contact.created")],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
  ...extra,
});
const settings = (subject: WorkflowDefinition["settings"]["subject"]): WorkflowDefinition["settings"] => ({ subject, reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false });

type Expected = { nodeId: string | null; code: string }[];
const one = (nodeId: string | null, code: string): Expected => [{ nodeId, code }];

const PUBLISH_CASES: [string, WorkflowDefinition, Expected][] = [
  // UNKNOWN_PLACEHOLDER
  ["UNKNOWN_PLACEHOLDER: a key that is not in the registry", def([send("n_send001", "Hi {{contact.nickname}}")]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: a key in the subject line", def([send("n_send001", "Hi", { params: { subject: "News for {{ owner.nick }}", body: "Hi" } })]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: a key in the task title", def([task("n_task001", "Call {{contact.surname}}")]), one("n_task001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: an empty {{}}", def([send("n_send001", "Hi {{}}")]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: a draft no earlier step made", def([send("n_send001", "{{draft.reply}}")]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: a draft made later", def([send("n_send001", "{{draft.reply}}"), draft("n_draft01", "reply")]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: a draft made in another branch", def([ifElse("n_if00001", [[draft("n_draft01", "reply")]]), send("n_send001", "{{draft.reply}}")]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: an event value the trigger does not carry", def([send("n_send001", "Paid {{event.amount}}")]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  [
    "UNKNOWN_PLACEHOLDER: an event value only one of the triggers carries",
    def([send("n_send001", "Paid {{event.amount}}")], { triggers: [trigger("t_paid001", "test.paid"), trigger("t_new0001", "contact.created")] }),
    one("n_send001", "UNKNOWN_PLACEHOLDER"),
  ],
  // Task 30 (carry 2): a text's email fallback is read like an email step's subject and body
  ["UNKNOWN_PLACEHOLDER: a key in a text's email fallback", def([text("n_text001", "Hi", { params: { body: "Hi", email_fallback: { subject: "Hi", body: "Hi {{contact.nickname}}" } } })]), one("n_text001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: stray braces in a text's email fallback subject", def([text("n_text001", "Hi", { params: { body: "Hi", email_fallback: { subject: "Hi {{contact.first_name}", body: "Hi" } } })]), one("n_text001", "UNKNOWN_PLACEHOLDER")],
  [
    "AI_NEEDS_APPROVAL: a draft sent with no approval in a text's email fallback",
    def([draft("n_draft01", "reply"), text("n_text001", "Hi", { params: { body: "Hi", email_fallback: { subject: "Hi", body: "{{draft.reply}}" } } })]),
    one("n_text001", "AI_NEEDS_APPROVAL"),
  ],
  // PURPOSE_MISSING
  ["PURPOSE_MISSING: an email with no purpose", def([send("n_send001", "Hi", { purpose: undefined })]), one("n_send001", "PURPOSE_MISSING")],
  ["PURPOSE_MISSING: a text with no purpose", def([text("n_text001", "Hi", { purpose: undefined })]), one("n_text001", "PURPOSE_MISSING")],
  ["PURPOSE_MISSING: a send inside a branch", def([ifElse("n_if00001", [[send("n_send001", "Hi", { purpose: undefined })]])]), one("n_send001", "PURPOSE_MISSING")],
  // WAIT_TOO_LONG
  ["WAIT_TOO_LONG: a duration past the default 90 days", def([pause("n_wait001", 91 * 1440)]), one("n_wait001", "WAIT_TOO_LONG")],
  ["WAIT_TOO_LONG: a duration past a short limit", def([pause("n_wait001", 3 * 1440, 2)]), one("n_wait001", "WAIT_TOO_LONG")],
  // GOTO_TARGET
  ["GOTO_TARGET: a target that comes later", def([ifElse("n_if00001", [[goTo("n_goto001", "n_task001")]]), task("n_task001")]), one("n_goto001", "GOTO_TARGET")],
  ["GOTO_TARGET: a target that does not exist", def([task("n_task001"), goTo("n_goto001", "n_gone001")]), one("n_goto001", "GOTO_TARGET")],
  ["GOTO_TARGET: a step going to itself", def([task("n_task001"), goTo("n_goto001", "n_goto001")]), one("n_goto001", "GOTO_TARGET")],
  ["GOTO_TARGET: a goal going to a step that does not exist", def([task("n_task001")], { goals: [{ on: "payment.received", then: { go_to: "n_gone001" } }] }), one(null, "GOTO_TARGET")],
  // UNREACHABLE
  ["UNREACHABLE: a step after an exit", def([exit("n_exit001"), task("n_task001")]), one("n_exit001", "UNREACHABLE")],
  ["a step after a go_to is reachable (EN22: past its max the go_to takes the next step), so no error", def([task("n_task001"), goTo("n_goto001", "n_task001"), task("n_task002")]), []],
  ["UNREACHABLE: a step after an exit inside a branch", def([ifElse("n_if00001", [[exit("n_exit001"), task("n_task001")]])]), one("n_exit001", "UNREACHABLE")],
  ["UNREACHABLE: a step after an exit inside a timeout list", def([approval("n_appr001", [], [exit("n_exit001"), task("n_task001")])]), one("n_exit001", "UNREACHABLE")],
  // AI_NEEDS_APPROVAL
  ["AI_NEEDS_APPROVAL: a draft sent with no approval", def([draft("n_draft01", "reply"), send("n_send001", "{{draft.reply}}")]), one("n_send001", "AI_NEEDS_APPROVAL")],
  // ledger l.59 (Task 33): a step that is not a text or an email but reaches the public, a Google review reply
  ["AI_NEEDS_APPROVAL: a draft posted as a review reply with no approval", def([draft("n_draft01", "reply"), reply("n_rply001", "{{draft.reply}}")]), one("n_rply001", "AI_NEEDS_APPROVAL")],
  ["AI_NEEDS_APPROVAL: an approval of another draft", def([draft("n_draft01", "reply"), draft("n_draft02", "nudge"), approval("n_appr001", ["nudge"]), send("n_send001", "{{draft.reply}}")]), one("n_send001", "AI_NEEDS_APPROVAL")],
  ["AI_NEEDS_APPROVAL: an approval that comes after the send", def([draft("n_draft01", "reply"), send("n_send001", "{{draft.reply}}"), approval("n_appr001", ["reply"])]), one("n_send001", "AI_NEEDS_APPROVAL")],
  [
    "AI_NEEDS_APPROVAL: an approval on another path",
    def([draft("n_draft01", "reply"), ifElse("n_if00001", [[approval("n_appr001", ["reply"])]]), send("n_send001", "{{draft.reply}}")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: a draft written again after it was approved",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), draft("n_draft02", "reply"), send("n_send001", "{{draft.reply}}")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  ["AI_NEEDS_APPROVAL: a text sent from inside an event wait's timeout list", def([draft("n_draft01", "reply"), eventWait("n_wait001", "message.replied", [text("n_text001", "{{draft.reply}}")])]), one("n_text001", "AI_NEEDS_APPROVAL")],
  // AI_NEEDS_APPROVAL, fix round 1 (I1): a new draft of the same name anywhere inside a container, not just before the send
  [
    "AI_NEEDS_APPROVAL: a draft written again inside a branch",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), ifElse("n_if00001", [[draft("n_draft02", "reply")]]), send("n_send001", "{{draft.reply}}")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: a draft written again in the else list",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), ifElse("n_if00001", [[task("n_task001")]], [draft("n_draft02", "reply")]), send("n_send001", "{{draft.reply}}")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: a draft written again in an on_fail path",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), { ...task("n_task001"), on_fail: { mode: "path", nodes: [draft("n_draft02", "reply")] } } as WorkflowNode, send("n_send001", "{{draft.reply}}")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: a draft written again in an event wait timeout list",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), eventWait("n_wait001", "message.replied", [draft("n_draft02", "reply")]), send("n_send001", "{{draft.reply}}")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: a draft written again two levels down",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), ifElse("n_if00001", [[ifElse("n_if00002", [[draft("n_draft02", "reply")]])]]), send("n_send001", "{{draft.reply}}")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: a draft written again in the approval own timeout list",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"], [draft("n_draft02", "reply")]), send("n_send001", "{{draft.reply}}")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  // AIO-1 Part B fix round 1 (correctness L2): an approval whose reviewed draft a run can arrive without (AP008 would leave it undecidable)
  [
    "APPROVAL_DRAFT_MISSING: the draft is written on one branch only",
    def([ifElse("n_if00001", [[draft("n_draft01", "reply")]]), approval("n_appr001", ["reply"])]),
    one("n_appr001", "APPROVAL_DRAFT_MISSING"),
  ],
  ["APPROVAL_DRAFT_MISSING: no step writes the draft", def([approval("n_appr001", ["reply"])]), one("n_appr001", "APPROVAL_DRAFT_MISSING")],
  ["APPROVAL_DRAFT_MISSING: the draft is written after the approval", def([approval("n_appr001", ["reply"]), draft("n_draft01", "reply")]), one("n_appr001", "APPROVAL_DRAFT_MISSING")],
  ["control: an approval in a branch after that branch's draft", def([ifElse("n_if00001", [[draft("n_draft01", "reply"), approval("n_appr001", ["reply"])]])]), []],
  ["control: an approval that reviews no draft", def([approval("n_appr001", [])]), []],
  // AIO-1 Part B fix round 2 (re-review note): a draft every branch writes counts after the join; a branch that ends the run counts as having it
  [
    "join: good review gets a thank-you draft, a bad one an apology, then one approval, then the reply is posted",
    def([
      ifElse("n_if00001", [[draft("n_draft01", "reply")]], [draft("n_draft02", "reply")], condition("review.rating", "gte", 4)),
      approval("n_appr001", ["reply"]),
      reply("n_rply001", "{{draft.reply}}"),
    ]),
    [],
  ],
  ["join: every path of a split writes it", def([split("n_split01", [50, 50], [[draft("n_draft01", "reply")], [draft("n_draft02", "reply")]]), approval("n_appr001", ["reply"])]), []],
  ["join: a branch that ends the run counts as having it", def([ifElse("n_if00001", [[exit("n_exit001")]], [draft("n_draft01", "reply")]), approval("n_appr001", ["reply"])]), []],
  [
    "join: a draft two levels down on every path",
    def([ifElse("n_if00001", [[ifElse("n_if00002", [[draft("n_draft01", "reply")]], [draft("n_draft02", "reply")])]], [draft("n_draft03", "reply")]), approval("n_appr001", ["reply"])]),
    [],
  ],
  [
    "join: one branch without it is still refused, and so is its placeholder",
    def([ifElse("n_if00001", [[draft("n_draft01", "reply")]], [task("n_task001")]), approval("n_appr001", ["reply"]), reply("n_rply001", "{{draft.reply}}")]),
    [{ nodeId: "n_appr001", code: "APPROVAL_DRAFT_MISSING" }, { nodeId: "n_rply001", code: "UNKNOWN_PLACEHOLDER" }],
  ],
  [
    "join: a placeholder after the join is known now, and still needs its approval (approved stays strict)",
    def([ifElse("n_if00001", [[draft("n_draft01", "reply"), approval("n_appr001", ["reply"])]], [draft("n_draft02", "reply"), approval("n_appr002", ["reply"])]), reply("n_rply001", "{{draft.reply}}")]),
    one("n_rply001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "control: a draft of another name written inside a branch leaves the approval standing",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), ifElse("n_if00001", [[draft("n_draft02", "other")]]), send("n_send001", "{{draft.reply}}")]),
    [],
  ],
  // AI_NEEDS_APPROVAL, fix round 1 (I2): a jump lands on a step without passing the approval before it
  [
    "AI_NEEDS_APPROVAL: (A) a go_to into a branch, to the send that follows the approval there",
    def([draft("n_draft01", "reply"), ifElse("n_if00001", [[approval("n_appr001", ["reply"]), send("n_send001", "{{draft.reply}}")]]), goTo("n_goto001", "n_send001")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: (B) a go_to back to a send, with a new draft written after it",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), send("n_send001", "{{draft.reply}}"), draft("n_draft02", "reply"), goTo("n_goto001", "n_send001")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: (C) a goal that jumps to the send",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), send("n_send001", "{{draft.reply}}")], { goals: [{ on: "message.replied", then: { go_to: "n_send001" } }] }),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: (D) a go_to into a branch that comes before a send after the if/else (the rejoin)",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), ifElse("n_if00001", [[task("n_task001")]]), send("n_send001", "{{draft.reply}}"), goTo("n_goto001", "n_task001")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: (E) a go_to to a step two levels down, then a send after the outer if/else",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), ifElse("n_if00001", [[ifElse("n_if00002", [[task("n_task001")]])]]), send("n_send001", "{{draft.reply}}"), goTo("n_goto001", "n_task001")]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "AI_NEEDS_APPROVAL: (F) a go_to to the if/else itself clears the approval for the steps inside it and after it",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), ifElse("n_if00001", [[send("n_send001", "{{draft.reply}}")]]), send("n_send002", "{{draft.reply}}"), goTo("n_goto001", "n_if00001")]),
    [...one("n_send001", "AI_NEEDS_APPROVAL"), ...one("n_send002", "AI_NEEDS_APPROVAL")],
  ],
  [
    "control: a go_to to a step before the draft keeps the approval, because the jump passes the approval again",
    def([task("n_task001"), draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), send("n_send001", "{{draft.reply}}"), goTo("n_goto001", "n_task001")]),
    [],
  ],
  // Task R6b-2 (EN428 C3, C10): an outreach draft writes its body and its subject; step 1's is the lead's first email, approved with the
  // lead, so it needs no approval step; steps 2 and 3 do
  [
    "control: an outreach step 1 sends its approved first email with no approval step",
    def([outreach("n_draft01", "first", 1), send("n_send001", "{{draft.first}}", { params: { subject: "{{draft.first_subject}}", body: "{{draft.first}}" } })]),
    [],
  ],
  [
    "AI_NEEDS_APPROVAL: an outreach step 2 sent with no approval, body and subject",
    def([outreach("n_draft01", "second", 2), send("n_send001", "{{draft.second}}", { params: { subject: "{{draft.second_subject}}", body: "{{draft.second}}" } })]),
    one("n_send001", "AI_NEEDS_APPROVAL"),
  ],
  [
    "control: an outreach step 2 approved, body and subject",
    def([outreach("n_draft01", "second", 2), approval("n_appr001", ["second", "second_subject"]), send("n_send001", "{{draft.second}}", { params: { subject: "{{draft.second_subject}}", body: "{{draft.second}}" } })]),
    [],
  ],
  ["WAIT_TOO_LONG: 4 business days can last 6 calendar days, past a 6-day limit", def([businessDays("n_wait001", 4, 6)]), one("n_wait001", "WAIT_TOO_LONG")],
  ["control: 4 business days within a 7-day limit", def([businessDays("n_wait001", 4, 7)]), []],
  [
    "control: a go_to to the draft keeps the approval",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), send("n_send001", "{{draft.reply}}"), goTo("n_goto001", "n_draft01")]),
    [],
  ],
  [
    "control: a goal that jumps to the draft, or to the approval, keeps the approval for the send",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), send("n_send001", "{{draft.reply}}")], {
      goals: [
        { on: "message.replied", then: { go_to: "n_appr001" } },
        { on: "payment.received", then: { go_to: "n_draft01" } },
      ],
    }),
    [],
  ],
  [
    "control: a jump target in a branch after the send does not touch the send",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), send("n_send001", "{{draft.reply}}"), ifElse("n_if00001", [[task("n_task001")]]), goTo("n_goto001", "n_task001")]),
    [],
  ],
  // Broken braces (fix round 1, m1)
  ["UNKNOWN_PLACEHOLDER: a placeholder missing its closing brace", def([send("n_send001", "Hi {{contact.first_name},")]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: a placeholder inside a placeholder", def([send("n_send001", "{{contact.{{business.name}}}}")]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: a closing brace pair with no opening", def([send("n_send001", "Hi contact.first_name}}")]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: an opening brace pair never closed, in the subject", def([send("n_send001", "Hi", { params: { subject: "Hello {{ owner.name", body: "Hi" } })]), one("n_send001", "UNKNOWN_PLACEHOLDER")],
  ["UNKNOWN_PLACEHOLDER: broken braces in a task title", def([task("n_task001", "Call {{contact.first_name}")]), one("n_task001", "UNKNOWN_PLACEHOLDER")],
  ["control: single braces are plain text", def([send("n_send001", "Call {us} at {{business.phone}} or {text}")]), []],
  // APPROVAL_TIMEOUT_SENDS
  ["APPROVAL_TIMEOUT_SENDS: a send in the timeout list", def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"], [send("n_send001", "Sorry for the wait")])]), one("n_appr001", "APPROVAL_TIMEOUT_SENDS")],
  ["APPROVAL_TIMEOUT_SENDS: a text in the timeout list", def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"], [text("n_text001", "Sorry for the wait")])]), one("n_appr001", "APPROVAL_TIMEOUT_SENDS")],
  [
    "APPROVAL_TIMEOUT_SENDS: a send deeper in the timeout list, reported once for the approval",
    def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"], [ifElse("n_if00001", [[send("n_send001", "Sorry")], [text("n_text001", "Sorry")]])])]),
    one("n_appr001", "APPROVAL_TIMEOUT_SENDS"),
  ],
  // APPROVAL_TIMEOUT_JOINS (Task 32): a timed-out approval's steps end the run; going back would reach the main line unapproved
  ["APPROVAL_TIMEOUT_JOINS: a go_to in the timeout list", def([task("n_task001"), approval("n_appr001", [], [goTo("n_goto001", "n_task001")])]), one("n_goto001", "APPROVAL_TIMEOUT_JOINS")],
  [
    "APPROVAL_TIMEOUT_JOINS: a go_to deeper in the timeout list",
    def([task("n_task001"), approval("n_appr001", [], [ifElse("n_if00001", [[goTo("n_goto001", "n_task001")]])])]),
    one("n_goto001", "APPROVAL_TIMEOUT_JOINS"),
  ],
  ["control: a task in the timeout list", def([approval("n_appr001", [], [task("n_task001")]), task("n_task002")]), []],
  // Task 92 C21 (T32 review M4): a goal can fire while a run is in a timed-out approval's steps, so its go_to may not lead out of them
  [
    "APPROVAL_TIMEOUT_JOINS: a goal's go_to in a workflow with a timed-out approval's steps",
    def([task("n_task001"), approval("n_appr001", [], [task("n_task002")]), task("n_task003")], { goals: [{ on: "payment.received", then: { go_to: "n_task003" } }] }),
    one(null, "APPROVAL_TIMEOUT_JOINS"),
  ],
  ["control: a goal's go_to with an approval that has no timeout steps", def([task("n_task001"), approval("n_appr001", []), task("n_task003")], { goals: [{ on: "payment.received", then: { go_to: "n_task003" } }] }), []],
  // CALL_TRIGGER_SMS
  ["CALL_TRIGGER_SMS: a text in a workflow a call starts", def([text("n_text001", "Thanks for calling")], { triggers: [trigger("t_call0001", "test.call")] }), one("n_text001", "CALL_TRIGGER_SMS")],
  [
    "CALL_TRIGGER_SMS: a call is one of several triggers",
    def([text("n_text001", "Thanks")], { triggers: [trigger("t_new0001", "contact.created"), trigger("t_call0001", "test.call")] }),
    one("n_text001", "CALL_TRIGGER_SMS"),
  ],
  // Task 93 (EN179): the missed-call reply, a transactional text in a workflow that only Missed call starts, may be published
  ["control: a transactional text in a workflow only a missed call starts", def([text("n_text001", "Sorry we missed your call")], { triggers: [trigger("t_miss0001", "call.missed")] }), []],
  [
    "CALL_TRIGGER_SMS: a marketing text after a missed call",
    def([text("n_text001", "Sale today", { purpose: "marketing" })], { triggers: [trigger("t_miss0001", "call.missed")] }),
    one("n_text001", "CALL_TRIGGER_SMS"),
  ],
  [
    "CALL_TRIGGER_SMS: Missed call beside another trigger",
    def([text("n_text001", "Thanks")], { triggers: [trigger("t_miss0001", "call.missed"), trigger("t_new0001", "contact.created")] }),
    one("n_text001", "CALL_TRIGGER_SMS"),
  ],
  // EN197 (review M3): the missed-call reply is one text, before any wait
  [
    "CALL_TRIGGER_SMS: a second text after a missed call",
    def([task("n_task001"), text("n_text001", "Sorry"), text("n_text002", "Still there?")], { triggers: [trigger("t_miss0001", "call.missed")] }),
    one("n_text002", "CALL_TRIGGER_SMS"),
  ],
  [
    "CALL_TRIGGER_SMS: the missed-call reply after a wait",
    def([pause("n_wait0001", 20), text("n_text001", "Sorry")], { triggers: [trigger("t_miss0001", "call.missed")] }),
    one("n_text001", "CALL_TRIGGER_SMS"),
  ],
  ["control: the missed-call reply, then a wait", def([text("n_text001", "Sorry"), pause("n_wait0001", 20)], { triggers: [trigger("t_miss0001", "call.missed")] }), []],
  // Task 92 C22 (T93 re-review gap 1): an approval waits too, so a text after it is not the reply
  [
    "CALL_TRIGGER_SMS: the missed-call reply after an approval",
    def([approval("n_appr001", []), text("n_text001", "Sorry")], { triggers: [trigger("t_miss0001", "call.missed")] }),
    one("n_text001", "CALL_TRIGGER_SMS"),
  ],
  // Task 92 C23 (gap 2): a go_to or a goal back to the reply, or to a step before it, would send it again
  [
    "CALL_TRIGGER_SMS: a go_to back to the missed-call reply",
    def([text("n_text001", "Sorry"), pause("n_wait0001", 20), goTo("n_goto001", "n_text001")], { triggers: [trigger("t_miss0001", "call.missed")] }),
    one("n_goto001", "CALL_TRIGGER_SMS"),
  ],
  [
    "CALL_TRIGGER_SMS: a go_to back to a step before the missed-call reply",
    def([task("n_task001"), text("n_text001", "Sorry"), pause("n_wait0001", 20), goTo("n_goto001", "n_task001")], { triggers: [trigger("t_miss0001", "call.missed")] }),
    one("n_goto001", "CALL_TRIGGER_SMS"),
  ],
  [
    "CALL_TRIGGER_SMS: a goal's go_to back to the missed-call reply",
    def([text("n_text001", "Sorry"), pause("n_wait0001", 20), task("n_task001")], { triggers: [trigger("t_miss0001", "call.missed")], goals: [{ on: "payment.received", then: { go_to: "n_text001" } }] }),
    one(null, "CALL_TRIGGER_SMS"),
  ],
  [
    "control: a go_to back to a step after the missed-call reply",
    def([text("n_text001", "Sorry"), task("n_task001"), pause("n_wait0001", 20), goTo("n_goto001", "n_task001")], { triggers: [trigger("t_miss0001", "call.missed")] }),
    [],
  ],
  // UNKNOWN_FIELD and UNKNOWN_TRIGGER (Task 73)
  ["UNKNOWN_FIELD: a condition on a field that does not exist", def([ifElse("n_if00001", [[task("n_task001")]], [], condition("deal.colour", "eq", "red"))]), one("n_if00001", "UNKNOWN_FIELD")],
  ["UNKNOWN_FIELD: a record that does not exist", def([ifElse("n_if00001", [[task("n_task001")]], [], condition("lead.score", "gte", 3))]), one("n_if00001", "UNKNOWN_FIELD")],
  [
    "UNKNOWN_FIELD: once per if/else, however many conditions are wrong",
    def([ifElse("n_if00001", [[task("n_task001")], [task("n_task002")]], [], { any: [{ all: [{ field: "deal.colour", op: "eq", value: "red" }] }, { all: [{ field: "contact.shoe", op: "is_empty" }] }] })]),
    one("n_if00001", "UNKNOWN_FIELD"),
  ],
  ["control: custom fields of a contact or a deal are known", def([ifElse("n_if00001", [[task("n_task001")]], [], { any: [{ all: [{ field: "contact.custom.budget", op: "gte", value: 5 }, { field: "deal.custom.size", op: "is_empty" }] }] })]), []],
  ["UNKNOWN_TRIGGER: a condition on a trigger the workflow no longer has", def([ifElse("n_if00001", [[task("n_task001")]], [], condition("run.trigger", "eq", "t_gone01"))]), one("n_if00001", "UNKNOWN_TRIGGER")],
  ["control: a condition on one of the workflow's triggers", def([ifElse("n_if00001", [[task("n_task001")]], [], condition("run.trigger", "neq", "t_new0001"))]), []],
  // CONDITION_EMPTY (fix round 1): an empty value is missing (ruling 26), so the row could never hold
  ["CONDITION_EMPTY: includes with no tag", def([ifElse("n_if00001", [[task("n_task001")]], [], condition("contact.tags", "contains", ""))]), one("n_if00001", "CONDITION_EMPTY")],
  ["CONDITION_EMPTY: a blank value for is not", def([ifElse("n_if00001", [[task("n_task001")]], [], condition("contact.source", "neq", "  "))]), one("n_if00001", "CONDITION_EMPTY")],
  ["CONDITION_EMPTY: an empty range", def([ifElse("n_if00001", [[task("n_task001")]], [], condition("deal.value_cents", "gte", ""))]), one("n_if00001", "CONDITION_EMPTY")],
  ["control: is empty needs no value, and 0 is a value", def([ifElse("n_if00001", [[task("n_task001")]], [], { any: [{ all: [{ field: "contact.email", op: "is_empty" }, { field: "deal.value_cents", op: "lte", value: 0 }] }] })]), []],
  // the same checks on a condition wait's conditions (Task 74)
  ["UNKNOWN_FIELD: a condition wait on a field that does not exist", def([conditionWait("n_wait001", condition("deal.colour", "eq", "red"))]), one("n_wait001", "UNKNOWN_FIELD")],
  ["UNKNOWN_TRIGGER: a condition wait on a trigger the workflow no longer has", def([conditionWait("n_wait001", condition("run.trigger", "eq", "t_gone01"))]), one("n_wait001", "UNKNOWN_TRIGGER")],
  ["CONDITION_EMPTY: a condition wait's row left blank", def([conditionWait("n_wait001", condition("contact.tags", "contains", ""))]), one("n_wait001", "CONDITION_EMPTY")],
  ["control: a condition wait until the deal is won", def([conditionWait("n_wait001", condition("deal.status", "eq", "won"))]), []],
  // UNKNOWN_EVENT (Task 1 review carry)
  ["UNKNOWN_EVENT: a goal on an event that does not exist", def([task("n_task001")], { goals: [{ on: "payment.recieved", then: { exit: true } }] }), one(null, "UNKNOWN_EVENT")],
  ["UNKNOWN_EVENT: an event wait on an event that does not exist", def([eventWait("n_wait001", "message.answered")]), one("n_wait001", "UNKNOWN_EVENT")],
  // Goal targets (Task 1 review carry)
  ["a goal's go_to names a step that comes later: allowed, so no error here", def([task("n_task001"), task("n_task002")], { goals: [{ on: "payment.received", then: { go_to: "n_task002" } }] }), []],
  // Subject (Task 1 review carry)
  ["SUBJECT_MISMATCH: a schedule with the default subject (a contact)", def([task("n_task001")], { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" })] }), one("t_sched001", "SUBJECT_MISMATCH")],
  [
    "SUBJECT_MISMATCH: a schedule mixed with a contact trigger",
    def([task("n_task001")], { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" }), trigger("t_new0001", "contact.created")], settings: settings("client") }),
    one(null, "SUBJECT_MISMATCH"),
  ],
  [
    "SUBJECT_MISMATCH: a schedule mixed with a contact trigger, subject a contact",
    def([task("n_task001")], { triggers: [trigger("t_new0001", "contact.created"), trigger("t_sched001", "schedule", { daily_at: "07:00" })] }),
    one(null, "SUBJECT_MISMATCH"),
  ],
  ["SUBJECT_MISMATCH: a deal trigger in a workflow for contacts", def([task("n_task001")], { triggers: [trigger("t_stage001", "opportunity.stage_entered", { stage_kind: "won" })] }), one("t_stage001", "SUBJECT_MISMATCH")],
  // Task 79: "Deal has not moved" runs for deals only, so a whole-business workflow cannot publish it
  ["SUBJECT_MISMATCH: Deal has not moved in a workflow for the business", def([task("n_task001")], { triggers: [trigger("t_stale001", "opportunity.stale", { days: 14 })], settings: settings("client") }), one("t_stale001", "SUBJECT_MISMATCH")],
  ["control: Deal has not moved in a workflow for deals", def([task("n_task001")], { triggers: [trigger("t_stale001", "opportunity.stale", { days: 14 })], settings: settings("opportunity") }), []],
  ["SUBJECT_MISMATCH: a contact trigger in a workflow for the business", def([task("n_task001")], { settings: settings("client") }), one("t_new0001", "SUBJECT_MISMATCH")],
  [
    "SUBJECT_MISMATCH: only the trigger that does not fit is named",
    def([task("n_task001")], { triggers: [trigger("t_new0001", "contact.created"), trigger("t_done0001", "task.completed")], settings: settings("opportunity") }),
    one("t_new0001", "SUBJECT_MISMATCH"),
  ],
  // SPLIT_TOTAL (Task 75): a split's paths add up to exactly 100
  ["SPLIT_TOTAL: 60 and 30", def([split("n_split01", [60, 30])]), one("n_split01", "SPLIT_TOTAL")],
  ["SPLIT_TOTAL: 60 and 60", def([split("n_split01", [60, 60])]), one("n_split01", "SPLIT_TOTAL")],
  ["SPLIT_TOTAL: three paths of 30", def([split("n_split01", [30, 30, 30])]), one("n_split01", "SPLIT_TOTAL")],
  ["SPLIT_TOTAL: 99 and 2", def([split("n_split01", [99, 2])]), one("n_split01", "SPLIT_TOTAL")],
  ["SPLIT_TOTAL: each split on its own, one inside a path of another", def([split("n_outer01", [50, 50], [[split("n_inner01", [70, 20])]])]), one("n_inner01", "SPLIT_TOTAL")],
  // SPLIT_NEEDS_RECORD (EN74): a run for the whole business has no contact or deal, so every run would draw the same path
  ["SPLIT_NEEDS_RECORD: a split in a whole-business workflow", def([split("n_split01", [50, 50])], { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" })], settings: settings("client") }), one("n_split01", "SPLIT_NEEDS_RECORD")],
  [
    "SPLIT_NEEDS_RECORD: inside a path of another split, and a total that is wrong as well (both said, the subject first)",
    def([split("n_outer01", [50, 50], [[split("n_inner01", [70, 20])]])], { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" })], settings: settings("client") }),
    [{ nodeId: "n_outer01", code: "SPLIT_NEEDS_RECORD" }, { nodeId: "n_inner01", code: "SPLIT_NEEDS_RECORD" }, { nodeId: "n_inner01", code: "SPLIT_TOTAL" }],
  ],
  ["SPLIT_TOTAL: a split inside an if/else path", def([ifElse("n_if00001", [[split("n_split01", [10, 10, 10, 10, 10])]])]), one("n_split01", "SPLIT_TOTAL")],
];

// A local copy of the Task 17 speed-to-lead template. publishErrors does not check trigger kinds, and lead.received is registered in Task 11.
const leadBody = "Hi {{contact.first_name}}, thanks for contacting {{business.name}}. We will get back to you shortly. If it is urgent, call us at {{business.phone}}.";
const speedToLead: WorkflowDefinition = {
  schema: 1,
  triggers: [trigger("t_lead01", "lead.received")],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: true, pause_on_closed_days: false },
  goals: [],
  nodes: [
    { id: "n_deal0001", type: "action", kind: "create_deal", params: { name: "{{contact.first_name}} web lead" } },
    { id: "n_tag00001", type: "action", kind: "add_tag", params: { tag: "web_lead" } },
    send("n_mail0001", leadBody, { params: { subject: "We got your request", body: leadBody }, on_fail: { mode: "task" } }),
    eventWait("n_wait0001", "message.replied", [
      send("n_nudge001", "Hi {{contact.first_name}}, we have not forgotten you.", { params: { subject: "Still here", body: "Hi {{contact.first_name}}, we have not forgotten you." } }),
      { id: "n_call0001", type: "action", kind: "create_task", params: { title: "Call {{contact.first_name}} about their request", due_in_hours: 1 } },
    ]),
  ],
};

const messageOf = (definition: WorkflowDefinition, code: string) => publishErrors(definition).find((error) => error.code === code)?.message;
const codes = (definition: WorkflowDefinition) => publishErrors(definition).map(({ nodeId, code }) => ({ nodeId, code }));
const noteWith = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_note", params: { text: value } });

describe("publishErrors", () => {
  test.each(PUBLISH_CASES)("%s", (_name, definition, expected) => expect(codes(definition)).toEqual(expected));

  test.each(PUBLISH_CASES)("%s: the case is a structurally valid definition, so only a publish check refuses it", (_name, definition) =>
    expect(parseDefinition(definition, "strict").ok).toBe(true),
  );

  test("a split is for contacts and deals: a contact workflow and a deal workflow may have one, a whole-business workflow may not", () => {
    const fifty = [split("n_split01", [50, 50])];
    expect(publishErrors(def(fifty))).toEqual([]);
    expect(publishErrors(def(fifty, { triggers: [trigger("t_stage001", "opportunity.stage_entered", { stage_kind: "won" })], settings: settings("opportunity") }))).toEqual([]);
    expect(messageOf(def(fifty, { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" })], settings: settings("client") }), "SPLIT_NEEDS_RECORD")).toBe(
      "A split shares out contacts or deals; this workflow runs for the whole business, so every run would take the same path.",
    );
  });

  // The engine checks a version again before it runs a step (run.ts): a version published through the RPC, which checks less, still cannot
  // run a split that does not add up or that sits in a whole-business workflow.
  test("a live version is checked again for a split that does not add up and for a split in a whole-business workflow", () => {
    expect([...RUN_CHECKS]).toEqual(expect.arrayContaining(["SPLIT_TOTAL", "SPLIT_NEEDS_RECORD"]));
    const whole = { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" })], settings: settings("client") };
    // the only thing wrong with each is the split, so the run check is the one that stops it
    expect(publishErrors(def([split("n_split01", [60, 30])])).map((e) => e.code)).toEqual(["SPLIT_TOTAL"]);
    expect(publishErrors(def([split("n_split01", [50, 50])], whole)).map((e) => e.code)).toEqual(["SPLIT_NEEDS_RECORD"]);
    for (const definition of [def([split("n_split01", [60, 30])]), def([split("n_split01", [50, 50])], whole)]) {
      expect(publishErrors(definition).some((e) => RUN_CHECKS.has(e.code))).toBe(true);
    }
  });

  test("a split that adds up to 100 passes, in any number of paths", () => {
    for (const percents of [[50, 50], [1, 99], [99, 1], [34, 33, 33], [25, 25, 25, 25], [20, 20, 20, 20, 20], [10, 20, 70]]) expect(publishErrors(def([split("n_split01", percents)])), `${percents}`).toEqual([]);
    // two splits are each checked: only the one that is wrong is named
    expect(codes(def([split("n_split01", [50, 50]), split("n_split02", [50, 40])]))).toEqual(one("n_split02", "SPLIT_TOTAL"));
  });

  test("a clean template has no publish errors", () => expect(publishErrors(speedToLead)).toEqual([]));

  test("an empty workflow has none", () => expect(publishErrors(def([]))).toEqual([]));

  test("every code speaks in plain words", () => {
    expect(messageOf(def([send("n_send001", "Hi {{contact.nickname}}")]), "UNKNOWN_PLACEHOLDER")).toBe("This step uses {{contact.nickname}}, which is not a known value.");
    expect(messageOf(def([send("n_send001", "Hi {{ owner.nick }}")]), "UNKNOWN_PLACEHOLDER")).toBe("This step uses {{owner.nick}}, which is not a known value.");
    expect(messageOf(def([send("n_send001", "Hi", { purpose: undefined })]), "PURPOSE_MISSING")).toBe("Choose whether this message is marketing or transactional.");
    expect(messageOf(def([pause("n_wait001", 3 * 1440, 2)]), "WAIT_TOO_LONG")).toBe("This wait is longer than its limit of 2 days.");
    expect(messageOf(def([goTo("n_goto001", "n_gone001")]), "GOTO_TARGET")).toBe("Go back to an earlier step.");
    expect(messageOf(def([exit("n_exit001"), task("n_task001")]), "UNREACHABLE")).toBe("Nothing after this step can run.");
    expect(messageOf(def([draft("n_draft01", "reply"), send("n_send001", "{{draft.reply}}")]), "AI_NEEDS_APPROVAL")).toBe("An AI draft must be approved before it is sent.");
    expect(messageOf(def([ifElse("n_if00001", [[draft("n_draft01", "reply")]]), approval("n_appr001", ["reply"])]), "APPROVAL_DRAFT_MISSING")).toBe(
      'This approval step reviews the draft "reply", but a run can reach it without that draft written, and then it could never be approved. Put the AI draft step that writes "reply" before this approval on every path, or take "reply" out of this approval.',
    );
    expect(messageOf(def([approval("n_appr001", [], [send("n_send001", "Sorry")])]), "APPROVAL_TIMEOUT_SENDS")).toBe("A timed-out approval never sends.");
    expect(messageOf(def([task("n_task001"), approval("n_appr001", [], [goTo("n_goto001", "n_task001")])]), "APPROVAL_TIMEOUT_JOINS")).toBe(
      "A timed-out approval ends the run here: its steps cannot go back to earlier steps.",
    );
    expect(messageOf(def([text("n_text001", "Hi")], { triggers: [trigger("t_call0001", "test.call")] }), "CALL_TRIGGER_SMS")).toBe("After a call, only the missed-call reply can text: a transactional text in a workflow that only Missed call starts.");
    expect(messageOf(def([ifElse("n_if00001", [[]], [], condition("deal.colour", "eq", "red"))]), "UNKNOWN_FIELD")).toBe("This condition uses a field that does not exist.");
    expect(messageOf(def([ifElse("n_if00001", [[]], [], condition("run.trigger", "eq", "t_gone01"))]), "UNKNOWN_TRIGGER")).toBe("This condition names a trigger this workflow no longer has.");
    expect(messageOf(def([ifElse("n_if00001", [[]], [], condition("contact.tags", "contains", ""))]), "CONDITION_EMPTY")).toBe("Enter a value in every condition of this step.");
    expect(messageOf(def([split("n_split01", [60, 30])]), "SPLIT_TOTAL")).toBe("The paths must add up to 100%.");
  });

  test("a missed-call workflow's second text, or one after a wait, says why in words (EN197)", () => {
    const calls = { triggers: [trigger("t_miss0001", "call.missed")] };
    expect(messageOf(def([text("n_text001", "A"), text("n_text002", "B")], calls), "CALL_TRIGGER_SMS")).toBe(
      "A workflow started by Missed call sends one text, before any wait: this one sends another or sends it after a wait.",
    );
  });

  test("UNKNOWN_EVENT names the event, for a wait and for a goal", () => {
    expect(messageOf(def([eventWait("n_wait001", "message.answered")]), "UNKNOWN_EVENT")).toContain('"message.answered"');
    expect(messageOf(def([], { goals: [{ on: "payment.recieved", then: { exit: true } }] }), "UNKNOWN_EVENT")).toContain('"payment.recieved"');
  });

  test("every event a goal may name is accepted, as a goal and as a wait", () => {
    for (const event of GOAL_EVENTS) expect(publishErrors(def([eventWait("n_wait001", event)], { goals: [{ on: event, then: { exit: true } }] })), event).toEqual([]);
  });

  test("a goal's go_to may name any step that exists, earlier or later", () => {
    const nodes = [task("n_task001"), ifElse("n_if00001", [[task("n_task002")]]), task("n_task003")];
    for (const target of ["n_task001", "n_if00001", "n_task002", "n_task003"]) expect(publishErrors(def(nodes, { goals: [{ on: "appointment.booked", then: { go_to: target } }] })), target).toEqual([]);
    expect(messageOf(def(nodes, { goals: [{ on: "appointment.booked", then: { go_to: "n_gone001" } }] }), "GOTO_TARGET")).toContain('"appointment.booked"');
  });

  describe("placeholders", () => {
    test("every registry key is known in every text field of every kind of step", () => {
      const keys =
        "{{business.name}} {{business.phone}} {{business.address}} {{business.timezone}} {{business.booking_link}} {{business.review_link}} {{contact.first_name}} {{appointment.when}} {{invoice.pay_link}}";
      const nodes: WorkflowNode[] = [
        send("n_send001", keys, { params: { subject: keys, body: keys } }),
        text("n_text001", keys),
        task("n_task001", keys),
        noteWith("n_note0001", keys),
        { id: "n_set00001", type: "action", kind: "set_field", params: { object: "contact", key: "city", value: keys } },
        { id: "n_deal0001", type: "action", kind: "create_deal", params: { name: keys } },
      ];
      expect(publishErrors(def(nodes))).toEqual([]);
    });

    test("{{owner.name}} is not offered to authors until members have names (EN42)", () => expect(codes(def([send("n_send001", "From {{owner.name}}")]))).toEqual([{ nodeId: "n_send001", code: "UNKNOWN_PLACEHOLDER" }]));

    test("only the fields a spec lists as text are read: a tag is not text", () => expect(publishErrors(def([{ id: "n_tag00001", type: "action", kind: "add_tag", params: { tag: "{{nope}}" } }]))).toEqual([]));

    test("a repeated unknown key is one error, two different ones are two", () => {
      expect(publishErrors(def([send("n_send001", "{{nope}} and {{ nope }}")]))).toHaveLength(1);
      expect(publishErrors(def([send("n_send001", "{{nope}} and {{nada}}")])).map((e) => e.message)).toEqual([
        "This step uses {{nope}}, which is not a known value.",
        "This step uses {{nada}}, which is not a known value.",
      ]);
    });

    test("braces that do not make a value are one error for the step, naming where they are", () => {
      const body = "Hi {{contact.first_name}, and {{ owner.name";
      const errors = publishErrors(def([send("n_send001", body, { params: { subject: "A }} B", body } })]));
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ nodeId: "n_send001", code: "UNKNOWN_PLACEHOLDER" });
      expect(errors[0]?.message).toBe('This step has braces that do not make a value: "}}". A value looks like {{contact.first_name}}.');
    });

    test("a known value next to broken braces does not hide an unknown key: both are reported", () => {
      expect(codes(def([send("n_send001", "{{nope}} and {{owner.name")]))).toEqual([
        { nodeId: "n_send001", code: "UNKNOWN_PLACEHOLDER" },
        { nodeId: "n_send001", code: "UNKNOWN_PLACEHOLDER" },
      ]);
    });

    test("a key from Object.prototype is unknown", () => expect(publishErrors(def([send("n_send001", "{{constructor}} {{draft.constructor}} {{event.toString}}")]))).toHaveLength(3));

    test("event.<name> is known when every trigger carries it", () => {
      const two = [trigger("t_paid001", "test.paid"), trigger("t_paid002", "test.paid")];
      expect(publishErrors(def([send("n_send001", "Paid {{event.amount}}")], { triggers: two }))).toEqual([]);
      expect(codes(def([send("n_send001", "Paid {{event.total}}")], { triggers: two }))).toEqual(one("n_send001", "UNKNOWN_PLACEHOLDER"));
    });

    test("a step with an unregistered kind or odd params is left to strict parsing, not read", () => {
      const odd = (params: unknown): WorkflowNode => ({ id: "n_odd00001", type: "action", kind: "no.such.kind", params });
      for (const params of [undefined, null, "text", 5, [], { body: "{{nope}}" }]) expect(publishErrors(def([odd(params)])), String(params)).toEqual([]);
      const sendWith = (params: unknown): WorkflowNode => ({ id: "n_odd00001", type: "action", kind: "send_email", params, purpose: "transactional" });
      for (const params of [undefined, null, "text", 5, [], { body: 5 }]) expect(publishErrors(def([sendWith(params)])), String(params)).toEqual([]);
    });
  });

  describe("AI drafts", () => {
    test("a draft approved earlier on the same path is sent without an error", () => {
      expect(publishErrors(def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), send("n_send001", "{{draft.reply}}")]))).toEqual([]);
    });
    test("an approved draft posted as a review reply, and a draft an internal step uses, publish clean", () => {
      const review = { triggers: [trigger("t_review01", "review.received")], settings: settings("review") };
      expect(publishErrors(def([draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), reply("n_rply001", "{{draft.reply}}")], review))).toEqual([]);
      expect(publishErrors(def([draft("n_draft01", "reply"), { id: "n_note0001", type: "action", kind: "add_note", params: { text: "{{draft.reply}}" } }]))).toEqual([]);
    });

    test("the approval may sit before an if/else, and cover a send inside its branch and after it", () => {
      const nodes = [draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), ifElse("n_if00001", [[send("n_send001", "{{draft.reply}}")]], [text("n_text001", "{{draft.reply}}")]), send("n_send002", "{{draft.reply}}")];
      expect(publishErrors(def(nodes))).toEqual([]);
    });

    test("the draft and the approval may both sit inside one branch", () => {
      const branch = [draft("n_draft01", "reply"), approval("n_appr001", ["reply"]), send("n_send001", "{{draft.reply}}")];
      expect(publishErrors(def([ifElse("n_if00001", [branch])]))).toEqual([]);
    });

    test("one approval can review several drafts", () => {
      const nodes = [draft("n_draft01", "a"), draft("n_draft02", "b"), approval("n_appr001", ["a", "b"]), send("n_send001", "{{draft.a}} {{draft.b}}")];
      expect(publishErrors(def(nodes))).toEqual([]);
    });

    test("a send that uses two drafts, one not approved, is one error", () => {
      const nodes = [draft("n_draft01", "a"), draft("n_draft02", "b"), approval("n_appr001", ["a"]), send("n_send001", "{{draft.a}} {{draft.b}}")];
      expect(codes(def(nodes))).toEqual(one("n_send001", "AI_NEEDS_APPROVAL"));
    });

    test("a step that does not send may use a draft: a note for the team needs no approval", () => {
      expect(publishErrors(def([draft("n_draft01", "reply"), noteWith("n_note0001", "{{draft.reply}}")]))).toEqual([]);
    });

    test("an approval's timeout list does not count as approved, and a task there is fine", () => {
      const fine = [draft("n_draft01", "reply"), approval("n_appr001", ["reply"], [task("n_task001", "Call {{contact.first_name}}")]), send("n_send001", "{{draft.reply}}")];
      expect(publishErrors(def(fine))).toEqual([]);
      const inside = [draft("n_draft01", "reply"), approval("n_appr001", ["reply"], [text("n_text001", "{{draft.reply}}")])];
      expect(codes(def(inside))).toEqual([
        { nodeId: "n_appr001", code: "APPROVAL_TIMEOUT_SENDS" },
        { nodeId: "n_text001", code: "AI_NEEDS_APPROVAL" },
      ]);
    });
  });

  describe("go_to and unreachable steps", () => {
    test("a go_to may go to an earlier step, to a step before its if/else, or to the if/else holding it", () => {
      expect(publishErrors(def([task("n_task001"), ifElse("n_if00001", [[goTo("n_goto001", "n_task001")]])]))).toEqual([]);
      expect(publishErrors(def([ifElse("n_if00001", [[task("n_task001"), goTo("n_goto001", "n_if00001")]])]))).toEqual([]);
      expect(publishErrors(def([ifElse("n_if00001", [[task("n_task001")], [goTo("n_goto001", "n_task001")]])]))).toEqual([]);
    });

    test("an exit or go_to at the end of a branch is fine; the steps after the if/else still run", () => {
      expect(publishErrors(def([task("n_task001"), ifElse("n_if00001", [[exit("n_exit001")], [goTo("n_goto001", "n_task001")]]), task("n_task002")]))).toEqual([]);
    });

    test("each exit with steps after it is reported once, however many follow", () => {
      expect(codes(def([exit("n_exit001"), task("n_task001"), task("n_task002")]))).toEqual(one("n_exit001", "UNREACHABLE"));
      expect(codes(def([ifElse("n_if00001", [[exit("n_exit001"), task("n_task001")], [exit("n_exit002"), task("n_task002")]])]))).toEqual([
        { nodeId: "n_exit001", code: "UNREACHABLE" },
        { nodeId: "n_exit002", code: "UNREACHABLE" },
      ]);
    });

    test("steps after a go_to are reachable: past its max it takes the next step (EN22)", () => {
      expect(publishErrors(def([task("n_task001"), goTo("n_goto001", "n_task001"), task("n_task002"), task("n_task003")]))).toEqual([]);
      // an exit after a go_to is the next step, so it is not unreachable either
      expect(publishErrors(def([task("n_task001"), goTo("n_goto001", "n_task001"), exit("n_exit001")]))).toEqual([]);
    });

    test("a go_to with a missing target is one problem, and a step after it is fine", () =>
      expect(codes(def([goTo("n_goto001", "n_gone001"), task("n_task001")]))).toEqual(one("n_goto001", "GOTO_TARGET")));
  });

  describe("waits", () => {
    test("a duration at its limit passes, one minute over fails", () => {
      expect(publishErrors(def([pause("n_wait001", 2 * 1440, 2)]))).toEqual([]);
      expect(codes(def([pause("n_wait001", 2 * 1440 + 1, 2)]))).toEqual(one("n_wait001", "WAIT_TOO_LONG"));
    });

    test("the default 90 days is the limit when a wait does not set its own", () => {
      expect(publishErrors(def([pause("n_wait001", 90 * 1440)]))).toEqual([]);
      expect(codes(def([pause("n_wait001", 365 * 1440)]))).toEqual(one("n_wait001", "WAIT_TOO_LONG"));
      expect(publishErrors(def([pause("n_wait001", 365 * 1440, 365)]))).toEqual([]);
    });

    test("a wait in a branch is checked too", () => expect(codes(def([ifElse("n_if00001", [[pause("n_wait001", 100 * 1440)]])]))).toEqual(one("n_wait001", "WAIT_TOO_LONG")));
  });

  describe("sends", () => {
    test("a text in a workflow no call starts is fine", () => expect(publishErrors(def([text("n_text001", "Hi")]))).toEqual([]));

    test("a call trigger allows email and records; each text is refused", () => {
      const calls = { triggers: [trigger("t_call0001", "test.call")] };
      expect(publishErrors(def([send("n_send001", "Hi"), task("n_task001")], calls))).toEqual([]);
      expect(codes(def([text("n_text001", "Hi"), text("n_text002", "Hi again")], calls))).toEqual([
        { nodeId: "n_text001", code: "CALL_TRIGGER_SMS" },
        { nodeId: "n_text002", code: "CALL_TRIGGER_SMS" },
      ]);
    });

    test("marketing and transactional are both a purpose", () => {
      expect(publishErrors(def([send("n_send001", "Hi", { purpose: "marketing" }), text("n_text001", "Hi", { purpose: "marketing" })]))).toEqual([]);
    });

    test("a step that is not a send needs no purpose", () => expect(publishErrors(def([task("n_task001")]))).toEqual([]));
  });

  describe("subject", () => {
    test("a schedule for the business passes", () => {
      expect(publishErrors(def([task("n_task001")], { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" })], settings: settings("client") }))).toEqual([]);
    });

    test("triggers that share a subject can share a workflow", () => {
      expect(publishErrors(def([], { triggers: [trigger("t_new0001", "contact.created"), trigger("t_done0001", "task.completed")] }))).toEqual([]);
      expect(publishErrors(def([], { triggers: [trigger("t_done0001", "task.completed")], settings: settings("opportunity") }))).toEqual([]);
    });

    test("an unregistered trigger kind is not checked here (Task 73 refuses it)", () => {
      expect(publishErrors(def([], { triggers: [trigger("t_odd00001", "no.such.trigger")], settings: settings("invoice") }))).toEqual([]);
      expect(publishErrors(def([], { triggers: [trigger("t_odd00001", "no.such.trigger"), trigger("t_new0001", "contact.created")] }))).toEqual([]);
    });

    test("the messages say what to change, in plain words", () => {
      const schedule = def([], { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" })] });
      expect(messageOf(schedule, "SUBJECT_MISMATCH")).toBe("This trigger starts a workflow for the whole business, not for a contact.");
      expect(messageOf(def([], { triggers: [trigger("t_done0001", "task.completed")], settings: settings("invoice") }), "SUBJECT_MISMATCH")).toBe(
        "This trigger starts a workflow for a contact or a deal, not for an invoice.",
      );
      const mixed = def([], { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" }), trigger("t_new0001", "contact.created")] });
      expect(messageOf(mixed, "SUBJECT_MISMATCH")).toBe("These triggers work on different kinds of records, so one workflow cannot use them together. Make a separate workflow for each.");
    });
  });

  test("workflow-wide errors come first, then the steps in document order", () => {
    const nodes = [send("n_send001", "Hi", { purpose: undefined }), pause("n_wait001", 100 * 1440), task("n_task001", "{{nope}}")];
    expect(codes(def(nodes, { goals: [{ on: "nope.event", then: { exit: true } }] }))).toEqual([
      { nodeId: null, code: "UNKNOWN_EVENT" },
      { nodeId: "n_send001", code: "PURPOSE_MISSING" },
      { nodeId: "n_wait001", code: "WAIT_TOO_LONG" },
      { nodeId: "n_task001", code: "UNKNOWN_PLACEHOLDER" },
    ]);
  });

  test("one step with two problems reports both", () =>
    expect(codes(def([send("n_send001", "{{nope}}", { purpose: undefined })]))).toEqual([
      { nodeId: "n_send001", code: "UNKNOWN_PLACEHOLDER" },
      { nodeId: "n_send001", code: "PURPOSE_MISSING" },
    ]));

  test("a message in a workflow for the whole business has no contact to go to (EN42)", () => {
    const daily = { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" })], settings: settings("client") };
    const business = def([send("n_send001", "Hi"), ifElse("n_if00001", [[text("n_text001", "Hi")]]), task("n_task001")], daily);
    expect(parseDefinition(business, "strict").ok).toBe(true);
    expect(codes(business)).toEqual([
      { nodeId: "n_send001", code: "SEND_NEEDS_CONTACT" },
      { nodeId: "n_text001", code: "SEND_NEEDS_CONTACT" },
    ]);
    expect(messageOf(business, "SEND_NEEDS_CONTACT")).toBe("A message needs a contact to send to, and this workflow runs for the whole business.");
    expect(codes(def([send("n_send001", "Hi")], { triggers: [trigger("t_done0001", "task.completed")], settings: settings("opportunity") }))).toEqual([]);
  });

  test("a workflow for reviews has no contact to message either (Task 31b)", () => {
    const reviews = def([send("n_send001", "Hi")], { triggers: [trigger("t_review01", "review.received")], settings: settings("review") });
    expect(codes(reviews)).toEqual([{ nodeId: "n_send001", code: "SEND_NEEDS_CONTACT" }]);
    expect(messageOf(reviews, "SEND_NEEDS_CONTACT")).toBe("A message needs a contact to send to, and this workflow runs for reviews, which have no contact.");
    expect(codes(def([send("n_send001", "Hi")], { triggers: [trigger("t_review01", "review.received")], settings: settings("client") }))).toEqual([
      { nodeId: "t_review01", code: "SUBJECT_MISMATCH" },
      { nodeId: "n_send001", code: "SEND_NEEDS_CONTACT" },
    ]);
  });

  test("steps inside an on_fail path and an event wait's timeout list are checked", () => {
    const withPath = send("n_send002", "Hi", { on_fail: { mode: "path", nodes: [send("n_send001", "Hi {{nope}}")] } });
    expect(codes(def([withPath]))).toEqual(one("n_send001", "UNKNOWN_PLACEHOLDER"));
    expect(codes(def([eventWait("n_wait001", "message.replied", [send("n_send001", "Hi", { purpose: undefined })])]))).toEqual(one("n_send001", "PURPOSE_MISSING"));
  });
});

// Task 76 fix round 1 (M1, M2): steps that work on a contact or on the run's deal, and a calculation whose amount comes from a field
describe("other workflows and calculations", () => {
  const daily = { triggers: [trigger("t_sched001", "schedule", { daily_at: "07:00" })], settings: settings("client") };
  const step = (id: string, kind: string, params: unknown): WorkflowNode => ({ id, type: "action", kind, params });
  const calc = (id: string, object: string, field: string, op: string, amount: unknown): WorkflowNode => step(id, "calc", { object, field, op, amount });

  test("adding to or removing from another workflow, and a contact's calculation, need a contact: not for the whole business", () => {
    const business = def(
      [
        step("n_add00001", "workflow.start", { workflow: { id: 7 } }),
        step("n_rem00001", "workflow.remove", { from: { id: 7 } }),
        step("n_rem00002", "workflow.remove", { from: "all_others" }),
        step("n_rem00003", "workflow.remove", { from: "all" }),
        step("n_rem00004", "workflow.remove", { from: "this" }), // ending this run needs no contact
        calc("n_calc0001", "contact", "visits", "add", 1),
      ],
      daily,
    );
    expect(parseDefinition(business, "strict").ok).toBe(true);
    expect(codes(business)).toEqual(["n_add00001", "n_rem00001", "n_rem00002", "n_rem00003", "n_calc0001"].map((nodeId) => ({ nodeId, code: "STEP_NEEDS_CONTACT" })));
    expect(messageOf(business, "STEP_NEEDS_CONTACT")).toBe("This step works on a contact, and this workflow runs for the whole business.");
    // a contact or a deal workflow has one
    for (const subject of ["contact", "opportunity"] as const) {
      const record = subject === "contact" ? {} : { triggers: [trigger("t_done0001", "task.completed")], settings: settings(subject) };
      expect(codes(def([step("n_add00001", "workflow.start", { workflow: { id: 7 } }), calc("n_calc0001", "contact", "visits", "add", 1)], record)), subject).toEqual([]);
    }
  });

  test("a calculation on a deal's field needs a workflow that runs for deals", () => {
    const onDeal = calc("n_calc0001", "deal", "balance", "add", 5_000);
    expect(codes(def([onDeal]))).toEqual(one("n_calc0001", "STEP_NEEDS_DEAL"));
    expect(messageOf(def([onDeal]), "STEP_NEEDS_DEAL")).toBe("This step changes a deal's field, so it works only in a workflow that runs for deals; this one runs for a contact.");
    expect(codes(def([onDeal], daily))).toEqual(one("n_calc0001", "STEP_NEEDS_DEAL"));
    expect(codes(def([onDeal], { triggers: [trigger("t_done0001", "task.completed")], settings: settings("opportunity") }))).toEqual([]);
  });

  test("an amount from another field must be the kind the calculation needs: money for money added or taken away, else a number", () => {
    const fields = [
      { object: "contact", key: "balance", type: "money" },
      { object: "contact", key: "deposit", type: "money" },
      { object: "contact", key: "visits", type: "number" },
      { object: "contact", key: "renewal", type: "date" },
      { object: "contact", key: "term", type: "number" },
      { object: "opportunity", key: "deposit", type: "number" },
    ];
    const check = (node: WorkflowNode) => publishErrors(def([node]), fields).map(({ code, message }) => ({ code, message }));
    const from = (key: string) => ({ field: key });
    // fits
    expect(check(calc("n_calc0001", "contact", "balance", "add", from("deposit")))).toEqual([]);
    expect(check(calc("n_calc0001", "contact", "balance", "multiply", from("visits")))).toEqual([]);
    expect(check(calc("n_calc0001", "contact", "visits", "divide", from("term")))).toEqual([]);
    expect(check(calc("n_calc0001", "contact", "renewal", "add_months", from("term")))).toEqual([]);
    // does not
    const money = { code: "CALC_AMOUNT_TYPE", message: "The field the amount comes from must be a money field." };
    const number = { code: "CALC_AMOUNT_TYPE", message: "The field the amount comes from must be a number field." };
    expect(check(calc("n_calc0001", "contact", "visits", "add", from("deposit")))).toEqual([number]); // 5000 cents is not 50 visits
    expect(check(calc("n_calc0001", "contact", "balance", "add", from("visits")))).toEqual([money]);
    expect(check(calc("n_calc0001", "contact", "balance", "multiply", from("deposit")))).toEqual([number]); // cents times cents
    expect(check(calc("n_calc0001", "contact", "renewal", "add_days", from("deposit")))).toEqual([number]);
    expect(check(calc("n_calc0001", "contact", "renewal", "add_days", from("renewal")))).toEqual([number]);
    // a field the client does not define is the run's to find (FIELD_UNKNOWN); with no field list nothing is checked
    expect(check(calc("n_calc0001", "contact", "balance", "add", from("gone")))).toEqual([]);
    expect(codes(def([calc("n_calc0001", "contact", "visits", "add", from("deposit"))]))).toEqual([]);
  });
});
