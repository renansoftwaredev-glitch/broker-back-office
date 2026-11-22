// runStep against a stub database: the paths the integration tests cannot reach without switching a guard off (a gate error twice,
// a deadlock, the ladder's end), and the order of the calls a step makes.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));

import { ACTIONS } from "@/lib/automation/catalog";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { duration, reasonText } from "@/lib/automation/describe";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { EXECUTORS } from "@/lib/automation/executors";
import { defineAction } from "@/lib/automation/registry";
import { splitPath, splitSeed } from "@/lib/automation/split";
import { failRun, runStep, type StepContext } from "@/lib/automation/step";
import type { Tables } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { isoToWallClock } from "@/lib/time";

const NOW = Date.parse("2026-10-12T15:00:00.000Z");
const LEASE = "2026-10-12T15:02:00.000000+00:00";
const iso = (ms: number) => new Date(ms).toISOString();

type Answer = { data?: unknown; error?: { code: string } };
type StepRow = { id: number; status: string; error_code: string | null; visit_no?: number };

// A ScopedDb that answers each step function from `answers` (else a success; `n` counts that function's calls from 1), and records the
// calls and the history lines written. `stepRow` is the step run at its visit (else at any visit); `historyError` fails history writes;
// `records` answers a read of that table (Task 73: the contact and the deal a branch reads), with the filters it was read by.
function stub(
  answers: Record<string, (args: Record<string, unknown>, n: number) => Answer> = {},
  stepRow: StepRow | null = null,
  historyError: { code: string } | null = null,
  records: Record<string, (filters: Record<string, unknown>) => Answer> = {},
) {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const lines: { kind: string; reason_code: string | null; detail: unknown }[] = [];
  const success: Record<string, unknown> = {
    engine_apply: { applied: true, repeat: false },
    engine_hold: true,
    engine_stop: true,
    engine_finish: true,
    engine_closed_until: null,
    engine_begin: { go: true, step_run_id: 7, message_id: null, first_sms: false, to: "ana@example.test" },
  };
  const rows = (table: string) => {
    const filters: Record<string, unknown> = {};
    const data = () => {
      if (table === "contacts") return { first_name: "Ana" };
      if (table === "opportunities") return null;
      if (table === "webhook_endpoints") return { id: 5, direction: "out", url: "https://hooks.example.test/in", enabled: true, field_list: ["contact.first_name"] };
      if (table !== "step_runs" || !stepRow) return null;
      return stepRow.visit_no === undefined || filters.visit_no === stepRow.visit_no ? stepRow : null;
    };
    const chain = {
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      gte: (column: string, value: unknown) => {
        filters[`${column}>=`] = value;
        return chain;
      },
      in: (column: string, value: unknown) => {
        filters[column] = value;
        return chain;
      },
      // a list read awaited as it is (Task 76: a calculation's field definitions)
      then: (resolve: (result: { data: unknown; error: unknown }) => unknown) => {
        const answer = records[table]?.(filters);
        return Promise.resolve(resolve({ data: answer?.data ?? null, error: answer?.error ?? null }));
      },
      maybeSingle: async () => {
        const answer = records[table]?.(filters);
        return answer ? { data: answer.data ?? null, error: answer.error ?? null } : { data: data(), error: null };
      },
      single: async () => ({ data: data(), error: null }),
    };
    return chain;
  };
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      const answer = answers[name]?.(args, rpcs.filter((r) => r.name === name).length);
      if (answer?.error) return { data: null, error: answer.error };
      return { data: answer && "data" in answer ? answer.data : success[name], error: null };
    },
    select: (table: string) => rows(table),
    insert: async (table: string, inserted: unknown) => {
      if (table !== "enrollment_events") return { error: null };
      if (historyError) return { error: historyError };
      lines.push(...([inserted].flat() as (typeof lines)[number][]));
      return { error: null };
    },
    update: () => {
      const chain = { eq: () => chain, neq: () => chain, then: (resolve: (result: { error: null }) => unknown) => Promise.resolve(resolve({ error: null })) };
      return chain;
    },
    upsert: async () => ({ error: null }),
  };
  const call = (name: string) => rpcs.find((r) => r.name === name)?.args;
  return { db: db as unknown as ScopedDb, rpcs, lines, call, names: () => rpcs.map((r) => r.name) };
}

const settings = { email_provider: "gmail", sms_provider: "twilio" } as Tables<"messaging_settings">;
const email = { send: vi.fn(async () => ({ providerId: "p-1" })) };
const sms = { send: vi.fn(async () => ({ providerId: "p-2" })) };

function context(db: ScopedDb, nodes: WorkflowNode[], run: Partial<Tables<"enrollments">> = {}, extra: Partial<WorkflowDefinition> = {}): StepContext {
  const def: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes,
    ...extra,
  };
  return {
    db,
    def,
    now: NOW,
    random: () => 0,
    demo: false,
    statusOnly: false,
    providers: { email, sms },
    post: async () => ({ status: 200 }),
    log: { error: vi.fn() },
    version: 1,
    client: { name: "Northside", timezone: "America/Chicago", bookingUrl: null, reviewUrl: null, packKey: null, location: null, settings },
    run: {
      id: 11,
      client_id: 3,
      workflow_id: 5,
      version_id: 9,
      contact_id: 21,
      subject_type: "contact",
      subject_id: 21,
      status: "active",
      node_id: nodes[0]!.id,
      visit_no: 4,
      attempt: 0,
      first_failed_at: null,
      error_code: null,
      locked_until: LEASE,
      next_run_at: iso(NOW),
      wait: {},
      vars: {},
      goto_counts: {},
      test: false,
      reentry_pending: false,
      reentry_vars: null,
      reentry_trigger_id: null,
      pause_pending: null,
      expired_leases: 0,
      caused_by_event_id: null,
      from_call: false,
      trigger_id: "t_created1",
      started_by: null,
      job_id: null,
      started_at: iso(NOW),
      ended_at: null,
      created_at: iso(NOW),
      updated_at: iso(NOW),
      ...run,
    },
  };
}

const mail = (id: string, body = "Thanks, {{contact.first_name}}."): WorkflowNode => ({ id, type: "action", kind: "send_email", params: { subject: "Hi", body }, purpose: "transactional" });
const tag = (id: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: "lead" } });
const after: WorkflowNode = { id: "n_after001", type: "action", kind: "add_tag", params: { tag: "after" } };

// An outside step with an idempotency key (a payment-like call), whose executor does what `call.next` says.
const call = { keys: [] as string[], next: (): Promise<{ status: "done" }> => Promise.resolve({ status: "done" }) };
const outside = (id: string, extra: Partial<Extract<WorkflowNode, { type: "action" }>> = {}): WorkflowNode => ({ id, type: "action", kind: "test_call", params: {}, ...extra });
beforeAll(() => {
  ACTIONS.push(
    defineAction({
      kind: "test_call",
      connector: "webhooks",
      group: "Hand-off",
      label: "Call a test service",
      params: z.strictObject({}),
      delivery: "idempotent_key",
      defaultOnFail: "stop",
      fields: [],
      describe: () => "Call a test service",
    }),
  );
  EXECUTORS.test_call = async (_ctx, _node, key) => {
    call.keys.push(key);
    return call.next();
  };
});
afterAll(() => {
  ACTIONS.splice(ACTIONS.findIndex((a) => a.kind === "test_call"), 1);
  delete EXECUTORS.test_call;
});

describe("the send gate", () => {
  const holdGateError = { engine_begin: () => ({ data: { go: false, decision: "hold", reason: "GATE_ERROR", until: "2026-10-12 15:15:00+00", first_sms: false } }) };

  test("a first gate error holds the step 15 minutes", async () => {
    const db = stub(holdGateError);
    await runStep(context(db.db, [mail("n_mail0001"), after]));
    expect(db.names()).toEqual(["engine_begin", "engine_hold"]);
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "GATE_ERROR", p_until: "2026-10-12 15:15:00+00", p_attempt: 0, p_release: false });
    expect(db.lines).toEqual([]);
  });

  test("a second gate error in a row blocks: a blocked line, then the default task", async () => {
    const db = stub(holdGateError);
    await runStep(context(db.db, [mail("n_mail0001"), after], { error_code: "GATE_ERROR" }));
    expect(db.names()).toEqual(["engine_begin", "engine_apply"]);
    expect(db.call("engine_apply")).toMatchObject({
      p_effect: { kind: "task_create", title: "Email not sent: the sending rules could not be checked. Contact them another way.", due_at: iso(NOW) },
      p_next: { node_id: "n_after001" },
    });
    expect(db.lines.map((l) => [l.kind, l.reason_code])).toEqual([["blocked", "GATE_ERROR"]]);
  });

  test("a run with no contact fails the send with a task, and never begins it", async () => {
    const db = stub();
    await runStep(context(db.db, [mail("n_mail0001"), after], { contact_id: null, subject_type: "client", subject_id: 3 }));
    expect(db.names()).toEqual(["engine_apply"]);
    expect(db.call("engine_apply")).toMatchObject({ p_effect: { title: "Email not sent: the run has no contact to send it to. Contact them another way." } });
    expect(db.lines.map((l) => [l.kind, l.reason_code])).toEqual([["step_failed", "NO_CONTACT"]]);
  });

  test("a stray piece of broken braces never reaches the history or the task (M5)", async () => {
    const db = stub();
    await runStep(context(db.db, [mail("n_mail0001", "Open {{https://app.example/d/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG now"), after]));
    expect(db.lines).toEqual([expect.objectContaining({ kind: "step_failed", reason_code: "UNKNOWN_PLACEHOLDER", detail: {} })]);
    expect(db.call("engine_apply")).toMatchObject({ p_effect: { title: "Email not sent: the message names a value that does not exist. Contact them another way." } });
    expect(JSON.stringify(db.rpcs)).not.toContain("/d/");
  });
});

describe("database answers (EN43)", () => {
  const deadlock = { engine_apply: () => ({ error: { code: "40P01" } }) };

  test("a deadlock waits on the ladder with the attempt counted", async () => {
    const db = stub(deadlock);
    await runStep(context(db.db, [tag("n_tag00001")]));
    expect(db.names()).toEqual(["engine_apply", "engine_hold"]);
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_attempt: 1, p_until: iso(NOW + 1_000), p_detail: { code: "40P01" } });
  });

  test("past the ladder's last rung the run fails with the code (the dead letter)", async () => {
    const db = stub(deadlock);
    await runStep(context(db.db, [tag("n_tag00001")], { attempt: 6, first_failed_at: iso(NOW - 3_600_000) }));
    expect(db.names()).toEqual(["engine_apply", "engine_stop"]);
    expect(db.call("engine_stop")).toMatchObject({ p_status: "failed", p_reason: "40P01" });
  });

  test.each(["53300", "57014", "58030", "55P03"])("%s passes on the ladder too", async (code) => {
    const db = stub({ engine_apply: () => ({ error: { code } }) });
    await runStep(context(db.db, [tag("n_tag00001")]));
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT" });
  });

  test.each(["42883", "XX000", "0A000"])("%s stalls loudly: the error goes up and nothing is marked", async (code) => {
    const db = stub({ engine_apply: () => ({ error: { code } }) });
    await expect(runStep(context(db.db, [tag("n_tag00001")]))).rejects.toMatchObject({ name: "DbError", code });
    expect(db.names()).toEqual(["engine_apply"]);
  });

  test("a refusal fails the step with its code, through on_fail", async () => {
    const db = stub({ engine_apply: () => ({ error: { code: "23514" } }) });
    await runStep(context(db.db, [tag("n_tag00001")]));
    expect(db.call("engine_stop")).toMatchObject({ p_status: "failed", p_reason: "23514" });
  });

  test("engine_begin's errors follow the same rule", async () => {
    const pass = stub({ engine_begin: () => ({ error: { code: "57014" } }) });
    await runStep(context(pass.db, [outside("n_call0001")]));
    expect(pass.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_attempt: 1 });
    const refused = stub({ engine_begin: () => ({ error: { code: "23514" } }) });
    await runStep(context(refused.db, [mail("n_mail0001"), after]));
    expect(refused.call("engine_apply")).toMatchObject({ p_effect: { title: "Email not sent: the record does not allow this change. Contact them another way." } });
    const broken = stub({ engine_begin: () => ({ error: { code: "XX000" } }) });
    await expect(runStep(context(broken.db, [outside("n_call0001")]))).rejects.toMatchObject({ code: "XX000" });
  });
});

describe("provider failures and lost outcomes", () => {
  // EN93 (final review B): a 429 climbs the retry ladder like any retryable failure, so a receiver that always answers 429 ends.
  test("a rate limit takes the next rung of the ladder and waits at least 30 seconds, even for Retry-After 0", async () => {
    call.next = () => Promise.reject(new ProviderError("TEST_HTTP_429", 429, true, 0));
    const db = stub();
    await runStep(context(db.db, [outside("n_call0001")], { attempt: 2, first_failed_at: iso(NOW - 60_000) }));
    // released: the call was refused (engine_hold frees a RATE_LIMIT hold by itself too; a daily or monthly limit's hold only by this, Task 58)
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "RATE_LIMIT", p_attempt: 3, p_until: iso(NOW + 30_000), p_release: true });
  });

  test("a rate limit waits for the longer of its Retry-After and the rung", async () => {
    call.next = () => Promise.reject(new ProviderError("TEST_HTTP_429", 429, true, 120_000));
    const asked = stub();
    await runStep(context(asked.db, [outside("n_call0001")]));
    expect(asked.call("engine_hold")).toMatchObject({ p_reason: "RATE_LIMIT", p_attempt: 1, p_until: iso(NOW + 120_000) });

    // the fourth rung (2 h, full jitter) is longer than the 5 s asked for
    call.next = () => Promise.reject(new ProviderError("TEST_HTTP_429", 429, true, 5_000));
    const rung = stub();
    await runStep({ ...context(rung.db, [outside("n_call0001")], { attempt: 3 }), random: () => 0.5 });
    expect(rung.call("engine_hold")).toMatchObject({ p_reason: "RATE_LIMIT", p_attempt: 4, p_until: iso(NOW + 3_600_000) });
  });

  test("past the ladder's last rung a rate limit fails the step and the run (the dead letter), in words", async () => {
    call.next = () => Promise.reject(new ProviderError("TEST_HTTP_429", 429, true, 60_000));
    const db = stub();
    await runStep(context(db.db, [outside("n_call0001"), after], { attempt: 6 }));
    expect(db.names()).toEqual(["engine_begin", "engine_finish", "engine_stop"]);
    expect(db.call("engine_finish")).toMatchObject({ p_step_run_id: 7, p_status: "failed", p_error_code: "TEST_HTTP_429", p_next: null });
    expect(db.call("engine_stop")).toMatchObject({ p_status: "failed", p_reason: "RATE_LIMIT", p_detail: { code: "TEST_HTTP_429" } });
    expect(reasonText("RATE_LIMIT")).toBe("the provider asked to slow down");
  });

  test("a permanent 4xx records the failure, then takes on_fail", async () => {
    call.next = () => Promise.reject(new ProviderError("TEST_HTTP_404", 404, true, null));
    const db = stub();
    await runStep(context(db.db, [outside("n_call0001", { on_fail: { mode: "task" } }), after]));
    expect(db.names()).toEqual(["engine_begin", "engine_finish", "engine_apply"]);
    expect(db.call("engine_finish")).toMatchObject({ p_step_run_id: 7, p_status: "failed", p_error_code: "TEST_HTTP_404", p_next: null });
    expect(db.call("engine_apply")).toMatchObject({ p_effect: { kind: "task_create", title: 'Step "Call a test service" did not run: it could not be done.' }, p_next: { node_id: "n_after001" } });
  });

  test("an idempotent step begun before a crash runs again with the same key and its own step run", async () => {
    call.keys = [];
    call.next = () => Promise.resolve({ status: "done" });
    const db = stub({}, { id: 77, status: "started", error_code: null });
    await runStep(context(db.db, [outside("n_call0001")]));
    expect(call.keys).toEqual(["11:n_call0001:4"]);
    expect(db.names()).toEqual(["engine_finish"]);
    expect(db.call("engine_finish")).toMatchObject({ p_step_run_id: 77, p_status: "done" });
  });

  test("a reply settles a send begun before a crash as unknown, then stops the run (M8)", async () => {
    const db = stub({}, { id: 77, status: "started", error_code: null });
    await runStep(context(db.db, [mail("n_mail0001"), after], { wait: { stop: "REPLIED" } }));
    expect(db.names()).toEqual(["engine_finish", "engine_stop"]);
    expect(db.call("engine_finish")).toMatchObject({ p_step_run_id: 77, p_status: "unknown", p_error_code: "INTERRUPTED", p_next: null });
    expect(db.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "REPLIED" });
  });
});

