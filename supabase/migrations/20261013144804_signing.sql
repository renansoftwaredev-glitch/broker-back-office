-- Automation engine Task 84a: Documents & Contracts, the signing core (our own e-signature, Ruling EN122; Rulings EN148-EN151). One signer
-- per document here; several signers, decline, void and in-person are Task 85a.
--  * vault_documents: class 'contract' (no retention date: private.vault_retain_until has no branch for it, so a contract is kept until the
--    client is deleted, I9) and source 'signing' (the signed copy the signer link stores).
--  * public.signing_requests, signing_signers, signing_events: members who reach the client read them; only the functions below write
--    them. signing_events is append-only for every role, the service role included. A signer link is a random 256-bit token of which only
--    the SHA-256 is kept (EN148, as document_links): the hash is not a credential, so members may read it.
--  * public.signing_create and signing_renew (members who reach the client, MFA): send a document, and send a fresh link. The signer's name
--    and email are read from the contact here, never passed (I15). Audited with ids only.
--  * The signer link's steps (service role, after the route resolved the token): signing_viewed, signing_consent, signing_document_begin,
--    signing_complete (locks the signer row, so a second completion gets SG005, M9), signing_paper_requested, signing_event_note (opened and
--    downloaded once an hour, tamper_detected), signing_document_key (the key of a contract, logged in vault_access_log on every call, C1).
--  * Email: signing_message_begin runs private.send_gate (email, transactional) and writes the message (the EN14 trigger masks the link);
--    signing_message_finish records email_sent, and the signer's first email_sent emits document.sent (M2). signing_due_reminders claims
--    the reminders due (cross-client, ruling 53; its caller, the tick, is Task 84b).
--  * Cron signing-expire: open signers past their date become expired; clients in Deleted are skipped (EN100, M5).
--  * client_restore (newest body: 20261012194253_client_trash_grants.sql) also sets open signers' last_reminded_at, so no reminder lands for
--    time spent in Deleted (EN102).
--  * private.redact_text (newest body: 20261012201958_email_and_alerts.sql) masks /s/ links as [signing link]; private.redact_json's quick
--    check (newest body: 20261011050739_engine_events.sql) looks for them too.
-- Error codes: SG001 the contact has no email; SG002 not a stored contract of this client (or not readable by this caller); SG003 no
-- consent; SG005 the link is not open; SG006 the exclusions tick is missing. 22023 for a deal of another contact or a link outside
-- 1 day to 60 days.

-- ---------------------------------------------------------------- the vault takes contracts

alter table public.vault_documents drop constraint vault_documents_class_check;
alter table public.vault_documents add constraint vault_documents_class_check
  check (class in ('identity', 'bank_statement', 'tax_return', 'credit_report', 'business_document', 'funding_confirmation', 'lender_disclosure',
                   'broker_file', 'croa_document', 'dispute_letter', 'consent_record', 'lender_agreement', 'broker_kit', 'contract'));
alter table public.vault_documents drop constraint vault_documents_source_check;
alter table public.vault_documents add constraint vault_documents_source_check check (source in ('staff', 'link', 'import', 'demo', 'signing'));

-- ---------------------------------------------------------------- tables

create table public.signing_requests (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint,
  opportunity_id bigint,
  title text not null check (char_length(btrim(title)) between 1 and 200 and title !~ '[[:cntrl:]]'),
  source text not null check (source in ('upload', 'text')),
  original_document_id bigint not null,
  original_sha256 bytea not null check (octet_length(original_sha256) = 32),
  page_count int not null check (page_count between 1 and 100),
  signed_document_id bigint,
  signed_sha256 bytea check (octet_length(signed_sha256) = 32),
  -- the request's status follows its signer's; a consented signer shows the request as viewed (M3)
  status text not null default 'sent' check (status in ('sent', 'viewed', 'signed', 'paper_requested', 'expired')),
  remind_every_days int not null default 3 check (remind_every_days between 0 and 14), -- 0 = no reminders [A]
  sent_by uuid, -- no foreign key: the record outlives the account
  sent_at timestamptz not null default now(),
  signed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  check ((status = 'signed') = (signed_at is not null and signed_document_id is not null and signed_sha256 is not null)),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id),
  foreign key (client_id, original_document_id) references public.vault_documents (client_id, id),
  foreign key (client_id, signed_document_id) references public.vault_documents (client_id, id)
);
create index signing_requests_contact_idx on public.signing_requests (client_id, contact_id);
create index signing_requests_opportunity_idx on public.signing_requests (client_id, opportunity_id);
create index signing_requests_original_idx on public.signing_requests (client_id, original_document_id);
create index signing_requests_signed_idx on public.signing_requests (client_id, signed_document_id);

