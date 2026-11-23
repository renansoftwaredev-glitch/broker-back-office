// Task R6b-3 (spec R6b step 8; EN428 C4, C5) against the local Supabase and the Anthropic mock (no real call, a test-only key): the Fact check
// written into each saved check. A draft both passes support is passed; an unsupported answer or a timeout leaves it unpassed with its
// result and reasons; with no key nothing is called and nothing is passed; the check's prompt holds the fact sheet and the draft only (never
// the writer's prompt, the pack's guardrails or what the site said); a person's edit is checked again on save; a demo agency calls no model.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { aiRun } from "@/lib/ai/run";
import { draftOutreachForLead, outreachContext, reviseOutreachDraft } from "@/lib/automation/outreach-draft";
import { runChecks, saveCheck } from "@/lib/outreach/checks-pipeline";
import { FACT_UNAVAILABLE, factCheck } from "@/lib/outreach/fact-check";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";

const admin = localAdmin();
const DAY = 86_400_000;
const WRITER = "claude-sonnet-5-5";
const CHECKER = "claude-haiku-5-5";
const SITE_QUOTE = "Same-day cooling repair across the bay, call now"; // what the site said: evidence, never the Fact check's input
const GUARDRAIL = "Make income or earnings promises"; // the pack's ai_scripts.never: the writer's prompt only
let fx: Fixture;
let owner: Member;
let mock: AnthropicMock;
let ownerBefore: number | null;
let own: number;
let runId: number;
let made = 0;
let logged: unknown[][] = [];

type Lead = { leadId: number; findingId: number };
type Verdict = "supported" | "unsupported";
type Body = { model: string; system: string; messages: { content: string }[] };
const slots = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }));
const valid = (lead: Lead) => ({
  subject: { phrase: "subject_site", slots: slots({ business_name: "Harbor Air" }) },
  sentences: [
    { phrase: "greet_name", slots: slots({ first_name: "Maria" }) },
    { phrase: "intro", slots: slots({ sender_first_name: "Dana", company_name: "Trifecta" }) },
    { text: "Your site has no way to book online.", facts: [`finding:${lead.findingId}`] },
    { phrase: "close_reply", slots: [] },
  ],
});
// Task R6b-4 (C215): a person's edit with other words (a save of the same words and bound facts keeps the last answer)
const withWords = (lead: Lead, text: string) => ({ ...valid(lead), sentences: valid(lead).sentences.map((x) => ("text" in x ? { ...x, text } : x)) });
const inputOf = (body: Body) => JSON.parse(body.messages[0]!.content.replace(/^<input>\n/, "").replace(/\n<\/input>$/, "")) as Record<string, unknown> & { items?: { item: number }[] };
const reply = (body: Body, json: unknown, usage = { input_tokens: 1_500, output_tokens: 120 }) => ({
  status: 200,
  body: { id: "msg_fact", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(json) }], stop_reason: "end_turn", stop_sequence: null, usage },
});

// The mock: the writer answers `structure`; the Fact check's two passes answer `sentences` and `email` (late by `lateMs` when given).
function answers(p: { structure?: unknown; sentences?: Verdict; email?: Verdict; lateMs?: number }) {
  mock.reply = async (raw) => {
    const body = raw as unknown as Body;
    if (body.model !== CHECKER) return reply(body, p.structure, { input_tokens: 2_000, output_tokens: 300 });
    if (p.lateMs) await new Promise((resolve) => setTimeout(resolve, p.lateMs));
    const input = inputOf(body);
    if (input.items) return reply(body, { verdicts: input.items.map((i) => ({ item: i.item, verdict: p.sentences ?? "supported", reason: p.sentences === "unsupported" ? "The facts do not say most homeowners book at night." : "Its fact says this." })) });
    return reply(body, { verdict: p.email ?? "supported", reason: p.email === "unsupported" ? "Read together, the sentences suggest lost jobs." : "Every claim is in the facts." });
  };
}
const db = () => scopedDb(admin, own);
const checkOf = async (id: number) =>
  ok(await admin.from("outreach_checks").select("rules_result, fact_result, fact_reasons, passed, revision").eq("id", id).single(), "read the check");
const bodiesFrom = (from: number) => mock.bodies.slice(from).map((b) => JSON.parse(b) as Body);
const callsOf = (leadId: number) =>
  superuserQuery(`select attempt, outcome from private.outreach_draft_calls where lead_id = ${leadId} order by attempt`) as { attempt: number; outcome: string }[];

