-- Grant intelligence Phase 3 Task 51 fix round 1 (ruling T51-b, the T32 carry). 20261124000202 is unchanged; the function re-created here
-- carries its full body from 5100 with only the change named, its security settings, revokes and grants.
--  * public.grant_packet_flags gains disclosure_rule_ids: every fresh disclosure rule of the application, in id order, so the packet carries
--    each one's wording, not only the gate's.

-- As 20261124000202; new: disclosure_rule_ids, the approved, unsuperseded rules that ask a disclosure (disclosure_required,
-- disclosure_encouraged) with the funder's wording, read as public.grant_ai_drafting_scope reads them: the funder-level rules of the grant's
-- funder and each ancestor, and the grant's program-level rules of the application's own agency; fresh only while the source holds them
-- (source_changed_at null) and their cited item's licence is in term, as the caller reads the item. A stale rule stays out. Otherwise as 5100:
-- the Phase 4 packet's flags for one application (spec §18.1, §18.3), read under the caller's row-level security; null for an application the
-- caller cannot read:
--  * may_cover_services: private.grant_may_cover_services for the application's grant and agency (through grant_packet_may_cover);
--  * disclosure_reviewed: the workspace's disclosure of the current version (DISCLOSURE_VERSION, services.ts) for the grant has its second review;
--  * retrievable_item_ids: the knowledge items of the grant, its funder and that funder's parents, and the shared ones, that are not superseded
--    and that private.grant_knowledge_retrievable allows the agency (reviewed, licence in term, not revoked, never excluded or reported);
--  * consented_document_ids: the workspace's past applications whose reuse permission is in force for this application
--    (private.grant_consent_in_force: one for future applications, or for this application).
-- SQL-standard body: names are bound when it is made, so members need no usage on private.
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
                    where i.id = r.item_id and (i.licence_expires_on is null or i.licence_expires_on >= current_date))), '[]'::jsonb))
  from public.grant_applications a join public.clients c on c.id = a.client_id
  where a.id = p_application_id;
end;
revoke execute on function public.grant_packet_flags(bigint) from public, anon;
grant execute on function public.grant_packet_flags(bigint) to authenticated, service_role;
