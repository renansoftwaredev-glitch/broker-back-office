// Task F1-3b (funding spec §16.1 step 4, §16.3, §16.5, §16.6, §18.4; C404): the statement worker's steps with a mocked model and a fake
// database (no key, no network, no Supabase): the claim, the held read's key, the file unsealed in memory, the checks before the call, the
// reader's block rule, one call, the cost added right after it, the summary saved, or the read failed with its code, its cost and the
// retry rule (only retryable errors, 3 tries at 1, 5 and 15 minutes). The SQL side is supabase/tests/funding_statements.test.sql.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { APIError } from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { checkAnswer, STATEMENT_TIMEOUT_MS, timeoutUsage } from "@/lib/ai/statement";
import { AiError } from "@/lib/ai/step";
import { CODE_MESSAGES } from "@/lib/actions/common";
import type { Database } from "@/lib/database.types";
import { checkPdf } from "@/lib/funding/statement-scan";
import { failureCode, RETRY_MINUTES, retryAt, runStatementWorker } from "@/lib/funding/statement-server";
import { payeeWords, READ_WORDS, summarizeRead, verifyPayees } from "@/lib/funding/statements";
import { seal, toBase64 } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { newWrappedKey } from "@/lib/vault/server";

process.env.VAULT_KEK_V1 ??= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");

const DIR = "tests/fixtures/statements";
const fixture = (name: string) => new Uint8Array(readFileSync(`${DIR}/${name}`));
const truth = (name: string) => JSON.parse(readFileSync(`${DIR}/${name}.json`, "utf8")) as { answer: unknown; pages: number };
const CLIENT = 3;
const DOC = 11;
const READ = { id: 7, client_id: CLIENT, opportunity_id: 9, vault_document_id: DOC, attempts: 1, lender_hub: true };
const MINUTE = 60_000;

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- fakes

type Call = { name: string; args?: unknown };
type Fake = {
  read?: Partial<typeof READ> | null;
  file?: Uint8Array;
  key?: "gone" | "bad";
  facts?: { used_microcents: number; cap_cents: number; ai_off?: boolean; jobs_off?: string[] };
  elsewhere?: { id: number }[];
  storageDown?: boolean;
};

let sealedKey: { dataKey: Uint8Array; wrapped: Uint8Array; version: string };
beforeAll(async () => {
  sealedKey = await newWrappedKey();
});

// The service-role client as the worker uses it: rpc, one table read (the same file on another deal) and the vault bucket's download.
async function fakeAdmin(fake: Fake = {}) {
  const calls: Call[] = [];
  const file = fake.file ?? fixture("basic-table.pdf");
  const sealed = await seal(sealedKey.dataKey, file, documentContext(fake.key === "bad" ? DOC + 1 : DOC, "bank_statement"));
  const key = { storage_path: `${CLIENT}/${randomUUID()}`, wrapped_key: toBase64(sealedKey.wrapped), kek_version: sealedKey.version, class: "bank_statement" };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (name === "statement_read_claim") return { data: fake.read === null ? [] : [{ ...READ, ...fake.read }], error: null };
    if (name === "statement_read_key") return { data: fake.key === "gone" ? [] : [key], error: null };
    if (name === "ai_step_facts") return { data: fake.facts ?? { used_microcents: 0, cap_cents: 2000 }, error: null };
    if (name === "ai_usage_add") return { data: 1, error: null };
    if (name === "ai_run_begin") return { data: 1, error: null }; // AIO-1: the run ledger
    if (name === "ai_run_finish") return { data: true, error: null };
    if (name === "statement_read_save" || name === "statement_read_fail") return { data: true, error: null };
    throw new Error(`unexpected rpc ${name}`);
  };
  const chain: object = new Proxy(
    {},
    {
      get: (_target, prop) =>
        prop === "then"
          ? (resolve: (value: unknown) => void) => {
              calls.push({ name: "read statement_reads" });
              resolve({ data: fake.elsewhere ?? [], error: null });
            }
          : () => chain,
    },
  );
  const admin = {
    rpc,
    from: (table: string) => {
      calls.push({ name: `from ${table}` });
      return chain;
    },
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          calls.push({ name: `download ${bucket}`, args: path === key.storage_path });
          return fake.storageDown ? { data: null, error: { status: 503 } } : { data: new Blob([new Uint8Array(sealed)]), error: null };
        },
      }),
    },
  };
  return { admin: admin as unknown as SupabaseClient<Database>, calls, names: () => calls.map((c) => c.name), arg: (name: string) => calls.find((c) => c.name === name)?.args as Record<string, unknown> };
}