-- One signer per request here (Task 85a lifts position = 1).
create table public.signing_signers (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  request_id bigint not null,
  position smallint not null default 1 check (position = 1),
  name text check (char_length(name) <= 200 and name !~ '[[:cntrl:]]'),
  email text check (char_length(email) <= 320),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  expires_at timestamptz not null,
  status text not null default 'sent' check (status in ('sent', 'viewed', 'consented', 'signed', 'paper_requested', 'expired')),
  signed_name text check (char_length(btrim(signed_name)) between 1 and 200 and signed_name !~ '[[:cntrl:]]'),
  method text check (method in ('typed', 'drawn')),
  signed_at timestamptz,
  last_reminded_at timestamptz,
  reminders_sent int not null default 0 check (reminders_sent >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (request_id, position),
  check ((status = 'signed') = (signed_at is not null and signed_name is not null and method is not null)),
  foreign key (client_id, request_id) references public.signing_requests (client_id, id) on delete cascade
);
create index signing_signers_request_idx on public.signing_signers (client_id, request_id);

create table public.signing_events (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  signer_id bigint not null,
  -- opened: the first fetch of the document before signing, once an hour (I14); downloaded: the signed copy, once an hour (I5)
  kind text not null check (kind in ('sent', 'email_sent', 'email_blocked', 'viewed', 'opened', 'consented', 'signed', 'reminded', 'paper_requested',
                                     'expired', 'downloaded', 'tamper_detected')),
  at timestamptz not null default now(),
  ip text check (char_length(ip) <= 100),
  user_agent text check (char_length(user_agent) <= 400),
  email text check (char_length(email) <= 320), -- the address the link went to
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 2048), -- codes, versions, hex hashes
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, signer_id) references public.signing_signers (client_id, id) on delete cascade
);
create index signing_events_signer_idx on public.signing_events (client_id, signer_id, at);

-- Which signer a message went to (signing_message_finish records it on that signer). Private: nothing reads it but these functions.
create table private.signing_messages (
  message_id bigint primary key references public.messages (id) on delete cascade,
  signer_id bigint not null references public.signing_signers (id) on delete cascade
);
create index signing_messages_signer_idx on private.signing_messages (signer_id);
revoke all on private.signing_messages from public, anon, authenticated, service_role;

create trigger set_updated_at before update on public.signing_requests for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.signing_signers for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.signing_events for each row execute function private.set_updated_at();

alter table public.signing_requests enable row level security;
alter table public.signing_signers enable row level security;
alter table public.signing_events enable row level security;
revoke all on public.signing_requests, public.signing_signers, public.signing_events from anon, authenticated, service_role;
grant select on public.signing_requests, public.signing_signers, public.signing_events to authenticated;
grant select, insert, update, delete on public.signing_requests, public.signing_signers to service_role;
grant select on public.signing_events to service_role; -- append-only: the functions below write it
create policy signing_requests_select on public.signing_requests for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy signing_signers_select on public.signing_signers for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy signing_events_select on public.signing_events for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- helpers (no API role may call them)

-- One event of a signer.
create function private.signing_event(p_client_id bigint, p_signer_id bigint, p_kind text, p_ip text, p_user_agent text, p_email text,
                                      p_detail jsonb default '{}') returns void
language sql set search_path = ''
as $$
  insert into public.signing_events (client_id, signer_id, kind, ip, user_agent, email, detail)
  values (p_client_id, p_signer_id, p_kind, left(p_ip, 100), left(p_user_agent, 400), p_email, coalesce(p_detail, '{}'));
$$;

