// One step of one claimed run (spec 4.2–4.6). The run is leased (engine_claim, 120 s) and every write goes through Task 7's step
// functions with that lease, so once another executor holds the run nothing here changes it. Order:
//   1. (run.ts) the version is parsed strictly and checked; one that does not read fails closed.
//   2. The run's own marks: a reply that stops it, a person's Skip, a goal that fired.
//   3. The workflow's closed-day pause.
//   4. The node: waits, branches, splits, go_to, exit, approval (Task 32), actions. An internal action is one engine_apply. An outside one
//      is engine_begin, the provider call outside any transaction, then engine_finish; a lost outcome follows the step's delivery class
//      (a message is never sent twice). A message also passes the copy rules, its placeholders, the send gate and the content gate.
//   5. A failure follows the step's on_fail.
// Logs carry codes and ids only, never a message, an address or a provider's words. History lines the executor writes itself hold codes,
// ids, times and placeholder keys (the step functions mask what they are given).
import { appUrl } from "@/lib/app-url";
import { emailSenderFor } from "@/lib/connectors/email";
import { SCOPE_FAILURES } from "@/lib/connectors/google/spec";
import { smsSenderFor } from "@/lib/connectors/sms";
import { recordCarrierOptOut } from "@/lib/connectors/twilio/sms";
import type { Json, Tables, TablesUpdate } from "@/lib/database.types";
import { stripSensitive } from "@/lib/funding/sensitive";
import { issueEstimateLink } from "@/lib/payments/estimates";
import { BeingSent, claimDraft } from "@/lib/payments/send";
import { issueInvoiceLink } from "@/lib/payments/invoice-link";
import { ESTIMATE_TEXTS, RETRY_TEXTS } from "@/lib/payments/spec";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { addDays, DAY_MS, isoToWallClock, localDate, wallClockToIso } from "@/lib/time";
import type { AiJob } from "@/lib/ai/activity-words";
import { aiRun } from "@/lib/ai/run";
import { AI_TIMEOUT_MS, AiError, type AiFacts, type AiKind, aiBlocked, aiConfigured, runAiStep } from "@/lib/ai/step";
import { runChecks, saveCheck } from "@/lib/outreach/checks-pipeline";
import { demoFactCheck } from "@/lib/outreach/fact-check";
import { CompanyFactError } from "@/lib/outreach/company-facts";
import { MAILBOX_NAME_RESTRICTED, OUTREACH_PROVIDER, sendFromMailbox } from "@/lib/outreach/mailboxes";
import { OutreachSendError, prepareOutreachSend } from "@/lib/outreach/send";
import { actionSpec, type AiInputKey, aiLabels, aiTag } from "./catalog";
import { appointmentOpen, invoiceOpen, loadAppointment, loadAppointmentById, loadFacts, loadInvoice, loadInvoiceById, matchesWhen, type RunAppointment } from "./conditions";
import { clientCopyProblem, contentCheck, ownFunding } from "./content";
import { findNode, inApprovalTimeout, nextNodeId, senderDetails, type SendWindow, walkNodes, type WorkflowDefinition, type WorkflowNode } from "./definition";
import { failureTitle } from "./describe";
import { buildEffect, type Effect, loadRecord } from "./effects";
import { AUTH_WAIT_MS, classify, DbError, GATE_ERROR_HOLD_MS, IDEMPOTENCY_SAFE_MS, ProviderError, retryDelayMs } from "./errors";
import { type ActionNode, type Executor, EXECUTOR_SENDS, type ExecutorStep, executorFor, renewalRetryState } from "./executors";
import { changeLinks } from "@/lib/booking/links";
import { approvedFirstEmail, demoStructure, leadOfRun, OutreachDraftError, type OutreachStep, outreachContext, writeOutreachDraft } from "./outreach-draft";
import { linkToken } from "./links";
import { connectionProviders } from "./needs";
import { meetingLink, videoWords } from "@/lib/booking/words";
import { FUNDING_PACK, footedEmail, tellFooterMissing } from "@/lib/funding/footer";
import { PLACEHOLDERS, type PlaceholderContext, placeholderFamily, placeholderKeys, renderText } from "./placeholders";
import type { ActionSpec, Delivery, SubjectType } from "./registry";
import type { SafePost } from "./net";
import type { Providers } from "./run";
import { splitPath, splitSeed } from "./split";

// The client facts a step reads, loaded once per client per tick (run.ts).
export type ClientFacts = {
  name: string;
  timezone: string;
  bookingUrl: string | null;
  reviewUrl: string | null;
  packKey: string | null;
  location: { phone: string | null; address: string | null } | null; // the client's first location
  settings: Tables<"messaging_settings"> | null;
  // Task F1-1 (funding spec §9): a funding client's footer line (src/lib/funding/footer.ts), null when its broker profile has no address;
  // read for a funding client only
  footer?: string | null;
};

export type StepContext = {
  db: ScopedDb;
  run: Tables<"enrollments">;
  def: WorkflowDefinition;
  now: number;
  random: () => number;
  demo: boolean;
  statusOnly: boolean;
  // Ruling EN970 (F2-P): the client is one of Trifecta's own agency's (private.is_own_agency_client, read by run.ts); a funding one gets AI
  // steps and may send the invoice total to its webhooks (ownFunding). Unset is false
  own?: boolean;
  providers: Providers;
  post: SafePost;
  log: Pick<Console, "error"> & Partial<Pick<Console, "info">>; // info: an AI step's model, token counts and label (Task 33)
  client: ClientFacts;
  version: number; // the run's version number, for the history lines written here
  deadline?: number; // Task R6b-2: when the tick stops claiming (wall time), for a step that may call twice (runOutreach)
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 1_440 * MINUTE;
const SMS_MAX = 1_600;
const RATE_LIMIT_FLOOR_MS = 30_000; // a Retry-After of 0 (or a few ms) never makes a tight loop
const NONE: Effect = { kind: "none" };

// What the step-function helpers need: run.ts stops a run whose version cannot be read with these alone.
type RunContext = Pick<StepContext, "db" | "run" | "now" | "random"> & { version?: number };

type Next = { node_id: string | null; next_run_at?: string; wait?: Json; goto?: { node: string; count: number }; vars?: Record<string, Json> };
type Detail = Record<string, string | number | boolean | null>;
type Texts = { subject?: string; body: string };
type StepRow = { id: number; status: string; error_code: string | null; provider: string | null };
type GateDecision = { go: false; decision: "hold" | "block"; reason?: string; until?: string; fallback?: "email" | "task" | "none"; detail?: Detail };
type Begun = { applied: false } | { existing: string } | GateDecision | { go: true; step_run_id: number; message_id: number | null; first_sms: boolean; to: Json };

// The keys Task 4, Task 6 and this file keep in enrollments.wait.
// `appointment`: the appointment a record wait waits for (Task 22, re-review N1); `invoice`: the invoice one waits for (Task 24)
type RunWait = { node?: string; until?: string; event?: string; timeout_at?: string; conditions?: boolean; fired?: string; event_id?: number; stop?: string; skip?: boolean; appointment?: number;
  invoice?: number;
  // Task 58 (review C1): when the step's idempotency key first reached the provider on a try whose outcome is not known; engine_hold keeps
  // the earliest until the step ends
  key_first_at?: string;
  since?: string; // Task 32: when the run began to wait for an approval
  // AIO-1 Part B (B1): a person's note with "Needs changes" (wait.fired "approval.changes"), and the mark of an approval escalated to an
  // owner (who, when and a note, or the code of a new draft that could not be written)
  note?: string;
  escalated?: { [key: string]: Json | undefined };
};

// ---------------------------------------------------------------- errors

// The code of a database error from a step function: DbError's own (M2), else read from a message in the "(database error X)" form.
function sqlState(error: unknown): string | undefined {
  const code = error instanceof DbError ? error.code : error instanceof Error ? /\(database error (\w+)\)/.exec(error.message)?.[1] : undefined;
  return code && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
}

/** What goes in a log for a failure: a code, never a message (a message can quote a contact, a phone number or a token). */
export function failureCode(error: unknown): string {
  if (error instanceof ProviderError) return error.code;
  if (error instanceof DbError) return `DB_${error.code ?? "UNKNOWN"}`; // Task 92 C02: a code (^[A-Z0-9_]+$) even with none
  const database = error instanceof Error ? /\(database error (\w+)\)/.exec(error.message)?.[1] : undefined;
  return database ? `DB_${database}` : "UNEXPECTED";
}

/**
 * A provider's auth failure on the client's connection `provider`. Carry 8b (Task 21 review M5): a failure that takes one permission away
 * (Gmail's or Calendar's, SCOPE_FAILURES) removes that permission from the connection and leaves it connected, so the other part goes on
 * working; any other marks the connection invalid. `only`: the poll's own lease (Task 20), so a stale poll changes nothing.
 */
export async function connectionFailed(db: ScopedDb, provider: string, code: string, only?: { id: number; lock: string }): Promise<{ error: { code?: string } | null }> {
  const scope = Object.hasOwn(SCOPE_FAILURES, code) ? SCOPE_FAILURES[code] : undefined;
  let update;
  if (scope) {
    const { data, error } = await db.select("connections", "scopes").eq("provider", provider).maybeSingle();
    if (error) return { error };
    const change: TablesUpdate<"connections"> = { scopes: ((data as { scopes: string[] | null } | null)?.scopes ?? []).filter((granted) => granted !== scope), last_error_code: code };
    update = db.update("connections", change).eq("provider", provider);
  } else {
    // a connection already stopped keeps the code that stopped it (a poll's revoked token, then a step's "not connected")
    update = db.update("connections", { status: "invalid", last_error_code: code }).eq("provider", provider).neq("status", "invalid");
  }
  const { error } = only ? await update.eq("id", only.id).eq("poll_locked_until", only.lock) : await update;
  return { error };
}

// EN43: what a SQLSTATE from a step function means for the step. Contention, resources and the server going away pass (the ladder); a
// broken schema or function stalls loudly (the error goes up, the run's lease runs out, nothing is marked); anything else is the
// database refusing this step (23503, 23514, EN001, CR020, CR024 and the like: EF6), a permanent failure with that code.
function verdict(state: string): "transient" | "stall" | "permanent" {
  const kind = state.slice(0, 2);
  if (["40", "53", "57", "58"].includes(kind) || state === "55P03") return "transient";
  if (["42", "XX", "0A"].includes(kind)) return "stall";
  return "permanent";
}

// ---------------------------------------------------------------- helpers

const iso = (ms: number) => new Date(ms).toISOString();
// The start of the next day in `timeZone` (a day from now when the zone does not read).
function nextLocalDay(now: number, timeZone: string): number {
  try {
    const at = wallClockToIso(`${addDays(localDate(new Date(now), timeZone), 1)}T00:00`, timeZone);
    if (at) return Date.parse(at);
  } catch {
    // a zone the runtime does not know
  }
  return now + DAY_MS;
}
// Resend's quotas (task-58-verify.md rows 42-43): the daily one resets at midnight UTC, the monthly one with the month (UTC [A]).
const QUOTA_RESETS: Record<string, (now: number) => number> = {
  RESEND_DAILY_QUOTA: (now) => Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1),
  RESEND_MONTHLY_QUOTA: (now) => Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() + 1, 1),
};
const ms = (at: string | null) => (at === null ? null : Date.parse(at));
const num = (value: unknown) => (typeof value === "number" ? value : null);
const objectOf = (value: Json): Record<string, Json | undefined> => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const isCode = (value: unknown): value is string => typeof value === "string" && /^[A-Z0-9_]{1,64}$/.test(value);
export const stepKey = (run: Pick<Tables<"enrollments">, "id" | "node_id" | "visit_no">) => `${run.id}:${run.node_id}:${run.visit_no}`;

// A placeholder key as the grammar writes one (business.name, event.crm_id): only such a key goes into a detail or a task title. A stray
// piece of broken braces is the author's text, and could hold anything (a /d/ link), so it is left out (M5).
const keyDetail = (key: string): Detail => (/^[a-z]+\.[A-Za-z0-9_]{1,60}$/.test(key) ? { key } : {});

async function call<T>(ctx: RunContext, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await ctx.db.rpc(name as "engine_apply", args as never);
  if (error) throw new DbError(name, error.code);
  return data as T;
}

const lease = ({ run }: RunContext) => ({ p_enrollment_id: run.id, p_lock: run.locked_until });
const at = (ctx: RunContext) => ({ ...lease(ctx), p_node_id: ctx.run.node_id, p_visit_no: ctx.run.visit_no });

// History lines the executor writes itself (goal, waiting, resumed, branch, skipped, blocked, step_failed). Each is held until the next
// step-function call that needs the lease succeeds, then written; if that call finds the lease gone it is dropped, so a run another
// executor took over never gets a line for a step this one did not take (M3). Strings are masked and cut like any detail (carry 14).
type Line = { kind: string; reason: string | null; detail: Detail };
const held = new WeakMap<RunContext, Line[]>();

// A step begun (engine_begin went, or a "started" step run was taken up) whose outcome is not recorded yet. While a step is open, a
// database error never ends the run (EN45b): the error goes up, the lease runs out, and the next claim settles the step from its step run
// (unknown for a send), so a person's Retry can never send it a second time.
const open = new WeakSet<RunContext>();

function line(ctx: RunContext, kind: string, reason: string | null, detail: Detail = {}) {
  held.set(ctx, [...(held.get(ctx) ?? []), { kind, reason, detail }]);
}

async function flush(ctx: RunContext) {
  const lines = held.get(ctx);
  if (!lines) return;
  held.delete(ctx);
  const { run } = ctx;
  const mask = (detail: Detail) => Object.fromEntries(Object.entries(detail).map(([key, value]) => [key, typeof value === "string" ? stripSensitive(value).text.slice(0, 200) : value]));
  const rows = lines.map((l) => ({ enrollment_id: run.id, workflow_id: run.workflow_id, version: ctx.version ?? null, node_id: run.node_id, kind: l.kind, reason_code: l.reason, detail: mask(l.detail), test: run.test }));
  const { error } = await ctx.db.insert("enrollment_events", rows);
  if (error) throw new DbError("write the run history", error.code);
}

// true when applied; false when the lease is gone or the run paused at its visit limit: nothing more for this run.
async function apply(ctx: RunContext, effect: Effect, next: Next): Promise<boolean> {
  const applied = (await call<{ applied?: boolean }>(ctx, "engine_apply", { ...at(ctx), p_effect: effect, p_next: next })).applied === true;
  if (applied) await flush(ctx);
  return applied;
}

async function leased(ctx: RunContext, name: "engine_hold" | "engine_stop" | "engine_finish", args: Record<string, unknown>): Promise<boolean> {
  const done = await call<boolean>(ctx, name, { ...lease(ctx), ...args });
  if (done) await flush(ctx);
  return done;
}

// The history line keeps the time it waits for, so the run log can say when it goes on (Task 14); a quiet hold writes none.
const hold = (ctx: RunContext, until: string, reason: string, opts: { attempt?: number; detail?: Detail; release?: boolean; quiet?: boolean; keyFirstAt?: string } = {}) =>
  leased(ctx, "engine_hold", {
    p_until: until,
    p_reason: reason,
    p_detail: { until, ...opts.detail },
    p_attempt: opts.attempt ?? ctx.run.attempt,
    p_release: opts.release ?? false,
    p_quiet: opts.quiet ?? false,
    p_key_first_at: opts.keyFirstAt ?? null,
  });
// When the step's idempotency key first reached the provider (wait.key_first_at), or null.
const keyFirstAt = (ctx: RunContext) => {
  const at = (objectOf(ctx.run.wait) as RunWait).key_first_at;
  return typeof at === "string" && Number.isFinite(Date.parse(at)) ? Date.parse(at) : null;
};

