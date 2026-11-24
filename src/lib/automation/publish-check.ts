// The publish checks (spec section 3): rules that look across the whole workflow, so they run when a version is made, on a definition
// parseDefinition(raw, "strict") has already accepted. They are never part of strict parsing: Task 9 parses every live step strictly,
// and a cross-reference rule there would fail running workflows when a name changes. Messages are plain words, shown inline in the builder.
// Task 75 adds SPLIT_TOTAL and SPLIT_NEEDS_RECORD; Task 13 added SEND_NEEDS_CONTACT, Task 73 UNKNOWN_FIELD, UNKNOWN_TRIGGER and CONDITION_EMPTY (Task 74: on
// condition waits too); Task 76 STEP_NEEDS_CONTACT, STEP_NEEDS_DEAL and, given the client's fields, CALC_AMOUNT_TYPE.
import { amountFieldType, CALC_OPS, type CalcOp, isCalcType } from "./calc";
import { actionSpec, triggerSpec } from "./catalog";
import { type Condition, type ConditionOp, knownField } from "./conditions";
import { businessDaysSpan, childLists, GOAL_EVENTS, inApprovalTimeout, type PublishError, type WorkflowDefinition, type WorkflowNode, walkNodes } from "./definition";
import { PLACEHOLDERS, placeholderFamily, placeholderKeys, strayBraces } from "./placeholders";
import { SUBJECT_TYPES, type SubjectType, textValue } from "./registry";
import { SPLIT_TOTAL_WORDS } from "./split";

const VALUE_OPS: ConditionOp[] = ["eq", "neq", "contains", "gte", "lte"];

// What publishing checks and running relies on: run.ts checks a version again before it runs a step, because an owner can publish through
// the RPC directly, which checks less (carry 8): goal and event-wait events that exist, go_to and goal targets that exist, triggers that fit
// the workflow's subject, a split's paths that add up to 100 (a version that does not would send its last path the rest, with no one the
// wiser), and a split only where there are contacts or deals to share out (a whole-business run would draw one path for everyone; EN74).
export const RUN_CHECKS: ReadonlySet<string> = new Set(["UNKNOWN_EVENT", "GOTO_TARGET", "SUBJECT_MISMATCH", "SPLIT_TOTAL", "SPLIT_NEEDS_RECORD"]);

const SUBJECT_WORDS: Record<SubjectType, string> = { contact: "a contact", opportunity: "a deal", invoice: "an invoice", appointment: "an appointment", client: "the whole business", review: "a review" };
// A run for the whole business, or for a review (Task 31b), has no contact to send to or work on
const NO_CONTACT: Partial<Record<SubjectType, string>> = { client: "the whole business", review: "reviews, which have no contact" };
const words = (subjects: SubjectType[]) => subjects.map((subject) => SUBJECT_WORDS[subject]).join(" or ");

// What every path to the next step has passed: the names of the drafts written, and of the drafts a person has approved.
type Scope = { drafts: ReadonlySet<string>; approved: ReadonlySet<string> };

const paramsOf = (node: Extract<WorkflowNode, { type: "action" }>): Record<string, unknown> => (typeof node.params === "object" && node.params !== null ? (node.params as Record<string, unknown>) : {});

// The names an ai_draft step writes (a draft is a step of kind ai_draft with params.name): its name, and for a prospecting email (Task
// R6b-2, outreach mode) its subject too, as <name>_subject.
function draftName(node: WorkflowNode): string[] {
  if (node.type !== "action" || node.kind !== "ai_draft") return [];
  const { name, mode } = paramsOf(node);
  return typeof name !== "string" ? [] : mode === "outreach" ? [name, `${name}_subject`] : [name];
}
// EN428 C3: an outreach step 1 writes the lead's first email, which a person approved with the lead, so it reaches the send approved
const preApproved = (node: WorkflowNode) => node.type === "action" && node.kind === "ai_draft" && paramsOf(node).mode === "outreach" && paramsOf(node).step === 1;

const without = (names: ReadonlySet<string>, drop: string[]) => new Set([...names].filter((name) => !drop.includes(name)));

