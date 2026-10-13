-- Automation engine Task 85a: Documents & Contracts with several signers in order, decline, void and in-person signing (Rulings EN122,
-- EN151). Earlier migrations stay as committed; every function changed here is re-created from its newest body (named above each), with its
-- grants restated; a changed signature is dropped and created again, so no overload is left.
--  * Signers sign one at a time, positions 1 to 10 [A]. Only the first gets a link at send; the rest wait (no link: token_hash and expires_at
--    null) until the one before signs, when signing_complete gives the next one the link the server made (p_next_token_hash), for the
--    request's expires_in_days. A signer is the request's contact, a team member (name and email read from their account here; SG012 when
--    they no longer reach the client) or a name and an email. document.signed fires once, after the last signer.
--  * Each signer keeps their name, method, time and, for a drawn signature, the PNG sealed in the vault (class contract, source signing,
--    signing_document_begin with p_mime image/png, C3), so the last signer's route can print every signature on the signed copy.
--  * Stopping: a void (the sender, owners and admins; signing_void), a decline or a paper request (the signer whose turn it is) ends the
--    request for everyone. Every link dies (token_hash null). Signers who had already signed keep their signature record; the one who
--    acted is declined or paper_requested; every other signer becomes voided ("Stopped"), so nobody is recorded as declining who did not.
--    Reasons pass private.redact_text (M12). The cancelled email (signing_message_begin 'signing_cancelled') goes to signers who had a link.
--  * In person: a member hosts the signer whose turn it is on their own device (signing_in_person_start: 15 minutes [A], one use, never a
--    member signer, SG011). The member's call stores a hash nobody holds; the server issues the token (signing_in_person_issue), as with
--    every link (EN153: no member-callable function takes a token hash). While the session lasts, the signer's acts carry
--    {"in_person": true, "host": <member>} on their events (private.signing_event).
--  * Emails: signing_message_begin adds signing_turn (the next signer's link) and signing_cancelled; a signer who is not the contact (a team
--    member, or a name and an email) is not passed through the contact's send gate (only a counsel hold stops it). The signed copy goes to
--    every signer once all have signed; signing_issue_copy_token gives an earlier signer a fresh link to it (EN152).
--  * Carries from the Task 84b re-review: B1 the one-day guard of signing_due_reminders applies to reminders only (a held request email is
--    still tried in the link's last day); a permanent provider refusal (signing_message_finish p_permanent) is a block, never tried again,
--    a passing one a hold; whether the request email went is read since the signer's latest link (sent or link_sent), so after a Send again
--    whose email was held the tick sends the request again, never a reminder. Reminders go only to the signer whose turn it is.
-- Error codes: SG009 not this signer's turn; SG011 a team member signs from their own link; SG012 the team member no longer reaches the
-- client; CR007 voiding by staff who did not send; 22023 for malformed signers.

-- ---------------------------------------------------------------- tables

alter table public.signing_signers drop constraint signing_signers_position_check;
alter table public.signing_signers add constraint signing_signers_position_check check (position between 1 and 10);
alter table public.signing_signers drop constraint signing_signers_request_id_position_key;
alter table public.signing_signers add constraint signing_signers_client_id_request_id_position_key unique (client_id, request_id, position);
alter table public.signing_signers alter column token_hash drop not null, alter column expires_at drop not null;
alter table public.signing_signers drop constraint signing_signers_status_check;
alter table public.signing_signers add constraint signing_signers_status_check
  check (status in ('waiting', 'sent', 'viewed', 'consented', 'signed', 'declined', 'voided', 'paper_requested', 'expired'));
alter table public.signing_signers
  add column role text check (char_length(role) between 1 and 60 and role !~ '[[:cntrl:]]'),
  add column contact_id bigint,
  add column user_id uuid, -- a team member countersigner; no foreign key: the record outlives the account
  add column declined_reason text check (char_length(declined_reason) <= 500),
  add column in_person_token_hash bytea unique check (octet_length(in_person_token_hash) = 32),
  add column in_person_expires_at timestamptz,
  add column in_person_host uuid,
  add column signature_document_id bigint,
  add foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  add foreign key (client_id, signature_document_id) references public.vault_documents (client_id, id);
create index signing_signers_contact_idx on public.signing_signers (client_id, contact_id);
create index signing_signers_signature_idx on public.signing_signers (client_id, signature_document_id);
-- the one signer of a request sent before this was its contact
update public.signing_signers s set contact_id = r.contact_id
from public.signing_requests r
where r.id = s.request_id and s.contact_id is null and r.contact_id is not null;

alter table public.signing_requests drop constraint signing_requests_status_check;
alter table public.signing_requests add constraint signing_requests_status_check
  check (status in ('sent', 'viewed', 'partly_signed', 'signed', 'declined', 'voided', 'paper_requested', 'expired'));
alter table public.signing_requests
  add column voided_reason text check (char_length(voided_reason) <= 500),
  add column expires_in_days int not null default 30 check (expires_in_days between 1 and 60); -- each next signer's link lasts this long (I22)

alter table public.signing_events drop constraint signing_events_kind_check;
alter table public.signing_events add constraint signing_events_kind_check
  check (kind in ('sent', 'link_sent', 'email_sent', 'email_blocked', 'email_unknown', 'viewed', 'opened', 'consented', 'signed', 'reminded',
                  'paper_requested', 'declined', 'voided', 'in_person_started', 'fields_filled', 'expired', 'downloaded', 'tamper_detected'));

-- ---------------------------------------------------------------- helpers

-- As in 20261013144804_signing.sql (its only body), plus, for the signer's own acts while an in-person session lasts, {"in_person": true,
-- "host": <member>} (the signer link refuses the emailed token meanwhile, so only the device in hand acts).
create or replace function private.signing_event(p_client_id bigint, p_signer_id bigint, p_kind text, p_ip text, p_user_agent text, p_email text,
                                                 p_detail jsonb default '{}') returns void
