-- Grant intelligence Phase 3 Task 39 fix round 1 (task-39-review.md M-1; ruling T39-j): one live permission per document and purpose.
--  * grant_document_consents gains the partial unique index (document_id, purpose) where revoked_at is null, so no writer keeps two.
--  * grant_consent_record is re-created with its whole body (20261124000132_grants_consents.sql) and its grants; new: GR052 when an unrevoked
--    permission for that document and purpose exists. Its row lock on the document makes a second record wait, then see the first; the
--    index holds the rule for any other writer.

create unique index grant_document_consents_live_key on public.grant_document_consents (document_id, purpose) where revoked_at is null;

-- Records the client's signed permission for one reviewer comments document or past application (spec §4.8). p: document_id, purpose,
-- scope, application_id, signer_name, signer_role, signed_on, applicant_not_reviewer, evidence_document_id. Any member who reaches the
-- workspace (staff on it, the agency's owners and admins), as grant_signoff_add. 42501 for a document the caller does not reach; GR014 for
-- an archived workspace; GR011 and GR015 for a document whose upload has not finished or that was disposed of; GR052 for every other bad
-- input (ruling T39-a): a malformed p, a purpose that does not follow the kind (reviewer_feedback takes reviewer_feedback_use,
-- past_application past_application_reuse, no other kind takes one), "this application" without one of the workspace's applications or an
-- application with any other scope, a signed form that is not another stored document of the workspace, the client not confirmed as the
-- applicant, no signer, role or day, a day after tomorrow (a client's own day may be ahead of UTC), or (fix round 1) an unrevoked permission
-- for that document and purpose already; CR020 for an ID or card number. client_id is the workspace's. Audited. Returns its id.
create or replace function public.grant_consent_record(p jsonb) returns bigint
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
     or v_signed is null or v_signed > current_date + 1
     -- fix round 1 (T39-j): one live permission per document and purpose; revoke it to record another
     or exists (select 1 from public.grant_document_consents c where c.document_id = v_doc.id and c.purpose = v_purpose and c.revoked_at is null) then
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
