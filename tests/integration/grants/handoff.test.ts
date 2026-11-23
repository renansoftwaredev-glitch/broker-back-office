// Phase 3 Task 51 (spec §17.1 I19, §18; task-51-brief.md, task-51-carries.md): the Phase 4 packet from live rows. The rows are committed as
// the superuser in beforeAll (a PostgREST client cannot see another session's open transaction) and deleted in afterAll: a live grant read in
// full, the agency's approved complete review of its content_hash, an approved hard registration rule beside the record's applicant rule,
// confirmed facts, then runCheck to reach Eligible; the approved research, award records, the AI-use rule, knowledge for guidance, the
// workspace's documents with their permissions, the assessment and an approved Proceed brief. Each block is caused, checked and put back.
// The staff member reads everything through their own session; the Claude and official-documents mocks count every request.
import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import type { Database, Json } from "@/lib/database.types";
import { runAssessment } from "@/lib/grants/assess/run";
import { patternNumbers, patternsOf } from "@/lib/grants/awards/patterns";
import { runCheck } from "@/lib/grants/check-service";
import { loadGuideSnapshot } from "@/lib/grants/data";
import { nextStep } from "@/lib/grants/guide/steps";
import { getSection, getWriterPacket, packetIsCurrent, readDocumentPages } from "@/lib/grants/handoff/packet";
import type { PacketBlock, WriterBlocked, WriterPacket } from "@/lib/grants/handoff/types";
import { BRIEF_SECTIONS } from "@/lib/grants/research/claims";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "../db";
import { type AnthropicMock, startAnthropicMock } from "../mocks/anthropic";
import { type OfficialDocsMock, startOfficialDocsMock } from "../mocks/official-docs";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // this run's own KEK unless the environment has one
const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

const admin = localAdmin();
const RUN = Date.now().toString(36); // no long digit run: a text holding one would be refused as an ID number
const SRC = `t51-${RUN}`;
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
const AWARD_NOTE = "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied.";
const DISCLOSURE = "Applicants must say in the project narrative which AI tools helped prepare the application.";
const DISCLOSURE_TWO = "Name each AI tool in the budget justification as well.";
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
};
const ANALYSIS = "The narrative should lead with the jobs the equipment creates, since jobs are a stated priority.";

let claude: AnthropicMock;
let docs: OfficialDocsMock;
let fx: Fixture;
let clientId = 0;
let workspaceId = 0;
let companyId = 0;
let contactId = 0;
let staff: Member;
let owner: Member;
let reader: SupabaseClient<Database>; // the staff member's session, with every request path recorded
const paths: string[] = [];
const uploads: string[] = [];
const id: Record<string, number> = {};

const factAdd = async (key: string, claim: string, value: unknown) =>
  ok(await staff.client.rpc("grant_fact_add", {
    p_workspace_id: workspaceId, p_field_key: key, p_claim: claim, p_value: value as never, p_source: "staff_entry", p_confirm: true, p_note: "Seen on the filing",
  }), "add a fact");
const packet = async () => {
  const p = await getWriterPacket(reader, id.app!);
  if ("blocked" in p) throw new Error(`blocked: ${p.blocked}`);
  return p;
};
const flagsOf = async () => ok(await staff.client.rpc("grant_packet_flags", { p_application_id: id.app! }), "read the flags") as { may_cover_services: boolean; disclosure_reviewed: boolean };
/** The guide's next step for the application as the packet reads it (the flags through grant_packet_flags). */
async function guideStep() {
  const [s, f] = await Promise.all([loadGuideSnapshot(staff.client, clientId, id.app!), flagsOf()]);
  return nextStep({ ...s, mayCoverServices: f.may_cover_services, disclosureReviewed: f.disclosure_reviewed });
}
const briefSet = (set: string) => sql(`update public.grant_strategy_briefs set ${set} where id = ${id.brief}`);
const restoreBrief = () => briefSet("status = 'approved', stale_reason = null, recommendation = 'proceed', professional_review = 'recorded'");
const seed = (body: string) => sql(`do $$ begin perform set_config('app.grants_seed', 'on', true); ${body}; end $$`);
const scopeRow = async () => ok(await staff.client.rpc("grant_ai_drafting_scope", { p_application_id: id.app! }), "read the AI gate")[0]!;

