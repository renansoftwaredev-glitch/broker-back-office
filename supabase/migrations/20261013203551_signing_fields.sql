-- Automation engine Task 85b: Documents & Contracts, fields on any PDF, templates and the engine's "Send a document for signature" step
-- (Ruling EN122; EN151). Every function changed here is re-created from its newest body (named above each), with its grants restated; a
-- changed signature is dropped and created again (no overloads).
--  * public.signing_templates: a saved document (a stored contract PDF of the client, I26), who signs it (roles, as Task 85a's
--    rolesSchema) and its link and reminder days. Members read them; owners and admins write them (private.admin_client_ids()); every
--    change is audited by private.audit_settings() (settings.signing_templates.*).
--  * public.signing_fields: boxes on the document's pages, as fractions of the page as it is displayed (after /Rotate, inside the CropBox),
--    top-left origin (I20); a template's (owners and admins write them, audited: M18) or a request's (only the functions below write
--    them). At most 100 per template or request [A], each on a page of the document and for one of its signers.
--  * signing_requests.template_id: the template a request was sent from.
--  * private.signing_start: the body of Task 85a's signing_create (20261013200806_signing_multi_fixes.sql), shared by the three ways to
--    send: signing_create (a member's one-off send, now with p_fields and p_prefill), signing_create_from_template (a member, MFA) and
--    signing_send_from_template (the service role: the engine's step, review C2; no sender, so its alerts go to the deal's assigned person,
--    else the client's owners). A signer's address is ASCII-printable only (Task 85a re-review carry).
--  * public.signing_template_save (security invoker: row-level security decides): a template and its fields in one transaction.
--  * public.signing_field_fill (service role): the signer's own text and checkbox fields, masked by private.redact_text; SG008 while a
--    required one is empty; event fields_filled.
--  * public.signing_complete (same arguments): SG008 while the signer's required text or checkbox fields are empty; fills their signature,
--    initials, name and date-signed fields from the signing itself.
--  * private.signing_alert: a request with no sender alerts the deal's assigned person, else the client's owners.
-- Error codes: SG008 a required field is empty; SG010 a signer with no signature field; SG002 a template's document is not a stored contract
-- PDF of the client; SG012 a team member signer who no longer reaches the client; 22023 a malformed field, a field off its page or signer, more
-- than 100 fields, an unknown or archived template, a prefilled field with no value.

-- ---------------------------------------------------------------- templates

create table public.signing_templates (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120 and name !~ '[[:cntrl:]]'),
  title text not null check (char_length(btrim(title)) between 1 and 200 and title !~ '[[:cntrl:]]'),
  document_id bigint not null,
  -- the document as it was when the template was saved: a request copies these, and the signer page checks the file against the hash
  original_sha256 bytea not null check (octet_length(original_sha256) = 32),
  page_count int not null check (page_count between 1 and 100),
  -- who signs, in order: [{ position, role, signer: "contact" | { user_id } | { name, email } }] (rolesSchema, Task 85a)
  roles jsonb not null check (jsonb_typeof(roles) = 'array' and jsonb_array_length(roles) between 1 and 10),
  expires_in_days int not null default 30 check (expires_in_days between 1 and 60),
  remind_every_days int not null default 3 check (remind_every_days between 0 and 14),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  foreign key (client_id, document_id) references public.vault_documents (client_id, id)
);
create index signing_templates_document_idx on public.signing_templates (client_id, document_id);

alter table public.signing_requests add column template_id bigint;
alter table public.signing_requests add foreign key (client_id, template_id) references public.signing_templates (client_id, id) on delete set null (template_id);
create index signing_requests_template_idx on public.signing_requests (client_id, template_id);

-- ---------------------------------------------------------------- fields

create table public.signing_fields (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  request_id bigint,
  template_id bigint,
  signer_position smallint not null check (signer_position between 1 and 10),
  kind text not null check (kind in ('signature', 'initials', 'name', 'date_signed', 'text', 'checkbox')),
  page int not null check (page >= 1),
  x numeric(6, 5) not null check (x between 0 and 1),
  y numeric(6, 5) not null check (y between 0 and 1),
  w numeric(6, 5) not null check (w > 0 and w <= 1),
  h numeric(6, 5) not null check (h > 0 and h <= 1),
  required boolean not null default true,
  label text check (char_length(label) <= 80 and label !~ '[[:cntrl:]]'),
  -- PREFILL_KEYS (src/lib/signing/fields.ts): a text field filled from the record when the request is sent
  prefill text check (prefill in ('contact.first_name', 'contact.last_name', 'contact.email', 'opportunity.name', 'opportunity.value',
                                  'business.name', 'business.address', 'business.phone')),
  value text check (char_length(value) <= 500),
  filled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((request_id is null) <> (template_id is null)),
  check (x + w <= 1 and y + h <= 1),
  check (prefill is null or kind = 'text'),
  check (template_id is null or (value is null and filled_at is null)),
  foreign key (client_id, request_id) references public.signing_requests (client_id, id) on delete cascade,
  foreign key (client_id, template_id) references public.signing_templates (client_id, id) on delete cascade
);
create index signing_fields_request_idx on public.signing_fields (client_id, request_id);
create index signing_fields_template_idx on public.signing_fields (client_id, template_id);

create trigger set_updated_at before update on public.signing_templates for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.signing_fields for each row execute function private.set_updated_at();

alter table public.signing_templates enable row level security;
alter table public.signing_fields enable row level security;
revoke all on public.signing_templates, public.signing_fields from anon, authenticated, service_role;
grant select, insert, update, delete on public.signing_templates, public.signing_fields to authenticated, service_role;
create policy signing_templates_select on public.signing_templates for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy signing_templates_insert on public.signing_templates for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy signing_templates_update on public.signing_templates for update to authenticated
  using (client_id = any (array(select private.admin_client_ids()))) with check (client_id = any (array(select private.admin_client_ids())));
create policy signing_templates_delete on public.signing_templates for delete to authenticated
  using (client_id = any (array(select private.admin_client_ids())));
create policy signing_fields_select on public.signing_fields for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
-- a request's fields are written only by the functions below
create policy signing_fields_insert on public.signing_fields for insert to authenticated
  with check (template_id is not null and client_id = any (array(select private.admin_client_ids())));
create policy signing_fields_update on public.signing_fields for update to authenticated
  using (template_id is not null and client_id = any (array(select private.admin_client_ids())))
  with check (template_id is not null and client_id = any (array(select private.admin_client_ids())));
create policy signing_fields_delete on public.signing_fields for delete to authenticated
  using (template_id is not null and client_id = any (array(select private.admin_client_ids())));

-- every template change and every template field change is audited (M18); a request's fields are part of its own record
create trigger audit_settings after insert or update or delete on public.signing_templates
  for each row execute function private.audit_settings();
create trigger audit_settings after insert or update on public.signing_fields
  for each row when (new.template_id is not null) execute function private.audit_settings();
create trigger audit_settings_delete after delete on public.signing_fields
  for each row when (old.template_id is not null) execute function private.audit_settings();

-- A template's document is a stored contract PDF of its client (I26). Security definer: it reads the vault row whatever the caller sees.
create function private.signing_templates_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.client_id is distinct from old.client_id then
    raise exception 'a template stays with its client' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.id = new.document_id and d.client_id = new.client_id and d.class = 'contract' and d.status = 'stored' and d.mime = 'application/pdf') then
    raise exception 'Choose a PDF saved as a contract for this client.' using errcode = 'SG002';
  end if;
  return new;