type Body = { model: string; max_tokens: number; messages: { content: { type: string; source?: { data: string } }[] }[] };
// The model: answers `answer` (or throws), recording what it was sent
function fakeModel(answer: (body: Body) => unknown | Promise<unknown>) {
  const sent: { body: Body; options: { timeout: number; maxRetries: number } }[] = [];
  const client = {
    beta: {
      messages: {
        stream: (body: Body, options: { timeout: number; maxRetries: number }) => {
          sent.push({ body, options });
          return { finalMessage: async () => answer(body) };
        },
      },
    },
  } as unknown as Anthropic;
  return { client, sent };
}
const usage = { input_tokens: 17_000, output_tokens: 2_500 };
const answered = (answer: unknown, stop_reason = "end_turn") => ({ model: "claude-sonnet-5-5", stop_reason, content: [{ type: "text", text: JSON.stringify(answer) }], usage });
const costOf = aiCostMicrocents("claude-sonnet-5-5", { input: usage.input_tokens, output: usage.output_tokens });

// ---------------------------------------------------------------- the retry rule and the codes

describe("the retry rule (§16.3: only retryable errors, 3 tries at 1, 5 and 15 minutes)", () => {
  it("waits 1, 5 and 15 minutes after the first, second and third try, then stops", () => {
    const now = Date.parse("2026-11-09T12:00:00Z");
    expect(RETRY_MINUTES).toEqual([1, 5, 15]);
    expect([1, 2, 3, 4].map((attempts) => retryAt(attempts, now))).toEqual([
      new Date(now + 1 * MINUTE).toISOString(),
      new Date(now + 5 * MINUTE).toISOString(),
      new Date(now + 15 * MINUTE).toISOString(),
      null,
    ]);
    expect(retryAt(0, now)).toBeNull();
  });

  it("keeps the plain words' code for a file the API would not take, else the error's code", () => {
    expect(failureCode(new AiError("AI_HTTP_413", 413))).toBe("unreadable");
    expect(failureCode(new AiError("AI_HTTP_400", 400))).toBe("unreadable");
    expect(failureCode(new AiError("AI_REFUSED"))).toBe("AI_REFUSED");
    expect(failureCode(new AiError("AI_HTTP_529", 529))).toBe("AI_HTTP_529");
  });

  it("CODE_MESSAGES holds FN004 to FN008 in the spec's words (§18.4), FN006 as the reader's own refusal", () => {
    expect([CODE_MESSAGES.FN004, CODE_MESSAGES.FN005, CODE_MESSAGES.FN006, CODE_MESSAGES.FN007, CODE_MESSAGES.FN008]).toEqual([
      "Choose bank statements saved on this deal.",
      "The monthly AI limit for this client is reached. Raise it in Sending settings, or type the numbers by hand.",
      "This file is over 60 pages. Upload each statement on its own.",
      "This file was read 12 times in 30 days. Type the numbers by hand, or try again later.",
      "This number changed since the page loaded. Check it again.",
    ]);
    expect(CODE_MESSAGES.FN006).toBe(READ_WORDS.pages);
    expect(CODE_MESSAGES.FN010).toBe("No open link of this deal asks for these items. Ask for them on the client's link first."); // F1-2b's, untouched
  });
});

// ---------------------------------------------------------------- the worker

