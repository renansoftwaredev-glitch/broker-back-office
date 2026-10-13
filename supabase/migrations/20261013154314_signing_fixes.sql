-- Automation engine Task 84a, fix round 1 (task-84a-review.md). 20261013144804_signing.sql stays as committed; every function changed here
-- is re-created from its body there (the newest), and its grants are restated.
--  * C1: no member chooses a signer link's hash. signing_create and signing_renew lose p_token_hash and store sha256 of 32 random bytes that
--    nobody holds, so the link stays dead until the server issues one with the new service-role signing_issue_token (the send and
--    send-again actions call it right after). One active token per signer: issuing replaces it, and the earlier link stops working (EN152:
--    the same step makes each reminder's and re-send's fresh link, Task 84b).
--  * C2: signing_create applies signing_document_key's rule: the caller's own stored staff upload of the last 24 hours [A] that is on no
--    request yet, or any other contract only for a caller with the vault power (private.vault_client_ids(): owners, admins, the vault grant).
--  * I3: signing_event_note takes how the document was fetched (p_dest: 'iframe' shown on the page, 'document' opened); opened is kept once
--    an hour per way, with the way in its detail.
--  * I4: signing_message_finish with OUTCOME_UNKNOWN (a lost provider outcome) leaves the message unknown and writes no event; reminders
--    skip a signer with a message still sending or unknown, so nothing is sent again after a lost outcome.
--  * M1: a held request email is retried even with reminders off (remind_every_days > 0 applies to reminders only).
--  * M3: signing_renew asks for consent again: the signer goes back to sent (the new address may be another person).
--  * M4: signing_complete takes p_signed_at, the time the signed copy prints (at most 10 minutes old [A]), so the page and the record agree.
--  * M6: the service role no longer deletes requests or signers (a delete would cascade to the append-only events).
--  * M7: signing_expire takes at most p_limit (500 [A]) signers a run and returns how many it expired.

revoke delete on public.signing_requests, public.signing_signers from service_role;

-- ---------------------------------------------------------------- C1, C2: sending

drop function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, bytea, timestamptz, int, boolean);

create function public.signing_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_title text, p_source text,
  p_document_id bigint, p_original_sha256 bytea, p_page_count int, p_expires_at timestamptz, p_remind_every_days int,
  p_not_excluded boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  k public.contacts;
  r public.signing_requests;
  v_signer bigint;
  v_agency bigint;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into k from public.contacts x where x.id = p_contact_id and x.client_id = p_client_id;
  if k.id is null then
    raise exception 'contact not found' using errcode = '23503';
  end if;
  if nullif(btrim(k.email), '') is null then
    raise exception 'This contact has no email address.' using errcode = 'SG001';
  end if;
  -- C2: the caller's own fresh upload that no request uses yet, or any other contract with the vault power
  if not exists (select 1 from public.vault_documents d
                 where d.id = p_document_id and d.client_id = p_client_id and d.class = 'contract' and d.status = 'stored' and d.mime = 'application/pdf'
                   and ((d.source = 'staff' and d.uploaded_by = (select auth.uid()) and d.created_at > now() - interval '24 hours'
                         and not exists (select 1 from public.signing_requests q
                                         where q.client_id = p_client_id and (q.original_document_id = d.id or q.signed_document_id = d.id)))
                        or p_client_id in (select private.vault_client_ids()))) then
    raise exception 'not a contract this caller may send' using errcode = 'SG002';
  end if;
  if p_not_excluded is not true then
    raise exception 'the exclusions are not confirmed' using errcode = 'SG006';
  end if;
  if p_opportunity_id is not null
     and not exists (select 1 from public.opportunities o where o.id = p_opportunity_id and o.client_id = p_client_id and o.contact_id = p_contact_id) then
    raise exception 'the deal is not this contact''s' using errcode = '22023';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;

  insert into public.signing_requests (client_id, contact_id, opportunity_id, title, source, original_document_id, original_sha256, page_count,
                                       remind_every_days, sent_by)
  values (p_client_id, p_contact_id, p_opportunity_id, btrim(p_title), p_source, p_document_id, p_original_sha256, p_page_count,
          p_remind_every_days, (select auth.uid()))
  returning * into r;
  -- C1: a hash nobody holds; the link works once the server issues it (signing_issue_token)
  insert into public.signing_signers (client_id, request_id, name, email, token_hash, expires_at)
  values (p_client_id, r.id, left(nullif(btrim(concat_ws(' ', nullif(btrim(k.first_name), ''), nullif(btrim(k.last_name), ''))), ''), 200), btrim(k.email),
          sha256(extensions.gen_random_bytes(32)), p_expires_at)
  returning id into v_signer;
  perform private.signing_event(p_client_id, v_signer, 'sent', null, null, btrim(k.email));
  perform private.signing_timeline(r, 'sent', (select auth.uid()));
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  perform private.audit(v_agency, p_client_id, 'signing.sent', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', v_signer, 'document_id', p_document_id), (select auth.uid()));
  return r.id;
end;
$$;
revoke execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean) from public, anon;
grant execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean) to authenticated;