describe("an executor's own database reads follow EN43 (Task 12 fix round 1)", () => {
  const hook = (extra: Partial<Extract<WorkflowNode, { type: "action" }>> = {}): WorkflowNode => ({
    id: "n_hook0001",
    type: "action",
    kind: "webhook.send",
    params: { endpoint_id: 5, fields: ["contact.first_name"] },
    ...extra,
  });
  const secretFails = (code: string) => ({ connection_secret_read: () => ({ error: { code } }) });

  test("the webhook's secret read meeting contention retries on the ladder, with its SQLSTATE as the code", async () => {
    const db = stub(secretFails("40001"));
    await runStep(context(db.db, [hook(), after]));
    expect(db.names()).toEqual(["engine_begin", "connection_secret_read", "engine_hold"]);
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_attempt: 1, p_detail: { code: "DB_40001" }, p_release: true });
  });

  test("a refusal fails the step with its SQLSTATE and takes on_fail", async () => {
    const db = stub(secretFails("22023"));
    await runStep(context(db.db, [hook({ on_fail: { mode: "continue" } }), after]));
    expect(db.names()).toEqual(["engine_begin", "connection_secret_read", "engine_finish", "engine_apply"]);
    expect(db.call("engine_finish")).toMatchObject({ p_step_run_id: 7, p_status: "failed", p_error_code: "DB_22023", p_next: null });
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
  });

  test("a broken schema or function stalls loudly: nothing is recorded and the step stays begun", async () => {
    const db = stub(secretFails("XX000"));
    await expect(runStep(context(db.db, [hook(), after]))).rejects.toMatchObject({ code: "XX000" });
    expect(db.names()).toEqual(["engine_begin", "connection_secret_read"]);
  });

  test("any executor's DbError is sorted the same way", async () => {
    call.next = () => Promise.reject(new DbError("read the record", "57014"));
    const db = stub();
    await runStep(context(db.db, [outside("n_call0001")]));
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_attempt: 1, p_detail: { code: "DB_57014" } });
    call.next = () => Promise.reject(new DbError("read the record", "42883"));
    await expect(runStep(context(stub().db, [outside("n_call0001")]))).rejects.toBeInstanceOf(DbError);
    call.next = () => Promise.resolve({ status: "done" });
  });
});

describe("history lines and waits", () => {
  const goal = { goals: [{ on: "link.clicked", then: { exit: true as const } }] };

  test("a goal's line is written only once its stop holds the lease (M3)", async () => {
    const lost = stub({ engine_stop: () => ({ data: false }) });
    await runStep(context(lost.db, [tag("n_tag00001")], { wait: { fired: "link.clicked", event_id: 5 } }, goal));
    expect(lost.lines).toEqual([]);
    const kept = stub();
    await runStep(context(kept.db, [tag("n_tag00001")], { wait: { fired: "link.clicked", event_id: 5 } }, goal));
    expect(kept.lines).toEqual([expect.objectContaining({ kind: "goal", detail: { event_id: 5 }, node_id: "n_tag00001" })]);
  });

  // Task 92 C21 (T32 review M4): a goal that fires while the run is in a timed-out approval's steps ends it, as a go_to step there does
  test("a goal's go_to never takes a run out of a timed-out approval's steps", async () => {
    const approval: WorkflowNode = { id: "n_appr0001", type: "approval", approver: { role: "owner_or_admin" }, reviews: [], timeout_hours: 24, on_timeout: [tag("n_tag00002")] };
    const nodes = [tag("n_tag00001"), tag("n_tag00003"), approval];
    const back = { goals: [{ on: "link.clicked", then: { go_to: "n_tag00001" } }] };
    const inside = stub();
    await runStep(context(inside.db, nodes, { node_id: "n_tag00002", wait: { fired: "link.clicked", event_id: 5 } }, back));
    expect(inside.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "APPROVAL_TIMEOUT" });
    expect(inside.names()).not.toContain("engine_apply");
    const main = stub();
    await runStep(context(main.db, nodes, { node_id: "n_tag00003", wait: { fired: "link.clicked", event_id: 5 } }, back));
    expect(main.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_tag00001" } });
  });

  test("a branch line is dropped when the lease is gone", async () => {
    const db = stub({ engine_apply: () => ({ data: { applied: false, reason: "STALE" } }) });
    const branch: WorkflowNode = { id: "n_if000001", type: "if_else", branches: [{ label: "VIP", when: { any: [{ all: [] }] }, nodes: [tag("n_tag00001")] }], else: [] };
    await runStep(context(db.db, [branch]));
    expect(db.lines).toEqual([]);
  });

  const waiting = (until: number, nextRunAt: number) => ({ wait: { node: "n_wait0001", until: iso(until) }, next_run_at: iso(nextRunAt) });
  const pause: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 };

  test("a wait claimed at its time moves on even when the app's clock is behind (M7)", async () => {
    const db = stub();
    await runStep({ ...context(db.db, [pause, after], waiting(NOW, NOW)), now: NOW - 2 * 3_600_000 });
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
  });

  test("a wait claimed before its time (a retry) waits on", async () => {
    const db = stub();
    await runStep({ ...context(db.db, [pause, after], waiting(NOW + 600_000, NOW)), now: NOW + 3_600_000 });
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_wait0001", next_run_at: iso(NOW + 600_000) } });
  });
});

// Task 22 (EF18): a time around the run's appointment, worked out again when the appointment moves.
// Task 24 (EF18, carry 4): the due day at 9:00 AM in the client's zone (Chicago here: 14:00 UTC in October), plus the offset. The invoice is
// read again by id at its time: paid or closed meanwhile ends the run, a due date moved later waits for its new time, max_days bounds it.
describe("a time around the invoice's due date", () => {
  const dueWait = (offset = -1440, maxDays = 30): WorkflowNode => ({ id: "n_wait0001", type: "wait", wait: { kind: "record", field: "invoice.due_on", offset_minutes: offset }, max_days: maxDays });
  const invoice = (dueOn: string | null, status = "open") => ({
    invoices: (filters: Record<string, unknown>) => ({
      data:
        filters.id !== 31
          ? null
          : { id: 31, contact_id: 4, opportunity_id: null, provider: "manual", provider_invoice_id: null, kind: "invoice", status, total_cents: 50000, amount_paid_cents: 0, due_on: dueOn, hosted_url: null },
    }),
  });
  const forInvoice = { subject_type: "invoice", subject_id: 31 } as const;
  const DAY_BEFORE = "2026-10-14T14:00:00.000Z"; // due 2026-10-15, a day before at 9:00 AM Chicago
  const armed = (until: string) => ({ ...forInvoice, next_run_at: until, wait: { node: "n_wait0001", until, invoice: 31 } });

  test("it waits for the due day's 9:00 AM plus the offset, keeping the invoice", async () => {
    const db = stub({}, null, null, invoice("2026-10-15"));
    await runStep(context(db.db, [dueWait(), after], forInvoice));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_wait0001", next_run_at: DAY_BEFORE, wait: { node: "n_wait0001", until: DAY_BEFORE, invoice: 31 } } });
    expect(db.lines).toEqual([expect.objectContaining({ kind: "waiting", detail: { until: DAY_BEFORE } })]);
  });

  // C238: the offset's days are days on the client's clock, not 24-hour blocks, so "3 days before" is 9:00 local three calendar days before
  // the due day whatever daylight-saving change lies between (Chicago falls back on 2026-11-01 and springs forward on 2027-03-14; Phoenix
  // has no change).
  test("the days before or after the due day count on the client's clock, across a daylight-saving change", async () => {
    for (const [zone, dueOn, offset, now, until] of [
      ["America/Chicago", "2026-11-03", -4320, NOW, "2026-10-31T14:00:00.000Z"], // 9:00 CDT, before the clocks go back
      ["America/Chicago", "2026-10-30", 4320, NOW, "2026-11-02T15:00:00.000Z"], // 9:00 CST, after it
      ["America/Chicago", "2026-11-03", -4380, NOW, "2026-10-31T14:00:00.000Z"], // EN477 M4: 73 hours (the screen says hours) is 73 real hours
      ["America/Chicago", "2027-03-16", -4320, Date.parse("2027-03-01T15:00:00.000Z"), "2027-03-13T15:00:00.000Z"], // 9:00 CST, before they go forward
      ["America/Phoenix", "2026-11-03", -4320, NOW, "2026-10-31T16:00:00.000Z"], // 9:00 MST, no change
    ] as const) {
      const db = stub({}, null, null, invoice(dueOn));
      const ctx = context(db.db, [dueWait(offset), after], forInvoice);
      await runStep({ ...ctx, now, client: { ...ctx.client, timezone: zone } });
      expect.soft(db.call("engine_apply"), `${zone} ${dueOn} ${offset}`).toMatchObject({ p_next: { node_id: "n_wait0001", next_run_at: until, wait: { until } } });
    }
    const db = stub({}, null, null, invoice("2026-11-03"));
    const ctx = context(db.db, [dueWait(-4320), after], forInvoice);
    await runStep({ ...ctx, client: { ...ctx.client, timezone: "Not/A_Zone" } });
    expect.soft(db.call("engine_stop"), "an unknown zone").toMatchObject({ p_status: "failed", p_reason: "INVALID_DEFINITION" });
  });

  test("no invoice, a paid or closed one, or no due date ends the run", async () => {
    for (const [record, reason] of [
      [invoice(null).invoices, "NO_DUE_DATE"],
      [invoice("2026-10-15", "paid").invoices, "INVOICE_CLOSED"],
      [invoice("2026-10-15", "void").invoices, "INVOICE_CLOSED"],
      [() => ({ data: null }), "NO_INVOICE"],
    ] as const) {
      const db = stub({}, null, null, { invoices: record });
      await runStep(context(db.db, [dueWait(), after], forInvoice));
      expect(db.call("engine_stop"), reason).toMatchObject({ p_status: "exited", p_reason: reason });
      expect(db.call("engine_apply")).toBeUndefined();
    }
  });

  test("at its time it reads the invoice again: paid meanwhile ends the run, still open goes on", async () => {
    let db = stub({}, null, null, invoice("2026-10-13", "paid"));
    await runStep(context(db.db, [dueWait(), after], armed(iso(NOW))));
    expect(db.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "INVOICE_CLOSED" });
    db = stub({}, null, null, invoice("2026-10-13", "partially_paid"));
    await runStep(context(db.db, [dueWait(), after], armed("2026-10-12T14:00:00.000Z")));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
  });

  test("a due date moved later waits for its new time; past max_days it ends (WAIT_MAX)", async () => {
    let db = stub({}, null, null, invoice("2026-10-20"));
    await runStep(context(db.db, [dueWait(), after], armed(iso(NOW))));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_wait0001", next_run_at: "2026-10-19T14:00:00.000Z", wait: { invoice: 31 } } });
    db = stub({}, null, null, invoice("2026-12-31"));
    await runStep(context(db.db, [dueWait(0, 30), after], forInvoice));
    expect(db.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "WAIT_MAX" });
  });

  test("a time already past on arrival follows if_passed; a few minutes late is on time", async () => {
    let db = stub({}, null, null, invoice("2026-10-12"));
    await runStep(context(db.db, [dueWait(57), after], forInvoice)); // 9:57 AM Chicago, 3 minutes before now
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
    db = stub({}, null, null, invoice("2026-10-11"));
    await runStep(context(db.db, [dueWait(0), after], forInvoice));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } }); // if_passed defaults to going on
  });
});

