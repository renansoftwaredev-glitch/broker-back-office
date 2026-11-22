// Grant intelligence Task 22 (spec §9.7, §9.8; R1, R2, F2; Review Focus 4; rulings T13-l, T22-a) against the local Supabase, through the
// actions: staff add a grant by hand (one the Finder has is shown, not added; a time without a zone is refused), the owner approves it, staff
// check a customer against it and prepare the requirement review, the owner's approval is refused while a source is missing (GR007) and while
// a rule waits (GR012), a rejected rule keeps its note for its author, and once the review is complete and approved the worker's re-check
// makes the application Eligible on the customer's confirmed facts. Fix wave A: the save sends the version the page showed (F-A5) and a
// requirement from another source is added with its quote and its source (F-A2): here, who may apply, which ELIGIBLE needs (F-A1). No
// request leaves the machine.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { startApplication } from "@/lib/actions/grant-applications";
import { addManualGrant, reviewManualGrant } from "@/lib/actions/grant-opportunities";
import { approveProfileReview, refreshAnalysis, removeProfileItem } from "@/lib/actions/grant-research";
import { approveRequirementReview, decideRule, type RequirementReviewInput, saveRequirementReview } from "@/lib/actions/grant-reviews";
import type { Json } from "@/lib/database.types";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { findDuplicates } from "@/lib/grants/duplicates";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { zonedInstant } from "@/lib/grants/time";
import { dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, trackTestTrigger } from "../db";

const admin = localAdmin();
const STAMP = `t22-${Date.now()}`;
const TITLE = `Harbor arts grant ${STAMP}`;
const OFFICIAL = `https://example.org/grants/${STAMP}`;
const LINKED = `https://example.org/grants/${STAMP}/eligibility`;
const SENTENCES = ["Applicants must be located in Texas.", "Applicants must have 50 or fewer employees.", "Funds may be used for equipment."];
let fx: Fixture;
let fx2: Fixture;
let clientId = 0;
let workspaceId = 0;
let owner: Member;
let staff: Member;
let dupId = 0;
let grantId = 0;
let applicationId = 0;
let grantHash = ""; // the version the review page showed (F-A5)

const as = (member: Member) => (session.client = member.client);
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const manual = (over: Record<string, unknown> = {}) => ({
  client_id: clientId, official_url: OFFICIAL, opportunity_number: "", title: TITLE, funder_name: "Harbor Foundation", source_status: "open" as const, open_date: "",
  close_date: inDays(60), rolling: false, close_time: "17:00", close_tz: "America/Chicago", close_date_text: "Due by 5:00 PM Central on the close date.", award_floor: "",
  award_ceiling: "25,000", cost_sharing: "" as const, additional_info_url: LINKED, eligibility_text: SENTENCES.join(" "), submission_text: "", ...over,
});
const told = async (user: string, text: string) =>
  ok(await admin.from("notifications").select("id").eq("user_id", user).eq("client_id", clientId).eq("text", text), "read the notices").length;