beforeAll(async () => {
  claude = await startAnthropicMock();
  docs = await startOfficialDocsMock();
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  vi.stubEnv("GRANT_DOCS_BASE_URL", docs.url);
  // jobs another file left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");

  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant handoff ${RUN}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  companyId = ok(await admin.from("companies").insert({ client_id: clientId, name: `Harbor Mill Co ${RUN}` }).select("id").single(), "make the company").id;
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ines", company_id: companyId }).select("id").single(), "make the contact").id;
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: companyId, p_primary_contact_id: contactId, p_staff: [staff.id] }), "make the workspace");
  const token = (await staff.client.auth.getSession()).data.session!.access_token;
  reader = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: (input, init) => {
        paths.push(new URL(input instanceof Request ? input.url : String(input)).pathname);
        return fetch(input, init);
      },
    },
  });

  // the customer's facts, confirmed by staff
  id.entity = await factAdd("entity_type", "An LLC", "llc");
  id.state = await factAdd("state", "Located in Texas", "TX");
  id.amount = await factAdd("desired_amount", "The customer asks for $40,000.", 4_000_000);
  id.registrations = await factAdd("registrations", "Active in SAM.gov", { sam_gov: { yes: true, expires_on: null } });

  // the live grant, read in full just now
  id.grant = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: SRC, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: `Rural Equipment Grant ${RUN}`,
      official_url: `https://www.grants.gov/search-results-detail/${SRC}`, instruments: ["grant"], source_status: "posted", close_date: inDays(90),
      close_time_basis: "unknown", close_date_text: "Applications are due on the closing date.", applicant_codes: ["22", "23"],
      eligibility_text: "For-profit businesses may apply.", detail: true,
    } as Json,
  }), "write the grant")[0]!.id;
  const record = ok(await admin.from("grant_opportunities").select("official_url, content_hash, eligibility_text").eq("id", id.grant!).single(), "read the grant");
  // an approved hard registration rule for this version, beside the record's own applicant rule
  seed(`insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, origin, review_state, approved_hash, severity)
    values (${id.grant}, ${fx.agencyId}, 'registration', '{"name": "sam_gov"}', 'Active in SAM.gov', ${lit(record.official_url)}, 'Section C', 'staff', 'approved', ${lit(record.content_hash)}, 'hard')`);
  sql(`update public.grant_requirements set review_state = 'approved', severity = 'hard' where opportunity_id = ${id.grant} and kind = 'applicant_type'`);
  // the agency's complete review of the grant's version, approved
  const { reviewSentences } = await import("@/lib/grants/sentences");
  const sentences = reviewSentences(record.eligibility_text);
  const reviewId = ok(await owner.client.rpc("grant_requirement_review_save", {
    p: { agency_id: fx.agencyId, opportunity_id: id.grant, content_hash: record.content_hash, sources_read: [{ url: record.official_url, retrieved_on: inDays(0) }],
         missing_sources: [], sentences, no_requirement: sentences.map((quote) => ({ quote })) } as Json,
  }), "save the review");
  expect((await owner.client.rpc("grant_requirement_review_approve", { p_id: reviewId })).error).toBeNull();

  // the research, the award records, the AI rule and the knowledge (superuser, as grants_p3_briefs.test.sql writes them)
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
               (12, 'ai_use_rule', ${lit(S.ai)}, null)) x (pos, part, t, v);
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
  -- guidance: reviewer guidance with its text; a playbook with its text; a link_only sample application (never fetched); a superseded
  -- guidance item and one whose licence has ended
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
  id.profile = items[0]!.profile_id;
  // the pattern over the linked award records, as the research build stores it (code's own historical_pattern items)
  const [pattern] = patternsOf(await patternNumbers(admin, id.grant));
  seed(`insert into public.grant_profile_items (profile_id, position, origin, part, claim_type, text, value, award_ids, n)
    values (${id.profile}, 14, 'code', 'historical_award', 'historical_pattern', ${lit(pattern!.text)}, ${lit(JSON.stringify(pattern!.value))}::jsonb,
            '{${pattern!.award_ids.join(",")}}', ${pattern!.value.n})`);
  id.pattern = ok(await admin.from("grant_profile_items").select("id").eq("profile_id", id.profile).eq("position", 14).single(), "read the pattern").id;

  // the workspace's documents: a business plan uploaded sealed (its pages are read below), reviewer comments, a past application with the
  // client's permission, one whose permission was revoked, and a filing that was disposed of (its fact has no evidence left)
  // no scanner is connected, so every file is unscanned: this agency reads them (allow); the scan cases below set its rule
  sql(`insert into public.grant_settings (agency_id, unscanned_policy) values (${fx.agencyId}, 'allow')
    on conflict (agency_id) do update set unscanned_policy = excluded.unscanned_policy`);
  session.client = owner.client;
  const { PDFDocument, StandardFonts } = await import("@pdfme/pdf-lib");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const line of ["Harbor Mill plan, page one.", "Harbor Mill plan, page two."]) pdf.addPage([612, 792]).drawText(line, { x: 50, y: 740, size: 11, font });
  const bytes = await pdf.save();
  const begun = await beginVaultUpload({ client_id: clientId, contact_id: contactId, opportunity_id: null, class: "business_document", mime: "application/pdf", size: bytes.length });
  if (!begun.ok) throw new Error(begun.error);
  uploads.push(begun.data.path);
  const sealed = await seal(fromBase64(begun.data.key), bytes, documentContext(begun.data.id, "business_document"));
  const put = await owner.client.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, sealed, { contentType: "application/octet-stream" });
  if (put.error) throw new Error(`upload: ${put.error.message}`);
  const finished = await finishVaultUpload({ id: begun.data.id });
  if (!finished.ok) throw new Error(finished.error);
  id.plan = ok(await owner.client.rpc("grant_document_link", { p_workspace_id: workspaceId, p_vault_document_id: begun.data.id, p_kind: "business_plan" }), "link the plan");
  sql(`do $$
declare
  v_ws bigint := ${workspaceId}; v_client bigint := ${clientId}; v_company bigint := ${companyId}; v_doc bigint; r record;
begin
  for r in select * from (values ('reviewer_feedback', 'comments-1'), ('past_application', 'past-kept-1'), ('past_application', 'past-revoked-1'), ('other', 'filing-1')) x (k, n) loop
    insert into public.vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
    values (v_client, v_company, 'grant_evidence', r.n || '.pdf', 'application/pdf', 10, 'stored', 'staff', v_client || '/' || gen_random_uuid()) returning id into v_doc;
    insert into public.grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, pages, doc_date) values (v_client, v_company, v_ws, v_doc, r.k, 3, date '2025-06-01');
  end loop;
  insert into public.grant_document_consents (client_id, workspace_id, document_id, purpose, scope, signer_name, signer_role, signed_on, applicant_not_reviewer, evidence_document_id, revoked_at)
  select v_client, v_ws, g.id, 'past_application_reuse', 'future_applications', 'Ines Ruiz', 'Owner', date '2026-11-01', true, ${id.plan},
         case when d.file_name = 'past-revoked-1.pdf' then now() end
  from public.grant_documents g join public.vault_documents d on d.id = g.vault_document_id where g.workspace_id = v_ws and g.kind = 'past_application';
  select vault_document_id into v_doc from public.grant_documents where workspace_id = v_ws and kind = 'other';
  insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by, confirmed_at, confirm_note)
  values (v_client, v_ws, 'annual_revenue', 'Revenue of $900,000 in 2025', '{"cents": 90000000, "fiscal_year": 2025}', 'document', v_doc, 'page 1',
          'Our revenue in 2025 was $900,000.', 'confirmed', '${staff.id}'::uuid, now(), 'Seen on the filing');
  perform set_config('app.grant_disposing', 'on', true);
  update public.vault_documents set status = 'disposed', disposed_at = now() where id = v_doc;
  update public.grant_facts set quote = '[document disposed]' where document_id = v_doc;
end $$`);
  const linked = ok(await admin.from("grant_documents").select("id, kind, vault_documents(file_name)").eq("workspace_id", workspaceId), "read the links");
  const named = (n: string) => linked.find((d) => (d.vault_documents as unknown as { file_name: string }).file_name === n)!.id;
  Object.assign(id, { comments: named("comments-1.pdf"), pastKept: named("past-kept-1.pdf"), pastRevoked: named("past-revoked-1.pdf"), filing: named("filing-1.pdf") });
  id.gone = ok(await admin.from("grant_facts").select("id").eq("workspace_id", workspaceId).eq("field_key", "annual_revenue").single(), "read the filing's fact").id;

  // the application, checked: Eligible; then assessed
  seed(`insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage) values (${clientId}, ${workspaceId}, ${id.grant}, 'eligibility_review')`);
  id.app = ok(await admin.from("grant_applications").select("id").eq("opportunity_id", id.grant!).single(), "read the application").id;
  expect(await runCheck(admin, id.app, "manual", null)).toMatchObject({ decision: "eligible" });
  await runAssessment(admin, id.app);
  // the brief below is approved: the application waits at strategy_approval, as grant_brief_submit leaves it (ruling T51-b)
  sql(`update public.grant_applications set stage = 'strategy_approval' where id = ${id.app}`);
  const app = ok(await admin.from("grant_applications").select("latest_check_id").eq("id", id.app).single(), "read the check");
  id.check = app.latest_check_id!;
  const findings = ok(await admin.from("grant_eligibility_findings").select("id, kind, outcome").eq("check_id", id.check).order("id"), "read the findings");
  id.registrationFinding = findings.find((f) => f.kind === "registration" && f.outcome === "met")!.id;
  const awards = ok(await admin.from("grant_awards").select("id").like("source_id", `${SRC}-aw-%`).order("id"), "read the awards");
  id.award = awards[0]!.id;

  // the approved Proceed brief: a claim per kind of reference, an agency's missing item, and one claim removed
  sql(`do $$
declare
  v_brief bigint; v_c1 bigint; v_c2 bigint; v_c3 bigint; v_c4 bigint; v_c5 bigint;
begin
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, profile_id, profile_inputs_hash,
       opportunity_hash, eligibility_check_id, facts_used, awards_used, recommendation_proposed, recommendation_cap, recommendation, professional_points, professional_review,
       approved_by, approved_at)
  values (${clientId}, ${workspaceId}, ${id.app}, ${id.grant}, 1, 'approved', encode(sha256(convert_to(${lit(`brief-${SRC}`)}, 'UTF8')), 'hex'), now(), ${id.profile},
          (select inputs_hash from public.grant_funder_profiles where id = ${id.profile}), (select content_hash from public.grant_opportunities where id = ${id.grant}), ${id.check},
          (select jsonb_agg(jsonb_build_object('id', f.id, 'state', f.state, 'confirmed_at', f.confirmed_at, 'evidence_gone', false)) from public.grant_facts f where f.workspace_id = ${workspaceId}),
          '[{"award_id": ${id.award}, "rule": "same program"}]', 'proceed', 'proceed', 'proceed', '["federal_award"]', 'recorded', '${owner.id}'::uuid, now())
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
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, section_id, quote, char_start, char_end)
  select ${clientId}, ${workspaceId}, v_brief, v_c2, 'section', section_id, quote, char_start, char_end from public.grant_profile_items where id = ${id.item0};
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, ref_claim_id) values (${clientId}, ${workspaceId}, v_brief, v_c3, 'claim', v_c2);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, ref_claim_id) values (${clientId}, ${workspaceId}, v_brief, v_c3, 'claim', v_c5);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, award_id) values (${clientId}, ${workspaceId}, v_brief, v_c3, 'award', ${id.award});
end $$`);
  id.brief = ok(await admin.from("grant_strategy_briefs").select("id").eq("application_id", id.app).single(), "read the brief").id;
  const claims = ok(await admin.from("grant_brief_claims").select("id, removed_at").eq("brief_id", id.brief), "read the claims");
  id.removedClaim = claims.find((c) => c.removed_at !== null)!.id;
}, 180_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await claude?.close();
  await docs?.close();
  if (uploads.length > 0) await admin.storage.from("vault").remove(uploads);
  if (clientId) {
    sql(`delete from public.grant_jobs where client_id = ${clientId}`);
    // linked documents are kept (GR003): the test's own are disposed of first, as the approved disposal does, so the agency goes
    sql(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
      update public.vault_documents set status = 'disposed', disposed_at = now() where client_id = ${clientId} and status <> 'disposed'; end $$`);
  }
  await fx?.cleanup();
  seed(`delete from public.grant_opportunities where source_id = ${lit(SRC)}; delete from public.grant_awards where source_id like ${lit(`${SRC}-aw-%`)}`);
}, 120_000);

it("returns a full packet from the stored rows, every list filled, with no model call and no network call", async () => {
  paths.length = 0;
  const p = await packet();
  const record = ok(await admin.from("grant_opportunities").select("content_hash").eq("id", id.grant!).single(), "read the grant");
  const brief = ok(await admin.from("grant_strategy_briefs").select("inputs_hash, approved_at").eq("id", id.brief!).single(), "read the brief");
  const research = ok(await admin.from("grant_funder_profiles").select("inputs_hash").eq("id", id.profile!).single(), "read the research");
  const engine = ok(await admin.from("grant_eligibility_checks").select("engine_version, checked_at").eq("id", id.check!).single(), "read the check");
  expect(p.application).toEqual({ id: id.app, workspaceId, opportunityId: id.grant });
  expect(p.versions).toMatchObject({ opportunityHash: record.content_hash, profileInputsHash: research.inputs_hash, briefInputsHash: brief.inputs_hash, checkId: id.check,
    engineVersion: engine.engine_version });
  expect(p.versions.assessVersion).toMatch(/\S/);
  expect(p.eligibility).toMatchObject({ decision: "eligible" });
  expect(new Date(p.eligibility.checkedAt).getTime()).toBe(new Date(engine.checked_at).getTime());
  expect(p.eligibility.findings.map((f) => f.id)).toContain(id.registrationFinding);
  expect(p.requirements.rules.map((r) => r.kind).sort()).toEqual(expect.arrayContaining(["applicant_type", "registration"]));
  expect(p.requirements.submission.map((r) => r.id).sort()).toEqual([id.item7, id.item8].sort());
  expect(p.requirements.instructions.map((r) => r.id)).toEqual([id.item9]);
  expect(p.requirements.budgetRules.map((r) => [r.id, r.value])).toEqual([[id.item10, { kind: "cost_share", amount_cents: null, pct: 25 }]]);
  expect(p.rubric).toMatchObject({ published: true, criteria: [{ id: id.item0, claim_type: "official_requirement", value: { points: 30 } }] });
  expect(p.funder.mission.map((i) => i.id)).toEqual([id.item1]);
  expect(p.funder.priorities.map((i) => i.id)).toEqual([id.item2]);
  expect(p.funder.purpose.map((i) => i.id)).toEqual([id.item3]);
  expect(p.funder.restrictions.map((i) => i.id)).toEqual([id.item4]);
  expect(p.funder.outcomes.map((i) => i.id)).toEqual([id.item5]);
  expect(p.funder.reviewerGuidance.map((i) => i.id)).toEqual([id.item6]);
  expect(p.funder.analysis.map((i) => i.text)).toEqual([ANALYSIS]);
  // each published statement cites its section, quote, page, document and licence
  expect(p.funder.mission[0]!.citation).toMatchObject({ quote: S.mission, page: 1, title: "Rural Equipment NOFO", licenceStatus: "public_domain_us_gov" });
  expect(p.awards.comparables).toEqual([expect.objectContaining({ id: id.award, claim_type: "verified_fact", recipientName: "Rural Mill 1", officialUrl: expect.stringMatching(/^https:\/\//) })]);
  expect(p.awards.patterns.map((i) => i.id)).toEqual([id.pattern]);
  expect(p.strategy).toMatchObject({ briefId: id.brief, approvedBy: owner.id, recommendation: "proceed", professionalReview: "recorded" });
  expect(Object.keys(p.strategy.sections).sort()).toEqual([...BRIEF_SECTIONS].sort());
  expect(p.strategy.sections.eligibility[0]).toMatchObject({ claim_type: "verified_fact", refs: expect.arrayContaining([{ kind: "finding", id: id.registrationFinding }, { kind: "fact", id: id.registrations }]) });
  expect(p.strategy.sections.criteria[0]!.citations).toEqual([expect.objectContaining({ quote: S.criterion, title: "Rural Equipment NOFO" })]);
  expect(p.client.facts.map((f) => f.id).sort()).toEqual([id.entity, id.state, id.amount, id.registrations].sort());
  expect(p.client.facts.every((f) => f.claim_type === "verified_fact")).toBe(true);
  expect(p.client.documents.map((d) => d.id)).toEqual([id.plan]);
  expect(p.client.ownPastApplications).toEqual([{ id: id.pastKept, kind: "past_application", pages: 3, docDate: "2025-06-01", validUntil: null }]);
  expect(p.guidance.examples.length).toBeGreaterThan(0);
  expect(p.guidance.sections.length).toBeGreaterThan(0);
  expect(p.assessments).toMatchObject({ researchConfidence: expect.any(String) });
  expect(p.assessments!.reasons.every((r) => typeof r === "string")).toBe(true);
  // no model call and no network call; the documents came from grant_documents, never vault_documents
  expect(claude.requests).toHaveLength(0);
  expect(docs.requests).toHaveLength(0);
  expect(paths.some((x) => x.endsWith("/grant_documents"))).toBe(true);
  expect(paths.some((x) => x.includes("vault_documents"))).toBe(false);
});

it("carries the AI rule as the gate reads it; changing the approved rule changes the packet with no code change", async () => {
  const p = await packet();
  const gate = await scopeRow();
  expect(p.aiUse).toMatchObject({ rule: gate.rule, ruleId: gate.rule_id, scope: gate.scope, disclosureText: DISCLOSURE });
  expect(p.aiUse).toMatchObject({ rule: "disclosure_required", scope: "full_drafting" });
  expect(p.aiUse.citation).toMatchObject({ quote: S.ai, title: "Rural Equipment NOFO", licenceStatus: "public_domain_us_gov" });
  expect(p.aiUse.disclosures).toEqual([{ ruleId: gate.rule_id, text: DISCLOSURE,
    licence: { licenceStatus: "public_domain_us_gov", maxQuoteWords: null, url: `https://www.grants.gov/${SRC}/nofo` } }]);
  sql(`update public.grant_ai_use_rules set rule = 'prohibited' where opportunity_id = ${id.grant}`);
  try {
    const after = await packet();
    expect(after.aiUse.scope).toBe((await scopeRow()).scope);
    expect(after.aiUse).toMatchObject({ rule: "prohibited", scope: "strategy_outline_review_only" });
  } finally {
    sql(`update public.grant_ai_use_rules set rule = 'disclosure_required' where opportunity_id = ${id.grant}`);
  }
});

