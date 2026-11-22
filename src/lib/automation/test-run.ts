// The test run (spec 9): one contact walks the workflow the way the executor (step.ts) would take it, with that contact's real data, and
// every step is said in plain words. Branches are decided, messages are rendered and put to the send gate (asked for the time the run
// would reach them), waits are fast-forwarded and an event wait goes down its timeout path. Nothing is applied and nothing is sent: the
// lookups are its only calls. No server imports; the action (runWorkflowTest) passes lookups that only read. A recurring wait is said in
// words and moves the test's clock to its next day and time; a condition wait is checked once, with the test's facts at the test's clock.
// ponytail: a record step's own checks (a field that exists, a deal to move) are not simulated; the run would find those when it runs.
import type { ContentClass } from "@/lib/funding/templates";
import { ESTIMATE_TEXTS } from "@/lib/payments/spec";
import { addDays, localDate, wallClockToIso } from "@/lib/time";
import { actionSpec } from "./catalog";
import { type ConditionFacts, matchesWhen } from "./conditions";
import { clientCopyProblem, contentCheck } from "./content";
import { findNode, firstNodeId, nextNodeId, senderDetails, type SendWindow, type WorkflowDefinition, type WorkflowNode } from "./definition";
import { addBusinessDays } from "@/lib/time/business-days";
import { businessDaysWords, duration, failureTitle, finalText, reasonText, recurringWords, windowWords } from "./describe";
import { type PlaceholderContext, renderText } from "./placeholders";
import type { ActionSpec, DescribeNames } from "./registry";
import { splitNoun, splitPath, splitSeed } from "./split";

/** What private.send_gate answers (send_gate_preview). */
export type GateDecision = { decision: "send" | "hold" | "block"; reason?: string; until?: string; fallback?: "email" | "task" | "none"; first_sms?: boolean };

// The kinds of the run history (enrollment_events.kind), so the steps are logged as they are (workflow_test_log).
export type TestStepKind = "step_done" | "step_failed" | "held" | "blocked" | "branch" | "waiting" | "resumed" | "skipped" | "paused" | "failed" | "completed" | "exited";

/** One step in words. `reason` and `detail` (codes and times only) go to the log; `text` and `rendered` are shown, never stored. */
export type TestStep = {
  nodeId: string; // "" for the end of the run
  kind: TestStepKind;
  text: string;
  reason?: string;
  detail?: Record<string, string | number | boolean>;
  rendered?: { subject?: string; body: string };
};

export type TestLookups = {
  facts: ConditionFacts; // what the branches read (Task 73), as loadFacts reads it for the executor; a test run has no trigger
  // the record a live run would be for (its subject_type and subject_id): a split draws on it. `standIn`: a deal workflow tested on a contact
  // with no deal has no deal to draw on, so the contact stands in and the test promises nothing
  subject: { workflowId: number; type: string; id: number; standIn?: boolean };
  // body: the rendered text, which the gate reads for our own agency's funding client's offer check (Ruling EN970), as engine_begin hands it
  gate(channel: "sms" | "email", purpose: string, sendAnyway: boolean, contentClass: ContentClass | null, at: Date, body?: string): Promise<GateDecision>;
  closedUntil(at: Date): Promise<Date | null>;
  context: PlaceholderContext;
  zone: string;
  now: Date;
  canSend?: { email: boolean; sms: boolean }; // a sender is connected (a demo agency's sends count); both by default
  statusOnly?: boolean; // funding and credit-repair clients: the copy rules on the step's own text (EF7)
  names?: DescribeNames; // the client's field labels and workflow names, so a step reads as its card does (Task 76)
};

