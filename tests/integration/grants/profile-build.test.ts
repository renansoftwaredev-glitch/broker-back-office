// Phase 3 Task 24 (spec §4.4, §6.1 S6, §6.6, §6.7, §8, §9.5; task-24-carries.md): a grant's research profile built by the infer_profile job
// against the local database and the Claude mock (ANTHROPIC_BASE_URL and a test-only key: no test reaches the real model or spends money).
// The extract and support answers are the hand-written fixtures tests/fixtures/grants/ai/extract-answer-1.json and support-answer-1.json;
// the analysis answer is written here from the ids the request names. Every model call is counted through a wrapper of runAiStructured,
// which also records its timeoutMs. Each document carries this run's tag, so no cache row of an earlier run is ever hit.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const record = vi.hoisted(() => ({ calls: [] as { kind: string; timeoutMs: number | undefined }[], inferVersion: null as string | null }));
vi.mock("@/lib/ai/step", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/step")>();
  const runAiStructured = ((step: Parameters<typeof actual.runAiStructured>[0]) => {
    record.calls.push({ kind: step.kind, timeoutMs: step.timeoutMs });
    return actual.runAiStructured(step);
  }) as typeof actual.runAiStructured;
  return { ...actual, runAiStructured };
});
// the Funder research page's loader is called with a member's own client (Task 28a fix round 1); no test reads the request's session
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => { throw new Error("no request session in this test"); } }));
// a new infer PROMPT_VERSION, set by one test
vi.mock("@/lib/grants/research/prompts/infer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/grants/research/prompts/infer")>();
  return { ...actual, get PROMPT_VERSION() { return record.inferVersion ?? actual.PROMPT_VERSION; } };
});

import type { Json } from "@/lib/database.types";
import { loadKnowledgeView, loadProfileView, loadResearchPage } from "@/lib/grants/data";
import { extractSection, queueExtractBatch } from "@/lib/grants/jobs/extract-section";
import { fetchOfficialDocument } from "@/lib/grants/jobs/fetch-official-document";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { inferProfile } from "@/lib/grants/jobs/infer-profile";
import { enqueueGrantJob, type GrantJobHandler, JobError } from "@/lib/grants/jobs/queue";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { AGENCY_OWN_DOCUMENT } from "@/lib/grants/knowledge/words";
import { loadResearchProgress } from "@/lib/grants/progress";
import * as EXTRACT from "@/lib/grants/research/prompts/extract";
import { normalizeText, split } from "@/lib/grants/research/split";
import { citationHolds } from "@/lib/grants/research/verify-quotes";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "../db";
import { type AnthropicMock, startAnthropicMock } from "../mocks/anthropic";

const admin = localAdmin();
const RUN = Date.now().toString(36); // no long digit run: a quote holding one would be withheld as an ID number
const fixture = (name: string) => (JSON.parse(readFileSync(`tests/fixtures/grants/ai/${name}.json`, "utf8")) as { answer: unknown }).answer;
const EXTRACT_C = fixture("extract-answer-1");
const SUPPORT_C = fixture("support-answer-1");
const PURPOSE = "The program funds rural water systems in small communities across the country.";
const AMENDED = "This notice may be amended before the closing date.";
const ELIGIBLE = "Counties, cities and tribes may apply.";
const ANALYSIS = "Only counties, cities and tribes can apply, so a business could take part only as a partner of such an applicant.";
const PATTERN_ANALYSIS = "The award records show recipients recorded as small businesses.";
const GUIDANCE = "Reviewers will read the design plan closely for every applicant to this program.";
const FUNDER_TAG = `funder${RUN}`;

// eight NOFO sections (A to H); reading order is C, E, D, B, A, F, then G, H (spec §6.2). G holds the footer's date line.
const nofo = (tag: string, revised = "November 1") => [
  `Section A. Program Description ${tag} ${PURPOSE}`,
  `Section B. Award Information ${tag} The largest award is $50,000 for each project period of two years.`,
  `Section C. Eligibility Information ${tag} ${ELIGIBLE} Individuals may not apply. C.1 Eligible applicants are listed above.`,
  `Section D. Application and Submission Information ${tag} The project narrative must not exceed 12 pages in total.`,
  `Section E. Application Review Information ${tag} Merit review is scored out of 40 points by a panel.`,
  `Section F. Federal Award Administration Information ${tag} Recipients report progress each quarter to the program office.`,
  `Section G. Federal Awarding Agency Contacts ${tag} Questions go to the program office by email. Page footer: last revised ${revised}.`,
  `Section H. Other Information ${tag} ${AMENDED}`,
];

let claude: AnthropicMock;
let fx: Fixture;
let clientId = 0;
let grantId = 0;
let owner: Member;
let adminMember: Member;
let sourceBefore: { approved_at: string | null; approved_by: string | null; automation: string | null } = { approved_at: null, approved_by: null, automation: null };
const logged: string[] = [];
const perJob: number[] = [];
let hold = false; // batch 1's sections wait while true

type Body = { messages?: { content?: unknown }[] };
const contentOf = (body: Record<string, unknown>) => String((body as Body).messages?.[0]?.content ?? "");
const message = (body: Record<string, unknown>, answer: unknown, over: Record<string, unknown> = {}) => ({
  status: 200,
  body: { id: "msg_t24", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(answer) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 2_000, output_tokens: 300 }, ...over },
});
// the analysis: one item on the eligibility item, one on the small-business pattern, and one that states odds (dropped by checkAnalysis)
function inferAnswer(content: string) {
  const item = content.match(/\[item (\d+)\] eligibility: Counties, cities and tribes may apply\./)?.[1];
  const pattern = content.match(/\[pattern (\d+)\][^\n]*recorded as a small business/)?.[1];
  return {
    items: [
      { claim_type: "reasonable_analysis", part: "eligibility", text: ANALYSIS, builds_on: [Number(item)], confidence: "medium" },
      { claim_type: "reasonable_analysis", part: "historical_award", text: PATTERN_ANALYSIS, builds_on: [Number(pattern)], confidence: "low" },
      { claim_type: "reasonable_analysis", part: "eligibility", text: "A county has a good chance of an award.", builds_on: [Number(item)], confidence: "low" },
    ].filter((i) => i.builds_on.every(Number.isInteger)), // an item only on what the input holds (a grant with no pattern gets none on one)
  };
}
const standard = (body: Record<string, unknown>) => {
  const content = contentOf(body);
  if (content.includes("Award patterns:")) return message(body, inferAnswer(content));
  if (content.includes("Claims to check:")) return message(body, SUPPORT_C);
  if (/Section: Section C\./.test(content)) return message(body, EXTRACT_C);
  if (/Section: Section A\./.test(content)) return message(body, { items: [{ part: "program_purpose", text: PURPOSE, quote: PURPOSE, value_json: null }] });
  if (/Section: Section H\./.test(content)) return message(body, { items: [{ part: "application_instruction", text: AMENDED, quote: AMENDED, value_json: null }] });
  if (content.includes(FUNDER_TAG)) return message(body, { items: [{ part: "reviewer_guidance", text: GUIDANCE, quote: GUIDANCE, value_json: '{"criterion_item_id":null}' }] });
  return message(body, { items: [] });
};

const counted: GrantJobHandler = async (job, ctx) => {
  const start = record.calls.length;
  try {
    await inferProfile(job, ctx);
  } finally {
    perJob.push(record.calls.length - start);
  }
};
const held: GrantJobHandler = async (job, ctx) => {
  if (hold && (job.payload as { batch?: number }).batch === 1) throw new JobError("held", true, 600_000);
  return extractSection(job, ctx);
};
// a grant's research request registers its documents and queues its funder's (fix round 1, T24-c); no document is fetched here
const registerOnly: GrantJobHandler = async (job, ctx) => {
  if (job.payload.opportunity_id !== undefined) await fetchOfficialDocument(job, ctx);
};
const handlers = { extract_section: held, infer_profile: counted, fetch_official_document: registerOnly };
const work = async () => {
  for (let i = 0; i < 40; i++) if ((await runGrantWorker({ admin, handlers })).processed === 0) return;
};
// ruling G3B-d: a final that found another document of the grant still being read waits READING_WAIT_MS; its copy is made due at once
const settle = async (opportunityId: number) => {
  for (let i = 0; i < 4; i++) {
    await work();
    superuserExec(`update public.grant_jobs set run_after = now() where client_id = ${clientId} and status = 'queued' and kind = 'infer_profile' and payload ->> 'opportunity_id' = '${opportunityId}'`);
  }
};
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const usage = (microcents: number) =>
  superuserExec(`insert into public.ai_usage (client_id, month, cost_microcents, calls) values (${clientId}, private.usage_month(${clientId}), ${microcents}, 1)
                 on conflict (client_id, month) do update set cost_microcents = ${microcents}`);
