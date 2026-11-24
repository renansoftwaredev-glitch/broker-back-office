-- Q-1 (ruling EN891), C572: one open package per lender on a deal, kept by the database. F2-2b's press reads the deal's submissions once
-- before it packages, so two presses at the same moment could both pass that read and package one lender twice.
--  * public.submission_package is re-created from its newest body (20261010061300_submissions_fixes.sql), keeping its signature,
--    security definer, search_path '' and every guard, with its revoke and grant restated. After package_check, which locks the deal row
--    (for update, the lock order of its other callers), a lender that already has a submission on the deal whose status is not closed
--    (declined, funded, withdrawn: the stacking rule's list, CLOSED_STATUSES in src/lib/funding/deal-facts.ts) is refused with CR042. A
--    card package (as package_check decides it: a card product, or a deal marked card_product) is keyed on the lender and its issuer
--    (submissions.issuer), since a card lender gets one package per issuer and card (fix round 1, EN892); every other product on the
--    lender alone. The second press waits on the lock and then sees the first one's package.

create or replace function public.submission_package(p_opportunity_id bigint, p_lender_id bigint, p_product text, p_issuer text, p_channel text,
  p_stacking_ack boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_check jsonb;
  v_stacking boolean;
  v_card boolean;
  v_id bigint;
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id);
  if coalesce(p_channel, '') not in ('portal', 'email', 'api', 'online_application') then
    raise exception 'a channel the lenders use' using errcode = '22023';
  end if;
  v_check := public.package_check(p_opportunity_id, p_lender_id, p_product, p_issuer); -- locks the deal
  if not (v_check -> 'ok')::boolean then
    raise exception 'The package check did not pass. Open the deal to see what is missing.' using errcode = 'CR022';
  end if;
  -- C572: under the deal lock, so a press at the same moment sees this one's package; a card package per issuer, as package_check's v_card
  select p_product in ('Business credit card', '0% card') or coalesce(o.custom -> 'card_product' = 'true'::jsonb, false)
    into v_card
  from public.opportunities o where o.id = p_opportunity_id;
  if exists (select 1 from public.submissions s
             where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id and s.lender_id = p_lender_id
               and s.status not in ('declined', 'funded', 'withdrawn')
               and (not v_card or s.issuer is not distinct from nullif(btrim(p_issuer), ''))) then
    raise exception 'This lender already has a package open on this deal. Find it in its row.' using errcode = 'CR042';
  end if;

  select coalesce(l.bans_double_funding, false)
         and (coalesce(case when jsonb_typeof(o.custom -> 'positions') = 'number' then (o.custom ->> 'positions')::numeric end, 0) > 0
              or exists (select 1 from public.submissions s
                         where s.client_id = o.client_id and s.opportunity_id = o.id and s.lender_id <> l.id
                           and s.status not in ('declined', 'funded', 'withdrawn')))
    into v_stacking
  from public.opportunities o
  join public.lenders l on l.client_id = o.client_id and l.id = p_lender_id
  where o.id = p_opportunity_id;
  if v_stacking and not coalesce(p_stacking_ack, false) then
    raise exception 'The package check did not pass. Open the deal to see what is missing.' using errcode = 'CR022';
  end if;

  insert into public.submissions (client_id, opportunity_id, lender_id, product, issuer, channel, authorization_ids, stacking_ack_by,
                                  stacking_ack_at)
  values (v_client_id, p_opportunity_id, p_lender_id, p_product, nullif(btrim(p_issuer), ''), p_channel,
          array(select e::bigint from jsonb_array_elements_text(v_check -> 'authorization_ids') e),
          case when v_stacking then (select auth.uid()) end, case when v_stacking then now() end)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.submission_package(bigint, bigint, text, text, text, boolean) from public, anon;
grant execute on function public.submission_package(bigint, bigint, text, text, text, boolean) to authenticated;
