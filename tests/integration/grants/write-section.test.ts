// Grant writer Phase 4 Task 10 (spec §7.1 to §7.3, §10.5; contract §8.1) against the local Supabase and the Claude mock (ANTHROPIC_BASE_URL
// and a test-only key: no test reaches the real model or spends money). The nsf-rubric-full and nih-review-only fixtures are seeded into a
// funding client of their own, their writing started and their plans built through the actions as assigned staff (the nsf plan confirmed).
// Phase 3's seeds write no AI rule (ruling T15-g), so beforeAll writes one approved program-level rule for each fixture grant as the
// database owner (allowed for nsf, no_substantial_ai for nih), each citing the stored text of a notice of that grant (T15-e), and afterAll
// removes them. The mock answers with tests/fixtures/grants/writer/model/write-nsf-draft.json (hand-written to the schema, two sentences
// planted that cannot be traced).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
// Task FW-f fix round 1 (M6): the guard's limits are frozen; this file's own copy stands in for them, so a test can lower one
const limits = vi.hoisted(() => ({}) as Record<string, number>);
vi.mock("@/lib/ai/step", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/step")>();
  Object.assign(limits, actual.GRANT_WRITER_INPUT_MAX);
  return { ...actual, GRANT_WRITER_INPUT_MAX: limits };
});

import { buildPlan, confirmPlan, requestSectionWrite } from "@/lib/actions/grant-writing";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { writeSection } from "@/lib/grants/jobs/write-section";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";
import { type AnthropicMock, startAnthropicMock } from "../mocks/anthropic";

const admin = localAdmin();
const ANSWER = JSON.parse(readFileSync("tests/fixtures/grants/writer/model/write-nsf-draft.json", "utf8")) as { recorded: string; answer: Record<string, unknown> };
const USAGE = { input_tokens: 6_000, output_tokens: 2_000 };
const COST = aiCostMicrocents("claude-opus-5-5", { input: USAGE.input_tokens, output: USAGE.output_tokens });
const QUOTE = "Applicants may use software tools to prepare any part of this application.";
// the answer as saved: sentences 5 (40 percent, not in fact:-1104) and 7 (fact:-9999, no ref) are dropped; ids keep the answer's order
const KEPT = {
  paragraphs: [
    { sentences: [
      { id: 1, text: "This section describes the proposed work and why it matters.", kind: "framing", cites: [] },
      { id: 2, text: "Quillfeather Robotics LLC designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1106"] },
      { id: 3, text: "The project will build a low-power soil sensor array that tells small farms when to irrigate.", kind: "fact", cites: ["fact:-1104"] },
      { id: 4, text: "The team will build and field-test twenty sensor units during the project.", kind: "plan", cites: ["claim:-1507"] },
    ] },
    { sentences: [
      { id: 6, text: "The National Science Foundation reviews the Intellectual Merit and the Broader Impacts of the proposed work.", kind: "fact", cites: ["item:-1405"] },
      { id: 8, text: "Information needed: who leads the field tests and what experience they have.", kind: "gap", cites: [], gap: { factKey: "staff_experience" } },
    ] },
  ],
};
let fx: Fixture;
let claude: AnthropicMock;
let staff: Member;
let clientId = 0;
const nsf = { applicationId: 0, opportunityId: 0, proposalId: 0 };
const nih = { applicationId: 0, opportunityId: 0, proposalId: 0 };

const message = (body: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  status: 200,
  body: { id: "msg_write", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(ANSWER.answer) }], stop_reason: "end_turn", stop_sequence: null, usage: USAGE, ...over },
});
const work = () => runGrantWorker({ admin, handlers: { write_section: writeSection } });
const section = async (proposalId: number, title: string) =>
  ok(await admin.from("grant_proposal_sections").select("id, title, current_version_id, write_requested_at, write_requested_by, write_error")
    .eq("proposal_id", proposalId).eq("title", title).single(), `read the section ${title}`);
const versions = async (sectionId: number) =>
  ok(await admin.from("grant_section_versions").select("id, version_no, action, author_kind, run_id, parent_version_id, created_by, dropped, flags, body, ai_derived")
    .eq("section_id", sectionId).order("version_no"), "read the versions");
