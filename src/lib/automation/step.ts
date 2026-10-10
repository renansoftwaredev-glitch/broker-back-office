// One step of one claimed run (spec 4.2–4.6). The run is leased (engine_claim, 120 s) and every write goes through Task 7's step
// functions with that lease, so once another executor holds the run nothing here changes it. Order:
//   1. (run.ts) the version is parsed strictly and checked; one that does not read fails closed.
//   2. The run's own marks: a reply that stops it, a person's Skip, a goal that fired.
//   3. The workflow's closed-day pause.
//   4. The node: waits, branches, go_to, exit, approval (not built yet), actions. An internal action is one engine_apply. An outside one
//      is engine_begin, the provider call outside any transaction, then engine_finish; a lost outcome follows the step's delivery class
//      (a message is never sent twice). A message also passes the copy rules, its placeholders, the send gate and the content gate.
//   5. A failure follows the step's on_fail.
// Logs carry codes and ids only, never a message, an address or a provider's words. History lines the executor writes itself hold codes
// and ids only too (the step functions mask what they are given).
import type { Json, Tables } from "@/lib/database.types";
import { stripSensitive } from "@/lib/funding/sensitive";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { actionSpec } from "./catalog";
import { clientCopyProblem, contentCheck } from "./content";
import { findNode, nextNodeId, type WorkflowDefinition, type WorkflowNode } from "./definition";
import { buildEffect, type Effect, loadRecord } from "./effects";
import { AUTH_WAIT_MS, classify, GATE_ERROR_HOLD_MS, ProviderError, retryDelayMs } from "./errors";
import { type ActionNode, type Executor, executorFor } from "./executors";
import { type PlaceholderContext, renderText } from "./placeholders";
import type { ActionSpec } from "./registry";
import type { Providers, SafePost } from "./run";

// The client facts a step reads, loaded once per client per tick (run.ts).
export type ClientFacts = {
  name: string;
  timezone: string;
  bookingUrl: string | null;
  reviewUrl: string | null;
  packKey: string | null;
  location: { phone: string | null; address: string | null } | null; // the client's first location
  settings: Tables<"messaging_settings"> | null;
};

export type StepContext = {
  db: ScopedDb;
  run: Tables<"enrollments">;
  def: WorkflowDefinition;
  now: number;
  random: () => number;
  demo: boolean;
  statusOnly: boolean;
  providers: Providers;
  post: SafePost;
  log: Pick<Console, "error">;
  client: ClientFacts;
  version: number; // the run's version number, for the history lines written here
};

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const SMS_MAX = 1_600;
const NONE: Effect = { kind: "none" };

type Next = { node_id: string | null; next_run_at?: string; wait?: Json; goto?: { node: string; count: number }; vars?: Record<string, string> };
type Detail = Record<string, string | number | null>;
type Texts = { subject?: string; body: string };
type StepRow = { id: number; status: string; error_code: string | null };
type GateDecision = { go: false; decision: "hold" | "block"; reason?: string; until?: string; fallback?: "email" | "task" | "none" };
type Begun = { applied: false } | { existing: string } | GateDecision | { go: true; step_run_id: number; message_id: number | null; first_sms: boolean; to: Json };

// The keys Task 4, Task 6 and this file keep in enrollments.wait.
type RunWait = { node?: string; until?: string; event?: string; timeout_at?: string; fired?: string; event_id?: number; stop?: string; skip?: boolean };

// ---------------------------------------------------------------- errors

const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

// The SQLSTATE of a database error raised here or in effects.ts, if it is one.
const sqlState = (error: unknown): string | undefined => {
  const code = error instanceof Error ? /\(database error (\w+)\)/.exec(error.message)?.[1] : undefined;
  return code && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
};

/** What goes in a log for a failure: a code, never a message (a message can quote a contact, a phone number or a token). */
export function failureCode(error: unknown): string {
  if (error instanceof ProviderError) return error.code;
  const database = error instanceof Error ? /\(database error (\w+)\)/.exec(error.message)?.[1] : undefined;
  return database ? `DB_${database}` : "UNEXPECTED";
}

