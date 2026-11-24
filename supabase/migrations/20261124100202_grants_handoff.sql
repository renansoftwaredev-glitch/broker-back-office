-- Grant intelligence Phase 3 Task 51 (spec §18.1; task-51-brief.md, task-51-carries.md): the database side of the Phase 4 handoff.
--  * public.grant_packet_flags (new): the packet's flags as the caller reads them, through the three private helpers only (carries 8, 9).
--  * private.grant_packet_may_cover (new): private.grant_may_cover_services for one application the caller reaches, so the invoker flags can ask
--    it without opening the helper itself to members (it answers for any agency).
--  * vault_access_log.reason gains grant_page_read, a machine read like grant_extraction.
--  * public.grant_page_read_open (new): the worker's page read of one workspace document (readDocumentPages, service role).
-- No function is re-created here; no table is added.

-- ---------------------------------------------------------------- the packet's flags

-- Whether the application's grant may cover what its agency sells (private.grant_may_cover_services, spec §12.6), for an application the
-- member's session reaches (private.grant_workspace_ids); null for one it does not. With no member session (a definer the worker runs) the
-- reach is not asked. Members call it only through grant_packet_flags.
create function private.grant_packet_may_cover(p_application_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.grant_may_cover_services(a.opportunity_id, c.agency_id)
  from public.grant_applications a join public.clients c on c.id = a.client_id
  where a.id = p_application_id and ((select auth.uid()) is null or a.workspace_id = any (array(select private.grant_workspace_ids())));
$$;
revoke execute on function private.grant_packet_may_cover(bigint) from public, anon, authenticated, service_role;
grant execute on function private.grant_packet_may_cover(bigint) to authenticated;

-- The Phase 4 packet's flags for one application (spec §18.1, §18.3), read under the caller's row-level security; null for an application the
-- caller cannot read:
--  * may_cover_services: private.grant_may_cover_services for the application's grant and agency (through grant_packet_may_cover);
--  * disclosure_reviewed: the workspace's disclosure of the current version (DISCLOSURE_VERSION, services.ts) for the grant has its second review;
--  * retrievable_item_ids: the knowledge items of the grant, its funder and that funder's parents, and the shared ones, that are not superseded
--    and that private.grant_knowledge_retrievable allows the agency (reviewed, licence in term, not revoked, never excluded or reported);
--  * consented_document_ids: the workspace's past applications whose reuse permission is in force for this application
--    (private.grant_consent_in_force: one for future applications, or for this application).
-- SQL-standard body: names are bound when it is made, so members need no usage on private.
create function public.grant_packet_flags(p_application_id bigint) returns jsonb
language sql stable security invoker set search_path = ''
begin atomic
  select jsonb_build_object(
    'may_cover_services', coalesce(private.grant_packet_may_cover(a.id), false),
    'disclosure_reviewed', exists (
      select 1 from public.grant_service_disclosures d
      where d.workspace_id = a.workspace_id and d.opportunity_id = a.opportunity_id and d.disclosure_version = 1 -- DISCLOSURE_VERSION
        and d.second_reviewed_at is not null),
    'retrievable_item_ids', coalesce((
      select jsonb_agg(i.id order by i.id) from public.grant_knowledge_items i
      where (i.scope = 'global' or i.opportunity_id = a.opportunity_id
             or i.funder_id = any (public.grant_funder_chain(public.grant_funder_of(a.opportunity_id))))
        and i.superseded_by is null and private.grant_knowledge_retrievable(i, c.agency_id)), '[]'::jsonb),
    'consented_document_ids', coalesce((
      select jsonb_agg(g.id order by g.id) from public.grant_documents g
      where g.workspace_id = a.workspace_id and g.kind = 'past_application'
        and private.grant_consent_in_force(g.id, 'past_application_reuse', a.id)), '[]'::jsonb))
  from public.grant_applications a join public.clients c on c.id = a.client_id
  where a.id = p_application_id;
end;
revoke execute on function public.grant_packet_flags(bigint) from public, anon;
grant execute on function public.grant_packet_flags(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- the vault log: the writer's page read (shared vault table)

-- As 20261124100006_grants_ai_runs.sql, with grant_page_read: the worker's read of pages of a workspace document for the writer
alter table public.vault_access_log drop constraint vault_access_log_reason_check;
alter table public.vault_access_log add constraint vault_access_log_reason_check
  check (reason in ('review', 'submission', 'client_request', 'other', 'grant_extraction', 'grant_page_read'));
alter table public.vault_access_log drop constraint vault_access_log_machine_read_check;
alter table public.vault_access_log add constraint vault_access_log_machine_read_check
  check (action <> 'machine_read' or (coalesce(reason in ('review', 'grant_extraction', 'grant_page_read'), false) and user_id is not null));

-- ---------------------------------------------------------------- the worker's page read

-- The file of one document of p_workspace_id (an active workspace of a live client), for readDocumentPages: its client, vault id, type, class,
-- storage path and wrapped key. Refused before anything is logged or returned: reviewer comments (GR041, kept and never read, spec §4.8), a
-- disposed document (GR015), and a past application whose reuse permission for future applications is not in force (42501). The vault's
-- machine_read row (reason grant_page_read, for the person who chose Read it anyway, else the one who linked it) is written before the key is
-- returned. Nothing for a document of another workspace, an archived workspace or one not stored, and then nothing is logged. Service role only.
create function public.grant_page_read_open(p_workspace_id bigint, p_grant_document_id bigint)
returns table (client_id bigint, vault_document_id bigint, mime text, class text, storage_path text, wrapped_key text, kek_version text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc record;
begin
  select g.id, g.kind, d.status into v_doc
  from public.grant_documents g join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
  where g.id = p_grant_document_id and g.workspace_id = p_workspace_id;
  if found and v_doc.kind = 'reviewer_feedback' then
    raise exception 'Reviewer comments are kept but not read. Reading them needs the client''s signed permission and is not switched on yet.'
      using errcode = 'GR041';
  end if;
  if found and v_doc.status = 'disposed' then
    raise exception 'This document has been disposed of.' using errcode = 'GR015';
  end if;
  if found and v_doc.kind = 'past_application' and not private.grant_consent_in_force(v_doc.id, 'past_application_reuse') then
    raise exception 'This past application has no permission in force to be reused.' using errcode = '42501';
  end if;
  return query
  with doc as (
    select g.client_id, g.vault_document_id, d.mime, d.class, d.storage_path, encode(s.wrapped_key, 'base64') as wrapped_key, s.kek_version,
           coalesce(g.unscanned_ack_by, g.linked_by) as asker
    from public.grant_documents g
    join public.grant_workspaces w on w.client_id = g.client_id and w.id = g.workspace_id
    join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    join private.vault_secrets s on s.document_id = d.id
    join public.clients c on c.id = g.client_id
    where g.id = p_grant_document_id and g.workspace_id = p_workspace_id and c.deleted_at is null and w.status = 'active' and d.status = 'stored'
  ), logged as (
    insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason)
    select doc.client_id, doc.asker, 'document', doc.vault_document_id, 'machine_read', 'grant_page_read' from doc
    returning item_id
  )
  select doc.client_id, doc.vault_document_id, doc.mime, doc.class, doc.storage_path, doc.wrapped_key, doc.kek_version
  from doc join logged on logged.item_id = doc.vault_document_id;
end;
$$;
revoke execute on function public.grant_page_read_open(bigint, bigint) from public, anon, authenticated;
grant execute on function public.grant_page_read_open(bigint, bigint) to service_role;
