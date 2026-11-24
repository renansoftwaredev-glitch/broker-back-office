-- Grant intelligence Phase 3 Task 42d fix round 1 (task-42d-review.md I-3, M-1, M-2, M-4). 20261124100139 and 20261124100140 are unchanged;
-- each function re-created here carries its full newest body with only the change named, its security settings, revokes and grants.
--  * grant_ai_use_rules.source_changed_reason (new): why a rule that opens drafting was marked (source_changed_at): licence_ended (the daily
--    run, as its notice to the owners says) or source_changed (the source check). The Funder research panel says the stored reason, so a term
--    moved later never turns the owners' "its licence has ended" into "its source document changed" (M-4). Marks made before it stay null and
--    read as source changed.
--  * private.grant_ai_rules_source_check (from 20261124100123) stores source_changed with its mark and clears the reason with it;
--    private.grant_research_daily (from 20261124100138) stores licence_ended, and its comment now says what a term moved later does.
--  * private.grant_claim_valid (from 20261124100139): the newest-fact check holds a person's claim only (M-1); a code or model claim cites what
--    its build read.
--  * public.grant_brief_save (from 20261124100139): a newer value of a cited fact confirmed while the build ran marks the saved brief stale, as
--    an award change does (M-1); and a save made stale tells each person once, the requester and the workspace's staff, that the brief was built
--    but is already out of date and is built again on the Strategy page, never "ready" (I-3).
--  * private.grant_known_fact_ids: its comment names every member writer a value its key's schema refuses can come through (M-2).

-- ---------------------------------------------------------------- why a rule was marked (M-4)

alter table public.grant_ai_use_rules add column source_changed_reason text,
  add constraint grant_ai_use_rules_source_changed_reason_check check (source_changed_reason in ('licence_ended', 'source_changed'));
comment on column public.grant_ai_use_rules.source_changed_reason is
  'Why source_changed_at was set: licence_ended (the daily run: the cited item''s licence term ended by date) or source_changed (the source check). Read only while source_changed_at is set: every mark writes its own reason. Null for a mark made before Task 42d fix round 1.';

-- As 20261124100123; new (Task 42d fix round 1, M-4): the mark stores its reason, source_changed, and a source that holds the rule again clears
-- both. A rule already marked keeps its mark and its reason. From 3200:
-- The cited item changed: each unreplaced rule on it that opens drafting is marked when its source stopped holding it, and unmarked when it
-- holds it again. The owners and admins of the agency of each approved rule so marked are told once (the platform's own for a funder-level
-- rule; never the person acting, private.grant_review_notify).
create or replace function private.grant_ai_rules_source_check() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_agencies bigint[];
begin
  with s as (
    select r.id, r.approved_at, coalesce(r.owner_agency_id, private.platform_agency_id()) as agency,
           private.grant_ai_rule_source_holds(r.quote, new) as holds
    from public.grant_ai_use_rules r
    where r.item_id = new.id and r.superseded_at is null and r.rule in ('disclosure_required', 'disclosure_encouraged', 'allowed')
  ), u as (
    update public.grant_ai_use_rules r set source_changed_at = case when s.holds then null else now() end,
                                           source_changed_reason = case when s.holds then null else 'source_changed' end
    from s
    where r.id = s.id and (r.source_changed_at is null) <> s.holds
    returning s.holds, s.approved_at, s.agency
  )
  select coalesce(array_agg(distinct u.agency) filter (where not u.holds and u.approved_at is not null), '{}') into v_agencies from u;
  perform private.grant_review_notify(a, private.grant_agency_admins(a), 'An AI rule needs checking: its source document changed.',
    case when new.opportunity_id is null then '/sources' else '/' || new.opportunity_id || '/research' end, 'grant_ai_rule_check:' || new.id)
  from unnest(v_agencies) a;
  return null;
end;
$$;
revoke execute on function private.grant_ai_rules_source_check() from public, anon, authenticated, service_role;

-- As 20261124100138; new (Task 42d fix round 1, M-4): the licence step stores licence_ended with the mark, and its comment says what a term
-- moved later does. From 4225:
-- As 20261124100053; new (Task 42c, carry T32): first, a rule that opens drafting whose cited document's licence term ended by date is marked
-- (source_changed_at) and its agency's owners and admins are told once. Otherwise as 1810: neither branch queues an open_licence item with an
-- empty or null scope.
create or replace function private.grant_research_daily() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_docs boolean := private.grant_source_usable('official_documents');
  v_awards boolean := private.grant_source_usable('usaspending');