// ---------------------------------------------------------------- helpers

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (at: string | null) => (at === null ? null : Date.parse(at));
const num = (value: unknown) => (typeof value === "number" ? value : null);
const objectOf = (value: Json): Record<string, Json | undefined> => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const isCode = (value: unknown): value is string => typeof value === "string" && /^[A-Z0-9_]{1,64}$/.test(value);
export const stepKey = (run: Pick<Tables<"enrollments">, "id" | "node_id" | "visit_no">) => `${run.id}:${run.node_id}:${run.visit_no}`;

async function call<T>(ctx: StepContext, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await ctx.db.rpc(name as "engine_apply", args as never);
  if (error) throw dbError(name, error);
  return data as T;
}

const lease = ({ run }: StepContext) => ({ p_enrollment_id: run.id, p_lock: run.locked_until });
const at = (ctx: StepContext) => ({ ...lease(ctx), p_node_id: ctx.run.node_id, p_visit_no: ctx.run.visit_no });

// true when applied; false when the lease is gone or the run paused at its visit limit: nothing more for this run.
async function apply(ctx: StepContext, effect: Effect, next: Next): Promise<boolean> {
  return (await call<{ applied?: boolean }>(ctx, "engine_apply", { ...at(ctx), p_effect: effect, p_next: next })).applied === true;
}

const hold = (ctx: StepContext, until: string, reason: string, opts: { attempt?: number; detail?: Detail; release?: boolean } = {}) =>
  call<boolean>(ctx, "engine_hold", {
    ...lease(ctx),
    p_until: until,
    p_reason: reason,
    p_detail: opts.detail ?? {},
    p_attempt: opts.attempt ?? ctx.run.attempt,
    p_release: opts.release ?? false,
  });

const stop = (ctx: StepContext, status: "failed" | "exited", reason: string | null, detail: Detail = {}) =>
  call<boolean>(ctx, "engine_stop", { ...lease(ctx), p_status: status, p_reason: reason, p_detail: detail });

// false: the outcome is recorded but the lease is gone (EN37); stop working this run.
const finish = (ctx: StepContext, stepRunId: number, status: "done" | "failed" | "unknown", providerRef: string | null, code: string | null, next: Next | null) =>
  call<boolean>(ctx, "engine_finish", { ...lease(ctx), p_step_run_id: stepRunId, p_status: status, p_provider_ref: providerRef, p_error_code: code, p_next: next });

// A history line the executor writes itself (goal, waiting, resumed, branch, skipped, blocked, step_failed): codes, ids, times and
// placeholder keys. Its strings are masked and cut like any detail (carry 14), though none holds free text.
async function note(ctx: StepContext, kind: string, reason: string | null, detail: Detail) {
  const { run } = ctx;
  const masked = Object.fromEntries(Object.entries(detail).map(([key, value]) => [key, typeof value === "string" ? stripSensitive(value).text.slice(0, 200) : value]));
  const { error } = await ctx.db.insert("enrollment_events", {
    enrollment_id: run.id,
    workflow_id: run.workflow_id,
    version: ctx.version,
    node_id: run.node_id,
    kind,
    reason_code: reason,
    detail: masked,
    test: run.test,
  });
  if (error) throw dbError("write the run history", error);
}

async function stepAt(ctx: StepContext): Promise<StepRow | null> {
  const { data, error } = await ctx.db
    .select("step_runs", "id, status, error_code")
    .eq("enrollment_id", ctx.run.id)
    .eq("node_id", ctx.run.node_id)
    .eq("visit_no", ctx.run.visit_no)
    .maybeSingle();
  if (error) throw dbError("read the step", error);
  return data as StepRow | null;
}

// ---------------------------------------------------------------- failures

