-- Grant intelligence Task 2 (spec §4.3, §7.2 step 1, §8, §11; R1, F3): the vault holds grant evidence, a vault document belongs to at most
-- one company, and a grant workspace links only documents of its own company.
--  * vault_documents: the class grant_evidence, DOCX (type and docx file name), and company_id with unique (client_id, company_id, id), the
--    target of the link's company-bound key. A trigger keeps the company while a link points to the document (GR002).
--  * grant_documents: a vault document linked to a workspace. Two composite foreign keys carry the company, so the workspace and the
--    document are the same company's for every writer, the superuser included. Members read the links of the workspaces they reach.
--  * grant_settings: one row per agency, its rule for files not scanned for malware (no row: ask).
--  * grant_document_link ("Use as grant evidence"; an existing document needs the vault power and a class that may be grant evidence,
--    fix round 1, ruling T2-a), private.grant_document_bind_upload (the upload path, Task 11), grant_document_read_unscanned ("Read it
--    anyway") and grant_settings_save (owners and admins, GR004), each audited.
--  * private.grant_document_reachable and vault_open: staff open the documents linked to the workspaces they reach. Shared vault code:
--    flagged for the merge with the funding lanes.

-- ---------------------------------------------------------------- the vault takes grant evidence and DOCX

alter table public.vault_documents drop constraint vault_documents_class_check;
alter table public.vault_documents add constraint vault_documents_class_check
  check (class in ('identity', 'bank_statement', 'tax_return', 'credit_report', 'business_document', 'funding_confirmation', 'lender_disclosure',
                   'broker_file', 'croa_document', 'dispute_letter', 'consent_record', 'lender_agreement', 'broker_kit', 'contract', 'grant_evidence'));
-- UPLOAD_TYPES, and text/plain for dispute letters only (FC49); DOCX only with the standard main-document type, so no macro-enabled file
alter table public.vault_documents drop constraint vault_documents_mime_check;
alter table public.vault_documents add constraint vault_documents_mime_check
  check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'text/plain',
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
alter table public.vault_documents drop constraint vault_documents_file_name_check;
alter table public.vault_documents add constraint vault_documents_file_name_check
  check (file_name ~ '^[a-z]+(-[a-z]+)*-[1-9][0-9]*\.(pdf|jpg|png|heic|txt|docx)$');

-- the company a document belongs to (R1): set by grant_document_link or the grant upload, never by a member. The unique key leads with
-- the foreign key's columns, so it is the foreign key's index too.
alter table public.vault_documents
  add column company_id bigint,
  add constraint vault_documents_client_company_id_key unique (client_id, company_id, id),
  add foreign key (client_id, company_id) references public.companies (client_id, id) on delete set null (company_id);

-- ---------------------------------------------------------------- tables

create table public.grant_documents (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  company_id bigint not null,
  workspace_id bigint not null,
  vault_document_id bigint not null,
  kind text not null check (kind in ('business_plan', 'financial_statement', 'project_budget', 'registration', 'past_application',
                                     'award_notice', 'impact_report', 'support_letter', 'other')),
  doc_date date,
  valid_until date,
  text_status text not null default 'pending'
    check (text_status in ('pending', 'awaiting_ack', 'blocked', 'read', 'no_text', 'too_large', 'failed')),
  pages int check (pages >= 0),
  -- never clean until a scanner says so (F3); no scanner is connected in Phases 1-2
  scan_status text not null default 'unscanned' check (scan_status in ('unscanned', 'clean', 'infected', 'scan_failed')),
  unscanned_ack_by uuid, -- who chose "Read it anyway"; no foreign key: the record outlives the account (as the vault's uploaded_by)
  unscanned_ack_at timestamptz,
  linked_by uuid, -- no foreign key, as above
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_documents_workspace_document_key unique (workspace_id, vault_document_id),
  -- the workspace is this company's, and so is the document: a null or other company on the document cannot match (spec §4.3.1)
  foreign key (client_id, company_id, workspace_id) references public.grant_workspaces (client_id, company_id, id) on delete cascade,
  foreign key (client_id, company_id, vault_document_id) references public.vault_documents (client_id, company_id, id) on delete cascade
);
create index grant_documents_workspace_idx on public.grant_documents (client_id, company_id, workspace_id);
create index grant_documents_document_idx on public.grant_documents (client_id, company_id, vault_document_id); -- reachable, the trigger

create table public.grant_settings (
  agency_id bigint primary key references public.agencies (id) on delete cascade,
  unscanned_policy text not null default 'ask' check (unscanned_policy in ('ask', 'block', 'allow')),
  updated_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(), -- the house rule for every public table (schema.test.sql)
  updated_at timestamptz not null default now()
);

create trigger set_updated_at before update on public.grant_documents
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_settings
  for each row execute function private.set_updated_at();

-- A document linked to a grant workspace keeps its company, whoever writes (spec §4.3.1). Definer: the links are read past RLS.
create function private.vault_document_company_kept() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.grant_documents g
             where g.client_id = old.client_id and g.company_id = old.company_id and g.vault_document_id = old.id) then
    raise exception 'A document linked to a grant workspace cannot change company.' using errcode = 'GR002';
  end if;
  return new;
end;
$$;
revoke execute on function private.vault_document_company_kept() from public, anon, authenticated, service_role;

create trigger vault_documents_company_kept before update of company_id on public.vault_documents
  for each row when (new.company_id is distinct from old.company_id) execute function private.vault_document_company_kept();

alter table public.grant_documents enable row level security;
alter table public.grant_settings enable row level security;

revoke all on public.grant_documents, public.grant_settings from public, anon, authenticated, service_role;
grant select on public.grant_documents, public.grant_settings to authenticated, service_role;

create policy grant_documents_select on public.grant_documents for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- every member reads the agency's rule (staff see "Read it anyway" or not); only grant_settings_save writes it
create policy grant_settings_select on public.grant_settings for select to authenticated
  using (agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))));