const stop = (ctx: RunContext, status: "failed" | "exited", reason: string | null, detail: Detail = {}) =>
  leased(ctx, "engine_stop", { p_status: status, p_reason: reason, p_detail: detail });

// false: the outcome is recorded but the lease is gone (EN37); stop working this run.
async function finish(ctx: RunContext, stepRunId: number, status: "done" | "failed" | "unknown", providerRef: string | null, code: string | null, next: Next | null) {
  const done = await call<boolean>(ctx, "engine_finish", { ...lease(ctx), p_step_run_id: stepRunId, p_status: status, p_provider_ref: providerRef, p_error_code: code, p_next: next });
  open.delete(ctx); // the outcome is recorded, with or without the lease (EN37)
  if (done) await flush(ctx);
  return done;
}

// engine_begin, or the database's answer per EN43 (null: the step was handled, retried or failed).
async function begin(ctx: StepContext, node: ActionNode, spec: ActionSpec, provider: string, send: Json, channel?: "sms" | "email",
                     onRefused: (code: string) => Promise<void> = (code) => fail(ctx, node, spec, code, {}, { channel })): Promise<Begun | null> {
  let begun: Begun;
  try {
    begun = await call<Begun>(ctx, "engine_begin", { ...at(ctx), p_provider: provider, p_send: send });
  } catch (error) {
    await refused(ctx, error, onRefused);
    return null;
  }
  // outside the try: a history line that cannot be written after go is not engine_begin refusing the step
  if ("go" in begun && begun.go) open.add(ctx);
  if (!("applied" in begun)) await flush(ctx);
  return begun;
}

async function stepAt(ctx: StepContext, visitNo = ctx.run.visit_no): Promise<StepRow | null> {
  const { data, error } = await ctx.db
    .select("step_runs", "id, status, error_code, provider")
    .eq("enrollment_id", ctx.run.id)
    .eq("node_id", ctx.run.node_id)
    .eq("visit_no", visitNo)
    .maybeSingle();
  if (error) throw new DbError("read the step", error.code);
  return data as StepRow | null;
}

// A send begun under an earlier lease and never recorded (a crash) is settled as unknown before the run leaves its step by a reply, a
// goal or a person's Skip, so no message stays "sending" (it is never sent again; M8). A Skip has already moved the run to the next
// visit, so its step run is the one before; engine_finish then records the outcome and answers false (another visit), which is fine.
async function settle(ctx: StepContext, visitNo = ctx.run.visit_no) {
  if (ctx.run.node_id === null) return;
  const step = await stepAt(ctx, visitNo);
  if (step?.status !== "started") return;
  open.add(ctx);
  await finish(ctx, step.id, "unknown", null, "INTERRUPTED", null);
}

// ---------------------------------------------------------------- failures

type FailOpts = {
  noted?: boolean; // engine_finish (or the gate's "blocked" line) already says what happened
  task?: boolean; // a person must see it, whatever on_fail says (copy and content blocks)
  channel?: "sms" | "email"; // a message step: the task title names it
  workflow?: string; // "Add to another workflow": the workflow that could not take them, named in the task title (Task 76)
};

// A permanent failure (spec 4.5): the step's on_fail, or its kind's default. stop fails the run; continue, task and path go on.
async function fail(ctx: StepContext, node: ActionNode, spec: ActionSpec, code: string, detail: Detail = {}, opts: FailOpts = {}) {
  const { run, def } = ctx;
  ctx.log.error("engine: a step failed", { code, runId: run.id, nodeId: node.id, clientId: run.client_id });
  const onFail = node.on_fail ?? { mode: spec.defaultOnFail };
  const mode = opts.task ? "task" : onFail.mode;
  if (mode === "stop") return void (await stop(ctx, "failed", code, detail));
  if (!opts.noted) line(ctx, "step_failed", code, detail);
  const next = nextNodeId(def, node.id);
  if (mode === "continue") return void (await apply(ctx, NONE, { node_id: next }));
  if (mode === "path") return void (await apply(ctx, NONE, { node_id: (onFail.mode === "path" && onFail.nodes[0]?.id) || next }));
  // masked: tasks refuse a sensitive number (CR020), which would fail this step again on every claim
  const title = stripSensitive(("title" in onFail && onFail.title?.trim()) || failureTitle(spec, code, detail, opts.channel, opts.workflow)).text;
  await apply(ctx, { kind: "task_create", title, due_at: iso(ctx.now) }, { node_id: next });
}

// A database error from a step-function call, per EN43 (EN45: every call): a pass waits on the ladder (then the dead letter), a stall
// goes up, a refusal fails the step with its code: through the step's on_fail when `failStep` is given (its own effect, its begin), else
// the run fails. An error that is not the database's goes up too. Nothing here frees a begun step (no p_release): a send whose outcome
// was not recorded stays begun, and the next claim settles it as unknown.
async function refused(ctx: RunContext, error: unknown, failStep?: (code: string) => Promise<void>) {
  const state = sqlState(error);
  if (!state || verdict(state) === "stall") throw error;
  if (verdict(state) === "permanent") return failStep ? failStep(state) : void (await stop(ctx, "failed", state));
  const delay = retryDelayMs(ctx.run.attempt, ms(ctx.run.first_failed_at), ctx.now, ctx.random);
  if (delay === null) return void (await stop(ctx, "failed", state));
  await hold(ctx, iso(ctx.now + delay), "TRANSIENT", { attempt: ctx.run.attempt + 1, detail: { code: state } });
}

// Every database error a step meets ends here, whichever call raised it (EN45), except while a begun step's outcome is unrecorded
// (EN45b): then it goes up and the next claim settles the step. Lines held for the work that failed are dropped.
async function guarded(ctx: RunContext, work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    held.delete(ctx); // lines for work that did not happen
    if (!(error instanceof DbError) || open.has(ctx)) throw error;
    await refused(ctx, error);
  }
}

/** A run whose version cannot be read fails closed; its stop follows EN43 like any step-function call. */
export const failRun = (ctx: RunContext, code: string) => guarded(ctx, async () => void (await stop(ctx, "failed", code)));

// ---------------------------------------------------------------- the step

export const runStep = (ctx: StepContext): Promise<void> => guarded(ctx, () => step(ctx));

async function step(ctx: StepContext): Promise<void> {
  const { run, def } = ctx;
  const wait = objectOf(run.wait) as RunWait;

  // 2. the run's own marks
  if (wait.stop) {
    await settle(ctx);
    return void (await stop(ctx, "exited", isCode(wait.stop) ? wait.stop : "REPLIED"));
  }
  const node = run.node_id === null ? undefined : findNode(def, run.node_id);
  if (!node) return void (await stop(ctx, "failed", "INVALID_DEFINITION"));
  // a person's Skip (Task 4 wrote its "skipped" line, EN27)
  if (wait.skip) {
    await settle(ctx, run.visit_no - 1);
    return void (await apply(ctx, NONE, { node_id: nextNodeId(def, node.id) }));
  }
  const goal = typeof wait.fired === "string" ? def.goals.find((g) => g.on === wait.fired) : undefined;
  if (goal) {
    await settle(ctx);
    line(ctx, "goal", null, { event_id: num(wait.event_id) });
    if ("exit" in goal.then) return void (await stop(ctx, "exited", "GOAL"));
    // Task 92 C21 (T32 review M4): as a go_to step, a goal never takes a run out of a timed-out approval's steps to the steps it was to approve
    if (inApprovalTimeout(def, node.id) && !inApprovalTimeout(def, goal.then.go_to)) return void (await stop(ctx, "exited", "APPROVAL_TIMEOUT"));
    return void (await apply(ctx, NONE, { node_id: goal.then.go_to }));
  }

  // 3. closed days pause every step of this workflow, not only its messages (the gate holds messages anyway). A run already waiting at
  // its condition wait is held quietly: every event for its contact wakes it, and each would add a line.
  if (def.settings.pause_on_closed_days) {
    const until = await call<string | null>(ctx, "engine_closed_until", { p_at: iso(ctx.now) });
    const waiting = node.type === "wait" && node.wait.kind === "conditions" && wait.conditions === true && wait.node === node.id;
    if (until) return void (await hold(ctx, until, "CLOSED_DAY", { quiet: waiting }));
  }

  // 4. the node
  switch (node.type) {
    case "wait":
      return runWait(ctx, node, wait);
    case "if_else":
      return runBranch(ctx, node);
    case "split":
      return runSplit(ctx, node);
    case "go_to": {
      // Task 32 (ledger l.58): a timed-out approval's steps end the run; going back would reach the steps it was to approve
      if (inApprovalTimeout(def, node.id) && !inApprovalTimeout(def, node.target)) return void (await stop(ctx, "exited", "APPROVAL_TIMEOUT"));
      const count = num(objectOf(run.goto_counts)[node.id]) ?? 0;
      if (count < node.max) return void (await apply(ctx, NONE, { node_id: node.target, goto: { node: node.id, count: count + 1 } }));
      return void (await apply(ctx, NONE, { node_id: nextNodeId(def, node.id) }));
    }
    case "exit":
      return void (await stop(ctx, "exited", null));
    case "approval":
      return runApproval(ctx, node, wait);
    case "action":
      return runAction(ctx, node);
  }
}

// ---------------------------------------------------------------- waits

type WaitNode = Extract<WorkflowNode, { type: "wait" }>;

// A wait sets itself on arrival (the run stays at the node with wait = {node, until} or {node, event, timeout_at}, due at that time) and
// moves on when it wakes there: when its event fired, or when it was claimed at its time (the database's clock, M7). Woken early (a
// retry), it waits on. A recurring wait is a wait until its next day and time; a condition wait has its own rules (runConditions). A run
// whose stored wait does not fit the node (moved to a version where this step waits another way) arrives afresh.
async function runWait(ctx: StepContext, node: WaitNode, wait: RunWait) {
  const { def } = ctx;
  const w = node.wait;
  const next = nextNodeId(def, node.id);
  // EF18: the appointment's start (Task 22), the invoice's due date (Task 24)
  if (w.kind === "record") return w.field === "appointment.starts_at" ? runRecordWait(ctx, node, w, wait) : runInvoiceWait(ctx, node, w, wait);
  if (w.kind === "conditions") return runConditions(ctx, node, w, wait);

  const armed = wait.node === node.id && (w.kind === "event" ? wait.event === w.event && typeof wait.timeout_at === "string" : typeof wait.until === "string");
  if (!armed) {
    let until: number;
    if (w.kind === "duration") until = ctx.now + w.minutes * MINUTE;
    else if (w.kind === "until") until = Date.parse(w.at);
    else if (w.kind === "recurring" || w.kind === "business_days") until = await nextFire(ctx, w);
    // EN18: an event wait's own timeout, else its limit; EN116: or its time around the appointment, if that comes first
    else until = Math.min(ctx.now + (w.timeout_minutes ?? node.max_days * 1_440) * MINUTE, await endsBy(ctx, w) ?? Number.POSITIVE_INFINITY);
    if (Number.isNaN(until)) return void (await stop(ctx, "failed", "INVALID_DEFINITION")); // no next time: not a recurring wait's days
    if (until <= ctx.now) return passed(ctx, node);
    if (until - ctx.now > node.max_days * DAY) return void (await stop(ctx, "exited", "WAIT_MAX"));
    const time = iso(until);
    const set = w.kind === "event" ? { node: node.id, event: w.event, timeout_at: time } : { node: node.id, until: time };
    line(ctx, "waiting", null, { until: time });
    return void (await apply(ctx, NONE, { node_id: node.id, next_run_at: time, wait: set }));
  }

  if (w.kind === "event" && wait.fired === w.event) {
    line(ctx, "resumed", null, { event_id: num(wait.event_id) });
    return void (await apply(ctx, NONE, { node_id: next }));
  }
  const time = w.kind === "event" ? wait.timeout_at : wait.until;
  const until = time ? Date.parse(time) : Number.NaN;
  // the claim compared next_run_at with the database's clock; a run whose next_run_at is before its wait's time was woken early
  if ((ms(ctx.run.next_run_at) ?? Number.POSITIVE_INFINITY) < until) {
    const set = w.kind === "event" ? { node: node.id, event: w.event, timeout_at: time } : { node: node.id, until: time };
    return void (await apply(ctx, NONE, { node_id: node.id, next_run_at: iso(until), wait: set }));
  }
  if (w.kind === "event") {
    line(ctx, "resumed", "WAIT_TIMEOUT");
    // EN116: a wait bounded by the appointment takes its timeout steps only while the visit is still ahead
    const ahead = !w.ends_by || (await visitAhead(ctx));
    return void (await apply(ctx, NONE, { node_id: (ahead ? w.on_timeout[0]?.id : undefined) ?? next }));
  }
  await apply(ctx, NONE, { node_id: next });
}

// An event wait's end around the run's appointment (Task 23, EN116: the reminders' wait for a reply ends 2 hours before the visit at the
// latest), or null with no appointment to read.
async function endsBy(ctx: StepContext, w: Extract<WaitNode["wait"], { kind: "event" }>): Promise<number | null> {
  if (!w.ends_by) return null;
  const appointment = await loadAppointment(ctx.db, ctx.run, ctx.now);
  return appointment ? onClock(Date.parse(appointment.starts_at), w.ends_by.offset_minutes, ctx.client.timezone) : null;
}
async function visitAhead(ctx: StepContext): Promise<boolean> {
  const appointment = await loadAppointment(ctx.db, ctx.run, ctx.now);
  return !!appointment && appointmentOpen(appointment) && Date.parse(appointment.starts_at) > ctx.now;
}

// A time around the run's appointment (Task 22, EF18): its start plus the offset (-1440 is a day before; C238: its days on the client's
// clock, onClock), the appointment read as the branches read it (the run's own, else the contact's next booked or confirmed one). The run
// waits for that time and for
// appointment.changed (the matcher wakes a run waiting for an event of its contact or subject): a change comes back here as a new visit and
// works the time out again from the new start, so a moved appointment moves its reminders. One already past follows if_passed.
// Review I1: the appointment is read again at every visit, the time's own included, because some moves wake nothing (a quiet full sync, a
// move matched while the run was leased here): gone ends the run (NO_APPOINTMENT), cancelled or over ends it (APPOINTMENT_CLOSED), and
// one moved later than the time the wait was set for waits for its new time. The stored time, not the app's clock, decides "moved
// later" (the claim compared next_run_at with the database's clock, M7).
// Re-review N1: the wait keeps the appointment it was set for (wait.appointment) and reads that one again by id, so a contact's later
// booking never takes its place. A cancellation always ends it; a no-show or a completed visit ends only a wait before the visit (a
// reminder): a wait after it ("2 hours after the appointment") is for exactly that visit.
const CHANGED = "appointment.changed";
const ON_TIME_MS = 5 * MINUTE; // [A] EN116
const closed = (appointment: RunAppointment, offset: number) =>
  appointment.status === "cancelled" || (offset < 0 && (appointment.status === "no_show" || appointment.status === "completed"));