// Task titles in plain words (Task 14's REASON_TEXT is the log's list; these are the reasons a step here can fail or be blocked with).
const REASON_WORDS: Record<string, string> = {
  COUNSEL_HOLD: "messages for this client are paused",
  TEXT_BACK_BLOCKED: "texts cannot follow a call yet",
  SMS_PROVIDER_NOT_ALLOWED: "this client's texts go only through its GoHighLevel account",
  SMS_CONTENT_CLASS: "only status texts can go to this client's customers",
  SMS_NOT_A_CLIENT: "they have no deal, so they get no status texts",
  OPTED_OUT: "they opted out",
  NO_PHONE: "they have no phone number",
  NO_EMAIL: "they have no email address",
  A2P_NOT_APPROVED: "texts wait for A2P approval",
  GATE_ERROR: "the sending rules could not be checked",
  MISSING_VALUE: "a value in the message is empty",
  UNKNOWN_PLACEHOLDER: "the message names a value that does not exist",
  CLIENT_COPY_CLAIM: "the message breaks the funding copy rules",
  CARD_NUMBER: "the message holds a card or Social Security number",
  REG_Z_TERM: "a marketing message cannot name payment terms",
  REVENUE_PROMISE: "the message promises results",
  TEXT_TOO_LONG: "the text is longer than 1,600 characters",
  PURPOSE_MISSING: "the message is not marked marketing or transactional",
  CONNECTION_MISSING: "nothing is connected to send this",
  CONNECTION_INVALID: "the connection needs to be renewed",
  FIELD_UNKNOWN: "that field does not exist for this client",
  FIELD_INVALID: "the value does not fit the field",
  TIER2_LOCKED: "the Tier 2 checklist opens after enough verified tradelines",
  TIMEZONE_INVALID: "the client's time zone is not valid",
  CR020: "the text held a sensitive number",
  CR021: "these funding figures are locked",
  CR024: "funding deals are closed with Mark funded",
  CR033: "these funding figures are locked",
  EN001: "that person does not work on this client",
  "23503": "a record it needs does not exist",
  "23514": "the record does not allow this change",
};

function failureTitle(spec: ActionSpec, code: string, detail: Detail, channel: "sms" | "email" | undefined): string {
  let words = code === "NO_CONSENT" ? `no ${channel === "sms" ? "SMS" : "email"} consent` : (REASON_WORDS[code] ?? "it could not be done");
  if (typeof detail.key === "string") words += ` (${detail.key})`;
  return channel ? `${channel === "sms" ? "Text" : "Email"} not sent: ${words}. Contact them another way.` : `Step "${spec.label}" did not run: ${words}.`;
}

type FailOpts = {
  noted?: boolean; // engine_finish (or the gate's "blocked" line) already says what happened
  task?: boolean; // a person must see it, whatever on_fail says (copy and content blocks)
  channel?: "sms" | "email"; // a message step: the task title names it
};

// A permanent failure (spec 4.5): the step's on_fail, or its kind's default. stop fails the run; continue, task and path go on.
async function fail(ctx: StepContext, node: ActionNode, spec: ActionSpec, code: string, detail: Detail = {}, opts: FailOpts = {}) {
  const { run, def } = ctx;
  ctx.log.error("engine: a step failed", { code, runId: run.id, nodeId: node.id, clientId: run.client_id });
  const onFail = node.on_fail ?? { mode: spec.defaultOnFail };
  const mode = opts.task ? "task" : onFail.mode;
  if (mode === "stop") return void (await stop(ctx, "failed", code, detail));
  if (!opts.noted) await note(ctx, "step_failed", code, detail);
  const next = nextNodeId(def, node.id);
  if (mode === "continue") return void (await apply(ctx, NONE, { node_id: next }));
  if (mode === "path") return void (await apply(ctx, NONE, { node_id: (onFail.mode === "path" && onFail.nodes[0]?.id) || next }));
  const title = ("title" in onFail && onFail.title?.trim()) || failureTitle(spec, code, detail, opts.channel);
  await apply(ctx, { kind: "task_create", title, due_at: iso(ctx.now) }, { node_id: next });
}

// ---------------------------------------------------------------- the step

