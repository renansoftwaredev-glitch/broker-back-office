-- Team & roles (GHL parity Task 19, spec §5.1, §6.1-6.3): per-client staff access.
-- Owners and admins reach every client of their agency; staff reach only the clients they are assigned to (client_assignments).
-- Everything still requires MFA (aal2). Client details and the settings tables (fields, pipelines, stages, locations) become
-- owner/admin-only to write. Adds the access checks every later definer function calls first, a time-zone check on clients and
-- a cap on deal values (both keep agency_hq_summary, the sign-in landing page, from failing).
-- Changed functions are `create or replace` on 20261007211123_rls.sql, 20261007212353_rls_hardening.sql and
-- 20261008173921_client_billing.sql; their grants are restated as they were.

-- ---------------------------------------------------------------- client_assignments

-- target of client_assignments' key, so an assignment's client is always in the assignment's agency
alter table public.clients add constraint clients_agency_id_id_key unique (agency_id, id);

create table public.client_assignments (
  id bigint generated always as identity primary key,
  agency_id bigint not null,
  client_id bigint not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_assignments_client_user_key unique (client_id, user_id),
  -- a member of another agency cannot be assigned; deleting the client or removing the member removes the assignment
  foreign key (agency_id, client_id) references public.clients (agency_id, id) on delete cascade,
  foreign key (agency_id, user_id) references public.agency_members (agency_id, user_id) on delete cascade
);
create index client_assignments_user_client_idx on public.client_assignments (user_id, client_id); -- client_ids_of
create index client_assignments_agency_client_idx on public.client_assignments (agency_id, client_id);
create index client_assignments_agency_user_idx on public.client_assignments (agency_id, user_id);

create trigger set_updated_at before update on public.client_assignments
  for each row execute function private.set_updated_at();

alter table public.client_assignments enable row level security;

revoke all on public.client_assignments from anon, authenticated, service_role;
grant select on public.client_assignments to authenticated;
grant select, insert, update, delete on public.client_assignments to service_role;

-- ---------------------------------------------------------------- who reaches which client

-- The clients p_user reaches: every client of the agencies where p_user is owner or admin, plus the clients p_user is assigned to.
-- No aal check and no grant: it takes any user id, so granted it would let a member list another member's clients. Only other
-- definer functions call it (accessible_client_ids for the caller; later, bulk runs for another member).
create function private.client_ids_of(p_user uuid) returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select c.id
  from public.clients c
  join public.agency_members m on m.agency_id = c.agency_id
  where m.user_id = p_user and m.role in ('owner', 'admin')
  union
  select a.client_id
  from public.client_assignments a
  where a.user_id = p_user;
$$;

revoke execute on function private.client_ids_of(uuid) from public, anon, authenticated;

-- Ids of the clients the caller may reach, and only after MFA (aal2). Every client-table policy uses it as
-- `client_id = any (array(select private.accessible_client_ids()))`, so narrowing it narrows every table at once.
create or replace function private.accessible_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select id
  from private.client_ids_of((select auth.uid())) as id
  where (select auth.jwt() ->> 'aal') = 'aal2';
$$;