// a lead with one site-read finding (no online booking) whose evidence holds what the site said
async function newLead(): Promise<Lead> {
  const domain = `harbor-air-fact-${++made}.example`;
  const company = ok(await admin.from("companies").insert({ client_id: own, name: "Harbor Air", domain }).select("id").single(), "make the company").id;
  const contactId = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Maria", email: `maria@${domain}`, company_id: company }).select("id").single(), "make the contact").id;
  const leadId = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: runId, company_id: company, contact_id: contactId, state: "ready" }).select("id").single(), "make the lead").id;
  ok(await admin.from("lead_facts").insert([
    { client_id: own, lead_id: leadId, kind: "trade", value: { trade: "hvac" }, source_kind: "overture" },
    { client_id: own, lead_id: leadId, kind: "location", value: { city: "Tampa", county: "Hillsborough County", state: "FL" }, source_kind: "overture" },
  ]).select("id"), "the lead's facts");
  const audit = ok(await admin.from("business_audits").insert({ client_id: own, company_id: company, url: `https://${domain}/`, mode: "light", status: "auto_done" }).select("id").single(), "the light audit").id;
  const evidence = ok(await admin.from("business_audit_evidence").insert([
    { client_id: own, audit_id: audit, check_key: "booking", kind: "pages_read", pages: [`https://${domain}/`], captured_at: new Date().toISOString() },
    { client_id: own, audit_id: audit, check_key: "booking", kind: "quote", url: `https://${domain}/`, quote: SITE_QUOTE, captured_at: new Date().toISOString() },
  ]).select("id"), "its evidence").map((e) => e.id);
  const findingId = ok(await admin.from("business_audit_findings").insert({
    client_id: own, audit_id: audit, company_id: company, check_key: "booking", key: "no_online_booking", kind: "lack", severity: 3,
    sentence: "We did not find a way to book online on the pages we read.", evidence_ids: evidence, measured_at: new Date(Date.now() - DAY).toISOString(),
  }).select("id").single(), "its finding").id;
  return { leadId, findingId };
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
  mock = await startAnthropicMock({ keepBodies: true });
  vi.stubEnv("ANTHROPIC_BASE_URL", mock.url);
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  ok(await admin.auth.admin.updateUserById(owner.id, { user_metadata: { full_name: "Dana Reyes" } }).then((r) => ({ data: r.data.user, error: r.error })), "name the sender");
  // the pack's current version, so the writer is told its guardrails (ai_scripts.never) and the test can see they never reach the Fact check
  const [pack] = superuserQuery("select max(version) as version from public.packs where key = 'ai-agency'") as { version: number }[];
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta", pack_key: "ai-agency", pack_version: pack!.version, timezone: "America/New_York" }).select("id").single(), "make the account").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  ok(await admin.from("client_billing").upsert({ client_id: own, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "AI for the account");
  // Task R6c-3: the footer's postal address is Settings → Sending's (messaging_settings.postal_address)
  ok(await admin.from("messaging_settings").upsert({ client_id: own, postal_address: "100 Example Way, Tampa, FL 33602" }, { onConflict: "client_id" }).select("client_id"), "its postal address");
  runId = ok(await admin.from("outbound_runs").insert({
    client_id: own, kind: "prospecting", name: "Tampa HVAC", trades: ["hvac"], created_by: owner.id,
    coverage_plan: { areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], current: 0 },
  }).select("id").single(), "make the run").id;
}, 90_000);

