-- Plans and entitlements, Task 2 fix round 1 (ruling PL6; review Minors m1, m4). 20261010213446_plans_entitlements.sql stays as committed;
-- each changed function below is re-created from its body there, keeping its security mode and search_path, with its revokes and grants
-- restated.
--  * PL6: the ai-agency overlay may be sold to paying marketing agencies, so the pack no longer makes a client an own account. Restating
--    20261010213446's header and backfill comments: the launch backfill makes the funding and credit-repair clients own accounts (Trifecta
--    Funding, Trifecta Credit Solutions; FR70) and puts every other existing client, the ai-agency ones included, on Complete, its fee
--    kept (FR69). Trifecta AI Agency becomes an own account at go-live when an owner marks it (client_internal_set).
--  * PL6, once: the ai-agency clients the first backfill marked (own account, no plan, never changed by a member) go on Complete and lose
--    the flag, each with one plan.assigned row from the system.
--  * m1: client_has_module answers an own account from client_plans by primary key, before the full client_setup merge.
--  * m4: client_internal_set's owner check fails closed (not exists, so a null agency id is refused too).

-- ---------------------------------------------------------------- PL6: the launch backfill

-- For each client without a row: the funding and credit-repair clients (Trifecta Funding, Trifecta Credit Solutions) become own accounts
-- with no plan; every other client goes on Complete. Fees are not touched. Each row writes plan.assigned with no actor (the system).
-- Idempotent: returns the number of rows written. No grant: a migration runs it.
create or replace function private.backfill_client_plans() returns int
language plpgsql set search_path = ''
as $$
declare
  r record;
  v_count int := 0;
begin
  for r in
    select c.id, c.agency_id, coalesce(c.pack_key in ('funding', 'credit-repair'), false) as internal
    from public.clients c
    where not exists (select 1 from public.client_plans p where p.client_id = c.id)
    order by c.id
  loop
    insert into public.client_plans (client_id, plan_key, internal)
    values (r.id, case when r.internal then null else 'complete' end, r.internal);
    perform private.audit(r.agency_id, r.id, 'plan.assigned', 'client_plans', r.id::text, null,
      jsonb_build_object('plan_key', case when r.internal then null else 'complete' end, 'internal', r.internal), null);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke execute on function private.backfill_client_plans() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- PL6, once: undo the first backfill's ai-agency own accounts

do $$
declare
  r record;
begin
  for r in
    select p.client_id, c.agency_id
    from public.client_plans p
    join public.clients c on c.id = p.client_id
    where c.pack_key = 'ai-agency' and p.internal and p.plan_key is null and p.updated_by is null
    order by p.client_id
    for update of p
  loop
    update public.client_plans set internal = false, plan_key = 'complete' where client_id = r.client_id;
    perform private.audit(r.agency_id, r.client_id, 'plan.assigned', 'client_plans', r.client_id::text,
      '{"plan_key": null, "internal": true}', '{"plan_key": "complete", "internal": false}', null);
  end loop;
end $$;

-- ---------------------------------------------------------------- m1: own accounts first

-- The module rule (FR62, spec §9.1): the core keys (CORE_MODULE_KEYS in src/lib/plans/setup.ts) are on for every client; an own account
-- has every key (read by primary key, without the full merge); any other key is on when client_setup lists it, and off for a client with
-- no plan row or an unknown client. A null key is off for everyone, so a row guard created without its key refuses rather than lets
-- through.
create or replace function private.client_has_module(p_client_id bigint, p_module text) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_module is null then
    return false;
  end if;
  if p_module in ('crm', 'automations') then
    return true;
  end if;
  if exists (select 1 from public.client_plans p where p.client_id = p_client_id and p.internal) then
    return true;
  end if;
  return coalesce((select (s.v -> 'modules') ? p_module from private.client_setup(p_client_id) as s (v)), false);
end;
$$;

revoke execute on function private.client_has_module(bigint, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- m4: the owner check fails closed

-- Marks or unmarks Trifecta's own account (FR69: owners only, any client; PL003 for an admin). Audited only when it changes.
create or replace function public.client_internal_set(p_client_id bigint, p_internal boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency_id bigint;
  v_old boolean;
begin
  perform private.require_client_admin(p_client_id);
  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id for no key update;
  if not exists (select 1 from private.agency_ids_with_role(array['owner']) as o (agency_id) where o.agency_id = v_agency_id) then
    raise exception 'Only an owner can mark an account as Trifecta''s own.' using errcode = 'PL003';
  end if;
  if p_internal is null then
    raise exception 'Choose whether this is Trifecta''s own account.' using errcode = '22023';
  end if;

  select coalesce((select p.internal from public.client_plans p where p.client_id = p_client_id), false) into v_old;
  insert into public.client_plans as p (client_id, internal, updated_by) values (p_client_id, p_internal, (select auth.uid()))
  on conflict (client_id) do update set internal = excluded.internal, updated_by = excluded.updated_by
  where p.internal is distinct from excluded.internal;

  if v_old is distinct from p_internal then
    perform private.audit(v_agency_id, p_client_id, 'plan.internal_set', 'client_plans', p_client_id::text,
      jsonb_build_object('internal', v_old), jsonb_build_object('internal', p_internal), (select auth.uid()));
  end if;
end;
$$;

revoke execute on function public.client_internal_set(bigint, boolean) from public, anon;
grant execute on function public.client_internal_set(bigint, boolean) to authenticated;