describe("a time around the appointment", () => {
  const DAY_MS = 86_400_000;
  const before = (field: "appointment.starts_at" | "invoice.due_on" = "appointment.starts_at"): WorkflowNode => ({ id: "n_wait0001", type: "wait", wait: { kind: "record", field, offset_minutes: -1440 }, max_days: 30 });
  const appointment = (startsAt: number | null, status = "booked") => ({
    appointments: (filters: Record<string, unknown>) => ({
      data:
        startsAt === null || filters.id !== 9
          ? null
          : { id: 9, contact_id: 4, title: "Visit", starts_at: iso(startsAt), ends_at: iso(startsAt + 3_600_000), status, source: "manual", external_id: null },
    }),
  });
  const forAppointment = { subject_type: "appointment", subject_id: 9 } as const;

  test("it waits for the start plus the offset, listening for a move", async () => {
    const db = stub({}, null, null, appointment(NOW + 3 * DAY_MS));
    await runStep(context(db.db, [before(), after], forAppointment));
    const at = iso(NOW + 2 * DAY_MS);
    // the appointment it waits for is kept by id (re-review N1), so at its time the same visit is read again
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_wait0001", next_run_at: at, wait: { node: "n_wait0001", event: "appointment.changed", timeout_at: at, appointment: 9 } } });
    expect(db.lines).toEqual([expect.objectContaining({ kind: "waiting", detail: { until: at } })]);
  });

  test("a move wakes it, and the time is worked out again from the new start", async () => {
    const db = stub({}, null, null, appointment(NOW + 5 * DAY_MS));
    const old = iso(NOW + 2 * DAY_MS);
    await runStep(context(db.db, [before(), after], { ...forAppointment, next_run_at: iso(NOW), wait: { node: "n_wait0001", event: "appointment.changed", timeout_at: old, fired: "appointment.changed", event_id: 3 } }));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_wait0001", next_run_at: iso(NOW + 4 * DAY_MS) } });
  });

  test("its time goes on to the next step; moved into the past it follows if_passed", async () => {
    const at = iso(NOW);
    let db = stub({}, null, null, appointment(NOW + DAY_MS));
    await runStep(context(db.db, [before(), after], { ...forAppointment, next_run_at: at, wait: { node: "n_wait0001", event: "appointment.changed", timeout_at: at } }));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
    db = stub({}, null, null, appointment(NOW + 3_600_000));
    await runStep(context(db.db, [before(), after], { ...forAppointment, wait: { node: "n_wait0001", event: "appointment.changed", timeout_at: at, fired: "appointment.changed" } }));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
  });

  test("no appointment to wait for ends the run", async () => {
    const db = stub({}, null, null, appointment(null));
    await runStep(context(db.db, [before(), after], forAppointment));
    expect(db.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "NO_APPOINTMENT" });
  });

  // Fix round 1 (review I1): at its time the wait reads the appointment again, since a move it did not hear about (a quiet full sync, or
  // one matched while the run was leased) changes no wait, and a cancelled visit gets no reminder.
  const atItsTime = (at: string) => ({ ...forAppointment, next_run_at: at, wait: { node: "n_wait0001", event: "appointment.changed", timeout_at: at } });

  test("at its time: an appointment that is gone ends the run", async () => {
    const db = stub({}, null, null, appointment(null));
    await runStep(context(db.db, [before(), after], atItsTime(iso(NOW))));
    expect(db.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "NO_APPOINTMENT" });
    expect(db.call("engine_apply")).toBeUndefined();
  });

  test("at its time, or on arrival: a cancelled or finished appointment ends the run", async () => {
    for (const status of ["cancelled", "no_show", "completed"]) {
      let db = stub({}, null, null, appointment(NOW + DAY_MS, status));
      await runStep(context(db.db, [before(), after], atItsTime(iso(NOW))));
      expect(db.call("engine_stop"), status).toMatchObject({ p_status: "exited", p_reason: "APPOINTMENT_CLOSED" });
      db = stub({}, null, null, appointment(NOW + 3 * DAY_MS, status));
      await runStep(context(db.db, [before(), after], forAppointment));
      expect(db.call("engine_stop"), status).toMatchObject({ p_status: "exited", p_reason: "APPOINTMENT_CLOSED" });
      expect(db.call("engine_apply")).toBeUndefined();
    }
  });

  test("at its time: an appointment moved later since waits for its new time", async () => {
    const db = stub({}, null, null, appointment(NOW + 4 * DAY_MS, "confirmed"));
    await runStep(context(db.db, [before(), after], atItsTime(iso(NOW))));
    const at = iso(NOW + 3 * DAY_MS);
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_wait0001", next_run_at: at, wait: { node: "n_wait0001", event: "appointment.changed", timeout_at: at } } });
    expect(db.lines).toEqual([expect.objectContaining({ kind: "waiting", detail: { until: at } })]);
  });

  // Re-review N1: a wait after the visit ("2 hours after the appointment", +120) still runs once the visit is marked done or a no-show; only
  // a cancellation ends it. A wait before the visit (a reminder) ends for any of the three.
  const after120 = (): WorkflowNode => ({ id: "n_wait0001", type: "wait", wait: { kind: "record", field: "appointment.starts_at", offset_minutes: 120 }, max_days: 30 });

  test("a wait after the visit goes on at its time when the visit is completed or a no-show; a cancellation still ends it", async () => {
    for (const status of ["completed", "no_show"]) {
      const db = stub({}, null, null, appointment(NOW - 7_200_000, status));
      await runStep(context(db.db, [after120(), after], atItsTime(iso(NOW))));
      expect(db.call("engine_apply"), status).toMatchObject({ p_next: { node_id: "n_after001" } });
    }
    const db = stub({}, null, null, appointment(NOW - 7_200_000, "cancelled"));
    await runStep(context(db.db, [after120(), after], atItsTime(iso(NOW))));
    expect(db.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "APPOINTMENT_CLOSED" });
  });

  test("a contact's wait after the visit keeps its own appointment when the contact books a later one", async () => {
    const own = { id: 9, contact_id: 21, title: "Visit", starts_at: iso(NOW - 7_200_000), ends_at: iso(NOW - 3_600_000), status: "completed", source: "manual", external_id: null };
    const next = { ...own, id: 12, starts_at: iso(NOW + 5 * DAY_MS), ends_at: iso(NOW + 5 * DAY_MS + 3_600_000), status: "booked" };
    const db = stub({}, null, null, { appointments: (filters: Record<string, unknown>) => ({ data: filters.id === 9 ? own : filters.id === undefined ? next : null }) });
    await runStep(context(db.db, [after120(), after], { next_run_at: iso(NOW), wait: { node: "n_wait0001", event: "appointment.changed", timeout_at: iso(NOW), appointment: 9 } }));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
  });

  // Re-review N2: claimed early with its time already past (moved earlier), it follows if_passed like an arrival
  test("claimed early with its time already past, it follows if_passed", async () => {
    const db = stub({}, null, null, appointment(NOW + DAY_MS - 3_600_000));
    const exitIfPassed: WorkflowNode = { ...before(), if_passed: "exit" } as WorkflowNode;
    await runStep(context(db.db, [exitIfPassed, after], { ...forAppointment, next_run_at: iso(NOW - 60_000), wait: { node: "n_wait0001", event: "appointment.changed", timeout_at: iso(NOW + 3_600_000) } }));
    expect(db.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "WAIT_PASSED" });
  });

  // Fix round 3: made due just before its time and claimed just after it, with the appointment where it was: the reminder still goes
  test("claimed early by the database's clock but after its time by ours, an unchanged appointment goes on, whatever if_passed says", async () => {
    const db = stub({}, null, null, appointment(NOW + DAY_MS - 30_000));
    const exitIfPassed: WorkflowNode = { ...before(), if_passed: "exit" } as WorkflowNode;
    await runStep(context(db.db, [exitIfPassed, after], { ...forAppointment, next_run_at: iso(NOW - 60_000), wait: { node: "n_wait0001", event: "appointment.changed", timeout_at: iso(NOW - 30_000), appointment: 9 } }));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
    expect(db.call("engine_stop")).toBeUndefined();
  });

  // Task 23 fix round 1 (EN116): the reminders' wait for a reply ends no later than 2 hours before the visit, its "call to confirm" task is
  // made only while the visit is ahead, and a time around the appointment reached moments after it (the tick's lag) is on time.
  const replyWait = (): WorkflowNode =>
    ({
      id: "n_reply001",
      type: "wait",
      wait: { kind: "event", event: "message.replied", timeout_minutes: 1200, ends_by: { field: "appointment.starts_at", offset_minutes: -120 }, on_timeout: [{ id: "n_call0001", type: "action", kind: "create_task", params: { title: "Call" } }] },
      max_days: 1,
    }) as WorkflowNode;

  test("a wait for a reply bounded by the appointment ends at the sooner of its timeout and 2 hours before the visit", async () => {
    let db = stub({}, null, null, appointment(NOW + 6 * 3_600_000));
    await runStep(context(db.db, [replyWait(), after], forAppointment));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_reply001", next_run_at: iso(NOW + 4 * 3_600_000), wait: { event: "message.replied", timeout_at: iso(NOW + 4 * 3_600_000) } } });
    db = stub({}, null, null, appointment(NOW + 3 * DAY_MS));
    await runStep(context(db.db, [replyWait(), after], forAppointment));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_reply001", next_run_at: iso(NOW + 20 * 3_600_000) } });
  });

  test("its time out runs the call task while the visit is ahead, and skips it once the visit has started", async () => {
    const due = { ...forAppointment, next_run_at: iso(NOW), wait: { node: "n_reply001", event: "message.replied", timeout_at: iso(NOW) } };
    let db = stub({}, null, null, appointment(NOW + 2 * 3_600_000));
    await runStep(context(db.db, [replyWait(), after], due));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_call0001" } });
    db = stub({}, null, null, appointment(NOW - 60_000));
    await runStep(context(db.db, [replyWait(), after], due));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
  });

  test("a time around the appointment reached within 5 minutes after it is on time; later it follows if_passed", async () => {
    const twoHours = (): WorkflowNode => ({ id: "n_wait0001", type: "wait", wait: { kind: "record", field: "appointment.starts_at", offset_minutes: -120 }, max_days: 30, if_passed: "skip" }) as WorkflowNode;
    const remind: WorkflowNode = { id: "n_remind01", type: "action", kind: "add_tag", params: { tag: "reminded" } };
    let db = stub({}, null, null, appointment(NOW + 2 * 3_600_000 - 30_000));
    await runStep(context(db.db, [twoHours(), remind, after], forAppointment));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_remind01" } });
    db = stub({}, null, null, appointment(NOW + 3_600_000));
    await runStep(context(db.db, [twoHours(), remind, after], forAppointment));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
  });

  // Re-review 1: the on-time margin never reaches past the visit's start: a wait 1 minute before the visit reached 3 minutes late is late
  test("a wait a minute before the visit reached 3 minutes late follows if_passed", async () => {
    const oneMinute = (): WorkflowNode => ({ id: "n_wait0001", type: "wait", wait: { kind: "record", field: "appointment.starts_at", offset_minutes: -1 }, max_days: 30, if_passed: "skip" }) as WorkflowNode;
    const remind: WorkflowNode = { id: "n_remind01", type: "action", kind: "add_tag", params: { tag: "reminded" } };
    const db = stub({}, null, null, appointment(NOW - 2 * 60_000));
    await runStep(context(db.db, [oneMinute(), remind, after], forAppointment));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
  });

  // C238: an offset of whole days counts on the client's clock, so "3 days before" a 10:00 visit is 10:00 three calendar days before, whatever
  // daylight-saving change lies between (Chicago falls back on 2026-11-01 and springs forward on 2027-03-14; Phoenix has no change); EN477 M4:
  // any other offset is real minutes, as the screen words it ("26 hours", describe.ts duration); the same for a reply wait bounded by the visit.
  test("the days before or after the appointment count on the client's clock, across a daylight-saving change", async () => {
    const around = (offset: number): WorkflowNode => ({ id: "n_wait0001", type: "wait", wait: { kind: "record", field: "appointment.starts_at", offset_minutes: offset }, max_days: 30 });
    for (const [zone, startsAt, offset, now, until] of [
      ["America/Chicago", "2026-11-03T16:00:00.000Z", -4320, NOW, "2026-10-31T15:00:00.000Z"], // 10:00 CST; 10:00 CDT three days before
      ["America/Chicago", "2026-10-30T15:00:00.000Z", 4320, NOW, "2026-11-02T16:00:00.000Z"], // 10:00 CDT; 10:00 CST three days after
      ["America/Chicago", "2026-11-03T16:00:00.000Z", -4440, NOW, "2026-10-31T14:00:00.000Z"], // 74 hours: 74 real hours (9:00 CDT)
      ["America/Chicago", "2026-11-03T16:00:30.000Z", -4320, NOW, "2026-10-31T15:00:30.000Z"], // its seconds kept
      ["America/Chicago", "2027-03-16T15:00:00.000Z", -4320, Date.parse("2027-03-01T15:00:00.000Z"), "2027-03-13T16:00:00.000Z"], // 10:00 CDT; 10:00 CST
      ["America/Phoenix", "2026-11-03T17:00:00.000Z", -4320, NOW, "2026-10-31T17:00:00.000Z"], // 10:00 MST, no change
      ["America/Chicago", "2026-11-01T07:30:00.000Z", -60, NOW, "2026-11-01T06:30:00.000Z"], // the second 1:30 CST: an hour before is one real hour
      ["America/Chicago", "2026-11-01T07:30:00.000Z", 0, NOW, "2026-11-01T07:30:00.000Z"], // at the start itself: the second 1:30 stays itself
      ["America/Chicago", "2026-11-02T09:00:00.000Z", -1560, NOW, "2026-11-01T07:00:00.000Z"], // 3:00 CST: 26 real hours before (the second 1:00)
      ["America/Chicago", "2026-11-01T16:00:00.000Z", -1500, NOW, "2026-10-31T15:00:00.000Z"], // 10:00 CST: 25 real hours before (10:00 CDT, not 9:00)
    ] as const) {
      const db = stub({}, null, null, appointment(Date.parse(startsAt)));
      const ctx = context(db.db, [around(offset), after], forAppointment);
      await runStep({ ...ctx, now, client: { ...ctx.client, timezone: zone } });
      expect.soft(db.call("engine_apply"), `${zone} ${startsAt} ${offset}`).toMatchObject({ p_next: { node_id: "n_wait0001", next_run_at: until, wait: { timeout_at: until } } });
    }
    const dayBefore = { ...replyWait(), wait: { ...(replyWait() as { wait: object }).wait, timeout_minutes: 28_800, ends_by: { field: "appointment.starts_at", offset_minutes: -1440 } }, max_days: 30 } as WorkflowNode;
    const db = stub({}, null, null, appointment(Date.parse("2026-11-01T16:00:00.000Z"))); // 10:00 CST, the day the clocks go back
    await runStep(context(db.db, [dayBefore, after], forAppointment));
    expect.soft(db.call("engine_apply"), "a reply wait ends a day before").toMatchObject({ p_next: { node_id: "n_reply001", next_run_at: "2026-10-31T15:00:00.000Z" } }); // 10:00 CDT
    // a zone the runtime does not know has no clock to count on: the run fails as a definition it cannot read, as the invoice's wait does
    const unknown = stub({}, null, null, appointment(NOW + 3 * DAY_MS));
    const ctx = context(unknown.db, [around(-1440), after], forAppointment);
    await runStep({ ...ctx, client: { ...ctx.client, timezone: "Not/A_Zone" } });
    expect.soft(unknown.call("engine_stop"), "an unknown zone").toMatchObject({ p_status: "failed", p_reason: "INVALID_DEFINITION" });
    expect.soft(unknown.call("engine_apply"), "an unknown zone").toBeUndefined();
  });

  // EN477 M4: the engine waits what the step's words say (describe.ts duration): "N days" keeps the clock time, "N hours" or "N minutes"
  // is that many real minutes, across the Nov 1 change in Chicago
  test("an offset the screen words in hours or minutes waits that many real minutes; one in days keeps the clock time", async () => {
    const start = Date.parse("2026-11-02T16:00:00.000Z"); // 10:00 CST, the day after the clocks go back
    for (const offset of [-1440, -2880, -1500, -1560, -1439, -60, -2881]) {
      const db = stub({}, null, null, appointment(start));
      const ctx = context(db.db, [{ id: "n_wait0001", type: "wait", wait: { kind: "record", field: "appointment.starts_at", offset_minutes: offset }, max_days: 30 }, after], forAppointment);
      await runStep(ctx);
      const until = (db.call("engine_apply") as { p_next: { next_run_at: string } }).p_next.next_run_at;
      const words = duration(-offset);
      if (words.endsWith("day") || words.endsWith("days")) expect.soft(isoToWallClock(until, "America/Chicago").slice(11), `${offset}: ${words}`).toBe("10:00");
      else expect.soft(Date.parse(until), `${offset}: ${words}`).toBe(start + offset * 60_000);
    }
  });

  test("at its time: an appointment unchanged (or moved earlier) goes on", async () => {
    for (const start of [NOW + DAY_MS, NOW + DAY_MS - 3_600_000]) {
      const db = stub({}, null, null, appointment(start, "confirmed"));
      await runStep(context(db.db, [before(), after], atItsTime(iso(NOW))));
      expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
    }
  });
});

