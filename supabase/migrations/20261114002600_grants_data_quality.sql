-- Grant intelligence final review, fix wave B (data quality; I-5 and the Task 11 carry items).
--  * public.grant_detail_fetches_queue (F-B1, I-5; ruling P7: the worker's, service role only): the daily sync's last page queues a detail
--    fetch for the Grants.gov records of its origin that this run's search saw (retrieved since the run began) and that were never read in
--    full, or changed in the search after their last full read (a change row detected after detail_retrieved_at; a full read's own change
--    row carries its own time, so it never counts), oldest first seen first. Every fetch_detail job made in the UTC day counts against its
--    budget of 300, whoever queued it (the not-seen step, a grant's page); a record whose fetch is queued or running gets none, and neither
--    does one whose fetch finished after it was first seen or last changed and still left it unread (Grants.gov has no full record of it:
--    it waits for its next change, or for the 30-day trim of finished jobs, so such records never take the oldest places every day). A
--    failed fetch is tried again. One run at a time (a transaction lock), so two runs cannot spend the budget twice. Returns how many it queued.
--  * public.grant_scan_statuses (carry, Task 11; spec §11 "wherever it appears"): grant_scan_status for many documents in one call, for the
--    vault's lists, the application packs and the contract file views: each document's worst grant-link status, none for a document with no
--    link or a client the caller does not reach.
--  * The Documents tab's refusals by code, never by message text (carry, Task 11): grant_document_link, grant_document_read_unscanned,
--    grant_document_begin and grant_document_retry are re-created with their full bodies and grants; each refusal the action words keeps its
--    text and gets its own code: GR014 an archived workspace, GR015 a disposed document, GR016 a kind that is never grant evidence, GR017 an
--    existing document without the vault grant, GR018 a choice for a file that needs none, GR019 nothing to read again, GR020 a file being
--    read now. Every other check is unchanged.

-- ---------------------------------------------------------------- F-B1: the records to read in full

create function public.grant_detail_fetches_queue(p_data_origin text, p_since timestamptz) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_left int;
  v_id bigint;
  v_n int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('grant_detail_fetches_queue'));
  v_left := 300 - (select count(*) from public.grant_jobs j
                   where j.kind = 'fetch_detail' and j.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC');
  for v_id in
    select o.id from public.grant_opportunities o
    where o.source_key = 'grants_gov' and o.data_origin = p_data_origin and o.retrieved_at >= p_since
      and (o.detail_retrieved_at is null
           or exists (select 1 from public.grant_opportunity_changes c where c.opportunity_id = o.id and c.detected_at > o.detail_retrieved_at))
      and not exists (select 1 from public.grant_jobs j where j.dedupe_key = 'fetch_detail:' || o.id and j.status in ('queued', 'running'))
      -- a fetch that finished since the record was first seen or last changed, yet left it unread: Grants.gov has no full record of it
      and not exists (select 1 from public.grant_jobs j where j.dedupe_key = 'fetch_detail:' || o.id and j.status = 'done'
                       and j.created_at > coalesce((select max(c.detected_at) from public.grant_opportunity_changes c where c.opportunity_id = o.id), o.created_at))
    order by o.created_at, o.id
    limit greatest(v_left, 0)
  loop
    perform private.grant_job_enqueue('fetch_detail', jsonb_build_object('opportunity_id', v_id), null, 'fetch_detail:' || v_id, null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke execute on function public.grant_detail_fetches_queue(text, timestamptz) from public, anon, authenticated;
grant execute on function public.grant_detail_fetches_queue(text, timestamptz) to service_role;

-- ---------------------------------------------------------------- "Not scanned for malware" in the lists

create function public.grant_scan_statuses(p_document_ids bigint[]) returns table (document_id bigint, scan_status text)
language sql stable security definer set search_path = ''
as $$
  select distinct on (d.id) d.id, g.scan_status
  from public.vault_documents d
  join public.grant_documents g on g.client_id = d.client_id and g.vault_document_id = d.id
  where d.id = any (p_document_ids) and private.has_client_access(d.client_id)
  order by d.id, case g.scan_status when 'infected' then 0 when 'scan_failed' then 1 when 'unscanned' then 2 else 3 end;
$$;

revoke execute on function public.grant_scan_statuses(bigint[]) from public, anon, service_role;
grant execute on function public.grant_scan_statuses(bigint[]) to authenticated;

-- ---------------------------------------------------------------- the Documents tab's refusals by code

-- As in 20261114000700_grants_ai_runs.sql (its newest body); new: GR014, GR015, GR016 and GR017 in place of 22023 and the vault grant's 42501.
create or replace function public.grant_document_link(p_workspace_id bigint, p_vault_document_id bigint, p_kind text) returns bigint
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
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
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
    raise exception 'This document has been disposed of.' using errcode = 'GR015';
  end if;
  -- a person's identity and credit records, and the credit repair files, never go to a grant workspace (ruling T2-a)
  if v_class in ('identity', 'credit_report', 'croa_document', 'dispute_letter', 'consent_record') then
    raise exception 'This kind of document cannot be used as grant evidence.' using errcode = 'GR016';
  end if;
  -- (is not distinct from: an unbound upload, company null, is an existing document like any other)
  if not (v_class = 'grant_evidence' and v_doc_company is not distinct from v_company)
     and v_client not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant can use an existing vault document as grant evidence.'
      using errcode = 'GR017';
  end if;

  update public.vault_documents d set company_id = v_company where d.id = p_vault_document_id and d.company_id is null;
  insert into public.grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, linked_by)
  values (v_client, v_company, p_workspace_id, p_vault_document_id, p_kind, (select auth.uid()))
  returning id into v_id;

  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_document.link', 'grant_document',
    v_id::text, null, jsonb_build_object('workspace_id', p_workspace_id, 'vault_document_id', p_vault_document_id, 'kind', p_kind),
    (select auth.uid()));
  -- Task 7: the extraction job scans it, then reads it under the agency's rule (spec §7.2 step 1)
  perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', v_id), v_client, 'extract_document:' || v_id, null);
  return v_id;
end;
$$;

-- As in 20261114000700_grants_ai_runs.sql (its newest body); new: GR014, GR015 and GR018 in place of 22023.
create or replace function public.grant_document_read_unscanned(p_grant_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_scan text;
  v_text text;
  v_workspace_status text;
  v_status text;
  v_policy text;
begin
  select g.client_id, g.scan_status, g.text_status, w.status, d.status into v_client, v_scan, v_text, v_workspace_status, v_status
  from public.grant_documents g
  join public.grant_workspaces w on w.id = g.workspace_id
  join public.vault_documents d on d.id = g.vault_document_id
  where g.id = p_grant_document_id and g.workspace_id in (select private.grant_workspace_ids())
  for update of g;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  if v_workspace_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if v_status = 'disposed' then
    raise exception 'This document has been disposed of.' using errcode = 'GR015';
  end if;
  v_policy := coalesce((select s.unscanned_policy from public.grant_settings s join public.clients c on c.agency_id = s.agency_id
                        where c.id = v_client), 'ask');
  if v_policy = 'block' then
    raise exception 'Your agency does not read files that have not been scanned for malware.' using errcode = 'GR010';
  end if;
  if v_scan <> 'unscanned' then
    raise exception 'only an unscanned file is read this way' using errcode = 'GR018';
  end if;

  update public.grant_documents g set unscanned_ack_by = (select auth.uid()), unscanned_ack_at = now()
  where g.id = p_grant_document_id and g.unscanned_ack_at is null;
  if found then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_document.read_unscanned',
      'grant_document', p_grant_document_id::text, null, jsonb_build_object('unscanned_policy', v_policy), (select auth.uid()));
  end if;
  -- Task 7: the extraction job reads it now that someone chose to
  if v_text in ('pending', 'awaiting_ack') then
    perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', p_grant_document_id), v_client,
      'extract_document:' || p_grant_document_id, null);
  end if;
