// Phase 3 Task 23 (spec §6.1 S3 to S5, §6.6, §6.7; ruling P3-12): the extract_section job and its batches end to end against the local database,
// the official-docs mock (GRANT_DOCS_BASE_URL) and the Claude mock (ANTHROPIC_BASE_URL and a test-only key: no test reaches the real model or
// spends money). The mock answers from the hand-written fixtures tests/fixtures/grants/ai/extract-answer-1.json and support-answer-1.json, by
// the section each request names. Every model call is counted through a wrapper of runAiStructured, which also records its timeoutMs. Each
// section text carries this run's tag, so no cache row of an earlier run is ever hit.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const record = vi.hoisted(() => ({ calls: [] as { kind: string; timeoutMs: number | undefined }[], supportVersion: null as string | null, extractVersion: null as string | null }));
vi.mock("@/lib/ai/step", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/step")>();
  const runAiStructured = ((step: Parameters<typeof actual.runAiStructured>[0]) => {
    record.calls.push({ kind: step.kind, timeoutMs: step.timeoutMs });
    return actual.runAiStructured(step);
  }) as typeof actual.runAiStructured;
  return { ...actual, runAiStructured };
});
// a new support or extract PROMPT_VERSION, set by one test each
vi.mock("@/lib/grants/research/prompts/support", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/grants/research/prompts/support")>();
  return { ...actual, get PROMPT_VERSION() { return record.supportVersion ?? actual.PROMPT_VERSION; } };
});
vi.mock("@/lib/grants/research/prompts/extract", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/grants/research/prompts/extract")>();
  return { ...actual, get PROMPT_VERSION() { return record.extractVersion ?? actual.PROMPT_VERSION; } };
});

import { aiCostMicrocents } from "@/lib/ai/prices";
import { GRANT_RESEARCH_TIMEOUT_MS } from "@/lib/ai/step";
import type { Json } from "@/lib/database.types";
import { docsOrigin } from "@/lib/grants/knowledge/fetch";
import { extractSection, queueExtractBatch, sectionOutputs, sectionResult, versionContext } from "@/lib/grants/jobs/extract-section";
import { fetchOfficialDocument } from "@/lib/grants/jobs/fetch-official-document";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { enqueueGrantJob, type GrantJobHandler } from "@/lib/grants/jobs/queue";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { normalizeText, split } from "@/lib/grants/research/split";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "../db";
import { type AnthropicMock, startAnthropicMock } from "../mocks/anthropic";
import { type OfficialDocsMock, startOfficialDocsMock } from "../mocks/official-docs";

const admin = localAdmin();
const RUN = Date.now().toString(36); // no long digit run: a quote holding one would be withheld as an ID number
const fixture = (name: string) => (JSON.parse(readFileSync(`tests/fixtures/grants/ai/${name}.json`, "utf8")) as { answer: unknown }).answer;
const EXTRACT_C = fixture("extract-answer-1");
const SUPPORT_C = fixture("support-answer-1");
const PURPOSE = "The program funds rural water systems in small communities across the country.";
const MODEL = "claude-opus-5-5";

// eight NOFO sections (A to H); reading order is C, E, D, B, A, F, then G, H (spec §6.2)
const nofo = (tag: string) => [
  `Section A. Program Description ${tag} ${PURPOSE}`,
  `Section B. Award Information ${tag} The largest award is $50,000 for each project period of two years.`,
  `Section C. Eligibility Information ${tag} Counties, cities and tribes may apply. Individuals may not apply. C.1 Eligible applicants are listed above.`,
  `Section D. Application and Submission Information ${tag} The project narrative must not exceed 12 pages in total.`,
  `Section E. Application Review Information ${tag} Merit review is scored out of 40 points by a panel.`,
  `Section F. Federal Award Administration Information ${tag} Recipients report progress each quarter to the program office.`,
  `Section G. Federal Awarding Agency Contacts ${tag} Questions go to the program office by email.`,
  `Section H. Other Information ${tag} This notice may be amended before the closing date.`,
];

let claude: AnthropicMock;
let docs: OfficialDocsMock;
let fx: Fixture;
let clientId = 0;
let grantId = 0;
let owner: Member;
let adminMember: Member;
let staff: Member;
let before: { approved_at: string | null; approved_by: string | null; automation: string | null } = { approved_at: null, approved_by: null, automation: null };
const logged: string[] = [];
const perJob: number[] = [];

type Body = { messages?: { content?: unknown }[] };
const contentOf = (body: Record<string, unknown>) => String((body as Body).messages?.[0]?.content ?? "");
const message = (body: Record<string, unknown>, answer: unknown, over: Record<string, unknown> = {}) => ({
  status: 200,
  body: { id: "msg_t23", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(answer) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 2_000, output_tokens: 300 }, ...over },
});
// the answers of a document by tag: Section C's items are the fixture's (two kept, one invented quote dropped), Section A has one program purpose
const standard = (body: Record<string, unknown>) => {
  const content = contentOf(body);
  if (content.includes("Claims to check:")) return message(body, SUPPORT_C);
  if (/Section: Section C\./.test(content)) return message(body, EXTRACT_C);
  if (/Section: Section A\./.test(content)) return message(body, { items: [{ part: "program_purpose", text: PURPOSE, quote: PURPOSE, value_json: null }] });
  return message(body, { items: [] });
};

