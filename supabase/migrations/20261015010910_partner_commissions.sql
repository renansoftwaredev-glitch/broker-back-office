-- Task 94d (Rulings EN181, EN182, EN212b; spec: ledger design/partner-portal-spec.md §11): partner commissions and payouts.
--  * commission_rules (the program rate, partner_id null, and a partner's own), commission_lines (what a partner earned) and payouts
--    (recorded; the client pays outside the app, nothing here moves money). Integer cents and basis points. Money holders read them
--    (money_client_ids); only the definers below and the fee trigger write them; no member deletes a row. Every insert, update and delete
--    is audited by private.audit_money (rate, amount, status, payout).
--  * A line is made when a fee is paid (EN182), never when the deal is funded: private.commission_from_fee, after a deal_fees row is inserted
--    paid or moves to paid (by a money holder, or by payment_effects when its invoice is paid). The deal's referral (created, or a claim given
--    credit) whose partner earns commission (EN212b) gets one pending earned line: the partner's own rate, else the program rate; a percent
--    of the fee paid (paid_cents, else the fee's amount), half up to the cent, or a flat amount. A second event makes nothing (one earned
--    line per referral). A fee voided later cancels a line not yet paid, or adds a pending reversal of minus a paid one.
--  * The trigger only reads deal_fees; nothing here writes deal_fees, commissions or lender_commission_rules (funding-go-direct, EN182).
--  * Each new earned line emits partner.commission_earned (subject the deal; vars partner and partner_code). No amount: run history is read
--    by staff without the money grant (EN10).
--  * Payouts are held until the partner earns commission and its agreement from the program's commission template, its W-9 and its taxpayer
--    ID are on file for the person who signs in now (94c carries; private.partner_on_file). A revised commission template needs a new
--    signature; the W-9 counts whatever its template.
--  * The money definers check the money rule before reading anything, so another agency's id, an id that does not exist and a member
--    without the grant all get 42501 "client not found" (no oracle).
--  * partner_session_read (its only body, 20261014205810_partner_portal.sql) gains earns; partner_earnings_read gives the partner amounts and
--    words only: never a rate, a fee, a base, a deal value or a payout's reference.
-- Codes: PD010 a rate for a partner who earns no commission; PD011 a payout before the documents are on file; P0002 not found.

-- ---------------------------------------------------------------- tables

create table public.commission_rules (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  partner_id bigint, -- null: the program rate
  kind text not null check (kind in ('percent', 'flat')),
  rate_bp int check (rate_bp between 1 and 10000),
  flat_cents bigint check (flat_cents between 1 and 100000000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint commission_rules_client_id_id_key unique (client_id, id),
  constraint commission_rules_partner_key unique nulls not distinct (client_id, partner_id),
  constraint commission_rules_amount_check check ((kind = 'percent') = (rate_bp is not null) and (kind = 'flat') = (flat_cents is not null)),
  foreign key (client_id, partner_id) references public.partners (client_id, id) on delete cascade
);

create table public.payouts (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  partner_id bigint not null,
  total_cents bigint not null check (total_cents between 1 and 100000000000),
  paid_on date not null,
  method text not null check (method in ('check', 'ach', 'wire', 'other')),
  reference text check (char_length(btrim(reference)) between 1 and 100 and reference !~ '[[:cntrl:]]'),
  created_by uuid default auth.uid(), -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payouts_client_id_id_key unique (client_id, id),
  foreign key (client_id, partner_id) references public.partners (client_id, id) on delete cascade
);
create index payouts_partner_idx on public.payouts (client_id, partner_id, paid_on desc);

create table public.commission_lines (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  partner_id bigint not null,
  referral_id bigint not null,
  opportunity_id bigint,
  rule_id bigint,
  kind text not null check (kind in ('earned', 'reversal')),
  amount_cents bigint not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'paid', 'void')),
  approved_by uuid, -- no foreign key, as created_by
  approved_at timestamptz,
  payout_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint commission_lines_client_id_id_key unique (client_id, id),
  constraint commission_lines_amount_check check (case kind when 'earned' then amount_cents between 1 and 100000000000
                                                            else amount_cents between -100000000000 and -1 end),
  constraint commission_lines_paid_check check ((status = 'paid') = (payout_id is not null)),
  foreign key (client_id, partner_id) references public.partners (client_id, id) on delete cascade,
  foreign key (client_id, referral_id) references public.referrals (client_id, id) on delete cascade,
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id),
  foreign key (client_id, rule_id) references public.commission_rules (client_id, id) on delete set null (rule_id),
  foreign key (client_id, payout_id) references public.payouts (client_id, id)
);
-- one earned line and at most one reversal per referral: a repeated event makes nothing
create unique index commission_lines_earned_key on public.commission_lines (client_id, referral_id) where kind = 'earned';
create unique index commission_lines_reversal_key on public.commission_lines (client_id, referral_id) where kind = 'reversal';
create index commission_lines_partner_idx on public.commission_lines (client_id, partner_id, created_at desc);
create index commission_lines_opportunity_idx on public.commission_lines (client_id, opportunity_id);
create index commission_lines_rule_idx on public.commission_lines (client_id, rule_id);
create index commission_lines_payout_idx on public.commission_lines (client_id, payout_id);
create index commission_lines_open_idx on public.commission_lines (client_id, status) where status in ('pending', 'approved');