describe("every step-function call follows EN43 (EN45)", () => {
  test("a pass from a follow-up call climbs the ladder: a wait's own step", async () => {
    const db = stub({ engine_apply: () => ({ error: { code: "40001" } }) });
    const pause: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 };
    await runStep(context(db.db, [pause, after]));
    expect(db.names()).toEqual(["engine_apply", "engine_hold"]);
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_attempt: 1, p_release: false, p_detail: { code: "40001" } });
  });

  test("a finish the database could not take leaves the step begun: the error goes up and nothing ends the run (EN45b)", async () => {
    call.next = () => Promise.resolve({ status: "done" });
    const db = stub({ engine_finish: () => ({ error: { code: "57P01" } }) });
    await expect(runStep(context(db.db, [outside("n_call0001")]))).rejects.toMatchObject({ name: "DbError", code: "57P01" });
    expect(db.names()).toEqual(["engine_begin", "engine_finish"]);
  });

  test("at the ladder's last rung, a done send whose finish fails 40001 never ends the run, so a Retry cannot send it again", async () => {
    const db = stub({ engine_finish: () => ({ error: { code: "40001" } }) });
    await expect(runStep(context(db.db, [mail("n_mail0001"), after], { attempt: 6, first_failed_at: iso(NOW - 3_600_000) }))).rejects.toMatchObject({ code: "40001" });
    expect(db.names()).toEqual(["engine_begin", "engine_finish"]);
  });

  test("a step run taken up after a crash whose finish fails is left for the next claim too", async () => {
    const db = stub({ engine_finish: () => ({ error: { code: "40001" } }) }, { id: 77, status: "started", error_code: null });
    await expect(runStep(context(db.db, [mail("n_mail0001"), after]))).rejects.toMatchObject({ code: "40001" });
    expect(db.names()).toEqual(["engine_finish"]);
  });

  test("a provider's own spelling of a code is recorded as UNEXPECTED, so the unknown outcome is kept and the run goes on", async () => {
    // engine_finish refuses an error code outside ^[A-Z0-9_]{1,64}$ (22023), as the database does
    const db = stub({ engine_finish: (args) => (/^[A-Z0-9_]{1,64}$/.test(String(args.p_error_code ?? "OK")) ? {} : { error: { code: "22023" } }) });
    const ctx = context(db.db, [mail("n_mail0001"), after]);
    await runStep({ ...ctx, providers: { email: { send: () => Promise.reject(new ProviderError("twilio-30003", 500, true, null)) } } });
    expect(db.names()).toEqual(["engine_begin", "engine_finish"]);
    expect(db.call("engine_finish")).toMatchObject({ p_status: "unknown", p_error_code: "UNEXPECTED", p_next: { node_id: "n_after001" } });
  });

  test("lines held for work that failed are dropped: a goal whose stop fails 40001 holds, and writes no goal line", async () => {
    const db = stub({ engine_stop: () => ({ error: { code: "40001" } }) });
    await runStep(context(db.db, [tag("n_tag00001")], { wait: { fired: "link.clicked", event_id: 5 } }, { goals: [{ on: "link.clicked", then: { exit: true } }] }));
    expect(db.names()).toEqual(["engine_stop", "engine_hold"]);
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_attempt: 1 });
    expect(db.lines).toEqual([]);
  });

  test("a refusal from a follow-up call ends the run failed with its code", async () => {
    const db = stub({ engine_apply: (_args, n) => ({ error: { code: n === 1 ? "23514" : "23503" } }) });
    await runStep(context(db.db, [{ ...tag("n_tag00001"), on_fail: { mode: "task" } } as WorkflowNode, after]));
    expect(db.names()).toEqual(["engine_apply", "engine_apply", "engine_stop"]);
    expect(db.call("engine_stop")).toMatchObject({ p_status: "failed", p_reason: "23503" });
  });

  test("an on_fail title with a card-like number makes the task with the number masked", async () => {
    const db = stub({ engine_apply: (_args, n) => (n === 1 ? { error: { code: "23514" } } : {}) });
    await runStep(context(db.db, [{ ...tag("n_tag00001"), on_fail: { mode: "task", title: "Call 4111 1111 1111 1111 back" } } as WorkflowNode, after]));
    const task = db.rpcs.filter((r) => r.name === "engine_apply")[1]?.args;
    expect(task).toMatchObject({ p_effect: { kind: "task_create", title: "Call [removed] back" } });
  });

  test("a run whose version cannot be read fails closed, and its stop follows EN43 too", async () => {
    const db = stub({ engine_stop: () => ({ error: { code: "40001" } }) });
    const { run } = context(db.db, [tag("n_tag00001")]);
    await failRun({ db: db.db, run, now: NOW, random: () => 0 }, "INVALID_DEFINITION");
    expect(db.names()).toEqual(["engine_stop", "engine_hold"]);
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_attempt: 1 });
  });

  test("a history line that cannot be written after engine_begin goes is not a refusal of the send", async () => {
    // a text the gate blocks, then its email fallback: the "blocked" line is written once the email's engine_begin answers
    email.send.mockClear();
    const blocked = { data: { go: false, decision: "block", reason: "NO_CONSENT", fallback: "email", first_sms: false } };
    const db = stub({ engine_begin: (_args, n) => (n === 1 ? blocked : {}) }, null, { code: "23514" });
    const text: WorkflowNode = { id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Set.", email_fallback: { subject: "Set", body: "Set." } }, purpose: "transactional" };
    // not engine_begin's refusal (that would make the on_fail task): the email's step is begun, so the error goes up and the next
    // claim settles it (EN45b); nothing was sent and nothing ends the run
    await expect(runStep(context(db.db, [text, after]))).rejects.toMatchObject({ name: "DbError", code: "23514" });
    expect(db.names()).toEqual(["engine_begin", "engine_begin"]);
    expect(email.send).not.toHaveBeenCalled();
  });
});

// The run log (Task 14) reads these details: when a hold goes on, and what followed a block. Each is pinned exactly.
describe("history details the run log reads", () => {
  test("a gate hold keeps the time it waits for", async () => {
    const db = stub({ engine_begin: () => ({ data: { go: false, decision: "hold", reason: "QUIET_HOURS", until: "2026-10-13 14:00:00+00", first_sms: false } }) });
    await runStep(context(db.db, [mail("n_mail0001"), after]));
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "QUIET_HOURS", p_until: "2026-10-13 14:00:00+00" });
    expect(db.call("engine_hold")!.p_detail).toEqual({ until: "2026-10-13 14:00:00+00" });
  });

  test("a transient hold keeps its time and its code", async () => {
    const db = stub({ engine_apply: () => ({ error: { code: "40P01" } }) });
    await runStep(context(db.db, [tag("n_tag00001")]));
    expect(db.call("engine_hold")!.p_detail).toEqual({ until: iso(NOW + 1_000), code: "40P01" });
  });

  test("a text blocked for consent says a task follows", async () => {
    const db = stub({ engine_begin: () => ({ data: { go: false, decision: "block", reason: "NO_CONSENT", fallback: "email", first_sms: false } }) });
    const text: WorkflowNode = { id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Set." }, purpose: "transactional" };
    await runStep(context(db.db, [text, after]));
    expect(db.lines).toEqual([expect.objectContaining({ kind: "blocked", reason_code: "NO_CONSENT", detail: { channel: "sms", then: "task" } })]);
  });

  // Task 30 fix round 1 (EN146): a text about a visit is never held to a time at or after the visit's start
  describe("an appointment text held past the visit's start", () => {
    const start = NOW + 3_600_000; // the visit at 16:00 UTC; the gate holds the text to 17:00 (its quiet hours end)
    const visit = {
      appointments: (filters: Record<string, unknown>) => ({
        data: filters.id === 9 ? { id: 9, contact_id: 4, title: "Visit", starts_at: iso(start), ends_at: iso(start + 3_600_000), status: "booked", source: "manual", external_id: null } : null,
      }),
    };
    const quiet = (until: number) => ({ data: { go: false, decision: "hold", reason: "QUIET_HOURS", until: iso(until), first_sms: false } });
    const reminder = (params: Record<string, unknown>): WorkflowNode => ({ id: "n_text0001", type: "action", kind: "send_sms", params, purpose: "transactional", content_class: "appointment" });
    const forVisit = { subject_type: "appointment", subject_id: 9 } as const;

    test("with an email fallback the email goes now, through its own gate, and the text never waits", async () => {
      email.send.mockClear();
      const db = stub({ engine_begin: (_args, n) => (n === 1 ? quiet(start + 3_600_000) : {}) }, null, null, visit);
      await runStep(context(db.db, [reminder({ body: "See you soon.", email_fallback: { subject: "See you", body: "See you soon." } }), after], forVisit));
      expect(db.names()).not.toContain("engine_hold");
      expect(db.rpcs.filter((r) => r.name === "engine_begin").map((r) => (r.args.p_send as { channel: string }).channel)).toEqual(["sms", "email"]);
      expect(email.send).toHaveBeenCalledTimes(1);
      expect(db.lines[0]).toEqual(expect.objectContaining({ kind: "blocked", reason_code: "VISIT_STARTS_FIRST", detail: { channel: "sms", then: "email" } }));
    });

    test("with no fallback the step is skipped with a plain line, and a hold that ends before the visit still holds", async () => {
      const db = stub({ engine_begin: () => quiet(start) }, null, null, visit);
      await runStep(context(db.db, [reminder({ body: "See you soon." }), after], forVisit));
      expect(db.names()).not.toContain("engine_hold");
      expect(db.lines).toEqual([expect.objectContaining({ kind: "skipped", reason_code: "VISIT_STARTS_FIRST" })]);
      expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });

      const early = stub({ engine_begin: () => quiet(start - 60_000) }, null, null, visit);
      await runStep(context(early.db, [reminder({ body: "See you soon." }), after], forVisit));
      expect(early.call("engine_hold")).toMatchObject({ p_reason: "QUIET_HOURS" });
    });

    // fix round 2 (N1): only a visit still ahead counts; a text after it ("Thanks for your visit") still waits for the morning
    test("a visit that has passed leaves a quiet-hours hold as it was", async () => {
      const past = {
        appointments: (filters: Record<string, unknown>) => ({
          data: filters.id === 9 ? { id: 9, contact_id: 4, title: "Visit", starts_at: iso(NOW - 3_600_000), ends_at: iso(NOW), status: "completed", source: "manual", external_id: null } : null,
        }),
      };
      const db = stub({ engine_begin: () => quiet(NOW + 18 * 3_600_000) }, null, null, past);
      await runStep(context(db.db, [reminder({ body: "Thanks for your visit.", email_fallback: { subject: "Thanks", body: "Thanks for your visit." } }), after], forVisit));
      expect(db.call("engine_hold")).toMatchObject({ p_reason: "QUIET_HOURS" });
      expect(db.lines).toEqual([]);
    });

    // fix round 2 (EN146 scope): the workflow's own sending hours too; the email would meet the same hours, so the step is skipped
    test("sending hours that open at or after the visit's start skip the step; ones that open before it still hold", async () => {
      const settings: WorkflowDefinition["settings"] = { subject: "appointment", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, send_window: { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" } };
      const node = reminder({ body: "See you soon.", email_fallback: { subject: "See you", body: "See you soon." } });
      const late = stub({ engine_window_open_at: () => ({ data: iso(start + 3_600_000) }) }, null, null, visit);
      await runStep(context(late.db, [node, after], forVisit, { settings }));
      expect(late.names()).not.toContain("engine_begin");
      expect(late.names()).not.toContain("engine_hold");
      expect(late.lines).toEqual([expect.objectContaining({ kind: "skipped", reason_code: "VISIT_STARTS_FIRST" })]);
      expect(late.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });

      const soon = stub({ engine_window_open_at: () => ({ data: iso(start - 1_800_000) }) }, null, null, visit);
      await runStep(context(soon.db, [node, after], forVisit, { settings }));
      expect(soon.call("engine_hold")).toMatchObject({ p_reason: "SEND_WINDOW" });
    });
  });

  test("a text blocked with an email fallback says the email follows", async () => {
    const blocked = { data: { go: false, decision: "block", reason: "NO_CONSENT", fallback: "email", first_sms: false } };
    const held = { data: { go: false, decision: "hold", reason: "CLOSED_DAY", until: "2026-10-13 05:00:00+00", first_sms: false } };
    const db = stub({ engine_begin: (_args, n) => (n === 1 ? blocked : held) });
    const text: WorkflowNode = { id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Set.", email_fallback: { subject: "Set", body: "Set." } }, purpose: "transactional" };
    await runStep(context(db.db, [text, after]));
    expect(db.lines).toEqual([expect.objectContaining({ kind: "blocked", reason_code: "NO_CONSENT", detail: { channel: "sms", then: "email" } })]);
  });
});

test("a person's Skip settles a send interrupted at the visit before it as unknown (M8)", async () => {
  const db = stub({ engine_finish: () => ({ data: false }) }, { id: 77, status: "started", error_code: null, visit_no: 3 });
  await runStep(context(db.db, [mail("n_mail0001"), after], { wait: { skip: true }, visit_no: 4 }));
  expect(db.names()).toEqual(["engine_finish", "engine_apply"]);
  expect(db.call("engine_finish")).toMatchObject({ p_step_run_id: 77, p_status: "unknown", p_error_code: "INTERRUPTED", p_next: null });
  expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
});