// AIO-1 Part B fix round 2 (re-review note): the drafts every path through an if/else's branches (its else too) or a split's paths writes,
// so they reach the step after it; null when every path ends the run (then nothing after it runs). Any other step joins nothing.
function joinedDrafts(node: WorkflowNode): Set<string> | null {
  const lists = node.type === "if_else" ? [...node.branches.map((branch) => branch.nodes), node.else] : node.type === "split" ? node.paths.map((path) => path.nodes) : [];
  if (!lists.length) return new Set();
  const open = lists.map(writtenOnEveryPath).filter((names) => names !== null);
  if (!open.length) return null;
  return new Set([...open[0]!].filter((name) => open.every((names) => names.has(name))));
}
// The drafts a list writes on every path through it to its end; null when every path ends the run first (an exit: it counts as having all)
function writtenOnEveryPath(list: WorkflowNode[]): Set<string> | null {
  const written = new Set<string>();
  for (const node of list) {
    if (node.type === "exit") return null;
    for (const name of draftName(node)) written.add(name);
    const joined = joinedDrafts(node);
    if (joined === null) return null;
    for (const name of joined) written.add(name);
  }
  return written;
}

// The scope for the steps after `node`. What a branch, an else list, an on_fail path or a timeout list adds never reaches it (an approval
// in one branch does not cover a send after the if/else), but two things inside them do, because the run leaves them for the next step:
// a new draft of a name takes that name's approval away, and a step a jump can land on means the run may arrive without the approvals.
// Fix round 2: a draft written on every path of an if/else or a split does reach it (joinedDrafts); its approval never does.
function after(node: WorkflowNode, scope: Scope, jumpTargets: ReadonlySet<string>): Scope {
  let { drafts, approved } = scope;
  if (node.type === "approval") approved = new Set([...approved, ...node.reviews]);
  const written = draftName(node);
  if (written.length) {
    drafts = new Set([...drafts, ...written]);
    approved = preApproved(node) ? new Set([...approved, ...written]) : without(approved, written); // a new draft needs a new approval
  }
  drafts = new Set([...drafts, ...(joinedDrafts(node) ?? [])]);
  const inside = childLists(node).flatMap(([, list]) => walkNodes({ nodes: list }));
  approved = inside.some((inner) => jumpTargets.has(inner.node.id)) ? new Set() : without(approved, inside.flatMap((inner) => draftName(inner.node)));
  return { drafts, approved };
}

// Every trigger must fit the workflow's subject (settings.subject). A trigger kind that is not registered is not checked (Task 73).
function subjectErrors(def: WorkflowDefinition): PublishError[] {
  const specs = def.triggers.flatMap((trigger) => {
    const spec = triggerSpec(trigger.kind);
    return spec ? [{ id: trigger.id, subjects: spec.subjects }] : [];
  });
  if (!specs.length) return [];
  const shared = specs.reduce<SubjectType[]>((common, { subjects }) => common.filter((subject) => subjects.includes(subject)), [...SUBJECT_TYPES]);
  if (!shared.length)
    return [{ nodeId: null, code: "SUBJECT_MISMATCH", message: "These triggers work on different kinds of records, so one workflow cannot use them together. Make a separate workflow for each." }];
  return specs
    .filter(({ subjects }) => !subjects.includes(def.settings.subject))
    .map(({ id, subjects }) => ({ nodeId: id, code: "SUBJECT_MISMATCH", message: `This trigger starts a workflow for ${words(subjects)}, not for ${SUBJECT_WORDS[def.settings.subject]}.` }));
}