language sql set search_path = ''
as $$
  insert into public.signing_events (client_id, signer_id, kind, ip, user_agent, email, detail)
  values (p_client_id, p_signer_id, p_kind, left(p_ip, 100), left(p_user_agent, 400), p_email,
          coalesce(p_detail, '{}')
          || coalesce((select jsonb_build_object('in_person', true, 'host', s.in_person_host) from public.signing_signers s
                       where s.id = p_signer_id and p_kind in ('viewed', 'opened', 'consented', 'signed', 'declined', 'paper_requested')
                         and s.in_person_token_hash is not null and s.in_person_expires_at > now() and s.in_person_host is not null), '{}'));
$$;
revoke execute on function private.signing_event(bigint, bigint, text, text, text, text, jsonb) from public, anon, authenticated, service_role;

-- As in 20261013144804_signing.sql (its only body), with SG009 for a signer still waiting for their turn.
create or replace function private.signing_open(p_client_id bigint, p_signer_id bigint) returns public.signing_signers
language plpgsql set search_path = ''
as $$
declare
  s public.signing_signers;
begin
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
$$;
revoke execute on function private.signing_open(bigint, bigint) from public, anon, authenticated, service_role;

-- Every link of the request dies; signers who had not signed, but for p_except (the one who declined or asked for paper), become voided.
create function private.signing_stop(p_request_id bigint, p_except bigint) returns void
language sql set search_path = ''
as $$
  update public.signing_signers x
  set status = case when x.status = 'signed' then 'signed' else 'voided' end, token_hash = null, in_person_token_hash = null, in_person_expires_at = null
  where x.request_id = p_request_id and x.id is distinct from p_except;
$$;
revoke execute on function private.signing_stop(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- sending to several signers

drop function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean);

