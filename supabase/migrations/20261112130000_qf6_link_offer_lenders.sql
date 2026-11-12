-- Task QF-6 (QA-3 ranked row 2, PUBLIC-F04; funding spec §13.5): the client's link named each offer's lender from lenders.name, so an offer
-- card showed a lender the client had not agreed to share with (never agreed, or after Stop sharing). The rule that decides it already
-- exists, private.link_lender_name (20261108083845_funding_f1_held_read.sql), and every other name on the link goes through it; it is no
-- API role's, so the link's server code cannot call it. One new read gives it to the server:
--  * public.link_offer_lenders(client, link): each published offer of the link's deal, while the deal is still the link contact's, with its
--    lender's name only where link_lender_name allows it for that contact, null otherwise (the page then says "A lender"). It takes the link
--    id as link_items_held does: the page has already resolved the token through the one check. Nothing is written and no function is
--    re-created. A stable definer with search_path ''; the service role's only.

create function public.link_offer_lenders(p_client_id bigint, p_link_id bigint) returns table (offer_id bigint, lender text)
language sql stable security definer set search_path = ''
as $$
  select f.id, private.link_lender_name(p_client_id, l.contact_id, u.lender_id)
  from public.document_links l
  join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id and o.contact_id = l.contact_id
  join public.offers f on f.client_id = o.client_id and f.opportunity_id = o.id and f.published_at is not null
  join public.submissions u on u.client_id = f.client_id and u.id = f.submission_id
  where l.client_id = p_client_id and l.id = p_link_id
  order by f.id;
$$;
revoke execute on function public.link_offer_lenders(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.link_offer_lenders(bigint, bigint) to service_role;