const counted: GrantJobHandler = async (job, ctx) => {
  const start = record.calls.length;
  try {
    await extractSection(job, ctx);
  } finally {
    perJob.push(record.calls.length - start);
  }
};
const handlers = { extract_section: counted, fetch_official_document: fetchOfficialDocument, infer_profile: async () => {} };
const work = async () => {
  for (let i = 0; i < 25; i++) if ((await runGrantWorker({ admin, handlers })).processed === 0) return;
};
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const usage = (microcents: number) =>
  superuserExec(`insert into public.ai_usage (client_id, month, cost_microcents, calls) values (${clientId}, private.usage_month(${clientId}), ${microcents}, 1)
                 on conflict (client_id, month) do update set cost_microcents = ${microcents}`);
const used = async () => (await admin.from("ai_usage").select("cost_microcents").eq("client_id", clientId).maybeSingle()).data?.cost_microcents ?? 0;
const runs = async () =>
  ok(await admin.from("grant_research_runs").select("id, workflow, step, prompt_version, source_hash, opportunity_id, model, input_tokens, output_tokens, cost_microcents, outcome, error_code, dropped_unsupported, dropped_unclear")
    .eq("client_id", clientId).order("id"), "read the runs");
const jobsOf = async (kind: string) =>
  ok(await admin.from("grant_jobs").select("id, kind, payload, client_id, dedupe_key, status, last_error_code, attempts").eq("kind", kind).eq("client_id", clientId).order("id"), "read the jobs");
const sectionsOf = async (versionId: number) =>
  ok(await admin.from("grant_knowledge_sections").select("id, section_no, section_kind, section_hash").eq("version_id", versionId).order("section_no"), "read the sections");
const letterOf = (sections: { id: number; section_no: number }[], id: unknown) => "ABCDEFGH"[sections.find((s) => s.id === id)!.section_no - 1];
const itemFor = async (path: string) =>
  ok(await admin.rpc("grant_knowledge_item_auto", { p: { opportunity_id: grantId, source_url: `https://www.nsf.gov/${RUN}/${path}`, title: `Notice ${path}`, ...docsOrigin(`https://www.nsf.gov/${RUN}/${path}`) } as Json }), "register an item");
// a version saved as the fetch job saves one, from section texts (one page each)
async function saveVersion(itemId: number, pages: string[], origin: "live" | "simulated" = "simulated"): Promise<number> {
  const { text, pageStarts } = normalizeText(pages);
  const sections = split(text, pageStarts).map((s) => ({ ...s, text: text.slice(s.char_start, s.char_end) }));
  return ok(await admin.rpc("grant_knowledge_version_save", {
    p: {
      item_id: itemId, url_fetched: `https://www.nsf.gov/${RUN}/${itemId}`, final_url: `https://www.nsf.gov/${RUN}/${itemId}`, http_status: 200, mime: "text/html",
      bytes: text.length, raw_sha256: sha(text), text_hash: sha(text), text_status: "read", pages: pages.length, page_starts: pageStarts, data_origin: origin,
      retrieved_from: origin === "live" ? "https://www.nsf.gov" : docs.url, sections,
    } as Json,
  }), "save a version");
}
const batch = (versionId: number, n: number) => queueExtractBatch(admin, { versionId, opportunityId: grantId, batch: n, clientId, requestedBy: null });
async function outputs(versionId: number) {
  const ctx = (await versionContext(admin, versionId))!;
  const all = await Promise.all(ctx.sections.map(async (s) => ({ section: s, ...(await sectionOutputs(admin, ctx, s)) })));
  return all;
}

