-- Grant intelligence Phase 3 Task 44 (spec §12.2, §15.7, §16.1; task-44-carries.md carry 4): the menu's count on Programs to verify.
--  * public.grant_program_queue_count(p_client_id): what waits for staff on the queue, the agency's program leads new or in review plus its
--    approved programs whose official page was flagged and that are not retired (programs_flagged's set in grant_review_counts). Any owner,
--    admin or staff member of the client's agency who reaches the client gets it; anyone else (a partner, another agency, a session without
--    its second factor, a client that does not exist) gets 0, as the sidebar shows no count for a client it cannot open. grant_review_counts
--    stays owners and admins only (GR004).

create function public.grant_program_queue_count(p_client_id bigint) returns int
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select (select count(*) from public.grant_program_candidates k where k.owner_agency_id = c.agency_id and k.status in ('new', 'in_review'))
         + (select count(*) from public.grant_opportunities o join public.grant_program_details d on d.opportunity_id = o.id
            where o.owner_agency_id = c.agency_id and o.review_state = 'approved' and d.flagged_at is not null and d.retired_at is null)
    from public.clients c
    where c.id = p_client_id and c.id in (select private.accessible_client_ids())
      and c.agency_id in (select private.agency_ids_with_role(array['owner', 'admin', 'staff']))), 0)::int;
$$;
revoke execute on function public.grant_program_queue_count(bigint) from public, anon, service_role;
grant execute on function public.grant_program_queue_count(bigint) to authenticated;
