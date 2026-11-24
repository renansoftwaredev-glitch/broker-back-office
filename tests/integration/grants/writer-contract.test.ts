// Grant writer Phase 4 Task 26a (contract §3, §5; Task 3 M1) against the local Supabase. The grant header loadOpportunityHeader reads under
// the member's session from Phase 2 rows written as the superuser in beforeAll (two private grants of the member's agency, one with every
// field stated, one with none) and deleted in afterAll: every field as the record holds it, null where the funder states nothing, nothing
// for a member of another agency; and field for field the header the take's SQL check compares (private.grant_writer_header). Task 3 M1:
// the database's refs walk equals refsOf on a parsed input re-serialized, and not on the provider's raw text.
// Task 26b (contract §10.2; rulings S3-b, S3-d, S3-e, S3-g): on live rows of Phase 3's handoff fixture set (tests/integration/grants/
// handoff.test.ts, written the same way here as the superuser and deleted in afterAll; the business plan is a stored document row, not an
// upload), Phase 3's packet parses through phase3Source.take; each block gives GR100 with Phase 3's step; refsOf covers every id the packet
// holds, and the take's SQL check (private.grant_writer_input_check) finds every ref text equal to its row; public.grant_writer_input_current
// called as the service role equals inputCurrent under the member's session on every state named in the brief; every disclosure rule's
// wording reaches the input word for word; a test-data grant's packet never arrives. Fix round 1: the equality test adds Phase 3's five
// blocks the versions do not show (T26b-a), a guidance licence narrowed (I1) and a fresh rule whose wording is withheld (M1); the Writing
// page reads three fields of the stored packet (M4); the SQL list of stages a brief is in force in is Phase 3's BRIEF_IN_FORCE.
// Task 26c (rulings T26a-c, S3-d): on the same rows, as staff on the workspace, startWriting takes the research through the service-role take
// and starts the writing; a fact edit makes inputCurrent false and the model save refuses GR101; takeNewResearch takes it again.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { buildPlan, saveSection, startWriting, takeNewResearch } from "@/lib/actions/grant-writing";
import type { Json } from "@/lib/database.types";
import { patternNumbers, patternsOf } from "@/lib/grants/awards/patterns";
import { runAssessment } from "@/lib/grants/assess/run";
import { runCheck } from "@/lib/grants/check-service";
import { loadGuideSnapshot } from "@/lib/grants/data";
import { nextStep } from "@/lib/grants/guide/steps";
import { getWriterPacket, quotedUnder } from "@/lib/grants/handoff/packet";
import { PACKET_BLOCK_WORDS } from "@/lib/grants/guide/words";
import type { PacketBlock, WriterBlocked, WriterPacket } from "@/lib/grants/handoff/types";
import { inputCurrent, type InputRow } from "@/lib/grants/writer/contract/currency";
import { loadWriterSnapshot, loadWriting } from "@/lib/grants/writer/data";
import { writerGuide } from "@/lib/grants/writer/guide/steps";
import { loadOpportunityHeader } from "@/lib/grants/writer/contract/extras";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { refsOf } from "@/lib/grants/writer/contract/refs";
import { phase3Source } from "@/lib/grants/writer/contract/source";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "../db";

const admin = localAdmin();
const stamp = Date.now();
let fx: Fixture;
let other: Fixture;
let staff: Member;
let stranger: Member;
let stated = 0;
let unstated = 0;
const sql1 = <T>(text: string) => superuserQuery(text)[0] as T;

// ---------------------------------------------------------------- Task 26b: the live rows (Phase 3's handoff fixture set)

const RUN = stamp.toString(36); // no long digit run: a text holding one would be refused as an ID number
const SRC = `w26-${RUN}`;
/** superuserExec, with the database's own error words when it fails (the CLI prints them on stderr). */
function sql(text: string): void {
  try {
    superuserExec(text);
  } catch (caught) {
    const { stdout, stderr } = caught as { stdout?: unknown; stderr?: unknown };
    throw new Error(`${String(stderr ?? "")} ${String(stdout ?? caught)}`.slice(0, 2000));
  }
}
const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const DISCLOSURE = "Applicants must say in the project narrative which AI tools helped prepare the application.";
// sync S4: the notice's who-may-apply list (Phase 3's FR-7 round 8)
const LIST = ["Small businesses of the region.", "For-profit companies of the region.", "Nonprofit organizations of the region."];
const S = {
  criterion: "Applications are scored on the project narrative and the budget.",
  mission: "The program supports small businesses in rural areas.",
  priority: "Projects that create jobs in rural counties are a priority.",
  purpose: "The program funds equipment that helps a rural business grow.",
  restriction: "Funds may not pay for land or buildings.",
  outcome: "Grantees report the jobs created after one year.",
  guidance: "Reviewers read the narrative for a clear plan and a budget that fits it.",
  registration: "Applicants must be registered in SAM.gov before they apply.",
  pages: "The project narrative may not exceed ten pages.",
  instruction: "Describe the project and its jobs in the Project Narrative.",
  budget: "Applicants must match one quarter of the amount asked for.",
  removed: "Applicants should describe the history of their firm.",
  ai: "Applicants who use AI tools must say so in the project narrative.",
  list: `Eligible applicants: • ${LIST.join(" • ")}`,
};
const ANALYSIS = "The narrative should lead with the jobs the equipment creates, since jobs are a stated priority.";

let liveStaff: Member;
let owner: Member;
let clientId = 0;
let workspaceId = 0;
let contentHash = "";
const id: Record<string, number> = {};

const factAdd = async (key: string, claim: string, value: unknown) =>
  ok(await liveStaff.client.rpc("grant_fact_add", {
    p_workspace_id: workspaceId, p_field_key: key, p_claim: claim, p_value: value as never, p_source: "staff_entry", p_confirm: true, p_note: "Seen on the filing",
  }), "add a fact");
// sync S4: staff judge the list's rule met and the owner confirms it; a fact edited later makes the judgement one to make again (Phase 3's T23-e)
async function judgeList() {
  id.judgement = ok(await liveStaff.client.rpc("grant_judgement_add", { p_application_id: id.app!, p_requirement_id: id.list!, p_outcome: "met",
    p_note: "The customer is a small business of the region." }), "judge the list's rule") as unknown as number;
  expect((await owner.client.rpc("grant_fact_confirm", { p_fact_id: id.judgement, p_note: "Checked against the filing" })).error).toBeNull();
}
const briefSet = (set: string) => sql(`update public.grant_strategy_briefs set ${set} where id = ${id.brief}`);
const restoreBrief = () => briefSet("status = 'approved', stale_reason = null, recommendation = 'proceed', professional_review = 'recorded'");
const seed = (body: string) => sql(`do $$ begin perform set_config('app.grants_seed', 'on', true); ${body}; end $$`);
/** The guide's next step for the application as the packet reads it (the flags through grant_packet_flags), as handoff.test.ts reads it. */
async function guideStep() {
  const [s, f] = await Promise.all([loadGuideSnapshot(liveStaff.client, clientId, id.app!),
    liveStaff.client.rpc("grant_packet_flags", { p_application_id: id.app! }).then((r) => ok(r, "read the flags") as { may_cover_services: boolean; disclosure_reviewed: boolean })]);
  return nextStep({ ...s, mayCoverServices: f.may_cover_services, disclosureReviewed: f.disclosure_reviewed });
}
/** Phase 3's packet as the member reads it now. */
const packet = async (): Promise<WriterPacket> => {
  const p = await getWriterPacket(liveStaff.client, id.app!);
  if ("blocked" in p) throw new Error(`blocked: ${p.blocked}`);
  return p;
};
/** phase3Source.take, parsed. */
const taken = async (): Promise<WriterInputV1> => {
  const t = await phase3Source.take(liveStaff.client, id.app!);
  if (!t.ok) throw new Error(`take: ${t.code} ${t.blocked ?? ""}`);
  return t.input;
};
/** The input stored as the application's research now (the database owner, past the GR120 take; 26c's take stores it): the parsed input
 *  re-serialized, the earlier one superseded. */
