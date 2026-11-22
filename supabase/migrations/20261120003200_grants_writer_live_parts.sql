-- Grant writer Phase 4 Task 26a (ruling T26-a; contract §3, §5, §8.2; whole-branch review I4; security review S-M1; Task 3 M1): the parts of
-- the live research path that need no packet from Phase 3's Task 51. Nothing here lets a live input exist: grant_writer_input_take is not
-- re-created and still raises GR120 for every call. No function below is granted to any API role, because nothing calls one yet: Task 26b
-- calls private.grant_writer_input_check from the take, and private.grant_writer_input_current from grant_writing_stage_move's approvals
-- and grant_section_version_save_model, all security definer.
--  * private.grant_writer_header(o): a grant's header (contract §3), field for field as loadOpportunityHeader (extras.ts) reads it under the
--    member's session (tests/integration/grants/writer-contract.test.ts pins the two equal).
--  * private.grant_writer_research_current(p_application_id, p_input): whether the research an input froze (p_input: the whole WriterInputV1,
--    as grant_writer_inputs.packet holds it) is still the application's research now. The one comparison the two functions below share.
--  * private.grant_writer_input_current(p_input_id): contract §8.2's currency of a stored input.
--  * private.grant_writer_input_check(p_application_id, p_input): S-M1, what the take checks of a caller's input before it stores it; stores
--    nothing. Task 3 M1: p_input must be the parsed input re-serialized (parseWriterInput's output as supabase-js sends it, JSON.stringify),
--    never the provider's raw JSON: the refs walk's keys and hashes equal refsOf only on JS-serialized JSON (an id written -20.0 walks as
--    section:-20.0; writer-contract.test.ts shows both).
--
-- PacketVersions (the packet's versions) against Phase 3's rows on this branch. Each column below is the one Phase 3's code fills the field
-- from, or records it in:
--  * opportunityHash: grant_opportunities.content_hash (src/lib/grants/research/brief.ts:146 reads it, :284 names it opportunityHash).
--  * profileInputsHash: the grant's current ready research version (public.grant_profile_current, 20261115002200:600-604) with the
--    application agency's approved review of it, grant_profile_reviews.inputs_hash equal to grant_funder_profiles.inputs_hash
--    (private.grant_profile_approved, 20261115002200:169-176; brief.ts:156-160 reads the version only when it is approved, :284 names its
--    inputs_hash profileInputsHash).
--  * briefInputsHash: grant_strategy_briefs.inputs_hash of the packet's strategy.briefId (20261115002900:50; brief.ts:332 briefInputsHash;
--    src/lib/grants/jobs/build-brief.ts:96-103 stores it), with that brief's status still 'approved' (G1).
--  * checkId: grant_applications.latest_check_id (brief.ts:139, :143, :147, :284), with grant_applications.eligibility_decision still
--    'eligible' (G1; the packet's eligibility.decision is the literal "eligible").
--  * engineVersion: grant_eligibility_checks.engine_version of that check (src/lib/grants/check-service.ts:233 writes ENGINE_VERSION,
--    src/lib/grants/eligibility/types.ts:6).
--  * assessVersion: grant_assessments.engine_version of the assessment shown, grant_applications.latest_assessment_id (src/lib/grants/assess/
--    run.ts:277 writes it, ASSESS_VERSION in assess/index.ts:9; 20261115003100:5-7 and :59 make latest_assessment_id the one shown, cleared
--    whenever latest_check_id changes).
-- A fact edit has no column here: it reaches the comparison only through Phase 3's staleness trigger, which marks a brief that used the fact
-- stale (20261115003200:203-265), and through the input check, which hashes each fact the packet holds against its row.

-- ---------------------------------------------------------------- the grant header

-- contract §3, as OpportunityHeaderV1 (extras.ts). closeAt prints as to_jsonb prints a timestamptz in the session's time zone, as the API
-- does; a session in another zone gives another text, and the take then refuses (fail closed).
create function private.grant_writer_header(o public.grant_opportunities) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('id', o.id, 'title', o.title, 'opportunityNumber', o.opportunity_number, 'funderName', o.funder_name,
    'officialUrl', o.official_url, 'awardFloorCents', o.award_floor_cents, 'awardCeilingCents', o.award_ceiling_cents, 'costSharing', o.cost_sharing,
    'closeAt', o.close_at, 'closeTz', o.close_tz, 'closeTimeBasis', o.close_time_basis, 'closeDateText', o.close_date_text, 'dataOrigin', o.data_origin)
$$;
revoke execute on function private.grant_writer_header(public.grant_opportunities) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- currency (contract §8.2)

-- True only when every versions field still equals its row (the list at the top of this file) and (WB-I4) the funder's AI rule and its
-- disclosure wording are the ones the input froze: aiUse.rule against public.grant_ai_drafting_scope now, aiUse.disclosureText against that
-- rule row's disclosure_text (the release's GR101 ai_rule test, 20261120002910:283-288). False for an application that does not exist.
-- Read-only. Fields are compared as JSON values, so a forged field of the wrong type is unequal, never a cast error.
create function private.grant_writer_research_current(p_application_id bigint, p_input jsonb) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce((
    select v -> 'opportunityHash' = to_jsonb(o.content_hash)
       and a.eligibility_decision = 'eligible'
       and v -> 'checkId' = to_jsonb(a.latest_check_id)
       and v -> 'engineVersion' = to_jsonb(c.engine_version)
       and v -> 'assessVersion' = to_jsonb(s.engine_version)
       and exists (select 1 from public.grant_strategy_briefs b
                   where b.application_id = a.id and p_input #> '{packet,strategy,briefId}' = to_jsonb(b.id) and b.status = 'approved'
                     and v -> 'briefInputsHash' = to_jsonb(b.inputs_hash))
       and exists (select 1 from public.grant_funder_profiles f join public.grant_profile_reviews r on r.profile_id = f.id
                   where f.id = public.grant_profile_current(a.opportunity_id) and r.owner_agency_id = k.agency_id and r.approved_at is not null
                     and r.inputs_hash = f.inputs_hash and v -> 'profileInputsHash' = to_jsonb(r.inputs_hash))
       and p_input #> '{packet,aiUse,rule}' = to_jsonb(g.rule)
       and p_input #> '{packet,aiUse,disclosureText}' = coalesce(to_jsonb(u.disclosure_text), 'null'::jsonb)
    from public.grant_applications a
    join public.clients k on k.id = a.client_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    left join public.grant_eligibility_checks c on c.id = a.latest_check_id
    left join public.grant_assessments s on s.id = a.latest_assessment_id
    cross join lateral public.grant_ai_drafting_scope(a.id) g
    left join public.grant_ai_use_rules u on u.id = g.rule_id
    cross join lateral (select p_input #> '{packet,versions}' as v) x
    where a.id = p_application_id), false)
$$;
revoke execute on function private.grant_writer_research_current(bigint, jsonb) from public, anon, authenticated, service_role;

-- Whether a stored input is current: no newer input supersedes it, and, for origin phase3, its research is the application's now
-- (private.grant_writer_research_current). A fixture input is current while nothing supersedes it, the same answer as inputCurrent
-- (src/lib/grants/writer/contract/currency.ts) gives: its versions name hand-written negative ids that match no row, so comparing them could
-- only ever say false and would stop the fixture journey at the first approval 26b wires this into. That costs nothing: test data never
-- reaches the client (GR102 at the release), and a fixture is never taken through grant_writer_input_take. False for an input that does not
-- exist. Read-only.
create function private.grant_writer_input_current(p_input_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce((select i.superseded_at is null and (i.origin = 'fixture' or private.grant_writer_research_current(i.application_id, i.packet))
                   from public.grant_writer_inputs i where i.id = p_input_id), false)
$$;
revoke execute on function private.grant_writer_input_current(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the take's checks (S-M1)

-- Refuses with GR100 (the words of grant_writing_start) an input that is not application p_application_id's live research now, so a member
-- who calls the take directly can freeze nothing but what the rows say:
--  * hint data_origin: the grant is not live (or there is no such application);
--  * hint versions: the packet's application is not this one, its grant header is not the grant's (private.grant_writer_header), or
--    private.grant_writer_research_current says the research changed;
--  * hint refs, detail the ref keys: a ref of the packet (private.grant_writer_refs_of) whose row does not exist, is not one the
--    application's agency reads in this application's research, or whose display text hashes to another text_hash (contract §5.2). Each kind
--    against its table, the text built from the row as refs_of builds it from the packet:
--      fact: grant_facts of the workspace, confirmed (G2): claim and quote.
--      finding: grant_eligibility_findings of the application's current check: explanation (brief.ts:226).
--      requirement: grant_requirements of the grant, public or the agency's, approved for the grant as it is now (brief.ts:167-168, :220):
--        requirement_text and its statement's quote where cited (brief.ts:223).
--      item: grant_profile_items as the agency sees the current research (public.grant_profile_visible_items): text and quote where cited
--        (brief.ts:208-216).
--      claim: grant_brief_claims of the packet's brief, not removed (G5): text, then the quotes of its section refs in id order.
--      award: grant_awards linked to the grant by a link the agency reads (brief.ts:175-177): title, recipient, amount, date.
--      section: grant_knowledge_sections whose item is public or the agency's and not revoked (G5): an example's text, a guidance section's
--        heading and text, '' for a section only a citation names.
--      document: grant_documents of the workspace (G7).
-- Stores nothing. Read-only.
create function private.grant_writer_input_check(p_application_id bigint, p_input jsonb) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_o public.grant_opportunities;
  v_agency bigint;
  v_profile bigint;
  v_bad text[];
begin
  select a.* into v_app from public.grant_applications a where a.id = p_application_id;
  select o.* into v_o from public.grant_opportunities o where o.id = v_app.opportunity_id;
  if v_o.data_origin is distinct from 'live' then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'data_origin';
  end if;
  if p_input #> '{packet,application}' is distinct from jsonb_build_object('id', v_app.id, 'workspaceId', v_app.workspace_id, 'opportunityId', v_o.id)
     or p_input -> 'opportunity' is distinct from private.grant_writer_header(v_o)
     or not private.grant_writer_research_current(v_app.id, p_input) then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'versions';
  end if;

  select c.agency_id into v_agency from public.clients c where c.id = v_app.client_id;
  v_profile := public.grant_profile_current(v_o.id);
  v_bad := array(
    with r as (
      select w.ref_key, w.kind, w.text_hash,
             case when w.ref_key ~ '^[a-z]+:-?[0-9]{1,18}$' then split_part(w.ref_key, ':', 2)::bigint end as id
      from private.grant_writer_refs_of(p_input) w
    )
    select r.ref_key from r
    where r.text_hash is distinct from encode(sha256(convert_to(normalize(case r.kind
      when 'fact' then (select concat_ws(E'\n', f.claim, f.quote) from public.grant_facts f
                        where f.id = r.id and f.workspace_id = v_app.workspace_id and f.state = 'confirmed')
      when 'finding' then (select f.explanation from public.grant_eligibility_findings f
                           where f.id = r.id and f.workspace_id = v_app.workspace_id and f.check_id = v_app.latest_check_id)
      when 'requirement' then (
        select concat_ws(E'\n', q.requirement_text, (select i.quote from public.grant_profile_visible_items(v_profile, v_agency) i
                                                     where i.id = q.profile_item_id and i.section_id is not null))
        from public.grant_requirements q
        where q.id = r.id and q.opportunity_id = v_o.id and (q.owner_agency_id is null or q.owner_agency_id = v_agency)
          and q.review_state = 'approved' and (q.origin = 'source_field' or q.approved_hash = v_o.content_hash))
      when 'item' then (select concat_ws(E'\n', i.text, case when i.section_id is not null then i.quote end)
                        from public.grant_profile_visible_items(v_profile, v_agency) i where i.id = r.id)
      when 'claim' then (
        select concat_ws(E'\n', c.text, (select string_agg(x.quote, E'\n' order by x.id) from public.grant_brief_claim_refs x
                                         where x.claim_id = c.id and x.kind = 'section'))
        from public.grant_brief_claims c
        where c.id = r.id and c.workspace_id = v_app.workspace_id and c.removed_at is null
          and p_input #> '{packet,strategy,briefId}' = to_jsonb(c.brief_id))
      when 'award' then (
        select concat_ws(E'\n', w.title, w.recipient_name, w.amount_obligated_cents::text, to_char(w.award_date, 'YYYY-MM-DD'))
        from public.grant_awards w
        where w.id = r.id and exists (select 1 from public.grant_award_links l where l.award_id = w.id and l.opportunity_id = v_o.id
                                        and (l.owner_agency_id is null or l.owner_agency_id = v_agency)))
      when 'section' then (
        select case when exists (select 1 from jsonb_array_elements(coalesce(p_input #> '{packet,guidance,examples}', '[]')) e
                                 where e -> 'sectionId' = to_jsonb(s.id)) then coalesce(s.text, '')
                    when exists (select 1 from jsonb_array_elements(coalesce(p_input #> '{packet,guidance,sections}', '[]')) e
                                 where e -> 'id' = to_jsonb(s.id)) then concat_ws(E'\n', s.heading, s.text)
                    else '' end
        from public.grant_knowledge_sections s join public.grant_knowledge_items k on k.id = s.item_id
        where s.id = r.id and (k.owner_agency_id is null or k.owner_agency_id = v_agency) and k.revoked_at is null)
      when 'document' then (select '' from public.grant_documents d where d.id = r.id and d.workspace_id = v_app.workspace_id)
    end, NFC), 'UTF8')), 'hex')
    order by r.ref_key);
  if cardinality(v_bad) > 0 then
    raise exception 'The research for this application is not ready for writing.'
      using errcode = 'GR100', hint = 'refs', detail = array_to_string(v_bad, ',');
  end if;
end;
$$;
revoke execute on function private.grant_writer_input_check(bigint, jsonb) from public, anon, authenticated, service_role;