export async function runStep(ctx: StepContext): Promise<void> {
  const { run, def } = ctx;
  const wait = objectOf(run.wait) as RunWait;

  // 2. the run's own marks
  if (wait.stop) return void (await stop(ctx, "exited", isCode(wait.stop) ? wait.stop : "REPLIED"));
  const node = run.node_id === null ? undefined : findNode(def, run.node_id);
  if (!node) return void (await stop(ctx, "failed", "INVALID_DEFINITION"));
  // a person's Skip (Task 4 wrote its "skipped" line, EN27)
  if (wait.skip) return void (await apply(ctx, NONE, { node_id: nextNodeId(def, node.id) }));
  const goal = typeof wait.fired === "string" ? def.goals.find((g) => g.on === wait.fired) : undefined;
  if (goal) {
    await note(ctx, "goal", null, { event_id: num(wait.event_id) });
    if ("exit" in goal.then) return void (await stop(ctx, "exited", "GOAL"));
    return void (await apply(ctx, NONE, { node_id: goal.then.go_to }));
  }

  // 3. closed days pause every step of this workflow, not only its messages (the gate holds messages anyway)
  if (def.settings.pause_on_closed_days) {
    const until = await call<string | null>(ctx, "engine_closed_until", { p_at: iso(ctx.now) });
    if (until) return void (await hold(ctx, until, "CLOSED_DAY"));
  }

  // 4. the node
  switch (node.type) {
    case "wait":
      return runWait(ctx, node, wait);
    case "if_else":
      return runBranch(ctx, node);
    case "go_to": {
      const count = num(objectOf(run.goto_counts)[node.id]) ?? 0;
      if (count < node.max) return void (await apply(ctx, NONE, { node_id: node.target, goto: { node: node.id, count: count + 1 } }));
      return void (await apply(ctx, NONE, { node_id: nextNodeId(def, node.id) }));
    }
    case "exit":
      return void (await stop(ctx, "exited", null));
    case "approval":
      return void (await stop(ctx, "failed", "NOT_BUILT")); // Task 32
    case "action":
      return runAction(ctx, node);
  }
}

// ---------------------------------------------------------------- waits

type WaitNode = Extract<WorkflowNode, { type: "wait" }>;

// A wait sets itself on arrival (the run stays at the node with wait = {node, until} or {node, event, timeout_at}, due at that time) and
// moves on when it wakes there: when its time has come, its event fired, or its timeout passed. Woken early (a retry), it waits on.
async function runWait(ctx: StepContext, node: WaitNode, wait: RunWait) {
  const { def } = ctx;
  const w = node.wait;
  const next = nextNodeId(def, node.id);
  if (w.kind === "record") return void (await stop(ctx, "failed", "NOT_BUILT")); // Tasks 22 and 24 add the readers (EF18)

  if (wait.node !== node.id) {
    let until: number;
    if (w.kind === "duration") until = ctx.now + w.minutes * MINUTE;
    else if (w.kind === "until") until = Date.parse(w.at);
    // EN18: an event wait's own timeout, else its limit
    else until = ctx.now + (w.timeout_minutes ?? node.max_days * 1_440) * MINUTE;
    if (until <= ctx.now) return passed(ctx, node);
    if (until - ctx.now > node.max_days * DAY) return void (await stop(ctx, "exited", "WAIT_MAX"));
    const time = iso(until);
    const set = w.kind === "event" ? { node: node.id, event: w.event, timeout_at: time } : { node: node.id, until: time };
    if (await apply(ctx, NONE, { node_id: node.id, next_run_at: time, wait: set })) await note(ctx, "waiting", null, { until: time });
    return;
  }

  if (w.kind === "event" && wait.fired === w.event) {
    if (await apply(ctx, NONE, { node_id: next })) await note(ctx, "resumed", null, { event_id: num(wait.event_id) });
    return;
  }
  const time = w.kind === "event" ? wait.timeout_at : wait.until;
  const until = time ? Date.parse(time) : Number.NaN;
  if (ctx.now < until) {
    const set = w.kind === "event" ? { node: node.id, event: w.event, timeout_at: time } : { node: node.id, until: time };
    return void (await apply(ctx, NONE, { node_id: node.id, next_run_at: iso(until), wait: set }));
  }
  if (w.kind === "event") {
    if (await apply(ctx, NONE, { node_id: w.on_timeout[0]?.id ?? next })) await note(ctx, "resumed", "WAIT_TIMEOUT", {});
    return;
  }
  await apply(ctx, NONE, { node_id: next });
}

