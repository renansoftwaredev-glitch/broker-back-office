-- Grant writer Phase 4 Task 22 (spec §5.5, §15.1, §15.6; contract §12 C-2; rulings T19-b, T1-a, T21-a): the files an application is
-- exported as, and the client package stored once.
--  * The vault takes a ZIP, as grant evidence only (the client package, spec §15.1). No upload path makes one: vault_document_begin and
--    grant_document_begin take their extension from lists without it, so only grant_export_store_begin below writes a ZIP.
--  * grant_documents gets unique (workspace_id, id), the target of the export's workspace-bound key to its stored copy (global constraints).
--  * grant_exports: one per file made. The manifest names the rows the file is made from (src/lib/grants/writer/export/manifest.ts),
--    manifest_hash is the sha-256 of its canonical JSON, content_hash the sha-256 of the bytes made at creation. data_origin is the
--    proposal's, never the caller's (Phase 5 C-8). A client package is live data only (a table check: no path, the database owner's
--    included, makes one of test data) and points to its stored copy (grant_document_id). Phase 5's export_ref targets its id (C-2, B4).
--  * grant_export_create (members who reach the workspace, audited): an internal draft from drafting onward, at any later stage (ruling
--    T22-d, spec §15.1); a client package only by an owner or admin (checked first), at internal review, on live data (GR113, GR102). The manifest must be the proposal's: its research, data origin,
--    versions of its own sections (one each) and budget. Currency is not asked here: a draft of earlier text is listed, not refused (ruling
--    T21-a), and the release asks for a package of the current text (Task 23, GR111).
--  * grant_export_store_begin and grant_export_store (service role, storeClientPackage in src/lib/grants/writer/export/store.ts): the
--    package's pending vault row (the workspace's company, R1; its wrapped key; only for bytes of the package's own hash), recorded on the
--    export (begun_vault_document_id), then, once the sealed file is in Storage, that row and no other stored and its grant_documents row
--    (kind platform_export, no_text) written and pointed to. Once.
--  * grant_export_downloaded (members who reach the workspace): the download route's audit row, after the bytes passed their hash check.
--  * grant_export_tamper_detected (service role, the download route through scopedDb): the audit row of a stored package whose sealed file
--    no longer opens or no longer hashes to its content_hash, naming the member who downloaded it (as signing.tamper_detected).
--  * Fix round 1 (edited in place; nothing has merged this migration): begun_vault_document_id (M3), GR113 before the manifest's shape for a
--    package (M4), drafts at any stage from drafting (M5, T22-d), grant_export_tamper_detected (M2).
--  * private.grant_writer_export_never_read (trigger grant_writer_export_never_read on grant_documents): a platform_export row is written
--    only by grant_export_store, as no_text (T1-a: a person never uploads or links a "package made here"); its text status and its
--    "Read it anyway" never change, and no row becomes or stops being one. So no extraction path (the upload finish, Read it anyway, Try
--    again) ever queues it: our own draft never becomes evidence for itself (spec §15.6). The database owner is held to it too.

-- ---------------------------------------------------------------- the vault takes the client package's ZIP

-- As in 20261124100002_grants_documents.sql (the newest definitions); new: application/zip and .zip, for grant evidence only
alter table public.vault_documents drop constraint vault_documents_mime_check;
alter table public.vault_documents add constraint vault_documents_mime_check
  check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'text/plain',
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip'));
alter table public.vault_documents drop constraint vault_documents_file_name_check;
alter table public.vault_documents add constraint vault_documents_file_name_check
  check (file_name ~ '^[a-z]+(-[a-z]+)*-[1-9][0-9]*\.(pdf|jpg|png|heic|txt|docx|zip)$');
alter table public.vault_documents add constraint vault_documents_zip_check check (mime <> 'application/zip' or class = 'grant_evidence');

-- sync S2 (ruling S2-c): Phase 3's 20261124100132_grants_consents.sql adds the same key first; add it only where it is absent
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'grant_documents_workspace_id_id_key' and conrelid = 'public.grant_documents'::regclass) then
    alter table public.grant_documents add constraint grant_documents_workspace_id_id_key unique (workspace_id, id);
  end if;
