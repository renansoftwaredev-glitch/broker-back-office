-- Task F2-L (ruling EN951), C588 (c). Additive; the committed migrations stay as they are.
--  * private.application_consent_tasks_close: re-created from its newest body (20261118200000_funding_f2_k.sql), its revoke kept; its
--    trigger (20261118160000_funding_f2_j.sql) calls it unchanged. For a card, the issuers a lender needs are read as package_check is
--    called with them: each issuer of the lender's open packages for this deal and product (submissions.issuer, which submission_package
--    and submission_mark_sent pass to package_check; a declined, funded or withdrawn package needs nothing), and each issuer its consent was
--    asked for on the deal's links that are still on (a turned-off link's ask counts no more), plus the grant's own. Everything else is as
--    F2-K left it: the deal from the scope only, a lender by id or by name in a grant naming no ids, every cast guarded so it never raises.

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
    -- package_check's step 3 for each issuer the lender needs (a card), else once for the product; a card grant with no issuer holds none
    if not exists (
      select 1
      from (select new.scope ->> 'issuer' as issuer
            union
            -- the issuers the lender's open packages on the deal name: package_check runs with each (submission_mark_sent)
            select p.issuer
            from public.submissions p
            where v_card and p.client_id = new.client_id and p.opportunity_id = v_deal.id and p.lender_id = l.id and p.product = v_product
              and p.issuer is not null and p.status not in ('declined', 'funded', 'withdrawn')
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
