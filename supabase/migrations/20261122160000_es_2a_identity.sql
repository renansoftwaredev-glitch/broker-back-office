-- Task ES-2a (item 8): signer identity. Per signer, an optional check before the document opens: an access code the sender gives the signer
-- themselves, or a 6-digit code emailed to the signer (10 minutes). Rulings EN989-EN991. Codes are hashed by the server (scrypt with a
-- per-code random salt, src/lib/signing/identity.ts); this database stores only the salt and the hash, never a code. The state of a check
-- (wrong tries, the lock, the emailed code, the browser that passed) belongs to one link: a new link (Send again, a reminder, a hand-off)
-- starts it fresh, so it is checked again. No existing function is redefined.

-- ---------------------------------------------------------------- the checks

-- One row per signer who has a check (no row: the link alone). Private: only the functions below read or write it.
create table private.signing_identities (
  signer_id bigint primary key references public.signing_signers (id) on delete cascade,
  client_id bigint not null,
  check_kind text not null check (check_kind in ('access_code', 'email_code')),
  access_salt bytea check (octet_length(access_salt) = 16),
  access_hash bytea check (octet_length(access_hash) = 32),
  -- the link (its token's hash) the state below belongs to; for any other link the state reads as fresh
  link_hash bytea,
  tries smallint not null default 0,
  locked_at timestamptz,
  code_salt bytea check (octet_length(code_salt) = 16),
  code_hash bytea check (octet_length(code_hash) = 32),
  code_expires_at timestamptz,
  code_sent_at timestamptz,
  codes_sent smallint not null default 0,
  code_message_id bigint,
  -- the browser that passed: the SHA-256 of its cookie's random value, and until when
  session_hash bytea check (octet_length(session_hash) = 32),
  session_expires_at timestamptz,
  check ((check_kind = 'access_code') = (access_salt is not null and access_hash is not null))
);
revoke all on private.signing_identities from public, anon, authenticated, service_role;

alter table public.signing_events drop constraint signing_events_kind_check;
alter table public.signing_events add constraint signing_events_kind_check check (kind in (
  'sent', 'link_sent', 'email_sent', 'email_blocked', 'email_unknown', 'viewed', 'opened', 'consented', 'signed', 'reminded', 'paper_requested',
  'declined', 'voided', 'in_person_started', 'fields_filled', 'expired', 'downloaded', 'tamper_detected', 'handed_off', 'portal', 'copy_added',
  'copy_sent', 'copy_not_sent', 'deadline_changed',
  -- ES-2a (item 8)
  'code_sent', 'code_not_sent', 'identity_passed', 'identity_failed', 'identity_locked'));

/**
 * Funding documents check by default (Renan's ES-2a brief): every signer of a funding application or a fee agreement gets an emailed code,
 * whichever path made it (staff's Send application to sign, the portal). A place handed to someone else (a hand-off, Replace signer) loses
 * an access code: the new person cannot know the code the sender gave the first one, so they get an emailed code instead.
 */
create function private.signing_identity_default()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from public.signing_requests r where r.id = new.request_id and r.purpose in ('funding_application', 'fee_agreement')) then
      insert into private.signing_identities (signer_id, client_id, check_kind) values (new.id, new.client_id, 'email_code') on conflict do nothing;
    end if;
  elsif new.email is distinct from old.email then
    update private.signing_identities x set check_kind = 'email_code', access_salt = null, access_hash = null
    where x.signer_id = new.id and x.check_kind = 'access_code';
  end if;
  return null;
end;
$$;
revoke execute on function private.signing_identity_default() from public, anon, authenticated, service_role;
create trigger signing_identity after insert or update of email on public.signing_signers
  for each row execute function private.signing_identity_default();

/**
 * The sender's choice for each signer, right after the request is made and before any email goes (the send action; signing_create keeps its
 * arguments): `p_checks` is [{position, check: none | access_code | email_code, salt, hash}], the salt (16 bytes) and hash (32 bytes) in
 * hex for an access code only. The sender only, with MFA, on a request still out; a funding document keeps its own default (22023).
 * Audited without the hashes. How many signers have a check now.
 */