// `fields`: the client's custom fields (object, key, type), for the checks that need their types (a calculation's amount from a field).
// Without them those checks are left to the run.
export function publishErrors(def: WorkflowDefinition, fields?: { object: string; key: string; type: string }[]): PublishError[] {
  const errors: PublishError[] = [];
  const add = (nodeId: string | null, code: string, message: string) => errors.push({ nodeId, code, message });

  const order = new Map(walkNodes(def).map(({ node }, index) => [node.id, index]));
  const triggerIds = new Set(def.triggers.map((trigger) => trigger.id));
  const callTrigger = def.triggers.some((trigger) => triggerSpec(trigger.kind)?.call);
  // Task 93 (EN179): the missed-call reply. Only Missed call starts it, so a transactional text may follow (the send gate's gate 1 agrees):
  // one text, before any wait (EN197), so a caller gets one answer, at once
  const missedCallOnly = def.triggers.length > 0 && def.triggers.every((trigger) => trigger.kind === "call.missed");
  const walked = walkNodes(def).map(({ node }) => node);
  const firstText = walked.find((node) => node.type === "action" && actionSpec(node.kind)?.sends === "sms");
  // Task 92 C22 (T93 re-review gap 1): an approval waits too, for a person, up to its timeout
  const firstWait = walked.findIndex((node) => node.type === "wait" || node.type === "approval");
  const replyId = firstText && (firstWait === -1 || walked.indexOf(firstText) < firstWait) ? firstText.id : null;
  // Task 92 C23 (gap 2): a jump back to the reply, or to a step before it, would send it again
  const replyIndex = replyId === null ? undefined : walked.indexOf(firstText!);
  const LOOPS_REPLY = "A workflow started by Missed call sends one text: going back to it, or to a step before it, would send it again.";
  // Task 92 C21 (T32 review M4): steps a timed-out approval runs, which a goal's go_to could take a run out of
  const timeoutSteps = walked.some((node) => inApprovalTimeout(def, node.id));
  // {{event.<name>}} is known only when every trigger carries it, because any one of them may start the run. A kind that is not registered carries nothing.
  const carried = def.triggers.map((trigger) => triggerSpec(trigger.kind)?.vars ?? []);
  const eventsKnown = new Set((carried[0] ?? []).filter((name) => carried.every((vars) => vars.includes(name))));

  // The steps a go_to or a goal can send a run to. A run that lands on one has not passed the steps before it (EN23 guards this at send time too).
  const jumpTargets = new Set([
    ...walkNodes(def).flatMap(({ node }) => (node.type === "go_to" ? [node.target] : [])),
    ...def.goals.flatMap((goal) => ("go_to" in goal.then ? [goal.then.go_to] : [])),
  ]);

  errors.push(...subjectErrors(def));

  for (const goal of def.goals) {
    if (!GOAL_EVENTS.includes(goal.on)) add(null, "UNKNOWN_EVENT", `The goal "${goal.on}" waits for an event that does not exist.`);
    if ("go_to" in goal.then && !order.has(goal.then.go_to)) add(null, "GOTO_TARGET", `The goal "${goal.on}" goes to a step that does not exist.`);
    else if ("go_to" in goal.then && timeoutSteps && !inApprovalTimeout(def, goal.then.go_to))
      add(
        null,
        "APPROVAL_TIMEOUT_JOINS",
        `The goal "${goal.on}" could take a run out of a timed-out approval's steps to steps it was to approve. Choose a step inside that approval's timeout steps, or end the run.`,
      );
    else if ("go_to" in goal.then && replyIndex !== undefined && missedCallOnly && order.get(goal.then.go_to)! <= replyIndex) add(null, "CALL_TRIGGER_SMS", LOOPS_REPLY);
  }

  // An if/else's paths, or a condition wait's (Task 74): each code once per step, so its card shows one message.
  function checkConditions(node: WorkflowNode, conditions: Condition[]) {
    if (conditions.some((c) => !knownField(c.field))) add(node.id, "UNKNOWN_FIELD", "This condition uses a field that does not exist.");
    if (conditions.some((c) => c.field === "run.trigger" && c.value !== undefined && !triggerIds.has(String(c.value))))
      add(node.id, "UNKNOWN_TRIGGER", "This condition names a trigger this workflow no longer has.");
    // an empty value is missing (ruling 26), so "is", "is not", "includes" or a range on one never holds: a row left blank
    if (conditions.some((c) => VALUE_OPS.includes(c.op) && typeof c.value === "string" && c.value.trim() === ""))
      add(node.id, "CONDITION_EMPTY", "Enter a value in every condition of this step.");
  }

  function check(node: WorkflowNode, scope: Scope) {
    if (node.type === "wait") {
      if (node.wait.kind === "duration" && node.wait.minutes > node.max_days * 24 * 60) add(node.id, "WAIT_TOO_LONG", `This wait is longer than its limit of ${node.max_days} days.`);
      // Task R6b-2 (EN428 C10): business days over a weekend take more calendar days, and a clock change can add an hour to the last one
      if (node.wait.kind === "business_days" && businessDaysSpan(node.wait.days) >= node.max_days)
        add(node.id, "WAIT_TOO_LONG", `This wait can take ${businessDaysSpan(node.wait.days)} calendar days with weekends, so its limit must be more than that.`);
      if (node.wait.kind === "event" && !GOAL_EVENTS.includes(node.wait.event)) add(node.id, "UNKNOWN_EVENT", `This step waits for "${node.wait.event}", which is not an event a workflow can wait for.`);
      if (node.wait.kind === "conditions") checkConditions(node, node.wait.when.any.flatMap((set) => set.all));
    } else if (node.type === "go_to") {
      const target = order.get(node.target);
      if (target === undefined || target >= (order.get(node.id) ?? 0)) add(node.id, "GOTO_TARGET", "Go back to an earlier step.");
      // Task 32 (ledger l.58): going back from a timed-out approval would reach the steps it was to approve
      else if (inApprovalTimeout(def, node.id) && !inApprovalTimeout(def, node.target)) add(node.id, "APPROVAL_TIMEOUT_JOINS", "A timed-out approval ends the run here: its steps cannot go back to earlier steps.");
      else if (missedCallOnly && replyIndex !== undefined && target <= replyIndex) add(node.id, "CALL_TRIGGER_SMS", LOOPS_REPLY);
    } else if (node.type === "if_else") {
      checkConditions(node, node.branches.flatMap((branch) => branch.when.any.flatMap((set) => set.all)));
    } else if (node.type === "split") {
      // a run for the whole business has no contact or deal to share out: every run would draw the same path (EN74)
      if (def.settings.subject === "client") add(node.id, "SPLIT_NEEDS_RECORD", "A split shares out contacts or deals; this workflow runs for the whole business, so every run would take the same path.");
      if (node.paths.reduce((sum, path) => sum + path.percent, 0) !== 100) add(node.id, "SPLIT_TOTAL", SPLIT_TOTAL_WORDS);
    } else if (node.type === "approval") {
      if (walkNodes({ nodes: node.on_timeout }).some((inner) => inner.node.type === "action" && actionSpec(inner.node.kind)?.sends)) add(node.id, "APPROVAL_TIMEOUT_SENDS", "A timed-out approval never sends.");
      // AIO-1 Part B fix round 1 (correctness L2): a run that reaches it without a draft it reviews could never be approved (AP008)
      const missing = node.reviews.find((name) => !scope.drafts.has(name));
      if (missing !== undefined)
        add(
          node.id,
          "APPROVAL_DRAFT_MISSING",
          `This approval step reviews the draft "${missing}", but a run can reach it without that draft written, and then it could never be approved. Put the AI draft step that writes "${missing}" before this approval on every path, or take "${missing}" out of this approval.`,
        );
    } else if (node.type === "action") {
      const spec = actionSpec(node.kind);
      const params = paramsOf(node);
      // a text's email fallback (Task 30) is read with the rest: its placeholders and drafts are checked like an email step's
      const texts = (spec?.textFields ?? []).flatMap((field) => textValue(params, field) ?? []);
      const keys = new Set(texts.flatMap(placeholderKeys));
      const stray = texts.map(strayBraces).find((found) => found !== null);
      if (stray) add(node.id, "UNKNOWN_PLACEHOLDER", `This step has braces that do not make a value: "${stray}". A value looks like {{contact.first_name}}.`);
      const unapproved: string[] = [];
      for (const key of keys) {
        const family = placeholderFamily(key);
        const known =
          Object.hasOwn(PLACEHOLDERS, key) ||
          (family?.family === "draft" && scope.drafts.has(family.name)) ||
          (family?.family === "event" && eventsKnown.has(family.name));
        if (!known) add(node.id, "UNKNOWN_PLACEHOLDER", `This step uses {{${key}}}, which is not a known value.`);
        // EN23 / ledger l.59 (Task 33): every step that reaches a customer or the public, a Google review reply too, not only email and texts
        else if (spec && (spec.sends || spec.delivery !== "internal") && family?.family === "draft" && !scope.approved.has(family.name)) unapproved.push(family.name);
      }
      if (unapproved.length) add(node.id, "AI_NEEDS_APPROVAL", "An AI draft must be approved before it is sent.");
      if (spec?.sends && !node.purpose) add(node.id, "PURPOSE_MISSING", "Choose whether this message is marketing or transactional.");
      // A run for the whole business has no contact, so a message there could only fail (EN42; Task 9 fails it with NO_CONTACT).
      const without = NO_CONTACT[def.settings.subject];
      if (spec?.sends && without) add(node.id, "SEND_NEEDS_CONTACT", `A message needs a contact to send to, and this workflow runs for ${without}.`);
      if (callTrigger && spec?.sends === "sms" && !(missedCallOnly && node.purpose === "transactional" && node.id === replyId))
        add(
          node.id,
          "CALL_TRIGGER_SMS",
          missedCallOnly && node.purpose === "transactional"
            ? "A workflow started by Missed call sends one text, before any wait: this one sends another or sends it after a wait."
            : "After a call, only the missed-call reply can text: a transactional text in a workflow that only Missed call starts.",
        );
      // Task 76: these steps work on the run's contact (a calculation on a deal's field, on the run's own deal), so in a workflow without
      // one they could only fail (23514)
      const needsContact = node.kind === "workflow.start" || node.kind === "contact.set_dnd" || (node.kind === "workflow.remove" && params.from !== "this") || (node.kind === "calc" && params.object !== "deal");
      if (needsContact && without) add(node.id, "STEP_NEEDS_CONTACT", `This step works on a contact, and this workflow runs for ${without}.`);
      if (node.kind === "calc" && params.object === "deal" && def.settings.subject !== "opportunity")
        add(node.id, "STEP_NEEDS_DEAL", `This step changes a deal's field, so it works only in a workflow that runs for deals; this one runs for ${SUBJECT_WORDS[def.settings.subject]}.`);
      if (node.kind === "calc" && fields) calcAmountError(node.id, params);
    }
  }

  // A calculation whose amount comes from another field: that field must be the kind the calculation needs (calc.ts amountFieldType).
  // Fields the client does not define are left to the run (FIELD_UNKNOWN).
  function calcAmountError(nodeId: string, params: Record<string, unknown>) {
    const amount = params.amount;
    if (typeof amount !== "object" || amount === null || !(CALC_OPS as readonly unknown[]).includes(params.op)) return;
    const object = params.object === "deal" ? "opportunity" : "contact";
    const find = (key: unknown) => fields?.find((f) => f.object === object && f.key === key);
    const target = find(params.field);
    const source = find((amount as { field?: unknown }).field);
    if (!target || !isCalcType(target.type) || !source) return;
    const need = amountFieldType(target.type, params.op as CalcOp);
    if (source.type !== need) add(nodeId, "CALC_AMOUNT_TYPE", `The field the amount comes from must be a ${need} field.`);
  }

  function visit(list: WorkflowNode[], scope: Scope) {
    let here = scope;
    list.forEach((node, index) => {
      if (jumpTargets.has(node.id)) here = { ...here, approved: new Set() }; // a jump lands here without passing the approvals before it
      check(node, here);
      // An exit ends the run. A go_to does not: past its max it takes the next step (EN22).
      if (node.type === "exit" && index < list.length - 1) add(node.id, "UNREACHABLE", "Nothing after this step can run.");
      for (const [, children] of childLists(node)) visit(children, here);
      here = after(node, here, jumpTargets);
    });
  }
  visit(def.nodes, { drafts: new Set(), approved: new Set() });

  return errors;
}