// A date that has already passed when the run reaches it: go on (the default), skip the step after it, or end the run.
async function passed(ctx: StepContext, node: WaitNode) {
  const next = nextNodeId(ctx.def, node.id);
  if (node.if_passed === "exit") return void (await stop(ctx, "exited", "WAIT_PASSED"));
  if (node.if_passed === "skip" && next) {
    if (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, next) })) await note(ctx, "skipped", "WAIT_PASSED", { node_id: next });
    return;
  }
  await apply(ctx, NONE, { node_id: next });
}

// ---------------------------------------------------------------- branches

// The first branch whose filter the run's contact passes, else the else list. Task 73 replaces this with conditions on the run's records.
async function runBranch(ctx: StepContext, node: Extract<WorkflowNode, { type: "if_else" }>) {
  let index = -1;
  if (ctx.run.contact_id !== null) {
    for (const [i, branch] of node.branches.entries()) {
      const { data, error } = await ctx.db.rpc("engine_contact_matches", { p_contact_id: ctx.run.contact_id, p_filter: branch.when });
      if (error?.code === "22023") continue; // a filter that no longer reads (a field deleted since) passes nobody, as in matching
      if (error) throw dbError("check a branch", error);
      if (data) {
        index = i;
        break;
      }
    }
  }
  const list = index >= 0 ? node.branches[index]!.nodes : node.else;
  if (await apply(ctx, NONE, { node_id: list[0]?.id ?? nextNodeId(ctx.def, node.id) })) await note(ctx, "branch", null, { branch: index >= 0 ? index : "else" });
}

// ---------------------------------------------------------------- actions

async function runAction(ctx: StepContext, node: ActionNode) {
  const spec = actionSpec(node.kind)!; // strict parsing (run.ts) checked the kind and its params
  const params = spec.params.parse(node.params) as Record<string, unknown>; // the parsed output, never the raw params
  const step = { ...node, params };
  if (spec.sends) {
    const texts = { ...(spec.sends === "email" ? { subject: String(params.subject) } : {}), body: String(params.body) };
    return sendMessage(ctx, step, spec, spec.sends, texts, emailTexts(params.email_fallback));
  }
  if (spec.delivery === "internal") return runInternal(ctx, step, spec, params);
  return runOutside(ctx, step, spec);
}

// send_sms's email fallback (Task 30 adds the param): {subject, body}.
function emailTexts(value: unknown): Texts | null {
  const v = value as { subject?: unknown; body?: unknown } | null | undefined;
  return v && typeof v.subject === "string" && typeof v.body === "string" ? { subject: v.subject, body: v.body } : null;
}

async function placeholderContext(ctx: StepContext): Promise<PlaceholderContext> {
  const { run, client } = ctx;
  let contact: PlaceholderContext["contact"] = null;
  if (run.contact_id !== null) {
    const { data, error } = await ctx.db.select("contacts", "first_name").eq("id", run.contact_id).maybeSingle();
    if (error) throw dbError("read the contact", error);
    contact = { first_name: (data as { first_name: string | null } | null)?.first_name?.trim() || null };
  }
  // the event's values copied into the run at its start, and what earlier steps wrote
  const vars: Record<string, string> = {};
  for (const [key, value] of Object.entries(objectOf(run.vars))) if (typeof value === "string" || typeof value === "number") vars[key] = String(value);
  return {
    client: { name: client.name, timezone: client.timezone, booking_url: client.bookingUrl, review_url: client.reviewUrl },
    location: client.location,
    contact,
    appointment: null, // Task 22
    invoice: null, // Task 24
    owner: null, // no member names are stored yet: {{owner.name}} is a missing value
    drafts: {}, // Task 33
    event: vars,
    vars,
  };
}

async function render(ctx: StepContext, texts: Record<string, string>): Promise<{ ok: true; values: Record<string, string> } | { ok: false; code: string; key: string }> {
  const placeholders = await placeholderContext(ctx);
  const values: Record<string, string> = {};
  for (const [field, text] of Object.entries(texts)) {
    const rendered = renderText(text, placeholders);
    if (!rendered.ok) return rendered;
    values[field] = rendered.text;
  }
  return { ok: true, values };
}