// Task 73: an if/else reads the run's records once, then takes the first path whose conditions hold, else the else list.
describe("branches on the run's records", () => {
  const deal = (value_cents: number) => ({ status: "open", value_cents, created_at: iso(NOW), custom: {}, pipelines: { key: "sales" }, pipeline_stages: { key: "new", kind: "open" } });
  const ifElse: WorkflowNode = {
    id: "n_if000001",
    type: "if_else",
    branches: [
      { label: "From the form", when: { any: [{ all: [{ field: "run.trigger", op: "eq", value: "t_form0001" }] }] }, nodes: [tag("n_form0001")] },
      { label: "Big", when: { any: [{ all: [{ field: "deal.value_cents", op: "gte", value: 500000 }] }, { all: [{ field: "contact.tags", op: "contains", value: "vip" }] }] }, nodes: [tag("n_big00001")] },
    ],
    else: [tag("n_else0001")],
  };

  test("the first path whose conditions hold, by the trigger, the deal and the contact", async () => {
    const reads: Record<string, unknown>[] = [];
    const records = (value: number, tags: string[]) => ({
      contacts: () => ({ data: { email: null, phone: null, source: null, tags, created_at: iso(NOW), custom: {} } }),
      opportunities: (filters: Record<string, unknown>) => (reads.push({ ...filters }), { data: deal(value) }),
    });
    const take = async (run: Partial<Tables<"enrollments">>, value: number, tags: string[] = []) => {
      const db = stub({}, null, null, records(value, tags));
      await runStep(context(db.db, [ifElse], run));
      return { next: (db.call("engine_apply")?.p_next as { node_id: string }).node_id, line: db.lines[0] };
    };
    expect(await take({ trigger_id: "t_form0001" }, 0)).toEqual({ next: "n_form0001", line: expect.objectContaining({ kind: "branch", detail: { branch: 0 } }) });
    expect(await take({ trigger_id: "t_created1" }, 500000)).toMatchObject({ next: "n_big00001", line: { detail: { branch: 1 } } });
    expect(await take({ trigger_id: "t_created1" }, 1, ["vip"])).toMatchObject({ next: "n_big00001" });
    expect(await take({ trigger_id: "t_created1" }, 1)).toMatchObject({ next: "n_else0001", line: { detail: { branch: "else" } } });
    // a contact's run reads its most recently updated deal of any status (EN71); a deal's run reads its own deal
    expect(reads[0]).toEqual({ contact_id: 21 });
    await take({ subject_type: "opportunity", subject_id: 64 }, 1);
    expect(reads.at(-1)).toEqual({ id: 64 });
  });

  test("a deal it cannot read follows EN43: a busy database holds the run, a refusal fails it", async () => {
    const busy = stub({}, null, null, { opportunities: () => ({ error: { code: "40001" } }) });
    await runStep(context(busy.db, [ifElse]));
    expect(busy.names()).toEqual(["engine_hold"]);
    expect(busy.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_detail: { code: "40001" } });
    const refused = stub({}, null, null, { opportunities: () => ({ error: { code: "22023" } }) });
    await runStep(context(refused.db, [ifElse]));
    expect(refused.call("engine_stop")).toMatchObject({ p_status: "failed", p_reason: "22023" });
  });
});

// The live side of the test-run case: the branch after a 10-day wait is decided with the step's own clock (ctx.now), 35 days after the
// contact was made, so "more than 30 days ago" holds.
test("a branch after a wait reads the contact's age at the time the run reaches it", async () => {
  const old: WorkflowNode = {
    id: "n_if000001",
    type: "if_else",
    branches: [{ label: "Old", when: { any: [{ all: [{ field: "contact.created_at", op: "older_than_days", value: 30 }] }] }, nodes: [tag("n_old00001")] }],
    else: [tag("n_else0001")],
  };
  const made = iso(NOW - 25 * 86_400_000);
  const at = async (now: number) => {
    const db = stub({}, null, null, { contacts: () => ({ data: { email: null, phone: null, source: null, tags: [], created_at: made, custom: {} } }) });
    await runStep({ ...context(db.db, [old]), now });
    return (db.call("engine_apply")?.p_next as { node_id: string }).node_id;
  };
  expect(await at(NOW)).toBe("n_else0001");
  expect(await at(NOW + 10 * 86_400_000)).toBe("n_old00001");
});

// Task 74: the recurring wait asks the database for its next day and time (private.next_fire) in the workflow's zone, and the condition
// wait checks the run's records with the branches' own matcher on arrival and at each re-check.
describe("recurring and condition waits", () => {
  const tuesday: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "recurring", weekdays: [2, 4], at: "09:00" }, max_days: 90 };

  test("a recurring wait asks for the next Tuesday or Thursday 9:00 in the contact's zone, else the business's, and waits until then", async () => {
    const zones: Record<string, unknown>[] = [];
    const ask = (zone: string | null, timezone: "contact" | "business" = "contact", run: Partial<Tables<"enrollments">> = {}) => {
      const db = stub({ engine_next_fire: () => ({ data: "2026-10-13T16:00:00+00:00" }) }, null, null, { contacts: (filters) => (zones.push(filters), { data: { timezone: zone } }) });
      return { db, done: runStep(context(db.db, [tuesday, after], run, { settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, timezone } })) };
    };
    const la = ask("America/Los_Angeles");
    await la.done;
    expect(la.db.call("engine_next_fire")).toEqual({ p_params: { weekdays: [2, 4], at: "09:00" }, p_tz: "America/Los_Angeles", p_after: iso(NOW) });
    expect(zones).toEqual([{ id: 21 }]);
    expect(la.db.call("engine_apply")?.p_next).toEqual({ node_id: "n_wait0001", next_run_at: "2026-10-13T16:00:00.000Z", wait: { node: "n_wait0001", until: "2026-10-13T16:00:00.000Z" } });
    expect(la.db.lines).toEqual([expect.objectContaining({ kind: "waiting", detail: { until: "2026-10-13T16:00:00.000Z" } })]);
    // a contact with no zone, the business's setting, and a run with no contact: the client's zone (null: engine_next_fire reads it)
    const none = ask(null);
    await none.done;
    expect(none.db.call("engine_next_fire")?.p_tz).toBeNull();
    zones.length = 0;
    const business = ask("America/Los_Angeles", "business");
    await business.done;
    expect(business.db.call("engine_next_fire")?.p_tz).toBeNull();
    const noContact = ask("America/Los_Angeles", "contact", { contact_id: null, subject_type: "client", subject_id: 3 });
    await noContact.done;
    expect(noContact.db.call("engine_next_fire")?.p_tz).toBeNull();
    expect(zones).toEqual([]); // nothing read for either
    // woken at its time it goes on, like a duration wait
    const woken = stub();
    await runStep(context(woken.db, [tuesday, after], { wait: { node: "n_wait0001", until: "2026-10-13T16:00:00.000Z" }, next_run_at: "2026-10-13T16:00:00.000Z" }));
    expect(woken.names()).toEqual(["engine_apply"]);
    expect(woken.call("engine_apply")?.p_next).toEqual({ node_id: "n_after001" });
  });

  test("a recurring wait longer than its limit ends the run", async () => {
    const db = stub({ engine_next_fire: () => ({ data: iso(NOW + 2 * 86_400_000) }) });
    await runStep(context(db.db, [{ ...tuesday, max_days: 1 } as WorkflowNode, after]));
    expect(db.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "WAIT_MAX" });
  });

  const won: Extract<WorkflowNode, { type: "wait" }> = {
    id: "n_wait0001",
    type: "wait",
    wait: { kind: "conditions", when: { any: [{ all: [{ field: "deal.status", op: "eq", value: "won" }] }] }, recheck_minutes: 60, on_timeout: [tag("n_gave0001")] },
    max_days: 30,
  };
  const dealOf = (status: string) => ({ opportunities: () => ({ data: { status, value_cents: 1, created_at: iso(NOW), custom: {}, pipelines: { key: "sales" }, pipeline_stages: { key: status, kind: status } } }) });
  const timeout = iso(NOW + 30 * 86_400_000);
  const waitingRun = (nextRunAt: number) => ({ wait: { node: "n_wait0001", conditions: true, timeout_at: timeout }, next_run_at: iso(nextRunAt) });

  test("a condition met on arrival goes on at once; not met, it waits with its give-up time and checks again in recheck_minutes", async () => {
    const met = stub({}, null, null, dealOf("won"));
    await runStep(context(met.db, [won, after]));
    expect(met.call("engine_apply")?.p_next).toEqual({ node_id: "n_after001" });
    expect(met.lines).toEqual([]);
    const open = stub({}, null, null, dealOf("open"));
    await runStep(context(open.db, [won, after]));
    expect(open.call("engine_apply")?.p_next).toEqual({ node_id: "n_wait0001", next_run_at: iso(NOW + 3_600_000), wait: { node: "n_wait0001", conditions: true, timeout_at: timeout } });
    expect(open.lines).toEqual([expect.objectContaining({ kind: "waiting", reason_code: "CONDITION_WAIT", detail: { until: timeout } })]);
  });

  test("a re-check not met holds quietly until the next check, never past the give-up time", async () => {
    const open = stub({}, null, null, dealOf("open"));
    await runStep(context(open.db, [won, after], waitingRun(NOW)));
    expect(open.names()).toEqual(["engine_hold"]);
    expect(open.call("engine_hold")).toMatchObject({ p_until: iso(NOW + 3_600_000), p_reason: "CONDITION_WAIT", p_quiet: true, p_attempt: 0 });
    expect(open.lines).toEqual([]);
    // ten minutes before it gives up: the hold ends at the give-up time
    const late = stub({}, null, null, dealOf("open"));
    await runStep({ ...context(late.db, [won, after], waitingRun(NOW)), now: Date.parse(timeout) - 600_000 });
    expect(late.call("engine_hold")?.p_until).toBe(timeout);
  });

  test("a re-check that is met goes on with a resumed line; at its give-up time it takes its own steps", async () => {
    const met = stub({}, null, null, dealOf("won"));
    await runStep(context(met.db, [won, after], waitingRun(NOW)));
    expect(met.call("engine_apply")?.p_next).toEqual({ node_id: "n_after001" });
    expect(met.lines).toEqual([expect.objectContaining({ kind: "resumed", reason_code: "CONDITION_WAIT" })]);
    // claimed at its give-up time (the database's clock, M7), even with the app's clock behind
    const gaveUp = stub({}, null, null, dealOf("open"));
    await runStep(context(gaveUp.db, [won, after], waitingRun(Date.parse(timeout))));
    expect(gaveUp.call("engine_apply")?.p_next).toEqual({ node_id: "n_gave0001" });
    expect(gaveUp.lines).toEqual([expect.objectContaining({ kind: "resumed", reason_code: "WAIT_TIMEOUT" })]);
    // met at the last moment still goes on
    const lastMoment = stub({}, null, null, dealOf("won"));
    await runStep(context(lastMoment.db, [won, after], waitingRun(Date.parse(timeout))));
    expect(lastMoment.call("engine_apply")?.p_next).toEqual({ node_id: "n_after001" });
  });

  test("EN18: a condition wait's timeout in minutes decides when it gives up", async () => {
    const db = stub({}, null, null, dealOf("open"));
    await runStep(context(db.db, [{ ...won, wait: { ...won.wait, timeout_minutes: 30 } as typeof won.wait }, after]));
    expect(db.call("engine_apply")?.p_next).toEqual({ node_id: "n_wait0001", next_run_at: iso(NOW + 1_800_000), wait: { node: "n_wait0001", conditions: true, timeout_at: iso(NOW + 1_800_000) } });
  });
});

// Task 74 fix round 1: a run moved onto a node whose wait changed kind (a new version, or Move runs) keeps the old wait's shape; it arrives
// afresh instead of giving up or skipping. A run waiting at its condition wait on a closed day is held quietly.
describe("a wait that changed kind under a run, and closed days at a condition wait", () => {
  const won: Extract<WorkflowNode, { type: "wait" }> = {
    id: "n_wait0001",
    type: "wait",
    wait: { kind: "conditions", when: { any: [{ all: [{ field: "deal.status", op: "eq", value: "won" }] }] }, recheck_minutes: 60, on_timeout: [tag("n_gave0001")] },
    max_days: 30,
  };
  const open = { opportunities: () => ({ data: { status: "open", value_cents: 1, created_at: iso(NOW), custom: {}, pipelines: { key: "sales" }, pipeline_stages: { key: "new", kind: "open" } } }) };

  test("a 3-day wait's {node, until} at what is now a condition wait, not met, arrives: a waiting line and a new give-up time", async () => {
    const db = stub({}, null, null, open);
    await runStep(context(db.db, [won, after], { wait: { node: "n_wait0001", until: iso(NOW) }, next_run_at: iso(NOW) }));
    expect(db.call("engine_apply")?.p_next).toEqual({
      node_id: "n_wait0001",
      next_run_at: iso(NOW + 3_600_000),
      wait: { node: "n_wait0001", conditions: true, timeout_at: iso(NOW + 30 * 86_400_000) },
    });
    expect(db.lines).toEqual([expect.objectContaining({ kind: "waiting", reason_code: "CONDITION_WAIT" })]);
    // an event wait's {node, event, timeout_at} too
    const fromEvent = stub({}, null, null, open);
    await runStep(context(fromEvent.db, [won, after], { wait: { node: "n_wait0001", event: "message.replied", timeout_at: iso(NOW) }, next_run_at: iso(NOW) }));
    expect((fromEvent.call("engine_apply")?.p_next as { wait: unknown }).wait).toEqual({ node: "n_wait0001", conditions: true, timeout_at: iso(NOW + 30 * 86_400_000) });
  });

  test("a condition wait's {node, conditions, timeout_at} at what is now a recurring, duration or event wait arrives too", async () => {
    const recurring = stub({ engine_next_fire: () => ({ data: "2026-10-13T16:00:00+00:00" }) });
    const conditionsWait = { wait: { node: "n_wait0001", conditions: true, timeout_at: iso(NOW) }, next_run_at: iso(NOW) };
    await runStep(context(recurring.db, [{ id: "n_wait0001", type: "wait", wait: { kind: "recurring", weekdays: [2], at: "09:00" }, max_days: 90 }, after], conditionsWait));
    expect(recurring.call("engine_apply")?.p_next).toEqual({ node_id: "n_wait0001", next_run_at: "2026-10-13T16:00:00.000Z", wait: { node: "n_wait0001", until: "2026-10-13T16:00:00.000Z" } });
    const duration = stub();
    await runStep(context(duration.db, [{ id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 }, after], conditionsWait));
    expect(duration.call("engine_apply")?.p_next).toEqual({ node_id: "n_wait0001", next_run_at: iso(NOW + 3_600_000), wait: { node: "n_wait0001", until: iso(NOW + 3_600_000) } });
    // an event wait now waiting for another event arrives for the new one
    const event = stub();
    const reply: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "event", event: "payment.received", on_timeout: [] }, max_days: 1 };
    await runStep(context(event.db, [reply, after], { wait: { node: "n_wait0001", event: "message.replied", timeout_at: iso(NOW) }, next_run_at: iso(NOW) }));
    expect((event.call("engine_apply")?.p_next as { wait: unknown }).wait).toEqual({ node: "n_wait0001", event: "payment.received", timeout_at: iso(NOW + 86_400_000) });
  });

  test("on a closed day a run waiting at its condition wait is held quietly; one arriving there is held with a line", async () => {
    const closed = "2026-10-13T05:00:00.000Z";
    const extra = { settings: { subject: "contact" as const, reentry: "after_end" as const, stop_on_reply: false, pause_on_closed_days: true } };
    const waiting = stub({ engine_closed_until: () => ({ data: closed }) }, null, null, open);
    await runStep(context(waiting.db, [won, after], { wait: { node: "n_wait0001", conditions: true, timeout_at: iso(NOW + 86_400_000) } }, extra));
    expect(waiting.call("engine_hold")).toMatchObject({ p_until: closed, p_reason: "CLOSED_DAY", p_quiet: true });
    const arriving = stub({ engine_closed_until: () => ({ data: closed }) }, null, null, open);
    await runStep(context(arriving.db, [won, after], {}, extra));
    expect(arriving.call("engine_hold")).toMatchObject({ p_until: closed, p_reason: "CLOSED_DAY", p_quiet: false });
  });
});

