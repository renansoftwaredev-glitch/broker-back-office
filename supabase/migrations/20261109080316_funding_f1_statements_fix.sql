-- Task F1-3b fix round 1 (ruling EN716; task-f1-3b-review.md I1, M2). 20261109055929_funding_f1_statements.sql and
-- 20261109063049_funding_f1_statements_stamps.sql stay as committed; the two functions below are re-created from their newest bodies (the
-- first migration's), every guard and grant kept (search_path '', security definer; the request to authenticated only, the cron's caller
-- and the new helper to no API role).
--  * I1: statement_read_request answers "already read" (22023) last, after FN007. Read again asks for the new read first and discards the
--    earlier one only on that answer (src/lib/actions/statements.ts), so a stale code, FN005, FN007 or PL001 never costs a file its numbers.
--  * M2: private.statement_reads_due (new) is the claim's own rule for a read the worker can take: queued and past its retry time, or a run
--    whose lease ran out, of a client not in Deleted. The cron asks it, so a read of a client in Deleted no longer wakes the worker every
--    minute until the client is purged. A demo agency's reads stay claimable: each is a person's press (review concern 5).

-- As 20261109055929_funding_f1_statements.sql, with the live-read refusal moved after FN007.
create or replace function public.statement_read_request(p_opportunity_id bigint, p_document_ids bigint[]) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_ids bigint[] := array(select distinct d from unnest(p_document_ids) d where d is not null order by d);
  v_refusal text;
  v_reads bigint[];
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  perform private.require_module(v_deal.client_id, 'lender_hub');
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 60 or array_position(p_document_ids, null) is not null
     or (select count(*) from public.vault_documents d
         where d.client_id = v_deal.client_id and d.opportunity_id = v_deal.id and d.id = any (v_ids) and d.class = 'bank_statement'
           and d.status = 'stored') <> cardinality(v_ids) then
    raise exception 'Choose bank statements saved on this deal.' using errcode = 'FN004';
  end if;

  v_refusal := case when v_deal.client_id not in (select private.vault_client_ids()) then 'NO_ACCESS'
                    when not private.mfa_fresh() then 'STEP_UP' end;
  if v_refusal is not null then
    insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason, refusal)
    select v_deal.client_id, (select auth.uid()), 'document', d, 'failed_attempt', case when v_refusal = 'STEP_UP' then 'review' end, v_refusal
    from unnest(v_ids) d;
    return jsonb_build_object('ok', false, 'code', v_refusal);
  end if;

  -- the backstop the worker checks again with the file's own most (statementReaderBlocked)
  if coalesce((select u.cost_microcents from public.ai_usage u where u.client_id = v_deal.client_id and u.month = private.usage_month(v_deal.client_id)), 0)
     >= coalesce((select m.ai_monthly_cap_cents from public.messaging_settings m where m.client_id = v_deal.client_id), 2000)::bigint * 1000000 then
    raise exception 'The monthly AI limit for this client is reached.' using errcode = 'FN005';
  end if;
  if exists (select 1 from unnest(v_ids) d
             where (select count(*) from public.statement_reads r
                    where r.client_id = v_deal.client_id and r.vault_document_id = d and r.requested_at > now() - interval '30 days') >= 12) then
    raise exception 'This file was read 12 times in 30 days.' using errcode = 'FN007';
  end if;
  -- fix round 1 (I1): last, so Read again (which discards only on this answer) never loses a read to another refusal
  if exists (select 1 from public.statement_reads r
             where r.client_id = v_deal.client_id and r.vault_document_id = any (v_ids) and r.status in ('queued', 'reading', 'read')) then
    raise exception 'This statement is already read or waiting to be read. Use Read again.' using errcode = '22023';
  end if;

  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason)
  select v_deal.client_id, (select auth.uid()), 'document', d, 'machine_read', 'review' from unnest(v_ids) d;
  with made as (
    insert into public.statement_reads (client_id, opportunity_id, vault_document_id, requested_by)
    select v_deal.client_id, v_deal.id, d, (select auth.uid()) from unnest(v_ids) d
    returning id
  )
  select array_agg(m.id order by m.id) into v_reads from made m;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_deal.client_id), v_deal.client_id, 'statement.read_requested',
                        'opportunity', v_deal.id::text, null, jsonb_build_object('document_ids', v_ids, 'read_ids', v_reads), (select auth.uid()));
  return jsonb_build_object('ok', true, 'read_ids', to_jsonb(v_reads));
end;
$$;

-- Whether the worker has a read to take (statement_read_claim's rule, M2): a queued read past its retry time, or a run whose lease ran out,
-- of a client not in Deleted.
create function private.statement_reads_due() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.statement_reads r
                 join public.clients c on c.id = r.client_id
                 where c.deleted_at is null
                   and ((r.status = 'queued' and (r.locked_until is null or r.locked_until <= now()))
                        or (r.status = 'reading' and r.locked_until < now())));
$$;
revoke execute on function private.statement_reads_due() from public, anon, authenticated, service_role;

-- As 20261109055929_funding_f1_statements.sql, asking statement_reads_due.
create or replace function private.call_statement_worker() returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if not private.statement_reads_due() then
    return null;
  end if;
  select btrim(d.decrypted_secret, E' \t\r\n') into v_url from vault.decrypted_secrets d where d.name = 'statement_worker_url';
  select btrim(d.decrypted_secret, E' \t\r\n') into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 300000);
end;
$$;

revoke execute on function public.statement_read_request(bigint, bigint[]) from public, anon, service_role;
grant execute on function public.statement_read_request(bigint, bigint[]) to authenticated;
revoke execute on function private.call_statement_worker() from public, anon, authenticated, service_role;
