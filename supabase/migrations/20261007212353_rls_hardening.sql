-- RLS hardening (review of the first RLS migration).
-- 1. Client-table policies read one cached list of accessible client ids per statement, instead of
--    calling has_client_access(client_id) once per row (a correlated SubPlan).
-- 2. System-managed tables are read-only for API users; sync_jobs may only be enqueued.
-- 3. Deleting a client needs the owner or admin role.
-- 4. Tenancy tables lose their write grants; new functions are closed to API roles by default.

-- ---------------------------------------------------------------- helpers

-- Ids of the clients the caller may reach: their agencies' clients, and only after MFA (aal2).
-- Used as `client_id = any (array(select private.accessible_client_ids()))`; the array() is an
-- uncorrelated InitPlan, so it runs once per statement, not once per row.
create function private.accessible_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select c.id
  from public.clients c
  join public.agency_members m on m.agency_id = c.agency_id
  where m.user_id = (select auth.uid())
    and (select auth.jwt() ->> 'aal') = 'aal2';
$$;

-- owner or admin of the client's agency (aal2): the only members who may delete a client
create function private.is_client_admin(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select auth.jwt() ->> 'aal') = 'aal2'
    and exists (
      select 1
      from public.clients c
      join public.agency_members m on m.agency_id = c.agency_id
      where c.id = p_client_id and m.user_id = (select auth.uid()) and m.role in ('owner', 'admin')),
    false);
$$;

revoke execute on function private.accessible_client_ids() from public, anon, authenticated;
revoke execute on function private.is_client_admin(bigint) from public, anon, authenticated;
grant execute on function private.accessible_client_ids() to authenticated; -- policies run as the caller
grant execute on function private.is_client_admin(bigint) to authenticated;

-- ---------------------------------------------------------------- grants

-- API users read the tenancy tables and the system-managed tables; they never write them.
-- (The server writes through service_role, which keeps full access and bypasses RLS.)
revoke insert, update, delete on agencies, agency_members, packs, ghl_connections, sync_errors, sync_map from authenticated;
-- sync_jobs: members may only enqueue (insert), never edit or delete.
revoke update, delete on sync_jobs from authenticated;

-- Functions created from now on get no explicit grant for anon/authenticated. A schema-scoped default
-- cannot remove PUBLIC's implicit execute, so every function migration must still
-- `revoke execute ... from public, anon` (rls.test.sql fails until it does).
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------- clients (keyed by id and agency_id)

drop policy clients_select on clients;
drop policy clients_update on clients;
drop policy clients_delete on clients;

create policy clients_select on clients for select to authenticated
  using (id = any (array(select private.accessible_client_ids())));

create policy clients_update on clients for update to authenticated
  using (id = any (array(select private.accessible_client_ids())))
  with check ((select private.is_agency_member(agency_id)));

create policy clients_delete on clients for delete to authenticated
  using ((select private.is_client_admin(id)));

-- ---------------------------------------------------------------- every table with a client_id

do $$
declare
  t text;
begin
  foreach t in array array[
    'locations', 'companies', 'contacts', 'field_definitions', 'segments', 'pipelines', 'pipeline_stages',
    'opportunities', 'tasks', 'activities', 'consents', 'ghl_connections', 'sync_jobs', 'sync_errors', 'sync_map']
  loop
    execute format('drop policy %I on public.%I', t || '_select', t);
    execute format('drop policy %I on public.%I', t || '_insert', t);
    execute format('drop policy %I on public.%I', t || '_update', t);
    execute format('drop policy %I on public.%I', t || '_delete', t);
    execute format('create policy %I on public.%I for select to authenticated using (client_id = any (array(select private.accessible_client_ids())))', t || '_select', t);
  end loop;

  -- full access for members: the tables users edit by hand
  foreach t in array array[
    'locations', 'companies', 'contacts', 'field_definitions', 'segments', 'pipelines', 'pipeline_stages',
    'opportunities', 'tasks', 'activities', 'consents']
  loop
    execute format('create policy %I on public.%I for insert to authenticated with check (client_id = any (array(select private.accessible_client_ids())))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (client_id = any (array(select private.accessible_client_ids()))) with check (client_id = any (array(select private.accessible_client_ids())))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (client_id = any (array(select private.accessible_client_ids())))', t || '_delete', t);
  end loop;
end;
$$;
-- ghl_connections, sync_errors, sync_map: select only (policies above); the server writes them.

create policy sync_jobs_insert on sync_jobs for insert to authenticated
  with check (
    status = 'queued'
    and created_by = (select auth.uid())
    and client_id = any (array(select private.accessible_client_ids())));