function store(input: WriterInputV1): InputRow {
  const json = JSON.stringify(input);
  if (json.includes("$in$")) throw new Error("The input holds the quote tag");
  sql(`do $$ declare v jsonb := $in$${json}$in$::jsonb; begin
    update public.grant_writer_inputs set superseded_at = now() where application_id = ${id.app} and superseded_at is null;
    insert into public.grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
    select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'phase3', 'live', v #> '{packet,versions}', v, repeat('e', 64), v #>> '{packet,aiUse,scope}',
           v #>> '{packet,aiUse,rule}'
    from public.grant_applications a where a.id = ${id.app}; end $$`);
  return sql1<InputRow>(`select id, application_id, origin, superseded_at, packet from public.grant_writer_inputs
    where application_id = ${id.app} and superseded_at is null`);
}
/** An action as staff on the workspace (the member's own session). */
const as = <T>(run: () => Promise<T>) => {
  session.client = liveStaff.client;
  return run();
};
/** The input's currency both ways: SQL as the service role (ruling S3-g), TypeScript under the member's session. */
async function currency(row: InputRow): Promise<{ sql: boolean; ts: boolean }> {
  const viaSql = ok(await admin.rpc("grant_writer_input_current", { p_client_id: clientId, p_input_id: row.id }), "ask the SQL twin");
  return { sql: viaSql, ts: await inputCurrent(liveStaff.client, row) };
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  other = await Fixture.create(admin);
  staff = await fx.member("staff");
  stranger = await other.member("owner");
  superuserExec(`insert into public.grant_opportunities (source_key, source_id, owner_agency_id, review_state, data_origin, title, opportunity_number,
      funder_name, official_url, source_status, content_hash, award_floor_cents, award_ceiling_cents, cost_sharing, close_date, close_at, close_tz,
      close_time_basis, close_date_text)
    values ('staff', 'header-stated-${stamp}', ${fx.agencyId}, 'approved', 'live', 'Rural broadband grant', 'HDR-2026-01', 'Department of Tests',
            'https://grants.gov/search-results-detail/hdr-${stamp}', 'open', 'h-stated', 5000000, 25000000, true, '2027-03-04', '2027-03-04T22:00:00Z',
            'America/New_York', 'stated', 'March 4, 2027, 5:00 PM Eastern'),
           ('staff', 'header-unstated-${stamp}', ${fx.agencyId}, 'approved', 'live', 'A grant that states nothing', null, null,
            'https://grants.gov/search-results-detail/hdr-none-${stamp}', 'open', 'h-unstated', null, null, null, null, null, null, 'unknown', null)`);
  ({ id: stated } = sql1<{ id: number }>(`select id from public.grant_opportunities where source_id = 'header-stated-${stamp}'`));
  ({ id: unstated } = sql1<{ id: number }>(`select id from public.grant_opportunities where source_id = 'header-unstated-${stamp}'`));

  // Task 26b: Phase 3's handoff fixture set
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
  clientId = (await fx.client(`Writer contract ${RUN}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  owner = await fx.owner();
  liveStaff = await fx.member("staff", [clientId]);
  const companyId = ok(await admin.from("companies").insert({ client_id: clientId, name: `Harbor Mill Co ${RUN}` }).select("id").single(), "make the company").id;
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ines", company_id: companyId }).select("id").single(), "make the contact").id;
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: companyId, p_primary_contact_id: contactId, p_staff: [liveStaff.id] }),
    "make the workspace");
  id.entity = await factAdd("entity_type", "An LLC", "llc");
  id.state = await factAdd("state", "Located in Texas", "TX");
  id.amount = await factAdd("desired_amount", "The customer asks for $40,000.", 4_000_000);
  id.registrations = await factAdd("registrations", "Active in SAM.gov", { sam_gov: { yes: true, expires_on: null } });
  id.grant = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: SRC, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Rural Equipment Grant ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/${SRC}`, instruments: ["grant"], source_status: "posted", close_date: inDays(90),
      close_time_basis: "unknown", close_date_text: "Applications are due on the closing date.", applicant_codes: ["22", "23"],
      eligibility_text: "For-profit businesses may apply.", detail: true,
    } as Json,
  }), "write the grant")[0]!.id;
  const record = ok(await admin.from("grant_opportunities").select("official_url, content_hash, eligibility_text").eq("id", id.grant!).single(), "read the grant");
  contentHash = record.content_hash;
  seed(`insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, origin, review_state, approved_hash, severity)
    values (${id.grant}, ${fx.agencyId}, 'registration', '{"name": "sam_gov"}', 'Active in SAM.gov', ${lit(record.official_url)}, 'Section C', 'staff', 'approved', ${lit(record.content_hash)}, 'hard')`);
  sql(`update public.grant_requirements set review_state = 'approved', severity = 'hard' where opportunity_id = ${id.grant} and kind = 'applicant_type'`);
  const { reviewSentences } = await import("@/lib/grants/sentences");
  const sentences = reviewSentences(record.eligibility_text);
  const reviewId = ok(await owner.client.rpc("grant_requirement_review_save", {
    p: { agency_id: fx.agencyId, opportunity_id: id.grant, content_hash: record.content_hash, sources_read: [{ url: record.official_url, retrieved_on: inDays(0) }],
         missing_sources: [], sentences, no_requirement: sentences.map((quote) => ({ quote })) } as Json,
  }), "save the review");
  expect((await owner.client.rpc("grant_requirement_review_approve", { p_id: reviewId })).error).toBeNull();

  // the research, the award records, the AI-use rule, the program details and the knowledge, as handoff.test.ts writes them
  const text = Object.values(S).join(" ");
  sql(`do $$
declare
  v_grant bigint := ${id.grant}; v_item bigint; v_version bigint; v_section bigint; v_profile bigint; v_g bigint; v_gv bigint;
  v_text text := ${lit(text)};
  v_hash text := encode(sha256(convert_to(${lit(SRC)}, 'UTF8')), 'hex');
begin
  perform set_config('app.grants_seed', 'on', true);
  insert into public.grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  values ('program', v_grant, 'nofo', 'Rural Equipment NOFO', ${lit(`https://www.grants.gov/${SRC}/nofo`)}, 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://www.grants.gov')
  returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://www.grants.gov', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text, page_from)
  values (v_version, v_item, 1, 'Section E. Application Review Information', 0, char_length(v_text), encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), v_text, 1)
  returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  values (v_grant, 1, 'ready', v_hash, array[v_version], 'live') returning id into v_profile;
  insert into public.grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, page, value)
  select v_profile, x.pos, 'extract', x.part, 'official_requirement', x.t, v_section, x.t, strpos(v_text, x.t) - 1, strpos(v_text, x.t) - 1 + char_length(x.t), 1, x.v
  from (values (0, 'criterion', ${lit(S.criterion)}, '{"points": 30, "weight_pct": null, "parent_item_id": null, "scored": true}'::jsonb),
               (1, 'mission', ${lit(S.mission)}, null), (2, 'priority', ${lit(S.priority)}, null), (3, 'program_purpose', ${lit(S.purpose)}, null),
               (4, 'restriction', ${lit(S.restriction)}, null), (5, 'outcome_information', ${lit(S.outcome)}, null),
               (6, 'reviewer_guidance', ${lit(S.guidance)}, '{"criterion_item_id": null}'),
               (7, 'submission_rule', ${lit(S.registration)}, '{"kind": "registration", "number": null, "unit": null, "name": "SAM.gov", "doc_kind": null}'),
               (8, 'submission_rule', ${lit(S.pages)}, '{"kind": "page_limit", "number": 10, "unit": "pages", "name": "Project Narrative", "doc_kind": null}'),
               (9, 'application_instruction', ${lit(S.instruction)}, null),
               (10, 'budget_rule', ${lit(S.budget)}, '{"kind": "cost_share", "amount_cents": null, "pct": 25}'),
               (11, 'application_instruction', ${lit(S.removed)}, null),
               (12, 'ai_use_rule', ${lit(S.ai)}, null),
               ${["23", "22", "12"].map((code, n) => `(${15 + n}, 'eligibility', ${lit(LIST[n]!)}, '{"kind": "applicant_type", "rule": {"codes": ["${code}"]}}'::jsonb)`).join(", ")}) x (pos, part, t, v);
  insert into public.grant_profile_items (profile_id, position, origin, part, claim_type, text, builds_on, confidence)
  select v_profile, 13, 'infer', 'priority', 'reasonable_analysis', ${lit(ANALYSIS)}, array[i.id], 'medium' from public.grant_profile_items i
  where i.profile_id = v_profile and i.position = 2;
  insert into public.grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, removed_item_ids, licence_checked, reviewed_at, approved_at)
  values (${fx.agencyId}, v_profile, v_hash, array(select id from public.grant_profile_items where profile_id = v_profile and position = 11), true, now(), now());
  insert into public.grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin, recipient_name, recipient_classes, amount_obligated_cents,
                                   fiscal_year, assistance_listings, recipient_state, award_date, title)
  select ${lit(SRC)} || '-aw-' || g, 'https://www.usaspending.gov/award/' || ${lit(SRC)} || '-aw-' || g, 'x', 'https://api.usaspending.gov', 'live', 'Rural Mill ' || g,
         '{small_business}', 1500000 * g + 1500000, 2025, '{10.351}', 'TX', date '2025-03-01' + g, 'Rural equipment award ' || g
  from generate_series(1, 3) g;
  insert into public.grant_award_links (award_id, opportunity_id, match_level)
  select id, v_grant, 'program' from public.grant_awards where source_id like ${lit(SRC)} || '-aw-%';
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, quote, source_url, disclosure_text, item_id, approved_at)
  values (v_grant, ${fx.agencyId}, 'disclosure_required', v_section, ${lit(S.ai)}, ${lit(`https://www.grants.gov/${SRC}/nofo`)}, ${lit(DISCLOSURE)}, v_item, now());
  -- the program details a brief claim cites (P3 Task 43a): nothing the agency sells
  insert into public.grant_program_details (opportunity_id, eligible_expense_types) values (v_grant, '{equipment}');
  insert into public.grant_knowledge_items (scope, opportunity_id, owner_agency_id, doc_type, title, source_url, summary_note, licence_status, licence_basis,
                                            licence_scope, licence_expires_on, max_quote_words, evidence_label, data_origin, retrieved_from, reviewed_by, reviewed_at)
  select 'program', v_grant, case when x.own then ${fx.agencyId} end, x.d, x.t,
         case when x.d <> 'playbook' then ${lit(`https://www.grants.gov/${SRC}/`)} || x.n end, x.s, x.l, 'recorded', x.sc, x.e, x.m, 'verified', 'live',
         'https://www.grants.gov', '${owner.id}'::uuid, now()
  from (values ('reviewer_guidance', 'Reviewer guide', 'guide', null, 'public_domain_us_gov', null::text[], null::date, null::int, false),
               ('playbook', 'Narrative playbook', 'playbook', null, 'agency_owned', null, null, 50, true),
               ('sample_application', 'A funded narrative', 'sample', 'Our note: a narrative that leads with jobs.', 'link_only', null, null, 25, false),
               ('reviewer_guidance', 'Old reviewer guide', 'old-guide', null, 'public_domain_us_gov', null, null, null, false),
               ('form_instructions', 'Ended form guide', 'ended', null, 'licensed', '{store,quote}', current_date - 1, null, true),
               ('form_instructions', 'Store-only form guide', 'store-only', null, 'licensed', '{store}', null, null, true),
               ('form_instructions', 'Quote-only form guide', 'quote-only', null, 'licensed', '{store,quote}', null, 40, true)) x (d, t, n, s, l, sc, e, m, own);
  for v_g in select id from public.grant_knowledge_items where opportunity_id = v_grant and doc_type in ('reviewer_guidance', 'playbook', 'form_instructions') loop
    insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
    select v_g, owner_agency_id, encode(sha256(convert_to(v_g::text, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://www.grants.gov', 'live' from public.grant_knowledge_items where id = v_g
    returning id into v_gv;
    insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text, page_from)
    select v_gv, v_g, owner_agency_id, 1, 'Part 1', 0, 40, encode(sha256(convert_to(v_gv::text, 'UTF8')), 'hex'), 'Guidance text of ' || title || '.', 2 from public.grant_knowledge_items where id = v_g;
    update public.grant_knowledge_items set current_version_id = v_gv where id = v_g;
  end loop;
  update public.grant_knowledge_items set superseded_by = (select id from public.grant_knowledge_items where opportunity_id = v_grant and title = 'Reviewer guide')
  where opportunity_id = v_grant and title = 'Old reviewer guide';
end $$`);
  const items = ok(await admin.from("grant_profile_items").select("id, position, profile_id").eq("profile_id",
    ok(await admin.from("grant_funder_profiles").select("id").eq("opportunity_id", id.grant!).single(), "read the research").id), "read the statements");
  for (const i of items) id[`item${i.position}`] = i.id;
  // the registration rule restates the research's registration statement, so a requirement's citation is checked against the take's SQL
  sql(`update public.grant_requirements set profile_item_id = ${id.item7} where opportunity_id = ${id.grant} and kind = 'registration'`);
  id.profile = items[0]!.profile_id;
  // the list's one rule, as Phase 3's approval of the research drafts it, then approved
  sql(`insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin,
         review_state, derived_from_hash, approved_hash, profile_item_id)
    select ${id.grant}, ${fx.agencyId}, d.kind, d.rule, d.quote, d.citation_url, d.citation_section, 'hard', 'document_extract', 'approved', ${lit(contentHash)},
           ${lit(contentHash)}, d.item_id
    from private.grant_profile_drafts(${id.profile}, ${fx.agencyId}) d`);
  id.list = ok(await admin.from("grant_requirements").select("id").eq("opportunity_id", id.grant!).eq("origin", "document_extract").single(), "read the list's rule").id;
  id.nofo = ok(await admin.from("grant_knowledge_items").select("id").eq("opportunity_id", id.grant!).eq("doc_type", "nofo").single(), "read the NOFO").id;
  id.guide = ok(await admin.from("grant_knowledge_items").select("id").eq("opportunity_id", id.grant!).eq("title", "Reviewer guide").single(), "read the guide").id;
  const [pattern] = patternsOf(await patternNumbers(admin, id.grant));
  seed(`insert into public.grant_profile_items (profile_id, position, origin, part, claim_type, text, value, award_ids, n)
    values (${id.profile}, 14, 'code', 'historical_award', 'historical_pattern', ${lit(pattern!.text)}, ${lit(JSON.stringify(pattern!.value))}::jsonb,
            '{${pattern!.award_ids.join(",")}}', ${pattern!.value.n})`);

  // the workspace's documents (stored rows; the agency reads unscanned files): a business plan, reviewer comments, a past application with
  // the client's permission, one whose permission was revoked, and a filing that was disposed of (its fact has no evidence left)
  sql(`insert into public.grant_settings (agency_id, unscanned_policy) values (${fx.agencyId}, 'allow')
    on conflict (agency_id) do update set unscanned_policy = excluded.unscanned_policy`);
  sql(`do $$
declare
  v_ws bigint := ${workspaceId}; v_client bigint := ${clientId}; v_company bigint := ${companyId}; v_doc bigint; r record;
begin
  for r in select * from (values ('business_plan', 'plan-1'), ('reviewer_feedback', 'comments-1'), ('past_application', 'past-kept-1'), ('past_application', 'past-revoked-1'),
                                 ('other', 'filing-1')) x (k, n) loop
    insert into public.vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
    values (v_client, v_company, 'grant_evidence', r.n || '.pdf', 'application/pdf', 10, 'stored', 'staff', v_client || '/' || gen_random_uuid()) returning id into v_doc;
    insert into public.grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, pages, doc_date) values (v_client, v_company, v_ws, v_doc, r.k, 3, date '2025-06-01');
  end loop;
  insert into public.grant_document_consents (client_id, workspace_id, document_id, purpose, scope, signer_name, signer_role, signed_on, applicant_not_reviewer, evidence_document_id, revoked_at)
  select v_client, v_ws, g.id, 'past_application_reuse', 'future_applications', 'Ines Ruiz', 'Owner', date '2026-11-01', true,
         (select p.id from public.grant_documents p where p.workspace_id = v_ws and p.kind = 'business_plan'), case when d.file_name = 'past-revoked-1.pdf' then now() end
  from public.grant_documents g join public.vault_documents d on d.id = g.vault_document_id where g.workspace_id = v_ws and g.kind = 'past_application';
  select vault_document_id into v_doc from public.grant_documents where workspace_id = v_ws and kind = 'other';
  insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by, confirmed_at, confirm_note)
  values (v_client, v_ws, 'annual_revenue', 'Revenue of $900,000 in 2025', '{"cents": 90000000, "fiscal_year": 2025}', 'document', v_doc, 'page 1',
          'Our revenue in 2025 was $900,000.', 'confirmed', '${liveStaff.id}'::uuid, now(), 'Seen on the filing');
  perform set_config('app.grant_disposing', 'on', true);
  update public.vault_documents set status = 'disposed', disposed_at = now() where id = v_doc;
  update public.grant_facts set quote = '[document disposed]' where document_id = v_doc;
