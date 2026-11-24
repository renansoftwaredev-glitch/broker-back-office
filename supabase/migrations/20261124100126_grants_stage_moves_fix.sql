-- Grant intelligence Phase 3 Task 33 fix round 1 (task-33-review.md I-1, I-2; ruling T33-a). 20261124100125 is unchanged; each function
-- re-created here carries its full body from 3300 with only the change named, its security settings, revokes and grants.
--  * I-2: private.grant_strategy_guard refuses an application with no eligibility decision yet (22023, "Check eligibility before starting
--    strategy work."): spec §15.1 starts strategy work only on an ELIGIBLE or NEEDS VERIFICATION application. The move into
--    strategy_in_progress and the submit both go through it.
--  * I-1: grant_brief_approve raises GR006 for any recommendation but decline when the application's grant is certainly closed now
--    (private.grant_application_closed): spec §10.3 caps a Closed grant at decline, and the stored cap was set when the brief was built.

-- ---------------------------------------------------------------- the guard

-- As 20261124100125; new (I-2): 22023 for an application with no eligibility decision yet, before GR034 and GR006.
create or replace function private.grant_strategy_guard(p_app public.grant_applications) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_app.eligibility_decision is null then
    raise exception 'Check eligibility before starting strategy work.' using errcode = '22023';
  end if;
  if p_app.eligibility_decision = 'ineligible' then
    raise exception 'This customer is not eligible for this grant, so strategy work cannot start.' using errcode = 'GR034';
  end if;
  if private.grant_application_closed(p_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;
end;
$$;
revoke execute on function private.grant_strategy_guard(public.grant_applications) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the approval

-- As 20261124100125; new (I-1): GR006 for proceed or investigate when the grant is certainly closed now, after GR044 and before GR036. Otherwise
-- as 3300: an owner or admin decides a submitted brief (spec §10.3, §10.4, §13.3), with a note (at most 1,000 characters). 42501 for a brief the
-- caller does not reach; GR004 for staff; GR035 unless the brief is ready; 22023 for an archived workspace, an application not at
-- strategy_approval or a recommendation other than proceed, investigate or decline; GR044 for a promise or odds in the note; GR036 for a
-- recommendation above the brief's cap, or for proceed on test data (carry 2) or when the customer is not ELIGIBLE for the grant as it is now;
-- GR040 for proceed unless the client confirmed the objectives and the budget and, when the brief lists points for a grant professional, a
-- review (or an owner's or admin's waiver) acknowledges every one, each recorded since the brief was built. An older approved brief of the
-- application is superseded; the stage stays strategy_approval; a recheck is queued and the assessment shown cleared until it runs. Audited.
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
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_brief.approve',
    'grant_strategy_brief', v_brief.id::text, null,
    jsonb_build_object('application_id', v_app.id, 'recommendation', p_recommendation, 'note', v_note, 'professional_review', v_review), v_me);
end;
$$;
revoke execute on function public.grant_brief_approve(bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_brief_approve(bigint, text, text) to authenticated;
