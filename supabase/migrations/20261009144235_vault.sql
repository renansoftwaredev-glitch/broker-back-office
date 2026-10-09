-- Funding & Credit pack Task 7 (spec §6): the vault's database side. The vault holds clients' identity documents, bank statements, tax
-- returns and the like, and their numbers (SSN or ITIN, EIN, date of birth, account numbers).
--  * vault_documents and vault_values hold only metadata (class, file name, status, dates, the last four digits). Members who reach the
--    client read them; only the functions below write them.
--  * private.vault_secrets holds each item's wrapped data key, and a value's ciphertext, out of reach of every API role. The key-encryption
--    key never enters the database (Task 8), so a database or storage leak alone yields ciphertext.
--  * vault_access_log is append-only for everyone; owners and admins read it.
--  * vault_open needs the vault power (owners, admins, staff with the vault grant), a reason and MFA verified in the last 5 minutes. It
--    logs every call on an existing item, refusals included, before it returns anything, and returns a refusal instead of raising it, so
--    the log row commits.
--  * Triggers keep each item's retention date (spec §6 table, ruling FR2).
--
-- Fresh MFA. The access token's amr is a list of {"method", "timestamp"} entries, most recent first (Supabase docs, "Multi-Factor
-- Authentication", https://supabase.com/docs/guides/auth/auth-mfa.md). A new TOTP verify on an aal2 session issues a token whose totp
-- timestamp is the time of that verify: supabase/auth upserts the session's mfa_amr_claims row with updated_at = now()
-- (models/amr.go, AddClaimToSession) and builds amr from updated_at (models/sessions.go, CalculateAALAndAMR); the local stack
-- (GoTrue v2.197.0) moved it by 31 s on a second verify. So private.mfa_fresh reads the token, and no step-up table is needed.

-- ---------------------------------------------------------------- storage

-- Sealed files: the plain file (at most LINK_MAX_FILE_BYTES, 25 MiB) plus 1 KiB for the version byte, IV and tag. No storage policy:
-- only the service role touches the objects (signed upload and download URLs, Task 8).
insert into storage.buckets (id, name, public, file_size_limit) values ('vault', 'vault', false, 26215424);

-- ---------------------------------------------------------------- tables

create table public.vault_documents (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint,
  opportunity_id bigint,
  -- VAULT_CLASSES (src/lib/vault/files.ts)
  class text not null check (class in ('identity', 'bank_statement', 'tax_return', 'credit_report', 'business_document', 'funding_confirmation',
                                        'lender_disclosure', 'broker_file', 'croa_document', 'dispute_letter', 'consent_record', 'lender_agreement',
                                        'broker_kit')),
  -- vaultFileName: the class and a number, never the uploaded file's own name
  file_name text not null check (file_name ~ '^[a-z]+(-[a-z]+)*-[1-9][0-9]*\.(pdf|jpg|png|heic|txt)$'),
  -- UPLOAD_TYPES, and text/plain for dispute letters only (FC49)
  mime text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'text/plain')),
  -- the plain file's size, at most LINK_MAX_FILE_BYTES; the bucket limit covers the sealed size (FC28)
  size_bytes int not null check (size_bytes between 1 and 26214400),
  status text not null default 'pending' check (status in ('pending', 'stored', 'disposed')),
  source text not null check (source in ('staff', 'link', 'import', 'demo')),
  received_on date,
  uploaded_by uuid, -- null: the document link. No foreign key: the record outlives the account.
  storage_path text not null unique check (split_part(storage_path, '/', 1) = client_id::text), -- <client_id>/<uuid>
  retain_until date,
  legal_hold boolean not null default false,
  disposed_at timestamptz,
  doc_date date, -- the date printed on the document, such as a report date
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vault_documents_client_id_id_key unique (client_id, id),
  constraint vault_documents_plain_text_check check (mime <> 'text/plain' or class = 'dispute_letter'),
  constraint vault_documents_disposed_check check ((status = 'disposed') = (disposed_at is not null)),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id)
);
create index vault_documents_contact_idx on public.vault_documents (client_id, contact_id);
create index vault_documents_opportunity_idx on public.vault_documents (client_id, opportunity_id);