create function public.signing_identity_set(p_client_id bigint, p_request_id bigint, p_checks jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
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
$$;
revoke execute on function public.signing_identity_set(bigint, bigint, jsonb) from public, anon;
grant execute on function public.signing_identity_set(bigint, bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- the signer's side (the service role, after the link was resolved)

-- The signer whose live link this is (its emailed or copy link, not expired, of a client not in Deleted), locked; else SG005.
create function private.signing_identity_signer(p_client_id bigint, p_signer_id bigint, p_token_hash bytea)
returns public.signing_signers
language plpgsql
set search_path = ''
as $$
declare
  s public.signing_signers;
begin
  select x.* into s from public.signing_signers x join public.signing_requests r on r.id = x.request_id join public.clients c on c.id = x.client_id
  where x.id = p_signer_id and x.client_id = p_client_id and x.token_hash = p_token_hash and x.expires_at > now() and c.deleted_at is null
    and (x.status in ('sent', 'viewed', 'consented') or (x.status = 'signed' and r.status in ('partly_signed', 'signed')))
  for update of x;
  if s.id is null then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  return s;
end;
$$;
revoke execute on function private.signing_identity_signer(bigint, bigint, bytea) from public, anon, authenticated, service_role;

-- The signer's check, locked, its state made fresh when it belonged to another link; no row when the signer has none.
create function private.signing_identity_fresh(p_signer_id bigint, p_token_hash bytea)
returns private.signing_identities
language plpgsql
set search_path = ''
as $$
declare
  i private.signing_identities;
begin
  select x.* into i from private.signing_identities x where x.signer_id = p_signer_id for update;
  if i.signer_id is not null and i.link_hash is distinct from p_token_hash then
    update private.signing_identities x set link_hash = p_token_hash, tries = 0, locked_at = null, code_salt = null, code_hash = null,
      code_expires_at = null, code_sent_at = null, codes_sent = 0, code_message_id = null, session_hash = null, session_expires_at = null
    where x.signer_id = p_signer_id returning x.* into i;
  end if;
  return i;
end;
$$;
revoke execute on function private.signing_identity_fresh(bigint, bytea) from public, anon, authenticated, service_role;

/**
 * Where the signer's check stands for this link and this browser (`p_session_hash`: the SHA-256 of its cookie, or null). Reads only; the
 * page and every link route ask it first. { check: none } for a signer with no check; else whether this browser passed (bounded by
 * session_expires_at), whether the link is locked, whether an emailed code is live, the salt to hash a typed code with, and the tries left.
 */
create function public.signing_identity_state(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_session_hash bytea)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
    'salt', encode(case when i.check_kind = 'access_code' then i.access_salt when v_live then i.code_salt end, 'hex'),
    'tries_left', case when v_fresh then 5 else greatest(0, 5 - i.tries) end);
end;
$$;
revoke execute on function public.signing_identity_state(bigint, bigint, bytea, bytea) from public, anon, authenticated;
grant execute on function public.signing_identity_state(bigint, bigint, bytea, bytea) to service_role;

/**
 * A code the signer typed, hashed by the server with the check's salt (`p_hash`). A match: this browser passes for 12 hours [A]
 * (`p_session_hash`, the SHA-256 of its new cookie), an emailed code is used up, identity_passed. A miss: identity_failed, and the 5th [A]
 * on this link locks it (identity_locked) until the sender sends a new link. Answers passed, wrong, locked or no_code (no live emailed code;
 * not counted as a try).
 */
create function public.signing_identity_try(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_hash bytea, p_session_hash bytea, p_ip text, p_user_agent text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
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
    perform private.signing_event(p_client_id, s.id, 'identity_passed', p_ip, p_user_agent, s.email, jsonb_build_object('check', i.check_kind));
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
$$;
revoke execute on function public.signing_identity_try(bigint, bigint, bytea, bytea, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_identity_try(bigint, bigint, bytea, bytea, bytea, text, text) to service_role;

/**
 * The emailed code, asked for on the signer page (never by the page's GET): the server made the code and hashed it (`p_code_salt`,
 * `p_code_hash`); the stored copy of the email (`p_body`) never holds the code. At most one a minute and 5 a link [A] (TOO_SOON, TOO_MANY,
 * LOCKED: nothing recorded). Then the send gate, as signing_message_begin: a contact's through private.send_gate as a system email, anyone
 * else's through its checks that need no contact; a refusal is code_not_sent. When it may go the code is the live one for 10 minutes and
 * the message is recorded.
 */
create function public.signing_code_message_begin(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_code_salt bytea, p_code_hash bytea,
                                                  p_subject text, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  select * into r from public.signing_requests x where x.id = s.request_id;
  if s.contact_id is not null and s.email is not null then
    perform pg_advisory_xact_lock(hashtextextended('send:' || s.contact_id, 0));
    v_gate := private.send_gate(p_client_id, s.contact_id, 'email', 'transactional', null, 'signing_code', 'document', false, now(), '{"system": true}');
  elsif s.email is null or (s.user_id is null and r.contact_id is null) then
    v_gate := '{"decision": "block", "reason": "NO_EMAIL"}';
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
    perform private.signing_event(p_client_id, s.id, 'code_not_sent', null, null, s.email,
                                  jsonb_build_object('code', v_gate ->> 'reason', 'decision', v_gate ->> 'decision'));
    return jsonb_build_object('go', false, 'decision', v_gate ->> 'decision', 'reason', v_gate ->> 'reason');
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, s.contact_id, 'email', 'out', 'transactional', 'signing_code', 'sending',
          (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id), p_subject, p_body)
  returning id into v_message;
  update private.signing_identities x set code_salt = p_code_salt, code_hash = p_code_hash, code_expires_at = now() + interval '10 minutes',
    code_sent_at = now(), codes_sent = x.codes_sent + 1, code_message_id = v_message
  where x.signer_id = s.id;
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', s.email);
end;
$$;
revoke execute on function public.signing_code_message_begin(bigint, bigint, bytea, bytea, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_code_message_begin(bigint, bigint, bytea, bytea, bytea, text, text) to service_role;

-- The code email's outcome: sent (code_sent), refused (code_not_sent; the code is taken back, as it never arrived) or unknown (code_not_sent
-- with OUTCOME_UNKNOWN; the code stays live, as it may have arrived).
create function public.signing_code_message_finish(p_client_id bigint, p_signer_id bigint, p_message_id bigint, p_provider_id text, p_error_code text,
                                                   p_permanent boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.signing_signers;
  m public.messages;
begin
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
$$;
revoke execute on function public.signing_code_message_finish(bigint, bigint, bigint, text, text, boolean) from public, anon, authenticated;
grant execute on function public.signing_code_message_finish(bigint, bigint, bigint, text, text, boolean) to service_role;