-- As in 20261013154314_signing_fixes.sql (the newest), with p_signers: null is the contact signing alone (as before); else 1 to 10
-- [{"position", "role", "signer": "contact" | {"user_id"} | {"name", "email"}}] (rolesSchema in src/lib/signing/signers.ts, checked here
-- again): positions 1 to n with no gap, at most one the contact. The first gets the link (a hash nobody holds until the server issues it);
-- the rest wait. A team member's name and email are read from their account (SG012 when they no longer reach the client). SG001 for a
-- signer with no email. The request keeps the link length asked for (expires_in_days, each next signer's).
create function public.signing_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_title text, p_source text,
  p_document_id bigint, p_original_sha256 bytea, p_page_count int, p_expires_at timestamptz, p_remind_every_days int,
  p_not_excluded boolean, p_signers jsonb default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  k public.contacts;
  r public.signing_requests;
  v_signers jsonb := coalesce(p_signers, '[{"position": 1, "role": null, "signer": "contact"}]');
  v_n int;
  v_entry jsonb;
  v_who jsonb;
  v_position int;
  v_user uuid;
  v_name text;
  v_email text;
  v_signer bigint;
  v_first bigint;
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
  -- the signers: 1 to 10, numbered 1 to n with no gap, each with a role in words (when given), at most one the contact
  if jsonb_typeof(v_signers) is distinct from 'array' or jsonb_array_length(v_signers) not between 1 and 10 then
    raise exception 'one to ten signers' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(v_signers);
  if (select count(distinct (e ->> 'position')::int) from jsonb_array_elements(v_signers) e
      where jsonb_typeof(e -> 'position') = 'number' and e ->> 'position' ~ '^[0-9]{1,2}$' and (e ->> 'position')::int between 1 and v_n) <> v_n then
    raise exception 'number the signers 1 to n with no gap' using errcode = '22023';
  end if;
  if p_signers is not null and exists (select 1 from jsonb_array_elements(v_signers) e
                                       where jsonb_typeof(e -> 'role') is distinct from 'string' or char_length(btrim(e ->> 'role')) not between 1 and 60
                                          or e ->> 'role' ~ '[[:cntrl:]]') then
    raise exception 'each signer needs a role' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_array_elements(v_signers) e where e -> 'signer' = '"contact"') > 1 then
    raise exception 'at most one signer is the contact' using errcode = '22023';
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
                                       remind_every_days, sent_by, expires_in_days)
  values (p_client_id, p_contact_id, p_opportunity_id, btrim(p_title), p_source, p_document_id, p_original_sha256, p_page_count,
          p_remind_every_days, (select auth.uid()), greatest(1, least(60, floor(extract(epoch from p_expires_at - now()) / 86400)::int)))
  returning * into r;
  for v_entry in select e from jsonb_array_elements(v_signers) e order by (e ->> 'position')::int loop
    v_who := v_entry -> 'signer';
    v_position := (v_entry ->> 'position')::int;
    v_user := null;
    if v_who = '"contact"' then
      v_name := left(nullif(btrim(concat_ws(' ', nullif(btrim(k.first_name), ''), nullif(btrim(k.last_name), ''))), ''), 200);
      v_email := nullif(btrim(k.email), '');
      if v_email is null then
        raise exception 'This contact has no email address.' using errcode = 'SG001';
      end if;
    elsif jsonb_typeof(v_who) = 'object' and v_who ? 'user_id' and (select count(*) from jsonb_object_keys(v_who)) = 1 then
      if v_who ->> 'user_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'not a team member' using errcode = '22023';
      end if;
      v_user := (v_who ->> 'user_id')::uuid;
      if p_client_id not in (select private.client_ids_of(v_user)) then
        raise exception 'This team member no longer works on this client.' using errcode = 'SG012';
      end if;
      select nullif(btrim(u.email), ''), left(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 200) into v_email, v_name
      from auth.users u where u.id = v_user;
      if v_name ~ '[[:cntrl:]]' then
        v_name := null;
      end if;
      if v_email is null then
        raise exception 'This team member has no email address.' using errcode = 'SG001';
      end if;
    elsif jsonb_typeof(v_who) = 'object' and v_who ? 'name' and v_who ? 'email' and (select count(*) from jsonb_object_keys(v_who)) = 2 then
      v_name := nullif(btrim(v_who ->> 'name'), '');
      v_email := nullif(btrim(v_who ->> 'email'), '');
      if v_name is null or char_length(v_name) > 200 or v_name ~ '[[:cntrl:]]' then
        raise exception 'a signer needs a name' using errcode = '22023';
      end if;
      if v_email is null then
        raise exception 'This signer has no email address.' using errcode = 'SG001';
      end if;
      if char_length(v_email) > 320 or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$' then
        raise exception 'not an email address' using errcode = '22023';
      end if;
    else
      raise exception 'not a signer' using errcode = '22023';
    end if;
    -- C1: the first link is a hash nobody holds until the server issues it (signing_issue_token); the rest wait with none
    insert into public.signing_signers (client_id, request_id, position, role, contact_id, user_id, name, email, token_hash, expires_at, status)
    values (p_client_id, r.id, v_position, nullif(btrim(v_entry ->> 'role'), ''), case when v_who = '"contact"' then k.id end, v_user, v_name, v_email,
            case when v_position = 1 then sha256(extensions.gen_random_bytes(32)) end, case when v_position = 1 then p_expires_at end,
            case when v_position = 1 then 'sent' else 'waiting' end)
    returning id into v_signer;
    if v_position = 1 then
      v_first := v_signer;
      perform private.signing_event(p_client_id, v_signer, 'sent', null, null, v_email);
    end if;
  end loop;
  perform private.signing_timeline(r, 'sent', (select auth.uid()));
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  perform private.audit(v_agency, p_client_id, 'signing.sent', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', v_first, 'document_id', p_document_id, 'signers', v_n), (select auth.uid()));
  return r.id;
end;
$$;
revoke execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb) from public, anon;
grant execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb) to authenticated;

