-- Grant intelligence Task 9 (controller ruling T9-a, closing Task 1's deferred review findings), on 20261114000100_grants_workspaces.sql:
--  * grant_workspace_create: p_primary_contact_id and p_staff default to null (no contact, no staff). Body unchanged.
--  * grant_workspace_staff_set: an archived workspace's staff do not change (22023). The workspace row is locked before the checks of the
--    list now, so an archive cannot slip in between; every other check is unchanged.
--  * grant_workspace_contact_set (new): the only way to change the primary contact, with the create's check that the contact is the
--    company's (23503), the authorization of staff_set (42501, GR004) and 22023 when archived. Audited grant_workspace.contact on a change.
--  * grant_workspace_unarchive (new): owners and admins (42501, GR004); restoring an active workspace changes nothing. Audited
--    grant_workspace.unarchive.
-- create or replace keeps each existing function's grants; they are restated for all four.

create or replace function public.grant_workspace_create(p_client_id bigint, p_company_id bigint, p_primary_contact_id bigint default null,
  p_staff uuid[] default null)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  -- before the insert: its unique check (23505) would tell another agency's company id from one that does not exist
  if not exists (select 1 from public.companies k where k.client_id = p_client_id and k.id = p_company_id) then
    raise exception 'This company is not in this client account.' using errcode = '23503';
  end if;
  if p_primary_contact_id is not null and not exists (
       select 1 from public.contacts k where k.client_id = p_client_id and k.id = p_primary_contact_id and k.company_id = p_company_id) then
    raise exception 'The primary contact must be a contact of the company.' using errcode = '23503';
  end if;

  insert into public.grant_workspaces (client_id, company_id, primary_contact_id, created_by)
  values (p_client_id, p_company_id, p_primary_contact_id, (select auth.uid()))
  returning id into v_id;

  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'grant_workspace.create',
    'grant_workspace', v_id::text, null, jsonb_build_object('company_id', p_company_id, 'primary_contact_id', p_primary_contact_id),
    (select auth.uid()));
  perform public.grant_workspace_staff_set(v_id, p_staff);
  return v_id;
end;
$$;

-- As in 20261114000100, and 22023 for an archived workspace.
create or replace function public.grant_workspace_staff_set(p_workspace_id bigint, p_staff uuid[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[] := coalesce(p_staff, '{}');
  v_client bigint;
  v_company text;
  v_status text;
  v_before uuid[];
  v_after uuid[];
  v_added uuid[];
begin
  select w.client_id into v_client from public.grant_workspaces w where w.id = p_workspace_id;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if not private.is_client_admin(v_client) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;

  -- one change at a time per workspace, so two saves cannot interleave, and an archive cannot come between the check and the change
  select k.name, w.status into v_company, v_status
  from public.grant_workspaces w join public.companies k on k.client_id = w.client_id and k.id = w.company_id
  where w.id = p_workspace_id
  for update of w;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if array_position(v_ids, null) is not null then
    raise exception 'staff ids must not be null' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_ids) u
             where not exists (select 1 from public.client_assignments a where a.client_id = v_client and a.user_id = u)) then
    raise exception 'This person is not assigned to this client account.' using errcode = 'GR005';
  end if;

  v_before := private.grant_workspace_audience(p_workspace_id);
  delete from public.grant_workspace_staff s where s.workspace_id = p_workspace_id and s.user_id <> all (v_ids);
  with added as (
    insert into public.grant_workspace_staff (client_id, workspace_id, user_id, assigned_by)
    select distinct v_client, p_workspace_id, u, (select auth.uid()) from unnest(v_ids) u
    on conflict (workspace_id, user_id) do nothing
    returning user_id)
  select coalesce(array_agg(a.user_id), '{}') into v_added from added a;
  v_after := private.grant_workspace_audience(p_workspace_id);

  if v_after is distinct from v_before then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_workspace.staff',
      'grant_workspace', p_workspace_id::text, jsonb_build_object('staff', v_before), jsonb_build_object('staff', v_after),
      (select auth.uid()));
  end if;
  -- 40 characters around the name; the alert holds 300
  perform private.grant_notify(v_client, v_added, 'You were assigned to ' || left(v_company, 260) || '''s grant workspace.',
    '/clients/' || v_client || '/grants/customers/' || p_workspace_id, 'grant_workspace:' || p_workspace_id || ':assigned');
end;
$$;

-- Makes p_contact_id (null or left out: none) the workspace's primary contact. 42501 for a workspace the caller cannot reach (or none), GR004 for staff,
-- 22023 when archived, 23503 for a contact that is not the company's. Audited when the contact changes.
create function public.grant_workspace_contact_set(p_workspace_id bigint, p_contact_id bigint default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_company bigint;
  v_status text;
  v_before bigint;
begin
  select w.client_id into v_client from public.grant_workspaces w where w.id = p_workspace_id;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if not private.is_client_admin(v_client) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;

  select w.company_id, w.status, w.primary_contact_id into v_company, v_status, v_before
  from public.grant_workspaces w where w.id = p_workspace_id
  for update;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  -- grant_workspace_create's check
  if p_contact_id is not null and not exists (
       select 1 from public.contacts k where k.client_id = v_client and k.id = p_contact_id and k.company_id = v_company) then
    raise exception 'The primary contact must be a contact of the company.' using errcode = '23503';
  end if;

  if p_contact_id is distinct from v_before then
    update public.grant_workspaces w set primary_contact_id = p_contact_id where w.id = p_workspace_id;
    perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_workspace.contact',
      'grant_workspace', p_workspace_id::text, jsonb_build_object('primary_contact_id', v_before),
      jsonb_build_object('primary_contact_id', p_contact_id), (select auth.uid()));
  end if;
end;
$$;

-- Makes an archived workspace active again; restoring one already active changes nothing. 42501 for a workspace the caller cannot reach (or
-- none), GR004 for staff.
create function public.grant_workspace_unarchive(p_workspace_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
begin
  select w.client_id into v_client from public.grant_workspaces w where w.id = p_workspace_id;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if not private.is_client_admin(v_client) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;

  update public.grant_workspaces w set status = 'active', archived_at = null where w.id = p_workspace_id and w.status = 'archived';
  if found then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_workspace.unarchive',
      'grant_workspace', p_workspace_id::text, '{"status": "archived"}', '{"status": "active"}', (select auth.uid()));
  end if;
end;
$$;

revoke execute on function public.grant_workspace_create(bigint, bigint, bigint, uuid[]), public.grant_workspace_staff_set(bigint, uuid[]),
  public.grant_workspace_contact_set(bigint, bigint), public.grant_workspace_unarchive(bigint) from public, anon, service_role;
grant execute on function public.grant_workspace_create(bigint, bigint, bigint, uuid[]), public.grant_workspace_staff_set(bigint, uuid[]),
  public.grant_workspace_contact_set(bigint, bigint), public.grant_workspace_unarchive(bigint) to authenticated;