end;
$$;
revoke execute on function private.signing_templates_guard() from public, anon, authenticated, service_role;
create trigger signing_templates_guard before insert or update of client_id, document_id on public.signing_templates
  for each row execute function private.signing_templates_guard();

-- A field sits on a page of its document, for one of its signers, at most 100 to a template or a request [A]; it never moves to another
-- template, request or client. The parent row is locked, so two saves cannot both pass the count. Security definer: it counts every field.
create function private.signing_fields_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_pages int;
  v_signers int;
begin
  if tg_op = 'UPDATE' and (new.client_id, new.request_id, new.template_id) is distinct from (old.client_id, old.request_id, old.template_id) then
    raise exception 'a field stays with its template or request' using errcode = '22023';
  end if;
  if new.template_id is not null then
    select t.page_count, jsonb_array_length(t.roles) into v_pages, v_signers
    from public.signing_templates t where t.id = new.template_id and t.client_id = new.client_id for update;
  else
    select q.page_count, (select count(*) from public.signing_signers s where s.request_id = q.id) into v_pages, v_signers
    from public.signing_requests q where q.id = new.request_id and q.client_id = new.client_id for update;
  end if;
  if new.page > v_pages then
    raise exception 'a field is on a page of the document' using errcode = '22023';
  end if;
  if new.signer_position > v_signers then
    raise exception 'a field is for one of the signers' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' and (select count(*) from public.signing_fields f
                           where (f.template_id = new.template_id or f.request_id = new.request_id) and f.client_id = new.client_id) >= 100 then
    raise exception 'at most 100 fields' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.signing_fields_guard() from public, anon, authenticated, service_role;
