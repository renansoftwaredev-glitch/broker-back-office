-- Task F2-J fix round 1 (ruling EN944): the photo IDs a file needs, the consent tasks' grant, and the owner links made before F2-J.
-- Additive; the committed migrations stay as they are.
--  * private.funding_owner_ids: re-created from its newest body (20261110111624_funding_f1_owner_id_requests.sql), its revoke kept. The
--    photo IDs a file needs are the applicant's and every other owner's who signs (private.owner_signs: a whole share from 20 to 100), of
--    the deal's company, else its contact's (private.deal_owner's fallback). An owner under 20% signs nothing and is asked for no ID.
--  * private.application_consent_tasks_close: re-created from 20261118160000_funding_f2_j.sql. It closes a task only for a grant
--    package_check would honour: the deal's own contact's, and a lender named by name only when the grant names no lender ids.
--  * Backfill: an open owner link (another owner's who signs, asking their signature on an open deal) made before F2-J gains that owner's
--    "Your photo ID" request, after its last item. A link that already asks it is left alone, so the backfill can run twice.

-- ---------------------------------------------------------------- whose photo IDs a file needs

-- As 20261110111624_funding_f1_owner_id_requests.sql, counting the owners who sign (EN944 2): the applicant, plus each other contact of the
-- deal's company (its contact's when the deal has none) whose share passes private.owner_signs.
create or replace function private.funding_owner_ids(p_client_id bigint, p_opportunity_id bigint, out owners bigint, out ids bigint)
language sql stable set search_path = ''
as $$
  select
    (select 1 + count(k.id)
     from public.opportunities o
     join public.contacts k on k.client_id = o.client_id and k.id is distinct from o.contact_id
       and k.company_id = coalesce(o.company_id, (select a.company_id from public.contacts a where a.client_id = o.client_id and a.id = o.contact_id))
     where o.client_id = p_client_id and o.id = p_opportunity_id and private.owner_signs(k.custom)),
    -- the photo IDs stored on the deal: staff's, or a person accepted it on a request of any link
    (select count(*)
     from public.vault_documents d
     where d.client_id = p_client_id and d.opportunity_id = p_opportunity_id and d.status = 'stored' and d.class = 'identity'
       and (d.source <> 'link'
            or exists (select 1 from public.document_requests r
                       where r.client_id = d.client_id and r.vault_document_id = d.id and r.status = 'accepted')));
$$;
revoke execute on function private.funding_owner_ids(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the consent tasks close on a grant package_check honours

-- As 20261118160000_funding_f2_j.sql, for a grant package_check would honour (step 3): the deal's own contact's, naming the lender by id,
-- or by name in a grant that names no lender ids.
create or replace function private.application_consent_tasks_close() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal bigint := coalesce(new.opportunity_id, case when new.scope ->> 'opportunity_id' ~ '^[0-9]{1,18}$' then (new.scope ->> 'opportunity_id')::bigint end);
begin
  if v_deal is null or new.scope ->> 'product' is null
     or not exists (select 1 from public.opportunities o where o.client_id = new.client_id and o.id = v_deal and o.contact_id = new.contact_id) then
    return null;
  end if;
  update public.tasks t set done_at = now()
  where t.client_id = new.client_id and t.opportunity_id = v_deal and t.done_at is null
    and t.title in (
      select format('Get the client''s application authorization for %s, %s', n.name, new.scope ->> 'product')
      from (select jsonb_array_elements_text(case when jsonb_typeof(new.scope -> 'lender_names') = 'array' and not (new.scope ? 'lender_ids')
                                                  then new.scope -> 'lender_names' else '[]' end) as name
            union
            select l.name from public.lenders l
            where l.client_id = new.client_id
              and l.id in (select (e)::bigint from jsonb_array_elements_text(case when jsonb_typeof(new.scope -> 'lender_ids') = 'array' then new.scope -> 'lender_ids' else '[]' end) e
                           where e ~ '^[0-9]{1,18}$')) n);
  return null;
end;
$$;
revoke execute on function private.application_consent_tasks_close() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the owner links made before F2-J

-- Each open owner link (its contact another owner of the deal who signs, private.deal_owner; it asks their signature; the deal is open) that
-- asks no photo ID yet asks that owner's own, after its last item. Run twice, it adds nothing the second time.
insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key)
select l.client_id, l.id, 'document', (select max(r.position) + 1 from public.document_requests r where r.client_id = l.client_id and r.link_id = l.id),
       'Your photo ID', 'identity', 'owner_id'
from public.document_links l
join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id
where l.revoked_at is null and l.expires_at > now() and o.status = 'open'
  and private.deal_owner(l.client_id, o, l.contact_id)
  and exists (select 1 from public.document_requests r where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application')
  and not exists (select 1 from public.document_requests r where r.client_id = l.client_id and r.link_id = l.id and r.item_key = 'owner_id');
