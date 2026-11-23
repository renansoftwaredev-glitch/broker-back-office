-- ES-2a fix round 1 (ruling EN995), items 2 and 7.
--
-- Item 2 (security review M1): signing_copies_add had no refusal for a funding document, unlike signing_identity_set, so a direct call could
-- CC a funding application or fee agreement (the CC gets the sealed copy by its link alone for 90 days). It refuses one now (22023).
--
-- Item 7 (review m1): a copy email that failed (a refusal, a function timeout, an unknown outcome) left its message on the copy, so it never
-- went; and with no email sender connected nothing was recorded at all. Now signing_copy_unsent records copy_not_sent for a copy that could
-- not even start (NO_EMAIL_SENDER), and staff's "Send the copy again" (signing_copy_retry, a member with MFA) frees every copy whose email
-- failed or may not have arrived, so signing_copy_message_begin sends it again (copies held or blocked by the gate were never kept back).

-- signing_copies_add: its live body (20261122150000_es_2a_fields.sql) with one refusal added, marked "fix 1 (item 2)". Grants unchanged.
create or replace function public.signing_copies_add(p_client_id bigint, p_request_id bigint, p_copies jsonb)
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r public.signing_requests;
  v_first bigint;
  v_n int;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id for update;
  if r.id is null or r.sent_by is distinct from (select auth.uid()) or r.status not in ('sent', 'viewed', 'partly_signed')
     or exists (select 1 from public.signing_copies c where c.request_id = r.id) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  if r.purpose is not null then -- fix 1 (item 2)
    raise exception 'a funding document has no copy recipients' using errcode = '22023';
  end if;
  if jsonb_typeof(p_copies) is distinct from 'array' or jsonb_array_length(p_copies) not between 1 and 5
     or exists (select 1 from jsonb_array_elements(p_copies) e
                where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'email') is distinct from 'string'
                   or (e ? 'name' and jsonb_typeof(e -> 'name') not in ('string', 'null'))
                   or exists (select 1 from jsonb_object_keys(e) k where k not in ('email', 'name'))) then
    raise exception 'one to five copy recipients' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_copies) e join public.signing_signers s on s.request_id = r.id
             and lower(s.email) = lower(btrim(e ->> 'email'))) then
    raise exception 'a signer gets the signed copy already' using errcode = '22023';
  end if;
  insert into public.signing_copies (client_id, request_id, position, email, name)
  select p_client_id, r.id, x.n, lower(btrim(e ->> 'email')), nullif(btrim(e ->> 'name'), '')
  from jsonb_array_elements(p_copies) with ordinality as x (e, n)
  order by x.n;
  get diagnostics v_n = row_count;
  select s.id into v_first from public.signing_signers s where s.request_id = r.id order by s.position limit 1;
  insert into public.signing_events (client_id, signer_id, kind, email, detail)
  select p_client_id, v_first, 'copy_added', c.email, jsonb_build_object('copy', c.position) || coalesce(jsonb_build_object('name', c.name), '{}')
  from public.signing_copies c where c.request_id = r.id order by c.position;
  perform private.audit(c.agency_id, p_client_id, 'signing.copies_added', 'signing_request', r.id::text, null,
                        jsonb_build_object('copies', v_n), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_n;
end;
$function$;

-- A copy email that could not even start (no email sender connected: NO_EMAIL_SENDER), recorded on the request as copy_not_sent (a hold:
-- connecting a sender and "Send the copy again" sends it). The service role, for a signed request's copy not yet sent.
create function public.signing_copy_unsent(p_client_id bigint, p_copy_id bigint, p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.signing_copies;
  v_first bigint;
begin
  if p_code is null or p_code !~ '^[A-Z_]{1,64}$' then
    raise exception 'not a code' using errcode = '22023';
  end if;
  select x.* into c from public.signing_copies x join public.signing_requests q on q.id = x.request_id
  where x.id = p_copy_id and x.client_id = p_client_id and q.status = 'signed' and x.sent_at is null;
  if c.id is null then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  select s.id into v_first from public.signing_signers s where s.request_id = c.request_id order by s.position limit 1;
  perform private.signing_event(p_client_id, v_first, 'copy_not_sent', null, null, c.email,
                                jsonb_build_object('copy', c.position, 'code', p_code, 'decision', 'hold'));
end;
$$;
revoke execute on function public.signing_copy_unsent(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.signing_copy_unsent(bigint, bigint, text) to service_role;

/**
 * "Send the copy again" on the request page: a member who reaches the client, with MFA, on a signed request. Every copy not yet sent whose
 * email failed or has an unknown outcome is freed (its message unlinked, so signing_copy_message_begin may send it; the message row stays as
 * the record of the failure); one still being sent is left alone. Audited. How many copies may go now (0: nothing left to send).
 */
create function public.signing_copy_retry(p_client_id bigint, p_request_id bigint)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.signing_requests;
  v_freed int;
  v_n int;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id;
  if r.id is null or r.status <> 'signed' or exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  perform 1 from public.signing_copies x where x.request_id = r.id and x.client_id = p_client_id order by x.id for update;
  update public.signing_copies x set message_id = null, token_hash = null, expires_at = null
  where x.request_id = r.id and x.client_id = p_client_id and x.sent_at is null
    and exists (select 1 from public.messages m where m.id = x.message_id and m.client_id = p_client_id and m.status in ('failed', 'unknown'));
  get diagnostics v_freed = row_count;
  select count(*) into v_n from public.signing_copies x where x.request_id = r.id and x.sent_at is null and x.message_id is null;
  perform private.audit(c.agency_id, p_client_id, 'signing.copies_retried', 'signing_request', r.id::text, null,
                        jsonb_build_object('freed', v_freed, 'to_send', v_n), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_n;
end;
$$;
revoke execute on function public.signing_copy_retry(bigint, bigint) from public, anon;
grant execute on function public.signing_copy_retry(bigint, bigint) to authenticated;