// ruling T51-b (the T32 carry): every fresh disclosure rule's wording, in id order, not only the gate's; a stale rule stays out
it("carries every fresh disclosure rule's wording in id order, each with its licence; a stale rule's wording stays out", async () => {
  const first = (await scopeRow()).rule_id!;
  sql(`update public.grant_ai_use_rules set rule = 'disclosure_encouraged' where id = ${first}`);
  seed(`insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, quote, source_url, disclosure_text, item_id, approved_at)
    select opportunity_id, owner_agency_id, 'disclosure_required', section_id, quote, source_url, ${lit(DISCLOSURE_TWO)}, item_id, now()
    from public.grant_ai_use_rules where id = ${first}`);
  try {
    const p = await packet();
    const second = ok(await admin.from("grant_ai_use_rules").select("id").eq("opportunity_id", id.grant!).neq("id", first).single(), "read the second rule").id;
    expect(p.aiUse).toMatchObject({ rule: "disclosure_required", ruleId: second }); // the gate's strictest rule is the newer one
    expect(p.aiUse.disclosures.map((d) => [d.ruleId, d.text])).toEqual([[first, DISCLOSURE], [second, DISCLOSURE_TWO]]);
    expect(p.aiUse.disclosureText).toBe(`${DISCLOSURE}\n\n${DISCLOSURE_TWO}`);
    // the newer rule's source changed: it is stale, so only the fresh one's wording. Final review I-2: the brief, which states the rule in force,
    // is out of date until it is built and approved again (here restored as approved)
    sql(`update public.grant_ai_use_rules set source_changed_at = now(), source_changed_reason = 'source_changed' where id = ${second}`);
    expect(superuserQuery(`select status, stale_reason from public.grant_strategy_briefs where id = ${id.brief}`))
      .toEqual([{ status: "stale", stale_reason: "The funder's rule on AI-written text changed." }]);
    restoreBrief();
    const stale = await packet();
    expect(stale.aiUse.disclosures.map((d) => d.ruleId)).toEqual([first]);
    expect(stale.aiUse.disclosureText).toBe(DISCLOSURE);
  } finally {
    seed(`delete from public.grant_ai_use_rules where opportunity_id = ${id.grant} and id <> ${first}`);
    sql(`update public.grant_ai_use_rules set rule = 'disclosure_required' where id = ${first}`);
    restoreBrief();
  }
});

