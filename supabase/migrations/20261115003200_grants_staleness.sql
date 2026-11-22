-- Grant intelligence Phase 3 Task 32 (spec §4.7, §4.4.1, §7.3, §15.4; Review Focus 5; task-32-carries.md): briefs go stale when their inputs
-- change, assessments are recomputed, and an AI rule that opens drafting stops counting once its source changed.
--  * Staleness triggers (private) mark a ready or approved brief stale with a reason (grant_briefs_mark_stale) and tell the workspace's
--    assigned staff once per change, linking to the Strategy page (private.grant_briefs_stale):
--    - grant_facts insert: the new row supersedes a fact in facts_used (any state), or a confirmed one is for a key in missing_keys or among
--      the keys the brief used. An unconfirmed answer is not yet an input (as grant_facts_recheck), so it waits for its confirmation.
--    - grant_facts update of state, valid_until, value, claim or quote of a fact in facts_used (disposal writes the quote), or a confirmation of
--      a fact for a key the brief missed or used.
--    - a changed eligibility decision: that application's briefs only.
--    - a new content_hash on the grant (its own documents are also due to be fetched again at once, spec §7.3), a ready profile version
--      replaced (a new version, or the research withdrawn), or a voided review (that agency's briefs on that version): the briefs of that
--      grant, each in its own workspace. A save that kept the version writes no row and so marks nothing (carry 3).
--  * Assessments (carry 2): a change to a confirmed fact queues a recheck of each open application of the workspace and clears the
--    assessment shown on each one queued (the recheck assesses again); a replaced profile version, a voided review and an approval queue the
--    rechecks of the open applications on the grant (the agency's, for a review). Every queue goes through private.grant_recheck_enqueue, so
--    one waits per application.
--  * AI rules (carry 1, ruling G3A-c): grant_ai_use_rules.source_changed_at is set when the cited item is revoked, excluded or replaced, or a
--    fetch leaves a current version that does not hold the rule's quote, and cleared when the source holds it again. grant_ai_drafting_scope
--    (and private.grant_ai_drafting_require, unchanged, re-created from 20261115001500 with it) leaves such a rule out when it opens drafting;
--    a strict rule only limits, so it always counts. The agency's owners and admins are told once. The rule keeps its quote (M-7).

-- ---------------------------------------------------------------- AI rules: a permissive rule's source

alter table public.grant_ai_use_rules add column source_changed_at timestamptz;
comment on column public.grant_ai_use_rules.source_changed_at is
  'When the cited item stopped holding a rule that opens drafting (revoked, excluded, replaced, or its current version lacks the quote); null while it holds.';

-- Whether item i, as it is now, still backs p_quote: its licence lets us store and quote it, no newer document replaced it, and a section of
-- its current version holds the quote (folded and word-bounded, as private.grant_ai_rule_cite checks it). The licence is read here and not
-- from the text alone, so the answer does not wait for the text guard to drop a revoked item's text. No API role calls it.
create function private.grant_ai_rule_source_holds(p_quote text, i public.grant_knowledge_items) returns boolean
language sql stable set search_path = ''
as $$
  select private.grant_knowledge_allows(i, 'store') and private.grant_knowledge_allows(i, 'quote') and i.superseded_by is null
     and p_quote is not null
     and exists (select 1 from public.grant_knowledge_sections s
                 where s.item_id = i.id and s.version_id = i.current_version_id and s.text is not null and private.grant_ai_quote_in(s.text, p_quote));
$$;
revoke execute on function private.grant_ai_rule_source_holds(text, public.grant_knowledge_items) from public, anon, authenticated, service_role;

-- a rule already recorded on a source that no longer holds it
update public.grant_ai_use_rules r set source_changed_at = now()
from public.grant_knowledge_items i
where i.id = r.item_id and r.superseded_at is null and r.rule in ('disclosure_required', 'disclosure_encouraged', 'allowed')
  and not private.grant_ai_rule_source_holds(r.quote, i);

-- The cited item changed: each unreplaced rule on it that opens drafting is marked when its source stopped holding it, and unmarked when it
-- holds it again. The owners and admins of the agency of each approved rule so marked are told once (the platform's own for a funder-level
-- rule; never the person acting, private.grant_review_notify).
create function private.grant_ai_rules_source_check() returns trigger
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
    update public.grant_ai_use_rules r set source_changed_at = case when s.holds then null else now() end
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
create trigger grant_knowledge_items_ai_rules after update of revoked_at, licence_status, licence_scope, superseded_by, current_version_id
  on public.grant_knowledge_items
  for each row when (old.revoked_at is distinct from new.revoked_at or old.licence_status is distinct from new.licence_status
                     or old.licence_scope is distinct from new.licence_scope or old.superseded_by is distinct from new.superseded_by
                     or old.current_version_id is distinct from new.current_version_id)
  execute function private.grant_ai_rules_source_check();

-- As 20261115001500; new: an approved rule that opens drafting (allowed, disclosure_required, disclosure_encouraged) stops counting while its
-- source_changed_at is set; prohibited and no_substantial_ai always count. Otherwise as 1500: the effective rule of an application and what
-- AI may do for it. It reads every approved, unsuperseded funder-level rule of the grant's funder and each ancestor, and the grant's
-- program-level rules recorded by the application's own agency (the client's): that filter is here, not left to row-level security, so a
-- security definer caller or the service role gets the same answer, and one agency's rule never counts for another. The strictest wins; no
-- rule is not_stated ("check required"). Security invoker: an application the caller cannot read has no grant, so it gives not_stated and
-- nothing else. SQL-standard body: names are bound when it is made.
create or replace function public.grant_ai_drafting_scope(p_application_id bigint)
returns table (scope text, rule text, rule_id bigint)
language sql stable security invoker set search_path = ''
begin atomic
  with app as (
    select a.opportunity_id, c.agency_id, public.grant_funder_chain(public.grant_funder_of(a.opportunity_id)) as funders
    from public.grant_applications a join public.clients c on c.id = a.client_id
    where a.id = p_application_id
  ),
  top as (
    select r.id, r.rule
    from app join public.grant_ai_use_rules r
      on r.funder_id = any (app.funders) or (r.opportunity_id = app.opportunity_id and r.owner_agency_id = app.agency_id)
    where r.approved_at is not null and r.superseded_at is null
      and (r.source_changed_at is null or r.rule in ('prohibited', 'no_substantial_ai')) -- Task 32: a strict rule only limits
    order by array_position(
      -- AI_RULES, strictest first (tests/unit/grants/ai-rule.test.ts compares it with src/lib/grants/research/ai-rule.ts)
      array['prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed'], r.rule), r.id
    limit 1
  )
  select case when t.rule in ('disclosure_required', 'disclosure_encouraged', 'allowed') then 'full_drafting' else 'strategy_outline_review_only' end,
         coalesce(t.rule, 'not_stated'), t.id
  from (select 1) one left join top t on true;
end;
revoke execute on function public.grant_ai_drafting_scope(bigint) from public, anon;
grant execute on function public.grant_ai_drafting_scope(bigint) to authenticated, service_role;

-- As 20261115001500, unchanged (re-created beside the scope it reads, carry 1). Passes only when the scope is full_drafting: GR043 for
-- prohibited and no_substantial_ai, GR046 for anything else (not_stated). Every Phase 4 function that saves drafted section text calls it.
-- SQL only.
create or replace function private.grant_ai_drafting_require(p_application_id bigint) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_scope text;
  v_rule text;
begin
  select s.scope, s.rule into v_scope, v_rule from public.grant_ai_drafting_scope(p_application_id) s;
  if v_scope is distinct from 'full_drafting' then
    if v_rule in ('prohibited', 'no_substantial_ai') then
      raise exception 'This funder does not accept applications written by AI. Strategy, outlines and review are available; drafting sections is not.'
        using errcode = 'GR043';
    end if;
    raise exception 'This funder''s rule on AI-written text has not been recorded. Find it in the funder''s documents and record it before drafting sections.'
      using errcode = 'GR046';
  end if;
end;
$$;
revoke execute on function private.grant_ai_drafting_require(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the two helpers

-- Marks the ready and approved briefs among p_brief_ids stale with p_reason (grant_briefs_mark_stale) and tells each active workspace's
-- assigned staff once, not once per brief: under the brief's client, keyed p_key (grant_notify adds the person), linking to the Strategy page
-- of the first application so marked. The person acting is not told. Returns how many it marked. No API role calls it.
create function private.grant_briefs_stale(p_brief_ids bigint[], p_reason text, p_key text) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
begin
  select coalesce(array_agg(b.id order by b.id), '{}') into v_ids
  from public.grant_strategy_briefs b where b.id = any (p_brief_ids) and b.status in ('ready', 'approved');
  if cardinality(v_ids) = 0 then
    return 0;
  end if;
  perform public.grant_briefs_mark_stale(v_ids, p_reason);
  perform private.grant_notify(x.client_id, array[x.user_id],
    case when x.n = 1 then 'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = x.opportunity_id)
                           || ' is out of date. '
         else x.n || ' strategy briefs are out of date. ' end || p_reason,
    '/clients/' || x.client_id || '/grants/applications/' || x.application_id || '/strategy', p_key)
  from (select b.client_id, s.user_id, count(*) as n, min(b.application_id) as application_id, min(b.opportunity_id) as opportunity_id
        from public.grant_strategy_briefs b
        join public.grant_workspaces w on w.id = b.workspace_id
        join public.grant_workspace_staff s on s.workspace_id = b.workspace_id
        where b.id = any (v_ids) and w.status = 'active' and s.user_id is distinct from (select auth.uid())
        group by b.client_id, s.user_id) x;
  return cardinality(v_ids);
end;
$$;
revoke execute on function private.grant_briefs_stale(bigint[], text, text) from public, anon, authenticated, service_role;

-- The facts of p_workspace_ids changed: each open application of an active workspace gets a recheck (private.grant_recheck_enqueue: one
-- waits at a time; none for a grant certainly closed), and the assessment shown is cleared on each one queued, so it reads "Being
-- recalculated" until the recheck saves its own (spec §4.7; the T31-a carry: never cleared with nothing queued). Returns how many were queued.
-- No API role calls it.
create function private.grant_assessments_recheck(p_workspace_ids bigint[], p_trigger text) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_n int := 0;
begin
  for v in
    select a.id, a.client_id
    from public.grant_applications a join public.grant_workspaces w on w.id = a.workspace_id
    where a.workspace_id = any (p_workspace_ids) and private.grant_stage_open(a.stage) and w.status = 'active'
    order by a.id
  loop
    if private.grant_recheck_enqueue(v.id, v.client_id, p_trigger) is not null then
      update public.grant_applications a set latest_assessment_id = null where a.id = v.id and a.latest_assessment_id is not null;
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.grant_assessments_recheck(bigint[], text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the triggers

-- A fact added or changed, once per statement (disposal and the daily expiry change many rows at once): the briefs of its workspace it makes
-- stale, one call per reason, keyed on the lowest fact id; then the rechecks and assessments of each workspace where a confirmed fact changed.
create function private.grant_facts_briefs_stale() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
begin
  if tg_op = 'INSERT' then
    for r in
      select x.reason, array_agg(distinct x.brief_id) as ids, min(x.fact_id) as fact_id
      from (select b.id as brief_id, n.id as fact_id,
                   case when n.supersedes_id = any (u.ids) then 'A fact was edited.'
                        else 'A fact was added for ' || replace(n.field_key, '_', ' ') || '.' end as reason
            from new_rows n
            join public.grant_strategy_briefs b on b.workspace_id = n.workspace_id and b.status in ('ready', 'approved')
            cross join lateral (select array(select (e ->> 'id')::bigint from jsonb_array_elements(b.facts_used) e where jsonb_typeof(e) = 'object') as ids) u
            where n.supersedes_id = any (u.ids)
               or (n.state = 'confirmed' and n.field_key is not null
                   and (n.field_key = any (b.missing_keys)
                        or exists (select 1 from public.grant_facts f where f.workspace_id = n.workspace_id and f.id = any (u.ids) and f.field_key = n.field_key)))) x
      group by x.reason
    loop
      perform private.grant_briefs_stale(r.ids, r.reason, 'grant_brief_stale:fact:' || r.fact_id);
    end loop;
    perform private.grant_assessments_recheck(array(select distinct n.workspace_id from new_rows n where n.state = 'confirmed'), 'fact_change');
  else
    for r in
      select x.reason, array_agg(distinct x.brief_id) as ids, min(x.fact_id) as fact_id
      from (select b.id as brief_id, n.id as fact_id,
                   case when n.quote is distinct from o.quote and n.quote = '[document disposed]' then 'The document behind a fact was disposed of.'
                        when n.state = 'expired' and o.state <> 'expired' then 'A fact expired.'
                        when n.state = 'rejected' and o.state <> 'rejected' then 'A fact was rejected.'
                        when n.state = 'confirmed' and o.state <> 'confirmed' then 'A fact was confirmed' || coalesce(' for ' || replace(n.field_key, '_', ' '), '') || '.'
                        else 'A fact changed.' end as reason
            from new_rows n
            join old_rows o on o.id = n.id
            join public.grant_strategy_briefs b on b.workspace_id = n.workspace_id and b.status in ('ready', 'approved')
            cross join lateral (select array(select (e ->> 'id')::bigint from jsonb_array_elements(b.facts_used) e where jsonb_typeof(e) = 'object') as ids) u
            where (n.id = any (u.ids)
                   and (n.state, n.valid_until, n.value, n.claim, n.quote) is distinct from (o.state, o.valid_until, o.value, o.claim, o.quote))
               or (n.state = 'confirmed' and o.state <> 'confirmed' and n.field_key is not null
                   and (n.field_key = any (b.missing_keys)
                        or exists (select 1 from public.grant_facts f where f.workspace_id = n.workspace_id and f.id = any (u.ids) and f.field_key = n.field_key)))) x
      group by x.reason
    loop
      perform private.grant_briefs_stale(r.ids, r.reason, 'grant_brief_stale:fact:' || r.fact_id);
    end loop;
    for r in
      select distinct n.workspace_id, case when n.state = 'expired' then 'fact_expired' else 'fact_change' end as why
      from new_rows n join old_rows o on o.id = n.id
      where 'confirmed' in (n.state, o.state)
        and (n.state, n.valid_until, n.value, n.claim, n.quote) is distinct from (o.state, o.valid_until, o.value, o.claim, o.quote)
    loop
      perform private.grant_assessments_recheck(array[r.workspace_id], r.why);
    end loop;
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_facts_briefs_stale() from public, anon, authenticated, service_role;
create trigger grant_facts_briefs_stale_insert after insert on public.grant_facts
  referencing new table as new_rows for each statement execute function private.grant_facts_briefs_stale();
create trigger grant_facts_briefs_stale_update after update on public.grant_facts
  referencing old table as old_rows new table as new_rows for each statement execute function private.grant_facts_briefs_stale();

-- A changed eligibility decision: that application's briefs only.
create function private.grant_application_briefs_stale() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_briefs_stale(array(select b.id from public.grant_strategy_briefs b where b.application_id = new.id),
    'The eligibility decision changed to ' || case new.eligibility_decision when 'eligible' then 'Eligible' when 'ineligible' then 'Ineligible'
      when 'needs_verification' then 'Needs verification' else 'not decided' end || '.',
    'grant_brief_stale:decision:' || new.id || ':' || coalesce(new.latest_check_id::text, 'none'));
  return null;
end;
$$;
revoke execute on function private.grant_application_briefs_stale() from public, anon, authenticated, service_role;
create trigger grant_applications_briefs_stale after update of eligibility_decision on public.grant_applications
  for each row when (old.eligibility_decision is distinct from new.eligibility_decision) execute function private.grant_application_briefs_stale();

-- A new content_hash on the grant: its briefs in every workspace, and its own documents are due to be fetched again at once (spec §7.3; the
-- daily research run fetches only those it may).
create function private.grant_opportunity_briefs_stale() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_briefs_stale(array(select b.id from public.grant_strategy_briefs b where b.opportunity_id = new.id),
    'The grant''s official record changed.', 'grant_brief_stale:grant:' || new.id || ':' || md5(coalesce(new.content_hash, '')));
  update public.grant_knowledge_items i set next_check_at = now() where i.opportunity_id = new.id;
  return null;
end;
$$;
revoke execute on function private.grant_opportunity_briefs_stale() from public, anon, authenticated, service_role;
create trigger grant_opportunities_briefs_stale after update of content_hash on public.grant_opportunities
  for each row when (old.content_hash is distinct from new.content_hash) execute function private.grant_opportunity_briefs_stale();

-- A ready research version replaced (grant_profile_save's new version supersedes it; grant_profile_supersede withdraws it): every brief of the
-- grant not built on the version now ready, and a recheck of each open application on the grant. A save that kept the version changes no row.
create function private.grant_profile_briefs_stale() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_briefs_stale(array(
      select b.id from public.grant_strategy_briefs b
      where b.opportunity_id = old.opportunity_id
        and b.profile_id is distinct from (select f.id from public.grant_funder_profiles f where f.opportunity_id = old.opportunity_id and f.status = 'ready'
                                           order by f.version desc, f.id desc limit 1)),
    'The funder research changed.', 'grant_brief_stale:profile:' || old.id);
  perform private.grant_recheck_open(old.opportunity_id, null, 'review_approved');
  return null;
end;
$$;
revoke execute on function private.grant_profile_briefs_stale() from public, anon, authenticated, service_role;
create trigger grant_funder_profiles_briefs_stale after update of status on public.grant_funder_profiles
  for each row when (old.status = 'ready' and new.status <> 'ready') execute function private.grant_profile_briefs_stale();

-- An agency's approval of a research version given or withdrawn: when withdrawn (a statement removed, the review saved again), that agency's
-- briefs on the version are stale; either way that agency's open applications on the grant are rechecked.
create function private.grant_review_briefs_stale() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.approved_at is null then
    perform private.grant_briefs_stale(array(
        select b.id from public.grant_strategy_briefs b join public.clients c on c.id = b.client_id
        where b.profile_id = new.profile_id and c.agency_id = new.owner_agency_id),
      'The funder research is no longer approved.', 'grant_brief_stale:review:' || new.id || ':' || floor(extract(epoch from old.approved_at)));
  end if;
  perform private.grant_recheck_open((select f.opportunity_id from public.grant_funder_profiles f where f.id = new.profile_id), new.owner_agency_id,
                                     'review_approved');
  return null;
end;
$$;
revoke execute on function private.grant_review_briefs_stale() from public, anon, authenticated, service_role;
create trigger grant_profile_reviews_briefs_stale after update of approved_at on public.grant_profile_reviews
  for each row when (old.approved_at is distinct from new.approved_at) execute function private.grant_review_briefs_stale();