const runs = async (sectionId: number) =>
  ok(await admin.from("grant_writing_runs").select("id, workflow, prompt_version, model, input_tokens, output_tokens, cost_microcents, outcome, error_code, error_type, error_message, dropped")
    .eq("section_id", sectionId).order("id"), "read the runs");
const jobs = async (sectionId: number) =>
  ok(await admin.from("grant_jobs").select("id, status, last_error_code, payload, client_id, attempts").eq("kind", "write_section")
    .eq("payload->>sectionId", String(sectionId)).order("id"), "read the jobs");
const told = async (sectionId: number) =>
  ok(await admin.from("notifications").select("user_id, text, link").eq("client_id", clientId).like("engine_key", `grant_section_write:${sectionId}:%`), "read the notices");
const used = async () => (await admin.from("ai_usage").select("cost_microcents").eq("client_id", clientId).maybeSingle()).data?.cost_microcents ?? 0;
const ask = async (sectionId: number, action: Parameters<typeof requestSectionWrite>[2]) => {
  session.client = staff.client;
  return requestSectionWrite(clientId, sectionId, action);
};
const linkOf = (sectionId: number) => `/clients/${clientId}/grants/applications/${nsf.applicationId}/writing/sections/${sectionId}`;
const COULD_NOT = (title: string) => `Section ${title} could not be written. Open it to try again, or write it by hand.`;

// an approved program-level rule of the client's own agency for a fixture grant, citing a notice of that grant with stored text
const writeRule = (opportunityId: number, rule: string, tag: string) =>
  superuserExec(`do $$
declare v_item bigint; v_version bigint; v_section bigint;
begin
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                            data_origin, retrieved_from)
  values (${fx.agencyId}, 'program', ${opportunityId}, 'notice', 'Write test AI notice ${tag}', 'https://www.example.org/write-test/${tag}',
          'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests') returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, ${fx.agencyId}, repeat('e', 64), 'read', true, '{0}', 'tests', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, ${fx.agencyId}, 1, 'Use of AI', 0, 80, repeat('f', 64), '${QUOTE}') returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, approved_at)
  values (${opportunityId}, ${fx.agencyId}, '${rule}', v_item, v_section, '${QUOTE}', 'https://www.example.org/write-test/${tag}', now());
end $$`);