it("links the registration to its met finding (A7), names no part where the research names none (A5), and cuts the deadline to its licence (A8)", async () => {
  const p = await packet();
  const registration = p.requirements.submission.find((r) => r.id === id.item7)!;
  expect(registration.requirementFindingId).toBe(id.registrationFinding);
  expect(p.requirements.submission.find((r) => r.id === id.item8)!.requirementFindingId).toBeNull();
  expect(p.requirements.instructions[0]!.value).toBeNull();
  // the agency's review read no deadline, so the record's own words: a federal record, quoted whole
  expect(p.requirements.deadline).toEqual({ closeAt: null, basis: "unknown", text: "Applications are due on the closing date.",
    textLicence: { licenceStatus: "public_domain_us_gov", maxQuoteWords: null, url: `https://www.grants.gov/search-results-detail/${SRC}` } });
});

it("leaves out what may not reach a writer: a removed claim or statement, superseded or ended knowledge, a revoked permission, reviewer comments", async () => {
  const p = await packet();
  const claims = Object.values(p.strategy.sections).flat();
  expect(claims.some((c) => c.id === id.removedClaim)).toBe(false);
  expect(claims.flatMap((c) => c.refs).some((r) => r.kind === "claim" && r.id === id.removedClaim)).toBe(false);
  expect(claims.find((c) => c.claim_type === "missing_evidence")).toMatchObject({ needs: "agency" }); // T42b-a
  const lists = [...p.requirements.submission, ...p.requirements.instructions, ...p.requirements.budgetRules, ...Object.values(p.funder).flat()];
  expect(lists.some((i) => i.id === id.item11)).toBe(false);
  const titles = [...p.guidance.examples.map((e) => e.title), ...p.guidance.sections.map((s) => s.title)];
  expect(titles).toEqual(expect.arrayContaining(["Reviewer guide", "Narrative playbook", "A funded narrative"]));
  for (const t of ["Old reviewer guide", "Ended form guide"]) expect(titles).not.toContain(t);
  const docIds = [...p.client.documents, ...p.client.ownPastApplications].map((d) => d.id);
  for (const gone of [id.pastRevoked, id.comments]) expect(docIds).not.toContain(gone);
  // a link_only example carries its title, link and our note, and no text; a licence that bans quoting gives no text either
  expect(p.guidance.examples.find((e) => e.title === "A funded narrative")).toEqual({ itemId: expect.any(Number), sectionId: null, title: "A funded narrative", heading: null,
    licenceStatus: "link_only", url: `https://www.grants.gov/${SRC}/sample`, summaryNote: "Our note: a narrative that leads with jobs.", maxQuoteWords: 0, text: null });
  expect(p.guidance.examples.find((e) => e.title === "Narrative playbook")).toMatchObject({ text: "Guidance text of Narrative playbook.", maxQuoteWords: 50 });
  expect(p.guidance.sections.find((s) => s.title === "Reviewer guide")).toMatchObject({ text: "Guidance text of Reviewer guide.", page: 2 });
  expect(p.guidance.sections.find((s) => s.title === "Store-only form guide")).toMatchObject({ text: null, maxQuoteWords: 0 });
  // T51-d I-2: a licence that allows quoting but not model processing gives no text either, and reports no words to print; its link stays
  expect(p.guidance.sections.find((s) => s.title === "Quote-only form guide")).toMatchObject({ text: null, maxQuoteWords: 0, url: expect.stringMatching(/^https:\/\//) });
});

it("puts a fact whose document was disposed of among the claims without evidence, never among the facts", async () => {
  const p = await packet();
  expect(p.client.facts.some((f) => f.id === id.gone)).toBe(false);
  expect(p.client.claimsWithoutEvidence).toEqual([expect.objectContaining({ id: id.gone, claim_type: "missing_evidence", quote: "[document disposed]" })]);
  expect(p.client.documents.some((d) => d.id === id.filing)).toBe(false);
});

it("keeps analysis apart: funder.analysis holds only analysis, and no published list holds one; awards carry the §9.1 line", async () => {
  const p = await packet();
  expect(p.funder.analysis.every((i) => i.claim_type === "reasonable_analysis")).toBe(true);
  const published = [p.funder.mission, p.funder.priorities, p.funder.purpose, p.funder.restrictions, p.funder.reviewerGuidance, p.funder.outcomes,
    p.requirements.submission, p.requirements.instructions, p.requirements.budgetRules, p.rubric.published ? p.rubric.criteria : []].flat();
  expect(published.every((i) => i.claim_type === "official_requirement")).toBe(true);
  expect(p.awards.patterns.every((i) => i.claim_type === "historical_pattern")).toBe(true);
  expect(p.awards.note).toBe(AWARD_NOTE);
});

it("reads the professional review as stored: waived after a waiver", async () => {
  briefSet("professional_review = 'waived'");
  try {
    expect((await packet()).strategy.professionalReview).toBe("waived");
  } finally {
    restoreBrief();
  }
});

it("returns each of the nine blocks for the state that causes it, with the guide's next step", async () => {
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
      sql(`insert into public.grant_settings (agency_id, service_expense_types) values (${fx.agencyId}, '{software}')
        on conflict (agency_id) do update set service_expense_types = excluded.service_expense_types`);
      seed(`insert into public.grant_program_details (opportunity_id, eligible_expense_types) values (${id.grant}, '{software}')`);
      restoreBrief(); // the services change made the brief stale (T47-b): put it back to reach the disclosure
    }, () => {
      sql(`update public.grant_settings set service_expense_types = '{}' where agency_id = ${fx.agencyId}`);
      seed(`delete from public.grant_program_details where opportunity_id = ${id.grant}`);
    }],
  ];
  const seen: PacketBlock[] = [];
  for (const [block, cause, undo] of cases) {
    cause();
    try {
      const p = (await getWriterPacket(reader, id.app!)) as WriterBlocked;
      expect(p, block).toEqual({ blocked: block, step: await guideStep() });
      seen.push(p.blocked);
    } finally {
      undo();
      restoreBrief();
    }
  }
  expect(seen).toHaveLength(9);
  expect("blocked" in (await getWriterPacket(reader, id.app!))).toBe(false); // every state put back
});

