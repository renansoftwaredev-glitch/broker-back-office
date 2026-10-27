// Task R6a-7 (EN428 C3; spec "What runs, every weekday" step 10, Screen decision 2): the find job's step 10 against the local database and
// the Anthropic mock (a test-only key). A lead whose light audit is done reaches Ready through findDay's settle step; the job's hook makes
// its CRM contact (the address, the published main line, the finder's company, source Prospecting, no workflow started) and writes its
// first email (R6b-2's draftOutreachForLead, step 1), checked by the Rules check and the Fact check: Ready to approve shows the lead with
// it. A lead whose email cannot be written stays in Ready with its contact and no email, and the code is logged; fix round 1 (EN462): a
// later call writes it (R1), and an address already a contact drops the lead as in_crm (R5).
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { findRun } from "@/lib/outreach/find-run";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";

const admin = localAdmin();
const CHECKER = "claude-haiku-5-5";
const MONDAY = new Date("2026-10-26T14:00:00Z"); // 10:00 in New York
let fx: Fixture;
let owner: Member;
let mock: AnthropicMock;
let ownerBefore: number | null;
let own = 0;
let runId = 0;
let made = 0;
let logged: unknown[][] = [];

type Body = { model: string; messages: { content: string }[] };
const slots = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }));
const inputOf = (body: Body) => JSON.parse(body.messages[0]!.content.replace(/^<input>\n/, "").replace(/\n<\/input>$/, "")) as { items?: { item: number }[]; facts?: { id: string }[] };
const reply = (body: Body, json: unknown) => ({
  status: 200,
  body: { id: "msg", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(json) }], stop_reason: "end_turn", stop_sequence: null,
    usage: { input_tokens: 1_500, output_tokens: 200 } },
});
// The writer answers a clean first email bound to the lead's finding (read from its own input); the Fact check supports it.
function answers() {
  mock.reply = async (raw) => {
    const body = raw as unknown as Body;
    const input = inputOf(body);
    if (body.model === CHECKER) {
      if (input.items) return reply(body, { verdicts: input.items.map((i) => ({ item: i.item, verdict: "supported", reason: "Its fact says this." })) });
      return reply(body, { verdict: "supported", reason: "Every claim is in the facts." });
    }
    const finding = input.facts?.find((f) => f.id.startsWith("finding:"))?.id;
    return reply(body, {
      subject: { phrase: "subject_site", slots: slots({ business_name: "Harbor Air" }) },
      sentences: [
        { phrase: "greet_team", slots: slots({ business_name: "Harbor Air" }) },
        { phrase: "intro", slots: slots({ sender_first_name: "Dana", company_name: "Trifecta" }) },
        { text: "Your site has no way to book online.", facts: [finding] },
        { phrase: "close_reply", slots: [] },
      ],
    });
  };
}

// a lead the pipeline left in `finding`, its light audit done with one finding (no online booking), its address and its main line from the site
async function findingLead(): Promise<{ leadId: number; companyId: number }> {
  const domain = `harbor-air-first-${++made}.example`;
  const companyId = ok(await admin.from("companies").insert({ client_id: own, name: "Harbor Air", domain }).select("id").single(), "the finder's company").id;
  const audit = ok(await admin.from("business_audits").insert({ client_id: own, company_id: companyId, url: `https://${domain}/`, mode: "light", status: "auto_done" })
    .select("id").single(), "its light audit").id;
  const leadId = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: runId, company_id: companyId, company_created_by_finder: true, audit_id: audit,
    state: "finding", email: `office@${domain}` }).select("id").single(), "the lead").id;
  ok(await admin.from("lead_facts").insert([
    { client_id: own, lead_id: leadId, kind: "trade", value: { label: "Trade", trade: "hvac" }, source_kind: "overture" },
    { client_id: own, lead_id: leadId, kind: "location", value: { label: "Location", city: "Tampa", county: null, state: "FL" }, source_kind: "overture" },
    { client_id: own, lead_id: leadId, kind: "phone", value: { label: "Phone", phone: `+1813555${String(1000 + made)}` }, source_kind: "site", source_ref: `https://${domain}/` },
  ]).select("id"), "its facts");
  const evidence = ok(await admin.from("business_audit_evidence").insert({
    client_id: own, audit_id: audit, check_key: "booking", kind: "pages_read", pages: [`https://${domain}/`], captured_at: new Date().toISOString(),
  }).select("id").single(), "its evidence").id;
  ok(await admin.from("business_audit_findings").insert({
    client_id: own, audit_id: audit, company_id: companyId, check_key: "booking", key: "no_online_booking", kind: "lack", severity: 3,
    sentence: "We did not find a way to book online on the pages we read.", evidence_ids: [evidence], measured_at: new Date(Date.now() - 86_400_000).toISOString(),
  }).select("id"), "its finding");
  return { leadId, companyId };
}
const leadOf = async (id: number) =>
  ok(await admin.from("outbound_leads").select("state, strength, tier, contact_id, contact_created_by_finder").eq("id", id).single(), "read the lead");