begin
  -- Task 42c (carry T32): a rule that opens drafting (allowed, disclosure_required, disclosure_encouraged) whose cited document's licence
  -- term ended by date, with no row changed, is marked as its source no longer holding it (the drafting gate already leaves it out by the
  -- date, Task 32 I-2), and the owners and admins of the agency of each approved one are told. The mark is the "once". Task 42d fix round 1
  -- (M-4): the mark stores its reason, licence_ended, so the rule's words keep the notice's story; a term moved later does not clear it (the
  -- step below stops storing the text, which grant_ai_rule_source_holds needs) until the document is fetched again and holds the rule.
  for r in
    with ended as (
      update public.grant_ai_use_rules u set source_changed_at = now(), source_changed_reason = 'licence_ended'
      from public.grant_knowledge_items i
      where i.id = u.item_id and u.superseded_at is null and u.source_changed_at is null
        and u.rule in ('disclosure_required', 'disclosure_encouraged', 'allowed') and i.licence_expires_on < current_date
      returning u.approved_at, coalesce(u.owner_agency_id, private.platform_agency_id()) as agency, i.id as item_id, i.opportunity_id
    )
    select distinct e.agency, e.item_id, e.opportunity_id from ended e where e.approved_at is not null
  loop
    perform private.grant_review_notify(r.agency, private.grant_agency_admins(r.agency), 'An AI rule needs checking: its source document''s licence has ended.',
      case when r.opportunity_id is null then '/sources' else '/' || r.opportunity_id || '/research' end, 'grant_ai_rule_licence:' || r.item_id);
  end loop;

  -- carry 18 (T5-a M7): text a licence no longer lets us store (its term ended): the hashes, offsets and headings stay
  update public.grant_knowledge_sections s set text = null
  from public.grant_knowledge_items i
  where s.item_id = i.id and s.text is not null and not private.grant_knowledge_allows(i, 'store');
  update public.grant_knowledge_versions v set text_stored = false
  from public.grant_knowledge_items i
  where v.item_id = i.id and v.text_stored and not private.grant_knowledge_allows(i, 'store');

  for r in
    -- the open applications (spec §6.7: the oldest one's client pays for a scheduled refresh of its grant)
    with open_app as (
      select a.opportunity_id, a.client_id, c.agency_id, a.created_at, a.id
      from public.grant_applications a
      join public.grant_workspaces w on w.id = a.workspace_id
      join public.clients c on c.id = a.client_id
      where private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
    ),
    docs as (
      -- a grant's own documents due a check: past their next check, or with none (never checked while the grant was pursued: never fetched,
      -- fetched before the platform owner approved the source, or checked while it had no open application); under the oldest open
      -- application whose client's agency can see the item (M-6)
      select distinct on (i.id) 'fetch_official_document' as kind, jsonb_build_object('item_id', i.id) as payload, a.client_id,
             'fetch_doc:' || i.id as dedupe_key
      from public.grant_knowledge_items i
      join open_app a on a.opportunity_id = i.opportunity_id and (i.owner_agency_id is null or i.owner_agency_id = a.agency_id)
      where v_docs and i.scope = 'program' and i.source_url is not null and i.licence_status not in ('link_only', 'excluded')
        and not (i.licence_status = 'open_licence' and coalesce(cardinality(i.licence_scope), 0) = 0) -- Gate 3A M-2: link only
        and i.doc_type not in ('sample_application', 'playbook') and i.revoked_at is null
        and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
        and (i.next_check_at is null or i.next_check_at <= now())
      order by i.id, a.created_at, a.id
    ),
    shared as (
      -- T13-b: reviewed shared items (global, funder) past their next check, or checked before the source was approved, that may be
      -- retrieved; no client (a fetch makes no model call)
      select 'fetch_official_document' as kind, jsonb_build_object('item_id', i.id) as payload, null::bigint as client_id,
             'fetch_doc:' || i.id as dedupe_key
      from public.grant_knowledge_items i
      where v_docs and i.scope in ('global', 'funder') and i.reviewed_by is not null and i.source_url is not null
        and (i.next_check_at <= now() or (i.next_check_at is null and i.last_check_code = 'source_not_approved'))
        and i.licence_status not in ('link_only', 'excluded') and i.doc_type not in ('sample_application', 'playbook') and i.revoked_at is null
        and not (i.licence_status = 'open_licence' and coalesce(cardinality(i.licence_scope), 0) = 0) -- Gate 3A M-2: link only
        and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
    ),
    listings as (
      -- each listing (NN.NNN, as USAspending and grant_award_listings write one) once, under the oldest open application holding it
      select distinct on (x.listing) x.listing, a.client_id
      from open_app a
      join public.grant_opportunities o on o.id = a.opportunity_id
      cross join lateral unnest(o.assistance_listings) x (listing)
      where v_awards and x.listing ~ '^[0-9]{2}\.[0-9]{3}$'
      order by x.listing, a.created_at, a.id
    )
    select d.kind, d.payload, d.client_id, d.dedupe_key from docs d
    union all
    select s.kind, s.payload, s.client_id, s.dedupe_key from shared s
    union all
    -- AWARD_REFRESH_DAYS: a listing's awards are read again 30 days after its last pass finished, once no step of a pass is still going
    select 'sync_awards', jsonb_build_object('listing', l.listing, 'phase', 'list', 'n', 0), l.client_id, 'sync_awards:' || l.listing || ':list:0'
    from listings l
    left join public.grant_award_listings g on g.listing = l.listing
    where (g.detail_done_at is null or g.detail_done_at < now() - interval '30 days')
      and not exists (select 1 from public.grant_jobs j
                      where j.kind = 'sync_awards' and j.status in ('queued', 'running') and j.payload ->> 'listing' = l.listing)
  loop
    -- a job holding the key (queued or running) is returned instead, so a second run the same day adds none
    perform private.grant_job_enqueue(r.kind, r.payload, r.client_id, r.dedupe_key, now());
  end loop;