end;
$$;

revoke execute on function public.grant_document_link(bigint, bigint, text), public.grant_document_read_unscanned(bigint) from public, anon;
grant execute on function public.grant_document_link(bigint, bigint, text), public.grant_document_read_unscanned(bigint) to authenticated;

-- As in 20261114001100_grants_documents_upload.sql (its only body); new: GR014 in place of 22023 for an archived workspace, so 22023 now
-- means only a type that is not a PDF or a DOCX.
create or replace function public.grant_document_begin(p_workspace_id bigint, p_kind text, p_mime text, p_size int, p_wrapped_key bytea, p_kek_version text)
returns table (id bigint, storage_path text, file_name text, grant_document_id bigint)
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_company bigint;
  v_status text;
  v_contact bigint;
  v_ext text := case p_mime when 'application/pdf' then 'pdf'
                            when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then 'docx' end;
  v_n bigint;
  v_doc public.vault_documents;
  v_link bigint;
begin
  -- the primary contact only while it works at the company: a contact of another company would make the document that company's too (R1)
  select w.client_id, w.company_id, w.status, k.id into v_client, v_company, v_status, v_contact
  from public.grant_workspaces w
  left join public.contacts k on k.client_id = w.client_id and k.id = w.primary_contact_id and k.company_id = w.company_id
  where w.id = p_workspace_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  perform private.require_module(v_client, 'grant_desk');
  if v_ext is null then
    raise exception 'unknown file type' using errcode = '22023';
  end if;

  -- ponytail: as vault_document_begin, two uploads begun at the same moment can get the same number
  select count(*) + 1 into v_n
  from public.vault_documents d
  where d.client_id = v_client and d.class = 'grant_evidence'
    and case when v_contact is not null then d.contact_id = v_contact else d.contact_id is null and d.opportunity_id is null end;

  insert into public.vault_documents as d (client_id, contact_id, company_id, class, file_name, mime, size_bytes, status, source, uploaded_by,
                                           storage_path)
  values (v_client, v_contact, v_company, 'grant_evidence', 'grant-evidence-' || v_n || '.' || v_ext, p_mime, p_size, 'pending', 'staff',
          (select auth.uid()), v_client || '/' || gen_random_uuid())
  returning * into v_doc;
  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  values (v_client, v_doc.id, p_wrapped_key, p_kek_version);
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (v_client, (select auth.uid()), 'document', v_doc.id, 'upload');

  insert into public.grant_documents as g (client_id, company_id, workspace_id, vault_document_id, kind, linked_by)
  values (v_client, v_company, p_workspace_id, v_doc.id, p_kind, (select auth.uid()))
  returning g.id into v_link;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_document.upload', 'grant_document',
    v_link::text, null, jsonb_build_object('workspace_id', p_workspace_id, 'vault_document_id', v_doc.id, 'company_id', v_company, 'kind', p_kind),
    (select auth.uid()));
  return query select v_doc.id, v_doc.storage_path, v_doc.file_name, v_link;