-- No write policy and no write grant: the functions below (security definer) write.

-- ---------------------------------------------------------------- who reaches a linked document

-- True when a link joins the document to a workspace the caller reaches (after MFA) and the document's company is that workspace's (the
-- foreign keys guarantee it; the join says it again). vault_open's staff check. No API role calls it.
create function private.grant_document_reachable(p_document_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.vault_documents d
    join public.grant_documents g on g.client_id = d.client_id and g.company_id = d.company_id and g.vault_document_id = d.id
    join public.grant_workspaces w on w.client_id = g.client_id and w.company_id = g.company_id and w.id = g.workspace_id
    where d.id = p_document_id and w.id in (select private.grant_workspace_ids()));
$$;
revoke execute on function private.grant_document_reachable(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- linking

-- "Use as grant evidence": links a vault document of the workspace's company and returns the link's id. 42501 for a workspace the caller
-- does not reach (or none), and for an existing document when the caller has no vault power over the client (owners, admins and staff
-- with the vault grant; ruling T2-a), because a link opens the document to every staff member of the workspace. A grant_evidence upload
-- that grant_document_bind_upload bound to this company needs none. GR001 for a document of another client (or none), one bound to
-- another company, one whose contact or deal is another company's, and one that names no company at all (no contact, no deal, no upload
-- binding). 22023 for an archived workspace, a disposed document and the classes that are never grant evidence. 23505 when it is linked
-- already, 23514 for a kind not on the list. A document with no company yet takes the workspace's. Audited.
create function public.grant_document_link(p_workspace_id bigint, p_vault_document_id bigint, p_kind text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_company bigint;
  v_workspace_status text;
  v_class text;
  v_status text;
  v_doc_company bigint;
  v_contact_company bigint;
  v_deal_company bigint;
  v_id bigint;
begin
  select w.client_id, w.company_id, w.status into v_client, v_company, v_workspace_status
  from public.grant_workspaces w where w.id = p_workspace_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if v_workspace_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;

  select d.class, d.status, d.company_id, k.company_id, o.company_id
    into v_class, v_status, v_doc_company, v_contact_company, v_deal_company
  from public.vault_documents d
  left join public.contacts k on k.client_id = d.client_id and k.id = d.contact_id
  left join public.opportunities o on o.client_id = d.client_id and o.id = d.opportunity_id
  where d.id = p_vault_document_id and d.client_id = v_client
  for update of d;
  -- R1: every company the document names is the workspace's (its own binding, its contact's, its deal's), and it names at least one
  if not found
     or coalesce(v_doc_company, v_company) <> v_company
     or coalesce(v_contact_company, v_company) <> v_company
     or coalesce(v_deal_company, v_company) <> v_company
     or num_nonnulls(v_doc_company, v_contact_company, v_deal_company) = 0 then
    raise exception 'This document belongs to another company or to none.' using errcode = 'GR001';
  end if;
  if v_status = 'disposed' then
    raise exception 'This document has been disposed of.' using errcode = '22023';
  end if;
  -- a person's identity and credit records, and the credit repair files, never go to a grant workspace (ruling T2-a)
  if v_class in ('identity', 'credit_report', 'croa_document', 'dispute_letter', 'consent_record') then
    raise exception 'This kind of document cannot be used as grant evidence.' using errcode = '22023';
  end if;
  -- (is not distinct from: an unbound upload, company null, is an existing document like any other)
  if not (v_class = 'grant_evidence' and v_doc_company is not distinct from v_company)
     and v_client not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant can use an existing vault document as grant evidence.'
      using errcode = '42501';
  end if;

  update public.vault_documents d set company_id = v_company where d.id = p_vault_document_id and d.company_id is null;
  insert into public.grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, linked_by)
  values (v_client, v_company, p_workspace_id, p_vault_document_id, p_kind, (select auth.uid()))
  returning id into v_id;

  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_document.link', 'grant_document',
    v_id::text, null, jsonb_build_object('workspace_id', p_workspace_id, 'vault_document_id', p_vault_document_id, 'kind', p_kind),
    (select auth.uid()));
  -- Task 7: enqueue
  return v_id;