beforeAll(async () => {
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a))).join(" ")));
  }
  claude = await startAnthropicMock({ keepBodies: true });
  docs = await startOfficialDocsMock();
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  vi.stubEnv("GRANT_DOCS_BASE_URL", docs.url);
  claude.reply = standard;
  before = (superuserQuery("select approved_at, approved_by, automation from public.grant_sources where key = 'official_documents'") as (typeof before)[])[0]!;
  superuserExec(`update public.grant_sources set approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, gen_random_uuid()), automation = 'allowed'
                 where key = 'official_documents'`);
  // jobs another file left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");

  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant research ${RUN}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  owner = await fx.owner();
  adminMember = await fx.member("admin");
  staff = await fx.member("staff", [clientId]);
  grantId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `t23-${RUN}`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Rural Water ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/t23-${RUN}`, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true, attachments: [],
    } as Json,
  }), "write the grant")[0]!.id;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await claude?.close();
  await docs?.close();
  if (clientId) {
    superuserExec(`delete from public.grant_research_cache where research_run_id in (select id from public.grant_research_runs where client_id = ${clientId})`);
    superuserExec(`delete from public.grant_jobs where client_id = ${clientId}`);
  }
  if (grantId) {
    superuserExec(`delete from public.grant_jobs where kind = 'fetch_official_document' and (payload ->> 'item_id')::bigint in (select id from public.grant_knowledge_items where opportunity_id = ${grantId})`);
    superuserExec(`delete from public.grant_opportunities where id = ${grantId}`); // its items, versions and sections go with it
  }
  await fx?.cleanup();
  const sql = (v: string | null) => (v === null ? "null" : `'${v}'`);
  superuserExec(`update public.grant_sources set approved_at = ${sql(before.approved_at)}, approved_by = ${sql(before.approved_by)}, automation = ${sql(before.automation)}
                 where key = 'official_documents'`);
});

it("is the handler the worker runs for extract_section", () => {
  expect(grantJobHandlers.extract_section).toBe(extractSection);
});

// ---------------------------------------------------------------- 8 sections, fetched by the job, read in two batches
const TAG = `doc1${RUN}`;
let docItem = 0;
let docVersion = 0;

it("a fetched version queues batch 0: 6 jobs in reading order, then batch 1 with 2; no job makes more than one call, and every call has its timeoutMs", async () => {
  docItem = await itemFor("nofo.html");
  docs.pages.set(`/${RUN}/nofo.html`, { type: "text/html; charset=utf-8", body: `<html><body>${nofo(TAG).map((s) => `<p>${s}</p>`).join("")}</body></html>` });
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { item_id: docItem }, clientId, dedupeKey: `fetch_doc:${docItem}` });
  await work();

  docVersion = ok(await admin.from("grant_knowledge_items").select("current_version_id").eq("id", docItem).single(), "read the item").current_version_id!;
  const sections = await sectionsOf(docVersion);
  expect(sections).toHaveLength(8);
  const extracts = await jobsOf("extract_section").then((all) => all.filter((j) => (j.payload as { version_id: number }).version_id === docVersion));
  const steps = extracts.map((j) => [(j.payload as { batch: number }).batch, (j.payload as { step: string }).step, letterOf(sections, (j.payload as { section_id: number }).section_id)]);
  expect(steps).toEqual([
    [0, "extract", "C"], [0, "extract", "E"], [0, "extract", "D"], [0, "extract", "B"], [0, "extract", "A"], [0, "extract", "F"],
    [0, "support", "C"], [1, "extract", "G"], [1, "extract", "H"],
  ]);
  const first = extracts[0]!;
  expect(first).toMatchObject({ client_id: clientId, status: "done", dedupe_key: `extract:${docVersion}:${(first.payload as { section_id: number }).section_id}` });
  expect(first.payload).toEqual({ version_id: docVersion, section_id: (first.payload as { section_id: number }).section_id, opportunity_id: grantId, batch: 0, requested_by: null, step: "extract" });
  expect(extracts.every((j) => j.status === "done")).toBe(true);

  // one call a job, each with its kind's own time limit
  expect(perJob.every((n) => n <= 1)).toBe(true);
  expect(record.calls.map((c) => c.kind).sort()).toEqual([...Array(8).fill("grant_extract"), "grant_support"]);
  for (const call of record.calls) expect(call.timeoutMs).toBe(GRANT_RESEARCH_TIMEOUT_MS[call.kind as keyof typeof GRANT_RESEARCH_TIMEOUT_MS]);
  expect(claude.requests).toHaveLength(9);

  // after each batch: the next batch first (after the last, the final assembly), then that batch's non-final assembly
  const infers = await jobsOf("infer_profile");
  expect(infers.map((j) => [j.dedupe_key, j.payload])).toEqual([
    [`infer:${grantId}:${docVersion}:0`, { opportunity_id: grantId, final: false, requested_by: null }],
    [`infer:${grantId}:final`, { opportunity_id: grantId, final: true, requested_by: null }],
    [`infer:${grantId}:${docVersion}:1`, { opportunity_id: grantId, final: false, requested_by: null }],
  ]);

  // the spend order's records: one run a call, the cost on the shared meter
  const all = await runs();
  expect(all).toHaveLength(9);
  expect(all.filter((r) => r.workflow === "source_extract")).toHaveLength(8);
  expect(all.filter((r) => r.workflow === "support_check")).toHaveLength(1);
  expect(all.every((r) => r.outcome === "ok" && r.model === MODEL && r.cost_microcents > 0 && r.opportunity_id === grantId)).toBe(true);
  expect(await used()).toBe(all.reduce((sum, r) => sum + r.cost_microcents, 0));
  const c = sections.find((s) => s.section_no === 3)!;
  expect(all.find((r) => r.workflow === "source_extract" && r.source_hash === c.section_hash)).toMatchObject({ dropped_unsupported: 1, prompt_version: "extract-3" });
  expect(all.find((r) => r.workflow === "support_check")).toMatchObject({ source_hash: c.section_hash, dropped_unclear: 0, prompt_version: "support-1" });
});

it("an item whose quote is not in the section is dropped and counted; the gating items the support check confirms are kept as code_model", async () => {
  const read = await outputs(docVersion);
  const c = read.find((r) => r.section.section_kind === "eligibility")!;
  expect(c.extract!.dropped_unsupported).toBe(1);
  const result = sectionResult(c.extract!, c.support);
  expect(result.kept.map((i) => [i.part, i.text, i.support, i.section_id])).toEqual([
    ["eligibility", "Counties, cities and tribes may apply.", "code_model", c.section.id],
    ["eligibility", "Individuals may not apply.", "code_model", c.section.id],
  ]);
  expect(result).toMatchObject({ unclear: [], dropped_unsupported: 1, dropped_unclear: 0 });
  // the kept quote is the version's own words at its offsets
  const text = (await admin.from("grant_knowledge_sections").select("text, char_start").eq("id", c.section.id).single()).data!;
  for (const i of result.kept) expect(text.text!.slice(i.char_start - text.char_start, i.char_end - text.char_start)).toBe(i.quote);
  const a = read.find((r) => r.section.section_kind === "program_description")!;
  expect(sectionResult(a.extract!, a.support).kept).toEqual([expect.objectContaining({ part: "program_purpose", text: PURPOSE, support: "code" })]);
  expect(a.support).toBeNull(); // no gating item: no support job and no support output
});

it("a second run over the unchanged document makes 0 model calls and writes no run row; a scheduled refresh of it queues no batch (fix round 1, I-2)", async () => {
  const calls = record.calls.length;
  const requests = claude.requests.length;
  const runCount = (await runs()).length;
  const jobCount = (await jobsOf("extract_section")).length + (await jobsOf("infer_profile")).length;
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { item_id: docItem }, clientId, dedupeKey: `fetch_doc:${docItem}` });
  await work();
  expect(ok(await admin.from("grant_knowledge_items").select("current_version_id").eq("id", docItem).single(), "read the item").current_version_id).toBe(docVersion);
  expect(record.calls.length).toBe(calls);
  expect(claude.requests.length).toBe(requests);
  expect(await runs()).toHaveLength(runCount);
  expect((await jobsOf("extract_section")).length + (await jobsOf("infer_profile")).length).toBe(jobCount);
  // a person asking again runs the batches through, on cache hits: each batch's assembly is queued again, with no call
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { item_id: docItem, requested_by: owner.id }, clientId, dedupeKey: `fetch_doc:${docItem}` });
  await work();
  expect(record.calls.length).toBe(calls);
  expect(await runs()).toHaveLength(runCount);
  const infers = await jobsOf("infer_profile");
  expect(infers.filter((j) => j.dedupe_key === `infer:${grantId}:${docVersion}:0`).map((j) => j.payload)).toEqual([
    { opportunity_id: grantId, final: false, requested_by: null },
    { opportunity_id: grantId, final: false, requested_by: owner.id },
  ]);
  expect(infers.filter((j) => j.dedupe_key === `infer:${grantId}:${docVersion}:1`)).toHaveLength(2);
});

it("reclaim: an extract job run again after its lock expired makes no second call and queues no duplicate follow-on job or support job", async () => {
  const sections = await sectionsOf(docVersion);
  const c = sections.find((s) => s.section_no === 3)!;
  const job = (await jobsOf("extract_section")).filter((j) => j.dedupe_key === `extract:${docVersion}:${c.id}`).at(-1)!;
  const jobs = (await admin.from("grant_jobs").select("id").eq("client_id", clientId)).data!.length;
  const calls = record.calls.length;
  superuserExec(`update public.grant_jobs set status = 'running', locked_until = now() - interval '1 minute' where id = ${job.id}`);
  await work();
  expect(ok(await admin.from("grant_jobs").select("status, attempts").eq("id", job.id).single(), "read the job")).toEqual({ status: "done", attempts: job.attempts + 1 });
  expect(record.calls.length).toBe(calls);
  expect((await admin.from("grant_jobs").select("id").eq("client_id", clientId)).data!.length).toBe(jobs);
});

it("a new support PROMPT_VERSION re-runs the support check only: one call, stored under the new support key", async () => {
  const calls = record.calls.length;
  record.supportVersion = "support-test-2";
  try {
    expect(await batch(docVersion, 0)).toBe("queued");
    await work();
    expect(record.calls.slice(calls).map((c) => c.kind)).toEqual(["grant_support"]);
    const latest = (await runs()).at(-1)!;
    expect(latest).toMatchObject({ workflow: "support_check", prompt_version: "support-test-2", outcome: "ok" });
    const c = (await outputs(docVersion)).find((r) => r.section.section_kind === "eligibility")!;
    expect(c.support).toEqual({ answers: [{ index: 0, answer: "yes" }, { index: 1, answer: "yes" }] });
  } finally {
    record.supportVersion = null;
  }
});

it("a new extract PROMPT_VERSION that gives the same claims at other places misses the support cache (fix round 1, I-4)", async () => {
  const calls = record.calls.length;
  const [first, second, invented] = (EXTRACT_C as { items: unknown[] }).items;
  record.extractVersion = "extract-test-3";
  claude.reply = (body) => {
    const content = contentOf(body);
    if (!content.includes("Claims to check:") && /Section: Section C\./.test(content)) return message(body, { items: [second, first, invented] });
    return standard(body);
  };
  try {
    expect(await batch(docVersion, 0)).toBe("queued");
    await work();
    expect(record.calls.slice(calls).filter((c) => c.kind === "grant_support")).toHaveLength(1);
    const c = (await outputs(docVersion)).find((r) => r.section.section_kind === "eligibility")!;
    expect(sectionResult(c.extract!, c.support).kept.map((i) => i.text)).toEqual(["Individuals may not apply.", "Counties, cities and tribes may apply."]);
  } finally {
    record.extractVersion = null;
    claude.reply = standard;
  }
});

it("a fetch with no paying client (a shared document) queues no extract batch", async () => {
  const shared = await itemFor("shared.html");
  docs.pages.set(`/${RUN}/shared.html`, { type: "text/html; charset=utf-8", body: `<html><body>${nofo(`shared${RUN}`).map((s) => `<p>${s}</p>`).join("")}</body></html>` });
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { item_id: shared }, dedupeKey: `fetch_doc:${shared}` });
  const calls = record.calls.length;
  await work();
  const version = ok(await admin.from("grant_knowledge_items").select("current_version_id").eq("id", shared).single(), "read the item").current_version_id!;
  expect(version).not.toBeNull();
  const queued = ok(await admin.from("grant_jobs").select("id").eq("kind", "extract_section").filter("payload->>version_id", "eq", String(version)), "read the jobs");
  expect(queued).toEqual([]);
  expect(record.calls.length).toBe(calls);
});

// ---------------------------------------------------------------- the batch reserve
it("over the limit, zero calls: the next batch is not queued, one cap_reached run is recorded, owners and admins get one notice; earlier sections stay", async () => {
  usage(0);
  const tag = `cap${RUN}`;
  const item = await itemFor("capped.html");
  const version = await saveVersion(item, nofo(tag));
  expect(await batch(version, 0)).toBe("queued");
  // batch 0's last call (Section C's support check) is answered as the month reaches a microcent under the $20.00 default: batch 1's reserve passes it
  claude.reply = (body) => {
    if (contentOf(body).includes("Claims to check:") && contentOf(body).includes(tag)) usage(2_000 * 1_000_000 - 1);
    return standard(body);
  };
  const calls = record.calls.length;
  try {
    await work();
  } finally {
    claude.reply = standard;
  }
  expect(record.calls.length - calls).toBe(7); // batch 0's six sections and Section C's support check; batch 1 made none

  const extracts = (await jobsOf("extract_section")).filter((j) => (j.payload as { version_id: number }).version_id === version);
  expect(extracts.filter((j) => (j.payload as { batch: number }).batch === 1)).toEqual([]);
  const capped = (await runs()).filter((r) => r.outcome === "cap_reached");
  expect(capped).toEqual([expect.objectContaining({ workflow: "source_extract", model: null, cost_microcents: 0, error_code: "cap_reached", opportunity_id: grantId, input_tokens: 0 })]);
  const notes = ok(await admin.from("notifications").select("user_id, text, link").eq("client_id", clientId).like("engine_key", `grant_research:${grantId}:cap_reached:%`), "read the notices");
  expect(notes.map((n) => n.user_id).sort()).toEqual([owner.id, adminMember.id].sort());
  expect(notes.map((n) => n.user_id)).not.toContain(staff.id);
  expect(notes[0]!.text).toMatch(/^Research on Rural Water \S+ paused: its next step may use up to \$\d+\.\d\d of AI, which would pass this client account's monthly AI limit\. Raise the limit, then start the research again\.$/);
  expect(notes[0]!.link).toBe(`/clients/${clientId}/settings/connections`);
  // batch 0 is read and stays in the cache; its assembly is still queued, labelled "N of M sections read" by Task 24
  const read = await outputs(version);
  expect(read.slice(0, 6).every((r) => r.extract !== null)).toBe(true);
  expect(read.slice(6).every((r) => r.extract === null)).toBe(true);
  expect((await jobsOf("infer_profile")).some((j) => j.dedupe_key === `infer:${grantId}:${version}:0`)).toBe(true);

  // a free batch is never refused (T20 M-9): batch 0 again, every call cached, while the month is over the limit
  usage(2_000 * 1_000_000 + 5);
  expect(await batch(version, 0)).toBe("queued");
  await work();
  expect(record.calls.length - calls).toBe(7);
  expect((await runs()).filter((r) => r.outcome === "cap_reached")).toHaveLength(2); // batch 1 is refused again, with no call
  // fix round 1 (T23-a): no second notice for the grant that day
  const again = ok(await admin.from("notifications").select("user_id, repeats").eq("client_id", clientId).like("engine_key", `grant_research:${grantId}:cap_reached:%`), "read the notices");
  expect(again.map((n) => n.repeats)).toEqual([1, 1]);
  usage(0);
});

it("a cap check before every call: a batch admitted under the limit makes no call for a section run after the month passed it (fix round 1, I-1)", async () => {
  usage(0);
  const item = await itemFor("late.html");
  const version = await saveVersion(item, nofo(`late${RUN}`).slice(0, 3)); // A to C: one batch
  expect(await batch(version, 0)).toBe("queued");
  usage(2_000 * 1_000_000 - 1); // other AI work used the month up before the jobs ran
  const calls = record.calls.length;
  const requests = claude.requests.length;
  const notesBefore = ok(await admin.from("notifications").select("user_id, repeats, last_at").eq("client_id", clientId).like("engine_key", `grant_research:${grantId}:cap_reached:%`).order("user_id"), "read the notices");
  await work();
  expect(record.calls.length).toBe(calls);
  expect(claude.requests.length).toBe(requests);
  const sections = await sectionsOf(version);
  for (const s of sections) {
    expect(ok(await admin.from("grant_jobs").select("status, last_error_code").eq("dedupe_key", `extract:${version}:${s.id}`).single(), "read the job"))
      .toEqual({ status: "done", last_error_code: "cap_reached" });
    expect((await runs()).filter((r) => r.source_hash === s.section_hash).map((r) => [r.workflow, r.step, r.outcome, r.model, r.cost_microcents]))
      .toEqual([["source_extract", "extract", "cap_reached", null, 0]]);
  }
  // the batch still ends, and the grant's notice is not sent again that day
  expect((await jobsOf("infer_profile")).some((j) => j.dedupe_key === `infer:${grantId}:${version}:0`)).toBe(true);
  expect(ok(await admin.from("notifications").select("user_id, repeats, last_at").eq("client_id", clientId).like("engine_key", `grant_research:${grantId}:cap_reached:%`).order("user_id"), "read the notices"))
    .toEqual(notesBefore);
  usage(0);
});

it("a cap_reached run records the step it reserved for: a batch that needs only support checks stops as support (fix round 1, M-7)", async () => {
  usage(2_000 * 1_000_000 - 1);
  record.supportVersion = "support-capped"; // every extract answer of the document is cached; Section C's support answer is not
  try {
    expect(await batch(docVersion, 0)).toBe("cap_reached");
  } finally {
    record.supportVersion = null;
    usage(0);
  }
  expect((await runs()).at(-1)).toMatchObject({ workflow: "support_check", step: "support", prompt_version: "support-capped", outcome: "cap_reached", model: null });
});

it("a cache write that fails after its run was recorded is tried once more, so the answer is kept and never paid for again (fix round 1, M-3)", async () => {
  usage(0);
  const version = await saveVersion(await itemFor("put.html"), nofo(`put${RUN}`).slice(0, 3)); // A to C; C has gating items
  expect(await batch(version, 0)).toBe("queued");
  let failures = 1;
  // the job's client, with one failed cache write
  const flaky: GrantJobHandler = (job, ctx) =>
    counted(job, {
      ...ctx,
      admin: new Proxy(ctx.admin, {
        get: (target, key, receiver) =>
          key !== "rpc" ? Reflect.get(target, key, receiver)
            : (name: string, args: unknown) => (name === "grant_research_cache_put" && failures-- > 0
              ? Promise.resolve({ data: null, error: { code: "XX000" } })
              : target.rpc(name as never, args as never)),
      }),
    });
  const calls = record.calls.length;
  for (let i = 0; i < 25; i++) if ((await runGrantWorker({ admin, handlers: { ...handlers, extract_section: flaky } })).processed === 0) break;
  expect(failures).toBeLessThan(1); // the failure was met
  expect(record.calls.length - calls).toBe(4); // three extract calls and C's support check, each once
  const read = await outputs(version);
  expect(read.every((r) => r.extract !== null)).toBe(true);
  const hashes = new Set((await sectionsOf(version)).map((s) => s.section_hash));
  expect((await runs()).filter((r) => hashes.has(r.source_hash!) && r.workflow === "source_extract").map((r) => r.outcome)).toEqual(["ok", "ok", "ok"]);
});

it("no automatic re-billing: failed steps are not called again on a scheduled refresh, an amendment re-reads only the changed section, and a person asking tries each once more (fix round 1, I-2, M-6)", async () => {
  usage(0);
  const tag = `rb${RUN}`;
  const pages = (amended: string) => nofo(tag).slice(0, 4).map((s, i) => (i === 0 ? `${s}${amended}` : s)); // A to D: one batch
  const serve = (amended = "") =>
    docs.pages.set(`/${RUN}/rebill.html`, { type: "text/html; charset=utf-8", body: `<html><body>${pages(amended).map((s) => `<p>${s}</p>`).join("")}</body></html>` });
  const item = await itemFor("rebill.html");
  const fetchDoc = async (requestedBy?: string) => {
    await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { item_id: item, ...(requestedBy ? { requested_by: requestedBy } : {}) }, clientId, dedupeKey: `fetch_doc:${item}` });
    await work();
  };
  const current = async () => ok(await admin.from("grant_knowledge_items").select("current_version_id").eq("id", item).single(), "read the item").current_version_id!;
  const since = (n: number) => record.calls.slice(n).map((c) => c.kind).sort();
  // Section C's support check and Section D's extract are refused, every time
  claude.reply = (body) => {
    const content = contentOf(body);
    if (content.includes(tag) && (content.includes("Claims to check:") || /Section: Section D\./.test(content))) return message(body, { items: [] }, { stop_reason: "refusal", content: [] });
    return standard(body);
  };
  try {
    serve();
    let calls = record.calls.length;
    await fetchDoc(owner.id);
    expect(since(calls)).toEqual([...Array(4).fill("grant_extract"), "grant_support"]);
    const v1 = await current();
    const c = (await sectionsOf(v1)).find((s) => s.section_no === 3)!;

    // M-6: C's extract job run again after its lock ran out queues no second support check, whose job failed
    const cJob = (await jobsOf("extract_section")).filter((j) => j.dedupe_key === `extract:${v1}:${c.id}`).at(-1)!;
    superuserExec(`update public.grant_jobs set status = 'running', locked_until = now() - interval '1 minute' where id = ${cJob.id}`);
    calls = record.calls.length;
    await work();
    expect(record.calls.length).toBe(calls);
    expect((await jobsOf("extract_section")).filter((j) => j.dedupe_key === `support:${v1}:${c.id}`).map((j) => j.status)).toEqual(["failed"]);

    // a scheduled refresh (no person asked) of the unchanged document: no batch, no call
    const jobCount = (await jobsOf("extract_section")).length;
    await fetchDoc();
    expect(record.calls.length).toBe(calls);
    expect((await jobsOf("extract_section")).length).toBe(jobCount);

    // a scheduled refresh of an amended document: only Section A, whose text changed, is read again; C's support and D's extract are not called
    serve(" This notice was amended.");
    await fetchDoc();
    const v2 = await current();
    expect(v2).not.toBe(v1);
    expect(since(calls)).toEqual(["grant_extract"]);
    expect((await jobsOf("infer_profile")).some((j) => j.dedupe_key === `infer:${grantId}:${v2}:0`)).toBe(true); // the batch still ended

    // a person asks: each failed step is tried once more, and refused again
    calls = record.calls.length;
    await fetchDoc(owner.id);
    expect(await current()).toBe(v2);
    expect(since(calls)).toEqual(["grant_extract", "grant_support"]);
  } finally {
    claude.reply = standard;
  }
});

// ---------------------------------------------------------------- failures
it("a refusal or a schema miss ends that section with a code, saves nothing and is not retried; a timeout bills the worst case and is retried at most twice; the others stand", async () => {
  usage(0);
  const tag = `fail${RUN}`;
  const item = await itemFor("failing.html");
  const version = await saveVersion(item, nofo(tag).slice(0, 4)); // A to D: one batch
  claude.reply = (body) => {
    const content = contentOf(body);
    if (/Section: Section C\./.test(content)) return message(body, { items: [] }, { stop_reason: "refusal", content: [] });
    if (/Section: Section D\./.test(content)) return message(body, { items: [{ part: "nonsense" }] });
    if (/Section: Section B\./.test(content)) return { status: 200, body: { id: "msg_cut", type: "message" } }; // no answer, as a timeout
    return standard(body);
  };
  try {
    expect(await batch(version, 0)).toBe("queued");
    await work();
    for (let retry = 0; retry < 3; retry++) {
      superuserExec(`update public.grant_jobs set run_after = now() where client_id = ${clientId} and status = 'queued' and kind = 'extract_section'`);
      await work();
    }
  } finally {
    claude.reply = standard;
  }
  const sections = await sectionsOf(version);
  const jobOf = async (letter: string) => {
    const s = sections.find((x) => "ABCDEFGH"[x.section_no - 1] === letter)!;
    return ok(await admin.from("grant_jobs").select("status, last_error_code, attempts").eq("dedupe_key", `extract:${version}:${s.id}`).single(), "read the job");
  };
  expect(await jobOf("C")).toEqual({ status: "failed", last_error_code: "AI_REFUSED", attempts: 1 });
  expect(await jobOf("D")).toEqual({ status: "failed", last_error_code: "AI_BAD_OUTPUT", attempts: 1 });
  expect(await jobOf("B")).toEqual({ status: "failed", last_error_code: "AI_NO_ANSWER", attempts: 3 });
  expect(await jobOf("A")).toEqual({ status: "done", last_error_code: null, attempts: 1 });

  const hashOf = (letter: string) => sections.find((x) => "ABCDEFGH"[x.section_no - 1] === letter)!.section_hash;
  const all = await runs();
  expect(all.filter((r) => r.source_hash === hashOf("C")).map((r) => [r.outcome, r.error_code])).toEqual([["refused", "AI_REFUSED"]]);
  expect(all.filter((r) => r.source_hash === hashOf("D")).map((r) => [r.outcome, r.error_code])).toEqual([["bad_output", "AI_BAD_OUTPUT"]]);
  const blind = all.filter((r) => r.source_hash === hashOf("B"));
  expect(blind.map((r) => [r.outcome, r.error_code, r.output_tokens])).toEqual(Array(3).fill(["http_error", "AI_NO_ANSWER", 16_000]));
  for (const r of blind) expect(r.cost_microcents).toBe(aiCostMicrocents(MODEL, { input: r.input_tokens, output: 16_000 }));
  expect(blind[0]!.input_tokens).toBeGreaterThan(nofo(tag)[1]!.length);

  const read = await outputs(version);
  expect(read.map((r) => [r.section.section_kind, r.extract !== null])).toEqual([
    ["eligibility", false], ["application_contents", false], ["award_information", false], ["program_description", true],
  ]);
  // the batch still ended: its assembly and the final one are queued
  const infers = (await jobsOf("infer_profile")).map((j) => j.dedupe_key);
  expect(infers).toContain(`infer:${grantId}:${version}:0`);
});

it("a section of a link-only item, or of an item whose license does not allow model processing, is never sent to the model", async () => {
  const calls = record.calls.length;
  const linkOnly = await itemFor("link-only.html");
  const version = await saveVersion(linkOnly, nofo(`link${RUN}`).slice(0, 3));
  superuserExec(`update public.grant_knowledge_items set licence_status = 'link_only', licence_basis = 'Not a federal work', max_quote_words = 30 where id = ${linkOnly}`);
  expect(await batch(version, 0)).toBe("done");

  const url = `https://www.nsf.gov/${RUN}/licensed.html`;
  superuserExec(`insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, licence_reference,
                   licence_scope, licence_expires_on, evidence_label, reviewed_by, reviewed_at, data_origin, retrieved_from)
                 values (${fx.agencyId}, 'program', ${grantId}, 'policy_guide', 'Licensed guide ${RUN}', '${url}', 'licensed', 'Agreement 23', 'Contract 23',
                   '{store,quote}', '2099-01-01', 'verified', gen_random_uuid(), now(), 'live', 'https://www.nsf.gov')`);
  const licensed = ok(await admin.from("grant_knowledge_items").select("id").eq("source_url", url).single(), "read the item").id;
  const stored = await saveVersion(licensed, nofo(`lic${RUN}`).slice(0, 3));
  expect((await sectionsOf(stored)).length).toBe(3);
  expect(await batch(stored, 0)).toBe("done");

  // a job queued before the licence changed makes no call either
  for (const v of [version, stored]) {
    const [s] = await sectionsOf(v);
    await enqueueGrantJob(admin, { kind: "extract_section", payload: { version_id: v, section_id: s!.id, opportunity_id: grantId, batch: 0, requested_by: null, step: "extract" }, clientId, dedupeKey: `extract:${v}:${s!.id}` });
  }
  await work();
  expect(record.calls.length).toBe(calls);
  const queued = ok(await admin.from("grant_jobs").select("status").eq("kind", "extract_section").in("payload->>version_id", [String(version), String(stored)]), "read the jobs");
  expect(queued.map((j) => j.status)).toEqual(["done", "done"]);

  // fix round 1 (M-10): excluded, revoked, a sample application and an open licence that allows nothing are never sent either
  const states = [
    ["excluded.html", "licence_status = 'excluded', excluded_reason = 'Not a source we may use'"],
    ["revoked.html", "revoked_at = now()"],
    ["sample.html", "doc_type = 'sample_application'"],
    ["open.html", "licence_status = 'open_licence', licence_scope = '{}'"],
  ] as const;
  for (const [path, change] of states) {
    const other = await itemFor(path);
    const saved = await saveVersion(other, nofo(`${path.split(".")[0]}${RUN}`).slice(0, 3));
    superuserExec(`update public.grant_knowledge_items set ${change} where id = ${other}`);
    expect([path, await batch(saved, 0)]).toEqual([path, "done"]);
  }
  expect(record.calls.length).toBe(calls);
});

