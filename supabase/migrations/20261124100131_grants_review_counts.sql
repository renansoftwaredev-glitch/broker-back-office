-- Grant intelligence Phase 3 Task 38 (spec §14, §16.1; ruling T38-f; carry 26b): the Review page's counts gain the strategy briefs waiting for
-- approval and the knowledge items waiting for their licence check, so the menu's badge still counts every item the page lists.
--  * public.grant_review_counts (from 20261124100107, re-created whole): new briefs_waiting, the agency's ready briefs whose application is at
--    strategy_approval (submitted, not out of date), in an active workspace of a client not deleted; and knowledge_waiting, the items the
--    Knowledge page labels "Waiting for licence review" (not excluded, not replaced, no licence check yet) that the caller may check: the
--    agency's own, and the shared ones only for the platform owner (grant_knowledge_require_admin's rule, and who grant_knowledge_item_add
--    tells). Owners and admins only, as before (GR004); every earlier count is unchanged.

-- As 20261124100107; new: briefs_waiting and knowledge_waiting (above).
create or replace function public.grant_review_counts(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency bigint;
begin
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id and c.id in (select private.accessible_client_ids());
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  return jsonb_build_object(
    'grants', (select count(*) from public.grant_opportunities o where o.owner_agency_id = v_agency and o.review_state = 'pending'),
    'rules', (select count(*) from public.grant_requirements q join public.grant_opportunities o on o.id = q.opportunity_id
              where q.owner_agency_id = v_agency and q.origin in ('staff', 'document_extract') and o.review_state is distinct from 'rejected'
                and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash))),
    'reviews', (select count(*) from public.grant_requirement_reviews r
                join public.grant_opportunities o on o.id = r.opportunity_id and o.content_hash = r.content_hash
                where r.owner_agency_id = v_agency and r.approved_at is null and o.review_state is distinct from 'rejected'),
    'rechecks', (select count(*) from public.grant_opportunities o
                 where o.owner_agency_id = v_agency and o.review_state = 'approved' and o.recheck_due <= now()),
    'disposals', (select count(*) from public.grant_retention_documents(p_client_id) d where d.due),
    'judgements', (select count(*) from public.grant_judgements_waiting(p_client_id, null)),
    'research_waiting', (select count(*) from public.grant_funder_profiles f join public.grant_opportunities o on o.id = f.opportunity_id
                         where f.status = 'ready' and (o.owner_agency_id is null or o.owner_agency_id = v_agency)
                           and o.review_state is distinct from 'rejected'
                           and not exists (select 1 from public.grant_profile_reviews r
                                           where r.profile_id = f.id and r.owner_agency_id = v_agency and r.approved_at is not null
                                             and r.inputs_hash = f.inputs_hash)
                           and (exists (select 1 from public.grant_profile_reviews r
                                        where r.profile_id = f.id and r.owner_agency_id = v_agency and r.reviewed_at is not null)
                                or exists (select 1 from public.grant_applications a
                                           join public.grant_workspaces w on w.id = a.workspace_id
                                           join public.clients c on c.id = a.client_id
                                           where a.opportunity_id = o.id and c.agency_id = v_agency and private.grant_stage_open(a.stage)
                                             and w.status = 'active' and c.deleted_at is null))),
    'briefs_waiting', (select count(*) from public.grant_strategy_briefs b
                       join public.grant_applications a on a.id = b.application_id
                       join public.grant_workspaces w on w.id = b.workspace_id
                       join public.clients c on c.id = b.client_id
                       where b.status = 'ready' and a.stage = 'strategy_approval' and c.agency_id = v_agency and w.status = 'active'
                         and c.deleted_at is null),
    'knowledge_waiting', (select count(*) from public.grant_knowledge_items i
                          where i.reviewed_at is null and i.licence_status <> 'excluded' and i.superseded_by is null
                            and (i.owner_agency_id = v_agency or (i.owner_agency_id is null and public.is_platform_owner()))));
end;
$$;
revoke execute on function public.grant_review_counts(bigint) from public, anon, service_role;
grant execute on function public.grant_review_counts(bigint) to authenticated;
