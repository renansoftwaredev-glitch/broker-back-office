-- Task F1-2i fix round 1 (ruling EN754; task-f1-2i-review.md M1): the photo ID trigger takes the lock the other appenders to a link take.
-- stip_ask_client and offer_publish lock the link row `for update` before they read the link's last position; the trigger's advisory key
-- serialized it only with other acceptances, so an acceptance at the moment a colleague appended to the same link read the same last
-- position and failed on document_requests_position_key (the Accept click failed; nothing was lost). The link row lock still makes two
-- acceptances on one link count each other. Lock order: the request, a checklist task, the link, the link's reminder task (the appenders
-- take the deal, the link, the link task; the client's upload the link, its request, the link task): no cycle through the app. The
-- committed migrations stay as they are.
--  * private.owner_id_requests_add: re-created from its newest body (20261110112555_funding_f1_owner_id_requests_fix.sql) with the link row
--    lock in place of the advisory lock; every other rule kept (security definer, search_path '', no API role's). Its trigger is unchanged.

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
  -- the link row lock every appender to a link takes before it reads the last position: a second acceptance, or a colleague's append,
  -- waits, then reads the first one's requests and IDs (read committed)
  perform 1 from public.document_links l where l.client_id = new.client_id and l.id = new.link_id for update;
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