end $$;

-- ---------------------------------------------------------------- the table

create table public.grant_exports (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  proposal_id bigint not null,
  purpose text not null check (purpose in ('internal_draft', 'client_package')),
  format text not null check (format in ('docx', 'pdf', 'zip')),
  manifest jsonb not null check (jsonb_typeof(manifest) = 'object'),
  manifest_hash text not null check (manifest_hash ~ '^[0-9a-f]{64}$'),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  grant_document_id bigint, -- the stored copy, a client package's only
  begun_vault_document_id bigint, -- the vault row grant_export_store_begin began for the package's file; grant_export_store takes only it
  data_origin text not null check (data_origin in ('live', 'simulated', 'fixture')),
  created_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_exports_workspace_id_id_key unique (workspace_id, id),
  constraint grant_exports_grant_document_id_key unique (grant_document_id),
  constraint grant_exports_purpose_format_check check ((purpose = 'client_package') = (format = 'zip')),
  constraint grant_exports_package_live_check check (purpose <> 'client_package' or data_origin = 'live'), -- GR102, spec §6.3
  constraint grant_exports_stored_check check (grant_document_id is null or purpose = 'client_package'),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, proposal_id) references public.grant_proposals (workspace_id, id) on delete cascade,
  -- the stored copy is the workspace's; a disposal that removes it leaves the export's record
  foreign key (workspace_id, grant_document_id) references public.grant_documents (workspace_id, id) on delete set null (grant_document_id)
);
create index grant_exports_client_workspace_idx on public.grant_exports (client_id, workspace_id);
create index grant_exports_workspace_proposal_idx on public.grant_exports (workspace_id, proposal_id);
create index grant_exports_workspace_document_idx on public.grant_exports (workspace_id, grant_document_id);

create trigger set_updated_at before update on public.grant_exports
  for each row execute function private.set_updated_at();

alter table public.grant_exports enable row level security;
revoke all on public.grant_exports from public, anon, authenticated, service_role;
grant select on public.grant_exports to authenticated, service_role;
create policy grant_exports_select on public.grant_exports for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));

-- ---------------------------------------------------------------- making an export