async function runRecordWait(ctx: StepContext, node: WaitNode, w: Extract<WaitNode["wait"], { kind: "record" }>, wait: RunWait) {
  const armed = wait.node === node.id && wait.event === CHANGED && typeof wait.timeout_at === "string" && wait.fired !== CHANGED;
  const kept = wait.node === node.id && typeof wait.appointment === "number" ? wait.appointment : null;
  const appointment = kept === null ? await loadAppointment(ctx.db, ctx.run, ctx.now) : await loadAppointmentById(ctx.db, ctx.run.client_id, kept);
  if (!appointment) return void (await stop(ctx, "exited", "NO_APPOINTMENT"));
  if (closed(appointment, w.offset_minutes)) return void (await stop(ctx, "exited", "APPOINTMENT_CLOSED"));
  const until = onClock(Date.parse(appointment.starts_at), w.offset_minutes, ctx.client.timezone);
  if (Number.isNaN(until)) return void (await stop(ctx, "failed", "INVALID_DEFINITION"));
  const arm = (quiet: boolean) => {
    const time = iso(until);
    if (!quiet) line(ctx, "waiting", null, { until: time });
    return apply(ctx, NONE, { node_id: node.id, next_run_at: time, wait: { node: node.id, event: CHANGED, timeout_at: time, appointment: appointment.id } });
  };
  if (!armed) {
    // EN116: reached within a few minutes after its time (the step before it ended right then, and the tick ran a little later), it is on
    // time; a time before the visit gets no more margin than it had before the start (re-review 1: "1 minute before" never runs after it)
    const margin = w.offset_minutes < 0 ? Math.min(ON_TIME_MS, -w.offset_minutes * MINUTE) : ON_TIME_MS;
    if (until <= ctx.now) return until >= ctx.now - margin ? void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id) })) : passed(ctx, node);
    if (until - ctx.now > node.max_days * DAY) return void (await stop(ctx, "exited", "WAIT_MAX"));
    return void (await arm(false));
  }
  const set = Date.parse(wait.timeout_at!);
  const early = (ms(ctx.run.next_run_at) ?? Number.POSITIVE_INFINITY) < set; // woken before its time (a retry)
  // at its time with the appointment where it was (or earlier): it goes on
  if (!early && until <= set) return void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id) }));
  // moved later since the wait was set, or woken early: it waits for the time the appointment gives now
  if (until - ctx.now > node.max_days * DAY) return void (await stop(ctx, "exited", "WAIT_MAX"));
  // re-review N2: moved earlier into the past, as on arrival (if_passed); fix round 3: its own time just came, so it goes on
  if (early && until <= ctx.now) return until < set ? passed(ctx, node) : void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id) }));
  await arm(until === set);
}

// A time around the run's invoice's due date (Task 24, EF18; carry 4): the due day at 9:00 AM in the client's zone [A], plus the offset
// (-4320 is three days before). The wait keeps the invoice it was set for (wait.invoice) and reads it again by id at every visit, its own
// time included: gone ends the run (NO_INVOICE), paid or closed ends it (INVOICE_CLOSED; whatever the offset: nothing is chased after it
// is paid), no due date ends it (NO_DUE_DATE), and a due date moved later waits for its new time. Nothing wakes it early: a payment is
// read at the time. The on-time margin and the hard bound (the step's max_days, WAIT_MAX) are the appointment wait's (EN116).
// C238: three days before is 9:00 on the client's clock three calendar days before the due day, whatever daylight-saving change lies
// between (onClock).
const DUE_AT = "09:00"; // [A]
function dueTime(dueOn: string, offsetMinutes: number, zone: string): number {
  try {
    const at = wallClockToIso(`${dueOn}T${DUE_AT}`, zone);
    return at ? onClock(Date.parse(at), offsetMinutes, zone) : Number.NaN;
  } catch {
    return Number.NaN; // a zone the runtime does not know
  }
}

// C238: a time around a record (an appointment's start, an invoice's due time) moved by a wait's offset. An offset of whole days keeps the
// clock time in the client's zone (that many calendar days away, whatever daylight-saving change lies between; a time the clocks skip is
// the moment they change and one that happens twice its first, wallClockToIso's rule, as addBusinessDays). EN477 M4: any other offset is
// real minutes, exactly as the step's words say it (describe.ts duration: "26 hours" is 26 hours). NaN for a zone the runtime does not know.
function onClock(at: number, offsetMinutes: number, zone: string): number {
  if (offsetMinutes === 0 || offsetMinutes % 1_440 !== 0) return at + offsetMinutes * MINUTE;
  try {
    const wall = isoToWallClock(iso(at), zone); // "YYYY-MM-DDTHH:MM"
    const moved = wallClockToIso(`${addDays(wall.slice(0, 10), offsetMinutes / 1_440)}T${wall.slice(11)}`, zone);
    return moved ? Date.parse(moved) + (at % MINUTE) : Number.NaN;
  } catch {
    return Number.NaN;
  }
}
async function runInvoiceWait(ctx: StepContext, node: WaitNode, w: Extract<WaitNode["wait"], { kind: "record" }>, wait: RunWait) {
  const armed = wait.node === node.id && typeof wait.until === "string" && typeof wait.invoice === "number";
  const invoice = armed ? await loadInvoiceById(ctx.db, ctx.run.client_id, wait.invoice!) : await loadInvoice(ctx.db, ctx.run);
  if (!invoice) return void (await stop(ctx, "exited", "NO_INVOICE"));
  if (!invoiceOpen(invoice)) return void (await stop(ctx, "exited", "INVOICE_CLOSED"));
  if (!invoice.due_on) return void (await stop(ctx, "exited", "NO_DUE_DATE"));
  const until = dueTime(invoice.due_on, w.offset_minutes, ctx.client.timezone);
  if (Number.isNaN(until)) return void (await stop(ctx, "failed", "INVALID_DEFINITION"));
  const next = () => apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id) });
  const arm = (quiet: boolean) => {
    const time = iso(until);
    if (!quiet) line(ctx, "waiting", null, { until: time });
    return apply(ctx, NONE, { node_id: node.id, next_run_at: time, wait: { node: node.id, until: time, invoice: invoice.id } });
  };
  if (!armed) {
    const margin = w.offset_minutes < 0 ? Math.min(ON_TIME_MS, -w.offset_minutes * MINUTE) : ON_TIME_MS;
    if (until <= ctx.now) return until >= ctx.now - margin ? void (await next()) : passed(ctx, node);
    if (until - ctx.now > node.max_days * DAY) return void (await stop(ctx, "exited", "WAIT_MAX"));
    return void (await arm(false));
  }
  const set = Date.parse(wait.until!);
  const early = (ms(ctx.run.next_run_at) ?? Number.POSITIVE_INFINITY) < set; // woken before its time (a retry)
  if (!early && until <= set) return void (await next());
  if (until - ctx.now > node.max_days * DAY) return void (await stop(ctx, "exited", "WAIT_MAX"));
  if (early && until <= ctx.now) return until < set ? passed(ctx, node) : void (await next());
  await arm(until === set);
}

// The recurring wait's next day and time after now, in the workflow's zone (settings.timezone): the contact's, else the client's (null:
// engine_next_fire reads the client's). private.next_fire keeps the local time across daylight-saving changes, moves a time the clocks
// skip to the moment they change, and fires a time that happens twice once, at its first occurrence. Task R6b-2 (EN428 C10): a business-days
// wait is `days` weekdays later at the same local time (private.add_business_days, the same rule; src/lib/time/business-days.ts).
async function nextFire(ctx: StepContext, w: Extract<WaitNode["wait"], { kind: "recurring" | "business_days" }>): Promise<number> {
  const days = w.kind === "business_days" ? { business_days: w.days } : w.weekdays ? { weekdays: w.weekdays, at: w.at } : { month_days: w.month_days, at: w.at };
  const at = await call<string | null>(ctx, "engine_next_fire", { p_params: days, p_tz: await workflowZone(ctx), p_after: iso(ctx.now) });
  return typeof at === "string" ? Date.parse(at) : Number.NaN;
}

// The zone the workflow's days and hours follow (settings.timezone, Task 74; the send window too, Task 81): the contact's, else null, which
// the database functions read as the client's.
async function workflowZone(ctx: StepContext): Promise<string | null> {
  if (ctx.def.settings.timezone === "business" || ctx.run.contact_id === null) return null;
  const { data, error } = await ctx.db.select("contacts", "timezone").eq("id", ctx.run.contact_id).maybeSingle();
  if (error) throw new DbError("read the contact's time zone", error.code);
  return (data as { timezone: string | null } | null)?.timezone ?? null;
}

// The workflow's sending hours (Task 81): null inside them, else when they next open (private.window_open_at, in the workflow's zone). A
// run claimed at the opening it was held for is inside it: the claim compared next_run_at with the database's clock (M7), so a server
// clock a little behind never holds it again.
async function windowOpensAt(ctx: StepContext, w: SendWindow): Promise<string | null> {
  const atMs = ctx.run.error_code === "SEND_WINDOW" ? Math.max(ctx.now, ms(ctx.run.next_run_at) ?? ctx.now) : ctx.now;
  return call<string | null>(ctx, "engine_window_open_at", { p_window: w, p_zone: await workflowZone(ctx), p_at: iso(atMs) });
}

// A condition wait (Task 74): the run's records are read and checked with the branches' own matcher and facts (Task 73: the client's day,
// EN70) on arrival and at every visit after. Met, it goes on at once. Not met on arrival, it waits (wait.conditions with its give-up
// time, one "waiting" line) and comes back every recheck_minutes, or at once when an event for its contact or subject arrives
// (engine_match_events; one that arrives while this step holds the run is marked late, so the write below leaves it due now). A re-check
// that is not met holds quietly (no history line, no visit) until the next check, never past the give-up time; at the give-up time it
// takes its on_timeout steps (EN18: timeout_minutes, else max_days).
async function runConditions(ctx: StepContext, node: WaitNode, w: Extract<WaitNode["wait"], { kind: "conditions" }>, wait: RunWait) {
  const next = nextNodeId(ctx.def, node.id);
  const facts = await loadFacts(ctx.db, { ...ctx.run, subject_type: ctx.run.subject_type as SubjectType }, ctx.now, ctx.client.timezone);
  const arriving = wait.node !== node.id || wait.conditions !== true; // a wait of another kind stored here (a moved run): arrive afresh
  if (matchesWhen(w.when, facts)) {
    if (!arriving) line(ctx, "resumed", "CONDITION_WAIT");
    return void (await apply(ctx, NONE, { node_id: next }));
  }
  if (arriving) {
    const timeout = iso(ctx.now + (w.timeout_minutes ?? node.max_days * 1_440) * MINUTE);
    line(ctx, "waiting", "CONDITION_WAIT", { until: timeout });
    const check = iso(Math.min(ctx.now + w.recheck_minutes * MINUTE, Date.parse(timeout)));
    return void (await apply(ctx, NONE, { node_id: node.id, next_run_at: check, wait: { node: node.id, conditions: true, timeout_at: timeout } }));
  }
  const timeout = wait.timeout_at ? Date.parse(wait.timeout_at) : Number.NaN;
  // the claim compared next_run_at with the database's clock (M7): claimed at its give-up time (or with no give-up time to read), it gives up
  if (!((ms(ctx.run.next_run_at) ?? Number.POSITIVE_INFINITY) < timeout)) {
    line(ctx, "resumed", "WAIT_TIMEOUT");
    return void (await apply(ctx, NONE, { node_id: w.on_timeout[0]?.id ?? next }));
  }
  await hold(ctx, iso(Math.min(ctx.now + w.recheck_minutes * MINUTE, timeout)), "CONDITION_WAIT", { quiet: true });
}

// A date that has already passed when the run reaches it: go on (the default), skip the step after it, or end the run.
async function passed(ctx: StepContext, node: WaitNode) {
  const next = nextNodeId(ctx.def, node.id);
  if (node.if_passed === "exit") return void (await stop(ctx, "exited", "WAIT_PASSED"));
  if (node.if_passed === "skip" && next) {
    line(ctx, "skipped", "WAIT_PASSED", { node_id: next });
    return void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, next) }));
  }
  await apply(ctx, NONE, { node_id: next });
}

// ---------------------------------------------------------------- approvals

// The approval step (Task 32, spec section 8). On arrival the run waits for a person's decision until timeout_hours from now, with a task
// for the approver (the person the step names, else unassigned for the client's owners and admins). enrollment_approve decides: approved,
// it writes the approved texts into vars and marks the wait decided, and the run goes on to the next step; rejected, it marks the wait to
// stop (REJECTED, step 2 above). Nobody in time: the client's owner gets a task and every owner and admin an alert, both saying nothing
// was sent, then the step's own timeout steps, which end the run
// (nextNodeId never takes them back to the main line); with none, the run ends (APPROVAL_TIMEOUT). A run for a review that is no longer kept
// ends at once (REVIEW_GONE, Task 31b). The decision itself writes the history line and the audit row; texts never go into history.
// AIO-1 Part B (B1): "Needs changes" (enrollment_send_back) marks the wait fired with CHANGES and a note: each draft the step reviews is
// written again (redraftApproval) and the run waits for a decision again. An approval escalated to an owner (enrollment_escalate, or a new
// draft that could not be written) keeps its mark while it waits: only an owner decides it.
const APPROVAL = "approval.decided";
const CHANGES = "approval.changes";
type ApprovalNode = Extract<WorkflowNode, { type: "approval" }>;

async function runApproval(ctx: StepContext, node: ApprovalNode, wait: RunWait) {
  const { run } = ctx;
  if (run.subject_type === "review") {
    const { data, error } = await ctx.db.select("reviews", "id").eq("id", run.subject_id).maybeSingle();
    if (error) throw new DbError("read the review", error.code);
    if (!data) return void (await stop(ctx, "exited", "REVIEW_GONE"));
  }
  const armed = wait.node === node.id && wait.event === APPROVAL && typeof wait.timeout_at === "string";
  if (armed && wait.fired === APPROVAL) return void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id) }));
  if (armed && wait.fired === CHANGES) return void (await redraftApproval(ctx, node, wait));
  if (!armed) {
    const timeout = iso(ctx.now + node.timeout_hours * 60 * MINUTE);
    const next: Next = { node_id: node.id, next_run_at: timeout, wait: { node: node.id, event: APPROVAL, timeout_at: timeout, since: iso(ctx.now) } };
    const task: Effect = { kind: "task_create", title: await approvalTitle(ctx), due_at: iso(ctx.now), engine_key: `approval:${run.id}:${run.visit_no}` };
    const assignee = "user_id" in node.approver ? node.approver.user_id : null;
    line(ctx, "waiting", "APPROVAL_WAIT", { until: timeout });
    try {
      await apply(ctx, assignee ? { ...task, assignee_user_id: assignee } : task, next);
    } catch (error) {
      // the person the step names no longer works on this client (EN001): the task is unassigned; only they could decide, so it times out
      if (!assignee || sqlState(error) !== "EN001") throw error;
      await apply(ctx, task, next);
    }
    return;
  }
  // woken before its time (a closed-day hold, a person's Retry): it waits on, for the same time
  const timeout = wait.timeout_at!;
  if ((ms(run.next_run_at) ?? Number.POSITIVE_INFINITY) < Date.parse(timeout)) {
    return void (await apply(ctx, NONE, { node_id: node.id, next_run_at: timeout, wait: { node: node.id, event: APPROVAL, timeout_at: timeout, ...(wait.since && { since: wait.since }), ...(wait.escalated && { escalated: wait.escalated }) } }));
  }
  // nobody decided in time: the approver's task is closed, the client's owner gets a task and every owner and admin an alert (review M2,
  // each once per run, visit and person); nothing is sent
  const { error } = await ctx.db.update("tasks", { done_at: iso(ctx.now) }).like("engine_key", `approval:${run.id}:%`).is("done_at", null);
  if (error) throw new DbError("close the approval task", error.code);
  const title = "Approval timed out: nothing was sent";
  const key = `approval-timeout:${run.id}:${run.visit_no}`;
  for (const user of await call<string[] | null>(ctx, "engine_owners_and_admins", {}) ?? []) {
    await call(ctx, "notification_add", { p_user_id: user, p_text: title, p_link: `/clients/${run.client_id}/workflows/${run.workflow_id}/runs?run=${run.id}`, p_engine_key: `${key}:${user}`, p_workflow_id: run.workflow_id });
  }
  const owner = await call<string | null>(ctx, "engine_client_owner", {});
  line(ctx, "resumed", "APPROVAL_TIMEOUT");
  const first = node.on_timeout[0]?.id;
  await apply(
    ctx,
    { kind: "task_create", title, due_at: iso(ctx.now), engine_key: key, ...(owner && { assignee_user_id: owner }) },
    first ? { node_id: first } : { node_id: node.id, wait: { stop: "APPROVAL_TIMEOUT" } },
  );
}

