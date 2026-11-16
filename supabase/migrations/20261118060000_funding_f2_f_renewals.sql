-- Task F2-F (funding F-2 spec revision 3, r3.1, §10 with review I6 and I7; ruling EN921; carry C569; F2-3's hint switch): renewals at a fixed
-- 50% paid down (D7, no setting per lender). The committed migrations stay as they are; each re-created function starts from its newest
-- body, every guard, its security mode, search_path '' and grants kept. No new column: renewal_of_deal ships in pack v19, renewal_check_on
-- exists, and our funding's row (funded_here, F2-D) holds the offer's payback, payment and how often, and the balance.
--  * private.paid_down_bp (the twin of paidDownBp, src/lib/funding/renewals.ts; tests/fixtures/funding/paid-down.json pins both): G3's half
--    up of paid × 10000 over the payback.
--  * private.funding_payment_on and private.funding_payments_made: the n-th payment's day, and the payments made by a day, on a schedule from
--    the funded day: business days (daily, G4), whole weeks, whole two-week spans, or months (month k once the funded day plus k months is
--    reached; Postgres month addition, Jan 31 + 1 month = Feb 28).
--  * private.funding_renewal_dates: n = ceil(5000 × payback / (10000 × payment)) payments, the day of the n-th (eligible_on) and the balance
--    task's day, 5 business days before it (never before the funded day); none without a payback and a payment above 0 and How often.
--  * private.funded_paid_down(client, deal, day): our funding's row as of a day: the lender's figure once a balance is confirmed (a balance as
--    of a day after the funded day: paid = payback − the balance held to between 0 and the payback), else the estimate (payments made × the
--    payment, at most the payback), all of it once the row is paid off; no estimate unless payback > 0, payment > 0 and How often is set.
--  * private.funding_renewal_due (C569): a balance confirmed in the last 30 days [A] (or our funding marked paid off then) reaching 50%,
--    tested on integers (paid × 10000 ≥ 5000 × payback).
--  * public.advance_balance_confirm (any member of the client): the balance the lender gave, as of a day after the funded day and not after
--    the client's today, on our funding's row only; the balance task is done; the deal's history says so, with no amount.
--  * public.renewal_start (any member, no gate): a won business funding deal opens "Renewal: {business}" at New Application with the same
--    company, contact and owner, the file's facts (product, industry, state, entity, start date, stated sales), renewal_of_deal and the
--    count of its open advances; the open advances are copied, our funding's row as the lender's figure (a statements row while it has no
--    balance, as the table allows), so the new deal holds no funded_here row; an activity on both deals. Refused while an open or won
--    renewal deal names the file.
--  * public.deal_renewal (any member): the deal page's read: the paid down, whether the renewal is due, the renewal deal that names it, and,
--    on a renewal deal, the funding it renews.
--  * Re-created:
--    - public.deal_mark_funded (20261117230000_funding_f2_e_watch.sql): with the funded offer's schedule, renewal_check_on = eligible_on and
--      one task "Ask {lender} for {business}'s balance" for the deal's owner, in place of "Check renewal for" and "Set the renewal check date
--      for"; without one, as before;
--    - public.funding_hq_route (20261108175253_funding_f1_hq_fix_2.sql): Renewals coming due leaves out a file an open or won renewal deal
--      names, or whose own funding is paid off (a lost renewal deal brings it back), and gives each row paid_bp, basis and confirmed_on;
--    - public.client_message_approve (20261117130000_funding_f2_c2_fix_3.sql), for C569 only: renewal_ready once the renewal is due.

-- ---------------------------------------------------------------- the arithmetic (G3, G4)

-- paid × 10000 over the payback, half up (G3); null without a payback above 0. The twin of paidDownBp (src/lib/funding/renewals.ts).
create function private.paid_down_bp(p_paid bigint, p_payback bigint) returns int
language sql immutable parallel safe set search_path = ''
as $$
  select case when p_payback > 0 and p_paid >= 0 then ((2 * p_paid * 10000 + p_payback) / (2 * p_payback))::int end
$$;

-- The day of the n-th payment from p_from: n business days, weeks, two-week spans or months; null for any other How often.
create function private.funding_payment_on(p_every text, p_from date, p_n int) returns date
language sql immutable parallel safe set search_path = ''
as $$
  select case p_every
           when 'daily' then private.add_business_days(p_from, p_n)
           when 'weekly' then p_from + 7 * p_n
           when 'every_2_weeks' then p_from + 14 * p_n
           when 'monthly' then (p_from + make_interval(months => p_n))::date
         end
$$;

-- The payments made from p_from by p_on (none on or before p_from): business days after p_from up to p_on, whole weeks, whole two-week
-- spans, or the months k with p_from + k months on or before p_on.
create function private.funding_payments_made(p_every text, p_from date, p_on date) returns int
language sql immutable parallel safe set search_path = ''
as $$
  select case when p_on <= p_from then 0
              else case p_every
                     when 'daily' then private.business_days_between(p_from, p_on)
                     when 'weekly' then (p_on - p_from) / 7
                     when 'every_2_weeks' then (p_on - p_from) / 14
                     when 'monthly' then (select m.k - ((p_from + make_interval(months => m.k))::date > p_on)::int
                                          from (select ((extract(year from p_on) - extract(year from p_from)) * 12
                                                        + extract(month from p_on) - extract(month from p_from))::int as k) m)
                   end
         end
$$;

-- The renewal date (review I7): the payment that brings the deal to 50% paid down, n = ceil(5000 × payback / (10000 × payment)), and the
-- balance task's day, 5 business days before it or the funded day if that is later. Both null without a schedule.
create function private.funding_renewal_dates(p_every text, p_from date, p_payback bigint, p_payment bigint, out eligible_on date, out ask_on date)
language plpgsql immutable parallel safe set search_path = ''
as $$
declare
  v_n bigint;
begin
  if p_from is null or p_every is null or p_every not in ('daily', 'weekly', 'every_2_weeks', 'monthly') or not coalesce(p_payback > 0 and p_payment > 0, false) then
    return;
  end if;
  v_n := (5000 * p_payback + 10000 * p_payment - 1) / (10000 * p_payment);
  if v_n > 2600 then -- more payments than ten years of business days: no schedule to date from (and no endless count)
    return;
  end if;
  eligible_on := private.funding_payment_on(p_every, p_from, v_n::int);
  ask_on := greatest(private.add_business_days(eligible_on, -5), p_from);
end;
$$;

-- Our funding's row on a deal as of p_on (§10.2): its basis ('confirmed', 'estimate', 'paid_off', or null: no estimate), what is paid of
-- the payback and in basis points, with the row's lender, balance and day. A balance as of a day after the funded day is the lender's
-- figure (Mark funded writes the payback as of the funded day; Confirm the balance writes a later one).
create function private.funded_paid_down(p_client_id bigint, p_opportunity_id bigint, p_on date)
returns table (advance_id bigint, lender text, basis text, payback_cents bigint, paid_cents bigint, paid_bp int, balance_cents bigint, as_of date)
language sql stable set search_path = ''
as $$
  select a.id, a.lender_name, b.basis, a.payback_cents, p.paid, private.paid_down_bp(p.paid, a.payback_cents), a.balance_cents, a.as_of
  from public.funding_advances a
  join public.opportunities o on o.client_id = a.client_id and o.id = a.opportunity_id
  cross join lateral (select private.funding_custom_date(o.custom, 'funded_on') as funded_on) d
  cross join lateral (select case when a.status = 'paid_off' then 'paid_off'
                                  when a.balance_cents is not null and a.as_of > d.funded_on then 'confirmed'
                                  when a.payback_cents > 0 and a.payment_cents > 0 and a.payment_every is not null and d.funded_on is not null then 'estimate'
                             end as basis) b
  cross join lateral (select case b.basis
                               when 'paid_off' then a.payback_cents
                               when 'confirmed' then a.payback_cents - least(greatest(a.balance_cents, 0), a.payback_cents)
                               when 'estimate' then least(private.funding_payments_made(a.payment_every, d.funded_on, p_on)::bigint * a.payment_cents, a.payback_cents)
                             end as paid) p
  where a.client_id = p_client_id and a.opportunity_id = p_opportunity_id and a.source = 'funded_here'
  order by a.id desc
  limit 1
$$;

-- C569: the renewal is due once the lender's figure, confirmed in the last 30 days [A] of the client's today, reaches 50% paid down
-- (D7: never the estimate alone), tested on integers (G3).
create function private.funding_renewal_due(p_client_id bigint, p_opportunity_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(bool_or(p.basis in ('confirmed', 'paid_off') and p.as_of >= private.client_today(p_client_id) - 30
                          and p.payback_cents > 0 and p.paid_cents * 10000 >= 5000 * p.payback_cents), false)
  from private.funded_paid_down(p_client_id, p_opportunity_id, private.client_today(p_client_id)) p
$$;

revoke execute on function private.paid_down_bp(bigint, bigint), private.funding_payment_on(text, date, int), private.funding_payments_made(text, date, date),
  private.funding_renewal_dates(text, date, bigint, bigint), private.funded_paid_down(bigint, bigint, date), private.funding_renewal_due(bigint, bigint)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- Confirm the balance

-- The balance the lender gave (0 or more; above the payback counts as nothing paid), as of a day after the funded day and not after the
-- client's today, on our funding's row while it is open. The balance task is done; the history says so with no amount.
create function public.advance_balance_confirm(p_advance_id bigint, p_balance_cents bigint, p_on date) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  a public.funding_advances;
  v_funded date;
begin
  select x.* into a from public.funding_advances x where x.id = p_advance_id;
  perform private.require_client_access(a.client_id); -- null (no such row) is refused like a client out of reach
  select x.* into a from public.funding_advances x where x.id = p_advance_id for update;
  if a.source <> 'funded_here' then
    raise exception 'Confirm the balance on our own funding''s row.' using errcode = '22023';
  end if;
  if a.status <> 'open' then
    raise exception 'Our funding is marked paid off. Press Still open on it first.' using errcode = '22023';
  end if;
  if p_balance_cents is null or p_balance_cents not between 0 and 100000000000 then
    raise exception 'Enter the balance the lender gave you, $0 or more.' using errcode = '22023';
  end if;
  select private.funding_custom_date(o.custom, 'funded_on') into v_funded from public.opportunities o where o.client_id = a.client_id and o.id = a.opportunity_id;
  if p_on is null or v_funded is null or p_on <= v_funded or p_on > private.client_today(a.client_id) then
    raise exception 'Use a day after the funded day, today or earlier.' using errcode = '22023';
  end if;
  update public.funding_advances x set balance_cents = p_balance_cents, as_of = p_on where x.id = a.id;
  update public.tasks t set done_at = now()
  where t.client_id = a.client_id and t.opportunity_id = a.opportunity_id and t.done_at is null and t.title ~ '^Ask .+ for .+''s balance$';
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  select a.client_id, o.contact_id, a.opportunity_id, 'system',
         jsonb_build_object('text', format('%s confirmed the balance as of %s.', a.lender_name, to_char(p_on, 'FMMon FMDD, YYYY'))), (select auth.uid())
  from public.opportunities o where o.client_id = a.client_id and o.id = a.opportunity_id;
  return a.id;
end;
$$;
revoke execute on function public.advance_balance_confirm(bigint, bigint, date) from public, anon;
grant execute on function public.advance_balance_confirm(bigint, bigint, date) to authenticated;

-- ---------------------------------------------------------------- Start the renewal

create function public.renewal_start(p_opportunity_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_stage_id bigint;
  v_business text;
  v_open int;
  v_new public.opportunities;
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  if v_deal.status <> 'won'
     or not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id and c.pack_key = 'funding'
                    where p.id = v_deal.pipeline_id and p.key = 'business_funding') then
    raise exception 'Start a renewal from a funded business funding deal.' using errcode = '22023';
  end if;
  if exists (select 1 from public.opportunities r
             where r.client_id = v_deal.client_id and r.status in ('open', 'won') and private.funding_custom_cents(r.custom, 'renewal_of_deal') = v_deal.id) then
    raise exception 'This file already has a renewal deal.' using errcode = '22023';
  end if;
  select s.id into v_stage_id from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.key = 'new_application';
  if v_stage_id is null then
    raise exception 'This pipeline has no New Application stage.' using errcode = '22023';
  end if;
  v_business := private.funding_deal_business(v_deal.client_id, v_deal.id);
  select count(*)::int into v_open from public.funding_advances a where a.client_id = v_deal.client_id and a.opportunity_id = v_deal.id and a.status = 'open';
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, owner_user_id, name, custom)
  values (v_deal.client_id, v_deal.pipeline_id, v_stage_id, v_deal.contact_id, v_deal.company_id, v_deal.owner_user_id, 'Renewal: ' || v_business,
          (select coalesce(jsonb_object_agg(e.key, e.value), '{}') from jsonb_each(coalesce(v_deal.custom, '{}')) e
           where e.key in ('product', 'industry', 'state', 'entity_type', 'business_started_on', 'monthly_revenue_stated', 'annual_revenue_stated',
                           'monthly_card_sales_stated'))
          || jsonb_build_object('renewal_of_deal', v_deal.id, 'existing_advances', least(v_open, 2)))
  returning * into v_new;
  -- the open advances; our funding as the lender's figure with its latest balance, so the new deal never holds two funded_here rows
  insert into public.funding_advances (client_id, opportunity_id, lender_name, lender_id, balance_cents, original_cents, payback_cents, payment_cents,
                                       payment_every, terms_text, source, as_of)
  select a.client_id, v_new.id, a.lender_name, a.lender_id, a.balance_cents, a.original_cents, a.payback_cents, a.payment_cents, a.payment_every, a.terms_text,
         case when a.source <> 'funded_here' then a.source when a.balance_cents is not null then 'lender' else 'statements' end, a.as_of
  from public.funding_advances a
  where a.client_id = v_deal.client_id and a.opportunity_id = v_deal.id and a.status = 'open'
  order by a.id;
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (v_deal.client_id, v_deal.contact_id, v_deal.id, 'system',
          jsonb_build_object('text', format('Started the renewal of %s''s funding as a new deal.', v_business)), (select auth.uid())),
         (v_deal.client_id, v_deal.contact_id, v_new.id, 'system', jsonb_build_object('text', format('Opened as the renewal of %s.', v_deal.name)), (select auth.uid()));
  return v_new.id;
end;
$$;
revoke execute on function public.renewal_start(bigint) from public, anon;
grant execute on function public.renewal_start(bigint) to authenticated;

-- ---------------------------------------------------------------- the deal page's read

-- Any member of the client: the deal's paid down as of the client's today (null: no funding of ours), whether the renewal is due (C569),
-- the open or won renewal deal that names it, and on a renewal deal the funding it renews (its day and lender).
create function public.deal_renewal(p_opportunity_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_of bigint;
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  v_of := private.funding_custom_cents(v_deal.custom, 'renewal_of_deal');
  return jsonb_build_object(
    'paid', (select to_jsonb(p) from private.funded_paid_down(v_deal.client_id, v_deal.id, private.client_today(v_deal.client_id)) p),
    'due', private.funding_renewal_due(v_deal.client_id, v_deal.id),
    'renewal', (select jsonb_build_object('id', r.id, 'name', r.name) from public.opportunities r
                where r.client_id = v_deal.client_id and r.status in ('open', 'won') and private.funding_custom_cents(r.custom, 'renewal_of_deal') = v_deal.id
                order by r.id desc limit 1),
    'of', (select jsonb_build_object('id', o.id, 'funded_on', private.funding_custom_date(o.custom, 'funded_on'),
                                     'lender', coalesce((select a.lender_name from public.funding_advances a
                                                         where a.client_id = o.client_id and a.opportunity_id = o.id and a.source = 'funded_here'
                                                         order by a.id desc limit 1),
                                                        (select l.name from public.submissions x join public.lenders l on l.client_id = x.client_id and l.id = x.lender_id
                                                         where x.client_id = o.client_id and x.opportunity_id = o.id and x.status = 'funded'
                                                         order by x.id desc limit 1)))
           from public.opportunities o where o.client_id = v_deal.client_id and o.id = v_of and o.id <> v_deal.id));
end;
$$;
revoke execute on function public.deal_renewal(bigint) from public, anon;
grant execute on function public.deal_renewal(bigint) to authenticated;

-- ---------------------------------------------------------------- Mark funded

-- As 20261117230000_funding_f2_e_watch.sql, except (F2-F, §10.2): the funded offer's payment schedule sets renewal_check_on to the day of the
-- payment that reaches 50% paid down, with one balance task for the deal's owner in place of today's two renewal tasks.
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
  v_offer public.offers; -- F2-D: the funded offer (none without the lender hub or an accepted offer)
  v_eligible date; -- F2-F: the day of the payment that brings the funded offer to 50% paid down (none without its schedule)
  v_ask date; -- F2-F: when the balance task is due
  v_task bigint;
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
  -- F2-E (§8.2): the watch already made this file's one fee line (void or not); this funding is a new file's
  if exists (select 1 from public.funding_watches w where w.client_id = v_client_id and w.opportunity_id = p_opportunity_id and w.fee_id is not null) then
    raise exception 'This file already has a fee from the 120-day watch. Start a new file for this funding.' using errcode = '22023';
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
    -- F2-D: the funded offer is the accepted offer of the funded submission
    select f.* into v_offer from public.offers f
    where f.client_id = v_client_id and f.submission_id = v_submission_id and f.client_choice = 'accepted'
    order by f.id desc
    limit 1;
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
    -- any position); the position is the deal's existing positions plus one, when they are on file. F2-D (§7.2): with advances listed, it is
    -- the open ones the funded offer does not pay off, plus one
    v_position := case when exists (select 1 from public.funding_advances a where a.client_id = v_client_id and a.opportunity_id = p_opportunity_id)
                       then (select count(*)::int + 1 from public.funding_advances a
                             where a.client_id = v_client_id and a.opportunity_id = p_opportunity_id and a.status = 'open'
                               and a.id is distinct from v_offer.payoff_advance_id)
                       when jsonb_typeof(v_deal.custom -> 'positions') = 'number' then (v_deal.custom ->> 'positions')::numeric::int + 1 end;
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
    -- F2-F (§10.2): with the funded offer's payment schedule, the renewal check is the day of the payment that reaches 50% paid down; the
    -- agreement's days only without one
    select r.eligible_on, r.ask_on into v_eligible, v_ask
    from private.funding_renewal_dates(v_offer.payment_every, p_funded_on, v_offer.total_repayment_cents, v_offer.payment_cents) r;
    v_renewal := coalesce(v_eligible, v_renewal);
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

  -- F2-D (§7.2): the advance the funded offer pays off is paid off on the funded day, and our funding is a row of its own (renewals read
  -- its balance, F2-F): the lender (without the lender hub there is none to name), original = funded, payback and payment from the offer,
  -- balance = payback (none without an offer), as of the funded day. The flag lets this function write the row no member may.
  perform set_config('trifecta.marking_funded', 'on', true);
  update public.funding_advances a set status = 'paid_off', paid_off_offer_id = v_offer.id, as_of = p_funded_on
  where a.client_id = v_client_id and a.opportunity_id = p_opportunity_id and a.id = v_offer.payoff_advance_id and a.status = 'open';
  insert into public.funding_advances (client_id, opportunity_id, lender_name, lender_id, balance_cents, original_cents, payback_cents, payment_cents,
                                       payment_every, source, as_of)
  values (v_client_id, p_opportunity_id, coalesce(v_lender_name, 'Our funding'), p_lender_id, v_offer.total_repayment_cents, p_funded_cents,
          v_offer.total_repayment_cents, v_offer.payment_cents, v_offer.payment_every, 'funded_here', p_funded_on);
  perform set_config('trifecta.marking_funded', 'off', true);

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

  -- the renewal check. F2-F (§10.2): with the schedule, one task for the deal's owner (while they work on the client) to ask the lender for
  -- the balance 5 business days before, in place of "Check renewal for" and "Set the renewal check date for"; without one, as before
  if v_eligible is not null then
    v_task := private.deal_task(v_client_id, p_opportunity_id,
                                format('Ask %s for %s''s balance', v_lender_name, private.funding_deal_business(v_client_id, p_opportunity_id)), v_ask);
    update public.tasks t set assignee_user_id = v_deal.owner_user_id
    where t.client_id = v_client_id and t.id = v_task and v_client_id in (select private.client_ids_of(v_deal.owner_user_id));
  elsif v_renewal is not null then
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

-- ---------------------------------------------------------------- Funding HQ

-- As 20261108175253_funding_f1_hq_fix_2.sql, except (F2-F, §10.2): Renewals coming due (the same window, 90 days back to 30 ahead) leaves out
-- a file an open or won renewal deal names, or whose own funding is paid off, and each row says how far it is paid down.
create or replace function public.funding_hq_route(p_client_id bigint, p_owner uuid default null) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.clients := private.funding_hq_client(p_client_id);
  v_today date := (now() at time zone c.timezone)::date;
  v_money boolean := p_client_id in (select private.money_client_ids());
begin
  return (
    with st as (
      select s.id, s.key, s.name, s.position,
             coalesce(private.funding_phase(p.key, s.key),
                      (select private.funding_phase(p.key, b.key) from public.pipeline_stages b
                       where b.pipeline_id = s.pipeline_id and (b.position, b.id) < (s.position, s.id) and private.funding_phase(p.key, b.key) is not null
                       order by b.position desc, b.id desc limit 1),
                      'apply') as phase
      from public.pipelines p
      join public.pipeline_stages s on s.pipeline_id = p.id
      where p.client_id = p_client_id and p.key in ('business_funding', 'personal_funding')
    ),
    -- One row per open deal (of the owner): the deal's own row and its funding_files row, grouped by deal. Union all, then group by, as
    -- funding_files itself is built (20261011050730, RO6): a join of the two let the owner filter's low estimate pick a nested loop that
    -- compared every open deal with every funding file, a cost that grows with the square of the client's files (re-review R-M2).
    -- funding_files is security invoker: called here it reads as this definer, so only the client checked above.
    g as (
      select u.id, any_value(u.name) filter (where u.deal) as name, any_value(u.stage_id) filter (where u.deal) as stage_id,
             any_value(u.asked) filter (where u.deal) as asked,
             any_value(u.entered_stage_at) filter (where not u.deal) as entered_stage_at, any_value(u.decided) filter (where not u.deal) as decided,
             any_value(u.follow_up_due_at) filter (where not u.deal) as follow_up_due_at,
             any_value(u.link_created_at) filter (where not u.deal) as link_created_at,
             any_value(u.docs_requested) filter (where not u.deal) as docs_requested,
             any_value(u.docs_complete_at) filter (where not u.deal) as docs_complete_at,
             any_value(u.overdue_stips) filter (where not u.deal) as overdue_stips,
             any_value(u.offer_expires_on) filter (where not u.deal) as offer_expires_on,
             any_value(u.offer_chosen) filter (where not u.deal) as offer_chosen
      from (
        select o.id, true as deal, o.name, o.stage_id, private.funding_custom_cents(o.custom, 'amount_requested') as asked,
               null::timestamptz as entered_stage_at, null::boolean as decided, null::timestamptz as follow_up_due_at,
               null::timestamptz as link_created_at, null::int as docs_requested, null::timestamptz as docs_complete_at, null::int as overdue_stips,
               null::date as offer_expires_on, null::boolean as offer_chosen
        from public.opportunities o
        where o.client_id = p_client_id and o.status = 'open' and (p_owner is null or o.owner_user_id = p_owner)
        union all
        select x.opportunity_id, false, null, null, null, x.entered_stage_at, x.decided, x.follow_up_due_at, x.link_created_at, x.docs_requested,
               x.docs_complete_at, x.overdue_stips, x.offer_expires_on, x.offer_chosen
        from public.funding_files(p_client_id) x
        where x.stage_kind = 'open'
      ) u
      group by u.id
      having bool_or(u.deal)
    ),
    f0 as (
      select g.id, g.name, st.key, st.name as stage, st.position, st.phase, g.asked,
             -- stuckReasons' stage clock: the newest stage change, else when the deal was made (null: no days, no stage reason)
             v_today - (g.entered_stage_at at time zone c.timezone)::date as days,
             g.decided, g.follow_up_due_at, g.link_created_at, g.docs_requested, g.docs_complete_at, g.overdue_stips, g.offer_expires_on,
             g.offer_chosen
      from g
      join st on st.id = g.stage_id
    ),
    -- stuckReasons' rules, in its order
    f as (
      select f0.id, f0.name, f0.key, f0.stage, f0.position, f0.phase, f0.asked, f0.days,
             array_remove(array[
               case when f0.days > 7 then 'stage' end,
               case when not f0.decided and now() > f0.follow_up_due_at then 'no_decision' end,
               case when f0.docs_requested > 0 and f0.docs_complete_at is null
                         and v_today - (f0.link_created_at at time zone c.timezone)::date > 7 then 'documents' end,
               case when f0.overdue_stips > 0 then 'stip' end,
               case when not f0.offer_chosen and f0.offer_expires_on - v_today between 0 and 2 then 'offer_expiring' end], null) as reasons
      from f0
    ),
    w as (
      select o.id, o.name, private.funding_custom_cents(o.custom, 'funded_amount') as cents, private.funding_custom_date(o.custom, 'funded_on') as funded_on,
             private.funding_custom_date(o.custom, 'renewal_check_on') as check_on
      from public.opportunities o
      join public.pipelines p on p.id = o.pipeline_id
      where o.client_id = p_client_id and o.status = 'won' and p.client_id = p_client_id and p.key in ('business_funding', 'personal_funding')
        and (p_owner is null or o.owner_user_id = p_owner)
    ),
    -- F2-F (§10.2): the funded files still to renew: none an open or won renewal deal names (renewal_of_deal; a lost one does not count),
    -- none whose own funding (its funded_here row) is paid off
    rn as (
      select private.funding_custom_cents(o.custom, 'renewal_of_deal') as id
      from public.opportunities o
      where o.client_id = p_client_id and o.status in ('open', 'won') and o.custom ? 'renewal_of_deal'
    ),
    rw as (
      select w.* from w
      where not exists (select 1 from rn where rn.id = w.id)
        and not exists (select 1 from public.funding_advances a
                        where a.client_id = p_client_id and a.opportunity_id = w.id and a.source = 'funded_here' and a.status = 'paid_off')
    ),
    lc as (
      select o.id, o.name, l.name as lender, m.expected_cents, m.due_on, m.late_on
      from public.commissions m
      join public.opportunities o on o.client_id = m.client_id and o.id = m.opportunity_id
      join public.lenders l on l.client_id = m.client_id and l.id = m.lender_id
      where m.client_id = p_client_id and v_money and m.received_on is null and m.expected_cents is not null and m.late_on < v_today
        and (p_owner is null or o.owner_user_id = p_owner)
    )
    select jsonb_build_object(
      'today', v_today,
      'money', v_money,
      'open', jsonb_build_object('files', (select count(*) from f), 'asked_cents', (select coalesce(sum(f.asked), 0) from f)),
      'phases', (select jsonb_agg(jsonb_build_object(
                   'phase', ph.phase,
                   'files', (select count(*) from f where f.phase = ph.phase),
                   'asked_cents', (select coalesce(sum(f.asked), 0) from f where f.phase = ph.phase),
                   'stages', coalesce((select jsonb_agg(jsonb_build_object('key', g.key, 'name', g.name, 'files', g.files) order by g.position, g.key)
                                       from (select f.key, (array_agg(f.stage order by f.position))[1] as name, min(f.position) as position, count(*) as files
                                             from f where f.phase = ph.phase group by f.key) g), '[]'),
                   'stuck', (select count(*) from f where f.phase = ph.phase and cardinality(f.reasons) > 0),
                   'oldest_days', (select max(f.days) from f where f.phase = ph.phase)) order by ph.n)
                 from unnest(array['apply', 'documents', 'review', 'lenders', 'offers', 'funded']) with ordinality ph (phase, n)),
      'funded_month', (select jsonb_build_object('files', count(*))
                              || case when v_money then jsonb_build_object('cents', coalesce(sum(w.cents), 0)) else '{}' end
                       from w where date_trunc('month', w.funded_on) = date_trunc('month', v_today)),
      'stuck', jsonb_build_object('files', (select count(*) from f where cardinality(f.reasons) > 0),
                                  'oldest', (select jsonb_build_object('opportunity_id', f.id, 'name', f.name, 'stage', f.stage, 'phase', f.phase, 'days', f.days,
                                                                       'reasons', to_jsonb(f.reasons))
                                             from f where cardinality(f.reasons) > 0 order by f.days desc nulls last, f.id limit 1)),
      'needs', jsonb_build_object(
        'new_applications', (select count(*) from f
                             where f.key = 'new_application'
                               and exists (select 1 from public.document_links l
                                           where l.client_id = p_client_id and l.opportunity_id = f.id and l.source = 'online_application')),
        'message_fallbacks', (select count(*) from public.client_messages q
                              join public.tasks t on t.id = q.task_id and t.client_id = q.client_id
                              left join public.opportunities o on o.client_id = q.client_id and o.id = q.opportunity_id
                              where q.client_id = p_client_id and q.status = 'task' and t.done_at is null
                                and (p_owner is null or o.owner_user_id = p_owner)),
        'broker_address_missing', not exists (select 1 from public.broker_profiles b where b.client_id = p_client_id and b.address ~ '\S'),
        -- F2-F (§10.2): each with how far it is paid down (the estimate, or the lender's figure and its day)
        'renewals', coalesce((select jsonb_agg(jsonb_build_object('opportunity_id', w.id, 'name', w.name, 'check_on', w.check_on, 'lender',
                                                 (select l.name from public.submissions x join public.lenders l on l.client_id = x.client_id and l.id = x.lender_id
                                                  where x.client_id = p_client_id and x.opportunity_id = w.id and x.status = 'funded'
                                                  order by x.id desc limit 1),
                                                 'paid_bp', pd.paid_bp, 'basis', pd.basis, 'confirmed_on', case when pd.basis = 'confirmed' then pd.as_of end)
                                               order by w.check_on, w.id)
                              from rw w left join lateral private.funded_paid_down(p_client_id, w.id, v_today) pd on true
                              where w.check_on between v_today - 90 and v_today + 30), '[]'),
        'renewals_older', (select count(*) from rw w where w.check_on < v_today - 90)))
      || case when v_money
              then jsonb_build_object('late_commissions', jsonb_build_object(
                     'files', (select count(*) from lc),
                     'newest', (select jsonb_build_object('opportunity_id', lc.id, 'name', lc.name, 'lender', lc.lender, 'cents', lc.expected_cents,
                                                          'due_on', lc.due_on, 'late_on', lc.late_on)
                                from lc order by lc.late_on desc, lc.id desc limit 1)))
              else '{}' end
  );
end;
$$;
revoke execute on function public.funding_hq_route(bigint, uuid) from public, anon;
grant execute on function public.funding_hq_route(bigint, uuid) to authenticated;

-- ---------------------------------------------------------------- C569

-- As 20261117130000_funding_f2_c2_fix_3.sql, except (C569): renewal_ready is approved only once the renewal is due.
create or replace function public.client_message_approve(p_opportunity_id bigint, p_template text, p_values jsonb, p_item_keys text[], p_reminders boolean)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_keys text[] := coalesce(p_item_keys, '{}');
  v_values jsonb := coalesce(p_values, '{}');
  v_reminders boolean := coalesce(p_reminders, false);
  v_approved timestamptz := clock_timestamp();
  v_link_id bigint;
  v_ids bigint[];
  v_template text := p_template; -- C480: the template the message goes with
  v_contact bigint; -- F2-A0: who the message goes to (the deal's contact, or the owner of owner_sign_ready)
  v_first text; -- F2-A0: the recipient's first name, as the refusals and fallback titles say it
  v_paid record; -- F2-F (C569): the file's paid down, for the refusal's words
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clients c where c.id = v_deal.client_id and c.pack_key = 'funding') then
    raise exception 'Messages to clients are for deals of clients on the funding pack.' using errcode = '22023';
  end if;
  perform private.require_module(v_deal.client_id, 'lender_hub');
  if p_template in ('application_continue', 'link_new') then
    raise exception 'The system sends this message itself.' using errcode = '22023';
  end if;
  if p_template is null or p_template not in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'status_update',
                                              'fee_agreement_ready', 'owner_sign_ready', 'renewal_ready', 'growth_steps') then
    raise exception 'not a message staff approve' using errcode = '22023';
  end if;
  if v_reminders and p_template not in ('documents_missing', 'stip_requested', 'application_ready') then
    raise exception 'Reminders go only with documents, a lender''s item or the application.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_values) is distinct from 'object' then
    raise exception 'values are an object' using errcode = '22023';
  end if;
  if not (v_keys <@ private.funding_item_keys()) or cardinality(v_keys) > 20 or array_position(v_keys, null) is not null
     or (p_template = 'stip_requested' and cardinality(v_keys) = 0)
     or (p_template not in ('documents_missing', 'stip_requested') and cardinality(v_keys) > 0) then
    raise exception 'Choose the items this message asks for.' using errcode = '22023';
  end if;
  if v_deal.contact_id is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  -- F2-A0 (§5.2 h, G5): the four F-2 messages are business funding documents and offers; funding is never offered to consumers
  if p_template in ('fee_agreement_ready', 'owner_sign_ready', 'renewal_ready', 'growth_steps')
     and not exists (select 1 from public.pipelines p where p.client_id = v_deal.client_id and p.id = v_deal.pipeline_id and p.key = 'business_funding') then
    raise exception 'This message is for business funding deals only.' using errcode = '22023';
  end if;
  v_contact := v_deal.contact_id;
  -- F2-A0 (§5.2 h, §6.3): an owner's signature goes to that owner, another contact of the deal's company with a whole share of 20% or more
  -- (a JSON number, as private.funding_items_held counts owners)
  if p_template = 'owner_sign_ready' then
    v_contact := case when v_values ->> 'contact_id' ~ '^[1-9][0-9]{0,17}$' then (v_values ->> 'contact_id')::bigint end;
    if not exists (select 1 from public.contacts k
                   cross join lateral (select case when jsonb_typeof(k.custom -> 'ownership_percent') = 'number' then (k.custom ->> 'ownership_percent')::numeric end as share) s
                   where k.client_id = v_deal.client_id and k.id = v_contact and k.id <> v_deal.contact_id
                     -- EN913: the deal's company, else its contact's (a deal made from New deal has none yet), as private.deal_owner reads it
                     and k.company_id = coalesce(v_deal.company_id, (select a.company_id from public.contacts a
                                                                     where a.client_id = v_deal.client_id and a.id = v_deal.contact_id))
                     and s.share = trunc(s.share) and s.share between 20 and 100) then
      raise exception 'Only owners with 20%% or more are asked.' using errcode = '22023';
    end if;
  end if;
  select nullif(btrim(k.first_name), '') into v_first from public.contacts k where k.client_id = v_deal.client_id and k.id = v_contact;
  if p_template in ('renewal_ready', 'growth_steps') then
    -- F2-A0 (§5.2 h, G5): the two "other funding" emails go on a won or lost deal, under the contact's email marketing consent
    if v_deal.status not in ('won', 'lost') then
      raise exception 'This email goes only on a won or lost deal.' using errcode = '22023';
    end if;
    if coalesce((select c.status from public.consents c
                 where c.client_id = v_deal.client_id and c.contact_id = v_contact and c.channel = 'email' and c.purpose = 'marketing'
                 order by c.captured_at desc, c.id desc limit 1), '') <> 'granted' then
      raise exception '%', format('%s has not agreed to emails about other funding. Call instead.', coalesce(v_first, 'This contact')) using errcode = '22023';
    end if;
    -- F2-F (C569, §10.2, D7): a renewal email only once the renewal is due: a balance the lender confirmed in the last 30 days [A] that reaches
    -- 50% paid down, never on the estimate alone
    if p_template = 'renewal_ready' and not private.funding_renewal_due(v_deal.client_id, v_deal.id) then
      select p.* into v_paid from private.funded_paid_down(v_deal.client_id, v_deal.id, private.client_today(v_deal.client_id)) p;
      if v_deal.status <> 'won' or v_paid.lender is null then
        raise exception 'A renewal email goes only on a funded file.' using errcode = '22023';
      elsif v_paid.basis = 'confirmed' and v_paid.as_of >= private.client_today(v_deal.client_id) - 30 then
        raise exception '%', format('%s''s confirmed balance is under 50%% paid down. Email about a renewal once it reaches 50%%.', v_paid.lender) using errcode = '22023';
      end if;
      raise exception '%', format('Confirm the balance with %s first.', v_paid.lender) using errcode = '22023';
    end if;
  -- fix round 1 (I2): nothing more goes to the client of a closed deal (the send would skip it, DEAL_CLOSED)
  elsif v_deal.status is distinct from 'open' then
    raise exception 'This deal is closed: nothing more goes to the client.' using errcode = '22023';
  end if;
  if p_template not in ('status_update', 'renewal_ready', 'growth_steps') then
    -- C480 (Task F1-2j, task-f1-8-review.md M3): a lender's item reminded with the stip email, while none of its keys still waits as a
    -- lender's item on an open link and an open link asks them as the catalogue's requests that wait (F1-2i's "Photo ID, owner 2 of 2"
    -- beside a condition of the key still Requested, or one whose file the client already sent), goes with the template of that open
    -- request's kind: the documents email, which lists them. Fix round 2 (EN763, M1): checked key by key, so mixed keys with a lender's
    -- item still waiting keep the stip email's own refusal (FN010). A key no open link asks is still FN010.
    if p_template = 'stip_requested'
       and not exists (select 1 from public.document_links l
                       where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                         and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                         and private.client_message_link_waits(l.client_id, l.id, 'stip_requested', v_keys))
       and exists (select 1 from public.document_links l
                   where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                     and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                     and private.client_message_link_asks(l.client_id, l.id, 'documents_missing', v_keys)
                     and private.client_message_link_waits(l.client_id, l.id, 'documents_missing', v_keys)) then
      v_template := 'documents_missing';
    end if;
    -- the deal's open links for its contact (F2-A0: the recipient's), as stip_ask_client and offer_publish find them (EN154: issued, or made
    -- in the last minute), newest first; fix round 1 (I2): the newest that asks for what the message names (the items the send reads), not
    -- just the newest
    select l.id into v_link_id
    from public.document_links l
    where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
      and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
      and case v_template
            when 'offer_ready' then true
            when 'application_ready' then exists (select 1 from public.document_requests r
                                                  where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done')
            -- F2-A0 fix round 1 (EN882, C1): owner_sign_ready and fee_agreement_ready take this branch too, the send's own helper
            -- (client_message_link_items): the owner's link whose application request waits, the link whose fee_terms request waits
            else private.client_message_link_asks(l.client_id, l.id, v_template, v_keys)
                 -- fix round 2 (RR-M3): "every item" goes where an item still waits; items named keep the newest link that asks them
                 and (cardinality(v_keys) > 0 or private.client_message_link_waits(l.client_id, l.id, v_template, v_keys)) end
    order by l.created_at desc, l.id desc
    limit 1;
    if v_link_id is null then
      -- F2-A0 (§5.2 h): the Ask button made the link, so pressing it again is the way out
      if v_template = 'fee_agreement_ready' then
        raise exception '%', format('No open link of this deal asks for the fee agreement. Press Ask %s again.', coalesce(v_first, 'the contact')) using errcode = 'FN010';
      elsif v_template = 'owner_sign_ready' then
        raise exception '%', format('No open link of this deal asks %s to sign the application. Press Ask %s again.', coalesce(v_first, 'the owner'), coalesce(v_first, 'the owner'))
          using errcode = 'FN010';
      elsif not exists (select 1 from public.document_links l
                     where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                       and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')) then
        raise exception 'This deal has no open link for its contact. Make one first.' using errcode = '22023';
      elsif v_template = 'application_ready' then
        raise exception 'This deal''s link has no application to sign.' using errcode = '22023';
      -- fix round 2 (RR-M3): "every item", and links ask for items but none of them waits any more
      elsif cardinality(v_keys) = 0
            and exists (select 1 from public.document_links l
                        where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                          and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                          and private.client_message_link_asks(l.client_id, l.id, v_template, v_keys)) then
        raise exception 'We already have everything this message asks for.' using errcode = '22023';
      end if;
      raise exception 'No open link of this deal asks for these items. Ask for them on the client''s link first.' using errcode = 'FN010';
    end if;
    -- a message whose every item the client already sent would skip itself at once (RECEIVED): the member is told now; F1-2g fix round 1
    -- (M3): in plain words, whoever sent it (staff may hold it in the vault)
    if v_template in ('documents_missing', 'stip_requested')
       and not private.client_message_link_waits(v_deal.client_id, v_link_id, v_template, v_keys) then
      raise exception 'We already have everything this message asks for.' using errcode = '22023';
    end if;
  end if;
  if p_template = 'offer_ready'
     and not exists (select 1 from public.offers f
                     join public.submissions u on u.client_id = f.client_id and u.id = f.submission_id
                     where f.client_id = v_deal.client_id and f.opportunity_id = v_deal.id and f.published_at is not null
                       and u.status not in ('declined', 'withdrawn')) then
    raise exception 'Publish the offer first.' using errcode = '22023';
  end if;

  with made as (
    insert into public.client_messages (client_id, contact_id, opportunity_id, template, content_class, "values", fallback_title, assignee_user_id, due_at,
                                        approval, approved_by, approved_at, link_id, item_keys)
    select v_deal.client_id, v_contact, v_deal.id, v_template,
           case v_template when 'stip_requested' then 'stip' when 'documents_missing' then 'document' when 'application_ready' then 'document'
                           when 'fee_agreement_ready' then 'document' when 'owner_sign_ready' then 'document'
                           when 'renewal_ready' then 'offer' when 'growth_steps' then 'offer' else 'status' end,
           v_values - array['business', 'first_name', 'link', 'missing', 'total', 'stip', 'count', 'contact_id'], -- F2-A0: the owner is the row's contact
           left(case v_template when 'fee_agreement_ready' then format('Send %s the fee agreement', coalesce(v_first, 'the contact'))
                                when 'owner_sign_ready' then format('Ask %s to sign the application', coalesce(v_first, 'the owner'))
                                when 'renewal_ready' then format('Call %s about a renewal', coalesce(v_first, 'the contact'))
                                when 'growth_steps' then format('Call %s about the growth steps', coalesce(v_first, 'the contact'))
                else 'Send the client: ' || case v_template when 'documents_missing' then 'Documents still missing' when 'stip_requested' then 'One more item'
                                                            when 'offer_ready' then 'Your offer is ready to review'
                                                            when 'application_ready' then 'Your application is ready to sign' else 'An update on your file' end end, 200),
           -- the deal owner while they work on the client, else the member who approved
           case when v_deal.client_id in (select private.client_ids_of(v_deal.owner_user_id)) then v_deal.owner_user_id else (select auth.uid()) end,
           now() + d.n * interval '1 day', 'person', (select auth.uid()), v_approved, v_link_id, v_keys
    from unnest(case when v_reminders then array[0, 1, 3, 7] else array[0] end) d (n)
    returning id
  )
  select array_agg(made.id order by made.id) into v_ids from made;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_deal.client_id), v_deal.client_id, 'funding.message_approve', 'opportunity',
                        v_deal.id::text, null,
                        jsonb_build_object('template', v_template, 'item_keys', to_jsonb(v_keys), 'reminders', v_reminders, 'messages', to_jsonb(v_ids)),
                        (select auth.uid()));
  return v_ids[1];
end;
$$;
revoke execute on function public.client_message_approve(bigint, text, jsonb, text[], boolean) from public, anon, authenticated, service_role;
grant execute on function public.client_message_approve(bigint, text, jsonb, text[], boolean) to authenticated;
