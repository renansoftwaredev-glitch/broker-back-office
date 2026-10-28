// Task R6b-4 (lead engine spec rev 8 "The structured editor", "Voice, LinkedIn"; Screen decision 2; EN428 C5, C23; carry C215) against the
// local Supabase and the Anthropic mock (no real call, a test-only key). A person's save is the draft's next revision, recorded as theirs,
// its bound facts kept; a save with the same words and the same bound facts keeps the Fact check's answer and calls nothing (C215), while a
// check that could not run runs again ("Check again") and other bound facts are checked again. The account's voice reaches the writer as
// tone and never the Fact check. To review holds a first email a check flagged or a person edited, never one that passed untouched, and an
// approved one leaves it. A LinkedIn note is checked like an email, at most 300 characters, with no email-only phrase, and is marked sent
// only once both checks pass.
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { draftOutreachForLead, reviseOutreachDraft } from "@/lib/automation/outreach-draft";
import { COMPANY_FACTS } from "@/lib/outreach/company-facts";
import { loadReviewQueue, saveNote } from "@/lib/outreach/review";
import { loadLead } from "@/lib/outreach/screens";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";

const admin = localAdmin();
const DAY = 86_400_000;
const WRITER = "claude-sonnet-5-5";
const CHECKER = "claude-haiku-5-5";
const VOICE_SAMPLE = "Morning Pat, quick one from me after reading your booking page this week.";
let fx: Fixture;
let owner: Member;
let mock: AnthropicMock;
let ownerBefore: number | null;
let own: number;
let runId: number;
let made = 0;

type Lead = { leadId: number; findingId: number; siteFactId: number };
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
const withWords = (lead: Lead, text: string, facts = [`finding:${lead.findingId}`]) =>
  ({ ...valid(lead), sentences: valid(lead).sentences.map((x) => ("text" in x ? { text, facts } : x)) });
const inputOf = (body: Body) => JSON.parse(body.messages[0]!.content.replace(/^<input>\n/, "").replace(/\n<\/input>$/, "")) as Record<string, unknown> & { items?: { item: number }[] };
const reply = (body: Body, json: unknown) => ({
  status: 200,
  body: { id: "msg_review", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(json) }], stop_reason: "end_turn", stop_sequence: null,
    usage: { input_tokens: 1_500, output_tokens: 120 } },
});
// the writer answers `structure`; the Fact check supports everything, says the email as a whole is unsupported, or is down (an error)
function answers(p: { structure?: unknown; email?: "supported" | "unsupported"; down?: boolean }) {
  mock.reply = async (raw) => {
    const body = raw as unknown as Body;
    if (body.model !== CHECKER) return reply(body, p.structure);
    if (p.down) return { status: 500, body: { type: "error", error: { type: "api_error", message: "down" } } };
    const input = inputOf(body);
    if (input.items) return reply(body, { verdicts: input.items.map((i) => ({ item: i.item, verdict: "supported", reason: "Its fact says this." })) });
    return reply(body, { verdict: p.email ?? "supported", reason: p.email === "unsupported" ? "Read together, the sentences suggest lost jobs." : "Every claim is in the facts." });
  };
}
const db = () => scopedDb(admin, own);
const checkOf = async (id: number) =>
  ok(await admin.from("outreach_checks").select("revision, rules_result, fact_result, passed, edited_by, structure, fact_input_sha256").eq("id", id).single(), "read the check");
const bodiesFrom = (from: number) => mock.bodies.slice(from).map((b) => JSON.parse(b) as Body);
const calledSince = (from: number) => mock.requests.slice(from).map((r) => r.model);