end $$`);

  // the application, checked: Eligible; then assessed; it waits at strategy_approval with the approved brief below (ruling T51-b)
  seed(`insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage) values (${clientId}, ${workspaceId}, ${id.grant}, 'eligibility_review')`);
  id.app = ok(await admin.from("grant_applications").select("id").eq("opportunity_id", id.grant!).single(), "read the application").id;
  await judgeList();
  expect(await runCheck(admin, id.app, "manual", null)).toMatchObject({ decision: "eligible" });
  await runAssessment(admin, id.app);
  sql(`update public.grant_applications set stage = 'strategy_approval' where id = ${id.app}`);
  id.check = ok(await admin.from("grant_applications").select("latest_check_id").eq("id", id.app).single(), "read the check").latest_check_id!;
  const findings = ok(await admin.from("grant_eligibility_findings").select("id, kind, outcome").eq("check_id", id.check).order("id"), "read the findings");
  id.registrationFinding = findings.find((f) => f.kind === "registration" && f.outcome === "met")!.id;
  id.award = ok(await admin.from("grant_awards").select("id").like("source_id", `${SRC}-aw-%`).order("id"), "read the awards")[0]!.id;

  // the approved Proceed brief: a claim per kind of reference (a program one among them), an agency's missing item, and one claim removed
  sql(`do $$
declare
  v_brief bigint; v_c1 bigint; v_c2 bigint; v_c3 bigint; v_c4 bigint; v_c5 bigint;
