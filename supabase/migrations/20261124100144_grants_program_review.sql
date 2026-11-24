-- Grant intelligence Phase 3 Task 43b (spec §4.6, §12.2 step 3, §12.3, §17.1 I4; rulings T43b-a to T43b-d, T43a-e; task-43b-carries.md): a staff
-- grant shows Open only with quoted, dated evidence. A deliberate change to Phase 2 behaviour: before it, a staff grant could show Open with no
-- quoted evidence, and re-approval cleared a flag. Each function re-created here carries its newest whole body with only the change named, its
-- security setting, an empty search path, its revokes and its grants.
--  * private.grant_program_evidence (new): what a staff grant's latest check of its official page lacks before it may show Open or Upcoming
--    (the GR039 evidence of grant_program_verify, from 20261124100143), and the date that page was seen.
--  * public.grant_opportunity_review (from 20261124100011): approving a staff grant whose source_status is open or upcoming needs that evidence,
--    in a check later than grant_program_details.flagged_at (GR039), however the grant was entered; the re-check is
--    private.grant_program_recheck_due from the date seen (spec §12.3), and the approval clears the flag. Closed is approved as before.
--  * private.grant_review_notices (from 20261124100018; ruling T43b-d): a rejected staff grant's author is told what its evidence lacked, in plain
--    words, with the link to the program's page (the grant's page, as Task 43a's notices link it).
--  * public.grant_review_counts (from 20261124100131; ruling T43b-b): programs_waiting (staff grants with program details waiting for review),
--    programs_flagged (approved, unretired programs whose page was flagged as changed) and candidates_waiting (leads new or in review). Each item
--    counts once, so the Review page's total stays the menu badge: grants now counts the grants entered by hand without program details, and
--    rechecks leaves out the flagged programs. Owners and admins only (GR004), as Task 43a's notices go to them.
--  * public.grant_brief_save (from 20261124100143; ruling T43a-e): the save carries the funder the build read (funder_id, in the brief's key too,
--    src/lib/grants/research/brief.ts); when grant_funder_of now names another, the brief is saved and marked stale (ruling T42c-d).
--  * public.grant_funder_of is not re-created: Task 43a already falls back to the details' funder (ruling T43b-a).

-- ---------------------------------------------------------------- the evidence an approval reads

