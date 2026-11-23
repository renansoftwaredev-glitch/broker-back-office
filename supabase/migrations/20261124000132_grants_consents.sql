-- Grant intelligence Phase 3 Task 39 (spec §4.8, §15.9; rulings T39-a to T39-f): a customer's own documents used as knowledge.
--  * grant_documents.kind gains reviewer_feedback ("Reviewer comments"), and so do the two lists that hold the same kinds (retention rules,
--    the brief's needed documents). Reviewer comments are stored and never read in Phase 3: the four paths that queue a reading
--    (grant_document_link, private.grant_document_stored(), grant_document_read_unscanned, grant_document_retry) skip them, each re-created
--    from its newest body with only the skip added, and grant_extraction_open, the worker's only way to the file, refuses them (GR041)
--    before any key is returned.
--  * grant_documents gains the named key unique (workspace_id, id), the target of the consents' workspace-bound keys.
--  * grant_document_consents: the client's signed permission to use a reviewer comments document or to reuse a past application, written
--    only by grant_consent_record and grant_consent_revoke (staff on the workspace, and the agency's owners and admins; audited), read by
--    exactly the readers of that workspace's documents. private.grant_consent_in_force is the one check Phase 4 reads it through.

-- ---------------------------------------------------------------- the kinds (GRANT_DOC_KINDS, documents.ts)

-- GRANT_DOC_KINDS (documents.ts)
alter table public.grant_documents drop constraint grant_documents_kind_check, add constraint grant_documents_kind_check
  check (kind in ('business_plan', 'financial_statement', 'project_budget', 'registration', 'past_application', 'reviewer_feedback', 'award_notice', 'impact_report', 'support_letter', 'other'));
-- GRANT_DOC_KINDS (documents.ts)
alter table public.grant_retention_policies drop constraint grant_retention_policies_applies_kind_check, add constraint grant_retention_policies_applies_kind_check
  check (applies_kind in ('business_plan', 'financial_statement', 'project_budget', 'registration', 'past_application', 'reviewer_feedback', 'award_notice', 'impact_report', 'support_letter', 'other'));
-- GRANT_DOC_KINDS (documents.ts)
alter table public.grant_brief_claims drop constraint grant_brief_claims_needed_doc_kind_check, add constraint grant_brief_claims_needed_doc_kind_check
  check (needed_doc_kind in ('business_plan', 'financial_statement', 'project_budget', 'registration', 'past_application', 'reviewer_feedback', 'award_notice', 'impact_report', 'support_letter', 'other'));

alter table public.grant_documents add constraint grant_documents_workspace_id_id_key unique (workspace_id, id);

-- ---------------------------------------------------------------- the consents (spec §4.8; rulings T39-a, T39-b, T39-e)

create table public.grant_document_consents (
  id bigint generated always as identity primary key,
  client_id bigint not null, -- the workspace's, set by grant_consent_record
  workspace_id bigint not null,
  document_id bigint not null,
  purpose text not null check (purpose in ('reviewer_feedback_use', 'past_application_reuse')), -- follows the document's kind
  scope text not null check (scope in ('this_application', 'future_applications')),
  application_id bigint, -- "this application": one of the workspace's applications (ruling T39-b)
  signer_name text not null check (char_length(btrim(signer_name)) between 1 and 200),
  signer_role text not null check (char_length(btrim(signer_role)) between 1 and 200),
  signed_on date not null,
  applicant_not_reviewer boolean not null check (applicant_not_reviewer), -- the client received these as the applicant (RES knowledge §4)
  evidence_document_id bigint not null, -- the signed permission form, another document of the workspace
  revoked_at timestamptz,
  recorded_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (evidence_document_id <> document_id),
  check ((scope = 'this_application') = (application_id is not null)),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, document_id) references public.grant_documents (workspace_id, id) on delete cascade,
  foreign key (workspace_id, evidence_document_id) references public.grant_documents (workspace_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade
);
create index grant_document_consents_client_workspace_idx on public.grant_document_consents (client_id, workspace_id);
create index grant_document_consents_document_idx on public.grant_document_consents (workspace_id, document_id);
create index grant_document_consents_evidence_idx on public.grant_document_consents (workspace_id, evidence_document_id);
create index grant_document_consents_application_idx on public.grant_document_consents (workspace_id, application_id);
create trigger set_updated_at before update on public.grant_document_consents for each row execute function private.set_updated_at();
create trigger reject_sensitive_signer_name before insert or update of signer_name on public.grant_document_consents
  for each row execute function private.grant_reject_sensitive('signer_name');
create trigger reject_sensitive_signer_role before insert or update of signer_role on public.grant_document_consents
  for each row execute function private.grant_reject_sensitive('signer_role');

alter table public.grant_document_consents enable row level security;
revoke all on public.grant_document_consents from public, anon, authenticated, service_role;
grant select on public.grant_document_consents to authenticated, service_role;
-- exactly the readers of the workspace's grant_documents (grant_documents_select)
create policy grant_document_consents_select on public.grant_document_consents for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: grant_consent_record and grant_consent_revoke (security definer) write.

-- Records the client's signed permission for one reviewer comments document or past application (spec §4.8). p: document_id, purpose,
-- scope, application_id, signer_name, signer_role, signed_on, applicant_not_reviewer, evidence_document_id. Any member who reaches the
-- workspace (staff on it, the agency's owners and admins), as grant_signoff_add. 42501 for a document the caller does not reach; GR014 for
-- an archived workspace; GR011 and GR015 for a document whose upload has not finished or that was disposed of; GR052 for every other bad
-- input (ruling T39-a): a malformed p, a purpose that does not follow the kind (reviewer_feedback takes reviewer_feedback_use,
-- past_application past_application_reuse, no other kind takes one), "this application" without one of the workspace's applications or an
-- application with any other scope, a signed form that is not another stored document of the workspace, the client not confirmed as the
-- applicant, no signer, role or day, or a day after tomorrow (a client's own day may be ahead of UTC); CR020 for an ID or card number.
-- client_id is the workspace's. Audited. Returns its id.
create function public.grant_consent_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  c_refused constant text := 'This permission cannot be recorded. Choose the client''s signed permission form from this customer''s documents, and confirm the client received this as the applicant.';
  v_doc public.grant_documents;
  v_client bigint;
  v_workspace_status text;
  v_vault_status text;
  v_doc_id bigint;
  v_evidence bigint;
  v_app bigint;
  v_signed date;
  v_purpose text := p ->> 'purpose';
  v_scope text := p ->> 'scope';
  v_name text := btrim(p ->> 'signer_name');
  v_role text := btrim(p ->> 'signer_role');
  v_me uuid := (select auth.uid());
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'document_id', 'purpose', 'scope', 'application_id', 'signer_name', 'signer_role', 'signed_on', 'applicant_not_reviewer', 'evidence_document_id')) then
    raise exception '%', c_refused using errcode = 'GR052';
  end if;
  begin
    v_doc_id := (p ->> 'document_id')::bigint;
    v_evidence := (p ->> 'evidence_document_id')::bigint;
    v_app := (p ->> 'application_id')::bigint;
    v_signed := (p ->> 'signed_on')::date;
  exception when data_exception then
    raise exception '%', c_refused using errcode = 'GR052';
  end;

  select g.* into v_doc from public.grant_documents g
  where g.id = v_doc_id and g.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  select w.client_id, w.status into v_client, v_workspace_status from public.grant_workspaces w where w.id = v_doc.workspace_id;
  if v_workspace_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  select d.status into v_vault_status from public.vault_documents d where d.client_id = v_doc.client_id and d.id = v_doc.vault_document_id;
  if v_vault_status = 'pending' then
    raise exception 'This upload has not finished.' using errcode = 'GR011';
  end if;
  if v_vault_status is distinct from 'stored' then
    raise exception 'This document has been disposed of.' using errcode = 'GR015';
  end if;
  -- in parentheses: PL/pgSQL ends an IF's condition at the first THEN outside them
  if not coalesce(v_purpose = (case v_doc.kind when 'reviewer_feedback' then 'reviewer_feedback_use' when 'past_application' then 'past_application_reuse' end), false)
     or v_scope is null or v_scope not in ('this_application', 'future_applications')
     or (v_scope = 'this_application') <> (v_app is not null)
     or (v_app is not null and not exists (select 1 from public.grant_applications a where a.id = v_app and a.workspace_id = v_doc.workspace_id))
     or v_evidence is null or v_evidence = v_doc.id
     or not exists (select 1 from public.grant_documents e join public.vault_documents d on d.client_id = e.client_id and d.id = e.vault_document_id
                    where e.id = v_evidence and e.workspace_id = v_doc.workspace_id and d.status = 'stored')
     or (p -> 'applicant_not_reviewer') is distinct from 'true'::jsonb
     or coalesce(char_length(v_name), 0) not between 1 and 200 or coalesce(char_length(v_role), 0) not between 1 and 200
     or v_signed is null or v_signed > current_date + 1 then
    raise exception '%', c_refused using errcode = 'GR052';
  end if;

  insert into public.grant_document_consents (client_id, workspace_id, document_id, purpose, scope, application_id, signer_name, signer_role, signed_on,
                                              applicant_not_reviewer, evidence_document_id, recorded_by)
  values (v_client, v_doc.workspace_id, v_doc.id, v_purpose, v_scope, v_app, v_name, v_role, v_signed, true, v_evidence, v_me)
  returning id into v_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_consent.record', 'grant_document_consent',
    v_id::text, null,
    jsonb_build_object('document_id', v_doc.id, 'purpose', v_purpose, 'scope', v_scope, 'application_id', v_app, 'signed_on', v_signed,
                       'evidence_document_id', v_evidence), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_consent_record(jsonb) from public, anon, service_role;
grant execute on function public.grant_consent_record(jsonb) to authenticated;

-- Revokes a permission, once (spec §4.8): it is no longer in force from now. The same callers as grant_consent_record. 42501 for one the caller
-- does not reach; GR014 for an archived workspace; 22023 for one revoked already. Audited.
create function public.grant_consent_revoke(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_consent public.grant_document_consents;
  v_me uuid := (select auth.uid());
begin
  select c.* into v_consent from public.grant_document_consents c
  where c.id = p_id and c.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'permission not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_consent.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if v_consent.revoked_at is not null then
    raise exception 'This permission was revoked already.' using errcode = '22023';
  end if;

  update public.grant_document_consents c set revoked_at = now() where c.id = p_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_consent.client_id), v_consent.client_id, 'grant_consent.revoke',
    'grant_document_consent', p_id::text, jsonb_build_object('revoked_at', null),
    jsonb_build_object('revoked_at', now(), 'document_id', v_consent.document_id, 'purpose', v_consent.purpose), v_me);
end;
$$;
revoke execute on function public.grant_consent_revoke(bigint) from public, anon, service_role;
grant execute on function public.grant_consent_revoke(bigint) to authenticated;

-- Whether an unrevoked permission for this document and purpose is in force (ruling T39-c): one for future applications, or one for this
-- application only when it is p_application_id (no application: future applications only). A disposed document's permission never is
-- (the vault marks it disposed; its link stays). Reached only through Phase 4's definers (grant_packet_flags, Task 53); no API role calls it.
create function private.grant_consent_in_force(p_document_id bigint, p_purpose text, p_application_id bigint default null) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.grant_document_consents c
    join public.grant_documents g on g.id = c.document_id
    join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    where c.document_id = p_document_id and c.purpose = p_purpose and c.revoked_at is null and d.status = 'stored'
      and (c.scope = 'future_applications' or c.application_id = p_application_id));
