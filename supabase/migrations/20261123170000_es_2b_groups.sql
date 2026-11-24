-- Task ES-2b (rulings EN991, EN1017), item 3: parallel signing groups. A request's signers can sign in groups: everyone in group 1 at the
-- same time (for example two owners), then group 2, and so on. A signer's group is `signing_group` (1 to 10); left out, a signer is in a
-- group of their own (their position), so a request without groups signs one at a time, as before. Every step stays under the request's
-- one lock (private.signing_mutex, ES-2a fix round 1): two of a group signing at once are taken one after the other.
--
-- Redefined from their live bodies (G9; the body diffs are in task-es-2b-report.md), grants unchanged:
--   private.signing_start        reads each signer's group; group 1 gets its links at once (the first signer's is the engine's own when it
--                                gives one, the others a hash nobody holds until the server issues theirs); the groups follow the positions
--   public.signing_complete      a signer whose group still has others to sign signs alone (no link, no copy); the group's last opens the
--                                next group (the first by position gets the link it brings, the others a hash nobody holds) or makes the copy.
--                                A signer who took others of the group to be still signing, when they no longer are, gets SG021 and signs
--                                again with the next link or the copy (the app does this on its own)
--   public.signing_renew         Send again gives every signer of the group whose turn it is a new link
--   public.signing_deadline      a new deadline for every signer of that group
--   public.signing_email_states  a group with one signer whose email has not gone reads as not sent yet

alter table public.signing_signers add column signing_group smallint check (signing_group between 1 and 10);
update public.signing_signers set signing_group = position;
-- 0 in an insert is "none given" (the trigger below makes it the position); the check refuses it anywhere else
alter table public.signing_signers alter column signing_group set default 0, alter column signing_group set not null;
grant select (signing_group) on public.signing_signers to authenticated;
grant select, insert, update (signing_group) on public.signing_signers to service_role;

-- every other writer of signers (funding applications, fee agreements, a partner's documents, the tests' seeds) gives none: a group of their own
create function private.signing_group_default() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.signing_group is null or new.signing_group = 0 then
    new.signing_group := new.position;
  end if;
  return new;
end $$;
revoke execute on function private.signing_group_default() from public, anon, authenticated;
create trigger signing_signers_group before insert on public.signing_signers for each row execute function private.signing_group_default();

CREATE OR REPLACE FUNCTION private.signing_start(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_title text, p_source text, p_document_id bigint, p_original_sha256 bytea, p_page_count integer, p_expires_at timestamp with time zone, p_remind_every_days integer, p_signers jsonb, p_sent_by uuid, p_template_id bigint, p_fields jsonb, p_first_hash bytea, p_audit jsonb, p_engine_key text)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  k public.contacts;
  r public.signing_requests;
  v_signers jsonb := coalesce(p_signers, '[{"position": 1, "role": null, "signer": "contact"}]');
  v_n int;
  v_entry jsonb;
  v_who jsonb;
  v_position int;
  v_group int;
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
  -- ES-2b: a group, when given, is a whole number 1 to 10; in the signers' order the groups start at 1 and each is the one before or the next
  if exists (select 1 from jsonb_array_elements(v_signers) e
             where e ? 'group' and (jsonb_typeof(e -> 'group') <> 'number' or e ->> 'group' !~ '^[0-9]{1,2}$' or (e ->> 'group')::int not between 1 and 10)) then
    raise exception 'not a signing group' using errcode = '22023';
  end if;
  if exists (select 1 from (select g, lag(g) over (order by p) as before
                            from (select (e ->> 'position')::int as p, coalesce((e ->> 'group')::int, (e ->> 'position')::int) as g
                                  from jsonb_array_elements(v_signers) e) x) y
             where (y.before is null and y.g <> 1) or (y.before is not null and y.g not in (y.before, y.before + 1))) then
    raise exception 'number the signing groups 1, 2, 3 in the signers'' order' using errcode = '22023';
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
    v_group := coalesce((v_entry ->> 'group')::int, v_position);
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
    -- C1: the first link is the server's own hash (the engine's) or a hash nobody holds until the server issues it; ES-2b: the rest of group 1
    -- get a hash nobody holds too (the server issues theirs), every later group waits with none
    insert into public.signing_signers (client_id, request_id, position, signing_group, role, contact_id, user_id, name, email, token_hash, expires_at, status)
    values (p_client_id, r.id, v_position, v_group, nullif(btrim(v_entry ->> 'role'), ''), case when v_who = '"contact"' then k.id end, v_user, v_name, v_email,
            case when v_position = 1 then coalesce(p_first_hash, sha256(extensions.gen_random_bytes(32)))
                 when v_group = 1 then sha256(extensions.gen_random_bytes(32)) end,
            case when v_group = 1 then p_expires_at end,
            case when v_group = 1 then 'sent' else 'waiting' end)
    returning id into v_signer;
    if v_position = 1 then
      v_first := v_signer;
    end if;
    if v_group = 1 then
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
$function$;

