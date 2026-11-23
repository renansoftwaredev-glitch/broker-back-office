-- Task F2-A (funding F-2 spec §5.2 (d) to (g), §5.5; ruling EN889): getting paid. The fee line's due date, the late fee, payments and
-- corrections, void lines counted as no fee, and Fees owed. The committed migrations stay as they are.
--  * deal_fees.due_on (Mark funded: the funded day plus the fee consent's due_business_days, on the business calendar), late_fee_cents (the
--    late fee staff added, 0 to MAX_VALUE_CENTS) and late_stops_on (the typed day of the first payment that brought the total paid to the
--    fee, set once). All three audited with the line. Old rows: no due date, no late fee, no backfill.
--  * private.business_days_between (the business days after p_from up to p_to), private.funding_late_cents (lateFeeCents' twin, pinned by
--    tests/fixtures/funding/late-fee.json) and private.funding_fee_late (a line's business days late and its late fee as of a day: only with
--    the consent's late terms and a due date, counted up to late_stops_on once set, at most late_max_business_days).
--  * public.fee_late_add (money grant: sets late_fee_cents to the late fee so far, as of the typed paid-on day or the client's today),
--    public.fee_payment_add ("Amount paid now", added in SQL under the line's row lock; it warns instead of saving while a late fee as of the
--    paid-on day is not added, unless staff chose Save without it), public.fee_payment_correct (owners and admins: the total paid and its
--    day again, with a reason; the one allowed step back from paid to Billed), public.fee_void (owners and admins, with a reason: Void this
--    fee, now that the generic fee form is hidden) and public.funding_fees_owed (money grant: every line not paid or void, oldest due first).
--    Activities say what happened with no amount, as every member reads the history (G8).
--  * Re-created from their newest bodies, every guard, mode, search_path and grant kept:
--    - public.fee_update (20261107020142_funding_fx0_fixes.sql): paid needs the total paid to reach the fee plus the late fee added (a
--      smaller total keeps the line Billed, saved with its day); the first payment that reaches the fee sets late_stops_on and caps
--      late_fee_cents at the late fee to that day; what was paid is never lowered here (Correct the payment does that);
--    - private.deal_fees_guard (20261015112610_invoice_money.sql): paid to invoiced only while fee_payment_correct marks its own write
--      (trifecta.fee_payment_correct, the line's id), as offer_publish marks its own;
--    - public.deal_mark_funded (20261107020142_funding_fx0_fixes.sql): due_on; a void line is no fee in the no-hub check;
--    - public.statement_figure_confirm (20261110064218_funding_f1_figures_proposed.sql) and private.lock_funded_figures
--      (20261010113558_funding_money_lock_code.sql): a void line does not lock the funding figures.

-- ---------------------------------------------------------------- the fee line's new fields

alter table public.deal_fees
  add column due_on date,
  add column late_fee_cents bigint not null default 0 check (late_fee_cents between 0 and 100000000000),
  add column late_stops_on date;
comment on column public.deal_fees.due_on is 'F2-A: the day the fee is due (the funded day plus the consent''s due_business_days); null: no late fee applies.';
comment on column public.deal_fees.late_fee_cents is 'F2-A: the late fee staff added (fee_late_add), part of what is owed.';
comment on column public.deal_fees.late_stops_on is 'F2-A: the typed day of the first payment that brought the total paid to the fee; late days count to it.';

-- as 20261107020142_funding_fx0_fixes.sql, plus the three columns
drop trigger audit_money on public.deal_fees;
create trigger audit_money after insert or update on public.deal_fees
  for each row execute function private.audit_money('rate_bp', 'base_cents', 'fixed_cents', 'basis', 'authorization_id', 'status', 'paid_cents', '~invoice_ref',
                                                    'due_on', 'late_fee_cents', 'late_stops_on');

-- ---------------------------------------------------------------- the late fee (G3, G4)

-- The business days d with p_from < d <= p_to (none when p_to is not after p_from): weekdays without the federal holidays, as
-- private.add_business_days counts them (20261010003754_business_calendar.sql).
create function private.business_days_between(p_from date, p_to date) returns int
language sql immutable strict parallel safe set search_path = ''
as $$
  select count(*)::int
  from generate_series((p_from + 1)::timestamp, p_to::timestamp, interval '1 day') g (d) -- timestamp, not timestamptz: no time zone in it
  where extract(isodow from g.d) < 6
    and g.d::date not in (select h.h from generate_series(extract(year from p_from + 1)::int, extract(year from p_to)::int) y (y),
                                           private.us_federal_holidays(y.y) h (h))
$$;

-- The late fee for p_days business days late under p_terms: at most late_max_business_days, times late_cents_per_business_day. The twin of
-- lateFeeCents (src/lib/funding/money.ts); tests/fixtures/funding/late-fee.json pins both.
create function private.funding_late_cents(p_days int, p_terms jsonb) returns bigint
language sql immutable parallel safe set search_path = ''
as $$
  select least(greatest(p_days, 0), (p_terms ->> 'late_max_business_days')::int)::bigint * (p_terms ->> 'late_cents_per_business_day')::bigint
$$;

-- A fee line's business days late and its late fee as of p_on: only when its consent names the late terms and it has a due date; counted
-- after due_on up to late_stops_on once the fee itself is paid, else up to p_on; at most late_max_business_days. 0 and 0 otherwise.
create function private.funding_fee_late(p_fee_id bigint, p_on date, out days int, out total_cents bigint)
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
  if f.due_on is null or coalesce(f.late_stops_on, p_on) is null
     or jsonb_typeof(v_scope -> 'late_cents_per_business_day') is distinct from 'number'
     or jsonb_typeof(v_scope -> 'late_max_business_days') is distinct from 'number' then
    return;
  end if;
  days := least(private.business_days_between(f.due_on, coalesce(f.late_stops_on, p_on)), (v_scope ->> 'late_max_business_days')::int);
  total_cents := private.funding_late_cents(days, v_scope);
end;
$$;

revoke execute on function private.business_days_between(date, date), private.funding_late_cents(int, jsonb), private.funding_fee_late(bigint, date)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the status guard

-- As in 20261015112610_invoice_money.sql, except: paid to invoiced is allowed while fee_payment_correct marks its own write of this line
-- (trifecta.fee_payment_correct = the line's id, a transaction-local setting no API role can set); every other step back is refused.
create or replace function private.deal_fees_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_correcting boolean := coalesce(current_setting('trifecta.fee_payment_correct', true), '') = old.id::text;
begin
  if old.status in ('paid', 'void') and (new.rate_bp is distinct from old.rate_bp or new.base_cents is distinct from old.base_cents) then
    raise exception 'A paid or void fee cannot change. Void it and record a new line if needed.' using errcode = '22023';
  end if;
  if (old.status = 'void' and new.status <> 'void')
     or (new.status is distinct from old.status
         and not (new.status = 'void' or (old.status, new.status) in (('to_invoice', 'invoiced'), ('invoiced', 'paid'))
                  or (v_correcting and (old.status, new.status) = ('paid', 'invoiced')))) then
    raise exception 'A fee cannot go from % to %.', replace(old.status, '_', ' '), replace(new.status, '_', ' ') using errcode = '22023';
  end if;
  if old.status = 'invoiced' and new.status in ('paid', 'void')
     and exists (select 1 from public.invoices i where i.client_id = old.client_id and i.id = old.invoice_id and i.status in ('draft', 'open', 'partially_paid')) then
    raise exception 'This fee has an invoice that is still open. Record the payment on the invoice, or void the invoice first.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.deal_fees_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- fee_update

-- As in 20261107020142_funding_fx0_fixes.sql, except (F2-A): status paid needs the total paid (paid_cents) to reach the fee plus the late fee
-- added; a smaller total keeps the line invoiced, saved with its day (a part payment). The first payment that brings the total to the fee
-- (or a paid with no amount, as before: the whole fee) sets late_stops_on to its day and caps late_fee_cents at the late fee to that day, so
-- a late fee added before a late-recorded payment never charges days after the client paid. What was paid is never lowered here.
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
    v_late := least(v_late, (private.funding_fee_late(f.id, p_paid_on)).total_cents);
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

-- ---------------------------------------------------------------- Add the late fee, Mark paid, Correct the payment, Void this fee

-- A note on the fee line's deal, with no amount: every member reads the history, and only money-grant holders see fee figures (G8).
create function private.fee_activity(f public.deal_fees, p_text text) returns void
language sql set search_path = ''
as $$
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  select f.client_id, o.contact_id, f.opportunity_id, 'system', jsonb_build_object('text', p_text), (select auth.uid())
  from public.opportunities o where o.client_id = f.client_id and o.id = f.opportunity_id
$$;
revoke execute on function private.fee_activity(public.deal_fees, text) from public, anon, authenticated, service_role;

-- Add the late fee (money grant): late_fee_cents becomes the late fee so far as of p_on, the typed "Paid on" day from Mark paid's warning,
-- else the client's today. Nothing new to add, or a paid or void line, is refused in words. Returns the late fee now on the line.
create function public.fee_late_add(p_fee_id bigint, p_on date default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  f public.deal_fees;
  v_total bigint;
begin
  select x.* into f from public.deal_fees x where x.id = p_fee_id;
  perform private.require_money(f.client_id);
  select x.* into f from public.deal_fees x where x.id = p_fee_id for update;
  if f.status in ('paid', 'void') then
    raise exception 'This fee is paid or void, so no late fee can be added.' using errcode = '22023';
  end if;
  v_total := (private.funding_fee_late(f.id, coalesce(p_on, private.client_today(f.client_id)))).total_cents;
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

-- Mark paid (money grant): "Amount paid now" (p_cents) on the day the client paid (p_on), added to the total paid here, under the line's row
-- lock, so two payments at once both count; then fee_update's rules (paid at owed 0, late_stops_on, the late fee's cap). While a late fee as
-- of p_on is not added yet, nothing is saved and {saved: false, late_cents} says how much (the form's "Add the late fee first" or "Save
-- without it", p_without_late). Saved: {saved: true, status, owed_cents}. A line not billed yet, paid or void, or more than is owed, is
-- refused in words.
create function public.fee_payment_add(p_fee_id bigint, p_cents bigint, p_on date, p_without_late boolean default false) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  f public.deal_fees;
  v_owed bigint;
  v_unadded bigint;
begin
  select x.* into f from public.deal_fees x where x.id = p_fee_id;
  perform private.require_money(f.client_id);
  select x.* into f from public.deal_fees x where x.id = p_fee_id for update;
  if p_cents is null or p_cents not between 1 and 100000000000 or p_on is null then
    raise exception 'Enter the amount paid now and the day the client paid.' using errcode = '22023';
  end if;
  if f.status in ('paid', 'void') then
    raise exception 'This fee is paid or void, so no payment can be added.' using errcode = '22023';
  end if;
  if f.status = 'to_invoice' then
    raise exception 'Record the bill you sent first.' using errcode = '22023';
  end if;
  v_owed := f.amount_cents + f.late_fee_cents - coalesce(f.paid_cents, 0);
  if p_cents > v_owed then
    raise exception 'That is more than is owed. Enter at most what is owed now.' using errcode = '22023';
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

-- Correct the payment (owners and admins with the money grant): the total paid so far and its day again, with a reason written to the
-- activity. A total that leaves something owed puts a paid line back to Billed (the one step back the status guard allows, under this
-- function's own mark); a total below the fee clears late_stops_on, and one reaching it sets it when unset (and caps the late fee to it).
create function public.fee_payment_correct(p_fee_id bigint, p_cents bigint, p_on date, p_reason text) returns void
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
  v_stops := case when p_cents < f.amount_cents then null else coalesce(f.late_stops_on, p_on) end;
  v_late := f.late_fee_cents;
  if v_stops is not null and f.late_stops_on is null then
    v_late := least(v_late, (private.funding_fee_late(f.id, v_stops)).total_cents);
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

-- Void this fee (owners and admins with the money grant), with a reason written to the activity: fee_update's status void, the line's
-- other fields kept.
create function public.fee_void(p_fee_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  f public.deal_fees;
  v_reason text := nullif(btrim(p_reason), '');
begin
  select x.* into f from public.deal_fees x where x.id = p_fee_id;
  perform private.require_money(f.client_id);
  if not private.is_client_admin(f.client_id) then
    raise exception 'Ask an owner or admin to void a fee.' using errcode = 'CR007';
  end if;
  select x.* into f from public.deal_fees x where x.id = p_fee_id for update;
  if v_reason is null or char_length(v_reason) > 500 then
    raise exception 'Say why the fee is void, in 500 characters or fewer.' using errcode = '22023';
  end if;
  if f.status = 'void' then
    raise exception 'This fee is already void.' using errcode = '22023';
  end if;
  update public.deal_fees x set status = 'void' where x.id = f.id;
  perform private.fee_activity(f, 'Our fee was voided: ' || v_reason);
end;
$$;
revoke execute on function public.fee_void(bigint, text) from public, anon;
grant execute on function public.fee_void(bigint, text) to authenticated;

-- ---------------------------------------------------------------- Fees owed

-- Every fee line of the client not paid or void (no row cap), oldest due first (no due date last): the business (the deal's company, else
-- its contact's name, else the deal's name), what is owed (the fee plus the late fee added, less what was paid) and the late fee so far as
-- of the client's today. Money-grant holders only.
create function public.funding_fees_owed(p_client_id bigint)
returns table (fee_id bigint, opportunity_id bigint, business text, status text, amount_cents bigint, late_fee_cents bigint, paid_cents bigint,
               owed_cents bigint, due_on date, invoiced_on date, late_days int, late_so_far_cents bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date;
begin
  perform private.require_client_access(p_client_id);
  if not (p_client_id in (select private.money_client_ids())) then
    raise exception 'Only owners, admins and staff with money access see the money.' using errcode = 'CR007';
  end if;
  v_today := private.client_today(p_client_id);
  return query
    select f.id, f.opportunity_id,
           coalesce(co.name, nullif(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), o.name),
           f.status, f.amount_cents, f.late_fee_cents, f.paid_cents, greatest(f.amount_cents + f.late_fee_cents - coalesce(f.paid_cents, 0), 0),
           f.due_on, f.invoiced_on, l.days, l.total_cents
    from public.deal_fees f
    join public.opportunities o on o.client_id = f.client_id and o.id = f.opportunity_id
    left join public.companies co on co.client_id = o.client_id and co.id = o.company_id
    left join public.contacts ct on ct.client_id = o.client_id and ct.id = o.contact_id
    cross join lateral private.funding_fee_late(f.id, v_today) l
    where f.client_id = p_client_id and f.status in ('to_invoice', 'invoiced')
    order by f.due_on nulls last, f.id;
end;
$$;
revoke execute on function public.funding_fees_owed(bigint) from public, anon;
grant execute on function public.funding_fees_owed(bigint) to authenticated;

-- ---------------------------------------------------------------- Mark funded

-- As in 20261107020142_funding_fx0_fixes.sql, except (F2-A): the fee line gets its due date, the funded day plus the consent's
-- due_business_days on the business calendar when its scope names them (else none); without the lender hub a void fee line does not mark
-- the deal funded already.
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

  return jsonb_build_object('fee', coalesce(v_reason, 'created'),
                            'commission', case when not v_hub then 'off' when v_expected is null then 'not_stated' else 'created' end);
end;
$$;
revoke execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) from public, anon;
grant execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) to authenticated;

-- ---------------------------------------------------------------- void lines do not lock the funding figures

-- As in 20261110064218_funding_f1_figures_proposed.sql, except (F2-A): a void fee line does not lock the figures.
create or replace function public.statement_figure_confirm(p_opportunity_id bigint, p_key text, p_value bigint, p_proposed bigint, p_corrected boolean,
                                                p_note text, p_seen_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_note text := nullif(btrim(p_note), '');
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id);
  if v_deal.client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant confirm the statement numbers.' using errcode = 'CR007';
  end if;
  perform private.require_module(v_deal.client_id, 'lender_hub');
  if p_key is null or p_key not in ('avg_monthly_deposits', 'lowest_monthly_deposits', 'avg_daily_balance', 'nsfs_90d', 'negative_days_90d', 'positions') then
    raise exception 'not one of the six statement numbers' using errcode = '22023';
  end if;
  if p_value is null or p_corrected is null or p_seen_at is null
     or (p_key in ('avg_monthly_deposits', 'lowest_monthly_deposits', 'avg_daily_balance') and abs(p_value) > 100000000000)
     or (p_key in ('nsfs_90d', 'negative_days_90d', 'positions') and p_value not between 0 and 10000) then
    raise exception 'That number is out of range.' using errcode = '22023';
  end if;
  if v_note is not null and (char_length(v_note) > 500 or private.sensitive_kind(v_note) is not null) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;

  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  if exists (select 1 from public.commissions m where m.client_id = v_deal.client_id and m.opportunity_id = v_deal.id)
     or exists (select 1 from public.deal_fees f where f.client_id = v_deal.client_id and f.opportunity_id = v_deal.id and f.status <> 'void') then
    raise exception 'The funding figures are locked once the deal is marked funded.' using errcode = 'CR033';
  end if;
  if exists (select 1 from public.statement_reads r
             where r.client_id = v_deal.client_id and r.opportunity_id = v_deal.id and (r.read_at > p_seen_at or r.discarded_at > p_seen_at)) then
    raise exception 'This number changed since the page loaded. Check it again.' using errcode = 'FN008';
  end if;

  insert into public.statement_figures as f (client_id, opportunity_id, key, value, corrected, note, read_ids, confirmed_by, confirmed_at, proposed)
  values (v_deal.client_id, v_deal.id, p_key, p_value, p_corrected, v_note,
          array(select r.id from public.statement_reads r where r.client_id = v_deal.client_id and r.opportunity_id = v_deal.id and r.status = 'read' order by r.id),
          (select auth.uid()), clock_timestamp(), p_proposed) -- C471: the proposal this confirmation was made against
  on conflict (client_id, opportunity_id, key) do update
    set value = excluded.value, corrected = excluded.corrected, note = excluded.note, read_ids = excluded.read_ids,
        confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at, proposed = excluded.proposed;
  update public.opportunities o set custom = o.custom || jsonb_build_object(p_key, p_value) where o.id = v_deal.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_deal.client_id), v_deal.client_id, 'statement.figure_confirmed',
                        'opportunity', v_deal.id::text, jsonb_build_object(p_key, v_deal.custom -> p_key),
                        jsonb_build_object(p_key, p_value, 'proposed', p_proposed, 'corrected', p_corrected, 'note', v_note), (select auth.uid()));
end;
$$;
revoke execute on function public.statement_figure_confirm(bigint, text, bigint, bigint, boolean, text, timestamptz) from public, anon, service_role;
grant execute on function public.statement_figure_confirm(bigint, text, bigint, bigint, boolean, text, timestamptz) to authenticated;

-- As in 20261010113558_funding_money_lock_code.sql, except (F2-A): a void fee line does not lock the figures.
create or replace function private.lock_funded_figures() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  foreach v_key in array array['funded_on', 'funded_amount', 'net_disbursed', 'sba_deal', 'card_product', 'product'] loop
    if new.custom -> v_key is distinct from old.custom -> v_key
       and (exists (select 1 from public.commissions m where m.client_id = old.client_id and m.opportunity_id = old.id)
            or exists (select 1 from public.deal_fees f where f.client_id = old.client_id and f.opportunity_id = old.id and f.status <> 'void')) then
      raise exception 'The funding figures are locked once the deal is marked funded, so the fee and commission stay true. They cannot be edited.'
        using errcode = 'CR033';
    end if;
  end loop;
  return new;
end;
$$;
revoke execute on function private.lock_funded_figures() from public, anon, authenticated, service_role;
