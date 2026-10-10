-- Funding & Credit pack Task 26, fix round 2 (re-review 1: R1, R2; controller ruling: once a deal is marked funded, the facts the money
-- rests on are frozen). Earlier migrations stay as committed; deal_mark_funded is a create or replace that keeps its security mode and
-- search_path, with its revoke and grant restated.
--  * R2: once a deal has a commission or a fee line, its funding pack fields funded_on, funded_amount, net_disbursed, sba_deal, card_product
--    and product (packs/overlays/funding.json) cannot change: 42501 for every writer. Every other field stays editable; deletes (a client's,
--    an agency's) are not updates and pass.
--  * R1: the no-fee reason is stored on the commission when the deal is marked (commissions.fee_reason, null when a fee line was made), and
--    a later call returns it. Every marked deal has its commission row (deal_mark_funded always makes one). No row predates this column
--    outside local test data: Task 26 is not deployed, so nothing is backfilled.

-- ---------------------------------------------------------------- R1: the reason, stored

alter table public.commissions add column fee_reason text check (fee_reason in ('never_submitted', 'sba', 'card_product', 'lender_bars_fee'));

-- ---------------------------------------------------------------- R2: the funded facts, frozen

-- Before an update of opportunities.custom: a changed funded_on, funded_amount, net_disbursed, sba_deal, card_product or product on a deal
-- with a commission or a fee line is refused. Security definer, owned by postgres, closed to every API role (FC1): staff without the money
-- grant cannot read those rows, and the lock must hold for them too.
create function private.lock_funded_figures() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  foreach v_key in array array['funded_on', 'funded_amount', 'net_disbursed', 'sba_deal', 'card_product', 'product'] loop
    if new.custom -> v_key is distinct from old.custom -> v_key
       and (exists (select 1 from public.commissions m where m.client_id = old.client_id and m.opportunity_id = old.id)
            or exists (select 1 from public.deal_fees f where f.client_id = old.client_id and f.opportunity_id = old.id)) then
      raise exception 'The funding figures are locked after Mark funded. Ask an owner to void the fee and record a correction.' using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$$;

revoke execute on function private.lock_funded_figures() from public, anon, authenticated, service_role;

create trigger lock_funded_figures before update of custom on public.opportunities
  for each row execute function private.lock_funded_figures();

-- ---------------------------------------------------------------- R1: Mark funded stores and returns the reason

-- As 20261010103427_funding_money_fixes.sql, except the no-fee reason: stored on the commission at marking (fee_reason), and a call on a
-- deal already marked returns that stored reason, not one recomputed from today's facts.
create or replace function public.deal_mark_funded(p_opportunity_id bigint, p_lender_id bigint, p_funded_on date, p_funded_cents bigint,
  p_net_disbursed_cents bigint) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_deal public.opportunities;
  v_tz text;
  v_lender_name text;
  v_marked_lender bigint;
  v_marked_reason text;
  v_marked boolean;
  v_submitted boolean;
  v_submission_id bigint;
  v_submission_status text;
  v_product text;
  v_position int;
  v_reason text;
  v_rule public.lender_commission_rules;
  v_agreement public.lender_agreements;
  v_funded_stage_id bigint;
  v_expected bigint;
  v_due date;
  v_late date;
  v_clawback_ends date;
  v_renewal date;
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id); -- null (no such deal) is refused like a client out of reach
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  if not exists (select 1 from public.pipelines p where p.id = v_deal.pipeline_id and p.key in ('business_funding', 'personal_funding')) then
    raise exception 'Mark funded is for deals in a funding pipeline.' using errcode = '22023';
  end if;

  -- already marked: only the same lender and figures
  select m.lender_id, m.fee_reason into v_marked_lender, v_marked_reason
  from public.commissions m where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id;
  v_marked := found;
  if (v_deal.status = 'won' or v_marked)
     and (not v_marked or v_marked_lender is distinct from p_lender_id
          or v_deal.custom ->> 'funded_on' is distinct from to_char(p_funded_on, 'YYYY-MM-DD')
          or v_deal.custom -> 'funded_amount' is distinct from to_jsonb(p_funded_cents)
          or v_deal.custom -> 'net_disbursed' is distinct from to_jsonb(p_net_disbursed_cents)) then
    raise exception 'This deal is already marked funded with other figures.' using errcode = '22023';
  end if;

  -- the facts of the fee rule
  v_submitted := exists (select 1 from public.submissions s where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id);
  select s.id, s.status, s.product into v_submission_id, v_submission_status, v_product
  from public.submissions s
  where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id and s.lender_id = p_lender_id and s.status in ('accepted', 'funded')
  order by s.status = 'accepted' desc, s.id desc
  limit 1
  for update;
  v_product := coalesce(v_product, v_deal.custom ->> 'product');
  v_reason := case
    when not v_submitted then 'never_submitted'
    when v_product = 'SBA' or coalesce(v_deal.custom -> 'sba_deal' = 'true'::jsonb, false) then 'sba'
    when v_product in ('Business credit card', '0% card') or coalesce(v_deal.custom -> 'card_product' = 'true'::jsonb, false) then 'card_product'
    when (select coalesce(bool_and(a.extra_client_fee_allowed is false), false) from public.lender_agreements a
          where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active') then 'lender_bars_fee'
  end;

  select s.id into v_funded_stage_id from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.key = 'funded';
  if v_marked then
    if v_deal.status <> 'won' then -- moved off Funded since: back to Funded, the money rows as they are
      if v_funded_stage_id is null then
        raise exception 'This pipeline has no Funded stage.' using errcode = '22023';
      end if;
      perform set_config('trifecta.marking_funded', 'on', true);
      update public.opportunities o set stage_id = v_funded_stage_id, status = 'won', closed_at = now() where o.id = p_opportunity_id;
      perform set_config('trifecta.marking_funded', 'off', true);
      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (v_client_id, v_deal.contact_id, p_opportunity_id, 'stage_change',
              jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_funded_stage_id), (select auth.uid()));
    end if;
    return jsonb_build_object(
      'fee', case when exists (select 1 from public.deal_fees f where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id)
                  then 'exists' else v_marked_reason end,
      'commission', case when exists (select 1 from public.commissions m
                                      where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id and m.expected_cents is not null)
                         then 'exists' else 'not_stated' end);
  end if;

  select c.timezone into v_tz from public.clients c where c.id = v_client_id;
  if p_funded_on is null or p_funded_on > (now() at time zone v_tz)::date
     or p_funded_cents is null or p_funded_cents not between 1 and 100000000000
     or p_net_disbursed_cents is null or p_net_disbursed_cents not between 1 and p_funded_cents then
    raise exception 'Enter the funded date (today or earlier), the funded amount and the net disbursed (at most the funded amount).' using errcode = '22023';
  end if;
  select l.name into v_lender_name from public.lenders l where l.client_id = v_client_id and l.id = p_lender_id;
  if not found then
    raise exception 'lender not found' using errcode = '22023';
  end if;
  if v_submitted and v_submission_id is null then
    raise exception 'Record the lender''s acceptance first: the client chose the offer, and the submission is marked accepted.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.client_id = v_client_id and d.opportunity_id = p_opportunity_id and d.class = 'funding_confirmation' and d.status = 'stored') then
    raise exception 'Save the lender''s funding confirmation in the vault first.' using errcode = 'CR025';
  end if;
  if v_funded_stage_id is null then
    raise exception 'This pipeline has no Funded stage.' using errcode = '22023';
  end if;

  -- the commission rule: the lender's active agreements' rules for this product (else for any product) and this funding position (else
  -- any position); the position is the deal's existing positions plus one, when they are on file
  v_position := case when jsonb_typeof(v_deal.custom -> 'positions') = 'number' then (v_deal.custom ->> 'positions')::numeric::int + 1 end;
  select r.* into v_rule
  from public.lender_commission_rules r
  join public.lender_agreements a on a.client_id = r.client_id and a.id = r.agreement_id
  where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active'
    and (r.product is null or r.product = v_product) and (r.position is null or r.position = v_position)
  order by r.product is null, r.position is null, r.id
  limit 1;
  -- its agreement, else the lender's newest active one, states the clawback window and the renewal check
  select a.* into v_agreement
  from public.lender_agreements a
  where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active'
  order by a.id = v_rule.agreement_id desc, a.id desc
  limit 1;
  v_expected := (case v_rule.basis when 'funded_amount' then p_funded_cents when 'net_disbursed' then p_net_disbursed_cents end * v_rule.rate_bp + 5000) / 10000;
  v_due := p_funded_on + v_rule.payout_days;
  v_late := private.add_business_days(v_due, 5); -- PAYOUT_LATE_BUSINESS_DAYS
  v_clawback_ends := p_funded_on + v_agreement.clawback_days;
  v_renewal := p_funded_on + v_agreement.renewal_check_days;

  -- the deal: funded, with its figures, at Funded
  perform set_config('trifecta.marking_funded', 'on', true);
  update public.opportunities o
  set stage_id = v_funded_stage_id, status = 'won', closed_at = now(),
      custom = coalesce(o.custom, '{}') || jsonb_build_object('funded_on', to_char(p_funded_on, 'YYYY-MM-DD'), 'funded_amount', p_funded_cents,
                                                              'net_disbursed', p_net_disbursed_cents)
               || case when v_renewal is null then '{}' else jsonb_build_object('renewal_check_on', to_char(v_renewal, 'YYYY-MM-DD')) end
  where o.id = p_opportunity_id;
  perform set_config('trifecta.marking_funded', 'off', true);
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (v_client_id, v_deal.contact_id, p_opportunity_id, 'stage_change',
          jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_funded_stage_id), (select auth.uid()));
  if v_submission_status = 'accepted' then
    perform public.submission_set_status(v_submission_id, 'funded', null);
  end if;

  -- the fee line
  if v_reason is null then
    insert into public.deal_fees (client_id, opportunity_id, base_cents)
    values (v_client_id, p_opportunity_id, p_net_disbursed_cents)
    on conflict (client_id, opportunity_id) do nothing;
  end if;

  -- the commission, with the no-fee reason (null: the fee line above) and its late-payout and clawback tasks
  insert into public.commissions (client_id, opportunity_id, lender_id, fee_reason, rule_id, rate_bp, basis, expected_cents, due_on, late_on,
    late_task_id, clawback_ends_on, clawback_task_id)
  values (v_client_id, p_opportunity_id, p_lender_id, v_reason, v_rule.id, v_rule.rate_bp, v_rule.basis, v_expected, v_due, v_late,
          case when v_late is not null
               then private.deal_task(v_client_id, p_opportunity_id, format('Check the commission from %s arrived', v_lender_name), v_late) end,
          v_clawback_ends,
          case when v_clawback_ends is not null
               then private.deal_task(v_client_id, p_opportunity_id, format('Clawback window ends for %s', v_deal.name), v_clawback_ends) end)
  on conflict (client_id, opportunity_id) do nothing;

  -- the renewal check
  if v_renewal is not null then
    perform private.deal_task(v_client_id, p_opportunity_id, format('Check renewal for %s', v_deal.name), v_renewal);
  else
    perform private.deal_task(v_client_id, p_opportunity_id, format('Set the renewal check date for %s', v_deal.name), (now() at time zone v_tz)::date);
  end if;

  return jsonb_build_object('fee', coalesce(v_reason, 'created'), 'commission', case when v_expected is null then 'not_stated' else 'created' end);
end;
$$;

revoke execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint) from public, anon;
grant execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint) to authenticated;