async function drain() {
  for (let i = 0; i < 10; i++) if ((await runGrantWorker({ admin, handlers: grantJobHandlers })).processed === 0) return;
  throw new Error("the queue never emptied");
}
const review = (sources: ("read" | "missing")[], over: Partial<RequirementReviewInput> = {}): RequirementReviewInput => ({
  client_id: clientId, opportunity_id: grantId, content_hash: grantHash,
  sources: [OFFICIAL, LINKED].map((url, index) => ({ index, url, state: sources[index]!, retrieved_on: inDays(0), reason: "It returned an error" })),
  sentences: [
    { index: 0, quote: SENTENCES[0]!, resolution: "rule", kind: "location", fields: { states: "TX", basis: "state" }, source: 0, section: "Eligibility" },
    { index: 1, quote: SENTENCES[1]!, resolution: "rule", kind: "max_employees", fields: { max: "50" }, source: 1, section: "Eligibility" },
    { index: 2, quote: SENTENCES[2]!, resolution: "none" },
  ],
  outcome_note: "", deadline: { date: "", time: "", tz: "", quote: "", url: "" }, ...over,
});

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant review ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Cedar Arts Co" }).select("id").single(), "make the company").id;
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Cy", company_id: company }).select("id").single(), "make the contact").id;
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: contact, p_staff: [staff.id] }), "make the workspace");
  for (const [key, claim, value] of [["state", "In Texas", "TX"], ["employees", "12 employees", { count: 12, basis: "Average of the last 24 months" }], ["entity_type", "An LLC", "llc"]] as const) {
    ok(await staff.client.rpc("grant_fact_add", { p_workspace_id: workspaceId, p_field_key: key, p_claim: claim, p_value: value as Json, p_source: "staff_entry", p_confirm: true, p_note: "Checked the state filing" }), "add a fact");
  }
  dupId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: { source_key: "grants_gov", source_id: `${STAMP}-dup`, data_origin: "live", retrieved_from: "https://api.grants.gov", title: "Rural arts grant", opportunity_number: `SYN-${STAMP}`,
         funder_name: "Harbor Foundation",
         official_url: `https://grants.gov/search-results-detail/${STAMP}`, instruments: ["grant"], source_status: "posted", detail: true } as Json,
  }), "write the public record")[0]!.id;
});
afterAll(async () => {
  superuserExec(`delete from public.grant_applications where workspace_id = ${workspaceId}`); // T20-d: before the agency takes its records
  await fx?.cleanup();
  await fx2?.cleanup();
  superuserExec(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id like '${STAMP}-%'`);
});
beforeEach(async () => {
  // jobs another file left due would take the claims: set them aside (local database only; the files run one at a time)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});

it("a grant the Finder has, by its page or its number, is shown and not added; a time without its zone is refused (F2)", async () => {
  as(staff);
  const page = { ok: true, data: { duplicates: [{ id: dupId, title: "Rural arts grant", by: "page" }], anyway: false } };
  expect(await addManualGrant(manual({ official_url: `https://WWW.grants.gov/search-results-detail/${STAMP}/?utm=1` }))).toEqual(page);
  expect(await addManualGrant(manual({ official_url: `https://grants.gov/search-results-detail/${STAMP}`, add_anyway: true }))).toEqual(page); // never twice by its page
  // fix wave B (Minor 2): the number matches only with the same funder or host, and such a match can be added anyway
  const shared = { official_url: "https://example.org/other", opportunity_number: ` syn-${STAMP} ` };
  expect(await addManualGrant(manual(shared))).toEqual({ ok: true, data: { duplicates: [{ id: dupId, title: "Rural arts grant", by: "number" }], anyway: true } });
  expect(await findDuplicates(staff.client as never, { ...shared, funder_name: "Iowa Arts Council", agency_id: fx.agencyId })).toEqual([]);
  const anyway = await addManualGrant(manual({ ...shared, title: `${TITLE} (shares a number)`, add_anyway: true }));
  expect(anyway).toMatchObject({ ok: true, data: { opportunity_id: expect.any(Number) } });
  superuserExec(`delete from public.grant_opportunities where id = ${(anyway as { data: { opportunity_id: number } }).data.opportunity_id}`);
  expect(await addManualGrant(manual({ close_tz: "" }))).toMatchObject({ ok: false, fieldErrors: { close_tz: "Choose the time zone the funder states this time in" } });
  expect(ok(await admin.from("grant_opportunities").select("id").eq("title", TITLE), "read").length).toBe(0);
  // R1 (review 1, Minor 11): another agency's staff record of the same page is never a match
  fx2 = await Fixture.create(admin);
  const other = await fx2.owner();
  ok(await other.client.rpc("grant_opportunity_add_staff", {
    p: { agency_id: fx2.agencyId, title: "Another agency's grant", official_url: OFFICIAL, source_status: "open", opportunity_number: `OTHER-${STAMP}` } as Json,
  }), "add the other agency's grant");
  expect(await findDuplicates(staff.client as never, { official_url: OFFICIAL, opportunity_number: `OTHER-${STAMP}`, agency_id: fx.agencyId })).toEqual([]);
});

it("a new grant is the agency's own, pending, with the funder's stated time; the owners are told, and the owner approves it", async () => {
  as(staff);
  const added = await addManualGrant(manual());
  expect(added).toMatchObject({ ok: true, data: { opportunity_id: expect.any(Number) } });
  grantId = (added as { data: { opportunity_id: number } }).data.opportunity_id;
  const row = ok(await admin.from("grant_opportunities").select("owner_agency_id, review_state, close_at, close_tz, close_time_basis, award_ceiling_cents, additional_info_url").eq("id", grantId).single(), "read it");
  expect(row).toMatchObject({ owner_agency_id: fx.agencyId, review_state: "pending", close_tz: "America/Chicago", close_time_basis: "stated", award_ceiling_cents: 2_500_000, additional_info_url: LINKED });
  expect(new Date(row.close_at!).toISOString()).toBe(zonedInstant(inDays(60), "17:00", "America/Chicago").toISOString()); // as the funder states it
  expect(await told(owner.id, `A grant is waiting for review: ${TITLE}.`)).toBe(1);
  expect(await told(staff.id, `A grant is waiting for review: ${TITLE}.`)).toBe(0);
  expect(await reviewManualGrant({ client_id: clientId, opportunity_id: grantId, state: "approved", note: "Checked" })).toEqual({ ok: false, error: "Only owners and admins can do this." });
  as(owner);
  // Task 43b (spec §4.6, I4): an Open grant entered by hand is approved only after staff check it against its official page (GR039's words);
  // Task 44 (carry 9): the words say where staff record that check
  expect(await reviewManualGrant({ client_id: clientId, opportunity_id: grantId, state: "approved", note: "Checked the official page" })).toEqual({
    ok: false, error: "A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it. Staff record that check on its verification screen.",
  });
  ok(await staff.client.rpc("grant_program_verify", {
    p: { opportunity_id: grantId, status_set: "open", for_profit_quote: "Arts businesses of any size may apply (synthetic).",
         evidence: [{ url: OFFICIAL, quote: "Applications are open until the close date (synthetic).", seen_at: new Date().toISOString() }] } as Json,
  }), "check the grant against its official page");
  expect(await reviewManualGrant({ client_id: clientId, opportunity_id: grantId, state: "approved", note: "Checked the official page" })).toEqual({ ok: true, data: { opportunity_id: grantId } });
});

it("staff check the customer and prepare the review; approval is refused while a source is missing (GR007), then while a rule waits (GR012)", async () => {
  as(staff);
  const started = await startApplication({ workspace_id: workspaceId, opportunity_id: grantId });
  expect(started).toMatchObject({ ok: true, data: { decision: "needs_verification" } });
  applicationId = (started as { data: { application_id: number } }).data.application_id;
  grantHash = ok(await admin.from("grant_opportunities").select("content_hash").eq("id", grantId).single(), "read the version").content_hash;
  // F-A5: a version that is no longer current is refused, in the page's words
  expect(await saveRequirementReview(review(["read", "missing"], { content_hash: "an-older-version" }))).toEqual({
    ok: false, error: "This grant's eligibility text or sources changed since the page loaded. Open the requirement review again.",
  });
  // a sentence that is not the record's own is refused
  expect(await saveRequirementReview(review(["read", "missing"], { sentences: [{ index: 0, quote: "Anyone may apply.", resolution: "none" }] }))).toEqual({
    ok: false, error: "This grant's eligibility text or sources changed since the page loaded. Open the requirement review again.",
  });
  // a stated deadline needs its zone (F2)
  expect(await saveRequirementReview(review(["read", "missing"], { deadline: { date: inDays(60), time: "17:00", tz: "", quote: "5 PM", url: OFFICIAL } }))).toMatchObject({
    ok: false, fieldErrors: { "deadline.tz": "Choose the time zone the funder states the time in" },
  });
  const saved = await saveRequirementReview(review(["read", "missing"]));
  expect(saved).toMatchObject({ ok: true, data: { review_id: expect.any(Number) } });
  const reviewId = (saved as { data: { review_id: number } }).data.review_id;
  const rules = ok(await admin.from("grant_requirements").select("id, kind, rule, requirement_text, citation_url, severity, review_state").eq("opportunity_id", grantId).order("id"), "read the rules");
  expect(rules).toMatchObject([
    { kind: "location", rule: { states: ["TX"], basis: "state" }, requirement_text: SENTENCES[0], citation_url: OFFICIAL, severity: "hard", review_state: "pending" },
    { kind: "max_employees", rule: { max: 50 }, requirement_text: SENTENCES[1], citation_url: LINKED, severity: "hard", review_state: "pending" },
  ]);
  const saved1 = ok(await admin.from("grant_requirement_reviews").select("outcome, eligibility_text_resolved, missing_sources, no_requirement").eq("id", reviewId).single(), "read the review");
  expect(saved1).toEqual({ outcome: "incomplete", eligibility_text_resolved: true, missing_sources: [{ url: LINKED, name: "The linked eligibility page", reason: "It returned an error" }], no_requirement: [{ quote: SENTENCES[2] }] });
  expect(await told(owner.id, `A requirement review is waiting for approval: ${TITLE}.`)).toBe(1);

  as(owner);
  expect(await approveRequirementReview({ client_id: clientId, review_id: reviewId })).toEqual({ ok: false, error: "This review cannot be approved while official documents are missing." });
  as(staff);
  // a source sent twice is refused (review 1, Minor 2), and so is a read date after today (Minor 5)
  const twice = review(["read", "read"]);
  expect(await saveRequirementReview({ ...twice, sources: [twice.sources[0]!, { ...twice.sources[0]! }] })).toEqual({
    ok: false, error: "This grant's eligibility text or sources changed since the page loaded. Open the requirement review again.",
  });
  expect(await saveRequirementReview({ ...twice, sources: twice.sources.map((x) => ({ ...x, retrieved_on: inDays(2) })) })).toMatchObject({
    ok: false, fieldErrors: { "sources.0.retrieved_on": "Enter the day you read it: today or earlier" },
  });
  expect(await saveRequirementReview(review(["read", "read"]))).toEqual({ ok: true, data: { review_id: reviewId } }); // the same version's one review; no rule added twice
  expect(ok(await admin.from("grant_requirements").select("id").eq("opportunity_id", grantId), "read the rules")).toHaveLength(2);
  as(owner);
  expect(await approveRequirementReview({ client_id: clientId, review_id: reviewId })).toEqual({ ok: false, error: "Approve or reject each staff or drafted rule on this grant before approving the review." });
});

it("a rejected rule keeps its note for its author and reopens its sentence; once every rule is decided the approval re-checks the application to Eligible", async () => {
  as(owner);
  const [location, employees] = ok(await admin.from("grant_requirements").select("id").eq("opportunity_id", grantId).order("id"), "read the rules");
  expect(await decideRule({ client_id: clientId, rule_id: employees!.id, approve: false, note: "" })).toMatchObject({ ok: false, fieldErrors: { note: expect.any(String) } });
  expect(await decideRule({ client_id: clientId, rule_id: employees!.id, approve: false, note: "The page says 25, not 50" })).toEqual({ ok: true, data: { rule_id: employees!.id } });
  expect(ok(await admin.from("grant_requirements").select("review_note").eq("id", employees!.id).single(), "read it").review_note).toBe("The page says 25, not 50");
  expect(await told(staff.id, `A rule you wrote for ${TITLE} was rejected. Its requirement review shows why.`)).toBe(1);
  // C-1 (R2): the rejection reopens the review, so it cannot be approved until its sentence is resolved again and the review saved again
  const reopened = ok(await admin.from("grant_requirement_reviews").select("id, outcome, eligibility_text_resolved, approved_at").eq("opportunity_id", grantId).single(), "read it");
  expect(reopened).toMatchObject({ outcome: "incomplete", eligibility_text_resolved: false, approved_at: null });
  expect(await decideRule({ client_id: clientId, rule_id: location!.id, approve: true, note: "" })).toEqual({ ok: true, data: { rule_id: location!.id } });
  expect(await approveRequirementReview({ client_id: clientId, review_id: reopened.id }))
    .toEqual({ ok: false, error: "This grant changed after the review was saved. Save the review again before approving it." });

  // the rejected rule's sentence is open again: the review saved now is incomplete until staff write a new rule for it
  as(staff);
  const again = await saveRequirementReview(review(["read", "read"], { sentences: [] }));
  const reviewId = (again as { data: { review_id: number } }).data.review_id;
  expect(ok(await admin.from("grant_requirement_reviews").select("outcome, eligibility_text_resolved").eq("id", reviewId).single(), "read it")).toEqual({ outcome: "incomplete", eligibility_text_resolved: false });
  const sentences = review(["read", "read"]).sentences.map((s) => (s.index === 1 ? { ...s, fields: { max: "25" } } : s));
  // F-A2 (C-2): who may apply is in the linked page, not the eligibility text: quoted from it, a staff rule like any other
  const who = { quote: "For-profit businesses may apply.", kind: "applicant_type" as const, fields: { codes: "22,23" }, source: 1, section: "Who may apply" };
  expect(await saveRequirementReview(review(["read", "read"], { sentences, extra: [{ ...who, quote: "" }] }))).toMatchObject({
    ok: false, fieldErrors: { "extra.0.quote": "Quote the requirement as the source states it" },
  });
  expect(await saveRequirementReview(review(["read", "read"], { sentences, extra: [who] }))).toEqual({ ok: true, data: { review_id: reviewId } });
  expect(ok(await admin.from("grant_requirement_reviews").select("outcome").eq("id", reviewId).single(), "read it").outcome).toBe("complete");
  const fresh = ok(await admin.from("grant_requirements").select("id, rule, requirement_text, citation_url, citation_section").eq("opportunity_id", grantId).eq("review_state", "pending").order("id"), "read the new rules");
  expect(fresh).toMatchObject([{ rule: { max: 25 } }, { rule: { codes: ["22", "23"] }, requirement_text: who.quote, citation_url: LINKED, citation_section: "Who may apply" }]);

  as(owner);
  for (const rule of fresh) expect(await decideRule({ client_id: clientId, rule_id: rule.id, approve: true, note: "Matches the page" })).toEqual({ ok: true, data: { rule_id: rule.id } });
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside the rules' re-checks");
  expect(await approveRequirementReview({ client_id: clientId, review_id: reviewId })).toEqual({ ok: true, data: { review_id: reviewId } });
  await drain();
  expect(ok(await admin.from("grant_applications").select("eligibility_decision").eq("id", applicationId).single(), "read the application").eligibility_decision).toBe("eligible");
});

// The grant's NOFO (made by the Task 25 test below), as the fetch job stores it (superuser: no request leaves the machine): each text is a new
// current version, and the worker's research of it, one location rule; approved by the owner unless `approve` is false. Its profile's id.
const NOFO_URL = `https://example.org/grants/${STAMP}/nofo`;
// `values`: the statements' rules, each a statement of the same sentence (Task 28c); by default one location rule in `states`.
async function research(text: string, states: string[], approve = true, values?: Json[]): Promise<number> {
  const grant = ok(await admin.from("grant_opportunities").select("data_origin").eq("id", grantId).single(), "read the grant");
  const hash = `md5('${text}') || md5('${text}')`;
  superuserExec(`with v as (insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
                   select id, owner_agency_id, ${hash}, 'read', true, '{0}', 'https://example.org', data_origin from public.grant_knowledge_items where source_url = '${NOFO_URL}'
                   returning id, item_id, owner_agency_id),
                 s as (insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
                   select id, item_id, owner_agency_id, 1, 'Eligibility', 0, ${text.length}, ${hash}, '${text}' from v returning version_id)
                 update public.grant_knowledge_items set current_version_id = (select version_id from s) where source_url = '${NOFO_URL}'`);
  const item = ok(await admin.from("grant_knowledge_items").select("current_version_id").eq("source_url", NOFO_URL).single(), "read the document");
  const section = ok(await admin.from("grant_knowledge_sections").select("id").eq("version_id", item.current_version_id!).single(), "read the section");
  const profileId = ok(await admin.rpc("grant_profile_save", {
    p: { opportunity_id: grantId, data_origin: grant.data_origin, source_version_ids: [item.current_version_id], sections_read: 1, sections_total: 1,
         // the worker's location rule, its basis defaulted (research/claims.ts itemValue)
         items: (values ?? [{ kind: "location", rule: { states, basis: "state" } }]).map((value, position) => ({
           position, origin: "extract", part: "eligibility", claim_type: "official_requirement", text, quote: text, value,
           section_id: section.id, char_start: 0, char_end: text.length, page: 1, occurrences: 1, support: "code" })) } as Json,
  }), "save the research");
  if (approve) {
    ok(await owner.client.rpc("grant_profile_review_save", { p_profile_id: profileId, p: { licence_checked: true } as Json }), "save the research review");
    await owner.client.rpc("grant_profile_review_approve", { p_profile_id: profileId }).then((r) => expect(r.error).toBeNull());
  }
  return profileId;
}
const drafted = async () =>
  ok(await admin.from("grant_requirements").select("id, requirement_text, review_state, review_note").eq("opportunity_id", grantId).eq("origin", "document_extract").order("id"), "read the drafted rules");
const decision = async () => {
  await drain();
  return ok(await admin.from("grant_applications").select("eligibility_decision").eq("id", applicationId).single(), "read the application").eligibility_decision;
};

it("a drafted rule whose statement the next approved research changed goes back to pending: the re-check is NEEDS VERIFICATION, not INELIGIBLE (Task 25 fix round 1, I-2)", async () => {
  const OK = "Applicants must be located in Oklahoma.";
  const OK_TX = "Applicants must be located in Oklahoma or Texas.";
  const grant = ok(await admin.from("grant_opportunities").select("data_origin").eq("id", grantId).single(), "read the grant");
  superuserExec(`insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
                 values (${fx.agencyId}, 'program', ${grantId}, 'nofo', 'Harbor NOFO', '${NOFO_URL}', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', '${grant.data_origin}', 'https://example.org')`);

  // the approved research says Oklahoma only, and the owner approves its drafted rule: the customer, in Texas, is not eligible
  await research(OK, ["OK"]);
  const [first] = await drafted();
  expect(first).toMatchObject({ requirement_text: OK, review_state: "pending" });
  as(owner);
  expect(await decideRule({ client_id: clientId, rule_id: first!.id, approve: true, note: "" })).toEqual({ ok: true, data: { rule_id: first!.id } });
  expect(await decision()).toBe("ineligible");

  // the funder amends it to Oklahoma or Texas: once that research is approved, the old rule waits again beside the new one
  await research(OK_TX, ["OK", "TX"]);
  expect(await drafted()).toMatchObject([
    { id: first!.id, requirement_text: OK, review_state: "pending", review_note: "The funder research changed. Check this rule again." },
    { requirement_text: OK_TX, review_state: "pending", review_note: null },
  ]);
  expect(await decision()).toBe("needs_verification");

  // Task 26b (task-25-review.md M-7): a requirement staff add from another source that a drafted rule states already (the same kind, rule and
  // quote) is not added beside it, and the save says so; one that differs is added
  as(staff);
  const extra = (states: string) => ({ quote: OK_TX, kind: "location" as const, fields: { states, basis: "state" }, source: 0, section: "Eligibility" });
  const staffRules = async () => ok(await admin.from("grant_requirements").select("rule").eq("opportunity_id", grantId).eq("origin", "staff").eq("requirement_text", OK_TX), "read the staff rules");
  expect(await saveRequirementReview(review(["read", "read"], { sentences: [], extra: [extra("OK, TX")] }))).toMatchObject({ ok: true, data: { drafted: 1 } });
  expect(await staffRules()).toEqual([]);
  expect(await saveRequirementReview(review(["read", "read"], { sentences: [], extra: [extra("TX")] }))).toMatchObject({ ok: true, data: { review_id: expect.any(Number) } });
  expect(await staffRules()).toEqual([{ rule: { states: ["TX"], basis: "state" } }]);
});

it("a drafted rule goes back to pending as soon as its statement leaves the research, before any approval: staff remove it, or a new version drops it; the re-check is NEEDS VERIFICATION, not INELIGIBLE (Task 28a, G3B-a I-1)", async () => {
  const OK_ONLY = "Applicants must be located in the state of Oklahoma.";
  const profileId = await research(OK_ONLY, ["OK"]);
  const rule = (await drafted()).find((r) => r.requirement_text === OK_ONLY)!;
  as(owner);
  expect(await decideRule({ client_id: clientId, rule_id: rule.id, approve: true, note: "" })).toEqual({ ok: true, data: { rule_id: rule.id } });
  expect(await decision()).toBe("ineligible"); // an approved rule the customer, in Texas, does not meet

  // staff remove its statement as wrong: the rule waits for a person at once, with no approval of the research needed
  as(staff);
  const statement = ok(await admin.from("grant_profile_items").select("id").eq("profile_id", profileId).eq("quote", OK_ONLY).single(), "read the statement");
  expect(await removeProfileItem({ client_id: clientId, item_id: statement.id, note: "The page names two states." })).toEqual({ ok: true, data: { id: statement.id } });
  expect((await drafted()).find((r) => r.id === rule.id)).toMatchObject({ review_state: "pending", review_note: "The funder research changed. Check this rule again." });
  expect(await decision()).toBe("needs_verification");

  // approved again, then the worker saves a new version that no longer states it: pending again before anyone looks at the new research
  as(owner);
  expect(await decideRule({ client_id: clientId, rule_id: rule.id, approve: true, note: "" })).toEqual({ ok: true, data: { rule_id: rule.id } });
  expect(await decision()).toBe("ineligible");
  await research("Applicants must be located in Oklahoma or in Texas.", ["OK", "TX"], false);
  expect((await drafted()).find((r) => r.id === rule.id)).toMatchObject({ review_state: "pending", review_note: "The funder research changed. Check this rule again." });
  expect(await decision()).toBe("needs_verification");
});

it("a grant rejected in review can be entered again, corrected (review 1, I-2); a sentence's lost second rule is restored by saving again (Minor 1)", async () => {
  as(staff);
  const url = `https://example.org/grants/${STAMP}-again`;
  const first = await addManualGrant(manual({ official_url: url, title: `${TITLE} (first try)`, eligibility_text: "A 25% cost share is required." }));
  const firstId = (first as { data: { opportunity_id: number } }).data.opportunity_id;
  as(owner);
  expect(await reviewManualGrant({ client_id: clientId, opportunity_id: firstId, state: "rejected", note: "The close date is wrong" })).toEqual({ ok: true, data: { opportunity_id: firstId } });
  // Task 43b (ruling T43b-d; fix round 1, M-2): an Open grant with no check of its official page: its author is told what was missing, and (Task 44 fix round 2, T44-d) to check its official page again
  expect(await told(staff.id, `${TITLE} (first try) was rejected in review. To show as Open it needs a check of its official page: the sentence saying it is open, the date you saw the page and the sentence on who may apply. Open it to read the reviewer's note, then check its official page again.`)).toBe(1);
  as(staff);
  const again = await addManualGrant(manual({ official_url: url, title: `${TITLE} (corrected)`, eligibility_text: "A 25% cost share is required." }));
  expect(again).toMatchObject({ ok: true, data: { opportunity_id: expect.any(Number) } });
  const againId = (again as { data: { opportunity_id: number } }).data.opportunity_id;

  // a cost-share sentence is two rows; one lost between them comes back on the next save, and none is added twice
  const hash = ok(await admin.from("grant_opportunities").select("content_hash").eq("id", againId).single(), "read the version").content_hash;
  const share = (): RequirementReviewInput => ({
    client_id: clientId, opportunity_id: againId, content_hash: hash,
    sources: [url, LINKED].map((u, index) => ({ index, url: u, state: "read" as const, retrieved_on: inDays(0), reason: "" })),
    sentences: [{ index: 0, quote: "A 25% cost share is required.", resolution: "rule", kind: "cost_share", fields: { share_pct: "25" }, severity: "adjustable", source: 0, section: "C.2" }],
    outcome_note: "", deadline: { date: "", time: "", tz: "", quote: "", url: "" },
  });
  const rows = async () => ok(await admin.from("grant_requirements").select("id, rule, severity").eq("opportunity_id", againId).order("id"), "read the rules");
  expect(await saveRequirementReview(share())).toMatchObject({ ok: true });
  expect(await rows()).toMatchObject([{ rule: { required: true }, severity: "hard" }, { rule: { share_pct: 25 }, severity: "adjustable" }]);
  superuserExec(`delete from public.grant_requirements where opportunity_id = ${againId} and rule ? 'share_pct'`);
  expect(await saveRequirementReview(share())).toMatchObject({ ok: true });
  expect(await rows()).toMatchObject([{ rule: { required: true } }, { rule: { share_pct: 25 } }]);
  expect(await saveRequirementReview(share())).toMatchObject({ ok: true });
  expect(await rows()).toHaveLength(2);
});

// ---------------------------------------------------------------- Task 28c

// task-26b-review.md M-1, M-2: a drafted rule has no author, so its rejection asks only why; the note field is a rejection's, so an approval
// stores none (no unlabelled approval note under a drafted rule)
const OH = "Applicants must be located in the state of Ohio.";
it("rejecting a drafted rule asks only why it is rejected (Task 28c, T26b M-1)", async () => {
  await research(OH, ["OH"]);
  const rule = (await drafted()).find((r) => r.requirement_text === OH)!;
  as(owner);
  expect(await decideRule({ client_id: clientId, rule_id: rule.id, approve: false, note: "" })).toMatchObject({ ok: false, fieldErrors: { note: "Say why the rule is rejected." } });
});

it("approving a drafted rule stores no note: the note is a rejection's (Task 28c, T26b M-2)", async () => {
  const rule = (await drafted()).find((r) => r.requirement_text === OH)!;
  as(owner);
  expect(await decideRule({ client_id: clientId, rule_id: rule.id, approve: true, note: "Looks right" })).toEqual({ ok: true, data: { rule_id: rule.id } });
  expect((await drafted()).find((r) => r.id === rule.id)).toMatchObject({ review_state: "approved", review_note: null });
});

// task-26b-review.md M-4: the save's count of requirements a drafted rule states already counts requirements, not their rows; and a
// requirement only part of which a drafted rule states is added (its other row), so it is not reported as not added
it("a requirement a drafted rule states already counts once however many rows it is; one only partly drafted is added and not reported (Task 28c, T26b M-4)", async () => {
  const BOTH = "A cost share of 25 percent of the project cost is required of every applicant.";
  const PART = "A cost share of 25 percent of the total project budget is required of every applicant.";
  const share = (quote: string) => ({ quote, kind: "cost_share" as const, fields: { share_pct: "25" }, severity: "adjustable" as const, source: 0, section: "C.2" });
  const staffRules = async (quote: string) =>
    ok(await admin.from("grant_requirements").select("rule").eq("opportunity_id", grantId).eq("origin", "staff").eq("requirement_text", quote), "read the staff rules").map((r) => r.rule);
  // both rows of the requirement are drafted rules already: one requirement not added
  await research(BOTH, [], true, [{ kind: "cost_share", rule: { required: true } }, { kind: "cost_share", rule: { share_pct: 25 } }]);
  as(staff);
  expect(await saveRequirementReview(review(["read", "read"], { sentences: [], extra: [share(BOTH)] }))).toMatchObject({ ok: true, data: { drafted: 1 } });
  expect(await staffRules(BOTH)).toEqual([]);
  // only its first row is: the second is added, and the save reports nothing as not added
  await research(PART, [], true, [{ kind: "cost_share", rule: { required: true } }]);
  as(staff);
  const saved = await saveRequirementReview(review(["read", "read"], { sentences: [], extra: [share(PART)] }));
  expect(saved).toEqual({ ok: true, data: { review_id: expect.any(Number) } });
  expect(await staffRules(PART)).toEqual([{ share_pct: 25 }]);
});

// task-26-review.md M-7: Refresh analysis is the asking client's job, so its dedupe key names the client; two clients' refreshes of one
// public grant are two jobs, each told to its own requester and billed to its own client
it("Refresh analysis queues the asking client's own job: its dedupe key names the client (Task 28c, T26 M-7)", async () => {
  as(staff);
  try {
    expect(await refreshAnalysis({ clientId, opportunityId: grantId })).toEqual({ ok: true, data: { queued: true } });
    const jobs = ok(await admin.from("grant_jobs").select("dedupe_key, payload").eq("kind", "infer_profile").eq("client_id", clientId).eq("status", "queued"), "read the jobs");
    expect(jobs.map((j) => j.dedupe_key)).toEqual([`infer:${grantId}:refresh:${clientId}`]);
  } finally {
    superuserExec(`delete from public.grant_jobs where kind = 'infer_profile' and client_id = ${clientId}`); // no model runs in this file
  }
});

// Task 28c fix round 1 (ruling T28c-a, spec §8.3 step 3): approval counts as the licence review, so the database refuses research whose
// saved review lacks the licence tick (GR049), whatever page sent it, and the action says it in GR049's words
it("approving research whose saved review lacks the licence tick is refused in GR049's words (Task 28c fix round 1, T28c-a)", async () => {
  const KS = "Applicants must be located in the state of Kansas.";
  const profileId = await research(KS, ["KS"], false);
  ok(await owner.client.rpc("grant_profile_review_save", { p_profile_id: profileId, p: { licence_checked: false } as Json }), "save the review without the tick");
  as(owner);
  expect(await approveProfileReview({ client_id: clientId, profile_id: profileId })).toEqual({
    ok: false, error: "Tick that each source is the funder's own document, then save the review before approving.",
  });
  expect(ok(await admin.from("grant_profile_reviews").select("approved_at").eq("profile_id", profileId).single(), "read the review").approved_at).toBeNull();
  expect((await drafted()).filter((r) => r.requirement_text === KS)).toEqual([]); // nothing drafted
});

// Ruling T23b-a: nine grant keys are checked at commit since Task 23b. No member writer lets a request reach one (each checks the rows it
// writes first; the writers are listed in task-28c-report.md), so a test trigger makes a real writer's own transaction break one: an
// application on a grant that does not exist (grant_applications_opportunity_id_fkey). The writer returns; PostgREST's commit refuses with
// 23503 and says so; the action reads that code and says its own words for it, not a generic failure.
it("a key refused at commit reaches the action as 23503, which it says in that code's words (Task 28c, ruling T23b-a)", async () => {
  const rule = ok(await admin.from("grant_requirements").select("id").eq("opportunity_id", grantId).eq("review_state", "pending").order("id").limit(1).single(), "read a waiting rule");
  const fn = "test_t28c_commit_refusal";
  trackTestTrigger(fn, "grant_requirements");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql security definer set search_path = '' as $f$ begin
    insert into public.grant_applications (client_id, workspace_id, opportunity_id) values (${clientId}, ${workspaceId}, -1); return new; end $f$`);
  superuserExec(`create trigger ${fn} after update on public.grant_requirements for each row when (new.id = ${rule.id}) execute function public.${fn}()`);
  try {
    // the writer's own call through PostgREST: the commit's code comes back (the Task 23b review's open question)
    const raw = await owner.client.rpc("grant_requirement_decide", { p_id: rule.id, p_approve: true, p_note: "" });
    expect(raw.error?.code).toBe("23503");
    as(owner);
    expect(await decideRule({ client_id: clientId, rule_id: rule.id, approve: true, note: "" })).toEqual({ ok: false, error: "A linked record does not exist for this client." });
    // nothing of either refused transaction stays: the rule still waits, and no application names the missing grant
    expect(ok(await admin.from("grant_requirements").select("review_state").eq("id", rule.id).single(), "read the rule").review_state).toBe("pending");
    expect(ok(await admin.from("grant_applications").select("id").eq("workspace_id", workspaceId).eq("opportunity_id", -1), "read the applications")).toEqual([]);
  } finally {
    dropTestTriggers();
  }
});
