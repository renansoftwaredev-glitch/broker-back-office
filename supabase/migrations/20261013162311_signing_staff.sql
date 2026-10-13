-- Automation engine Task 84b: Documents & Contracts, the staff side. 20261013144804_signing.sql and 20261013154314_signing_fixes.sql stay as
-- committed; every function changed here is re-created from its newest body (named above each), with its grants restated.
--  * Task 84a re-review N2: an email whose outcome is not known (OUTCOME_UNKNOWN from the provider, or a crash that left the message
--    sending for 15 minutes [A], found by the new hourly signing-stuck job) writes an email_unknown event on the signer, so the request page
--    can say so, and alerts the sender ("We could not confirm the email to <name> went out. Use Send again if they did not get it.").
--    Nothing is sent again by the system; signing_due_reminders still skips such a signer, until a manual Send again (a later sent event)
--    makes the earlier message no longer count.
--  * N3: signing_document_key also admits a contract of the client to p_actor when that actor holds the vault power for the client (an owner
--    or admin of its agency, or a vault grant), read for p_actor since the service role has no auth.uid(): an owner may send an older
--    contract that was never sent, as signing_create already allows.
--  * N5: signing_complete's SG003 needs the signer to be consented now, so a consent from before a Send again does not count.
--  * document.sent, document.viewed and document.signed carry the external id signing:<signer>:<event>, so each starts workflows at most
--    once per signer (a link sent again and opened again starts nothing new).

alter table public.signing_events drop constraint signing_events_kind_check;
alter table public.signing_events add constraint signing_events_kind_check
  check (kind in ('sent', 'email_sent', 'email_blocked', 'email_unknown', 'viewed', 'opened', 'consented', 'signed', 'reminded', 'paper_requested',
                  'expired', 'downloaded', 'tamper_detected'));

-- ---------------------------------------------------------------- the document events, once per signer

-- As in 20261013144804_signing.sql (its only body), with the external id signing:<signer>:<event> (one signer per request until Task 85a)
-- and nothing new when that event was already recorded; engine.bulk and the causing run are honoured as private.engine_emit does.
create or replace function private.signing_emit(p_request public.signing_requests, p_kind text) returns void
language sql set search_path = ''
as $$
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload, caused_by_enrollment_id)
  select p_request.client_id, p_kind, 'db', 'signing:' || s.id || ':' || split_part(p_kind, '.', 2),
         case when p_request.opportunity_id is not null then 'opportunity' else 'contact' end,
         coalesce(p_request.opportunity_id, p_request.contact_id), p_request.contact_id,
         jsonb_build_object('match', '{}'::jsonb, 'signing_id', p_request.id),
         nullif(current_setting('engine.enrollment_id', true), '')::bigint
  from public.signing_signers s
  where s.request_id = p_request.id and s.client_id = p_request.client_id and s.position = 1
    and coalesce(p_request.opportunity_id, p_request.contact_id) is not null
    and current_setting('engine.bulk', true) is distinct from 'on'
  on conflict (client_id, source, external_id) do nothing;