end;
$$;

-- A new grant upload takes the workspace's company (spec §4.3.1, "New grant upload"): Task 11's upload calls it right after the vault row
-- is made, then links it with grant_document_link, which accepts the binding as the document's company. 42501 for a workspace the caller
-- does not reach (or none). GR001 for a document of another client (or none), one that is not grant_evidence (an existing document is
-- linked instead, by its contact or deal), and one whose binding, contact or deal is another company's. Audited when it binds.
create function private.grant_document_bind_upload(p_workspace_id bigint, p_vault_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_company bigint;
  v_class text;
  v_doc_company bigint;
  v_contact_company bigint;
  v_deal_company bigint;
begin
  select w.client_id, w.company_id into v_client, v_company
  from public.grant_workspaces w where w.id = p_workspace_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  select d.class, d.company_id, k.company_id, o.company_id into v_class, v_doc_company, v_contact_company, v_deal_company
  from public.vault_documents d
  left join public.contacts k on k.client_id = d.client_id and k.id = d.contact_id
  left join public.opportunities o on o.client_id = d.client_id and o.id = d.opportunity_id
  where d.id = p_vault_document_id and d.client_id = v_client
  for update of d;
  if not found
     or v_class <> 'grant_evidence'
     or coalesce(v_doc_company, v_company) <> v_company
     or coalesce(v_contact_company, v_company) <> v_company
     or coalesce(v_deal_company, v_company) <> v_company then
    raise exception 'This document belongs to another company or to none.' using errcode = 'GR001';
  end if;

  update public.vault_documents d set company_id = v_company where d.id = p_vault_document_id and d.company_id is null;
  if found then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_document.upload',
      'vault_document', p_vault_document_id::text, null, jsonb_build_object('workspace_id', p_workspace_id, 'company_id', v_company),
      (select auth.uid()));
  end if;
