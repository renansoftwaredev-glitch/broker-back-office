-- ES-2a fix round 1 (ruling EN995), items 1 and 3.
--
-- Item 1 (security review I1): the portal (/d/<token>) signed a funding application or a fee agreement with no identity check: the sign
-- route minted its own signer token and signed, so anyone holding the client's portal link (one staff handed out with Copy link, say) signed
-- both. Now the portal asks for the emailed one-time code before the sign press, with the signer link's rules (src/lib/signing/identity.ts,
-- 20261122160000_es_2a_identity.sql): 6 digits emailed to the link's contact for 10 minutes, one a minute and 5 a link, through the send
-- gate as a system email; 5 wrong codes lock the link's code step until staff send a new link; a pass is this browser's for 12 hours (its
-- cookie's SHA-256 kept here). The state belongs to one link token, as a signer link's does: another token of the link starts it fresh.
-- No request or signer exists before the press (the press makes or reuses one), so the check is kept per portal link, not per signer.
-- link_application_sign and link_fee_agreement_sign take the browser's session hash and refuse ('identity not checked', 22023) unless it
-- passed: the database fails closed. When they make or reuse the signer they record identity_passed on it (check email_code, portal, when it
-- passed), so the certificate says what happened; on the reuse branch (a request staff emailed first) they record a `portal` event too.
--
-- Item 3 (M2): funding signers still out when ES-2a shipped got no identity row (its trigger is insert-only): the default emailed code is
-- backfilled for them.

-- ---------------------------------------------------------------- the portal's check

-- One row per portal link that was asked for a code. Private: only the functions below read or write it.
create table private.link_identities (
  link_id bigint primary key,
  client_id bigint not null,
  -- the link token (its hash) the state below belongs to; for any other token of the link the state reads as fresh
  link_hash bytea not null check (octet_length(link_hash) = 32),
  tries smallint not null default 0,
  locked_at timestamptz,
  code_salt bytea check (octet_length(code_salt) = 16),
  code_hash bytea check (octet_length(code_hash) = 32),
  code_expires_at timestamptz,
  code_sent_at timestamptz,
  codes_sent smallint not null default 0,
  code_message_id bigint,
  -- the browser that passed: the SHA-256 of its cookie's random value, until when, and when it passed
  session_hash bytea check (octet_length(session_hash) = 32),
  session_expires_at timestamptz,
  passed_at timestamptz,
  foreign key (client_id, link_id) references public.document_links (client_id, id) on delete cascade
);
revoke all on private.link_identities from public, anon, authenticated, service_role;

-- The link's check, locked (made when missing), its state made fresh when it belonged to another token.
create function private.link_identity_fresh(p_link public.document_links, p_token_hash bytea)
returns private.link_identities
language plpgsql
set search_path = ''
as $$
declare
  i private.link_identities;
begin
  insert into private.link_identities (link_id, client_id, link_hash) values (p_link.id, p_link.client_id, p_token_hash) on conflict (link_id) do nothing;
  select x.* into i from private.link_identities x where x.link_id = p_link.id for update;
  if i.link_hash is distinct from p_token_hash then
    update private.link_identities x set link_hash = p_token_hash, tries = 0, locked_at = null, code_salt = null, code_hash = null,
      code_expires_at = null, code_sent_at = null, codes_sent = 0, code_message_id = null, session_hash = null, session_expires_at = null, passed_at = null
    where x.link_id = p_link.id returning x.* into i;
  end if;
  return i;
end;
$$;
revoke execute on function private.link_identity_fresh(public.document_links, bytea) from public, anon, authenticated, service_role;

/**
 * Where the portal's check stands for this link token and this browser (`p_session_hash`: the SHA-256 of its cookie, or null). Reads only
 * (the page's GET asks it). Whether this browser passed (bounded by session_expires_at), whether the link's code step is locked, whether an
 * emailed code is live, the salt to hash a typed code with, the tries left, and the contact's email (the page masks it).
 */
create function public.link_identity_state(p_client_id bigint, p_token_hash bytea, p_session_hash bytea)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_by_token(p_client_id, p_token_hash);
  i private.link_identities;
  v_fresh boolean;
  v_live boolean;
begin
  if v_link.id is null then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select x.* into i from private.link_identities x where x.link_id = v_link.id;
  v_fresh := i.link_id is null or i.link_hash is distinct from p_token_hash;
  v_live := not v_fresh and i.code_hash is not null and i.code_expires_at > now();
  return jsonb_build_object(
    'passed', not v_fresh and p_session_hash is not null and i.session_hash is not distinct from p_session_hash and i.session_expires_at > now(),
    'locked', not v_fresh and i.locked_at is not null,
    'code_live', v_live,
    'salt', encode(case when v_live then i.code_salt end, 'hex'),
    'tries_left', case when v_fresh then 5 else greatest(0, 5 - i.tries) end,
    'email', (select nullif(btrim(k.email), '') from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id));
end;
$$;
revoke execute on function public.link_identity_state(bigint, bytea, bytea) from public, anon, authenticated;
grant execute on function public.link_identity_state(bigint, bytea, bytea) to service_role;

/**
 * A code typed on the portal, hashed by the server with the live code's salt (`p_hash`). A match: this browser passes for 12 hours [A]
 * (`p_session_hash`), the code is used up. A miss is counted, and the 5th [A] on this token locks the code step until staff send a new link.
 * Audited without the hashes. Answers passed, wrong, locked or no_code (no live code; not counted as a try).
 */
create function public.link_identity_try(p_client_id bigint, p_token_hash bytea, p_hash bytea, p_session_hash bytea, p_ip text, p_user_agent text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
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
$$;
revoke execute on function public.link_identity_try(bigint, bytea, bytea, bytea, text, text) from public, anon, authenticated;
grant execute on function public.link_identity_try(bigint, bytea, bytea, bytea, text, text) to service_role;

/**
 * The emailed code, asked for with a post on the portal (never by the page's GET): the server made and hashed it (`p_code_salt`,
 * `p_code_hash`); the stored copy of the email (`p_body`) never holds the code. At most one a minute and 5 a token [A] (TOO_SOON, TOO_MANY,
 * LOCKED: nothing recorded). Then the send gate for the link's contact, as a signer's code (a system email); a refusal is audited. When it
 * may go, the code is the live one for 10 minutes and the message is recorded.
 */
create function public.link_code_message_begin(p_client_id bigint, p_token_hash bytea, p_code_salt bytea, p_code_hash bytea, p_subject text, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  if v_email is null then
    v_gate := '{"decision": "block", "reason": "NO_EMAIL"}';
  else
    perform pg_advisory_xact_lock(hashtextextended('send:' || v_link.contact_id, 0));
    v_gate := private.send_gate(p_client_id, v_link.contact_id, 'email', 'transactional', null, 'signing_code', 'document', false, now(), '{"system": true}');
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
    code_sent_at = now(), codes_sent = x.codes_sent + 1, code_message_id = v_message
  where x.link_id = v_link.id;
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', v_email);
end;
$$;
revoke execute on function public.link_code_message_begin(bigint, bytea, bytea, bytea, text, text) from public, anon, authenticated;
grant execute on function public.link_code_message_begin(bigint, bytea, bytea, bytea, text, text) to service_role;

-- The portal code email's outcome, as a signer's (signing_code_message_finish): sent, refused (the code is taken back, as it never arrived)
-- or unknown (the code stays live, as it may have arrived). Audited.
create function public.link_code_message_finish(p_client_id bigint, p_message_id bigint, p_provider_id text, p_error_code text, p_permanent boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.messages;
  i private.link_identities;
  v_outcome text;
begin
  select x.* into m from public.messages x where x.id = p_message_id and x.client_id = p_client_id and x.status = 'sending' for update;
  select x.* into i from private.link_identities x where x.code_message_id = p_message_id and x.client_id = p_client_id for update;
  if m.id is null or i.link_id is null then
    raise exception 'not a code email being sent' using errcode = '22023';
  end if;
  if p_error_code = 'OUTCOME_UNKNOWN' then
    update public.messages x set status = 'unknown', error_code = 'OUTCOME_UNKNOWN' where x.id = m.id;
    v_outcome := 'unknown';
  elsif p_error_code is not null then
    update public.messages x set status = 'failed', error_code = left(p_error_code, 64) where x.id = m.id;
    update private.link_identities x set code_salt = null, code_hash = null, code_expires_at = null where x.link_id = i.link_id;
    v_outcome := case when p_permanent then 'block' else 'hold' end;
  else
    update public.messages x set status = 'sent', provider_id = p_provider_id, sent_at = now() where x.id = m.id;
  end if;
  perform private.audit(c.agency_id, p_client_id, case when v_outcome is null then 'link.code_sent' else 'link.code_not_sent' end, 'document_link',
                        i.link_id::text, null,
                        case when v_outcome is null then '{}'::jsonb else jsonb_build_object('code', left(p_error_code, 64), 'decision', v_outcome) end, null)
  from public.clients c where c.id = p_client_id;
end;
$$;
revoke execute on function public.link_code_message_finish(bigint, bigint, text, text, boolean) from public, anon, authenticated;
grant execute on function public.link_code_message_finish(bigint, bigint, text, text, boolean) to service_role;

-- When this browser passed the portal's check on this link token, else 'identity not checked' (22023): the portal never signs without it.
create function private.link_identity_passed(p_link public.document_links, p_token_hash bytea, p_session_hash bytea)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
declare
  v_at timestamptz;
begin
  select i.passed_at into v_at from private.link_identities i
  where i.link_id = p_link.id and i.link_hash = p_token_hash and p_session_hash is not null and i.session_hash = p_session_hash
    and i.session_expires_at > now();
  if v_at is null then
    raise exception 'identity not checked' using errcode = '22023';
  end if;
  return v_at;
end;
$$;
revoke execute on function private.link_identity_passed(public.document_links, bytea, bytea) from public, anon, authenticated, service_role;

-- What the portal's press did, on the signer it made or reused: a `portal` event on a reused request (staff emailed it first; once), and
-- identity_passed with the check and when it passed (once per pass), which the certificate prints.
create function private.link_identity_record(p_client_id bigint, p_signer public.signing_signers, p_passed timestamptz, p_reused boolean)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_reused and not exists (select 1 from public.signing_events e where e.signer_id = p_signer.id and e.kind = 'portal') then
    perform private.signing_event(p_client_id, p_signer.id, 'portal', null, null, null);
  end if;
  if not exists (select 1 from public.signing_events e where e.signer_id = p_signer.id and e.kind = 'identity_passed'
                 and (e.detail ->> 'passed_at')::timestamptz is not distinct from p_passed) then
    perform private.signing_event(p_client_id, p_signer.id, 'identity_passed', null, null, p_signer.email,
                                  jsonb_build_object('check', 'email_code', 'portal', true, 'passed_at', p_passed));
  end if;
end;
$$;
revoke execute on function private.link_identity_record(bigint, public.signing_signers, timestamptz, boolean) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the two portal signing definers, re-created with the check

-- link_application_sign: its live body (20261117060000_funding_f2_c2_owners.sql, with C575's p_answers_sha256) with p_session_hash added; marked "fix 1 (item 1)".
drop function public.link_application_sign(bigint, bytea, bigint, bytea, integer, bytea);
create function public.link_application_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count integer,
                                             p_answers_sha256 bytea default null, p_session_hash bytea default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities := private.link_application_check(p_client_id, v_link);
  s public.signing_signers;
  v_passed timestamptz; -- fix 1 (item 1)
begin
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
$function$;
revoke execute on function public.link_application_sign(bigint, bytea, bigint, bytea, integer, bytea, bytea) from public, anon, authenticated;
grant execute on function public.link_application_sign(bigint, bytea, bigint, bytea, integer, bytea, bytea) to service_role;

-- link_fee_agreement_sign: its live body (20261117010000_funding_f2_b_fix_1.sql, EN901) with p_session_hash added; marked "fix 1 (item 1)".
drop function public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, integer);
create function public.link_fee_agreement_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count integer,
                                               p_session_hash bytea default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities := private.link_fee_agreement_check(p_client_id, v_link);
  s public.signing_signers;
  v_passed timestamptz; -- fix 1 (item 1)
begin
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
$function$;
revoke execute on function public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, integer, bytea) from public, anon, authenticated;
grant execute on function public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, integer, bytea) to service_role;

-- ---------------------------------------------------------------- item 3: the default check for funding signers already out

insert into private.signing_identities (signer_id, client_id, check_kind)
select s.id, s.client_id, 'email_code'
from public.signing_signers s join public.signing_requests r on r.id = s.request_id
where r.purpose in ('funding_application', 'fee_agreement') and r.status in ('sent', 'viewed', 'partly_signed', 'expired')
  and s.status in ('waiting', 'sent', 'viewed', 'consented', 'expired')
on conflict (signer_id) do nothing;