begin
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, profile_id, profile_inputs_hash,
       opportunity_hash, eligibility_check_id, facts_used, awards_used, recommendation_proposed, recommendation_cap, recommendation, professional_points, professional_review,
       approved_by, approved_at, ai_rule)
  values (${clientId}, ${workspaceId}, ${id.app}, ${id.grant}, 1, 'approved', encode(sha256(convert_to(${lit(`brief-${SRC}`)}, 'UTF8')), 'hex'), now(), ${id.profile},
          (select inputs_hash from public.grant_funder_profiles where id = ${id.profile}), (select content_hash from public.grant_opportunities where id = ${id.grant}), ${id.check},
          (select jsonb_agg(jsonb_build_object('id', f.id, 'state', f.state, 'confirmed_at', f.confirmed_at, 'evidence_gone', false)) from public.grant_facts f where f.workspace_id = ${workspaceId}),
          '[{"award_id": ${id.award}, "rule": "same program"}]', 'proceed', 'proceed', 'proceed', '["federal_award"]', 'recorded', '${owner.id}'::uuid, now(),
          -- sync S3b: the rule its build read, as Phase 3's save keeps it (20261124100206, FR-h)
          (select jsonb_build_object('id', s.rule_id, 'rule', s.rule) from public.grant_ai_drafting_scope(${id.app}) s))
  returning id into v_brief;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs, needed_other)
  values (${clientId}, ${workspaceId}, v_brief, 'eligibility', 0, 'verified_fact', 'The customer is active in SAM.gov.', 'code', 'none', null) returning id into v_c1;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs)
  values (${clientId}, ${workspaceId}, v_brief, 'criteria', 0, 'official_requirement', ${lit(S.criterion)}, 'code', 'none') returning id into v_c2;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs)
  values (${clientId}, ${workspaceId}, v_brief, 'positioning', 0, 'reasonable_analysis', 'Lead with the jobs, since the narrative is scored.', 'model', 'none') returning id into v_c3;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs, needed_other)
  values (${clientId}, ${workspaceId}, v_brief, 'missing_evidence', 0, 'missing_evidence', 'A person''s check of the registration rule.', 'code', 'agency', 'A person''s check of this rule')
  returning id into v_c4;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs, removed_by, removed_at, remove_note)
  values (${clientId}, ${workspaceId}, v_brief, 'strengths', 0, 'reasonable_analysis', 'The firm is the strongest in the county.', 'model', 'none', '${owner.id}'::uuid, now(),
          'Not supported by the research.') returning id into v_c5;
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, finding_id) values (${clientId}, ${workspaceId}, v_brief, v_c1, 'finding', ${id.registrationFinding});
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id) values (${clientId}, ${workspaceId}, v_brief, v_c1, 'fact', ${id.registrations});
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, profile_item_id) values (${clientId}, ${workspaceId}, v_brief, v_c2, 'profile_item', ${id.item0});
  -- two section references, so the order of a claim's citations is checked against the take's SQL
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, section_id, quote, char_start, char_end)
  select ${clientId}, ${workspaceId}, v_brief, v_c2, 'section', section_id, quote, char_start, char_end from public.grant_profile_items where id in (${id.item0}, ${id.item8}) order by id;
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, program_id) values (${clientId}, ${workspaceId}, v_brief, v_c2, 'program', ${id.grant});
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, ref_claim_id) values (${clientId}, ${workspaceId}, v_brief, v_c3, 'claim', v_c2);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, ref_claim_id) values (${clientId}, ${workspaceId}, v_brief, v_c3, 'claim', v_c5);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, award_id) values (${clientId}, ${workspaceId}, v_brief, v_c3, 'award', ${id.award});
end $$`);
  id.brief = ok(await admin.from("grant_strategy_briefs").select("id").eq("application_id", id.app).single(), "read the brief").id;
  id.criteriaClaim = ok(await admin.from("grant_brief_claims").select("id").eq("brief_id", id.brief).eq("section", "criteria").single(), "read the claim").id;
}, 300_000);

afterAll(async () => {
  superuserExec(`delete from public.grant_opportunities where source_id in ('header-stated-${stamp}', 'header-unstated-${stamp}')`);
  if (clientId) {
    sql(`delete from public.grant_jobs where client_id = ${clientId}`);
    // linked documents are kept (GR003): the test's own are disposed of first, as the approved disposal does, so the agency goes
    sql(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
      update public.vault_documents set status = 'disposed', disposed_at = now() where client_id = ${clientId} and status <> 'disposed'; end $$`);
  }
  await fx?.cleanup();
  await other?.cleanup();
  seed(`delete from public.grant_opportunities where source_id in (${lit(SRC)}, ${lit(`${SRC}-fixture`)}); delete from public.grant_awards where source_id like ${lit(`${SRC}-aw-%`)}`);
}, 120_000);

it("reads every header field of the grant record under the member's session", async () => {
  const header = await loadOpportunityHeader(staff.client, stated);
  expect(header).toEqual({
    id: stated, title: "Rural broadband grant", opportunityNumber: "HDR-2026-01", funderName: "Department of Tests",
    officialUrl: `https://grants.gov/search-results-detail/hdr-${stamp}`, awardFloorCents: 5000000, awardCeilingCents: 25000000, costSharing: true,
    closeAt: expect.any(String), closeTz: "America/New_York", closeTimeBasis: "stated", closeDateText: "March 4, 2027, 5:00 PM Eastern", dataOrigin: "live",
  });
  expect(new Date(header!.closeAt!).toISOString()).toBe("2027-03-04T22:00:00.000Z");
});

it("passes on null where the funder states nothing", async () => {
  expect(await loadOpportunityHeader(staff.client, unstated)).toEqual({
    id: unstated, title: "A grant that states nothing", opportunityNumber: null, funderName: null,
    officialUrl: `https://grants.gov/search-results-detail/hdr-none-${stamp}`, awardFloorCents: null, awardCeilingCents: null, costSharing: null,
    closeAt: null, closeTz: null, closeTimeBasis: "unknown", closeDateText: null, dataOrigin: "live",
  });
});

it("reads nothing for a member of another agency, or for a grant that does not exist", async () => {
  expect(await loadOpportunityHeader(stranger.client, stated)).toBeNull();
  expect(await loadOpportunityHeader(stranger.client, unstated)).toBeNull();
  expect(await loadOpportunityHeader(staff.client, -1)).toBeNull();
});

it("is field for field the header the take's SQL check compares (private.grant_writer_header)", async () => {
  for (const g of [stated, unstated]) {
    const { h } = sql1<{ h: unknown }>(`select private.grant_writer_header(o) as h from public.grant_opportunities o where o.id = ${g}`);
    expect(h, String(g)).toEqual(await loadOpportunityHeader(staff.client, g));
  }
});

// Task 3 M1: the take stores the parsed input re-serialized (JSON.stringify of parseWriterInput's output), never the provider's raw text
it("the database's refs walk equals refsOf on a parsed input re-serialized, and not on raw JSON that writes an id as -3101.0", () => {
  const raw = readFileSync("tests/fixtures/grants/writer/packets/state-no-rubric.json", "utf8").replace('"id": -3101,', '"id": -3101.0,');
  expect(raw).toContain('"id": -3101.0,');
  const parsed = parseWriterInput(JSON.parse(raw));
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  const want = refsOf(parsed.input).map((r) => ({ ref_key: r.key, text_hash: r.textHash }));
  expect(want).toContainEqual(expect.objectContaining({ ref_key: "fact:-3101" }));
  const walk = (json: string) => {
    if (json.includes("$walk$")) throw new Error("The packet holds the quote tag");
    return superuserQuery(`select r.ref_key, r.text_hash from private.grant_writer_refs_of($walk$${json}$walk$::jsonb) r`);
  };
  expect(walk(JSON.stringify(parsed.input))).toEqual(want);
  const fromRaw = walk(raw);
  expect(fromRaw).toContainEqual(expect.objectContaining({ ref_key: "fact:-3101.0" }));
  expect(fromRaw).not.toEqual(want);
});

// ---------------------------------------------------------------- Task 26b: contract §10.2 on live rows

it("Phase 3's packet parses: phase3Source.take gives it word for word, with the grant header the member reads", async () => {
  const p = await packet();
  const input = await taken();
  expect(input).toMatchObject({ contractVersion: "writer-packet/1", origin: "phase3", dataOrigin: "live" });
  expect(input.packet).toEqual(p);
  expect(input.opportunity).toEqual(await loadOpportunityHeader(liveStaff.client, id.grant!));
  // the note's rows this fixture set reaches
  expect(input.packet.guidance.examples.find((e) => e.licenceStatus === "link_only")).toMatchObject({ sectionId: null, text: null });
  expect(input.packet.client.claimsWithoutEvidence.every((f) => f.claim_type === "missing_evidence")).toBe(true);
  expect(Object.values(input.packet.strategy.sections).flat().find((c) => c.id === id.criteriaClaim)!.refs).toContainEqual({ kind: "program", id: id.grant });
  expect(input.packet.requirements.submission.find((s) => s.id === id.item7)!.requirementFindingId).toBe(id.registrationFinding);
});