$$;
revoke execute on function private.grant_consent_in_force(bigint, text, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- reviewer comments are never read (ruling T39-f)

-- As in 20261124000025_grants_data_quality.sql (its newest body); new: reviewer comments queue no reading (spec §4.8).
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
  -- Task 7: the extraction job scans it, then reads it under the agency's rule (spec §7.2 step 1); reviewer comments are kept, never read
  if p_kind <> 'reviewer_feedback' then
    perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', v_id), v_client, 'extract_document:' || v_id, null);
  end if;
  return v_id;
end;
$$;

-- As in 20261124000025_grants_data_quality.sql (its newest body); new: reviewer comments queue no reading (spec §4.8).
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
  v_kind text;
begin
  select g.client_id, g.scan_status, g.text_status, w.status, d.status, g.kind into v_client, v_scan, v_text, v_workspace_status, v_status, v_kind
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
  -- Task 7: the extraction job reads it now that someone chose to; reviewer comments are kept, never read
  if v_text in ('pending', 'awaiting_ack') and v_kind <> 'reviewer_feedback' then
    perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', p_grant_document_id), v_client,
      'extract_document:' || p_grant_document_id, null);
  end if;
end;
$$;

revoke execute on function public.grant_document_link(bigint, bigint, text), public.grant_document_read_unscanned(bigint) from public, anon;
grant execute on function public.grant_document_link(bigint, bigint, text), public.grant_document_read_unscanned(bigint) to authenticated;