const inferCalls = () => record.calls.filter((c) => c.kind === "grant_infer").length;
const runs = async () =>
  ok(await admin.from("grant_research_runs").select("id, workflow, step, prompt_version, source_hash, model, cost_microcents, outcome, error_code, dropped_unsupported")
    .eq("client_id", clientId).eq("workflow", "profile_infer").order("id"), "read the runs");
const jobsOf = async (kind: string) =>
  ok(await admin.from("grant_jobs").select("id, payload, dedupe_key, status, last_error_code, run_after").eq("kind", kind).eq("client_id", clientId).order("id"), "read the jobs");
const profiles = async (opportunityId = grantId) =>
  ok(await admin.from("grant_funder_profiles").select("id, version, status, sections_read, sections_total, published_count, inferred_count, dropped_unsupported, dropped_unclear, source_version_ids, prompt_versions, data_origin, as_of")
    .eq("opportunity_id", opportunityId).order("version"), "read the profiles");
const itemsOf = async (profileId: number) =>
  ok(await admin.from("grant_profile_items").select("id, position, origin, part, claim_type, text, value, section_id, quote, char_start, char_end, page, support, award_ids, n, builds_on, confidence")
    .eq("profile_id", profileId).order("position"), "read the items");
const current = async () => (await profiles()).find((p) => p.status === "ready")!;
const itemFor = async (path: string, opportunityId = grantId) =>
  ok(await admin.rpc("grant_knowledge_item_auto", { p: { opportunity_id: opportunityId, source_url: `https://www.nsf.gov/${RUN}/${path}`, title: `Notice ${path}`, data_origin: "simulated", retrieved_from: "http://127.0.0.1" } as Json }), "register an item");
// a version saved as the fetch job saves one, from section texts (one page each); a new text is a new current version of the item
async function saveVersion(itemId: number, pages: string[]): Promise<number> {
  const { text, pageStarts } = normalizeText(pages);
  const sections = split(text, pageStarts).map((s) => ({ ...s, text: text.slice(s.char_start, s.char_end) }));
  return ok(await admin.rpc("grant_knowledge_version_save", {
    p: {
      item_id: itemId, url_fetched: `https://www.nsf.gov/${RUN}/${itemId}`, final_url: `https://www.nsf.gov/${RUN}/${itemId}`, http_status: 200, mime: "text/html",
      bytes: text.length, raw_sha256: sha(text), text_hash: sha(text), text_status: "read", pages: pages.length, page_starts: pageStarts, data_origin: "simulated",
      retrieved_from: "http://127.0.0.1", sections,
    } as Json,
  }), "save a version");
}
const batch = (versionId: number, n: number, opportunityId = grantId) => queueExtractBatch(admin, { versionId, opportunityId, batch: n, clientId, requestedBy: null });
const approved = async (profileId: number) => ok(await admin.rpc("grant_profile_approved_for", { p_profile_id: profileId, p_agency_id: fx.agencyId }), "read the approval");
// award records linked to the grant, as the award sync links them
const addAwards = (from: number, to: number) => {
  superuserExec(`insert into public.grant_awards (source_id, recipient_name, recipient_classes, amount_obligated_cents, fiscal_year, assistance_listings, official_url, retrieved_from, data_origin, content_hash)
                 select 't24-${RUN}-' || i, 'Recipient ' || i, '{small_business}', 1000000 * i, 2025, '{47.084}', 'https://www.usaspending.gov/award/t24-${RUN}-' || i,
                        'https://api.usaspending.gov', 'simulated', ''
                 from generate_series(${from}, ${to}) i`);
  superuserExec(`insert into public.grant_award_links (award_id, opportunity_id, match_level)
                 select id, ${grantId}, 'program' from public.grant_awards where source_id like 't24-${RUN}-%' on conflict do nothing`);
};

