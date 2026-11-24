-- Grant intelligence Phase 3 Task 51 fix round 2 (ruling T51-d; task-51-review.md I-1, M-1, M-2). 20261124100202 and 5110 are unchanged; each
-- function re-created here carries its full newest body with only the changes named, its security settings, revokes and grants.
--  * public.grant_packet_flags (from 5110) gains stored_document_ids, the workspace's documents whose file is stored (not disposed), so the
--    packet never reads vault_documents (M-2); and it is no longer granted to service_role, whose call fails on the helpers (M-1).
--  * public.grant_page_read_open (from 5100) follows extraction's scan rule before any key or log row: infected and scan_failed files are never
--    read (42501), an unscanned one under the agency's block rule is GR010, and under ask with nobody having chosen Read it anyway GR009 (the
--    codes grant_document_retry gives). It also returns the agency's rule and the choice, so the worker applies the same rule
--    (scanVerdict, scan.ts) to its own scan of the bytes, as extraction does. The returned columns change, so it is dropped and made again.

-- As 20261124100203; new: stored_document_ids, and no service_role grant. Otherwise as 5110: the Phase 4 packet's flags for one application
-- (spec §18.1, §18.3), read under the caller's row-level security; null for an application the caller cannot read:
--  * may_cover_services: private.grant_may_cover_services for the application's grant and agency (through grant_packet_may_cover);
--  * disclosure_reviewed: the workspace's disclosure of the current version (DISCLOSURE_VERSION, services.ts) for the grant has its second review;
--  * retrievable_item_ids: the knowledge items of the grant, its funder and that funder's parents, and the shared ones, that are not superseded
--    and that private.grant_knowledge_retrievable allows the agency (reviewed, licence in term, not revoked, never excluded or reported);
--  * consented_document_ids: the workspace's past applications whose reuse permission is in force for this application
--    (private.grant_consent_in_force: one for future applications, or for this application);
--  * disclosure_rule_ids: every fresh disclosure rule of the application, in id order, read as public.grant_ai_drafting_scope reads them;
--  * stored_document_ids: the workspace's documents whose file is stored (a disposed one, or an upload not finished, is not), through
--    private.grant_packet_document_stored, which answers only for a workspace the member reaches.
-- SQL-standard body: names are bound when it is made, so members need no usage on private.
create function private.grant_packet_document_stored(p_grant_document_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.grant_documents g join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    where g.id = p_grant_document_id and d.status = 'stored'
      and ((select auth.uid()) is null or g.workspace_id = any (array(select private.grant_workspace_ids()))));
$$;
revoke execute on function private.grant_packet_document_stored(bigint) from public, anon, authenticated, service_role;
grant execute on function private.grant_packet_document_stored(bigint) to authenticated;

create or replace function public.grant_packet_flags(p_application_id bigint) returns jsonb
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
        and private.grant_consent_in_force(g.id, 'past_application_reuse', a.id)), '[]'::jsonb),
    'disclosure_rule_ids', coalesce((
      select jsonb_agg(r.id order by r.id) from public.grant_ai_use_rules r
      where (r.funder_id = any (public.grant_funder_chain(public.grant_funder_of(a.opportunity_id)))
             or (r.opportunity_id = a.opportunity_id and r.owner_agency_id = c.agency_id))
        and r.approved_at is not null and r.superseded_at is null
        and r.rule in ('disclosure_required', 'disclosure_encouraged') and r.disclosure_text is not null
        and r.source_changed_at is null
        and exists (select 1 from public.grant_knowledge_items i
                    where i.id = r.item_id and (i.licence_expires_on is null or i.licence_expires_on >= current_date))), '[]'::jsonb),
    'stored_document_ids', coalesce((
      select jsonb_agg(g.id order by g.id) from public.grant_documents g
      where g.workspace_id = a.workspace_id and private.grant_packet_document_stored(g.id)), '[]'::jsonb))
  from public.grant_applications a join public.clients c on c.id = a.client_id
  where a.id = p_application_id;
end;
revoke execute on function public.grant_packet_flags(bigint) from public, anon, service_role;
grant execute on function public.grant_packet_flags(bigint) to authenticated;

-- As 20261124100202; new: the scan rule (refused before any key or log row) and the returned policy and acked. Otherwise as 5100: the file of
-- one document of p_workspace_id (an active workspace of a live client), for readDocumentPages: its client, vault id, type, class, storage path
-- and wrapped key. Refused before anything is logged or returned: reviewer comments (GR041, kept and never read, spec §4.8), a disposed
-- document (GR015), a file that did not pass the malware check or whose check could not finish (42501), an unscanned file the agency's rule
-- blocks (GR010) or that waits for Read it anyway (GR009), and a past application whose reuse permission for future applications is not in
-- force (42501). The vault's machine_read row (reason grant_page_read, for the person who chose Read it anyway, else the one who linked it) is
-- written before the key is returned. Nothing for a document of another workspace, an archived workspace or one not stored, and then nothing is
-- logged. Service role only.
drop function public.grant_page_read_open(bigint, bigint);
create function public.grant_page_read_open(p_workspace_id bigint, p_grant_document_id bigint)
returns table (client_id bigint, vault_document_id bigint, mime text, class text, storage_path text, wrapped_key text, kek_version text,
               policy text, acked boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc record;
begin
  select g.id, g.kind, g.scan_status, g.unscanned_ack_at is not null as acked, d.status,
         coalesce((select s.unscanned_policy from public.grant_settings s join public.clients c on c.agency_id = s.agency_id where c.id = g.client_id),
                  'ask') as policy
  into v_doc
  from public.grant_documents g join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
  where g.id = p_grant_document_id and g.workspace_id = p_workspace_id;
  if found and v_doc.kind = 'reviewer_feedback' then
    raise exception 'Reviewer comments are kept but not read. Reading them needs the client''s signed permission and is not switched on yet.'
      using errcode = 'GR041';
  end if;
  if found and v_doc.status = 'disposed' then
    raise exception 'This document has been disposed of.' using errcode = 'GR015';
  end if;
  -- the scan rule, as extraction follows it (scanVerdict, scan.ts) and grant_document_retry refuses it (GR010, GR009)
  if found and v_doc.scan_status in ('infected', 'scan_failed') then
    raise exception 'This file did not pass the malware check. It is never read.' using errcode = '42501';
  end if;
  if found and v_doc.scan_status = 'unscanned' and v_doc.policy = 'block' then
    raise exception 'Your agency does not read files that have not been scanned for malware.' using errcode = 'GR010';
  end if;
  if found and v_doc.scan_status = 'unscanned' and v_doc.policy = 'ask' and not v_doc.acked then
    raise exception 'This file has not been scanned for malware. Choose Read it anyway to continue.' using errcode = 'GR009';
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
  select doc.client_id, doc.vault_document_id, doc.mime, doc.class, doc.storage_path, doc.wrapped_key, doc.kek_version, v_doc.policy, v_doc.acked
  from doc join logged on logged.item_id = doc.vault_document_id;
end;
$$;
revoke execute on function public.grant_page_read_open(bigint, bigint) from public, anon, authenticated;
grant execute on function public.grant_page_read_open(bigint, bigint) to service_role;
