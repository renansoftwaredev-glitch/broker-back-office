-- Audit Batch B re-review 1, R2: the kick after a start and the cron run may claim at the same time. Every check the claim changes is now
-- picked first with `for update of k skip locked`, in id order, as the due checks already were: the lost checks (CHECK_LOST) and the due
-- checks of an opted-out site (OPTED_OUT) too. One claim never waits on rows another holds, so the two cannot deadlock; each check is
-- still changed by exactly one of them (a row the other holds is left for it, or for the next run). The audits those two steps touch then
-- settle once, in id order, so audit rows are also locked in one order. business_audit_claim is re-created from its newest body
-- (20261024010840_business_audit_claim_optouts.sql) with only that change; the grants are restated.

create or replace function public.business_audit_claim(p_keys text[], p_audits int)
returns table (id bigint, client_id bigint, audit_id bigint, check_key text, locked_until timestamptz, url text, pack_key text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  r record;
  v_audits bigint[];
begin
  with lost as (
    select k.id from public.business_audit_checks k
    where k.status = 'running' and k.locked_until < now() and k.attempts >= 2
    order by k.id
    for update of k skip locked
  ), failed as (
    update public.business_audit_checks k set status = 'failed', reason_code = 'CHECK_LOST', locked_until = null
    from lost l where k.id = l.id
    returning k.audit_id
  )
  select coalesce(array_agg(f.audit_id), '{}') into v_audits from failed f;

  -- the opt-out list, read again: the audit's host in lower case without www., as business_audit_start reads it
  with opted as (
    select k.id from public.business_audit_checks k
    join public.business_audits a on a.id = k.audit_id
    join public.clients c on c.id = k.client_id
    where k.check_key = any (p_keys)
      and (k.status = 'queued' or k.status = 'running')
      and (k.locked_until is null or k.locked_until < now())
      and exists (select 1 from public.business_audit_optouts o,
                    lateral (select regexp_replace(rtrim(substring(lower(a.url) from '^https?://([a-z0-9.-]+)'), '.'), '^www\.', '') as host) h
                  where o.agency_id = c.agency_id and (h.host = o.domain or h.host like ('%.' || o.domain)))
    order by k.id
    for update of k skip locked
  ), skipped as (
    update public.business_audit_checks k set status = 'skipped', reason_code = 'OPTED_OUT', locked_until = null
    from opted o where k.id = o.id
    returning k.audit_id
  )
  select v_audits || coalesce(array_agg(s.audit_id), '{}') into v_audits from skipped s;

  for r in select a.client_id, a.id from public.business_audits a where a.id = any (v_audits) order by a.id loop
    perform private.business_audit_settle(r.client_id, r.id);
  end loop;

  -- ponytail: every due row of these keys is locked to pick the audits; a few hundred audits a month keeps that small. Pick the audits in
  -- a subquery first if the queue ever holds thousands.
  return query
  with due as (
    select k.id, k.audit_id
    from public.business_audit_checks k
    join public.clients c on c.id = k.client_id
    join public.agencies g on g.id = c.agency_id
    where k.check_key = any (p_keys)
      and (k.status = 'queued' or k.status = 'running')
      and (k.locked_until is null or k.locked_until < now())
      and c.deleted_at is null and not g.is_demo
    order by k.id
    for update of k skip locked
  ),
  picked as (
    select d.audit_id from due d group by d.audit_id order by min(d.id) limit greatest(coalesce(p_audits, 0), 0)
  )
  update public.business_audit_checks k
  set status = 'running', locked_until = now() + interval '150 seconds', attempts = k.attempts + 1
  from due d, public.business_audits a
  where k.id = d.id and d.audit_id in (select p.audit_id from picked p) and a.id = k.audit_id
  returning k.id, k.client_id, k.audit_id, k.check_key, k.locked_until, a.url, a.pack_key;
end;
$$;

revoke execute on function public.business_audit_claim(text[], int) from public, anon, authenticated;
grant execute on function public.business_audit_claim(text[], int) to service_role;
