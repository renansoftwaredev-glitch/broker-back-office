-- Task F2-A, the re-review's last two fixes (ruling EN895). The committed migrations stay as they are.
--  * No paid day after the client's today: fee_payment_add and fee_payment_correct refuse one ("That day has not come yet."), so a day
--    typed as tomorrow cannot loop Mark paid's warning, and a direct API call cannot count late days ahead (the actions allow no day after
--    today either).
--  * The overpayment refusal names what is owed as of the day paid, the late fee capped to it ("That is more than is owed: as of the day
--    paid, $6,025 is owed."): fee_update says it, and fee_payment_add leaves the check to fee_update, which counts the cap.
-- Re-created from their newest bodies (fee_update and fee_payment_correct: 20261116150000_funding_f2_a_fix_1.sql; fee_payment_add:
-- 20261116100000_funding_f2_a_fees.sql) with every guard, mode, search_path, revoke and grant.

-- As in 20261116150000_funding_f2_a_fix_1.sql, except: the overpayment refusal names what is owed as of the day paid.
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
  v_owed bigint;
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
    -- EN895: what is owed as of the day paid (the late fee capped to it), in dollars as the screens write them ($6,025, $6,025.50)
    v_owed := greatest(f.amount_cents + v_late - coalesce(f.paid_cents, 0), 0);
    raise exception 'That is more than is owed: as of the day paid, % is owed.',
      '$' || case when v_owed % 100 = 0 then to_char(v_owed / 100, 'FM999,999,999,990') else to_char(v_owed / 100.0, 'FM999,999,999,990.00') end
      using errcode = '22023';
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

-- As in 20261116100000_funding_f2_a_fees.sql, except: a paid day after the client's today is refused, and a payment above what is owed is
-- left to fee_update, which refuses it with the figure as of the day paid (the late fee capped to it).
create or replace function public.fee_payment_add(p_fee_id bigint, p_cents bigint, p_on date, p_without_late boolean default false) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  f public.deal_fees;
  v_unadded bigint;
begin
  select x.* into f from public.deal_fees x where x.id = p_fee_id;
  perform private.require_money(f.client_id);
  select x.* into f from public.deal_fees x where x.id = p_fee_id for update;
  if p_cents is null or p_cents not between 1 and 100000000000 or p_on is null then
    raise exception 'Enter the amount paid now and the day the client paid.' using errcode = '22023';
  end if;
  if p_on > private.client_today(f.client_id) then
    raise exception 'That day has not come yet.' using errcode = '22023';
  end if;
  if f.status in ('paid', 'void') then
    raise exception 'This fee is paid or void, so no payment can be added.' using errcode = '22023';
  end if;
  if f.status = 'to_invoice' then
    raise exception 'Record the bill you sent first.' using errcode = '22023';
  end if;
  v_unadded := (private.funding_fee_late(f.id, p_on)).total_cents - f.late_fee_cents;
  if v_unadded > 0 and not coalesce(p_without_late, false) then
    return jsonb_build_object('saved', false, 'late_cents', v_unadded);
  end if;
  perform public.fee_update(f.id, null, 'paid', f.invoice_ref, f.invoiced_on, p_on, coalesce(f.paid_cents, 0) + p_cents);
  select x.* into f from public.deal_fees x where x.id = p_fee_id;
  return jsonb_build_object('saved', true, 'status', f.status, 'owed_cents', greatest(f.amount_cents + f.late_fee_cents - f.paid_cents, 0));
end;
$$;
revoke execute on function public.fee_payment_add(bigint, bigint, date, boolean) from public, anon;
grant execute on function public.fee_payment_add(bigint, bigint, date, boolean) to authenticated;

-- As in 20261116150000_funding_f2_a_fix_1.sql, except: a paid day after the client's today is refused.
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
  if p_on > private.client_today(f.client_id) then
    raise exception 'That day has not come yet.' using errcode = '22023';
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
