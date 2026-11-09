-- Task F1-2b fix round 3 (ruling EN709; task-f1-2b-rereview-2.md RR2-I1, RR2-M1). The committed migrations stay as they are;
-- client_message_items is re-created from its round 2 body (20261109030309_funding_f1_stips_fix_2.sql), every guard kept (security
-- definer, search_path '', the service role only).
--  * RR2-I1: "every item" reads documents and stips only, never the identity numbers (details), so it must not cover a list that names
--    them. private.client_message_covers (new, immutable) is the one cover test, and the four places that compare coverage (replaced, give
--    way, strictly broader, still live) all call it, so they cannot drift: a list covers a list it contains; "every item" covers every list
--    that does not name details.
--  * RR2-M1 needs no code: its two cases are in funding_f1_stips_fix2.test.sql.

create function private.client_message_covers(p_by text[], p_of text[]) returns boolean
language sql immutable set search_path = ''
as $$
  select (cardinality(p_by) = 0 and not ('details' = any (p_of))) or (cardinality(p_of) > 0 and p_by @> p_of);
$$;
revoke execute on function private.client_message_covers(text[], text[]) from public, anon, authenticated, service_role;

create or replace function public.client_message_items(p_client_id bigint, p_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'link_off', l.id is null or l.revoked_at is not null,
    'deal_open', coalesce(o.status = 'open', false),
    -- fix rounds 1 to 3 (I1, RR-I1, RR-M1, RR-M2, RR2-I1): on the same link only, a reminder chain stops for a newer approval that covers it,
    -- and a reminder gives way to an older approval still live (a queued row, and no newer, not cancelled approval on that link covers it)
    -- that covers it more broadly. "Covers" is private.client_message_covers, the one test all four places use: a list covers a list it
    -- contains, and "every item" covers every list that does not name the identity numbers (which it never asks). A covering chain asks for
    -- every item of the chain it covers, so no item is left without a chain. Two lists that overlap, neither containing the other, both run
    -- and may both remind about the shared item: a member asked twice for it (accepted, EN706).
    'replaced', exists (select 1 from public.client_messages n
                        where n.client_id = m.client_id and n.opportunity_id = m.opportunity_id and n.template = m.template and n.approval = 'person'
                          and n.link_id = m.link_id and n.approved_at > m.approved_at and n.status <> 'cancelled'
                          and private.client_message_covers(n.item_keys, m.item_keys))
                or (m.id <> (select min(x.id) from public.client_messages x
                             where x.client_id = m.client_id and x.opportunity_id = m.opportunity_id and x.template = m.template
                               and x.approved_at = m.approved_at)
                    and exists (select 1 from public.client_messages o
                                where o.client_id = m.client_id and o.opportunity_id = m.opportunity_id and o.template = m.template
                                  and o.approval = 'person' and o.link_id = m.link_id and o.approved_at < m.approved_at and o.status = 'queued'
                                  and private.client_message_covers(o.item_keys, m.item_keys)
                                  and not private.client_message_covers(m.item_keys, o.item_keys)
                                  -- RR-M1: that older chain is itself still live: no newer, not cancelled approval on its link covers it
                                  and not exists (select 1 from public.client_messages p
                                                  where p.client_id = o.client_id and p.opportunity_id = o.opportunity_id and p.template = o.template
                                                    and p.approval = 'person' and p.link_id = o.link_id and p.approved_at > o.approved_at
                                                    and p.status <> 'cancelled'
                                                    and private.client_message_covers(p.item_keys, o.item_keys)))),
    'items', private.client_message_link_items(m.client_id, m.link_id, m.template, m.item_keys))
  from public.client_messages m
  left join public.document_links l on l.client_id = m.client_id and l.id = m.link_id
  left join public.opportunities o on o.client_id = m.client_id and o.id = m.opportunity_id
  where m.client_id = p_client_id and m.id = p_id;
$$;
revoke execute on function public.client_message_items(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.client_message_items(bigint, bigint) to service_role;
