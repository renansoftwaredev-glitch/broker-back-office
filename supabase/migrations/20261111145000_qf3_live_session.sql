-- QF-3 SA2 (QA-2 findings-access.md): a signed-out access token loses database access at once, not when it expires (up to an hour).
-- The helpers checked the token's aal and the membership, never whether the token's session still exists; Auth refuses a signed-out
-- token, the database did not. Now one shared private function, private.session_live(), requires that auth.sessions holds the token's
-- session_id for the token's own user and that the session is not past its time-box (not_after, Renan's session settings). Every helper
-- that reads the token calls it next to its aal check, so every policy and definer that uses them follows; the two settings tables whose
-- policies check aal themselves, and staff_cell_verify, call it too.
-- Not here: client_ids_of(p_user) takes a user, not the token (the engine and the service role ask it for other people's reach), so the
-- check sits in its token reader, accessible_client_ids. Service-role paths never pass these helpers and keep working.
-- Cost: one primary-key lookup in auth.sessions per helper call, a statement's initplan (about 12 us; measured in the QF-3 report).

-- The token's session is live: its row exists for the token's user and is not past not_after. False (never null) for a token with no
-- session_id, one that is not a uuid, or the service role. plpgsql, not sql: its query plan is kept between calls, where a sql function's
-- body is planned again on every call (measured: about 12 us a call against 75 to 85 us; QF-3 report).
create function private.session_live() returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_claims jsonb := auth.jwt();
  v_session text := v_claims ->> 'session_id';
begin
  if v_session is null or v_session !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return exists (select 1 from auth.sessions s
                 where s.id = v_session::uuid and s.user_id::text = v_claims ->> 'sub' and (s.not_after is null or s.not_after > now()));
end;
$$;
revoke execute on function private.session_live() from public, anon, authenticated, service_role;
grant execute on function private.session_live() to authenticated; -- policies run as the caller (the schema stays closed to API roles)

-- As in 20261009064258_client_assignments.sql (the newest body), plus the live session.
create or replace function private.accessible_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select id
  from private.client_ids_of((select auth.uid())) as id
  where (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live());
$$;

create or replace function private.agency_ids_with_role(p_roles text[]) returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select m.agency_id
  from public.agency_members m
  where m.user_id = (select auth.uid())
    and m.role = any (p_roles)
    and (select auth.jwt() ->> 'aal') = 'aal2'
    and (select private.session_live());
$$;

create or replace function private.is_agency_member(p_agency_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select auth.jwt() ->> 'aal') = 'aal2'
    and (select private.session_live())
    and exists (
      select 1 from public.agency_members m
      where m.agency_id = p_agency_id and m.user_id = (select auth.uid())),
    false);
$$;

create or replace function private.is_any_agency_member() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select auth.jwt() ->> 'aal') = 'aal2'
    and (select private.session_live())
    and exists (select 1 from public.agency_members m where m.user_id = (select auth.uid())),
    false);
$$;

-- The grant halves; the admin half goes through agency_ids_with_role.
create or replace function private.money_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select id from private.admin_client_ids() as id
  union
  select g.client_id
  from public.client_grants g
  join public.clients c on c.id = g.client_id
  where g.user_id = (select auth.uid()) and g.kind = 'money' and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live())
    and c.deleted_at is null;
$$;

create or replace function private.vault_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select id from private.admin_client_ids() as id
  union
  select g.client_id
  from public.client_grants g
  join public.clients c on c.id = g.client_id
  where g.user_id = (select auth.uid()) and g.kind = 'vault' and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live())
    and c.deleted_at is null;
$$;

-- A person's own call and alert settings: their policies check aal themselves (20261017212339_calls_outbound.sql, 20261029220001_staff_alerts.sql), so they check the session too.
alter policy user_call_settings_select on public.user_call_settings
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live()));
alter policy user_call_settings_insert on public.user_call_settings
  with check (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live()));
alter policy user_call_settings_update on public.user_call_settings
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live()))
  with check (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live()));
alter policy user_call_settings_delete on public.user_call_settings
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live()));
alter policy user_alert_settings_select on public.user_alert_settings
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live()));
alter policy user_alert_settings_insert on public.user_alert_settings
  with check (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live()));
alter policy user_alert_settings_update on public.user_alert_settings
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live()))
  with check (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live()));
alter policy user_alert_settings_delete on public.user_alert_settings
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2' and (select private.session_live()));

-- As in 20261029220001_staff_alerts.sql, plus the live session in its own first check.
create or replace function public.staff_cell_verify(p_code text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  r private.staff_cell_codes;
begin
  if v_user is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' or not private.session_live() then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into r from private.staff_cell_codes c where c.user_id = v_user for update;
  if not found or r.expires_at <= now() or r.tries >= 5 then
    return false;
  end if;
  if r.code_hash is distinct from sha256(convert_to(v_user::text || ':' || coalesce(p_code, ''), 'UTF8'))
     or r.cell is distinct from (select s.cell_e164 from public.user_call_settings s where s.user_id = v_user) then
    update private.staff_cell_codes c set tries = c.tries + 1 where c.user_id = v_user;
    return false;
  end if;
  insert into public.user_alert_settings as s (user_id, verified_cell, verified_at) values (v_user, r.cell, now())
  on conflict (user_id) do update set verified_cell = excluded.verified_cell, verified_at = excluded.verified_at;
  -- spent, not deleted (EN494 M8): the row keeps the day's count of codes
  update private.staff_cell_codes c set expires_at = now() where c.user_id = v_user;
  return true;
end;
$$;
