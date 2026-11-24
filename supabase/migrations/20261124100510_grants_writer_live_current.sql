-- Grant writer Phase 4 Task 26b (rulings S3-b, S3-d, S3-e, S3-g; contract §8.2): the currency of a stored phase3 input follows what Phase 3's
-- packet sends and what it re-reads before each section is written (docs/grants/phase-4-contract-additions.md). Each function re-created here
-- carries its newest body with only the changes named, and keeps its security settings and revokes.
--  * private.grant_writer_cut_words and private.grant_writer_quoted_under: the twins of Phase 3's cutWords and quotedUnder
--    (src/lib/grants/handoff/packet.ts): a quoted field whole, cut to the words its record's licence allows (marked "…"), or null when quoting
--    or model processing is banned, on the client's day. The licence rules are private.grant_knowledge_allows's (Phase 3's twin of
--    licenceAllows) with its current_date swapped for the client's day, so the answer is the builder's.
--  * private.grant_writer_research_current (from 20261124100500), against Phase 3's builder (getWriterPacket, packetIsCurrent):
--      - assessVersion: the assessment the builder shows (the application's newest, shown while latest_assessment_id is set and it is of the
--        current check: assessmentShown), else 'none'. 20261124100500 read latest_assessment_id's row, and answered false for 'none'.
--      - the AI gate: public.grant_ai_drafting_scope's scope and rule id, beside its rule (ruling S3-d).
--      - aiUse.disclosureText: the join of every fresh disclosure rule's wording (public.grant_packet_flags' disclosure_rule_ids, in id
--        order), each cut to its source's licence on the client's day, the nulls left out, by a blank line; null when none is left. 20261124100500
--        compared the gate's own rule's wording, which a packet with two rules or a cut wording never carries.
--    engineVersion (the current check's row), checkId, opportunityHash, profileInputsHash and briefInputsHash are unchanged: the builder
--    reads the same rows. private.grant_writer_input_check calls this function, so the take's check follows too.
--  * private.grant_writer_input_current (from 20261124100500): (c) every guidance section the input holds (an example's sectionId, a guidance
--    section's id) is still one Phase 3's getSection returns: its item in grant_packet_flags' retrievable_item_ids (not superseded, reviewed,
--    licence in term, as Phase 3 reads them), and its licence in term on the client's day as well (ruling S3-e).
--  * private.grant_writer_input_check (from 20261124100500): a knowledge section's text is the text the builder sends (textOf): none where its
--    item's licence bans quoting or model processing on the client's day (private.grant_writer_usable_words). 20261124100500 hashed the stored text,
--    so a guidance section whose licence withholds its text was refused (found on the live packet). Its fact rules keep current_date: Task
--    26c moves them to the client's day (ruling S3-e).
--  * private.grant_writer_refs_of (from 20261124100480): an example with no section (a link_only item, never fetched) is no ref.
--  * public.grant_writer_input_current(p_client_id, p_input_id) (ruling S3-g): the worker's question (inputCurrent with a ScopedDb: the
--    service role may not read the packet's flags), answered by the private function for an input of p_client_id, false for any other.
--    Service role only.
-- Fix round 1 (rulings T26b-a to T26b-d; review I1, I2, M1 to M3; task-26b-round1-findings.md), edited in place:
--  * research_current takes the packet flags as an argument (computed once by each caller) and adds Phase 3's blocks the versions do not show
--    (T26b-a), the disclosures' rule list (M1), and the flags' disclosure rules through private.grant_writer_disclosure_rule_ids (M2);
--  * input_current reads the flags only for a phase3 input (M3) and compares each guidance section's maxQuoteWords with the words its licence
--    allows now (I1);
--  * grant_plan_build, grant_writer_hand_checks and grant_writer_points take a rule with no typed value as a hand check (T26b-c).
-- Phase 3's helpers called here (grant_packet_flags, grant_ai_drafting_scope) keep their own current_date; every date test written here uses
-- the client's day, (now() at time zone clients.timezone)::date, as Phase 3's SQL computes it. inputCurrent
-- (src/lib/grants/writer/contract/currency.ts) is the TypeScript twin; tests/integration/grants/writer-contract.test.ts holds the two equal.

-- cutWords: p_text cut to p_max whitespace-separated words (null: whole; 0: none), "…" joined to the last word. The class is JavaScript's
-- \s, so the words are the ones text.split(/\s+/) gives.
create function private.grant_writer_cut_words(p_text text, p_max int) returns text
language sql immutable set search_path = ''
as $$
  select case when p_text is null or p_max = 0 then null
              when p_max is null or cardinality(w.a) <= p_max then p_text
              else array_to_string(w.a[1:p_max], ' ') || '…' end
  from (select array_remove(regexp_split_to_array(p_text, '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'), '') as a) w
$$;
revoke execute on function private.grant_writer_cut_words(text, int) from public, anon, authenticated, service_role;

-- usableQuoteWords: the most words of item k the writer may print on p_today: null for no limit, 0 for none. Model processing and quoting
-- must both be allowed, then the item's own limit.
create function private.grant_writer_usable_words(k public.grant_knowledge_items, p_today date) returns int
language sql stable set search_path = ''
as $$
  select case when (k.licence_expires_on is null or k.licence_expires_on >= p_today)
                   and private.grant_knowledge_allows(jsonb_populate_record(k, '{"licence_expires_on": null}'), 'model_processing')
                   and private.grant_knowledge_allows(jsonb_populate_record(k, '{"licence_expires_on": null}'), 'quote')
              then k.max_quote_words else 0 end
$$;
revoke execute on function private.grant_writer_usable_words(public.grant_knowledge_items, date) from public, anon, authenticated, service_role;

-- quotedUnder: p_text under item k's licence on p_today.
create function private.grant_writer_quoted_under(p_text text, k public.grant_knowledge_items, p_today date) returns text
language sql stable set search_path = ''
as $$
  select private.grant_writer_cut_words(p_text, private.grant_writer_usable_words(k, p_today))
$$;
revoke execute on function private.grant_writer_quoted_under(text, public.grant_knowledge_items, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- currency (contract §8.2)

-- Fix round 1 (review M2): grant_packet_flags' disclosure_rule_ids, every fresh disclosure rule's id (asked of Phase 3 as contract row A10;
-- disclosureRuleIds in src/lib/grants/writer/contract/currency.ts is the TypeScript twin). Null when the list is missing or holds anything
-- but whole numbers: the callers then answer not current.
create function private.grant_writer_disclosure_rule_ids(p_flags jsonb) returns bigint[]
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p_flags -> 'disclosure_rule_ids') = 'array'
                   and not exists (select 1 from jsonb_array_elements(p_flags -> 'disclosure_rule_ids') e
                                   where jsonb_typeof(e) <> 'number' or e::text !~ '^[0-9]{1,18}$')
              then array(select e::text::bigint from jsonb_array_elements(p_flags -> 'disclosure_rule_ids') e) end
$$;
revoke execute on function private.grant_writer_disclosure_rule_ids(jsonb) from public, anon, authenticated, service_role;

-- Ruling T26b-a: the stages in which an approved brief is in force, as BRIEF_IN_FORCE in Phase 3's src/lib/grants/guide/steps.ts lists them
-- (tests/integration/grants/writer-contract.test.ts holds the two equal).
create function private.grant_writer_brief_in_force() returns text[]
language sql immutable set search_path = ''
as $$
  select array['strategy_approval', 'drafting', 'internal_review', 'client_review', 'ready_to_submit']
$$;
revoke execute on function private.grant_writer_brief_in_force() from public, anon, authenticated, service_role;

-- As 20261124100500, now with p_flags, the application's public.grant_packet_flags, read once here (fix round 1, I2); new in Task 26b:
-- assessVersion as the builder shows it, the gate's scope and rule id, and the fresh disclosure rules' join (the top of this file); new in
-- fix round 1:
--  * ruling T26b-a: the blocks of Phase 3's packetBlock the versions do not show, each from the rows Phase 3's guide reads (guideSnapshotOf,
--    currentBriefs): the grant is live and not closed (private.grant_application_closed, GR006's rule, which the guide's closedOn twins); the
--    brief the guide reads (the newest ready, approved or stale one, with no newer one building) is the packet's, approved, Proceed and not
--    test data, and the application's stage keeps it in force (private.grant_writer_brief_in_force); and the disclosure is reviewed wherever
--    the grant may cover the agency's services (the flags' may_cover_services and disclosure_reviewed). The approved brief compare of 20261124100500
--    becomes the guide's brief compare.
--  * M1: the input's disclosures list the fresh rules the builder sends (a rule with its source joined), in id order, so a new rule whose
--    wording its licence withholds makes the input not current too.
--  * M2: the fresh rules come from private.grant_writer_disclosure_rule_ids; a list missing or malformed is not current.
-- Otherwise as 20261124100500: true only when every versions field still equals its row and the funder's AI rule and its disclosure wording are the
-- ones the input froze. False for an application that does not exist. Read-only. Fields are compared as JSON values, so a field of the
-- wrong type is unequal, never a cast error.
create function private.grant_writer_research_current(p_application_id bigint, p_input jsonb, p_flags jsonb) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce((
    select v -> 'opportunityHash' = to_jsonb(o.content_hash)
       and a.eligibility_decision = 'eligible'
       and v -> 'checkId' = to_jsonb(a.latest_check_id)
       and v -> 'engineVersion' = to_jsonb(c.engine_version)
       and v -> 'assessVersion' = to_jsonb(case when a.latest_check_id is not null and a.latest_assessment_id is not null
                                                     and s.eligibility_check_id = a.latest_check_id then s.engine_version else 'none' end)
       -- T26b-a: the brief the guide reads, in force, Proceed, live; no newer one building; the grant live and open; the disclosure reviewed
       and b.status = 'approved' and p_input #> '{packet,strategy,briefId}' = to_jsonb(b.id) and v -> 'briefInputsHash' = to_jsonb(b.inputs_hash)
       and b.recommendation = 'proceed' and not b.test_data and n.status <> 'building'
       and a.stage = any (private.grant_writer_brief_in_force())
       and o.data_origin = 'live' and not coalesce(private.grant_application_closed(a.id), true)
       and not ((fl.f ->> 'may_cover_services')::boolean and not (fl.f ->> 'disclosure_reviewed')::boolean)
       and private.grant_profile_approved(f.id, k.agency_id)
       and v -> 'profileInputsHash' = to_jsonb(f.inputs_hash)
       and p_input #> '{packet,aiUse,rule}' = to_jsonb(g.rule)
       and p_input #> '{packet,aiUse,scope}' = to_jsonb(g.scope)
       and p_input #> '{packet,aiUse,ruleId}' = coalesce(to_jsonb(g.rule_id), 'null'::jsonb)
       and dr.ids is not null
       and p_input #> '{packet,aiUse,disclosureText}' = coalesce(to_jsonb(d.text), 'null'::jsonb)
       and jsonb_path_query_array(p_input, '$.packet.aiUse.disclosures[*].ruleId') = d.sent
    from public.grant_applications a
    join public.clients k on k.id = a.client_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    cross join lateral (select p_flags as f) fl
    cross join lateral (select private.grant_writer_disclosure_rule_ids(fl.f) as ids) dr
    left join public.grant_eligibility_checks c on c.id = a.latest_check_id
    -- the assessment the builder reads: the application's newest
    left join lateral (select s.engine_version, s.eligibility_check_id from public.grant_assessments s where s.application_id = a.id
                       order by s.id desc limit 1) s on true
    -- the brief the guide reads (currentBriefs): the newest built one, and the newest of all
    left join lateral (select b.id, b.status, b.inputs_hash, b.recommendation, b.test_data from public.grant_strategy_briefs b
                       where b.application_id = a.id and b.status in ('ready', 'approved', 'stale') order by b.version desc limit 1) b on true
    left join lateral (select b.status from public.grant_strategy_briefs b where b.application_id = a.id order by b.version desc limit 1) n on true
    left join public.grant_funder_profiles f on f.id = public.grant_profile_current(a.opportunity_id)
    cross join lateral public.grant_ai_drafting_scope(a.id) g
    cross join lateral (
      select string_agg(t.text, E'\n\n' order by t.id) filter (where t.text is not null) as text, coalesce(jsonb_agg(t.id order by t.id), '[]') as sent
      from (select r.id, private.grant_writer_quoted_under(r.disclosure_text, i, (now() at time zone k.timezone)::date) as text
            from public.grant_ai_use_rules r join public.grant_knowledge_items i on i.id = r.item_id
            where r.id = any (dr.ids)) t) d
    cross join lateral (select p_input #> '{packet,versions}' as v) x
    where a.id = p_application_id), false)
$$;
revoke execute on function private.grant_writer_research_current(bigint, jsonb, jsonb) from public, anon, authenticated, service_role;

-- As 20261124100500's two-argument function, which private.grant_writer_input_check calls: the application's packet flags, read once, then
-- the function above.
create or replace function private.grant_writer_research_current(p_application_id bigint, p_input jsonb) returns boolean
language sql stable set search_path = ''
as $$
  select private.grant_writer_research_current(p_application_id, p_input, public.grant_packet_flags(p_application_id))
$$;
revoke execute on function private.grant_writer_research_current(bigint, jsonb) from public, anon, authenticated, service_role;

-- As 20261124100500; new: (c), every guidance section the input holds is still retrievable for the application's agency on the client's day
-- (the top of this file), and (fix round 1, I1) the words the input may quote from it (maxQuoteWords) are the ones its licence allows now
-- (private.grant_writer_usable_words, the twin of usableQuoteWords); fix round 1: the packet flags are read once, and only for a phase3
-- input (I2, M3). Otherwise as 20261124100500: no newer input supersedes it, and, for origin phase3, its research is the application's now
-- (private.grant_writer_research_current); a fixture input is current while nothing supersedes it, the same answer as inputCurrent. False
-- for an input that does not exist. Read-only.
create or replace function private.grant_writer_input_current(p_input_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce((
    select i.superseded_at is null
       and (i.origin = 'fixture'
            or (select private.grant_writer_research_current(i.application_id, i.packet, fl.f)
                       and not exists (
                         select 1
                         from (select e -> 'sectionId' as id, e -> 'maxQuoteWords' as words
                               from jsonb_array_elements(coalesce(i.packet #> '{packet,guidance,examples}', '[]')) e
                               where e -> 'sectionId' <> 'null'::jsonb
                               union all
                               select e -> 'id', e -> 'maxQuoteWords' from jsonb_array_elements(coalesce(i.packet #> '{packet,guidance,sections}', '[]')) e) h
                         where not exists (
                           select 1 from public.grant_knowledge_sections s join public.grant_knowledge_items k on k.id = s.item_id
                           where jsonb_typeof(h.id) = 'number' and h.id #>> '{}' ~ '^-?[0-9]{1,18}$' and s.id = (h.id #>> '{}')::bigint
                             and (fl.f -> 'retrievable_item_ids') @> to_jsonb(k.id)
                             and (k.licence_expires_on is null or k.licence_expires_on >= (now() at time zone c.timezone)::date)
                             and h.words = coalesce(to_jsonb(private.grant_writer_usable_words(k, (now() at time zone c.timezone)::date)), 'null'::jsonb)))
                from (select public.grant_packet_flags(i.application_id) as f) fl))
    from public.grant_writer_inputs i
    join public.grant_applications a on a.id = i.application_id
    join public.clients c on c.id = a.client_id
    where i.id = p_input_id), false)
$$;
revoke execute on function private.grant_writer_input_current(bigint) from public, anon, authenticated, service_role;

-- Ruling S3-g: the worker's currency of input p_input_id, which must be p_client_id's (a ScopedDb names its client); false for any other
-- input. Service role only.
create function public.grant_writer_input_current(p_client_id bigint, p_input_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select private.grant_writer_input_current(i.id) from public.grant_writer_inputs i where i.id = p_input_id and i.client_id = p_client_id),
                  false)
$$;
revoke execute on function public.grant_writer_input_current(bigint, bigint) from public, anon, authenticated;
grant execute on function public.grant_writer_input_current(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- ruling T26b-c: a rule with no typed value is checked by hand

-- As 20261124100370; new: a hand check's reason may be no_typed_value (skeleton.ts: a submission or budget rule the research stored no
-- typed value for). Otherwise as 20261124100370.
create or replace function public.grant_plan_build(p_proposal_id bigint, p_skeleton jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals := private.grant_plan_proposal(p_proposal_id);
  v_before int;
  v_n int;
  v_me uuid := (select auth.uid());
begin
  if exists (select 1 from public.grant_proposal_sections s where s.proposal_id = v_p.id and s.current_version_id is not null) then
    raise exception 'Some sections already have text, so the plan cannot be built again. Edit it instead.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_skeleton) is distinct from 'object'
     or not private.grant_json_texts(p_skeleton -> 'unplacedCriteria', 200, 100)
     or jsonb_typeof(p_skeleton -> 'handChecks') is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_skeleton -> 'handChecks') = 'array' then p_skeleton -> 'handChecks' else '[]' end) h
                where jsonb_typeof(h) <> 'object' or h ->> 'reason' is null or h ->> 'reason' not in ('unknown_unit', 'no_matching_section', 'second_limit', 'no_typed_value')) then
    raise exception 'This plan is not in the expected form.' using errcode = '22023';
  end if;
  perform private.grant_plan_sections_check(v_p.input_id, p_skeleton -> 'sections');
  perform private.grant_plan_refs_require(v_p.input_id,
    array(select jsonb_array_elements_text(p_skeleton -> 'unplacedCriteria')) || array(select h ->> 'refKey' from jsonb_array_elements(p_skeleton -> 'handChecks') h));

  select count(*) into v_before from public.grant_proposal_sections s where s.proposal_id = v_p.id;
  delete from public.grant_proposal_sections s where s.proposal_id = v_p.id;
  insert into public.grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, required, source_ref_keys,
                                              criterion_ref_keys, limit_kind, limit_value, limit_ref_key, word_budget)
  select v_p.client_id, v_p.workspace_id, v_p.id, e.n::int, s."sectionKey", s.title, coalesce(s.required, true), s."sourceRefKeys",
         coalesce(s."criterionRefKeys", '{}'), private.grant_writer_limit(v_p.input_id, s."limit" ->> 'refKey') ->> 'kind',
         (private.grant_writer_limit(v_p.input_id, s."limit" ->> 'refKey') ->> 'value')::int, s."limit" ->> 'refKey', nullif(s."wordBudget", 'null')
  from jsonb_array_elements(p_skeleton -> 'sections') with ordinality e (v, n),
    jsonb_to_record(e.v) s ("sectionKey" text, title text, required boolean, "sourceRefKeys" text[], "criterionRefKeys" text[], "limit" jsonb,
                            "wordBudget" jsonb);
  get diagnostics v_n = row_count;
  update public.grant_proposals p
  set plan_unplaced = coalesce((select jsonb_agg(jsonb_build_object('refKey', u.k, 'note', null) order by u.n)
                                from jsonb_array_elements_text(p_skeleton -> 'unplacedCriteria') with ordinality u (k, n)), '[]'),
      plan_hand_checks = coalesce((select jsonb_agg(jsonb_build_object('refKey', h ->> 'refKey', 'reason', h ->> 'reason') order by n)
                                   from jsonb_array_elements(p_skeleton -> 'handChecks') with ordinality x (h, n)), '[]'),
      plan_confirmed_by = null, plan_confirmed_at = null, plan_hash = null, plan_changed_refs = '[]'
  where p.id = v_p.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_plan.build',
    'grant_proposal', v_p.id::text, jsonb_build_object('sections', v_before, 'confirmed', v_p.plan_confirmed_at is not null),
    jsonb_build_object('sections', v_n, 'unplaced', jsonb_array_length(p_skeleton -> 'unplacedCriteria'),
                       'hand_checks', jsonb_array_length(p_skeleton -> 'handChecks')), v_me);
end;
$$;
revoke execute on function public.grant_plan_build(bigint, jsonb) from public, anon;
grant execute on function public.grant_plan_build(bigint, jsonb) to authenticated;

-- As 20261124100450; new: a submission rule with no typed value is a format:item:<id> hand check, as exportFormat makes it (it may be a
-- format rule). Otherwise as 20261124100450.
create or replace function private.grant_writer_hand_checks(p_proposal_id bigint) returns text[]
language sql stable set search_path = ''
as $$
  select array(select 'plan:' || (e.v ->> 'refKey') from jsonb_array_elements(p.plan_hand_checks) with ordinality e (v, n) order by e.n)
      || array(select 'format:item:' || (r.v ->> 'id')
               from jsonb_array_elements(coalesce(i.packet #> '{packet,requirements,submission}', '[]')) with ordinality r (v, n)
               where r.v #>> '{value,kind}' = 'format' or r.v -> 'value' = 'null'::jsonb order by r.n)
      || array(select 'pages:' || s.id from public.grant_proposal_sections s
               where s.proposal_id = p.id and s.limit_kind = 'pages' and s.limit_value is not null and s.limit_ref_key is not null order by s.position, s.id)
  from public.grant_proposals p join public.grant_writer_inputs i on i.id = p.input_id
  where p.id = p_proposal_id
$$;

-- As 20261124100450; new: a budget rule with no typed value is read by its statement's words, and cost share is matched as
-- professionalPoints matches it now (cost.?shar|match). Otherwise as 20261124100450.
create or replace function private.grant_writer_points(p_proposal_id bigint) returns text[]
language plpgsql stable set search_path = ''
as $$
declare
  v_p public.grant_proposals;
  v_packet jsonb;
  v_opportunity bigint;
  v_funders bigint[];
  v_budget bigint;
  v_rules text[];
  v_out text[] := '{}';
begin
  select p.* into v_p from public.grant_proposals p where p.id = p_proposal_id;
  select i.packet into v_packet from public.grant_writer_inputs i where i.id = v_p.input_id;
  select a.opportunity_id into v_opportunity from public.grant_applications a where a.id = v_p.application_id;
  v_funders := public.grant_funder_chain(public.grant_funder_of(v_opportunity));
  select b.id into v_budget from public.grant_budgets b where b.proposal_id = v_p.id and b.current;
  -- fix round 1 (T26b-c): a rule with no typed value is read by its statement's words
  v_rules := array(select case when r.v -> 'value' = 'null'::jsonb then lower(coalesce(r.v ->> 'text', '')) else coalesce(r.v #>> '{value,kind}', '') end
                   from jsonb_array_elements(coalesce(v_packet #> '{packet,requirements,budgetRules}', '[]')) r (v));

  if v_budget is not null then v_out := array_append(v_out, 'budget'); end if;
  if coalesce(cardinality(v_funders), 0) = 0
     or exists (select 1 from public.grant_funders f where f.id = any (v_funders) and f.kind in ('federal_agency', 'federal_subagency')) then
    v_out := array_append(v_out, 'federal');
  end if;
  if v_packet #>> '{opportunity,costSharing}' = 'true' or exists (select 1 from unnest(v_rules) k where k ~ '(cost.?shar|match)') then
    v_out := array_append(v_out, 'cost_share');
  end if;
  if exists (select 1 from public.grant_budget_lines l where l.budget_id = v_budget and l.category = 'indirect')
     or exists (select 1 from unnest(v_rules) k where k ~ 'indirect') then
    v_out := array_append(v_out, 'indirect');
  end if;
  if coalesce(v_packet #>> '{opportunity,funderName}', '') ~* '\y(nih|nsf)\y|national institutes? of health|national science foundation' then
    v_out := array_append(v_out, 'nih_nsf');
  end if;
  if (select s.rule from public.grant_ai_drafting_scope(v_p.application_id) s) is distinct from 'allowed' then v_out := array_append(v_out, 'ai_rule'); end if;
  if exists (select 1 from public.grant_review_findings f
             where f.review_id = (select r.id from public.grant_reviews r where r.proposal_id = v_p.id and r.status = 'done' order by r.round_no desc limit 1)
               and f.severity = 'human_judgement') then
    v_out := array_append(v_out, 'human_judgement');
  end if;
  if cardinality(private.grant_writer_hand_checks(v_p.id)) > 0 then v_out := array_append(v_out, 'hand_checks'); end if;
  if v_packet #>> '{packet,strategy,professionalReview}' = 'waived' then v_out := array_append(v_out, 'strategy_waived'); end if;
  return v_out;
end;
$$;
revoke execute on function private.grant_writer_hand_checks(bigint), private.grant_writer_points(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the take's checks (S-M1, the second lock)

-- As 20261124100500; new: a knowledge section's text as the builder sends it (the top of this file). Otherwise as 20261124100500; its words there hold.
create or replace function private.grant_writer_input_check(p_application_id bigint, p_input jsonb) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_o public.grant_opportunities;
  v_agency bigint;
  v_today date;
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

  select c.agency_id, (now() at time zone c.timezone)::date into v_agency, v_today from public.clients c where c.id = v_app.client_id;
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
             case when p.example then coalesce(t.text, '') when p.guidance then concat_ws(E'\n', s.heading, t.text) else '' end
      from public.grant_knowledge_sections s
      join public.grant_knowledge_items k on k.id = s.item_id
      -- the text as Phase 3's builder sends it (textOf): none where the licence bans quoting or model processing on the client's day
      cross join lateral (select case when private.grant_writer_usable_words(k, v_today) = 0 then null else s.text end as text) t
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

-- ---------------------------------------------------------------- the refs walk

-- As 20261124100480; new: an example with no section is no ref (refsOf skips it too). Otherwise as 20261124100480:
-- Every citable row of a stored input (p_packet: the whole WriterInputV1, as grant_writer_inputs.packet holds it), exactly as refsOf in
-- src/lib/grants/writer/contract/refs.ts lists them: the same walk order, keys, kinds, claim types, labels (300 characters), texts, hashes
-- and usable_for, and a key met again keeps its first ref. tests/integration/grants/writer-seed.test.ts proves the two equal on every
-- fixture. Walk: facts, findings, requirements, items, claims (in the brief's section order), awards, examples, guidance sections, the
-- sections only a citation names, documents. A ref's text is its parts one per line, nulls left out (refsOf's lines()).
create or replace function private.grant_writer_refs_of(p_packet jsonb)
returns table (ref_key text, kind text, claim_type text, label text, text text, text_hash text, usable_for text)
language sql immutable set search_path = ''
as $$
  with p as (select p_packet -> 'packet' as j),
  -- every profile item, in refsOf's itemsOf order
  items as (
    select i.v, row_number() over (order by l.n, i.n) as n
    from p,
      lateral (values (1, p.j #> '{requirements,submission}'), (2, p.j #> '{requirements,instructions}'), (3, p.j #> '{requirements,budgetRules}'),
                      (4, case when p.j #> '{rubric,published}' = 'true'::jsonb then p.j #> '{rubric,criteria}' else jsonb_build_array(p.j #> '{rubric,note}') end),
                      (5, p.j #> '{funder,mission}'), (6, p.j #> '{funder,priorities}'), (7, p.j #> '{funder,purpose}'), (8, p.j #> '{funder,restrictions}'),
                      (9, p.j #> '{funder,reviewerGuidance}'), (10, p.j #> '{funder,outcomes}'), (11, p.j #> '{funder,analysis}'),
                      (12, p.j #> '{awards,patterns}')) l (n, list),
      lateral jsonb_array_elements(case when jsonb_typeof(l.list) = 'array' then l.list else '[]' end) with ordinality i (v, n)
  ),
  -- every brief claim with its section, in the brief's section order (BRIEF_SECTION_KEYS)
  claims as (
    select c.v, s.key as section, row_number() over (order by s.n, c.n) as n
    from p,
      unnest(array['eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses', 'missing_evidence', 'objectives',
                   'positioning', 'budget', 'risks', 'recommendation']) with ordinality s (key, n),
      lateral jsonb_array_elements(coalesce(p.j #> array['strategy', 'sections', s.key], '[]')) with ordinality c (v, n)
  ),
  -- the citations whose section may be met only here: the AI rule's, the rules', the items' and the claims'
  cites as (
    select t.c, row_number() over (order by t.g, t.n1, t.n2) as n
    from (select 1 as g, 0::bigint as n1, 0::bigint as n2, p.j #> '{aiUse,citation}' as c from p
          union all
          select 2, r.n, 0, r.v -> 'citation' from p, jsonb_array_elements(coalesce(p.j #> '{requirements,rules}', '[]')) with ordinality r (v, n)
          union all
          select 3, i.n, 0, i.v -> 'citation' from items i
          union all
          select 4, c.n, x.n, x.v from claims c, jsonb_array_elements(coalesce(c.v -> 'citations', '[]')) with ordinality x (v, n)) t
    where jsonb_typeof(t.c) = 'object'
  ),
  walk as (
    select 1 as g, f.n, 'fact' as kind, f.v ->> 'id' as id, f.v ->> 'claim_type' as claim_type, f.v ->> 'claim' as label,
           concat_ws(E'\n', f.v ->> 'claim', f.v ->> 'quote') as text, 'fact' as usable_for
    from p, jsonb_array_elements(coalesce(p.j #> '{client,facts}', '[]')) with ordinality f (v, n)
    union all
    select 2, f.n, 'finding', f.v ->> 'id', f.v ->> 'claim_type', f.v ->> 'text', f.v ->> 'text', 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{eligibility,findings}', '[]')) with ordinality f (v, n)
    union all
    select 3, r.n, 'requirement', r.v ->> 'id', r.v ->> 'claim_type', r.v ->> 'text', concat_ws(E'\n', r.v ->> 'text', r.v #>> '{citation,quote}'), 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{requirements,rules}', '[]')) with ordinality r (v, n)
    union all
    select 4, i.n, 'item', i.v ->> 'id', i.v ->> 'claim_type', i.v ->> 'text', concat_ws(E'\n', i.v ->> 'text', i.v #>> '{citation,quote}'),
           case when i.v ->> 'claim_type' = 'official_requirement' then 'fact' else 'basis_only' end
    from items i
    union all
    -- spec §8, ruling T2-d (refs.ts claimUse): patterns and gaps support nothing; an objectives claim supports a plan sentence; any other
    -- goes by its label
    select 5, c.n, 'claim', c.v ->> 'id', c.v ->> 'claim_type', c.v ->> 'text',
           (select string_agg(x.t, E'\n' order by x.o)
            from (select c.v ->> 'text' as t, 0::bigint as o
                  union all
                  select q.v ->> 'quote', q.n from jsonb_array_elements(coalesce(c.v -> 'citations', '[]')) with ordinality q (v, n)) x),
           case when c.v ->> 'claim_type' in ('historical_pattern', 'missing_evidence') then 'basis_only'
                when c.section = 'objectives' then 'plan'
                when c.v ->> 'claim_type' in ('verified_fact', 'official_requirement') then 'fact'
                else 'basis_only' end
    from claims c
    union all
    select 6, a.n, 'award', a.v ->> 'id', a.v ->> 'claim_type', coalesce(a.v ->> 'title', 'Award record'),
           concat_ws(E'\n', a.v ->> 'title', a.v ->> 'recipientName', a.v ->> 'amountObligatedCents', a.v ->> 'awardDate'), 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{awards,comparables}', '[]')) with ordinality a (v, n)
    union all
    -- examples are read for structure and wording, never cited (spec §10.5); a link_only one has no text (G5), and one with no section (an
    -- item never fetched, Phase 3's note) is no ref at all
    select 7, e.n, 'section', e.v ->> 'sectionId', 'document',
           case when e.v ->> 'heading' is null then e.v ->> 'title' else (e.v ->> 'title') || ': ' || (e.v ->> 'heading') end,
           coalesce(e.v ->> 'text', ''), 'document'
    from p, jsonb_array_elements(coalesce(p.j #> '{guidance,examples}', '[]')) with ordinality e (v, n)
    where e.v ->> 'sectionId' is not null
    union all
    select 8, s.n, 'section', s.v ->> 'id', 'official_requirement',
           case when s.v ->> 'heading' is null then s.v ->> 'title' else (s.v ->> 'title') || ': ' || (s.v ->> 'heading') end,
           concat_ws(E'\n', s.v ->> 'heading', s.v ->> 'text'), 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{guidance,sections}', '[]')) with ordinality s (v, n)
    union all
    select 9, c.n, 'section', c.c ->> 'sectionId', 'official_requirement', c.c ->> 'title', '', 'fact'
    from cites c
    union all
    -- DOC_KIND_LABELS of src/lib/grants/documents.ts
    select 10, d.n, 'document', d.v ->> 'id', 'document',
           concat_ws(', ', case d.v ->> 'kind' when 'business_plan' then 'Business plan' when 'financial_statement' then 'Financial statement'
                                               when 'project_budget' then 'Project budget' when 'registration' then 'Registration'
                                               when 'past_application' then 'Past application' when 'award_notice' then 'Award notice'
                                               when 'impact_report' then 'Impact report' when 'support_letter' then 'Support letter'
                                               when 'reviewer_feedback' then 'Reviewer comments'
                                               when 'other' then 'Other' end,
                     d.v ->> 'docDate'),
           '', 'document'
    from (select x.v, row_number() over (order by x.l, x.n) as n
          from p, lateral (select 1 as l, y.v, y.n from jsonb_array_elements(coalesce(p.j #> '{client,documents}', '[]')) with ordinality y (v, n)
                           union all
                           select 2, y.v, y.n from jsonb_array_elements(coalesce(p.j #> '{client,ownPastApplications}', '[]')) with ordinality y (v, n)) x) d
  ),
  firsts as (
    select distinct on (w.kind, w.id) w.* from walk w order by w.kind, w.id, w.g, w.n
  )
  select f.kind || ':' || f.id, f.kind, f.claim_type, left(f.label, 300), f.text,
         encode(sha256(convert_to(normalize(f.text, NFC), 'UTF8')), 'hex'), f.usable_for
  from firsts f
  order by f.g, f.n
$$;
revoke execute on function private.grant_writer_refs_of(jsonb) from public, anon, authenticated, service_role;
