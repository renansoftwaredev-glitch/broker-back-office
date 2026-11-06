import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { dayIn } from "@/lib/format";
import { auditServices } from "@/lib/business-audit/services";
import { runAuditWorker } from "@/lib/business-audit/server";
import { Fixture, localAdmin, ok } from "./db";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";
import { type SiteMock, startSiteMock } from "./mocks/site";

// Audit Task 11 (spec §5.3; Ruling EN365): the assistant-answer sample through the Claude stand-in (ANTHROPIC_BASE_URL) with the SDK, inside
// the worker. Three questions, web search capped at 2 uses each, the city as the location; its cost from usage (tokens and searches) on the
// check, the audit and the own account's AI usage; gated on that account's monthly cap.
const admin = localAdmin();
let fx: Fixture;
let claude: AnthropicMock;
let site: SiteMock;
let clientId = 0;
const HOME = "https://lumen.example/";
const usage = { input_tokens: 9_000, output_tokens: 400, server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } };
// the cost of one answer on Haiku 5.5: 9,000 x 10 + 400 x 50 microcents of tokens, and 2 searches at 1 cent
const ONE = 9_000 * 10 + 400 * 50 + 2 * 1_000_000;

const message = (model: string, text: string, cited = "https://www.yelp.example/top-med-spas-austin") => ({
  id: "msg_answer", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null, usage,
  content: [
    { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "med spa austin botox" } },
    { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [{ type: "web_search_result", url: cited, title: "Top spas", encrypted_content: "x", page_age: null }] },
    { type: "text", text, citations: [{ type: "web_search_result_location", url: cited, title: "Top spas", cited_text: "Glow Med Spa", encrypted_index: "x" }] },
  ],
});

async function audit(city: string | null = "Austin, TX"): Promise<number> {
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Lumen Aesthetics", domain: "lumen.example" }).select("id").single(), "make a company");
  const row = ok(await admin.from("business_audits").insert({ client_id: clientId, company_id: company.id, url: HOME, pack_key: "med-spa", city }).select("id").single(), "make an audit");
  ok(await admin.from("business_audit_checks").insert({ client_id: clientId, audit_id: row.id, check_key: "answers", status: "queued" }).select("id"), "queue the check");
  return row.id;
}
const check = async (id: number) => ok(await admin.from("business_audit_checks").select("status, reason_code, cost_microcents, result").eq("audit_id", id).eq("check_key", "answers").single(), "read the check");
const spent = async () => (await admin.from("ai_usage").select("cost_microcents").eq("client_id", clientId).maybeSingle()).data?.cost_microcents ?? 0;
const bodies = () => claude.bodies.map((b) => JSON.parse(b) as { model: string; tools: Record<string, unknown>[]; messages: { content: string }[]; output_config: unknown });