beforeAll(async () => {
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a))).join(" ")));
  }
  claude = await startAnthropicMock({ keepBodies: true });
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  claude.reply = standard;
  // the official_documents source is approved for this file and put back afterwards, so a fresh reset passes without an e2e run (GR029;
  // the same pattern as extract-section.test.ts)
  sourceBefore = (superuserQuery("select approved_at, approved_by, automation from public.grant_sources where key = 'official_documents'") as (typeof sourceBefore)[])[0]!;
  superuserExec(`update public.grant_sources set approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, gen_random_uuid()), automation = 'allowed'
                 where key = 'official_documents'`);
  // jobs another file left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");

  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant profile ${RUN}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  owner = await fx.owner();
  adminMember = await fx.member("admin");
  grantId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `t24-${RUN}`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Rural Water ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/t24-${RUN}`, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true, attachments: [],
    } as Json,
  }), "write the grant")[0]!.id;
  addAwards(1, 3);
  usage(0);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await claude?.close();
  const sql = (v: string | null) => (v === null ? "null" : `'${v}'`);
  superuserExec(`update public.grant_sources set approved_at = ${sql(sourceBefore.approved_at)}, approved_by = ${sql(sourceBefore.approved_by)},
                 automation = ${sql(sourceBefore.automation)} where key = 'official_documents'`);
  if (clientId) {
    superuserExec(`delete from public.grant_research_cache where research_run_id in (select id from public.grant_research_runs where client_id = ${clientId})`);
    superuserExec(`delete from public.grant_jobs where client_id = ${clientId}`);
  }
  superuserExec(`delete from public.grant_jobs where kind = 'sync_awards' and payload ->> 'listing' = '98.765'`);
  superuserExec(`delete from public.grant_opportunities where source_id like 't24-${RUN}%'`); // their profiles, items, versions and sections go with them
  superuserExec(`delete from public.grant_awards where source_id like 't24-${RUN}-%'`);
  superuserExec(`delete from public.grant_knowledge_items where source_url like 'https://www.nsf.gov/${RUN}/%'`); // the funder's document
  superuserExec(`delete from public.grant_funder_codes where funder_id in (select id from public.grant_funders where funder_key = 'us:t24-${RUN}')`);
  superuserExec(`delete from public.grant_funders where funder_key = 'us:t24-${RUN}'`);
  await fx?.cleanup();
}, 120_000); // a dozen superuser statements: past the 30 s default on a loaded machine

it("is the handler the worker runs for infer_profile", () => {
  expect(grantJobHandlers.infer_profile).toBe(inferProfile);
});

// ---------------------------------------------------------------- 8 sections, read in two batches
const TAG = `doc1${RUN}`;
let docItem = 0;
let docVersion = 0;

it("8 sections give a ready profile after batch 0 (6 of 8 read, no model call of its own), then the complete one after batch 1 with its one analysis call", async () => {
  docItem = await itemFor("nofo.html");
  docVersion = await saveVersion(docItem, nofo(TAG));
  hold = true;
  expect(await batch(docVersion, 0)).toBe("queued");
  await work();

  // after batch 0: published items, code missing evidence and patterns, with no analysis and no call
  const [first] = await profiles();
  expect(first).toMatchObject({ version: 1, status: "ready", sections_read: 6, sections_total: 8, published_count: 3, inferred_count: 0, dropped_unsupported: 1, dropped_unclear: 0, data_origin: "simulated" });
  expect(first!.source_version_ids).toEqual([docVersion]);
  expect(inferCalls()).toBe(0);
  const partial = await itemsOf(first!.id);
  expect(partial.filter((i) => i.origin === "extract").map((i) => [i.part, i.text, i.support])).toEqual([
    ["eligibility", ELIGIBLE, "code_model"], ["eligibility", "Individuals may not apply.", "code_model"], ["program_purpose", PURPOSE, "code"],
  ]);
  // fix round 1 (I-5): nothing is called unpublished before every section is read
  expect(partial.find((i) => i.part === "criterion")).toMatchObject({ origin: "code", claim_type: "missing_evidence", text: "No scoring criteria found in the sections read so far (6 of 8)." });
  expect(partial.some((i) => i.text.includes("publishes no"))).toBe(false);
  const patterns = partial.filter((i) => i.claim_type === "historical_pattern");
  expect(patterns.length).toBeGreaterThan(0);
  const linked = ok(await admin.from("grant_award_links").select("award_id").eq("opportunity_id", grantId).order("award_id"), "read the links").map((l) => l.award_id);
  for (const p of patterns) expect(p).toMatchObject({ origin: "code", part: "historical_award", award_ids: linked, n: (p.value as { n: number }).n });
  expect(partial.some((i) => i.origin === "infer")).toBe(false);

  // batch 1, then the final assembly with its one analysis call
  hold = false;
  superuserExec(`update public.grant_jobs set run_after = now() where client_id = ${clientId} and status = 'queued' and kind = 'extract_section'`);
  await work();
  const done = await current();
  expect(done).toMatchObject({ version: 2, sections_read: 8, sections_total: 8, published_count: 4, inferred_count: 2, dropped_unsupported: 2 }); // C's invented quote, and the odds item
  expect(done.prompt_versions).toMatchObject({ infer: "infer-1" });
  expect((await profiles()).map((p) => p.status)).toEqual(["superseded", "ready"]);
  const items = await itemsOf(done.id);
  expect(items.find((i) => i.part === "application_instruction")).toMatchObject({ origin: "extract", text: AMENDED });
  expect(items.find((i) => i.part === "criterion")!.text).toBe("This funder publishes no scoring criteria in the documents read (Notice nofo.html).");
  const inferred = items.filter((i) => i.origin === "infer");
  expect(inferred.map((i) => [i.claim_type, i.text, i.confidence])).toEqual([["reasonable_analysis", ANALYSIS, "medium"], ["reasonable_analysis", PATTERN_ANALYSIS, "low"]]);
  const idOf = (pred: (i: (typeof items)[number]) => boolean) => items.find(pred)!.id;
  expect(inferred[0]!.builds_on).toEqual([idOf((i) => i.text === ELIGIBLE)]);
  expect(inferred[1]!.builds_on).toEqual([idOf((i) => i.claim_type === "historical_pattern" && i.text.includes("small business"))]);

  // one call: grant_infer with its own time limit, in its own job, recorded as a profile_infer run
  expect(inferCalls()).toBe(1);
  expect(record.calls.find((c) => c.kind === "grant_infer")!.timeoutMs).toBe(240_000);
  expect(perJob.every((n) => n <= 1)).toBe(true);
  expect(await runs()).toEqual([expect.objectContaining({ workflow: "profile_infer", step: "infer", prompt_version: "infer-1", outcome: "ok", dropped_unsupported: 1, model: "claude-opus-5-5" })]);
  expect((await runs())[0]!.cost_microcents).toBeGreaterThan(0);
  // the infer jobs of each batch and the final one all ended
  expect((await jobsOf("infer_profile")).every((j) => j.status === "done")).toBe(true);
});

it("every published item resolves to its quote in the stored section text", async () => {
  const items = (await itemsOf((await current()).id)).filter((i) => i.origin === "extract");
  expect(items.length).toBe(4);
  for (const i of items) {
    const section = ok(await admin.from("grant_knowledge_sections").select("text, char_start").eq("id", i.section_id!).single(), "read the section");
    expect(citationHolds({ text: section.text!, char_start: section.char_start }, { quote: i.quote!, char_start: i.char_start!, char_end: i.char_end! })).toBe(true);
  }
});

it("a final job run twice makes no second analysis call when the infer cache holds the answer", async () => {
  const before = await current();
  const final = (await jobsOf("infer_profile")).filter((j) => (j.payload as { final: boolean }).final).at(-1)!;
  const calls = inferCalls();
  superuserExec(`update public.grant_jobs set status = 'running', locked_until = now() - interval '1 minute' where id = ${final.id}`);
  await work();
  expect(inferCalls()).toBe(calls);
  expect(await current()).toEqual(before);
  expect(await runs()).toHaveLength(1);
});

it("a final job whose analysis is cached makes no call and is never refused at the limit (carry 7)", async () => {
  usage(2_000 * 1_000_000 + 5); // over the $20.00 default
  const before = await current();
  const calls = record.calls.length;
  try {
    await enqueueGrantJob(admin, { kind: "infer_profile", payload: { opportunity_id: grantId, final: true, requested_by: null }, clientId, dedupeKey: `infer:${grantId}:final` });
    await work();
  } finally {
    usage(0);
  }
  expect(record.calls.length).toBe(calls);
  expect((await runs()).filter((r) => r.outcome === "cap_reached")).toEqual([]);
  expect(await current()).toEqual(before);
  expect((await jobsOf("infer_profile")).at(-1)).toMatchObject({ status: "done", last_error_code: null });
});

it("new award records linked by a sync, then a footer-only re-fetch: no new version, no model call, and the approval is kept (fix round 1, T24-b)", async () => {
  const before = await current();
  ok(await owner.client.rpc("grant_profile_review_save", { p_profile_id: before.id, p: { removed: [], licence_checked: true } as Json }), "save the review");
  await owner.client.rpc("grant_profile_review_approve", { p_profile_id: before.id }).then((r) => expect(r.error).toBeNull());
  expect(await approved(before.id)).toBe(true);
  addAwards(4, 4); // the 30-day award sync links a new record; it recomputes nothing (spec §8.3.5)
  const calls = record.calls.length;
  const v2 = await saveVersion(docItem, nofo(TAG, "November 2"));
  expect(v2).not.toBe(docVersion);
  expect(await batch(v2, 0)).toBe("queued");
  await work();
  expect(record.calls.slice(calls).map((c) => c.kind)).toEqual(["grant_extract"]); // Section G alone was read again; no analysis call
  expect((await profiles()).map((p) => p.version)).toEqual([1, 2]);
  const after = await current();
  expect(after).toMatchObject({ id: before.id, version: 2, sections_read: 8, inferred_count: 2 });
  expect(after.source_version_ids).toEqual([v2]);
  expect(await approved(after.id)).toBe(true);
  // the patterns are still the first build's, over its three records
  for (const p of (await itemsOf(after.id)).filter((i) => i.claim_type === "historical_pattern")) expect(p.award_ids).toHaveLength(3);
  docVersion = v2;
});

it("a new infer PROMPT_VERSION alone makes no call and writes no version (fix round 1, T24-b)", async () => {
  const before = await current();
  const calls = record.calls.length;
  record.inferVersion = "infer-test-2";
  try {
    await enqueueGrantJob(admin, { kind: "infer_profile", payload: { opportunity_id: grantId, final: true, requested_by: null }, clientId, dedupeKey: `infer:${grantId}:final` });
    await work();
  } finally {
    record.inferVersion = null;
  }
  expect(record.calls.length).toBe(calls);
  expect(await current()).toEqual(before);
  expect(await approved(before.id)).toBe(true);
});

it("refresh: true computes the patterns and the analysis again: the records linked since, one call, a new version", async () => {
  const before = await current();
  await enqueueGrantJob(admin, { kind: "infer_profile", payload: { opportunity_id: grantId, final: false, requested_by: owner.id, refresh: true }, clientId, dedupeKey: `infer:${grantId}:refresh:${clientId}` });
  await work();
  const after = await current();
  expect(after.version).toBe(before.version + 1);
  expect(after.inferred_count).toBe(2);
  expect(inferCalls()).toBe(2); // the patterns changed, so the analysis was asked for again
  const patterns = (await itemsOf(after.id)).filter((i) => i.claim_type === "historical_pattern");
  for (const p of patterns) expect(p.award_ids).toHaveLength(4);
  const told = ok(await admin.from("notifications").select("user_id, text").eq("client_id", clientId).like("engine_key", `grant_profile_ready:${after.id}:%`), "read the notices");
  expect(told.map((n) => n.user_id)).toContain(owner.id);
  expect(told[0]!.text).toBe(`Funder research for Rural Water ${RUN} is ready to review`);
});

it("at the limit, an analysis not in the cache is not called: one cap_reached run, owners and admins told to raise the limit and start again (carry 5)", async () => {
  addAwards(5, 5);
  usage(2_000 * 1_000_000 - 1);
  const calls = record.calls.length;
  try {
    await enqueueGrantJob(admin, { kind: "infer_profile", payload: { opportunity_id: grantId, final: false, requested_by: null, refresh: true }, clientId, dedupeKey: `infer:${grantId}:refresh:${clientId}` });
    await work();
  } finally {
    usage(0);
  }
  expect(record.calls.length).toBe(calls);
  expect((await runs()).at(-1)).toMatchObject({ workflow: "profile_infer", step: "infer", outcome: "cap_reached", model: null, cost_microcents: 0 });
  expect((await jobsOf("infer_profile")).at(-1)).toMatchObject({ status: "done", last_error_code: "cap_reached" });
  // the published items and the new patterns are kept; the analysis waits for the limit
  const after = await current();
  expect(after.inferred_count).toBe(0);
  const notes = ok(await admin.from("notifications").select("user_id, text").eq("client_id", clientId).like("engine_key", `grant_research:${grantId}:cap_reached:%`), "read the notices");
  expect(notes.map((n) => n.user_id).sort()).toEqual([owner.id, adminMember.id].sort());
  expect(notes[0]!.text).toMatch(/^Research on Rural Water \S+ paused: its next step may use up to \$\d+\.\d\d of AI, which would pass this client account's monthly AI limit\. Raise the limit, then start the research again\.$/);
});

it("an award sync after a version with no analysis, then a re-fetch: the patterns are kept and no version is written (fix round 2, N-3)", async () => {
  const before = await current();
  expect(before.inferred_count).toBe(0); // the limit stopped its analysis
  const sizes = async (profileId: number) => (await itemsOf(profileId)).filter((i) => i.claim_type === "historical_pattern").map((i) => i.award_ids.length);
  expect(await sizes(before.id)).not.toHaveLength(0);
  addAwards(6, 6); // the award sync links one more record
  // the analysis is refused this time, so the final assembly cannot add it either
  claude.reply = (body) => (contentOf(body).includes("Award patterns:") ? message(body, { items: [] }, { stop_reason: "refusal", content: [] }) : standard(body));
  const v = await saveVersion(docItem, nofo(TAG, "November 3"));
  try {
    expect(await batch(v, 0)).toBe("queued");
    await work();
  } finally {
    claude.reply = standard;
  }
  const after = await current();
  expect(after).toMatchObject({ id: before.id, version: before.version, inferred_count: 0 });
  expect(after.source_version_ids).toEqual([v]);
  expect(await sizes(after.id)).toEqual(await sizes(before.id)); // still over the five records, not six
  docVersion = v;
});

it("a final requested while another is running gets its own job after it, never merged into it (fix round 1, I-2)", async () => {
  let running: number | null = null;
  let asked: number | null = null;
  claude.reply = async (body) => {
    if (contentOf(body).includes("Award patterns:") && asked === null) {
      running = ok(await admin.from("grant_jobs").select("id").eq("kind", "infer_profile").eq("status", "running").eq("client_id", clientId), "read the running job")[0]!.id;
      asked = await enqueueGrantJob(admin, { kind: "infer_profile", payload: { opportunity_id: grantId, final: true, requested_by: owner.id }, clientId, dedupeKey: `infer:${grantId}:final` });
    }
    return standard(body);
  };
  const calls = inferCalls();
  try {
    // the last version has no analysis (the limit, then a refusal), so a person's final asks for it
    await enqueueGrantJob(admin, { kind: "infer_profile", payload: { opportunity_id: grantId, final: true, requested_by: owner.id }, clientId, dedupeKey: `infer:${grantId}:final` });
    await work();
  } finally {
    claude.reply = standard;
  }
  expect(running).not.toBeNull();
  expect(asked).not.toBe(running);
  const [first, second] = ok(await admin.from("grant_jobs").select("id, status, started_at, finished_at").in("id", [running!, asked!]).order("id"), "read the two jobs");
  expect([first!.status, second!.status]).toEqual(["done", "done"]);
  expect(Date.parse(second!.started_at!)).toBeGreaterThanOrEqual(Date.parse(first!.finished_at!));
  expect(inferCalls()).toBe(calls + 1); // the second found the analysis done and carried it forward
  expect((await current()).inferred_count).toBe(2);
});

it("an assembly of the grant waits while another has begun, queued again for later (fix round 1, I-2)", async () => {
  const before = await current();
  superuserExec(`insert into public.grant_jobs (kind, payload, client_id, status, locked_until, attempts, started_at)
                 values ('infer_profile', '{"opportunity_id": ${grantId}, "final": true, "requested_by": null, "began": true}', ${clientId}, 'running',
                         now() + interval '5 minutes', 1, now())`);
  try {
    await enqueueGrantJob(admin, { kind: "infer_profile", payload: { opportunity_id: grantId, final: false, requested_by: null }, clientId, dedupeKey: `infer:${grantId}:waits` });
    const started = Date.now();
    await work();
    const jobs = (await jobsOf("infer_profile")).filter((j) => j.dedupe_key === `infer:${grantId}:waits`);
    expect(jobs.map((j) => [j.status, j.last_error_code])).toEqual([["done", "assembly_running"], ["queued", null]]);
    expect(Date.parse(jobs[1]!.run_after)).toBeGreaterThan(started + 30_000);
    expect(await current()).toEqual(before);
  } finally {
    superuserExec(`delete from public.grant_jobs where client_id = ${clientId} and kind = 'infer_profile' and status in ('queued', 'running')`);
  }
});

it("while the grant's award sync is still running the job queues itself again for later and writes no pattern", async () => {
  const waiting = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `t24-${RUN}-wait`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Waiting ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/t24-${RUN}-wait`, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true, attachments: [],
      assistance_listings: ["98.765"],
    } as Json,
  }), "write the grant")[0]!.id;
  // the listing's sync is queued (not due, so this run does not take it) and has not finished its details
  await enqueueGrantJob(admin, { kind: "sync_awards", payload: { listing: "98.765", phase: "list", n: 0 }, dedupeKey: `sync_awards:98.765:list:0`, runAfter: new Date(Date.now() + 3_600_000) });
  // review M-5: the grant has a document read, so only the wait keeps a version from being written
  const version = await saveVersion(await itemFor("waiting.html", waiting), nofo(`wait${RUN}`).slice(0, 1));
  expect(await batch(version, 0, waiting)).toBe("queued");
  const started = Date.now();
  await work();
  const jobs = (await jobsOf("infer_profile")).filter((j) => (j.payload as { opportunity_id: number }).opportunity_id === waiting);
  expect(jobs.filter((j) => j.status === "done").map((j) => j.last_error_code)).toEqual(["awards_pending", "awards_pending"]); // the final and batch 0's
  const again = jobs.filter((j) => j.status === "queued");
  expect(again.map((j) => j.dedupe_key).sort()).toEqual([`infer:${waiting}:${version}:0`, `infer:${waiting}:final`].sort());
  for (const j of again) expect(Date.parse(j.run_after)).toBeGreaterThan(started + 4 * 60_000);
  expect(await profiles(waiting)).toEqual([]);
});

