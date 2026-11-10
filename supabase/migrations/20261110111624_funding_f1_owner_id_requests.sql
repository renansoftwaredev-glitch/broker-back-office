-- Task F1-2i (ruling EN753; C476; funding spec §14.1, §14.3; task-f1-2h-rereview.md M2): a photo ID for each owner on the client's link.
-- C466 made the vault count one photo ID per owner, but a link asks for one photo ID: once staff accept the client's one file, a
-- co-owner's ID was never asked. Now, when staff accept a photo ID on a link's catalogue request and the application names more owners
-- than the deal's vault holds IDs, the link gains one further photo ID request per owner still missing, worded with the owner's place
-- ("Photo ID, owner 2 of 2"). The owner's name is never in it: the portal shows no other contact's record (§13.5; PortalView). Document
-- requests carry no due date of their own (the portal's due dates are a lender condition's), so the new request reads as the first one
-- did, and it goes in the same reminders (the same item key). The committed migrations stay as they are.
--  * private.funding_owner_ids (new, no API role's): the owners the application names (C466's rule, moved here unchanged: the applicant,
--    or one with no contact, and the company's other contacts with a whole-number share) and the photo IDs on the deal (held's file rule:
--    stored on the deal, staff's or accepted on a request of any link). One place for the owner count.
--  * private.funding_items_held: re-created from its newest body (20261110063547_funding_f1_owner_ids.sql), reading owner_id from the
--    helper; every other rule kept, search_path '', no API role's.
--  * private.owner_id_requests_add (new, security definer, search_path '', no API role's) and its trigger document_link_owner_ids: after a
--    catalogue photo ID request (kind document, no condition) is set accepted, on an open link whose deal is still the link contact's, it
--    adds the requests for the owners still missing minus those already open on the link (needed, received or replace), after the link's
--    last item and never past its 50th. A lender's own photo ID condition (a stip request) never fires it: it stays as F1-2h left it.
--    An advisory lock per link makes two acceptances at once count each other. The trigger's name sorts before document_link_reminder_sync,
--    so the lock is taken before the link's reminder task row (the inserts recount that task), never after it.

create function private.funding_owner_ids(p_client_id bigint, p_opportunity_id bigint, out owners bigint, out ids bigint)
language sql stable set search_path = ''
as $$
  select
    -- C466: the owners the application names, the applicant and the company's contacts with a whole-number share
    (select 1 + count(k.id)
     from public.opportunities o
     join public.contacts a on a.client_id = o.client_id and a.id = o.contact_id
     join public.contacts k on k.client_id = a.client_id and k.company_id = a.company_id and k.id <> a.id
     -- the share as a number only when it is a JSON number (a string is never cast)
     cross join lateral (select case when jsonb_typeof(k.custom -> 'ownership_percent') = 'number' then (k.custom ->> 'ownership_percent')::numeric end as share) s
     where o.client_id = p_client_id and o.id = p_opportunity_id
       and s.share = trunc(s.share) and abs(s.share) <= 9007199254740991),
    -- the photo IDs stored on the deal: staff's, or a person accepted it on a request of any link
    (select count(*)
     from public.vault_documents d
     where d.client_id = p_client_id and d.opportunity_id = p_opportunity_id and d.status = 'stored' and d.class = 'identity'
       and (d.source <> 'link'
            or exists (select 1 from public.document_requests r
                       where r.client_id = d.client_id and r.vault_document_id = d.id and r.status = 'accepted')));
$$;
revoke execute on function private.funding_owner_ids(bigint, bigint) from public, anon, authenticated, service_role;

create or replace function private.funding_items_held(p_client_id bigint, p_opportunity_id bigint) returns text[]
language sql stable set search_path = ''
as $$
  with files as (
    select d.id, d.class
    from public.vault_documents d
    where d.client_id = p_client_id and d.opportunity_id = p_opportunity_id and d.status = 'stored'
      and d.class in ('bank_statement', 'tax_return')
      and (d.source <> 'link'
           or exists (select 1 from public.document_requests r
                      where r.client_id = d.client_id and r.vault_document_id = d.id and r.status = 'accepted'))
  ),
  -- C465: the latest 3 months, those before the client's own month
  latest as (
    select (date_trunc('month', private.client_today(p_client_id)) - n * interval '1 month')::date as month from generate_series(1, 3) n
  ),
  months as (
    select count(distinct date_trunc('month', p.period_end)::date) as n
    from public.statement_periods p
    join public.statement_reads r on r.client_id = p.client_id and r.id = p.read_id
    where p.client_id = p_client_id and r.status = 'read'
      and r.vault_document_id in (select f.id from files f where f.class = 'bank_statement')
      and date_trunc('month', p.period_end)::date in (select l.month from latest l)
  )
  select array_remove(array[
    case when (select n from months) = 3 then 'bank_statements' end,
    -- C466: one photo ID per owner the application names (F1-2i: counted in private.funding_owner_ids)
    case when (select o.ids >= o.owners from private.funding_owner_ids(p_client_id, p_opportunity_id) o) then 'owner_id' end,
    case when (select count(distinct case when v.kind in ('ssn', 'itin') then 'id' else v.kind end)
               from public.vault_values v
               join public.opportunities o on o.client_id = v.client_id and o.contact_id = v.contact_id
               where o.client_id = p_client_id and o.id = p_opportunity_id and v.disposed_at is null and v.kind in ('ssn', 'itin', 'dob', 'ein')) = 3
         then 'details' end,
    case when exists (select 1 from files f where f.class = 'tax_return') then 'tax_return' end], null);
$$;
revoke execute on function private.funding_items_held(bigint, bigint) from public, anon, authenticated, service_role;

create function private.owner_id_requests_add() returns trigger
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

create trigger document_link_owner_ids after update of status on public.document_requests
  for each row when (new.status = 'accepted' and new.kind = 'document' and new.item_key = 'owner_id' and new.stip_id is null)
  execute function private.owner_id_requests_add();
