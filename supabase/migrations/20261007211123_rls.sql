-- Row-level security (spec section 5).
-- Access model: an agency team member reaches the clients of their own agency, and only after
-- completing MFA (JWT aal claim = 'aal2'). Nobody else reads or writes anything.
-- The aal claim comes from the signed JWT; user_metadata is never read.

-- ---------------------------------------------------------------- new tables start closed
-- Supabase default privileges hand anon/authenticated/service_role every new table in public.
-- Revoke that, so later migrations must grant explicitly.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;

-- ---------------------------------------------------------------- helpers
-- security definer so the lookups bypass RLS on agency_members/clients (no recursion);
-- they live in the non-exposed private schema, and each checks the caller inside its body.
-- The unique (agency_id, user_id) index on agency_members serves both lookups.

create function private.has_client_access(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select auth.jwt() ->> 'aal') = 'aal2'
    and exists (
      select 1
      from public.clients c
      join public.agency_members m on m.agency_id = c.agency_id
      where c.id = p_client_id and m.user_id = (select auth.uid())),
    false);
$$;

create function private.is_agency_member(p_agency_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select auth.jwt() ->> 'aal') = 'aal2'
    and exists (
      select 1 from public.agency_members m
      where m.agency_id = p_agency_id and m.user_id = (select auth.uid())),
    false);
$$;

-- member of any agency (packs are global, so they have no agency to check)
create function private.is_any_agency_member() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select auth.jwt() ->> 'aal') = 'aal2'
    and exists (select 1 from public.agency_members m where m.user_id = (select auth.uid())),
    false);
$$;

revoke execute on function private.has_client_access(bigint) from public, anon, authenticated;
revoke execute on function private.is_agency_member(bigint) from public, anon, authenticated;
revoke execute on function private.is_any_agency_member() from public, anon, authenticated;
grant execute on function private.has_client_access(bigint) to authenticated; -- policies run as the caller
grant execute on function private.is_agency_member(bigint) to authenticated;
grant execute on function private.is_any_agency_member() to authenticated;

-- ---------------------------------------------------------------- tenancy tables (read-only for API users)

create policy agencies_select on agencies for select to authenticated
  using ((select private.is_agency_member(id)));

create policy agency_members_select on agency_members for select to authenticated
  using ((select private.is_agency_member(agency_id)));

create policy packs_select on packs for select to authenticated
  using ((select private.is_any_agency_member()));

-- ---------------------------------------------------------------- clients (keyed by id and agency_id)
-- Insert and the update check use the agency directly: has_client_access cannot see a row
-- that is being created or changed in the same statement.

create policy clients_select on clients for select to authenticated
  using ((select private.has_client_access(id)));

create policy clients_insert on clients for insert to authenticated
  with check ((select private.is_agency_member(agency_id)));

create policy clients_update on clients for update to authenticated
  using ((select private.has_client_access(id)))
  with check ((select private.is_agency_member(agency_id)));

create policy clients_delete on clients for delete to authenticated
  using ((select private.has_client_access(id)));

-- ---------------------------------------------------------------- every table with a client_id

do $$
declare
  t text;
begin
  foreach t in array array[
    'locations', 'companies', 'contacts', 'field_definitions', 'segments', 'pipelines', 'pipeline_stages',
    'opportunities', 'tasks', 'activities', 'consents', 'ghl_connections', 'sync_jobs', 'sync_errors', 'sync_map']
  loop
    execute format('create policy %I on public.%I for select to authenticated using ((select private.has_client_access(client_id)))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select private.has_client_access(client_id)))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select private.has_client_access(client_id))) with check ((select private.has_client_access(client_id)))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select private.has_client_access(client_id)))', t || '_delete', t);
  end loop;
end;
$$;
