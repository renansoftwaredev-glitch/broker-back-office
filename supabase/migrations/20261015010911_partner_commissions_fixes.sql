-- Task 94d fix round 1 (task-94d-review.md; Ruling EN215). 20261014233331_partner_commissions.sql stays as committed; every changed function is
-- re-created from its newest body there (named above each), grants restated, no overloads (a changed signature is dropped first).
--  * I1: payout_void (money holders, a reason): the payout is kept, marked voided (who, when, why), and its lines go back to approved for a
--    new payout. A voided payout counts in no "paid" total and the partner never sees it. Invariant: a payout not voided has a total equal
--    to its lines.
--  * I2: commission_line_catch_up makes the earned line of a referral whose fee is already paid (a claim credited later, or Earns commission
--    switched to Yes later), with the trigger's own amount (private.commission_amount, shared so the two cannot drift).
--    commission_line_adjust adds a plus or minus adjustment for a partner (kind 'adjustment', no referral), e.g. a fee corrected after it was
--    paid or partly refunded. Both need a reason (note, staff only, reject_sensitive), refuse a partner who earns no commission (PD010), and
--    start pending.
--  * I3: cancelling a line needs a reason (void_reason, staff only), and a cancelled earned line no longer blocks a new one for its referral
--    (the unique index leaves void lines out).
--  * Partners read an adjustment as its amount and status only (business null): never a note, a void reason, a rate, a fee or a reference.

-- ---------------------------------------------------------------- columns

alter table public.commission_lines
  add column note text check (char_length(btrim(note)) between 1 and 500 and note !~ '[[:cntrl:]]'),
  add column void_reason text check (char_length(btrim(void_reason)) between 1 and 500 and void_reason !~ '[[:cntrl:]]'),
  alter column referral_id drop not null,
  drop constraint commission_lines_kind_check,
  add constraint commission_lines_kind_check check (kind in ('earned', 'reversal', 'adjustment')),
  drop constraint commission_lines_amount_check,
  add constraint commission_lines_amount_check check (case kind when 'earned' then amount_cents between 1 and 100000000000
                                                                 when 'reversal' then amount_cents between -100000000000 and -1
                                                                 else amount_cents between -100000000000 and 100000000000 and amount_cents <> 0 end),
  add constraint commission_lines_referral_check check ((kind = 'adjustment') = (referral_id is null)),
  add constraint commission_lines_adjustment_note_check check (kind <> 'adjustment' or note is not null);

-- a cancelled earned line does not block a new one for its referral (I3)
drop index public.commission_lines_earned_key;
create unique index commission_lines_earned_key on public.commission_lines (client_id, referral_id) where kind = 'earned' and status <> 'void';

alter table public.payouts
  add column voided_at timestamptz,
  add column voided_by uuid, -- no foreign key, as created_by
  add column void_reason text check (char_length(btrim(void_reason)) between 1 and 500 and void_reason !~ '[[:cntrl:]]'),
  add constraint payouts_void_check check ((voided_at is null) = (void_reason is null));

create trigger reject_sensitive_note before insert or update of note on public.commission_lines
  for each row execute function private.reject_sensitive('note');
create trigger reject_sensitive_void_reason before insert or update of void_reason on public.commission_lines
  for each row execute function private.reject_sensitive('void_reason');
create trigger reject_sensitive_void_reason before insert or update of void_reason on public.payouts
  for each row execute function private.reject_sensitive('void_reason');

drop trigger audit_money on public.commission_lines;
create trigger audit_money after insert or update or delete on public.commission_lines
  for each row execute function private.audit_money('partner_id', 'kind', 'amount_cents', 'status', 'payout_id', '~note', '~void_reason');
drop trigger audit_money on public.payouts;
create trigger audit_money after insert or update or delete on public.payouts
  for each row execute function private.audit_money('partner_id', 'total_cents', 'paid_on', 'method', '~reference', 'voided_at', '~void_reason');

-- ---------------------------------------------------------------- the amount, shared

-- What a partner earns on a fee paid: its own rate, else the program rate; a percent of the fee paid, half up to the cent, or a flat amount.
-- Null (no rule) when none applies. Used by the fee trigger and the catch-up line.
create function private.commission_amount(p_client_id bigint, p_partner_id bigint, p_fee_cents bigint, out rule_id bigint, out amount_cents bigint)
language sql stable set search_path = ''
as $$
  select c.id, case c.kind when 'percent' then (p_fee_cents * c.rate_bp + 5000) / 10000 else c.flat_cents end
  from public.commission_rules c
  where c.client_id = p_client_id and (c.partner_id = p_partner_id or c.partner_id is null)
  order by c.partner_id nulls last limit 1;
$$;
revoke execute on function private.commission_amount(bigint, bigint, bigint) from public, anon, authenticated, service_role;