create trigger signing_fields_guard before insert or update on public.signing_fields for each row execute function private.signing_fields_guard();

-- ---------------------------------------------------------------- helpers (no API role may call them)

-- The fields of a request (p_fields: the editor's boxes), with their prefilled values from p_prefill ({"contact.first_name": "Ann", ...},
-- resolved by the server and masked here), then the checks: no prefilled required field without its value, and a signature field for each
-- signer (SG010) whenever there are fields at all. With no fields, the signed copy has its signature page (Task 85a).
create function private.signing_put_fields(p_client_id bigint, p_request_id bigint, p_fields jsonb, p_prefill jsonb, p_signers int) returns void
language plpgsql set search_path = ''
as $$
begin
  if p_fields is null or p_fields = '[]'::jsonb then
    return;
  end if;
  if jsonb_typeof(p_fields) is distinct from 'array' or jsonb_array_length(p_fields) > 100 then
    raise exception 'at most 100 fields' using errcode = '22023';
  end if;
  if p_prefill is not null and jsonb_typeof(p_prefill) is distinct from 'object' then
    raise exception 'not prefilled values' using errcode = '22023';
  end if;
  insert into public.signing_fields (client_id, request_id, signer_position, kind, page, x, y, w, h, required, label, prefill, value, filled_at)
  select p_client_id, p_request_id, (e ->> 'signer_position')::smallint, e ->> 'kind', (e ->> 'page')::int, (e ->> 'x')::numeric(6, 5), (e ->> 'y')::numeric(6, 5),
         (e ->> 'w')::numeric(6, 5), (e ->> 'h')::numeric(6, 5), coalesce((e ->> 'required')::boolean, true), nullif(btrim(e ->> 'label'), ''), e ->> 'prefill',
         v.value, case when v.value is not null then now() end
  from jsonb_array_elements(p_fields) with ordinality as x (e, n)
  cross join lateral (select left(nullif(btrim(private.redact_text(p_prefill ->> (e ->> 'prefill'))), ''), 500) as value) v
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
revoke execute on function private.signing_put_fields(bigint, bigint, jsonb, jsonb, int) from public, anon, authenticated, service_role;

