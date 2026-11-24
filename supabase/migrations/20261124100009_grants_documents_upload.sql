-- Grant intelligence Task 11 (spec §4.3.1, §9.3, §11; rulings T11-a, T11-b, T11-c, T11-e, T11-f): the Documents tab's database side.
--  * public.vault_document_begin: re-created from its newest body (20261111061600_funding_qf2_lender_files.sql) with one new check: it
--    refuses grant_evidence for every caller (T11-a). Every other line is unchanged, DOCX included (the general vault takes none, T11-b);
--    its signature and grants are kept (create or replace). Shared vault code: flagged for the merge with the funding lanes.
--  * public.grant_document_begin: the grant upload's own begin. In one call: the workspace's reach (private.grant_workspace_ids()), active,
--    the grant desk on the plan; the pending vault row (grant_evidence, the workspace's company, its primary contact when that contact still
--    works there, else none; a PDF or a DOCX); its secret and upload log rows; and its grant_documents link. Nothing else makes a
--    grant_evidence row now: vault_document_begin refuses it, and the vault's other inserts (the link page, intake, signing) take their
--    class from lists without it. private.grant_document_bind_upload (20261124100002_grants_documents.sql), which nothing calls now, is
--    dropped (fix round 1).
--  * private.grant_document_stored: the vault's own finish (vault_document_complete, pending to stored) queues extract_document for each
--    link still to be read, one job a link (its dedupe key).
--  * grant_documents.retried_at and public.grant_document_retry (T11-f): Try again on a document that failed, had no text, waits for a
--    choice already made (the click that a finishing job deduped) or one the agency's rule now allows, or was blocked by a rule since
--    changed. GR009 under ask with no Read it anyway, GR010 under block, GR011 for an upload whose file has not arrived (fix round 1). The
--    job's limit of billed calls with no answer counts only the runs since the last retry (src/lib/grants/jobs/extract-document.ts).
--  * private.grant_document_protected: re-created from its only body (20261124100004_grants_retention.sql); new (T11-e): a grant upload
--    (class grant_evidence) still pending a day after it began holds nothing to keep, so the vault's own disposal (vault_dispose_due,
--    vault_mark_disposed: the row and its link go when no file arrived) takes it. One clause, and no new path: smaller than a sweep under the
--    disposal flag. A linked loan document is untouched (fix round 1).
--  * private.grant_document_removed: a link that goes (the cascade of that cleanup, or of a workspace, company or client delete once its
--    documents are disposed of) writes audit_log, grant_document.remove; one of a client already gone is not written (fix round 1).
--  * vault_open: re-created from its newest body (20261124100002_grants_documents.sql); new (T11-c): MALWARE for a document a grant link
--    says is infected or failed its scan (spec §11: never opened), logged as a refusal. vault_access_log takes the code. Every other line
--    is unchanged; its grants are kept.
--  * public.grant_scan_status: the worst scan status of a document's grant links (null: none), for the open dialog's warning, to any member
--    who reaches the document's client.

-- ---------------------------------------------------------------- the unused upload binding (fix round 1, ruling T11-l)

drop function private.grant_document_bind_upload(bigint, bigint);

-- ---------------------------------------------------------------- the time of the last Try again

alter table public.grant_documents add column retried_at timestamptz;
comment on column public.grant_documents.retried_at is
  'When staff last chose Try again (grant_document_retry); the extraction''s limit of billed calls with no answer counts runs after it.';

-- ---------------------------------------------------------------- the vault's begin refuses grant evidence (T11-a)

create or replace function public.vault_document_begin(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_class text, p_mime text,
  p_size int, p_wrapped_key bytea, p_kek_version text, p_lender_id bigint default null)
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
  -- grants Task 11 (T11-a): grant evidence is bound to its workspace's company, so only grant_document_begin makes it
  if p_class = 'grant_evidence' then
    raise exception 'Grant evidence is uploaded from its grant workspace.' using errcode = '22023';
  end if;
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

  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, lender_id, class, file_name, mime, size_bytes, status, source,
                                           uploaded_by, storage_path)
  values (p_client_id, p_contact_id, p_opportunity_id, p_lender_id, p_class, replace(p_class, '_', '-') || '-' || v_n || '.' || v_ext, p_mime,
          p_size, 'pending', 'staff', (select auth.uid()), p_client_id || '/' || gen_random_uuid())
  returning * into v_doc;

  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  values (p_client_id, v_doc.id, p_wrapped_key, p_kek_version);
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (p_client_id, (select auth.uid()), 'document', v_doc.id, 'upload');

  return query select v_doc.id, v_doc.storage_path, v_doc.file_name;