// a Ready lead with its contact, one site-read finding (no online booking) and its website as a lead fact
async function newLead(): Promise<Lead> {
  const domain = `harbor-air-review-${++made}.example`;
  const company = ok(await admin.from("companies").insert({ client_id: own, name: "Harbor Air", domain }).select("id").single(), "make the company").id;
  const contactId = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Maria", email: `maria@${domain}`, company_id: company }).select("id").single(), "make the contact").id;
  const leadId = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: runId, company_id: company, contact_id: contactId, state: "ready", email: `maria@${domain}` })
    .select("id").single(), "make the lead").id;
  const facts = ok(await admin.from("lead_facts").insert([
    { client_id: own, lead_id: leadId, kind: "trade", value: { trade: "hvac" }, source_kind: "overture" },
    { client_id: own, lead_id: leadId, kind: "location", value: { city: "Tampa", county: "Hillsborough County", state: "FL" }, source_kind: "overture" },
    { client_id: own, lead_id: leadId, kind: "website", value: { label: "Website", url: `https://${domain}/` }, source_kind: "site" },
  ]).select("id, kind"), "the lead's facts");
  const audit = ok(await admin.from("business_audits").insert({ client_id: own, company_id: company, url: `https://${domain}/`, mode: "light", status: "auto_done" }).select("id").single(), "the light audit").id;
  const evidence = ok(await admin.from("business_audit_evidence").insert({ client_id: own, audit_id: audit, check_key: "booking", kind: "pages_read", pages: [`https://${domain}/`],
    captured_at: new Date().toISOString() }).select("id").single(), "its evidence").id;
  const findingId = ok(await admin.from("business_audit_findings").insert({
    client_id: own, audit_id: audit, company_id: company, check_key: "booking", key: "no_online_booking", kind: "lack", severity: 3,
    sentence: "We did not find a way to book online on the pages we read.", evidence_ids: [evidence], measured_at: new Date(Date.now() - DAY).toISOString(),
  }).select("id").single(), "its finding").id;
  return { leadId, findingId, siteFactId: facts.find((f) => f.kind === "website")!.id };
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
  mock = await startAnthropicMock({ keepBodies: true });
  vi.stubEnv("ANTHROPIC_BASE_URL", mock.url);
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  ok(await admin.auth.admin.updateUserById(owner.id, { user_metadata: { full_name: "Dana Reyes" } }).then((r) => ({ data: r.data.user, error: r.error })), "name the sender");
  const [pack] = superuserQuery("select max(version) as version from public.packs where key = 'ai-agency'") as { version: number }[];
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta", pack_key: "ai-agency", pack_version: pack!.version, timezone: "America/New_York" }).select("id").single(), "make the account").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  ok(await admin.from("client_billing").upsert({ client_id: own, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "AI for the account");
  ok(await admin.from("messaging_settings").upsert({ client_id: own, postal_address: "100 Example Way, Tampa, FL 33602" }, { onConflict: "client_id" }).select("client_id"), "its postal address");
  runId = ok(await admin.from("outbound_runs").insert({
    client_id: own, kind: "prospecting", name: "Tampa HVAC", trades: ["hvac"], created_by: owner.id,
    coverage_plan: { areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], current: 0 },
  }).select("id").single(), "make the run").id;
  vi.spyOn(console, "info").mockImplementation(() => {});
}, 90_000);

afterAll(async () => {
  vi.restoreAllMocks();
  if (ownerBefore !== undefined) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
  await mock?.close();
  vi.unstubAllEnvs();
}, 60_000);

test("a person's save is the next revision, recorded as theirs, its bound facts kept; the same words and facts keep the Fact check's answer (C215)", async () => {
  const lead = await newLead();
  answers({ structure: valid(lead) });
  const { checkId } = await draftOutreachForLead(db(), lead.leadId, 1);
  answers({});
  const before = mock.requests.length;
  const words = "There is no way to book online on your site.";
  const edited = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId, structure: withWords(lead, words), editedBy: owner.id });
  expect(calledSince(before)).toEqual([CHECKER, CHECKER]);
  const check = await checkOf(edited.checkId);
  expect([check.revision, check.edited_by, check.fact_result, check.passed]).toEqual([2, owner.id, "supported", true]);
  expect((check.structure as { sentences: { facts?: string[] }[] }).sentences[2]!.facts).toEqual([`finding:${lead.findingId}`]);

  const again = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: edited.checkId, structure: withWords(lead, words), editedBy: owner.id });
  expect(calledSince(before)).toHaveLength(2); // no new call
  expect(await checkOf(again.checkId)).toMatchObject({ revision: 3, fact_result: "supported", passed: true });

  // the same words bound to another fact as well: the sentence pass would see other facts, so it is checked again
  await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: again.checkId, structure: withWords(lead, words, [`finding:${lead.findingId}`, `fact:${lead.siteFactId}`]) });
  expect(calledSince(before)).toHaveLength(4);
});

