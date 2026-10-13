-- Automation engine Task 85b, fix round 1 (task-85b-review.md I4, M1, M3, M8). 20261013203551_signing_fields.sql stays as committed; every
-- function changed here is re-created from its newest body (named above each), with its grants restated; a changed signature is dropped and
-- created again (no overloads).
--  * I4: the values a field fills in from the record are read here, from the request's contact and deal, the client and its first location
--    (private.signing_prefill_value; the deal value as formatMoney writes it), never taken from the caller: p_prefill is gone from
--    signing_create, signing_create_from_template and signing_send_from_template, and from private.signing_start and signing_put_fields.
--  * M1: signing_complete takes the initials and the date the signed copy shows (p_initials, p_date_signed: made once by the signer route,
--    checked here); without them it derives both as before.
--  * M3: signing_requests.engine_key, unique per client: signing_send_from_template takes the step's key and a repeat of the step returns the
--    request it already made.
--  * M8: signing_document_key admits a live template's document, so the server checks the file against the template's hash before a member's
--    send.

-- ---------------------------------------------------------------- one request per engine step (M3)

alter table public.signing_requests add column engine_key text check (char_length(engine_key) between 1 and 200);
alter table public.signing_requests add constraint signing_requests_client_id_engine_key_key unique (client_id, engine_key);

-- ---------------------------------------------------------------- values from the record (I4)

-- A PREFILL_KEYS value for a request (src/lib/automation/placeholders.ts resolves the same keys for a workflow's texts): the contact's first
-- name, last name and email, the deal's name and value ("$4,660.00", as formatMoney), the client's name, and its first location's address
-- and phone. Null when the record has none.
create function private.signing_prefill_value(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_key text) returns text
language sql stable set search_path = ''
as $$
  select nullif(btrim(case p_key
    when 'contact.first_name' then (select k.first_name from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id)
    when 'contact.last_name' then (select k.last_name from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id)
    when 'contact.email' then (select k.email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id)
    when 'opportunity.name' then (select o.name from public.opportunities o where o.id = p_opportunity_id and o.client_id = p_client_id)
    when 'opportunity.value' then (select '$' || to_char(o.value_cents / 100.0, 'FM999,999,999,990.00') from public.opportunities o
                                   where o.id = p_opportunity_id and o.client_id = p_client_id)
    when 'business.name' then (select c.name from public.clients c where c.id = p_client_id)
    when 'business.address' then (select l.address from public.locations l where l.client_id = p_client_id order by l.id limit 1)
    when 'business.phone' then (select l.phone from public.locations l where l.client_id = p_client_id order by l.id limit 1)
  end), '');
$$;
revoke execute on function private.signing_prefill_value(bigint, bigint, bigint, text) from public, anon, authenticated, service_role;

drop function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb, jsonb, jsonb);
drop function public.signing_create_from_template(bigint, bigint, bigint, bigint, timestamptz, jsonb, int, boolean);
drop function public.signing_send_from_template(bigint, bigint, bigint, bigint, bytea, timestamptz, jsonb, bigint);
drop function private.signing_start(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, jsonb, uuid, bigint, jsonb, jsonb, bytea, jsonb);
drop function private.signing_put_fields(bigint, bigint, jsonb, jsonb, int);
drop function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea);

-- As in 20261013203551_signing_fields.sql (its only body), with the values read from the record (I4).
create function private.signing_put_fields(p_client_id bigint, p_request_id bigint, p_fields jsonb, p_signers int) returns void
language plpgsql set search_path = ''
as $$
begin
  if p_fields is null or p_fields = '[]'::jsonb then
    return;
  end if;
  if jsonb_typeof(p_fields) is distinct from 'array' or jsonb_array_length(p_fields) > 100 then
    raise exception 'at most 100 fields' using errcode = '22023';
  end if;
  insert into public.signing_fields (client_id, request_id, signer_position, kind, page, x, y, w, h, required, label, prefill, value, filled_at)
  select p_client_id, p_request_id, (e ->> 'signer_position')::smallint, e ->> 'kind', (e ->> 'page')::int, (e ->> 'x')::numeric(6, 5), (e ->> 'y')::numeric(6, 5),
         (e ->> 'w')::numeric(6, 5), (e ->> 'h')::numeric(6, 5), coalesce((e ->> 'required')::boolean, true), nullif(btrim(e ->> 'label'), ''), e ->> 'prefill',
         v.value, case when v.value is not null then now() end
  from jsonb_array_elements(p_fields) with ordinality as x (e, n)
  cross join lateral (select left(nullif(btrim(private.redact_text(private.signing_prefill_value(p_client_id, q.contact_id, q.opportunity_id, e ->> 'prefill'))), ''), 500)
                      as value
                      from public.signing_requests q where q.id = p_request_id) v
  order by x.n;
  if exists (select 1 from public.signing_fields f where f.request_id = p_request_id and f.prefill is not null and f.required and f.value is null) then
    raise exception 'a prefilled field has no value' using errcode = '22023';
  end if;
  if exists (select 1 from generate_series(1, p_signers) g
             where not exists (select 1 from public.signing_fields f where f.request_id = p_request_id and f.signer_position = g and f.kind = 'signature')) then
    raise exception 'Each signer needs at least one signature field.' using errcode = 'SG010';
  end if;