create trigger set_updated_at before update on public.commission_rules for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.payouts for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.commission_lines for each row execute function private.set_updated_at();
-- CR020: the payout's free text
create trigger reject_sensitive before insert or update of reference on public.payouts
  for each row execute function private.reject_sensitive('reference');

create trigger audit_money after insert or update or delete on public.commission_rules
  for each row execute function private.audit_money('partner_id', 'kind', 'rate_bp', 'flat_cents');
create trigger audit_money after insert or update or delete on public.commission_lines
  for each row execute function private.audit_money('partner_id', 'kind', 'amount_cents', 'status', 'payout_id');
create trigger audit_money after insert or update or delete on public.payouts
  for each row execute function private.audit_money('partner_id', 'total_cents', 'paid_on', 'method', '~reference');

alter table public.commission_rules enable row level security;
alter table public.commission_lines enable row level security;
alter table public.payouts enable row level security;
revoke all on public.commission_rules, public.commission_lines, public.payouts from anon, authenticated, service_role;
grant select on public.commission_rules, public.commission_lines, public.payouts to authenticated;
grant select, insert, update, delete on public.commission_rules, public.commission_lines, public.payouts to service_role;
create policy commission_rules_select on public.commission_rules for select to authenticated
  using (client_id = any (array(select private.money_client_ids())));
create policy commission_lines_select on public.commission_lines for select to authenticated
  using (client_id = any (array(select private.money_client_ids())));
create policy payouts_select on public.payouts for select to authenticated
  using (client_id = any (array(select private.money_client_ids())));

-- ---------------------------------------------------------------- what is on file

-- For a partner, as the person who signs in now: agreement (the one the partner needs now, from the program's current template: with
-- commission when it earns commission, else without; signed by that person's email), w9 (signed by that email; only when it earns
-- commission), tin (a taxpayer ID stored on the contact of that email). A payout needs all three (and earns_commission).
create function private.partner_on_file(p_client_id bigint, p_partner_id bigint, out agreement boolean, out w9 boolean, out tin boolean)
language sql stable set search_path = ''
as $$
  select
    exists (select 1 from public.signing_requests q join public.signing_signers s on s.request_id = q.id and s.position = 1
            where q.client_id = x.client_id and q.id = x.agreement_request_id and q.status = 'signed' and lower(s.email) = u.email
              and q.template_id = case when x.earns_commission then p.agreement_template_id else p.unpaid_agreement_template_id end),
    x.earns_commission
      and exists (select 1 from public.signing_requests q join public.signing_signers s on s.request_id = q.id and s.position = 1
                  where q.client_id = x.client_id and q.id = x.w9_request_id and q.status = 'signed' and lower(s.email) = u.email),
    x.earns_commission
      and exists (select 1 from public.vault_values v join public.contacts k on k.client_id = v.client_id and k.id = v.contact_id
                  where v.client_id = x.client_id and v.contact_id = x.contact_id and v.kind in ('ssn', 'ein') and v.disposed_at is null
                    and k.email_key = u.email and exists (select 1 from private.vault_secrets z where z.value_id = v.id))
  from public.partners x
  join public.partner_programs p on p.client_id = x.client_id
  left join lateral (select y.email from public.partner_users y where y.client_id = x.client_id and y.partner_id = x.id order by y.id limit 1) u on true
  where x.client_id = p_client_id and x.id = p_partner_id;
$$;
revoke execute on function private.partner_on_file(bigint, bigint) from public, anon, authenticated, service_role;

-- What is on file for each partner of a client (no money in it): anyone who reaches the client.
create function public.partner_documents_on_file(p_client_id bigint) returns table (partner_id bigint, agreement boolean, w9 boolean, tin boolean)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_client_access(p_client_id);
  return query
    select x.id, f.agreement, f.w9, f.tin
    from public.partners x cross join lateral private.partner_on_file(x.client_id, x.id) f
    where x.client_id = p_client_id;