const firstEmails = async (leadId: number) =>
  ok(await admin.from("outreach_checks").select("step, rules_result, fact_result, passed, subject, approved_at").eq("lead_id", leadId).eq("kind", "draft"), "read its emails");

beforeAll(async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
  mock = await startAnthropicMock({ keepBodies: true });
  vi.stubEnv("ANTHROPIC_BASE_URL", mock.url);
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  ok(await admin.auth.admin.updateUserById(owner.id, { user_metadata: { full_name: "Dana Reyes" } }).then((r) => ({ data: r.data.user, error: r.error })), "name the sender");
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta", pack_key: "ai-agency", pack_version: 1, timezone: "America/New_York" }).select("id").single(), "the account").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  ok(await admin.from("client_billing").upsert({ client_id: own, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "AI for the account");
  ok(await admin.from("locations").insert({ client_id: own, name: "Office", address: "100 Example Way, Tampa, FL 33602" }).select("id"), "its postal address");
  // the footer's postal address where R6c-3 keeps it (Settings → Sending), when that column is there
  superuserExec(`do $$ begin insert into public.messaging_settings (client_id) values (${own}) on conflict (client_id) do nothing;
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'messaging_settings' and column_name = 'postal_address') then
      execute 'update public.messaging_settings set postal_address = ''PO Box 2210, Tampa, FL 33601'' where client_id = ${own}'; end if; end $$`);
  runId = ok(await admin.from("outbound_runs").insert({
    client_id: own, kind: "prospecting", name: "Tampa HVAC", status: "running", trades: ["hvac"], created_by: owner.id,
    coverage_plan: { areas: [{ key: "r6a7-first", name: "Tampa Bay", state: "FL" }], current: 0 },
  }).select("id").single(), "the run").id;
}, 90_000);

beforeEach(() => {
  logged = [];
  for (const level of ["error", "info", "log", "warn"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push([level, ...args]));
});

afterAll(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (fx) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
  await mock?.close();
}, 60_000);

test("a lead that reaches Ready gets its contact and its first email, checked, waiting for a person", { timeout: 60_000 }, async () => {
  answers();
  const { leadId, companyId } = await findingLead();
  const day = await findRun(scopedDb(admin, own), runId, MONDAY, Date.now() + 50_000);
  expect(day.finished).toBe(1);
  const lead = await leadOf(leadId);
  expect(lead).toMatchObject({ state: "ready", strength: 3, contact_created_by_finder: true });
  const contact = ok(await admin.from("contacts").select("email, phone, company_id, source").eq("id", lead.contact_id!).single(), "its contact");
  expect(contact).toEqual({ email: `office@harbor-air-first-${made}.example`, phone: `+1813555${String(1000 + made)}`, company_id: companyId, source: "Prospecting" });
  expect(Number((superuserQuery(`select count(*)::int as n from private.automation_events where contact_id = ${lead.contact_id}`) as { n: number }[])[0]!.n)).toBe(0);
  const emails = await firstEmails(leadId);
  expect(emails).toHaveLength(1);
  expect(emails[0]).toMatchObject({ step: 1, rules_result: "passed", fact_result: "supported", passed: true, subject: "About the Harbor Air website", approved_at: null });
});