beforeEach(() => {
  logged = [];
  for (const level of ["error", "info", "log", "warn"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push([level, ...args]));
});

afterAll(async () => {
  vi.restoreAllMocks();
  if (ownerBefore !== undefined) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
  await mock?.close();
  vi.unstubAllEnvs();
}, 60_000);

// prompts, facts, drafts and the check's reasons never reach a log
const quiet = () => {
  const text = JSON.stringify(logged).toLowerCase();
  for (const secret of ["harbor air", "maria", "book online", "homeowners", "lost jobs", "dana", "you check"]) expect(text).not.toContain(secret);
};

test("a draft both passes support is passed: one writer call, then the Fact check's two passes on the checker model", async () => {
  const lead = await newLead();
  answers({ structure: valid(lead) });
  const before = mock.requests.length;
  const { checkId } = await draftOutreachForLead(db(), lead.leadId, 1);
  expect(mock.requests.slice(before).map((r) => r.model)).toEqual([WRITER, CHECKER, CHECKER]);
  const check = await checkOf(checkId);
  expect([check.rules_result, check.fact_result, check.fact_reasons, check.passed]).toEqual(["passed", "supported", [], true]);
  expect(callsOf(lead.leadId)).toEqual([{ attempt: 1, outcome: "passed" }]);
  quiet();
});

test("the Fact check's prompt holds the fact sheet and the draft only: not the writer's prompt, the guardrails or what the site said", async () => {
  const lead = await newLead();
  answers({ structure: valid(lead) });
  const before = mock.bodies.length;
  await draftOutreachForLead(db(), lead.leadId, 1);
  const [writer, ...checks] = bodiesFrom(before);
  expect(writer!.system).toContain(GUARDRAIL); // the writer is told the pack's guardrails
  expect(checks).toHaveLength(2);
  for (const body of checks) {
    const text = body.system + body.messages[0]!.content;
    for (const leak of [SITE_QUOTE, GUARDRAIL, "you write one short prospecting email", "Rules you always follow", "maria@", "/u/"]) expect(text).not.toContain(leak);
    const input = inputOf(body);
    const facts = (input.items ? (input.items as unknown as { facts: { id: string }[] }[]).flatMap((i) => i.facts) : (input.facts as { id: string }[])).map((f) => f.id);
    expect(facts).toEqual([`finding:${lead.findingId}`]);
  }
});

test("an unsupported answer leaves the check unpassed with its reason, and the writer is not called again", async () => {
  const lead = await newLead();
  answers({ structure: valid(lead), email: "unsupported" });
  const before = mock.requests.length;
  const { checkId } = await draftOutreachForLead(db(), lead.leadId, 1);
  const check = await checkOf(checkId);
  expect([check.rules_result, check.fact_result, check.passed]).toEqual(["passed", "unsupported", false]);
  expect(check.fact_reasons).toEqual(["The email as a whole: Read together, the sentences suggest lost jobs."]);
  expect(mock.requests.slice(before).map((r) => r.model)).toEqual([WRITER, CHECKER, CHECKER]);
  // nothing that is not passed can be approved
  expect((await owner.client.rpc("outreach_draft_approve", { p_client_id: own, p_check_id: checkId })).error?.code).toBe("OB024");
  quiet();
});

test("a timeout is unavailable and the check is not passed", async () => {
  const lead = await newLead();
  answers({ sentences: "supported", lateMs: 4_000 });
  const context = await outreachContext(db(), lead.leadId, 1);
  const result = await runChecks({ structure: valid(lead), ...context, fact: (sheet, r) => factCheck(sheet, r, { run: aiRun(db(), "fact_check"), deadline: Date.now() + 2_500 }) });
  expect([result.rules, result.fact, result.factReasons]).toEqual([[], "unavailable", [FACT_UNAVAILABLE]]);
  const check = await checkOf(await saveCheck(db(), { leadId: lead.leadId, key: { kind: "draft", step: 1 }, result }));
  expect([check.rules_result, check.fact_result, check.passed]).toEqual(["passed", "unavailable", false]);
}, 30_000);

test("with no key nothing is called, the check is unavailable and not passed", async () => {
  const lead = await newLead();
  answers({});
  const context = await outreachContext(db(), lead.leadId, 1);
  const before = mock.requests.length;
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  try {
    const result = await runChecks({ structure: valid(lead), ...context, fact: (sheet, r) => factCheck(sheet, r, { run: aiRun(db(), "fact_check") }) });
    expect(result.fact).toBe("unavailable");
    const check = await checkOf(await saveCheck(db(), { leadId: lead.leadId, key: { kind: "draft", step: 1 }, result }));
    expect([check.fact_result, check.passed]).toEqual(["unavailable", false]);
  } finally {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
  }
  expect(mock.requests.length).toBe(before);
});

test("a person's edit is checked again on save: the Fact check runs, and a supported edit is passed; with the model out of reach it is unavailable", async () => {
  const lead = await newLead();
  answers({ structure: valid(lead), email: "unsupported" });
  const { checkId } = await draftOutreachForLead(db(), lead.leadId, 1);
  answers({});
  const before = mock.requests.length;
  const edited = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId, structure: withWords(lead, "There is no way to book online on your site.") });
  expect(mock.requests.slice(before).map((r) => r.model)).toEqual([CHECKER, CHECKER]);
  const check = await checkOf(edited.checkId);
  expect([check.revision, check.rules_result, check.fact_result, check.passed]).toEqual([2, "passed", "supported", true]);
  // the model out of reach: the edit is saved, the Fact check does not run, and it is not passed. Ruling EN970 (F2-P): our own account has AI
  // with no add-on, so no key stands in for "no AI" (an outside agency's account without AI is unavailable the same way, aiBlocked)
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  try {
    const again = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: edited.checkId, structure: withWords(lead, "Your site has no way to book online yet.") });
    expect(mock.requests.length - before).toBe(2);
    const unchecked = await checkOf(again.checkId);
    expect([unchecked.fact_result, unchecked.fact_reasons, unchecked.passed]).toEqual(["unavailable", [FACT_UNAVAILABLE], false]);
  } finally {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
  }
  quiet();
});

// Fix round 1 (EN452, review I2): H3 in a demo agency writes the demo draft (demoStructure) and its Fact check answers without the model, as
// the engine's demo step does: no writer call, no checker call, no call taken, and no key needed
test("in a demo agency H3 calls neither the writer nor the checker; its demo draft is checked, saved and passed", async () => {
  const lead = await newLead();
  answers({ structure: valid(lead) });
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  try {
    const before = mock.requests.length;
    const { checkId } = await draftOutreachForLead(db(), lead.leadId, 1);
    expect(mock.requests.length).toBe(before);
    expect(callsOf(lead.leadId)).toEqual([]);
    const check = await checkOf(checkId);
    expect([check.rules_result, check.fact_result, check.passed]).toEqual(["passed", "supported", true]);
  } finally {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency is not a demo again");
  }
});

test("in a demo agency a person's edit calls no model", async () => {
  const lead = await newLead();
  answers({ structure: valid(lead) });
  const { checkId } = await draftOutreachForLead(db(), lead.leadId, 1);
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  try {
    const before = mock.requests.length;
    const edited = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId, structure: valid(lead) });
    expect(mock.requests.length).toBe(before);
    expect((await checkOf(edited.checkId)).fact_result).toBe("supported");
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency is not a demo again");
  }
});
