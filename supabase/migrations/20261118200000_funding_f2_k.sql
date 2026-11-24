-- Task F2-K (ruling EN947): C585 (3) and the Release 10.9 gate note. Additive; the committed migrations stay as they are.
--  * private.application_consent_tasks_close: re-created from its newest body (20261118180000_funding_f2_j_fix_1.sql), its revoke kept; its
--    trigger (20261118160000_funding_f2_j.sql) calls it unchanged. It reads the deal from the consent's scope, as package_check matches it
--    (step 3: the scope holds the deal's id), never from the opportunity_id column: a scope that names no deal closes nothing. It closes a
--    lender's task "Get the client's application authorization for {lender}, {product}" only when that lender's consent holds by
--    package_check's own rule (the deal contact's grant naming the lender by id, or by name in a grant naming no ids). For a card the task
--    names no issuer, so it closes only when every issuer the lender needs holds: each one its consent was asked for on the deal's links
--    (lenders_consent_ask asks one per issuer) and the grant's own.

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
            select r.scope ->> 'issuer'
            from public.document_requests r
            join public.document_links k on k.client_id = r.client_id and k.id = r.link_id
            where v_card and r.client_id = new.client_id and k.opportunity_id = v_deal.id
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