// AIO-1 Part B (B1): "Needs changes". Each draft the step reviews is written again by the AI draft step that writes it (its inputs, model and
// instructions), with the draft that was sent back and the person's note; then the run waits for a decision again, with a new task and its
// time limit from now (an escalated one stays an owner's). The AI never approves: the new drafts wait for a person. A draft step missing,
// AI or its job off, the month's AI spent, or a failed or blank answer writes no draft: the approval escalates to an owner with the reason,
// the drafts as they were, and nothing is sent.
async function redraftApproval(ctx: StepContext, node: ApprovalNode, wait: RunWait) {
  const note = typeof wait.note === "string" ? wait.note : "";
  const { drafts } = runDrafts(ctx.run);
  const written: Record<string, string> = {};
  let failed: string | null = null;
  for (const name of node.reviews) {
    const step = draftStep(ctx.def, name);
    const out = step ? await redraft(ctx, step, drafts[name] ?? "", note) : { code: "NO_DRAFT_STEP" };
    if ("code" in out) {
      failed = out.code;
      break;
    }
    written[`draft_${name}`] = out.text;
  }
  const since = iso(ctx.now);
  const timeout = iso(ctx.now + node.timeout_hours * 60 * MINUTE);
  const escalated = failed ? { code: failed, at: since } : wait.escalated;
  const waits: Next = { node_id: node.id, next_run_at: timeout, wait: { node: node.id, event: APPROVAL, timeout_at: timeout, since, ...(escalated && { escalated }) } };
  const owner = escalated ? await call<string | null>(ctx, "engine_client_owner", {}) : null;
  if (failed) {
    line(ctx, "waiting", "APPROVAL_ESCALATED", { code: failed, until: timeout });
    const task: Effect = { kind: "task_create", title: "An approval needs you: its new draft could not be written", due_at: since, engine_key: `approval:${ctx.run.id}:${ctx.run.visit_no}:${ctx.now}` };
    return void (await apply(ctx, owner ? { ...task, assignee_user_id: owner } : task, waits));
  }
  line(ctx, "waiting", "APPROVAL_REDRAFTED", { until: timeout });
  const task: Effect = { kind: "task_create", title: await approvalTitle(ctx), due_at: since, engine_key: `approval:${ctx.run.id}:${ctx.run.visit_no}:${ctx.now}` };
  const assignee = escalated ? owner : "user_id" in node.approver ? node.approver.user_id : null;
  try {
    await apply(ctx, assignee ? { ...task, assignee_user_id: assignee } : task, { ...waits, vars: written });
  } catch (error) {
    // as on arrival: the person the step names no longer works on this client (EN001), so the task is unassigned
    if (!assignee || sqlState(error) !== "EN001") throw error;
    await apply(ctx, task, { ...waits, vars: written });
  }
}

// The AI draft step (Task 33, not a prospecting email's) that writes the draft `name`, or null.
function draftStep(def: WorkflowDefinition, name: string): ActionNode | null {
  for (const { node } of walkNodes(def)) {
    if (node.type !== "action" || node.kind !== "ai_draft") continue;
    const params = objectOf(node.params as Json);
    if (params.name === name && params.mode !== "outreach") return node;
  }
  return null;
}

// One draft written again (redraftApproval), under every AI guard an AI step meets: the step's own inputs, model and instructions, the
// draft sent back and the note. The new text, or the code of why there is none (nothing is failed or retried here).
async function redraft(ctx: StepContext, step: ActionNode, previous: string, note: string): Promise<{ text: string } | { code: string }> {
  const params = objectOf(step.params as Json);
  if (ctx.demo) return { text: DEMO_AI.draft };
  const keys = (Array.isArray(params.inputs) ? params.inputs : []) as AiInputKey[];
  const job: AiJob = keys.some((key) => key.startsWith("review.")) ? "review_replies" : "workflow";
  const facts = await aiChecks(ctx, job);
  if (typeof facts === "string") return { code: facts };
  const input = await aiInput(ctx, keys);
  if (input === "REVIEW_GONE") return { code: "REVIEW_GONE" };
  if (!aiConfigured(ctx.providers.ai)) return { code: "AI_NOT_CONFIGURED" };
  if (!(await takeReply(ctx, facts))) return { code: "AI_REPLIES_USED_UP" };
  const own = typeof params.instructions === "string" ? params.instructions.trim() : "";
  // fix round 1 (correctness M4): the draft and the note go in as input data; the instructions keep the step's own and this fixed line only
  const instructions = `${own} A person sent the last draft back for changes: "approval.last_draft" is that draft and "approval.note" their note. Write the message again with the changes.`.trim();
  try {
    const out = await runAiStep({
      kind: "draft",
      input: { ...input, "approval.last_draft": previous, "approval.note": note },
      guardrails: facts.never,
      facts: facts.jobs,
      instructions,
      model: params.model === "opus" ? "opus" : "default",
      funding: ctx.client.packKey === "funding",
      timeZone: ctx.client.timezone,
      run: aiRun(ctx.db, job === "review_replies" ? "review_reply" : "workflow"),
      client: ctx.providers.ai,
    });
    await aiSpent(ctx, out);
    return out.output.trim() ? { text: out.output } : { code: "AI_BAD_OUTPUT" };
  } catch (failure) {
    if (!(failure instanceof AiError)) throw failure;
    if (failure.usage) await aiSpent(ctx, failure.usage);
    return { code: failure.code };
  }
}

// "Approve a message for Ana" (the brief's {{contact.first_name}}), or without a name when the run has none.
async function approvalTitle(ctx: StepContext): Promise<string> {
  if (ctx.run.contact_id === null) return "Approve a message";
  const { data, error } = await ctx.db.select("contacts", "first_name").eq("id", ctx.run.contact_id).maybeSingle();
  if (error) throw new DbError("read the contact", error.code);
  const name = (data as { first_name: string | null } | null)?.first_name?.trim();
  return name ? stripSensitive(`Approve a message for ${name}`).text.slice(0, 200) : "Approve a message";
}

// The drafts a run holds (vars.draft_<name>: Task 33's ai_draft, and an approver's edits) and the texts a person approved (vars.approved,
// written by enrollment_approve). EN23: a customer-facing step sends a draft only when its text is exactly the one approved, so a draft
// written again after its approval is never sent, whatever path the run took.
function runDrafts(run: Pick<Tables<"enrollments">, "vars">): { drafts: Record<string, string>; approved: Record<string, string> } {
  const vars = objectOf(run.vars);
  const drafts: Record<string, string> = {};
  for (const [key, value] of Object.entries(vars)) if (key.startsWith("draft_") && typeof value === "string") drafts[key.slice(6)] = value;
  const approved: Record<string, string> = {};
  for (const [key, value] of Object.entries(objectOf(vars.approved ?? null))) if (typeof value === "string") approved[key] = value;
  return { drafts, approved };
}
const draftNames = (texts: string[]) =>
  texts.flatMap(placeholderKeys).flatMap((key) => {
    const family = placeholderFamily(key);
    return family?.family === "draft" ? [family.name] : [];
  });

// ---------------------------------------------------------------- branches

// The first branch whose conditions the run's records meet, else the else list (Task 73). The records are read once per visit; a read the
// database refuses follows EN43 like any step-function call. The line keeps the branch's index only, never a value it read (EN10).
async function runBranch(ctx: StepContext, node: Extract<WorkflowNode, { type: "if_else" }>) {
  const facts = await loadFacts(ctx.db, { ...ctx.run, subject_type: ctx.run.subject_type as SubjectType }, ctx.now, ctx.client.timezone);
  const index = node.branches.findIndex((branch) => matchesWhen(branch.when, facts));
  const list = index >= 0 ? node.branches[index]!.nodes : node.else;
  line(ctx, "branch", null, { branch: index >= 0 ? index : "else" });
  await apply(ctx, NONE, { node_id: list[0]?.id ?? nextNodeId(ctx.def, node.id) });
}

// An A/B split (Task 75): one internal step that reads nothing. The path is a hash of the workflow, the step and the run's record
// (split.ts), so a retry, a re-entry, a new version and a test run all take the same one, and a run moved onto a split whose paths changed
// takes the path the new shape gives. It is applied once through engine_apply, with one branch line (held until the apply succeeds, so a
// lost lease writes none). The line keeps the path's number and its id (EN72: the id stays with the path through renames and moves, and
// the counts are kept by it), never a name. A split shares out contacts or deals; a run for the whole business would give every run one
// path, so it stops here (publishing and run.ts refuse such a version first, EN74).
async function runSplit(ctx: StepContext, node: Extract<WorkflowNode, { type: "split" }>) {
  const { run } = ctx;
  if (run.subject_type === "client") return void (await stop(ctx, "failed", "SPLIT_NEEDS_RECORD"));
  const index = splitPath(node.paths.map((path) => path.percent), splitSeed(run.workflow_id, node.id, run.subject_type, run.subject_id));
  line(ctx, "branch", null, { branch: index, path: node.paths[index]?.id ?? null, split: true });
  await apply(ctx, NONE, { node_id: node.paths[index]?.nodes[0]?.id ?? nextNodeId(ctx.def, node.id) });
}

// ---------------------------------------------------------------- actions

async function runAction(ctx: StepContext, node: ActionNode) {
  const spec = actionSpec(node.kind)!; // strict parsing (run.ts) checked the kind and its params
  const params = spec.params.parse(node.params) as Record<string, unknown>; // the parsed output, never the raw params
  const step = { ...node, params };
  if (node.kind === "estimate.send") return sendEstimate(ctx, step, spec, params.channel === "sms" ? "sms" : "email");
  if (node.kind === "payment.retry") return retryPayment(ctx, step, spec, params.channel === "sms" ? "sms" : "email");
  if (spec.sends) {
    const texts = { ...(spec.sends === "email" ? { subject: String(params.subject) } : {}), body: String(params.body) };
    return sendMessage(ctx, step, spec, spec.sends, texts, emailTexts(params.email_fallback));
  }
  if (node.kind === "ai_draft" && params.mode === "outreach") return runOutreach(ctx, step, spec, params);
  if (spec.group === "AI") return runAi(ctx, step, spec, params);
  if (spec.delivery === "internal") return runInternal(ctx, step, spec, params);
  const rendered = await renderFields(ctx, spec, params);
  if (!rendered.ok) return fail(ctx, step, spec, rendered.code, keyDetail(rendered.key), { task: rendered.code === "DRAFT_NOT_APPROVED" });
  return runOutside(ctx, { ...step, params: rendered.values }, spec);
}

// send_sms's email fallback (Task 30): {subject, body}.
function emailTexts(value: unknown): Texts | null {
  const v = value as { subject?: unknown; body?: unknown } | null | undefined;
  return v && typeof v.subject === "string" && typeof v.body === "string" ? { subject: v.subject, body: v.body } : null;
}

// The run's contact's own public link (Task 21): /u/ unsubscribes them from marketing email, /r/ counts their click on the review link.
// A signed token of ids only (links.ts) on the app's address (EF14). Throws APP_URL_MISSING or LINK_SECRET_MISSING (fail closed).
function contactLink(ctx: StepContext, kind: "u" | "r"): string {
  return appUrl(`/${kind}/${linkToken(kind, { c: ctx.run.client_id, k: ctx.run.contact_id! })}`);
}
// The run's estimate (Task 36): the run's own when it runs for one, else the newest draft or open estimate of its deal, else of its contact.
type RunEstimate = { id: number; client_id: number; kind: string; number: string | null; status: string; expires_on: string | null; provider: string; provider_tried_at: string | null; coupon_id: number | null };
const ESTIMATE_COLUMNS = "id, client_id, kind, number, status, expires_on, provider, provider_tried_at, coupon_id";
async function runEstimate(ctx: StepContext): Promise<RunEstimate | null> {
  const { run } = ctx;
  const columns = ESTIMATE_COLUMNS;
  const query =
    run.subject_type === "invoice"
      ? ctx.db.select("invoices", columns).eq("id", run.subject_id).eq("kind", "estimate")
      : run.subject_type === "opportunity"
        ? ctx.db.select("invoices", columns).eq("kind", "estimate").eq("opportunity_id", run.subject_id).in("status", ["draft", "open"])
        : run.contact_id !== null
          ? ctx.db.select("invoices", columns).eq("kind", "estimate").eq("contact_id", run.contact_id).in("status", ["draft", "open"])
          : null;
  if (!query) return null;
  const { data, error } = await query.order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new DbError("read the estimate", error.code);
  return (data as RunEstimate | null) ?? null;
}

// "Send an estimate" (Task 36): the run's draft or open estimate, by the channel the step names, through the same path as every message;
// its fixed words carry the estimate's number and its /e/ link. A funding client's goes by email only (the funding offer policy); one past
// its valid-until day is not sent. A draft is opened as sent once the gate lets the message go, just before it goes (estimate.sent), so its
// link opens by the time the customer has it.
async function sendEstimate(ctx: StepContext, node: ActionNode, spec: ActionSpec, channel: "sms" | "email") {
  if (!(await stepAt(ctx))) {
    if (ctx.statusOnly && channel === "sms") return fail(ctx, node, spec, "ESTIMATE_BY_EMAIL", {}, { channel });
    const estimate = await runEstimate(ctx);
    if (!estimate || !["draft", "open"].includes(estimate.status)) return fail(ctx, node, spec, "NO_ESTIMATE", {}, { channel });
    if (estimate.expires_on && estimate.expires_on < localDate(new Date(ctx.now), ctx.client.timezone)) return fail(ctx, node, spec, "ESTIMATE_PAST_DATE", {}, { channel });
  }
  return sendMessage(ctx, node, spec, channel, { ...ESTIMATE_TEXTS[channel] }, null, async () => {
    const estimate = await runEstimate(ctx);
    if (!estimate || estimate.status !== "draft") return;
    // Task C164 (C145, Ruling EN287): the one claim every send uses. Task C166: its lease is ended once the estimate is open (or let go);
    // "changed meanwhile" or another send's lease (BeingSent) fails the step: nothing went (C164 review m4, sendMessage)
    const claim = await claimDraft(ctx.db, estimate, estimate.provider, ESTIMATE_COLUMNS, null);
    try {
      const opened = await ctx.db.update("invoices", { status: "open" }).eq("id", estimate.id).eq("status", "draft");
      if (opened.error) {
        await claim.release(); // nothing went yet
        throw new DbError("open the estimate", opened.error.code);
      }
      await claim.keep(); // the point of no return: only the coupon the estimate carries keeps a use
    } finally {
      await claim.end();
    }
    const first = await ctx.db.update("invoices", { sent_at: iso(ctx.now) }).eq("id", estimate.id).is("sent_at", null);
    if (first.error) throw new DbError("record the estimate's send", first.error.code);
  });
}