// Task 75: the A/B split is one internal step. The path is a pure function of the workflow, the step and the run's record (split.ts), so a
// retry, a re-entry, a new version and a test run all take the same one; it is decided and applied once, through engine_apply, with one
// history line that is written only if the step was applied.
describe("the A/B split", () => {
  type SplitPath = { id: string; label: string; percent: number; nodes: WorkflowNode[] };
  const taggedPath = (label: string, percent: number, id: string): SplitPath => ({ id: `p_path${label}01`, label, percent, nodes: [{ id, type: "action", kind: "add_tag", params: { tag: label } }] });
  const split = (paths: SplitPath[]): WorkflowNode => ({ id: "n_split001", type: "split", paths });
  const fiftyFifty = split([taggedPath("a", 50, "n_patha001"), taggedPath("b", 50, "n_pathb001")]);
  const expectedPath = (percents: number[], subjectType: string, subjectId: number) => splitPath(percents, splitSeed(5, "n_split001", subjectType, subjectId));
  const asContact = (id: number) => ({ contact_id: id, subject_type: "contact" as const, subject_id: id });

  test("it sends a contact down the path its hash gives, in one engine_apply with no outside call", async () => {
    for (const id of [42, 43, 44, 45, 46]) {
      const db = stub();
      await runStep(context(db.db, [fiftyFifty, after], asContact(id)));
      const index = expectedPath([50, 50], "contact", id);
      expect(db.names(), `contact ${id}`).toEqual(["engine_apply"]); // no record read: the draw needs none
      expect(db.call("engine_apply")).toMatchObject({ p_effect: { kind: "none" }, p_next: { node_id: index === 0 ? "n_patha001" : "n_pathb001" }, p_node_id: "n_split001", p_visit_no: 4 });
    }
    // both paths are used by these contacts
    expect(new Set([42, 43, 44, 45, 46].map((id) => expectedPath([50, 50], "contact", id)))).toEqual(new Set([0, 1]));
  });

  test("the history line is a branch line that says it was a split, and names the path by its id (EN72)", async () => {
    const db = stub();
    await runStep(context(db.db, [fiftyFifty, after], asContact(46))); // slot 66: the second path
    expect(expectedPath([50, 50], "contact", 46)).toBe(1);
    expect(db.lines).toEqual([{ enrollment_id: 11, workflow_id: 5, version: 1, node_id: "n_split001", kind: "branch", reason_code: null, detail: { branch: 1, path: "p_pathb01", split: true }, test: false }]);
  });

  test("a renamed path keeps its id in the line, and a path moved to another place keeps its id with it", async () => {
    const renamed = split([{ ...taggedPath("a", 50, "n_patha001"), label: "Short email" }, { ...taggedPath("b", 50, "n_pathb001"), label: "Long email" }]);
    const swapped = split([taggedPath("b", 50, "n_pathb001"), taggedPath("a", 50, "n_patha001")]);
    for (const id of [42, 46]) {
      const [plain, again, moved] = [stub(), stub(), stub()];
      await runStep(context(plain.db, [fiftyFifty, after], asContact(id)));
      await runStep(context(again.db, [renamed, after], asContact(id)));
      await runStep(context(moved.db, [swapped, after], asContact(id)));
      // renamed: the same id, the same path
      expect(again.lines[0]!.detail, `contact ${id}`).toEqual(plain.lines[0]!.detail);
      // moved: the contact's slot picks the path in that place, and the line names that path's id
      const place = expectedPath([50, 50], "contact", id);
      expect(moved.lines[0]!.detail).toEqual({ branch: place, path: place === 0 ? "p_pathb01" : "p_patha01", split: true });
    }
  });

  test("an empty path goes straight past the split", async () => {
    const empty = split([{ id: "p_pathaa01", label: "a", percent: 50, nodes: [] }, { id: "p_pathbb01", label: "b", percent: 50, nodes: [] }]);
    const db = stub();
    await runStep(context(db.db, [empty, after], asContact(42)));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
    expect(db.lines).toHaveLength(1);
  });

  test("a split at the end of the workflow with an empty path ends the run", async () => {
    const empty = split([{ id: "p_pathaa01", label: "a", percent: 50, nodes: [] }, { id: "p_pathbb01", label: "b", percent: 50, nodes: [] }]);
    const db = stub();
    await runStep(context(db.db, [empty], asContact(42)));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: null } });
  });

  test("a path's last step goes on after the split, not back into it", async () => {
    const db = stub();
    await runStep(context(db.db, [fiftyFifty, after], { ...asContact(42), node_id: "n_patha001" }));
    expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
  });

  test("a retried step takes the same path and writes one line: a lost lease writes none", async () => {
    const lost = stub({ engine_apply: () => ({ data: { applied: false } }) });
    await runStep(context(lost.db, [fiftyFifty, after], asContact(43)));
    expect(lost.lines).toEqual([]); // another executor holds the run: this one's line is dropped
    const retry = stub();
    await runStep(context(retry.db, [fiftyFifty, after], asContact(43)));
    const again = stub();
    await runStep(context(again.db, [fiftyFifty, after], asContact(43)));
    expect(retry.lines).toHaveLength(1);
    expect(again.lines).toEqual(retry.lines);
    expect(lost.call("engine_apply")?.p_next).toEqual(retry.call("engine_apply")?.p_next);
    expect(again.call("engine_apply")?.p_next).toEqual(retry.call("engine_apply")?.p_next);
  });

  test("a database error before the apply leaves no line", async () => {
    const db = stub({ engine_apply: () => ({ error: { code: "23514" } }) });
    await runStep(context(db.db, [fiftyFifty, after], asContact(43)));
    expect(db.lines).toEqual([]);
  });

  test("a deal draws on the deal, a contact on the contact: the kind of record is in the seed", async () => {
    // in this workflow number 43 is in slot 39 as a contact (the first path) and in slot 62 as a deal (the second)
    expect([expectedPath([50, 50], "contact", 43), expectedPath([50, 50], "opportunity", 43)]).toEqual([0, 1]);
    const deal = stub();
    await runStep(context(deal.db, [fiftyFifty, after], { contact_id: 21, subject_type: "opportunity", subject_id: 43 }));
    expect(deal.lines[0]!.detail).toEqual({ branch: 1, path: "p_pathb01", split: true });
    expect(deal.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_pathb001" } });
  });

  test("a run moved onto a split whose paths changed takes the path the new shape gives, in range", async () => {
    // the same step, in a version with three paths and other shares
    const three = split([taggedPath("a", 10, "n_patha001"), taggedPath("b", 10, "n_pathb001"), taggedPath("c", 80, "n_pathc001")]);
    const seen = new Set<number>();
    for (const id of [42, 43, 44, 45, 46, 47]) {
      const before = stub();
      await runStep(context(before.db, [fiftyFifty, after], asContact(id)));
      const moved = stub();
      await runStep(context(moved.db, [three, after], asContact(id)));
      const index = expectedPath([10, 10, 80], "contact", id);
      seen.add(index);
      expect(moved.call("engine_apply")?.p_next, `contact ${id}`).toEqual({ node_id: ["n_patha001", "n_pathb001", "n_pathc001"][index] });
      expect(moved.lines[0]!.detail).toEqual({ branch: index, path: ["p_patha01", "p_pathb01", "p_pathc01"][index], split: true });
      const was = expectedPath([50, 50], "contact", id);
      expect(before.lines[0]!.detail).toEqual({ branch: was, path: ["p_patha01", "p_pathb01"][was], split: true });
    }
    expect(seen).toEqual(new Set([0, 1, 2])); // these contacts reach all three paths of the new shape
  });

  test("a split that does not add up to 100 still answers a step that exists (no undefined, no NaN)", async () => {
    const short = split([taggedPath("a", 60, "n_patha001"), taggedPath("b", 30, "n_pathb001")]);
    const nodeIds = new Set<unknown>();
    for (let id = 1; id <= 100; id++) {
      const db = stub();
      await runStep(context(db.db, [short, after], asContact(id)));
      const next = db.call("engine_apply")?.p_next as { node_id: unknown };
      nodeIds.add(next.node_id);
      expect((db.lines[0]!.detail as { branch: number }).branch).toBeGreaterThanOrEqual(0);
    }
    expect([...nodeIds].sort()).toEqual(["n_patha001", "n_pathb001"]);
  });

  // EN74: a split shares out contacts or deals. A version with one in a whole-business workflow never gets this far (the publish check and
  // the run check in run.ts refuse it); a run that does would give every run the same path, so the step stops it and says why.
  test("a run for the whole business is stopped, not given one path for everyone", async () => {
    const db = stub();
    await runStep(context(db.db, [fiftyFifty, after], { contact_id: null, subject_type: "client", subject_id: 3 }));
    expect(db.names()).toEqual(["engine_stop"]);
    expect(db.call("engine_stop")).toMatchObject({ p_status: "failed", p_reason: "SPLIT_NEEDS_RECORD" });
    expect(db.lines).toEqual([]);
  });
});

// Task 76: the other-workflow steps and a calculation, the paths the integration tests cannot reach (a workflow switched off between the
// executor's read and engine_effect's own check; a field a person changed between the read and the write).
describe("other workflows and calculations", () => {
  const removeFrom = (id: string, from: unknown): WorkflowNode => ({ id, type: "action", kind: "workflow.remove", params: { from } });
  const startIn = (id: string): WorkflowNode => ({ id, type: "action", kind: "workflow.start", params: { workflow: { id: 9 } } });
  const reminders = { workflows: () => ({ data: { id: 9, name: "Reminders", enabled: true, deleted_at: null, trigger_kinds: ["manual"] } }) };

  test("removing them from this workflow ends the run at once, saying a step did it", async () => {
    const db = stub();
    await runStep(context(db.db, [removeFrom("n_rem00001", "this"), after]));
    expect(db.names()).toEqual(["engine_stop"]);
    expect(db.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "REMOVED_BY_STEP" });
  });

  test("removing them from all workflows ends the others in the step, then this run at its next claim", async () => {
    const db = stub();
    await runStep(context(db.db, [removeFrom("n_rem00001", "all"), after]));
    expect(db.names()).toEqual(["engine_apply"]);
    expect(db.call("engine_apply")).toMatchObject({ p_effect: { kind: "runs_exit", all_others: true }, p_next: { node_id: "n_rem00001", wait: { stop: "REMOVED_BY_STEP" } } });
    const next = stub();
    await runStep(context(next.db, [removeFrom("n_rem00001", "all"), after], { visit_no: 5, wait: { stop: "REMOVED_BY_STEP" } }));
    expect(next.call("engine_stop")).toMatchObject({ p_status: "exited", p_reason: "REMOVED_BY_STEP" });
    expect(next.names()).not.toContain("engine_apply");
  });

  // Task 100 fix round 1 (I1): of two runs started together for one person, the first here ends the other; this run goes on
  test("ending their other runs of this workflow names this workflow and goes on to the next step", async () => {
    const db = stub();
    const ctx = context(db.db, [removeFrom("n_rem00001", "other_runs"), after]);
    await runStep(ctx);
    expect(db.names()).toEqual(["engine_apply"]);
    expect(db.call("engine_apply")).toMatchObject({ p_effect: { kind: "runs_exit", workflow_ids: [ctx.run.workflow_id] }, p_next: { node_id: after.id } });
  });

  test("a workflow switched off after it was read (EN003) fails into the task that names it", async () => {
    const db = stub({ engine_apply: (_args, n) => (n === 1 ? { error: { code: "EN003" } } : {}) }, null, null, reminders);
    await runStep(context(db.db, [startIn("n_add00001"), after]));
    expect(db.rpcs.filter((r) => r.name === "engine_apply").map((r) => r.args.p_effect)).toEqual([
      { kind: "run_start", workflow_id: 9 },
      { kind: "task_create", title: "Could not add them to Reminders: turn it on and give it a 'Started from a contact' trigger", due_at: iso(NOW) },
    ]);
    expect(db.lines.map((l) => l.reason_code)).toEqual(["TARGET_NOT_STARTABLE"]);
  });

  // Task 92-10b (C105, T76 review M4): a workflow that is gone or in Deleted is said as such, never as "turn it on"
  test("a workflow that is gone or in Deleted fails into a task that says so", async () => {
    const trashed = { workflows: () => ({ data: { id: 9, name: "Reminders", enabled: true, deleted_at: "2026-10-01T00:00:00Z", trigger_kinds: ["manual"] } }) };
    for (const [records, code, title] of [
      [{ workflows: () => ({ data: null }) }, "TARGET_GONE", "Could not add them to the other workflow: it no longer exists. Choose another in this step"],
      [trashed, "TARGET_DELETED", "Could not add them to Reminders: it is in Deleted. Restore it, or choose another in this step"],
    ] as const) {
      const db = stub({}, null, null, records);
      await runStep(context(db.db, [startIn("n_add00001"), after]));
      expect(db.rpcs.filter((r) => r.name === "engine_apply").map((r) => r.args.p_effect)).toEqual([{ kind: "task_create", title, due_at: iso(NOW) }]);
      expect(db.lines.map((l) => l.reason_code)).toEqual([code]);
    }
  });

  test("an amount from a field of the wrong kind fails the step in words, and nothing is written (M2)", async () => {
    const records = {
      field_definitions: () => ({ data: [{ key: "visits", type: "number", options: null, required: false }, { key: "deposit", type: "money", options: null, required: false }] }),
      contacts: () => ({ data: { custom: { visits: 10, deposit: 5_000 } } }),
    };
    const db = stub({}, null, null, records);
    await runStep(context(db.db, [{ id: "n_calc0001", type: "action", kind: "calc", params: { object: "contact", field: "visits", op: "add", amount: { field: "deposit" } } }, after]));
    expect(db.names()).toEqual(["engine_stop"]);
    expect(db.call("engine_stop")).toMatchObject({ p_status: "failed", p_reason: "CALC_AMOUNT_TYPE" });
  });

  test("a calculation writes only over the value it read; a field changed since is worked out again on the ladder", async () => {
    const records = {
      field_definitions: () => ({ data: [{ key: "balance", type: "money", options: null, required: false }] }),
      contacts: () => ({ data: { custom: { balance: 12_500 } } }),
    };
    const db = stub({ engine_apply: () => ({ error: { code: "40001" } }) }, null, null, records);
    await runStep(context(db.db, [{ id: "n_calc0001", type: "action", kind: "calc", params: { object: "contact", field: "balance", op: "add", amount: 5_000 } }, after]));
    expect(db.call("engine_apply")).toMatchObject({ p_effect: { kind: "field_set", object: "contact", key: "balance", value: 17_500, expect: 12_500 } });
    expect(db.names()).toEqual(["engine_apply", "engine_hold"]);
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_attempt: 1 });
  });
});