it("the support step checks the license again: a support job of a document that became link only makes no call (fix round 1, M-10)", async () => {
  usage(0);
  const item = await itemFor("support-licence.html");
  const version = await saveVersion(item, nofo(`sl${RUN}`).slice(0, 3)); // A to C; C has gating items
  expect(await batch(version, 0)).toBe("queued");
  await work();
  const c = (await sectionsOf(version)).find((s) => s.section_no === 3)!;
  superuserExec(`update public.grant_knowledge_items set licence_status = 'link_only', licence_basis = 'Not a federal work', max_quote_words = 30 where id = ${item}`);
  const calls = record.calls.length;
  record.supportVersion = "support-licence"; // its answer is not cached under this version, so only the licence stops the call
  try {
    await enqueueGrantJob(admin, { kind: "extract_section", payload: { version_id: version, section_id: c.id, opportunity_id: grantId, batch: 0, requested_by: null, step: "support" }, clientId, dedupeKey: `support:${version}:${c.id}` });
    await work();
  } finally {
    record.supportVersion = null;
  }
  expect(record.calls.length).toBe(calls);
  expect((await jobsOf("extract_section")).filter((j) => j.dedupe_key === `support:${version}:${c.id}`).at(-1)!.status).toBe("done");
});

it("a cached answer from a simulated run is not served to a live run of the same section (the key holds the origin)", async () => {
  usage(0);
  const item = await itemFor("live.html");
  const version = await saveVersion(item, [`Program summary live${RUN} ${PURPOSE}`], "live");
  expect(await batch(version, 0)).toBe("queued");
  await work(); // on the mock: a simulated answer, cached under the simulated key
  const [section] = (await versionContext(admin, version))!.sections;
  const requests = claude.requests.length;
  const calls = record.calls.length;
  // a live run: no override (the vendor's own address) and no key, so the call stops before any request is made
  vi.stubEnv("ANTHROPIC_BASE_URL", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  try {
    expect(await batch(version, 0)).toBe("queued");
    await work();
  } finally {
    vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  }
  expect(claude.requests.length).toBe(requests);
  expect(record.calls.length).toBe(calls + 1); // the live run tried its own call
  const live = (await runs()).filter((r) => r.source_hash === section!.section_hash);
  expect(live.map((r) => [r.outcome, r.error_code])).toEqual([["ok", null], ["http_error", "AI_NOT_CONFIGURED"]]);
});

it("no log line holds section text, a quote or model output", () => {
  const secrets = [PURPOSE, "Counties, cities and tribes may apply", "Individuals may not apply", "Applicants must be located in a rural county", "must not exceed 12 pages", RUN];
  for (const line of logged) for (const secret of secrets) expect(line).not.toContain(secret);
});