// "Try the payment again" (Task 37): a subscription renewal at a provider that keeps the card is charged again (the executor, under the
// step's key); any other open invoice gets its pay link again through the same path as every message: the provider's pay page when the
// invoice has one (Task 36 re-review carry: never a second link), else its own /i/ page. A funding client's goes by email whatever the
// step says (the funding offer policy). One already paid or closed sends nothing.
// EN230 (fix round 1, I-1): a renewal at a provider that keeps the card is read again there first: paid → the executor ends it as
// ALREADY_PAID with no call; the provider will retry it itself (its next attempt is set) → the hosted page by message, never a second
// charge; open with no next attempt → the charge. On a resumed step the kind it began as is kept (a message has a sending provider, the
// charge is the core connector's), so a step never changes its way half done.
async function retryPayment(ctx: StepContext, node: ActionNode, spec: ActionSpec, chosen: "sms" | "email") {
  const invoice = await loadInvoice(ctx.db, ctx.run);
  const charge = { ...spec, delivery: "idempotent_key" as const }; // the step's key makes a retried charge safe
  const begun = await stepAt(ctx);
  if (begun) {
    if (begun.provider === spec.connector) return runOutside(ctx, node, charge);
  } else {
    // Task 101 (EN245 b): a card refused for good is not tried again, and its pay link is not sent again either: the workflow's "Card
    // can't be used" path asks for another card
    if (invoice?.card_unusable_at && invoiceOpen(invoice)) return fail(ctx, node, spec, "CARD_UNUSABLE", {}, { channel: ctx.statusOnly ? "email" : chosen });
    // a read that fails goes the charge's way: the executor reads again, and its failure is handled as a provider's (held, retried)
    const state = ctx.demo ? null : await renewalRetryState(ctx, invoice).catch(() => "chargeable" as const); // a demo client reaches no provider
    if (state === "paid" || state === "chargeable") return runOutside(ctx, node, charge);
    if (state === "closed") return fail(ctx, node, spec, "INVOICE_CLOSED", {});
  }
  const channel = ctx.statusOnly ? "email" : chosen;
  if (!begun && (!invoice || !invoiceOpen(invoice) || invoice.status === "draft"))
    return fail(ctx, node, spec, invoice?.status === "paid" ? "ALREADY_PAID" : "NO_INVOICE", {}, { channel });
  const texts = invoice?.hosted_url ? RETRY_TEXTS.pay : RETRY_TEXTS.page;
  // a text falls back to the same words by email when it cannot go (as a text step's email fallback does)
  return sendMessage(ctx, node, spec, channel, { ...texts[channel] }, channel === "sms" ? { ...texts.email } : null);
}

// The invoice's /i/ link, its token made the invoice's own (Task 34a's one link per invoice); null when the database refuses it.
async function invoicePage(ctx: StepContext, invoiceId: number): Promise<string | null> {
  try {
    return await issueInvoiceLink(ctx.db, ctx.run.client_id, invoiceId);
  } catch (error) {
    if (linkFailure(error)) throw error; // no app address or link secret: the step holds as for the other links
    return null;
  }
}
/** How long a message naming {{appointment.video}} waits after a video booking for the Meet link Google is making, and how often it looks
 *  again [A]; past that it goes with the calendar's own words (or without the line). */
export const MEET_WAIT_MS = 5 * 60_000;
const MEET_RETRY_MS = 20_000;

/**
 * Task R5c-3 (D22, C245): where the run's video booking happens (booking/words.ts videoWords): its Google Meet link, else its calendar's
 * meeting link; a prospecting run's calendar (the one a prospecting outbound run books, as the booking page reads it) adds "or call us at"
 * the business's number. `pending`: a booking made under MEET_WAIT_MS ago whose Meet link Google is making now (its event is on its way).
 */
async function videoOf(ctx: StepContext, appointmentId: number): Promise<{ words: string | null; pending: boolean }> {
  const read = await ctx.db.select("appointments", "calendar_id, meeting_url, google_sync, created_at").eq("id", appointmentId).maybeSingle();
  if (read.error) throw new DbError("read the appointment's video call", read.error.code);
  const row = read.data as { calendar_id: number | null; meeting_url: string | null; google_sync: string | null; created_at: string } | null;
  if (!row?.calendar_id) return { words: null, pending: false };
  const cal = await ctx.db.select("calendars", "location_kind, location_text").eq("id", row.calendar_id).maybeSingle();
  if (cal.error) throw new DbError("read the appointment's calendar", cal.error.code);
  const calendar = cal.data as { location_kind: string; location_text: string | null } | null;
  if (calendar?.location_kind !== "video") return { words: null, pending: false };
  const runs = await ctx.db.select("outbound_runs", "id").eq("calendar_id", row.calendar_id).eq("kind", "prospecting").limit(1);
  if (runs.error) throw new DbError("read the calendar's runs", runs.error.code);
  const outreach = (runs.data ?? []).length > 0 ? { phone: ctx.client.location?.phone ?? null } : null;
  return {
    words: videoWords(row.meeting_url, calendar.location_text, outreach),
    // fix round (EN497 M2): a calendar with a meeting link of its own gets no Meet, so nothing is waited for
    pending: row.meeting_url === null && meetingLink(calendar.location_text) === null && row.google_sync === "pending" && ctx.now - Date.parse(row.created_at) < MEET_WAIT_MS,
  };
}

// SEC-1 fix round 1 (I1): LINK_EXPIRED, an invoice's or estimate's link closed more than 30 days ago: the step fails, no expired link goes out
const LINK_CODES = new Set(["APP_URL_MISSING", "LINK_SECRET_MISSING", "LINK_EXPIRED"]);
const linkFailure = (error: unknown): string | null => (error instanceof Error && LINK_CODES.has(error.message) ? error.message : null);

// `keys`: the placeholders the texts use; a link is made only when asked for (and the review link only when the client has one). Task 85b:
// the "Send a document to sign" step fills its fields' values from the same context.
export async function placeholderContext(ctx: StepContext, keys: string[] = []): Promise<PlaceholderContext> {
  const { run, client } = ctx;
  let contact: PlaceholderContext["contact"] = null;
  if (run.contact_id !== null) {
    const { data, error } = await ctx.db.select("contacts", "first_name, last_name, email").eq("id", run.contact_id).maybeSingle();
    if (error) throw new DbError("read the contact", error.code);
    const row = data as { first_name: string | null; last_name: string | null; email: string | null } | null;
    contact = { first_name: row?.first_name?.trim() || null, last_name: row?.last_name?.trim() || null, email: row?.email?.trim() || null };
  }
  // the run's deal (Task 85b), read only when a value names it ({{opportunity.name}}, {{opportunity.value}})
  let opportunity: PlaceholderContext["opportunity"] = null;
  if (run.subject_type === "opportunity" && keys.some((key) => key.startsWith("opportunity."))) {
    const { data, error } = await ctx.db.select("opportunities", "name, value_cents").eq("id", run.subject_id).maybeSingle();
    if (error) throw new DbError("read the deal", error.code);
    const deal = data as { name: string | null; value_cents: number | null } | null;
    opportunity = deal ? { name: deal.name?.trim() || null, value_cents: deal.value_cents } : null;
  }
  const invoice = keys.some((key) => key.startsWith("invoice.")) ? await loadInvoice(ctx.db, run) : null;
  // Task 36: the run's estimate, read when a text names one of its values; its link for any estimate not withdrawn (the page says the rest)
  const estimate = keys.some((key) => key.startsWith("estimate.")) ? await runEstimate(ctx) : null;
  let estimateLink: string | null = null;
  if (estimate && estimate.status !== "void" && keys.includes("estimate.link")) {
    try {
      estimateLink = await issueEstimateLink(ctx.db, run.client_id, estimate.id);
    } catch (error) {
      if (linkFailure(error)) throw error; // no app address or link secret: the step holds as for the other links
    }
  }
  // the run's appointment (Task 22), read only when a text names one of its values ({{appointment.when}}); Task R5b-3: its reschedule and
  // cancel links, made only when a text asks for them (one token per appointment, so every message gives the same links)
  const booked = keys.some((key) => key.startsWith("appointment.")) ? await loadAppointment(ctx.db, run, ctx.now) : null;
  // Task R5c-3 (D22, C245): where a video booking happens, read only when a text names {{appointment.video}}
  const appointment = booked && { ...booked, video: keys.includes("appointment.video") ? (await videoOf(ctx, booked.id)).words : null };
  let change: { reschedule: string | null; cancel: string | null } | null = null;
  if (appointment && (keys.includes("appointment.reschedule_link") || keys.includes("appointment.cancel_link"))) {
    // Task C200 (EN408): each link only while that change is open for the appointment, by the change pages' own rule (no calendar of ours,
    // its switch off or past its window: none, and renderText leaves its sentence out); no token is kept for an appointment with none open
    const { data, error } = await ctx.db.rpc("booking_change_states", { p_appointment_id: appointment.id });
    if (error) throw new DbError("read what the change links may do", error.code);
    const open = (data ?? {}) as { reschedule?: string; cancel?: string };
    if (open.reschedule === "open" || open.cancel === "open") {
      try {
        const links = await changeLinks(ctx.db, run.client_id, appointment.id);
        change = { reschedule: open.reschedule === "open" ? links.reschedule : null, cancel: open.cancel === "open" ? links.cancel : null };
      } catch (error) {
        if (linkFailure(error)) throw error; // no app address or link secret: the step holds as for the other links
        // fix round 1 (M1): the read above showed a change open on the client's own appointment, so a refused token write is the database's
        // (an outage, a conflict): the retry ladder, never the message without its open links
        throw new DbError("make the change links", (error as { code?: string }).code);
      }
    }
  }
  // the event's values copied into the run at its start, and what earlier steps wrote
  const vars: Record<string, string> = {};
  for (const [key, value] of Object.entries(objectOf(run.vars))) if (typeof value === "string" || typeof value === "number") vars[key] = String(value);
  return {
    client: { name: client.name, timezone: client.timezone, booking_url: client.bookingUrl, review_url: client.reviewUrl },
    location: client.location,
    contact,
    opportunity,
    appointment,
    // the run's invoice (Task 24), read only when a text names one of its values ({{invoice.pay_link}})
    invoice,
    estimate: estimate && { number: estimate.number },
    owner: null, // no member names are stored yet: {{owner.name}} is a missing value (EN42)
    drafts: runDrafts(run).drafts, // Task 33's ai_draft, as approved and edited (Task 32)
    event: vars,
    vars,
    links: {
      review: run.contact_id !== null && client.reviewUrl && keys.includes("review.link") ? contactLink(ctx, "r") : null,
      unsubscribe: run.contact_id !== null && keys.includes("unsubscribe.link") ? contactLink(ctx, "u") : null,
      // {{invoice.link}} (Task 34b): the run's invoice's /i/ page, only for a sent invoice (a draft's page does not open; a void one has none)
      invoice: invoice && invoice.kind === "invoice" && !["draft", "void"].includes(invoice.status) && keys.includes("invoice.link") ? await invoicePage(ctx, invoice.id) : null,
      estimate: estimateLink,
      reschedule: change?.reschedule ?? null,
      cancel: change?.cancel ?? null,
    },
  };
}

// payLink: the payment link the texts resolve to (Task 24 review M3: a status-only client's stored copy leaves it out), or null.
// `approved`: the step reaches a customer or the public, so every draft it uses must be the text a person approved (EN23).
async function render(
  ctx: StepContext,
  texts: Record<string, string>,
  approved = false,
): Promise<{ ok: true; values: Record<string, string>; payLink?: string | null } | { ok: false; code: string; key: string }> {
  if (approved) {
    const run = runDrafts(ctx.run);
    if (draftNames(Object.values(texts)).some((name) => run.drafts[name] !== undefined && run.approved[name] !== run.drafts[name])) return { ok: false, code: "DRAFT_NOT_APPROVED", key: "" };
  }
  let placeholders: PlaceholderContext;
  try {
    placeholders = await placeholderContext(ctx, Object.values(texts).flatMap(placeholderKeys));
  } catch (error) {
    const code = linkFailure(error);
    if (!code) throw error;
    return { ok: false, code, key: "" };
  }
  const values: Record<string, string> = {};
  for (const [field, text] of Object.entries(texts)) {
    const rendered = renderText(text, placeholders);
    if (!rendered.ok) return rendered;
    values[field] = rendered.text;
  }
  return { ok: true, values, payLink: PLACEHOLDERS["invoice.pay_link"]!.resolve(placeholders) };
}

// The step's params with its text fields' placeholders filled in (an internal step's; an outside step's too, "Notify the team"'s message).
async function renderFields(ctx: StepContext, spec: ActionSpec, params: Record<string, unknown>) {
  const texts = Object.fromEntries((spec.textFields ?? []).filter((field) => typeof params[field] === "string").map((field) => [field, params[field] as string]));
  const rendered = Object.keys(texts).length > 0 ? await render(ctx, texts, spec.delivery !== "internal") : { ok: true as const, values: {} };
  return rendered.ok ? { ok: true as const, values: { ...params, ...rendered.values } } : rendered;
}

async function runInternal(ctx: StepContext, node: ActionNode, spec: ActionSpec, params: Record<string, unknown>) {
  // "Remove from a workflow", this one (GoHighLevel's current workflow): the run ends here, as an End step would, saying why
  if (node.kind === "workflow.remove" && params.from === "this") return void (await stop(ctx, "exited", "REMOVED_BY_STEP"));
  const rendered = await renderFields(ctx, spec, params);
  if (!rendered.ok) return fail(ctx, node, spec, rendered.code, keyDetail(rendered.key));
  const { values } = rendered;
  const loaded = await loadRecord(ctx.db, ctx.run, node.kind, values, { timezone: ctx.client.timezone, packKey: ctx.client.packKey });
  if (!loaded.ok) return fail(ctx, node, spec, loaded.code, {}, { workflow: loaded.workflow });
  // "all" of them: the contact's runs in every other workflow end in this step's apply; this run comes back to the step with a stop mark,
  // and its next claim ends it (step 2 above, as a reply that stops it does)
  const next: Next = node.kind === "workflow.remove" && params.from === "all" ? { node_id: node.id, wait: { stop: "REMOVED_BY_STEP" } } : { node_id: nextNodeId(ctx.def, node.id) };
  try {
    await apply(ctx, buildEffect(node.kind, values, loaded.record, ctx.now), next);
  } catch (error) {
    // EN002: nobody in an owner step's turns still reaches the client (engine_effect, Task 68); EN003: the other workflow was switched off
    // (or lost its trigger) since it was read (Task 76); 40001: a calculation's field changed since it was read, so it is worked out again
    await refused(ctx, error, (code) =>
      fail(ctx, node, spec, code === "EN002" ? "NO_ASSIGNEE" : code === "EN003" ? "TARGET_NOT_STARTABLE" : code, {}, { workflow: loaded.record.workflowName }),
    );
  }
}

// ---------------------------------------------------------------- AI steps (Task 33)

const AI_KINDS: Record<string, Exclude<AiKind, "call" | "reply" | "autopilot" | "outreach_draft" | "fact_check">> = { ai_classify: "classify", ai_draft: "draft", ai_summarize: "summarize" };
// What a demo client's AI step writes: no call, no cost (a demo agency never spends on Trifecta's key).
const DEMO_AI = { draft: "Thank you for taking the time to share this. We are glad you visited and hope to see you again soon.", summarize: "Demo summary: the AI writes the real one for a client with the AI add-on." };