async function runInternal(ctx: StepContext, node: ActionNode, spec: ActionSpec, params: Record<string, unknown>) {
  const texts = Object.fromEntries((spec.textFields ?? []).filter((field) => typeof params[field] === "string").map((field) => [field, params[field] as string]));
  const rendered = Object.keys(texts).length > 0 ? await render(ctx, texts) : { ok: true as const, values: {} };
  if (!rendered.ok) return fail(ctx, node, spec, rendered.code, { key: rendered.key });
  const values = { ...params, ...rendered.values };
  const loaded = await loadRecord(ctx.db, ctx.run, node.kind, values, { timezone: ctx.client.timezone, packKey: ctx.client.packKey });
  if (!loaded.ok) return fail(ctx, node, spec, loaded.code);
  try {
    await apply(ctx, buildEffect(node.kind, values, loaded.record, ctx.now), { node_id: nextNodeId(ctx.def, node.id) });
  } catch (error) {
    // the database refused the effect (23503, 23514, EN001, CR020, CR021, CR024, CR033 and the like: EF6), or a lock or deadlock got in
    // the way (class 40, 55P03), which a later try gets past; anything that is not a database refusal goes up
    const state = sqlState(error);
    if (!state) throw error;
    if (!state.startsWith("40") && state !== "55P03") return fail(ctx, node, spec, state);
    const delay = retryDelayMs(ctx.run.attempt, ms(ctx.run.first_failed_at), ctx.now, ctx.random);
    if (delay === null) return void (await stop(ctx, "failed", state));
    await hold(ctx, iso(ctx.now + delay), "TRANSIENT", { attempt: ctx.run.attempt + 1, detail: { code: state } });
  }
}

// ---------------------------------------------------------------- outside steps

// The lost-outcome table (spec 4.3) for a step key that already has a step run: one begun and never recorded is `unknown` when it may not
// run twice (at_most_once), else it runs again with the same key; a failed one takes its on_fail; done or unknown goes on.
async function resumeStep(ctx: StepContext, node: ActionNode, spec: ActionSpec, existing: StepRow, again?: (stepRunId: number) => Promise<void>) {
  const next = nextNodeId(ctx.def, node.id);
  if (existing.status === "started") {
    if (spec.delivery === "at_most_once" || !again) return void (await finish(ctx, existing.id, "unknown", null, "INTERRUPTED", { node_id: next }));
    return again(existing.id);
  }
  if (existing.status === "failed") return fail(ctx, node, spec, existing.error_code ?? "FAILED", {}, { noted: true, channel: spec.sends });
  await apply(ctx, NONE, { node_id: next });
}

async function runOutside(ctx: StepContext, node: ActionNode, spec: ActionSpec) {
  const executor = executorFor(node.kind);
  if (!executor) return void (await stop(ctx, "failed", "NOT_BUILT"));
  const go = (stepRunId: number) => runExecutor(ctx, node, spec, executor, stepRunId);
  const existing = await stepAt(ctx);
  if (existing) return resumeStep(ctx, node, spec, existing, go);
  const begun = await call<Begun>(ctx, "engine_begin", { ...at(ctx), p_provider: spec.connector, p_send: null });
  if ("existing" in begun) return resumeStep(ctx, node, spec, (await stepAt(ctx))!, go);
  if ("go" in begun && begun.go) return go(begun.step_run_id);
  // stale lease or the visit limit (a step with no message never meets the gate)
}

async function runExecutor(ctx: StepContext, node: ActionNode, spec: ActionSpec, executor: Executor, stepRunId: number) {
  let out: Awaited<ReturnType<Executor>>;
  try {
    out = ctx.demo ? { status: "done", providerRef: "demo" } : await executor(ctx, node, stepKey(ctx.run));
  } catch (error) {
    return providerFailed(ctx, node, spec, stepRunId, spec.connector, error);
  }
  // EN10: a status-only client's run keeps no values from an outside step (amounts and pay links stay out of run vars)
  const vars = out.vars && !ctx.statusOnly ? { vars: out.vars } : {};
  await finish(ctx, stepRunId, "done", out.providerRef ?? null, null, { node_id: nextNodeId(ctx.def, node.id), ...vars });
}