-- derived from accessible_client_ids, so the two can never disagree
create or replace function private.has_client_access(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(p_client_id in (select private.accessible_client_ids()), false);
$$;

-- Ids of the agencies the caller owns or administers (aal2): the Proposal Generator's helper, one implementation of the rule.
create function private.admin_agency_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select * from private.agency_ids_with_role(array['owner', 'admin']);
$$;

create function private.is_agency_admin(p_agency_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(p_agency_id in (select private.admin_agency_ids()), false);
$$;

-- Ids of the clients of the agencies the caller owns or administers (aal2). Same meaning as before; client_billing, proposals and
-- proposal_versions rely on it, and now the settings tables and client details too.
create or replace function private.admin_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select c.id
  from public.clients c
  where c.agency_id in (select private.admin_agency_ids());
$$;

create or replace function private.is_client_admin(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(p_client_id in (select private.admin_client_ids()), false);
$$;

-- The first statement of every later definer function: 42501 when the caller cannot reach the client (it looks not found).
create function private.require_client_access(p_client_id bigint) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.has_client_access(p_client_id) then
    raise exception 'client not found' using errcode = '42501';
  end if;
end;
$$;

-- As require_client_access, then CR007 when the caller reaches the client but is not an owner or admin of its agency.
create function private.require_client_admin(p_client_id bigint) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
end;
$$;

revoke execute on function private.accessible_client_ids() from public, anon, authenticated;
revoke execute on function private.has_client_access(bigint) from public, anon, authenticated;
revoke execute on function private.admin_agency_ids() from public, anon, authenticated;
revoke execute on function private.is_agency_admin(bigint) from public, anon, authenticated;
revoke execute on function private.admin_client_ids() from public, anon, authenticated;
revoke execute on function private.is_client_admin(bigint) from public, anon, authenticated;
revoke execute on function private.require_client_access(bigint) from public, anon, authenticated;
revoke execute on function private.require_client_admin(bigint) from public, anon, authenticated;
grant execute on function private.accessible_client_ids() to authenticated; -- policies run as the caller
grant execute on function private.has_client_access(bigint) to authenticated;
grant execute on function private.admin_agency_ids() to authenticated;
grant execute on function private.is_agency_admin(bigint) to authenticated;
grant execute on function private.admin_client_ids() to authenticated;
grant execute on function private.is_client_admin(bigint) to authenticated;
grant execute on function private.require_client_access(bigint) to authenticated;
grant execute on function private.require_client_admin(bigint) to authenticated;

create policy client_assignments_select on public.client_assignments for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
-- No write policy: the team functions (security definer) write assignments.

-- ---------------------------------------------------------------- existing staff keep their clients

-- Assigns every staff member to every client of their agency, except the agency's own client (pack ai-agency: its deals hold the
-- agency's fees), which owners assign explicitly. Returns the rows it inserted. Run once, below; no API role may call it.
create function private.backfill_client_assignments() returns int
language plpgsql set search_path = ''
as $$
declare
  v_count int;
begin
  insert into public.client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, m.user_id
  from public.agency_members m
  join public.clients c on c.agency_id = m.agency_id
  where m.role = 'staff'
    and c.pack_key is distinct from 'ai-agency'
  on conflict (client_id, user_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function private.backfill_client_assignments() from public, anon, authenticated, service_role;

select private.backfill_client_assignments();

-- ---------------------------------------------------------------- client details and settings: owners and admins only

drop policy clients_insert on public.clients;
drop policy clients_update on public.clients;

-- Insert and the update check use the agency: admin_client_ids cannot see a row being created or moved in the same statement.
create policy clients_insert on public.clients for insert to authenticated
  with check ((select private.is_agency_admin(agency_id)));

create policy clients_update on public.clients for update to authenticated
  using (id = any (array(select private.admin_client_ids())))
  with check ((select private.is_agency_admin(agency_id)));

-- Every member who reaches the client still reads these tables (their select policies stay).
do $$
declare
  t text;
begin
  foreach t in array array['field_definitions', 'pipelines', 'pipeline_stages', 'locations']
  loop
    execute format('drop policy %I on public.%I', t || '_insert', t);
    execute format('drop policy %I on public.%I', t || '_update', t);
    execute format('drop policy %I on public.%I', t || '_delete', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (client_id = any (array(select private.admin_client_ids())))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (client_id = any (array(select private.admin_client_ids()))) with check (client_id = any (array(select private.admin_client_ids())))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (client_id = any (array(select private.admin_client_ids())))', t || '_delete', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------- time zone and deal value

-- A client's time zone must be a zone name PostgreSQL knows (agency_hq_summary converts with it, and the app passes it to Intl).
-- Existing rows are not re-checked here: docs/go-live.md has the pre-check query for hosted data.
create function private.check_client_timezone() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.timezone is null or new.timezone not in (select name from pg_catalog.pg_timezone_names) then
    raise exception 'unknown time zone' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.check_client_timezone() from public, anon, authenticated;

create trigger clients_timezone_check before insert or update of timezone on public.clients
  for each row execute function private.check_client_timezone();

-- $1,000,000,000.00: larger sums overflow agency_hq_summary. Nothing clamps a larger value: a clamped value is an invented number.
alter table public.opportunities add constraint opportunities_value_cents_cap check (value_cents <= 100000000000);