// One AI step: the funding and credit exclusion before anything is read, then having AI (the plan's tier, Stripe's add-on or the agency's
// own client, EN217), the pack's healthcare flag and the dollar cap (ai_step_facts), the values ticked (whitelisted, card numbers and SSNs
// masked), the plan's written replies (usage_take), the call on Trifecta's key, its cost added to the month (a refused or unusable answer is
// billed too), then one engine_apply: the label as vars.ai_label and its tag, the draft as vars.draft_<name>, or the summary as a note.
// It reaches no customer, so a repeat after a lost lease is one more call, counted. A call Claude could not answer waits on the retry
// ladder; any other failure takes the step's on_fail. Logs keep the model, the token counts and the label, never a prompt or an output.
async function runAi(ctx: StepContext, node: ActionNode, spec: ActionSpec, params: Record<string, unknown>) {
  const { run } = ctx;
  const kind = AI_KINDS[node.kind]!;
  const keys = kind === "classify" ? [params.source as AiInputKey] : (params.inputs as AiInputKey[]);
  // AIO-1 fix round 1, item 12: a step that reads a review is the Review replies job, every other one Workflow AI steps
  const job: AiJob = keys.some((key) => key.startsWith("review.")) ? "review_replies" : "workflow";
  const facts = await aiReady(ctx, node, spec, job);
  if (!facts) return;
  const input = await aiInput(ctx, keys);
  if (input === "REVIEW_GONE") return void (await stop(ctx, "exited", "REVIEW_GONE"));
  if (kind !== "draft" && !Object.values(input).some((value) => value.trim() !== "")) return fail(ctx, node, spec, "AI_NO_INPUT");
  const labels = kind === "classify" ? (aiLabels(String(params.labels)) ?? []) : undefined;

  let output: string;
  if (ctx.demo) output = kind === "classify" ? labels![0]! : DEMO_AI[kind];
  else {
    // EN217: a plan's AI tier counts each call against the plan's written replies, taken under a row lock before the call; at the limit
    // nothing is called. Stripe's add-on alone and the agency's own client are held by the dollar cap only (their plan has no count).
    // Task 92 C84: with no key (and no client handed in) nothing can be called, so no written reply is taken for it.
    if (!aiConfigured(ctx.providers.ai)) return fail(ctx, node, spec, "AI_NOT_CONFIGURED");
    if (!(await takeReply(ctx, facts))) return fail(ctx, node, spec, "AI_REPLIES_USED_UP");
    try {
      const out = await runAiStep({
        kind,
        input,
        guardrails: facts.never,
        facts: facts.jobs,
        labels,
        instructions: typeof params.instructions === "string" ? params.instructions : undefined,
        model: params.model === "opus" ? "opus" : "default",
        funding: ctx.client.packKey === "funding", // Ruling EN970: our own funding client's values reach the model stripped
        timeZone: ctx.client.timezone, // AIO-1 B12: "today" in a draft's or a summary's prompt
        run: aiRun(ctx.db, job === "review_replies" ? "review_reply" : "workflow"), // AIO-1 B3, B4: the client's ledger, AI switch and job
        client: ctx.providers.ai,
      });
      await aiSpent(ctx, out);
      output = out.output;
      ctx.log.info?.("engine: an AI step ran", { model: out.model, inputTokens: out.tokens.input, outputTokens: out.tokens.output, ...(kind === "classify" && { label: output }), runId: run.id, nodeId: node.id, clientId: run.client_id });
    } catch (failure) {
      if (!(failure instanceof AiError)) throw failure;
      if (failure.usage) await aiSpent(ctx, failure.usage);
      return aiFailed(ctx, node, spec, failure);
    }
  }

  const tag = kind === "classify" && params.tag === true && output !== "none" && run.contact_id !== null;
  const effect: Effect = tag ? { kind: "tag_add", tag: aiTag(output) } : kind === "summarize" ? { kind: "note_add", text: output } : NONE;
  const vars = kind === "classify" ? { ai_label: output } : kind === "draft" ? { [`draft_${String(params.name)}`]: output } : undefined;
  try {
    await apply(ctx, effect, { node_id: nextNodeId(ctx.def, node.id), ...(vars && { vars }) });
  } catch (failure) {
    // 23514: a note needs a contact or a deal and a tag a contact; a contact keeps at most 50 tags
    await refused(ctx, failure, (code) => fail(ctx, node, spec, code));
  }
}

// The checks before an AI step reads or calls anything (Task 33): the funding and credit exclusion, then having AI, the pack's healthcare flag
// and the dollar cap (ai_step_facts). The facts, or null once the step has failed. Ruling EN970 (F2-P): our own funding client has AI.
async function aiReady(ctx: StepContext, node: ActionNode, spec: ActionSpec, job: AiJob): Promise<AiFacts | null> {
  const facts = await aiChecks(ctx, job);
  if (typeof facts === "string") {
    await fail(ctx, node, spec, facts);
    return null;
  }
  return facts;
}
// The same checks, answering the facts or the code of why not (AIO-1 B1: a redraft escalates with it instead of failing the step).
async function aiChecks(ctx: StepContext, job: AiJob): Promise<AiFacts | string> {
  if (ctx.statusOnly && !ownFunding(ctx.client.packKey, ctx.own === true)) return "AI_PACK_EXCLUDED";
  const { data, error } = await ctx.db.rpc("ai_step_facts", {});
  if (error) throw new DbError("read the AI add-on", error.code);
  const facts = data as AiFacts | null;
  return aiBlocked(false, facts, job) ?? facts!;
}

// EN217: a plan's AI tier counts each call against the plan's written replies, taken under a row lock before the call; at the limit nothing is
// called. Stripe's add-on alone and the agency's own client are held by the dollar cap only (their plan has no count).
async function takeReply(ctx: StepContext, facts: AiFacts): Promise<boolean> {
  if (!facts.plan_counts) return true;
  const taken = await ctx.db.rpc("usage_take", { p_metric: "ai_messages", p_qty: 1, p_always: false });
  if (taken.error) throw new DbError("count the written replies", taken.error.code);
  return taken.data !== "limit";
}

// A call Claude could not answer (no answer, too many requests, its own failure) waits on the retry ladder; any other takes the step's on_fail.
async function aiFailed(ctx: StepContext, node: ActionNode, spec: ActionSpec, failure: AiError) {
  const { run } = ctx;
  if (!failure.retryable) return fail(ctx, node, spec, failure.code);
  ctx.log.error("engine: an AI call failed", { code: failure.code, runId: run.id, nodeId: node.id, clientId: run.client_id });
  const delay = retryDelayMs(run.attempt, ms(run.first_failed_at), ctx.now, ctx.random);
  if (delay === null) return fail(ctx, node, spec, failure.code);
  return void (await hold(ctx, iso(ctx.now + Math.max(delay, failure.retryAfterMs ?? 0)), "TRANSIENT", { attempt: run.attempt + 1, detail: { code: failure.code } }));
}

// Task R6b-2 (EN428 C3, C5, C11): ai_draft in outreach mode, a prospecting email for one step of Trifecta's sequence, for the run's lead (its
// contact's lead in the prospecting run whose workflow this is; none: OUTREACH_NO_LEAD). Step 1 takes the lead's first email as a person
// approved it with the lead (approvedFirstEmail; none: OUTREACH_NOT_APPROVED) and calls no model: its text is the draft and the approved text
// at once (EN23 holds: the send step sends exactly that). Steps 2 and 3 pass the AI checks, then write and check a draft in at most 2 model
// calls in all (outreach-draft.ts; fix round 1, Ruling EN450: across runs, ticks and retries, each saved as the check of (run, step, visit)
// as it comes) and put the draft's newest revision in the draft vars for the approval after it, which only outreach_draft_approve decides
// (enrollment_approve refuses it, OB025). A second call starts only with time for it before the platform stops the tick (AI_TIMEOUT_MS
// inside ROUTE_SLACK_MS past the claims' deadline); else the run holds a minute and resumes at attempt 2. A demo agency's draft is written
// without the model (review M4; runAi's demo rule), and its Fact check answers without it too (R6b-3). Task R6b-3: each written draft's
// Fact check ends by the same limit (factDeadline), else it is unavailable (fail closed). Logs keep codes, ids, the model and token counts,
// never a prompt, a fact or a draft.
const ROUTE_SLACK_MS = 20_000; // the engine route's 60 s, less the 35 s of claims, less 5 s to write the result
async function runOutreach(ctx: StepContext, node: ActionNode, spec: ActionSpec, params: Record<string, unknown>) {
  const { run } = ctx;
  const name = String(params.name);
  const step = params.step as OutreachStep;
  if (run.contact_id === null) return fail(ctx, node, spec, "NO_CONTACT");
  const leadId = await leadOfRun(ctx.db, run.workflow_id, run.contact_id);
  if (leadId === null) return fail(ctx, node, spec, "OUTREACH_NO_LEAD");
  const texts = (body: string, subject: string) => ({ [`draft_${name}`]: body, [`draft_${name}_subject`]: subject });

  if (step === 1) {
    const first = await approvedFirstEmail(ctx.db, leadId);
    if (!first) return fail(ctx, node, spec, "OUTREACH_NOT_APPROVED");
    const approved = { ...runDrafts(run).approved, [name]: first.body, [`${name}_subject`]: first.subject };
    return void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id), vars: { ...texts(first.body, first.subject), approved } }));
  }

  const facts = await aiReady(ctx, node, spec, "outreach");
  if (!facts) return;
  if (!ctx.demo && !aiConfigured(ctx.providers.ai)) return fail(ctx, node, spec, "AI_NOT_CONFIGURED");
  const key = { kind: "draft" as const, enrollmentId: run.id, nodeId: node.id, visitNo: run.visit_no };
  let draft: { subject: string | null; body: string | null };
  try {
    const context = await outreachContext(ctx.db, leadId, step, { now: new Date(ctx.now) });
    if (ctx.demo) {
      const result = await runChecks({ structure: demoStructure(context), ...context, fact: demoFactCheck });
      await saveCheck(ctx.db, { leadId, key, result });
      draft = { subject: result.rendered!.subject, body: result.rendered!.body };
    } else {
      const deadline = ctx.deadline;
      draft = await writeOutreachDraft({
        ...context,
        db: ctx.db,
        leadId,
        key,
        step,
        guardrails: facts.never,
        client: ctx.providers.ai,
        spend: (usage) => aiSpent(ctx, usage),
        canRetry: () => deadline === undefined || Date.now() + AI_TIMEOUT_MS <= deadline + ROUTE_SLACK_MS,
        factDeadline: deadline === undefined ? undefined : deadline + ROUTE_SLACK_MS,
        beforeFirstCall: () => takeReply(ctx, facts),
        log: { info: (message: string, detail: unknown) => ctx.log.info?.(`engine: ${message}`, detail) },
        ids: { runId: run.id, nodeId: node.id, clientId: run.client_id },
      });
    }
  } catch (failure) {
    if (failure instanceof AiError) return aiFailed(ctx, node, spec, failure);
    if (failure instanceof OutreachDraftError && failure.code === "OUTREACH_NO_TIME") return void (await hold(ctx, iso(ctx.now + MINUTE), "TRANSIENT", { detail: { code: failure.code } }));
    if (failure instanceof OutreachDraftError || failure instanceof CompanyFactError) return fail(ctx, node, spec, failure.code);
    // EN43: contention waits on the ladder; a refusal (OB001 an account not Trifecta's own, 22023 a run of another contact) takes on_fail
    return void (await refused(ctx, failure, (code) => fail(ctx, node, spec, code)));
  }
  if (draft.subject === null || draft.body === null) return fail(ctx, node, spec, "OUTREACH_NO_DRAFT");
  try {
    await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id), vars: texts(draft.body, draft.subject) });
  } catch (failure) {
    await refused(ctx, failure, (code) => fail(ctx, node, spec, code));
  }
}

async function one<T>(request: PromiseLike<{ data: unknown; error: { code?: string } | null }>, what: string): Promise<T | null> {
  const { data, error } = await request;
  if (error) throw new DbError(`read ${what}`, error.code);
  return data as T | null;
}

// The values an AI step may read, by key: the run's contact's first name, its review (a review gone since the run started ends the run, as
// the reply step and the approval do, Task 31b), the business's name, the deal's stage and the contact's last message in.
async function aiInput(ctx: StepContext, keys: AiInputKey[]): Promise<Record<string, string> | "REVIEW_GONE"> {
  const { run } = ctx;
  const input: Record<string, string> = {};
  if (keys.includes("review.comment") || keys.includes("review.rating")) {
    const id = run.subject_type === "review" ? run.subject_id : Number(objectOf(run.vars).review_id);
    const review = Number.isSafeInteger(id) && id > 0 ? await one<{ comment: string | null; rating: number | null }>(ctx.db.select("reviews", "comment, rating").eq("id", id).maybeSingle(), "the review") : null;
    if (!review && run.subject_type === "review") return "REVIEW_GONE";
    // review M2: a card number or SSN a customer typed never reaches the model
    if (keys.includes("review.comment") && review?.comment) input["review.comment"] = stripSensitive(review.comment).text;
    if (keys.includes("review.rating") && review?.rating) input["review.rating"] = `${review.rating} of 5`;
  }
  if (keys.includes("contact.first_name") && run.contact_id !== null) {
    const contact = await one<{ first_name: string | null }>(ctx.db.select("contacts", "first_name").eq("id", run.contact_id).maybeSingle(), "the contact");
    if (contact?.first_name?.trim()) input["contact.first_name"] = contact.first_name.trim();
  }
  if (keys.includes("business.name")) input["business.name"] = ctx.client.name;
  if (keys.includes("stage.name") && run.subject_type === "opportunity") {
    const deal = await one<{ stage_id: number }>(ctx.db.select("opportunities", "stage_id").eq("id", run.subject_id).maybeSingle(), "the deal");
    const stage = deal ? await one<{ name: string }>(ctx.db.select("pipeline_stages", "name").eq("id", deal.stage_id).maybeSingle(), "the stage") : null;
    if (stage) input["stage.name"] = stage.name;
  }
  if (keys.includes("message.last_inbound") && run.contact_id !== null) {
    const last = ctx.db.select("messages", "body").eq("contact_id", run.contact_id).eq("direction", "in").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const message = await one<{ body: string | null }>(last, "the last message");
    if (message?.body) input["message.last_inbound"] = stripSensitive(message.body).text;
  }
  return input;
}

// What a call cost, added to this month's use (the cap reads it before the next call).
async function aiSpent(ctx: StepContext, usage: { model: string; costMicrocents: number }) {
  const { error } = await ctx.db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
  if (error) throw new DbError("count the AI use", error.code);
}

// ---------------------------------------------------------------- outside steps

// The lost-outcome table (spec 4.3) for a step key that already has a step run: one begun and never recorded is `unknown` when it may not
// run twice (at_most_once), else it runs again with the same key; a failed one takes its on_fail; done or unknown goes on.
async function resumeStep(ctx: StepContext, node: ActionNode, spec: ActionSpec, existing: StepRow, again?: (stepRunId: number) => Promise<void>) {
  const next = nextNodeId(ctx.def, node.id);
  if (existing.status === "started") {
    open.add(ctx);
    if (spec.delivery === "at_most_once" || !again) return void (await finish(ctx, existing.id, "unknown", null, "INTERRUPTED", { node_id: next }));
    return again(existing.id);
  }
  if (existing.status === "failed") return fail(ctx, node, spec, existing.error_code ?? "FAILED", {}, { noted: true, channel: spec.sends });
  await apply(ctx, NONE, { node_id: next });
}