-- A line on the contact's timeline ({"signing_id": n, "event": ...}; Task 84b says it in words). Nothing when the contact is gone.
create function private.signing_timeline(p_request public.signing_requests, p_event text, p_actor uuid) returns void
language sql set search_path = ''
as $$
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  select p_request.client_id, p_request.contact_id, p_request.opportunity_id, 'system',
         jsonb_build_object('signing_id', p_request.id, 'event', p_event), p_actor
  where p_request.contact_id is not null;
$$;

-- document.sent / viewed / signed for the engine: its subject is the deal, else the contact (Task 84b adds them to the catalog).
create function private.signing_emit(p_request public.signing_requests, p_kind text) returns void
language sql set search_path = ''
as $$
  select private.engine_emit(p_request.client_id, p_kind, case when p_request.opportunity_id is not null then 'opportunity' else 'contact' end,
                             coalesce(p_request.opportunity_id, p_request.contact_id), p_request.contact_id,
                             jsonb_build_object('match', '{}'::jsonb, 'signing_id', p_request.id))
  where coalesce(p_request.opportunity_id, p_request.contact_id) is not null;
$$;

-- An alert in the app to the member who sent the request, while they still reach the client (notification_add checks that).
create function private.signing_alert(p_request public.signing_requests, p_text text, p_event text) returns void
language sql set search_path = ''
as $$
  select public.notification_add(p_request.client_id, p_request.sent_by, p_text,
                                 case when p_request.contact_id is not null then '/clients/' || p_request.client_id || '/contacts/' || p_request.contact_id end,
                                 'signing:' || p_request.id || ':' || p_event)
  where p_request.sent_by is not null;
$$;

-- The signer row of this client, locked, with SG005 unless its link is open: status sent, viewed or consented, not past its date, and
-- the client not in Deleted.
create function private.signing_open(p_client_id bigint, p_signer_id bigint) returns public.signing_signers
language plpgsql set search_path = ''
as $$
declare
  s public.signing_signers;
begin
  select * into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id for update;
  if s.id is null or s.status not in ('sent', 'viewed', 'consented') or s.expires_at <= now()
     or exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  return s;
end;
$$;

-- The first view: the signer and its request become viewed, with an event, a timeline line and document.viewed. Later views write nothing.
create function private.signing_view(s public.signing_signers, p_ip text, p_user_agent text) returns public.signing_signers
language plpgsql set search_path = ''
as $$
declare
  r public.signing_requests;
begin
  if s.status <> 'sent' then
    return s;
  end if;
  update public.signing_signers x set status = 'viewed' where x.id = s.id returning * into s;
  update public.signing_requests x set status = 'viewed' where x.id = s.request_id and x.status = 'sent';
  select * into r from public.signing_requests x where x.id = s.request_id;
  perform private.signing_event(s.client_id, s.id, 'viewed', p_ip, p_user_agent, s.email);
  perform private.signing_timeline(r, 'viewed', null);
  perform private.signing_emit(r, 'document.viewed');
  return s;
end;
$$;

revoke execute on function private.signing_event(bigint, bigint, text, text, text, text, jsonb), private.signing_timeline(public.signing_requests, text, uuid),
  private.signing_emit(public.signing_requests, text), private.signing_alert(public.signing_requests, text, text), private.signing_open(bigint, bigint),
  private.signing_view(public.signing_signers, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- sending (members who reach the client)

create function public.signing_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_title text, p_source text,
  p_document_id bigint, p_original_sha256 bytea, p_page_count int, p_token_hash bytea, p_expires_at timestamptz, p_remind_every_days int,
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
  if not exists (select 1 from public.vault_documents d
                 where d.id = p_document_id and d.client_id = p_client_id and d.class = 'contract' and d.status = 'stored' and d.mime = 'application/pdf') then
    raise exception 'not a stored contract of this client' using errcode = 'SG002';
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
  insert into public.signing_signers (client_id, request_id, name, email, token_hash, expires_at)
  values (p_client_id, r.id, left(nullif(btrim(concat_ws(' ', nullif(btrim(k.first_name), ''), nullif(btrim(k.last_name), ''))), ''), 200), btrim(k.email),
          p_token_hash, p_expires_at)
  returning id into v_signer;
  perform private.signing_event(p_client_id, v_signer, 'sent', null, null, btrim(k.email));
  perform private.signing_timeline(r, 'sent', (select auth.uid()));
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  perform private.audit(v_agency, p_client_id, 'signing.sent', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', v_signer, 'document_id', p_document_id), (select auth.uid()));
  return r.id;
end;
$$;
revoke execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, bytea, timestamptz, int, boolean) from public, anon;
grant execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, bytea, timestamptz, int, boolean) to authenticated;