// A provider's failure by class (spec 4.5). Only the code is kept or logged.
async function providerFailed(ctx: StepContext, node: ActionNode, spec: ActionSpec, stepRunId: number, provider: string, error: unknown, channel?: "sms" | "email") {
  const { run } = ctx;
  const code = error instanceof ProviderError ? error.code : "UNEXPECTED";
  ctx.log.error("engine: a provider call failed", { code, runId: run.id, nodeId: node.id, clientId: run.client_id });
  switch (classify(error, spec.delivery)) {
    case "permanent":
      if (await finish(ctx, stepRunId, "failed", null, code, null)) await fail(ctx, node, spec, code, {}, { noted: true, channel });
      return;
    case "auth": {
      // the connection needs the owner: it shows as invalid, and the step waits up to 72 h for a reconnect (engine_connection_restored)
      const { error: updateError } = await ctx.db.update("connections", { status: "invalid", last_error_code: code }).eq("provider", provider);
      if (updateError) throw dbError("mark the connection invalid", updateError);
      const deadline = (ms(run.first_failed_at) ?? ctx.now) + AUTH_WAIT_MS;
      if (ctx.now < deadline) return void (await hold(ctx, iso(deadline), "CONNECTION_INVALID", { detail: { provider, code } }));
      if (await finish(ctx, stepRunId, "failed", null, "CONNECTION_INVALID", null)) await stop(ctx, "failed", "CONNECTION_INVALID");
      return;
    }
    case "rate_limit":
      // the attempt stays: being told to slow down is not a failure of the step
      await hold(ctx, iso(ctx.now + ((error as ProviderError).retryAfterMs ?? MINUTE)), "RATE_LIMIT", { detail: { code } });
      return;
    case "transient": {
      // nothing was done, or doing it again is safe: the next rung of the ladder, then the dead letter
      const delay = retryDelayMs(run.attempt, ms(run.first_failed_at), ctx.now, ctx.random);
      if (delay === null) {
        if (await finish(ctx, stepRunId, "failed", null, code, null)) await stop(ctx, "failed", code);
        return;
      }
      await hold(ctx, iso(ctx.now + delay), "TRANSIENT", { attempt: run.attempt + 1, detail: { code }, release: true });
      return;
    }
    default:
      // unknown: it may have been sent, so it is never sent again, and the run goes on
      await finish(ctx, stepRunId, "unknown", null, code, { node_id: nextNodeId(ctx.def, node.id) });
  }
}

// ---------------------------------------------------------------- messages

