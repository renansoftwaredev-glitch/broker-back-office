-- Automation engine Task 87 fix round 1 (task-87-review.md C1, I1, Minors 4, 7, 8). Earlier migrations stay as committed. Each function
-- changed here is re-created from its newest body, named above it, with only the change listed; a changed signature is dropped first, so no
-- overload is left; grants restated. send_gate, call_record and health_check are untouched.
--  * C1: a hand-off or a Replace changes who a signer row is (Task 87), while the signer link's steps addressed the row by its id only. A
--    step already running for the earlier person could land on the new person's place. Every signer-side step now names the link it acts
--    for: p_token_hash must equal the row's live link (token_hash) or its in-person link while that session lasts, checked under the row
--    lock (private.signing_held), else SG005. signing_issue_token takes p_email, the address the email is going to, and refuses SG005 when
--    the row's email changed in the meantime (a reminder in flight never puts a link for the earlier person on the new person's place).
--    signing_event_note keeps its staff use (p_actor, the signed copy's tamper note) without a link.
--  * I1: signing_bulk_send takes an advisory lock on client, contact and template before its open-request check (as signing_message_begin
--    locks send:<contact>), so two ticks that each hold an item for the same contact and template cannot both make a request.
--  * Minor 4: signing_bulk_release gives back the lease of an item a tick claimed but did not reach before its deadline (the try is not
--    counted), so three short ticks never read INTERRUPTED with no real try.
--  * Minor 7 (accepted): Replace keeps refusing a signer whose link expired (SG005): Send again first, then Replace.
--  * Minor 8 (accepted): ponytail: signing_bulk_claim takes the oldest due items of every client together, so one client's 500 fill every
--    tick's 20 for about 25 ticks; a per-client round robin when that matters.

comment on table public.signing_signers is
  'One place in a request''s order. A hand-off or a Replace (Task 87) gives the same row to another person: its events after the latest handed_off event are the current person''s, the ones before belong to the earlier person (each event keeps the address it was for).';

-- ---------------------------------------------------------------- the link a step acts for (C1)

-- SG005 unless p_token_hash is the row's live link, or its in-person link while that session lasts. `s` is the row signing_open locked.
create function private.signing_held(s public.signing_signers, p_token_hash bytea) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p_token_hash is null or octet_length(p_token_hash) <> 32
     or not (s.token_hash is not distinct from p_token_hash
             or (s.in_person_token_hash is not distinct from p_token_hash and s.in_person_expires_at > now())) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
end;
$$;
revoke execute on function private.signing_held(public.signing_signers, bytea) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the signer link's steps

drop function public.signing_viewed(bigint, bigint, text, text);
-- As in 20261013144804_signing.sql (its only body), with p_token_hash.
create function public.signing_viewed(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_ip text, p_user_agent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
begin
  perform private.signing_held(s, p_token_hash);
  perform private.signing_view(s, p_ip, p_user_agent);
end;
$$;
revoke execute on function public.signing_viewed(bigint, bigint, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_viewed(bigint, bigint, bytea, text, text) to service_role;

drop function public.signing_consent(bigint, bigint, int, bytea, text, text);
-- As in 20261013144804_signing.sql (its only body), with p_token_hash.
create function public.signing_consent(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_disclosure_version int, p_disclosure_sha256 bytea,
                                       p_ip text, p_user_agent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
begin
  perform private.signing_held(s, p_token_hash);
  if p_disclosure_version is null or p_disclosure_version < 1 or octet_length(p_disclosure_sha256) is distinct from 32 then
    raise exception 'not a disclosure' using errcode = '22023';
  end if;
  s := private.signing_view(s, p_ip, p_user_agent);
  if s.status = 'consented' then
    return;
  end if;
  update public.signing_signers x set status = 'consented' where x.id = s.id;
  perform private.signing_event(p_client_id, s.id, 'consented', p_ip, p_user_agent, s.email,
                                jsonb_build_object('disclosure_version', p_disclosure_version, 'disclosure_sha256', encode(p_disclosure_sha256, 'hex')));
end;
$$;
revoke execute on function public.signing_consent(bigint, bigint, bytea, int, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_consent(bigint, bigint, bytea, int, bytea, text, text) to service_role;

drop function public.signing_field_fill(bigint, bigint, jsonb);
-- As in 20261013203551_signing_fields.sql (its only body), with p_token_hash.
create function public.signing_field_fill(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_values jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  v_given int;
begin
  perform private.signing_held(s, p_token_hash);
  if jsonb_typeof(p_values) is distinct from 'object' then
    raise exception 'not field values' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p_values) k
             where k !~ '^[1-9][0-9]{0,17}$'
                or not exists (select 1 from public.signing_fields f
                               where f.id = k::bigint and f.client_id = p_client_id and f.request_id = s.request_id and f.signer_position = s.position
                                 and f.kind in ('text', 'checkbox') and f.prefill is null)) then
    raise exception 'not this signer''s field' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(p_values) v where jsonb_typeof(v.value) not in ('string', 'boolean', 'null')) then
    raise exception 'not field values' using errcode = '22023';
  end if;
  update public.signing_fields f
  set value = case when f.kind = 'checkbox' then case when lower(v.value #>> '{}') in ('true', 'yes', 'on') then 'yes' end
                   else left(nullif(btrim(private.redact_text(v.value #>> '{}')), ''), 500) end,
      filled_at = now()
  from jsonb_each(p_values) v
  where f.id = v.key::bigint and f.request_id = s.request_id;
  get diagnostics v_given = row_count;
  if exists (select 1 from public.signing_fields f
             where f.request_id = s.request_id and f.signer_position = s.position and f.kind in ('text', 'checkbox') and f.prefill is null
               and f.required and f.value is null) then
    raise exception 'Fill every required field first.' using errcode = 'SG008';
  end if;
  perform private.signing_event(p_client_id, s.id, 'fields_filled', null, null, s.email, jsonb_build_object('fields', v_given));
end;
$$;
revoke execute on function public.signing_field_fill(bigint, bigint, bytea, jsonb) from public, anon, authenticated;
grant execute on function public.signing_field_fill(bigint, bigint, bytea, jsonb) to service_role;

drop function public.signing_document_begin(bigint, bigint, int, bytea, text, text);
-- As in 20261013190247_signing_multi.sql (the newest), with p_token_hash.
create function public.signing_document_begin(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_size int, p_wrapped_key bytea,
                                              p_kek_version text, p_mime text default 'application/pdf')
returns table (id bigint, storage_path text)
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
  v_n bigint;
  v_doc public.vault_documents;
begin
  perform private.signing_held(s, p_token_hash);
  if p_mime is null or p_mime not in ('application/pdf', 'image/png') then
    raise exception 'not a signing file' using errcode = '22023';
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id;
  select count(*) + 1 into v_n
  from public.vault_documents d
  where d.client_id = p_client_id and d.class = 'contract' and d.mime = p_mime
    and case when r.opportunity_id is not null then d.opportunity_id = r.opportunity_id
             when r.contact_id is not null then d.contact_id = r.contact_id
             else d.contact_id is null and d.opportunity_id is null end;
  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  values (p_client_id, r.contact_id, r.opportunity_id, 'contract',
          case when p_mime = 'image/png' then 'signature-' || v_n || '.png' else 'contract-' || v_n || '.pdf' end, p_mime, p_size, 'pending', 'signing',
          p_client_id || '/' || gen_random_uuid())
  returning * into v_doc;
  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) values (p_client_id, v_doc.id, p_wrapped_key, p_kek_version);
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, 'document', v_doc.id, 'upload');
  return query select v_doc.id, v_doc.storage_path;
end;
$$;
revoke execute on function public.signing_document_begin(bigint, bigint, bytea, int, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_document_begin(bigint, bigint, bytea, int, bytea, text, text) to service_role;

drop function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea, text, text);
-- As in 20261013214752_signing_fields_fixes.sql (the newest), with p_token_hash.
create function public.signing_complete(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_method text, p_signed_name text,
                                        p_signed_document_id bigint, p_signed_sha256 bytea, p_ip text, p_user_agent text, p_signed_at timestamptz,
                                        p_signature_document_id bigint default null, p_next_token_hash bytea default null,
                                        p_initials text default null, p_date_signed text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
  n public.signing_signers;
  v_detail jsonb;
begin
  perform private.signing_held(s, p_token_hash);
  if p_signed_at is null or p_signed_at < now() - interval '10 minutes' or p_signed_at > now() + interval '1 minute' then
    raise exception 'not a signing time' using errcode = '22023';
  end if;
  if s.status <> 'consented' then
    raise exception 'Tick the box to agree to sign electronically first.' using errcode = 'SG003';
  end if;
  if p_method is null or p_method not in ('typed', 'drawn') then
    raise exception 'not a signing method' using errcode = '22023';
  end if;
  -- fix round 1 (M1): the initials and the date the signed copy shows, made once by the signer route; checked here
  if (p_initials is not null and (char_length(btrim(p_initials)) not between 1 and 20 or p_initials ~ '[[:cntrl:]]'))
     or (p_date_signed is not null and (char_length(btrim(p_date_signed)) not between 1 and 40 or p_date_signed ~ '[[:cntrl:]]')) then
    raise exception 'not initials or a date' using errcode = '22023';
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id for update;
  if r.status not in ('sent', 'viewed', 'partly_signed') then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  -- Task 85b: the signer's required fields first (M15), then the fields the signing itself fills
  if exists (select 1 from public.signing_fields f
             where f.request_id = r.id and f.signer_position = s.position and f.kind in ('text', 'checkbox') and f.prefill is null
               and f.required and f.value is null) then
    raise exception 'Fill every required field first.' using errcode = 'SG008';
  end if;
  update public.signing_fields f
  set value = case f.kind
                when 'initials' then coalesce(btrim(p_initials), (select left(string_agg(upper(left(w.part, 1)), '' order by w.n), 5)
                                      from regexp_split_to_table(btrim(p_signed_name), '\s+') with ordinality as w (part, n) where w.part <> ''))
                when 'date_signed' then coalesce(btrim(p_date_signed),
                                                 (select to_char((p_signed_at at time zone c.timezone)::date, 'FMMonth FMDD, YYYY') from public.clients c where c.id = p_client_id))
                else left(btrim(p_signed_name), 500) end,
      filled_at = p_signed_at
  where f.request_id = r.id and f.signer_position = s.position and f.kind in ('signature', 'initials', 'name', 'date_signed');
  -- the drawing, kept (C3); fix round 1 (M2): one begun for this request's contact and deal, used by no other signer
  if p_method = 'drawn' then
    update public.vault_documents d set status = 'stored', received_on = current_date
    where d.id = p_signature_document_id and d.client_id = p_client_id and d.status = 'pending' and d.class = 'contract' and d.source = 'signing'
      and d.mime = 'image/png' and d.contact_id is not distinct from r.contact_id and d.opportunity_id is not distinct from r.opportunity_id
      and not exists (select 1 from public.signing_signers y where y.signature_document_id = d.id);
    if not found then
      raise exception 'not a drawn signature begun for this link' using errcode = '22023';
    end if;
  elsif p_signature_document_id is not null then
    raise exception 'a typed signature has no drawing' using errcode = '22023';
  end if;
  v_detail := jsonb_build_object('method', p_method)
              || case when s.in_person_token_hash is not null and s.in_person_expires_at > now() and s.in_person_host is not null
                      then jsonb_build_object('in_person', true, 'host', s.in_person_host) else '{}'::jsonb end;
  select * into n from public.signing_signers x where x.request_id = s.request_id and x.position > s.position order by x.position limit 1 for update;

  if n.id is not null then
    if p_signed_document_id is not null or p_signed_sha256 is not null then
      raise exception 'the signed copy comes after the last signer' using errcode = '22023';
    end if;
    if octet_length(p_next_token_hash) is distinct from 32 then
      raise exception 'the next signer needs a link' using errcode = '22023';
    end if;
    update public.signing_signers x
    set status = 'signed', signed_name = btrim(p_signed_name), method = p_method, signed_at = p_signed_at, signature_document_id = p_signature_document_id,
        expires_at = now() + interval '90 days', in_person_token_hash = null, in_person_expires_at = null
    where x.id = s.id;
    insert into public.signing_events (client_id, signer_id, kind, at, ip, user_agent, email, detail)
    values (p_client_id, s.id, 'signed', p_signed_at, left(p_ip, 100), left(p_user_agent, 400), s.email, v_detail);
    update public.signing_signers x
    set token_hash = p_next_token_hash, expires_at = now() + make_interval(days => r.expires_in_days), status = 'sent'
    where x.id = n.id;
    perform private.signing_event(p_client_id, n.id, 'link_sent', null, null, n.email);
    update public.signing_requests x set status = 'partly_signed' where x.id = r.id;
    perform private.audit(c.agency_id, p_client_id, 'signing.signed', 'signing_request', r.id::text, null, jsonb_build_object('signer_id', s.id), null)
    from public.clients c where c.id = p_client_id;
    return;
  end if;

  if p_next_token_hash is not null then
    raise exception 'the last signer has no next signer' using errcode = '22023';
  end if;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where d.id = p_signed_document_id and d.client_id = p_client_id and d.status = 'pending' and d.class = 'contract' and d.source = 'signing'
    and d.mime = 'application/pdf';
  if not found or octet_length(p_signed_sha256) is distinct from 32 then
    raise exception 'not a signed copy begun for this link' using errcode = '22023';
  end if;
  update public.signing_signers x
  set status = 'signed', signed_name = btrim(p_signed_name), method = p_method, signed_at = p_signed_at, signature_document_id = p_signature_document_id,
      in_person_token_hash = null, in_person_expires_at = null
  where x.id = s.id;
  update public.signing_signers x set expires_at = now() + interval '90 days' where x.request_id = r.id and x.status = 'signed';
  update public.signing_requests x
  set status = 'signed', signed_document_id = p_signed_document_id, signed_sha256 = p_signed_sha256, signed_at = p_signed_at
  where x.id = r.id
  returning * into r;
  insert into public.signing_events (client_id, signer_id, kind, at, ip, user_agent, email, detail)
  values (p_client_id, s.id, 'signed', p_signed_at, left(p_ip, 100), left(p_user_agent, 400), s.email,
          v_detail || jsonb_build_object('signed_sha256', encode(p_signed_sha256, 'hex')));
  perform private.signing_timeline(r, 'signed', null);
  perform private.signing_emit(r, 'document.signed');
  perform private.signing_alert(r, left(case when s.position > 1 then 'Everyone signed "' || r.title || '".'
                                             else coalesce(s.name, s.email, 'The signer') || ' signed "' || r.title || '".' end, 300), 'signed');
  perform private.audit(c.agency_id, p_client_id, 'signing.signed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'document_id', p_signed_document_id), null)
  from public.clients c where c.id = p_client_id;
end;
$$;
revoke execute on function public.signing_complete(bigint, bigint, bytea, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea, text, text)
  from public, anon, authenticated;
grant execute on function public.signing_complete(bigint, bigint, bytea, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea, text, text)
  to service_role;

drop function public.signing_paper_requested(bigint, bigint, text, text);
-- As in 20261013190247_signing_multi.sql (the newest), with p_token_hash.
create function public.signing_paper_requested(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_ip text, p_user_agent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
begin
  perform private.signing_held(s, p_token_hash);
  perform private.signing_event(p_client_id, s.id, 'paper_requested', p_ip, p_user_agent, s.email);
  update public.signing_signers x set status = 'paper_requested', token_hash = null, in_person_token_hash = null, in_person_expires_at = null where x.id = s.id;
  perform private.signing_stop(s.request_id, s.id);
  update public.signing_requests x set status = 'paper_requested' where x.id = s.request_id returning * into r;
  perform private.signing_timeline(r, 'paper_requested', null);
  perform private.signing_alert(r, left(coalesce(s.name, s.email, 'The signer') || ' asked for "' || r.title || '" on paper.', 300), 'paper');
end;
$$;
revoke execute on function public.signing_paper_requested(bigint, bigint, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_paper_requested(bigint, bigint, bytea, text, text) to service_role;

drop function public.signing_decline(bigint, bigint, text, text, text);
-- As in 20261013190247_signing_multi.sql (its only body), with p_token_hash.
create function public.signing_decline(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_reason text, p_ip text, p_user_agent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
begin
  perform private.signing_held(s, p_token_hash);
  perform private.signing_event(p_client_id, s.id, 'declined', p_ip, p_user_agent, s.email);
  update public.signing_signers x
  set status = 'declined', declined_reason = left(nullif(btrim(private.redact_text(p_reason)), ''), 500), token_hash = null,
      in_person_token_hash = null, in_person_expires_at = null
  where x.id = s.id;
  perform private.signing_stop(s.request_id, s.id);
  update public.signing_requests x set status = 'declined' where x.id = s.request_id returning * into r;
  perform private.signing_timeline(r, 'declined', null);
  perform private.signing_emit(r, 'document.declined');
  perform private.signing_alert(r, left(coalesce(s.name, s.email, 'A signer') || ' declined to sign "' || r.title || '".', 300), 'declined');
  perform private.audit(c.agency_id, p_client_id, 'signing.declined', 'signing_request', r.id::text, null, jsonb_build_object('signer_id', s.id), null)
  from public.clients c where c.id = p_client_id;
end;
$$;
revoke execute on function public.signing_decline(bigint, bigint, bytea, text, text, text) from public, anon, authenticated;
grant execute on function public.signing_decline(bigint, bigint, bytea, text, text, text) to service_role;

drop function public.signing_event_note(bigint, bigint, text, text, text, text, uuid);
-- As in 20261013172607_signing_staff_fixes.sql (the newest), with p_token_hash: the signer link's notes (no p_actor) need the row's link;
-- the staff route's tamper note (p_actor, the member) needs none.
create function public.signing_event_note(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_kind text, p_ip text, p_user_agent text,
                                          p_dest text, p_actor uuid default null)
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
$$;
revoke execute on function public.signing_event_note(bigint, bigint, bytea, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.signing_event_note(bigint, bigint, bytea, text, text, text, text, uuid) to service_role;

drop function public.signing_issue_token(bigint, bigint, bytea, timestamptz);
-- As in 20261013154314_signing_fixes.sql (its only body), with p_email: the address the link's email goes to (signing_message_begin's
-- `to`, or the row's address the caller read); SG005 when the row is someone else's now.
create function public.signing_issue_token(p_client_id bigint, p_signer_id bigint, p_email text, p_token_hash bytea, p_expires_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
begin
  if p_email is null or s.email is distinct from p_email then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  update public.signing_signers x set token_hash = p_token_hash, expires_at = p_expires_at where x.id = s.id;
end;
$$;
revoke execute on function public.signing_issue_token(bigint, bigint, text, bytea, timestamptz) from public, anon, authenticated;
grant execute on function public.signing_issue_token(bigint, bigint, text, bytea, timestamptz) to service_role;

drop function public.signing_hand_off(bigint, bigint, text, text, text, bytea, text, text);
-- As in 20261015013544_signing_handoff.sql (its only body), with p_held_hash: the link the hand-off is made from (the same race as above:
-- a Replace that committed after the route read the link must not let the earlier person hand on the new person's place).
create function public.signing_hand_off(p_client_id bigint, p_signer_id bigint, p_held_hash bytea, p_name text, p_email text, p_reason text,
                                        p_token_hash bytea, p_ip text, p_user_agent text) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
  v_detail jsonb;
  v_until timestamptz := greatest(s.expires_at, now() + interval '1 day 1 minute');
begin
  perform private.signing_held(s, p_held_hash);
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  v_detail := private.signing_hand_check(s, p_name, p_email, p_reason) || jsonb_build_object('by', 'signer', 'by_name', coalesce(s.name, s.email));
  update public.signing_signers x
  set name = btrim(p_name), email = btrim(p_email), contact_id = null, user_id = null, status = 'sent', token_hash = p_token_hash,
      expires_at = v_until, in_person_token_hash = null, in_person_expires_at = null, in_person_host = null
  where x.id = s.id;
  perform private.signing_event(p_client_id, s.id, 'handed_off', p_ip, p_user_agent, s.email, v_detail);
  perform private.signing_event(p_client_id, s.id, 'sent', null, null, btrim(p_email));
  select * into r from public.signing_requests x where x.id = s.request_id;
  perform private.signing_alert(r, left(coalesce(s.name, s.email, 'A signer') || ' handed "' || r.title || '" to ' || btrim(p_name) || '.', 300),
                                'handed_off:' || (select count(*) from public.signing_events e where e.signer_id = s.id and e.kind = 'handed_off'));
  perform private.audit(c.agency_id, p_client_id, 'signing.handed_off', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'by', 'signer'), null)
  from public.clients c where c.id = p_client_id;
  return v_until;
end;
$$;
revoke execute on function public.signing_hand_off(bigint, bigint, bytea, text, text, text, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_hand_off(bigint, bigint, bytea, text, text, text, bytea, text, text) to service_role;

-- ---------------------------------------------------------------- bulk send

-- As in 20261015013939_signing_bulk.sql (its only body), with the per contact and template advisory lock before the open-request check (I1).
create or replace function public.signing_bulk_send(p_client_id bigint, p_item_id bigint, p_lock timestamptz, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  i public.signing_bulk_items;
  b public.signing_bulk_sends;
  k public.contacts;
  t jsonb;
  v_opens timestamptz;
  v_gate jsonb;
  v_expires timestamptz;
  v_request bigint;
  v_code text;
  v_message text;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  select * into i from public.signing_bulk_items x where x.id = p_item_id and x.client_id = p_client_id for update;
  if i.id is null or i.status <> 'queued' or i.locked_until is distinct from p_lock then
    return '{"outcome": "stale"}';
  end if;
  select * into b from public.signing_bulk_sends x where x.id = i.bulk_id;
  if b.paused_at is not null then
    update public.signing_bulk_items x set locked_until = null, attempts = greatest(x.attempts - 1, 0) where x.id = i.id;
    return '{"outcome": "paused"}';
  end if;
  if exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id and a.is_demo) then
    return private.signing_bulk_done(i.id, 'failed', 'DEMO');
  end if;
  select * into k from public.contacts x where x.id = i.contact_id and x.client_id = p_client_id;
  if k.id is null then
    return private.signing_bulk_done(i.id, 'failed', 'NO_CONTACT');
  end if;
  if nullif(btrim(k.email), '') is null then
    return private.signing_bulk_done(i.id, 'skipped', 'NO_EMAIL');
  end if;
  -- I1: one bulk request at a time per contact and template, so two ticks holding items of two sends for the same contact cannot both pass
  -- the check below (READ COMMITTED: once the lock is ours, the other tick's request is committed and seen)
  perform pg_advisory_xact_lock(hashtextextended('signing_bulk:' || p_client_id || ':' || k.id || ':' || b.template_id, 0));
  if private.signing_bulk_open(p_client_id, k.id, b.template_id) then
    return private.signing_bulk_done(i.id, 'skipped', 'DUPLICATE');
  end if;
  begin
    t := private.signing_bulk_template(p_client_id, b.template_id);
  exception when others then
    return private.signing_bulk_done(i.id, 'failed', 'TEMPLATE_GONE');
  end;
  if b.send_window is not null then
    v_opens := private.window_open_at(array(select jsonb_array_elements_text(b.send_window -> 'weekdays')::int), (b.send_window ->> 'start')::time,
                                      (b.send_window ->> 'end')::time,
                                      coalesce(k.timezone, (select c.timezone from public.clients c where c.id = p_client_id)), now());
    if v_opens is not null then
      return private.signing_bulk_wait(i.id, v_opens, 'SEND_WINDOW');
    end if;
  end if;
  v_gate := private.send_gate(p_client_id, k.id, 'email', 'transactional', null, 'signing_request', 'document', false, now());
  if v_gate ->> 'decision' = 'block' then
    return private.signing_bulk_done(i.id, 'failed', coalesce(v_gate ->> 'reason', 'BLOCKED'));
  end if;
  if v_gate ->> 'decision' = 'hold' and (t -> 'roles') @> '[{"position": 1, "signer": "contact"}]' then
    return private.signing_bulk_wait(i.id, coalesce((v_gate ->> 'until')::timestamptz, now() + interval '1 hour'), coalesce(v_gate ->> 'reason', 'HELD'));
  end if;
  -- a minute over the template's days, as a member's send
  v_expires := now() + make_interval(days => (t ->> 'expires_in_days')::int) + interval '1 minute';
  begin
    v_request := private.signing_start(p_client_id, k.id, null, t ->> 'title', 'upload', (t ->> 'document_id')::bigint,
                                       decode(substr(t ->> 'original_sha256', 3), 'hex'), (t ->> 'page_count')::int, v_expires,
                                       (t ->> 'remind_every_days')::int, t -> 'roles', b.created_by, b.template_id, t -> 'fields', p_token_hash,
                                       jsonb_build_object('template_id', b.template_id, 'bulk_id', b.id), 'bulk:' || i.id);
  exception when others then
    get stacked diagnostics v_code = returned_sqlstate, v_message = message_text;
    if v_code like '40%' then
      raise; -- a serialization failure or deadlock: the lease runs out and the item is claimed again
    end if;
    return private.signing_bulk_done(i.id, 'failed',
      case when v_code = 'SG012' then 'SIGNER_NOT_MEMBER'
           when v_code in ('SG002', 'SG010') then 'TEMPLATE_GONE'
           when v_code = '22023' and v_message ~ 'prefilled' then 'MISSING_VALUE'
           when v_code = '22023' and v_message ~ 'once' then 'SIGNER_TWICE'
           when v_code in ('SG001', 'SG011', '22023') then 'SIGNER_INVALID'
           else 'SEND_FAILED' end);
  end;
  update public.signing_bulk_items x set status = 'made', request_id = v_request, reason = null, locked_until = null where x.id = i.id;
  return jsonb_build_object('outcome', 'made', 'request_id', v_request, 'expires_at', v_expires,
                            'signer_id', (select s.id from public.signing_signers s where s.request_id = v_request and s.position = 1));
end;
$$;
revoke execute on function public.signing_bulk_send(bigint, bigint, timestamptz, bytea) from public, anon, authenticated;
grant execute on function public.signing_bulk_send(bigint, bigint, timestamptz, bytea) to service_role;

-- Minor 4: the lease of an item a tick claimed but did not reach before its deadline goes back, and the claim is not counted as a try.
create function public.signing_bulk_release(p_client_id bigint, p_item_id bigint, p_lock timestamptz) returns void
language sql security definer set search_path = ''
as $$
  update public.signing_bulk_items x set locked_until = null, attempts = greatest(x.attempts - 1, 0)
  where x.id = p_item_id and x.client_id = p_client_id and x.status = 'queued' and x.locked_until = p_lock;
$$;
revoke execute on function public.signing_bulk_release(bigint, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.signing_bulk_release(bigint, bigint, timestamptz) to service_role;
