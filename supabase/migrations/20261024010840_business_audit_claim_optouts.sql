-- Audit Batch B fix round 1, M1: the worker checks the opt-out list again before it reads a site. A site opted out after its audit started
-- (or a site under an opted-out domain, as business_audit_start reads the list) has its due checks of the claimed keys skipped as
-- OPTED_OUT at claim time, never handed to the worker, and its audit settles. business_audit_claim is re-created from its newest body
-- (20261023034429_business_audit_worker.sql) with that step added; the grants are restated.

create or replace function public.business_audit_claim(p_keys text[], p_audits int)
returns table (id bigint, client_id bigint, audit_id bigint, check_key text, locked_until timestamptz, url text, pack_key text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  r record;
begin
  for r in
    update public.business_audit_checks k set status = 'failed', reason_code = 'CHECK_LOST', locked_until = null
    where k.status = 'running' and k.locked_until < now() and k.attempts >= 2
    returning k.client_id, k.audit_id
  loop
    perform private.business_audit_settle(r.client_id, r.audit_id);
  end loop;

  -- the opt-out list, read again: the audit's host in lower case without www., as business_audit_start reads it
  for r in
    update public.business_audit_checks k set status = 'skipped', reason_code = 'OPTED_OUT', locked_until = null
    from public.business_audits a, public.clients c
    where k.check_key = any (p_keys)
      and (k.status = 'queued' or k.status = 'running')
      and (k.locked_until is null or k.locked_until < now())
      and a.id = k.audit_id and c.id = k.client_id
      and exists (select 1 from public.business_audit_optouts o,
                    lateral (select regexp_replace(rtrim(substring(lower(a.url) from '^https?://([a-z0-9.-]+)'), '.'), '^www\.', '') as host) h
                  where o.agency_id = c.agency_id and (h.host = o.domain or h.host like ('%.' || o.domain)))
    returning k.client_id, k.audit_id
  loop
    perform private.business_audit_settle(r.client_id, r.audit_id);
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
