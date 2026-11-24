// Task F1-3b (funding spec §16, §18.3, §21's integration line): the bank-statement reader end to end against the local Supabase, its Storage
// and the Claude mock (ANTHROPIC_BASE_URL, a test-only key: no test reaches Anthropic or spends money). Statements are uploaded sealed, as the
// vault panel does; Read statements, Read again, discard and confirm run as signed-in members (TOTP, aal2); the worker runs through its route
// (POST with the worker secret) or directly when a test needs its clock. The mock answers each fixture's truth (tests/fixtures/statements).
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { GET, POST } from "@/app/api/statement-worker/route";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { confirmStatementFigure, discardStatementRead, readStatementAgain, readStatements } from "@/lib/actions/statements";
import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { timeoutUsage } from "@/lib/ai/statement";
import { figuresWaiting } from "@/lib/funding/hq";
import { dealPeriods, runStatementWorker, WORKER_BUDGET_MS } from "@/lib/funding/statement-server";
import { proposeFigures } from "@/lib/funding/statements";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";

const SECRET = "statement-worker-secret-for-tests-0123456789";
const DIR = "tests/fixtures/statements";
const USAGE = { input_tokens: 15_000, output_tokens: 2_000 };
const COST = aiCostMicrocents("claude-sonnet-5-5", { input: USAGE.input_tokens, output: USAGE.output_tokens });
const admin = localAdmin();
const paths: string[] = [];
let fx: Fixture;
let clientId = 0;
let pipelineId = 0;
let stageId = 0;
let contactId = 0;
let claude: AnthropicMock;
let staff: Member;

// every fixture's truth by its PDF, as the mock finds it in the request
const truths = new Map<string, unknown>();
for (const file of readdirSync(DIR).filter((f) => f.endsWith(".json"))) {
  const truth = JSON.parse(readFileSync(`${DIR}/${file}`, "utf8")) as { file: string; answer?: unknown };
  if (truth.answer) truths.set(readFileSync(`${DIR}/${truth.file}`).toString("base64"), truth.answer);
}
type Sent = { messages: { content: { source?: { data?: string } }[] }[] };
const answer = (body: Record<string, unknown>, stop_reason = "end_turn") => ({
  status: 200,
  body: {
    id: "msg_statement",
    type: "message",
    role: "assistant",
    model: body.model,
    content: [{ type: "text", text: JSON.stringify(truths.get((body as Sent).messages[0]?.content[0]?.source?.data ?? "") ?? {}) }],
    stop_reason,
    stop_sequence: null,
    usage: USAGE,
  },
});

const as = (member: Member) => {
  session.client = member.client;
};
// a member signed in and verified just now, so the session holds a code (C490: once per sign-in); each press gets its own
const freshOwner = async () => {
  const owner = await fx.owner();
  as(owner);
  return owner;
};

async function deal(name: string): Promise<number> {
  return ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipelineId, stage_id: stageId, contact_id: contactId, name }).select("id").single(), "make a deal").id;
}

// A statement uploaded as the vault panel does: begun, sealed under its row, put through the signed URL, finished.
async function upload(member: Member, opportunityId: number, fixture: string): Promise<number> {
  as(member);
  const plain = new Uint8Array(readFileSync(`${DIR}/${fixture}`));
  const begun = await beginVaultUpload({ client_id: clientId, contact_id: contactId, opportunity_id: opportunityId, class: "bank_statement", mime: "application/pdf", size: plain.length });
  if (!begun.ok) throw new Error(begun.error);
  paths.push(begun.data.path);
  const sealed = await seal(fromBase64(begun.data.key), plain, documentContext(begun.data.id, "bank_statement"));
  const put = await member.client.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, sealed, { contentType: "application/octet-stream" });
  if (put.error) throw new Error(`upload: ${put.error.message}`);
  const done = await finishVaultUpload({ id: begun.data.id });
  if (!done.ok) throw new Error(done.error);
  return begun.data.id;
}

const reads = async (opportunityId: number) =>
  ok(await admin.from("statement_reads").select("id, vault_document_id, status, error_code, attempts, locked_until, model, input_tokens, cost_microcents, cost_estimated, page_count").eq("opportunity_id", opportunityId).order("id"), "read the reads");
