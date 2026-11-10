-- Task F1-2i, its own red (EN726): the trigger asks for the next owner's photo ID only when the accepted request's own file is a photo ID
-- stored on the deal, so it counts among the IDs. A request set accepted with no such file (a raw update; document_request_review and the
-- requests guard always accept a stored file) asked for "Photo ID, owner 1 of 1" before. The committed migrations stay as they are.
--  * private.owner_id_requests_add: re-created from its only body (20261110111624_funding_f1_owner_id_requests.sql) with that check; every
--    other rule kept (security definer, search_path '', no API role's). Its trigger is unchanged.

create or replace function private.owner_id_requests_add() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal_id bigint;
  v_owners bigint;
  v_ids bigint;
  v_open bigint;
  v_last int;
begin
  -- one acceptance at a time per link: a second one waits, then reads the first one's requests and IDs (read committed)
  perform pg_advisory_xact_lock(hashtextextended('owner_id_requests:' || new.link_id, 0));
  -- the link's deal, while the link is open and the deal is still the link contact's (as link_items_held reads it)
  select o.id into v_deal_id
  from public.document_links l
  join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id and o.contact_id = l.contact_id
  where l.client_id = new.client_id and l.id = new.link_id and l.revoked_at is null and l.expires_at > now();
  if v_deal_id is null then
    return null; -- a link turned off or expired reaches nobody: the deal page shows the item not asked and asks on a new link
  end if;
  -- only a photo ID the deal now holds: the accepted request's own file, stored on the deal
  if not exists (select 1 from public.vault_documents d
                 where d.client_id = new.client_id and d.id = new.vault_document_id and d.opportunity_id = v_deal_id
                   and d.status = 'stored' and d.class = 'identity') then
    return null;
  end if;
  select f.owners, f.ids into v_owners, v_ids from private.funding_owner_ids(new.client_id, v_deal_id) f;
  select count(*) into v_open
  from public.document_requests r
  where r.client_id = new.client_id and r.link_id = new.link_id and r.kind = 'document' and r.item_key = 'owner_id' and r.stip_id is null
    and r.status in ('needed', 'received', 'replace');
  select max(r.position) into v_last from public.document_requests r where r.client_id = new.client_id and r.link_id = new.link_id;
  insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key)
  select new.client_id, new.link_id, 'document', v_last + n, format('Photo ID, owner %s of %s', v_ids + v_open + n, v_owners), 'identity', 'owner_id'
  from generate_series(1, v_owners - v_ids - v_open) n
  where v_last + n <= 50; -- LINK_MAX_ITEMS: a full link takes no more (the deal page shows the item not asked)
  return null;
end;
$$;
revoke execute on function private.owner_id_requests_add() from public, anon, authenticated, service_role;