// Fix round 1 (EN462, review R1): a first email that was not written is written by a later call. findDay tries step 10 again for the run's
// Ready leads with no email and a model call left, at most every 15 minutes of the job's time.
const later = (minutes: number) => new Date(MONDAY.getTime() + minutes * 60_000);

test("a lead whose email cannot be written waits in Ready with its contact; a later call writes it once it can", { timeout: 90_000 }, async () => {
  ok(await admin.from("client_billing").update({ ai_addon: null }).eq("client_id", own).select("client_id"), "take AI away");
  let leadId = 0;
  try {
    ({ leadId } = await findingLead());
    await findRun(scopedDb(admin, own), runId, MONDAY, Date.now() + 50_000);
    const lead = await leadOf(leadId);
    expect(lead).toMatchObject({ state: "ready", contact_created_by_finder: true });
    expect(lead.contact_id).not.toBeNull();
    expect(await firstEmails(leadId)).toEqual([]);
    expect(logged.filter((l) => l[1] === "first email not drafted")).toEqual([["error", "first email not drafted", { leadId, code: expect.any(String) }]]);
  } finally {
    ok(await admin.from("client_billing").update({ ai_addon: "growth" }).eq("client_id", own).select("client_id"), "give AI back");
  }
  answers();
  await findRun(scopedDb(admin, own), runId, later(10), Date.now() + 50_000);
  expect(await firstEmails(leadId)).toEqual([]); // within 15 minutes of the last try: not yet
  await findRun(scopedDb(admin, own), runId, later(16), Date.now() + 50_000);
  const emails = await firstEmails(leadId);
  expect(emails).toHaveLength(1);
  expect(emails[0]).toMatchObject({ step: 1, rules_result: "passed", passed: true, approved_at: null });
  expect((await leadOf(leadId)).state).toBe("ready");
});

test("a lead whose 2 model calls gave nothing usable is not tried again, and reads as could not be written", { timeout: 90_000 }, async () => {
  mock.reply = async (raw) => reply(raw as unknown as Body, { nothing: "usable" });
  const { leadId } = await findingLead();
  await findRun(scopedDb(admin, own), runId, later(32), Date.now() + 50_000);
  expect((await leadOf(leadId)).state).toBe("ready");
  expect(await firstEmails(leadId)).toEqual([]);
  const failed = await owner.client.rpc("outbound_first_email_failed", { p_client_id: own, p_lead_ids: [leadId] });
  expect(failed).toMatchObject({ data: [leadId], error: null });
  const asked = mock.requests.length;
  await findRun(scopedDb(admin, own), runId, later(48), Date.now() + 50_000);
  expect(mock.requests.length).toBe(asked); // its calls are used: never a third
});

// Fix round 1 (EN462, review R5): an address that became a contact of the account before Ready is dropped as in_crm, never linked
test("a lead whose address became a contact before Ready is dropped as already in the CRM, with no email", { timeout: 60_000 }, async () => {
  answers();
  const { leadId } = await findingLead();
  const known = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Form", email: `Office@harbor-air-first-${made}.example` }).select("id").single(), "the form's contact").id;
  const asked = mock.requests.length;
  const day = await findRun(scopedDb(admin, own), runId, later(50), Date.now() + 50_000);
  expect(day).toMatchObject({ finished: 0 });
  expect(day.didntMakeIt.in_crm).toBe(1);
  expect(await leadOf(leadId)).toMatchObject({ state: "skipped", contact_id: null, contact_created_by_finder: false });
  expect(await firstEmails(leadId)).toEqual([]);
  expect(mock.requests.length).toBe(asked);
  expect(ok(await admin.from("contacts").select("id").ilike("email", `office@harbor-air-first-${made}.example`), "its contacts").map((c) => c.id)).toEqual([known]);
});