let fundedId = 0;
let guideId = 0;
it("the grant's profile reads its funder's reviewed documents: a funder-scope reviewer-guidance item, with its quote (fix round 1, T24-c)", async () => {
  const code = `T24${RUN.toUpperCase()}`;
  superuserExec(`insert into public.grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:t24-${RUN}', 'Funder ${RUN}', 'federal_agency', 'live', 'tests')`);
  superuserExec(`insert into public.grant_funder_codes (source_key, code, funder_id) select 'grants_gov', '${code}', id from public.grant_funders where funder_key = 'us:t24-${RUN}'`);
  const funded = (fundedId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `t24-${RUN}-funded`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Funded ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/t24-${RUN}-funded`, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true, attachments: [],
      funder_code: code,
    } as Json,
  }), "write the grant")[0]!.id);
  superuserExec(`insert into public.grant_knowledge_items (scope, funder_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, reviewed_by, reviewed_at, data_origin, retrieved_from)
                 select 'funder', id, 'reviewer_guidance', 'Reviewer guide ${RUN}', 'https://www.nsf.gov/${RUN}/reviewer-guide', 'public_domain_us_gov', '17 U.S.C. 105', 'verified',
                        gen_random_uuid(), now(), 'simulated', 'http://127.0.0.1'
                 from public.grant_funders where funder_key = 'us:t24-${RUN}'`);
  const guide = (guideId = ok(await admin.from("grant_knowledge_items").select("id").eq("source_url", `https://www.nsf.gov/${RUN}/reviewer-guide`).single(), "read the guide").id);
  await saveVersion(guide, [`Reviewer guidance ${FUNDER_TAG} ${GUIDANCE}`]);
  // "Research this funder": the grant's documents are registered, and its funder's are read for it
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { opportunity_id: funded, requested_by: owner.id }, clientId, dedupeKey: `fetch_docs:${funded}` });
  await work();
  const [profile] = (await profiles(funded)).filter((p) => p.status === "ready");
  expect(profile).toBeDefined();
  const item = (await itemsOf(profile!.id)).find((i) => i.part === "reviewer_guidance" && i.origin === "extract");
  expect(item).toMatchObject({ claim_type: "official_requirement", text: GUIDANCE, quote: GUIDANCE });
  const section = ok(await admin.from("grant_knowledge_sections").select("text, char_start, item_id").eq("id", item!.section_id!).single(), "read the section");
  expect(section.item_id).toBe(guide);
  expect(citationHolds({ text: section.text!, char_start: section.char_start }, { quote: item!.quote!, char_start: item!.char_start!, char_end: item!.char_end! })).toBe(true);
});

