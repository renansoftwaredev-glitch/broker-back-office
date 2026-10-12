-- Delete a client, fix round 1 (review of 30ab6cc..0fa0528). 20261012170749_client_trash.sql and 20261012191004_client_trash_runs.sql stay
-- as committed.
--  * C1: private.money_client_ids and private.vault_client_ids (their only bodies, 20261009094940_client_grants.sql) add the clients where
--    the caller holds a money or vault grant to admin_client_ids, and that branch had no deleted_at check: staff with a grant still read
--    and wrote a deleted client's money and opened its vault values. The grant branch now leaves out a client in Deleted (the admin
--    branch already does, through admin_client_ids). Grants restated. Every policy, money function, vault_open and client_powers follow.
--  * I1 (EN102): client_restore (re-created from 20261012191004) records, set aside, the shared stale event of each deal that is already
--    stale for one of the client's "deal has not moved" triggers, so the hourly stale-deal sweep fires only deals that go stale after the
--    restore.
--  * M1: private.require_client_owner (20261012170749) refuses someone outside the client's agency, and a client that does not exist,
--    with 42501 (not found, the house rule of require_client_access); an admin or staff of the agency still gets CR007; then MFA (42501).
--  * M2: public.vault_legal_hold_set (its only body, 20261009144235_vault.sql) treats an item of a client in Deleted as out of reach (42501).

-- ---------------------------------------------------------------- C1: grant holders do not reach a client in Deleted

-- As in 20261009094940_client_grants.sql, with the grant's client required to be outside Deleted.
create or replace function private.money_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select id from private.admin_client_ids() as id
  union
  select g.client_id
  from public.client_grants g
  join public.clients c on c.id = g.client_id
  where g.user_id = (select auth.uid()) and g.kind = 'money' and (select auth.jwt() ->> 'aal') = 'aal2' and c.deleted_at is null;
$$;

-- As in 20261009094940_client_grants.sql, with the grant's client required to be outside Deleted.
create or replace function private.vault_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select id from private.admin_client_ids() as id
  union
  select g.client_id
  from public.client_grants g
  join public.clients c on c.id = g.client_id
  where g.user_id = (select auth.uid()) and g.kind = 'vault' and (select auth.jwt() ->> 'aal') = 'aal2' and c.deleted_at is null;
$$;

revoke execute on function private.money_client_ids() from public, anon, authenticated;
revoke execute on function private.vault_client_ids() from public, anon, authenticated;
grant execute on function private.money_client_ids() to authenticated; -- policies run as the caller
grant execute on function private.vault_client_ids() to authenticated;

-- ---------------------------------------------------------------- M1: out of reach is 42501, not an owner is CR007