it("packetIsCurrent: true right after the packet; false after a fact edit, a new content_hash, a new research version, a services change and a new check", async () => {
  const fresh = async () => {
    const p: WriterPacket = await packet();
    expect(await packetIsCurrent(reader, id.app!, p.versions)).toBe(true);
    return p.versions;
  };
  // a fact edit: the brief that used it is stale
  let v = await fresh();
  const edited = ok(await staff.client.rpc("grant_fact_edit", { p_fact_id: id.state!, p_claim: "Located in Oklahoma", p_value: "OK" as never, p_note: "The new filing", p_confirm: true }), "edit a fact");
  expect(await packetIsCurrent(reader, id.app!, v)).toBe(false);
  expect(await getWriterPacket(reader, id.app!)).toMatchObject({ blocked: "brief_stale" });
  ok(await staff.client.rpc("grant_fact_edit", { p_fact_id: edited as unknown as number, p_claim: "Located in Texas", p_value: "TX" as never, p_note: "The old filing was right", p_confirm: true }), "edit it back");
  restoreBrief();
  // a new content_hash on the grant
  v = await fresh();
  const hash = ok(await admin.from("grant_opportunities").select("content_hash").eq("id", id.grant!).single(), "read the hash").content_hash;
  seed(`update public.grant_opportunities set content_hash = 'h-new-${RUN}' where id = ${id.grant}`);
  expect(await packetIsCurrent(reader, id.app!, v)).toBe(false);
  seed(`update public.grant_opportunities set content_hash = ${lit(hash)} where id = ${id.grant}`);
  restoreBrief();
  // a new research version (not yet approved)
  v = await fresh();
  seed(`insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
    select opportunity_id, 2, 'ready', repeat('e', 64), source_version_ids, 'live' from public.grant_funder_profiles where id = ${id.profile}`);
  expect(await packetIsCurrent(reader, id.app!, v)).toBe(false);
  seed(`delete from public.grant_funder_profiles where opportunity_id = ${id.grant} and version = 2`);
  restoreBrief();
  // a services change: the grant may now cover what the agency sells
  v = await fresh();
  sql(`insert into public.grant_settings (agency_id, service_expense_types) values (${fx.agencyId}, '{software}')
    on conflict (agency_id) do update set service_expense_types = excluded.service_expense_types`);
  seed(`insert into public.grant_program_details (opportunity_id, eligible_expense_types) values (${id.grant}, '{software}')`);
  expect(await packetIsCurrent(reader, id.app!, v)).toBe(false);
  sql(`update public.grant_settings set service_expense_types = '{}' where agency_id = ${fx.agencyId}`);
  seed(`delete from public.grant_program_details where opportunity_id = ${id.grant}`);
  restoreBrief();
  // a new check
  v = await fresh();
  await runCheck(admin, id.app!, "manual", null);
  expect(await packetIsCurrent(reader, id.app!, v)).toBe(false);
  expect(superuserQuery(`select 1 from public.grant_strategy_briefs where id = ${id.brief} and status = 'approved'`)).toHaveLength(1);
});

