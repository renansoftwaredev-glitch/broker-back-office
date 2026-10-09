-- Audit log and team functions (GHL parity Task 20, spec §5.5, §6.1, §6.3, §7.9, §8.1, §9).
-- 1. audit_log: append-only for every API role; owners and admins read their agency's rows. Only definer functions and triggers write it.
-- 2. private.audit_settings: the settings tables and clients write their own audit rows.
-- 3. Team functions (set_member_role, set_client_assignments, remove_member) for owners and admins, and add_agency_member for the
--    service role (the one invite path, src/lib/team/users.ts). The role rules live here: CR007 not an owner or admin of the member's
--    agency, CR012 the owner role needs an owner, CR011 the agency keeps at least one owner. Assignment writes change only the
--    difference (later tables cascade from client_assignments rows, so an unchanged assignment must keep its row).
-- 4. ghl_connection_save gains p_actor and writes ghl.connection_saved (never the token).
-- 5. Task 19 review minors: the clients insert/update checks use the once-per-statement agency list, the time-zone check refuses
--    'Factory', and the index clients_agency_id_idx goes (clients_agency_id_id_key starts with agency_id and covers it).

-- ---------------------------------------------------------------- Task 19 minors

alter policy clients_insert on public.clients
  with check (agency_id = any (array(select private.admin_agency_ids())));
alter policy clients_update on public.clients
  using (id = any (array(select private.admin_client_ids())))
  with check (agency_id = any (array(select private.admin_agency_ids())));

drop index public.clients_agency_id_idx;

-- 'Factory' is in pg_timezone_names but names no place (Intl does not list it). Same function as 20261009064258_client_assignments.sql
-- otherwise; the grants are restated as they were.
create or replace function private.check_client_timezone() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.timezone is null or new.timezone = 'Factory' or new.timezone not in (select name from pg_catalog.pg_timezone_names) then
    raise exception 'unknown time zone' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.check_client_timezone() from public, anon, authenticated;

-- ---------------------------------------------------------------- audit_log

-- Action names follow a rule, not a list: <area>.<verb>, lower case (member.invited, settings.pipelines.update, grant.added, ...).
-- client_id and actor_user_id have no foreign key: a row outlives its client and its actor. A null actor is the system.
-- Rows about contacts hold ids and counts, never contact field values.
create table public.audit_log (
  id bigint generated always as identity primary key,
  agency_id bigint not null references public.agencies (id) on delete cascade,
  client_id bigint,
  actor_user_id uuid,
  action text not null,
  object_type text,
  object_id text,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint audit_log_action_check check (char_length(action) <= 100 and action ~ '^[a-z_]+(\.[a-z_]+)+$')
);
create index audit_log_agency_created_idx on public.audit_log (agency_id, created_at desc);
create index audit_log_client_created_idx on public.audit_log (client_id, created_at desc);
create index audit_log_actor_idx on public.audit_log (actor_user_id);
create index audit_log_object_idx on public.audit_log (object_type, object_id);

create trigger set_updated_at before update on public.audit_log
  for each row execute function private.set_updated_at();

alter table public.audit_log enable row level security;

-- Append-only for every API role, the service role included.
revoke all on public.audit_log from anon, authenticated, service_role;
grant select on public.audit_log to authenticated, service_role;

create policy audit_log_select on public.audit_log for select to authenticated
  using (agency_id = any (array(select private.admin_agency_ids())));