-- As in 20261013154314_signing_fixes.sql (the newest), for the signer whose turn it is: the contact's current email, a team member's from
-- their account, else the address given at send; a request part signed stays partly_signed.
create or replace function public.signing_renew(p_client_id bigint, p_request_id bigint, p_expires_at timestamptz) returns bigint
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
$$;
revoke execute on function public.signing_renew(bigint, bigint, timestamptz) from public, anon;
grant execute on function public.signing_renew(bigint, bigint, timestamptz) to authenticated;

-- ---------------------------------------------------------------- signing in order (the service role, after the token resolved)

drop function public.signing_document_begin(bigint, bigint, int, bytea, text);

-- As in 20261013144804_signing.sql (its only body), with p_mime: the signed copy (application/pdf) or a drawn signature (image/png, C3).
create function public.signing_document_begin(p_client_id bigint, p_signer_id bigint, p_size int, p_wrapped_key bytea, p_kek_version text,
                                              p_mime text default 'application/pdf')
returns table (id bigint, storage_path text)
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
  v_n bigint;
  v_doc public.vault_documents;
begin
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
revoke execute on function public.signing_document_begin(bigint, bigint, int, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_document_begin(bigint, bigint, int, bytea, text, text) to service_role;

drop function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz);

-- As in 20261013162311_signing_staff.sql (the newest), for several signers in order: a waiting signer gets SG009 (private.signing_open).
-- Every signer keeps their name, method, time and, when drawn, their PNG (p_signature_document_id, begun with image/png, C3). After a signer
-- who is not last, the next one gets the server's link (p_next_token_hash) for the request's expires_in_days, with a link_sent event; the
-- request is partly_signed and nothing is emitted. After the last, the signed copy (p_signed_document_id, p_signed_sha256) is stored, every
-- signer's link turns to copy mode for 90 days [A] (I4), and document.signed is emitted (once). An in-person link is one use: cleared here.
create function public.signing_complete(p_client_id bigint, p_signer_id bigint, p_method text, p_signed_name text, p_signed_document_id bigint,
                                        p_signed_sha256 bytea, p_ip text, p_user_agent text, p_signed_at timestamptz,
                                        p_signature_document_id bigint default null, p_next_token_hash bytea default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
  n public.signing_signers;
  v_detail jsonb;
begin
  if p_signed_at is null or p_signed_at < now() - interval '10 minutes' or p_signed_at > now() + interval '1 minute' then
    raise exception 'not a signing time' using errcode = '22023';
  end if;
  if s.status <> 'consented' then
    raise exception 'Tick the box to agree to sign electronically first.' using errcode = 'SG003';
  end if;
  if p_method is null or p_method not in ('typed', 'drawn') then
    raise exception 'not a signing method' using errcode = '22023';
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id for update;
  if r.status not in ('sent', 'viewed', 'partly_signed') then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  -- the drawing, kept (C3)
  if p_method = 'drawn' then
    update public.vault_documents d set status = 'stored', received_on = current_date
    where d.id = p_signature_document_id and d.client_id = p_client_id and d.status = 'pending' and d.class = 'contract' and d.source = 'signing'
      and d.mime = 'image/png';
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
revoke execute on function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea) from public, anon, authenticated;
grant execute on function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea) to service_role;