type ActionNode = Extract<WorkflowNode, { type: "action" }>;
type Texts = { subject?: string; body: string };
type Next = string | null | false; // the next step, null at the end of the workflow, false when the run stops here

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const MAX_VISITS = 500; // the executor pauses a run at its 500th step (LOOP_NODE_VISITS)
const MAX_STEPS = 600; // the most a test's log keeps (workflow_test_log)
const STEPS_PER_VISIT = 12; // the most lines one step adds: a closed day, holds, a block and its email fallback's holds
const MAX_HOLDS = 3;
const SMS_MAX = 1_600;
const NO_EVENT: Record<string, string> = {
  "message.replied": "No reply",
  "payment.received": "No payment",
  "appointment.booked": "No booking",
  "link.clicked": "No click",
  "review.received": "No review",
  "opportunity.stage_entered": "The deal did not move",
  "appointment.confirmed": "Not confirmed",
  "appointment.cancelled": "Not cancelled",
  "appointment.reschedule_requested": "No request for a new time",
  "payment.disputed": "No dispute",
  "invoice.voided": "Not voided",
  "team.replied": "No answer from the team",
  "estimate.accepted": "Not accepted",
  "estimate.declined": "Not declined",
  "estimate.expired": "Not expired",
  "agency.payment_received": "No payment", // Task 101
};
const EVENT_WORDS: Record<string, string> = {
  "message.replied": "a reply",
  "payment.received": "a payment",
  "appointment.booked": "a booking",
  "link.clicked": "a click",
  "review.received": "a review",
  "opportunity.stage_entered": "the deal to move",
  "appointment.confirmed": "a confirmation",
  "appointment.cancelled": "a cancellation",
  "appointment.reschedule_requested": "a request for a new time",
  "payment.disputed": "a dispute",
  "invoice.voided": "the invoice to be voided",
  "team.replied": "a team member's answer",
  "estimate.accepted": "the estimate to be accepted",
  "estimate.declined": "the estimate to be declined",
  "estimate.expired": "the estimate to expire",
  "agency.payment_received": "their payment to the agency", // Task 101
};

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const iso = (ms: number) => new Date(ms).toISOString();

// "Tue 9:00 AM America/Chicago", with the date when it is more than 6 days after `from`.
function when(ms: number, zone: string, from: number): string {
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true })
        .formatToParts(new Date(ms))
        .map((part) => [part.type, part.value]),
    );
  } catch {
    return iso(ms);
  }
  const day = ms - from > 6 * DAY ? `${parts.weekday}, ${parts.month} ${parts.day},` : parts.weekday;
  return `${day} ${parts.hour}:${parts.minute} ${parts.dayPeriod} ${zone}`;
}

// The test's clock through a recurring wait: the next chosen day at its time in `zone`, strictly after `after`. The live run asks
// private.next_fire, which reads a time the clocks skip as the moment they change, as wallClockToIso does (ruling EN80).
function nextRecurring(w: { weekdays?: number[]; month_days?: number[]; at: string }, zone: string, after: number): number {
  try {
    const today = localDate(new Date(after), zone);
    for (let i = 0; i <= 31; i++) {
      const day = addDays(today, i);
      const date = new Date(`${day}T00:00:00Z`);
      if (!(w.weekdays ? w.weekdays.includes(date.getUTCDay()) : (w.month_days ?? []).includes(date.getUTCDate()))) continue;
      const at = Date.parse(wallClockToIso(`${day}T${w.at}`, zone) ?? "");
      if (at > after) return at;
    }
    return after; // no day chosen: a draft, which a test never runs
  } catch {
    return zone === "UTC" ? after : nextRecurring(w, "UTC", after); // a zone the runtime does not know
  }
}

// The workflow's sending hours (Task 81) at `after`, in `zone`: null inside them, else when they next open. The live run asks
// private.window_open_at (minutes here, seconds there: the same answer for a test). At most 8 days of candidates (carry 5).
function windowOpenAt(w: SendWindow, zone: string, after: number): number | null {
  try {
    const today = localDate(new Date(after), zone);
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(after));
    for (let i = 0; i <= 7; i++) {
      const day = addDays(today, i);
      if (!w.weekdays.includes(new Date(`${day}T00:00:00Z`).getUTCDay())) continue;
      if (i === 0 && time >= w.start) {
        if (time < w.end) return null;
        continue;
      }
      const at = Date.parse(wallClockToIso(`${day}T${w.start}`, zone) ?? "");
      if (at > after) return at;
    }
  } catch {
    // a zone the runtime does not know: the test does not wait
  }
  return null;
}

// send_sms's email fallback (Task 30), as step.ts reads it.
function emailTexts(value: unknown): Texts | null {
  const v = value as { subject?: unknown; body?: unknown } | null | undefined;
  return v && typeof v.subject === "string" && typeof v.body === "string" ? { subject: v.subject, body: v.body } : null;
}

