-- Grant platform Phase 5 Task 1 (spec §5.1, §5.8, §5.9, §5.10; contracts C-1, C-6): the foundation of agency operations.
--  * grant_applications.lead_user_id: the person responsible, an owner or admin of the agency or staff assigned to the workspace (GR501).
--    grant_application_lead_set sets it (owners and admins; staff take only an application with no lead, for themselves: GR004), tells the
--    new lead and is audited (grant_application.lead_set). When a lead's grant_workspace_staff row goes and they no longer reach the
--    workspace, grant_ops_lead_cleanup clears the lead and tells the owners and admins.
--  * grant_applications.prep_track: null until writing starts, then 'platform' or 'outside'; once set it never changes (22023).
--  * private.grant_ops_stage_guard: Phase 5's stage invariants (§5.8), whoever moves the stage. Moves it does not name pass unchanged (C-1).
--    Tasks 7, 9 and 10 re-create it with their rules, each in its own section.
-- Additive only (C-6): two nullable columns and grant_ops_ triggers on grant_applications, one trigger on grant_workspace_staff.

-- ---------------------------------------------------------------- columns

-- no foreign key: the record outlives the account (as created_by); losing the workspace clears it (grant_ops_lead_cleanup)
alter table public.grant_applications add column lead_user_id uuid;
alter table public.grant_applications add column prep_track text check (prep_track in ('platform', 'outside'));

-- ---------------------------------------------------------------- helpers (no API role calls them)

-- The people who may lead an application of a workspace: the agency's owners and admins, then the workspace's assigned staff.
create function private.grant_ops_reachable_users(p_workspace_id bigint) returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select private.grant_admins(w.client_id) || private.grant_workspace_audience(w.id)
  from public.grant_workspaces w where w.id = p_workspace_id;
$$;
revoke execute on function private.grant_ops_reachable_users(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the track is set once

create function private.grant_ops_prep_track_once() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'An application keeps its preparation track once it is set.' using errcode = '22023';
end;
$$;
revoke execute on function private.grant_ops_prep_track_once() from public, anon, authenticated, service_role;
create trigger grant_ops_prep_track_once before update of prep_track on public.grant_applications
  for each row when (old.prep_track is not null and new.prep_track is distinct from old.prep_track)
  execute function private.grant_ops_prep_track_once();

-- ---------------------------------------------------------------- the stage guard (spec §5.8)

-- Refuses a stage move that breaks a Phase 5 invariant, whoever moves it. Every move no section names passes unchanged (C-1).
create function private.grant_ops_stage_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  -- the outside track (Task 1): the strategy steps do not apply
  if new.prep_track = 'outside' and new.stage in ('strategy_in_progress', 'strategy_approval') then
    raise exception 'This application is being prepared outside the platform, so the strategy steps do not apply.' using errcode = 'GR512';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_ops_stage_guard() from public, anon, authenticated, service_role;
create trigger grant_ops_stage_guard before update of stage on public.grant_applications
  for each row when (new.stage is distinct from old.stage) execute function private.grant_ops_stage_guard();

-- ---------------------------------------------------------------- the lead

-- Makes p_user_id the application's lead and tells them (unless they chose themselves). The same lead again changes nothing. 42501 for an
-- application the caller does not reach (or none); GR004 for staff choosing someone else or replacing a lead; GR501 for a person who is not
-- an owner or admin of the agency nor assigned to the workspace (or no one). Audited.
create function public.grant_application_lead_set(p_application_id bigint, p_user_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_company text;
  v_title text;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if v_app.lead_user_id = p_user_id then
    return;
  end if;
  if not private.is_client_admin(v_app.client_id) and (v_app.lead_user_id is not null or p_user_id is distinct from v_me) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_user_id is null or p_user_id <> all (private.grant_ops_reachable_users(v_app.workspace_id)) then
    raise exception 'Choose a person who works on this customer''s grants.' using errcode = 'GR501';
  end if;

  update public.grant_applications a set lead_user_id = p_user_id where a.id = v_app.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_application.lead_set',
    'grant_application', v_app.id::text, jsonb_build_object('lead_user_id', v_app.lead_user_id), jsonb_build_object('lead_user_id', p_user_id), v_me);
  select k.name, o.title into v_company, v_title
  from public.grant_workspaces w
  join public.companies k on k.client_id = w.client_id and k.id = w.company_id
  join public.grant_opportunities o on o.id = v_app.opportunity_id
  where w.id = v_app.workspace_id;
  perform private.grant_notify(v_app.client_id, array_remove(array[p_user_id], v_me),
    'You lead the ' || left(v_company, 80) || ' application for ' || left(v_title, 180) || '.',
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:lead:' || v_app.id);
end;
$$;
revoke execute on function public.grant_application_lead_set(bigint, uuid) from public, anon;
grant execute on function public.grant_application_lead_set(bigint, uuid) to authenticated;

-- A staff row gone (taken off the workspace, or off the client account): each application of the workspace this person led loses its lead,
-- unless they still reach it as an owner or admin, and the owners and admins are told. A workspace deleted with its staff tells no one.
create function private.grant_ops_lead_cleanup() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
begin
  if not exists (select 1 from public.grant_workspaces w where w.id = old.workspace_id)
     or old.user_id = any (private.grant_ops_reachable_users(old.workspace_id)) then
    return null;
  end if;
  for v in
    update public.grant_applications a set lead_user_id = null
    where a.workspace_id = old.workspace_id and a.lead_user_id = old.user_id
    returning a.id, a.client_id, a.opportunity_id
  loop
    perform private.grant_notify(v.client_id, private.grant_admins(v.client_id),
      'No one leads the ' || left(k.name, 80) || ' application for ' || left(o.title, 150) || ' now. Choose a new lead.',
      '/clients/' || v.client_id || '/grants/applications/' || v.id, 'gops:lead_cleared:' || v.id)
    from public.grant_workspaces w
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = v.opportunity_id
    where w.id = old.workspace_id;
  end loop;
  return null;
end;
$$;
revoke execute on function private.grant_ops_lead_cleanup() from public, anon, authenticated, service_role;
create trigger grant_ops_lead_cleanup after delete on public.grant_workspace_staff
  for each row execute function private.grant_ops_lead_cleanup();