drop function public.signing_renew(bigint, bigint, bytea, timestamptz);

-- Send again: the old link stops working at once (a hash nobody holds until the server issues the new one), the contact's current email is
-- stored and recorded on a sent event (M10), and the signer starts again at sent, so consent is asked again (M3). A signed link or one turned
-- to paper cannot (SG005). Returns the signer's id.
create function public.signing_renew(p_client_id bigint, p_request_id bigint, p_expires_at timestamptz) returns bigint
language plpgsql security definer set search_path = ''
as $$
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
  select * into s from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id for update;
  if s.id is null or s.status not in ('sent', 'viewed', 'consented', 'expired') then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  select nullif(btrim(k.email), '') into v_email from public.contacts k where k.id = r.contact_id and k.client_id = p_client_id;
  if v_email is null then
    raise exception 'This contact has no email address.' using errcode = 'SG001';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  update public.signing_signers x
  set token_hash = sha256(extensions.gen_random_bytes(32)), expires_at = p_expires_at, email = v_email, status = 'sent'
  where x.id = s.id;
  update public.signing_requests x set status = 'sent' where x.id = r.id and x.status in ('viewed', 'expired');
  perform private.signing_event(p_client_id, s.id, 'sent', null, null, v_email);
  perform private.audit(c.agency_id, p_client_id, 'signing.link_renewed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return s.id;
end;
$$;
revoke execute on function public.signing_renew(bigint, bigint, timestamptz) from public, anon;
grant execute on function public.signing_renew(bigint, bigint, timestamptz) to authenticated;

-- The server issues the signer's link (C1): the SHA-256 of a token only it saw, valid 1 to 60 days. One active token per signer: this
-- replaces the earlier one, which stops working (EN152). The link must be open (SG005 otherwise).
create function public.signing_issue_token(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_expires_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  update public.signing_signers x set token_hash = p_token_hash, expires_at = p_expires_at where x.id = s.id;
end;
$$;
revoke execute on function public.signing_issue_token(bigint, bigint, bytea, timestamptz) from public, anon, authenticated;
grant execute on function public.signing_issue_token(bigint, bigint, bytea, timestamptz) to service_role;

-- ---------------------------------------------------------------- M4: one signing time

drop function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text);

-- As in 20261013144804_signing.sql, with the signing time given (the one the signed copy prints, at most 10 minutes old [A]).
create function public.signing_complete(p_client_id bigint, p_signer_id bigint, p_method text, p_signed_name text, p_signed_document_id bigint,
                                        p_signed_sha256 bytea, p_ip text, p_user_agent text, p_signed_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
begin
  if p_signed_at is null or p_signed_at < now() - interval '10 minutes' or p_signed_at > now() + interval '1 minute' then
    raise exception 'not a signing time' using errcode = '22023';
  end if;
  if not exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'consented') then
    raise exception 'Tick the box to agree to sign electronically first.' using errcode = 'SG003';
  end if;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where d.id = p_signed_document_id and d.client_id = p_client_id and d.status = 'pending' and d.class = 'contract' and d.source = 'signing';
  if not found then
    raise exception 'not a signed copy begun for this link' using errcode = '22023';
  end if;
  update public.signing_signers x
  set status = 'signed', signed_name = btrim(p_signed_name), method = p_method, signed_at = p_signed_at, expires_at = now() + interval '90 days'
  where x.id = s.id;
  update public.signing_requests x
  set status = 'signed', signed_document_id = p_signed_document_id, signed_sha256 = p_signed_sha256, signed_at = p_signed_at
  where x.id = s.request_id
  returning * into r;
  insert into public.signing_events (client_id, signer_id, kind, at, ip, user_agent, email, detail)
  values (p_client_id, s.id, 'signed', p_signed_at, left(p_ip, 100), left(p_user_agent, 400), s.email,
          jsonb_build_object('method', p_method, 'signed_sha256', encode(p_signed_sha256, 'hex')));
  perform private.signing_timeline(r, 'signed', null);
  perform private.signing_emit(r, 'document.signed');
  perform private.signing_alert(r, left(coalesce(s.name, s.email, 'The signer') || ' signed "' || r.title || '".', 300), 'signed');
  perform private.audit(c.agency_id, p_client_id, 'signing.signed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'document_id', p_signed_document_id), null)
  from public.clients c where c.id = p_client_id;
end;
$$;
revoke execute on function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz) to service_role;

-- ---------------------------------------------------------------- I3: how the document was seen

drop function public.signing_event_note(bigint, bigint, text, text, text);

-- As in 20261013144804_signing.sql, with p_dest (the request's Sec-Fetch-Dest: 'iframe' shown on the signing page, 'document' opened by
-- the signer, null not known) kept on an opened event, once an hour per way.
create function public.signing_event_note(p_client_id bigint, p_signer_id bigint, p_kind text, p_ip text, p_user_agent text, p_dest text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers;
  v_detail jsonb := case when p_kind = 'opened' and p_dest in ('iframe', 'document') then jsonb_build_object('dest', p_dest) else '{}'::jsonb end;
begin
  if p_kind is null or p_kind not in ('opened', 'downloaded', 'tamper_detected') then
    raise exception 'not a link note' using errcode = '22023';
  end if;
  select * into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id for update;
  if s.id is null then
    return false;
  end if;
  if p_kind <> 'tamper_detected'
     and exists (select 1 from public.signing_events e
                 where e.signer_id = s.id and e.kind = p_kind and e.at > now() - interval '1 hour' and e.detail ->> 'dest' is not distinct from v_detail ->> 'dest') then
    return false;
  end if;
  perform private.signing_event(p_client_id, s.id, p_kind, p_ip, p_user_agent, s.email, v_detail);
  if p_kind = 'tamper_detected' then
    perform private.audit(c.agency_id, p_client_id, 'signing.tamper_detected', 'signing_request', s.request_id::text, null,
                          jsonb_build_object('signer_id', s.id), null)
    from public.clients c where c.id = p_client_id;
  end if;
  return true;
end;
$$;
revoke execute on function public.signing_event_note(bigint, bigint, text, text, text, text) from public, anon, authenticated;
grant execute on function public.signing_event_note(bigint, bigint, text, text, text, text) to service_role;

-- ---------------------------------------------------------------- I4: a lost outcome is never sent again

-- As in 20261013144804_signing.sql, plus OUTCOME_UNKNOWN: the provider may have taken the email, so the message is unknown and nothing is
-- recorded on the signer (a held or failed email is recorded, and may be tried again).
create or replace function public.signing_message_finish(p_client_id bigint, p_message_id bigint, p_provider_id text, p_error_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  m public.messages;
  s public.signing_signers;
  r public.signing_requests;
  v_first boolean;
begin
  select x.* into m from public.messages x where x.id = p_message_id and x.client_id = p_client_id and x.status = 'sending' for update;
  select x.* into s from public.signing_signers x join private.signing_messages g on g.signer_id = x.id where g.message_id = m.id;
  if m.id is null or s.id is null then
    raise exception 'not a signing email being sent' using errcode = '22023';
  end if;
  if p_error_code = 'OUTCOME_UNKNOWN' then
    update public.messages x set status = 'unknown', error_code = 'OUTCOME_UNKNOWN' where x.id = m.id;
    return;
  end if;
  if p_error_code is not null then
    update public.messages x set status = 'failed', error_code = left(p_error_code, 64) where x.id = m.id;
    perform private.signing_event(p_client_id, s.id, 'email_blocked', null, null, s.email, jsonb_build_object('code', left(p_error_code, 64)));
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
$$;
revoke execute on function public.signing_message_finish(bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.signing_message_finish(bigint, bigint, text, text) to service_role;

-- As in 20261013144804_signing.sql, with remind_every_days > 0 for reminders only (a held request email is retried with reminders off,
-- M1), and no signer with a signing email still sending or of unknown outcome (I4).
create or replace function public.signing_due_reminders(p_limit int) returns table (client_id bigint, signer_id bigint)
language sql security definer set search_path = ''
as $$
  with due as (
    select s.id, exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent') as emailed
    from public.signing_signers s
    join public.signing_requests r on r.id = s.request_id
    join public.clients c on c.id = s.client_id
    where s.status in ('sent', 'viewed', 'consented') and s.expires_at > now() and c.deleted_at is null
      and not exists (select 1 from private.signing_messages g join public.messages m on m.id = g.message_id
                      where g.signer_id = s.id and m.status in ('sending', 'unknown'))
      and case when exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent')
               then r.remind_every_days > 0 and s.reminders_sent < 3
                    and coalesce(s.last_reminded_at, r.sent_at) + make_interval(days => r.remind_every_days) <= now()
               else (s.last_reminded_at is null or s.last_reminded_at <= now() - interval '1 hour')
                    and (r.sent_at <= now() - interval '15 minutes'
                         or exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_blocked')) end
    order by s.id
    limit greatest(coalesce(p_limit, 0), 0)
    for update of s skip locked
  )
  update public.signing_signers s
  set last_reminded_at = now(), reminders_sent = s.reminders_sent + case when due.emailed then 1 else 0 end
  from due
  where s.id = due.id
  returning s.client_id, s.id;
$$;
revoke execute on function public.signing_due_reminders(int) from public, anon, authenticated;
grant execute on function public.signing_due_reminders(int) to service_role;

-- ---------------------------------------------------------------- M7: a bounded expiry run

drop function private.signing_expire();

-- As in 20261013144804_signing.sql, at most p_limit signers a run (the rest wait for the next hour), skipping rows another run holds.
create function private.signing_expire(p_limit int default 500) returns int
language plpgsql set search_path = ''
as $$
declare
  s public.signing_signers;
  r public.signing_requests;
  v_n int := 0;
begin
  for s in
    update public.signing_signers x set status = 'expired'
    where x.id in (select y.id from public.signing_signers y join public.clients c on c.id = y.client_id
                   where c.deleted_at is null and y.status in ('sent', 'viewed', 'consented') and y.expires_at <= now()
                   order by y.id limit greatest(coalesce(p_limit, 0), 0) for update of y skip locked)
    returning x.*
  loop
    update public.signing_requests y set status = 'expired' where y.id = s.request_id returning * into r;
    perform private.signing_event(s.client_id, s.id, 'expired', null, null, s.email);
    perform private.signing_timeline(r, 'expired', null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.signing_expire(int) from public, anon, authenticated, service_role;

select cron.schedule('signing-expire', '17 * * * *', 'select private.signing_expire()');