-- The body of signing_create as in 20261013200806_signing_multi_fixes.sql (the newest), past its caller checks, shared by every way to send:
-- the request (sent by p_sent_by, null for the engine; from p_template_id), its signers in order (the first link p_first_hash, else a hash
-- nobody holds until the server issues it, C1), its fields, the timeline line and the audit row (p_audit adds to its detail). A signer's
-- address is ASCII-printable only (carry from the Task 85a re-review).
create function private.signing_start(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_title text, p_source text,
  p_document_id bigint, p_original_sha256 bytea, p_page_count int, p_expires_at timestamptz, p_remind_every_days int, p_signers jsonb,
  p_sent_by uuid, p_template_id bigint, p_fields jsonb, p_prefill jsonb, p_first_hash bytea, p_audit jsonb) returns bigint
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
                                       remind_every_days, sent_by, expires_in_days, template_id)
  values (p_client_id, p_contact_id, p_opportunity_id, btrim(p_title), p_source, p_document_id, p_original_sha256, p_page_count,
          p_remind_every_days, p_sent_by, greatest(1, least(60, floor(extract(epoch from p_expires_at - now()) / 86400)::int)), p_template_id)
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
  perform private.signing_put_fields(p_client_id, r.id, p_fields, p_prefill, v_n);
  perform private.signing_timeline(r, 'sent', p_sent_by);
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  perform private.audit(v_agency, p_client_id, 'signing.sent', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', v_first, 'document_id', p_document_id, 'signers', v_n) || coalesce(p_audit, '{}'), p_sent_by);
  return r.id;
end;
$$;
revoke execute on function private.signing_start(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, jsonb, uuid, bigint, jsonb, jsonb, bytea, jsonb)
  from public, anon, authenticated, service_role;

-- A live template of the client, its document still a stored contract PDF (SG002), and its fields as the editor's JSON.
create function private.signing_template(p_client_id bigint, p_template_id bigint) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  t public.signing_templates;
begin
  select * into t from public.signing_templates x where x.id = p_template_id and x.client_id = p_client_id and x.archived_at is null;
  if t.id is null then
    raise exception 'template not found' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.id = t.document_id and d.client_id = p_client_id and d.class = 'contract' and d.status = 'stored' and d.mime = 'application/pdf') then
    raise exception 'Choose a PDF saved as a contract for this client.' using errcode = 'SG002';
  end if;
  return to_jsonb(t) || jsonb_build_object('fields', coalesce((
    select jsonb_agg(jsonb_build_object('signer_position', f.signer_position, 'kind', f.kind, 'page', f.page, 'x', f.x, 'y', f.y, 'w', f.w, 'h', f.h,
                                        'required', f.required, 'label', f.label, 'prefill', f.prefill) order by f.id)
    from public.signing_fields f where f.template_id = t.id), '[]'::jsonb));
end;
$$;
revoke execute on function private.signing_template(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- sending

drop function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb);

-- As in 20261013200806_signing_multi_fixes.sql (the newest): the member's checks, then private.signing_start; one-off fields (p_fields) and
-- their prefilled values (p_prefill) are new here.
create function public.signing_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_title text, p_source text,
  p_document_id bigint, p_original_sha256 bytea, p_page_count int, p_expires_at timestamptz, p_remind_every_days int,
  p_not_excluded boolean, p_signers jsonb default null, p_fields jsonb default null, p_prefill jsonb default null) returns bigint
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
                               p_expires_at, p_remind_every_days, p_signers, (select auth.uid()), null, p_fields, p_prefill, null, null);
end;
$$;
revoke execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb, jsonb, jsonb) to authenticated;

-- A member sends a template (MFA): its document, signers and fields copied, prefilled values from the server (masked), the link of
-- p_expires_at (1 day to 60 days), reminders p_remind_every_days (null: the template's). No token hash (Ruling EN153): the first link is a
-- hash nobody holds until the server issues it (signing_issue_token). Staff send a template an owner or admin saved; its document is not
-- theirs to choose.
create function public.signing_create_from_template(p_client_id bigint, p_template_id bigint, p_contact_id bigint, p_opportunity_id bigint,
  p_expires_at timestamptz, p_prefill jsonb, p_remind_every_days int, p_not_excluded boolean) returns bigint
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
                               t -> 'fields', p_prefill, null, jsonb_build_object('template_id', p_template_id));
end;
$$;
revoke execute on function public.signing_create_from_template(bigint, bigint, bigint, bigint, timestamptz, jsonb, int, boolean) from public, anon;
grant execute on function public.signing_create_from_template(bigint, bigint, bigint, bigint, timestamptz, jsonb, int, boolean) to authenticated;