-- As in 20261124000009_grants_documents_upload.sql (its only body); new: reviewer comments queue no reading (spec §4.8). The trigger is kept.
create or replace function private.grant_document_stored() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', g.id), g.client_id, 'extract_document:' || g.id, null)
  from public.grant_documents g
  where g.client_id = new.client_id and g.vault_document_id = new.id and g.text_status in ('pending', 'awaiting_ack') and g.kind <> 'reviewer_feedback';
  return null;
end;
$$;
revoke execute on function private.grant_document_stored() from public, anon, authenticated, service_role;

-- As 20261124000026_grants_security.sql (its newest body); new: reviewer comments queue no reading (spec §4.8).
create or replace function public.grant_document_retry(p_grant_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.grant_documents;
  v_workspace_status text;
  v_status text;
  v_policy text;
  v_agency bigint;
  v_today int;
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
  v_agency := (select c.agency_id from public.clients c where c.id = v_doc.client_id);
  -- the row lock above makes a second Try again wait, then count this one
  select count(*) into v_today from public.audit_log a
  where a.object_type = 'grant_document' and a.object_id = p_grant_document_id::text and a.action = 'grant_document.retry'
    and a.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  if v_today >= 3 and not private.is_agency_admin(v_agency) then
    raise exception 'Try again was used 3 times on this document today.' using errcode = 'GR028';
  end if;

  update public.grant_documents g set text_status = 'pending', retried_at = now() where g.id = p_grant_document_id;
  perform private.audit(v_agency, v_doc.client_id, 'grant_document.retry',
    'grant_document', p_grant_document_id::text, jsonb_build_object('text_status', v_doc.text_status),
    jsonb_build_object('text_status', 'pending', 'unscanned_policy', v_policy, 'retry_of_day', v_today + 1), (select auth.uid()));
  if v_doc.kind <> 'reviewer_feedback' then -- reviewer comments are kept, never read
    perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', p_grant_document_id), v_doc.client_id,
      'extract_document:' || p_grant_document_id, null);
  end if;
