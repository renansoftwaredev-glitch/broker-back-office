-- Grant intelligence Phase 3, final fix wave part 1 (final-review.md Important I-1 to I-4, Minor M-1 to M-3; ruling FR-a; task-fr1-brief.md).
-- Every function below is re-created whole from its newest body (named above it), with its security, empty search path, revokes and grants.
--  * I-1 (b): public.grant_brief_request refuses while a re-check of the application is queued or running (GR058, "Being recalculated. Try
--    again in a minute."): that re-check saves a new check, which the brief would read.
--  * I-1 (c), ruling T42c-d: a change after call 0 never ends the build. grant_strategy_briefs.build_inputs keeps the inputs call 0 read
--    (public.grant_brief_reuse takes them with the hash), so every later call and the save build from them; public.grant_brief_save names
--    what changed since (p.changed, from the worker's comparison of the two keys) and marks the brief stale. A fact a code or model claim
--    cites that the build read as usable and that was rejected, expired, replaced or lost its document during the build is a stale reason
--    there too, no longer a refusal (private.grant_claim_valid, told those facts by the save; any other unusable fact is still
--    fact_not_usable). public.grant_brief_fail clears the kept inputs, and its
--    inputs_changed words say what call 0 still compares: the research and the grant's record.
--  * I-2: a changed AI-use rule (approved, superseded, or its source changed) marks the grant's ready and approved briefs stale, that agency's
--    for a program-level rule and every agency's for a funder-level one (trigger grant_ai_use_rules_briefs_stale), once per change;
--    grant_brief_save compares the rule the build read (p.ai_rule) with grant_ai_drafting_scope now, as it compares the funder.
--  * I-3: who is told. private.grant_brief_audience: the workspace's assigned staff, the brief's requester and its approver, and the client's
--    owners and admins when the workspace has no assigned staff (an owner running the desk alone). private.grant_briefs_stale and the stale
--    notice of grant_brief_save tell it. grant_brief_approve tells the submitter and the assigned staff the outcome and the next step; the
--    move from strategy_approval back to strategy_in_progress (grant_application_stage_move) tells them it was sent back.
--    private.grant_profile_notify had the same gap: a workspace with no assigned staff now tells the client's owners and admins.
--  * M-1: private.grant_job_failed: a research job's failure (fetch_official_document, extract_section, infer_profile) names its grant and
--    links to its Research page; build_brief is left to grant_brief_fail's own notice.
--  * M-2: private.grant_banned_words: award wording is the word "winning", "winner" or "winners", and "successful proposal(s)" or "successful
--    application(s)" (bannedWords' twin, claims.ts).

-- ---------------------------------------------------------------- I-1 (c): the inputs call 0 read

alter table public.grant_strategy_briefs add column build_inputs jsonb check (build_inputs is null or jsonb_typeof(build_inputs) = 'object');
comment on column public.grant_strategy_briefs.build_inputs is
  'While building: the inputs call 0 read (BriefInputs), which every later call and the save build from (ruling T42c-d); cleared at the save and on failure.';

-- As 20261124000119, and (I-1 (c)) p_inputs: the inputs call 0 read, kept on the building brief with its hash. Otherwise as 2900: when another
-- ready or approved brief of the same application was built from these inputs, the building row is deleted, its requester is told that brief
-- is ready, and its id is returned; otherwise the building brief takes the hash and null is returned. 22023 for a hash that is not sha-256
-- hex, inputs that are not an object, or a brief that is not building.
drop function public.grant_brief_reuse(bigint, text);
create function public.grant_brief_reuse(p_brief_id bigint, p_inputs_hash text, p_inputs jsonb default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_found public.grant_strategy_briefs;
begin
  if coalesce(p_inputs_hash, '') !~ '^[0-9a-f]{64}$' or jsonb_typeof(coalesce(p_inputs, '{}')) <> 'object' then
    raise exception 'A brief''s inputs hash is sha-256 hex, and its inputs an object.' using errcode = '22023';
  end if;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built asks for an earlier one.' using errcode = '22023';
  end if;
  select b.* into v_found from public.grant_strategy_briefs b
  where b.application_id = v_brief.application_id and b.id <> v_brief.id and b.status in ('ready', 'approved') and b.inputs_hash = p_inputs_hash
  order by b.version desc limit 1;
  if v_found.id is null then
    update public.grant_strategy_briefs b set inputs_hash = p_inputs_hash, build_inputs = p_inputs where b.id = v_brief.id;
    return null;
  end if;
  delete from public.grant_strategy_briefs b where b.id = v_brief.id;
  perform private.grant_brief_ready_notify(v_found, v_brief.requested_by);
  return v_found.id;
end;
$$;
revoke execute on function public.grant_brief_reuse(bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.grant_brief_reuse(bigint, text, jsonb) to service_role;

-- As 20261124000121, and (I-1 (c)) the kept inputs are cleared; inputs_changed now happens only before call 0, where the research and the
-- grant's record are compared, and its words say so. Otherwise as 2920: a building brief that cannot be built ends failed, with why:
-- inputs_changed, cap_reached (the monthly AI limit), save_refused or job_failed. Its requester and the client's owners and admins are told it
-- could not be built and what to do next. The next grant_brief_request starts a new version. 22023 for another code or a brief that is not
-- building.
create or replace function public.grant_brief_fail(p_brief_id bigint, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
begin
  if coalesce(p_code, '') not in ('inputs_changed', 'cap_reached', 'save_refused', 'job_failed') then
    raise exception 'A brief fails with inputs_changed, cap_reached, save_refused or job_failed.' using errcode = '22023';
  end if;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built can fail.' using errcode = '22023';
  end if;
  update public.grant_strategy_briefs b set status = 'failed', fail_code = p_code, build_inputs = null where b.id = v_brief.id;
  perform private.grant_notify(v_brief.client_id,
    array[v_brief.requested_by] || private.grant_admins(v_brief.client_id),
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_brief.opportunity_id)
      || ' could not be built' || case p_code
        when 'cap_reached' then '. This client account has reached its monthly AI limit. An owner or admin can raise it in Settings.'
        when 'inputs_changed' then ': the funder research or the grant''s official record changed before it started. Ask for it again.'
        else '. Ask for it again.' end,
    '/clients/' || v_brief.client_id || '/grants/applications/' || v_brief.application_id || '/strategy', 'grant_brief_failed:' || v_brief.id);
end;
$$;
revoke execute on function public.grant_brief_fail(bigint, text) from public, anon, authenticated;
grant execute on function public.grant_brief_fail(bigint, text) to service_role;

-- ---------------------------------------------------------------- I-1 (b): no brief while a re-check waits

-- As 20261124000134, and (I-1 (b)) GR058 ("Being recalculated. Try again in a minute.") while a re-check of the application is queued or
-- running (its dedupe keys, private.grant_recheck_enqueue's), after GR051: that re-check saves a new check, which the brief reads. The rest of
-- 4200's comment holds: from strategy_approval only when the newest built brief is out of date or was approved as Investigate further (the
-- move back is written in this transaction, once every guard passed); 42501, 22023, GR034, GR006, GR050, GR051; a brief already building is
-- returned as it is; audited; returns the brief's id.
create or replace function public.grant_brief_request(p_application_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_grant public.grant_opportunities;
  v_prof public.grant_funder_profiles;
  v_agency bigint;
  v_id bigint;
  v_back boolean;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  -- fix round 1 (T37-c, M-1): from strategy_approval only when the newest built brief is out of date or was approved as Investigate further
  v_back := v_app.stage = 'strategy_approval' and exists (
    select 1 from (select b.status, b.recommendation from public.grant_strategy_briefs b
                   where b.application_id = v_app.id and b.status in ('ready', 'approved', 'stale') order by b.version desc limit 1) n
    where n.status = 'stale' or (n.status = 'approved' and n.recommendation = 'investigate'));
  if v_app.stage <> 'strategy_in_progress' and not v_back then
    raise exception 'Start strategy work on this application before building its brief.' using errcode = '22023';
  end if;
  -- Task 42a (Gate 3C I-3): the guards of the move into strategy work, on both paths, so the request refuses exactly when the move would
  perform private.grant_strategy_guard(v_app);
  v_agency := (select c.agency_id from public.clients c where c.id = v_app.client_id);
  select o.* into v_grant from public.grant_opportunities o where o.id = v_app.opportunity_id;
  select f.* into v_prof from public.grant_funder_profiles f
  where f.opportunity_id = v_grant.id and f.status = 'ready' order by f.version desc, f.id desc limit 1;
  if v_prof.id is null or not private.grant_profile_approved(v_prof.id, v_agency) then
    raise exception 'Approve this grant''s funder research before building a strategy brief.' using errcode = 'GR050';
  end if;
  if v_grant.data_origin = 'live' and v_prof.data_origin <> 'live' then
    raise exception 'This grant''s funder research is test data. Build briefs from live research only.' using errcode = 'GR051';
  end if;
  -- final review I-1 (b): the re-check an approval or a fact change queued saves a new check, which the brief reads
  if exists (select 1 from public.grant_jobs j
             where j.dedupe_key in ('recheck:application:' || v_app.id, 'recheck:application:' || v_app.id || ':next')
               and j.status in ('queued', 'running')) then
    raise exception 'Being recalculated. Try again in a minute.' using errcode = 'GR058';
  end if;

  -- every guard passed: the move back to strategy work, with its event, in this same transaction (as grant_application_stage_move writes it)
  if v_back then
    update public.grant_applications a set stage = 'strategy_in_progress' where a.id = v_app.id;
    insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
    values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, 'strategy_approval', 'strategy_in_progress', 'Building the strategy brief again');
  end if;

  select b.id into v_id from public.grant_strategy_briefs b where b.application_id = v_app.id and b.status = 'building';
  if v_id is not null then
    return v_id;
  end if;
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, opportunity_hash, profile_id,
                                            profile_inputs_hash, eligibility_check_id, test_data, requested_by)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_grant.id,
          coalesce((select max(b.version) from public.grant_strategy_briefs b where b.application_id = v_app.id), 0) + 1, v_grant.content_hash,
          v_prof.id, v_prof.inputs_hash, v_app.latest_check_id, v_grant.data_origin <> 'live' or v_prof.data_origin <> 'live', v_me)
  returning id into v_id;
  perform private.grant_job_enqueue('build_brief', jsonb_build_object('brief_id', v_id, 'call', 0), v_app.client_id, 'brief:' || v_id || ':0', now());
  perform private.audit(v_agency, v_app.client_id, 'grant_brief.request', 'grant_strategy_brief', v_id::text, null,
    jsonb_build_object('application_id', v_app.id, 'opportunity_id', v_grant.id, 'profile_id', v_prof.id, 'moved_back', v_back), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_brief_request(bigint) from public, anon, service_role;
grant execute on function public.grant_brief_request(bigint) to authenticated;

-- ---------------------------------------------------------------- I-3: who is told about a brief

-- The people told about a brief (final review I-3; spec §15.4 "assigned staff"): the workspace's assigned staff, the brief's requester and its
-- approver, and, when the workspace has no assigned staff (owners and admins reach every workspace, so one may run the desk alone), the
-- client's owners and admins. Each once. No API role calls it.
create function private.grant_brief_audience(p_brief public.grant_strategy_briefs) returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select array(select distinct u
               from unnest(s.staff || array[p_brief.requested_by, p_brief.approved_by]
                           || case when cardinality(s.staff) = 0 then private.grant_admins(p_brief.client_id) else '{}'::uuid[] end) u
               where u is not null)
  from (select private.grant_workspace_audience(p_brief.workspace_id) as staff) s;
$$;
revoke execute on function private.grant_brief_audience(public.grant_strategy_briefs) from public, anon, authenticated, service_role;

-- As 20261124000123, and (I-3) each brief's audience is told (private.grant_brief_audience), not only the assigned staff. Otherwise as 3200:
-- marks the ready and approved briefs among p_brief_ids stale with p_reason (grant_briefs_mark_stale) and tells each person once per change,
-- not once per brief: under the brief's client, keyed p_key (grant_notify adds the person, so the same change again is a repeat), linking to
-- the Strategy page of the first application so marked. A brief already stale is not marked or told again. The person acting is not told.
-- Returns how many it marked. No API role calls it.
create or replace function private.grant_briefs_stale(p_brief_ids bigint[], p_reason text, p_key text) returns int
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
  from (select b.client_id, u.user_id, count(*) as n, min(b.application_id) as application_id, min(b.opportunity_id) as opportunity_id
        from public.grant_strategy_briefs b
        join public.grant_workspaces w on w.id = b.workspace_id
        cross join lateral unnest(private.grant_brief_audience(b)) u (user_id)
        where b.id = any (v_ids) and w.status = 'active' and u.user_id is distinct from (select auth.uid())
        group by b.client_id, u.user_id) x;
  return cardinality(v_ids);
end;
$$;
revoke execute on function private.grant_briefs_stale(bigint[], text, text) from public, anon, authenticated, service_role;

-- As 20261124000126, and (I-3) the brief's submitter and the workspace's assigned staff (never the person acting) are told the outcome and
-- what comes next, linking to the Strategy page (the application page for Decline, where Withdraw is). The rest of 3310's comment holds: an
-- owner or admin decides a submitted brief, with a note; 42501, GR004, GR035, 22023, GR044, GR006, GR036, GR040; an older approved brief is
-- superseded; the stage stays strategy_approval; a recheck is queued and the assessment shown cleared until it runs. Audited.
create or replace function public.grant_brief_approve(p_brief_id bigint, p_recommendation text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_app public.grant_applications;
  v_note text := nullif(btrim(p_note), '');
  v_review text;
  v_ranks constant text[] := array['decline', 'investigate', 'proceed'];
  v_me uuid := (select auth.uid());
begin
  select b.* into v_brief from public.grant_strategy_briefs b
  where b.id = p_brief_id and b.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'brief not found' using errcode = '42501';
  end if;
  if not private.is_client_admin(v_brief.client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  select a.* into v_app from public.grant_applications a where a.id = v_brief.application_id for update;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_brief.status <> 'ready' then
    raise exception 'This brief is out of date. Build it again before approving it.' using errcode = 'GR035';
  end if;
  if v_app.stage <> 'strategy_approval' then
    raise exception 'Submit the brief for approval first.' using errcode = '22023';
  end if;
  if coalesce(p_recommendation, '') not in ('proceed', 'investigate', 'decline') or char_length(v_note) > 1000 then
    raise exception 'Choose proceed, investigate or decline, with a note of at most 1,000 characters.' using errcode = '22023';
  end if;
  if private.grant_banned_words(v_note) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  -- fix round 1 (I-1): a grant certainly closed now is capped at decline (spec §10.3); the stored cap is from when the brief was built
  if p_recommendation <> 'decline' and private.grant_application_closed(v_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;
  if array_position(v_ranks, p_recommendation) > array_position(v_ranks, coalesce(v_brief.recommendation_cap, 'decline'))
     or (p_recommendation = 'proceed'
         and (v_brief.test_data or v_app.eligibility_decision is distinct from 'eligible'
              or not exists (select 1 from public.grant_eligibility_checks k join public.grant_opportunities o on o.id = k.opportunity_id
                             where k.id = v_app.latest_check_id and k.decision = 'eligible' and k.opportunity_hash = o.content_hash))) then
    raise exception 'This brief cannot be approved as Proceed yet. The page lists what is still open.' using errcode = 'GR036';
  end if;

  -- the sign-offs of this build of the brief (spec §13.2 steps 8 and 9)
  v_review := case
    when exists (select 1 from public.grant_step_signoffs s
                 where s.application_id = v_app.id and s.kind = 'professional_reviewed' and s.recorded_at >= v_brief.built_at
                   and s.points_acknowledged @> v_brief.professional_points) then 'recorded'
    when exists (select 1 from public.grant_step_signoffs s
                 where s.application_id = v_app.id and s.kind = 'professional_waived' and s.recorded_at >= v_brief.built_at
                   and s.points_acknowledged @> v_brief.professional_points) then 'waived' end;
  if p_recommendation = 'proceed'
     and ((select count(distinct s.step_key) from public.grant_step_signoffs s
           where s.application_id = v_app.id and s.kind = 'client_confirmed' and s.step_key in ('objectives', 'budget')
             and s.recorded_at >= v_brief.built_at) < 2
          or (jsonb_array_length(v_brief.professional_points) > 0 and v_review is null)) then
    raise exception 'Record who confirmed this, and how, before going on.' using errcode = 'GR040';
  end if;

  update public.grant_strategy_briefs b
  set status = 'approved', recommendation = p_recommendation, recommendation_note = v_note, professional_review = v_review, approved_by = v_me,
      approved_at = now()
  where b.id = v_brief.id;
  update public.grant_strategy_briefs b set status = 'superseded'
  where b.application_id = v_app.id and b.id <> v_brief.id and b.status = 'approved';
  if private.grant_recheck_enqueue(v_app.id, v_app.client_id, 'review_approved') is not null then
    update public.grant_applications a set latest_assessment_id = null where a.id = v_app.id and a.latest_assessment_id is not null;
  end if;
  -- final review I-3: the outcome and the next step, to the submitter and the assigned staff
  perform private.grant_notify(v_app.client_id,
    array(select u from unnest(private.grant_workspace_audience(v_app.workspace_id) || v_brief.submitted_by) u where u is distinct from v_me),
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_app.opportunity_id) || ' was approved: '
      || case p_recommendation when 'proceed' then 'Proceed. Next: start writing.'
                               when 'investigate' then 'Investigate further. Next: check what the brief lists, then build it again.'
                               else 'Decline. Next: withdraw the application.' end,
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id || case when p_recommendation = 'decline' then '' else '/strategy' end,
    'grant_brief_approved:' || v_brief.id);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_brief.approve',
    'grant_strategy_brief', v_brief.id::text, null,
    jsonb_build_object('application_id', v_app.id, 'recommendation', p_recommendation, 'note', v_note, 'professional_review', v_review), v_me);
end;
$$;
revoke execute on function public.grant_brief_approve(bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_brief_approve(bigint, text, text) to authenticated;

-- As 20261124000125, and (I-3) the move from strategy_approval back to strategy_in_progress tells the submitter of the newest submitted brief
-- and the workspace's assigned staff (never the person acting) that it was sent back and what comes next, once per move. The rest of 3300's
-- comment holds: the moves into and out of strategy work (ruling P3-12); any member who reaches the workspace; 42501, 22023, CR020, GR044,
-- GR034 and GR006 into strategy_in_progress; writes the event; audited.
create or replace function public.grant_application_stage_move(p_application_id bigint, p_to_stage text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_note text := nullif(btrim(p_note), '');
  v_me uuid := (select auth.uid());
  v_event bigint;
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'A note on a move is at most 500 characters.' using errcode = '22023';
  end if;
  if private.grant_sensitive_kind(v_note) is not null then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  if private.grant_banned_words(v_note) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  if not ((v_app.stage in ('eligibility_review', 'client_information_needed', 'strategy_approval') and p_to_stage = 'strategy_in_progress')
          or (v_app.stage = 'strategy_in_progress' and p_to_stage = 'eligibility_review')) then
    raise exception 'This application cannot move from % to % here.', v_app.stage, coalesce(p_to_stage, 'no stage') using errcode = '22023';
  end if;
  if p_to_stage = 'strategy_in_progress' then
    perform private.grant_strategy_guard(v_app);
  end if;

  update public.grant_applications a set stage = p_to_stage where a.id = v_app.id;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, v_app.stage, p_to_stage, v_note)
  returning id into v_event;
  -- final review I-3: a brief sent back
  if v_app.stage = 'strategy_approval' then
    perform private.grant_notify(v_app.client_id,
      array(select u from unnest(private.grant_workspace_audience(v_app.workspace_id)
                                 || (select b.submitted_by from public.grant_strategy_briefs b where b.application_id = v_app.id and b.submitted_at is not null
                                     order by b.submitted_at desc, b.id desc limit 1)) u
            where u is distinct from v_me),
      'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_app.opportunity_id)
        || ' was sent back. Next: build the brief again.',
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id || '/strategy', 'grant_brief_sent_back:' || v_event);
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_application.stage_move',
    'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage), jsonb_build_object('stage', p_to_stage, 'note', v_note), v_me);
end;
$$;
revoke execute on function public.grant_application_stage_move(bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_application_stage_move(bigint, text, text) to authenticated;

-- As 20261124000057, and (I-3, the same gap) a workspace with no assigned staff tells the client's owners and admins instead. Otherwise as
-- 2200: tells the people of every open application on the grant in an active workspace (one agency's when p_agency_id is set; a private
-- grant's own agency only), never the person acting, linking to the grant's Research page. No API role calls it.
create or replace function private.grant_profile_notify(p_opportunity_id bigint, p_agency_id bigint, p_text text, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_notify(a.client_id,
    array_remove(case when cardinality(private.grant_workspace_audience(a.workspace_id)) > 0 then private.grant_workspace_audience(a.workspace_id)
                      else private.grant_admins(a.client_id) end, (select auth.uid())),
    p_text, '/clients/' || a.client_id || '/grants/' || p_opportunity_id || '/research', p_key)
  from public.grant_applications a
  join public.grant_workspaces w on w.id = a.workspace_id
  join public.clients c on c.id = a.client_id
  join public.grant_opportunities o on o.id = a.opportunity_id
  where a.opportunity_id = p_opportunity_id and private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
    and (o.owner_agency_id is null or c.agency_id = o.owner_agency_id)
    and (p_agency_id is null or c.agency_id = p_agency_id);
end;
$$;
revoke execute on function private.grant_profile_notify(bigint, bigint, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- I-1 (c): a cited fact changed during the build

-- As 20261124000143, and (I-1 (c), ruling T42c-d) a verified fact's cited fact that is not usable (rejected, expired, replaced by an edit, or
-- its document disposed of) is fit for a code or model claim when its build read the fact as usable (p_claim.facts_read, the ids
-- grant_brief_save passes from p.facts_used): it changed during the build, and the save marks the brief stale, so four paid calls are never
-- thrown away. Any other claim on such a fact, a person's among them, is still fact_not_usable. Otherwise as 4310 (its comment holds).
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
    -- Task 43a (ruling G3C-c): code's own claim on the program's details of the brief's grant, in the brief's agency's sight; never a
    -- model's or a person's claim. Fix round 1 (M-2, ruling T42c-d): whether they still say funds are limited is grant_brief_save's to judge (it
    -- saves and marks the brief stale), so a change while the brief was built never throws the paid work away
    when 'program' then case
      when p_claim ->> 'origin' is distinct from 'code' then 'ref_kind'
      when not exists (
        select 1 from public.grant_program_details d
        where d.opportunity_id = (r.e ->> 'program_id')::bigint and d.opportunity_id = v_brief.opportunity_id
          and (d.owner_agency_id is null or d.owner_agency_id = p_agency_id)) then 'program_not_found' end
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
    -- every fact it cites is confirmed, on or before its last day, not replaced by an edit, and its evidence not gone. Final review I-1 (c):
    -- but for a code or model claim's fact that its build read as usable (p_claim.facts_read, the ids grant_brief_save passes): one rejected,
    -- expired, replaced or disposed of during the build is the save's stale reason, not a refusal after the paid calls
    if exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_facts f on f.id = (r ->> 'fact_id')::bigint
               where r ->> 'kind' = 'fact'
                 and not (f.state = 'confirmed' and (f.valid_until is null or f.valid_until >= current_date) and not private.grant_fact_evidence_gone(f)
                          and not exists (select 1 from public.grant_facts n where n.workspace_id = f.workspace_id and n.supersedes_id = f.id))
                 and not coalesce(p_claim ->> 'origin' in ('code', 'model') and jsonb_typeof(p_claim -> 'facts_read') = 'array'
                                  and p_claim -> 'facts_read' @> jsonb_build_array(f.id), false)) then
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
                      or (p_claim ->> 'origin' = 'code' and r ->> 'kind' in ('fact', 'finding', 'program'))) then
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

-- ---------------------------------------------------------------- I-1 (c), I-2, I-3: the save

-- As 20261124000200, and:
--  * (I-1 (c)) p.changed: the parts of the inputs that changed since call 0 read them (briefChanges: check, research, grant, facts, documents,
--    awards, funder, services, ai_rule), each named in the stale reason; a fact a code or model claim cites as a verified fact, read as usable
--    by the build (p.facts_used: confirmed, its evidence in hand; grant_claim_valid is told these as facts_read) and no longer usable
--    (rejected, expired, replaced, its document disposed of) is "a fact it cites", as a newer value of its key already was; the kept inputs
--    are cleared.
--  * (I-2) p.ai_rule: the AI-use rule the build read ({id, rule}); when grant_ai_drafting_scope now gives another, the brief is saved and
--    marked stale, as for the funder.
--  * (I-3) the stale notice goes to the brief's audience (private.grant_brief_audience).
-- A part the database compares itself and the worker names too is said once. Otherwise as 5020 (its comment holds).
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
  v_services boolean;
  v_rule boolean;
  v_changed text[];
  v_read jsonb; -- the facts the build read as usable (p.facts_used)
  v_parts text[];
  v_reason text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'claims', 'section_notes', 'dropped', 'recommendation_proposed', 'recommendation_cap', 'facts_used', 'awards_used', 'missing_keys',
       'professional_points', 'prompt_version', 'schema_version', 'research_run_id', 'award_numbers', 'funder_id', 'services', 'ai_rule', 'changed'))
     or jsonb_typeof(coalesce(v_numbers, '{}')) <> 'object'
     or jsonb_typeof(coalesce(p -> 'funder_id', 'null')) not in ('number', 'null')
     or jsonb_typeof(coalesce(p -> 'services', 'null')) not in ('object', 'null')
     or jsonb_typeof(coalesce(p -> 'ai_rule', 'null')) not in ('object', 'null')
     or jsonb_typeof(coalesce(p -> 'changed', '[]')) <> 'array'
     or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p -> 'changed') = 'array' then p -> 'changed' else '[]' end) x
                where jsonb_typeof(x) <> 'string'
                   or x #>> '{}' not in ('check', 'research', 'grant', 'facts', 'documents', 'awards', 'funder', 'services', 'ai_rule'))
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
  v_changed := array(select jsonb_array_elements_text(coalesce(p -> 'changed', '[]')));
  v_read := coalesce((select jsonb_agg(e -> 'id') from jsonb_array_elements(coalesce(p -> 'facts_used', '[]')) e
                      where jsonb_typeof(e) = 'object' and jsonb_typeof(e -> 'id') = 'number' and e ->> 'state' = 'confirmed'
                        and (e ->> 'evidence_gone') is distinct from 'true'), '[]');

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

  -- the first stored claim that does not fit its label, as the brief's agency reads the research; Task 42d: with the numbers the build read;
  -- final review I-1 (c): and the facts it read as usable (confirmed, their evidence in hand), by p.facts_used
  select x.reason into v_bad
  from (select c.id, private.grant_claim_valid(to_jsonb(c) || jsonb_build_object('award_numbers', v_numbers, 'facts_read', v_read),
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
      schema_version = p ->> 'schema_version', research_run_id = (p ->> 'research_run_id')::bigint, draft_claims = '{}', build_inputs = null
  where b.id = v_brief.id
  returning b.* into v_brief;
  update public.grant_strategy_briefs b set status = 'superseded'
  where b.application_id = v_brief.application_id and b.id <> v_brief.id and b.status in ('ready', 'stale');
  -- Task 42d (Minor 5): the paid work is kept, and the brief says it is out of date when the linked records changed while it was built. Fix
  -- round 1 (M-1): or when a newer value of a fact a code or model claim cites was confirmed while it ran (grant_claim_valid leaves that to here)
  v_live := case when v_numbers is not null then public.grant_award_pattern_numbers(v_brief.opportunity_id) end;
  v_awards := exists (select 1 from unnest(array['award_ids', 'm', 'capped', 'listings', 'fiscal_years', 'kinds']) k
                      where v_numbers is not null and v_numbers -> k is distinct from v_live -> k);
  -- final review I-1 (c): or when such a fact is no longer usable (rejected, expired, replaced by an edit, its document disposed of)
  v_facts := exists (select 1 from public.grant_brief_claims c join public.grant_brief_claim_refs r on r.claim_id = c.id
                     join public.grant_facts f on f.id = r.fact_id
                     where c.brief_id = v_brief.id and c.claim_type = 'verified_fact' and c.origin in ('code', 'model')
                       and (not (f.state = 'confirmed' and (f.valid_until is null or f.valid_until >= current_date) and not private.grant_fact_evidence_gone(f)
                                 and not exists (select 1 from public.grant_facts n where n.workspace_id = f.workspace_id and n.supersedes_id = f.id))
                            or (f.field_key is not null and not (f.id = any (private.grant_known_fact_ids(
                                  (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.grant_facts x where x.workspace_id = v_brief.workspace_id), current_date))))));
  -- Task 43a fix round 1 (M-2, ruling T42c-d): or when the program's details and the brief disagree on funds (code writes the funds risk exactly
  -- when the details it read said funds are limited), so they changed while it was built
  v_funds := exists (select 1 from public.grant_program_details d where d.opportunity_id = v_brief.opportunity_id and d.funds_limited)
             is distinct from exists (select 1 from public.grant_brief_claim_refs r where r.brief_id = v_brief.id and r.kind = 'program');
  -- Task 43b (ruling T43a-e): or when the grant's funder (its AI-use rule and research are read through it) is not the one the build read
  v_funder := p ? 'funder_id' and (p ->> 'funder_id')::bigint is distinct from public.grant_funder_of(v_brief.opportunity_id);
  -- Task 48a (M-1, ruling T42c-d): or when the services risk the build read (p.services: the program's quote and vendor rules while the grant may
  -- cover what the agency sells, else null) is not what private.grant_may_cover_services and the program's details give now. Its federal part
  -- comes from the funder and the research, which the checks above compare.
  v_services := p ? 'services' and nullif(p -> 'services', 'null'::jsonb) - 'federal' is distinct from (
    select jsonb_build_object('quotesRequired', d.quotes_required, 'approvedProvider', d.approved_provider_required)
    from public.grant_program_details d
    where d.opportunity_id = v_brief.opportunity_id
      and private.grant_may_cover_services(v_brief.opportunity_id, (select c.agency_id from public.clients c where c.id = v_brief.client_id)));
  -- final review I-2: or when the effective AI-use rule (the brief's risk claim and professional points are written from it) is not the one read
  v_rule := p ? 'ai_rule' and nullif(p -> 'ai_rule', 'null'::jsonb) is distinct from (
    select jsonb_build_object('id', s.rule_id, 'rule', s.rule) from public.grant_ai_drafting_scope(v_brief.application_id) s);
  v_parts := array_remove(array[
    case when 'check' = any (v_changed) then 'the eligibility check' end,
    case when 'research' = any (v_changed) then 'the funder research' end,
    case when 'grant' = any (v_changed) then 'the grant''s official record' end,
    case when v_awards or 'awards' = any (v_changed) then 'the award records linked to this grant' end,
    case when v_facts then 'a fact it cites' when 'facts' = any (v_changed) then 'the facts it read' end,
    case when 'documents' = any (v_changed) then 'the customer''s documents' end,
    case when v_funds then 'what the program says about its funds' end,
    case when v_funder or 'funder' = any (v_changed) then 'the grant''s funder' end,
    case when v_services or 'services' = any (v_changed) then 'what we sell or the program''s buying rules' end,
    case when v_rule or 'ai_rule' = any (v_changed) then 'the funder''s rule on AI-written text' end], null);
  v_reason := case cardinality(v_parts) when 0 then null when 1 then v_parts[1]
                   else array_to_string(v_parts[1:cardinality(v_parts) - 1], ', ') || ' and ' || v_parts[cardinality(v_parts)] end;
  v_reason := upper(left(v_reason, 1)) || substr(v_reason, 2) || ' changed while it was built.';
  if v_reason is null then
    perform private.grant_brief_ready_notify(v_brief, v_brief.requested_by);
  else
    -- fix round 1 (I-3): one notice to each person, with one story and who acts; no "ready". Final review I-3: the brief's audience
    perform public.grant_briefs_mark_stale(array[v_brief.id], v_reason);
    perform private.grant_notify(v_brief.client_id, private.grant_brief_audience(v_brief),
      'The strategy brief for ' || (select left(btrim(o.title), 100) from public.grant_opportunities o where o.id = v_brief.opportunity_id)
        || ' was built, but it is already out of date: ' || lower(left(v_reason, 1)) || substr(v_reason, 2, char_length(v_reason) - 2)
        || '. Build it again on the Strategy page before it is approved.',
      '/clients/' || v_brief.client_id || '/grants/applications/' || v_brief.application_id || '/strategy', 'grant_brief_stale_at_save:' || v_brief.id);
  end if;
end;
$$;
revoke execute on function public.grant_brief_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_brief_save(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- I-2: an AI-use rule changed

-- A rule approved, superseded, or whose source stopped (or started again) holding it: the briefs of its grant that are ready or approved, that
-- agency's for a program-level rule and every agency's for a funder-level one (each grant whose funder chain holds the rule's funder), go
-- stale, once per change of the rule (private.grant_briefs_stale). No API role calls it.
create function private.grant_ai_rule_briefs_stale() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_briefs_stale(array(
      select b.id from public.grant_strategy_briefs b join public.clients c on c.id = b.client_id
      where b.status in ('ready', 'approved')
        and case when new.opportunity_id is not null then b.opportunity_id = new.opportunity_id and c.agency_id = new.owner_agency_id
                 else coalesce(new.funder_id = any (public.grant_funder_chain(public.grant_funder_of(b.opportunity_id))), false) end),
    'The funder''s rule on AI-written text changed.',
    'grant_brief_stale:ai_rule:' || new.id || ':' || md5(concat_ws('|', new.approved_at, new.superseded_at, new.source_changed_at)));
  return null;
end;
$$;
revoke execute on function private.grant_ai_rule_briefs_stale() from public, anon, authenticated, service_role;
create trigger grant_ai_use_rules_briefs_stale after update of approved_at, superseded_at, source_changed_at on public.grant_ai_use_rules
  for each row when (old.approved_at is distinct from new.approved_at or old.superseded_at is distinct from new.superseded_at
                     or old.source_changed_at is distinct from new.source_changed_at)
  execute function private.grant_ai_rule_briefs_stale();

-- ---------------------------------------------------------------- M-1: a research job's failure

-- As 20261124000201, and (M-1) a failed fetch_official_document, extract_section or infer_profile job names its grant (the payload's
-- opportunity_id, or its document's grant) and links to that grant's Research page, in words of its own; a failed build_brief job tells nobody
-- here, since grant_brief_fail already told its requester, owners and admins. A research job whose grant is not known keeps the generic words.
-- Otherwise as 5030 (its comment holds).
create or replace function private.grant_job_failed(p_job public.grant_jobs) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text := left(coalesce(p_job.last_error_code, 'unknown'), 100);
  v_source text := case p_job.kind when 'sync_grants_gov' then 'grants_gov' when 'sync_sam' then 'sam_listings' end;
  v_additions boolean := p_job.kind = 'sync_awards' and p_job.payload ->> 'phase' = 'enrich';
  v_name text;
  v_key text;
  v_text text; -- the platform's own agency's words
  v_team text; -- every other agency's
  v_head text;
  v_setup text;
  v_tail text;
  v_platform bigint := private.platform_agency_id();
  v_owner bigint; -- the agency that owns a fetched item (null: a shared item)
  v_for_program boolean; -- fix round 1 (m-1): a failed watch_page job's page is a program's (false: a list of programs, or no such page)
  -- M-1: a setup step, the platform owner's (GR030); Task 48a (M-4): a watched page, which only the platform owner adds and stops
  v_owner_only boolean := (p_job.kind = 'sync_ca_portal' and v_code = 'source_not_approved') or p_job.kind = 'watch_page';
  v_grant bigint; -- final review M-1: the grant a research job read
  v_title text;
  v_path text := '/grants/sources'; -- where the notice links, under each recipient's client
begin
  if p_job.kind = 'build_brief' then
    return; -- final review M-1: grant_brief_fail tells of a brief that could not be built
  end if;
  if p_job.kind = 'watch_page' then
    v_for_program := coalesce((select w.opportunity_id is not null from public.grant_watched_pages w
                               where w.id = case when coalesce(p_job.payload ->> 'watched_page_id', '') ~ '^[0-9]{1,18}$'
                                                 then (p_job.payload ->> 'watched_page_id')::bigint end), false);
  end if;
  if p_job.kind = 'extract_document' then
    if p_job.client_id is not null and coalesce(p_job.payload ->> 'grant_document_id', '') ~ '^[0-9]{1,18}$' then
      perform public.grant_extraction_status(p_job.client_id, (p_job.payload ->> 'grant_document_id')::bigint, null, 'failed', null, null, v_code);
    end if;
    return;
  end if;
  if p_job.kind in ('fetch_official_document', 'extract_section', 'infer_profile') then
    select o.id, left(btrim(o.title), 150) into v_grant, v_title
    from public.grant_opportunities o
    where o.id = coalesce(
      case when coalesce(p_job.payload ->> 'opportunity_id', '') ~ '^[0-9]{1,18}$' then (p_job.payload ->> 'opportunity_id')::bigint end,
      (select i.opportunity_id from public.grant_knowledge_items i
       where i.id = case when coalesce(p_job.payload ->> 'item_id', '') ~ '^[0-9]{1,18}$' then (p_job.payload ->> 'item_id')::bigint end));
  end if;

  if v_source is not null then
    update public.grant_sources s
    set status = 'failing', last_error_code = v_code, last_attempt_at = now(),
        status_reason = case when s.last_error_code = v_code then s.status_reason end
    where s.key = v_source
    returning s.name into v_name;
    v_key := 'source_failing:' || v_source || ':' || current_date;
    v_head := coalesce(v_name, v_source) || ' could not be read (error ' || v_code || '). ';
    v_setup := case
                 when v_code in ('http_401', 'http_403') then 'Check its key in the setup steps on the Sources page. '
                 when v_code = 'quota_exceeded' then 'Its daily limit was reached, and a higher limit may be needed (see the setup steps on the Sources page). '
                 when v_code = 'too_many_pages' then 'It lists more pages than the daily sync reads; the rest wait until that limit is raised. '
                 else '' end;
    v_tail := case v_source when 'grants_gov' then 'Its grants are kept, and open ones show Unverified after 72 hours without a sync.'
                            else 'Its programs are kept as they were.' end
              || case when v_code = 'too_many_pages' then '' else ' The next daily sync tries again.' end;
    v_text := v_head || v_setup || v_tail;
    v_team := v_head
              || case when v_setup = '' then ''
                      else 'Sources and their keys are set up by the platform team. If a source stays unavailable, contact support. ' end
              || v_tail;
  elsif v_grant is not null then
    -- final review M-1: one notice per grant and kind a day, opening that grant's Research page (spec §16.2's words for what to do)
    v_key := 'grant_job_failed:' || p_job.kind || ':' || v_grant || ':' || current_date;
    v_path := '/grants/' || v_grant || '/research';
    v_text := case p_job.kind
      when 'fetch_official_document' then 'An official document of ' || v_title || ' could not be read (error ' || v_code
        || '). What was read before is kept. Open its Research page to check its documents, and add what a document says by hand from the official page.'
      when 'extract_section' then 'A section of ' || v_title || '''s documents could not be read (error ' || v_code
        || '). The other sections stand. Open its Research page to try again, or add the items by hand.'
      else 'The funder research for ' || v_title || ' could not be finished (error ' || v_code
        || '). The sections already read are kept. Open its Research page to start it again.' end;
    v_team := v_text;
  else
    v_key := 'grant_job_failed:' || case when v_additions then 'sync_awards_additions' else p_job.kind end || ':' || current_date;
    v_text := case p_job.kind
      when 'fetch_detail' then 'A Grants.gov record could not be read again (error ' || v_code || '). The next daily sync tries again.'
      when 'expire_facts' then 'Expired facts could not be marked today (error ' || v_code || '). Tomorrow''s run tries again.'
      when 'recheck' then 'An eligibility re-check after a grant change did not run (error ' || v_code || '). The check runs again at the next daily sync.'
      when 'sync_awards' then case when v_additions
        then 'Extra details for award records from NIH or NSF could not be read (error ' || v_code || '). The award records themselves are stored and linked; these details are tried again at the next refresh.'
        else 'Award records could not be read (error ' || v_code || '). The award records already stored are kept, and the daily research run tries again.' end
      when 'sync_ca_portal' then case when v_code = 'source_not_approved'
        then 'California grants were not read: the platform owner has not approved the California Grants Portal on the Sources page yet.'
        when v_code = 'too_many_pages'
        then 'California grants could not all be read (error too_many_pages): the California Grants Portal lists more pages than the daily sync reads. The grants on the pages it read are kept; the rest wait until that limit is raised.'
        else 'California grants could not be read from the California Grants Portal (error ' || v_code || '). The grants already stored are kept, open ones show Unverified after 72 hours without a sync, and the next daily sync tries again.' end
      -- fix round 1 (m-1): a failed job leaves the page due, so the hourly schedule queues it again; a list of programs names no program
      when 'watch_page' then 'An official page could not be checked (error ' || v_code || '). '
        || case when v_for_program then 'Its program keeps its status;' else 'Nothing about any program changed;' end
        || ' the page is checked again within the hour. See Sources, Watched pages.'
      else 'A grant background job failed (error ' || v_code || ').' end;
    v_team := v_text;
  end if;

  if p_job.client_id is not null then
    -- a client's job: its owners and admins, each once a day (one already told today is left out: no repeat, nothing marked unread)
    perform private.grant_notify(p_job.client_id,
      array(select u from unnest(private.grant_admins(p_job.client_id)) u
            where not exists (select 1 from public.notifications n where n.client_id = p_job.client_id and n.engine_key = v_key || ':' || u)),
      case when (select c.agency_id from public.clients c where c.id = p_job.client_id) = v_platform then v_text else v_team end,
      '/clients/' || p_job.client_id || v_path, v_key);
  else
    -- a public job: each owner or admin of a client with an active grant workspace, once a day, under their first such client. A document's
    -- fetch only its own agency's (an agency's own global or funder item), or the platform agency's for a shared item (only the platform
    -- owner reviews those; nobody while there is no platform agency): Task 13b and its fix round 1 (ruling T13-f)
    if p_job.kind = 'fetch_official_document' then
      v_owner := (select i.owner_agency_id from public.grant_knowledge_items i
                  where i.id = case when coalesce(p_job.payload ->> 'item_id', '') ~ '^[0-9]{1,18}$' then (p_job.payload ->> 'item_id')::bigint end);
    end if;
    perform private.grant_notify(x.client_id, array[x.u], case when x.agency_id = v_platform then v_text else v_team end,
      '/clients/' || x.client_id || v_path, v_key)
    from (select distinct on (u) u, c.id as client_id, c.agency_id
          from public.clients c
          cross join lateral unnest(private.grant_admins(c.id)) u
          where c.deleted_at is null
            and exists (select 1 from public.grant_workspaces w where w.client_id = c.id and w.status = 'active')
            and (p_job.kind <> 'fetch_official_document' or c.agency_id = coalesce(v_owner, v_platform))
            and (not v_owner_only or (c.agency_id = v_platform
                                      and exists (select 1 from public.agency_members m where m.agency_id = c.agency_id and m.user_id = u and m.role = 'owner')))
          order by u, c.id) x
    where not exists (select 1 from public.notifications n where n.user_id = x.u and n.engine_key = v_key || ':' || x.u);
  end if;
exception when others then
  raise warning 'grant_job_failed: job % (%) not reported: %', p_job.id, p_job.kind, sqlstate;
end;
$$;
revoke execute on function private.grant_job_failed(public.grant_jobs) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M-2: award wording

-- As 20261124000128, and (M-2) the award wording is the word "winning", "winner" or "winners", and "successful proposal(s)" or "successful
-- application(s)": AWARD_WORDING (claims.ts), with JavaScript's \b spelled out as 3420 spells it, so both answer alike next to an accented
-- letter (brief-sql-lists.test.ts; the cases in tests/fixtures/grants/twin-cases.json). PROMISE is unchanged. Its callers are unchanged.
create or replace function private.grant_banned_words(t text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(t ~* 'guarantee|will win|likely to win|(?<![A-Za-z0-9_])chances?(?![A-Za-z0-9_])|(?<![A-Za-z0-9_])odds(?![A-Za-z0-9_])|probability|success rate|funding rate|award rate|%[^\n\r\u2028\u2029]{0,40}(?:success|approval)|(?:success|approval)[^\n\r\u2028\u2029]{0,40}%|(?:%|percent)[^\n\r\u2028\u2029]{0,12}(?<![A-Za-z0-9_])of (?:the )?(?:proposals|applications|applicants|submissions)'
                  or t ~* '(?<![A-Za-z0-9_])winn(?:ing|ers?)(?![A-Za-z0-9_])|successful (?:proposal|application)s?', false);
$$;
revoke execute on function private.grant_banned_words(text) from public, anon, authenticated, service_role;
