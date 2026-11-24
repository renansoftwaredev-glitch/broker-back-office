-- ES-2a fix round 2 (ruling EN996). Bodies are the live ones (pg_get_functiondef after 20261122220000) with the edits each item names;
-- CREATE OR REPLACE keeps the grants (private.link_identity_record is dropped and made again with the link's id: private, no grants).
--
-- N1 (security re-review): a portal link has several live tokens at once, and a switch between them reset the lockout, the 5-code cap and the
-- one-a-minute wait. Now a switch resets only what belongs to a token: the live code and this browser's pass. Tries, the lock, codes_sent and
-- code_sent_at are the link's; the lock (with the tries and the codes count) clears only once staff or the system issued the link a token
-- after it locked (a new link: the code step starts again). Every token is staff's or the system's (document_link_tokens.reason); the
-- system's continue and new-link emails go to the contact's address on file, under their daily limit.
-- N2: the identity row keeps the address the code went to; the pass keeps it, and the certificate prints it (the event's email).
-- I1 (re-review): the code the signer asked for goes with p_send_anyway (it skips only CLOSED_DAY; suppression, consent and the demo block stay).
-- On a typed demo client (public.demo_prospects, the send gate's own DEMO_CLIENT test) no email goes out: the code is made live and the
-- page shows it (code_demo); a pass of it says demo, and the certificate says a demo code was shown on screen.
-- N4: signing_event_note's once-an-hour check also runs before the request lock (a repeat GET never queues on it); it runs again under it.
-- client_restore: no per-request locks (a client with thousands open ran out of lock slots); the reminder clocks move with skip locked. The
-- trade: a signer row a step holds at that moment keeps its old clock, so at worst it gets one reminder early.
-- Portal late lock: link_application_sign, link_fee_agreement_sign and link_application_text take the link's own advisory lock first, so two
-- presses on one link queue before either reads the request it may reuse; the request's lock then always comes before its rows.

-- ---------------------------------------------------------------- N1, N2, I1: the portal's check

alter table private.link_identities
  add column code_email text, -- N2: the address the live (or last) code went to
  add column code_demo boolean not null default false, -- I1: the live code was shown on screen (a typed demo client), not emailed
  add column passed_email text, -- N2: the address of the code this browser passed with
  add column passed_demo boolean not null default false; -- I1: that code was a demo one
comment on column private.link_identities.link_hash is
  'The token the live code and this browser''s pass belong to (N1: tries, the lock and the codes count are the link''s).';

alter table private.signing_identities
  add column code_demo boolean not null default false; -- I1: the live code was shown on screen (a typed demo client), not emailed


CREATE OR REPLACE FUNCTION private.link_identity_fresh(p_link document_links, p_token_hash bytea)
 RETURNS private.link_identities
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  i private.link_identities;
begin
  insert into private.link_identities (link_id, client_id, link_hash) values (p_link.id, p_link.client_id, p_token_hash) on conflict (link_id) do nothing;
  select x.* into i from private.link_identities x where x.link_id = p_link.id for update;
  -- N1: the lock clears once staff or the system issued the link a token after it locked: the code step starts again
  if i.locked_at is not null
     and exists (select 1 from private.document_link_tokens t where t.client_id = p_link.client_id and t.link_id = p_link.id and t.created_at > i.locked_at) then
    update private.link_identities x set tries = 0, locked_at = null, codes_sent = 0, code_sent_at = null
    where x.link_id = p_link.id returning x.* into i;
  end if;
  -- N1: another live token of the link: only the live code and the pass are the token's; tries, the lock and the codes count stay the link's
  if i.link_hash is distinct from p_token_hash then
    update private.link_identities x set link_hash = p_token_hash, code_salt = null, code_hash = null, code_expires_at = null, code_email = null,
      code_demo = false, session_hash = null, session_expires_at = null, passed_at = null, passed_email = null, passed_demo = false
    where x.link_id = p_link.id returning x.* into i;
  end if;
  return i;
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_identity_state(p_client_id bigint, p_token_hash bytea, p_session_hash bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links := private.document_link_by_token(p_client_id, p_token_hash);
  i private.link_identities;
  v_mine boolean;
  v_cleared boolean;
  v_live boolean;
begin
  if v_link.id is null then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select x.* into i from private.link_identities x where x.link_id = v_link.id;
  -- N1: the live code and the pass are this token's; the lock and the tries are the link's, cleared by a token issued after the lock
  v_mine := i.link_id is not null and i.link_hash = p_token_hash;
  v_cleared := i.locked_at is not null
               and exists (select 1 from private.document_link_tokens t where t.client_id = p_client_id and t.link_id = v_link.id and t.created_at > i.locked_at);
  v_live := v_mine and i.code_hash is not null and i.code_expires_at > now();
  return jsonb_build_object(
    'passed', v_mine and p_session_hash is not null and i.session_hash is not distinct from p_session_hash and i.session_expires_at > now(),
    'locked', i.locked_at is not null and not v_cleared,
    'code_live', v_live,
    'demo', v_live and i.code_demo, -- I1: the live code is shown on screen (a typed demo client)
    'salt', encode(case when v_live then i.code_salt end, 'hex'),
    'tries_left', case when i.link_id is null or v_cleared then 5 else greatest(0, 5 - i.tries) end,
    'email', (select nullif(btrim(k.email), '') from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id));
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_identity_try(p_client_id bigint, p_token_hash bytea, p_hash bytea, p_session_hash bytea, p_ip text, p_user_agent text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links;
  i private.link_identities;
  v_agency bigint := (select c.agency_id from public.clients c where c.id = p_client_id);
begin
  if octet_length(p_hash) is distinct from 32 or octet_length(p_session_hash) is distinct from 32 then
    raise exception 'not a hash' using errcode = '22023';
  end if;
  v_link := private.document_link_take(p_client_id, p_token_hash);
  i := private.link_identity_fresh(v_link, p_token_hash);
  if i.locked_at is not null then
    return 'locked';
  end if;
  if i.code_hash is null or i.code_expires_at <= now() then
    return 'no_code';
  end if;
  if p_hash = i.code_hash then
    update private.link_identities x set session_hash = p_session_hash, session_expires_at = now() + interval '12 hours', passed_at = now(),
      passed_email = x.code_email, passed_demo = x.code_demo, -- N2, I1: the address the code went to, and whether it was a demo one
      code_salt = null, code_hash = null, code_expires_at = null
    where x.link_id = v_link.id;
    perform private.audit(v_agency, p_client_id, 'link.identity_passed', 'document_link', v_link.id::text, null,
                          jsonb_build_object('check', 'email_code', 'ip', left(p_ip, 100), 'user_agent', left(p_user_agent, 400)), null);
    return 'passed';
  end if;
  update private.link_identities x set tries = x.tries + 1 where x.link_id = v_link.id returning x.* into i;
  perform private.audit(v_agency, p_client_id, 'link.identity_failed', 'document_link', v_link.id::text, null,
                        jsonb_build_object('tries', i.tries, 'ip', left(p_ip, 100), 'user_agent', left(p_user_agent, 400)), null);
  if i.tries >= 5 then
    update private.link_identities x set locked_at = now(), code_salt = null, code_hash = null, code_expires_at = null where x.link_id = v_link.id;
    perform private.audit(v_agency, p_client_id, 'link.identity_locked', 'document_link', v_link.id::text, null, '{}', null);
    return 'locked';
  end if;
  return 'wrong';
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_code_message_begin(p_client_id bigint, p_token_hash bytea, p_code_salt bytea, p_code_hash bytea, p_subject text, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links;
  i private.link_identities;
  v_email text;
  v_gate jsonb;
  v_message bigint;
begin
  if octet_length(p_code_salt) is distinct from 16 or octet_length(p_code_hash) is distinct from 32 then
    raise exception 'not a code hash' using errcode = '22023';
  end if;
  v_link := private.document_link_take(p_client_id, p_token_hash);
  i := private.link_identity_fresh(v_link, p_token_hash);
  if i.locked_at is not null then
    return '{"go": false, "reason": "LOCKED"}';
  elsif i.code_sent_at > now() - interval '1 minute' then
    return '{"go": false, "reason": "TOO_SOON"}';
  elsif i.codes_sent >= 5 then
    return '{"go": false, "reason": "TOO_MANY"}';
  end if;
  v_email := (select nullif(btrim(k.email), '') from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id);
  -- I1: a typed demo client (the send gate's own DEMO_CLIENT test): no email goes out; the code is live and the page shows it
  if exists (select 1 from public.demo_prospects d where d.client_id = p_client_id) then
    update private.link_identities x set code_salt = p_code_salt, code_hash = p_code_hash, code_expires_at = now() + interval '10 minutes',
      code_sent_at = now(), codes_sent = x.codes_sent + 1, code_message_id = null, code_email = v_email, code_demo = true
    where x.link_id = v_link.id;
    perform private.audit(c.agency_id, p_client_id, 'link.code_shown', 'document_link', v_link.id::text, null, '{"code": "DEMO_CLIENT"}', null)
    from public.clients c where c.id = p_client_id;
    return '{"go": false, "demo": true, "reason": "DEMO_CLIENT"}';
  end if;
  if v_email is null then
    v_gate := '{"decision": "block", "reason": "NO_EMAIL"}';
  else
    perform pg_advisory_xact_lock(hashtextextended('send:' || v_link.contact_id, 0));
    v_gate := private.send_gate(p_client_id, v_link.contact_id, 'email', 'transactional', null, 'signing_code', 'document', true, now(), '{"system": true}'); -- I1: send anyway (a closed day)
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    perform private.audit(c.agency_id, p_client_id, 'link.code_not_sent', 'document_link', v_link.id::text, null,
                          jsonb_build_object('code', v_gate ->> 'reason', 'decision', v_gate ->> 'decision'), null)
    from public.clients c where c.id = p_client_id;
    return jsonb_build_object('go', false, 'decision', v_gate ->> 'decision', 'reason', v_gate ->> 'reason');
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, v_link.contact_id, 'email', 'out', 'transactional', 'signing_code', 'sending',
          (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id), p_subject, p_body)
  returning id into v_message;
  update private.link_identities x set code_salt = p_code_salt, code_hash = p_code_hash, code_expires_at = now() + interval '10 minutes',
    code_sent_at = now(), codes_sent = x.codes_sent + 1, code_message_id = v_message, code_email = v_email, code_demo = false -- N2
  where x.link_id = v_link.id;
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', v_email);
end;
$function$;

drop function private.link_identity_record(bigint, public.signing_signers, timestamptz, boolean);

CREATE FUNCTION private.link_identity_record(p_client_id bigint, p_link_id bigint, p_signer signing_signers, p_passed timestamp with time zone, p_reused boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  i private.link_identities;
begin
  select x.* into i from private.link_identities x where x.link_id = p_link_id;
  if p_reused and not exists (select 1 from public.signing_events e where e.signer_id = p_signer.id and e.kind = 'portal') then
    perform private.signing_event(p_client_id, p_signer.id, 'portal', null, null, null);
  end if;
  if not exists (select 1 from public.signing_events e where e.signer_id = p_signer.id and e.kind = 'identity_passed'
                 and (e.detail ->> 'passed_at')::timestamptz is not distinct from p_passed) then
    -- N2: the address the code went to (the contact's at the time), not the one staff's send used; I1: a demo code shown on screen
    perform private.signing_event(p_client_id, p_signer.id, 'identity_passed', null, null, coalesce(i.passed_email, p_signer.email),
                                  jsonb_build_object('check', 'email_code', 'portal', true, 'passed_at', p_passed)
                                  || case when i.passed_demo then '{"demo": true}'::jsonb else '{}'::jsonb end);
  end if;
end;
$function$;

revoke execute on function private.link_identity_record(bigint, bigint, public.signing_signers, timestamptz, boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.signing_code_message_begin(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_code_salt bytea, p_code_hash bytea, p_subject text, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers;
  r public.signing_requests;
  i private.signing_identities;
  v_gate jsonb;
  v_message bigint;
begin
  if octet_length(p_code_salt) is distinct from 16 or octet_length(p_code_hash) is distinct from 32 then
    raise exception 'not a code hash' using errcode = '22023';
  end if;
  s := private.signing_identity_signer(p_client_id, p_signer_id, p_token_hash);
  i := private.signing_identity_fresh(s.id, p_token_hash);
  if i.signer_id is null or i.check_kind <> 'email_code' then
    raise exception 'this signer has no emailed code' using errcode = '22023';
  end if;
  if i.locked_at is not null then
    return '{"go": false, "reason": "LOCKED"}';
  elsif i.code_sent_at > now() - interval '1 minute' then
    return '{"go": false, "reason": "TOO_SOON"}';
  elsif i.codes_sent >= 5 then
    return '{"go": false, "reason": "TOO_MANY"}';
  end if;
  -- I1: a typed demo client (the send gate's own DEMO_CLIENT test): no email goes out; the code is live and the page shows it
  if exists (select 1 from public.demo_prospects d where d.client_id = p_client_id) then
    update private.signing_identities x set code_salt = p_code_salt, code_hash = p_code_hash, code_expires_at = now() + interval '10 minutes',
      code_sent_at = now(), codes_sent = x.codes_sent + 1, code_message_id = null, code_demo = true
    where x.signer_id = s.id;
    perform private.signing_event(p_client_id, s.id, 'code_not_sent', null, null, s.email, '{"code": "DEMO_CLIENT", "decision": "shown"}');
    return '{"go": false, "demo": true, "reason": "DEMO_CLIENT"}';
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id;
  if s.contact_id is not null and s.email is not null then
    perform pg_advisory_xact_lock(hashtextextended('send:' || s.contact_id, 0));
    v_gate := private.send_gate(p_client_id, s.contact_id, 'email', 'transactional', null, 'signing_code', 'document', true, now(), '{"system": true}'); -- I1: send anyway (a closed day)
  elsif s.email is null or (s.user_id is null and r.contact_id is null) then
    v_gate := '{"decision": "block", "reason": "NO_EMAIL"}';
  elsif exists (select 1 from public.messaging_settings m where m.client_id = p_client_id and coalesce((m.holds ->> 'all')::boolean, false)) then
    v_gate := '{"decision": "block", "reason": "COUNSEL_HOLD"}';
  elsif exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(s.email)) then
    v_gate := '{"decision": "block", "reason": "EMAIL_BOUNCED"}';
  -- I1: a closed day no longer holds the code the signer asked for (send anyway)
  else
    v_gate := '{"decision": "send"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    perform private.signing_event(p_client_id, s.id, 'code_not_sent', null, null, s.email,
                                  jsonb_build_object('code', v_gate ->> 'reason', 'decision', v_gate ->> 'decision'));
    return jsonb_build_object('go', false, 'decision', v_gate ->> 'decision', 'reason', v_gate ->> 'reason');
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, s.contact_id, 'email', 'out', 'transactional', 'signing_code', 'sending',
          (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id), p_subject, p_body)
  returning id into v_message;
  update private.signing_identities x set code_salt = p_code_salt, code_hash = p_code_hash, code_expires_at = now() + interval '10 minutes',
    code_sent_at = now(), codes_sent = x.codes_sent + 1, code_message_id = v_message, code_demo = false
  where x.signer_id = s.id;
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', s.email);
end;
$function$;

CREATE OR REPLACE FUNCTION public.signing_identity_try(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_hash bytea, p_session_hash bytea, p_ip text, p_user_agent text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers;
  i private.signing_identities;
begin
  if octet_length(p_hash) is distinct from 32 or octet_length(p_session_hash) is distinct from 32 then
    raise exception 'not a hash' using errcode = '22023';
  end if;
  s := private.signing_identity_signer(p_client_id, p_signer_id, p_token_hash);
  i := private.signing_identity_fresh(s.id, p_token_hash);
  if i.signer_id is null then
    raise exception 'this signer has no check' using errcode = '22023';
  end if;
  if i.locked_at is not null then
    return 'locked';
  end if;
  if i.check_kind = 'email_code' and (i.code_hash is null or i.code_expires_at <= now()) then
    return 'no_code';
  end if;
  if p_hash = (case when i.check_kind = 'access_code' then i.access_hash else i.code_hash end) then
    update private.signing_identities x set session_hash = p_session_hash, session_expires_at = now() + interval '12 hours',
      code_salt = null, code_hash = null, code_expires_at = null
    where x.signer_id = s.id;
    perform private.signing_event(p_client_id, s.id, 'identity_passed', p_ip, p_user_agent, s.email, jsonb_build_object('check', i.check_kind)
                                  || case when i.check_kind = 'email_code' and i.code_demo then '{"demo": true}'::jsonb else '{}'::jsonb end); -- I1
    return 'passed';
  end if;
  update private.signing_identities x set tries = x.tries + 1 where x.signer_id = s.id returning x.* into i;
  perform private.signing_event(p_client_id, s.id, 'identity_failed', p_ip, p_user_agent, s.email, jsonb_build_object('check', i.check_kind, 'tries', i.tries));
  if i.tries >= 5 then
    update private.signing_identities x set locked_at = now(), code_salt = null, code_hash = null, code_expires_at = null where x.signer_id = s.id;
    perform private.signing_event(p_client_id, s.id, 'identity_locked', p_ip, p_user_agent, s.email, jsonb_build_object('check', i.check_kind));
    return 'locked';
  end if;
  return 'wrong';
end;
$function$;

CREATE OR REPLACE FUNCTION public.signing_identity_state(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_session_hash bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i private.signing_identities;
  v_fresh boolean;
  v_live boolean;
begin
  select x.* into i from private.signing_identities x where x.signer_id = p_signer_id and x.client_id = p_client_id;
  if i.signer_id is null then
    return '{"check": "none"}';
  end if;
  v_fresh := i.link_hash is distinct from p_token_hash;
  v_live := not v_fresh and i.code_hash is not null and i.code_expires_at > now();
  return jsonb_build_object(
    'check', i.check_kind,
    'passed', not v_fresh and p_session_hash is not null and i.session_hash is not distinct from p_session_hash and i.session_expires_at > now(),
    'locked', not v_fresh and i.locked_at is not null,
    'code_live', v_live,
    'demo', v_live and i.code_demo, -- I1: the live code is shown on screen (a typed demo client)
    'salt', encode(case when i.check_kind = 'access_code' then i.access_salt when v_live then i.code_salt end, 'hex'),
    'tries_left', case when v_fresh then 5 else greatest(0, 5 - i.tries) end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.signing_event_note(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_kind text, p_ip text, p_user_agent text, p_dest text, p_actor uuid DEFAULT NULL::uuid)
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
  -- N4: noted within the hour already: nothing to write, so no queue on the request's lock (the same check runs again under it)
  if p_kind <> 'tamper_detected'
     and exists (select 1 from public.signing_events e
                 where e.client_id = p_client_id and e.signer_id = p_signer_id and e.kind = p_kind and e.at > now() - interval '1 hour'
                   and e.detail ->> 'dest' is not distinct from v_detail ->> 'dest') then
    return false;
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
  -- fix round 2: skip locked, never a wait on a signer row a step holds (that signer keeps its old clock: at worst one reminder early)
  update public.signing_signers x set last_reminded_at = now()
  where x.id in (select y.id from public.signing_signers y where y.client_id = p_client_id and y.status in ('sent', 'viewed', 'consented') for update skip locked);

  perform private.audit(v_c.agency_id, v_c.id, 'client.restore', 'client', v_c.id::text, null, null, (select auth.uid()));
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_application_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count integer, p_answers_sha256 bytea DEFAULT NULL::bytea, p_session_hash bytea DEFAULT NULL::bytea)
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
  -- fix round 2: the link's own lock first, so two presses on one link queue before either reads the request it may reuse
  perform pg_advisory_xact_lock(hashtextextended('document_link:' || l.id, 0)) from private.document_link_by_token(p_client_id, p_token_hash) l;
  -- R1: then the request this press may reuse gets its one lock before any row lock (the link, the deal, the signer), found without locks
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
    perform private.link_identity_record(p_client_id, v_link.id, s, v_passed, true); -- fix 1 (item 1)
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
  perform private.link_identity_record(p_client_id, v_link.id, s, v_passed, false); -- fix 1 (item 1)
  return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_fee_agreement_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count integer, p_session_hash bytea DEFAULT NULL::bytea)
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
  -- fix round 2: the link's own lock first, so two presses on one link queue before either reads the request it may reuse
  perform pg_advisory_xact_lock(hashtextextended('document_link:' || l.id, 0)) from private.document_link_by_token(p_client_id, p_token_hash) l;
  -- R1: then the request this press may reuse gets its one lock before any row lock (the link, the deal, the signer), found without locks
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
    perform private.link_identity_record(p_client_id, v_link.id, s, v_passed, true); -- fix 1 (item 1)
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
  perform private.link_identity_record(p_client_id, v_link.id, s, v_passed, false); -- fix 1 (item 1)
  return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_application_text(p_client_id bigint, p_token_hash bytea, p_request_id bigint, p_lines text[])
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
  -- fix round 2: the link's own lock first, so two presses on one link queue before either reads the request it may reuse
  perform pg_advisory_xact_lock(hashtextextended('document_link:' || l.id, 0)) from private.document_link_by_token(p_client_id, p_token_hash) l;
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
$function$;