create table public.vault_values (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint, -- null: the broker profile's own value
  kind text not null check (kind in ('ssn', 'itin', 'ein', 'dob', 'account_number')), -- VALUE_KINDS
  -- what shows masked: the last four digits, the year of a date of birth, or '' for an account number under 8 digits (Task 6)
  last4 text not null check (last4 ~ '^([0-9]{4})?$'),
  received_on date, -- the day the value was last saved, where its retention counts from when no deal applies
  retain_until date,
  legal_hold boolean not null default false,
  disposed_at timestamptz,
  updated_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vault_values_client_id_id_key unique (client_id, id),
  constraint vault_values_client_contact_kind_key unique nulls not distinct (client_id, contact_id, kind),
  -- A contact's numbers go with the contact (as its consents do), except under a legal hold (vault_values_guard_hold). Set null is not
  -- possible: a null contact means the broker's own value.
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade
);

-- One row per item: its data key wrapped with the KEK named by kek_version, and for a value its sealed text. Documents' sealed bytes
-- live in the vault bucket. No API role has any privilege on this table or usage on its schema.
create table private.vault_secrets (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  document_id bigint unique,
  value_id bigint unique,
  wrapped_key bytea not null check (octet_length(wrapped_key) <= 256),
  ciphertext bytea check (octet_length(ciphertext) <= 1024),
  kek_version text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vault_secrets_one_item_check check (num_nonnulls(document_id, value_id) = 1),
  constraint vault_secrets_value_ciphertext_check check ((value_id is not null) = (ciphertext is not null)),
  foreign key (client_id, document_id) references public.vault_documents (client_id, id) on delete cascade,
  foreign key (client_id, value_id) references public.vault_values (client_id, id) on delete cascade
);

-- Who did what to which item. user_id null: the document link. item_id has no foreign key: the row outlives the item.
create table public.vault_access_log (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  user_id uuid,
  item_kind text not null check (item_kind in ('document', 'value')),
  item_id bigint not null,
  action text not null check (action in ('view', 'download', 'reveal', 'upload', 'replace', 'dispose', 'failed_attempt', 'legal_hold')),
  reason text check (reason in ('review', 'submission', 'client_request', 'other')),
  reason_text text check (char_length(reason_text) <= 200),
  refusal text check (refusal in ('NO_ACCESS', 'STEP_UP', 'REASON', 'DISPOSED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vault_access_log_failed_attempt_check check ((action = 'failed_attempt') = (refusal is not null))
);
create index vault_access_log_client_created_idx on public.vault_access_log (client_id, created_at);

create trigger set_updated_at before update on public.vault_documents for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.vault_values for each row execute function private.set_updated_at();
create trigger set_updated_at before update on private.vault_secrets for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.vault_access_log for each row execute function private.set_updated_at();

alter table public.vault_documents enable row level security;
alter table public.vault_values enable row level security;
alter table private.vault_secrets enable row level security; -- no policy: closed even if a grant ever slips
alter table public.vault_access_log enable row level security;

revoke all on public.vault_documents, public.vault_values, public.vault_access_log from anon, authenticated, service_role;
revoke all on private.vault_secrets from public, anon, authenticated, service_role;
grant select on public.vault_documents, public.vault_values to authenticated;
grant select, insert, update, delete on public.vault_documents, public.vault_values to service_role;
-- append-only for every API role, the service role included: definer functions write it
grant select on public.vault_access_log to authenticated, service_role;

create policy vault_documents_select on public.vault_documents for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy vault_values_select on public.vault_values for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy vault_access_log_select on public.vault_access_log for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));
-- No write policy and no write grant for authenticated: the functions below (security definer) write these tables.

-- ---------------------------------------------------------------- helpers (no API role may call them)

-- MFA verified in the last 5 minutes (VAULT_MFA_SECONDS = 300 [A]): an aal2 token whose amr has a totp entry at most 300 seconds old.
create function private.mfa_fresh() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select auth.jwt() ->> 'aal') = 'aal2'
    and exists (select 1
                from jsonb_array_elements(case when jsonb_typeof((select auth.jwt()) -> 'amr') = 'array' then (select auth.jwt()) -> 'amr' end) e
                where e ->> 'method' = 'totp' and (e ->> 'timestamp')::numeric >= extract(epoch from now()) - 300),
    false);