// An outside step. One that also emails (a staff notice, Task 21; the daily summary, Task 23) gives engine_begin its message first
// (EXECUTOR_SENDS): engine_begin records it and answers the addresses it checked, which the executor sends to. A failure of that email
// names its connection; an email left out says why (`note`) on the done step.
async function runOutside(ctx: StepContext, node: ActionNode, spec: ActionSpec) {
  const executor = executorFor(node.kind);
  if (!executor) return void (await stop(ctx, "failed", "NOT_BUILT"));
  const step: ExecutorStep = { send: null, to: null, sent: false };
  const go = (stepRunId: number) => runExecutor(ctx, node, spec, executor, stepRunId, step);
  const existing = await stepAt(ctx);
  if (existing) return resumeStep(ctx, node, spec, existing, go);
  const prepared = (await EXECUTOR_SENDS[node.kind]?.(ctx, node)) ?? { send: null };
  if ("code" in prepared) return fail(ctx, node, spec, prepared.code);
  if (prepared.send) Object.assign(step, { send: prepared.send, connection: prepared.connection });
  else if ("note" in prepared) step.note = prepared.note;
  const begun = await begin(ctx, node, spec, prepared.send ? prepared.provider : spec.connector, prepared.send);
  if (!begun) return;
  if ("existing" in begun) return resumeStep(ctx, node, spec, (await stepAt(ctx))!, go);
  if ("go" in begun && begun.go) {
    step.to = begun.to;
    return go(begun.step_run_id);
  }
  // stale lease or the visit limit (a staff notice and a step with no message never meet the gate)
}

async function runExecutor(ctx: StepContext, node: ActionNode, spec: ActionSpec, executor: Executor, stepRunId: number, step: ExecutorStep) {
  let out: Awaited<ReturnType<Executor>>;
  try {
    out = ctx.demo ? { status: "done", providerRef: "demo" } : await executor(ctx, node, stepKey(ctx.run), step);
  } catch (error) {
    return providerFailed(ctx, node, spec, stepRunId, step.connection ?? spec.connector, executorFailure(error, spec.delivery, step.sent));
  }
  // EN10: a status-only client's run keeps no values from an outside step (amounts and pay links stay out of run vars)
  const vars = out.vars && !ctx.statusOnly ? { vars: out.vars } : {};
  await finish(ctx, stepRunId, "done", out.providerRef ?? null, out.code && isCode(out.code) ? out.code : null, { node_id: out.end ? null : nextNodeId(ctx.def, node.id), ...vars });
}

// An executor's own database read (an endpoint, a secret, a record) that failed follows EN43 like a step function's: a broken schema or
// function stalls loudly (up: the step stays begun, the lease runs out, nothing is marked); contention and resources retry on the ladder;
// anything else is the database refusing the step, a permanent failure. The code is DB_<SQLSTATE>, so the history and logs show it. An
// executor reads before it sends (send.ts records its status without throwing), so nothing was reached. Carry 2 (Task 21): once an
// at-most-once executor said something left (`sent`, a staff notice's first email), any failure after it, a database error included,
// is reached: unknown, never sent again.
function executorFailure(error: unknown, delivery: Delivery, sent: boolean): unknown {
  if (sent && delivery === "at_most_once") {
    const code = failureCode(error);
    return new ProviderError(isCode(code) ? code : "UNEXPECTED", null, true, null);
  }
  if (!(error instanceof DbError)) return error;
  const state = sqlState(error);
  if (!state) return new ProviderError(failureCode(error), null, false, null);
  const kind = verdict(state);
  if (kind === "stall") throw error;
  return new ProviderError(`DB_${state}`, kind === "permanent" ? 400 : null, false, null);
}

// A provider's failure by class (spec 4.5). Only the code is kept or logged.
async function providerFailed(ctx: StepContext, node: ActionNode, spec: ActionSpec, stepRunId: number, provider: string, error: unknown, channel?: "sms" | "email") {
  const { run } = ctx;
  // only a code engine_finish takes (^[A-Z0-9_]{1,64}$): a provider's own spelling such as twilio-30003 would make the record fail
  const code = error instanceof ProviderError && isCode(error.code) ? error.code : "UNEXPECTED";
  ctx.log.error("engine: a provider call failed", { code, runId: run.id, nodeId: node.id, clientId: run.client_id });
  switch (classify(error, spec.delivery)) {
    case "permanent":
      if (await finish(ctx, stepRunId, "failed", null, code, null)) await fail(ctx, node, spec, code, {}, { noted: true, channel });
      return;
    case "auth": {
      // Task R6c-3 (carry C223): an outreach mailbox's refusal is that mailbox's alone (sendFromMailbox marked it unreadable): never the
      // account's own connections. Nothing went, so the step is freed and the gate holds the email while the mailbox cannot be read.
      if (provider === OUTREACH_PROVIDER) return void (await hold(ctx, iso(ctx.now + HOUR), "OB015", { detail: { code }, release: true }));
      // the connection needs the owner: it shows as invalid (or loses the one permission that failed, carry 8b), and the step waits up to
      // 72 h for a reconnect (engine_connection_restored). The 72 h count from the step's first failure (first_failed_at), so a rate limit or
      // a transient failure on this step before (Task 92 C114: a 429 starts it too) leaves less time to reconnect (review M-3).
      const { error: updateError } = await connectionFailed(ctx.db, provider, code);
      if (updateError) throw new DbError("mark the connection invalid", updateError.code);
      const deadline = (ms(run.first_failed_at) ?? ctx.now) + AUTH_WAIT_MS;
      if (ctx.now < deadline) return void (await hold(ctx, iso(deadline), "CONNECTION_INVALID", { detail: { provider, code } }));
      if (await finish(ctx, stepRunId, "failed", null, "CONNECTION_INVALID", null)) await stop(ctx, "failed", "CONNECTION_INVALID");
      return;
    }
    case "rate_limit": {
      // EN93: being told to slow down climbs the ladder like any retryable failure, so a receiver that always answers 429 ends: past the
      // last rung the step and the run fail with RATE_LIMIT (the dead letter), the provider's code on the step. Each wait is the longer of
      // the Retry-After asked for and the rung, never under 30 s. The step is freed (engine_hold): the call was refused, nothing was done.
      const delay = retryDelayMs(run.attempt, ms(run.first_failed_at), ctx.now, ctx.random);
      // Gmail's daily sending limit (Task 21, carry 17): it waits for the next day in the client's zone, on the same bounded ladder; Resend's
      // daily quota (Free plan) waits for midnight UTC and its monthly quota for the first of the next month (Task 58, carry 11: never a
      // short retry)
      const until = code === "GMAIL_DAILY_LIMIT" ? nextLocalDay(ctx.now, ctx.client.timezone) : code in QUOTA_RESETS ? QUOTA_RESETS[code]!(ctx.now) : null;
      if (delay === null) {
        // fix round 2 (EN460 R4, EN459(3)): a prospecting email past the last rung keeps holding, an hour at least (Gmail's daily limit: the
        // next day), never ending its lead's sequence; R6c-4 ends a lead held too long
        if (provider === OUTREACH_PROVIDER) {
          return void (await hold(ctx, iso(ctx.now + Math.max(HOUR, until === null ? 0 : until - ctx.now)), until === null ? "RATE_LIMIT" : code, { detail: { code }, release: true }));
        }
        if (await finish(ctx, stepRunId, "failed", null, code, null)) await stop(ctx, "failed", "RATE_LIMIT", { code });
        return;
      }
      const wait = Math.max((error as ProviderError).retryAfterMs ?? 0, delay, RATE_LIMIT_FLOOR_MS, until === null ? 0 : until - ctx.now);
      // released: the call was refused, nothing was sent, so the step begins again (engine_hold frees only RATE_LIMIT by itself; a daily or
      // monthly hold left begun would read as interrupted and never be sent)
      await hold(ctx, iso(ctx.now + wait), until === null ? "RATE_LIMIT" : code, { attempt: run.attempt + 1, detail: { code }, release: true });
      return;
    }
    case "transient": {
      // nothing was done, or doing it again is safe: the next rung of the ladder, then the dead letter
      const delay = retryDelayMs(run.attempt, ms(run.first_failed_at), ctx.now, ctx.random);
      if (delay === null) {
        // fix round 2 (EN460 R4): a prospecting email past the last rung holds an hour at a time (nothing was sent: freed)
        if (provider === OUTREACH_PROVIDER) return void (await hold(ctx, iso(ctx.now + HOUR), "TRANSIENT", { detail: { code }, release: true }));
        if (await finish(ctx, stepRunId, "failed", null, code, null)) await stop(ctx, "failed", code);
        return;
      }
      // a send that may have gone is repeated only under its idempotency key, which the provider keeps 24 hours (Resend, task-58-verify.md
      // row 23), counted from the key's first try that may have reached it, less a margin: past that it is unknown and never sent again.
      // That first time stays on the run (wait.key_first_at) whatever holds come next; sendMessage checks it again before every send.
      const unclear = spec.delivery === "idempotent_key" && (!(error instanceof ProviderError) || error.reached);
      if (unclear && ctx.now + delay - (keyFirstAt(ctx) ?? ctx.now) > IDEMPOTENCY_SAFE_MS) {
        await finish(ctx, stepRunId, "unknown", null, code, { node_id: nextNodeId(ctx.def, node.id) });
        return;
      }
      await hold(ctx, iso(ctx.now + delay), "TRANSIENT", { attempt: run.attempt + 1, detail: { code }, release: true, ...(unclear && { keyFirstAt: iso(ctx.now) }) });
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
// `beforeSend` (Task 36's estimate): what must be true by the time the message goes, done once the gate lets it go, before the provider call.
async function sendMessage(ctx: StepContext, node: ActionNode, spec: ActionSpec, channel: "sms" | "email", texts: Texts, fallback: Texts | null, beforeSend?: () => Promise<void>): Promise<void> {
  // Task R6c-3 (spec "Safety rules" 1 and 7): a prospecting run's workflow sends prospecting email only, through the one gate from the lead's
  // outreach mailbox (never the account's own email provider), and never a text
  if (prospecting(ctx.def)) return channel === "email" ? sendOutreach(ctx, node, spec, texts) : outreachHold(ctx, "OUTREACH_EMAIL_ONLY");
  const purpose = node.purpose;
  if (!purpose) return fail(ctx, node, spec, "PURPOSE_MISSING", {}, { channel });
  // a schedule's run (the client) or a deal with no contact: nobody to send it to (engine_begin would refuse it, 23514)
  if (ctx.run.contact_id === null) return fail(ctx, node, spec, "NO_CONTACT", {}, { channel });
  const existing = await stepAt(ctx);
  if (existing) return resumeStep(ctx, node, spec, existing);

  const provider = (channel === "email" ? ctx.client.settings?.email_provider : ctx.client.settings?.sms_provider) ?? null;
  // the connection behind that sender (Gmail is the client's Google connection): an auth failure marks it invalid and holds the step
  // for it, so connecting it again wakes the step (engine_connection_restored(client, 'google'), Task 20)
  const connection = connectionProviders([channel === "email" ? "email_provider" : "sms_provider"], ctx.client.settings)[0]!;
  // the sender handed in (tests), else the one the client's sending settings name (connectors/email.ts: Gmail, Task 21)
  const email = channel === "email" ? (ctx.providers.email ?? emailSenderFor(ctx.db, ctx.client.settings)) : null;
  const sms = channel === "sms" ? (ctx.providers.sms ?? smsSenderFor(ctx.db, ctx.client.settings)) : null; // Twilio (Task 27)
  if (!ctx.demo && (!provider || (channel === "email" ? !email : !sms))) return fail(ctx, node, spec, "CONNECTION_MISSING", {}, { channel });
  // the from-name and reply-to: the step's own, else the workflow's (Task 81). The from-name shows in the inbox, so it passes the copy
  // rules and the content gate with the subject and body (review M1); the address it sends from never changes (EN96).
  const sender = channel === "email" ? senderDetails(ctx.def.settings.sender, node.params as Record<string, unknown>) : {};
  // the drafts the texts use are authored text too, as a person approved and edited them (Task 32: approval never skips the copy rules)
  const drafts = runDrafts(ctx.run).drafts;
  const used = draftNames(Object.values(texts)).flatMap((name) => drafts[name] ?? []);
  const authored = [...Object.values(texts), ...used, ...(sender.fromName === undefined ? [] : [sender.fromName])];
  if (ctx.statusOnly && authored.some((text) => clientCopyProblem(text))) return fail(ctx, node, spec, "CLIENT_COPY_CLAIM", {}, { task: true, channel });
  // Task R5c-3 (D22): a video booking made moments ago waits a little for the Meet link Google is making, so its confirmation carries it
  if (Object.values(texts).some((text) => placeholderKeys(text).includes("appointment.video"))) {
    const booking = await loadAppointment(ctx.db, ctx.run, ctx.now);
    if (booking && (await videoOf(ctx, booking.id)).pending) return void (await hold(ctx, iso(ctx.now + MEET_RETRY_MS), "MEET_LINK_PENDING", { release: true }));
  }
  const rendered = await render(ctx, texts, true);
  if (!rendered.ok) return fail(ctx, node, spec, rendered.code, keyDetail(rendered.key), { channel, task: rendered.code === "DRAFT_NOT_APPROVED" });
  const out = { ...(rendered.values as Texts) };
  // Task C200 fix round 1 (M2, EN422): every line was the sentence of a link it cannot give (a closed change link, no payment link) and
  // was left out: skipped with its reason, never sent empty
  if (!out.body.trim()) {
    line(ctx, "skipped", "NOTHING_LEFT", {});
    return void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id) }));
  }
  const gate = { channel, purpose, firstSms: false, businessName: ctx.client.name };
  for (const text of sender.fromName === undefined ? Object.values(out) : [...Object.values(out), sender.fromName]) {
    const check = contentCheck(text, gate);
    if (!check.ok) return fail(ctx, node, spec, check.code, {}, { task: true, channel });
  }
  if (channel === "sms" && out.body.length > SMS_MAX) return fail(ctx, node, spec, "TEXT_TOO_LONG", {}, { channel });
  // Marketing email (Task 21, CH section 6): the footer line and the one-click unsubscribe pair (RFC 8058) on every one, our own rule; the
  // stored copy reads [unsubscribe link] (EN95). Transactional email carries neither.
  let headers: Record<string, string> | undefined;
  if (channel === "email" && purpose === "marketing") {
    let link: string;
    try {
      link = contactLink(ctx, "u");
    } catch (error) {
      const code = linkFailure(error);
      if (!code) throw error;
      return fail(ctx, node, spec, code, {}, { channel });
    }
    out.body = `${out.body}\n\nUnsubscribe: ${link}`;
    headers = { "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
  }
  // Task F1-1 (funding spec §9, I7): a funding client's email ends with its footer. With no address on its broker profile a marketing email
  // fails into its task (FN001) and any other goes without it, the owners and admins told once it went (fix round 1, EN652 m1)
  let footerMissing = false;
  if (channel === "email" && ctx.client.packKey === FUNDING_PACK) {
    const footed = footedEmail(out.body, ctx.client.footer ?? null, purpose);
    if (!footed.ok) return fail(ctx, node, spec, footed.code, {}, { task: true, channel });
    footerMissing = footed.warn;
    out.body = footed.body;
  }

  // The workflow's sending hours (Task 81, carry 3): a message outside them waits for them before the gate is asked, and the gate then
  // applies quiet hours, closed days, caps and consent as before, so the window only narrows sending. Internal steps never come here.
  if (ctx.def.settings.send_window) {
    const opens = await windowOpensAt(ctx, ctx.def.settings.send_window);
    // EN146 (fix round 2): hours that open at or after a visit still ahead would deliver it late; its email meets the same hours, so the
    // step is skipped
    if (opens !== null && (await visitStartsFirst(ctx, node, Date.parse(opens)))) {
      line(ctx, "skipped", "VISIT_STARTS_FIRST", {});
      return void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id) }));
    }
    if (opens !== null) return void (await hold(ctx, iso(Date.parse(opens)), "SEND_WINDOW"));
  }

  // Task 24 review M3 (EN10): staff without the money power read a status-only client's messages, so its stored copy says [payment link]
  // where the sent text has the link; the text sent is still `out` (never messages.body)
  const payLink = ctx.statusOnly ? rendered.payLink?.trim() : null;
  const stored = (text: string | undefined) => (payLink && text ? text.replaceAll(payLink, "[payment link]") : text);
  // Task 92-8 (EN245 a; fix round 1, M-1): the step's "tag when it goes": engine_begin holds the message when the contact has no room for it
  // (TAGS_FULL) and keeps it on the step row; engine_finish adds it once the outcome is done or unknown (its email fallback too)
  const tag = (node.params as { tag_when_sent?: unknown }).tag_when_sent;
  const send = { channel, purpose, content_class: node.content_class, send_anyway: node.send_anyway ?? false, subject: stored(out.subject), body: stored(out.body), ...(typeof tag === "string" && { tag }) };
  const begun = await begin(ctx, node, spec, provider ?? "demo", send, channel);
  if (!begun) return;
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
      const { error } = await ctx.db.update("messages", { body: stored(body) }).eq("id", begun.message_id!);
      if (error) throw new DbError("record the text as sent", error.code);
    }
  }
  try {
    await beforeSend?.();
  } catch (error) {
    // C164 review m4 (Task C166): the estimate (beforeSend's only user) could not be made ready, before any provider call: nothing went, so
    // the step failed with a code and its on_fail acts (never "cut off before its outcome was known"). A failure to record it goes up.
    const code = error instanceof BeingSent ? "ESTIMATE_BEING_SENT" : "ESTIMATE_NOT_OPENED";
    ctx.log.error("engine: the estimate was not made ready to send", { code: failureCode(error), runId: ctx.run.id, clientId: ctx.run.client_id });
    if (await finish(ctx, begun.step_run_id, "failed", null, code, null)) await fail(ctx, node, spec, code, {}, { noted: true, channel });
    return;
  }
  const to = String(begun.to); // the address the gate checked (carry 11), never the contact read again
  // Resend takes the step's idempotency key (Task 58, carry 8): an unclear outcome is tried again under it, never past the key's life
  // (review C1: a send window, closed day, reconnect or quota hold can come between), so an older key is unknown and is never sent
  const delivery: Delivery = channel === "email" && provider === "resend" ? "idempotent_key" : spec.delivery;
  // a key taken by a provider that no longer sends this client's email (the owner switched senders, fix round 2) protects nothing: the
  // new sender cannot know it, so that try too is unknown
  const keyAt = channel === "email" ? keyFirstAt(ctx) : null;
  const lost = keyAt === null ? null : delivery !== "idempotent_key" ? "SENDER_CHANGED" : ctx.now - keyAt > IDEMPOTENCY_SAFE_MS ? "IDEMPOTENCY_KEY_EXPIRED" : null;
  if (lost) {
    await finish(ctx, begun.step_run_id, "unknown", null, lost, { node_id: nextNodeId(ctx.def, node.id) });
    return;
  }
  let providerId: string;
  try {
    if (ctx.demo) providerId = "demo";
    else if (channel === "email") {
      // one key for every try of this step (the message is made again after a refused try), so a sender that takes one sends it once
      const idempotencyKey = `trifecta-step-${stepKey(ctx.run).replaceAll(":", "-")}`;
      const contact = ctx.run.contact_id === null ? {} : { contactId: ctx.run.contact_id }; // EN477 M7: the run's contact, whom it emails
      providerId = (await email!.send({ clientId: ctx.run.client_id, to, subject: out.subject ?? "", body, ...(headers && { headers }), ...sender, idempotencyKey, ...contact })).providerId;
    }
    else providerId = (await sms!.send({ clientId: ctx.run.client_id, to, body, messageId: begun.message_id! })).providerId;
  } catch (error) {
    // the recipient opted out of texts at the carrier (Twilio's 21610, carry 15): the number is suppressed (Task 28), so the gate blocks it
    // (a failure to record it is logged and the step's outcome is still recorded)
    if (channel === "sms" && error instanceof ProviderError && error.code === "TWILIO_21610") {
      await recordCarrierOptOut(ctx.db, ctx.run.contact_id!, to).catch((failure: unknown) =>
        ctx.log.error("engine: an opt-out was not recorded", { code: failureCode(failure), runId: ctx.run.id, clientId: ctx.run.client_id }),
      );
    }
    // GoHighLevel says do not disturb (Task 70, EN133): the sender turned on the contact's texts switch, so the step is freed (its text
    // failed, nothing was sent) and the gate, asked again at once, blocks it as DND: the email fallback, else the run goes on. A second
    // GHL_DND in a row (the switch did not hold) fails the step instead, so it never loops.
    if (channel === "sms" && error instanceof ProviderError && error.code === "GHL_DND" && ctx.run.error_code !== "GHL_DND") {
      return void (await hold(ctx, iso(ctx.now), "GHL_DND", { release: true }));
    }
    return providerFailed(ctx, node, { ...spec, delivery }, begun.step_run_id, connection, error, channel);
  }
  if (footerMissing) await tellFooterMissing(ctx.db, ctx.run.client_id, ctx.now, ctx.log); // it went without the footer
  await finish(ctx, begun.step_run_id, "done", providerId, null, { node_id: nextNodeId(ctx.def, node.id) });
}