end;
$$;
revoke execute on function private.grant_document_bind_upload(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- files not scanned for malware (F3)

-- "Read it anyway" on a linked document that has not been scanned. 42501 for a link of a workspace the caller does not reach (or none);
-- 22023 for an archived workspace or a disposed document; GR010 when the agency's rule is block; 22023 for a file that is not unscanned
-- (an infected or failed scan is never read, a clean one needs no choice). Otherwise records who chose and when, once, audited with the
-- rule it was made under.
create function public.grant_document_read_unscanned(p_grant_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_scan text;
  v_workspace_status text;
  v_status text;
  v_policy text;
begin
  select g.client_id, g.scan_status, w.status, d.status into v_client, v_scan, v_workspace_status, v_status
  from public.grant_documents g
  join public.grant_workspaces w on w.id = g.workspace_id
  join public.vault_documents d on d.id = g.vault_document_id
  where g.id = p_grant_document_id and g.workspace_id in (select private.grant_workspace_ids())
  for update of g;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  if v_workspace_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_status = 'disposed' then
    raise exception 'This document has been disposed of.' using errcode = '22023';
  end if;
  v_policy := coalesce((select s.unscanned_policy from public.grant_settings s join public.clients c on c.agency_id = s.agency_id
                        where c.id = v_client), 'ask');
  if v_policy = 'block' then
    raise exception 'Your agency does not read files that have not been scanned for malware.' using errcode = 'GR010';
  end if;
  if v_scan <> 'unscanned' then
    raise exception 'only an unscanned file is read this way' using errcode = '22023';
  end if;

  update public.grant_documents g set unscanned_ack_by = (select auth.uid()), unscanned_ack_at = now()
  where g.id = p_grant_document_id and g.unscanned_ack_at is null;
  if found then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_document.read_unscanned',
      'grant_document', p_grant_document_id::text, null, jsonb_build_object('unscanned_policy', v_policy), (select auth.uid()));
  end if;
  -- Task 7: enqueue
end;
$$;

-- The agency's rule for unscanned files (spec §4.3.1, Sources page). 42501 for an agency the caller is not in (or without MFA), GR004 for
-- staff, 23514 for a rule not on the list. Audited when the rule changes (no row reads as ask).
create function public.grant_settings_save(p_agency_id bigint, p_unscanned_policy text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before text;
begin
  if not private.is_agency_member(p_agency_id) then
    raise exception 'agency not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(p_agency_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;

  select s.unscanned_policy into v_before from public.grant_settings s where s.agency_id = p_agency_id for update;
  insert into public.grant_settings as s (agency_id, unscanned_policy, updated_by) values (p_agency_id, p_unscanned_policy, (select auth.uid()))
  on conflict (agency_id) do update set unscanned_policy = excluded.unscanned_policy, updated_by = excluded.updated_by;

  if coalesce(v_before, 'ask') <> p_unscanned_policy then
    perform private.audit(p_agency_id, null, 'grant_settings.save', 'grant_settings', p_agency_id::text,
      jsonb_build_object('unscanned_policy', coalesce(v_before, 'ask')), jsonb_build_object('unscanned_policy', p_unscanned_policy),
      (select auth.uid()));
  end if;
end;
$$;

revoke execute on function public.grant_document_link(bigint, bigint, text), public.grant_document_read_unscanned(bigint),
  public.grant_settings_save(bigint, text) from public, anon;
grant execute on function public.grant_document_link(bigint, bigint, text), public.grant_document_read_unscanned(bigint),
  public.grant_settings_save(bigint, text) to authenticated;

-- ---------------------------------------------------------------- vault_open: staff open the documents of their workspaces (spec §8)

-- As in 20261112000600_qf3_fix_round_1.sql; new: a document linked to a workspace the caller reaches (grant_document_reachable) passes
-- the access check as the vault grant does. Every other line is unchanged: NO_ACCESS for an outsider leaves no row, the reason, MFA,
-- disposed, pending and TOO_MANY rules and the log row before anything is returned. Its grants are kept (create or replace).
create or replace function public.vault_open(p_kind text, p_id bigint, p_reason text, p_reason_text text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_contact_id bigint;
  v_class text;
  v_path text;
  v_disposed boolean;
  v_status text;
  v_secret private.vault_secrets;
  v_reason text := case when p_reason in ('review', 'submission', 'client_request', 'other') then p_reason end;
  v_text text := nullif(btrim(p_reason_text), '');
  v_text_ok boolean;
  v_refusal text;
begin
  if p_kind = 'document' then
    select d.client_id, d.contact_id, d.class, d.storage_path, d.status = 'disposed', d.status
      into v_client_id, v_contact_id, v_class, v_path, v_disposed, v_status
    from public.vault_documents d where d.id = p_id;
    select * into v_secret from private.vault_secrets s where s.document_id = p_id;
  elsif p_kind = 'value' then
    select v.client_id, v.contact_id, v.kind, v.disposed_at is not null
      into v_client_id, v_contact_id, v_class, v_disposed
    from public.vault_values v where v.id = p_id;
    select * into v_secret from private.vault_secrets s where s.value_id = p_id;
  end if;
  -- SA3: an unknown item, or a client outside the caller's own agency work, is the same NO_ACCESS, and nothing goes into that client's
  -- log. Fix round 1 (Minor 3): "inside" is membership (client_ids_of the token's user, whatever the token's state), so a member's
  -- password-only or signed-out try is still logged in their own agency's log; the vault grant counts as inside too
  if v_client_id is null
     or (v_client_id not in (select private.client_ids_of((select auth.uid()))) and v_client_id not in (select private.vault_client_ids())) then
    return jsonb_build_object('ok', false, 'code', 'NO_ACCESS');
  end if;

  v_text_ok := v_text is null or (char_length(v_text) <= 200 and private.sensitive_kind(v_text) is null);
  v_refusal := case
    -- grants Task 2: staff also open a document linked to a grant workspace they reach (a document id only, never a value's)
    when v_client_id not in (select private.vault_client_ids())
         and not (p_kind = 'document' and private.grant_document_reachable(p_id)) then 'NO_ACCESS'
    when v_reason is null or not v_text_ok or (v_reason = 'other' and v_text is null) then 'REASON'
    when not private.mfa_fresh() then 'STEP_UP'
    when v_disposed or v_secret.id is null then 'DISPOSED'
    when v_status <> 'stored' then 'PENDING' -- documents only: a value has no status (null)
  end;

  -- SA3: the cap. ponytail: counted without a lock, so refusals at the same instant can pass it by a few; a lock per user if that matters.
  if v_refusal is not null
     and (select count(*) from public.vault_access_log l
          where l.user_id = (select auth.uid()) and l.action = 'failed_attempt' and l.created_at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('ok', false, 'code', 'TOO_MANY');
  end if;

  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason, reason_text, refusal)
  values (v_client_id, (select auth.uid()), p_kind, p_id,
          case when v_refusal is not null then 'failed_attempt' when p_kind = 'document' then 'download' else 'reveal' end,
          case when v_refusal is distinct from 'NO_ACCESS' then v_reason end,
          case when v_refusal is distinct from 'NO_ACCESS' and v_text_ok then v_text end,
          v_refusal);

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