end;
$$;
revoke execute on function private.grant_research_daily() from public, anon, authenticated, service_role;
comment on function private.grant_research_daily() is
  'The daily research upkeep (20261124100053), with a first step (20261124100138, carry T32): a rule that opens drafting whose cited document''s '
  'licence term ended by date is marked (source_changed_at, source_changed_reason licence_ended; Task 42d fix round 1) and its agency''s owners and '
  'admins are told once. A term moved later does not clear the mark: the same run stops storing the section text the licence no longer lets us '
  'store, and grant_ai_rule_source_holds needs that text, so the rule stays marked, with its reason, until the document is fetched again and '
  'grant_ai_rules_source_check finds the rule in it.';

-- ---------------------------------------------------------------- a value confirmed during the build (M-1)

-- As 20261124100139; new (Task 42d fix round 1, M-1): the newest-fact check holds a person's claim only. From 4230:
create or replace function private.grant_claim_valid(p_claim jsonb, p_refs jsonb, p_agency_id bigint) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_hash text;
  v_refs jsonb := coalesce(p_refs, '[]');
  v_type text := p_claim ->> 'claim_type';
  v_awards bigint[];
  v_numbers jsonb;
  v_bad text;
  v_numbers_ok boolean;
  v_known bigint[];
  v_held text;