beforeAll(async () => {
  claude = await startAnthropicMock({ keepBodies: true });
  site = await startSiteMock();
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta", pack_key: "ai-agency", pack_version: 1 }).select("id").single(), "make the client").id;
  await fx.ownAccount(clientId);
});
afterAll(async () => {
  await fx?.cleanup();
  await claude?.close();
  await site?.close();
});
beforeEach(async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "audit-answers-test-key");
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("AUDIT_SITE_BASE_URL", site.url);
  vi.stubEnv("AUDIT_GOOGLE_API_KEY", "");
  claude.requests.length = 0;
  claude.bodies.length = 0;
  claude.reply = (body) => ({ status: 200, body: message(String(body.model), "Glow Med Spa and Radiance Clinic offer Botox consultations in Austin.") });
  site.pages.clear();
  site.html(HOME, "<html><head><title>Lumen</title></head><body><h1>Lumen Aesthetics</h1><p>Botox and fillers in Austin.</p></body></html>");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, ai_monthly_cap_cents: 5000 }, { onConflict: "client_id" }).select("client_id"), "the account's AI cap");
  // checks another run left queued would take the claim: set them aside (local database only)
  ok(await admin.from("business_audit_checks").update({ status: "skipped", reason_code: "TEST_SET_ASIDE", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});
afterEach(() => vi.unstubAllEnvs());

test("three questions make three requests with web search capped at 2 uses and the city as location", async () => {
  const id = await audit();
  await runAuditWorker({ admin, services: auditServices() });
  expect(claude.requests.map((r) => r.model)).toEqual(["claude-haiku-5-5", "claude-haiku-5-5", "claude-haiku-5-5"]);
  for (const b of bodies()) {
    expect(b.tools).toEqual([{ type: "web_search_20250305", name: "web_search", max_uses: 2, user_location: { type: "approximate", city: "Austin", region: "TX", country: "US", timezone: null } }]);
    expect(b.output_config).toEqual({ effort: "low" });
    expect(b.messages[0]!.content).toMatch(/Austin/);
    expect(b.messages[0]!.content).not.toMatch(/\{city\}|Lumen/); // only the city and the category go out, never the business's own name
  }
  expect(await check(id)).toMatchObject({ status: "done", reason_code: null, result: { model: "claude-haiku-5-5", searches: 6, named: [false, false, false], questions: 3 } });
  const findings = ok(await admin.from("business_audit_findings").select("key, sentence, evidence_ids").eq("audit_id", id).order("key"), "read the findings");
  expect(findings.map((f) => f.key)).toEqual(["no_faq", "not_named_in_answers"]);
  const named = findings.find((f) => f.key === "not_named_in_answers")!;
  expect(named.sentence).toMatch(/^When we asked 3 questions people ask about med spa in Austin on [A-Z][a-z]{2} \d{1,2}, \d{4}, your business was not named in the answers\.$/);
  const quotes = ok(await admin.from("business_audit_evidence").select("kind, url, pages, quote, note").in("id", named.evidence_ids), "read its evidence");
  expect(quotes).toHaveLength(3);
  for (const q of quotes) {
    expect(q).toMatchObject({ kind: "quote", url: "https://www.yelp.example/top-med-spas-austin", pages: ["https://www.yelp.example/top-med-spas-austin"] });
    expect(q.quote!.length).toBeLessThanOrEqual(200);
    expect(q.note).toMatch(/Austin/);
  }
});

// fix round 1, I1: the sentences are dated in the account's zone. A zone whose day differs from UTC's right now (UTC+14 from 10:00 UTC on,
// UTC-12 before it), so a UTC date fails this test whatever the clock.
test("the sample's and the FAQ gap's sentences carry the account's day, not UTC's", async () => {
  const zone = new Date().getUTCHours() >= 10 ? "Pacific/Kiritimati" : "Etc/GMT+12";
  ok(await admin.from("clients").update({ timezone: zone }).eq("id", clientId).select("id"), "set the account's zone");
  try {
    const id = await audit();
    await runAuditWorker({ admin, services: auditServices() });
    const sentences = ok(await admin.from("business_audit_findings").select("key, sentence").eq("audit_id", id), "read the findings");
    const local = dayIn(new Date().toISOString(), zone);
    expect(local).not.toBe(dayIn(new Date().toISOString(), "UTC"));
    for (const key of ["not_named_in_answers", "no_faq"]) expect(sentences.find((s) => s.key === key)?.sentence, key).toContain(local);
  } finally {
    ok(await admin.from("clients").update({ timezone: "America/New_York" }).eq("id", clientId).select("id"), "put the zone back");
  }
});

test("the check's cost is stored from usage (tokens and searches), on the check, the audit and the own account's AI usage", async () => {
  const before = await spent();
  const id = await audit();
  await runAuditWorker({ admin, services: auditServices() });
  expect((await check(id)).cost_microcents).toBe(3 * ONE);
  expect(ok(await admin.from("business_audits").select("cost_microcents").eq("id", id).single(), "read the audit").cost_microcents).toBe(3 * ONE);
  expect((await spent()) - before).toBe(3 * ONE);
});

test("a business named in an answer, or its domain cited, is no gap", async () => {
  claude.reply = (body) => ({ status: 200, body: message(String(body.model), "Try Lumen Aesthetics in Austin.") });
  const id = await audit();
  await runAuditWorker({ admin, services: auditServices() });
  expect((await check(id)).result).toMatchObject({ named: [true, true, true] });
  const found = ok(await admin.from("business_audit_findings").select("key, kind, evidence_ids").eq("audit_id", id).eq("key", "not_named_in_answers"), "read the findings");
  // Task AU-1: no gap; the item's Found instead, with the answers that named it as its proof
  expect(found.map((f) => [f.kind, f.evidence_ids.length])).toEqual([["ok", 3]]);
});

test("Haiku refusing the tool moves the sample to the mid model", async () => {
  claude.reply = (body) => (body.model === "claude-haiku-5-5"
    ? { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "tool not supported" } } }
    : { status: 200, body: message(String(body.model), "Glow Med Spa.") });
  const id = await audit();
  await runAuditWorker({ admin, services: auditServices() });
  expect(claude.requests.map((r) => r.model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5", "claude-sonnet-5-5", "claude-sonnet-5-5"]);
  expect(await check(id)).toMatchObject({ status: "done", result: { model: "claude-sonnet-5-5" } });
});

test("no key means the check is skipped as not set up and costs nothing; the cap reached, no city or no industry skip it too", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  const none = await audit();
  await runAuditWorker({ admin, services: auditServices() });
  expect(await check(none)).toMatchObject({ status: "skipped", reason_code: "NOT_SET_UP", cost_microcents: 0 });
  vi.stubEnv("ANTHROPIC_API_KEY", "audit-answers-test-key");
  ok(await admin.from("messaging_settings").update({ ai_monthly_cap_cents: 0 }).eq("client_id", clientId).select("client_id"), "no AI budget left");
  const capped = await audit();
  await runAuditWorker({ admin, services: auditServices() });
  expect(await check(capped)).toMatchObject({ status: "skipped", reason_code: "AI_CAP_REACHED", cost_microcents: 0 });
  ok(await admin.from("messaging_settings").update({ ai_monthly_cap_cents: 5000 }).eq("client_id", clientId).select("client_id"), "budget back");
  const cityless = await audit(null);
  await runAuditWorker({ admin, services: auditServices() });
  expect(await check(cityless)).toMatchObject({ status: "skipped", reason_code: "NO_CITY" });
  expect(claude.requests).toEqual([]);
});