end;
$$;

-- As in 20261114001100_grants_documents_upload.sql (its only body); new: GR014, GR015, GR019 and GR020 in place of 22023.
create or replace function public.grant_document_retry(p_grant_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.grant_documents;
  v_workspace_status text;
  v_status text;
  v_policy text;
begin
  select g.* into v_doc from public.grant_documents g where g.id = p_grant_document_id and g.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  select w.status into v_workspace_status from public.grant_workspaces w where w.id = v_doc.workspace_id;
  select d.status into v_status from public.vault_documents d where d.client_id = v_doc.client_id and d.id = v_doc.vault_document_id;
  if v_workspace_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if v_status = 'pending' then
    raise exception 'This upload has not finished.' using errcode = 'GR011';
  end if;
  if v_status is distinct from 'stored' then
    raise exception 'This document has been disposed of.' using errcode = 'GR015';
  end if;
  if not (v_doc.text_status in ('failed', 'no_text', 'awaiting_ack') or (v_doc.text_status = 'blocked' and v_doc.scan_status = 'unscanned'))
     or v_doc.scan_status in ('infected', 'scan_failed') then
    raise exception 'nothing to read again' using errcode = 'GR019';
  end if;
  v_policy := coalesce((select s.unscanned_policy from public.grant_settings s join public.clients c on c.agency_id = s.agency_id
                        where c.id = v_doc.client_id), 'ask');
  if v_doc.scan_status = 'unscanned' and v_policy = 'block' then
    raise exception 'Your agency does not read files that have not been scanned for malware.' using errcode = 'GR010';
  end if;
  if v_doc.scan_status = 'unscanned' and v_policy = 'ask' and v_doc.unscanned_ack_at is null then
    raise exception 'This file has not been scanned for malware. Choose Read it anyway to continue.' using errcode = 'GR009';
  end if;
  if exists (select 1 from public.grant_jobs j where j.dedupe_key = 'extract_document:' || p_grant_document_id and j.status = 'running') then
    raise exception 'being read' using errcode = 'GR020';
  end if;

  update public.grant_documents g set text_status = 'pending', retried_at = now() where g.id = p_grant_document_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_doc.client_id), v_doc.client_id, 'grant_document.retry',
    'grant_document', p_grant_document_id::text, jsonb_build_object('text_status', v_doc.text_status),
    jsonb_build_object('text_status', 'pending', 'unscanned_policy', v_policy), (select auth.uid()));
  perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', p_grant_document_id), v_doc.client_id,
    'extract_document:' || p_grant_document_id, null);
end;
$$;

revoke execute on function public.grant_document_begin(bigint, text, text, int, bytea, text), public.grant_document_retry(bigint)
  from public, anon, service_role;
grant execute on function public.grant_document_begin(bigint, text, text, int, bytea, text), public.grant_document_retry(bigint) to authenticated;