it("each of Phase 3's blocks gives GR100 with Phase 3's guide step, the two the note describes included", async () => {
  const cases: [PacketBlock, () => void, () => void][] = [
    ["test_data", () => briefSet("test_data = true"), () => briefSet("test_data = false")],
    ["not_eligible", () => sql(`update public.grant_applications set eligibility_decision = 'needs_verification' where id = ${id.app}`),
      () => sql(`update public.grant_applications set eligibility_decision = 'eligible' where id = ${id.app}`)],
    ["grant_closed", () => seed(`update public.grant_opportunities set source_status = 'closed' where id = ${id.grant}`),
      () => seed(`update public.grant_opportunities set source_status = 'posted' where id = ${id.grant}`)],
    ["profile_not_approved", () => sql(`update public.grant_profile_reviews set approved_at = null where profile_id = ${id.profile}`),
      () => sql(`update public.grant_profile_reviews set approved_at = now() where profile_id = ${id.profile}`)],
    ["brief_missing", () => briefSet("status = 'superseded'"), () => undefined],
    ["brief_not_approved", () => briefSet("status = 'ready'"), () => undefined],
    ["brief_stale", () => briefSet("status = 'stale', stale_reason = 'A fact was edited.'"), () => undefined],
    ["recommendation_not_proceed", () => briefSet("recommendation = 'investigate'"), () => undefined],
    ["disclosure_missing", () => {
      sql(`insert into public.grant_settings (agency_id, service_expense_types) values (${fx.agencyId}, '{equipment}')
        on conflict (agency_id) do update set service_expense_types = excluded.service_expense_types`);
      restoreBrief(); // the services change made the brief stale (T47-b): put it back to reach the disclosure
    }, () => sql(`update public.grant_settings set service_expense_types = '{}' where agency_id = ${fx.agencyId}`)],
    // the note: an approved brief whose application moved back to strategy work (T51-b, T51-d M-8)
    ["brief_not_approved", () => sql(`update public.grant_applications set stage = 'strategy_in_progress' where id = ${id.app}`),
      () => sql(`update public.grant_applications set stage = 'strategy_approval' where id = ${id.app}`)],
  ];
  const seen = new Set<PacketBlock>();
  for (const [block, cause, undo] of cases) {
    cause();
    try {
      expect(await phase3Source.take(liveStaff.client, id.app!), block).toEqual({ ok: false, code: "GR100", blocked: block, step: await guideStep() });
      seen.add(block);
    } finally {
      undo();
      restoreBrief();
    }
  }
  expect(seen.size).toBe(9);
  // the note: research with neither criteria nor a note that none are published is profile_not_approved, at the research step (T51-d M-9)
  sql(`update public.grant_profile_items set part = 'mission' where id = ${id.item0}`);
  try {
    const t = await phase3Source.take(liveStaff.client, id.app!);
    expect(t).toMatchObject({ ok: false, code: "GR100", blocked: "profile_not_approved", step: { key: "research", state: "current" } });
    expect(t).toEqual({ ok: false, code: "GR100", ...(await getWriterPacket(liveStaff.client, id.app!)) });
  } finally {
    sql(`update public.grant_profile_items set part = 'criterion' where id = ${id.item0}`);
    restoreBrief();
  }
  expect((await phase3Source.take(liveStaff.client, id.app!)).ok).toBe(true); // every state put back
}, 180_000);

it("refsOf covers every id the packet holds, and the take's SQL check finds every ref text equal to its row (Phase 3's builder)", async () => {
  const input = await taken();
  const p = input.packet;
  const items = [...p.requirements.submission, ...p.requirements.instructions, ...p.requirements.budgetRules,
    ...(p.rubric.published ? p.rubric.criteria : [p.rubric.note]), ...Object.values(p.funder).flat(), ...p.awards.patterns];
  const claims = Object.values(p.strategy.sections).flat();
  const cites = [p.aiUse.citation, ...p.requirements.rules.map((r) => r.citation), ...items.map((i) => i.citation), ...claims.flatMap((c) => c.citations)];
  const ids = new Set([
    ...p.client.facts.map((f) => `fact:${f.id}`), ...p.eligibility.findings.map((f) => `finding:${f.id}`), ...p.requirements.rules.map((r) => `requirement:${r.id}`),
    ...items.map((i) => `item:${i.id}`), ...claims.map((c) => `claim:${c.id}`), ...p.awards.comparables.map((a) => `award:${a.id}`),
    ...p.guidance.examples.flatMap((e) => (e.sectionId === null ? [] : [`section:${e.sectionId}`])), ...p.guidance.sections.map((s) => `section:${s.id}`),
    ...cites.flatMap((c) => (c ? [`section:${c.sectionId}`] : [])), ...[...p.client.documents, ...p.client.ownPastApplications].map((d) => `document:${d.id}`),
  ]);
  const refs = refsOf(input);
  expect(new Set(refs.map((r) => r.key))).toEqual(ids);
  expect(ids.size).toBeGreaterThan(25);
  for (const f of p.client.claimsWithoutEvidence) expect(ids.has(`fact:${f.id}`)).toBe(false); // never a ref (G2)
  // a requirement's citation is its statement's: its text, then the statement's quote
  const registration = p.requirements.rules.find((r) => r.kind === "registration")!;
  expect(registration.citation).toMatchObject({ quote: S.registration });
  expect(refs.find((r) => r.key === `requirement:${registration.id}`)!.text).toBe(`Active in SAM.gov\n${S.registration}`);
  // the claim citing the program is its own ref, its text the claim and its two quotes in their order
  const claim = claims.find((c) => c.id === id.criteriaClaim)!;
  expect(claim.citations.map((c) => c.quote)).toEqual([S.criterion, S.pages]);
  expect(refs.find((r) => r.key === `claim:${claim.id}`)!.text).toBe([S.criterion, S.criterion, S.pages].join("\n"));
  // the SQL walk equals refsOf on the parsed input re-serialized, and the take's check hashes each row's text to the same value
  const json = JSON.stringify(input);
  expect(json.includes("$in$")).toBe(false);
  expect(superuserQuery(`select r.ref_key as key, r.text_hash as "textHash" from private.grant_writer_refs_of($in$${json}$in$::jsonb) r`))
    .toEqual(refs.map((r) => ({ key: r.key, textHash: r.textHash })));
  // refused, it names the hint and the refs it refused (detail)
  expect(() => sql(`do $$ declare v_hint text; v_detail text; begin perform private.grant_writer_input_check(${id.app}, $in$${json}$in$::jsonb);
    exception when others then get stacked diagnostics v_hint = pg_exception_hint, v_detail = pg_exception_detail;
    raise exception 'refused: % % %', sqlstate, v_hint, v_detail; end $$`)).not.toThrow();
});

// sync S4 (Phase 3's FR-7 rounds 8 and 9): a who-may-apply list read from the notice is one `other` rule judged by hand
it("a list read from the notice arrives as one rule judged by hand: the list's words, its first statement's citation, its finding met by the judgement", async () => {
  const input = await taken();
  const p = input.packet;
  const words = S.list; // from its lead-in
  expect(p.requirements.rules.map((r) => r.kind).sort()).toEqual(["applicant_type", "other", "registration"]); // applicant_type: grants.gov's own codes
  expect(p.requirements.rules.find((r) => r.id === id.list)).toMatchObject({ kind: "other", rule: {}, text: words, severity: "hard", citation: { quote: LIST[0] } });
  expect(p.eligibility.findings.find((f) => f.requirementId === id.list)).toMatchObject({ kind: "other", outcome: "met", factId: id.judgement });
  expect(p.client.facts.find((f) => f.id === id.judgement)).toMatchObject({ claim_type: "verified_fact", fieldKey: null, claim: "The customer is a small business of the region." });
  expect(refsOf(input).find((r) => r.key === `requirement:${id.list}`)!.text).toBe([words, LIST[0]].join("\n"));
});

