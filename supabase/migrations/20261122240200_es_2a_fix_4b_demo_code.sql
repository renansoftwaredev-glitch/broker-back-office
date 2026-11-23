-- ES-2a fix round 4b (ruling EN1003): the demo agency's clients get the on-screen code. A client of the demo workspace (agencies.is_demo)
-- has no email sender and is never sent to (EN283), so its applicant could not pass the portal's code step and a hand demo at /d/ stopped
-- there. Now its code step takes the demo path a typed demo client takes (fix round 2, I1): no email, the code live and shown on the page
-- through the 10-minute HttpOnly cookie, and the pass marked demo, which the certificate prints.
--  * public.client_code_shown(client): the one test for "this client's code is shown, not emailed": a typed demo client (a demo_prospects
--    row, the send gate's DEMO_CLIENT test) or a client of the demo agency (its agency's is_demo, as message_begin's demo send and the app's
--    getDemoAgency and copyLinkReason read it). The two code-begin definers below decide with it, and src/lib/signing/mail.ts asks it before
--    it looks for a sender. The service role's only. agencies.is_demo is written by the platform only: no API role has insert or update
--    on agencies (20261007212353_rls_hardening.sql) and no function writes the flag; the demo seed and the e2e helpers write it as the
--    service role. Our own agency's clients and every other client keep the emailed code.
--  * link_code_message_begin and signing_code_message_begin: the live bodies (pg_get_functiondef after 20261122240100), with the demo
--    test changed to public.client_code_shown (marked fix 4b). CREATE OR REPLACE keeps their grants (the service role's only).

create function public.client_code_shown(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.demo_prospects d where d.client_id = p_client_id)
      or exists (select 1 from public.clients c join public.agencies g on g.id = c.agency_id where c.id = p_client_id and g.is_demo);
$$;
revoke execute on function public.client_code_shown(bigint) from public, anon, authenticated, service_role;
grant execute on function public.client_code_shown(bigint) to service_role;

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
  -- I1: a demo client (fix 4b: a typed demo client or the demo agency's, public.client_code_shown): no email goes out; the code is live and the
  -- page shows it
  if public.client_code_shown(p_client_id) then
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
$function$
;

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
  -- I1: a demo client (fix 4b: a typed demo client or the demo agency's, public.client_code_shown): no email goes out; the code is live and the
  -- page shows it
  if public.client_code_shown(p_client_id) then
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
$function$

;