end;
$$;

-- ---------------------------------------------------------------- lines from fees

create function private.commission_from_fee() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_ref record;
  v_rule public.commission_rules;
  v_amount bigint;
  v_line bigint;
  v_earned public.commission_lines;
begin
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status <> 'paid') then
    select r.id, r.partner_id, x.name, x.code into v_ref
    from public.referrals r join public.partners x on x.client_id = r.client_id and x.id = r.partner_id
    where r.client_id = new.client_id and r.opportunity_id = new.opportunity_id and r.outcome in ('created', 'claim_approved') and x.earns_commission;
    if not found then
      return null;
    end if;
    select c.* into v_rule from public.commission_rules c
    where c.client_id = new.client_id and (c.partner_id = v_ref.partner_id or c.partner_id is null)
    order by c.partner_id nulls last limit 1;
    if not found then
      return null;
    end if;
    v_amount := case v_rule.kind when 'percent' then (coalesce(new.paid_cents, new.amount_cents) * v_rule.rate_bp + 5000) / 10000
                                 else v_rule.flat_cents end;
    if v_amount < 1 then
      return null;
    end if;
    insert into public.commission_lines (client_id, partner_id, referral_id, opportunity_id, rule_id, kind, amount_cents)
    values (new.client_id, v_ref.partner_id, v_ref.id, new.opportunity_id, v_rule.id, 'earned', v_amount)
    on conflict (client_id, referral_id) where kind = 'earned' do nothing
    returning id into v_line;
    if v_line is not null then
      perform private.engine_emit(new.client_id, 'partner.commission_earned', 'opportunity', new.opportunity_id,
                                  (select o.contact_id from public.opportunities o where o.id = new.opportunity_id),
                                  jsonb_build_object('match', '{}'::jsonb, 'vars', jsonb_build_object('partner', v_ref.name, 'partner_code', v_ref.code)));
    end if;
  elsif new.status = 'void' and tg_op = 'UPDATE' and old.status <> 'void' then
    select l.* into v_earned from public.commission_lines l
    where l.client_id = new.client_id and l.opportunity_id = new.opportunity_id and l.kind = 'earned'
    order by l.id desc limit 1 for update;
    if v_earned.status in ('pending', 'approved') then
      update public.commission_lines l set status = 'void' where l.id = v_earned.id;
    elsif v_earned.status = 'paid' then
      insert into public.commission_lines (client_id, partner_id, referral_id, opportunity_id, rule_id, kind, amount_cents)
      values (v_earned.client_id, v_earned.partner_id, v_earned.referral_id, v_earned.opportunity_id, v_earned.rule_id, 'reversal', -v_earned.amount_cents)
      on conflict (client_id, referral_id) where kind = 'reversal' do nothing;
    end if;
  end if;
  return null;
end;
$$;
revoke execute on function private.commission_from_fee() from public, anon, authenticated, service_role;

create trigger commission_from_fee after insert or update of status on public.deal_fees
  for each row execute function private.commission_from_fee();

-- ---------------------------------------------------------------- staff: rates

