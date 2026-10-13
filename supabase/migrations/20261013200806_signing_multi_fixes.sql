-- Automation engine Task 85a, fix round 1 (task-85a-review.md). 20261013190247_signing_multi.sql stays as committed; every function changed
-- here is re-created from its body there (the newest), with its grants restated; a changed signature is dropped and created again.
--  * I1: a team member is never signed for in person, however they were entered: signing_in_person_start refuses (SG011) a signer whose
--    address is a member's of the client's agency, and signing_create refuses a team member entered by name and email (SG011: choose them
--    as a team member). private.signing_member_email says whether an address is a member's.
--  * M1: signing_in_person_issue takes the member who started the session (p_actor) and issues only to them; signing_in_person_cancel
--    clears a session whose token could not be issued, so the signer's own link works again at once.
--  * M2: a drawing signs only for a request of its contact and deal, and only once.
--  * M3: each person signs once: the same team member or the same address (case-insensitive, the contact's too) twice is refused (22023).
--  * M4: private.signing_stop writes a voided event on every signer it stops (a decline, a paper request, a void); signing_void no longer
--    writes its own.
--  * M5: a signer's drawing counts as a document of a request for the signer link only (p_actor null), never for a member's key read.
--  * M7: the signed-copy and cancelled emails go to no one of a client in Deleted.

-- ---------------------------------------------------------------- helpers

-- Whether an address is a member's of the client's agency (any role), case-insensitive (I1).
create function private.signing_member_email(p_client_id bigint, p_email text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from auth.users u
                 join public.agency_members m on m.user_id = u.id
                 join public.clients c on c.agency_id = m.agency_id
                 where c.id = p_client_id and lower(u.email) = lower(btrim(p_email)));
$$;
revoke execute on function private.signing_member_email(bigint, text) from public, anon, authenticated, service_role;

-- As in 20261013190247_signing_multi.sql (its only body), with a voided event on every signer it stops (M4).
create or replace function private.signing_stop(p_request_id bigint, p_except bigint) returns void
language sql set search_path = ''
as $$
  insert into public.signing_events (client_id, signer_id, kind, email)
  select x.client_id, x.id, 'voided', x.email from public.signing_signers x where x.request_id = p_request_id and x.id is distinct from p_except order by x.position;
  update public.signing_signers x
  set status = case when x.status = 'signed' then 'signed' else 'voided' end, token_hash = null, in_person_token_hash = null, in_person_expires_at = null
  where x.request_id = p_request_id and x.id is distinct from p_except;
$$;
revoke execute on function private.signing_stop(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- sending

-- As in 20261013190247_signing_multi.sql (its only body), with I1 and M3 above.
create or replace function public.signing_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_title text, p_source text,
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
      -- fix round 1 (I1): a team member is chosen as one, so they sign from their own link and are never signed for in person
      if private.signing_member_email(p_client_id, v_email) then
        raise exception 'Choose them as a team member: a team member signs from their own email link.' using errcode = 'SG011';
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
  -- fix round 1 (M3): each person signs once (the same team member, or the same address, the contact's too)
  if exists (select 1 from public.signing_signers x where x.request_id = r.id group by lower(x.email) having count(*) > 1)
     or exists (select 1 from public.signing_signers x where x.request_id = r.id and x.user_id is not null group by x.user_id having count(*) > 1) then
    raise exception 'each person signs once' using errcode = '22023';
  end if;
  perform private.signing_timeline(r, 'sent', (select auth.uid()));
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  perform private.audit(v_agency, p_client_id, 'signing.sent', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', v_first, 'document_id', p_document_id, 'signers', v_n), (select auth.uid()));
  return r.id;
end;
$$;
revoke execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb) from public, anon;
grant execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb) to authenticated;

-- ---------------------------------------------------------------- signing

-- As in 20261013190247_signing_multi.sql (its only body), with M2 above.
create or replace function public.signing_complete(p_client_id bigint, p_signer_id bigint, p_method text, p_signed_name text, p_signed_document_id bigint,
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
revoke execute on function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea) from public, anon, authenticated;
grant execute on function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea) to service_role;

-- ---------------------------------------------------------------- void and in person

-- As in 20261013190247_signing_multi.sql (its only body); the voided events come from private.signing_stop (M4).
create or replace function public.signing_void(p_client_id bigint, p_request_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.signing_requests;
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
  perform private.signing_stop(r.id, null); -- a voided event on every signer (fix round 1, M4)
  update public.signing_requests x set status = 'voided', voided_reason = left(nullif(btrim(private.redact_text(p_reason)), ''), 500)
  where x.id = r.id returning * into r;
  perform private.signing_timeline(r, 'voided', (select auth.uid()));
  perform private.audit(c.agency_id, p_client_id, 'signing.voided', 'signing_request', r.id::text, null, null, (select auth.uid()))
  from public.clients c where c.id = p_client_id;
end;
$$;
revoke execute on function public.signing_void(bigint, bigint, text) from public, anon;
grant execute on function public.signing_void(bigint, bigint, text) to authenticated;

-- As in 20261013190247_signing_multi.sql (its only body), with I1 above.
create or replace function public.signing_in_person_start(p_client_id bigint, p_signer_id bigint) returns timestamptz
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
  -- fix round 1 (I1): nor anyone whose address is a member's (entered by name and email, or a contact who is one), the host included
  if s.user_id is not null or private.signing_member_email(p_client_id, s.email) then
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

drop function public.signing_in_person_issue(bigint, bigint, bytea);

-- As in 20261013190247_signing_multi.sql (its only body), for the member who started the session only (p_actor, M1): two hosts racing
-- never leave one recorded and the other holding the token.
create function public.signing_in_person_issue(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_actor uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  if s.in_person_host is null or s.in_person_host is distinct from p_actor or s.in_person_expires_at is null or s.in_person_expires_at <= now() then
    raise exception 'no in-person signing was started' using errcode = '22023';
  end if;
  update public.signing_signers x set in_person_token_hash = p_token_hash where x.id = s.id;
end;
$$;
revoke execute on function public.signing_in_person_issue(bigint, bigint, bytea, uuid) from public, anon, authenticated;
grant execute on function public.signing_in_person_issue(bigint, bigint, bytea, uuid) to service_role;

-- A session whose token could not be issued ends at once (M1, the EN154 pattern: a dead link is turned off), so the signer's own emailed
-- link works again. Only the session that member started.
create function public.signing_in_person_cancel(p_client_id bigint, p_signer_id bigint, p_actor uuid) returns void
language sql security definer set search_path = ''
as $$
  update public.signing_signers x set in_person_token_hash = null, in_person_expires_at = null, in_person_host = null
  where x.id = p_signer_id and x.client_id = p_client_id and x.in_person_host = p_actor;
$$;
revoke execute on function public.signing_in_person_cancel(bigint, bigint, uuid) from public, anon, authenticated;
grant execute on function public.signing_in_person_cancel(bigint, bigint, uuid) to service_role;

-- ---------------------------------------------------------------- reading and email

-- As in 20261013190247_signing_multi.sql (the newest), with a drawing read for the signer link only (M5).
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
                  or (p_actor is null
                      and exists (select 1 from public.signing_signers s where s.client_id = p_client_id and s.signature_document_id = p_document_id));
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

-- As in 20261013190247_signing_multi.sql (the newest), with no signed-copy or cancelled email for a client in Deleted (M7).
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
