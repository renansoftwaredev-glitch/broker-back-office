-- Task F2-L fix round 1 (ruling EN953), items 1 to 3. Additive; the committed migrations stay as they are (G9).
--  * private.application_consent_tasks_close: re-created from its newest body (20261119124649_funding_f2_l.sql), its revoke kept; its
--    trigger (20261118160000_funding_f2_j.sql) calls it unchanged. Two changes:
--    1. a card lender's packages count only while they wait to be sent (status 'packaged'): submission_mark_sent runs package_check only for
--       those, so a package already sent, or one declined, funded or withdrawn, needs no issuer's consent any more;
--    2. a card grant whose issuer is not a string closes nothing (as one with no issuer: it holds none), so "issuer": null no longer closes.
--    Everything else is as F2-L left it.

create or replace function private.application_consent_tasks_close() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_product text := new.scope ->> 'product';
  v_card boolean;
  v_match jsonb;
  l public.lenders;
begin
  -- the deal package_check would read: the number the scope names
  if jsonb_typeof(new.scope -> 'opportunity_id') is distinct from 'number' or new.scope ->> 'opportunity_id' !~ '^[0-9]{1,18}$' or v_product is null then
    return null;
  end if;
  select * into v_deal from public.opportunities o
  where o.client_id = new.client_id and o.id = (new.scope ->> 'opportunity_id')::bigint and o.contact_id = new.contact_id;
  if not found then
    return null;
  end if;
  v_card := v_product in ('Business credit card', '0% card') or coalesce(v_deal.custom -> 'card_product' = 'true'::jsonb, false); -- package_check's
  -- a card grant holds an issuer's consent only when it names one: no issuer, or one that is not a string, closes nothing
  if v_card and jsonb_typeof(new.scope -> 'issuer') is distinct from 'string' then
    return null;
  end if;
  v_match := jsonb_build_object('opportunity_id', v_deal.id, 'product', v_product);
  -- the lenders the grant names, as package_check reads it: by id, or by name when it names no ids
  for l in
    select x.* from public.lenders x
    where x.client_id = new.client_id
      and (x.id in (select e::bigint
                    from jsonb_array_elements_text(case when jsonb_typeof(new.scope -> 'lender_ids') = 'array' then new.scope -> 'lender_ids' else '[]' end) e
                    where e ~ '^[0-9]{1,18}$')
           or (not (new.scope ? 'lender_ids')
               and x.name in (select jsonb_array_elements_text(case when jsonb_typeof(new.scope -> 'lender_names') = 'array' then new.scope -> 'lender_names' else '[]' end))))
  loop
    -- package_check's step 3 for each issuer the lender needs (a card), else once for the product
    if not exists (
      select 1
      from (select new.scope ->> 'issuer' as issuer
            union
            -- the issuers of the lender's packages on the deal still waiting to be sent: submission_mark_sent runs package_check with each
            select p.issuer
            from public.submissions p
            where v_card and p.client_id = new.client_id and p.opportunity_id = v_deal.id and p.lender_id = l.id and p.product = v_product
              and p.issuer is not null and p.status = 'packaged'
            union
            -- the issuers asked for on the deal's links still on (lenders_consent_ask asks one per issuer)
            select r.scope ->> 'issuer'
            from public.document_requests r
            join public.document_links k on k.client_id = r.client_id and k.id = r.link_id
            where v_card and r.client_id = new.client_id and k.opportunity_id = v_deal.id and k.revoked_at is null
              and r.kind = 'authorization' and r.authorization_kind = 'application' and r.scope ->> 'product' = v_product and r.scope ->> 'issuer' is not null
              and (r.scope -> 'lender_ids' @> jsonb_build_array(l.id) or (not (r.scope ? 'lender_ids') and r.scope -> 'lender_names' @> jsonb_build_array(l.name)))) s
      where coalesce(
              private.authorization_in_force(new.client_id, v_deal.contact_id, 'application',
                v_match || case when v_card then jsonb_build_object('issuer', s.issuer) else '{}' end || jsonb_build_object('lender_ids', jsonb_build_array(l.id))),
              (select a.id from public.authorizations a
               where a.id = private.authorization_in_force(new.client_id, v_deal.contact_id, 'application',
                       v_match || case when v_card then jsonb_build_object('issuer', s.issuer) else '{}' end || jsonb_build_object('lender_names', jsonb_build_array(l.name)))
                 and not (a.scope ? 'lender_ids'))) is null) then
      update public.tasks t set done_at = now()
      where t.client_id = new.client_id and t.opportunity_id = v_deal.id and t.done_at is null
        and t.title = format('Get the client''s application authorization for %s, %s', l.name, v_product);
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function private.application_consent_tasks_close() from public, anon, authenticated, service_role;