describe("runStatementWorker", () => {
  it("does nothing when no read is due", async () => {
    const db = await fakeAdmin({ read: null });
    expect(await runStatementWorker({ admin: db.admin })).toEqual({ read: null });
    expect(db.names()).toEqual(["statement_read_claim"]);
  });

  it("reads a held statement in memory: one call, the cost added right after it, then only the summary saved", async () => {
    const log = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "info")];
    const db = await fakeAdmin();
    const model = fakeModel(() => answered(truth("basic-table").answer));
    expect(await runStatementWorker({ admin: db.admin, client: model.client })).toEqual({ read: 7, outcome: "read" });
    expect(db.names()).toEqual([
      "statement_read_claim",
      "statement_read_key",
      "download vault",
      "ai_step_facts",
      "ai_run_begin", // AIO-1: the run ledger around the call
      "ai_run_finish",
      "ai_usage_add", // C404: before any summary
      "from statement_reads",
      "read statement_reads",
      "statement_read_save",
    ]);
    expect(db.arg("statement_read_key")).toEqual({ p_read_id: 7 });
    expect(db.arg("download vault")).toBe(true); // the path the key gave
    expect(db.arg("ai_usage_add")).toEqual({ p_client_id: CLIENT, p_model: "claude-sonnet-5-5", p_cost: costOf });
    // one call: the plain PDF as a base64 document block before the text, at most 240 s, no SDK retries (§16.3)
    expect(model.sent).toHaveLength(1);
    const { body, options } = model.sent[0]!;
    expect(body.model).toBe("claude-sonnet-5-5");
    expect(body.messages[0]!.content.map((c) => c.type)).toEqual(["document", "text"]);
    expect(Buffer.from(body.messages[0]!.content[0]!.source!.data, "base64")).toEqual(Buffer.from(fixture("basic-table.pdf")));
    expect(options.maxRetries).toBe(0);
    expect(options.timeout).toBeGreaterThan(200_000);
    expect(options.timeout).toBeLessThanOrEqual(STATEMENT_TIMEOUT_MS);
    // the summary, as summarizeRead makes it from the checked answer and the file's checks
    const check = await checkPdf(fixture("basic-table.pdf"));
    if (!check.ok) throw new Error("the fixture should read");
    const summary = summarizeRead(checkAnswer(truth("basic-table").answer, check.pageCount)!, check);
    expect(db.arg("statement_read_save")).toEqual({
      p_read_id: 7,
      p_periods: summary.periods,
      p_flags: summary.flags,
      p_usage: { model: "claude-sonnet-5-5", input_tokens: 17_000, output_tokens: 2_500, cost_microcents: costOf, estimated: false, file_sha256: check.sha256, page_count: 2, pages_scanned: [1, 2] },
    });
    for (const spy of log) expect(spy).not.toHaveBeenCalled(); // nothing logged (§16.3)
  });

  it("flags the same file read on another deal of the client (§16.5 Same file twice)", async () => {
    const db = await fakeAdmin({ elsewhere: [{ id: 3 }] });
    await runStatementWorker({ admin: db.admin, client: fakeModel(() => answered(truth("basic-table").answer)).client });
    expect((db.arg("statement_read_save").p_flags as { kind: string }[]).filter((f) => f.kind === "same_file")).toEqual([
      { kind: "same_file", page: null, detail: "Same file twice: this file was also read on another deal of this client." },
    ]);
  });

  it("a refusal fails the read with its cost kept, never retried", async () => {
    const db = await fakeAdmin();
    expect(await runStatementWorker({ admin: db.admin, client: fakeModel(() => answered({}, "refusal")).client })).toEqual({ read: 7, outcome: "failed" });
    expect(db.names()).toEqual(["statement_read_claim", "statement_read_key", "download vault", "ai_step_facts", "ai_run_begin", "ai_run_finish", "ai_usage_add", "statement_read_fail"]);
    expect(db.arg("ai_usage_add")).toEqual({ p_client_id: CLIENT, p_model: "claude-sonnet-5-5", p_cost: costOf });
    expect(db.arg("statement_read_fail")).toMatchObject({ p_read_id: 7, p_code: "AI_REFUSED", p_retry_at: null, p_usage: { cost_microcents: costOf, estimated: false, page_count: 2 } });
  });

  // AIO-1 fix round 1 (review L5): the early stop, before any run, call or cost; item 12: the job's own switch the same way
  it("AI off for the client fails the read with AI001 before any run or call, never retried; Bank statement reading off with its job's code", async () => {
    for (const [facts, code] of [[{ ai_off: true }, "AI001"], [{ jobs_off: ["statement"] }, "AI_JOB_OFF_STATEMENT"]] as [{ ai_off?: boolean; jobs_off?: string[] }, string][]) {
      const db = await fakeAdmin({ facts: { used_microcents: 0, cap_cents: 2000, ...facts } });
      const model = fakeModel(() => answered(truth("basic-table").answer));
      expect(await runStatementWorker({ admin: db.admin, client: model.client })).toEqual({ read: 7, outcome: "failed" });
      expect(db.names()).toEqual(["statement_read_claim", "statement_read_key", "download vault", "ai_step_facts", "statement_read_fail"]);
      expect(db.arg("statement_read_fail")).toMatchObject({ p_read_id: 7, p_code: code, p_retry_at: null, p_usage: null });
      expect(model.sent).toHaveLength(0);
      expect(CODE_MESSAGES[code]).toMatch(/turn it back on in Settings, AI\.$/);
    }
    expect(CODE_MESSAGES.AI_JOB_OFF_STATEMENT).toContain('"Bank statement reading"');
  });

  it("an answer that fails the checks fails the read with its cost (no retry)", async () => {
    const db = await fakeAdmin();
    await runStatementWorker({ admin: db.admin, client: fakeModel(() => answered({ is_bank_statement: true, unreadable_pages: [9], periods: [] })).client });
    expect(db.arg("statement_read_fail")).toMatchObject({ p_code: "AI_BAD_OUTPUT", p_retry_at: null, p_usage: { cost_microcents: costOf } });
  });

  it("a retryable error is tried again 1 minute later, and not after the fourth try", async () => {
    const overloaded = () => {
      throw new APIError(529, { type: "error", error: { type: "overloaded_error" } }, "overloaded", new Headers());
    };
    const before = Date.now();
    const db = await fakeAdmin();
    expect(await runStatementWorker({ admin: db.admin, client: fakeModel(overloaded).client })).toEqual({ read: 7, outcome: "retry" });
    const at = Date.parse(db.arg("statement_read_fail").p_retry_at as string);
    expect(at).toBeGreaterThanOrEqual(before + MINUTE);
    expect(at).toBeLessThanOrEqual(Date.now() + MINUTE);
    expect(db.arg("statement_read_fail")).toMatchObject({ p_code: "AI_HTTP_529", p_usage: null });
    expect(db.names()).not.toContain("ai_usage_add"); // an overloaded answer bills nothing

    const last = await fakeAdmin({ read: { attempts: 4 } });
    expect(await runStatementWorker({ admin: last.admin, client: fakeModel(overloaded).client })).toEqual({ read: 7, outcome: "failed" });
    expect(last.arg("statement_read_fail")).toMatchObject({ p_code: "AI_HTTP_529", p_retry_at: null });
  });

  it("a call with no answer adds the billed estimate (pages x 7,784 + the prompt in, 32,000 out) and is retried (M8)", async () => {
    const db = await fakeAdmin();
    const result = await runStatementWorker({
      admin: db.admin,
      client: fakeModel(() => {
        throw new Error("socket hang up");
      }).client,
    });
    expect(result).toEqual({ read: 7, outcome: "retry" });
    const estimate = timeoutUsage(2);
    expect(db.arg("ai_usage_add")).toEqual({ p_client_id: CLIENT, p_model: "claude-sonnet-5-5", p_cost: estimate.costMicrocents });
    expect(db.arg("statement_read_fail")).toMatchObject({
      p_code: "AI_NO_ANSWER",
      p_usage: { model: "claude-sonnet-5-5", input_tokens: estimate.tokens.input, output_tokens: 32_000, cost_microcents: estimate.costMicrocents, estimated: true },
    });
  });

  it("a 413 fails the read with the plain words' code, not retried", async () => {
    const db = await fakeAdmin();
    await runStatementWorker({
      admin: db.admin,
      client: fakeModel(() => {
        throw new APIError(413, { type: "error", error: { type: "request_too_large" } }, "too large", new Headers());
      }).client,
    });
    expect(db.arg("statement_read_fail")).toMatchObject({ p_code: "unreadable", p_retry_at: null, p_usage: null });
  });

  // C487: Release 8's read on staging (2026-11-11 04:11Z) failed this way. The scan passed (the worker asked ai_step_facts, which comes after
  // it), then the API answered 400 within a second: the read failed "unreadable" with no usage (page count and SHA-256 null, 0 tokens),
  // the same row as a scan refusal, and nothing was logged. The read keeps its words; one line now names the call and the API's own error.
  it("C487: a 400 from the API fails the read as staging's did, and logs one line: the read, the call, the API's error type and message", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = await fakeAdmin();
    const said = "Your credit balance is too low to access the Anthropic API.";
    const result = await runStatementWorker({
      admin: db.admin,
      client: fakeModel(() => {
        throw APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message: said } }, undefined, new Headers({ "request-id": "req_011" }));
      }).client,
    });
    expect(result).toEqual({ read: 7, outcome: "failed" });
    expect(db.names()).toEqual(["statement_read_claim", "statement_read_key", "download vault", "ai_step_facts", "ai_run_begin", "ai_run_finish", "statement_read_fail"]);
    expect(db.arg("statement_read_fail")).toEqual({ p_read_id: 7, p_code: "unreadable", p_usage: null, p_retry_at: null });
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledWith("statement read failed", { read: 7, step: "call", name: "invalid_request_error", message: `AI_HTTP_400: request req_011: ${said}` });
  });

  it("C487: the API's message is logged on one line of at most 200 characters", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const said = `first line\nsecond line ${"x".repeat(300)}`;
    await runStatementWorker({
      admin: (await fakeAdmin()).admin,
      client: fakeModel(() => {
        throw APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message: said } }, undefined, new Headers());
      }).client,
    });
    const { message } = errors.mock.calls[0]![1] as { message: string };
    expect(message.startsWith("AI_HTTP_400: first line second line x")).toBe(true);
    expect(message).toHaveLength(200);
  });

  it("C487: a scan that fails logs one line with the read, the step and the error's name and message, never the file", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const file = new TextEncoder().encode("%PDF-1.7\nACCOUNT 1234567890 not really a pdf");
    const db = await fakeAdmin({ file });
    const model = fakeModel(() => answered(truth("basic-table").answer));
    expect(await runStatementWorker({ admin: db.admin, client: model.client })).toEqual({ read: 7, outcome: "failed" });
    expect(model.sent).toHaveLength(0);
    expect(db.arg("statement_read_fail")).toMatchObject({ p_code: "unreadable", p_retry_at: null });
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledWith("statement read failed", { read: 7, step: "open", name: "InvalidPDFException", message: "Invalid PDF structure." });
    expect(JSON.stringify(errors.mock.calls)).not.toContain("1234567890");
  });

  it("C487: a refusal the file earns (a photo, a locked file) logs nothing", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const name of ["photo.png", "locked.pdf"]) await runStatementWorker({ admin: (await fakeAdmin({ file: fixture(name) })).admin, client: fakeModel(() => ({})).client });
    expect(errors).not.toHaveBeenCalled();
  });

  it.each([
    ["a photo", { file: fixture("photo.png") }, "photo"],
    ["a locked PDF", { file: fixture("locked.pdf") }, "locked"],
    ["over 60 pages (FN006)", { file: fixture("over-60.pdf") }, "FN006"],
    ["the monthly AI limit (FN005, this file's most counted)", { facts: { used_microcents: 2000 * 1_000_000 - 1, cap_cents: 2000 } }, "FN005"],
    ["no lender hub", { read: { lender_hub: false } }, "PL001"],
  ] as const)("refuses %s before any call", async (_what, fake, code) => {
    const db = await fakeAdmin(fake as Fake);
    const model = fakeModel(() => answered(truth("basic-table").answer));
    expect(await runStatementWorker({ admin: db.admin, client: model.client })).toEqual({ read: 7, outcome: "failed" });
    expect(model.sent).toHaveLength(0);
    expect(db.names()).not.toContain("ai_usage_add");
    expect(db.arg("statement_read_fail")).toMatchObject({ p_code: code, p_retry_at: null });
  });

  it("stops when the read is no longer held (no key): nothing downloaded or written", async () => {
    const db = await fakeAdmin({ key: "gone" });
    expect(await runStatementWorker({ admin: db.admin })).toEqual({ read: 7, outcome: "lost" });
    expect(db.names()).toEqual(["statement_read_claim", "statement_read_key"]);
  });

  it("a file store that does not answer is tried again; a key that does not open the file is not", async () => {
    const down = await fakeAdmin({ storageDown: true });
    expect(await runStatementWorker({ admin: down.admin })).toEqual({ read: 7, outcome: "retry" });
    expect(down.arg("statement_read_fail")).toMatchObject({ p_code: "STORAGE" });
    const bad = await fakeAdmin({ key: "bad" });
    expect(await runStatementWorker({ admin: bad.admin })).toEqual({ read: 7, outcome: "failed" });
    expect(bad.arg("statement_read_fail")).toMatchObject({ p_code: "VAULT_KEY", p_retry_at: null });
  });

  it("the test-only base URL refuses to start in production: nothing is called (§16.3)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ANTHROPIC_BASE_URL", "http://127.0.0.1:9");
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    const db = await fakeAdmin();
    try {
      expect(await runStatementWorker({ admin: db.admin })).toEqual({ read: 7, outcome: "failed" });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(db.arg("statement_read_fail")).toMatchObject({ p_code: "AI_NOT_CONFIGURED", p_retry_at: null });
  });
});