// Task 27 (found by the live journey): a live application has no stored research before Start writing (the take stores it then, Task 26c),
// so the writing guide reads Phase 3's block for the research that waits: Start writing while nothing blocks it, Phase 3's words when it does
it("the writing guide offers Start writing on a live application before its research is taken, and not while Phase 3 blocks it", async () => {
  expect(sql1<{ n: number }>(`select count(*)::int as n from public.grant_writer_inputs where application_id = ${id.app}`).n).toBe(0);
  const base = `/clients/${clientId}/grants/applications/${id.app}`;
  const now = async () => {
    const found = (await loadWriting(liveStaff.client as never, clientId, id.app!))!;
    expect(found.input).toBeNull();
    const { snapshot } = await loadWriterSnapshot(liveStaff.client as never, found, base, "UTC");
    return writerGuide(snapshot).find((s) => s.state === "current");
  };
  expect(await now()).toMatchObject({ n: 12, action: { label: "Start writing", href: `${base}/writing#start` }, blockedBy: null });
  // Polish 1 (M2, M3): each block shows Phase 3's words and Phase 3's step; the flags half (an agency service the grant may cover, no reviewed
  // disclosure) is among them
  const states: [PacketBlock, () => void, () => void][] = [
    ["brief_not_approved", () => briefSet("status = 'ready'"), () => undefined],
    ["brief_stale", () => briefSet("status = 'stale', stale_reason = 'A fact was edited.'"), () => undefined],
    ["grant_closed", () => seed(`update public.grant_opportunities set source_status = 'closed' where id = ${id.grant}`),
      () => seed(`update public.grant_opportunities set source_status = 'posted' where id = ${id.grant}`)],
    ["disclosure_missing", () => {
      sql(`insert into public.grant_settings (agency_id, service_expense_types) values (${fx.agencyId}, '{equipment}')
        on conflict (agency_id) do update set service_expense_types = excluded.service_expense_types`);
      restoreBrief();
    }, () => sql(`update public.grant_settings set service_expense_types = '{}' where agency_id = ${fx.agencyId}`)],
  ];
  for (const [block, cause, undo] of states) {
    cause();
    try {
      const phase3 = await getWriterPacket(liveStaff.client, id.app!);
      expect(phase3, block).toMatchObject({ blocked: block });
      expect(await now(), block).toMatchObject({ n: 12, action: (phase3 as WriterBlocked).step.action, blockedBy: PACKET_BLOCK_WORDS[block] });
    } finally {
      undo();
      restoreBrief();
    }
  }
});

