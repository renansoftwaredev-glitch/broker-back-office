-- Grant platform Phase 5 Task 6 fix round 1 (task-6-review.md I1, I2, M1, M6): public.grant_application_outside_move re-created with its full
-- body and grants.
--  * I1: an application with no saved check is refused (GR513), live or test data.
--  * I2: a sensitive number in the note is refused (CR020); grant_application_events.note has no guard of its own.
--  * M1: the grant record is read for share. M6: the stage move and its event go through private.grant_version_stage_move.

-- Starts the outside track and moves the application to drafting. 42501 for an application the caller does not reach (or none); GR004 for
-- staff; 22023 for a target other than 'drafting', a note outside 10 to 1,000 characters, an application not at eligibility_review or
-- client_information_needed, and one already on a track (a platform application cannot use this); GR014 for an archived workspace; GR006 for a
-- grant that is certainly closed; GR513 unless the latest check is ELIGIBLE for the grant as it is now (the check's version is the record's
-- current content_hash), or, for a test-data grant (C-8, fixtures can never be eligible), any decision but INELIGIBLE. The lead is told when
-- they still work on this customer's grants (ruling T1-a). CR020 for a sensitive number in the note; GR513 also for an application with no saved check (fix round 1 I1). Audited
-- (grant_application.outside_move).
create or replace function public.grant_application_outside_move(p_application_id bigint, p_to_stage text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_note text := btrim(p_note);
  v_live boolean;
  v_decision text;
  v_current boolean;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if not private.is_client_admin(v_app.client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_to_stage is distinct from 'drafting' then
    raise exception 'This move only starts the outside track, at drafting.' using errcode = '22023';
  end if;
  if coalesce(char_length(v_note), 0) not between 10 and 1000 then
    raise exception 'Say in 10 to 1,000 characters why this is prepared outside the platform.' using errcode = '22023';
  end if;
  if private.grant_sensitive_kind(v_note) is not null then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020'; -- the note lands in grant_application_events, which has no guard
  end if;
  if v_app.prep_track is not null or v_app.stage not in ('eligibility_review', 'client_information_needed') then
    raise exception 'The outside track starts once, from the eligibility stages.' using errcode = '22023';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if private.grant_application_closed(v_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;

  -- for share: the worker's upsert cannot move the version while this runs (as grant_check_save's backstop)
  select k.decision, k.opportunity_hash = o.content_hash, o.data_origin = 'live' into v_decision, v_current, v_live
  from public.grant_opportunities o
  left join public.grant_eligibility_checks k on k.id = v_app.latest_check_id
  where o.id = v_app.opportunity_id
  for share of o;
  -- every application starts with no check: a check must have run. Live: ELIGIBLE for this version. Test data: any decision but INELIGIBLE.
  if v_decision is null or (v_live and (v_decision <> 'eligible' or not coalesce(v_current, false))) or (not v_live and v_decision = 'ineligible') then
    raise exception 'This customer must be eligible for the grant as it is now before writing starts. Check eligibility again.' using errcode = 'GR513';
  end if;

  update public.grant_applications a set prep_track = 'outside' where a.id = v_app.id;
  perform private.grant_version_stage_move(v_app, 'drafting', v_note);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_application.outside_move',
    'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage, 'prep_track', null),
    jsonb_build_object('stage', 'drafting', 'prep_track', 'outside'), v_me);
  if v_app.lead_user_id is not null and v_app.lead_user_id = any (private.grant_ops_reachable_users(v_app.workspace_id)) then
    perform private.grant_notify(v_app.client_id, array_remove(array[v_app.lead_user_id], v_me),
      'Preparing ' || private.grant_ops_application_words(v_app.id) || ' outside the platform has started. Upload the final file.',
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:outside:' || v_app.id);
  end if;
end;
$$;
revoke execute on function public.grant_application_outside_move(bigint, text, text) from public, anon;
grant execute on function public.grant_application_outside_move(bigint, text, text) to authenticated;