end;
$$;
revoke execute on function private.signing_put_fields(bigint, bigint, jsonb, int) from public, anon, authenticated, service_role;

-- As in 20261013203551_signing_fields.sql (its only body), with no caller values (I4) and the engine step's key (M3).
create function private.signing_start(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_title text, p_source text,
  p_document_id bigint, p_original_sha256 bytea, p_page_count int, p_expires_at timestamptz, p_remind_every_days int, p_signers jsonb,
  p_sent_by uuid, p_template_id bigint, p_fields jsonb, p_first_hash bytea, p_audit jsonb, p_engine_key text) returns bigint
language plpgsql set search_path = ''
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
  if p_opportunity_id is not null
     and not exists (select 1 from public.opportunities o where o.id = p_opportunity_id and o.client_id = p_client_id and o.contact_id = p_contact_id) then
    raise exception 'the deal is not this contact''s' using errcode = '22023';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  if p_first_hash is not null and octet_length(p_first_hash) <> 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;

  insert into public.signing_requests (client_id, contact_id, opportunity_id, title, source, original_document_id, original_sha256, page_count,
                                       remind_every_days, sent_by, expires_in_days, template_id, engine_key)
  values (p_client_id, p_contact_id, p_opportunity_id, btrim(p_title), p_source, p_document_id, p_original_sha256, p_page_count,
          p_remind_every_days, p_sent_by, greatest(1, least(60, floor(extract(epoch from p_expires_at - now()) / 86400)::int)), p_template_id,
          p_engine_key)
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
      -- Task 85a fix round 1 (I1): a team member is chosen as one, so they sign from their own link and are never signed for in person
      if private.signing_member_email(p_client_id, v_email) then
        raise exception 'Choose them as a team member: a team member signs from their own email link.' using errcode = 'SG011';
      end if;
      -- ASCII-printable only (Task 85a re-review): no address that only looks like another one
      if char_length(v_email) > 320 or v_email !~ '^[!-~]+$' or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$' then
        raise exception 'not an email address' using errcode = '22023';
      end if;
    else
      raise exception 'not a signer' using errcode = '22023';
    end if;
    -- C1: the first link is the server's own hash (the engine's) or a hash nobody holds until the server issues it; the rest wait with none
    insert into public.signing_signers (client_id, request_id, position, role, contact_id, user_id, name, email, token_hash, expires_at, status)
    values (p_client_id, r.id, v_position, nullif(btrim(v_entry ->> 'role'), ''), case when v_who = '"contact"' then k.id end, v_user, v_name, v_email,
            case when v_position = 1 then coalesce(p_first_hash, sha256(extensions.gen_random_bytes(32))) end, case when v_position = 1 then p_expires_at end,
            case when v_position = 1 then 'sent' else 'waiting' end)
    returning id into v_signer;
    if v_position = 1 then
      v_first := v_signer;
      perform private.signing_event(p_client_id, v_signer, 'sent', null, null, v_email);
    end if;
  end loop;
  -- Task 85a fix round 1 (M3): each person signs once (the same team member, or the same address, the contact's too)
  if exists (select 1 from public.signing_signers x where x.request_id = r.id group by lower(x.email) having count(*) > 1)
     or exists (select 1 from public.signing_signers x where x.request_id = r.id and x.user_id is not null group by x.user_id having count(*) > 1) then
    raise exception 'each person signs once' using errcode = '22023';
  end if;
  perform private.signing_put_fields(p_client_id, r.id, p_fields, v_n); -- fix round 1 (I4): the values from the record, read here
  perform private.signing_timeline(r, 'sent', p_sent_by);
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  perform private.audit(v_agency, p_client_id, 'signing.sent', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', v_first, 'document_id', p_document_id, 'signers', v_n) || coalesce(p_audit, '{}'), p_sent_by);
  return r.id;
end;
$$;
revoke execute on function private.signing_start(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, jsonb, uuid, bigint, jsonb, bytea, jsonb, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- sending

-- As in 20261013203551_signing_fields.sql (the newest), without p_prefill (I4).
create function public.signing_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_title text, p_source text,
  p_document_id bigint, p_original_sha256 bytea, p_page_count int, p_expires_at timestamptz, p_remind_every_days int,
  p_not_excluded boolean, p_signers jsonb default null, p_fields jsonb default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.contacts x where x.id = p_contact_id and x.client_id = p_client_id) then
    raise exception 'contact not found' using errcode = '23503';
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
  return private.signing_start(p_client_id, p_contact_id, p_opportunity_id, p_title, p_source, p_document_id, p_original_sha256, p_page_count,
                               p_expires_at, p_remind_every_days, p_signers, (select auth.uid()), null, p_fields, null, null, null);
end;
$$;
revoke execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb, jsonb) from public, anon;
grant execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb, jsonb) to authenticated;

