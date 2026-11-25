-- Phase 5 bridge B6 (docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md, "B6"): a fact changed while the application is
-- being written. A fact edit at drafting or internal review marks the strategy brief stale, and until now nothing but Withdraw was left.
--  * private.grant_brief_while_writing: the platform track at drafting or internal review (from client review on nothing is reopened, B6-d; the
--    outside track has no brief).
--  * grant_brief_request (from 20261124100205), grant_brief_submit (from 20261124100125), grant_brief_approve (from 20261124100205): there, the
--    newest built brief that is out of date or was approved as Investigate further is built again, submitted (the owners and admins are told) and
--    approved again, and the stage stays: no move, no event. Each keeps every other check, its own audit row and its notices; the approval's
--    Proceed notice says what comes next there (take the new research). Re-created whole.
--  * grant_review_counts (from 20261124100144): briefs_waiting also counts a brief submitted while its application is being written.
-- The research is then taken through Phase 4's own path (grant_writer_input_take, unchanged): B6-b.

-- Whether the application is being written on the platform: the stages where a stale brief is approved again without moving the stage (B6-a).
-- No API role calls it.
create function private.grant_brief_while_writing(p_app public.grant_applications) returns boolean
language sql immutable set search_path = ''
as $$
  select p_app.stage in ('drafting', 'internal_review') and p_app.prep_track is distinct from 'outside';
$$;
revoke execute on function private.grant_brief_while_writing(public.grant_applications) from public, anon, authenticated, service_role;

-- As 20261124100205; new (B6-a): while the application is being written on the platform, a newest built brief that is out of date, or was approved
-- as Investigate further, is built again where the application stands (no move, no event). Otherwise as 20261124100205; its words there hold.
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
  v_again boolean; -- B6: the newest built brief is one to build again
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
  v_again := exists (
    select 1 from (select b.status, b.recommendation from public.grant_strategy_briefs b
                   where b.application_id = v_app.id and b.status in ('ready', 'approved', 'stale') order by b.version desc limit 1) n
    where n.status = 'stale' or (n.status = 'approved' and n.recommendation = 'investigate'));
  v_back := v_app.stage = 'strategy_approval' and v_again;
  -- B6-a: the same while the application is written on the platform, where it moves nothing
  if v_app.stage <> 'strategy_in_progress' and not v_back and not (v_again and private.grant_brief_while_writing(v_app)) then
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

-- As 20261124100125; new (B6): a ready brief of an application being written on the platform is submitted too, and the application stays at its stage
-- (no move, no event). Otherwise as 20261124100125; its words there hold: 42501, 22023, GR035 and the strategy guard's refusals; audited.
create or replace function public.grant_brief_submit(p_brief_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_app public.grant_applications;
  v_me uuid := (select auth.uid());
begin
  select b.* into v_brief from public.grant_strategy_briefs b
  where b.id = p_brief_id and b.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'brief not found' using errcode = '42501';
  end if;
  -- the application, then the brief, as grant_brief_request locks them
  select a.* into v_app from public.grant_applications a where a.id = v_brief.application_id for update;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_brief.status = 'stale' then
    raise exception 'This brief is out of date. Build it again before approving it.' using errcode = 'GR035';
  end if;
  if v_brief.status <> 'ready' then
    raise exception 'Only a ready brief is submitted for approval.' using errcode = '22023';
  end if;
  if v_app.stage <> 'strategy_in_progress' and not private.grant_brief_while_writing(v_app) then
    raise exception 'This application is not in strategy work.' using errcode = '22023';
  end if;
  perform private.grant_strategy_guard(v_app);

  update public.grant_strategy_briefs b set submitted_by = v_me, submitted_at = now() where b.id = v_brief.id;
  if not private.grant_brief_while_writing(v_app) then -- B6: an application being written stays where it is
    update public.grant_applications a set stage = 'strategy_approval' where a.id = v_app.id;
    insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
    values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, 'strategy_in_progress', 'strategy_approval', 'Strategy brief submitted for approval');
  end if;
  perform private.grant_notify(v_app.client_id, array(select u from unnest(private.grant_admins(v_app.client_id)) u where u is distinct from v_me),
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_app.opportunity_id) || ' waits for approval.',
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id || '/strategy', 'grant_brief_submitted:' || v_brief.id);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_brief.submit',
    'grant_strategy_brief', v_brief.id::text, null, jsonb_build_object('application_id', v_app.id, 'version', v_brief.version), v_me);
end;
$$;
revoke execute on function public.grant_brief_submit(bigint) from public, anon, service_role;
grant execute on function public.grant_brief_submit(bigint) to authenticated;

-- As 20261124100205; new (B6-a): a submitted brief of an application being written on the platform is approved there, and the notice of a Proceed
-- says to take the new research on the Writing page and links to it. Otherwise as 20261124100205; its words there hold.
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
  -- B6-a: at strategy approval, or, once submitted, while the application is written on the platform
  if v_app.stage <> 'strategy_approval' and not (private.grant_brief_while_writing(v_app) and v_brief.submitted_at is not null) then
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
      || case p_recommendation when 'proceed' then case when private.grant_brief_while_writing(v_app)
                                                        then 'Proceed. Next: take the new research on the Writing page.'
                                                        else 'Proceed. Next: start writing.' end
                               when 'investigate' then 'Investigate further. Next: check what the brief lists, then build it again.'
                               else 'Decline. Next: withdraw the application.' end,
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id
      || case when p_recommendation = 'decline' then ''
              when p_recommendation = 'proceed' and private.grant_brief_while_writing(v_app) then '/writing' else '/strategy' end,
    'grant_brief_approved:' || v_brief.id);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_brief.approve',
    'grant_strategy_brief', v_brief.id::text, null,
    jsonb_build_object('application_id', v_app.id, 'recommendation', p_recommendation, 'note', v_note, 'professional_review', v_review), v_me);
end;
$$;
revoke execute on function public.grant_brief_approve(bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_brief_approve(bigint, text, text) to authenticated;

-- As 20261124100144; new (B6): briefs_waiting also counts a ready brief submitted while its application is being written on the platform.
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
                       where b.status = 'ready'
                         and (a.stage = 'strategy_approval' or (b.submitted_at is not null and private.grant_brief_while_writing(a)))
                         and c.agency_id = v_agency and w.status = 'active'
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