-- What the latest check (grant_program_verifications, newest verified_at, then id) of staff grant p_opportunity_id lacks before the grant may
-- show its status: for open or upcoming, a page on its official page's site (the host of official_url, www. ignored; spec §12.4 step 1) with the
-- sentence and the date seen, from a check that found the status the grant now has; for open, the for-profit sentence too; and, while its page
-- is flagged, a check later than the flag. missing lists page, sentence, seen, who and newer (empty: nothing lacks); seen_at is the earliest date
-- one of those official pages was seen, which the re-check counts from. Any other grant or status: nothing lacks, no date. No API role calls it.
create function private.grant_program_evidence(p_opportunity_id bigint, out missing text[], out seen_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_opp public.grant_opportunities;
  v_ver public.grant_program_verifications;
  v_flagged timestamptz;
  v_pages jsonb;
begin
  missing := '{}';
  select * into v_opp from public.grant_opportunities o where o.id = p_opportunity_id;
  if not found or v_opp.source_key <> 'staff' or v_opp.source_status not in ('open', 'upcoming') then
    return;
  end if;
  select * into v_ver from public.grant_program_verifications v where v.opportunity_id = p_opportunity_id order by v.verified_at desc, v.id desc limit 1;
  v_flagged := (select d.flagged_at from public.grant_program_details d where d.opportunity_id = p_opportunity_id);
  v_pages := case when v_ver.status_set = v_opp.source_status then
               (select coalesce(jsonb_agg(e), '[]') from jsonb_array_elements(v_ver.evidence) e
                where private.grant_page_host(btrim(e ->> 'url')) = private.grant_page_host(v_opp.official_url))
             else '[]' end;
  if jsonb_array_length(v_pages) = 0 then
    missing := array_append(missing, 'page');
  end if;
  if not exists (select 1 from jsonb_array_elements(v_pages) e where nullif(btrim(e ->> 'quote'), '') is not null) then
    missing := array_append(missing, 'sentence');
  end if;
  seen_at := (select min((e ->> 'seen_at')::timestamptz) from jsonb_array_elements(v_pages) e
              where nullif(btrim(e ->> 'quote'), '') is not null and e ->> 'seen_at' is not null);
  -- the date belongs to the page with the sentence; a page with a date and no sentence lacks the sentence only
  if seen_at is null and ('sentence' <> all (missing) or not exists (select 1 from jsonb_array_elements(v_pages) e where e ->> 'seen_at' is not null)) then
    missing := array_append(missing, 'seen');
  end if;
  if v_opp.source_status = 'open' and (v_ver.status_set is distinct from 'open' or v_ver.for_profit_quote is null) then
    missing := array_append(missing, 'who');
  end if;
  if v_flagged is not null and (v_ver.id is null or v_ver.verified_at <= v_flagged) then
    missing := array_append(missing, 'newer');
  end if;
end;
$$;
revoke execute on function private.grant_program_evidence(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the approval (I4)

-- As 20261124100011; new (Task 43b, spec §4.6): approving a staff grant whose source_status is open or upcoming needs its latest check's
-- evidence from the official page, later than any flag (private.grant_program_evidence; GR039, its words as grant_program_verify's), and sets
-- its re-check from the date that page was seen (private.grant_program_recheck_due, spec §12.3); an approval with a check later than the flag
-- clears it. Otherwise as before: approval verifies the grant now with a re-check due in 30 days (STALE_STAFF_DAYS; a Closed grant needs no
-- evidence); rejection clears both. 42501 for a record that is public, another agency's or none; GR004 for staff; 22023 for another state or a
-- blank note. Audited with the state before and after.
create or replace function public.grant_opportunity_review(p_id bigint, p_state text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_opp public.grant_opportunities;
  v_missing text[] := '{}';
  v_seen timestamptz;
  v_me uuid := (select auth.uid());
begin
  select o.owner_agency_id into v_agency from public.grant_opportunities o where o.id = p_id;
  if v_agency is null or not private.is_agency_member(v_agency) then
    raise exception 'grant not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_state is null or p_state not in ('approved', 'rejected') then
    raise exception 'A review approves or rejects.' using errcode = '22023';
  end if;
  if nullif(btrim(p_note), '') is null then
    raise exception 'A review needs its note.' using errcode = '22023';
  end if;

  -- for update: grant_program_verify and grant_program_flag lock the grant first too, so no check or flag lands between the test and the write
  select * into v_opp from public.grant_opportunities o where o.id = p_id for update;
  if p_state = 'approved' then
    select e.missing, e.seen_at into v_missing, v_seen from private.grant_program_evidence(p_id) e;
    if cardinality(v_missing) > 0 then
      raise exception 'A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.'
        using errcode = 'GR039';
    end if;
  end if;
  update public.grant_opportunities o
  set review_state = p_state, reviewed_by = v_me, reviewed_at = now(), review_note = btrim(p_note),
      recheck_due = case when p_state <> 'approved' then null
                         when v_seen is not null then private.grant_program_recheck_due(o.source_status, v_seen, o.close_date, o.open_date)
                         else now() + interval '30 days' end,
      last_verified_at = case when p_state = 'approved' and o.data_origin = 'live' then now() end
  where o.id = p_id;
  if p_state = 'approved' then
    -- flagged_at is cleared only by an approval with newer evidence (spec §4.6); a try that could not verify it is no evidence
    update public.grant_program_details d set flagged_at = null, flags = '{}'
    where d.opportunity_id = p_id and d.flagged_at is not null
      and exists (select 1 from public.grant_program_verifications v
                  where v.opportunity_id = p_id and v.verified_at > d.flagged_at and v.status_set <> 'unverifiable');
  end if;
  perform private.audit(v_agency, null, 'grant_opportunity.review', 'grant_opportunity', p_id::text,
    jsonb_build_object('review_state', v_opp.review_state), jsonb_build_object('review_state', p_state, 'note', btrim(p_note)), v_me);
end;
$$;
revoke execute on function public.grant_opportunity_review(bigint, text, text) from public, anon;
grant execute on function public.grant_opportunity_review(bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- who is told (T43b-d)

-- As 20261124100018 (who is told: 20261124100017); new (Task 43b, ruling T43b-d): a rejected staff grant whose evidence lacked something (its
-- status open or upcoming) tells its author what, in plain words, linking to the program's page; any other rejection keeps its words.
create or replace function private.grant_review_notices() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_title text;
  v_missing text[];
  v_words text[];
  v_n int;
begin
  if tg_table_name = 'grant_opportunities' then
    v_title := left(btrim(new.title), 150);
    if tg_op = 'INSERT' then
      perform private.grant_review_notify(new.owner_agency_id, private.grant_agency_admins(new.owner_agency_id),
        'A grant is waiting for review: ' || v_title || '.', '/review', 'grant_review:grant:' || new.id);
    else
      v_missing := (private.grant_program_evidence(new.id)).missing;
      v_words := array(select case m
                                when 'page' then 'the official page'
                                when 'sentence' then case new.source_status when 'open' then 'the sentence that says it is open' else 'the sentence that gives its dates' end
                                when 'seen' then 'the date you saw the page'
                                when 'who' then 'the sentence that says who may apply'
                                when 'newer' then 'a new check of the official page since it was flagged as changed' end
                       from unnest(v_missing) with ordinality x (m, n) order by n);
      v_n := cardinality(v_words);
      perform private.grant_review_notify(new.owner_agency_id, array[new.created_by],
        case when v_n = 0 then v_title || ' was rejected in review. Open it to read the reviewer''s note, then add it again with the correction.'
             else v_title || ' was rejected in review. To show as ' || initcap(new.source_status) || ' it needs '
                  || case when v_n = 1 then v_words[1] else array_to_string(v_words[1:v_n - 1], ', ') || ' and ' || v_words[v_n] end
                  || '. Open the program''s page to read the reviewer''s note.' end,
        '/' || new.id, 'grant_review:grant_rejected:' || new.id);
    end if;
  elsif tg_table_name = 'grant_requirements' then
    v_title := (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = new.opportunity_id);
    perform private.grant_review_notify(new.owner_agency_id, array[new.created_by],
      'A rule you wrote for ' || v_title || ' was rejected. Its requirement review shows why.', '/' || new.opportunity_id || '/requirements',
      'grant_review:rule_rejected:' || new.id);
  else
    v_title := (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = new.opportunity_id);
    perform private.grant_review_notify(new.owner_agency_id, private.grant_agency_admins(new.owner_agency_id),
      'A requirement review is waiting for approval: ' || v_title || '.', '/review', 'grant_review:review:' || new.id);
  end if;
  return null;
exception when others then
  raise warning 'grant_review_notices: % % not reported: %', tg_table_name, new.id, sqlstate;
  return null;
end;
$$;
revoke execute on function private.grant_review_notices() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the Review counts (T43b-b)

-- As 20261124100131; new (Task 43b, ruling T43b-b): programs_waiting, programs_flagged and candidates_waiting (see the top of this file); grants
-- leaves out the programs and rechecks the flagged programs, so each item counts once. Owners and admins only, as before (GR004).
create or replace function public.grant_review_counts(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency bigint;
begin
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id and c.id in (select private.accessible_client_ids());
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  return jsonb_build_object(
    'grants', (select count(*) from public.grant_opportunities o where o.owner_agency_id = v_agency and o.review_state = 'pending'
                 and not exists (select 1 from public.grant_program_details d where d.opportunity_id = o.id)),
    'rules', (select count(*) from public.grant_requirements q join public.grant_opportunities o on o.id = q.opportunity_id
              where q.owner_agency_id = v_agency and q.origin in ('staff', 'document_extract') and o.review_state is distinct from 'rejected'
                and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash))),
    'reviews', (select count(*) from public.grant_requirement_reviews r
                join public.grant_opportunities o on o.id = r.opportunity_id and o.content_hash = r.content_hash
                where r.owner_agency_id = v_agency and r.approved_at is null and o.review_state is distinct from 'rejected'),
    'rechecks', (select count(*) from public.grant_opportunities o
                 where o.owner_agency_id = v_agency and o.review_state = 'approved' and o.recheck_due <= now()
                   and not exists (select 1 from public.grant_program_details d
                                   where d.opportunity_id = o.id and d.flagged_at is not null and d.retired_at is null)),
    'disposals', (select count(*) from public.grant_retention_documents(p_client_id) d where d.due),
    'judgements', (select count(*) from public.grant_judgements_waiting(p_client_id, null)),
    'research_waiting', (select count(*) from public.grant_funder_profiles f join public.grant_opportunities o on o.id = f.opportunity_id
                         where f.status = 'ready' and (o.owner_agency_id is null or o.owner_agency_id = v_agency)
                           and o.review_state is distinct from 'rejected'
                           and not exists (select 1 from public.grant_profile_reviews r
                                           where r.profile_id = f.id and r.owner_agency_id = v_agency and r.approved_at is not null
                                             and r.inputs_hash = f.inputs_hash)
                           and (exists (select 1 from public.grant_profile_reviews r
                                        where r.profile_id = f.id and r.owner_agency_id = v_agency and r.reviewed_at is not null)
                                or exists (select 1 from public.grant_applications a
                                           join public.grant_workspaces w on w.id = a.workspace_id
                                           join public.clients c on c.id = a.client_id
                                           where a.opportunity_id = o.id and c.agency_id = v_agency and private.grant_stage_open(a.stage)
                                             and w.status = 'active' and c.deleted_at is null))),
    'briefs_waiting', (select count(*) from public.grant_strategy_briefs b
                       join public.grant_applications a on a.id = b.application_id
                       join public.grant_workspaces w on w.id = b.workspace_id
                       join public.clients c on c.id = b.client_id
                       where b.status = 'ready' and a.stage = 'strategy_approval' and c.agency_id = v_agency and w.status = 'active'
                         and c.deleted_at is null),
    'knowledge_waiting', (select count(*) from public.grant_knowledge_items i
                          where i.reviewed_at is null and i.licence_status <> 'excluded' and i.superseded_by is null
                            and (i.owner_agency_id = v_agency or (i.owner_agency_id is null and public.is_platform_owner()))),
    'programs_waiting', (select count(*) from public.grant_opportunities o join public.grant_program_details d on d.opportunity_id = o.id
                         where o.owner_agency_id = v_agency and o.review_state = 'pending'),
    'programs_flagged', (select count(*) from public.grant_opportunities o join public.grant_program_details d on d.opportunity_id = o.id
                         where o.owner_agency_id = v_agency and o.review_state = 'approved' and d.flagged_at is not null and d.retired_at is null),
    'candidates_waiting', (select count(*) from public.grant_program_candidates c
                           where c.owner_agency_id = v_agency and c.status in ('new', 'in_review')));
end;
$$;
revoke execute on function public.grant_review_counts(bigint) from public, anon, service_role;
grant execute on function public.grant_review_counts(bigint) to authenticated;

-- ---------------------------------------------------------------- T43a-e: the funder the build read

-- As 20261124100143 (Task 43a fix round 1: the funds words changed while it was built; its comment holds the rest); new (Task 43b, ruling
-- T43a-e): p.funder_id is the grant's funder the build read (grant_funder_of, in the brief's key); when grant_funder_of now names another, the
-- brief is saved and marked stale with "The grant's funder changed while it was built." (ruling T42c-d), its reason joined with the others in one
-- sentence (the earlier ones word for word). A p without funder_id compares none.
create or replace function public.grant_brief_save(p_brief_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_claims jsonb := coalesce(p -> 'claims', '[]');
  v_notes jsonb := coalesce(p -> 'section_notes', '{}');
  v_ids jsonb;
  v_bad text;
  v_numbers jsonb := nullif(p -> 'award_numbers', 'null'::jsonb);
  v_live jsonb;
  v_awards boolean;
  v_facts boolean;
  v_funds boolean;
  v_funder boolean;
  v_parts text[];
  v_reason text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'claims', 'section_notes', 'dropped', 'recommendation_proposed', 'recommendation_cap', 'facts_used', 'awards_used', 'missing_keys',
       'professional_points', 'prompt_version', 'schema_version', 'research_run_id', 'award_numbers', 'funder_id'))
     or jsonb_typeof(coalesce(v_numbers, '{}')) <> 'object'
     or jsonb_typeof(coalesce(p -> 'funder_id', 'null')) not in ('number', 'null')
     or jsonb_typeof(v_claims) <> 'array' or jsonb_typeof(v_notes) <> 'object'
     or jsonb_typeof(p -> 'dropped') is distinct from 'number' or p ->> 'recommendation_cap' is null
     or jsonb_typeof(coalesce(p -> 'facts_used', '[]')) <> 'array' or jsonb_typeof(coalesce(p -> 'awards_used', '[]')) <> 'array'
     or exists (select 1 from unnest(array['missing_keys', 'professional_points']) k
                where jsonb_typeof(coalesce(p -> k, '[]')) <> 'array'
                   or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p -> k) = 'array' then p -> k else '[]' end) x
                              where jsonb_typeof(x) <> 'string'))
     or exists (select 1 from jsonb_array_elements(v_claims) e
                where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'key') is distinct from 'string'
                   or coalesce(e ->> 'origin', '') not in ('code', 'model') or jsonb_typeof(coalesce(e -> 'refs', '[]')) <> 'array'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(e) = 'object' then e else '{}' end) k where k not in (
                        'key', 'section', 'claim_type', 'text', 'origin', 'confidence', 'computed', 'needed_fact_key', 'needed_doc_kind', 'needed_other',
                        'needs', 'refs')))
     or (select count(*) <> count(distinct e ->> 'key') from jsonb_array_elements(v_claims) e)
     or exists (select 1 from jsonb_array_elements(v_claims) e
                cross join jsonb_array_elements(case when jsonb_typeof(e -> 'refs') = 'array' then e -> 'refs' else '[]' end) r
                where jsonb_typeof(r) <> 'object'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(r) = 'object' then r else '{}' end) k
                              where k not in ('kind', 'id', 'quote', 'char_start', 'char_end'))
                   or jsonb_typeof(r -> 'id') is distinct from case when r ->> 'kind' = 'claim' then 'string' else 'number' end
                   or (r ->> 'kind' = 'claim' and (r ->> 'id' = e ->> 'key'
                                                   or not exists (select 1 from jsonb_array_elements(v_claims) o where o ->> 'key' = r ->> 'id'))))
     -- each of the twelve sections has claims or a note saying why it has none, never both
     or exists (select 1 from jsonb_each(v_notes) n
                -- BRIEF_SECTIONS (claims.ts)
                where n.key not in ('eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation')
                   or coalesce(n.value #>> '{}', '') not in ('no_supported_claims', 'all_claims_dropped', 'inputs_missing') or jsonb_typeof(n.value) <> 'string'
                   or exists (select 1 from jsonb_array_elements(v_claims) e where e ->> 'section' = n.key))
     or (select count(distinct e ->> 'section') from jsonb_array_elements(v_claims) e) + (select count(*) from jsonb_object_keys(v_notes)) <> 12 then
    raise exception 'A brief saves its claims with their sources, a reason for each section with none, and its dropped count and cap.'
      using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_claims) e where private.grant_banned_words(e ->> 'text') or private.grant_banned_words(e ->> 'needed_other'))
     or private.grant_banned_words(v_notes::text) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;

  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built is saved, once.' using errcode = '22023';
  end if;

  -- each claim takes its id first, so a claim reference is written with the id of the key it names
  v_ids := (select coalesce(jsonb_object_agg(s.k, nextval(pg_get_serial_sequence('public.grant_brief_claims', 'id'))), '{}')
            from (select e ->> 'key' as k from jsonb_array_elements(v_claims) with ordinality x (e, o) order by o) s);
  insert into public.grant_brief_claims (id, client_id, workspace_id, brief_id, section, position, claim_type, text, origin, confidence, computed,
                                         needed_fact_key, needed_doc_kind, needed_other, needs)
  overriding system value
  select (v_ids ->> (x.e ->> 'key'))::bigint, v_brief.client_id, v_brief.workspace_id, v_brief.id, x.e ->> 'section',
         (row_number() over (partition by x.e ->> 'section' order by x.o) - 1)::int, x.e ->> 'claim_type', x.e ->> 'text', x.e ->> 'origin',
         x.e ->> 'confidence', nullif(x.e -> 'computed', 'null'::jsonb), x.e ->> 'needed_fact_key', x.e ->> 'needed_doc_kind', x.e ->> 'needed_other',
         coalesce(x.e ->> 'needs', 'none')
  from jsonb_array_elements(v_claims) with ordinality x (e, o);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id,
                                             award_id, section_id, ref_claim_id, program_id, quote, char_start, char_end)
  select v_brief.client_id, v_brief.workspace_id, v_brief.id, (v_ids ->> (x.e ->> 'key'))::bigint, r ->> 'kind',
         case when r ->> 'kind' = 'fact' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'finding' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'requirement' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'profile_item' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'award' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'section' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'claim' then (v_ids ->> (r ->> 'id'))::bigint end, case when r ->> 'kind' = 'program' then (r ->> 'id')::bigint end,
         r ->> 'quote', (r ->> 'char_start')::int, (r ->> 'char_end')::int
  from jsonb_array_elements(v_claims) with ordinality x (e, o)
  cross join jsonb_array_elements(coalesce(x.e -> 'refs', '[]')) r;

  -- the first stored claim that does not fit its label, as the brief's agency reads the research; Task 42d: with the numbers the build read
  select x.reason into v_bad
  from (select c.id, private.grant_claim_valid(to_jsonb(c) || jsonb_build_object('award_numbers', v_numbers),
                 coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from public.grant_brief_claim_refs r where r.claim_id = c.id), '[]'),
                 (select k.agency_id from public.clients k where k.id = v_brief.client_id)) as reason
        from public.grant_brief_claims c where c.brief_id = v_brief.id) x
  where x.reason is not null
  order by x.id
  limit 1;
  if v_bad is not null then
    raise exception 'A statement''s sources do not fit its label (%).', v_bad using errcode = '23514';
  end if;

  update public.grant_strategy_briefs b
  set status = 'ready', built_at = now(), section_notes = v_notes, dropped = (p ->> 'dropped')::int,
      recommendation_proposed = p ->> 'recommendation_proposed', recommendation_cap = p ->> 'recommendation_cap',
      facts_used = coalesce(p -> 'facts_used', '[]'), awards_used = coalesce(p -> 'awards_used', '[]'),
      missing_keys = array(select jsonb_array_elements_text(coalesce(p -> 'missing_keys', '[]'))),
      professional_points = coalesce(p -> 'professional_points', '[]'), prompt_version = p ->> 'prompt_version',
      schema_version = p ->> 'schema_version', research_run_id = (p ->> 'research_run_id')::bigint, draft_claims = '{}'
  where b.id = v_brief.id
  returning b.* into v_brief;
  update public.grant_strategy_briefs b set status = 'superseded'
  where b.application_id = v_brief.application_id and b.id <> v_brief.id and b.status in ('ready', 'stale');
  -- Task 42d (Minor 5): the paid work is kept, and the brief says it is out of date when the linked records changed while it was built. Fix
  -- round 1 (M-1): or when a newer value of a fact a code or model claim cites was confirmed while it ran (grant_claim_valid leaves that to here)
  v_live := case when v_numbers is not null then public.grant_award_pattern_numbers(v_brief.opportunity_id) end;
  v_awards := exists (select 1 from unnest(array['award_ids', 'm', 'capped', 'listings', 'fiscal_years', 'kinds']) k
                      where v_numbers is not null and v_numbers -> k is distinct from v_live -> k);
  v_facts := exists (select 1 from public.grant_brief_claims c join public.grant_brief_claim_refs r on r.claim_id = c.id
                     join public.grant_facts f on f.id = r.fact_id
                     where c.brief_id = v_brief.id and c.claim_type = 'verified_fact' and c.origin in ('code', 'model') and f.field_key is not null
                       and not (f.id = any (private.grant_known_fact_ids(
                         (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.grant_facts x where x.workspace_id = v_brief.workspace_id), current_date))));
  -- Task 43a fix round 1 (M-2, ruling T42c-d): or when the program's details and the brief disagree on funds (code writes the funds risk exactly
  -- when the details it read said funds are limited), so they changed while it was built
  v_funds := exists (select 1 from public.grant_program_details d where d.opportunity_id = v_brief.opportunity_id and d.funds_limited)
             is distinct from exists (select 1 from public.grant_brief_claim_refs r where r.brief_id = v_brief.id and r.kind = 'program');
  -- Task 43b (ruling T43a-e): or when the grant's funder (its AI-use rule and research are read through it) is not the one the build read
  v_funder := p ? 'funder_id' and (p ->> 'funder_id')::bigint is distinct from public.grant_funder_of(v_brief.opportunity_id);
  v_parts := array_remove(array[case when v_awards then 'the award records linked to this grant' end, case when v_facts then 'a fact it cites' end,
                                case when v_funds then 'what the program says about its funds' end, case when v_funder then 'the grant''s funder' end], null);
  v_reason := case cardinality(v_parts) when 0 then null when 1 then v_parts[1]
                   else array_to_string(v_parts[1:cardinality(v_parts) - 1], ', ') || ' and ' || v_parts[cardinality(v_parts)] end;
  v_reason := upper(left(v_reason, 1)) || substr(v_reason, 2) || ' changed while it was built.';
  if v_reason is null then
    perform private.grant_brief_ready_notify(v_brief, v_brief.requested_by);
  else
    -- fix round 1 (I-3): one notice to each person, the requester and the workspace's assigned staff, with one story and who acts; no "ready"
    perform public.grant_briefs_mark_stale(array[v_brief.id], v_reason);
    perform private.grant_notify(v_brief.client_id,
      array_append(array(select s.user_id from public.grant_workspace_staff s join public.grant_workspaces w on w.id = s.workspace_id
                         where s.workspace_id = v_brief.workspace_id and w.status = 'active'), v_brief.requested_by),
      'The strategy brief for ' || (select left(btrim(o.title), 100) from public.grant_opportunities o where o.id = v_brief.opportunity_id)
        || ' was built, but it is already out of date: ' || lower(left(v_reason, 1)) || substr(v_reason, 2, char_length(v_reason) - 2)
        || '. Build it again on the Strategy page before it is approved.',
      '/clients/' || v_brief.client_id || '/grants/applications/' || v_brief.application_id || '/strategy', 'grant_brief_stale_at_save:' || v_brief.id);
  end if;
end;
$$;
revoke execute on function public.grant_brief_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_brief_save(bigint, jsonb) to service_role;
