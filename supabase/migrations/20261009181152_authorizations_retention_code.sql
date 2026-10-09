-- Funding & Credit pack Task 10, fix round 2. Ruling FR26 (authorizations are kept 5 years) gets its own code, CR032, so the app tells
-- it apart from a legal hold (55000, which the vault guards keep). Same functions as 20261009175413_authorizations_hardening.sql,
-- which stays as committed, except the code and the agency guard's message.

create or replace function private.authorizations_guard_client_delete() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.agencies g where g.id = old.agency_id)
     and exists (select 1 from public.authorizations a where a.client_id = old.id and a.captured_at > now() - interval '5 years') then
    raise exception 'This client has authorizations that must be kept for 5 years.' using errcode = 'CR032';
  end if;
  return old;
end;
$$;

create or replace function private.authorizations_guard_agency_delete() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not old.is_demo
     and exists (select 1 from public.authorizations a join public.clients c on c.id = a.client_id
                 where c.agency_id = old.id and a.captured_at > now() - interval '5 years') then
    raise exception 'This client has authorizations that must be kept for 5 years.' using errcode = 'CR032';
  end if;
  return old;
end;
$$;

revoke execute on function private.authorizations_guard_client_delete(), private.authorizations_guard_agency_delete()
  from public, anon, authenticated, service_role;