$$;

-- How long each class is kept after its basis date (spec §6): identity and financial documents 2 years after last use (Safeguards
-- 314.4(c)(6)); lender disclosures, funding confirmations and the broker file 4 years (CA 10 CCR 952(d), NY 600.21, TX 7 TAC 86.311);
-- credit repair documents, dispute letters and consents 5 years ([A], TSR 310.5, CR §6.4). Lender agreements and the broker kit get no
-- date here: a lender agreement's is set when it ends (Task 18), and the broker kit is Trifecta's own file.
-- ponytail: Texas' "2 years after the final entry" branch only matters for entries more than 2 years after the close.
create function private.vault_retain_until(p_class text, p_basis date) returns date
language sql immutable parallel safe set search_path = ''
as $$
  select (case
    when p_class in ('identity', 'bank_statement', 'tax_return', 'credit_report', 'business_document') then p_basis + interval '2 years'
    when p_class in ('lender_disclosure', 'funding_confirmation', 'broker_file') then p_basis + interval '4 years'
    when p_class in ('croa_document', 'dispute_letter', 'consent_record') then p_basis + interval '5 years'
  end)::date;
$$;

-- The day an item's retention counts from, or null while it is still in use (ruling FR2):
--  * an item on a deal: null while the deal is open, else its close date;
--  * else an item of a contact: null while the contact has an open deal, else the newest close date of its deals;
--  * and never before the day the item was received: receiving it is a use, so a file received after the close is not disposed of early.
-- Null until received when nothing else applies. Close dates are UTC days.
create function private.vault_basis(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_received_on date) returns date
language plpgsql stable set search_path = ''
as $$
declare
  v_open boolean;
  v_closed date;
begin
  if p_opportunity_id is not null then
    select o.status = 'open', (o.closed_at at time zone 'UTC')::date into v_open, v_closed
    from public.opportunities o where o.client_id = p_client_id and o.id = p_opportunity_id;
  elsif p_contact_id is not null then
    select bool_or(o.status = 'open'), max((o.closed_at at time zone 'UTC')::date) into v_open, v_closed
    from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id;
  end if;
  if v_open then
    return null;
  end if;
  return greatest(v_closed, p_received_on);
end;
$$;

revoke execute on function private.mfa_fresh(), private.vault_retain_until(text, date), private.vault_basis(bigint, bigint, bigint, date)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- retention triggers

-- Security definer, owned by postgres, called only as triggers (FC1): members fire them (a deal moved to won, a contact deleted).

-- A document's date, when it is created, received or moved off its contact or deal (a delete sets those to null).
create function private.vault_documents_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.retain_until := private.vault_retain_until(new.class,
    private.vault_basis(new.client_id, new.contact_id, new.opportunity_id, new.received_on));
  return new;
end;
$$;

-- A value's date, when it is saved. The broker's own values (no contact) are not on the schedule.
create function private.vault_values_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.retain_until := case when new.contact_id is not null
    then private.vault_retain_until('identity', private.vault_basis(new.client_id, new.contact_id, null, new.received_on)) end;
  return new;
end;
$$;

-- A deal created, deleted, opened, closed or moved to another contact: its documents, and the values and deal-less documents of its
-- contacts (old and new), get their dates again. A reopened deal clears them.
create function private.vault_deal_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint := coalesce(new.client_id, old.client_id);
  v_deal_id bigint := coalesce(new.id, old.id);
  v_contacts bigint[] := array_remove(array[old.contact_id, new.contact_id], null);
begin
  update public.vault_documents d
  set retain_until = private.vault_retain_until(d.class, private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on))
  where d.client_id = v_client_id
    and (d.opportunity_id = v_deal_id or (d.opportunity_id is null and d.contact_id = any (v_contacts)));

  update public.vault_values v
  set retain_until = private.vault_retain_until('identity', private.vault_basis(v.client_id, v.contact_id, null, v.received_on))
  where v.client_id = v_client_id and v.contact_id = any (v_contacts);
  return null;