it("a funder document's new version counts only once read for the grant: the grant's re-fetch keeps its version and approval; Research this funder reads it (fix round 2, N-1)", async () => {
  const readyOf = async () => (await profiles(fundedId)).find((p) => p.status === "ready")!;
  const guideVersion = async () => ok(await admin.from("grant_knowledge_items").select("current_version_id").eq("id", guideId).single(), "read the guide").current_version_id!;
  // the grant's own NOFO, read with the funder's guidance, and approved
  const nofoItem = await itemFor("funded-nofo.html", fundedId);
  expect(await batch(await saveVersion(nofoItem, nofo(`fund${RUN}`)), 0, fundedId)).toBe("queued");
  await work();
  const approvedOne = await readyOf();
  expect(approvedOne).toMatchObject({ sections_read: 9, sections_total: 9 }); // the NOFO's 8 and the guide's 1
  ok(await owner.client.rpc("grant_profile_review_save", { p_profile_id: approvedOne.id, p: { removed: [], licence_checked: true } as Json }), "save the review");
  await owner.client.rpc("grant_profile_review_approve", { p_profile_id: approvedOne.id }).then((r) => expect(r.error).toBeNull());
  const oldGuide = await guideVersion();
  // the funder's document is fetched again with new text, by the schedule (no client): its new version is not read for this grant yet
  const newGuide = await saveVersion(guideId, [`Reviewer guidance ${FUNDER_TAG} ${GUIDANCE} Revised this year.`]);
  expect(newGuide).not.toBe(oldGuide);
  expect(await guideVersion()).toBe(newGuide);
  // the grant's NOFO is fetched again with only its footer changed
  const calls = record.calls.length;
  expect(await batch(await saveVersion(nofoItem, nofo(`fund${RUN}`, "November 2")), 0, fundedId)).toBe("queued");
  await work();
  expect(record.calls.slice(calls).map((c) => c.kind)).toEqual(["grant_extract"]); // Section G alone; nothing of the guide
  const after = await readyOf();
  expect(after).toMatchObject({ id: approvedOne.id, version: approvedOne.version, sections_read: 8, sections_total: 8 });
  expect(after.source_version_ids).toContain(oldGuide); // what was read and approved stands
  expect(after.source_version_ids).not.toContain(newGuide); // "Not read for this grant yet"
  expect(await approved(after.id)).toBe(true);
  expect((await itemsOf(after.id)).some((i) => i.text.startsWith("Not found"))).toBe(false);
  // a person's "Research this funder" reads the new version, and it counts
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { opportunity_id: fundedId, requested_by: owner.id }, clientId, dedupeKey: `fetch_docs:${fundedId}` });
  await settle(fundedId); // since Task 28a it reads the grant's own NOFO again too, so the guide's final waits for the NOFO's batch 1 (G3B-d)
  const read = await readyOf();
  expect(read.source_version_ids).toContain(newGuide);
  expect(read).toMatchObject({ sections_read: 9, sections_total: 9 });
  expect((await itemsOf(read.id)).find((i) => i.part === "reviewer_guidance")).toMatchObject({ quote: GUIDANCE });
});

it("a grant with 2 award records at its first build gains no pattern when a sync links a third, keeps its approval, and gets the pattern on a refresh (Task 25 carry 3)", async () => {
  const few = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `t24-${RUN}-few`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Few ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/t24-${RUN}-few`, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true, attachments: [],
    } as Json,
  }), "write the grant")[0]!.id;
  // award records linked to this grant only (afterAll removes them with the other t24 rows)
  const link = (from: number, to: number) => {
    superuserExec(`insert into public.grant_awards (source_id, recipient_name, recipient_classes, amount_obligated_cents, fiscal_year, assistance_listings, official_url, retrieved_from, data_origin, content_hash)
                   select 't24-${RUN}-few-' || i, 'Recipient ' || i, '{small_business}', 1000000 * i, 2025, '{47.084}', 'https://www.usaspending.gov/award/t24-${RUN}-few-' || i,
                          'https://api.usaspending.gov', 'simulated', ''
                   from generate_series(${from}, ${to}) i`);
    superuserExec(`insert into public.grant_award_links (award_id, opportunity_id, match_level)
                   select id, ${few}, 'program' from public.grant_awards where source_id like 't24-${RUN}-few-%' on conflict do nothing`);
  };
  const patternsOf = async (profileId: number) => (await itemsOf(profileId)).filter((i) => i.claim_type === "historical_pattern");
  const readyOf = async () => (await profiles(few)).find((p) => p.status === "ready")!;
  link(1, 2);
  const nofoItem = await itemFor("few-nofo.html", few);
  expect(await batch(await saveVersion(nofoItem, nofo(`few${RUN}`)), 0, few)).toBe("queued");
  await work();
  const first = await readyOf();
  expect(await patternsOf(first.id)).toEqual([]); // 2 records: below PATTERN_MIN_AWARDS
  ok(await owner.client.rpc("grant_profile_review_save", { p_profile_id: first.id, p: { removed: [], licence_checked: true } as Json }), "save the review");
  await owner.client.rpc("grant_profile_review_approve", { p_profile_id: first.id }).then((r) => expect(r.error).toBeNull());
  link(3, 3); // the 30-day sync links a third record
  expect(await batch(await saveVersion(nofoItem, nofo(`few${RUN}`, "November 2")), 0, few)).toBe("queued");
  await work();
  const after = await readyOf();
  expect(after).toMatchObject({ id: first.id, version: first.version });
  expect(await patternsOf(after.id)).toEqual([]);
  expect(await approved(after.id)).toBe(true);
  // a person's "Refresh analysis" computes the patterns over the three records: a new version, needing approval
  await enqueueGrantJob(admin, { kind: "infer_profile", payload: { opportunity_id: few, final: false, requested_by: owner.id, refresh: true }, clientId, dedupeKey: `infer:${few}:refresh:${clientId}` });
  await work();
  const refreshed = await readyOf();
  expect(refreshed.version).toBe(first.version + 1);
  const patterns = await patternsOf(refreshed.id);
  expect(patterns.length).toBeGreaterThan(0);
  for (const p of patterns) expect(p.award_ids).toHaveLength(3);
  expect(await approved(refreshed.id)).toBe(false);
});

it("a version that carries the analysis forward still counts the analysis the checker removed at its build (Task 26 carry 5)", async () => {
  const carried = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `t24-${RUN}-carried`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Carried ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/t24-${RUN}-carried`, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true, attachments: [],
    } as Json,
  }), "write the grant")[0]!.id;
  const readyOf = async () => (await profiles(carried)).find((p) => p.status === "ready")!;
  const tag = `carried${RUN}`;
  const nofoItem = await itemFor("carried-nofo.html", carried);
  expect(await batch(await saveVersion(nofoItem, nofo(tag)), 0, carried)).toBe("queued");
  await work();
  const built = await readyOf();
  // C's invented quote, and the analysis item that states odds
  expect(built).toMatchObject({ sections_read: 8, inferred_count: 1, dropped_unsupported: 2 });
  expect(built.prompt_versions).toMatchObject({ infer: "infer-1" });

  // Section F now states a reporting rule: a new published statement, so a new version, and the analysis is carried forward with no call
  const REPORTS = "Reports are sent through the online portal of the program office.";
  const pages = nofo(tag).map((p) => (p.startsWith("Section F.") ? `${p} ${REPORTS}` : p));
  claude.reply = (body) => (/Section: Section F\./.test(contentOf(body))
    ? message(body, { items: [{ part: "application_instruction", text: REPORTS, quote: REPORTS, value_json: null }] })
    : standard(body));
  const calls = inferCalls();
  try {
    expect(await batch(await saveVersion(nofoItem, pages), 0, carried)).toBe("queued");
    await work();
  } finally {
    claude.reply = standard;
  }
  const after = await readyOf();
  expect(after.version).toBe(built.version + 1);
  expect(inferCalls()).toBe(calls);
  expect(after).toMatchObject({ published_count: built.published_count + 1, inferred_count: 1, dropped_unsupported: 2 });
});