-- As in 20261014233331_partner_commissions.sql, with the shared amount, the earned key that leaves void lines out, and a void fee that
-- looks only at a live earned line.
create or replace function private.commission_from_fee() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_ref record;
  v_amount record;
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
    select * into v_amount from private.commission_amount(new.client_id, v_ref.partner_id, coalesce(new.paid_cents, new.amount_cents));
    if v_amount.rule_id is null or v_amount.amount_cents < 1 then
      return null;
    end if;
    insert into public.commission_lines (client_id, partner_id, referral_id, opportunity_id, rule_id, kind, amount_cents)
    values (new.client_id, v_ref.partner_id, v_ref.id, new.opportunity_id, v_amount.rule_id, 'earned', v_amount.amount_cents)
    on conflict (client_id, referral_id) where kind = 'earned' and status <> 'void' do nothing
    returning id into v_line;
    if v_line is not null then
      perform private.engine_emit(new.client_id, 'partner.commission_earned', 'opportunity', new.opportunity_id,
                                  (select o.contact_id from public.opportunities o where o.id = new.opportunity_id),
                                  jsonb_build_object('match', '{}'::jsonb, 'vars', jsonb_build_object('partner', v_ref.name, 'partner_code', v_ref.code)));
    end if;
  elsif new.status = 'void' and tg_op = 'UPDATE' and old.status <> 'void' then
    select l.* into v_earned from public.commission_lines l
    where l.client_id = new.client_id and l.opportunity_id = new.opportunity_id and l.kind = 'earned' and l.status <> 'void'
    order by l.id desc limit 1 for update;
    if v_earned.status in ('pending', 'approved') then
      update public.commission_lines l set status = 'void', void_reason = 'The fee was voided.' where l.id = v_earned.id;
    elsif v_earned.status = 'paid' then
      insert into public.commission_lines (client_id, partner_id, referral_id, opportunity_id, rule_id, kind, amount_cents)
      values (v_earned.client_id, v_earned.partner_id, v_earned.referral_id, v_earned.opportunity_id, v_earned.rule_id, 'reversal', -v_earned.amount_cents)
      on conflict (client_id, referral_id) where kind = 'reversal' do nothing;
    end if;
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------- staff: cancel a line (I3)

-- As in 20261014233331_partner_commissions.sql, with the reason (required, staff only).
drop function public.commission_line_void(bigint, bigint);
create function public.commission_line_void(p_client_id bigint, p_line_id bigint, p_reason text) returns void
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
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then
    raise exception 'Say why the line is cancelled.' using errcode = '22023';
  end if;
  if v_status not in ('pending', 'approved') then
    raise exception 'A paid or cancelled line cannot be cancelled.' using errcode = '22023';
  end if;
  update public.commission_lines l set status = 'void', void_reason = btrim(p_reason) where l.id = p_line_id;
end;
$$;

-- ---------------------------------------------------------------- staff: catch-up line and adjustment (I2)

