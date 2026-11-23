-- ES-2a fix round 1 (item 5, R1; ruling EN995): one lock per request, taken first. 20261122170000 and 20261122180000 made the void and the
-- deadline lock the signers before the request, which is not enough with two signers: signer 2's decline or last signature locks signer 2,
-- takes the event chain's lock (signing_events_chain) and then writes signer 1's row (signing_stop's voided event and update, or the
-- signed signers' new expiry), while a void or deadline change holding signer 1 waits for signer 2; and signer 1's own link (an identity
-- try, a read note) locks signer 1 and then waits for the chain lock that signer 2's step holds. Postgres killed one (40P01).
-- Now every function that locks a request or its signers, or writes its events, first takes the request's advisory transaction lock under
-- the chain trigger's own key ('signing_events_chain:' || request id), so the trigger's take becomes a re-entry and the steps on one request
-- queue on that one lock before any row lock. A function that learns its request from a row reads the id without a lock, then takes it.
-- The jobs that pick many rows (the expiry, the stuck emails) try the lock per row and skip a busy request (the next run takes it), so a
-- job never waits holding rows. private.signing_open and private.signing_identity_signer take it for every caller whose first row lock
-- is theirs (complete, consent, decline, paper, hand-off, field fill, document begin, viewed, issue token, the in-person steps, the
-- identity try and the code email). Bodies are the live ones (pg_get_functiondef) with that statement added; CREATE OR REPLACE keeps grants.

create function private.signing_mutex(p_request_id bigint)
 returns void
 language sql
 set search_path to ''
as $function$
  select pg_advisory_xact_lock(hashtextextended('signing_events_chain:' || p_request_id, 0));
$function$;

create function private.signing_mutex_signer(p_client_id bigint, p_signer_id bigint)
 returns void
 language sql
 set search_path to ''
as $function$
  select private.signing_mutex((select x.request_id from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id));
$function$;

revoke all on function private.signing_mutex(bigint) from public, anon, authenticated, service_role;
revoke all on function private.signing_mutex_signer(bigint, bigint) from public, anon, authenticated, service_role;

create or replace function private.signing_open(p_client_id bigint, p_signer_id bigint)
 RETURNS signing_signers
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers;
begin
  perform private.signing_mutex_signer(p_client_id, p_signer_id); -- R1: the request's one lock, before any row lock
  select * into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id for update;
  if s.status = 'waiting' then
    raise exception 'It is not this signer''s turn yet.' using errcode = 'SG009';
  end if;
  if s.id is null or s.status not in ('sent', 'viewed', 'consented') or s.expires_at <= now()
     or exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  return s;
end;
$function$
;

create or replace function private.signing_identity_signer(p_client_id bigint, p_signer_id bigint, p_token_hash bytea)
 RETURNS signing_signers
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers;
begin
  perform private.signing_mutex_signer(p_client_id, p_signer_id); -- R1: the request's one lock, before any row lock
  select x.* into s from public.signing_signers x join public.signing_requests r on r.id = x.request_id join public.clients c on c.id = x.client_id
  where x.id = p_signer_id and x.client_id = p_client_id and x.token_hash = p_token_hash and x.expires_at > now() and c.deleted_at is null
    and (x.status in ('sent', 'viewed', 'consented') or (x.status = 'signed' and r.status in ('partly_signed', 'signed')))
  for update of x;
  if s.id is null then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  return s;
end;
$function$
;

create or replace function public.signing_void(p_client_id bigint, p_request_id bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.signing_requests;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- the signers before the request, as signing_open, signing_decline and signing_complete take them (Task ES-2a, item 9)
  perform private.signing_mutex(p_request_id); -- R1: the request's one lock, before any row lock
  perform 1 from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id order by x.id for update;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id for update;
  if r.id is null then
    raise exception 'request not found' using errcode = '42501';
  end if;
  if r.sent_by is distinct from (select auth.uid()) and not private.is_client_admin(p_client_id) then
    raise exception 'Only owners, admins or the sender can void this document.' using errcode = 'CR007';
  end if;
  if r.status not in ('sent', 'viewed', 'partly_signed', 'expired') then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  perform private.signing_stop(r.id, null); -- a voided event on every signer (fix round 1, M4)
  update public.signing_requests x set status = 'voided', voided_reason = left(nullif(btrim(private.redact_text(p_reason)), ''), 500)
  where x.id = r.id returning * into r;
  perform private.signing_timeline(r, 'voided', (select auth.uid()));
  perform private.audit(c.agency_id, p_client_id, 'signing.voided', 'signing_request', r.id::text, null, null, (select auth.uid()))
  from public.clients c where c.id = p_client_id;
end;
$function$
;

create or replace function public.signing_deadline(p_client_id bigint, p_request_id bigint, p_expires_at timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.signing_requests;
  s public.signing_signers;
  v_revived boolean;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- the signers' locks before the request's, in the order every signer step takes them (as signing_void, 20261122170000)
  perform private.signing_mutex(p_request_id); -- R1: the request's one lock, before any row lock
  perform 1 from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id order by x.id for update;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id for update;
  select * into s from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id and x.status <> 'signed'
  order by x.position limit 1 for update;
  if r.id is null or r.status not in ('sent', 'viewed', 'partly_signed', 'expired') or s.id is null or s.status not in ('sent', 'viewed', 'consented', 'expired')
     or s.token_hash is null or exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  v_revived := s.status = 'expired' or s.expires_at <= now();
  update public.signing_signers x set expires_at = p_expires_at, status = case when v_revived then 'sent' else x.status end where x.id = s.id;
  update public.signing_requests x
  set status = case when exists (select 1 from public.signing_signers y where y.request_id = r.id and y.status = 'signed') then 'partly_signed' else 'sent' end
  where x.id = r.id and x.status = 'expired';
  perform private.signing_event(p_client_id, s.id, 'deadline_changed', null, null, s.email,
                                jsonb_build_object('from', s.expires_at, 'to', p_expires_at, 'revived', v_revived));
  perform private.audit(c.agency_id, p_client_id, 'signing.deadline_changed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'expires_at', p_expires_at, 'revived', v_revived), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return s.id;
end;
$function$
;

create or replace function public.signing_renew(p_client_id bigint, p_request_id bigint, p_expires_at timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.signing_requests;
  s public.signing_signers;
  v_email text;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id;
  perform private.signing_mutex(p_request_id); -- R1: the request's one lock, before any row lock
  select * into s from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id and x.status <> 'signed'
  order by x.position limit 1 for update;
  if s.id is null or s.status not in ('sent', 'viewed', 'consented', 'expired') then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  v_email := case when s.contact_id is not null then (select nullif(btrim(k.email), '') from public.contacts k where k.id = s.contact_id and k.client_id = p_client_id)
                  when s.user_id is not null then (select nullif(btrim(u.email), '') from auth.users u where u.id = s.user_id)
                  when r.contact_id is not null then s.email end;
  if v_email is null then
    raise exception 'This contact has no email address.' using errcode = 'SG001';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  update public.signing_signers x
  set token_hash = sha256(extensions.gen_random_bytes(32)), expires_at = p_expires_at, email = v_email, status = 'sent',
      in_person_token_hash = null, in_person_expires_at = null
  where x.id = s.id;
  update public.signing_requests x
  set status = case when exists (select 1 from public.signing_signers y where y.request_id = r.id and y.status = 'signed') then 'partly_signed' else 'sent' end
  where x.id = r.id and x.status in ('viewed', 'expired');
  perform private.signing_event(p_client_id, s.id, 'sent', null, null, v_email);
  perform private.audit(c.agency_id, p_client_id, 'signing.link_renewed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return s.id;
end;
$function$
;

create or replace function public.signing_identity_set(p_client_id bigint, p_request_id bigint, p_checks jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.signing_requests;
  e jsonb;
  v_signer bigint;
  v_salt bytea;
  v_hash bytea;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  perform private.signing_mutex(p_request_id); -- R1: the request's one lock, before any row lock
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id for update;
  if r.id is null or r.sent_by is distinct from (select auth.uid()) or r.status not in ('sent', 'viewed', 'partly_signed') then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  if r.purpose is not null then
    raise exception 'a funding document keeps its own check' using errcode = '22023';
  end if;
  if jsonb_typeof(p_checks) is distinct from 'array' or jsonb_array_length(p_checks) not between 1 and 10
     or (select count(distinct x ->> 'position') from jsonb_array_elements(p_checks) x) <> jsonb_array_length(p_checks) then
    raise exception 'one entry for each signer' using errcode = '22023';
  end if;
  for e in select x from jsonb_array_elements(p_checks) x loop
    if jsonb_typeof(e) <> 'object' or exists (select 1 from jsonb_object_keys(e) k where k not in ('position', 'check', 'salt', 'hash'))
       or jsonb_typeof(e -> 'position') is distinct from 'number' or e ->> 'check' not in ('none', 'access_code', 'email_code')
       or ((e ->> 'check') = 'access_code') <> (coalesce(e ->> 'salt', '') ~ '^[0-9a-f]{32}$' and coalesce(e ->> 'hash', '') ~ '^[0-9a-f]{64}$')
       or ((e ->> 'check') <> 'access_code' and (e ? 'salt' or e ? 'hash')) then
      raise exception 'not a signer''s check' using errcode = '22023';
    end if;
    select s.id into v_signer from public.signing_signers s
    where s.request_id = r.id and s.position = (e ->> 'position')::numeric and s.status in ('waiting', 'sent', 'viewed', 'consented');
    if v_signer is null then
      raise exception 'no such signer still to sign' using errcode = '22023';
    end if;
    if e ->> 'check' = 'none' then
      delete from private.signing_identities x where x.signer_id = v_signer;
      continue;
    end if;
    v_salt := case when e ->> 'check' = 'access_code' then decode(e ->> 'salt', 'hex') end;
    v_hash := case when e ->> 'check' = 'access_code' then decode(e ->> 'hash', 'hex') end;
    insert into private.signing_identities (signer_id, client_id, check_kind, access_salt, access_hash)
    values (v_signer, p_client_id, e ->> 'check', v_salt, v_hash)
    on conflict (signer_id) do update set check_kind = excluded.check_kind, access_salt = excluded.access_salt, access_hash = excluded.access_hash,
      link_hash = null, tries = 0, locked_at = null, code_salt = null, code_hash = null, code_expires_at = null, code_sent_at = null, codes_sent = 0,
      code_message_id = null, session_hash = null, session_expires_at = null;
  end loop;
  perform private.audit(c.agency_id, p_client_id, 'signing.identity_set', 'signing_request', r.id::text, null,
                        jsonb_build_object('checks', (select jsonb_agg(jsonb_build_object('position', x -> 'position', 'check', x -> 'check')) from jsonb_array_elements(p_checks) x)),
                        (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return (select count(*) from private.signing_identities i join public.signing_signers s on s.id = i.signer_id where s.request_id = r.id);
end;
$function$
;

create or replace function public.signing_copies_add(p_client_id bigint, p_request_id bigint, p_copies jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.signing_requests;
  v_first bigint;
  v_n int;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  perform private.signing_mutex(p_request_id); -- R1: the request's one lock, before any row lock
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
$function$
;

create or replace function public.signing_copy_retry(p_client_id bigint, p_request_id bigint)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  perform private.signing_mutex(r.id); -- R1: the request's one lock, before any row lock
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
$function$
;

create or replace function public.signing_copy_message_begin(p_client_id bigint, p_copy_id bigint, p_token_hash bytea, p_subject text, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.signing_copies;
  v_first bigint;
  v_gate jsonb;
  v_message bigint;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  -- R1: the request's one lock, before any row lock (its id read without one)
  perform private.signing_mutex((select x.request_id from public.signing_copies x where x.id = p_copy_id and x.client_id = p_client_id));
  select x.* into c from public.signing_copies x join public.signing_requests q on q.id = x.request_id join public.clients k on k.id = x.client_id
  where x.id = p_copy_id and x.client_id = p_client_id and q.status = 'signed' and k.deleted_at is null and x.sent_at is null and x.message_id is null
  for update of x;
  if c.id is null then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  select s.id into v_first from public.signing_signers s where s.request_id = c.request_id order by s.position limit 1;
  if exists (select 1 from public.demo_prospects d where d.client_id = p_client_id) then
    v_gate := '{"decision": "block", "reason": "DEMO_CLIENT"}';
  elsif exists (select 1 from public.messaging_settings m where m.client_id = p_client_id and coalesce((m.holds ->> 'all')::boolean, false)) then
    v_gate := '{"decision": "block", "reason": "COUNSEL_HOLD"}';
  elsif exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(c.email)) then
    v_gate := '{"decision": "block", "reason": "EMAIL_BOUNCED"}';
  elsif private.closed_until(p_client_id, now()) is not null then
    v_gate := '{"decision": "hold", "reason": "CLOSED_DAY"}';
  else
    v_gate := '{"decision": "send"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    perform private.signing_event(p_client_id, v_first, 'copy_not_sent', null, null, c.email,
                                  jsonb_build_object('copy', c.position, 'code', v_gate ->> 'reason', 'decision', v_gate ->> 'decision'));
    return jsonb_build_object('go', false, 'decision', v_gate ->> 'decision', 'reason', v_gate ->> 'reason');
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, null, 'email', 'out', 'transactional', 'signing_copy', 'sending',
          (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id), p_subject, p_body)
  returning id into v_message;
  update public.signing_copies x set token_hash = p_token_hash, expires_at = now() + interval '90 days', message_id = v_message where x.id = c.id;
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', c.email);
end;
$function$
;

create or replace function public.signing_copy_message_finish(p_client_id bigint, p_copy_id bigint, p_provider_id text, p_error_code text, p_permanent boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.signing_copies;
  v_first bigint;
begin
  -- R1: the request's one lock, before any row lock (its id read without one)
  perform private.signing_mutex((select x.request_id from public.signing_copies x where x.id = p_copy_id and x.client_id = p_client_id));
  select x.* into c from public.signing_copies x join public.messages m on m.id = x.message_id and m.client_id = x.client_id
  where x.id = p_copy_id and x.client_id = p_client_id and m.status = 'sending'
  for update of x;
  if c.id is null then
    raise exception 'not a copy email being sent' using errcode = '22023';
  end if;
  select s.id into v_first from public.signing_signers s where s.request_id = c.request_id order by s.position limit 1;
  if p_error_code = 'OUTCOME_UNKNOWN' then
    update public.messages x set status = 'unknown', error_code = 'OUTCOME_UNKNOWN' where x.id = c.message_id;
    perform private.signing_event(p_client_id, v_first, 'copy_not_sent', null, null, c.email,
                                  jsonb_build_object('copy', c.position, 'code', 'OUTCOME_UNKNOWN', 'decision', 'unknown'));
    return;
  end if;
  if p_error_code is not null then
    update public.messages x set status = 'failed', error_code = left(p_error_code, 64) where x.id = c.message_id;
    update public.signing_copies x set token_hash = null, expires_at = null where x.id = c.id;
    perform private.signing_event(p_client_id, v_first, 'copy_not_sent', null, null, c.email,
                                  jsonb_build_object('copy', c.position, 'code', left(p_error_code, 64), 'decision', case when p_permanent then 'block' else 'hold' end));
    return;
  end if;
  update public.messages x set status = 'sent', provider_id = p_provider_id, sent_at = now() where x.id = c.message_id;
  update public.signing_copies x set sent_at = now() where x.id = c.id;
  perform private.signing_event(p_client_id, v_first, 'copy_sent', null, null, c.email, jsonb_build_object('copy', c.position));
end;
$function$
;

create or replace function public.signing_event_note(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_kind text, p_ip text, p_user_agent text, p_dest text, p_actor uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers;
  v_detail jsonb := case when p_kind = 'opened' and p_dest in ('iframe', 'document') then jsonb_build_object('dest', p_dest) else '{}'::jsonb end;
begin
  if p_kind is null or p_kind not in ('opened', 'downloaded', 'tamper_detected') then
    raise exception 'not a link note' using errcode = '22023';
  end if;
  perform private.signing_mutex_signer(p_client_id, p_signer_id); -- R1: the request's one lock, before any row lock
  select * into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id for update;
  if s.id is null then
    return false;
  end if;
  if p_actor is null then
    perform private.signing_held(s, p_token_hash);
  end if;
  if p_kind <> 'tamper_detected'
     and exists (select 1 from public.signing_events e
                 where e.signer_id = s.id and e.kind = p_kind and e.at > now() - interval '1 hour' and e.detail ->> 'dest' is not distinct from v_detail ->> 'dest') then
    return false;
  end if;
  perform private.signing_event(p_client_id, s.id, p_kind, p_ip, p_user_agent, s.email, v_detail);
  if p_kind = 'tamper_detected' then
    perform private.audit(c.agency_id, p_client_id, 'signing.tamper_detected', 'signing_request', s.request_id::text, null,
                          jsonb_build_object('signer_id', s.id), p_actor)
    from public.clients c where c.id = p_client_id;
  end if;
  return true;
end;
$function$
;

create or replace function public.signing_replace_signer(p_client_id bigint, p_signer_id bigint, p_name text, p_email text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers;
  r public.signing_requests;
  v_current boolean;
  v_by text;
  v_detail jsonb;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  perform private.signing_mutex_signer(p_client_id, p_signer_id); -- R1: the request's one lock, before any row lock
  select * into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id for update;
  if s.id is null then
    raise exception 'signer not found' using errcode = '42501';
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id;
  if r.sent_by is distinct from (select auth.uid()) and not private.is_client_admin(p_client_id) then
    raise exception 'Only owners, admins or the sender can replace a signer.' using errcode = 'CR007';
  end if;
  if r.status not in ('sent', 'viewed', 'partly_signed') or s.status not in ('waiting', 'sent', 'viewed', 'consented')
     or (s.status <> 'waiting' and s.expires_at <= now())
     or exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  select coalesce(left(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 200), u.email) into v_by from auth.users u where u.id = (select auth.uid());
  v_current := s.status <> 'waiting';
  v_detail := private.signing_hand_check(s, p_name, p_email, p_reason)
              || jsonb_build_object('by', 'sender', 'by_name', coalesce(v_by, 'A team member'), 'by_user', (select auth.uid()));
  update public.signing_signers x
  set name = btrim(p_name), email = btrim(p_email), contact_id = null, user_id = null,
      status = case when v_current then 'sent' else 'waiting' end,
      token_hash = case when v_current then sha256(extensions.gen_random_bytes(32)) end,
      in_person_token_hash = null, in_person_expires_at = null, in_person_host = null
  where x.id = s.id;
  perform private.signing_event(p_client_id, s.id, 'handed_off', null, null, s.email, v_detail);
  if v_current then
    perform private.signing_event(p_client_id, s.id, 'sent', null, null, btrim(p_email));
  end if;
  perform private.audit(c.agency_id, p_client_id, 'signing.signer_replaced', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'by', 'sender'), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('current', v_current) || case when v_current then jsonb_build_object('expires_at', s.expires_at) else '{}'::jsonb end;
end;
$function$
;

create or replace function public.signing_code_message_finish(p_client_id bigint, p_signer_id bigint, p_message_id bigint, p_provider_id text, p_error_code text, p_permanent boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers;
  m public.messages;
begin
  perform private.signing_mutex_signer(p_client_id, p_signer_id); -- R1: the request's one lock, before any row lock
  select x.* into m from public.messages x join private.signing_identities i on i.code_message_id = x.id
  where x.id = p_message_id and x.client_id = p_client_id and x.status = 'sending' and i.signer_id = p_signer_id
  for update of x;
  select x.* into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id;
  if m.id is null or s.id is null then
    raise exception 'not a code email being sent' using errcode = '22023';
  end if;
  if p_error_code = 'OUTCOME_UNKNOWN' then
    update public.messages x set status = 'unknown', error_code = 'OUTCOME_UNKNOWN' where x.id = m.id;
    perform private.signing_event(p_client_id, s.id, 'code_not_sent', null, null, s.email, '{"code": "OUTCOME_UNKNOWN", "decision": "unknown"}');
  elsif p_error_code is not null then
    update public.messages x set status = 'failed', error_code = left(p_error_code, 64) where x.id = m.id;
    update private.signing_identities x set code_salt = null, code_hash = null, code_expires_at = null where x.signer_id = s.id;
    perform private.signing_event(p_client_id, s.id, 'code_not_sent', null, null, s.email,
                                  jsonb_build_object('code', left(p_error_code, 64), 'decision', case when p_permanent then 'block' else 'hold' end));
  else
    update public.messages x set status = 'sent', provider_id = p_provider_id, sent_at = now() where x.id = m.id;
    perform private.signing_event(p_client_id, s.id, 'code_sent', null, null, s.email);
  end if;
end;
$function$
;

create or replace function public.signing_message_finish(p_client_id bigint, p_message_id bigint, p_provider_id text, p_error_code text, p_permanent boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.messages;
  s public.signing_signers;
  r public.signing_requests;
  v_first boolean;
begin
  -- R1: the request's one lock, before any row lock (its id read without one)
  perform private.signing_mutex((select x.request_id from private.signing_messages g join public.signing_signers x on x.id = g.signer_id
                                 where g.message_id = p_message_id and x.client_id = p_client_id));
  select x.* into m from public.messages x where x.id = p_message_id and x.client_id = p_client_id and x.status = 'sending' for update;
  select x.* into s from public.signing_signers x join private.signing_messages g on g.signer_id = x.id where g.message_id = m.id;
  if m.id is null or s.id is null then
    raise exception 'not a signing email being sent' using errcode = '22023';
  end if;
  if p_error_code = 'OUTCOME_UNKNOWN' then
    perform private.signing_unknown(m.id, 'OUTCOME_UNKNOWN');
    return;
  end if;
  if p_error_code is not null then
    update public.messages x set status = 'failed', error_code = left(p_error_code, 64) where x.id = m.id;
    perform private.signing_event(p_client_id, s.id, 'email_blocked', null, null, s.email,
                                  jsonb_build_object('code', left(p_error_code, 64), 'decision', case when p_permanent then 'block' else 'hold' end));
    return;
  end if;
  update public.messages x set status = 'sent', provider_id = p_provider_id, sent_at = now() where x.id = m.id;
  v_first := not exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent');
  perform private.signing_event(p_client_id, s.id, 'email_sent', null, null, s.email, jsonb_build_object('kind', m.kind));
  if m.kind = 'signing_reminder' then
    perform private.signing_event(p_client_id, s.id, 'reminded', null, null, s.email);
  end if;
  if v_first then
    select * into r from public.signing_requests x where x.id = s.request_id;
    perform private.signing_emit(r, 'document.sent');
  end if;
end;
$function$
;

create or replace function public.signing_message_begin(p_client_id bigint, p_signer_id bigint, p_kind text, p_subject text, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers;
  r public.signing_requests;
  v_gate jsonb;
  v_message bigint;
begin
  if p_kind is null or p_kind not in ('signing_request', 'signing_reminder', 'signing_done', 'signing_turn', 'signing_cancelled') then
    raise exception 'not a signing email' using errcode = '22023';
  end if;
  perform private.signing_mutex_signer(p_client_id, p_signer_id); -- R1: the request's one lock, before any row lock
  if p_kind = 'signing_done' then
    select x.* into s from public.signing_signers x join public.signing_requests q on q.id = x.request_id join public.clients c on c.id = x.client_id
    where x.id = p_signer_id and x.client_id = p_client_id and x.status = 'signed' and q.status = 'signed' and c.deleted_at is null;
    if s.id is null then
      raise exception 'This document can no longer be signed.' using errcode = 'SG005';
    end if;
  elsif p_kind = 'signing_cancelled' then
    select x.* into s from public.signing_signers x join public.signing_requests q on q.id = x.request_id join public.clients c on c.id = x.client_id
    where x.id = p_signer_id and x.client_id = p_client_id and q.status in ('declined', 'voided', 'paper_requested') and c.deleted_at is null
      and exists (select 1 from public.signing_events e where e.signer_id = x.id and e.kind in ('sent', 'link_sent'));
    if s.id is null then
      raise exception 'This document can no longer be signed.' using errcode = 'SG005';
    end if;
  else
    s := private.signing_open(p_client_id, p_signer_id);
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id;
  if s.contact_id is not null and s.email is not null then
    perform pg_advisory_xact_lock(hashtextextended('send:' || s.contact_id, 0));
    -- R6f-3 fix round (EN503): a signing email is a system email (a sales step), which the send gate lets reach a prospect (C249)
    v_gate := private.send_gate(p_client_id, s.contact_id, 'email', 'transactional', null, p_kind, 'document', false, now(), '{"system": true}');
  elsif s.email is null or (s.user_id is null and r.contact_id is null) then
    v_gate := '{"decision": "block", "reason": "NO_EMAIL"}';
  -- SEC-1: a signer who is no contact (a team member, or a person a signer handed it to) gets the send gate's checks that need no contact,
  -- in its order: the demo block (1), the counsel holds (1), an address that bounced for good (4b) and a closed day (6; quiet hours are
  -- the gate's for texts only)
  elsif exists (select 1 from public.demo_prospects d where d.client_id = p_client_id) then
    v_gate := '{"decision": "block", "reason": "DEMO_CLIENT"}';
  elsif exists (select 1 from public.messaging_settings m where m.client_id = p_client_id and coalesce((m.holds ->> 'all')::boolean, false)) then
    v_gate := '{"decision": "block", "reason": "COUNSEL_HOLD"}';
  elsif exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(s.email)) then
    v_gate := '{"decision": "block", "reason": "EMAIL_BOUNCED"}';
  elsif private.closed_until(p_client_id, now()) is not null then
    v_gate := '{"decision": "hold", "reason": "CLOSED_DAY"}';
  else
    v_gate := '{"decision": "send"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    perform private.signing_event(p_client_id, s.id, 'email_blocked', null, null, s.email,
                                  jsonb_build_object('code', v_gate ->> 'reason', 'decision', v_gate ->> 'decision'));
    return jsonb_build_object('go', false, 'decision', v_gate ->> 'decision', 'reason', v_gate ->> 'reason');
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, s.contact_id, 'email', 'out', 'transactional', p_kind, 'sending',
          (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id), p_subject, p_body)
  returning id into v_message;
  insert into private.signing_messages (message_id, signer_id) values (v_message, s.id);
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', s.email);
end;
$function$
;

create or replace function public.signing_in_person_cancel(p_client_id bigint, p_signer_id bigint, p_actor uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.signing_mutex_signer(p_client_id, p_signer_id); -- R1: the request's one lock, before any row lock
  update public.signing_signers x set in_person_token_hash = null, in_person_expires_at = null, in_person_host = null
  where x.id = p_signer_id and x.client_id = p_client_id and x.in_person_host = p_actor;
$function$
;

create or replace function public.signing_issue_copy_token(p_client_id bigint, p_signer_id bigint, p_token_hash bytea)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  perform private.signing_mutex_signer(p_client_id, p_signer_id); -- R1: the request's one lock, before any row lock
  update public.signing_signers x set token_hash = p_token_hash
  from public.signing_requests r, public.clients c
  where x.id = p_signer_id and x.client_id = p_client_id and r.id = x.request_id and c.id = x.client_id
    and x.status = 'signed' and r.status = 'signed' and x.expires_at > now() and c.deleted_at is null;
  if not found then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
end;
$function$
;

create or replace function public.link_application_text(p_client_id bigint, p_token_hash bytea, p_request_id bigint, p_lines text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links;
  v_deal public.opportunities;
  v_request public.signing_requests;
begin
  perform private.signing_mutex(p_request_id); -- R1: the request's one lock, before any row lock (the link, the deal, the request)
  v_link := private.document_link_take(p_client_id, p_token_hash);
  v_deal := private.link_application_check(p_client_id, v_link);
  -- the link's own unsigned application request: its deal, its contact, and that contact its one signer (link_application_sign's request)
  select r.* into v_request from public.signing_requests r
  where r.client_id = p_client_id and r.id = p_request_id and r.opportunity_id = v_deal.id and r.contact_id = v_link.contact_id
    and r.purpose = 'funding_application' and r.status in ('sent', 'viewed')
    and exists (select 1 from public.signing_signers x where x.request_id = r.id and x.position = 1 and x.contact_id = v_link.contact_id)
    and not exists (select 1 from public.signing_signers y where y.request_id = r.id and y.position > 1)
  for update;
  if not found then
    raise exception 'not this link''s application to sign' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_lines), 0) not between 1 and 1000
     or exists (select 1 from unnest(p_lines) l where l is null or char_length(l) not between 1 and 20000 or l ~ '[[:cntrl:]]')
     or (select sum(char_length(l)) from unnest(p_lines) l) > 200000 then
    raise exception 'not a text' using errcode = '22023';
  end if;
  if private.sensitive_kind(array_to_string(p_lines, E'\n')) is not null then -- §13.4: only the last 4 the document prints
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  insert into private.funding_application_texts (client_id, request_id, original_sha256, lines)
  values (p_client_id, v_request.id, v_request.original_sha256, p_lines)
  on conflict (client_id, request_id) do update set lines = excluded.lines, kept_at = now();
end;
$function$
;

create or replace function public.link_application_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count integer, p_answers_sha256 bytea DEFAULT NULL::bytea, p_session_hash bytea DEFAULT NULL::bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links;
  v_deal public.opportunities;
  s public.signing_signers;
  v_passed timestamptz; -- fix 1 (item 1)
begin
  -- R1: the request this press may reuse gets its one lock before any row lock (the link, the deal, the signer), found without locks.
  -- shortcut: a request made by another press between this read and the deal's lock is locked late (its event's chain lock); rare, Postgres
  -- then refuses one of the two (40P01) as before.
  perform private.signing_mutex((select r.id from private.document_link_by_token(p_client_id, p_token_hash) l
                                 join public.signing_requests r on r.client_id = p_client_id and r.opportunity_id = l.opportunity_id
                                 join public.signing_signers x on x.request_id = r.id and x.position = 1 and x.contact_id = l.contact_id
                                 where r.purpose = 'funding_application' and r.original_sha256 = p_sha256 and r.status in ('sent', 'viewed')
                                 order by r.id desc limit 1));
  v_link := private.document_link_take(p_client_id, p_token_hash);
  v_deal := private.link_application_check(p_client_id, v_link);
  if octet_length(p_sha256) is distinct from 32 then
    raise exception 'not a document' using errcode = '22023';
  end if;
  if p_answers_sha256 is not null and octet_length(p_answers_sha256) <> 32 then
    raise exception 'not a digest' using errcode = '22023';
  end if;
  v_passed := private.link_identity_passed(v_link, p_token_hash, p_session_hash); -- fix 1 (item 1)
  select x.* into s from public.signing_signers x join public.signing_requests r on r.id = x.request_id
  where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.purpose = 'funding_application' and r.original_sha256 = p_sha256
    and r.status in ('sent', 'viewed') and x.position = 1 and x.status in ('sent', 'viewed', 'consented') and x.expires_at > now()
    and x.contact_id = v_link.contact_id
    and not exists (select 1 from public.signing_signers y where y.request_id = r.id and y.position > 1)
  order by r.id desc
  limit 1
  for update of x;
  if found then
    perform private.link_identity_record(p_client_id, s, v_passed, true); -- fix 1 (item 1)
    return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', true);
  end if;
  if p_document_id is null then
    return jsonb_build_object('request_id', null);
  end if;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where d.id = p_document_id and d.client_id = p_client_id and d.class = 'contract' and d.mime = 'application/pdf' and d.status = 'pending'
    and d.source = 'signing' and d.opportunity_id = v_deal.id and d.contact_id = v_link.contact_id
    and not exists (select 1 from public.signing_requests q where q.client_id = p_client_id and p_document_id in (q.original_document_id, q.signed_document_id));
  if not found then
    raise exception 'not a document begun for this link' using errcode = '22023';
  end if;
  s := private.funding_application_request(p_client_id, v_deal, v_link.contact_id, p_document_id, p_sha256, p_answers_sha256, p_page_count,
                                           now() + interval '1 day 1 minute', null, true);
  perform private.link_identity_record(p_client_id, s, v_passed, false); -- fix 1 (item 1)
  return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', false);
end;
$function$
;

create or replace function public.link_fee_agreement_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count integer, p_session_hash bytea DEFAULT NULL::bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links;
  v_deal public.opportunities;
  s public.signing_signers;
  v_passed timestamptz; -- fix 1 (item 1)
begin
  -- R1: the request this press may reuse gets its one lock before any row lock (the link, the deal, the signer), found without locks.
  -- shortcut: a request made by another press between this read and the deal's lock is locked late (its event's chain lock); rare, Postgres
  -- then refuses one of the two (40P01) as before.
  perform private.signing_mutex((select r.id from private.document_link_by_token(p_client_id, p_token_hash) l
                                 join public.signing_requests r on r.client_id = p_client_id and r.opportunity_id = l.opportunity_id
                                 join public.signing_signers x on x.request_id = r.id and x.position = 1 and x.contact_id = l.contact_id
                                 where r.purpose = 'fee_agreement' and r.original_sha256 = p_sha256 and r.status in ('sent', 'viewed')
                                 order by r.id desc limit 1));
  v_link := private.document_link_take(p_client_id, p_token_hash);
  v_deal := private.link_fee_agreement_check(p_client_id, v_link);
  if octet_length(p_sha256) is distinct from 32 then
    raise exception 'not a document' using errcode = '22023';
  end if;
  v_passed := private.link_identity_passed(v_link, p_token_hash, p_session_hash); -- fix 1 (item 1)
  -- EN901 (M1): signed on this deal and no grant written since (its write failed after the signature): the route writes the grant only, so a
  -- retry never makes a second signed copy. A grant written since and then revoked asks for a new signature.
  if exists (select 1 from public.signing_requests r
             where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.contact_id = v_link.contact_id and r.purpose = 'fee_agreement'
               and r.status = 'signed'
               and not exists (select 1 from public.authorizations a
                               where a.client_id = p_client_id and a.contact_id = v_link.contact_id and a.kind = 'fee_terms'
                                 and a.scope ? 'agreement_version' and a.captured_at >= r.signed_at)) then
    return jsonb_build_object('signed', true);
  end if;
  select x.* into s from public.signing_signers x join public.signing_requests r on r.id = x.request_id
  where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.purpose = 'fee_agreement' and r.original_sha256 = p_sha256
    and r.status in ('sent', 'viewed') and x.position = 1 and x.status in ('sent', 'viewed', 'consented') and x.contact_id = v_link.contact_id
  order by r.id desc
  limit 1
  for update of x;
  if found then
    perform private.link_identity_record(p_client_id, s, v_passed, true); -- fix 1 (item 1)
    return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', true);
  end if;
  if p_document_id is null then
    return jsonb_build_object('request_id', null);
  end if;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where d.id = p_document_id and d.client_id = p_client_id and d.class = 'contract' and d.mime = 'application/pdf' and d.status = 'pending'
    and d.source = 'signing' and d.opportunity_id = v_deal.id and d.contact_id = v_link.contact_id
    and not exists (select 1 from public.signing_requests q where q.client_id = p_client_id and p_document_id in (q.original_document_id, q.signed_document_id));
  if not found then
    raise exception 'not a document begun for this link' using errcode = '22023';
  end if;
  s := private.fee_agreement_request(p_client_id, v_deal, v_link.contact_id, p_document_id, p_sha256, p_page_count);
  perform private.link_identity_record(p_client_id, s, v_passed, false); -- fix 1 (item 1)
  return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', false);
end;
$function$
;

create or replace function public.funding_application_send(p_client_id bigint, p_opportunity_id bigint, p_document_id bigint, p_sha256 bytea, p_page_count integer, p_expires_at timestamp with time zone, p_answers_sha256 bytea DEFAULT NULL::bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o public.opportunities;
  v_request bigint;
  v_old bigint;
  v_voided bigint[] := '{}';
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- R1: each open application this send may void gets its one lock (in id order) before the deal's row lock; found without locks
  perform private.signing_mutex(q.id) from (select r.id from public.signing_requests r
                                            where r.client_id = p_client_id and r.opportunity_id = p_opportunity_id and r.purpose = 'funding_application'
                                              and r.sent_by is not null and r.status in ('sent', 'viewed', 'partly_signed')
                                            order by r.id) q;
  select * into o from public.opportunities x where x.id = p_opportunity_id and x.client_id = p_client_id and x.status = 'open' for update;
  if not found or not exists (select 1 from public.clients c where c.id = p_client_id and c.pack_key = 'funding') then
    raise exception 'not an open funding file of this client' using errcode = '22023';
  end if;
  if octet_length(p_sha256) is distinct from 32 then
    raise exception 'not a document' using errcode = '22023';
  end if;
  select r.id into v_request from public.signing_requests r join public.signing_signers x on x.request_id = r.id
  where r.client_id = p_client_id and r.opportunity_id = o.id and r.purpose = 'funding_application' and r.original_sha256 = p_sha256
    and r.sent_by is not null and r.status in ('sent', 'viewed') and x.position = 1 and x.status in ('sent', 'viewed', 'consented')
    and x.expires_at > now() and x.contact_id = o.contact_id
    and not exists (select 1 from public.signing_signers y where y.request_id = r.id and y.position > 1)
  order by r.id desc
  limit 1;
  if v_request is not null then
    return jsonb_build_object('request_id', v_request, 'reused', true);
  end if;
  if p_document_id is null then
    return jsonb_build_object('request_id', null);
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.id = p_document_id and d.client_id = p_client_id and d.class = 'contract' and d.status = 'stored' and d.mime = 'application/pdf'
                   and d.source = 'staff' and d.uploaded_by = (select auth.uid()) and d.created_at > now() - interval '24 hours'
                   and not exists (select 1 from public.signing_requests q
                                   where q.client_id = p_client_id and (q.original_document_id = d.id or q.signed_document_id = d.id))) then
    raise exception 'not a contract this caller may send' using errcode = 'SG002';
  end if;
  v_request := (private.funding_application_request(p_client_id, o, o.contact_id, p_document_id, p_sha256, p_answers_sha256, p_page_count, p_expires_at,
                                                     (select auth.uid()), false)).request_id;
  for v_old in
    select r.id from public.signing_requests r
    where r.client_id = p_client_id and r.opportunity_id = o.id and r.purpose = 'funding_application' and r.sent_by is not null and r.id <> v_request
      and r.status in ('sent', 'viewed', 'partly_signed')
    order by r.id
  loop
    perform public.signing_void(p_client_id, v_old, 'A newer application was sent to sign.');
    v_voided := v_voided || v_old;
  end loop;
  return jsonb_build_object('request_id', v_request, 'reused', false, 'voided', to_jsonb(v_voided));
end;
$function$
;

create or replace function public.partner_document_send(p_client_id bigint, p_partner_id bigint, p_kind text, p_expires_at timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_partner public.partners;
  v_user public.partner_users;
  v_template bigint;
  v_last bigint;
  v_contact bigint;
  v_request bigint;
  v_open public.signing_requests;
begin
  perform private.require_client_admin(p_client_id);
  if p_kind is null or p_kind not in ('agreement', 'w9') then
    raise exception 'the agreement or the W-9' using errcode = '22023';
  end if;
  -- R1: the open request this send may void gets its one lock before the partner's row lock; found without locks
  perform private.signing_mutex(case p_kind when 'agreement' then x.agreement_request_id else x.w9_request_id end)
  from public.partners x where x.client_id = p_client_id and x.id = p_partner_id;
  select * into v_partner from public.partners x where x.client_id = p_client_id and x.id = p_partner_id for update;
  if not found then
    raise exception 'partner not found' using errcode = 'P0002';
  end if;
  if v_partner.status <> 'active' then
    raise exception 'This partner is paused.' using errcode = 'PD002';
  end if;
  if p_kind = 'w9' and not v_partner.earns_commission then
    raise exception 'This partner earns no commission, so no W-9 is asked for.' using errcode = 'PD009';
  end if;
  -- EN212: a partner who earns no commission signs the agreement without the pay clause
  select case when p_kind = 'w9' then p.w9_template_id when v_partner.earns_commission then p.agreement_template_id
              else p.unpaid_agreement_template_id end into v_template
  from public.partner_programs p where p.client_id = p_client_id;
  if v_template is null then
    raise exception 'Choose the partner documents first.' using errcode = 'PD003';
  end if;
  -- review I2: the signer is the contact of the current sign-in email; a stale one (the email changed) is replaced, never changed
  select u.* into v_user from public.partner_users u where u.client_id = p_client_id and u.partner_id = p_partner_id order by u.id limit 1;
  if not found then
    raise exception 'Nobody signs in for this partner.' using errcode = 'P0002';
  end if;
  v_contact := v_partner.contact_id;
  if v_contact is null or not exists (select 1 from public.contacts k where k.id = v_contact and k.email_key = v_user.email) then
    v_contact := null;
    select k.id into v_contact from public.contacts k where k.client_id = p_client_id and k.email_key = v_user.email order by k.id limit 1;
    if v_contact is null then
      -- fix round 1 (I2): marks this insert only, so the contact.created trigger skips the partner's own contact
      perform set_config('trifecta.partner_contact', 'on', true);
      insert into public.contacts (client_id, first_name, last_name, email, source, tags)
      values (p_client_id, split_part(btrim(v_user.name), ' ', 1),
              nullif(btrim(substr(btrim(v_user.name), char_length(split_part(btrim(v_user.name), ' ', 1)) + 1)), ''), v_user.email, 'Partner',
              array['partner'])
      returning id into v_contact;
      perform set_config('trifecta.partner_contact', '', true);
    end if;
  end if;
  -- one open request per document and signer; C49: one still open to a former person is voided, so only the new person's can be signed
  v_last := case p_kind when 'agreement' then v_partner.agreement_request_id else v_partner.w9_request_id end;
  select q.* into v_open from public.signing_requests q where q.id = v_last and q.status in ('sent', 'viewed', 'partly_signed')
  for update; -- m3: a request signed meanwhile is not seen as open
  if v_open.contact_id = v_contact then
    raise exception 'This document is still waiting to be signed.' using errcode = 'PD004';
  elsif v_open.id is not null then
    perform public.signing_void(p_client_id, v_open.id, 'Sent again to the partner''s new person.');
  end if;

  v_request := public.signing_create_from_template(p_client_id, v_template, v_contact, null, p_expires_at, null, true);
  update public.partners x
  set contact_id = v_contact,
      agreement_request_id = case when p_kind = 'agreement' then v_request else x.agreement_request_id end,
      w9_request_id = case when p_kind = 'w9' then v_request else x.w9_request_id end
  where x.id = p_partner_id;
  perform private.audit(c.agency_id, c.id, 'partner.document_sent', 'partner', p_partner_id::text, null,
                        jsonb_build_object('kind', p_kind, 'request_id', v_request), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_request;
end;
$function$
;

create or replace function private.signing_expire(p_limit integer DEFAULT 500)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers;
  v_id bigint;
  v_request bigint;
  r public.signing_requests;
  v_n int := 0;
begin
  for v_id, v_request in
    select y.id, y.request_id from public.signing_signers y join public.clients c on c.id = y.client_id
    where c.deleted_at is null and y.status in ('sent', 'viewed', 'consented') and y.expires_at <= now()
    order by y.id limit greatest(coalesce(p_limit, 0), 0)
  loop
    -- R1: the request's one lock first, never waited for (a request busy now expires on the next run), then the signer, skipped when locked
    continue when not pg_try_advisory_xact_lock(hashtextextended('signing_events_chain:' || v_request, 0));
    update public.signing_signers x set status = 'expired'
    where x.id = (select y.id from public.signing_signers y where y.id = v_id and y.status in ('sent', 'viewed', 'consented') and y.expires_at <= now()
                  for update skip locked)
    returning x.* into s;
    continue when not found;
    update public.signing_requests y set status = 'expired' where y.id = s.request_id returning * into r;
    perform private.signing_event(s.client_id, s.id, 'expired', null, null, s.email);
    perform private.signing_timeline(r, 'expired', null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$function$
;

create or replace function private.signing_stuck(p_limit integer DEFAULT 500)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_id bigint;
  v_request bigint;
  v_n int := 0;
begin
  for v_id, v_request in
    select m.id, x.request_id from public.messages m
    join private.signing_messages g on g.message_id = m.id
    join public.signing_signers x on x.id = g.signer_id
    join public.clients c on c.id = m.client_id
    where m.status = 'sending' and m.created_at < now() - interval '15 minutes' and c.deleted_at is null
    order by m.id limit greatest(coalesce(p_limit, 0), 0)
  loop
    -- R1: the request's one lock first, never waited for (a request busy now is seen on the next run), then the message, skipped when locked
    continue when not pg_try_advisory_xact_lock(hashtextextended('signing_events_chain:' || v_request, 0));
    perform 1 from public.messages m where m.id = v_id and m.status = 'sending' for update skip locked;
    continue when not found;
    perform private.signing_unknown(v_id, 'INTERRUPTED');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$function$
;