test("Check again: a Fact check that could not run runs again when the same words are saved", async () => {
  const lead = await newLead();
  answers({ structure: valid(lead), down: true });
  const { checkId } = await draftOutreachForLead(db(), lead.leadId, 1);
  expect(await checkOf(checkId)).toMatchObject({ fact_result: "unavailable", passed: false });
  answers({});
  const before = mock.requests.length;
  const again = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId, structure: valid(lead), editedBy: owner.id });
  expect(calledSince(before)).toEqual([CHECKER, CHECKER]);
  // fix round 1 (EN467, B9): no word changed, so the writer's draft stays the writer's (and returns to Leads once it passes)
  expect(await checkOf(again.checkId)).toMatchObject({ revision: 2, fact_result: "supported", passed: true, edited_by: null });
  // the same words bound to one more fact: a person's edit, so theirs
  const rebound = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: again.checkId,
    structure: withWords(lead, "Your site has no way to book online.", [`finding:${lead.findingId}`, `fact:${lead.siteFactId}`]), editedBy: owner.id });
  expect(await checkOf(rebound.checkId)).toMatchObject({ revision: 3, edited_by: owner.id });
});

// fix round 1 (EN467, B7): the key is everything the Fact check reads, so a fact added to the lead's sheet (bound to nothing) is checked again
test("C215 / B7: the same words after a fact was added to the sheet are checked again; a person's edit stays theirs on Check again", async () => {
  const lead = await newLead();
  answers({ structure: valid(lead) });
  const { checkId } = await draftOutreachForLead(db(), lead.leadId, 1);
  answers({});
  const before = mock.requests.length;
  const words = withWords(lead, "There is no way to book online on your site.");
  const edited = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId, structure: words, editedBy: owner.id });
  expect((await checkOf(edited.checkId)).fact_input_sha256).toMatch(/^[0-9a-f]{64}$/);
  ok(await admin.from("lead_facts").insert({ client_id: own, lead_id: lead.leadId, kind: "person_note", value: { text: "Still no form on the site." }, source_kind: "person" })
    .select("id"), "a person's fact");
  const again = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: edited.checkId, structure: words, editedBy: owner.id });
  expect(calledSince(before)).toHaveLength(4);
  expect(await checkOf(again.checkId)).toMatchObject({ revision: 3, edited_by: owner.id }); // the person's edit stays theirs
});

test("the account's voice reaches the writer as tone, and never the Fact check (EN428 C23)", async () => {
  const lead = await newLead();
  ok(await admin.from("messaging_settings").update({ outreach_voice: { samples: [VOICE_SAMPLE, `${VOICE_SAMPLE} Two.`, `${VOICE_SAMPLE} Three.`], do: ["Short sentences"], dont: ["No exclamation marks"] } })
    .eq("client_id", own).select("client_id"), "set the voice");
  try {
    answers({ structure: valid(lead) });
    const before = mock.bodies.length;
    await draftOutreachForLead(db(), lead.leadId, 1);
    const [writer, ...checks] = bodiesFrom(before);
    expect(writer!.model).toBe(WRITER);
    expect(writer!.system).toContain("Take only the tone and style from it");
    expect(inputOf(writer!).voice).toEqual({ samples: [VOICE_SAMPLE, `${VOICE_SAMPLE} Two.`, `${VOICE_SAMPLE} Three.`], do: ["Short sentences"], dont: ["No exclamation marks"] });
    expect(checks).toHaveLength(2);
    for (const body of checks) for (const leak of [VOICE_SAMPLE, "exclamation", "Short sentences"]) expect(body.system + body.messages[0]!.content).not.toContain(leak);
  } finally {
    ok(await admin.from("messaging_settings").update({ outreach_voice: null }).eq("client_id", own).select("client_id"), "clear the voice");
  }
  answers({ structure: valid(lead) });
  const before = mock.bodies.length;
  await draftOutreachForLead(db(), (await newLead()).leadId, 1);
  expect(inputOf(bodiesFrom(before)[0]!).voice).toBeUndefined();
});