-- Records a file made from p_manifest whose bytes hash to p_content_hash, and returns its id. 42501 for a proposal the caller does not reach
-- (or none); 22023 for an application prepared outside the platform; 22023 hint manifest for a manifest not in Manifest's exact shape (its
-- ten keys; purpose and format, a ZIP for a client package only; this proposal, its research and data origin; no sign-offs until Task 23
-- records them; the renderer; an ISO time) or a content hash that is not sha-256 hex; GR113 for a client package by staff (before the
-- manifest is read), GR102 for one on test data; 22023 hint stage for an internal draft before drafting, and a client package off internal review;
-- 22023 hint versions for a version that is not one of this proposal's sections' (or two of one section); 22023 hint budget for a budget
-- not the proposal's. Audited.
create function public.grant_export_create(p_proposal_id bigint, p_manifest jsonb, p_content_hash text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals;
  v_app jsonb;
  v_m jsonb := p_manifest;
  v_purpose text := p_manifest ->> 'purpose';
  v_versions bigint[];
  v_origins text[];
  v_id bigint;
  v_me uuid := (select auth.uid());
  c_id constant text := '^[1-9][0-9]{0,17}$';
begin
  select p.* into v_p from public.grant_proposals p where p.id = p_proposal_id and p.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'proposal not found' using errcode = '42501';
  end if;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v_p.application_id;
  if v_app ->> 'prep_track' = 'outside' then
    raise exception 'This application is prepared outside the platform.' using errcode = '22023';
  end if;
  if v_purpose = 'client_package' and not private.is_client_admin(v_p.client_id) then
    raise exception 'Only an owner or admin can do this.' using errcode = 'GR113';
  end if;
  -- each test below is true or false, never null, once the ten keys are there (a JSON null fails its type test first)
  if jsonb_typeof(v_m) is distinct from 'object'
     or array(select k from jsonb_object_keys(case jsonb_typeof(v_m) when 'object' then v_m else '{}' end) k order by k collate "C")
        <> array['budgetId', 'createdAt', 'dataOrigin', 'format', 'inputId', 'proposalId', 'purpose', 'rendererVersion', 'signoffIds', 'versionIds']
     or v_purpose is null or v_purpose not in ('internal_draft', 'client_package')
     or (case v_purpose when 'client_package' then v_m ->> 'format' = 'zip' else v_m ->> 'format' in ('docx', 'pdf') end) is not true
     or jsonb_typeof(v_m -> 'proposalId') <> 'number' or (v_m -> 'proposalId')::text <> v_p.id::text
     or jsonb_typeof(v_m -> 'inputId') <> 'number' or (v_m -> 'inputId')::text <> v_p.input_id::text
     or (v_m ->> 'dataOrigin') is distinct from v_p.data_origin
     or v_m -> 'signoffIds' <> '[]'::jsonb
     or (v_m ->> 'rendererVersion') is distinct from 'grants-export-1'
     or jsonb_typeof(v_m -> 'createdAt') <> 'string' or (v_m ->> 'createdAt') !~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9](\.[0-9]{3})?Z$'
     or jsonb_typeof(v_m -> 'versionIds') <> 'array'
     or jsonb_typeof(v_m -> 'budgetId') not in ('null', 'number')
     or p_content_hash is null or p_content_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'This export is not in the expected form.' using errcode = '22023', hint = 'manifest';
  end if;

  if v_purpose = 'client_package' then
    -- the proposal, its research and its grant are all live (spec §6.3, fail closed)
    select array[i.data_origin, o.data_origin] into v_origins
    from public.grant_writer_inputs i, public.grant_opportunities o where i.id = v_p.input_id and o.id = (v_app ->> 'opportunity_id')::bigint;
    if v_p.data_origin <> 'live' or ('live' = all (v_origins)) is not true then
      raise exception 'Test data cannot be released to the client or exported as a client package.' using errcode = 'GR102';
    end if;
    if v_app ->> 'stage' is distinct from 'internal_review' then
      raise exception 'A client package is made at internal review.' using errcode = '22023', hint = 'stage';
    end if;
  elsif coalesce(v_app ->> 'stage', '') not in ('drafting', 'internal_review', 'client_review', 'ready_to_submit', 'submitted', 'awarded', 'declined',
                                                'withdrawn') then
    raise exception 'A draft file is made from drafting onward.' using errcode = '22023', hint = 'stage';
  end if;

  if exists (select 1 from jsonb_array_elements(v_m -> 'versionIds') e where jsonb_typeof(e) <> 'number' or e::text !~ c_id)
     or jsonb_array_length(v_m -> 'versionIds') > 1000 then
    raise exception 'Choose versions of this proposal''s sections, one a section.' using errcode = '22023', hint = 'versions';
  end if;
  v_versions := array(select e::text::bigint from jsonb_array_elements(v_m -> 'versionIds') e);
  if (select count(distinct v.section_id) from public.grant_section_versions v join public.grant_proposal_sections s on s.id = v.section_id
      where v.id = any (v_versions) and s.proposal_id = v_p.id) <> cardinality(v_versions) then
    raise exception 'Choose versions of this proposal''s sections, one a section.' using errcode = '22023', hint = 'versions';
  end if;
  if jsonb_typeof(v_m -> 'budgetId') = 'number'
     and not exists (select 1 from public.grant_budgets b where b.id::text = (v_m -> 'budgetId')::text and b.proposal_id = v_p.id) then
    raise exception 'Choose a budget of this proposal.' using errcode = '22023', hint = 'budget';
  end if;

  insert into public.grant_exports (client_id, workspace_id, proposal_id, purpose, format, manifest, manifest_hash, content_hash, data_origin, created_by)
  values (v_p.client_id, v_p.workspace_id, v_p.id, v_purpose, v_m ->> 'format', v_m,
          encode(sha256(convert_to(private.grant_json_canonical(v_m), 'UTF8')), 'hex'), p_content_hash, v_p.data_origin, v_me)
  returning id into v_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_export.create', 'grant_export',
    v_id::text, null, jsonb_build_object('proposal_id', v_p.id, 'purpose', v_purpose, 'format', v_m ->> 'format', 'content_hash', p_content_hash,
                                         'data_origin', v_p.data_origin), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_export_create(bigint, jsonb, text) from public, anon, service_role;