end;
$$;

-- A value under a legal hold is not deleted with its contact (55000). A client or agency delete takes it: by then the client is gone.
create function private.vault_values_guard_hold() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.legal_hold and exists (select 1 from public.clients c where c.id = old.client_id) then
    raise exception 'A vault item under legal hold cannot be deleted.' using errcode = '55000';
  end if;
  return old;
end;
$$;

revoke execute on function private.vault_documents_retain(), private.vault_values_retain(), private.vault_deal_retain(),
  private.vault_values_guard_hold() from public, anon, authenticated, service_role;

create trigger vault_documents_retain before insert or update of received_on, contact_id, opportunity_id on public.vault_documents
  for each row execute function private.vault_documents_retain();
create trigger vault_values_retain before insert or update of received_on, contact_id on public.vault_values
  for each row execute function private.vault_values_retain();
create trigger vault_deal_retain after insert or delete or update of status, closed_at, contact_id on public.opportunities
  for each row execute function private.vault_deal_retain();
create trigger vault_values_guard_hold before delete on public.vault_values
  for each row execute function private.vault_values_guard_hold();

-- ---------------------------------------------------------------- uploads and values (any member who reaches the client)

-- Starts an upload: the metadata row (pending), its secret row and an upload log row. The file name is the class and its number on
-- the deal (else the contact, else the client), and the extension comes from the type, never from the client (vaultFileName). 22023 for
-- a type not on the list; 23514 for an unknown class, a size over 25 MiB, or plain text other than a dispute letter; 23503 for a contact
-- or deal of another client.
create function public.vault_document_begin(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_class text, p_mime text,
  p_size int, p_wrapped_key bytea, p_kek_version text)
returns table (id bigint, storage_path text, file_name text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_ext text := case p_mime when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
                            when 'image/heic' then 'heic' when 'text/plain' then 'txt' end;
  v_n bigint;
  v_doc public.vault_documents;
begin
  perform private.require_client_access(p_client_id);
  if v_ext is null then
    raise exception 'unknown file type' using errcode = '22023';
  end if;

  -- ponytail: two uploads begun at the same moment can get the same number; a name labels a file, it is not a key.
  select count(*) + 1 into v_n
  from public.vault_documents d
  where d.client_id = p_client_id and d.class = p_class
    and case when p_opportunity_id is not null then d.opportunity_id = p_opportunity_id
             when p_contact_id is not null then d.contact_id = p_contact_id
             else d.contact_id is null and d.opportunity_id is null end;

  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, uploaded_by,
                                           storage_path)
  values (p_client_id, p_contact_id, p_opportunity_id, p_class, replace(p_class, '_', '-') || '-' || v_n || '.' || v_ext, p_mime, p_size,
          'pending', 'staff', (select auth.uid()), p_client_id || '/' || gen_random_uuid())
  returning * into v_doc;

  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  values (p_client_id, v_doc.id, p_wrapped_key, p_kek_version);
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (p_client_id, (select auth.uid()), 'document', v_doc.id, 'upload');

  return query select v_doc.id, v_doc.storage_path, v_doc.file_name;
end;
$$;