// ---------------------------------------------------------------- email through the client's sender, links and staff notices (Task 21)

describe("email, links and staff notices (Task 21)", () => {
  const SECRET = "unit-step-link-secret-0123456789-abcdef";
  const APP = "https://app.example.test";
  const marketing = (id: string, body = "Spring offer: 20% off."): WorkflowNode => ({ id, type: "action", kind: "send_email", params: { subject: "Spring", body }, purpose: "marketing" });
  const notice = (to: unknown = "owners_and_admins"): WorkflowNode => ({ id: "n_note0001", type: "action", kind: "internal_notice", params: { to } });
  const sent = () => email.send.mock.calls.map((c) => (c as unknown as [Record<string, unknown>])[0]);
  const withUpsert = (db: ReturnType<typeof stub>, answer: () => { error: { code: string } | null }) => {
    const upserts: { table: string; row: Record<string, unknown> }[] = [];
    (db.db as unknown as { upsert: unknown }).upsert = async (table: string, row: Record<string, unknown>) => {
      upserts.push({ table, row });
      return answer();
    };
    return upserts;
  };
  const reset = () => {
    email.send.mockReset();
    email.send.mockImplementation(async () => ({ providerId: "p-1" }));
  };

  beforeEach(() => {
    vi.stubEnv("LINK_TOKEN_SECRET", SECRET);
    vi.stubEnv("APP_URL", APP);
    reset();
  });
  afterEach(() => vi.unstubAllEnvs());

  test("a marketing email carries the one-click unsubscribe headers and the footer line; a transactional one neither", async () => {
    const db = stub();
    await runStep(context(db.db, [marketing("n_mail0001"), after]));
    const [out] = sent();
    const link = /Unsubscribe: (\S+)$/.exec(String(out!.body))![1]!;
    expect(link).toMatch(new RegExp(`^${APP}/u/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43}$`));
    expect(out).toMatchObject({ clientId: 3, to: "ana@example.test", subject: "Spring", body: `Spring offer: 20% off.\n\nUnsubscribe: ${link}` });
    expect(out!.headers).toEqual({ "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    // the text engine_begin stores (its trigger keeps [unsubscribe link], EN95) is the one sent
    expect(db.call("engine_begin")).toMatchObject({ p_send: { purpose: "marketing", body: `Spring offer: 20% off.\n\nUnsubscribe: ${link}` } });

    reset();
    await runStep(context(stub().db, [mail("n_mail0001"), after]));
    expect(sent()[0]!.headers).toBeUndefined();
    expect(sent()[0]!.body).toBe("Thanks, Ana.");
  });

  test("{{review.link}} is the tracked /r/ link (it needs the client's review link) and {{unsubscribe.link}} the /u/ one", async () => {
    const db = stub();
    const ctx = context(db.db, [mail("n_mail0001", "Review us: {{review.link}} or stop: {{unsubscribe.link}}"), after]);
    await runStep({ ...ctx, client: { ...ctx.client, reviewUrl: "https://g.page/r/example" } });
    expect(String(sent()[0]!.body)).toMatch(new RegExp(`^Review us: ${APP}/r/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43} or stop: ${APP}/u/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43}$`));

    reset();
    const none = stub();
    await runStep(context(none.db, [mail("n_mail0001", "Review us: {{review.link}}"), after]));
    expect(sent()).toEqual([]);
    expect(none.lines.map((l) => [l.reason_code, l.detail])).toEqual([["MISSING_VALUE", { key: "review.link" }]]);
  });

  // Task SEC-1 fix round 1 (I1): a link past its 30 days is never issued again by a workflow (the database refuses it, PY004): the step
  // fails with LINK_EXPIRED, in plain words in the run log, and nothing goes out
  test("{{invoice.link}} of an invoice whose link expired fails the step (LINK_EXPIRED) and sends nothing", async () => {
    const paid = { id: 31, contact_id: 4, opportunity_id: null, provider: "manual", provider_invoice_id: null, kind: "invoice", status: "paid", total_cents: 50000, amount_paid_cents: 50000, due_on: "2026-09-01", hosted_url: null };
    const db = stub(
      { link_key: () => ({ data: "ab".repeat(32), error: null }), invoice_issue_token: () => ({ data: null, error: { code: "PY004" } }) },
      null,
      null,
      { invoices: () => ({ data: paid, error: null }) },
    );
    await runStep(context(db.db, [mail("n_mail0001", "Your receipt: {{invoice.link}}"), after], { subject_type: "invoice", subject_id: 31 }));
    expect(sent()).toEqual([]);
    expect(db.names()).not.toContain("engine_begin");
    expect(db.lines.map((l) => l.reason_code)).toEqual(["LINK_EXPIRED"]);
    expect(reasonText("LINK_EXPIRED")).toBe("the customer's link has expired (30 days after it was paid or closed); an owner or admin can make a new link");
  });

  test("without APP_URL or the link secret, a link fails the step closed: APP_URL_MISSING, LINK_SECRET_MISSING", async () => {
    for (const [name, code] of [["APP_URL", "APP_URL_MISSING"], ["LINK_TOKEN_SECRET", "LINK_SECRET_MISSING"]] as const) {
      reset();
      vi.stubEnv(name, "");
      const db = stub();
      await runStep(context(db.db, [marketing("n_mail0001"), after]));
      expect(sent(), code).toEqual([]);
      expect(db.names(), code).not.toContain("engine_begin");
      expect(db.lines.map((l) => l.reason_code), code).toEqual([code]);
      vi.stubEnv("APP_URL", APP);
      vi.stubEnv("LINK_TOKEN_SECRET", SECRET);
    }
  });

  test("with no sender handed in, the client's settings choose it: Gmail reads the client's Google connection, another sender is missing", async () => {
    const gmail = stub();
    await runStep({ ...context(gmail.db, [mail("n_mail0001"), after]), providers: {} });
    // no Google connection row: Gmail waits for the owner (auth), held for the Google connection
    expect(gmail.call("engine_hold")).toMatchObject({ p_reason: "CONNECTION_INVALID", p_detail: { provider: "google", code: "GOOGLE_NOT_CONNECTED" } });

    const other = stub();
    const ctx = context(other.db, [mail("n_mail0001"), after]);
    await runStep({ ...ctx, providers: {}, client: { ...ctx.client, settings: { ...settings, email_provider: "microsoft" } } });
    expect(other.names()).not.toContain("engine_begin");
    expect(other.lines.map((l) => l.reason_code)).toEqual(["CONNECTION_MISSING"]);
  });

  test("Gmail's daily limit holds the step until the next day in the client's zone, on the bounded ladder", async () => {
    email.send.mockImplementation(() => Promise.reject(new ProviderError("GMAIL_DAILY_LIMIT", 429, true, null)));
    const db = stub();
    await runStep(context(db.db, [mail("n_mail0001"), after])); // 15:00 UTC is 10:00 in Chicago: the next day starts at 05:00 UTC
    expect(db.call("engine_hold")).toMatchObject({ p_reason: "GMAIL_DAILY_LIMIT", p_attempt: 1, p_until: "2026-10-13T05:00:00.000Z", p_detail: { code: "GMAIL_DAILY_LIMIT" } });
    const last = stub();
    await runStep(context(last.db, [mail("n_mail0001"), after], { attempt: 6 }));
    expect(last.call("engine_stop")).toMatchObject({ p_status: "failed", p_reason: "RATE_LIMIT", p_detail: { code: "GMAIL_DAILY_LIMIT" } });
  });

  // Task 58 (carries 8, 11): Resend takes the step's idempotency key, so an unclear outcome is tried again under it within 24 hours (never
  // unknown), and its quotas wait for midnight UTC or the next month, released (nothing was sent)
  test("Resend: an unclear outcome is tried again under the step's key within 24 hours, and its quotas wait for their reset", async () => {
    const resend = { ...settings, email_provider: "resend" } as Tables<"messaging_settings">;
    const onResend = (db: ScopedDb, run: Partial<Tables<"enrollments">> = {}) => {
      const ctx = context(db, [mail("n_mail0001"), after], run);
      return { ...ctx, client: { ...ctx.client, settings: resend } };
    };
    email.send.mockImplementation(() => Promise.reject(new ProviderError("RESEND_HTTP_500", 500, true, null)));
    const retried = stub();
    await runStep(onResend(retried.db));
    expect(email.send).toHaveBeenLastCalledWith(expect.objectContaining({ idempotencyKey: "trifecta-step-11-n_mail0001-4" }));
    expect(retried.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_release: true });
    // past the key's 24 hours (less the 1-hour margin) from its first reached try, a try that may have gone is unknown, and the run goes on
    const late = stub();
    await runStep(onResend(late.db, { attempt: 4, first_failed_at: iso(NOW - 60_000), wait: { key_first_at: iso(NOW - 23 * 3_600_000 + 500) } }));
    expect(late.names()).not.toContain("engine_hold");
    expect(late.call("engine_finish")).toMatchObject({ p_status: "unknown", p_error_code: "RESEND_HTTP_500", p_next: { node_id: "n_after001" } });
    // Gmail has no key: the same failure is unknown at once
    const gmail = stub();
    await runStep(context(gmail.db, [mail("n_mail0001"), after]));
    expect(gmail.call("engine_finish")).toMatchObject({ p_status: "unknown" });

    email.send.mockImplementation(() => Promise.reject(new ProviderError("RESEND_DAILY_QUOTA", 429, true, null)));
    const daily = stub();
    await runStep(onResend(daily.db));
    expect(daily.call("engine_hold")).toMatchObject({ p_reason: "RESEND_DAILY_QUOTA", p_until: "2026-10-13T00:00:00.000Z", p_release: true });
    email.send.mockImplementation(() => Promise.reject(new ProviderError("RESEND_MONTHLY_QUOTA", 429, true, null)));
    const monthly = stub();
    await runStep(onResend(monthly.db));
    expect(monthly.call("engine_hold")).toMatchObject({ p_reason: "RESEND_MONTHLY_QUOTA", p_until: "2026-11-01T00:00:00.000Z", p_release: true });
    email.send.mockImplementation(async () => ({ providerId: "p-1" }));
  });

  // Review C1 (fix round 1): the 24 hours count from the first try that may have reached Resend, kept on the run (wait.key_first_at)
  // across any hold until the step ends, and are checked at send time, so a send window, closed day, reconnect or quota hold can never
  // make a later try send under an expired key
  test("Resend: a try that may have gone keeps its time, and a later try past the key's 24 hours is unknown and never sent", async () => {
    const resend = { ...settings, email_provider: "resend" } as Tables<"messaging_settings">;
    const onResend = (db: ScopedDb, run: Partial<Tables<"enrollments">> = {}) => {
      const ctx = context(db, [mail("n_mail0001"), after], run);
      return { ...ctx, client: { ...ctx.client, settings: resend } };
    };
    // a reached 500: the hold keeps the time the key first reached Resend
    email.send.mockImplementation(() => Promise.reject(new ProviderError("RESEND_HTTP_500", 500, true, null)));
    const first = stub();
    await runStep(onResend(first.db));
    expect(first.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_key_first_at: iso(NOW) });
    // a refusal that did nothing (a 429, a 401) keeps none
    email.send.mockImplementation(() => Promise.reject(new ProviderError("RESEND_RATE_LIMIT", 429, true, null)));
    const refused = stub();
    await runStep(onResend(refused.db));
    expect(refused.call("engine_hold")).toMatchObject({ p_reason: "RATE_LIMIT", p_key_first_at: null });

    // later, after a send window or closed day hold of more than 24 hours: no send, the step is unknown, the run goes on
    email.send.mockClear();
    email.send.mockImplementation(async () => ({ providerId: "p-1" }));
    const late = stub();
    await runStep(onResend(late.db, { wait: { key_first_at: iso(NOW - 25 * 3_600_000) } }));
    expect(email.send).not.toHaveBeenCalled();
    expect(late.call("engine_finish")).toMatchObject({ p_status: "unknown", p_error_code: "IDEMPOTENCY_KEY_EXPIRED", p_next: { node_id: "n_after001" } });
    // within 23 hours (the margin is 1 hour) it sends once, under the same key
    const soon = stub();
    await runStep(onResend(soon.db, { wait: { key_first_at: iso(NOW - 22 * 3_600_000) } }));
    expect(email.send).toHaveBeenCalledTimes(1);
    expect(email.send).toHaveBeenLastCalledWith(expect.objectContaining({ idempotencyKey: "trifecta-step-11-n_mail0001-4" }));
    expect(soon.call("engine_finish")).toMatchObject({ p_status: "done" });
    // a reached failure past the margin is unknown at once, never held for another try
    email.send.mockImplementation(() => Promise.reject(new ProviderError("RESEND_HTTP_500", 500, true, null)));
    const edge = stub();
    await runStep(onResend(edge.db, { attempt: 1, first_failed_at: iso(NOW - 60_000), wait: { key_first_at: iso(NOW - 23 * 3_600_000 + 500) } }));
    expect(edge.names()).not.toContain("engine_hold");
    expect(edge.call("engine_finish")).toMatchObject({ p_status: "unknown", p_error_code: "RESEND_HTTP_500" });
    email.send.mockImplementation(async () => ({ providerId: "p-1" }));
  });

  // Fix round 2: a try that may have reached Resend, then the owner switches the sender to Gmail: Gmail cannot know Resend's key, so the
  // next try is unknown and never sent
  test("a sender switch after a try that may have gone through Resend is unknown, never sent through the new sender", async () => {
    const resend = { ...settings, email_provider: "resend" } as Tables<"messaging_settings">;
    email.send.mockImplementation(() => Promise.reject(new ProviderError("RESEND_HTTP_500", 500, true, null)));
    const first = stub();
    const ctx = context(first.db, [mail("n_mail0001"), after]);
    await runStep({ ...ctx, client: { ...ctx.client, settings: resend } });
    expect(first.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_key_first_at: iso(NOW) });
    // the owner chose Gmail meanwhile (the run's wait keeps the key's time)
    email.send.mockClear();
    email.send.mockImplementation(async () => ({ providerId: "p-1" }));
    const next = stub();
    await runStep(context(next.db, [mail("n_mail0001"), after], { wait: { key_first_at: iso(NOW - 60_000) } }));
    expect(email.send).not.toHaveBeenCalled();
    expect(next.call("engine_finish")).toMatchObject({ p_status: "unknown", p_error_code: "SENDER_CHANGED", p_next: { node_id: "n_after001" } });
  });

  // Review M1: Resend refused the key because an earlier try with it had another body: that try may have gone, so the step is unknown
  test("Resend: a key used before with another body is unknown and the run goes on, with no on_fail", async () => {
    const resend = { ...settings, email_provider: "resend" } as Tables<"messaging_settings">;
    email.send.mockImplementation(() => Promise.reject(new ProviderError("RESEND_KEY_REUSED", 409, true, null)));
    const db = stub();
    const ctx = context(db.db, [mail("n_mail0001"), after]);
    await runStep({ ...ctx, client: { ...ctx.client, settings: resend } });
    expect(db.call("engine_finish")).toMatchObject({ p_status: "unknown", p_error_code: "RESEND_KEY_REUSED", p_next: { node_id: "n_after001" } });
    expect(db.names()).not.toContain("engine_apply");
    email.send.mockImplementation(async () => ({ providerId: "p-1" }));
  });

  test("a staff notice makes its task, then emails the members engine_begin checked, with no gate", async () => {
    const db = stub(
      {
        engine_owners_and_admins: () => ({ data: ["11111111-1111-1111-1111-111111111111", "55555555-5555-5555-5555-555555555555"] }),
        engine_begin: () => ({ data: { go: true, step_run_id: 7, message_id: 70, first_sms: false, to: ["d@example.test", "m@example.test"] } }),
      },
      null,
      null,
      { workflows: () => ({ data: { name: "New leads" } }) },
    );
    const upserts = withUpsert(db, () => ({ error: null }));
    await runStep(context(db.db, [notice(), after]));
    const begun = db.call("engine_begin")!.p_send as Record<string, unknown>;
    expect(begun).toMatchObject({ channel: "email", purpose: "internal", to_user_ids: ["11111111-1111-1111-1111-111111111111", "55555555-5555-5555-5555-555555555555"] });
    expect(begun.subject).toBe('Notice from the workflow "New leads"');
    expect(begun.body).toBe(`The workflow "New leads" for Northside asks the team to follow up. A task was added for it.\n\nOpen it: ${APP}/clients/3/contacts/21\n`);
    expect(upserts).toEqual([
      { table: "tasks", row: { contact_id: 21, opportunity_id: null, title: 'Follow up: the workflow "New leads" asked the team', due_at: iso(NOW), assignee_user_id: null, engine_key: "notice:11:n_note0001:4" } },
    ]);
    expect(sent()).toEqual([
      { clientId: 3, to: "d@example.test", subject: begun.subject, body: begun.body },
      { clientId: 3, to: "m@example.test", subject: begun.subject, body: begun.body },
    ]);
    expect(db.call("engine_finish")).toMatchObject({ p_status: "done", p_provider_ref: "p-1", p_next: { node_id: "n_after001" } });
    expect(db.names()).not.toContain("engine_hold");
  });

  test("a notice to one person assigns the task to them; with no email sender it is the task alone", async () => {
    const db = stub({}, null, null, { workflows: () => ({ data: { name: "New leads" } }) });
    const upserts = withUpsert(db, () => ({ error: null }));
    const ctx = context(db.db, [notice({ user_id: "55555555-5555-5555-5555-555555555555" }), after]);
    await runStep({ ...ctx, providers: {}, client: { ...ctx.client, settings: { ...settings, email_provider: null } } });
    expect(db.call("engine_begin")).toMatchObject({ p_send: null });
    expect(upserts[0]!.row).toMatchObject({ assignee_user_id: "55555555-5555-5555-5555-555555555555" });
    expect(sent()).toEqual([]);
    expect(db.call("engine_finish")).toMatchObject({ p_status: "done" });
  });

  test("at most once (carry 2): a database error before any email left retries; one after an email left is unknown, never sent again", async () => {
    const answers = {
      engine_owners_and_admins: () => ({ data: ["11111111-1111-1111-1111-111111111111"] }),
      engine_begin: () => ({ data: { go: true, step_run_id: 7, message_id: 70, first_sms: false, to: ["d@example.test", "m@example.test"] } }),
    };
    const records = { workflows: () => ({ data: { name: "New leads" } }) };
    const before = stub(answers, null, null, records);
    withUpsert(before, () => ({ error: { code: "40001" } }));
    await runStep(context(before.db, [notice(), after]));
    expect(sent()).toEqual([]);
    expect(before.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_attempt: 1, p_detail: { code: "DB_40001" }, p_release: true });

    for (const failure of [new DbError("record the second email", "40001"), new ProviderError("GMAIL_UNREACHABLE", null, false, null)]) {
      reset();
      email.send.mockImplementationOnce(async () => ({ providerId: "p-1" })).mockImplementationOnce(() => Promise.reject(failure));
      const afterSend = stub(answers, null, null, records);
      withUpsert(afterSend, () => ({ error: null }));
      await runStep(context(afterSend.db, [notice(), after]));
      expect(sent()).toHaveLength(2);
      expect(afterSend.call("engine_finish")).toMatchObject({ p_status: "unknown", p_next: { node_id: "n_after001" } });
      expect(afterSend.names()).not.toContain("engine_hold");
    }
  });
});