// ---------------------------------------------------------------- Task 28a (rulings G3B-a, G3B-b): one version per re-read, approved sentences kept
let multiId = 0;
let multiItem = 0;
const multiReady = async () => (await profiles(multiId)).find((p) => p.status === "ready")!;
// the footer's date line on Section A (batch 0) and Section H (batch 1), so a footer-only change touches both batches
const footed = (revised: string, tag = `multi${RUN}`) => nofo(tag).map((p) => (p.startsWith("Section A.") || p.startsWith("Section H.") ? `${p} Page footer: issued ${revised}.` : p));

it("a footer-only change spread over two batches writes no version and keeps the approval: only the re-read's final assembly writes (G3B-a I-2)", async () => {
  multiId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `t24-${RUN}-multi`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Multi ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/t24-${RUN}-multi`, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true, attachments: [],
    } as Json,
  }), "write the grant")[0]!.id;
  multiItem = await itemFor("multi-nofo.html", multiId);
  expect(await batch(await saveVersion(multiItem, footed("May 1")), 0, multiId)).toBe("queued");
  await work();
  const first = await multiReady();
  expect(first).toMatchObject({ sections_read: 8, sections_total: 8 });
  ok(await owner.client.rpc("grant_profile_review_save", { p_profile_id: first.id, p: { licence_checked: true } as Json }), "save the review");
  await owner.client.rpc("grant_profile_review_approve", { p_profile_id: first.id }).then((r) => expect(r.error).toBeNull());
  const before = await profiles(multiId);

  const calls = record.calls.length;
  const v = await saveVersion(multiItem, footed("June 1"));
  expect(await batch(v, 0, multiId)).toBe("queued");
  await work();
  expect(record.calls.slice(calls).map((c) => c.kind)).toEqual(["grant_extract", "grant_extract"]); // A in batch 0, H in batch 1
  expect((await profiles(multiId)).map((p) => [p.id, p.version])).toEqual(before.map((p) => [p.id, p.version])); // no partial version, no new one
  const after = await multiReady();
  expect(after).toMatchObject({ id: first.id, sections_read: 8, sections_total: 8 });
  expect(after.source_version_ids).toEqual([v]);
  expect(await approved(after.id)).toBe(true);
});

it("a re-read where the model rewords an unchanged statement keeps the approved sentence, so the approval stands (G3B-a I-3, spec §8.3.5)", async () => {
  const before = await multiReady();
  const REWORDED = "The program pays for rural water systems in small towns.";
  claude.reply = (body) => (/Section: Section A\./.test(contentOf(body))
    ? message(body, { items: [{ part: "program_purpose", text: REWORDED, quote: PURPOSE, value_json: null }] })
    : standard(body));
  try {
    expect(await batch(await saveVersion(multiItem, footed("July 1")), 0, multiId)).toBe("queued");
    await work();
  } finally {
    claude.reply = standard;
  }
  const after = await multiReady();
  expect(after).toMatchObject({ id: before.id, version: before.version });
  expect((await itemsOf(after.id)).find((i) => i.part === "program_purpose")).toMatchObject({ text: PURPOSE, quote: PURPOSE });
  expect(await approved(after.id)).toBe(true);
});

it("two own documents with footer-only changes, read at the same time, write no version and keep the approval: a final waits while another is read (G3B-d)", async () => {
  const pair = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `t24-${RUN}-pair`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Pair ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/t24-${RUN}-pair`, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true, attachments: [],
    } as Json,
  }), "write the grant")[0]!.id;
  const readyOf = async () => (await profiles(pair)).find((p) => p.status === "ready")!;
  const finals = async () => (await jobsOf("infer_profile")).filter((j) => j.dedupe_key === `infer:${pair}:final`);
  // a guide of four sections (one batch, its footer on Section A) and a NOFO of eight (two batches, its footer on Sections A and H)
  const guide = (revised: string) => footed(revised, `guide${RUN}`).slice(0, 4);
  const guideItem = await itemFor("pair-guide.html", pair);
  const nofoItem = await itemFor("pair-nofo.html", pair);
  expect(await batch(await saveVersion(guideItem, guide("May 1")), 0, pair)).toBe("queued");
  expect(await batch(await saveVersion(nofoItem, footed("May 1", `pair${RUN}`)), 0, pair)).toBe("queued");
  await settle(pair);
  const first = await readyOf();
  expect(first).toMatchObject({ sections_read: 12, sections_total: 12 });
  ok(await owner.client.rpc("grant_profile_review_save", { p_profile_id: first.id, p: { licence_checked: true } as Json }), "save the review");
  await owner.client.rpc("grant_profile_review_approve", { p_profile_id: first.id }).then((r) => expect(r.error).toBeNull());
  const before = await profiles(pair);
  const earlier = new Set((await finals()).map((j) => j.id));

  // both footers change; the guide's final comes up while the NOFO's batch 1 is still to be read, so it waits instead of writing
  const v1 = await saveVersion(guideItem, guide("June 1"));
  const v2 = await saveVersion(nofoItem, footed("June 1", `pair${RUN}`));
  expect(await batch(v1, 0, pair)).toBe("queued");
  expect(await batch(v2, 0, pair)).toBe("queued");
  await work();
  const waited = (await finals()).filter((j) => !earlier.has(j.id));
  expect(waited.map((j) => [j.status, j.last_error_code])).toEqual([["done", "documents_reading"], ["queued", null]]); // the NOFO's final joined the waiting copy
  expect((await profiles(pair)).map((p) => [p.id, p.version])).toEqual(before.map((p) => [p.id, p.version]));
  await settle(pair);
  expect((await profiles(pair)).map((p) => [p.id, p.version])).toEqual(before.map((p) => [p.id, p.version])); // no partial version, no new one
  const after = await readyOf();
  expect(after).toMatchObject({ id: first.id, sections_read: 12, sections_total: 12 });
  expect([...after.source_version_ids].sort((a, b) => a - b)).toEqual([v1, v2].sort((a, b) => a - b));
  expect(await approved(after.id)).toBe(true);
});

