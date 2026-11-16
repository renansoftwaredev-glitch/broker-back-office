-- Task F2-A fix round 1 (ruling EN894; funding F-2 spec §5.2 (e) to (g)): the fresh review's three Important items and its Minors. The
-- committed migrations stay as they are (G9: 20261116100000_funding_f2_a_fees.sql is applied on lane 2 too).
--  * I1: fee_update refuses a total paid above the fee plus the late fee once that is capped to the day paid ("That is more than is owed"),
--    which covers fee_payment_add too.
--  * I3: fee_update refuses to void a fee: Void this fee (fee_void) does it, by an owner or admin, with its reason.
--  * Minor 1: deal_mark_funded says fee_void, not created, when the deal's one fee line is void and no new line was made.
--  * Minor 2: funding_money_stats' fees outstanding is what Fees owed says is owed: the fee plus the late fee added less what was paid.
--  * Minor 3: fee_late_add never counts a day that has not come yet (the client's today at most).
--  * Minor 4: fee_payment_correct may move late_stops_on earlier (never later), and the late fee is capped to the new day.
--  * private.funding_fee_late_to (new): a line's late days and fee counted to a given day; private.funding_fee_late (same signature) counts to
--    late_stops_on once set through it, so a cap can count to a day other than the one on the row.
-- Every function is re-created from its newest body (20261116100000_funding_f2_a_fees.sql; funding_money_stats from
-- 20261010131439_funding_hq.sql) with its mode, search_path, revokes and grants restated.

-- ---------------------------------------------------------------- the late fee to a given day

-- A fee line's business days late and its late fee counted after due_on up to p_to (at most late_max_business_days), only when its consent
-- names the late terms and it has a due date; 0 and 0 otherwise.
create function private.funding_fee_late_to(p_fee_id bigint, p_to date, out days int, out total_cents bigint)
language plpgsql stable set search_path = ''
as $$
declare
  f public.deal_fees;
  v_scope jsonb;
begin
  days := 0;
  total_cents := 0;
  select x.* into f from public.deal_fees x where x.id = p_fee_id;
  select a.scope into v_scope from public.authorizations a where a.client_id = f.client_id and a.id = f.authorization_id;
  if f.due_on is null or p_to is null
     or jsonb_typeof(v_scope -> 'late_cents_per_business_day') is distinct from 'number'
     or jsonb_typeof(v_scope -> 'late_max_business_days') is distinct from 'number' then
    return;
  end if;
  days := least(private.business_days_between(f.due_on, p_to), (v_scope ->> 'late_max_business_days')::int);
  total_cents := private.funding_late_cents(days, v_scope);
end;
$$;

-- As in 20261116100000_funding_f2_a_fees.sql: counted up to late_stops_on once the fee itself is paid, else up to p_on.
create or replace function private.funding_fee_late(p_fee_id bigint, p_on date, out days int, out total_cents bigint)
language sql stable set search_path = ''
as $$
  select l.days, l.total_cents
  from private.funding_fee_late_to(p_fee_id, coalesce((select f.late_stops_on from public.deal_fees f where f.id = p_fee_id), p_on)) l
$$;

revoke execute on function private.funding_fee_late_to(bigint, date), private.funding_fee_late(bigint, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- fee_update

-- As in 20261116100000_funding_f2_a_fees.sql, except: a fee is never voided here (I3: Void this fee, fee_void, with its reason, by an owner
-- or admin; a line already void may keep its other fields), and a total paid above the fee plus the late fee, once that is capped to the
-- day paid, is refused (I1).
create or replace function public.fee_update(p_fee_id bigint, p_rate_bp int, p_status text, p_invoice_ref text, p_invoiced_on date, p_paid_on date,
  p_paid_cents bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  f public.deal_fees;
  v_stops date;
  v_late bigint;
  v_status text;
begin
  select x.client_id into v_client_id from public.deal_fees x where x.id = p_fee_id;
  perform private.require_money(v_client_id);
  select x.* into f from public.deal_fees x where x.id = p_fee_id for update;
  if p_rate_bp is not null and p_rate_bp is distinct from f.rate_bp then
    raise exception 'This is not the fee the client agreed to. Their fee consent names the fee; ask for a new one to change it.' using errcode = 'CR039';
  end if;
  if p_status is null or p_status not in ('to_invoice', 'invoiced', 'paid', 'void') then
    raise exception 'Choose a status.' using errcode = '22023';
  end if;
  if p_status = 'void' and f.status <> 'void' then
    raise exception 'Void a fee with Void this fee, by an owner or admin.' using errcode = '22023';
  end if;
  if p_paid_cents is not null and (p_paid_on is null or p_paid_cents not between 0 and 100000000000) then
    raise exception 'Enter the day the fee was paid with the amount paid.' using errcode = '22023';
  end if;
  if coalesce(p_paid_cents, 0) < coalesce(f.paid_cents, 0) then
    raise exception 'What was paid is changed with Correct the payment, by an owner or admin.' using errcode = '22023';
  end if;

  v_stops := f.late_stops_on;
  v_late := f.late_fee_cents;
  if v_stops is null and p_paid_on is not null and p_status in ('invoiced', 'paid')
     and coalesce(p_paid_cents >= f.amount_cents, p_status = 'paid') then
    v_stops := p_paid_on;
    v_late := least(v_late, (private.funding_fee_late_to(f.id, p_paid_on)).total_cents);
  end if;
  if p_paid_cents > f.amount_cents + v_late and p_paid_cents is distinct from f.paid_cents then
    raise exception 'That is more than is owed. Enter at most what is owed now.' using errcode = '22023';
  end if;
  v_status := case when p_status = 'paid' and p_paid_cents < f.amount_cents + v_late then 'invoiced' else p_status end;

  update public.deal_fees x
  set status = v_status, invoice_ref = nullif(btrim(p_invoice_ref), ''), invoiced_on = p_invoiced_on, paid_on = p_paid_on, paid_cents = p_paid_cents,
      late_stops_on = v_stops, late_fee_cents = v_late
  where x.id = p_fee_id;
end;
$$;
revoke execute on function public.fee_update(bigint, int, text, text, date, date, bigint) from public, anon;
grant execute on function public.fee_update(bigint, int, text, text, date, date, bigint) to authenticated;

-- ---------------------------------------------------------------- Add the late fee

-- As in 20261116100000_funding_f2_a_fees.sql, except (minor 3): a day that has not come yet counts only up to the client's today.
create or replace function public.fee_late_add(p_fee_id bigint, p_on date default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  f public.deal_fees;
  v_today date;
  v_total bigint;
begin
  select x.* into f from public.deal_fees x where x.id = p_fee_id;
  perform private.require_money(f.client_id);
  select x.* into f from public.deal_fees x where x.id = p_fee_id for update;
  if f.status in ('paid', 'void') then
    raise exception 'This fee is paid or void, so no late fee can be added.' using errcode = '22023';
  end if;
  v_today := private.client_today(f.client_id);
  v_total := (private.funding_fee_late(f.id, least(coalesce(p_on, v_today), v_today))).total_cents;
  if v_total <= f.late_fee_cents then
    raise exception 'No new late fee is due.' using errcode = '22023';
  end if;
  update public.deal_fees x set late_fee_cents = v_total where x.id = f.id;
  perform private.fee_activity(f, 'A late fee was added to our fee.');
  return v_total;
end;
$$;
revoke execute on function public.fee_late_add(bigint, date) from public, anon;
grant execute on function public.fee_late_add(bigint, date) to authenticated;

-- ---------------------------------------------------------------- Correct the payment

-- As in 20261116100000_funding_f2_a_fees.sql, except (minor 4): a total reaching the fee keeps late_stops_on, or moves it earlier to the
-- corrected day (never later); a new or earlier stop caps the late fee to it.
create or replace function public.fee_payment_correct(p_fee_id bigint, p_cents bigint, p_on date, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  f public.deal_fees;
  v_reason text := nullif(btrim(p_reason), '');
  v_stops date;
  v_late bigint;
begin
  select x.* into f from public.deal_fees x where x.id = p_fee_id;
  perform private.require_money(f.client_id);
  if not private.is_client_admin(f.client_id) then
    raise exception 'Ask an owner or admin to correct a payment.' using errcode = 'CR007';
  end if;
  select x.* into f from public.deal_fees x where x.id = p_fee_id for update;
  if v_reason is null or char_length(v_reason) > 500 then
    raise exception 'Say why the payment is corrected, in 500 characters or fewer.' using errcode = '22023';
  end if;
  if p_cents is null or p_cents not between 0 and 100000000000 or p_on is null then
    raise exception 'Enter the total paid so far and the day it was paid.' using errcode = '22023';
  end if;
  if not (f.status = 'paid' or (f.status = 'invoiced' and coalesce(f.paid_cents, 0) > 0)) then
    raise exception 'Only a paid or part-paid fee can be corrected.' using errcode = '22023';
  end if;
  v_stops := case when p_cents < f.amount_cents then null else least(coalesce(f.late_stops_on, p_on), p_on) end;
  v_late := f.late_fee_cents;
  if v_stops is distinct from f.late_stops_on and v_stops is not null then
    v_late := least(v_late, (private.funding_fee_late_to(f.id, v_stops)).total_cents);
  end if;
  if p_cents > f.amount_cents + v_late then
    raise exception 'That is more than the fee and its late fee. Enter the total paid so far.' using errcode = '22023';
  end if;
  perform set_config('trifecta.fee_payment_correct', f.id::text, true);
  update public.deal_fees x
  set status = case when p_cents >= f.amount_cents + v_late then 'paid' else 'invoiced' end, paid_cents = p_cents, paid_on = p_on,
      late_stops_on = v_stops, late_fee_cents = v_late
  where x.id = f.id;
  perform set_config('trifecta.fee_payment_correct', '', true);
  perform private.fee_activity(f, 'A fee payment was corrected: ' || v_reason);
end;
$$;
revoke execute on function public.fee_payment_correct(bigint, bigint, date, text) from public, anon;
grant execute on function public.fee_payment_correct(bigint, bigint, date, text) to authenticated;

-- ---------------------------------------------------------------- Mark funded

-- As in 20261116100000_funding_f2_a_fees.sql, except (minor 1): when the deal's one fee line is void and no new line is made, it says
-- fee_void ("No new fee line: this deal's fee line is void."), not created.
create or replace function public.deal_mark_funded(p_opportunity_id bigint, p_lender_id bigint, p_funded_on date, p_funded_cents bigint,
  p_net_disbursed_cents bigint, p_fee_bp int default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_hub boolean;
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
  v_bars_fee boolean;
  v_position int;
  v_reason text;
  v_fee_id bigint;
  v_fee jsonb;
  v_rule public.lender_commission_rules;
  v_agreement public.lender_agreements;
  v_funded_stage_id bigint;
  v_expected bigint;
  v_due date;
  v_late date;
  v_clawback_ends date;
  v_renewal date;
  v_fee_made boolean := false;
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id); -- null (no such deal) is refused like a client out of reach
  -- PL16: the lender and its commission are the lender hub's (plans spec §9.4): a lender given without it is refused with PL001
  if p_lender_id is not null then
    perform private.require_module(v_client_id, 'lender_hub');
  end if;
  v_hub := private.client_has_module(v_client_id, 'lender_hub');
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  if not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id and c.pack_key = 'funding'
                 where p.id = v_deal.pipeline_id and p.key in ('business_funding', 'personal_funding')) then
    raise exception 'Mark funded is for deals in a funding pipeline.' using errcode = '22023';
  end if;
  -- FR59: only a holder of the money power chooses the fee rate (no oracle: 42501 "client not found"), within deal_fees' range
  if p_fee_bp is not null then
    perform private.require_money(v_client_id);
    if p_fee_bp not between 0 and 5000 then
      raise exception 'Enter a client fee from 0 to 50 percent.' using errcode = '22023';
    end if;
  end if;

  -- already marked: only the same lender and figures. With the hub the commission row marks it; without it, the deal won or its fee line
  -- (F2-A: a void fee line is no fee)
  if v_hub then
    select m.lender_id, m.fee_reason into v_marked_lender, v_marked_reason
    from public.commissions m where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id;
    v_marked := found;
  else
    v_marked := v_deal.status = 'won'
                or exists (select 1 from public.deal_fees f where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id and f.status <> 'void');
  end if;
  if (v_deal.status = 'won' or v_marked)
     and (not v_marked or v_marked_lender is distinct from p_lender_id
          or v_deal.custom ->> 'funded_on' is distinct from to_char(p_funded_on, 'YYYY-MM-DD')
          or v_deal.custom -> 'funded_amount' is distinct from to_jsonb(p_funded_cents)
          or v_deal.custom -> 'net_disbursed' is distinct from to_jsonb(p_net_disbursed_cents)) then
    raise exception 'This deal is already marked funded with other figures.' using errcode = '22023';
  end if;

  -- the facts of the fee rule: the submissions and the lender's agreements with the hub; the deal's own fields always
  if v_hub then
    v_submitted := exists (select 1 from public.submissions s where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id);
    select s.id, s.status, s.product into v_submission_id, v_submission_status, v_product
    from public.submissions s
    where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id and s.lender_id = p_lender_id and s.status in ('accepted', 'funded')
    order by s.status = 'accepted' desc, s.id desc
    limit 1
    for update;
    v_bars_fee := (select coalesce(bool_and(a.extra_client_fee_allowed is false), false) from public.lender_agreements a
                   where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active');
  end if;
  v_product := coalesce(v_product, v_deal.custom ->> 'product');
  v_reason := case
    when v_hub and not v_submitted then 'never_submitted'
    when v_product = 'SBA' or coalesce(v_deal.custom -> 'sba_deal' = 'true'::jsonb, false) then 'sba'
    when v_product in ('Business credit card', '0% card') or coalesce(v_deal.custom -> 'card_product' = 'true'::jsonb, false) then 'card_product'
    when v_bars_fee then 'lender_bars_fee'
  end;
  -- C397, C398: the fee is the one the client agreed to, named in the newest fee consent in force for the deal's contact; none is figured
  if v_reason is null then
    v_fee_id := private.authorization_in_force(v_client_id, v_deal.contact_id, 'fee_terms', '{}'::jsonb);
    select a.scope into v_fee from public.authorizations a where a.client_id = v_client_id and a.id = v_fee_id;
    if not coalesce(v_fee ? 'fee_cents' or v_fee ? 'fee_bp', false) then
      v_reason := 'no_fee_agreed';
      v_fee := null;
    end if;
  end if;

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
    if not v_hub then
      return jsonb_build_object('fee', 'exists', 'commission', 'off');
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
  if p_fee_bp is not null and p_fee_bp is distinct from (v_fee ->> 'fee_bp')::int then
    raise exception 'This is not the fee the client agreed to. Their fee consent names the fee; ask for a new one to change it.' using errcode = 'CR039';
  end if;
  if v_hub then
    select l.name into v_lender_name from public.lenders l where l.client_id = v_client_id and l.id = p_lender_id;
    if not found then
      raise exception 'lender not found' using errcode = '22023';
    end if;
    if v_submitted and v_submission_id is null then
      raise exception 'Record the lender''s acceptance first: the client chose the offer, and the submission is marked accepted.' using errcode = '22023';
    end if;
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.client_id = v_client_id and d.opportunity_id = p_opportunity_id and d.class = 'funding_confirmation' and d.status = 'stored') then
    raise exception 'Save the lender''s funding confirmation in the vault first.' using errcode = 'CR025';
  end if;
  if v_funded_stage_id is null then
    raise exception 'This pipeline has no Funded stage.' using errcode = '22023';
  end if;

  if v_hub then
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
  end if;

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

  -- the fee line: the agreed amount, or the agreed rate of the base it names; F2-A: due the consent's due_business_days after funding
  if v_reason is null then
    insert into public.deal_fees (client_id, opportunity_id, base_cents, rate_bp, basis, fixed_cents, authorization_id, due_on)
    values (v_client_id, p_opportunity_id, case when v_fee ->> 'fee_basis' = 'funded_amount' then p_funded_cents else p_net_disbursed_cents end,
            (v_fee ->> 'fee_bp')::int, coalesce(v_fee ->> 'fee_basis', 'net_disbursed'), (v_fee ->> 'fee_cents')::bigint, v_fee_id,
            case when jsonb_typeof(v_fee -> 'due_business_days') = 'number'
                 then private.add_business_days(p_funded_on, (v_fee ->> 'due_business_days')::int) end)
    on conflict (client_id, opportunity_id) do nothing;
    v_fee_made := found; -- fix round 1 (EN894, minor 1): no row when the deal's one fee line is already there (void: the no-hub check skips it)
  end if;

  -- the commission, with the no-fee reason (null: the fee line above) and its late-payout and clawback tasks
  if v_hub then
    insert into public.commissions (client_id, opportunity_id, lender_id, fee_reason, rule_id, rate_bp, basis, expected_cents, due_on, late_on,
      late_task_id, clawback_ends_on, clawback_task_id)
    values (v_client_id, p_opportunity_id, p_lender_id, v_reason, v_rule.id, v_rule.rate_bp, v_rule.basis, v_expected, v_due, v_late,
            case when v_late is not null
                 then private.deal_task(v_client_id, p_opportunity_id, format('Check the commission from %s arrived', v_lender_name), v_late) end,
            v_clawback_ends,
            case when v_clawback_ends is not null
                 then private.deal_task(v_client_id, p_opportunity_id, format('Clawback window ends for %s', v_deal.name), v_clawback_ends) end)
    on conflict (client_id, opportunity_id) do nothing;
  end if;

  -- the renewal check
  if v_renewal is not null then
    perform private.deal_task(v_client_id, p_opportunity_id, format('Check renewal for %s', v_deal.name), v_renewal);
  else
    perform private.deal_task(v_client_id, p_opportunity_id, format('Set the renewal check date for %s', v_deal.name), (now() at time zone v_tz)::date);
  end if;

  return jsonb_build_object('fee', case when v_reason is not null then v_reason
                                       when v_fee_made then 'created'
                                       when exists (select 1 from public.deal_fees f
                                                    where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id and f.status = 'void') then 'fee_void'
                                       else 'exists' end,
                            'commission', case when not v_hub then 'off' when v_expected is null then 'not_stated' else 'created' end);
end;
$$;
revoke execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) from public, anon;
grant execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) to authenticated;

-- ---------------------------------------------------------------- the money tiles

-- As in 20261010131439_funding_hq.sql, except (F2-A fix round 1, minor 2): fees outstanding is the fee plus the late fee added, less what
-- was paid, as Fees owed (funding_fees_owed) says it.
create or replace function public.funding_money_stats(p_client_id bigint, p_from date, p_to date)
returns table (
  fees_invoiced_cents bigint,
  fees_collected_cents bigint,
  fees_outstanding_cents bigint,
  commissions_expected_cents bigint,
  commissions_received_cents bigint,
  commissions_late int,
  clawbacks int
)
language sql
stable
security invoker
set search_path = ''
as $$
  with c as (
    select cl.id, (now() at time zone cl.timezone)::date as today
    from public.clients cl
    where cl.id = p_client_id
  ),
  fee_sums as (
    select coalesce(sum(f.amount_cents) filter (where f.status in ('invoiced', 'paid') and f.invoiced_on between p_from and p_to), 0)::bigint as invoiced,
           coalesce(sum(case when f.status = 'paid' then coalesce(f.paid_cents, f.amount_cents) else f.paid_cents end)
                      filter (where f.status in ('invoiced', 'paid') and f.paid_on between p_from and p_to), 0)::bigint as collected,
           -- F2-A fix round 1 (EN894, minor 2): what Fees owed says is owed, the fee plus the late fee added less what was paid
           coalesce(sum(greatest(f.amount_cents + f.late_fee_cents - coalesce(f.paid_cents, 0), 0))
                      filter (where f.status in ('to_invoice', 'invoiced')), 0)::bigint as outstanding
    from c
    join public.deal_fees f on f.client_id = c.id
  ),
  commission_sums as (
    select coalesce(sum(m.expected_cents) filter (where m.due_on between p_from and p_to), 0)::bigint as expected,
           coalesce(sum(m.received_cents) filter (where m.received_on between p_from and p_to), 0)::bigint as received,
           count(*) filter (where m.received_on is null and m.expected_cents is not null and m.due_on is not null and m.late_on < c.today)::int as late
    from c
    join public.commissions m on m.client_id = c.id
  ),
  clawback_count as (
    select count(*)::int as n
    from c
    join public.commission_events e on e.client_id = c.id
    where e.kind = 'clawback' and e.on_date between p_from and p_to
  )
  select fs.invoiced, fs.collected, fs.outstanding, cs.expected, cs.received, cs.late, cc.n
  from c, fee_sums fs, commission_sums cs, clawback_count cc
$$;

revoke execute on function public.funding_money_stats(bigint, date, date) from public, anon;
grant execute on function public.funding_money_stats(bigint, date, date) to authenticated;