-- Marks a begun upload stored, received today. It takes no client id, so the check is on the row it finds (FC27): 42501 unless the
-- caller reaches the document's client and the document is pending.
create function public.vault_document_complete(p_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
begin
  select d.client_id into v_client_id from public.vault_documents d where d.id = p_document_id and d.status = 'pending' for update;
  if v_client_id is null or not private.has_client_access(v_client_id) then
    raise exception 'document not found' using errcode = '42501';
  end if;
  update public.vault_documents d set status = 'stored', received_on = current_date where d.id = p_document_id;
end;
$$;

-- Saves a value (sealed by the server, Task 8) and returns its id: the first save of a kind for a contact (or for the broker) is an
-- upload, the next a replace of the same row, logged as such. 55000 under a legal hold (the held value would be lost); 23514 for an
-- unknown kind or a bad last4; 23503 for a contact of another client.
create function public.vault_value_set(p_client_id bigint, p_contact_id bigint, p_kind text, p_last4 text, p_ciphertext bytea,
  p_wrapped_key bytea, p_kek_version text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_held boolean;
  v_action text := 'replace';
begin
  perform private.require_client_access(p_client_id);

  select v.id, v.legal_hold into v_id, v_held
  from public.vault_values v
  where v.client_id = p_client_id and v.contact_id is not distinct from p_contact_id and v.kind = p_kind
  for update;
  if v_held then
    raise exception 'A vault item under legal hold cannot be changed.' using errcode = '55000';
  end if;

  if v_id is null then
    v_action := 'upload';
    insert into public.vault_values (client_id, contact_id, kind, last4, received_on, updated_by)
    values (p_client_id, p_contact_id, p_kind, p_last4, current_date, (select auth.uid()))
    returning id into v_id;
  else
    update public.vault_values v
    set last4 = p_last4, received_on = current_date, updated_by = (select auth.uid()), disposed_at = null
    where v.id = v_id;
  end if;

  -- a disposed value has no secret row any more, so this is an insert or an update
  insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
  values (p_client_id, v_id, p_wrapped_key, p_ciphertext, p_kek_version)
  on conflict (value_id) do update set wrapped_key = excluded.wrapped_key, ciphertext = excluded.ciphertext, kek_version = excluded.kek_version;

  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (p_client_id, (select auth.uid()), 'value', v_id, v_action);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- vault_open

-- Opens a document (download) or a value (reveal). Never raises for a refusal, so its log row commits. In order:
--  * no such item: {"ok": false, "code": "NO_ACCESS"} and no log row (there is no client to log it against, FC26);
--  * NO_ACCESS: the caller has no vault power on the item's client (vault_client_ids: owners, admins, staff with the vault grant, aal2);
--  * REASON: the reason is not one of the four, Other has no text, or the text is over 200 characters or holds an SSN or card number;
--  * STEP_UP: MFA not verified in the last 5 minutes;
--  * DISPOSED: the item was disposed of (or has no secret any more).
-- Every call on an existing item writes its log row (failed_attempt with the refusal, or download / reveal) before it returns. The reason
-- is kept when it is on the list, the text when it passed. Success returns, bytea as base64: for a document its storage path, wrapped
-- key, KEK version and class; for a value its ciphertext, wrapped key, KEK version, client, contact and kind. The class (or the client,
-- contact and kind) is what the item was sealed under (ruling FR19, src/lib/vault/files.ts documentContext / valueContext).
create function public.vault_open(p_kind text, p_id bigint, p_reason text, p_reason_text text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_contact_id bigint;
  v_class text;
  v_path text;
  v_disposed boolean;
  v_secret private.vault_secrets;
  v_reason text := case when p_reason in ('review', 'submission', 'client_request', 'other') then p_reason end;
  v_text text := nullif(btrim(p_reason_text), '');
  v_text_ok boolean;
  v_refusal text;
begin
  if p_kind = 'document' then
    select d.client_id, d.contact_id, d.class, d.storage_path, d.status = 'disposed'
      into v_client_id, v_contact_id, v_class, v_path, v_disposed
    from public.vault_documents d where d.id = p_id;
    select * into v_secret from private.vault_secrets s where s.document_id = p_id;
  elsif p_kind = 'value' then
    select v.client_id, v.contact_id, v.kind, v.disposed_at is not null
      into v_client_id, v_contact_id, v_class, v_disposed
    from public.vault_values v where v.id = p_id;
    select * into v_secret from private.vault_secrets s where s.value_id = p_id;
  end if;
  if v_client_id is null then
    return jsonb_build_object('ok', false, 'code', 'NO_ACCESS');
  end if;

  v_text_ok := v_text is null or (char_length(v_text) <= 200 and private.sensitive_kind(v_text) is null);
  v_refusal := case
    when v_client_id not in (select private.vault_client_ids()) then 'NO_ACCESS'
    when v_reason is null or not v_text_ok or (v_reason = 'other' and v_text is null) then 'REASON'
    when not private.mfa_fresh() then 'STEP_UP'
    when v_disposed or v_secret.id is null then 'DISPOSED'
  end;

  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason, reason_text, refusal)
  values (v_client_id, (select auth.uid()), p_kind, p_id,
          case when v_refusal is not null then 'failed_attempt' when p_kind = 'document' then 'download' else 'reveal' end,
          v_reason, case when v_text_ok then v_text end, v_refusal);

  if v_refusal is not null then
    return jsonb_build_object('ok', false, 'code', v_refusal);
  end if;
  if p_kind = 'document' then
    return jsonb_build_object('ok', true, 'storage_path', v_path, 'wrapped_key', encode(v_secret.wrapped_key, 'base64'),
                              'kek_version', v_secret.kek_version, 'class', v_class);
  end if;
  return jsonb_build_object('ok', true, 'ciphertext', encode(v_secret.ciphertext, 'base64'), 'wrapped_key', encode(v_secret.wrapped_key, 'base64'),
                            'kek_version', v_secret.kek_version, 'client_id', v_client_id, 'contact_id', v_contact_id, 'kind', v_class);
end;
$$;

-- ---------------------------------------------------------------- legal hold (owners only) and bursts

-- Sets or lifts an item's legal hold, which stops its disposal. Owners of the item's agency only, after MFA (42501 for anyone else and
-- for an item that does not exist; 22023 for no on/off). Logged (legal_hold) and audited (vault.legal_hold, ids only); setting the
-- state it already has changes nothing.
create function public.vault_legal_hold_set(p_kind text, p_id bigint, p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_held boolean;
  v_agency_id bigint;
begin
  if p_kind = 'document' then
    select d.client_id, d.legal_hold into v_client_id, v_held from public.vault_documents d where d.id = p_id for update;
  elsif p_kind = 'value' then
    select v.client_id, v.legal_hold into v_client_id, v_held from public.vault_values v where v.id = p_id for update;
  end if;
  select c.agency_id into v_agency_id from public.clients c where c.id = v_client_id;
  if v_agency_id is null or v_agency_id not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only owners can set a legal hold.' using errcode = '42501';
  end if;
  if p_on is null then
    raise exception 'a legal hold is on or off' using errcode = '22023';
  end if;
  if v_held = p_on then
    return;
  end if;

  if p_kind = 'document' then
    update public.vault_documents d set legal_hold = p_on where d.id = p_id;
  else
    update public.vault_values v set legal_hold = p_on where v.id = p_id;
  end if;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (v_client_id, (select auth.uid()), p_kind, p_id, 'legal_hold');
  perform private.audit(v_agency_id, v_client_id, 'vault.legal_hold', 'vault_' || p_kind, p_id::text,
    jsonb_build_object('legal_hold', v_held), jsonb_build_object('legal_hold', p_on), (select auth.uid()));
end;
$$;

-- Per user and clock hour (UTC) in the last 24 hours, the downloads and reveals on a client when there are more than 20
-- (VAULT_BURST_PER_HOUR = 20 [A], CD V5): the Funding HQ flag. Security invoker: the log's policy limits it to owners and admins.
create function public.vault_open_bursts(p_client_id bigint) returns table (user_id uuid, hour timestamptz, opens int)
language sql stable security invoker set search_path = ''
as $$
  select l.user_id, date_trunc('hour', l.created_at, 'UTC'), count(*)::int
  from public.vault_access_log l
  where l.client_id = p_client_id and l.action in ('download', 'reveal') and l.created_at >= now() - interval '24 hours'
  group by 1, 2
  having count(*) > 20
  order by 2, 1;
$$;

revoke execute on function public.vault_document_begin(bigint, bigint, bigint, text, text, int, bytea, text), public.vault_document_complete(bigint),
  public.vault_value_set(bigint, bigint, text, text, bytea, bytea, text), public.vault_open(text, bigint, text, text),
  public.vault_legal_hold_set(text, bigint, boolean), public.vault_open_bursts(bigint) from public, anon;
grant execute on function public.vault_document_begin(bigint, bigint, bigint, text, text, int, bytea, text), public.vault_document_complete(bigint),
  public.vault_value_set(bigint, bigint, text, text, bytea, bytea, text), public.vault_open(text, bigint, text, text),
  public.vault_legal_hold_set(text, bigint, boolean), public.vault_open_bursts(bigint) to authenticated;