let addedId = 0;
it("Research this funder reads every readable document of the grant, a shared one added outside the grant record too (T26 concern 2; the shared path)", async () => {
  const added = (addedId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `t24-${RUN}-added`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Added ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/t24-${RUN}-added`, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true, attachments: [],
    } as Json,
  }), "write the grant")[0]!.id);
  // a shared program-scope document of the grant: its address is in no field of the grant record, and nothing queued it
  const version = await saveVersion(await itemFor("added-guide.html", added), nofo(`added${RUN}`));
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { opportunity_id: added, requested_by: owner.id }, clientId, dedupeKey: `fetch_docs:${added}` });
  await work();
  const ready = (await profiles(added)).find((p) => p.status === "ready");
  expect(ready).toMatchObject({ sections_read: 8, sections_total: 8 });
  expect(ready!.source_version_ids).toEqual([version]);
});

it("a document an agency added itself, on a public grant, is not read into the shared research, adds nothing to the counts, and the page says so (ruling T28a-a I-B; the member path)", async () => {
  const WORDS = "Your agency's own document. Shared research does not read it. Add what it says as a statement by hand.";
  // the member path: an owner adds it on the Knowledge page (grant_knowledge_item_add makes it the agency's own), its licence is checked as a
  // federal notice's is, and a version of it is stored
  const itemId = ok(await owner.client.rpc("grant_knowledge_item_add", {
    p: { agency_id: fx.agencyId, scope: "program", opportunity_id: addedId, doc_type: "notice", title: `Agency guide ${RUN}`, source_url: `https://www.nsf.gov/${RUN}/agency-guide.html`, evidence_label: "verified" } as Json,
  }), "add the agency's document");
  superuserExec(`update public.grant_knowledge_items set licence_status = 'public_domain_us_gov', licence_basis = '17 U.S.C. 105', reviewed_by = '${owner.id}', reviewed_at = now() where id = ${itemId}`);
  const version = await saveVersion(itemId, nofo(`agency${RUN}`));
  const before = (await profiles(addedId)).find((p) => p.status === "ready")!;
  const calls = record.calls.length;
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { opportunity_id: addedId, requested_by: owner.id }, clientId, dedupeKey: `fetch_docs:${addedId}` });
  await settle(addedId);
  expect(record.calls.slice(calls)).toEqual([]); // the shared document is read already; the agency's own is never sent
  const ready = (await profiles(addedId)).find((p) => p.status === "ready")!;
  expect(ready).toMatchObject({ id: before.id, sections_read: 8, sections_total: 8 }); // its 8 sections add nothing
  expect(ready.source_version_ids).not.toContain(version);
  // the Funder research page, read with the member's own session, names it in these words; the shared one is not marked
  const page = await loadResearchPage(owner.client, clientId, addedId);
  expect(page!.sources.find((s) => s.id === itemId)).toMatchObject({ agencyOwn: true });
  expect(page!.sources.find((s) => s.title === "Notice added-guide.html")).toMatchObject({ agencyOwn: false });
  expect(WORDS).toBe(AGENCY_OWN_DOCUMENT);
});

it("a document a newer one replaced is never shown as current: the Knowledge and Funder research pages say Replaced by <its title>, its statements say so, and no form offers it for a citation (Task 28b)", async () => {
  const old = (p: Awaited<ReturnType<typeof loadResearchPage>>) => p!.sources.find((s) => s.title === "Notice added-guide.html")!;
  const before = await loadResearchPage(owner.client, clientId, addedId);
  expect(old(before)).toMatchObject({ replacedBy: null, citable: "text" });
  // the seed's way of recording a reissue: the old item names the new one
  const newer = await itemFor("added-guide-2.html", addedId);
  superuserExec(`update public.grant_knowledge_items set superseded_by = ${newer} where id = ${old(before).id}`);

  const page = await loadResearchPage(owner.client, clientId, addedId);
  expect(old(page)).toMatchObject({ replacedBy: "Notice added-guide-2.html", citable: null }); // not offered to the statement or AI rule forms
  expect(page!.sources.find((s) => s.id === newer)).toMatchObject({ replacedBy: null });
  const knowledge = await loadKnowledgeView(owner.client, fx.agencyId);
  expect(knowledge.items.find((i) => i.id === old(page).id)).toMatchObject({ supersededBy: "Notice added-guide-2.html" });
  expect(knowledge.items.find((i) => i.id === newer)).toMatchObject({ supersededBy: null });
  // the research built on it: each statement quoting it carries what replaced it
  const view = await loadProfileView(owner.client, clientId, addedId);
  const quoting = view.published.filter((i) => i.citation?.title === "Notice added-guide.html");
  expect(quoting.length).toBeGreaterThan(0);
  expect(quoting.every((i) => i.citation!.replacedBy === "Notice added-guide-2.html")).toBe(true);

  // fix round 1 (ruling T28b-a I-3). Phase 1: its successor has no version read for this grant, so a rebuild still reads the replaced
  // document, and no part it covered turns into "publishes no"
  const oldVersion = ok(await admin.from("grant_knowledge_items").select("current_version_id").eq("id", old(page).id).single(), "read the replaced item").current_version_id!;
  await enqueueGrantJob(admin, { kind: "infer_profile", payload: { opportunity_id: addedId, final: false, requested_by: owner.id, refresh: true }, clientId, dedupeKey: `infer:${addedId}:refresh:${clientId}` });
  await settle(addedId);
  const stillRead = (await profiles(addedId)).find((p) => p.status === "ready")!;
  expect(stillRead.source_version_ids).toContain(oldVersion);
  const titles = async () => new Set((await loadProfileView(owner.client, clientId, addedId)).published.flatMap((i) => (i.citation ? [i.citation.title] : [])));
  expect(await titles()).toEqual(new Set(["Notice added-guide.html"]));

  // Phase 2: once the successor's current version is read whole for this grant, research reads the replaced document no more
  const newVersion = await saveVersion(newer, nofo(`succ${RUN}`));
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { opportunity_id: addedId, requested_by: owner.id }, clientId, dedupeKey: `fetch_docs:${addedId}` });
  await settle(addedId);
  const read = (await profiles(addedId)).find((p) => p.status === "ready")!;
  expect(read.source_version_ids).toEqual([newVersion]);
  expect(read).toMatchObject({ sections_read: 8, sections_total: 8 }); // the replaced document's 8 sections count no more
  expect(await titles()).toEqual(new Set(["Notice added-guide-2.html"]));
  expect(old(await loadResearchPage(owner.client, clientId, addedId))).toMatchObject({ replacedBy: "Notice added-guide-2.html" }); // still listed, as replaced
});

// ---------------------------------------------------------------- fix round 4 (ruling T28b-d): a replaced funder guide, once its successor was read
const GUIDANCE_2 = "Reviewers will weigh the budget plan closely for every applicant to this program.";
const SUCC_TAG = `succguide${RUN}`;
let successorId = 0;
const fundedReady = async () => (await profiles(fundedId)).find((p) => p.status === "ready")!;
const currentOf = async (itemId: number) => ok(await admin.from("grant_knowledge_items").select("current_version_id").eq("id", itemId).single(), "read an item").current_version_id!;
const researchFunded = async () => {
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { opportunity_id: fundedId, requested_by: owner.id }, clientId, dedupeKey: `fetch_docs:${fundedId}` });
  await settle(fundedId);
};
// the successor's one statement, in its own words, so a replaced guide read beside it would change the items
const withSuccessor = (body: Record<string, unknown>) => {
  const content = contentOf(body);
  return content.includes(SUCC_TAG) && !content.includes("Claims to check:")
    ? message(body, { items: [{ part: "reviewer_guidance", text: GUIDANCE_2, quote: GUIDANCE_2, value_json: '{"criterion_item_id":null}' }] })
    : standard(body);
};