-- Writes one row. No grant: definer functions and triggers call it (it is a definer itself, so an invoker trigger may call it too).
create function private.audit(
  p_agency_id bigint, p_client_id bigint, p_action text, p_object_type text, p_object_id text, p_before jsonb, p_after jsonb, p_actor uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.audit_log (agency_id, client_id, action, object_type, object_id, before, after, actor_user_id)
  values (p_agency_id, p_client_id, p_action, p_object_type, p_object_id, p_before, p_after, p_actor);
$$;

revoke execute on function private.audit(bigint, bigint, text, text, text, jsonb, jsonb, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- settings trigger (spec §5.5)

-- After every insert, update and delete on a settings table or clients: settings.<table>.<insert|update|delete>, or
-- client.created|updated|deleted, with the old and new row and the actor auth.uid() (null: the system, such as the GHL worker).
-- Security definer (PF19): it reads clients and agencies and writes audit_log whoever the caller is. It writes nothing for
--   * an update that changes nothing but updated_at;
--   * a settings row whose client was created in this transaction (applying the pack: client.created covers it) or no longer exists
--     (the cascade of a client delete: client.deleted covers it);
--   * a clients update in the transaction that created the client (apply_pack's update inside create_client_with_pack, PF5);
--   * a row whose agency no longer exists (the cascade of an agency delete, PF2: its audit rows go with it).
create function private.audit_settings() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_client_id bigint;
  v_agency_id bigint;
  v_action text;
begin
  if tg_op = 'UPDATE' and v_old - 'updated_at' = v_new - 'updated_at' then
    return null;
  end if;

  if tg_table_name = 'clients' then
    if tg_op = 'UPDATE' then
      if old.created_at = now() then
        return null;
      end if;
    end if;
    v_client_id := (v_row ->> 'id')::bigint;
    v_agency_id := (v_row ->> 'agency_id')::bigint;
    v_action := 'client.' || case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;
  else
    v_client_id := (v_row ->> 'client_id')::bigint;
    select c.agency_id into v_agency_id from public.clients c where c.id = v_client_id and c.created_at <> now();
    if not found then
      return null;
    end if;
    v_action := 'settings.' || tg_table_name || '.' || lower(tg_op);
  end if;

  if not exists (select 1 from public.agencies a where a.id = v_agency_id) then
    return null;
  end if;

  perform private.audit(v_agency_id, v_client_id, v_action, tg_table_name, v_row ->> 'id', v_old, v_new, (select auth.uid()));
  return null;
end;
$$;

revoke execute on function private.audit_settings() from public, anon, authenticated, service_role;

create trigger audit_settings after insert or update or delete on public.field_definitions
  for each row execute function private.audit_settings();
create trigger audit_settings after insert or update or delete on public.pipelines
  for each row execute function private.audit_settings();
create trigger audit_settings after insert or update or delete on public.pipeline_stages
  for each row execute function private.audit_settings();
create trigger audit_settings after insert or update or delete on public.locations
  for each row execute function private.audit_settings();
create trigger audit_settings after insert or update or delete on public.clients
  for each row execute function private.audit_settings();

-- ---------------------------------------------------------------- team helpers (no grant: only the team functions call them)

-- The member p_member_id, after checking that the caller owns or administers its agency (CR007 otherwise; is_agency_admin includes
-- the aal2 check) and locking that agency's row. The lock puts the agency's team changes in a line (PF27): two owners demoting each
-- other at once cannot both see another owner left. The member is read again after the lock, as it is now.
create function private.lock_team_member(p_member_id bigint) returns public.agency_members
language plpgsql security definer set search_path = ''
as $$
declare
  v_member public.agency_members;
begin
  select * into v_member from public.agency_members m where m.id = p_member_id;
  if not found or not private.is_agency_admin(v_member.agency_id) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;

  perform 1 from public.agencies a where a.id = v_member.agency_id for update;

  select * into v_member from public.agency_members m where m.id = p_member_id;
  if not found or not private.is_agency_admin(v_member.agency_id) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
  return v_member;
end;
$$;

-- The clients a member is assigned to, in id order (what the member.* audit rows record).
create function private.member_client_ids(p_agency_id bigint, p_user_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(a.client_id order by a.client_id), '[]')
  from public.client_assignments a
  where a.agency_id = p_agency_id and a.user_id = p_user_id;
$$;

-- Makes a member's assignments equal p_client_ids by changing only the difference: the client ids that leave the set are deleted, the
-- new ones inserted. An unchanged assignment keeps its row (and whatever cascades from it). A client of another agency, or one that
-- does not exist, fails the composite foreign key (23503).
create function private.replace_assignments(p_agency_id bigint, p_user_id uuid, p_client_ids bigint[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[] := coalesce(p_client_ids, '{}');
begin
  if array_position(v_ids, null) is not null then
    raise exception 'client ids must not be null' using errcode = '22023';
  end if;

  delete from public.client_assignments a
  where a.agency_id = p_agency_id and a.user_id = p_user_id and a.client_id <> all (v_ids);

  insert into public.client_assignments (agency_id, client_id, user_id)
  select distinct p_agency_id, c, p_user_id from unnest(v_ids) c
  on conflict (client_id, user_id) do nothing;
end;
$$;

revoke execute on function private.lock_team_member(bigint) from public, anon, authenticated, service_role;
revoke execute on function private.member_client_ids(bigint, uuid) from public, anon, authenticated, service_role;
revoke execute on function private.replace_assignments(bigint, uuid, bigint[]) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- team functions (owners and admins, after MFA)

-- Changes a member's role. To owner or admin: the member's assignments are deleted (owners and admins reach every client, so the rows
-- would grant nothing, and a later move back to staff then starts from the client list it is given, not from a forgotten one). To
-- staff: the member's assignments become exactly p_client_ids. A client list with another role is refused (22023).
create function public.set_member_role(p_member_id bigint, p_role text, p_client_ids bigint[] default '{}') returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_member public.agency_members;
  v_before jsonb;
begin
  v_member := private.lock_team_member(p_member_id);

  if p_role is null or p_role not in ('owner', 'admin', 'staff') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  if 'owner' in (v_member.role, p_role) and v_member.agency_id not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only an owner can give, change or remove the owner role.' using errcode = 'CR012';
  end if;
  if v_member.role = 'owner' and p_role <> 'owner'
     and (select count(*) from public.agency_members m where m.agency_id = v_member.agency_id and m.role = 'owner') = 1 then
    raise exception 'The agency needs at least one owner.' using errcode = 'CR011';
  end if;
  if p_role <> 'staff' and cardinality(coalesce(p_client_ids, '{}')) > 0 then
    raise exception 'owners and admins reach every client; they are not assigned' using errcode = '22023';
  end if;

  v_before := jsonb_build_object('user_id', v_member.user_id, 'role', v_member.role,
                                 'client_ids', private.member_client_ids(v_member.agency_id, v_member.user_id));

  update public.agency_members m set role = p_role where m.id = p_member_id and m.role <> p_role;
  perform private.replace_assignments(v_member.agency_id, v_member.user_id, case when p_role = 'staff' then p_client_ids else '{}' end);

  perform private.audit(v_member.agency_id, null, 'member.role_changed', 'agency_members', p_member_id::text, v_before,
    jsonb_build_object('user_id', v_member.user_id, 'role', p_role,
                       'client_ids', private.member_client_ids(v_member.agency_id, v_member.user_id)),
    (select auth.uid()));
end;
$$;

-- Makes a staff member's assignments equal p_client_ids (only the difference changes). Owners and admins are not assigned (22023).
create function public.set_client_assignments(p_member_id bigint, p_client_ids bigint[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_member public.agency_members;
  v_before jsonb;
begin
  v_member := private.lock_team_member(p_member_id);

  if v_member.role <> 'staff' then
    raise exception 'owners and admins reach every client; they are not assigned' using errcode = '22023';
  end if;

  v_before := jsonb_build_object('user_id', v_member.user_id, 'client_ids', private.member_client_ids(v_member.agency_id, v_member.user_id));
  perform private.replace_assignments(v_member.agency_id, v_member.user_id, p_client_ids);

  perform private.audit(v_member.agency_id, null, 'member.assignments_changed', 'agency_members', p_member_id::text, v_before,
    jsonb_build_object('user_id', v_member.user_id, 'client_ids', private.member_client_ids(v_member.agency_id, v_member.user_id)),
    (select auth.uid()));
end;
$$;

-- Removes a member from the agency; their assignments go with the membership (on delete cascade). The auth account stays, so the
-- address can be invited again. Removing an owner needs an owner, and never the last one.
create function public.remove_member(p_member_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_member public.agency_members;
  v_before jsonb;
begin
  v_member := private.lock_team_member(p_member_id);

  if v_member.role = 'owner' and v_member.agency_id not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only an owner can give, change or remove the owner role.' using errcode = 'CR012';
  end if;
  if v_member.role = 'owner'
     and (select count(*) from public.agency_members m where m.agency_id = v_member.agency_id and m.role = 'owner') = 1 then
    raise exception 'The agency needs at least one owner.' using errcode = 'CR011';
  end if;

  v_before := jsonb_build_object('user_id', v_member.user_id, 'role', v_member.role,
                                 'client_ids', private.member_client_ids(v_member.agency_id, v_member.user_id));
  delete from public.agency_members m where m.id = p_member_id;

  perform private.audit(v_member.agency_id, null, 'member.removed', 'agency_members', p_member_id::text, v_before, null, (select auth.uid()));
end;
$$;

revoke execute on function public.set_member_role(bigint, text, bigint[]) from public, anon;
revoke execute on function public.set_client_assignments(bigint, bigint[]) from public, anon;
revoke execute on function public.remove_member(bigint) from public, anon;
grant execute on function public.set_member_role(bigint, text, bigint[]) to authenticated;
grant execute on function public.set_client_assignments(bigint, bigint[]) to authenticated;
grant execute on function public.remove_member(bigint) to authenticated;

-- ---------------------------------------------------------------- add_agency_member (service role only)

-- The membership, its assignments and member.invited, in one transaction; returns the new agency_members.id. Called by the one invite
-- path (inviteToAgency) after the account exists and before any email goes out. p_actor is the inviting member (null: the add-member
-- script); when given, the team rules apply to it: CR007 unless an owner or admin of the agency, CR012 for an owner invite by a
-- non-owner. 22023 for an unknown role, or a client list with owner or admin; 23505 when already a member; a client of another agency
-- fails its foreign key (23503) and nothing is kept.
create function public.add_agency_member(p_agency_id bigint, p_user_id uuid, p_role text, p_client_ids bigint[], p_actor uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor_role text;
  v_member_id bigint;
begin
  if p_actor is not null then
    select m.role into v_actor_role from public.agency_members m where m.agency_id = p_agency_id and m.user_id = p_actor;
    if v_actor_role is null or v_actor_role not in ('owner', 'admin') then
      raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
    end if;
    if p_role = 'owner' and v_actor_role <> 'owner' then
      raise exception 'Only an owner can give, change or remove the owner role.' using errcode = 'CR012';
    end if;
  end if;
  if p_role is null or p_role not in ('owner', 'admin', 'staff') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  if p_role <> 'staff' and cardinality(coalesce(p_client_ids, '{}')) > 0 then
    raise exception 'owners and admins reach every client; they are not assigned' using errcode = '22023';
  end if;

  insert into public.agency_members (agency_id, user_id, role) values (p_agency_id, p_user_id, p_role)
  returning id into v_member_id;
  perform private.replace_assignments(p_agency_id, p_user_id, p_client_ids);

  perform private.audit(p_agency_id, null, 'member.invited', 'agency_members', v_member_id::text, null,
    jsonb_build_object('user_id', p_user_id, 'role', p_role, 'client_ids', private.member_client_ids(p_agency_id, p_user_id)),
    p_actor);
  return v_member_id;
end;
$$;

revoke execute on function public.add_agency_member(bigint, uuid, text, bigint[], uuid) from public, anon, authenticated;
grant execute on function public.add_agency_member(bigint, uuid, text, bigint[], uuid) to service_role;

-- ---------------------------------------------------------------- ghl_connection_save with an actor

-- The body of 20261008113723_ghl_connection_save_for_update.sql (client row lock for update, CR003, unique location 23505, sync_map
-- clear, CR004), plus p_actor and a ghl.connection_saved row: the location before and after, never the token. The old 3-argument
-- function is dropped first: create or replace cannot add a parameter, and a second overload would make 3-argument calls ambiguous.
-- Those calls still work through p_actor's default (null: the system). Security settings and grants as before: service_role only.
drop function public.ghl_connection_save(bigint, text, text);

create function public.ghl_connection_save(p_client_id bigint, p_location_id text, p_token text, p_actor uuid default null) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := 'ghl_token_' || p_client_id;
  v_id uuid;
  v_agency_id bigint;
  v_old_location text;
  v_connection_id bigint;
begin
  if p_token is null or btrim(p_token) = '' then
    raise exception 'token is empty' using errcode = '22023';
  end if;
  if p_location_id is null or btrim(p_location_id) = '' then
    raise exception 'location id is empty' using errcode = '22023';
  end if;

  -- One writer per client, no job can be queued for the client while we decide (for update: see 20261008113723), and the client
  -- cannot be deleted halfway through.
  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id for update;
  if not found then
    raise exception 'client not found' using errcode = 'CR003';
  end if;

  select c.ghl_location_id into v_old_location from public.ghl_connections c where c.client_id = p_client_id;
  if v_old_location is not null and v_old_location <> p_location_id then
    if exists (select 1 from public.sync_jobs j where j.client_id = p_client_id and j.status in ('queued', 'running')) then
      raise exception 'a sync job is queued or running' using errcode = 'CR004';
    end if;
    delete from public.sync_map m where m.client_id = p_client_id;
  end if;

  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_id is null then
    v_id := vault.create_secret(p_token, v_name, 'GHL private integration token');
  else
    perform vault.update_secret(v_id, p_token);
  end if;

  -- Saving a token is what makes a connection usable again, so the status goes back to connected.
  -- requests_today and requests_day are the worker's counters and stay as they are.
  insert into public.ghl_connections (client_id, ghl_location_id, auth_type, vault_secret_id, status, last_checked_at)
  values (p_client_id, p_location_id, 'pit', v_id, 'connected', now())
  on conflict (client_id) do update
  set ghl_location_id = excluded.ghl_location_id,
      auth_type = excluded.auth_type,
      vault_secret_id = excluded.vault_secret_id,
      status = excluded.status,
      last_checked_at = excluded.last_checked_at
  returning id into v_connection_id;

  perform private.audit(v_agency_id, p_client_id, 'ghl.connection_saved', 'ghl_connections', v_connection_id::text,
    case when v_old_location is not null then jsonb_build_object('ghl_location_id', v_old_location) end,
    jsonb_build_object('ghl_location_id', p_location_id), p_actor);
end;
$$;

revoke execute on function public.ghl_connection_save(bigint, text, text, uuid) from public, anon, authenticated;
grant execute on function public.ghl_connection_save(bigint, text, text, uuid) to service_role;