export async function simulateRun(def: WorkflowDefinition, lookups: TestLookups): Promise<TestStep[]> {
  const steps: TestStep[] = [];
  const start = lookups.now.getTime();
  let now = start;
  const gotos = new Map<string, number>();
  const at = (ms: number) => when(ms, lookups.zone, start);
  const canSend = lookups.canSend ?? { email: true, sms: true };
  // closed days are whole days of the client's: asked once per day the test reaches
  const closedDays = new Map<string, Date | null>();
  async function closedUntil(ms: number): Promise<Date | null> {
    let day: string;
    try {
      day = localDate(new Date(ms), lookups.context.client.timezone);
    } catch {
      day = iso(ms).slice(0, 10); // a zone the runtime does not know
    }
    if (!closedDays.has(day)) closedDays.set(day, await lookups.closedUntil(new Date(ms)));
    return closedDays.get(day) ?? null;
  }

  // A permanent failure, as step.ts's fail(): the step's on_fail, or its kind's default.
  function fail(node: ActionNode, spec: ActionSpec, code: string, detail: Record<string, string>, opts: { task?: boolean; channel?: "sms" | "email"; rendered?: Texts } = {}): Next {
    const onFail = node.on_fail ?? { mode: spec.defaultOnFail };
    const mode = opts.task ? "task" : onFail.mode;
    const words = `${finalText(code)}${detail.key ? ` (${detail.key})` : ""}`;
    const base = { nodeId: node.id, reason: code, ...(opts.rendered ? { rendered: opts.rendered } : {}) };
    if (mode === "stop") {
      steps.push({ ...base, kind: "failed", detail, text: `Would fail: ${words}. The run would stop here.` });
      return false;
    }
    const title = ("title" in onFail && onFail.title?.trim()) || failureTitle(spec, code, detail, opts.channel);
    const after = { continue: " Goes on to the next step.", task: ` A task would be made: «${title}»`, path: " Takes its own steps." }[mode];
    steps.push({ ...base, kind: "step_failed", detail: { ...detail, then: mode }, text: `Would fail: ${words}.${after}` });
    const next = nextNodeId(def, node.id);
    return mode === "path" && onFail.mode === "path" ? (onFail.nodes[0]?.id ?? next) : next;
  }

  // step.ts visitStartsFirst, on the test's appointment and its own clock
  function visitStartsFirst(node: ActionNode, until: number): boolean {
    if (node.content_class !== "appointment" && def.settings.subject !== "appointment") return false;
    const start = lookups.context.appointment ? Date.parse(lookups.context.appointment.starts_at) : Number.NaN;
    return start > now && until >= start;
  }

  async function message(node: ActionNode, spec: ActionSpec, channel: "sms" | "email", texts: Texts, fallback: Texts | null): Promise<Next> {
    const next = nextNodeId(def, node.id);
    const word = channel === "sms" ? "text" : "email";
    // rendered up front, so the author sees the message even when it would not go out
    const rendered: Texts = { body: "" };
    let renderFailure: { code: string; key: string } | null = null;
    for (const [field, value] of Object.entries(texts) as [keyof Texts, string][]) {
      const result = renderText(value, lookups.context);
      if (result.ok) rendered[field] = result.text;
      else renderFailure ??= { code: result.code, key: result.key };
    }
    const shown = renderFailure ? undefined : rendered;
    // the executor's order (step.ts sendMessage)
    if (!node.purpose) return fail(node, spec, "PURPOSE_MISSING", {}, { channel, rendered: shown });
    if (!lookups.context.contact) return fail(node, spec, "NO_CONTACT", {}, { channel });
    if (!canSend[channel]) return fail(node, spec, "CONNECTION_MISSING", {}, { channel, rendered: shown });
    // the from-name shows in the inbox: it passes the copy rules and the content gate with the subject and body (step.ts, review M1)
    const fromName = channel === "email" ? senderDetails(def.settings.sender, node.params as Record<string, unknown>).fromName : undefined;
    const authored = fromName === undefined ? Object.values(texts) : [...Object.values(texts), fromName];
    if (lookups.statusOnly && authored.some((text) => clientCopyProblem(text))) return fail(node, spec, "CLIENT_COPY_CLAIM", {}, { task: true, channel, rendered: shown });
    if (renderFailure) return fail(node, spec, renderFailure.code, /^[a-z]+\.[A-Za-z0-9_]{1,60}$/.test(renderFailure.key) ? { key: renderFailure.key } : {}, { channel });
    // Task C200 fix round 1 (M2, EN422): nothing left once the sentences of links it cannot give drop: skipped, as the engine skips it
    if (!rendered.body.trim()) {
      steps.push({ nodeId: node.id, kind: "skipped", reason: "NOTHING_LEFT", text: `Skipped: ${reasonText("NOTHING_LEFT")}.` });
      return next;
    }
    const gateInput ={ channel, purpose: node.purpose, firstSms: false, businessName: lookups.context.client.name };
    for (const text of fromName === undefined ? Object.values(rendered) : [...Object.values(rendered), fromName]) {
      const check = contentCheck(text, gateInput);
      if (!check.ok) return fail(node, spec, check.code, {}, { task: true, channel, rendered });
    }
    if (channel === "sms" && rendered.body.length > SMS_MAX) return fail(node, spec, "TEXT_TOO_LONG", {}, { channel, rendered });
    const window = def.settings.send_window;
    const business = def.settings.timezone === "business";
    for (let holds = 0; holds <= MAX_HOLDS; holds++) {
      // the workflow's sending hours (Task 81), in its zone setting, before each ask of the gate (which then applies quiet hours and the
      // rest): a gate hold that ends outside them waits for them again, as the live run does (review M2)
      const opens = window ? windowOpenAt(window, business ? lookups.context.client.timezone : lookups.zone, now) : null;
      // EN146 (fix round 2): hours that open at or after a visit still ahead skip the step (its email meets the same hours)
      if (opens !== null && visitStartsFirst(node, opens)) {
        steps.push({ nodeId: node.id, kind: "skipped", reason: "VISIT_STARTS_FIRST", text: `Skipped: ${reasonText("VISIT_STARTS_FIRST")}.` });
        return next;
      }
      if (window && opens !== null) {
        const text = `Would wait for this workflow's sending hours (${windowWords(window)}, ${business ? "business's" : "contact's"} time zone).`;
        steps.push({ nodeId: node.id, kind: "held", reason: "SEND_WINDOW", detail: { until: iso(opens) }, text });
        now = opens;
      }
      const decision = await lookups.gate(channel, node.purpose, node.send_anyway ?? false, node.content_class ?? null, new Date(now), rendered.body);
      if (decision.decision === "send") {
        let body = rendered.body;
        if (channel === "sms" && decision.first_sms) {
          const first = contentCheck(body, { ...gateInput, firstSms: true });
          if (first.ok) body = first.text;
        }
        if (channel === "sms" && body.length > SMS_MAX) return fail(node, spec, "TEXT_TOO_LONG", {}, { channel, rendered: { body } });
        steps.push({ nodeId: node.id, kind: "step_done", detail: { channel }, rendered: { ...rendered, body }, text: `Would send this ${word}${now > start ? ` ${at(now)}` : ""}.` });
        return next;
      }
      const reason = decision.reason ?? "GATE_ERROR";
      const until = decision.until ? Date.parse(decision.until) : Number.NaN;
      // EN146 (step.ts gateDecision): a visit's text is never held to the visit's start or later
      if (decision.decision === "hold" && reason !== "GATE_ERROR" && channel === "sms" && visitStartsFirst(node, until)) {
        if (fallback !== null) {
          steps.push({ nodeId: node.id, kind: "blocked", reason: "VISIT_STARTS_FIRST", detail: { channel, then: "email" }, rendered, text: `Would not send: ${reasonText("VISIT_STARTS_FIRST")}. It would send the email instead.` });
          return message(node, spec, "email", fallback, null);
        }
        steps.push({ nodeId: node.id, kind: "skipped", reason: "VISIT_STARTS_FIRST", text: `Skipped: ${reasonText("VISIT_STARTS_FIRST")}.` });
        return next;
      }
      if (decision.decision === "hold") {
        const detail = Number.isNaN(until) ? undefined : { until: iso(until) };
        // these holds wait on a person or on the gate itself: the run stays here
        if (reason === "ZONE_NEEDED" || reason === "GATE_ERROR" || Number.isNaN(until)) {
          const words = reason === "ZONE_NEEDED" ? "The run would wait here until someone sets their time zone (a task asks for it)." : "The run would try again later.";
          steps.push({ nodeId: node.id, kind: "held", reason, detail, rendered, text: `Held: ${reasonText(reason)}. ${words}` });
          return false;
        }
        steps.push({ nodeId: node.id, kind: "held", reason, detail, text: `Held: ${reasonText(reason)}. It would go out ${at(until)}.` });
        now = Math.max(now, until);
        continue;
      }
      // a block: the email fallback, on for someone who opted out, else the step's on_fail (a task by default)
      const words = reason === "NO_CONSENT" ? `no ${channel === "sms" ? "SMS" : "email"} consent` : finalText(reason);
      const toEmail = decision.fallback === "email" && channel === "sms" && fallback !== null;
      const goesOn = reason === "OPTED_OUT" || reason === "DND" || decision.fallback === "none";
      const onFail = node.on_fail ?? { mode: spec.defaultOnFail };
      const then = toEmail ? "email" : goesOn ? "none" : onFail.mode;
      const after = {
        email: " It would send the email instead.",
        none: " The run goes on.",
        stop: " The run would stop here.",
        continue: " Goes on to the next step.",
        task: ` A task would be made: «${("title" in onFail && onFail.title?.trim()) || failureTitle(spec, reason, {}, channel)}»`,
        path: " Takes its own steps.",
      }[then];
      steps.push({ nodeId: node.id, kind: "blocked", reason, detail: { channel, then }, rendered, text: `Would not send: ${words}.${after}` });
      if (toEmail) return message(node, spec, "email", fallback, null);
      if (goesOn || then === "continue" || then === "task") return next;
      if (then === "path" && onFail.mode === "path") return onFail.nodes[0]?.id ?? next;
      return false;
    }
    steps.push({ nodeId: node.id, kind: "held", reason: "GATE_ERROR", text: "It would keep waiting until the sending rules let it go." });
    return false;
  }

  async function action(node: ActionNode): Promise<Next> {
    const spec = actionSpec(node.kind)!; // the draft was parsed strictly: the kind and its params are valid
    const params = spec.params.parse(node.params) as Record<string, unknown>;
    // Task 37: "Try the payment again" charges a saved card or sends a pay link: nothing leaves in a test
    if (node.kind === "payment.retry") {
      steps.push({ nodeId: node.id, kind: "step_done", text: `Would ${lowerFirst(spec.describe(params, lookups.names))}. Nothing leaves in a test.` });
      return nextNodeId(def, node.id);
    }
    if (spec.sends) {
      // Task 36: "Send an estimate" sends its fixed words by the channel it names
      if (node.kind === "estimate.send") {
        const channel = params.channel === "sms" ? "sms" : "email";
        return message(node, spec, channel, { ...ESTIMATE_TEXTS[channel] }, null);
      }
      const texts: Texts = { ...(spec.sends === "email" ? { subject: String(params.subject) } : {}), body: String(params.body) };
      return message(node, spec, spec.sends, texts, emailTexts(params.email_fallback));
    }
    // Task 33: a test never calls the AI (and spends nothing); the steps after a draft get a sample in its place
    if (spec.group === "AI") {
      if (node.kind === "ai_draft") lookups.context.drafts[String(params.name)] = "A sample of the AI's draft";
      steps.push({ nodeId: node.id, kind: "step_done", text: `Would ${lowerFirst(spec.describe(params, lookups.names))}. A test never uses the AI.` });
      return nextNodeId(def, node.id);
    }
    if (spec.delivery !== "internal") {
      steps.push({ nodeId: node.id, kind: "step_done", text: `Would ${lowerFirst(spec.describe(params, lookups.names))}. Nothing leaves in a test.` });
      return nextNodeId(def, node.id);
    }
    // "Remove from a workflow", this one or all of them: the executor ends the run at this step (REMOVED_BY_STEP)
    if (node.kind === "workflow.remove" && (params.from === "this" || params.from === "all")) {
      steps.push({ nodeId: node.id, kind: "exited", reason: "REMOVED_BY_STEP", text: `Would ${lowerFirst(spec.describe(params))}. The run would end here.` });
      return false;
    }
    const values = { ...params };
    for (const field of spec.textFields ?? []) {
      if (typeof params[field] !== "string") continue;
      const result = renderText(params[field] as string, lookups.context);
      if (!result.ok) return fail(node, spec, result.code, /^[a-z]+\.[A-Za-z0-9_]{1,60}$/.test(result.key) ? { key: result.key } : {});
      values[field] = result.text;
    }
    steps.push({ nodeId: node.id, kind: "step_done", text: `Would ${lowerFirst(spec.describe(values, lookups.names))}` });
    return nextNodeId(def, node.id);
  }

  async function wait(node: Extract<WorkflowNode, { type: "wait" }>): Promise<Next> {
    const w = node.wait;
    const next = nextNodeId(def, node.id);
    if (w.kind === "record") {
      steps.push({ nodeId: node.id, kind: "failed", reason: "NOT_BUILT", text: "This kind of wait is not available yet: the run would stop here." });
      return false;
    }
    if (w.kind === "conditions") {
      // checked once, as the executor checks it (step.ts runConditions), with the test's facts at the time the run would reach it
      if (matchesWhen(w.when, { ...lookups.facts, now })) {
        steps.push({ nodeId: node.id, kind: "resumed", reason: "CONDITION_WAIT", text: "Conditions met: goes on." });
        return next;
      }
      const minutes = w.timeout_minutes ?? node.max_days * 1_440; // EN18
      const gaveUp = now + minutes * MINUTE;
      const then = w.on_timeout.length ? "goes down the 'gave up waiting' steps" : "goes on";
      steps.push({ nodeId: node.id, kind: "resumed", reason: "WAIT_TIMEOUT", detail: { until: iso(gaveUp) }, text: `Conditions not met in the test: after ${duration(minutes)} it ${then}.` });
      now = gaveUp;
      return w.on_timeout[0]?.id ?? next;
    }
    // a recurring wait's days and hours follow the workflow's zone setting: the contact's (lookups.zone: theirs, else the client's) or the client's
    const recurringZone = def.settings.timezone === "business" ? lookups.context.client.timezone : lookups.zone;
    const until =
      w.kind === "duration" ? now + w.minutes * MINUTE
      : w.kind === "until" ? Date.parse(w.at)
      : w.kind === "recurring" ? nextRecurring(w, recurringZone, now)
      : w.kind === "business_days" ? addBusinessDays(new Date(now), w.days, recurringZone).getTime() // Task R6b-2: the engine's add_business_days
      : now + (w.timeout_minutes ?? node.max_days * 1_440) * MINUTE;
    if (until <= now) {
      if (node.if_passed === "exit") {
        steps.push({ nodeId: node.id, kind: "exited", reason: "WAIT_PASSED", text: "The date has passed, so the run would end here." });
        return false;
      }
      if (node.if_passed === "skip" && next) {
        steps.push({ nodeId: node.id, kind: "skipped", reason: "WAIT_PASSED", text: "The date has passed, so the next step would be skipped." });
        return nextNodeId(def, next);
      }
      steps.push({ nodeId: node.id, kind: "resumed", reason: "WAIT_PASSED", text: "The date has passed: goes on." });
      return next;
    }
    if (until - now > node.max_days * DAY) {
      steps.push({ nodeId: node.id, kind: "exited", reason: "WAIT_MAX", text: "The wait would be longer than its limit, so the run would end here." });
      return false;
    }
    const detail = { until: iso(until) };
    if (w.kind === "event") {
      const minutes = Math.round((until - now) / MINUTE);
      steps.push({ nodeId: node.id, kind: "waiting", detail, text: `Would wait for ${EVENT_WORDS[w.event] ?? "it to happen"} until ${at(until)}.` });
      steps.push({ nodeId: node.id, kind: "resumed", reason: "WAIT_TIMEOUT", text: `${NO_EVENT[w.event] ?? "It did not happen"} in the test: goes on after ${duration(minutes)}.` });
      now = until;
      return w.on_timeout[0]?.id ?? next;
    }
    const text =
      w.kind === "duration" ? `Would wait ${duration(w.minutes)}, until ${at(until)}.`
      : w.kind === "recurring" ? `Would wait until ${recurringWords(w, def.settings.timezone)}.`
      : w.kind === "business_days" ? `Would ${businessDaysWords(w.days).toLowerCase()}, until ${at(until)}.`
      : `Would wait until ${at(until)}.`;
    steps.push({ nodeId: node.id, kind: "waiting", detail, text });
    now = until;
    return next;
  }

  let nodeId: string | null = firstNodeId(def);
  for (let visits = 0; nodeId !== null; visits++) {
    if (visits >= MAX_VISITS) {
      steps.push({ nodeId, kind: "paused", reason: "LOOP_NODE_VISITS", text: "The run would pause here: it reached 500 steps." });
      return steps;
    }
    if (steps.length > MAX_STEPS - STEPS_PER_VISIT) {
      steps.push({ nodeId, kind: "paused", reason: "TEST_STOPPED", text: "The test stopped here: the workflow kept looping." });
      return steps;
    }
    const node = findNode(def, nodeId);
    if (!node) {
      steps.push({ nodeId: "", kind: "failed", reason: "INVALID_DEFINITION", text: "A step it goes to does not exist: the run would stop here." });
      return steps;
    }
    // the workflow's closed-day pause holds every step, as in the executor
    if (def.settings.pause_on_closed_days) {
      const closed = await closedUntil(now);
      if (closed && closed.getTime() > now) {
        steps.push({ nodeId: node.id, kind: "held", reason: "CLOSED_DAY", detail: { until: iso(closed.getTime()) }, text: `Would wait until ${at(closed.getTime())}: the business is closed that day.` });
        now = closed.getTime();
      }
    }
    let next: Next;
    switch (node.type) {
      case "wait":
        next = await wait(node);
        break;
      case "if_else": {
        // the executor's own matcher on the same records (step.ts), at the time the run would reach it (after the waits before it), so a
        // test and a live run take the same path
        const index = node.branches.findIndex((b) => matchesWhen(b.when, { ...lookups.facts, now }));
        const branch = node.branches[index];
        const byTrigger = lookups.facts.run.trigger === null && node.branches.some((b) => b.when.any.some((set) => set.all.some((c) => c.field === "run.trigger")));
        const said = branch ? `Path «${branch.label.trim() || `Path ${index + 1}`}» matches` : "No path matches: goes to Otherwise";
        steps.push({ nodeId: node.id, kind: "branch", detail: { branch: index >= 0 ? index : "else" }, text: byTrigger ? `${said}. No trigger in a test run.` : said });
        next = (branch ? branch.nodes : node.else)[0]?.id ?? nextNodeId(def, node.id);
        break;
      }
      case "split": {
        // a run for the whole business has no contact or deal to share out: the executor stops it here (SPLIT_NEEDS_RECORD), so does the test
        if (def.settings.subject === "client") {
          steps.push({ nodeId: node.id, kind: "failed", reason: "SPLIT_NEEDS_RECORD", text: `Would fail: ${reasonText("SPLIT_NEEDS_RECORD")}. The run would stop here.` });
          next = false;
          break;
        }
        // the executor's own draw (step.ts): a hash of the workflow, the step and the record, so this contact takes the path a live run would
        const { workflowId, type, id, standIn } = lookups.subject;
        const index = splitPath(node.paths.map((p) => p.percent), splitSeed(workflowId, node.id, type, id));
        const path = node.paths[index];
        const said = `${path?.label.trim() || `Path ${index + 1}`} (${path?.percent ?? 0}%)`;
        steps.push({
          nodeId: node.id,
          kind: "branch",
          // the live line's detail: the path's number and id (the log keeps the path's id and the split mark, so the run log reads it as a live line)
          detail: { branch: index, ...(path ? { path: path.id } : {}), split: true },
          text: standIn ? `Would take ${said} as an example: this contact has no deal, and each deal takes its own path.` : `Would take ${said}: this ${splitNoun(type)} always takes this path`,
        });
        next = path?.nodes[0]?.id ?? nextNodeId(def, node.id);
        break;
      }
      case "go_to": {
        const count = gotos.get(node.id) ?? 0;
        if (count < node.max) {
          gotos.set(node.id, count + 1);
          steps.push({ nodeId: node.id, kind: "step_done", text: `Would go back to an earlier step (${count + 1} of ${node.max} times).` });
          next = node.target;
        } else {
          steps.push({ nodeId: node.id, kind: "step_done", text: `Would go on: it went back ${node.max} times already.` });
          next = nextNodeId(def, node.id);
        }
        break;
      }
      case "exit":
        steps.push({ nodeId: node.id, kind: "exited", text: "The workflow would end here." });
        next = false;
        break;
      case "approval":
        // Task 32: a live run waits for a person; the test goes on as if the drafts were approved as written
        steps.push({
          nodeId: node.id,
          kind: "waiting",
          reason: "APPROVAL_WAIT",
          text: `Would wait up to ${duration(node.timeout_hours * 60)} for ${"user_id" in node.approver ? "the person this step names" : "an owner or admin"} to approve. The test goes on as if approved.`,
        });
        next = nextNodeId(def, node.id);
        break;
      case "action":
        next = await action(node);
        break;
    }
    if (next === false) return steps;
    nodeId = next;
  }
  steps.push({ nodeId: "", kind: "completed", text: "The run would end here." });
  return steps;
}
