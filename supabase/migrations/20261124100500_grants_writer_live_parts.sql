-- Grant writer Phase 4 Task 26a (ruling T26-a; fix round 1, rulings T26a-b and T26a-c; contract §3, §5, §8.2; whole-branch review I4;
-- security review S-M1; Task 3 M1): the parts of the live research path that need no packet from Phase 3's Task 51. Nothing here lets a live
-- input exist: grant_writer_input_take is not re-created and still raises GR120 for every call.
--  * Ruling T26a-c: grant_writer_input_take is executable by no API role (20261124100310 granted it to authenticated). The take must never
--    trust a packet a browser can send: 26b re-creates it for the service role only, called by the server action after the member-session
--    reach check and getWriterPacket under the member's session, with the acting member passed in for the audit.
--  * private.grant_writer_header(o): a grant's header (contract §3), field for field as loadOpportunityHeader (extras.ts) reads it under the
--    member's session (tests/integration/grants/writer-contract.test.ts pins the two equal).
--  * private.grant_writer_research_current(p_application_id, p_input): whether the research an input froze (p_input: the whole WriterInputV1,
--    as grant_writer_inputs.packet holds it) is still the application's research now. The one comparison the two functions below share.
--  * private.grant_writer_input_current(p_input_id): contract §8.2's currency of a stored input.
--  * private.grant_writer_input_check(p_application_id, p_input): what the take checks of the input it is handed before it stores it; stores
--    nothing. Under T26a-c it is the second lock, against a stale or wrong packet from Phase 3's builder, not the only lock against forgery.
--    Task 3 M1: p_input must be the parsed input re-serialized (parseWriterInput's output as supabase-js sends it, JSON.stringify), never the
--    provider's raw JSON: the refs walk's keys and hashes equal refsOf only on JS-serialized JSON (an id written -20.0 walks as
--    section:-20.0; writer-contract.test.ts shows both).
-- No function here is granted to any API role: 26b calls them from security definer functions only (the take, grant_writing_stage_move's
-- approvals, grant_section_version_save_model).
--
-- PacketVersions (the packet's versions) against Phase 3's rows on this branch. Proven from the code that builds a brief's inputs:
--  * opportunityHash: grant_opportunities.content_hash (src/lib/grants/research/brief.ts:146 reads it, :284 names it opportunityHash).
--  * profileInputsHash: the inputs_hash of the grant's current ready research version (public.grant_profile_current, 20261124000057:600-604),
--    approved by the application's agency (private.grant_profile_approved, 20261124000057:169-176: its review's inputs_hash equals it;
--    brief.ts:156-160 reads the version only when it is approved, :284 names its inputs_hash profileInputsHash).
--  * briefInputsHash: grant_strategy_briefs.inputs_hash of the packet's strategy.briefId (20261124000119:50; brief.ts:332 briefInputsHash;
--    src/lib/grants/jobs/build-brief.ts:96-103 stores it), with that brief's status still 'approved' (G1).
--  * checkId: grant_applications.latest_check_id (brief.ts:139, :143, :147, :284), with grant_applications.eligibility_decision still
--    'eligible' (G1; the packet's eligibility.decision is the literal "eligible").
-- Inferred, not proven (no brief input carries them; 26b checks them against Task 51's builder):
--  * engineVersion: grant_eligibility_checks.engine_version of that check (src/lib/grants/check-service.ts:233 writes ENGINE_VERSION,
--    src/lib/grants/eligibility/types.ts:6).
--  * assessVersion: grant_assessments.engine_version of the assessment shown, grant_applications.latest_assessment_id (src/lib/grants/assess/
--    run.ts:277 writes it, ASSESS_VERSION in assess/index.ts:9; 20261124000122:5-7 and :59). latest_assessment_id is cleared whenever
--    latest_check_id changes and on every confirmed fact change (20261124000123:226, :255), so an input is not current until the reassessment
--    saves; packetIsCurrent may answer otherwise in that window.
-- A fact edit has no column here: it reaches the comparison only through Phase 3's staleness trigger, which marks a brief that used the fact
-- stale (20261124000123:203-265), and through the input check, which hashes each fact the packet holds against its row.

revoke execute on function public.grant_writer_input_take(bigint, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the grant header

-- contract §3, as OpportunityHeaderV1 (extras.ts). closeAt prints as to_jsonb prints a timestamptz, in the session's time zone, as the API
-- does; the input check compares it as an instant.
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
-- rule row's disclosure_text (the release's GR101 ai_rule test, 20261124100460:283-288). False for an application that does not exist.
-- Read-only. Fields are compared as JSON values, so a field of the wrong type is unequal, never a cast error.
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
       and private.grant_profile_approved(f.id, k.agency_id)
       and v -> 'profileInputsHash' = to_jsonb(f.inputs_hash)
       and p_input #> '{packet,aiUse,rule}' = to_jsonb(g.rule)
       and p_input #> '{packet,aiUse,disclosureText}' = coalesce(to_jsonb(u.disclosure_text), 'null'::jsonb)
    from public.grant_applications a
    join public.clients k on k.id = a.client_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    left join public.grant_eligibility_checks c on c.id = a.latest_check_id
    left join public.grant_assessments s on s.id = a.latest_assessment_id
    left join public.grant_funder_profiles f on f.id = public.grant_profile_current(a.opportunity_id)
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

-- ---------------------------------------------------------------- the take's checks (S-M1, the second lock)

-- Refuses with GR100 (the words of grant_writing_start) an input that is not application p_application_id's live research now:
--  * hint data_origin: the grant, or (M7, as brief.ts:288) the research version it is read from, is not live (or there is no application);
--  * hint versions: the packet's application is not this one; its grant header is not the grant's (private.grant_writer_header, with closeAt
--    compared as an instant: a value that is not a time refuses here, never 22007, and JSON null equals a null column); aiUse.scope or ruleId
--    is not what public.grant_ai_drafting_scope gives now (G6); or private.grant_writer_research_current says the research changed;
--  * hint refs, detail the ref keys: a ref of the packet (private.grant_writer_refs_of) whose row does not exist, is not one the research may
--    hold for the application's agency, whose label or use (claim_type, usable_for: what it may be cited as) is not its row's, or whose
--    display text hashes to another text_hash (contract §5.2). Each kind against its table, the text built from the row as refs_of builds it
--    from the packet:
--      fact: grant_facts of the workspace that Phase 3 holds usable (G2, as grant_claim_valid, 20261124000141:241-258): confirmed, on or
--        before its last day, its evidence not gone (private.grant_fact_evidence_gone), not replaced by an edit, and for a key that key's
--        newest fact (private.grant_known_fact_ids): claim and quote.
--      finding: grant_eligibility_findings of the application's current check: explanation (brief.ts:226).
--      requirement: grant_requirements of the grant, public or the agency's, approved for the grant as it is now (brief.ts:167-168, :220):
--        requirement_text and its statement's quote where cited (brief.ts:223).
--      item: grant_profile_items as the agency sees the current research (public.grant_profile_visible_items, read once): its claim_type,
--        which sets its use, and text and quote where cited (brief.ts:208-216).
--      claim: grant_brief_claims of the packet's brief, not removed (G5): its claim_type and brief section, which set its use (refs.ts
--        claimUse), and text, then the quotes of its section refs in id order.
--      award: grant_awards linked to the grant by a link the agency reads (brief.ts:175-177): title, recipient, amount, date.
--      section: grant_knowledge_sections whose item Phase 4 may retrieve for the agency (private.grant_knowledge_retrievable: owner, review,
--        licence in force, not revoked, excluded or reported; 20261124000057:691-710), not replaced (superseded_by, G5) and of no other grant:
--        an example's text, a guidance section's heading and text, '' for a section only a citation names. Its label and use follow from where
--        the packet places it; no row column records them.
--      document: grant_documents of the workspace (G7).
-- Not compared: typed values (a fact's value and key, a limit's number, a budget rule's amounts, a finding's outcome) and rows the packet
-- leaves out. Under T26a-c they come from trusted server code (getWriterPacket under the member's session), never from a browser.
-- Stores nothing. Read-only.
create function private.grant_writer_input_check(p_application_id bigint, p_input jsonb) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_o public.grant_opportunities;
  v_agency bigint;
  v_profile bigint;
  v_close jsonb := p_input #> '{opportunity,closeAt}';
  v_close_at timestamptz;
  v_known bigint[];
  v_bad text[];
begin
  select a.* into v_app from public.grant_applications a where a.id = p_application_id;
  select o.* into v_o from public.grant_opportunities o where o.id = v_app.opportunity_id;
  v_profile := public.grant_profile_current(v_o.id);
  if v_o.data_origin is distinct from 'live'
     or exists (select 1 from public.grant_funder_profiles f where f.id = v_profile and f.data_origin <> 'live') then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'data_origin';
  end if;

  if jsonb_typeof(v_close) = 'string' then
    begin
      v_close_at := v_close #>> '{}';
    exception when others then
      raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'versions';
    end;
  elsif v_close is distinct from 'null'::jsonb then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'versions';
  end if;
  if p_input #> '{packet,application}' is distinct from jsonb_build_object('id', v_app.id, 'workspaceId', v_app.workspace_id, 'opportunityId', v_o.id)
     or (p_input -> 'opportunity') - 'closeAt' is distinct from private.grant_writer_header(v_o) - 'closeAt'
     or v_close_at is distinct from v_o.close_at
     or not exists (select 1 from public.grant_ai_drafting_scope(v_app.id) g
                    where p_input #> '{packet,aiUse,scope}' = to_jsonb(g.scope)
                      and p_input #> '{packet,aiUse,ruleId}' = coalesce(to_jsonb(g.rule_id), 'null'::jsonb))
     or not private.grant_writer_research_current(v_app.id, p_input) then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'versions';
  end if;

  select c.agency_id into v_agency from public.clients c where c.id = v_app.client_id;
  v_known := private.grant_known_fact_ids(
    (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from public.grant_facts f where f.workspace_id = v_app.workspace_id), current_date);
  v_bad := array(
    with vis as (select i.* from public.grant_profile_visible_items(v_profile, v_agency) i),
    r as (
      select w.ref_key, w.kind, w.claim_type, w.usable_for, w.text_hash,
             case when w.ref_key ~ '^[a-z]+:-?[0-9]{1,18}$' then split_part(w.ref_key, ':', 2)::bigint end as id
      from private.grant_writer_refs_of(p_input) w
    )
    select r.ref_key
    from r left join lateral (
      select 'verified_fact', 'fact', concat_ws(E'\n', f.claim, f.quote)
      from public.grant_facts f
      where r.kind = 'fact' and f.id = r.id and f.workspace_id = v_app.workspace_id and f.state = 'confirmed'
        and (f.valid_until is null or f.valid_until >= current_date) and not private.grant_fact_evidence_gone(f)
        and not exists (select 1 from public.grant_facts n where n.workspace_id = f.workspace_id and n.supersedes_id = f.id)
        and (f.field_key is null or f.id = any (v_known))
      union all
      select 'verified_fact', 'fact', f.explanation
      from public.grant_eligibility_findings f
      where r.kind = 'finding' and f.id = r.id and f.workspace_id = v_app.workspace_id and f.check_id = v_app.latest_check_id
      union all
      select 'official_requirement', 'fact',
             concat_ws(E'\n', q.requirement_text, (select i.quote from vis i where i.id = q.profile_item_id and i.section_id is not null))
      from public.grant_requirements q
      where r.kind = 'requirement' and q.id = r.id and q.opportunity_id = v_o.id and (q.owner_agency_id is null or q.owner_agency_id = v_agency)
        and q.review_state = 'approved' and (q.origin = 'source_field' or q.approved_hash = v_o.content_hash)
      union all
      select i.claim_type, case when i.claim_type = 'official_requirement' then 'fact' else 'basis_only' end,
             concat_ws(E'\n', i.text, case when i.section_id is not null then i.quote end)
      from vis i
      where r.kind = 'item' and i.id = r.id
      union all
      -- refs.ts claimUse (ruling T2-d)
      select c.claim_type,
             case when c.claim_type in ('historical_pattern', 'missing_evidence') then 'basis_only' when c.section = 'objectives' then 'plan'
                  when c.claim_type in ('verified_fact', 'official_requirement') then 'fact' else 'basis_only' end,
             concat_ws(E'\n', c.text, (select string_agg(x.quote, E'\n' order by x.id) from public.grant_brief_claim_refs x
                                       where x.claim_id = c.id and x.kind = 'section'))
      from public.grant_brief_claims c
      where r.kind = 'claim' and c.id = r.id and c.workspace_id = v_app.workspace_id and c.removed_at is null
        and p_input #> '{packet,strategy,briefId}' = to_jsonb(c.brief_id)
      union all
      select 'verified_fact', 'fact', concat_ws(E'\n', w.title, w.recipient_name, w.amount_obligated_cents::text, to_char(w.award_date, 'YYYY-MM-DD'))
      from public.grant_awards w
      where r.kind = 'award' and w.id = r.id
        and exists (select 1 from public.grant_award_links l where l.award_id = w.id and l.opportunity_id = v_o.id
                      and (l.owner_agency_id is null or l.owner_agency_id = v_agency))
      union all
      select case when p.example then 'document' else 'official_requirement' end, case when p.example then 'document' else 'fact' end,
             case when p.example then coalesce(s.text, '') when p.guidance then concat_ws(E'\n', s.heading, s.text) else '' end
      from public.grant_knowledge_sections s
      join public.grant_knowledge_items k on k.id = s.item_id
      cross join lateral (
        select exists (select 1 from jsonb_array_elements(coalesce(p_input #> '{packet,guidance,examples}', '[]')) e
                       where e -> 'sectionId' = to_jsonb(s.id)) as example,
               exists (select 1 from jsonb_array_elements(coalesce(p_input #> '{packet,guidance,sections}', '[]')) e
                       where e -> 'id' = to_jsonb(s.id)) as guidance) p
      where r.kind = 'section' and s.id = r.id and private.grant_knowledge_retrievable(k, v_agency) and k.superseded_by is null
        and (k.opportunity_id is null or k.opportunity_id = v_o.id)
      union all
      select 'document', 'document', ''
      from public.grant_documents d
      where r.kind = 'document' and d.id = r.id and d.workspace_id = v_app.workspace_id
    ) x (claim_type, usable_for, text) on true
    where x.text is null
       or (r.claim_type, r.usable_for, r.text_hash)
          is distinct from (x.claim_type, x.usable_for, encode(sha256(convert_to(normalize(x.text, NFC), 'UTF8')), 'hex'))
    order by r.ref_key);
  if cardinality(v_bad) > 0 then
    raise exception 'The research for this application is not ready for writing.'
      using errcode = 'GR100', hint = 'refs', detail = array_to_string(v_bad, ',');
  end if;
end;
$$;
revoke execute on function private.grant_writer_input_check(bigint, jsonb) from public, anon, authenticated, service_role;