// AIO-1 Part B (B16): every payee a fixture's true answer names is on its page's text layer word for word, so the check keeps real names
// (the fixtures are the reader's accuracy set: what a statement prints); a name that is not printed there is dropped
describe("B16: payees checked against their page's text", () => {
  it("keeps every payee the fixtures print, and drops one they do not", async () => {
    let checked = 0;
    for (const name of ["basic-table", "basic-running", "dense", "gap-month", "no-totals", "three-months"]) {
      const check = await checkPdf(fixture(`${name}.pdf`));
      if (!check.ok) throw new Error(`the fixture ${name} should read`);
      const answer = checkAnswer(truth(name).answer, check.pageCount);
      if (!answer) continue; // dense: its truth fails the reader's own answer checks, so no payee of it is ever kept
      const payees = answer.periods.flatMap((p) => p.lender_payments.map((l) => l.payee));
      checked += payees.length;
      const verified = verifyPayees(answer, check.texts);
      expect(verified.answer.periods.flatMap((p) => p.lender_payments.map((l) => l.payee)), name).toEqual(payees);
      expect(verified.flag, name).toBeNull();
      if (payees.length === 0) continue;
      const made = { ...answer, periods: answer.periods.map((p) => ({ ...p, lender_payments: p.lender_payments.map((l) => ({ ...l, payee: "Invented Lending Group" })) })) };
      expect(verifyPayees(made, check.texts).answer.periods.flatMap((p) => p.lender_payments.map((l) => payeeWords(l.payee))), name).toEqual(payees.map(() => "a lender not named on its page"));
    }
    expect(checked).toBeGreaterThan(0);
  });
});