-- Send again: a new token (the old one stops working), the contact's current email stored on the signer and recorded on a sent event
-- (M10). An expired link opens again; a signed one or one turned to paper cannot (SG005). Returns the signer's id.
create function public.signing_renew(p_client_id bigint, p_request_id bigint, p_token_hash bytea, p_expires_at timestamptz) returns bigint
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
  set token_hash = p_token_hash, expires_at = p_expires_at, email = v_email, status = case when x.status = 'expired' then 'sent' else x.status end
  where x.id = s.id;
  update public.signing_requests x set status = 'sent' where x.id = r.id and x.status = 'expired';
  perform private.signing_event(p_client_id, s.id, 'sent', null, null, v_email);
  perform private.audit(c.agency_id, p_client_id, 'signing.link_renewed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return s.id;
end;
$$;
revoke execute on function public.signing_renew(bigint, bigint, bytea, timestamptz) from public, anon;
grant execute on function public.signing_renew(bigint, bigint, bytea, timestamptz) to authenticated;

-- ---------------------------------------------------------------- the signer link's steps (service role, after the token resolved)

create function public.signing_viewed(p_client_id bigint, p_signer_id bigint, p_ip text, p_user_agent text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.signing_view(private.signing_open(p_client_id, p_signer_id), p_ip, p_user_agent);
end;
$$;

-- Consent to electronic records for this document (per document, §7001(c)): the disclosure's version and the SHA-256 of its text.
create function public.signing_consent(p_client_id bigint, p_signer_id bigint, p_disclosure_version int, p_disclosure_sha256 bytea, p_ip text,
                                       p_user_agent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
begin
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

-- Starts the signed copy: a pending contract (source signing, no user) on the request's contact and deal, its wrapped key and an upload
-- log row. The route seals the PDF under documentContext(id, 'contract') and puts it at storage_path.
create function public.signing_document_begin(p_client_id bigint, p_signer_id bigint, p_size int, p_wrapped_key bytea, p_kek_version text)
returns table (id bigint, storage_path text)
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
  v_n bigint;
  v_doc public.vault_documents;
begin
  select * into r from public.signing_requests x where x.id = s.request_id;
  select count(*) + 1 into v_n
  from public.vault_documents d
  where d.client_id = p_client_id and d.class = 'contract'
    and case when r.opportunity_id is not null then d.opportunity_id = r.opportunity_id
             when r.contact_id is not null then d.contact_id = r.contact_id
             else d.contact_id is null and d.opportunity_id is null end;
  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  values (p_client_id, r.contact_id, r.opportunity_id, 'contract', 'contract-' || v_n || '.pdf', 'application/pdf', p_size, 'pending', 'signing',
          p_client_id || '/' || gen_random_uuid())
  returning * into v_doc;
  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) values (p_client_id, v_doc.id, p_wrapped_key, p_kek_version);
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, 'document', v_doc.id, 'upload');
  return query select v_doc.id, v_doc.storage_path;
end;
$$;

-- Signs: the signer row is locked (signing_open), so a second completion waits and then gets SG005 (M9). SG003 without a consented event.
-- The signed copy (begun above) is stored, the signer keeps the name, method and time, and the link stays open 90 days [A] in copy mode
-- (I4). document.signed for the engine, an alert to the sender, and an audit row with ids only and no actor (the signer is no user).
create function public.signing_complete(p_client_id bigint, p_signer_id bigint, p_method text, p_signed_name text, p_signed_document_id bigint,
                                        p_signed_sha256 bytea, p_ip text, p_user_agent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
begin
  if not exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'consented') then
    raise exception 'Tick the box to agree to sign electronically first.' using errcode = 'SG003';
  end if;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where d.id = p_signed_document_id and d.client_id = p_client_id and d.status = 'pending' and d.class = 'contract' and d.source = 'signing';
  if not found then
    raise exception 'not a signed copy begun for this link' using errcode = '22023';
  end if;
  update public.signing_signers x
  set status = 'signed', signed_name = btrim(p_signed_name), method = p_method, signed_at = now(), expires_at = now() + interval '90 days'
  where x.id = s.id;
  update public.signing_requests x
  set status = 'signed', signed_document_id = p_signed_document_id, signed_sha256 = p_signed_sha256, signed_at = now()
  where x.id = s.request_id
  returning * into r;
  perform private.signing_event(p_client_id, s.id, 'signed', p_ip, p_user_agent, s.email,
                                jsonb_build_object('method', p_method, 'signed_sha256', encode(p_signed_sha256, 'hex')));
  perform private.signing_timeline(r, 'signed', null);
  perform private.signing_emit(r, 'document.signed');
  perform private.signing_alert(r, left(coalesce(s.name, s.email, 'The signer') || ' signed "' || r.title || '".', 300), 'signed');
  perform private.audit(c.agency_id, p_client_id, 'signing.signed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'document_id', p_signed_document_id), null)
  from public.clients c where c.id = p_client_id;
end;
$$;

-- "Ask for paper instead": the link stops working, reminders stop (they are for open signers only), and the sender is told.
create function public.signing_paper_requested(p_client_id bigint, p_signer_id bigint, p_ip text, p_user_agent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
begin
  update public.signing_signers x set status = 'paper_requested' where x.id = s.id;
  update public.signing_requests x set status = 'paper_requested' where x.id = s.request_id returning * into r;
  perform private.signing_event(p_client_id, s.id, 'paper_requested', p_ip, p_user_agent, s.email);
  perform private.signing_timeline(r, 'paper_requested', null);
  perform private.signing_alert(r, left(coalesce(s.name, s.email, 'The signer') || ' asked for "' || r.title || '" on paper.', 300), 'paper');
end;
$$;

-- What the routes note about a link: opened (the document fetched before signing) and downloaded (the signed copy), each at most once an
-- hour [A] per signer; tamper_detected (the signed copy no longer matches its hash) every time, audited. Returns whether a row was written.
create function public.signing_event_note(p_client_id bigint, p_signer_id bigint, p_kind text, p_ip text, p_user_agent text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers;
begin
  if p_kind is null or p_kind not in ('opened', 'downloaded', 'tamper_detected') then
    raise exception 'not a link note' using errcode = '22023';
  end if;
  select * into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id for update;
  if s.id is null then
    return false;
  end if;
  if p_kind <> 'tamper_detected'
     and exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = p_kind and e.at > now() - interval '1 hour') then
    return false;
  end if;
  perform private.signing_event(p_client_id, s.id, p_kind, p_ip, p_user_agent, s.email);
  if p_kind = 'tamper_detected' then
    perform private.audit(c.agency_id, p_client_id, 'signing.tamper_detected', 'signing_request', s.request_id::text, null,
                          jsonb_build_object('signer_id', s.id), null)
    from public.clients c where c.id = p_client_id;
  end if;
  return true;
end;
$$;

-- The key of a contract, for the server to open it (C1): a contract of this client that is a document of one of its signing requests (the
-- signer link and staff reads, p_actor the member or null), or the member's own upload of the last 24 hours [A] that is on no request yet
-- (sending it). Anything else is SG002. A member must still reach the client. Every read writes a vault_access_log row.
create function public.signing_document_key(p_client_id bigint, p_document_id bigint, p_actor uuid)
returns table (storage_path text, wrapped_key text, kek_version text)
language plpgsql security definer set search_path = ''
as $$
declare
  d public.vault_documents;
  v_on_request boolean;
begin
  select * into d from public.vault_documents x where x.id = p_document_id and x.client_id = p_client_id and x.class = 'contract';
  v_on_request := exists (select 1 from public.signing_requests r
                          where r.client_id = p_client_id and (r.original_document_id = p_document_id or r.signed_document_id = p_document_id));
  if d.id is null or d.status = 'disposed'
     or (p_actor is not null and p_client_id not in (select private.client_ids_of(p_actor)))
     or not (v_on_request
             or (d.status = 'stored' and d.source = 'staff' and d.uploaded_by = p_actor and d.created_at > now() - interval '24 hours')) then
    raise exception 'Choose a PDF saved as a contract for this client.' using errcode = 'SG002';
  end if;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, p_actor, 'document', d.id, 'download');
  return query select d.storage_path, encode(v.wrapped_key, 'base64'), v.kek_version from private.vault_secrets v where v.document_id = d.id;
end;
$$;

-- ---------------------------------------------------------------- email (service role)

-- One email to the signer through the send gate (email, transactional, content class document). A request or reminder needs an open link,
-- the completion email a signed one. Go: a sending message (the EN14 trigger stores the subject and body with the link masked) and the
-- address. A hold (CLOSED_DAY, ZONE_NEEDED, GATE_ERROR) or a block writes email_blocked with its code and sends nothing (M2).
create function public.signing_message_begin(p_client_id bigint, p_signer_id bigint, p_kind text, p_subject text, p_body text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers;
  r public.signing_requests;
  v_gate jsonb;
  v_message bigint;
begin
  if p_kind is null or p_kind not in ('signing_request', 'signing_reminder', 'signing_done') then
    raise exception 'not a signing email' using errcode = '22023';
  end if;
  if p_kind = 'signing_done' then
    select * into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id and x.status = 'signed';
    if s.id is null then
      raise exception 'This document can no longer be signed.' using errcode = 'SG005';
    end if;
  else
    s := private.signing_open(p_client_id, p_signer_id);
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id;
  if r.contact_id is null or s.email is null then
    v_gate := '{"decision": "block", "reason": "NO_EMAIL"}';
  else
    perform pg_advisory_xact_lock(hashtextextended('send:' || r.contact_id, 0));
    v_gate := private.send_gate(p_client_id, r.contact_id, 'email', 'transactional', null, p_kind, 'document', false, now());
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    perform private.signing_event(p_client_id, s.id, 'email_blocked', null, null, s.email, jsonb_build_object('code', v_gate ->> 'reason'));
    return jsonb_build_object('go', false, 'decision', v_gate ->> 'decision', 'reason', v_gate ->> 'reason');
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, r.contact_id, 'email', 'out', 'transactional', p_kind, 'sending',
          (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id), p_subject, p_body)
  returning id into v_message;
  insert into private.signing_messages (message_id, signer_id) values (v_message, s.id);
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', s.email);
end;
$$;

-- The provider's answer: sent (email_sent on the signer; a reminder also counts as reminded; the signer's first email_sent emits
-- document.sent, M2), or failed with its code (email_blocked).
create function public.signing_message_finish(p_client_id bigint, p_message_id bigint, p_provider_id text, p_error_code text) returns void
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

-- The reminders due, claimed (last_reminded_at = now) so each goes once, for the tick (Task 84b), across clients (ruling 53), clients in
-- Deleted left out. An open signer whose request email went out is due every remind_every_days days after the later of the send and the
-- last reminder, at most 3 [A] times; one whose request email was held (an email_blocked and no email_sent yet) is due on the next sweep,
-- then hourly [A] (the tick sends it the request again, M2); one with neither, after 15 minutes [A] (the send action's own email had its
-- chance first).
create function public.signing_due_reminders(p_limit int) returns table (client_id bigint, signer_id bigint)
language sql security definer set search_path = ''
as $$
  with due as (
    select s.id, exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent') as emailed
    from public.signing_signers s
    join public.signing_requests r on r.id = s.request_id
    join public.clients c on c.id = s.client_id
    where s.status in ('sent', 'viewed', 'consented') and s.expires_at > now() and c.deleted_at is null and r.remind_every_days > 0
      and case when exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent')
               then s.reminders_sent < 3 and coalesce(s.last_reminded_at, r.sent_at) + make_interval(days => r.remind_every_days) <= now()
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

revoke execute on function public.signing_viewed(bigint, bigint, text, text), public.signing_consent(bigint, bigint, int, bytea, text, text),
  public.signing_document_begin(bigint, bigint, int, bytea, text), public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text),
  public.signing_paper_requested(bigint, bigint, text, text), public.signing_event_note(bigint, bigint, text, text, text),
  public.signing_document_key(bigint, bigint, uuid), public.signing_message_begin(bigint, bigint, text, text, text),
  public.signing_message_finish(bigint, bigint, text, text), public.signing_due_reminders(int)
  from public, anon, authenticated;
grant execute on function public.signing_viewed(bigint, bigint, text, text), public.signing_consent(bigint, bigint, int, bytea, text, text),
  public.signing_document_begin(bigint, bigint, int, bytea, text), public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text),
  public.signing_paper_requested(bigint, bigint, text, text), public.signing_event_note(bigint, bigint, text, text, text),
  public.signing_document_key(bigint, bigint, uuid), public.signing_message_begin(bigint, bigint, text, text, text),
  public.signing_message_finish(bigint, bigint, text, text), public.signing_due_reminders(int)
  to service_role;