end;
$$;
revoke execute on function public.grant_document_retry(bigint) from public, anon, service_role;
grant execute on function public.grant_document_retry(bigint) to authenticated;

-- As in 20261124000006_grants_ai_runs.sql (its only body), now PL/pgSQL so that it can refuse; new: reviewer comments of this client are
-- refused with GR041 before the vault's machine_read row is written or any key is returned (spec §4.8). The query is unchanged.
create or replace function public.grant_extraction_open(p_client_id bigint, p_grant_document_id bigint)
returns table (workspace_id bigint, vault_document_id bigint, mime text, class text, storage_path text, wrapped_key text, kek_version text,
               policy text, acked boolean)
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.grant_documents g where g.id = p_grant_document_id and g.client_id = p_client_id and g.kind = 'reviewer_feedback') then
    raise exception 'Reviewer comments are kept but not read. Reading them needs the client''s signed permission and is not switched on yet.'
      using errcode = 'GR041';
  end if;
  return query
  with doc as (
    select g.workspace_id, g.vault_document_id, d.mime, d.class, d.storage_path, encode(s.wrapped_key, 'base64') as wrapped_key, s.kek_version,
           coalesce(st.unscanned_policy, 'ask') as policy, g.unscanned_ack_at is not null as acked,
           coalesce(g.unscanned_ack_by, g.linked_by) as asker
    from public.grant_documents g
    join public.grant_workspaces w on w.client_id = g.client_id and w.id = g.workspace_id
    join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    join private.vault_secrets s on s.document_id = d.id
    join public.clients c on c.id = g.client_id
    left join public.grant_settings st on st.agency_id = c.agency_id
    where g.id = p_grant_document_id and g.client_id = p_client_id and c.deleted_at is null and w.status = 'active' and d.status = 'stored'
      and g.text_status in ('pending', 'awaiting_ack')
  ), logged as (
    insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason)
    select p_client_id, doc.asker, 'document', doc.vault_document_id, 'machine_read', 'grant_extraction' from doc
    returning item_id
  )
  select doc.workspace_id, doc.vault_document_id, doc.mime, doc.class, doc.storage_path, doc.wrapped_key, doc.kek_version, doc.policy, doc.acked
  from doc join logged on logged.item_id = doc.vault_document_id;
end;
$$;
revoke execute on function public.grant_extraction_open(bigint, bigint) from public, anon, authenticated;
grant execute on function public.grant_extraction_open(bigint, bigint) to service_role;