end;
$$;

-- ---------------------------------------------------------------- the grant upload (T11-a, spec §4.3.1 "New grant upload")

-- Starts a grant upload into a workspace and returns the vault row (id, storage path, file name) and its link's id. 42501 for a workspace
-- the caller does not reach (or none); 22023 for an archived workspace and a type that is not a PDF or a DOCX (the standard main-document
-- type only, so no macro-enabled file); PL001 without the grant desk; 23514 for a kind not on the list or a size over 25 MiB (the tables'
-- checks). The file name is the class and its number on the contact (else the client), as vault_document_begin's. Audited.
create function public.grant_document_begin(p_workspace_id bigint, p_kind text, p_mime text, p_size int, p_wrapped_key bytea, p_kek_version text)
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
    raise exception 'This grant workspace is archived.' using errcode = '22023';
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

-- The file arrived (the vault's finish: pending to stored): each link still to be read queues its extraction, one job a link.
create function private.grant_document_stored() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', g.id), g.client_id, 'extract_document:' || g.id, null)
  from public.grant_documents g
  where g.client_id = new.client_id and g.vault_document_id = new.id and g.text_status in ('pending', 'awaiting_ack');
  return null;
end;
$$;
revoke execute on function private.grant_document_stored() from public, anon, authenticated, service_role;
create trigger vault_documents_grant_stored after update of status on public.vault_documents
  for each row when (old.status = 'pending' and new.status = 'stored') execute function private.grant_document_stored();

-- ---------------------------------------------------------------- an abandoned upload is the vault's to dispose of (T11-e)

-- As in 20261124100004_grants_retention.sql (its only body); new: a grant upload (class grant_evidence) still pending a day after it began
-- is not protected. Its file never arrived (vault_document_complete never ran), so nothing was read and nothing is evidence; the vault's own
-- disposal lists a pending row after 2 hours, so a grant upload goes after this day. A linked loan document keeps its protection whatever
-- its status (fix round 1). Its signature and revoke are kept (create or replace).
create or replace function private.grant_document_protected(p_vault_document_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.vault_documents d
    where d.id = p_vault_document_id and d.status <> 'disposed'
      and not (d.class = 'grant_evidence' and d.status = 'pending' and d.created_at < now() - interval '24 hours')
      and (d.class = 'grant_evidence'
           or exists (select 1 from public.grant_documents g
                      where g.client_id = d.client_id and g.company_id = d.company_id and g.vault_document_id = d.id)));
$$;

-- A link that goes is audited (fix round 1, ruling T11-l; plan: every change to a document link writes audit_log). Links are deleted only by
-- a cascade: an abandoned upload's row removed by the vault's disposal (above), or a workspace, company or client deleted once its grant
-- documents are disposed of (the guards of 20261124100004 refuse any other). An approved disposal marks the document disposed and keeps
-- its link, so it is audited once, as grant_document.dispose. A link of a client already gone (its delete's cascade) has no agency to
-- audit under, and that delete is the client's own record.
create function private.grant_document_removed() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := (select c.agency_id from public.clients c where c.id = old.client_id);
begin
  if v_agency is not null then
    perform private.audit(v_agency, old.client_id, 'grant_document.remove', 'grant_document', old.id::text,
      jsonb_build_object('workspace_id', old.workspace_id, 'vault_document_id', old.vault_document_id, 'kind', old.kind, 'text_status', old.text_status),
      null, (select auth.uid()));
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_document_removed() from public, anon, authenticated, service_role;
create trigger grant_documents_removed after delete on public.grant_documents
  for each row execute function private.grant_document_removed();

-- ---------------------------------------------------------------- a file that failed its malware check is never opened (T11-c)

-- As 20261009164124_vault_dispose.sql, with MALWARE (this migration's vault_open)
alter table public.vault_access_log drop constraint vault_access_log_refusal_check;
alter table public.vault_access_log add constraint vault_access_log_refusal_check
  check (refusal in ('NO_ACCESS', 'STEP_UP', 'REASON', 'DISPOSED', 'PENDING', 'MALWARE'));

-- As in 20261124100002_grants_documents.sql (the newest definition); new: MALWARE for a document a grant link of its client says is
-- infected or failed its scan (spec §11), after the access, reason, MFA and disposed checks, and logged as every refusal. Every other line
-- is unchanged; its grants are kept (create or replace).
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
    -- grants Task 11 (T11-c): infected and scan_failed files are never opened (spec §11)
    when p_kind = 'document' and exists (select 1 from public.grant_documents g
                                         where g.client_id = v_client_id and g.vault_document_id = p_id
                                           and g.scan_status in ('infected', 'scan_failed')) then 'MALWARE'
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

-- What the open dialog warns with (T11-c): the worst scan status of the document's grant links (infected, then scan_failed, then
-- unscanned, then clean), null for a document with no link, and null for a caller who does not reach its client (any member who does
-- reads its row in the vault's list already).
create function public.grant_scan_status(p_document_id bigint) returns text
language sql stable security definer set search_path = ''
as $$
  select g.scan_status
  from public.vault_documents d
  join public.grant_documents g on g.client_id = d.client_id and g.vault_document_id = d.id
  where d.id = p_document_id and private.has_client_access(d.client_id)
  order by case g.scan_status when 'infected' then 0 when 'scan_failed' then 1 when 'unscanned' then 2 else 3 end
  limit 1;
$$;

-- ---------------------------------------------------------------- Try again (T11-f)

-- Reads a linked document again: one that failed or had no text; one awaiting the choice when the choice was made (a Read it anyway
-- click that the finishing job deduped) or the agency's rule no longer asks; one blocked by the unscanned-file rule when the rule now
-- lets it be read. 42501 for a link of a workspace the caller does not reach (or none); 22023 for an archived workspace, a disposed
-- document, nothing to read again (pending, read, too long, or blocked by its malware check), and while its job runs; GR011 for an upload
-- whose file has not arrived (fix round 1); GR010 under block and GR009 under ask with no Read it anyway, for an unscanned file. Records the time (the job's limit of billed calls with no answer counts
-- from it), audited, and queues the job (its dedupe key: a queued one takes it).
create function public.grant_document_retry(p_grant_document_id bigint) returns void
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
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_status = 'pending' then
    raise exception 'This upload has not finished.' using errcode = 'GR011';
  end if;
  if v_status is distinct from 'stored' then
    raise exception 'This document has been disposed of.' using errcode = '22023';
  end if;
  if not (v_doc.text_status in ('failed', 'no_text', 'awaiting_ack') or (v_doc.text_status = 'blocked' and v_doc.scan_status = 'unscanned'))
     or v_doc.scan_status in ('infected', 'scan_failed') then
    raise exception 'nothing to read again' using errcode = '22023';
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
    raise exception 'being read' using errcode = '22023';
  end if;

  update public.grant_documents g set text_status = 'pending', retried_at = now() where g.id = p_grant_document_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_doc.client_id), v_doc.client_id, 'grant_document.retry',
    'grant_document', p_grant_document_id::text, jsonb_build_object('text_status', v_doc.text_status),
    jsonb_build_object('text_status', 'pending', 'unscanned_policy', v_policy), (select auth.uid()));
  perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', p_grant_document_id), v_doc.client_id,
    'extract_document:' || p_grant_document_id, null);
end;
$$;

revoke execute on function public.grant_document_begin(bigint, text, text, int, bytea, text), public.grant_document_retry(bigint),
  public.grant_scan_status(bigint) from public, anon, service_role;
grant execute on function public.grant_document_begin(bigint, text, text, int, bytea, text), public.grant_document_retry(bigint),
  public.grant_scan_status(bigint) to authenticated;