-- The earned line of a referral whose fee is already paid, at the amount the fee trigger would have made (today's rate). The referral must
-- have given its partner credit, the partner must earn commission (PD010), and no live earned line may exist for it.
create function public.commission_line_catch_up(p_client_id bigint, p_referral_id bigint, p_reason text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_ref record;
  v_fee public.deal_fees;
  v_amount record;
  v_line bigint;
begin
  perform private.require_money(p_client_id);
  select r.id, r.partner_id, r.opportunity_id, r.outcome, x.earns_commission into v_ref
  from public.referrals r join public.partners x on x.client_id = r.client_id and x.id = r.partner_id
  where r.client_id = p_client_id and r.id = p_referral_id
  for update of x;
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not v_ref.earns_commission then
    raise exception 'This partner earns no commission. Switch Earns commission to Yes first.' using errcode = 'PD010';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then
    raise exception 'Say why the line is added.' using errcode = '22023';
  end if;
  if v_ref.outcome not in ('created', 'claim_approved') or v_ref.opportunity_id is null then
    raise exception 'Only a referral that gave the partner credit for a deal earns a commission.' using errcode = '22023';
  end if;
  select f.* into v_fee from public.deal_fees f where f.client_id = p_client_id and f.opportunity_id = v_ref.opportunity_id and f.status = 'paid';
  if not found then
    raise exception 'This referral''s fee is not paid.' using errcode = '22023';
  end if;
  select * into v_amount from private.commission_amount(p_client_id, v_ref.partner_id, coalesce(v_fee.paid_cents, v_fee.amount_cents));
  if v_amount.rule_id is null or v_amount.amount_cents < 1 then
    raise exception 'Set the program rate first.' using errcode = '22023';
  end if;
  insert into public.commission_lines (client_id, partner_id, referral_id, opportunity_id, rule_id, kind, amount_cents, note)
  values (p_client_id, v_ref.partner_id, v_ref.id, v_ref.opportunity_id, v_amount.rule_id, 'earned', v_amount.amount_cents, btrim(p_reason))
  on conflict (client_id, referral_id) where kind = 'earned' and status <> 'void' do nothing
  returning id into v_line;
  if v_line is null then
    raise exception 'This referral already has a commission line.' using errcode = '22023';
  end if;
  return v_line;
end;
$$;

-- A plus or minus adjustment to what a partner earns (no referral), pending approval, with its reason.
create function public.commission_line_adjust(p_client_id bigint, p_partner_id bigint, p_amount_cents bigint, p_reason text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_earns boolean;
  v_line bigint;
begin
  perform private.require_money(p_client_id);
  select x.earns_commission into v_earns from public.partners x where x.client_id = p_client_id and x.id = p_partner_id for update;
  if not found then
    raise exception 'partner not found' using errcode = 'P0002';
  end if;
  if not v_earns then
    raise exception 'This partner earns no commission. Switch Earns commission to Yes first.' using errcode = 'PD010';
  end if;
  if p_amount_cents is null or p_amount_cents = 0 or abs(p_amount_cents) > 100000000000 or char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then
    raise exception 'Enter an amount other than zero and the reason.' using errcode = '22023';
  end if;
  insert into public.commission_lines (client_id, partner_id, kind, amount_cents, note)
  values (p_client_id, p_partner_id, 'adjustment', p_amount_cents, btrim(p_reason))
  returning id into v_line;
  return v_line;
end;
$$;

-- ---------------------------------------------------------------- staff: void a payout (I1)

-- Voids a recorded payout (recorded by mistake, or a check that bounced): the payout stays, marked voided with the reason, and its lines go
-- back to approved, under the partner's lock (as payout_record).
create function public.payout_void(p_client_id bigint, p_payout_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_payout public.payouts;
begin
  perform private.require_money(p_client_id);
  select y.* into v_payout from public.payouts y where y.client_id = p_client_id and y.id = p_payout_id;
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform 1 from public.partners x where x.client_id = p_client_id and x.id = v_payout.partner_id for update;
  select y.* into v_payout from public.payouts y where y.id = p_payout_id for update;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then
    raise exception 'Say why the payout is voided.' using errcode = '22023';
  end if;
  if v_payout.voided_at is not null then
    raise exception 'This payout is already voided.' using errcode = '22023';
  end if;
  update public.commission_lines l set status = 'approved', payout_id = null where l.client_id = p_client_id and l.payout_id = p_payout_id;
  update public.payouts y set voided_at = now(), voided_by = (select auth.uid()), void_reason = btrim(p_reason) where y.id = p_payout_id;
end;
$$;

-- ---------------------------------------------------------------- the partner side

-- As in 20261014233331_partner_commissions.sql, leaving voided payouts out (I1); an adjustment's business is null (the portal names it).
create or replace function public.partner_earnings_read(p_code text, p_session_hash bytea, p_month text) returns jsonb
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
    left join public.referrals r on r.client_id = l.client_id and r.id = l.referral_id
    left join public.payouts py on py.client_id = l.client_id and py.id = l.payout_id
  ), paid as (
    select y.* from public.payouts y join me on y.client_id = me.client_id and y.partner_id = me.partner_id where y.voided_at is null
  )
  select jsonb_build_object(
    'earns', me.earns_commission,
    'ready', me.earns_commission and f.agreement and f.w9 and f.tin,
    'owed_cents', (select coalesce(sum(m.amount_cents), 0) from mine m where m.status in ('pending', 'approved')),
    'paid_year_cents', (select coalesce(sum(y.total_cents), 0) from paid y where extract(year from y.paid_on) = extract(year from now() at time zone me.zone)),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('date', (m.created_at at time zone m.zone)::date, 'business', m.business_name, 'kind', m.kind,
                                          'amount_cents', m.amount_cents, 'status', m.status, 'paid_on', m.paid_on) order by m.created_at desc, m.id desc)
      from (select * from mine m where m.month is null or to_char(m.created_at at time zone m.zone, 'YYYY-MM') = m.month
            order by m.created_at desc, m.id desc limit 1000) m), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(jsonb_build_object('paid_on', y.paid_on, 'total_cents', y.total_cents, 'method', y.method) order by y.paid_on desc, y.id desc)
      from (select * from paid y where me.month is null or to_char(y.paid_on, 'YYYY-MM') = me.month
            order by y.paid_on desc, y.id desc limit 200) y), '[]'::jsonb))
  from me cross join lateral private.partner_on_file(me.client_id, me.partner_id) f;
$$;

-- ---------------------------------------------------------------- function grants

revoke execute on function public.commission_line_void(bigint, bigint, text) from public, anon, service_role;
revoke execute on function public.commission_line_catch_up(bigint, bigint, text) from public, anon, service_role;
revoke execute on function public.commission_line_adjust(bigint, bigint, bigint, text) from public, anon, service_role;
revoke execute on function public.payout_void(bigint, bigint, text) from public, anon, service_role;
grant execute on function public.commission_line_void(bigint, bigint, text) to authenticated;
grant execute on function public.commission_line_catch_up(bigint, bigint, text) to authenticated;
grant execute on function public.commission_line_adjust(bigint, bigint, bigint, text) to authenticated;
grant execute on function public.payout_void(bigint, bigint, text) to authenticated;

revoke execute on function public.partner_earnings_read(text, bytea, text) from public, anon, authenticated;
grant execute on function public.partner_earnings_read(text, bytea, text) to service_role;
revoke execute on function private.commission_from_fee() from public, anon, authenticated, service_role;
