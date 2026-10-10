-- Funding & Credit pack Task 21, fix round 1 (review of e4e8717). 20261010033253_lender_status.sql and the lender migrations stay as
-- committed; every changed function is a create or replace that keeps its security mode and search_path, with its revokes and grants
-- restated.
--  * M2: a member adds a lender as a prospect. Any other status comes only through lender_set_status, which audits it, so "who made this
--    lender active" always has an audit row. The service role and the superuser (seeds, the demo) may still write a status at insert.
--  * M3: lender_set_status reads the lender once, locked, before it checks access, so the client it checks and audits is the row's own
--    even if the row is moved or deleted meanwhile. A lender that does not exist and one of a client out of reach still get the same
--    answer (42501 "client not found").
--  * M4: a criterion's source written as a web address (starting with http) is an https one, and so is a research page (url) kept with
--    it. Rendering already links only https addresses; this keeps the stored fact true too.

-- ---------------------------------------------------------------- M2: the guard also runs on insert

-- As 20261010033253_lender_status.sql, plus: a member's insert with a status other than prospect is refused (42501).
create or replace function private.lenders_status_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if current_setting('role') = 'authenticated' and new.status <> 'prospect' then
      raise exception 'A lender starts as a prospect; its status changes through lender_set_status.' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.status is distinct from old.status and coalesce(current_setting('trifecta.lender_status', true), '') <> 'on' then
    raise exception 'A lender''s status changes through lender_set_status.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.lenders_status_guard() from public, anon, authenticated, service_role;

drop trigger lenders_status_guard on public.lenders;
create trigger lenders_status_guard before insert or update of status on public.lenders
  for each row execute function private.lenders_status_guard();

-- ---------------------------------------------------------------- M3: lock, then check

-- As 20261010033253_lender_status.sql, except that the lender is read once, locked, before the access check.
create or replace function public.lender_set_status(p_lender_id bigint, p_status text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_old text;
begin
  select l.client_id, l.status into v_client_id, v_old from public.lenders l where l.id = p_lender_id for update;
  perform private.require_client_access(v_client_id); -- null (no such lender) is refused like a client out of reach
  if p_status is null or p_status not in ('prospect', 'applying', 'active', 'paused', 'offboarded') then
    raise exception 'not a lender status' using errcode = '22023';
  end if;
  if v_old = p_status then
    return;
  end if;

  perform set_config('trifecta.lender_status', 'on', true);
  update public.lenders l set status = p_status where l.id = p_lender_id;
  perform set_config('trifecta.lender_status', 'off', true);

  perform private.audit((select c.agency_id from public.clients c where c.id = v_client_id), v_client_id, 'lender.status_changed', 'lender',
    p_lender_id::text, jsonb_build_object('status', v_old), jsonb_build_object('status', p_status), (select auth.uid()));
end;
$$;

revoke execute on function public.lender_set_status(bigint, text) from public, anon;
grant execute on function public.lender_set_status(bigint, text) to authenticated;

-- ---------------------------------------------------------------- M4: https sources

-- As 20261010022706_lenders_fixes.sql, plus: a source starting with http starts with https://, and a url kept with it (the research page)
-- is a string starting with https://.
create or replace function public.lender_criteria_sourced(p_stated jsonb, p_sources jsonb) returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v_key text;
  v_entry jsonb;
begin
  for v_key in select jsonb_object_keys(jsonb_strip_nulls(p_stated)) loop
    v_entry := p_sources -> v_key;
    if jsonb_typeof(v_entry) is distinct from 'object'
       or jsonb_typeof(v_entry -> 'source') is distinct from 'string'
       or jsonb_typeof(v_entry -> 'verified_on') is distinct from 'string' then
      return false;
    end if;
    if (v_entry ->> 'source') !~ ('[^[:space:]' || chr(160) || ']') or char_length(v_entry ->> 'source') > 500
       or (v_entry ->> 'verified_on') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    if btrim(v_entry ->> 'source') ~* '^http' and btrim(v_entry ->> 'source') !~ '^https://' then
      return false;
    end if;
    if v_entry ? 'url' and (jsonb_typeof(v_entry -> 'url') is distinct from 'string' or (v_entry ->> 'url') !~ '^https://') then
      return false;
    end if;
    begin
      perform (v_entry ->> 'verified_on')::date; -- 2026-02-30 and 2026-13-01 raise
    exception when datetime_field_overflow or invalid_datetime_format then
      return false;
    end;
  end loop;
  return true;
end;
$$;

revoke execute on function public.lender_criteria_sourced(jsonb, jsonb) from public, anon;
grant execute on function public.lender_criteria_sourced(jsonb, jsonb) to authenticated, service_role;