-- The program rate (p_partner_id null) or a partner's own: a percent of the fee in basis points, or a flat amount in cents.
create function public.commission_rule_save(p_client_id bigint, p_partner_id bigint, p_kind text, p_rate_bp int, p_flat_cents bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_earns boolean;
begin
  perform private.require_money(p_client_id);
  if not coalesce((p_kind = 'percent' and p_rate_bp between 1 and 10000 and p_flat_cents is null)
                   or (p_kind = 'flat' and p_flat_cents between 1 and 100000000000 and p_rate_bp is null), false) then
    raise exception 'Enter a percent from 0.01 to 100, or an amount above zero.' using errcode = '22023';
  end if;
  if p_partner_id is not null then
    select x.earns_commission into v_earns from public.partners x where x.client_id = p_client_id and x.id = p_partner_id for update;
    if not found then
      raise exception 'partner not found' using errcode = 'P0002';
    end if;
    if not v_earns then
      raise exception 'This partner earns no commission. Switch Earns commission to Yes first.' using errcode = 'PD010';
    end if;
  end if;
  insert into public.commission_rules as c (client_id, partner_id, kind, rate_bp, flat_cents)
  values (p_client_id, p_partner_id, p_kind, p_rate_bp, p_flat_cents)
  on conflict (client_id, partner_id) do update set kind = excluded.kind, rate_bp = excluded.rate_bp, flat_cents = excluded.flat_cents
  where (c.kind, c.rate_bp, c.flat_cents) is distinct from (excluded.kind, excluded.rate_bp, excluded.flat_cents);
end;
$$;

-- Removes a partner's own rate (it goes back to the program rate), or the program rate (p_partner_id null).
create function public.commission_rule_clear(p_client_id bigint, p_partner_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_money(p_client_id);
  delete from public.commission_rules c where c.client_id = p_client_id and c.partner_id is not distinct from p_partner_id;
end;
$$;

-- ---------------------------------------------------------------- staff: lines

create function public.commission_line_approve(p_client_id bigint, p_line_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
begin
  perform private.require_money(p_client_id);
  select l.status into v_status from public.commission_lines l where l.client_id = p_client_id and l.id = p_line_id for update;
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if v_status <> 'pending' then
    raise exception 'Only a line waiting for approval can be approved.' using errcode = '22023';
  end if;
  update public.commission_lines l set status = 'approved', approved_by = (select auth.uid()), approved_at = now() where l.id = p_line_id;
end;
$$;

-- Cancels a line not yet paid (a paid one is undone by voiding its fee, which adds a reversal).
create function public.commission_line_void(p_client_id bigint, p_line_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
begin
  perform private.require_money(p_client_id);
  select l.status into v_status from public.commission_lines l where l.client_id = p_client_id and l.id = p_line_id for update;
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if v_status not in ('pending', 'approved') then
    raise exception 'A paid or cancelled line cannot be cancelled.' using errcode = '22023';
  end if;
  update public.commission_lines l set status = 'void' where l.id = p_line_id;
end;
$$;

-- ---------------------------------------------------------------- staff: payouts

-- Records a payout made outside the app: the partner's approved lines that are in no payout yet, whose sum is the total the person saw
-- (anything else changed since: refused), above zero; held until the documents are on file (PD011). Locks the partner, then the lines.
create function public.payout_record(p_client_id bigint, p_partner_id bigint, p_line_ids bigint[], p_total_cents bigint, p_paid_on date, p_method text,
  p_reference text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_earns boolean;
  v_ids bigint[] := array(select distinct unnest(p_line_ids));
  v_count int;
  v_ok int;
  v_sum bigint;
  v_payout bigint;
  v_zone text;
begin
  perform private.require_money(p_client_id);
  select x.earns_commission into v_earns from public.partners x where x.client_id = p_client_id and x.id = p_partner_id for update;
  if not found then
    raise exception 'partner not found' using errcode = 'P0002';
  end if;
  if not v_earns or not (select f.agreement and f.w9 and f.tin from private.partner_on_file(p_client_id, p_partner_id) f) then
    raise exception 'A payout needs the partner agreement with commission and a W-9, both signed by the person who signs in now, and their taxpayer ID.'
      using errcode = 'PD011';
  end if;
  select coalesce(c.timezone, 'America/New_York') into v_zone from public.clients c where c.id = p_client_id;
  if coalesce(cardinality(v_ids), 0) not between 1 and 500 or p_method is null or p_method not in ('check', 'ach', 'wire', 'other')
     or p_paid_on is null or p_paid_on < date '2000-01-01' or p_paid_on > (now() at time zone v_zone)::date + 1 then
    raise exception 'Choose the lines, the day it was paid (not in the future) and how.' using errcode = '22023';
  end if;
  select count(*), count(*) filter (where l.partner_id = p_partner_id and l.status = 'approved' and l.payout_id is null), sum(l.amount_cents)
  into v_count, v_ok, v_sum
  from (select l.* from public.commission_lines l where l.client_id = p_client_id and l.id = any (v_ids) order by l.id for update) l;
  if v_count <> cardinality(v_ids) or v_ok <> v_count then
    raise exception 'Only this partner''s approved lines that are not paid yet can go in a payout.' using errcode = '22023';
  end if;
  if v_sum is distinct from p_total_cents then
    raise exception 'The lines changed. Reload and try again.' using errcode = '22023';
  end if;
  if v_sum < 1 then
    raise exception 'A payout must be above zero.' using errcode = '22023';
  end if;
  insert into public.payouts (client_id, partner_id, total_cents, paid_on, method, reference)
  values (p_client_id, p_partner_id, v_sum, p_paid_on, p_method, nullif(btrim(p_reference), ''))
  returning id into v_payout;
  update public.commission_lines l set status = 'paid', payout_id = v_payout where l.client_id = p_client_id and l.id = any (v_ids);
  return v_payout;
end;
$$;

-- ---------------------------------------------------------------- the partner side (service role)

-- As in 20261014205810_partner_portal.sql, plus earns (whether the partner earns commission: the portal's Earnings link).
create or replace function public.partner_session_read(p_code text, p_session_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('person', u.name, 'email', u.email, 'partner', x.name, 'partner_code', x.code, 'program', p.name, 'earns', x.earns_commission)
  from public.partner_sessions s
  join public.partner_programs p on p.client_id = s.client_id
  join public.clients c on c.id = s.client_id
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
  where s.id_hash = p_session_hash and p.code = p_code and s.expires_at > now() and x.status = 'active' and c.deleted_at is null;
$$;

-- The signed-in partner's earnings: whether it earns commission and its payouts are ready (the documents), what is waiting to be paid,
-- what was paid this year (the client's time zone), its lines (newest 1,000; of one month 'YYYY-MM' when given) and payouts. Amounts and
-- words only; the business is the name the partner typed.
create function public.partner_earnings_read(p_code text, p_session_hash bytea, p_month text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  with me as (
    select x.client_id, x.id as partner_id, x.earns_commission, coalesce(c.timezone, 'America/New_York') as zone,
           case when p_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then p_month end as month
    from public.partner_sessions s
    join public.partner_programs p on p.client_id = s.client_id
    join public.clients c on c.id = s.client_id
    join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
    join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
    where s.id_hash = p_session_hash and p.code = p_code and s.expires_at > now() and x.status = 'active' and c.deleted_at is null
  ), mine as (
    select l.id, l.created_at, l.kind, l.amount_cents, l.status, r.business_name, py.paid_on, me.zone, me.month
    from public.commission_lines l
    join me on l.client_id = me.client_id and l.partner_id = me.partner_id
    join public.referrals r on r.client_id = l.client_id and r.id = l.referral_id
    left join public.payouts py on py.client_id = l.client_id and py.id = l.payout_id
  )
  select jsonb_build_object(
    'earns', me.earns_commission,
    'ready', me.earns_commission and f.agreement and f.w9 and f.tin,
    'owed_cents', (select coalesce(sum(m.amount_cents), 0) from mine m where m.status in ('pending', 'approved')),
    'paid_year_cents', (select coalesce(sum(y.total_cents), 0) from public.payouts y
                        where y.client_id = me.client_id and y.partner_id = me.partner_id
                          and extract(year from y.paid_on) = extract(year from now() at time zone me.zone)),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('date', (m.created_at at time zone m.zone)::date, 'business', m.business_name, 'kind', m.kind,
                                          'amount_cents', m.amount_cents, 'status', m.status, 'paid_on', m.paid_on) order by m.created_at desc, m.id desc)
      from (select * from mine m where m.month is null or to_char(m.created_at at time zone m.zone, 'YYYY-MM') = m.month
            order by m.created_at desc, m.id desc limit 1000) m), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(jsonb_build_object('paid_on', y.paid_on, 'total_cents', y.total_cents, 'method', y.method) order by y.paid_on desc, y.id desc)
      from (select * from public.payouts y where y.client_id = me.client_id and y.partner_id = me.partner_id
              and (me.month is null or to_char(y.paid_on, 'YYYY-MM') = me.month)
            order by y.paid_on desc, y.id desc limit 200) y), '[]'::jsonb))
  from me cross join lateral private.partner_on_file(me.client_id, me.partner_id) f;
$$;

-- ---------------------------------------------------------------- function grants

revoke execute on function public.commission_rule_save(bigint, bigint, text, int, bigint) from public, anon, service_role;
revoke execute on function public.commission_rule_clear(bigint, bigint) from public, anon, service_role;
revoke execute on function public.commission_line_approve(bigint, bigint) from public, anon, service_role;
revoke execute on function public.commission_line_void(bigint, bigint) from public, anon, service_role;
revoke execute on function public.payout_record(bigint, bigint, bigint[], bigint, date, text, text) from public, anon, service_role;
revoke execute on function public.partner_documents_on_file(bigint) from public, anon, service_role;
grant execute on function public.commission_rule_save(bigint, bigint, text, int, bigint) to authenticated;
grant execute on function public.commission_rule_clear(bigint, bigint) to authenticated;
grant execute on function public.commission_line_approve(bigint, bigint) to authenticated;
grant execute on function public.commission_line_void(bigint, bigint) to authenticated;
grant execute on function public.payout_record(bigint, bigint, bigint[], bigint, date, text, text) to authenticated;
grant execute on function public.partner_documents_on_file(bigint) to authenticated;

revoke execute on function public.partner_session_read(text, bytea) from public, anon, authenticated;
revoke execute on function public.partner_earnings_read(text, bytea, text) from public, anon, authenticated;
grant execute on function public.partner_session_read(text, bytea) to service_role;
grant execute on function public.partner_earnings_read(text, bytea, text) to service_role;