-- As in 20261013144804_signing.sql (its only body): a paper request from any signer ends the electronic request for everyone, like a
-- decline: every link dies, the others who had not signed are voided, the sender is told (the cancelled email is the route's).
create or replace function public.signing_paper_requested(p_client_id bigint, p_signer_id bigint, p_ip text, p_user_agent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
begin
  perform private.signing_event(p_client_id, s.id, 'paper_requested', p_ip, p_user_agent, s.email);
  update public.signing_signers x set status = 'paper_requested', token_hash = null, in_person_token_hash = null, in_person_expires_at = null where x.id = s.id;
  perform private.signing_stop(s.request_id, s.id);
  update public.signing_requests x set status = 'paper_requested' where x.id = s.request_id returning * into r;
  perform private.signing_timeline(r, 'paper_requested', null);
  perform private.signing_alert(r, left(coalesce(s.name, s.email, 'The signer') || ' asked for "' || r.title || '" on paper.', 300), 'paper');
end;
$$;
revoke execute on function public.signing_paper_requested(bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.signing_paper_requested(bigint, bigint, text, text) to service_role;

-- "Decline to sign" by the signer whose turn it is (SG009 otherwise): the request ends for everyone (the decliner declined with the reason,
-- masked, at most 500 characters; the others who had not signed voided; every link dead), the sender is alerted, document.declined is
-- emitted (once per request) and audited with ids only.
create function public.signing_decline(p_client_id bigint, p_signer_id bigint, p_reason text, p_ip text, p_user_agent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
begin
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
revoke execute on function public.signing_decline(bigint, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.signing_decline(bigint, bigint, text, text, text) to service_role;

-- Once everyone has signed, a fresh link to the signed copy for a signer (EN152: the earlier one stops working), for the email that
-- carries it. Copy mode only: SG005 before the last signature.
create function public.signing_issue_copy_token(p_client_id bigint, p_signer_id bigint, p_token_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  update public.signing_signers x set token_hash = p_token_hash
  from public.signing_requests r, public.clients c
  where x.id = p_signer_id and x.client_id = p_client_id and r.id = x.request_id and c.id = x.client_id
    and x.status = 'signed' and r.status = 'signed' and x.expires_at > now() and c.deleted_at is null;
  if not found then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
end;
$$;
revoke execute on function public.signing_issue_copy_token(bigint, bigint, bytea) from public, anon, authenticated;
grant execute on function public.signing_issue_copy_token(bigint, bigint, bytea) to service_role;

-- ---------------------------------------------------------------- void and in person (members who reach the client, MFA)

-- Void: the sender, or an owner or admin of the client's agency (CR007 otherwise), stops a request that is not signed or stopped yet
-- (SG005): every link dies, every signer who had not signed is voided, the reason is kept masked (M12). Audited with ids only.
create function public.signing_void(p_client_id bigint, p_request_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.signing_requests;
  s public.signing_signers;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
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
  for s in select * from public.signing_signers x where x.request_id = r.id order by x.position loop
    perform private.signing_event(p_client_id, s.id, 'voided', null, null, s.email);
  end loop;
  perform private.signing_stop(r.id, null);
  update public.signing_requests x set status = 'voided', voided_reason = left(nullif(btrim(private.redact_text(p_reason)), ''), 500)
  where x.id = r.id returning * into r;
  perform private.signing_timeline(r, 'voided', (select auth.uid()));
  perform private.audit(c.agency_id, p_client_id, 'signing.voided', 'signing_request', r.id::text, null, null, (select auth.uid()))
  from public.clients c where c.id = p_client_id;
end;
$$;
revoke execute on function public.signing_void(bigint, bigint, text) from public, anon;
grant execute on function public.signing_void(bigint, bigint, text) to authenticated;

-- In-person signing: the member hosts the signer whose turn it is (SG009) on their own device, for 15 minutes [A], once. Never a team
-- member signer (SG011: they sign from their own link), so the host is never the signer (I18). The member's call stores a hash nobody
-- holds; the server issues the token (signing_in_person_issue). Returns when the session ends.
create function public.signing_in_person_start(p_client_id bigint, p_signer_id bigint) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers;
  v_until timestamptz := now() + interval '15 minutes';
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  s := private.signing_open(p_client_id, p_signer_id);
  if s.user_id is not null then
    raise exception 'A team member signs from their own email link.' using errcode = 'SG011';
  end if;
  update public.signing_signers x
  set in_person_token_hash = sha256(extensions.gen_random_bytes(32)), in_person_expires_at = v_until, in_person_host = (select auth.uid())
  where x.id = s.id;
  perform private.signing_event(p_client_id, s.id, 'in_person_started', null, null, s.email,
                                jsonb_build_object('in_person', true, 'host', (select auth.uid())));
  perform private.audit(c.agency_id, p_client_id, 'signing.in_person_started', 'signing_request', s.request_id::text, null,
                        jsonb_build_object('signer_id', s.id), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_until;
end;
$$;
revoke execute on function public.signing_in_person_start(bigint, bigint) from public, anon;
grant execute on function public.signing_in_person_start(bigint, bigint) to authenticated;

-- The server's token for a started in-person session (the service role, right after signing_in_person_start). 22023 with no session.
create function public.signing_in_person_issue(p_client_id bigint, p_signer_id bigint, p_token_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  if s.in_person_host is null or s.in_person_expires_at is null or s.in_person_expires_at <= now() then
    raise exception 'no in-person signing was started' using errcode = '22023';
  end if;
  update public.signing_signers x set in_person_token_hash = p_token_hash where x.id = s.id;
end;
$$;
revoke execute on function public.signing_in_person_issue(bigint, bigint, bytea) from public, anon, authenticated;
grant execute on function public.signing_in_person_issue(bigint, bigint, bytea) to service_role;

-- ---------------------------------------------------------------- reading a signer's files

-- As in 20261013162311_signing_staff.sql (the newest), with a signer's drawn signature counted as a document of its request (C3: the last
-- signer's route reads every earlier drawing to print it).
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
                          where r.client_id = p_client_id and (r.original_document_id = p_document_id or r.signed_document_id = p_document_id))
                  or exists (select 1 from public.signing_signers s where s.client_id = p_client_id and s.signature_document_id = p_document_id);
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

-- ---------------------------------------------------------------- email

-- As in 20261013172607_signing_staff_fixes.sql (the newest), with two more kinds: signing_turn (the next signer's link, like a request)
-- and signing_cancelled (a signer who had a link, once the request was voided, declined or turned to paper). The signed copy email waits
-- for the last signature. A signer who is the contact goes through the contact's send gate; a team member or a name and an email are not
-- the contact, so only a counsel hold stops theirs (and nothing goes once the request's contact is deleted).
create or replace function public.signing_message_begin(p_client_id bigint, p_signer_id bigint, p_kind text, p_subject text, p_body text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers;
  r public.signing_requests;
  v_gate jsonb;
  v_message bigint;
begin
  if p_kind is null or p_kind not in ('signing_request', 'signing_reminder', 'signing_done', 'signing_turn', 'signing_cancelled') then
    raise exception 'not a signing email' using errcode = '22023';
  end if;
  if p_kind = 'signing_done' then
    select x.* into s from public.signing_signers x join public.signing_requests q on q.id = x.request_id
    where x.id = p_signer_id and x.client_id = p_client_id and x.status = 'signed' and q.status = 'signed';
    if s.id is null then
      raise exception 'This document can no longer be signed.' using errcode = 'SG005';
    end if;
  elsif p_kind = 'signing_cancelled' then
    select x.* into s from public.signing_signers x join public.signing_requests q on q.id = x.request_id
    where x.id = p_signer_id and x.client_id = p_client_id and q.status in ('declined', 'voided', 'paper_requested')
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
    v_gate := private.send_gate(p_client_id, s.contact_id, 'email', 'transactional', null, p_kind, 'document', false, now());
  elsif s.email is null or (s.user_id is null and r.contact_id is null) then
    v_gate := '{"decision": "block", "reason": "NO_EMAIL"}';
  elsif exists (select 1 from public.messaging_settings m where m.client_id = p_client_id and coalesce((m.holds ->> 'all')::boolean, false)) then
    v_gate := '{"decision": "block", "reason": "COUNSEL_HOLD"}';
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
$$;
revoke execute on function public.signing_message_begin(bigint, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.signing_message_begin(bigint, bigint, text, text, text) to service_role;

drop function public.signing_message_finish(bigint, bigint, text, text);

-- As in 20261013172607_signing_staff_fixes.sql (the newest), with p_permanent: a provider's refusal that never succeeds on a retry (a
-- refused or suppressed address) is a block, never tried again; any other refusal (a rate limit, a sign-in problem, the connection) a hold.
create function public.signing_message_finish(p_client_id bigint, p_message_id bigint, p_provider_id text, p_error_code text,
                                              p_permanent boolean default false) returns void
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
$$;
revoke execute on function public.signing_message_finish(bigint, bigint, text, text, boolean) from public, anon, authenticated;
grant execute on function public.signing_message_finish(bigint, bigint, text, text, boolean) to service_role;

-- As in 20261013172607_signing_staff_fixes.sql (the newest), with: the signer's latest link is its latest sent or link_sent event (the
-- next signer's turn starts there, not at the request's send); whether the request email went is read since that link (after a Send again
-- whose email was held, the request email goes again, never a reminder); the one-day guard for reminders only (B1: a held request email is
-- still tried in the link's last day); and only the signer whose turn it is (waiting signers have no link; a request stopped has none).
create or replace function public.signing_due_reminders(p_limit int) returns table (client_id bigint, signer_id bigint)
language sql security definer set search_path = ''
as $$
  with due as (
    select s.id, em.emailed
    from public.signing_signers s
    join public.signing_requests r on r.id = s.request_id
    join public.clients c on c.id = s.client_id
    cross join lateral (select max(e.at) as at from public.signing_events e where e.signer_id = s.id and e.kind in ('sent', 'link_sent')) l
    cross join lateral (select exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent' and e.at >= l.at) as emailed) em
    left join lateral (select e.kind, e.detail ->> 'decision' as decision from public.signing_events e
                       where e.signer_id = s.id and e.kind in ('email_sent', 'email_blocked', 'email_unknown') and e.at >= l.at
                       order by e.at desc, e.id desc limit 1) last on true
    where s.status in ('sent', 'viewed', 'consented') and s.expires_at > now() and c.deleted_at is null
      and r.status in ('sent', 'viewed', 'partly_signed')
      and not exists (select 1 from private.signing_messages g join public.messages m on m.id = g.message_id
                      where g.signer_id = s.id and m.status in ('sending', 'unknown')
                        and m.created_at >= l.at)
      and case when em.emailed
               then s.expires_at > now() + interval '1 day' and r.remind_every_days > 0 and s.reminders_sent < 3
                    and coalesce(s.last_reminded_at, l.at) + make_interval(days => r.remind_every_days) <= now()
               else coalesce(last.decision, 'hold') <> 'block'
                    and (s.last_reminded_at is null
                         or s.last_reminded_at <= now() - case when (select count(*) from public.signing_events e
                                                                     where e.signer_id = s.id and e.kind = 'email_blocked' and e.at >= l.at) < 24
                                                                then interval '1 hour' else interval '1 day' end)
                    and (l.at <= now() - interval '15 minutes' or last.kind = 'email_blocked') end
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

-- As in 20261013172607_signing_staff_fixes.sql (its only body), one row per request: the signer whose turn it is (the first who has not
-- signed and is not waiting; once all signed, the first), with its latest link a sent or link_sent event.
create or replace function public.signing_email_states(p_client_id bigint, p_request_ids bigint[])
returns table (request_id bigint, emailed boolean, last_kind text, last_code text, last_decision text)
language sql stable security invoker set search_path = ''
as $$
  select distinct on (s.request_id) s.request_id,
         exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent' and e.at >= l.at),
         last.kind, last.detail ->> 'code', last.detail ->> 'decision'
  from public.signing_signers s
  cross join lateral (select max(e.at) as at from public.signing_events e where e.signer_id = s.id and e.kind in ('sent', 'link_sent')) l
  left join lateral (select e.kind, e.detail from public.signing_events e
                     where e.signer_id = s.id and e.kind in ('email_sent', 'email_blocked', 'email_unknown') and e.at >= l.at
                     order by e.at desc, e.id desc limit 1) last on true
  where s.client_id = p_client_id and s.request_id = any (p_request_ids[1:500]) and s.status <> 'waiting'
  order by s.request_id, s.status = 'signed', s.position;
$$;
revoke execute on function public.signing_email_states(bigint, bigint[]) from public, anon;
grant execute on function public.signing_email_states(bigint, bigint[]) to authenticated;