-- The engine's "Send a document for signature" step (review C2; EF12: the service role only, through scopedDb): the same checks and codes as
-- signing_create_from_template, with no sender (its alerts go to the deal's assigned person, else the client's owners) and the server's
-- own first link (p_token_hash). The template's reminders apply; the step writes its own afterwards. Audited with the workflow.
create function public.signing_send_from_template(p_client_id bigint, p_template_id bigint, p_contact_id bigint, p_opportunity_id bigint,
  p_token_hash bytea, p_expires_at timestamptz, p_prefill jsonb, p_workflow_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  t := private.signing_template(p_client_id, p_template_id);
  return private.signing_start(p_client_id, p_contact_id, p_opportunity_id, t ->> 'title', 'upload', (t ->> 'document_id')::bigint,
                               decode(substr(t ->> 'original_sha256', 3), 'hex'), (t ->> 'page_count')::int, p_expires_at,
                               (t ->> 'remind_every_days')::int, t -> 'roles', null, p_template_id, t -> 'fields', p_prefill, p_token_hash,
                               jsonb_build_object('template_id', p_template_id, 'workflow_id', p_workflow_id));
end;
$$;
revoke execute on function public.signing_send_from_template(bigint, bigint, bigint, bigint, bytea, timestamptz, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.signing_send_from_template(bigint, bigint, bigint, bigint, bytea, timestamptz, jsonb, bigint) to service_role;

-- ---------------------------------------------------------------- saving a template

-- A template and its fields in one transaction (security invoker: row-level security lets only owners and admins write, and audits each
-- change). p_template_id null makes a new one. Its fields are replaced whole. The roles are checked by the action (rolesSchema) and again
-- when it is sent; here: a signature field for each signer (SG010), and the exclusions confirmed (SG006), since the engine sends it with no
-- one to confirm them.
create function public.signing_template_save(p_client_id bigint, p_template_id bigint, p_name text, p_title text, p_document_id bigint,
  p_original_sha256 bytea, p_page_count int, p_roles jsonb, p_expires_in_days int, p_remind_every_days int, p_fields jsonb,
  p_not_excluded boolean) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_id bigint := p_template_id;
begin
  if p_not_excluded is not true then
    raise exception 'the exclusions are not confirmed' using errcode = 'SG006';
  end if;
  if jsonb_typeof(p_fields) is distinct from 'array' or jsonb_array_length(p_fields) not between 1 and 100 then
    raise exception 'one to 100 fields' using errcode = '22023';
  end if;
  if exists (select 1 from generate_series(1, case when jsonb_typeof(p_roles) = 'array' then jsonb_array_length(p_roles) else 0 end) g
             where not exists (select 1 from jsonb_array_elements(p_fields) e where (e ->> 'signer_position')::int = g and e ->> 'kind' = 'signature')) then
    raise exception 'Each signer needs at least one signature field.' using errcode = 'SG010';
  end if;
  if v_id is null then
    insert into public.signing_templates (client_id, name, title, document_id, original_sha256, page_count, roles, expires_in_days, remind_every_days)
    values (p_client_id, btrim(p_name), btrim(p_title), p_document_id, p_original_sha256, p_page_count, p_roles, p_expires_in_days, p_remind_every_days)
    returning id into v_id;
  else
    update public.signing_templates t
    set name = btrim(p_name), title = btrim(p_title), document_id = p_document_id, original_sha256 = p_original_sha256, page_count = p_page_count,
        roles = p_roles, expires_in_days = p_expires_in_days, remind_every_days = p_remind_every_days
    where t.id = v_id and t.client_id = p_client_id and t.archived_at is null;
    if not found then
      raise exception 'template not found' using errcode = '42501';
    end if;
    delete from public.signing_fields f where f.template_id = v_id and f.client_id = p_client_id;
  end if;
  insert into public.signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h, required, label, prefill)
  select p_client_id, v_id, (e ->> 'signer_position')::smallint, e ->> 'kind', (e ->> 'page')::int, (e ->> 'x')::numeric(6, 5), (e ->> 'y')::numeric(6, 5),
         (e ->> 'w')::numeric(6, 5), (e ->> 'h')::numeric(6, 5), coalesce((e ->> 'required')::boolean, true), nullif(btrim(e ->> 'label'), ''), e ->> 'prefill'
  from jsonb_array_elements(p_fields) with ordinality as x (e, n)
  order by x.n;
  return v_id;
end;
$$;
revoke execute on function public.signing_template_save(bigint, bigint, text, text, bigint, bytea, int, jsonb, int, int, jsonb, boolean) from public, anon;
grant execute on function public.signing_template_save(bigint, bigint, text, text, bigint, bytea, int, jsonb, int, int, jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------- the signer's fields

-- The signer link's form post (service role): the signer's own text and checkbox fields that are not filled from the record, by id
-- ({"<field id>": "value"}); a checkbox is "yes" when ticked; text through private.redact_text (no SSN or card number is kept), at most 500
-- characters. SG008 while a required one is empty. Event fields_filled with how many were given.
create function public.signing_field_fill(p_client_id bigint, p_signer_id bigint, p_values jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  v_given int;
begin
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
revoke execute on function public.signing_field_fill(bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.signing_field_fill(bigint, bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- signing

-- As in 20261013200806_signing_multi_fixes.sql (the newest), with SG008 while the signer's required text or checkbox fields are empty, and
-- their signature, initials, name and date-signed fields filled from the signing itself (the date in the client's time zone).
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
  -- Task 85b: the signer's required fields first (M15), then the fields the signing itself fills
  if exists (select 1 from public.signing_fields f
             where f.request_id = r.id and f.signer_position = s.position and f.kind in ('text', 'checkbox') and f.prefill is null
               and f.required and f.value is null) then
    raise exception 'Fill every required field first.' using errcode = 'SG008';
  end if;
  update public.signing_fields f
  set value = case f.kind
                when 'initials' then (select left(string_agg(upper(left(w.part, 1)), '' order by w.n), 5)
                                      from regexp_split_to_table(btrim(p_signed_name), '\s+') with ordinality as w (part, n) where w.part <> '')
                when 'date_signed' then (select to_char((p_signed_at at time zone c.timezone)::date, 'FMMonth FMDD, YYYY') from public.clients c where c.id = p_client_id)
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
revoke execute on function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea) from public, anon, authenticated;
grant execute on function public.signing_complete(bigint, bigint, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea) to service_role;

-- ---------------------------------------------------------------- alerts

-- As in 20261013172607_signing_staff_fixes.sql (the newest): the member who sent the request; a request with no sender (the engine's step)
-- alerts the assigned person (the deal's owner, else the contact's, while they reach the client), else the client's owners, each under a key
-- of their own.
create or replace function private.signing_alert(p_request public.signing_requests, p_text text, p_event text) returns void
language plpgsql set search_path = ''
as $$
declare
  v_link text := '/clients/' || p_request.client_id || '/documents/' || p_request.id;
  v_key text := 'signing:' || p_request.id || ':' || p_event;
  v_to uuid;
begin
  if p_request.sent_by is not null then
    perform public.notification_add(p_request.client_id, p_request.sent_by, p_text, v_link, v_key);
    return;
  end if;
  v_to := public.engine_assigned_member(p_request.client_id, p_request.contact_id, p_request.opportunity_id);
  if v_to is not null then
    perform public.notification_add(p_request.client_id, v_to, p_text, v_link, v_key || ':' || v_to);
    return;
  end if;
  perform public.notification_add(p_request.client_id, m.user_id, p_text, v_link, v_key || ':' || m.user_id)
  from public.agency_members m join public.clients c on c.agency_id = m.agency_id
  where c.id = p_request.client_id and c.deleted_at is null and m.role = 'owner';
end;
$$;
revoke execute on function private.signing_alert(public.signing_requests, text, text) from public, anon, authenticated, service_role;