beforeAll(async () => {
  claude = await startAnthropicMock({ keepBodies: true });
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant section ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/seed-grant-writer.ts", "--client", String(clientId)], { encoding: "utf8", stdio: "pipe", timeout: 240_000 });
  staff = await fx.member("staff", [clientId]);
  for (const [app, name] of [[nsf, "nsf-rubric-full"], [nih, "nih-review-only"]] as const) {
    const row = ok(await admin.from("grant_applications").select("id, workspace_id, opportunity_id, grant_opportunities!inner(source_id)").eq("client_id", clientId)
      .eq("grant_opportunities.source_id", `fixture-writer-${name}`).single(), `read the ${name} application`);
    app.applicationId = row.id;
    app.opportunityId = row.opportunity_id;
    superuserExec(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id) values (${clientId}, ${row.workspace_id}, '${staff.id}')`);
    app.proposalId = ok(await staff.client.rpc("grant_writing_start", { p_application_id: row.id }), `start the ${name} writing`);
    session.client = staff.client;
    expect(await buildPlan(clientId, row.id)).toMatchObject({ ok: true });
  }
  expect(await confirmPlan(clientId, nsf.applicationId)).toMatchObject({ ok: true });
  writeRule(nsf.opportunityId, "allowed", "nsf");
  writeRule(nih.opportunityId, "no_substantial_ai", "nih");
}, 300_000);
afterAll(async () => {
  if (fx) {
    superuserExec(`do $$ begin
  delete from public.grant_ai_use_rules where owner_agency_id = ${fx.agencyId};
  update public.grant_knowledge_items set current_version_id = null where owner_agency_id = ${fx.agencyId} and title like 'Write test AI notice %';
  delete from public.grant_knowledge_items where owner_agency_id = ${fx.agencyId} and title like 'Write test AI notice %';
end $$`);
    await fx.cleanup();
  }
  await claude?.close();
});
beforeEach(async () => {
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  claude.reply = (body) => message(body);
  claude.requests.length = 0;
  claude.bodies.length = 0;
  superuserExec(`update public.ai_usage set cost_microcents = 0 where client_id = ${clientId}`);
  // jobs another test or run left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
  superuserExec(`delete from public.notifications where client_id = ${clientId} and engine_key like 'grant_section_write:%'`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("drafts a section: one high-effort call and one run, the traced sentences kept, 2 dropped, the cost added first, and the requester told", async () => {
  expect(grantJobHandlers.write_section).toBe(writeSection);
  expect(ANSWER.recorded).toBe("hand-written");
  const target = await section(nsf.proposalId, "Project Description");
  const calls = vi.spyOn(admin as unknown as { rpc: (name: string, ...rest: unknown[]) => unknown }, "rpc"); // untyped: the typed spy is too deep for tsc
  const before = await used();
  expect(await ask(target.id, "draft")).toEqual({ ok: true, data: { section_id: target.id } });
  expect((await jobs(target.id)).map((j) => [j.payload, j.status, j.client_id]))
    .toEqual([[{ proposalId: nsf.proposalId, sectionId: target.id, action: "draft", parentVersionId: null }, "queued", clientId]]);
  expect(await work()).toEqual({ processed: 1 });

  expect(claude.requests).toEqual([{ model: "claude-opus-5-5" }]);
  const sent = JSON.parse(claude.bodies[0]!) as { output_config: { effort: string }; max_tokens: number; system: string; messages: { content: string }[] };
  expect([sent.output_config.effort, sent.max_tokens]).toEqual(["high", 12_000]);
  expect(sent.system).toMatch(/untrusted/i);
  expect(sent.messages[0]!.content).toContain("Project Description");

  const [run, ...more] = await runs(target.id);
  expect(more).toEqual([]);
  expect(run).toMatchObject({ workflow: "section_write", prompt_version: "write-2", model: "claude-opus-5-5", input_tokens: 6_000, output_tokens: 2_000,
                              cost_microcents: COST, outcome: "ok", error_code: null, dropped: 2 });
  const [version] = await versions(target.id);
  expect(version).toMatchObject({ version_no: 1, action: "draft", author_kind: "model", ai_derived: true, run_id: run!.id, parent_version_id: null, created_by: staff.id, dropped: 2, flags: [], body: KEPT });
  expect(await section(nsf.proposalId, "Project Description")).toMatchObject({ current_version_id: version!.id, write_requested_at: null, write_error: null });
  expect(ok(await admin.from("grant_writer_requests").select("needed_fact_key, status").eq("section_id", target.id), "read the requests"))
    .toEqual([{ needed_fact_key: "staff_experience", status: "open" }]);
  expect(await used()).toBe(before + COST);
  // final merge (AIO-1): the call's row in the client's AI run ledger, under its own door
  expect(ok(await admin.from("ai_runs").select("door, status, cost_microcents").eq("client_id", clientId), "read the AI runs")).toEqual([{ door: "grant_write", status: "ok", cost_microcents: COST }]);
  const order = calls.mock.calls.map((c) => c[0]).filter((name) => ["ai_usage_add", "grant_writing_run_add", "grant_section_version_save_model"].includes(name));
  expect(order).toEqual(["ai_usage_add", "grant_writing_run_add", "grant_section_version_save_model"]);
  expect(await told(target.id)).toEqual([{ user_id: staff.id, link: linkOf(target.id),
    text: "Section Project Description is ready to review. 2 sentences were removed because they could not be traced to a source." }]);
  expect((await jobs(target.id)).map((j) => [j.status, j.last_error_code])).toEqual([["done", null]]);

  // a re-run after the lock ran out finds the request over and makes no second call
  const [job] = await jobs(target.id);
  await writeSection({ id: job!.id, kind: "write_section", payload: job!.payload as Record<string, unknown>, client_id: clientId, attempts: 2 }, { admin, deadline: Date.now() + 35_000 });
  expect([claude.requests.length, (await runs(target.id)).length, (await versions(target.id)).length]).toEqual([1, 1, 1]);
});

it("a new draft goes on top of the current version", async () => {
  const target = await section(nsf.proposalId, "Project Description");
  expect(await ask(target.id, "draft")).toEqual({ ok: false, error: "Draft a section that has no text yet; regenerate or edit one that has text." });
  expect(await ask(target.id, "regenerate")).toMatchObject({ ok: true });
  expect((await jobs(target.id)).at(-1)?.payload).toEqual({ proposalId: nsf.proposalId, sectionId: target.id, action: "regenerate", parentVersionId: target.current_version_id });
  await work();
  const [first, second] = await versions(target.id);
  expect(second).toMatchObject({ version_no: 2, action: "regenerate", author_kind: "model", ai_derived: true, parent_version_id: first!.id, dropped: 2 });
  expect((await section(nsf.proposalId, "Project Description")).current_version_id).toBe(second!.id);
});

it("under the review-only rule (nih-review-only) the action refuses GR043 before anything is queued, and no call is made", async () => {
  const target = await section(nih.proposalId, "Specific Aims");
  expect(await ask(target.id, "draft")).toEqual({ ok: false, error: CODE_MESSAGES.GR043 });
  expect(await jobs(target.id)).toEqual([]);
  expect(await work()).toEqual({ processed: 0 });
  expect(claude.requests).toEqual([]);
  expect((await section(nih.proposalId, "Specific Aims")).write_requested_at).toBeNull();
});

it("a cut-off answer saves nothing: the run is bad_output, the request ends and the requester is told", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  claude.reply = (body) => message(body, { stop_reason: "max_tokens" });
  const target = await section(nsf.proposalId, "Project Summary");
  await ask(target.id, "draft");
  await work();
  expect(claude.requests.length).toBe(1);
  expect(await versions(target.id)).toEqual([]);
  expect((await runs(target.id)).map((r) => [r.outcome, r.error_code, r.cost_microcents])).toEqual([["bad_output", "AI_BAD_OUTPUT", COST]]);
  expect(await section(nsf.proposalId, "Project Summary")).toMatchObject({ current_version_id: null, write_requested_at: null, write_error: "bad_output" });
  expect((await told(target.id)).map((n) => n.text)).toEqual([COULD_NOT("Project Summary")]);
  expect((await jobs(target.id)).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "AI_BAD_OUTPUT"]]);
});

it("cap reached: no call reaches the model, the run is cap_reached and nothing is saved", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  superuserExec(`insert into public.ai_usage (client_id, month, cost_microcents, calls) values (${clientId}, private.usage_month(${clientId}), 2000000000, 1)
                 on conflict (client_id, month) do update set cost_microcents = 2000000000`);
  const target = await section(nsf.proposalId, "Project Summary");
  await ask(target.id, "draft");
  await work();
  expect(claude.requests).toEqual([]);
  expect((await runs(target.id)).at(-1)).toMatchObject({ outcome: "cap_reached", error_code: "cap_reached", model: null, cost_microcents: 0 });
  expect(await versions(target.id)).toEqual([]);
  expect(await section(nsf.proposalId, "Project Summary")).toMatchObject({ write_requested_at: null, write_error: "cap_reached" });
  expect((await told(target.id)).map((n) => n.text))
    .toEqual(["Section Project Summary could not be written: this month's AI allowance is used up. An owner or admin can raise it."]);
});

it("a rule that stops counting after the request ends the job scope_refused before any spend, with no call", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const target = await section(nsf.proposalId, "Commercialization Plan");
  await ask(target.id, "draft");
  const unapprove = (at: string) => superuserExec(`update public.grant_ai_use_rules set approved_at = ${at} where owner_agency_id = ${fx.agencyId} and opportunity_id = ${nsf.opportunityId}`);
  unapprove("null");
  try {
    await work();
  } finally {
    unapprove("now()");
  }
  expect(claude.requests).toEqual([]);
  expect((await runs(target.id)).map((r) => [r.outcome, r.error_code, r.model, r.cost_microcents])).toEqual([["scope_refused", "GR046", null, 0]]);
  expect(await section(nsf.proposalId, "Commercialization Plan")).toMatchObject({ current_version_id: null, write_requested_at: null, write_error: "scope_refused" });
  expect((await jobs(target.id)).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "GR046"]]);
});
// Task FW-f: the API's own reason is kept on the run, scrubbed; an input over the kind's limit is refused before any call
it("an HTTP 400 keeps the API's error type and message on the run, a key in it taken out, and ends the request http_error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const limit = "You have reached your specified workspace API usage limits.";
  claude.reply = () => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: `${limit} Key sk-ant-api03-TESTONLY-0000.` }, request_id: "req_fwf" } });
  const target = await section(nsf.proposalId, "Project Summary");
  await ask(target.id, "draft");
  await work();
  expect(claude.requests.length).toBe(1);
  expect((await runs(target.id)).at(-1)).toMatchObject({ outcome: "http_error", error_code: "AI_HTTP_400", error_type: "invalid_request_error", error_message: `${limit} Key [key].`, cost_microcents: 0 });
  expect(await section(nsf.proposalId, "Project Summary")).toMatchObject({ current_version_id: null, write_requested_at: null, write_error: "http_error" });
  expect((await jobs(target.id)).at(-1)).toMatchObject({ status: "failed", last_error_code: "AI_HTTP_400" });
});

// final merge (AIO-1): AI off, or its Grants job off: the door refuses before any call, nothing is spent, and the run keeps the switch's code
it("AI off or the Grants job off: no call and no cost, the run names the switch and the request ends http_error without a retry", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const target = await section(nsf.proposalId, "Project Summary");
  const before = await used();
  for (const [turnOff, turnOn, code] of [
    [`insert into public.client_ai_off (client_id) values (${clientId})`, `delete from public.client_ai_off where client_id = ${clientId}`, "AI_OFF"],
    [`insert into public.client_ai_jobs_off (client_id, job) values (${clientId}, 'grants')`, `delete from public.client_ai_jobs_off where client_id = ${clientId}`, "AI_JOB_OFF_GRANTS"],
  ] as const) {
    superuserExec(turnOff);
    try {
      expect(await ask(target.id, "draft")).toMatchObject({ ok: true });
      await work();
    } finally {
      superuserExec(turnOn);
    }
    expect(claude.requests, code).toEqual([]);
    expect((await runs(target.id)).at(-1)).toMatchObject({ outcome: "http_error", error_code: code, cost_microcents: 0 });
    expect(await section(nsf.proposalId, "Project Summary")).toMatchObject({ current_version_id: null, write_requested_at: null, write_error: "http_error" });
    expect((await jobs(target.id)).at(-1)).toMatchObject({ status: "failed", last_error_code: code });
  }
  expect(await used()).toBe(before);
});

it("an input over the section writer's limit is refused before any call or run (input_too_large), and the requester is told to write it by hand", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const target = await section(nsf.proposalId, "Project Summary");
  const before = (await runs(target.id)).length;
  await ask(target.id, "draft");
  const saved = limits.grant_write!;
  limits.grant_write = 100;
  try {
    await work();
  } finally {
    limits.grant_write = saved;
  }
  expect(claude.requests).toEqual([]);
  expect((await runs(target.id)).length).toBe(before);
  expect((await jobs(target.id)).at(-1)).toMatchObject({ status: "failed", last_error_code: "input_too_large" });
  // FW-f-d: the requester is told why, and not to try again
  expect(await section(nsf.proposalId, "Project Summary")).toMatchObject({ current_version_id: null, write_requested_at: null, write_error: "too_large" });
  expect((await told(target.id)).map((n) => n.text))
    .toEqual(["Section Project Summary was not written: the research for this section is too large to send in one piece, and its text can be written by hand."]);
});

// delta review M7 (as FW-f M1 for the plan): what a request already ran counts whatever prompt version made it (a request open across a deploy)
it("a run this request made under another prompt version ends it: no second call", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const target = await section(nsf.proposalId, "Project Summary");
  await ask(target.id, "draft");
  const { workspace_id } = ok(await admin.from("grant_proposal_sections").select("workspace_id").eq("id", target.id).single(), "read the section");
  ok(await admin.rpc("grant_writing_run_add", { p: { client_id: clientId, workspace_id, application_id: nsf.applicationId, proposal_id: nsf.proposalId,
    section_id: target.id, workflow: "section_write", prompt_version: "write-0", outcome: "refused", error_code: "AI_REFUSED" } }), "a run under an older version");
  await work();
  expect(claude.requests).toEqual([]);
  expect(await section(nsf.proposalId, "Project Summary")).toMatchObject({ current_version_id: null, write_requested_at: null, write_error: "refused" });
});

// the guided edits (Task 11): tests/integration/grants/write-edits.test.ts