-- As in 20261013203551_signing_fields.sql (its only body), without p_prefill (I4).
create function public.signing_create_from_template(p_client_id bigint, p_template_id bigint, p_contact_id bigint, p_opportunity_id bigint,
  p_expires_at timestamptz, p_remind_every_days int, p_not_excluded boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if p_not_excluded is not true then
    raise exception 'the exclusions are not confirmed' using errcode = 'SG006';
  end if;
  if p_remind_every_days is not null and p_remind_every_days not between 0 and 14 then
    raise exception 'reminders every 0 to 14 days' using errcode = '22023';
  end if;
  t := private.signing_template(p_client_id, p_template_id);
  return private.signing_start(p_client_id, p_contact_id, p_opportunity_id, t ->> 'title', 'upload', (t ->> 'document_id')::bigint,
                               decode(substr(t ->> 'original_sha256', 3), 'hex'), (t ->> 'page_count')::int, p_expires_at,
                               coalesce(p_remind_every_days, (t ->> 'remind_every_days')::int), t -> 'roles', (select auth.uid()), p_template_id,
                               t -> 'fields', null, jsonb_build_object('template_id', p_template_id), null);
end;
$$;
revoke execute on function public.signing_create_from_template(bigint, bigint, bigint, bigint, timestamptz, int, boolean) from public, anon;
grant execute on function public.signing_create_from_template(bigint, bigint, bigint, bigint, timestamptz, int, boolean) to authenticated;

-- As in 20261013203551_signing_fields.sql (its only body), without p_prefill (I4), with the step's key (M3).
create function public.signing_send_from_template(p_client_id bigint, p_template_id bigint, p_contact_id bigint, p_opportunity_id bigint,
  p_token_hash bytea, p_expires_at timestamptz, p_workflow_id bigint, p_engine_key text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb;
  v_id bigint;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  if p_engine_key is null or char_length(p_engine_key) not between 1 and 200 then
    raise exception 'not a step key' using errcode = '22023';
  end if;
  -- fix round 1 (M3): one request per step; a repeat of the step (its answer was lost) gets the request it made
  select q.id into v_id from public.signing_requests q where q.client_id = p_client_id and q.engine_key = p_engine_key;
  if v_id is not null then
    return v_id;
  end if;
  t := private.signing_template(p_client_id, p_template_id);
  return private.signing_start(p_client_id, p_contact_id, p_opportunity_id, t ->> 'title', 'upload', (t ->> 'document_id')::bigint,
                               decode(substr(t ->> 'original_sha256', 3), 'hex'), (t ->> 'page_count')::int, p_expires_at,
                               (t ->> 'remind_every_days')::int, t -> 'roles', null, p_template_id, t -> 'fields', p_token_hash,
                               jsonb_build_object('template_id', p_template_id, 'workflow_id', p_workflow_id), p_engine_key);
end;
$$;
revoke execute on function public.signing_send_from_template(bigint, bigint, bigint, bigint, bytea, timestamptz, bigint, text) from public, anon, authenticated;
grant execute on function public.signing_send_from_template(bigint, bigint, bigint, bigint, bytea, timestamptz, bigint, text) to service_role;

-- ---------------------------------------------------------------- signing

-- As in 20261013203551_signing_fields.sql (the newest), with p_initials and p_date_signed (M1).
create function public.signing_complete(p_client_id bigint, p_signer_id bigint, p_method text, p_signed_name text, p_signed_document_id bigint,
                                        p_signed_sha256 bytea, p_ip text, p_user_agent text, p_signed_at timestamptz,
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
revoke execute on function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea, text, text) to service_role;

-- ---------------------------------------------------------------- reading

-- As in 20261013200806_signing_multi_fixes.sql (the newest), with a live template's document (M8).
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
                      and exists (select 1 from public.signing_signers s where s.client_id = p_client_id and s.signature_document_id = p_document_id))
                  -- Task 85b fix round 1 (M8): a live template's document, read by the server to check it before it is sent
                  or exists (select 1 from public.signing_templates t where t.client_id = p_client_id and t.document_id = p_document_id and t.archived_at is null);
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