// Task 92-8 fix round 1 (review I-1): a message whose "tag when it goes" has no room (the contact has 50 tags) is held, and staff get one
// task per contact saying so; the tag rides to engine_begin with the message
test("a message held because the contact's tags are full holds TAGS_FULL and makes the tags task", async () => {
  const db = stub({ engine_begin: () => ({ data: { go: false, decision: "hold", reason: "TAGS_FULL", until: "2026-10-13 15:00:00+00", fallback: "task", first_sms: false } }) });
  const upserts: { table: string; row: Record<string, unknown> }[] = [];
  (db.db as unknown as { upsert: unknown }).upsert = async (table: string, row: Record<string, unknown>) => {
    upserts.push({ table, row });
    return { error: null };
  };
  const ask: WorkflowNode = { id: "n_ask00001", type: "action", kind: "send_email", params: { subject: "Hi", body: "Thanks", tag_when_sent: "review_requested" }, purpose: "transactional" };
  await runStep(context(db.db, [ask]));
  expect(db.call("engine_begin")).toMatchObject({ p_send: { tag: "review_requested" } });
  expect(db.call("engine_hold")).toMatchObject({ p_reason: "TAGS_FULL", p_until: "2026-10-13 15:00:00+00" });
  expect(upserts).toEqual([
    { table: "tasks", row: { contact_id: 21, title: "Ana has 50 tags, the most a contact can hold. Remove one so this message can go.", due_at: iso(NOW), engine_key: "tags_full:21" } },
  ]);
});

// ---------------------------------------------------------------- Task C200 fix round 1: the change links in a message

describe("the change links in a message (Task C200 fix round 1)", () => {
  const forAppointment = { subject_type: "appointment", subject_id: 9 } as const;
  const visit = {
    appointments: (filters: Record<string, unknown>) => ({
      data: filters.id === 9 ? { id: 9, contact_id: 21, title: "Visit", starts_at: iso(NOW + 3 * 86_400_000), ends_at: iso(NOW + 3 * 86_400_000 + 3_600_000), status: "booked", source: "booking_page", external_id: null } : null,
    }),
  };
  const states = (reschedule: string, cancel: string) => () => ({ data: { reschedule, cancel } });
  const linked = (id: string, body: string): WorkflowNode => ({ id, type: "action", kind: "send_email", params: { subject: "Your visit", body }, purpose: "transactional" });
  const text = (id: string, body: string): WorkflowNode => ({ id, type: "action", kind: "send_sms", params: { body }, purpose: "transactional" });

  beforeEach(() => {
    vi.stubEnv("LINK_TOKEN_SECRET", "unit-step-link-secret-0123456789-abcdef");
    vi.stubEnv("APP_URL", "https://app.example.test");
    email.send.mockReset();
    email.send.mockImplementation(async () => ({ providerId: "p-1" }));
    sms.send.mockReset();
    sms.send.mockImplementation(async () => ({ providerId: "p-2" }));
  });
  afterEach(() => vi.unstubAllEnvs());

  // M1: the open link's token could not be written (a short outage): the email never goes without it, the run takes the retry ladder
  test("a refused read of the change states or write of the change token holds the step on the ladder, and nothing is sent", async () => {
    const body = "See you soon.\nTo pick a new time online: {{appointment.reschedule_link}}";
    for (const answers of [
      { booking_change_states: () => ({ error: { code: "40001" } }) } as Record<string, () => Answer>,
      { booking_change_states: states("open", "open"), booking_change_issue: () => ({ error: { code: "40001" } }) },
    ]) {
      const db = stub(answers, null, null, visit);
      await runStep(context(db.db, [linked("n_mail0001", body), after], forAppointment));
      expect(email.send).not.toHaveBeenCalled();
      expect(db.names()).not.toContain("engine_begin");
      expect(db.call("engine_hold")).toMatchObject({ p_reason: "TRANSIENT", p_attempt: 1, p_detail: { code: "40001" } });
    }
  });

  // M2 (EN422): a message whose every line was a closed change link's sentence is skipped with its reason, never sent empty
  test("a message left with nothing once the closed links' sentences drop is skipped, with a line that says so", async () => {
    for (const node of [linked("n_mail0001", "To pick a new time online: {{appointment.reschedule_link}}\nTo cancel online: {{appointment.cancel_link}}"), text("n_text0001", "Pick a new time here: {{appointment.reschedule_link}}")]) {
      const db = stub({ booking_change_states: states("closed", "expired") }, null, null, visit);
      await runStep(context(db.db, [node, after], forAppointment));
      expect(email.send).not.toHaveBeenCalled();
      expect(sms.send).not.toHaveBeenCalled();
      expect(db.names()).not.toContain("engine_begin");
      expect(db.lines).toEqual([expect.objectContaining({ kind: "skipped", reason_code: "NOTHING_LEFT" })]);
      expect(db.call("engine_apply")).toMatchObject({ p_next: { node_id: "n_after001" } });
    }
    // one line left: it goes, without the closed one
    const db = stub({ booking_change_states: states("closed", "expired") }, null, null, visit);
    await runStep(context(db.db, [linked("n_mail0001", "See you soon.\nTo cancel online: {{appointment.cancel_link}}"), after], forAppointment));
    expect(email.send.mock.calls.map((c) => (c as unknown as [{ body: string }])[0].body)).toEqual(["See you soon."]);
  });
});

// ---------------------------------------------------------------- the funding footer (Task F1-1, funding spec §9)

describe("a funding client's email carries its footer (Task F1-1)", () => {
  const SECRET = "unit-step-link-secret-0123456789-abcdef";
  const APP = "https://app.example.test";
  const FOOTER = "Trifecta Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100";
  const news = (id: string): WorkflowNode => ({ id, type: "action", kind: "send_email", params: { subject: "News", body: "Our office hours changed." }, purpose: "marketing" });
  const sent = () => email.send.mock.calls.map((c) => (c as unknown as [Record<string, unknown>])[0]);
  const owners = { engine_owners_and_admins: () => ({ data: ["u-1", "u-2"] }) };
  const funding = (db: ScopedDb, nodes: WorkflowNode[], footer: string | null, packKey = "funding"): StepContext => {
    const ctx = context(db, nodes);
    return { ...ctx, statusOnly: true, client: { ...ctx.client, packKey, footer } };
  };
  beforeEach(() => {
    vi.stubEnv("LINK_TOKEN_SECRET", SECRET);
    vi.stubEnv("APP_URL", APP);
    email.send.mockReset();
    email.send.mockImplementation(async () => ({ providerId: "p-1" }));
  });
  afterEach(() => vi.unstubAllEnvs());

  test("a transactional email ends with the footer, in the sent text and the stored copy", async () => {
    const db = stub(owners);
    await runStep(funding(db.db, [mail("n_mail0001"), after], FOOTER));
    expect(sent()[0]!.body).toBe(`Thanks, Ana.\n\n${FOOTER}`);
    expect(db.call("engine_begin")).toMatchObject({ p_send: { purpose: "transactional", body: `Thanks, Ana.\n\n${FOOTER}` } });
    expect(db.names()).not.toContain("notification_add");
  });

  test("a marketing email keeps its unsubscribe line, and the footer comes last", async () => {
    const db = stub(owners);
    await runStep(funding(db.db, [news("n_mail0001"), after], FOOTER));
    const [head, unsubscribe, last] = String(sent()[0]!.body).split("\n\n");
    expect([head, last]).toEqual(["Our office hours changed.", FOOTER]);
    expect(unsubscribe).toMatch(new RegExp(`^Unsubscribe: ${APP}/u/[A-Za-z0-9_.-]+$`));
  });

  test("with no address a transactional email still goes, without the line, and the owners and admins are told once a day", async () => {
    const db = stub(owners);
    await runStep(funding(db.db, [mail("n_mail0001"), after], null));
    expect(sent()[0]!.body).toBe("Thanks, Ana.");
    expect(db.rpcs.filter((r) => r.name === "notification_add").map((r) => r.args.p_engine_key)).toEqual(["funding-footer:2026-10-12:u-1", "funding-footer:2026-10-12:u-2"]);
    expect(db.call("engine_finish")).toMatchObject({ p_status: "done" });
    // fix round 1 (EN652, review m1): told once the email went, after the gate's answer and the send
    expect(db.names().indexOf("notification_add")).toBeGreaterThan(db.names().indexOf("engine_begin"));
  });

  test("an email the gate blocks raises nothing (review m1)", async () => {
    const blocked = stub({ ...owners, engine_begin: () => ({ data: { go: false, step_run_id: 7, decision: "block", reason: "DND", fallback: "none" } }) });
    await runStep(funding(blocked.db, [mail("n_mail0001"), after], null));
    expect(email.send).not.toHaveBeenCalled();
    expect(blocked.names()).not.toContain("notification_add");
  });

  // fix round 2 (EN655, re-review R-m1): the gate let it go but the provider refused it, so nothing went: nobody is told
  test("an email the provider refuses after the gate let it go raises nothing", async () => {
    email.send.mockImplementation(async () => Promise.reject(new ProviderError("GMAIL_HTTP_400", 400, true, null)));
    const db = stub(owners);
    await runStep(funding(db.db, [mail("n_mail0001"), after], null));
    expect(email.send).toHaveBeenCalledTimes(1);
    expect(db.names()).toContain("engine_begin");
    expect(db.names()).not.toContain("notification_add");
  });

  test("with no address a marketing email is refused with FN001 and fails into its task; nothing is sent", async () => {
    const db = stub(owners);
    await runStep(funding(db.db, [news("n_mail0001"), after], null));
    expect(email.send).not.toHaveBeenCalled();
    expect(db.names()).not.toContain("engine_begin");
    expect(db.lines).toEqual([expect.objectContaining({ kind: "step_failed", reason_code: "FN001" })]);
    expect(db.call("engine_apply")).toMatchObject({ p_effect: { kind: "task_create", title: `Email not sent: ${reasonText("FN001")}. Contact them another way.` } });
  });

  test("credit repair and every other client are as before: no footer, no alert, no refusal", async () => {
    for (const packKey of ["credit-repair", "hvac"]) {
      email.send.mockClear();
      const db = stub(owners);
      await runStep(funding(db.db, [news("n_mail0001"), after], null, packKey));
      expect(String(sent()[0]!.body), packKey).toMatch(/^Our office hours changed\.\n\nUnsubscribe: \S+$/);
      expect(db.names(), packKey).not.toContain("notification_add");
    }
  });
});