it("public.grant_writer_input_current (the service role) equals inputCurrent (the member) on every state the brief names", async () => {
  let row = store(await taken());
  const states: [string, () => Promise<void> | void, () => Promise<void> | void][] = [
    ["a fact edit", async () => {
      id.edited = ok(await liveStaff.client.rpc("grant_fact_edit", { p_fact_id: id.state!, p_claim: "Located in Oklahoma", p_value: "OK" as never, p_note: "The new filing",
        p_confirm: true }), "edit a fact") as unknown as number;
    }, async () => {
      ok(await liveStaff.client.rpc("grant_fact_edit", { p_fact_id: id.edited!, p_claim: "Located in Texas", p_value: "TX" as never, p_note: "The old filing was right",
        p_confirm: true }), "edit it back");
      await runAssessment(admin, id.app!); // a confirmed fact change clears the assessment shown (20261124100123)
      restoreBrief();
    }],
    ["a new content_hash", () => seed(`update public.grant_opportunities set content_hash = 'h-new-${RUN}' where id = ${id.grant}`), () => {
      seed(`update public.grant_opportunities set content_hash = ${lit(contentHash)} where id = ${id.grant}`);
      restoreBrief();
    }],
    ["a new research version", () => seed(`insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
      select opportunity_id, 2, 'ready', repeat('e', 64), source_version_ids, 'live' from public.grant_funder_profiles where id = ${id.profile}`), () => {
      seed(`delete from public.grant_funder_profiles where opportunity_id = ${id.grant} and version = 2`);
      restoreBrief();
    }],
    ["a new disclosure rule", () => seed(`insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, quote, source_url, disclosure_text, item_id, approved_at)
      select opportunity_id, owner_agency_id, 'disclosure_encouraged', section_id, quote, source_url, 'Name each AI tool in the budget justification as well.', item_id, now()
      from public.grant_ai_use_rules where opportunity_id = ${id.grant}`), () => {
      seed(`delete from public.grant_ai_use_rules where opportunity_id = ${id.grant} and rule = 'disclosure_encouraged'`);
      restoreBrief();
    }],
    ["a guidance section superseded", () => sql(`update public.grant_knowledge_items set superseded_by = ${id.nofo} where id = ${id.guide}`), () => {
      sql(`update public.grant_knowledge_items set superseded_by = null where id = ${id.guide}`);
      restoreBrief();
    }],
    // fix round 1, ruling T26b-a: Phase 3's blocks the versions do not show
    ["the grant closed", () => seed(`update public.grant_opportunities set source_status = 'closed' where id = ${id.grant}`), () => {
      seed(`update public.grant_opportunities set source_status = 'posted' where id = ${id.grant}`);
      restoreBrief();
    }],
    ["the brief out of force", () => sql(`update public.grant_applications set stage = 'strategy_in_progress' where id = ${id.app}`),
      () => sql(`update public.grant_applications set stage = 'strategy_approval' where id = ${id.app}`)],
    ["the recommendation not Proceed", () => briefSet("recommendation = 'investigate'"), restoreBrief],
    ["the disclosure missing", () => {
      sql(`insert into public.grant_settings (agency_id, service_expense_types) values (${fx.agencyId}, '{equipment}')
        on conflict (agency_id) do update set service_expense_types = excluded.service_expense_types`);
      restoreBrief(); // the services change made the brief stale (T47-b): put it back to reach the disclosure
    }, () => {
      sql(`update public.grant_settings set service_expense_types = '{}' where agency_id = ${fx.agencyId}`);
      restoreBrief();
    }],
    ["test data", () => briefSet("test_data = true"), () => briefSet("test_data = false")],
    // fix round 1, I1: the guide's licence now allows five words of it, so the words the input may quote from it are no longer its licence's
    ["a guidance licence narrowed", () => sql(`update public.grant_knowledge_items set max_quote_words = 5 where id = ${id.guide}`), () => {
      sql(`update public.grant_knowledge_items set max_quote_words = null where id = ${id.guide}`);
      restoreBrief();
    }],
    // and the playbook example's licence narrowed to storing only: no quoting or model processing, so none of its words
    ["an example's licence narrowed", () => sql(`update public.grant_knowledge_items set licence_status = 'licensed', licence_scope = '{store}'
      where opportunity_id = ${id.grant} and title = 'Narrative playbook'`), () => {
      sql(`update public.grant_knowledge_items set licence_status = 'agency_owned', licence_scope = null where opportunity_id = ${id.grant} and title = 'Narrative playbook'`);
      restoreBrief();
    }],
    // fix round 1, M1: a new fresh rule whose source withholds its wording changes the rules the input lists, not the joined wording
    ["a fresh rule whose wording is withheld", () => seed(`insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, quote, source_url,
        disclosure_text, item_id, approved_at)
      select r.opportunity_id, r.owner_agency_id, 'disclosure_encouraged', r.section_id, r.quote, ${lit(`https://www.grants.gov/${SRC}/store-only`)},
             'Say which tools helped.', i.id, now()
      from public.grant_ai_use_rules r, public.grant_knowledge_items i where r.opportunity_id = ${id.grant} and i.opportunity_id = ${id.grant}
        and i.title = 'Store-only form guide'`), () => {
      seed(`delete from public.grant_ai_use_rules where opportunity_id = ${id.grant} and rule = 'disclosure_encouraged'`);
      restoreBrief();
    }],
    // Task 26c fix round 1 (ruling T26c-a): a newer brief, approved with the same inputs, is the brief the guide reads now; the input names
    // the earlier one (both twins compare the packet's strategy.briefId)
    ["a newer brief approved with the same inputs", () => sql(`do $$ begin
      update public.grant_strategy_briefs set status = 'superseded' where id = ${id.brief};
      insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, profile_id,
        profile_inputs_hash, opportunity_hash, eligibility_check_id, facts_used, awards_used, recommendation_proposed, recommendation_cap, recommendation,
        professional_points, professional_review, approved_by, approved_at)
      select client_id, workspace_id, application_id, opportunity_id, 2, 'approved', inputs_hash, built_at, profile_id, profile_inputs_hash, opportunity_hash,
        eligibility_check_id, facts_used, awards_used, recommendation_proposed, recommendation_cap, recommendation, professional_points, professional_review,
        approved_by, approved_at
      from public.grant_strategy_briefs where id = ${id.brief}; end $$`), () => {
      sql(`delete from public.grant_strategy_briefs where application_id = ${id.app} and version = 2`);
      restoreBrief();
    }],
    // last: a new check cannot be put back, so nothing follows it
    ["a new check", async () => void (await runCheck(admin, id.app!, "manual", null)), () => undefined],
  ];
  expect(await currency(row), "the start state").toEqual({ sql: true, ts: true });
  // sync S3b: a second rule whose source changed is no fresh rule, so its wording stays out of the join and the input stays current both
  // ways; the brief keeps the rule its build read (Phase 3's FR-h), so the change leaves it in force
  seed(`insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, quote, source_url, disclosure_text, item_id, approved_at)
    select opportunity_id, owner_agency_id, 'disclosure_encouraged', section_id, quote, source_url, 'Name each AI tool in the budget justification as well.', item_id, now()
    from public.grant_ai_use_rules where opportunity_id = ${id.grant}`);
  try {
    seed(`update public.grant_ai_use_rules set source_changed_at = now(), source_changed_reason = 'source_changed'
      where opportunity_id = ${id.grant} and rule = 'disclosure_encouraged'`);
    expect(await currency(row), "a stale rule").toEqual({ sql: true, ts: true });
    // sync S3c: the same change, for a brief that kept no rule (one saved before 20261124100206): Phase 3's trigger stales it, so the input
    // is not current both ways
    seed(`update public.grant_ai_use_rules set source_changed_at = null, source_changed_reason = null
      where opportunity_id = ${id.grant} and rule = 'disclosure_encouraged'`);
    briefSet("ai_rule = null");
    seed(`update public.grant_ai_use_rules set source_changed_at = now(), source_changed_reason = 'source_changed'
      where opportunity_id = ${id.grant} and rule = 'disclosure_encouraged'`);
    expect(await currency(row), "a stale rule, for a brief that kept none").toEqual({ sql: false, ts: false });
  } finally {
    seed(`delete from public.grant_ai_use_rules where opportunity_id = ${id.grant} and rule = 'disclosure_encouraged'`);
    briefSet(`ai_rule = (select jsonb_build_object('id', s.rule_id, 'rule', s.rule) from public.grant_ai_drafting_scope(${id.app}) s)`);
    restoreBrief();
  }
  for (const [what, change, undo] of states) {
    await change();
    try {
      expect(await currency(row), what).toEqual({ sql: false, ts: false });
    } finally {
      await undo();
    }
    if (what !== "a new check") expect(await currency(row), `${what}, put back`).toEqual({ sql: true, ts: true });
  }
  // the fact edited above made the list's judgement stale (sync S4), so the new check waits for it: judged again, the research after that
  // check, taken again, is current both ways
  expect(await phase3Source.take(liveStaff.client, id.app!)).toMatchObject({ ok: false, code: "GR100", blocked: "not_eligible" });
  await judgeList();
  expect(await runCheck(admin, id.app!, "fact_change", null)).toMatchObject({ decision: "eligible" });
  await runAssessment(admin, id.app!);
  restoreBrief();
  row = store(await taken());
  expect(await currency(row), "taken again after the new check").toEqual({ sql: true, ts: true });
}, 180_000);

it("every disclosure rule's wording reaches the input word for word, a wording over 1,000 characters and two rules joined included", async () => {
  const long = Array.from({ length: 16 }, (_, i) => `Say which software tools helped prepare part ${String.fromCharCode(65 + i)} of the application, and how.`).join(" ");
  const second = Array.from({ length: 16 }, (_, i) => `Name every tool used in section ${String.fromCharCode(65 + i)} of the budget justification as well.`).join(" ");
  expect(long.length).toBeGreaterThan(1_000);
  const first = sql1<{ id: number }>(`select id from public.grant_ai_use_rules where opportunity_id = ${id.grant}`).id;
  sql(`update public.grant_ai_use_rules set disclosure_text = ${lit(long)}, rule = 'disclosure_encouraged' where id = ${first}`);
  restoreBrief();
  try {
    let input = await taken();
    expect(input.packet.aiUse.disclosures.map((d) => d.text)).toEqual([long]);
    expect(input.packet.aiUse.disclosureText).toBe(long);
    seed(`insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, quote, source_url, disclosure_text, item_id, approved_at)
      select opportunity_id, owner_agency_id, 'disclosure_required', section_id, quote, source_url, ${lit(second)}, item_id, now() from public.grant_ai_use_rules where id = ${first}`);
    restoreBrief();
    input = await taken();
    const rules = superuserQuery(`select id, disclosure_text from public.grant_ai_use_rules where opportunity_id = ${id.grant} order by id`) as { id: number; disclosure_text: string }[];
    expect(input.packet.aiUse.disclosures.map((d) => [d.ruleId, d.text])).toEqual(rules.map((r) => [r.id, r.disclosure_text]));
    expect(input.packet.aiUse.disclosureText).toBe(`${long}\n\n${second}`);
    expect(input.packet.aiUse.disclosureText!.length).toBeGreaterThan(2_000);
    expect(input.packet.aiUse).toEqual((await packet()).aiUse);
    // the stored input, its wording as Phase 3 sent it, is current both ways
    expect(await currency(store(input))).toEqual({ sql: true, ts: true });
  } finally {
    seed(`delete from public.grant_ai_use_rules where opportunity_id = ${id.grant} and id <> ${first}`);
    sql(`update public.grant_ai_use_rules set disclosure_text = ${lit(DISCLOSURE)}, rule = 'disclosure_required' where id = ${first}`);
    restoreBrief();
  }
  store(await taken());
}, 180_000);

it("the SQL twin of quotedUnder cuts as Phase 3's does, on JavaScript's whitespace", () => {
  const licence = { licence_status: "licensed", licence_scope: ["store", "quote", "model_processing"], licence_expires_on: null, revoked_at: null };
  const cases: [string, number | null][] = [[" One  two\u00a0three\u2003four ", 2], ["One two three", 3], ["One two", null], ["Tab\tand\nline\u2028end here", 4], ["x", 0],
    ["", 2], [" \t\u3000 ", 2], ["", 0]]; // fix round 1 (M6): no word at all
  for (const [t, max] of cases) {
    const want = quotedUnder(t, { ...licence, max_quote_words: max }, "2026-11-23");
    const { got } = sql1<{ got: string | null }>(`select private.grant_writer_cut_words(${lit(t)}, ${max === null ? "null" : max}) as got`);
    expect(got, JSON.stringify(t)).toBe(want);
  }
});

it("a test-data grant's packet never arrives (Phase 3's test_data block)", async () => {
  seed(`insert into public.grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
    values ('grants_gov', ${lit(`${SRC}-fixture`)}, 'fixture', 'TEST DATA: a grant', ${lit(`https://example.org/test-data/${SRC}`)}, 'posted', 'h-fixture');
    insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
    select ${clientId}, ${workspaceId}, id, 'strategy_approval', 'eligible' from public.grant_opportunities where source_id = ${lit(`${SRC}-fixture`)}`);
  const app = sql1<{ id: number }>(`select a.id from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id
    where o.source_id = ${lit(`${SRC}-fixture`)}`).id;
  expect(await phase3Source.take(liveStaff.client, app)).toMatchObject({ ok: false, code: "GR100", blocked: "test_data" });
});

// fix round 1 (M4): the Writing page reads the stored packet's versions, AI rule and guidance only, and its currency holds on them; Task 26c
// fix round 1 (T26c-a): and the brief it names
it("loadWriting reads four fields of the stored packet, and inputCurrent answers on them as on the whole packet", async () => {
  const row = store(await taken());
  const found = await loadWriting(liveStaff.client as never, clientId, id.app!);
  const packetOf = (found!.input as unknown as { packet: { packet: Record<string, unknown> } }).packet;
  expect(Object.keys(packetOf)).toEqual(["packet"]);
  expect(Object.keys(packetOf.packet).sort()).toEqual(["aiUse", "guidance", "strategy", "versions"]);
  expect(packetOf.packet).toEqual({ versions: (row.packet as { packet: WriterPacket }).packet.versions, aiUse: (row.packet as { packet: WriterPacket }).packet.aiUse,
    guidance: (row.packet as { packet: WriterPacket }).packet.guidance, strategy: { briefId: (row.packet as { packet: WriterPacket }).packet.strategy.briefId } });
  expect(await inputCurrent(liveStaff.client, found!.input as never)).toBe(true);
});

// ruling T26b-a: the SQL's stages in which an approved brief is in force are Phase 3's BRIEF_IN_FORCE (src/lib/grants/guide/steps.ts)
it("private.grant_writer_brief_in_force lists Phase 3's BRIEF_IN_FORCE", () => {
  const source = readFileSync("src/lib/grants/guide/steps.ts", "utf8");
  const listed = /const BRIEF_IN_FORCE = \[([^\]]*)\]/.exec(source)?.[1];
  expect(listed).toBeDefined();
  const phase3 = [...listed!.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  expect(phase3.length).toBeGreaterThan(0);
  expect(sql1<{ stages: string[] }>("select private.grant_writer_brief_in_force() as stages").stages).toEqual(phase3);
});

// ---------------------------------------------------------------- Task 26c: the live journey through the actions (rulings T26a-c, S3-d)

it("a forged packet (one fact text changed) is refused by the service-role take, and nothing is stored (contract §10.2, S-M1)", async () => {
  const input = await taken();
  const fact = input.packet.client.facts[0]!;
  const forged = { ...input, packet: { ...input.packet, client: { ...input.packet.client, facts: [{ ...fact, claim: `${fact.claim} and Invented Holdings` },
    ...input.packet.client.facts.slice(1)] } } };
  const before = sql1<{ n: number }>(`select count(*)::int as n from public.grant_writer_inputs where application_id = ${id.app}`).n;
  const { error } = await admin.rpc("grant_writer_input_take", { p_client_id: clientId, p_application_id: id.app!, p_input: forged as unknown as Json, p_actor: liveStaff.id });
  expect(error).toMatchObject({ code: "GR100", hint: "refs", details: `fact:${fact.id}` });
  expect(sql1<{ n: number }>(`select count(*)::int as n from public.grant_writer_inputs where application_id = ${id.app}`).n).toBe(before);
  // a member's own call is refused: only the service role executes the take (T26a-c)
  expect((await liveStaff.client.rpc("grant_writer_input_take", { p_client_id: clientId, p_application_id: id.app!, p_input: input as unknown as Json,
    p_actor: liveStaff.id })).error).toMatchObject({ code: "42501" });
});

// Task 26c fix round 1 (review M3): the take locks the application first, so two at once run one after the other
it("two takes at once run one after the other: each audit row names the input it replaced", async () => {
  const input = await taken();
  const first = store(input).id;
  const take = () => admin.rpc("grant_writer_input_take", { p_client_id: clientId, p_application_id: id.app!, p_input: input as unknown as Json, p_actor: liveStaff.id });
  const results = await Promise.all([take(), take()]);
  expect(results.map((r) => r.error)).toEqual([null, null]);
  const taken2 = results.map((r) => r.data as number).sort((a, b) => a - b);
  const audit = superuserQuery(`select (before ->> 'input_id')::int as replaced, (after ->> 'input_id')::int as took from public.audit_log
    where action = 'grant_writing.input_take' and object_id = '${id.app}' and (after ->> 'input_id')::bigint in (${taken2.join(", ")}) order by id`);
  expect(audit).toEqual([{ replaced: first, took: taken2[0] }, { replaced: taken2[0], took: taken2[1] }]);
});

it("startWriting takes the research and starts the writing; a fact edit makes it stale, the model save refuses GR101, and takeNewResearch takes it again", async () => {
  const inputRow = (where: string) => sql1<InputRow & { taken_by: string | null }>(`select id, application_id, origin, superseded_at, packet, taken_by
    from public.grant_writer_inputs where application_id = ${id.app} and ${where}`);
  // Task 26c fix round 1 (ruling T26c-a): the application's stored research is no longer current (it froze another grant record's hash)
  const fresh = await taken();
  const stale = store({ ...fresh, packet: { ...fresh.packet, versions: { ...fresh.packet.versions, opportunityHash: `h-stale-${RUN}` } } });
  expect(await inputCurrent(liveStaff.client, stale)).toBe(false);
  // Start writing, as staff on the workspace: Phase 3's research taken through the service-role take, the member its actor, then the proposal
  const started = await as(() => startWriting(clientId, id.app!));
  expect(started).toMatchObject({ ok: true });
  const proposal = sql1<{ id: number; input_id: number; data_origin: string }>(`select id, input_id, data_origin from public.grant_proposals where application_id = ${id.app}`);
  expect((started as { data: { proposal_id: number } }).data.proposal_id).toBe(proposal.id);
  const first = inputRow("superseded_at is null");
  expect(first).toMatchObject({ id: proposal.input_id, origin: "phase3", taken_by: liveStaff.id });
  expect(first.id).not.toBe(stale.id); // fresh research, taken now
  expect(proposal.data_origin).toBe("live");
  expect(sql1<{ n: number }>(`select count(*)::int as n from public.audit_log where action = 'grant_writing.input_take' and object_id = '${id.app}'
    and actor_user_id = '${liveStaff.id}' and (after ->> 'input_id')::bigint = ${first.id} and (before ->> 'input_id')::bigint = ${stale.id}`).n).toBe(1);
  expect(await inputCurrent(liveStaff.client, first)).toBe(true);
  expect(await as(() => buildPlan(clientId, id.app!))).toMatchObject({ ok: true });
  const section = sql1<{ id: number }>(`select id from public.grant_proposal_sections where proposal_id = ${proposal.id} order by position limit 1`).id;

  // a fact the research used is edited: the research is no longer current, and the model's save of a section refuses GR101
  ok(await liveStaff.client.rpc("grant_fact_edit", { p_fact_id: id.entity!, p_claim: "An LLC registered in Texas", p_value: "llc" as never, p_note: "The new filing",
    p_confirm: true }), "edit a fact");
  expect(await inputCurrent(liveStaff.client, first)).toBe(false);
  const save = await admin.rpc("grant_section_version_save_model", {
    p_section_id: section, p_body: { paragraphs: [{ sentences: [{ id: 1, text: "This section sets out the work.", kind: "framing", cites: [] }] }] } as Json,
    p_action: "draft", p_run_id: -1, p_parent_version_id: null as unknown as number, p_trace_flags: [] as Json, p_dropped: 0,
  });
  expect(save.error).toMatchObject({ code: "GR101", hint: "versions" });

  // the re-check the edit queued runs (as the worker would), the list's rule is judged again, the brief approved again (a person reads the
  // edit), Take the new research: the stored research is not current (another check), so a new input is taken and the writing moved onto it
  // (delta review M2)
  expect(await runCheck(admin, id.app!, "fact_change", null)).toMatchObject({ decision: "needs_verification" }); // the list's judgement (sync S4)
  await judgeList();
  expect(await runCheck(admin, id.app!, "fact_change", null)).toMatchObject({ decision: "eligible" });
  restoreBrief();
  await runAssessment(admin, id.app!);
  expect(await inputCurrent(liveStaff.client, first)).toBe(false);
  const moved = await as(() => takeNewResearch(clientId, id.app!));
  expect(moved).toMatchObject({ ok: true, data: { rebased: 0, refused: [] } });
  const next = inputRow("superseded_at is null");
  expect(next.id).not.toBe(first.id);
  expect(next).toMatchObject({ origin: "phase3", taken_by: liveStaff.id });
  expect((moved as { data: { input_id: number } }).data.input_id).toBe(next.id);
  expect(sql1<{ input_id: number }>(`select input_id from public.grant_proposals where id = ${proposal.id}`).input_id).toBe(next.id);
  expect(JSON.stringify(next.packet)).toContain("An LLC registered in Texas");
  expect(await inputCurrent(liveStaff.client, next)).toBe(true);
}, 180_000);

// Delta review M2: Take the new research takes Phase 3's research only when the stored research is not current, as researchDue does (the
// journey above takes it while it is stale); on current research it goes straight to the move, so nothing is superseded or rebased
it("takeNewResearch on current research stores no new input and rebases no section: the review round and the sign-off stay", async () => {
  const proposal = sql1<{ id: number; input_id: number }>(`select id, input_id from public.grant_proposals where application_id = ${id.app}`);
  const section = sql1<{ id: number }>(`select id from public.grant_proposal_sections where proposal_id = ${proposal.id} order by position limit 1`).id;
  // the plan confirmed (as the database owner), the section written by hand on the current research, a finished round over that text and a
  // sign-off of it (as the database owner)
  sql(`update public.grant_proposals set plan_confirmed_at = now(), plan_confirmed_by = '${liveStaff.id}'::uuid, plan_hash = repeat('d', 64) where id = ${proposal.id}`);
  expect(await as(() => saveSection(clientId, section, { paragraphs: [{ sentences: [{ id: 1, text: "This section sets out the work.", kind: "framing", cites: [] }] }] },
    null))).toMatchObject({ ok: true });
  sql(`insert into public.grant_reviews (client_id, workspace_id, proposal_id, round_no, input_id, version_ids, versions_hash, scope, status, open_critical_major, done_at)
    select p.client_id, p.workspace_id, p.id, 1, p.input_id, private.grant_proposal_versions(p.id), private.grant_versions_hash(private.grant_proposal_versions(p.id)),
           'full_drafting', 'done', 0, now()
    from public.grant_proposals p where p.id = ${proposal.id}`);
  sql(`insert into public.grant_writer_signoffs (client_id, workspace_id, proposal_id, kind, person_name, person_role, covers, versions_hash, budget_id,
                                                 budget_confirmed_at, note, recorded_by)
    select p.client_id, p.workspace_id, p.id, 'hand_checks_done', 'Sam Staff', 'Staff', '["checked"]', b.versions_hash, b.budget_id, b.budget_confirmed_at,
           'Checked each item by hand.', '${liveStaff.id}'::uuid
    from public.grant_proposals p, private.grant_writer_binding(p.id) b where p.id = ${proposal.id}`);
  const state = () => sql1<{ inputs: number; input_id: number; version: number; round_current: boolean; signoffs: number }>(`select
    (select count(*)::int from public.grant_writer_inputs where application_id = ${id.app}) as inputs,
    (select input_id from public.grant_proposals where id = ${proposal.id}) as input_id,
    (select current_version_id from public.grant_proposal_sections where id = ${section}) as version,
    (select r.version_ids = private.grant_proposal_versions(r.proposal_id) from public.grant_reviews r where r.proposal_id = ${proposal.id}) as round_current,
    (select count(*)::int from private.grant_writer_signoffs_counting(${proposal.id})) as signoffs`);
  const before = state();
  expect(before).toMatchObject({ input_id: proposal.input_id, round_current: true, signoffs: 1 });

  expect(await as(() => takeNewResearch(clientId, id.app!))).toEqual({ ok: true, data: { input_id: proposal.input_id, rebased: 0, refused: [] } });
  expect(state()).toEqual(before);
}, 120_000);