-- As in 20261012170749_client_trash.sql, except the first check: not a member of the client's agency (or no such client) is 42501.
create or replace function private.require_client_owner(p_client_id bigint) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.clients c join public.agency_members m on m.agency_id = c.agency_id
                 where c.id = p_client_id and m.user_id = (select auth.uid())) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clients c join public.agency_members m on m.agency_id = c.agency_id
                 where c.id = p_client_id and m.user_id = (select auth.uid()) and m.role = 'owner') then
    raise exception 'Only an owner can delete or restore a client.' using errcode = 'CR007';
  end if;
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function private.require_client_owner(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M2: no legal hold change on a client in Deleted

-- As in 20261009144235_vault.sql, with the item's client read only outside Deleted.
create or replace function public.vault_legal_hold_set(p_kind text, p_id bigint, p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_held boolean;
  v_agency_id bigint;
begin
  if p_kind = 'document' then
    select d.client_id, d.legal_hold into v_client_id, v_held from public.vault_documents d where d.id = p_id for update;
  elsif p_kind = 'value' then
    select v.client_id, v.legal_hold into v_client_id, v_held from public.vault_values v where v.id = p_id for update;
  end if;
  -- fix round 1 (M2): an item of a client in Deleted is out of reach, so its hold is neither set nor lifted until the client is restored
  select c.agency_id into v_agency_id from public.clients c where c.id = v_client_id and c.deleted_at is null;
  if v_agency_id is null or v_agency_id not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only owners can set a legal hold.' using errcode = '42501';
  end if;
  if p_on is null then
    raise exception 'a legal hold is on or off' using errcode = '22023';
  end if;
  if v_held = p_on then
    return;
  end if;

  if p_kind = 'document' then
    update public.vault_documents d set legal_hold = p_on where d.id = p_id;
  else
    update public.vault_values v set legal_hold = p_on where v.id = p_id;
  end if;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (v_client_id, (select auth.uid()), p_kind, p_id, 'legal_hold');
  perform private.audit(v_agency_id, v_client_id, 'vault.legal_hold', 'vault_' || p_kind, p_id::text,
    jsonb_build_object('legal_hold', v_held), jsonb_build_object('legal_hold', p_on), (select auth.uid()));
end;
$$;
revoke execute on function public.vault_legal_hold_set(text, bigint, boolean) from public, anon;
grant execute on function public.vault_legal_hold_set(text, bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- I1: deals already stale at the restore start nothing

-- As in 20261012191004_client_trash_runs.sql (the newest), plus the set-aside stale events after the schedules.
create or replace function public.client_restore(p_client_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.clients;
  w record;
begin
  perform private.require_client_owner(p_client_id);
  select * into v_c from public.clients c where c.id = p_client_id for no key update;
  if not found then
    raise exception 'client not found' using errcode = '42501';  -- the purge took it while this waited for the lock
  end if;
  if v_c.deleted_at is null then
    return;  -- not in Deleted
  end if;
  update public.clients c
  set status = c.deleted_from_status, deleted_at = null, deleted_from_status = null, kept_reason = null
  where c.id = p_client_id;

  for w in
    select wf.id, v.definition
    from public.workflows wf
    join public.workflow_versions v on v.id = wf.current_version_id
    where wf.client_id = p_client_id and wf.enabled and wf.deleted_at is null and wf.next_fire_at <= now()
      and wf.trigger_kinds @> array['schedule']
    order by wf.id
    for no key update of wf
  loop
    begin
      update public.workflows wf set next_fire_at = private.workflow_next_fire(w.definition, p_client_id, now()) where wf.id = w.id;
    exception when invalid_parameter_value then
      update public.workflows wf set next_fire_at = null where wf.id = w.id;
    end;
  end loop;

  -- fix round 1 (I1): a deal that went stale while the client was in Deleted starts no "deal has not moved" workflow after the restore. Its
  -- shared stale event (the external id private.stale_deal_sweep gives it) is recorded now, set aside, so the hourly sweep skips it and only
  -- deals that go stale from now on fire. Triggers and deals are read as the sweep reads them, for this client only; a catch-up for a
  -- workflow switched on later still works, since this event is older than that switch-on.
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload, processed_at, error_code)
  select distinct o.client_id, 'opportunity.stale', 'db', format('stale:%s:%s:%s', o.id, extract(epoch from o.stage_entered_at), t.days),
         'opportunity', o.id, o.contact_id,
         jsonb_build_object('match', jsonb_build_object('pipeline_key', p.key, 'stage_key', s.key, 'stage_kind', s.kind, 'days', t.days)),
         now(), 'CLIENT_DELETED'
  from (select distinct
               case when tr.value #>> '{params,days}' ~ '^[0-9]{1,3}$' then (tr.value #>> '{params,days}')::int end as days,
               tr.value #>> '{params,pipeline_key}' as pipeline_key,
               tr.value #>> '{params,stage_key}' as stage_key
        from public.workflows wf
        join public.workflow_versions v on v.id = wf.current_version_id
        join public.clients c on c.id = wf.client_id
        cross join lateral jsonb_array_elements(v.definition -> 'triggers') tr (value)
        where wf.client_id = p_client_id and wf.enabled and wf.deleted_at is null and wf.trigger_kinds @> array['opportunity.stale']
          and tr.value ->> 'kind' = 'opportunity.stale'
          and c.status = 'active'
          and not exists (select 1 from public.messaging_settings m where m.client_id = wf.client_id and m.paused_reason is not null)) t
  join public.opportunities o
    on o.client_id = p_client_id and o.status = 'open' and o.stage_entered_at <= now() - make_interval(days => t.days)
  join public.pipelines p on p.client_id = o.client_id and p.id = o.pipeline_id
  join public.pipeline_stages s on s.pipeline_id = o.pipeline_id and s.id = o.stage_id
  where t.days between 1 and 365
    and (t.pipeline_key is null or p.key = t.pipeline_key)
    and (t.stage_key is null or s.key = t.stage_key)
  on conflict (client_id, source, external_id) do nothing;

  perform private.audit(v_c.agency_id, v_c.id, 'client.restore', 'client', v_c.id::text, null, null, (select auth.uid()));
end;
$$;
revoke execute on function public.client_restore(bigint) from public, anon;
grant execute on function public.client_restore(bigint) to authenticated;