-- ---------------------------------------------------------------- expiry

-- Open signers past their date become expired, with an event and a timeline line; their requests too. Signed copies (copy mode) and
-- paper requests are not touched (I4); clients in Deleted are skipped (EN100, M5).
create function private.signing_expire() returns void
language plpgsql set search_path = ''
as $$
declare
  s public.signing_signers;
  r public.signing_requests;
begin
  for s in
    update public.signing_signers x set status = 'expired'
    from public.clients c
    where c.id = x.client_id and c.deleted_at is null and x.status in ('sent', 'viewed', 'consented') and x.expires_at <= now()
    returning x.*
  loop
    update public.signing_requests y set status = 'expired' where y.id = s.request_id returning * into r;
    perform private.signing_event(s.client_id, s.id, 'expired', null, null, s.email);
    perform private.signing_timeline(r, 'expired', null);
  end loop;
end;
$$;
revoke execute on function private.signing_expire() from public, anon, authenticated, service_role;

select cron.schedule('signing-expire', '17 * * * *', 'select private.signing_expire()');

-- ---------------------------------------------------------------- Restore: no reminder for the time in Deleted

-- As in 20261012194253_client_trash_grants.sql (the newest), plus the open signers' last_reminded_at after the stale events.
create or replace function public.client_restore(p_client_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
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
  update public.signing_signers x set last_reminded_at = now() where x.client_id = p_client_id and x.status in ('sent', 'viewed', 'consented');

  perform private.audit(v_c.agency_id, v_c.id, 'client.restore', 'client', v_c.id::text, null, null, (select auth.uid()));
end;
$$;
revoke execute on function public.client_restore(bigint) from public, anon;
grant execute on function public.client_restore(bigint) to authenticated;

-- ---------------------------------------------------------------- masking a signing link (EN14)

-- As in 20261012201958_email_and_alerts.sql, with the signer link (/s/<43 characters>, Task 84a) masked like a document link, with a scheme
-- or without one. The same patterns as src/lib/automation/redact.ts, in the same order.
create or replace function private.redact_text(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.mask_sensitive(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(p_text,
      'https?://\S*/d/[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      'https?://\S*/p/[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      'https?://\S*/s/[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)d(?:/|%2f)[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)p(?:/|%2f)[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)s(?:/|%2f)[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      'https?://\S*/u/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      'https?://\S*/r/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)u(?:/|%2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)r(?:/|%2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'));
$$;
revoke execute on function private.redact_text(text) from public, anon, authenticated, service_role;

-- As in 20261011050739_engine_events.sql, with the quick check also looking for a signer link.
create or replace function private.redact_json(p_value jsonb) returns jsonb
language plpgsql immutable parallel safe set search_path = ''
as $$
begin
  if private.sensitive_kind(p_value::text) is null and p_value::text !~* '(?:/|%2f)[dps](?:/|%2f)[A-Za-z0-9_-]{43}' then
    return p_value;
  end if;
  return case jsonb_typeof(p_value)
    when 'string' then to_jsonb(private.redact_text(p_value #>> '{}'))
    when 'object' then (select coalesce(jsonb_object_agg(x.k, private.redact_json(x.v)), '{}'::jsonb) from jsonb_each(p_value) as x (k, v))
    when 'array' then (select coalesce(jsonb_agg(private.redact_json(x.v) order by x.i), '[]'::jsonb)
                       from jsonb_array_elements(p_value) with ordinality as x (v, i))
    else p_value
  end;
end;
$$;
revoke execute on function private.redact_json(jsonb) from public, anon, authenticated, service_role;