const used = async () => (await admin.from("ai_usage").select("cost_microcents").eq("client_id", clientId).maybeSingle()).data?.cost_microcents ?? 0;
const worker = (secret: string | null = SECRET) =>
  POST(new Request("http://localhost/api/statement-worker", { method: "POST", headers: secret ? { authorization: `Bearer ${secret}` } : {} }));

beforeAll(async () => {
  claude = await startAnthropicMock();
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Statements ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId); // every module, the lender hub among them
  pipelineId = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make a pipeline").id;
  stageId = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipelineId, key: "underwriting", name: "Underwriting", position: 1, kind: "open" }).select("id").single(), "make a stage").id;
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Dana" }).select("id").single(), "make a contact").id;
  staff = await fx.member("staff", [clientId]); // no vault grant
});
afterAll(async () => {
  if (paths.length > 0) await admin.storage.from("vault").remove(paths);
  await fx?.cleanup();
  await claude?.close();
});
beforeEach(async () => {
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  vi.stubEnv("WORKER_SECRET", SECRET);
  claude.reply = (body) => answer(body);
  claude.requests.length = 0;
  // reads another test or run left due would take the claim: set them aside (local database only; no API role writes the reads)
  superuserExec("update public.statement_reads set status = 'failed', error_code = 'TEST_SET_ASIDE', locked_until = null where status in ('queued', 'reading')");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("Read statements queues each unread statement of the deal as a logged machine read; without the vault grant nothing is queued", async () => {
  const dealId = await deal("Bakery");
  const owner = await freshOwner();
  const doc = await upload(owner, dealId, "basic-table.pdf");

  as(staff);
  expect(await readStatements({ opportunity_id: dealId })).toEqual({ ok: false, error: "Only owners, admins and staff with the vault grant can do this." });
  as(await freshOwner());
  expect(await readStatements({ opportunity_id: dealId })).toEqual({ ok: true, data: { queued: 1 } });
  expect(await readStatements({ opportunity_id: dealId })).toEqual({ ok: false, error: "Every statement on this deal is read or waiting to be read." });
  expect((await reads(dealId)).map((r) => [r.vault_document_id, r.status])).toEqual([[doc, "queued"]]);
  const log = ok(await admin.from("vault_access_log").select("action, reason, refusal").eq("item_id", doc).eq("item_kind", "document").order("id"), "read the log");
  expect(log).toEqual([
    { action: "upload", reason: null, refusal: null },
    { action: "failed_attempt", reason: null, refusal: "NO_ACCESS" },
    { action: "machine_read", reason: "review", refusal: null },
  ]);
});

test("the worker route reads it in memory: one call, the cost added, the summary saved, nothing written to Storage or disk", async () => {
  expect((await worker(null)).status).toBe(401);
  expect((await worker("wrong-secret")).status).toBe(401);
  expect(GET().status).toBe(405);

  const dealId = await deal("Florist");
  const owner = await freshOwner();
  const doc = await upload(owner, dealId, "basic-table.pdf");
  as(await freshOwner());
  expect(await readStatements({ opportunity_id: dealId, document_ids: [doc] })).toEqual({ ok: true, data: { queued: 1 } });
  const objects = async () => (await admin.storage.from("vault").list(String(clientId), { limit: 1000 })).data?.map((o) => o.name).sort();
  const storedBefore = await objects();
  const usedBefore = await used();

  // C459 (EN722): the worker runs with this test's own empty temp folder (os.tmpdir() reads TMPDIR, TMP and TEMP on each call), so a temp
  // file it or anything it calls writes lands there, and another program's files in the machine's temp folder never count
  const ownTemp = mkdtempSync(join(tmpdir(), "statement-worker-"));
  const temp = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP };
  Object.assign(process.env, { TMPDIR: ownTemp, TMP: ownTemp, TEMP: ownTemp });
  let response: Response;
  try {
    expect(tmpdir()).toBe(ownTemp);
    response = await worker();
  } finally {
    for (const [key, value] of Object.entries(temp)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  expect(response.status).toBe(200);
  const [read] = await reads(dealId);
  expect(await response.json()).toEqual({ read: read!.id, outcome: "read" });
  expect(read).toMatchObject({ status: "read", error_code: null, model: "claude-sonnet-5-5", input_tokens: 15_000, cost_microcents: COST, cost_estimated: false, page_count: 2 });
  expect(claude.requests).toEqual([{ model: "claude-sonnet-5-5" }]);
  expect(await used()).toBe(usedBefore + COST); // ai_usage_add
  const periods = ok(await admin.from("statement_periods").select("opportunity_id, account_last4, period_start, deposits_cents, non_sales_pages, balance_pages").eq("read_id", read!.id), "read the periods");
  expect(periods).toEqual([{ opportunity_id: dealId, account_last4: "1234", period_start: "2026-08-01", deposits_cents: 2_859_738, non_sales_pages: expect.any(Array), balance_pages: expect.any(Array) }]);
  // plaintext only in memory: Storage holds the same sealed objects, and the worker left no file in its temp folder
  expect(await objects()).toEqual(storedBefore);
  expect(readdirSync(ownTemp, { recursive: true })).toEqual([]);
  rmSync(ownTemp, { recursive: true });
  expect(await worker().then((r) => r.json())).toEqual({ read: null }); // nothing more due
});

test("a refusal fails the read with its cost kept; a 413 with the plain words; an overloaded model is tried again a minute later", async () => {
  const dealId = await deal("Bistro");
  const owner = await freshOwner();
  const docs = [await upload(owner, dealId, "basic-running.pdf"), await upload(owner, dealId, "no-totals.pdf"), await upload(owner, dealId, "fee-schedule.pdf")];
  as(await freshOwner());
  expect(await readStatements({ opportunity_id: dealId })).toEqual({ ok: true, data: { queued: 3 } });

  const usedBefore = await used();
  claude.reply = (body) => answer(body, "refusal");
  expect((await worker()).status).toBe(200);
  claude.reply = () => ({ status: 413, body: { type: "error", error: { type: "request_too_large", message: "Request exceeds the maximum allowed number of bytes." } } });
  expect((await worker()).status).toBe(200);
  claude.reply = () => ({ status: 529, body: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } });
  const before = Date.now();
  expect((await worker()).status).toBe(200);

  const [refused, tooLarge, overloaded] = await reads(dealId);
  expect(refused).toMatchObject({ vault_document_id: docs[0], status: "failed", error_code: "AI_REFUSED", cost_microcents: COST });
  expect(tooLarge).toMatchObject({ vault_document_id: docs[1], status: "failed", error_code: "unreadable", cost_microcents: 0 });
  expect(overloaded).toMatchObject({ vault_document_id: docs[2], status: "queued", error_code: "AI_HTTP_529", attempts: 1 });
  expect(Date.parse(overloaded!.locked_until!)).toBeGreaterThanOrEqual(before + 60_000 - 1_000);
  expect(Date.parse(overloaded!.locked_until!)).toBeLessThanOrEqual(Date.now() + 60_000 + 1_000);
  expect(await used()).toBe(usedBefore + COST);
  expect(await worker().then((r) => r.json())).toEqual({ read: null }); // not before its minute
});

test("a call with no answer within the worker's time adds the billed estimate and is tried again (M8)", async () => {
  const dealId = await deal("Bakehouse");
  const owner = await freshOwner();
  await upload(owner, dealId, "basic-table.pdf");
  as(await freshOwner());
  await readStatements({ opportunity_id: dealId });
  claude.reply = async (body) => {
    await new Promise((resolve) => setTimeout(resolve, 9_000));
    return answer(body);
  };
  const usedBefore = await used();
  // the run started long ago: about 5 seconds are left for the call
  expect(await runStatementWorker({ admin, started: Date.now() - (WORKER_BUDGET_MS - 20_000) })).toMatchObject({ outcome: "retry" });
  const estimate = timeoutUsage(2);
  expect((await reads(dealId))[0]).toMatchObject({ status: "queued", error_code: "AI_NO_ANSWER", cost_microcents: estimate.costMicrocents, cost_estimated: true });
  expect(await used()).toBe(usedBefore + estimate.costMicrocents);
}, 40_000);

test("a confirm waits for a save of the same deal in flight, then is refused with FN008 (I5)", async () => {
  const dealId = await deal("Deli");
  const owner = await freshOwner();
  await upload(owner, dealId, "basic-table.pdf");
  as(await freshOwner());
  await readStatements({ opportunity_id: dealId });
  expect((await worker()).status).toBe(200);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const seenAt = new Date().toISOString(); // the page loads the numbers of the first read
  await upload(owner, dealId, "basic-running.pdf");
  as(await freshOwner());
  await readStatements({ opportunity_id: dealId });
  const claimed = ok(await admin.rpc("statement_read_claim"), "claim the second read");
  expect(claimed).toHaveLength(1);

  // the worker's save of the second read, held open for 6 seconds after it takes the deal's lock (the confirm then starts within it, and
  // waits under PostgREST's 8-second statement limit). No periods and no run record: the save writes no row whose foreign key would lock
  // the deal by itself, so only its own lock can make the confirm wait
  const save = promisify(execFile)(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json",
    `do $$ begin perform public.statement_read_save(${claimed[0]!.id}, '[]', '[]', null); perform pg_sleep(6); end $$`]);
  const inFlight = () => (superuserQuery("select count(*)::int as n from pg_stat_activity where state = 'active' and query like '%pg_sleep(6)%' and pid <> pg_backend_pid()") as { n: number }[])[0]!.n;
  let held = 0;
  for (let i = 0; i < 40 && held === 0; i += 1) {
    held = inFlight();
    if (held === 0) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  expect(held).toBe(1);
  const proposed = proposeFigures(await dealPeriods(admin, dealId)).figures.nsfs_90d.value!;
  const started = Date.now();
  expect(await confirmStatementFigure({ opportunity_id: dealId, key: "nsfs_90d", value: proposed, note: "", seen_at: seenAt })).toEqual({ ok: false, error: CODE_MESSAGES.FN008 });
  expect(Date.now() - started).toBeGreaterThan(1_000); // it waited for the save (a confirm that starts after the save ends proves nothing)
  await save;
  expect((await reads(dealId)).map((r) => r.status)).toEqual(["read", "read"]);
}, 40_000);

test("confirm works the proposal out on the server: the browser's corrected flag and proposal are ignored (m6)", async () => {
  const dealId = await deal("Garage");
  const owner = await freshOwner();
  await upload(owner, dealId, "basic-table.pdf");
  as(await freshOwner());
  await readStatements({ opportunity_id: dealId });
  expect((await worker()).status).toBe(200);
  const proposal = proposeFigures(await dealPeriods(admin, dealId)).figures.avg_monthly_deposits.value!;
  expect(proposal).toBeGreaterThan(0);

  as(staff);
  expect(await confirmStatementFigure({ opportunity_id: dealId, key: "avg_monthly_deposits", value: proposal, note: "", seen_at: new Date().toISOString() })).toEqual({
    ok: false,
    error: "Only owners, admins and staff with the vault grant can do this.",
  });
  as(owner);
  const browser = { corrected: true, proposed: 1 } as object; // what a tampered page might add
  expect(await confirmStatementFigure({ opportunity_id: dealId, key: "avg_monthly_deposits", value: proposal, note: "", seen_at: new Date().toISOString(), ...browser })).toEqual({ ok: true, data: { confirmed: true } });
  expect(await confirmStatementFigure({ opportunity_id: dealId, key: "nsfs_90d", value: 4, note: "Two more on page 3", seen_at: new Date().toISOString(), ...browser })).toEqual({ ok: true, data: { confirmed: true } });
  // C471 (Task F1-2h): each confirmation keeps the proposal it was made against, the server's, never the browser's
  const nsfs = proposeFigures(await dealPeriods(admin, dealId)).figures.nsfs_90d.value;
  const figures = ok(await admin.from("statement_figures").select("key, value, corrected, note, proposed").eq("opportunity_id", dealId).order("key"), "read the figures");
  expect(figures).toEqual([
    { key: "avg_monthly_deposits", value: proposal, corrected: false, note: null, proposed: proposal },
    { key: "nsfs_90d", value: 4, corrected: true, note: "Two more on page 3", proposed: nsfs },
  ]);
  const audits = ok(await admin.from("audit_log").select("after").eq("action", "statement.figure_confirmed").eq("object_id", String(dealId)).order("id"), "read the audit");
  expect(audits.map((a) => (a.after as { proposed: number }).proposed)).toEqual([proposal, proposeFigures(await dealPeriods(admin, dealId)).figures.nsfs_90d.value]);
  const custom = ok(await admin.from("opportunities").select("custom").eq("id", dealId).single(), "read the deal").custom as Record<string, unknown>;
  expect([custom.avg_monthly_deposits, custom.nsfs_90d]).toEqual([proposal, 4]);

  // Funding HQ's numbers waiting: four of the six still wait on this deal; a member without the vault grant reads none
  const waiting = await figuresWaiting(owner.client, clientId);
  expect(waiting.deals.find((d) => d.opportunity_id === dealId)).toMatchObject({ name: "Garage", waiting: 4 });
  expect(waiting.files).toBe(waiting.deals.length);
  expect(await figuresWaiting(staff.client, clientId)).toEqual({ files: 0, deals: [] });
});

test("three reads of one deal saved at once give the same numbers as saved one by one", async () => {
  const owner = await freshOwner();
  const files = ["basic-table.pdf", "three-months.pdf", "two-accounts.pdf"];
  const together = await deal("Together");
  for (const file of files) await upload(owner, together, file);
  as(await freshOwner());
  expect(await readStatements({ opportunity_id: together })).toEqual({ ok: true, data: { queued: 3 } });
  const runs = await Promise.all([0, 1, 2].map(() => runStatementWorker({ admin })));
  expect(runs.map((r) => r.outcome)).toEqual(["read", "read", "read"]);

  const alone = await deal("One by one");
  for (const file of files) await upload(owner, alone, file);
  as(await freshOwner());
  expect(await readStatements({ opportunity_id: alone })).toEqual({ ok: true, data: { queued: 3 } });
  for (let i = 0; i < 3; i += 1) expect((await runStatementWorker({ admin })).outcome).toBe("read");

  const numbers = async (dealId: number) => Object.values(proposeFigures(await dealPeriods(admin, dealId)).figures).map((f) => [f.key, f.value]);
  expect(await numbers(together)).toEqual(await numbers(alone));
  expect((await numbers(together)).every(([, value]) => value !== null)).toBe(true);
  // the same files on another deal of the client: each later read carries "Same file twice" (the client-wide SHA-256 check)
  const later = ok(await admin.from("statement_flags").select("kind, detail").in("read_id", (await reads(alone)).map((r) => r.id)).eq("kind", "same_file"), "read the flags");
  expect(later).toHaveLength(3);
}, 60_000);

test("Read again discards the earlier read first (its summaries gone), then queues the file again; discard alone", async () => {
  const dealId = await deal("Cafe");
  const owner = await freshOwner();
  const doc = await upload(owner, dealId, "basic-table.pdf");
  as(await freshOwner());
  await readStatements({ opportunity_id: dealId });
  expect((await worker()).status).toBe(200);
  const [first] = await reads(dealId);
  expect((await dealPeriods(admin, dealId)).length).toBe(1);

  as(staff);
  expect(await readStatementAgain({ read_id: first!.id })).toEqual({ ok: false, error: "Only owners, admins and staff with the vault grant can do this." });
  as(await freshOwner());
  expect(await readStatementAgain({ read_id: first!.id })).toEqual({ ok: true, data: { queued: 1 } });
  expect((await reads(dealId)).map((r) => [r.vault_document_id, r.status])).toEqual([[doc, "discarded"], [doc, "queued"]]);
  expect(await dealPeriods(admin, dealId)).toEqual([]);

  const [, second] = await reads(dealId);
  expect(await discardStatementRead({ read_id: second!.id })).toEqual({ ok: true, data: { discarded: true } });
  expect((await reads(dealId)).map((r) => r.status)).toEqual(["discarded", "discarded"]);
});

// Fix round 1 (EN716, I1): Read again asks for the new read first, and discards the earlier read only when the answer is "already read". A
// refusal leaves the earlier read, its periods and its flags as they were.
test("a refused Read again keeps the earlier read: a stale code, the monthly limit, 12 reads in 30 days, no lender hub", async () => {
  const dealId = await deal("Bakery again");
  const owner = await freshOwner();
  const doc = await upload(owner, dealId, "doctored.pdf");
  as(await freshOwner());
  await readStatements({ opportunity_id: dealId });
  expect((await worker()).status).toBe(200);
  const [first] = await reads(dealId);
  const earlier = async () => ({
    status: (await reads(dealId)).find((r) => r.id === first!.id)!.status,
    periods: ok(await admin.from("statement_periods").select("id").eq("read_id", first!.id), "read the periods").length,
    flags: ok(await admin.from("statement_flags").select("id").eq("read_id", first!.id), "read the flags").length,
  });
  const saved = await earlier();
  expect(saved.status).toBe("read");
  expect(saved.periods).toBeGreaterThan(0);
  expect(saved.flags).toBeGreaterThan(0);

  // a sign-in with no code entered in it (C490: the code is asked once per sign-in): the database answers STEP_UP
  // (supabase/tests/funding_statements_fix.test.sql); here a session
  // that gets that answer, so only the action's order is tested
  const fresh = await freshOwner();
  session.client = new Proxy(fresh.client, {
    get: (target, prop) =>
      prop === "rpc"
        ? (name: string, args: unknown) =>
            name === "statement_read_request" ? Promise.resolve({ data: { ok: false, code: "STEP_UP" }, error: null }) : target.rpc(name as never, args as never)
        : Reflect.get(target, prop),
  });
  expect(await readStatementAgain({ read_id: first!.id })).toEqual({ ok: true, data: { stepUp: true } });
  expect(await earlier()).toEqual(saved);

  // the month's AI limit (FN005)
  as(fresh);
  superuserExec(`insert into public.ai_usage (client_id, month, cost_microcents, calls) values (${clientId}, private.usage_month(${clientId}), 2000000000, 1)
                 on conflict (client_id, month) do update set cost_microcents = 2000000000`);
  expect(await readStatementAgain({ read_id: first!.id })).toEqual({ ok: false, error: CODE_MESSAGES.FN005 });
  expect(await earlier()).toEqual(saved);
  superuserExec(`update public.ai_usage set cost_microcents = 0 where client_id = ${clientId}`);

  // 12 reads of the file in 30 days, the earlier one among them (FN007)
  superuserExec(`insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, discarded_at, requested_at)
                 select ${clientId}, ${dealId}, ${doc}, 'discarded', now(), now() - interval '1 day' from generate_series(1, 11)`);
  expect(await readStatementAgain({ read_id: first!.id })).toEqual({ ok: false, error: CODE_MESSAGES.FN007 });
  expect(await earlier()).toEqual(saved);
  superuserExec(`delete from public.statement_reads where vault_document_id = ${doc} and status = 'discarded'`);

  // the lender hub turned off (PL001)
  ok(await admin.from("client_plans").update({ internal: false }).eq("client_id", clientId).select("client_id"), "turn the lender hub off");
  try {
    expect(await readStatementAgain({ read_id: first!.id })).toEqual({ ok: false, error: CODE_MESSAGES.PL001 });
    expect(await earlier()).toEqual(saved);
  } finally {
    ok(await admin.from("client_plans").update({ internal: true }).eq("client_id", clientId).select("client_id"), "turn the lender hub on");
  }

  // nothing in the way: the earlier read is discarded, then the file queued again
  expect(await readStatementAgain({ read_id: first!.id })).toEqual({ ok: true, data: { queued: 1 } });
  expect(await earlier()).toEqual({ status: "discarded", periods: 0, flags: 0 });
  expect((await reads(dealId)).map((r) => [r.vault_document_id, r.status])).toEqual([[doc, "discarded"], [doc, "queued"]]);
});