CREATE OR REPLACE FUNCTION public.signing_complete(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_method text, p_signed_name text, p_signed_document_id bigint, p_signed_sha256 bytea, p_ip text, p_user_agent text, p_signed_at timestamp with time zone, p_signature_document_id bigint DEFAULT NULL::bigint, p_next_token_hash bytea DEFAULT NULL::bytea, p_initials text DEFAULT NULL::text, p_date_signed text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
  n public.signing_signers;
  v_detail jsonb;
  v_left boolean;
  v_next int;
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
  -- ES-2b: the others of this signer's group still to sign, else the next group (under the request's one lock, so the answer holds)
  v_left := exists (select 1 from public.signing_signers x
                    where x.request_id = s.request_id and x.id <> s.id and x.signing_group = s.signing_group and x.status <> 'signed');
  select min(x.signing_group) into v_next from public.signing_signers x where x.request_id = s.request_id and x.signing_group > s.signing_group;
  -- Task 85b: the signer's required fields first (M15), then the fields the signing itself fills
  if exists (select 1 from public.signing_fields f
             where f.request_id = r.id and f.signer_position = s.position and f.kind in ('text', 'checkbox', 'number', 'dropdown', 'radio') and f.prefill is null
               and f.required and f.value is null) then
    raise exception 'Fill every required field first.' using errcode = 'SG008';
  end if;
  if v_left and (p_next_token_hash is not null or p_signed_document_id is not null or p_signed_sha256 is not null) then
    raise exception 'the others of the group sign first' using errcode = '22023';
  end if;
  -- a signer with others in their group who all signed since this signer looked (they bring no next link or copy): told so, to sign again
  if not v_left and ((v_next is not null and p_next_token_hash is null) or (v_next is null and p_signed_document_id is null and p_signed_sha256 is null))
     and exists (select 1 from public.signing_signers x where x.request_id = s.request_id and x.id <> s.id and x.signing_group = s.signing_group) then
    raise exception 'The others of your group have signed: sign again to pass it on.' using errcode = 'SG021';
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

  if v_left or v_next is not null then
    if p_signed_document_id is not null or p_signed_sha256 is not null then
      raise exception 'the signed copy comes after the last signer' using errcode = '22023';
    end if;
    if not v_left and octet_length(p_next_token_hash) is distinct from 32 then
      raise exception 'the next signer needs a link' using errcode = '22023';
    end if;
    update public.signing_signers x
    set status = 'signed', signed_name = btrim(p_signed_name), method = p_method, signed_at = p_signed_at, signature_document_id = p_signature_document_id,
        expires_at = now() + interval '90 days', in_person_token_hash = null, in_person_expires_at = null
    where x.id = s.id;
    insert into public.signing_events (client_id, signer_id, kind, at, ip, user_agent, email, detail)
    values (p_client_id, s.id, 'signed', p_signed_at, left(p_ip, 100), left(p_user_agent, 400), s.email, v_detail);
    if not v_left then
      -- the next group's turn: the first of it by position gets the link this signer brings, the others a hash nobody holds (the server
      -- issues theirs)
      for n in select * from public.signing_signers x where x.request_id = s.request_id and x.signing_group = v_next order by x.position for update loop
        update public.signing_signers x
        set token_hash = case when n.position = (select min(y.position) from public.signing_signers y where y.request_id = s.request_id and y.signing_group = v_next)
                              then p_next_token_hash else sha256(extensions.gen_random_bytes(32)) end,
            expires_at = now() + make_interval(days => r.expires_in_days), status = 'sent'
        where x.id = n.id;
        perform private.signing_event(p_client_id, n.id, 'link_sent', null, null, n.email);
      end loop;
    end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.signing_renew(p_client_id bigint, p_request_id bigint, p_expires_at timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.signing_requests;
  s public.signing_signers;
  v_email text;
  v_group int;
  v_first bigint;
  v_ids bigint[] := '{}';
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id;
  perform private.signing_mutex(p_request_id); -- R1: the request's one lock, before any row lock
  -- ES-2b: every signer of the group whose turn it is gets a new link (one at a time: a group of one)
  select min(x.signing_group) into v_group from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id and x.status <> 'signed';
  for s in select * from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id and x.status <> 'signed' and x.signing_group = v_group
           order by x.position for update loop
    if s.status not in ('sent', 'viewed', 'consented', 'expired') then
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
    perform private.signing_event(p_client_id, s.id, 'sent', null, null, v_email);
    v_first := coalesce(v_first, s.id);
    v_ids := v_ids || s.id;
  end loop;
  if v_first is null then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  update public.signing_requests x
  set status = case when exists (select 1 from public.signing_signers y where y.request_id = r.id and y.status = 'signed') then 'partly_signed' else 'sent' end
  where x.id = r.id and x.status in ('viewed', 'expired');
  perform private.audit(c.agency_id, p_client_id, 'signing.link_renewed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', v_first) || case when cardinality(v_ids) > 1 then jsonb_build_object('signer_ids', to_jsonb(v_ids)) else '{}'::jsonb end,
                        (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_first;
end;
$function$;

CREATE OR REPLACE FUNCTION public.signing_deadline(p_client_id bigint, p_request_id bigint, p_expires_at timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.signing_requests;
  s public.signing_signers;
  v_revived boolean;
  v_group int;
  v_first bigint;
  v_ids bigint[] := '{}';
  v_any_revived boolean := false;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- the signers' locks before the request's, in the order every signer step takes them (as signing_void, 20261122170000)
  perform private.signing_mutex(p_request_id); -- R1: the request's one lock, before any row lock
  perform 1 from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id order by x.id for update;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id for update;
  -- ES-2b: every signer of the group whose turn it is
  select min(x.signing_group) into v_group from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id and x.status <> 'signed';
  if r.id is null or r.status not in ('sent', 'viewed', 'partly_signed', 'expired') or v_group is null
     or exists (select 1 from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id and x.status <> 'signed' and x.signing_group = v_group
                  and (x.status not in ('sent', 'viewed', 'consented', 'expired') or x.token_hash is null))
     or exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  for s in select * from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id and x.status <> 'signed' and x.signing_group = v_group
           order by x.position loop
    v_revived := s.status = 'expired' or s.expires_at <= now();
    v_any_revived := v_any_revived or v_revived;
    update public.signing_signers x set expires_at = p_expires_at, status = case when v_revived then 'sent' else x.status end where x.id = s.id;
    perform private.signing_event(p_client_id, s.id, 'deadline_changed', null, null, s.email,
                                  jsonb_build_object('from', s.expires_at, 'to', p_expires_at, 'revived', v_revived));
    v_first := coalesce(v_first, s.id);
    v_ids := v_ids || s.id;
  end loop;
  update public.signing_requests x
  set status = case when exists (select 1 from public.signing_signers y where y.request_id = r.id and y.status = 'signed') then 'partly_signed' else 'sent' end
  where x.id = r.id and x.status = 'expired';
  perform private.audit(c.agency_id, p_client_id, 'signing.deadline_changed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', v_first, 'expires_at', p_expires_at, 'revived', v_any_revived)
                        || case when cardinality(v_ids) > 1 then jsonb_build_object('signer_ids', to_jsonb(v_ids)) else '{}'::jsonb end,
                        (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_first;
end;
$function$;

CREATE OR REPLACE FUNCTION public.signing_email_states(p_client_id bigint, p_request_ids bigint[])
 RETURNS TABLE(request_id bigint, emailed boolean, last_kind text, last_code text, last_decision text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- ES-2b: of a group signing at the same time, the one whose email has not gone speaks for the request
  select distinct on (y.request_id) y.request_id, y.emailed, y.kind, y.code, y.decision
  from (select s.request_id, s.status, s.position,
               exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent' and e.at >= l.at) as emailed,
               last.kind, last.detail ->> 'code' as code, last.detail ->> 'decision' as decision
        from public.signing_signers s
        cross join lateral (select max(e.at) as at from public.signing_events e where e.signer_id = s.id and e.kind in ('sent', 'link_sent')) l
        left join lateral (select e.kind, e.detail from public.signing_events e
                           where e.signer_id = s.id and e.kind in ('email_sent', 'email_blocked', 'email_unknown') and e.at >= l.at
                           order by e.at desc, e.id desc limit 1) last on true
        where s.client_id = p_client_id and s.request_id = any (p_request_ids[1:500]) and s.status <> 'waiting') y
  order by y.request_id, y.status = 'signed', y.emailed, y.position;
$function$;

-- Item 4 (the Documents cards): each request's latest event (its kind and when), by the chain's order. Row-level security on the events
-- decides what the member reads, as signing_email_states.
create function public.signing_last_activity(p_client_id bigint, p_request_ids bigint[])
returns table (request_id bigint, kind text, at timestamptz)
language sql stable set search_path = '' as $$
  select distinct on (e.request_id) e.request_id, e.kind, e.at
  from public.signing_events e
  where e.client_id = p_client_id and e.request_id = any (p_request_ids[1:500])
  order by e.request_id, e.chain_seq desc;
$$;
revoke execute on function public.signing_last_activity(bigint, bigint[]) from public, anon;
grant execute on function public.signing_last_activity(bigint, bigint[]) to authenticated;