// A customer message. Its order (EF7, Task 8): the copy rules on the step's own text (status-only clients), the placeholders, the content
// gate on the rendered text, the send gate (engine_begin, under the contact's send lock), then the first text's name and STOP line and the
// 1,600-character limit. The text sent is the one rendered here, to the address the gate checked; messages.body is the masked copy.
async function sendMessage(ctx: StepContext, node: ActionNode, spec: ActionSpec, channel: "sms" | "email", texts: Texts, fallback: Texts | null): Promise<void> {
  const purpose = node.purpose;
  if (!purpose) return fail(ctx, node, spec, "PURPOSE_MISSING", {}, { channel });
  const existing = await stepAt(ctx);
  if (existing) return resumeStep(ctx, node, spec, existing);

  const provider = (channel === "email" ? ctx.client.settings?.email_provider : ctx.client.settings?.sms_provider) ?? null;
  const email = ctx.providers.email;
  const sms = ctx.providers.sms;
  if (!ctx.demo && (!provider || (channel === "email" ? !email : !sms))) return fail(ctx, node, spec, "CONNECTION_MISSING", {}, { channel });
  if (ctx.statusOnly && Object.values(texts).some((text) => clientCopyProblem(text))) return fail(ctx, node, spec, "CLIENT_COPY_CLAIM", {}, { task: true, channel });
  const rendered = await render(ctx, texts);
  if (!rendered.ok) return fail(ctx, node, spec, rendered.code, { key: rendered.key }, { channel });
  const out = rendered.values as Texts;
  const gate = { channel, purpose, firstSms: false, businessName: ctx.client.name };
  for (const text of Object.values(out)) {
    const check = contentCheck(text, gate);
    if (!check.ok) return fail(ctx, node, spec, check.code, {}, { task: true, channel });
  }
  if (channel === "sms" && out.body.length > SMS_MAX) return fail(ctx, node, spec, "TEXT_TOO_LONG", {}, { channel });

  const begun = await call<Begun>(ctx, "engine_begin", {
    ...at(ctx),
    p_provider: provider ?? "demo",
    p_send: { channel, purpose, content_class: node.content_class, send_anyway: node.send_anyway ?? false, subject: out.subject, body: out.body },
  });
  if ("existing" in begun) return resumeStep(ctx, node, spec, (await stepAt(ctx))!);
  if (!("go" in begun)) return; // stale lease or the visit limit
  if (!begun.go) return gateDecision(ctx, node, spec, channel, begun, fallback);

  let body = out.body;
  if (channel === "sms") {
    if (begun.first_sms) {
      const first = contentCheck(body, { ...gate, firstSms: true });
      if (first.ok) body = first.text;
    }
    if (body.length > SMS_MAX) {
      if (await finish(ctx, begun.step_run_id, "failed", null, "TEXT_TOO_LONG", null)) await fail(ctx, node, spec, "TEXT_TOO_LONG", {}, { noted: true, channel });
      return;
    }
    if (body !== out.body) {
      const { error } = await ctx.db.update("messages", { body }).eq("id", begun.message_id!);
      if (error) throw dbError("record the text as sent", error);
    }
  }
  const to = String(begun.to); // the address the gate checked (carry 11), never the contact read again
  let providerId: string;
  try {
    if (ctx.demo) providerId = "demo";
    else if (channel === "email") providerId = (await email!.send({ clientId: ctx.run.client_id, to, subject: out.subject ?? "", body })).providerId;
    else providerId = (await sms!.send({ clientId: ctx.run.client_id, to, body, messageId: begun.message_id! })).providerId;
  } catch (error) {
    return providerFailed(ctx, node, spec, begun.step_run_id, provider ?? "demo", error, channel);
  }
  await finish(ctx, begun.step_run_id, "done", providerId, null, { node_id: nextNodeId(ctx.def, node.id) });
}

// The gate said no (nothing was written): a hold waits for its time; a block takes the step's email fallback, goes on for someone who
// opted out, or follows on_fail (a task by default). A second GATE_ERROR in a row blocks (fail closed, spec 5).
async function gateDecision(ctx: StepContext, node: ActionNode, spec: ActionSpec, channel: "sms" | "email", decision: GateDecision, fallback: Texts | null) {
  const reason = decision.reason ?? "GATE_ERROR";
  if (decision.decision === "hold" && !(reason === "GATE_ERROR" && ctx.run.error_code === "GATE_ERROR")) {
    const held = await hold(ctx, decision.until ?? iso(ctx.now + GATE_ERROR_HOLD_MS), reason);
    if (held && reason === "ZONE_NEEDED") await zoneTask(ctx);
    return;
  }
  await note(ctx, "blocked", reason, {});
  if (decision.fallback === "email" && channel === "sms" && fallback) return sendMessage(ctx, node, spec, "email", fallback, null);
  if (reason === "OPTED_OUT" || decision.fallback === "none") return void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id) }));
  return fail(ctx, node, spec, reason, {}, { noted: true, channel });
}

// One task per contact, however often its texts wait for a zone (Task 5: ZONE_NEEDED holds with a task).
async function zoneTask(ctx: StepContext) {
  const contactId = ctx.run.contact_id;
  if (contactId === null) return;
  const { error } = await ctx.db.upsert(
    "tasks",
    { contact_id: contactId, title: "Set this contact's time zone so texts can go out", due_at: iso(ctx.now), engine_key: `zone:${contactId}` },
    { onConflict: "client_id,engine_key", ignoreDuplicates: true },
  );
  if (error) throw dbError("make the time zone task", error);
}