begin
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = (p_claim ->> 'brief_id')::bigint;
  if not found then
    return 'brief_not_found';
  end if;
  if jsonb_typeof(v_refs) <> 'array' or exists (select 1 from jsonb_array_elements(v_refs) r where jsonb_typeof(r) <> 'object') then
    return 'refs_not_a_list';
  end if;
  v_hash := (select o.content_hash from public.grant_opportunities o where o.id = v_brief.opportunity_id);

  -- each reference: its target exists for this brief and is one the agency may cite
  select x.reason into v_bad
  from jsonb_array_elements(v_refs) with ordinality r (e, n)
  cross join lateral (select case r.e ->> 'kind'
    when 'fact' then case when not exists (
      select 1 from public.grant_facts f where f.id = (r.e ->> 'fact_id')::bigint and f.workspace_id = v_brief.workspace_id) then 'fact_not_found' end
    when 'finding' then case when not exists (
      select 1 from public.grant_eligibility_findings g where g.id = (r.e ->> 'finding_id')::bigint and g.workspace_id = v_brief.workspace_id) then 'finding_not_found' end
    when 'award' then case when not exists (select 1 from public.grant_awards a where a.id = (r.e ->> 'award_id')::bigint) then 'award_not_found' end
    when 'requirement' then case when not exists (
      select 1 from public.grant_requirements q
      where q.id = (r.e ->> 'requirement_id')::bigint and q.opportunity_id = v_brief.opportunity_id
        and (q.owner_agency_id is null or q.owner_agency_id = p_agency_id) and q.review_state = 'approved'
        and (q.origin = 'source_field' or q.approved_hash = v_hash)) then 'requirement_not_approved' end
    when 'profile_item' then case when not exists (
      select 1 from public.grant_funder_profiles p cross join lateral public.grant_profile_visible_items(p.id, p_agency_id) i
      where p.opportunity_id = v_brief.opportunity_id and private.grant_profile_approved(p.id, p_agency_id)
        and i.id = (r.e ->> 'profile_item_id')::bigint) then 'profile_item_not_approved' end
    when 'section' then case
      when not exists (
        select 1 from public.grant_knowledge_sections s join public.grant_funder_profiles p on s.version_id = any (p.source_version_ids)
        where s.id = (r.e ->> 'section_id')::bigint and p.opportunity_id = v_brief.opportunity_id
          and private.grant_profile_approved(p.id, p_agency_id)) then 'section_not_in_research'
      when r.e ->> 'quote' is null then null
      when coalesce(char_length(private.grant_quote_clean(r.e ->> 'quote')) < 30
                    or cardinality(string_to_array(private.grant_quote_clean(r.e ->> 'quote'), ' ')) < 4, true) then 'section_quote_short'
      when not exists (
        select 1 from public.grant_knowledge_sections s
        where s.id = (r.e ->> 'section_id')::bigint and s.text is not null and private.grant_ai_quote_in(s.text, r.e ->> 'quote')) then 'section_quote_not_found'
      when not exists (
        select 1 from public.grant_knowledge_sections s join public.grant_knowledge_items k on k.id = s.item_id
        where s.id = (r.e ->> 'section_id')::bigint and private.grant_knowledge_allows(k, 'quote')
          and coalesce(cardinality(string_to_array(private.grant_quote_clean(r.e ->> 'quote'), ' '))
                       <= case when k.licence_status = 'link_only' then coalesce(k.max_quote_words, 0) else k.max_quote_words end, true))
        then 'section_quote_licence'
      end
    when 'claim' then case when not exists (
      select 1 from public.grant_brief_claims c
      where c.id = (r.e ->> 'ref_claim_id')::bigint and c.brief_id = v_brief.id and c.removed_at is null
        and c.id is distinct from (p_claim ->> 'id')::bigint) then 'claim_not_found' end
    else 'ref_kind' end as reason) x
  where x.reason is not null
  order by r.n
  limit 1;
  if v_bad is not null then
    return v_bad;
  end if;

  if v_type = 'verified_fact' then
    -- every fact it cites is confirmed, on or before its last day, not replaced by an edit, and its evidence not gone
    if exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_facts f on f.id = (r ->> 'fact_id')::bigint
               where r ->> 'kind' = 'fact'
                 and not (f.state = 'confirmed' and (f.valid_until is null or f.valid_until >= current_date) and not private.grant_fact_evidence_gone(f)
                          and not exists (select 1 from public.grant_facts n where n.workspace_id = f.workspace_id and n.supersedes_id = f.id))) then
      return 'fact_not_usable';
    end if;
    -- Task 42d (Minor 8; ruling T42b-b): and a fact of a key is that key's newest fact, never an older value of it. Fix round 1 (M-1): for a
    -- person's claim, here; a code or model claim cites what its build read, and grant_brief_save marks the brief stale when a newer value
    -- was confirmed while it ran, so the paid work is never thrown away
    if p_claim ->> 'origin' = 'staff' and exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_facts f on f.id = (r ->> 'fact_id')::bigint
               where r ->> 'kind' = 'fact' and f.field_key is not null) then
      v_known := private.grant_known_fact_ids(
        (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from public.grant_facts f where f.workspace_id = v_brief.workspace_id), current_date);
      if exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_facts f on f.id = (r ->> 'fact_id')::bigint
                 where r ->> 'kind' = 'fact' and f.field_key is not null and not (f.id = any (v_known))) then
        return 'fact_not_usable';
      end if;
    end if;
    if not exists (select 1 from jsonb_array_elements(v_refs) r where r ->> 'kind' in ('fact', 'finding', 'award')) then
      return 'no_fact_finding_or_award';
    end if;
  elsif v_type = 'official_requirement' then
    -- an approved rule or an official statement of the research, or else a section quote that writes the claim's numbers
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
                   where r ->> 'kind' = 'requirement' or i.claim_type = 'official_requirement') then
      if not exists (select 1 from jsonb_array_elements(v_refs) r where r ->> 'kind' = 'section' and r ->> 'quote' is not null) then
        return 'no_official_source';
      end if;
      if not exists (select 1 from jsonb_array_elements(v_refs) r
                     where r ->> 'kind' = 'section' and r ->> 'quote' is not null
                       -- fix round 1 (M-4): the claim's numbers outside its own whole dates
                       and private.grant_claim_numbers_in(private.grant_without_dates(coalesce(p_claim ->> 'text', '')), r ->> 'quote')
                       -- Task 42a (I-5): and that quote writes each whole date of the claim
                       and not exists (select d.v from private.grant_dates_of(coalesce(p_claim ->> 'text', '')) d (v)
                                       except select q.v from private.grant_dates_of(private.grant_quote_clean(r ->> 'quote')) q (v))) then
        return 'claim_numbers';
      end if;
    end if;
  elsif v_type = 'historical_pattern' then
    if p_claim ->> 'origin' is distinct from 'code' then
      return 'pattern_not_by_code';
    end if;
    if jsonb_typeof(p_claim -> 'computed') is distinct from 'object' then
      return 'pattern_not_computed';
    end if;
    -- at least PATTERN_MIN_AWARDS (3) distinct award records, or the research's own pattern with its numbers. Task 42c (Gate 3C M-1 and M-2,
    -- eval gaps 1 and 4; ruling G3C-d): the records are exactly the grant's linked set (never a selection, as grant_profile_save holds the
    -- research's patterns), and computed is the value grant_pattern_value gives over grant_award_pattern_numbers for its kind and filters.
    -- Task 42d (Minor 5): over the numbers the build read, when the save passes them (grant_brief_save marks the brief stale if they changed)
    v_awards := array(select (r ->> 'award_id')::bigint from jsonb_array_elements(v_refs) r where r ->> 'kind' = 'award');
    v_numbers := coalesce(nullif(p_claim -> 'award_numbers', 'null'::jsonb), public.grant_award_pattern_numbers(v_brief.opportunity_id));
    if not coalesce(cardinality(v_awards) >= 3 and private.grant_ids_distinct(v_awards)
                    and array(select x from unnest(v_awards) x order by x)
                        = array(select x::bigint from jsonb_array_elements_text(v_numbers -> 'award_ids') x order by 1)
                    and p_claim -> 'computed' = private.grant_pattern_value(v_numbers, p_claim -> 'computed' ->> 'pattern_kind',
                                                                             p_claim -> 'computed' -> 'query' -> 'filters'), false)
       and not exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_profile_items i on i.id = (r ->> 'profile_item_id')::bigint
                       where r ->> 'kind' = 'profile_item' and i.claim_type = 'historical_pattern'
                         and coalesce(p_claim -> 'computed' -> 'm' = i.value -> 'm' and p_claim -> 'computed' -> 'n' = i.value -> 'n', false)
                         and (p_claim -> 'computed' -> 'numbers') is not distinct from (i.value -> 'numbers')) then
      return 'pattern_sources';
    end if;
  elsif v_type = 'reasonable_analysis' then
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   left join public.grant_brief_claims c on r ->> 'kind' = 'claim' and c.id = (r ->> 'ref_claim_id')::bigint
                   left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
                   where coalesce(c.claim_type, i.claim_type) <> 'reasonable_analysis') then
      return 'analysis_basis';
    end if;
  elsif v_type = 'missing_evidence' then
    if num_nonnulls(p_claim ->> 'needed_fact_key', p_claim ->> 'needed_doc_kind', p_claim ->> 'needed_other') <> 1 then
      return 'missing_names_one';
    end if;
    -- Task 42d (ruling T42c-b): a person's request for evidence already given (heldEvidence's twin), the facts read by the newest-fact rule
    -- and the documents in hand as documentInHand reads them
    if p_claim ->> 'origin' = 'staff' then
      v_known := private.grant_known_fact_ids(
        (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from public.grant_facts f where f.workspace_id = v_brief.workspace_id), current_date);
      v_held := private.grant_evidence_held(p_claim ->> 'needed_fact_key', p_claim ->> 'needed_doc_kind', p_claim ->> 'needed_other',
        array(select f.field_key from public.grant_facts f where f.id = any (v_known)),
        array(select distinct d.kind from public.grant_documents d join public.vault_documents v on v.id = d.vault_document_id
              where d.workspace_id = v_brief.workspace_id and v.status = 'stored' and (d.kind = 'reviewer_feedback' or d.text_status = 'read')
                and (d.valid_until is null or d.valid_until >= current_date)));
      if v_held is not null then
        return v_held;
      end if;
    end if;
    -- what creates the need; a fact (the disposed-document claim) or a finding (an unknown one) only for code's
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   where r ->> 'kind' in ('requirement', 'profile_item', 'section')
                      or (p_claim ->> 'origin' = 'code' and r ->> 'kind' in ('fact', 'finding'))) then
      return 'missing_cause';
    end if;
    -- Task 42d (eval gap 6, ruling T42c-a): a cited rule or statement whose stored need is another (needDiffers' twin)
    if exists (select 1 from jsonb_array_elements(v_refs) r
               left join public.grant_requirements q on r ->> 'kind' = 'requirement' and q.id = (r ->> 'requirement_id')::bigint
               left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
               where r ->> 'kind' in ('requirement', 'profile_item')
                 and private.grant_need_differs(p_claim ->> 'needed_fact_key', p_claim ->> 'needed_doc_kind',
                                                coalesce(q.needs_fact_key, i.needs_fact_key), coalesce(q.needs_doc_kind, i.needs_doc_kind))) then
      return 'cause_need_differs';
    end if;
  else
    return 'unknown_label';
  end if;
  -- Task 37 (carry 5; fix round 1, T37-a): a staff claim's numbers, from the cited sources its label reads (checkBrief's rule)
  if p_claim ->> 'origin' = 'staff' then
    with src as (
      select r ->> 'kind' as kind, coalesce(c.claim_type, i.claim_type) as claim_type,
             private.grant_quote_clean(concat_ws(' ', f.claim, f.quote, g.requirement_text, g.explanation, q.requirement_text, i.text, i.quote, c.text,
               case when r ->> 'kind' = 'section' then r ->> 'quote' end, a.recipient_name, a.recipient_state, a.fiscal_year::text,
               trim_scale(a.amount_obligated_cents / 100.0)::text, a.award_date::text)) as words -- fix round 1 (M-3): and the award date
      from jsonb_array_elements(v_refs) r
      left join public.grant_facts f on r ->> 'kind' = 'fact' and f.id = (r ->> 'fact_id')::bigint
      left join public.grant_eligibility_findings g on r ->> 'kind' = 'finding' and g.id = (r ->> 'finding_id')::bigint
      left join public.grant_requirements q on r ->> 'kind' = 'requirement' and q.id = (r ->> 'requirement_id')::bigint
      left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
      left join public.grant_brief_claims c on r ->> 'kind' = 'claim' and c.id = (r ->> 'ref_claim_id')::bigint
      left join public.grant_awards a on r ->> 'kind' = 'award' and a.id = (r ->> 'award_id')::bigint
    ), said as (
      -- fix round 1 (M-4): the claim's numbers outside its own whole dates, which dated reads whole
      select n.v from private.grant_numbers_of(private.grant_without_dates(coalesce(p_claim ->> 'text', ''))) n (v)
    ), dated as (
      -- Task 42a (Gate 3C I-5; spec §6.1 S8): each whole date the claim writes is a date of ONE cited source, never pieced from several
      select d.v from private.grant_dates_of(coalesce(p_claim ->> 'text', '')) d (v)
    )
    select case
      -- a verified fact: from its facts, findings and award records, never from a rule
      when v_type = 'verified_fact' then not exists (
        select s.v from said s except
        select x.v from src cross join lateral private.grant_numbers_of(src.words) x (v) where src.kind in ('fact', 'finding', 'award'))
        and not exists (select 1 from dated d where not exists (
          select 1 from src cross join lateral private.grant_dates_of(src.words) y (v) where src.kind in ('fact', 'finding', 'award') and y.v = d.v))
      -- an official requirement: one rule, official statement or section quote writes every number and every whole date
      -- fix round 1 (M-4): a claim with no number left but a whole date is not exempt (its date is checked below)
      when v_type = 'official_requirement' then (not exists (select 1 from said) and not exists (select 1 from dated)) or exists (
        select 1 from src
        where (src.kind in ('requirement', 'section') or (src.kind = 'profile_item' and src.claim_type = 'official_requirement'))
          and not exists (select s.v from said s except select x.v from private.grant_numbers_of(src.words) x (v))
          and not exists (select d.v from dated d except select y.v from private.grant_dates_of(src.words) y (v)))
      -- an analysis built on a pattern writes no number; any other analysis and a missing item, from every cited source, each date from one
      when v_type = 'reasonable_analysis' and exists (select 1 from src where src.claim_type = 'historical_pattern')
        then not exists (select 1 from said) and not exists (select 1 from dated) -- fix round 1 (M-4): nor a date
      else not exists (select s.v from said s except select x.v from src cross join lateral private.grant_numbers_of(src.words) x (v))
        and not exists (select 1 from dated d where not exists (
          select 1 from src cross join lateral private.grant_dates_of(src.words) y (v) where y.v = d.v))
    end into v_numbers_ok;
    if not v_numbers_ok then
      return 'staff_numbers';
    end if;
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_claim_valid(jsonb, jsonb, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- one notice, one story (I-3, M-1)

-- As 20261124100139; new (Task 42d fix round 1, I-3 and M-1): a newer value of a fact a code or model claim cites, confirmed while the build ran,
-- marks the saved brief stale too ("A fact it cites changed while it was built."); and a save made stale sends each person one notice, the
-- requester and the active workspace's assigned staff alike: "The strategy brief for <grant> was built, but it is already out of date: <why>.
-- Build it again on the Strategy page before it is approved." A clean save still tells its requester it is ready. From 4230:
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
  v_reason text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'claims', 'section_notes', 'dropped', 'recommendation_proposed', 'recommendation_cap', 'facts_used', 'awards_used', 'missing_keys',
       'professional_points', 'prompt_version', 'schema_version', 'research_run_id', 'award_numbers'))
     or jsonb_typeof(coalesce(v_numbers, '{}')) <> 'object'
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
                                             award_id, section_id, ref_claim_id, quote, char_start, char_end)
  select v_brief.client_id, v_brief.workspace_id, v_brief.id, (v_ids ->> (x.e ->> 'key'))::bigint, r ->> 'kind',
         case when r ->> 'kind' = 'fact' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'finding' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'requirement' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'profile_item' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'award' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'section' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'claim' then (v_ids ->> (r ->> 'id'))::bigint end, r ->> 'quote', (r ->> 'char_start')::int, (r ->> 'char_end')::int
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
  v_reason := case when v_awards and v_facts then 'The award records linked to this grant and a fact it cites changed while it was built.'
                   when v_awards then 'The award records linked to this grant changed while it was built.'
                   when v_facts then 'A fact it cites changed while it was built.' end;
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

-- ---------------------------------------------------------------- the shortcut's comment (M-2)

comment on function private.grant_known_fact_ids(jsonb, date) is
  'knownFacts (src/lib/grants/evidence.ts) in SQL, the newest-fact rule (rulings T31-a, T42b-b). shortcut: no value schema is read here, while '
  'buildProfile leaves out a key whose newest confirmed value its schema refuses. Such a value can come through every member writer of facts, '
  'public.grant_fact_add and public.grant_fact_edit (granted to authenticated; SQL checks only the key list, the value''s shape and its size), '
  'as well as a hand edit; SQL then counts the key as known where TypeScript does not, for that workspace''s staff claims only. Upgrade to a '
  'value check per key in SQL when a second reader needs the two to agree on such a value.';