test("To review holds a first email a check flagged or a person edited; one that passed untouched waits in Leads; an approved one leaves (Screen decision 2)", async () => {
  const [passed, flagged, edited] = [await newLead(), await newLead(), await newLead()];
  answers({ structure: valid(passed) });
  await draftOutreachForLead(db(), passed.leadId, 1);
  answers({ structure: valid(flagged), email: "unsupported" });
  await draftOutreachForLead(db(), flagged.leadId, 1);
  answers({ structure: valid(edited) });
  const first = await draftOutreachForLead(db(), edited.leadId, 1);
  answers({});
  const editedCheck = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: first.checkId, structure: withWords(edited, "There is no way to book online on your site."), editedBy: owner.id });

  const queue = (await loadReviewQueue(owner.client, own)).items;
  const of = (leadId: number) => queue.find((q) => q.leadId === leadId);
  expect(of(passed.leadId)).toBeUndefined();
  expect(of(flagged.leadId)).toMatchObject({ first: true, edited: false, state: "unsupported" });
  expect(of(edited.leadId)).toMatchObject({ checkId: editedCheck.checkId, first: true, edited: true, state: "passed" });
  expect(of(edited.leadId)!.email.factReasons).toEqual([]);
  expect(of(flagged.leadId)!.email.factReasons).toEqual(["The email as a whole: Read together, the sentences suggest lost jobs."]);

  expect((await owner.client.rpc("outreach_draft_approve", { p_client_id: own, p_check_id: editedCheck.checkId })).error).toBeNull();
  expect((await loadReviewQueue(owner.client, own)).items.some((q) => q.leadId === edited.leadId)).toBe(false);
  // fix round 1 (EN467, B4): once its finding is over 30 days old the email needs a fresh check, in To review and in Leads, and is not approved
  ok(await admin.from("business_audit_findings").update({ measured_at: new Date(Date.now() - 31 * DAY).toISOString() }).eq("id", flagged.findingId).select("id"), "age the finding");
  expect(of(flagged.leadId)!.email.stale).toBe(false);
  expect((await loadReviewQueue(owner.client, own)).items.find((q) => q.leadId === flagged.leadId)!.email.stale).toBe(true);
  expect((await loadLead(owner.client, own, runId, flagged.leadId))!.email1!.stale).toBe(true);
  expect((await loadLead(owner.client, own, runId, passed.leadId))!.email1!.stale).toBe(false);
  // a finding a person dismissed is stale too, however new
  ok(await admin.from("business_audit_findings").update({ status: "dismissed", dismissed_reason: "They answer by phone" }).eq("id", passed.findingId).select("id"), "dismiss it");
  expect((await loadLead(owner.client, own, runId, passed.leadId))!.email1!.stale).toBe(true);
  // a lead a person skipped takes its flagged email out of To review
  ok(await admin.from("outbound_leads").update({ state: "skipped" }).eq("id", flagged.leadId).select("id"), "skip the flagged lead");
  expect((await loadReviewQueue(owner.client, own)).items.some((q) => q.leadId === flagged.leadId)).toBe(false);
});

// merge gate (EN469, N3, N4): approval and the screens judge company facts by a copy of the code's list; the copy is the code's
test("the company facts in SQL are the code's", () => {
  const code = COMPANY_FACTS.filter((f) => f.source.trim() && f.confirmedBy.trim()).map((f) => ({ id: f.id, expires_on: f.expiresOn })).sort((x, y) => x.id.localeCompare(y.id));
  expect(superuserQuery("select id, expires_on::text as expires_on from private.outreach_company_facts() order by id")).toEqual(code);
});