it("getSection gives a section's text only where its licence allows quoting", async () => {
  const sections = ok(await admin.from("grant_knowledge_sections").select("id, item:grant_knowledge_items!grant_knowledge_sections_item_id_fkey(title)")
    .in("item_id", ok(await admin.from("grant_knowledge_items").select("id").eq("opportunity_id", id.grant!), "read the items").map((i) => i.id)), "read the sections");
  const of = (title: string) => sections.find((s) => (s.item as unknown as { title: string }).title === title)!.id;
  expect(await getSection(reader, of("Reviewer guide"), id.app!)).toMatchObject({ title: "Reviewer guide", docType: "reviewer_guidance", text: "Guidance text of Reviewer guide.", page: 2 });
  expect(await getSection(reader, of("Store-only form guide"), id.app!)).toMatchObject({ title: "Store-only form guide", text: null, licenceStatus: "licensed", maxQuoteWords: 0 });
  // T51-d I-2: quoting without model processing gives no text
  expect(await getSection(reader, of("Quote-only form guide"), id.app!)).toMatchObject({ text: null, maxQuoteWords: 0, url: expect.stringMatching(/^https:\/\//) });
  // T51-d M-3: a superseded item's section, or one whose licence ended, is not retrievable
  await expect(getSection(reader, of("Old reviewer guide"), id.app!)).rejects.toThrow(/not found/);
  await expect(getSection(reader, of("Ended form guide"), id.app!)).rejects.toThrow(/not found/);
});

it("FR-v: a section of an older version of its item (the item was fetched again) is not retrievable; the current version's is", async () => {
  const guide = ok(await admin.from("grant_knowledge_items").select("id, current_version_id").eq("opportunity_id", id.grant!).eq("title", "Reviewer guide").single(), "read the guide");
  const old = ok(await admin.from("grant_knowledge_sections").select("id").eq("version_id", guide.current_version_id!).single(), "read its section").id;
  superuserExec(`do $$ declare v bigint; begin
    insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
    select id, owner_agency_id, repeat('f', 64), 'read', true, '{0}', 'https://www.grants.gov', 'live' from public.grant_knowledge_items where id = ${guide.id}
    returning id into v;
    insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text, page_from)
    select v, id, owner_agency_id, 1, 'Part 1', 0, 40, repeat('e', 64), 'New guidance text of Reviewer guide.', 3 from public.grant_knowledge_items where id = ${guide.id};
    update public.grant_knowledge_items set current_version_id = v where id = ${guide.id};
  end $$`);
  try {
    await expect(getSection(reader, old, id.app!)).rejects.toThrow(/not found/);
    const current = ok(await admin.from("grant_knowledge_sections").select("id").eq("item_id", guide.id).neq("id", old).single(), "read the new section").id;
    expect(await getSection(reader, current, id.app!)).toMatchObject({ text: "New guidance text of Reviewer guide.", page: 3 });
  } finally {
    superuserExec(`update public.grant_knowledge_items set current_version_id = ${guide.current_version_id} where id = ${guide.id}`);
    superuserExec(`delete from public.grant_knowledge_versions where item_id = ${guide.id} and id <> ${guide.current_version_id}`); // its section goes with it
  }
});

it("readDocumentPages (worker only) decrypts the file, gives the pages asked for and logs the read", async () => {
  const pages = await readDocumentPages(admin, workspaceId, id.plan!, [2]);
  expect(pages).toEqual([{ page: 2, text: expect.stringContaining("page two") }]);
  const vault = ok(await admin.from("grant_documents").select("vault_document_id").eq("id", id.plan!).single(), "read the link").vault_document_id;
  const reads = ok(await admin.from("vault_access_log").select("reason").eq("item_kind", "document").eq("item_id", vault).eq("reason", "grant_page_read"), "read the log");
  expect(reads).toHaveLength(1);
  await expect(readDocumentPages(admin, workspaceId, id.comments!, [1])).rejects.toThrow(/GR041/);
  await expect(readDocumentPages(admin, workspaceId, id.filing!, [1])).rejects.toThrow(/GR015/);
});

// ruling T51-b (the T33 carry): approved Proceed, then moved back to strategy work, the brief is no longer the one in force
it("blocks an approved Proceed brief whose application moved back to strategy work, and its old packet is not current", async () => {
  sql(`update public.grant_strategy_briefs set status = 'ready', approved_by = null, approved_at = null, professional_review = null, built_at = now() where id = ${id.brief}`);
  sql(`update public.grant_applications set stage = 'strategy_in_progress' where id = ${id.app}`);
  const so = (step: string, kind = "client_confirmed", points: string[] = []) => ({
    application_id: id.app, step_key: step, kind, person_name: "Ines Ruiz", person_role: "Owner of the business", note: "Confirmed on a call with the owner.",
    points_acknowledged: points,
  });
  expect((await staff.client.rpc("grant_brief_submit", { p_brief_id: id.brief! })).error).toBeNull();
  for (const p of [so("objectives"), so("budget"), so("professional", "professional_reviewed", ["federal_award"])]) {
    expect((await staff.client.rpc("grant_signoff_add", { p: p as unknown as Json })).error).toBeNull();
  }
  expect((await owner.client.rpc("grant_brief_approve", { p_brief_id: id.brief!, p_recommendation: "proceed", p_note: "Approved for writing." })).error).toBeNull();
  const before = await packet();
  expect(await packetIsCurrent(reader, id.app!, before.versions)).toBe(true);
  expect((await staff.client.rpc("grant_application_stage_move", { p_application_id: id.app!, p_to_stage: "strategy_in_progress", p_note: "Rebuilding the plan." }))
    .error).toBeNull();
  expect(superuserQuery(`select 1 from public.grant_strategy_briefs where id = ${id.brief} and status = 'approved'`)).toHaveLength(1); // the move leaves the brief
  expect(await packetIsCurrent(reader, id.app!, before.versions)).toBe(false);
  expect(await getWriterPacket(reader, id.app!)).toEqual({ blocked: "brief_not_approved", step: await guideStep() });
  // T51-d I-4: the guide reopens the brief step, Build the brief again
  expect(await guideStep()).toMatchObject({ key: "brief", state: "current", action: { label: "Build the brief again" } });
  sql(`update public.grant_applications set stage = 'strategy_approval' where id = ${id.app}`); // back where the brief is in force, for the cases below
});

// T51-d I-1: the page read and the packet's list follow extraction's scan rule: under block, or under ask with nobody having chosen Read it
// anyway, the file is neither listed nor read, and no read is logged
it("leaves out, and refuses to read, a file the agency's rule for unscanned files does not let be read", async () => {
  const vault = ok(await admin.from("grant_documents").select("vault_document_id").eq("id", id.plan!).single(), "read the link").vault_document_id;
  const logged = async () => ok(await admin.from("vault_access_log").select("id").eq("item_kind", "document").eq("item_id", vault).eq("reason", "grant_page_read"), "read the log").length;
  const before = await logged();
  try {
    sql(`update public.grant_settings set unscanned_policy = 'block' where agency_id = ${fx.agencyId}`);
    expect((await packet()).client.documents.map((d) => d.id)).not.toContain(id.plan);
    await expect(readDocumentPages(admin, workspaceId, id.plan!, [1])).rejects.toThrow(/GR010/);
    sql(`update public.grant_settings set unscanned_policy = 'ask' where agency_id = ${fx.agencyId}`);
    expect((await packet()).client.documents.map((d) => d.id)).not.toContain(id.plan);
    await expect(readDocumentPages(admin, workspaceId, id.plan!, [1])).rejects.toThrow(/GR009/);
    expect(await logged()).toBe(before);
  } finally {
    sql(`update public.grant_settings set unscanned_policy = 'allow' where agency_id = ${fx.agencyId}`);
  }
  expect((await packet()).client.documents.map((d) => d.id)).toContain(id.plan);
});

// T51-d M-9: research that states neither criteria nor that none are published gives a typed block, never a throw
it("blocks with profile_not_approved, at the research step, when the research has neither criteria nor a note that none are published", async () => {
  sql(`update public.grant_profile_items set part = 'mission' where id = ${id.item0}`);
  try {
    expect(await getWriterPacket(reader, id.app!)).toMatchObject({ blocked: "profile_not_approved", step: { key: "research", state: "current" } });
  } finally {
    sql(`update public.grant_profile_items set part = 'criterion' where id = ${id.item0}`);
  }
});
