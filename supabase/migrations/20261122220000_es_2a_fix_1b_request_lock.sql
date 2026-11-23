-- ES-2a fix round 1b (item 5, R1; ruling EN995): the two functions 20261122210000 left without the request's one lock taken first.
-- signing_copy_unsent writes a copy_not_sent event (its first lock was the chain trigger's, so this only makes it explicit, as the brief
-- lists it). client_restore moves the reminder clock of every open signer of the client (an UPDATE over many requests' signer rows in
-- no set order): a void or deadline change on one of them (staff may act on a Deleted client's request) locks that request's signers
-- in id order and could meet the restore the other way round; it now takes each open request's lock first, in request id order (every
-- other step takes one request's lock, funding_application_send several in id order, so no two wait on each other).
-- shortcut: one advisory lock per open request of the client in one transaction (the lock table holds max_locks_per_transaction x
-- connections, 6,400 here); a client with thousands of open requests would need the restore in batches.
-- Bodies are the live ones (pg_get_functiondef after 20261122210000) with that one statement added; CREATE OR REPLACE keeps the grants
-- (signing_copy_unsent service_role, client_restore authenticated).

CREATE OR REPLACE FUNCTION public.signing_copy_unsent(p_client_id bigint, p_copy_id bigint, p_code text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.signing_copies;
  v_first bigint;
begin
  if p_code is null or p_code !~ '^[A-Z_]{1,64}$' then
    raise exception 'not a code' using errcode = '22023';
  end if;
  perform private.signing_mutex((select x.request_id from public.signing_copies x where x.id = p_copy_id and x.client_id = p_client_id)); -- R1
  select x.* into c from public.signing_copies x join public.signing_requests q on q.id = x.request_id
  where x.id = p_copy_id and x.client_id = p_client_id and q.status = 'signed' and x.sent_at is null;
  if c.id is null then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  select s.id into v_first from public.signing_signers s where s.request_id = c.request_id order by s.position limit 1;
  perform private.signing_event(p_client_id, v_first, 'copy_not_sent', null, null, c.email,
                                jsonb_build_object('copy', c.position, 'code', p_code, 'decision', 'hold'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.client_restore(p_client_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_c public.clients;
  w record;
begin
  perform private.require_client_owner(p_client_id);
  -- R1: the reminder clocks below move every open signer of the client: each of their requests' one lock first, in id order, before any
  -- row lock (the requests found without one), as every step on a request takes it
  perform private.signing_mutex(q.request_id) from (select distinct x.request_id from public.signing_signers x
                                                    where x.client_id = p_client_id and x.status in ('sent', 'viewed', 'consented')
                                                    order by x.request_id) q;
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

  -- Task 84a (EN102): reminders count from the restore, so none lands for the time the client spent in Deleted
  update public.signing_signers x set last_reminded_at = now() where x.client_id = p_client_id and x.status in ('sent', 'viewed', 'consented');

  perform private.audit(v_c.agency_id, v_c.id, 'client.restore', 'client', v_c.id::text, null, null, (select auth.uid()));
end;
$function$;