grant execute on function public.grant_export_create(bigint, jsonb, text) to authenticated;

-- The download route's audit row, written after the bytes passed their hash check. 42501 for an export the caller does not reach.
create function public.grant_export_downloaded(p_export_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_e public.grant_exports;
begin
  select e.* into v_e from public.grant_exports e where e.id = p_export_id and e.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'export not found' using errcode = '42501';
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_e.client_id), v_e.client_id, 'grant_export.download', 'grant_export',
    v_e.id::text, null, jsonb_build_object('purpose', v_e.purpose, 'format', v_e.format, 'content_hash', v_e.content_hash), (select auth.uid()));
end;
$$;
revoke execute on function public.grant_export_downloaded(bigint) from public, anon, service_role;
grant execute on function public.grant_export_downloaded(bigint) to authenticated;

-- ---------------------------------------------------------------- the stored client package (service role)

-- The client package's pending vault row, of the workspace's company, holding its wrapped key, for bytes whose sha-256 is the package's
-- content_hash; returns its id and Storage path. 22023 for an export that is not a client package or is stored already, 22023 hint hash
-- for bytes of another hash, GR102 for test data. Sealed and put in Storage by storeClientPackage, then grant_export_store.
create function public.grant_export_store_begin(p_export_id bigint, p_content_hash text, p_size int, p_wrapped_key bytea, p_kek_version text)
returns table (id bigint, storage_path text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_e public.grant_exports;
  v_company bigint;
  v_n bigint;
  v_doc public.vault_documents;
begin
  select e.* into v_e from public.grant_exports e where e.id = p_export_id for update;
  if not found or v_e.purpose <> 'client_package' or v_e.grant_document_id is not null then
    raise exception 'Only a client package not stored yet is stored.' using errcode = '22023';
  end if;
  if v_e.data_origin <> 'live' or (select p.data_origin from public.grant_proposals p where p.id = v_e.proposal_id) <> 'live' then
    raise exception 'Test data cannot be released to the client or exported as a client package.' using errcode = 'GR102';
  end if;
  if p_content_hash is distinct from v_e.content_hash then
    raise exception 'These are not the package''s bytes.' using errcode = '22023', hint = 'hash';
  end if;
  select w.company_id into v_company from public.grant_workspaces w where w.id = v_e.workspace_id;
  -- ponytail: as vault_document_begin, two packages begun at the same moment can get the same number; a name labels a file, it is not a key
  select count(*) + 1 into v_n from public.vault_documents d
  where d.client_id = v_e.client_id and d.company_id = v_company and d.class = 'grant_evidence' and d.mime = 'application/zip';
  insert into public.vault_documents as d (client_id, company_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  values (v_e.client_id, v_company, 'grant_evidence', 'grant-package-' || v_n || '.zip', 'application/zip', p_size, 'pending', 'staff', v_e.created_by,
          v_e.client_id || '/' || gen_random_uuid())
  returning * into v_doc;
  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) values (v_e.client_id, v_doc.id, p_wrapped_key, p_kek_version);
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (v_e.client_id, v_e.created_by, 'document', v_doc.id, 'upload');
  -- a begin again (a file that did not reach Storage) replaces the pairing; the abandoned pending row is the vault's to dispose of
  update public.grant_exports e set begun_vault_document_id = v_doc.id where e.id = v_e.id;
  return query select v_doc.id, v_doc.storage_path;
end;
$$;

-- The client package's file is in Storage: its vault row (the one grant_export_store_begin began for it and recorded on the export: still
-- pending, a ZIP of the workspace's company, linked nowhere) is stored, linked to the workspace as a grant document of kind platform_export with no text to read, and the
-- export points to it. Returns the grant document's id. 22023 for an export that is not a client package or is stored already, and for a
-- vault row that is not its file; GR102 for test data. Stored after the link, so the upload finish (private.grant_document_stored) sees a
-- no_text row and queues nothing.
create function public.grant_export_store(p_export_id bigint, p_vault_document_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_e public.grant_exports;
  v_doc public.vault_documents;
  v_id bigint;
begin
  select e.* into v_e from public.grant_exports e where e.id = p_export_id for update;
  if not found or v_e.purpose <> 'client_package' or v_e.grant_document_id is not null then
    raise exception 'Only a client package not stored yet is stored.' using errcode = '22023';
  end if;
  if v_e.data_origin <> 'live' or (select p.data_origin from public.grant_proposals p where p.id = v_e.proposal_id) <> 'live' then
    raise exception 'Test data cannot be released to the client or exported as a client package.' using errcode = 'GR102';
  end if;
  select d.* into v_doc from public.vault_documents d join public.grant_workspaces w on w.id = v_e.workspace_id
  where d.id = p_vault_document_id and d.id = v_e.begun_vault_document_id and d.client_id = v_e.client_id and d.company_id = w.company_id
    and d.class = 'grant_evidence'
    and d.mime = 'application/zip' and d.status = 'pending'
    and not exists (select 1 from public.grant_documents g where g.vault_document_id = d.id)
  for update of d;
  if not found then
    raise exception 'This is not the package''s file.' using errcode = '22023';
  end if;

  perform set_config('app.grant_export_storing', 'on', true);
  insert into public.grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, text_status, linked_by)
  values (v_e.client_id, v_doc.company_id, v_e.workspace_id, v_doc.id, 'platform_export', 'no_text', v_e.created_by)
  returning id into v_id;
  perform set_config('app.grant_export_storing', '', true);
  update public.vault_documents d set status = 'stored', received_on = current_date where d.id = v_doc.id;
  update public.grant_exports e set grant_document_id = v_id where e.id = v_e.id;
  return v_id;
end;
$$;
revoke execute on function public.grant_export_store_begin(bigint, text, int, bytea, text), public.grant_export_store(bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.grant_export_store_begin(bigint, text, int, bytea, text), public.grant_export_store(bigint, bigint) to service_role;

-- Fix round 1 (M2): the audit row of a stored client package whose sealed file failed its check at download (it no longer opens, or its
-- bytes no longer hash to content_hash), naming p_actor, the member who downloaded it, as signing.tamper_detected names the finder. The
-- download route calls it through scopedDb, after the member's own session read the export and vault_open logged the open. 42501 for an
-- export of another client (or none); 22023 for one that is not a stored client package.
create function public.grant_export_tamper_detected(p_client_id bigint, p_export_id bigint, p_actor uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_e public.grant_exports;
begin
  select e.* into v_e from public.grant_exports e where e.id = p_export_id and e.client_id = p_client_id;
  if not found then
    raise exception 'export not found' using errcode = '42501';
  end if;
  if v_e.purpose <> 'client_package' or v_e.grant_document_id is null then
    raise exception 'Only a stored client package is checked this way.' using errcode = '22023';
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_e.client_id), v_e.client_id, 'grant_export.tamper_detected', 'grant_export',
    v_e.id::text, null, jsonb_build_object('content_hash', v_e.content_hash, 'grant_document_id', v_e.grant_document_id), p_actor);
end;
$$;
revoke execute on function public.grant_export_tamper_detected(bigint, bigint, uuid) from public, anon, authenticated;
grant execute on function public.grant_export_tamper_detected(bigint, bigint, uuid) to service_role;

-- ---------------------------------------------------------------- a package made here is never read (spec §15.6, T1-a)

create function private.grant_writer_export_never_read() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.kind = 'platform_export'
       and (coalesce(current_setting('app.grant_export_storing', true), '') <> 'on' or new.text_status <> 'no_text' or new.unscanned_ack_at is not null) then
      raise exception 'Only the platform stores a package made here.' using errcode = '42501';
    end if;
  elsif 'platform_export' in (old.kind, new.kind)
        and (new.kind is distinct from old.kind or new.text_status is distinct from old.text_status
             or new.unscanned_ack_at is distinct from old.unscanned_ack_at) then
    raise exception 'A package made here is never read for facts.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_writer_export_never_read() from public, anon, authenticated, service_role;
create trigger grant_writer_export_never_read before insert or update of kind, text_status, unscanned_ack_at on public.grant_documents
  for each row execute function private.grant_writer_export_never_read();