it("a replaced funder guide stays out once its successor was read: the successor's new version, then the grant's re-fetch, write no version and keep the approval (fix round 4, ruling T28b-d)", async () => {
  claude.reply = withSuccessor;
  try {
    superuserExec(`insert into public.grant_knowledge_items (scope, funder_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, reviewed_by, reviewed_at, data_origin, retrieved_from)
                   select 'funder', id, 'reviewer_guidance', 'Reviewer guide 2 ${RUN}', 'https://www.nsf.gov/${RUN}/reviewer-guide-2', 'public_domain_us_gov', '17 U.S.C. 105', 'verified',
                          gen_random_uuid(), now(), 'simulated', 'http://127.0.0.1'
                   from public.grant_funders where funder_key = 'us:t24-${RUN}'`);
    successorId = ok(await admin.from("grant_knowledge_items").select("id").eq("source_url", `https://www.nsf.gov/${RUN}/reviewer-guide-2`).single(), "read the successor").id;
    const first = await saveVersion(successorId, [`Reviewer guidance ${SUCC_TAG} ${GUIDANCE_2}`]);
    superuserExec(`update public.grant_knowledge_items set superseded_by = ${successorId} where id = ${guideId}`);
    const replaced = await currentOf(guideId);
    // "Research this funder" reads the successor whole: the replaced guide is read no more, and the research is approved
    await researchFunded();
    const approvedOne = await fundedReady();
    expect(approvedOne.source_version_ids).toContain(first);
    expect(approvedOne.source_version_ids).not.toContain(replaced);
    expect(approvedOne).toMatchObject({ sections_read: 9, sections_total: 9 }); // the NOFO's 8 and the successor's 1
    ok(await owner.client.rpc("grant_profile_review_save", { p_profile_id: approvedOne.id, p: { removed: [], licence_checked: true } as Json }), "save the review");
    await owner.client.rpc("grant_profile_review_approve", { p_profile_id: approvedOne.id }).then((r) => expect(r.error).toBeNull());
    // the schedule (no client) fetches the successor again with new text: its new version is not read for this grant yet
    const second = await saveVersion(successorId, [`Reviewer guidance ${SUCC_TAG} ${GUIDANCE_2} Revised this year.`]);
    expect(second).not.toBe(first);
    // the grant's NOFO is fetched again with only its footer changed
    const calls = record.calls.length;
    expect(await batch(await saveVersion(await itemFor("funded-nofo.html", fundedId), nofo(`fund${RUN}`, "November 3")), 0, fundedId)).toBe("queued");
    await work();
    expect(record.calls.slice(calls).map((c) => c.kind)).toEqual(["grant_extract"]); // Section G alone
    const after = await fundedReady();
    expect(after).toMatchObject({ id: approvedOne.id, version: approvedOne.version }); // no extra version
    expect(after.source_version_ids).toContain(first); // the successor as it was read and approved
    expect(after.source_version_ids).not.toContain(second);
    expect(after.source_version_ids).not.toContain(replaced); // the replaced guide is not read again beside it
    expect(await approved(after.id)).toBe(true);
    expect((await itemsOf(after.id)).filter((i) => i.part === "reviewer_guidance").map((i) => i.quote)).toEqual([GUIDANCE_2]);
  } finally {
    claude.reply = standard;
  }
});

it("a replaced guide research skips costs nothing: not in the progress list, not in the owner's figure, not queued for reading (fix round 4, Minor 1)", async () => {
  claude.reply = withSuccessor;
  try {
    const grant = ok(await admin.from("grant_opportunities").select("id, owner_agency_id, official_url, additional_info_url, attachments").eq("id", fundedId).single(), "read the grant");
    const progress = () => loadResearchProgress(clientId, grant, { complete: true, figure: true, analysed: true });
    // the progress list: the successor is there, the replaced guide is not
    const before = await progress();
    expect(before.documents.map((d) => d.id)).toContain(successorId);
    expect(before.documents.map((d) => d.id)).not.toContain(guideId);
    // the figure: the successor's unread version is counted; a new, unread version of the replaced guide adds nothing
    expect(before.reserveMicrocents).toBeGreaterThan(0);
    const unread = await saveVersion(guideId, [`Reviewer guidance ${FUNDER_TAG} ${GUIDANCE} Revised once more.`]);
    expect((await progress()).reserveMicrocents).toBe(before.reserveMicrocents);
    // the queue: "Research this funder" reads the successor's new version and queues nothing of the replaced guide
    await researchFunded();
    expect((await jobsOf("extract_section")).filter((j) => (j.payload as { version_id?: number }).version_id === unread)).toEqual([]);
    const read = await fundedReady();
    expect(read.source_version_ids).toContain(await currentOf(successorId));
    expect(read.source_version_ids).not.toContain(unread);
  } finally {
    claude.reply = standard;
  }
});

// Task 28c (task-26-review.md M-4): a page load reads each section's stored answers once, at once; the owner's figure counts the calls
// not in the cache from the same reads. Counted at the request: each read is one grant_research_cache_get.
it("a page load reads each section's stored answers once: the owner's figure uses the same reads (Task 28c, T26 M-4)", async () => {
  const grant = ok(await admin.from("grant_opportunities").select("id, owner_agency_id, official_url, additional_info_url, attachments").eq("id", grantId).single(), "read the grant");
  const cacheReads = async (figure: boolean) => {
    const spy = vi.spyOn(globalThis, "fetch");
    try {
      await loadResearchProgress(clientId, grant, { complete: true, figure, analysed: true });
      return spy.mock.calls.filter(([input]) => String(input instanceof Request ? input.url : input).includes("/rpc/grant_research_cache_get")).length;
    } finally {
      spy.mockRestore();
    }
  };
  const staff = await cacheReads(false);
  expect(staff).toBeGreaterThanOrEqual(8); // the NOFO's 8 sections, and their support answers
  expect(await cacheReads(true)).toBe(staff);
});

// Task 28c (task-26-review.md M-6): a section whose last reading gave no answer says so however many runs other sections have had since
// (the page read the newest 1,000 runs of the document's sections, so a busy document's older outcome dropped off)
it("a section whose last reading gave no answer shows as such after 1,000 newer runs of another section (Task 28c, T26 M-6)", async () => {
  const opportunityId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `t24-${RUN}-m6`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Busy notice ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/t24-${RUN}-m6`, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true, attachments: [],
    } as Json,
  }), "write the grant")[0]!.id;
  const item = await itemFor("busy.html", opportunityId);
  const version = await saveVersion(item, [`Section A. Program Description busy${RUN} ${PURPOSE}`, `Section B. Award Information busy${RUN} The largest award is $50,000 for each project.`,
    `Section C. Eligibility Information busy${RUN} ${ELIGIBLE}`]); // three headings make sections (split's MIN_HEADINGS)
  const [quiet, busy] = ok(await admin.from("grant_knowledge_sections").select("heading, section_hash").eq("version_id", version).order("section_no"), "read the sections");
  const run = (hash: string, outcome: string) =>
    `(${clientId}, ${opportunityId}, 'source_extract', 'extract', '${EXTRACT.PROMPT_VERSION}', '${hash}', '${outcome}', ${outcome === "ok" ? "null" : "'AI_BAD_OUTPUT'"})`;
  const columns = "insert into public.grant_research_runs (client_id, opportunity_id, workflow, step, prompt_version, source_hash, outcome, error_code)";
  superuserExec(`${columns} values ${run(quiet!.section_hash, "bad_output")}`);
  superuserExec(`${columns} select r.* from generate_series(1, 1000), lateral (values ${run(busy!.section_hash, "ok")}) r`);
  const grant = ok(await admin.from("grant_opportunities").select("id, owner_agency_id, official_url, additional_info_url, attachments").eq("id", opportunityId).single(), "read the grant");
  const progress = await loadResearchProgress(clientId, grant, { complete: false, figure: false, analysed: false });
  expect(progress.documents.find((d) => d.id === item)).toMatchObject({ read: 0, total: 3, failed: [quiet!.heading || "Page 1"] });
});

it("no log line holds section text, a quote or model output", () => {
  const secrets = [PURPOSE, ELIGIBLE, AMENDED, ANALYSIS, PATTERN_ANALYSIS, GUIDANCE, GUIDANCE_2, "Individuals may not apply", "good chance", RUN];
  for (const line of logged) for (const secret of secrets) expect(line).not.toContain(secret);
});