// ---------------------------------------------------------------- prospecting email (Task R6c-3)

// Whether the run's workflow writes prospecting email (lead engine spec "Safety rules" 1: its email is prospecting email, only through the
// gate): its own definition, the version this run is on, has an ai_draft step in outreach mode. Fix round 1 (EN457 M8): read from the
// definition, never a run row, so a run moved off its workflow, or a copy of the workflow with no run behind it, still never reaches the
// account's own email provider; a send whose lead cannot be found is refused (held).
export const prospecting = (def: Pick<WorkflowDefinition, "nodes">): boolean =>
  walkNodes(def).some(({ node }) => node.type === "action" && node.kind === "ai_draft" && typeof node.params === "object" && node.params !== null
    && (node.params as Record<string, unknown>).mode === "outreach");

// The blocks that are the person's own stop (spec "Stops and blocks": blocks first and forever): the sequence ends, no later step is written.
const OUTREACH_STOPS = new Set(["DND", "OPTED_OUT", "EMAIL_BOUNCED", "OUTREACH_BLOCKED"]);
// Fix round 1 (EN457 I1): in a prospecting run no refusal follows the step's on_fail on to the follow-ups. Any refusal but the person's own
// stop holds the step and tries again (an hour, or the gate's own time): Stop all, a counsel hold, the mode, a missing, broken or paused
// mailbox, no postal address, the caps, closed days, the window, the sending name, the sender, the footer. R6c-4 ends a lead held too long.
const outreachHold = async (ctx: StepContext, code: string, until = ctx.now + HOUR, detail: Detail = {}): Promise<void> => void (await hold(ctx, iso(until), code, { detail }));

// A prospecting email (spec "The one gate"; Screen decision 3): the lead's approved text exactly, from its mailbox, with the footer and a
// token of its own (src/lib/outreach/send.ts), begun through message_begin under the run's lease (engine_begin), so the gate decides it:
// automatic at the window, or, by hand, once a person pressed Send (outbound_send_now wakes the run held WAITING_FOR_SEND). Sent with
// sendFromMailbox (the mailbox's own token, the unsubscribe headers). A mailbox's failure is that mailbox's (carry C223).
async function sendOutreach(ctx: StepContext, node: ActionNode, spec: ActionSpec, texts: Texts) {
  if (ctx.run.contact_id === null) return outreachHold(ctx, "NO_CONTACT");
  // fix round 2 (EN460 R1): a step recorded failed whose run was not stopped (the lease ran out during the send, or the process died between
  // the two writes) ends the run now; never its on_fail (a task, then the follow-ups)
  const resume = async (row: StepRow) => row.status === "failed"
    ? void (await stop(ctx, row.error_code === "GMAIL_BAD_RECIPIENT" ? "exited" : "failed", row.error_code ?? "FAILED"))
    : resumeStep(ctx, node, spec, row);
  const existing = await stepAt(ctx);
  if (existing) return resume(existing);
  const rendered = await render(ctx, texts, true);
  if (!rendered.ok) return outreachHold(ctx, rendered.code, ctx.now + HOUR, keyDetail(rendered.key));
  const out = rendered.values as Texts;
  const leadId = await leadOfRun(ctx.db, ctx.run.workflow_id, ctx.run.contact_id);
  if (leadId === null) return outreachHold(ctx, "OUTREACH_NO_LEAD");
  let prepared: Awaited<ReturnType<typeof prepareOutreachSend>>;
  try {
    prepared = await prepareOutreachSend(ctx.db, { leadId, subject: out.subject ?? "", body: out.body, now: new Date(ctx.now) });
  } catch (failure) {
    if (failure instanceof OutreachSendError || failure instanceof CompanyFactError) return outreachHold(ctx, failure.code);
    throw failure;
  }
  const begun = await begin(ctx, node, spec, OUTREACH_PROVIDER, prepared.send, "email", (code) => outreachHold(ctx, code));
  if (!begun) return;
  if ("existing" in begun) return resume((await stepAt(ctx))!);
  if (!("go" in begun)) return; // stale lease or the visit limit
  if (!begun.go) {
    const reason = begun.reason ?? "GATE_ERROR";
    if (begun.decision === "block" && OUTREACH_STOPS.has(reason)) {
      line(ctx, "blocked", reason, { channel: "email", then: "none" });
      return void (await stop(ctx, "exited", reason));
    }
    // every other answer holds: a hold to its own time, a block (or a gate error) an hour (15 minutes) at a time (EN457 I1)
    const until = begun.decision === "hold" && begun.until ? Date.parse(begun.until) : ctx.now + (reason === "GATE_ERROR" ? GATE_ERROR_HOLD_MS : HOUR);
    return outreachHold(ctx, reason, until, begun.detail ?? {});
  }
  let providerId: string;
  try {
    providerId = ctx.demo
      ? "demo"
      : (await sendFromMailbox(ctx.db, prepared.mailboxId, { to: String(begun.to), subject: prepared.send.subject, body: prepared.send.body, unsubscribeUrl: prepared.unsubscribeUrl })).providerId;
  } catch (error) {
    const code = error instanceof ProviderError ? error.code : null;
    // the mailbox was paused, or its name holds a restricted word (sendFromMailbox paused it): nothing went; held while it is paused
    if (code === "MAILBOX_PAUSED" || code === MAILBOX_NAME_RESTRICTED) return void (await hold(ctx, iso(ctx.now + HOUR), "OB011", { detail: { code }, release: true }));
    // Gmail refused the address for good: as a bounce, the person's sequence ends (EN457 I1: a stop, not a follow-up)
    if (code === "GMAIL_BAD_RECIPIENT") {
      if (await finish(ctx, begun.step_run_id, "failed", null, code, null)) await stop(ctx, "exited", code);
      return;
    }
    // Google stopped the mailbox's token, or the mailbox cannot be read (sendFromMailbox marked it): the auth branch, for this mailbox only
    const failure = code === "GOOGLE_AUTH_REVOKED" ? new ProviderError(code, 401, false, null)
      : error instanceof DbError ? new ProviderError(failureCode(error), null, false, null) // a read before anything was sent
      : error;
    // a refusal nothing will change by itself (a message Gmail would not take, a workspace policy): nothing went; held and tried again (EN457 I1)
    if (classify(failure, spec.delivery) === "permanent") return void (await hold(ctx, iso(ctx.now + HOUR), failureCode(failure), { detail: { code: failureCode(failure) }, release: true }));
    return providerFailed(ctx, node, spec, begun.step_run_id, OUTREACH_PROVIDER, failure, "email");
  }
  await finish(ctx, begun.step_run_id, "done", providerId, null, { node_id: nextNodeId(ctx.def, node.id) });
}

// EN146: a message about a visit (appointment class, or a run for the visit) that would wait until `until`, at or after the start of the
// visit, while the visit is still ahead (fix round 2, N1: a text after the visit, "Thanks for your visit", waits as any text does)
async function visitStartsFirst(ctx: StepContext, node: ActionNode, until: number): Promise<boolean> {
  if (node.content_class !== "appointment" && ctx.run.subject_type !== "appointment") return false;
  const visit = await loadAppointment(ctx.db, ctx.run, ctx.now);
  if (!visit) return false;
  const start = Date.parse(visit.starts_at);
  return start > ctx.now && until >= start;
}

// The gate said no (nothing was written): a hold waits for its time; a block takes the step's email fallback, goes on for someone who
// opted out, or follows on_fail (a task by default). A second GATE_ERROR in a row blocks (fail closed, spec 5).
async function gateDecision(ctx: StepContext, node: ActionNode, spec: ActionSpec, channel: "sms" | "email", decision: GateDecision, fallback: Texts | null) {
  const reason = decision.reason ?? "GATE_ERROR";
  // EN146: a text about a visit is never held to the visit's start or later (quiet hours end at 9:00 at the earliest, so an early visit's
  // texts would arrive after it began): its email goes now, through its own gate (email has no quiet hours), else the step is skipped
  if (decision.decision === "hold" && reason !== "GATE_ERROR" && channel === "sms" && decision.until) {
    if (await visitStartsFirst(ctx, node, Date.parse(decision.until))) {
      if (fallback) {
        line(ctx, "blocked", "VISIT_STARTS_FIRST", { channel, then: "email" });
        return sendMessage(ctx, node, spec, "email", fallback, null);
      }
      line(ctx, "skipped", "VISIT_STARTS_FIRST", {});
      return void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id) }));
    }
  }
  if (decision.decision === "hold" && !(reason === "GATE_ERROR" && ctx.run.error_code === "GATE_ERROR")) {
    const waiting = await hold(ctx, decision.until ?? iso(ctx.now + GATE_ERROR_HOLD_MS), reason);
    if (waiting && reason === "ZONE_NEEDED") await zoneTask(ctx);
    if (waiting && reason === "TAGS_FULL") await tagsTask(ctx);
    return;
  }
  // the line says what follows, so the run log reads "Blocked: no SMS consent → task created" (Task 14)
  const toEmail = decision.fallback === "email" && channel === "sms" && fallback !== null;
  const goesOn = reason === "OPTED_OUT" || reason === "DND" || decision.fallback === "none"; // DND: Task 28b, as an opt-out
  line(ctx, "blocked", reason, { channel, then: toEmail ? "email" : goesOn ? "none" : (node.on_fail ?? { mode: spec.defaultOnFail }).mode });
  if (toEmail) return sendMessage(ctx, node, spec, "email", fallback, null);
  if (goesOn) return void (await apply(ctx, NONE, { node_id: nextNodeId(ctx.def, node.id) }));
  return fail(ctx, node, spec, reason, {}, { noted: true, channel });
}

// Task 92-8 fix round 1 (review I-1): one task per contact, however often its messages wait for room for their "tag when it goes".
async function tagsTask(ctx: StepContext) {
  const contactId = ctx.run.contact_id;
  if (contactId === null) return;
  const { data, error } = await ctx.db.select("contacts", "first_name, last_name").eq("id", contactId).maybeSingle();
  if (error) throw new DbError("read the contact", error.code);
  const row = data as { first_name: string | null; last_name: string | null } | null;
  const name = [row?.first_name?.trim(), row?.last_name?.trim()].filter(Boolean).join(" ") || "This contact";
  // masked and cut: tasks refuse a sensitive number (CR020), and a title is at most 200 characters
  const title = stripSensitive(`${name} has 50 tags, the most a contact can hold. Remove one so this message can go.`).text.slice(0, 200);
  const { error: taskError } = await ctx.db.upsert("tasks", { contact_id: contactId, title, due_at: iso(ctx.now), engine_key: `tags_full:${contactId}` }, { onConflict: "client_id,engine_key", ignoreDuplicates: true });
  if (taskError) throw new DbError("make the tags task", taskError.code);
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
  if (error) throw new DbError("make the time zone task", error.code);
}