// fix round 1 (EN467, B1): the queue is filtered before its limit, so drafts that wait in Leads (or of leads gone) never crowd it out
test("B1: 201 older first emails waiting in Leads never hide a flagged one; the total counts what waits", async () => {
  superuserQuery(`with co as (insert into public.companies (client_id, name, domain) select ${own}, 'Crowd ' || g, 'crowd-' || g || '.example' from generate_series(1, 201) g returning id),
    l as (insert into public.outbound_leads (client_id, run_id, company_id, state) select ${own}, ${runId}, co.id, 'ready' from co returning id)
    insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result, fact_result, created_at)
    select ${own}, l.id, 'draft', 1, 1, repeat('d', 64), '{}', 'Trifecta', 'passed', 'supported', now() - interval '20 days' from l returning id`);
  const flagged = await newLead();
  answers({ structure: valid(flagged), email: "unsupported" });
  await draftOutreachForLead(db(), flagged.leadId, 1);
  const queue = await loadReviewQueue(owner.client, own);
  expect(queue.items.map((q) => q.leadId)).toContain(flagged.leadId);
  expect(queue.total).toBe(queue.items.length);
  expect(queue.items.every((q) => q.state !== "passed" || q.edited)).toBe(true);
  expect((await loadReviewQueue(owner.client, own, 1)).items).toHaveLength(1);
});

test("a LinkedIn note is checked like an email: at most 300 characters, no email-only phrase; Mark sent only once passed, then Log reply", async () => {
  const lead = await newLead();
  const url = "https://www.linkedin.com/in/maria-harbor";
  const fact = { text: "Your site has no way to book online.", facts: [`finding:${lead.findingId}`] };
  answers({});
  const before = mock.requests.length;
  const refused = await saveNote(owner.client, db(), own, { leadId: lead.leadId, profileUrl: url, sentences: [{ phrase: "greet_name", slots: slots({ first_name: "Maria" }) }, fact, { phrase: "close_reply", slots: [] }], userId: owner.id });
  expect(refused.problems.map((p) => p.code)).toEqual(["NOTE_PHRASE"]);
  expect(calledSince(before)).toEqual([]); // a refused note is never sent to the Fact check
  const [kept] = ok(await admin.from("linkedin_notes").select("id, passed, note").eq("lead_id", lead.leadId), "read the note");
  expect(kept!.passed).toBe(false);
  expect((await owner.client.rpc("linkedin_note_mark", { p_client_id: own, p_note_id: kept!.id, p_kind: "sent", p_reply: null as unknown as string })).error?.code).toBe("OB032");

  let long = "Your site has no way to book online";
  while (long.length <= 300) long += " and no other way in";
  const tooLong = await saveNote(owner.client, db(), own, { leadId: lead.leadId, profileUrl: url, sentences: [{ text: `${long}.`, facts: fact.facts }], userId: owner.id });
  // fix round 1 (EN467, B3): refused in words and never stored cut down
  expect(tooLong).toEqual({ noteId: null, problems: [expect.objectContaining({ code: "NOTE_LENGTH" })] });
  expect(ok(await admin.from("linkedin_notes").select("note").eq("id", kept!.id).single(), "the note").note).toBe(kept!.note);

  const good = await saveNote(owner.client, db(), own, { leadId: lead.leadId, profileUrl: url, sentences: [{ phrase: "greet_name", slots: slots({ first_name: "Maria" }) }, fact], userId: owner.id });
  expect(good).toEqual({ noteId: kept!.id, problems: [] });
  expect(calledSince(before)).toEqual([CHECKER, CHECKER]);
  expect(ok(await admin.from("linkedin_notes").select("note, passed, saved_by").eq("id", kept!.id).single(), "read the note")).toEqual({
    note: "Hi Maria,\n\nYour site has no way to book online.", passed: true, saved_by: owner.id,
  });
  expect((await owner.client.rpc("linkedin_note_mark", { p_client_id: own, p_note_id: kept!.id, p_kind: "sent", p_reply: null as unknown as string })).error).toBeNull();
  expect((await owner.client.rpc("linkedin_note_mark", { p_client_id: own, p_note_id: kept!.id, p_kind: "reply", p_reply: "Sure, send it." })).error).toBeNull();
});