$$;
revoke execute on function private.signing_emit(public.signing_requests, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- N2: an email whose outcome is not known

-- The not-known outcome of one signing message: the message is unknown with its code, the signer gets an email_unknown event and the sender
-- an alert (one per message). Nothing is sent again.
create function private.signing_unknown(p_message_id bigint, p_code text) returns void
language plpgsql set search_path = ''
as $$
declare
  s public.signing_signers;
  r public.signing_requests;
begin
  update public.messages x set status = 'unknown', error_code = p_code where x.id = p_message_id;
  select x.* into s from public.signing_signers x join private.signing_messages g on g.signer_id = x.id where g.message_id = p_message_id;
  select * into r from public.signing_requests x where x.id = s.request_id;
  perform private.signing_event(s.client_id, s.id, 'email_unknown', null, null, s.email, jsonb_build_object('code', p_code));
  perform private.signing_alert(r, left('We could not confirm the email to ' || coalesce(s.name, s.email, 'the signer')
                                         || ' went out. Use Send again if they did not get it.', 300), 'unknown:' || p_message_id);
end;
$$;
revoke execute on function private.signing_unknown(bigint, text) from public, anon, authenticated, service_role;

-- As in 20261013154314_signing_fixes.sql (the newest), with OUTCOME_UNKNOWN going through private.signing_unknown.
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
    perform private.signing_unknown(m.id, 'OUTCOME_UNKNOWN');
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

-- A signing message left sending for 15 minutes [A] was cut off between the provider and its record (a crash): it becomes unknown
-- (INTERRUPTED), as above. At most p_limit a run, rows another run holds skipped, clients in Deleted left alone (EN100). Returns the count.
create function private.signing_stuck(p_limit int default 500) returns int
language plpgsql set search_path = ''
as $$
declare
  v_id bigint;
  v_n int := 0;
begin
  for v_id in
    select m.id from public.messages m
    join private.signing_messages g on g.message_id = m.id
    join public.clients c on c.id = m.client_id
    where m.status = 'sending' and m.created_at < now() - interval '15 minutes' and c.deleted_at is null
    order by m.id limit greatest(coalesce(p_limit, 0), 0)
    for update of m skip locked
  loop
    perform private.signing_unknown(v_id, 'INTERRUPTED');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.signing_stuck(int) from public, anon, authenticated, service_role;

select cron.schedule('signing-stuck', '47 * * * *', 'select private.signing_stuck()');

-- As in 20261013154314_signing_fixes.sql (the newest), with a sending or unknown message counting only while it is the latest try: one
-- older than the signer's latest sent event (a manual Send again) no longer holds back reminders (N2).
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
                      where g.signer_id = s.id and m.status in ('sending', 'unknown')
                        and m.created_at >= (select max(e.at) from public.signing_events e where e.signer_id = s.id and e.kind = 'sent'))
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

-- ---------------------------------------------------------------- N3: the vault power reads any stored contract

-- As in 20261013144804_signing.sql (its only body), plus a stored contract of the client for a p_actor with the vault power there (an owner
-- or admin of its agency, or a vault grant; the client not in Deleted), as signing_create's own rule.
create or replace function public.signing_document_key(p_client_id bigint, p_document_id bigint, p_actor uuid)
returns table (storage_path text, wrapped_key text, kek_version text)
language plpgsql security definer set search_path = ''
as $$
declare
  d public.vault_documents;
  v_on_request boolean;
  v_vault boolean;
begin
  select * into d from public.vault_documents x where x.id = p_document_id and x.client_id = p_client_id and x.class = 'contract';
  v_on_request := exists (select 1 from public.signing_requests r
                          where r.client_id = p_client_id and (r.original_document_id = p_document_id or r.signed_document_id = p_document_id));
  v_vault := p_actor is not null
             and (exists (select 1 from public.clients c join public.agency_members m on m.agency_id = c.agency_id
                          where c.id = p_client_id and c.deleted_at is null and m.user_id = p_actor and m.role in ('owner', 'admin'))
                  or exists (select 1 from public.client_grants g join public.clients c on c.id = g.client_id
                             where g.client_id = p_client_id and c.deleted_at is null and g.user_id = p_actor and g.kind = 'vault'));
  if d.id is null or d.status = 'disposed'
     or (p_actor is not null and p_client_id not in (select private.client_ids_of(p_actor)))
     or not (v_on_request
             or (d.status = 'stored' and d.source = 'staff' and d.uploaded_by = p_actor and d.created_at > now() - interval '24 hours')
             or (d.status = 'stored' and v_vault)) then
    raise exception 'Choose a PDF saved as a contract for this client.' using errcode = 'SG002';
  end if;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, p_actor, 'document', d.id, 'download');
  return query select d.storage_path, encode(v.wrapped_key, 'base64'), v.kek_version from private.vault_secrets v where v.document_id = d.id;
end;
$$;
revoke execute on function public.signing_document_key(bigint, bigint, uuid) from public, anon, authenticated;
grant execute on function public.signing_document_key(bigint, bigint, uuid) to service_role;

-- ---------------------------------------------------------------- N5: consent after the latest link

-- As in 20261013154314_signing_fixes.sql (the newest), with SG003 unless the signer is consented now (signing_renew puts it back to sent).
create or replace function public.signing_complete(p_client_id bigint, p_signer_id bigint, p_method text, p_signed_name text, p_signed_document_id bigint,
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
  if s.status <> 'consented' then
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
