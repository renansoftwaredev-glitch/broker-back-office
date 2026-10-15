-- Engine Task 34b, "Invoice money" (Ruling EN188; ghl-gaps #10, #17, #19 and the tax-inclusive flag; Task 34a and 41 carries).
--  * invoices gain their money parts: lines (description, quantity 1-9999, unit price, taxed or not), the invoice discount (percent or
--    amount) and its cents, the coupon (coupon_id, its code as it was, its cents), the tax rates used with their cents, tax_inclusive
--    (the prices already hold the tax), tip_cents (no connected provider's page takes a tip yet: task-34b-report.md, Verify first),
--    parent_invoice_id and late_fee_seq (a late fee is its own small invoice, so it works on every provider), and the reserved
--    processing_fee_cents (always 0). The app works the totals out (src/lib/payments/invoice-math.ts); private.invoices_money_guard
--    refuses a row whose parts do not add up. An invoice with no lines (a payment link, a workflow's invoice, one made before 34b) keeps
--    its single total.
--  * public.invoice_items: saved items (name, price, taxed) owners and admins keep, picked into lines (#10).
--  * public.coupons (owners and admins; on/off, uses in all, uses per contact, dates; #19) and public.coupon_redemptions;
--    public.coupon_redeem (a member who reaches the client's invoices; the coupon row locked, so two uses at the limit make one).
--    A void invoice's use no longer counts.
--  * payment_settings gains tax_rates (up to 10 named rates in parts per million) and late_fee (flat or percent, grace days, repeat every
--    N days up to a count, a cap; #17), checked by private.payment_settings_money_guard; audit_settings already records each change.
--  * private.invoice_late_fees (hourly): a late fee due on an open invoice past its due date and grace days becomes a draft "Late fee"
--    invoice linked to it, and each owner and admin is told it is ready to send (no amount in the words, EN10).
--  * Audits: every money or status change of an invoice, a saved item or a coupon (private.audit_money).
--  * Carries: public.fee_invoice (newest body 20261014082621) says "This fee was invoiced in another tool." for an invoiced line with a
--    typed reference; private.deal_fees_guard (newest body 20261010103427) refuses a fee line set paid or void by hand while its invoice
--    here is still live; public.invoice_view (newest body 20261014082621) gives the lines and the totals' parts.
-- Grants restated on every re-created function; same signatures, so no overloads. Not re-created: payment_effects, payment_record,
-- send_gate, call_record, health_check.

-- ---------------------------------------------------------------- invoices: the money parts

alter table public.invoices
  add column lines jsonb not null default '[]' check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) <= 100),
  add column subtotal_cents bigint not null default 0 check (subtotal_cents between 0 and 100000000000),
  add column discount jsonb check (discount is null or jsonb_typeof(discount) = 'object'),
  add column discount_cents bigint not null default 0 check (discount_cents >= 0),
  add column coupon_id bigint,
  add column coupon_code text check (char_length(coupon_code) between 1 and 30),
  add column coupon_cents bigint not null default 0 check (coupon_cents >= 0),
  add column taxes jsonb not null default '[]' check (jsonb_typeof(taxes) = 'array' and jsonb_array_length(taxes) <= 10),
  add column tax_cents bigint not null default 0 check (tax_cents >= 0),
  add column tax_inclusive boolean not null default false,
  add column tip_cents bigint not null default 0 check (tip_cents >= 0),
  add column parent_invoice_id bigint,
  add column late_fee_seq int check (late_fee_seq between 1 and 1000),
  add column processing_fee_cents bigint not null default 0 check (processing_fee_cents = 0);
comment on column public.invoices.processing_fee_cents is
  'Reserved for surcharging; SKIP until counsel confirms (GHL-PARITY M23). Lifting the check needs a new migration, a counsel answer and a ruling.';
comment on column public.invoices.tip_cents is
  'A tip on top of the total. Recorded only for a provider whose hosted page takes tips (capabilities.ts `tips`); none does yet.';
comment on column public.invoices.lines is
  'The lines as [{description, quantity, unit_cents, taxable}]; empty for an invoice that is one total (a payment link, a workflow''s invoice).';
alter table public.invoices add constraint invoices_parent_fkey foreign key (client_id, parent_invoice_id)
  references public.invoices (client_id, id) on delete set null (parent_invoice_id);
create index invoices_parent_idx on public.invoices (client_id, parent_invoice_id) where parent_invoice_id is not null;
create unique index invoices_late_fee_key on public.invoices (client_id, parent_invoice_id, late_fee_seq) where parent_invoice_id is not null;

create trigger reject_sensitive_lines before insert or update of lines on public.invoices
  for each row execute function private.reject_sensitive('lines');

-- The parts of an invoice with lines add up (the app works them out; this refuses a row that does not): the subtotal is the lines' sum,
-- the discounts are at most the subtotal, the taxes' cents add up to tax_cents, and total = subtotal - discount - coupon + tax (the tax
-- is already inside the prices when tax_inclusive) + the reserved fee. Each line: a description of 1-200 characters, a whole quantity
-- 1-9999, a price in whole cents, taxed or not, nothing else. Security definer, owned by postgres: the service role fires it.
create function private.invoices_money_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_sub bigint;
  v_tax bigint;
  v_added bigint;
begin
  if jsonb_array_length(new.lines) = 0 then
    if new.coupon_id is not null or new.discount_cents + new.coupon_cents + new.tax_cents > 0 or jsonb_array_length(new.taxes) > 0 then
      raise exception 'invoice money does not add up' using errcode = '22023';
    end if;
    return new;
  end if;
  if exists (select 1 from jsonb_array_elements(new.lines) e
             where not coalesce(jsonb_typeof(e) = 'object'
                                and (select count(*) from jsonb_object_keys(e)) = 4
                                and jsonb_typeof(e -> 'description') = 'string' and char_length(btrim(e ->> 'description')) between 1 and 200
                                and jsonb_typeof(e -> 'quantity') = 'number' and (e ->> 'quantity') ~ '^[1-9][0-9]{0,3}$'
                                and jsonb_typeof(e -> 'unit_cents') = 'number' and (e ->> 'unit_cents') ~ '^(0|[1-9][0-9]{0,11})$'
                                and (e ->> 'unit_cents')::bigint <= 100000000000
                                and jsonb_typeof(e -> 'taxable') = 'boolean', false))
     or exists (select 1 from jsonb_array_elements(new.taxes) t
                where not coalesce(jsonb_typeof(t) = 'object'
                                   and jsonb_typeof(t -> 'label') = 'string' and char_length(btrim(t ->> 'label')) between 1 and 40
                                   and (t ->> 'rate_ppm') ~ '^[1-9][0-9]{0,5}$' and (t ->> 'rate_ppm')::int <= 300000
                                   and (t ->> 'cents') ~ '^(0|[1-9][0-9]{0,11})$', false)) then
    raise exception 'invoice lines or taxes are not valid' using errcode = '22023';
  end if;
  select sum((e ->> 'quantity')::bigint * (e ->> 'unit_cents')::bigint) into v_sub from jsonb_array_elements(new.lines) e;
  select coalesce(sum((t ->> 'cents')::bigint), 0) into v_tax from jsonb_array_elements(new.taxes) t;
  v_added := (not new.tax_inclusive)::int * new.tax_cents; -- the tax is inside the prices when they include it
  if v_sub <> new.subtotal_cents or v_tax <> new.tax_cents or new.discount_cents + new.coupon_cents > new.subtotal_cents
     or (new.coupon_cents > 0 and new.coupon_id is null)
     or new.total_cents <> new.subtotal_cents - new.discount_cents - new.coupon_cents + v_added + new.processing_fee_cents then
    raise exception 'invoice money does not add up' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.invoices_money_guard() from public, anon, authenticated, service_role;
create trigger invoices_money_guard before insert or update of lines, subtotal_cents, discount_cents, coupon_id, coupon_cents, taxes, tax_cents,
  tax_inclusive, total_cents, processing_fee_cents on public.invoices
  for each row execute function private.invoices_money_guard();

-- Every money or status change of an invoice is audited (Task 34b rule): ids and amounts only, never its lines' words.
create trigger audit_money after insert or update on public.invoices
  for each row execute function private.audit_money('status', 'total_cents', 'subtotal_cents', 'discount_cents', 'coupon_id', 'coupon_cents',
                                                   'tax_cents', 'tax_inclusive', 'tip_cents', 'processing_fee_cents', 'parent_invoice_id');

-- ---------------------------------------------------------------- saved items (#10)

create table public.invoice_items (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  unit_cents bigint not null check (unit_cents between 0 and 100000000000),
  taxable boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id)
);
create index invoice_items_client_idx on public.invoice_items (client_id, name);
create trigger set_updated_at before update on public.invoice_items for each row execute function private.set_updated_at();
create trigger reject_sensitive before insert or update of name on public.invoice_items
  for each row execute function private.reject_sensitive('name');
create trigger audit_money after insert or update or delete on public.invoice_items
  for each row execute function private.audit_money('~name', 'unit_cents', 'taxable');

alter table public.invoice_items enable row level security;
revoke all on public.invoice_items from anon, authenticated, service_role;
grant select, insert, update, delete on public.invoice_items to authenticated, service_role;
create policy invoice_items_select on public.invoice_items for select to authenticated
  using (client_id = any (array(select private.payment_reader_ids())));
create policy invoice_items_insert on public.invoice_items for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy invoice_items_update on public.invoice_items for update to authenticated
  using (client_id = any (array(select private.admin_client_ids()))) with check (client_id = any (array(select private.admin_client_ids())));
create policy invoice_items_delete on public.invoice_items for delete to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

-- ---------------------------------------------------------------- coupons (#19)

-- value: basis points for a percent (10% = 1000), cents for an amount. duration (once, forever, months): how many invoices of a repeating
-- invoice it applies to (Task 35 reads it; a one-off invoice uses it once).
create table public.coupons (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  code text not null check (code ~ '^[A-Za-z0-9_-]{2,30}$'),
  kind text not null check (kind in ('percent', 'fixed')),
  value bigint not null check ((kind = 'percent' and value between 1 and 10000) or (kind = 'fixed' and value between 1 and 100000000000)),
  active boolean not null default true,
  max_redemptions int check (max_redemptions between 1 and 1000000),
  limit_per_contact int check (limit_per_contact between 1 and 1000),
  starts_on date,
  ends_on date,
  duration text not null default 'once' check (duration in ('once', 'forever', 'months')),
  duration_months int check (duration_months between 1 and 36),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  check (starts_on is null or ends_on is null or ends_on >= starts_on),
  check ((duration = 'months') = (duration_months is not null))
);
create unique index coupons_code_key on public.coupons (client_id, lower(code));
create trigger set_updated_at before update on public.coupons for each row execute function private.set_updated_at();
create trigger audit_money after insert or update or delete on public.coupons
  for each row execute function private.audit_money('code', 'kind', 'value', 'active', 'max_redemptions', 'limit_per_contact', 'starts_on', 'ends_on',
                                                   'duration', 'duration_months');

alter table public.coupons enable row level security;
revoke all on public.coupons from anon, authenticated, service_role;
grant select on public.coupons to authenticated;
grant insert (client_id, code, kind, value, active, max_redemptions, limit_per_contact, starts_on, ends_on, duration, duration_months),
      update (code, kind, value, active, max_redemptions, limit_per_contact, starts_on, ends_on, duration, duration_months)
  on public.coupons to authenticated;
grant select, insert, update, delete on public.coupons to service_role;
create policy coupons_select on public.coupons for select to authenticated
  using (client_id = any (array(select private.payment_reader_ids())));
create policy coupons_insert on public.coupons for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy coupons_update on public.coupons for update to authenticated
  using (client_id = any (array(select private.admin_client_ids()))) with check (client_id = any (array(select private.admin_client_ids())));

alter table public.invoices add constraint invoices_coupon_fkey foreign key (client_id, coupon_id)
  references public.coupons (client_id, id) on delete set null (coupon_id);
create index invoices_coupon_idx on public.invoices (client_id, coupon_id) where coupon_id is not null;

create table public.coupon_redemptions (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  coupon_id bigint not null,
  contact_id bigint,
  invoice_id bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (coupon_id, invoice_id),
  foreign key (client_id, coupon_id) references public.coupons (client_id, id) on delete cascade,
  foreign key (client_id, invoice_id) references public.invoices (client_id, id) on delete cascade,
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id)
);
create index coupon_redemptions_invoice_idx on public.coupon_redemptions (client_id, invoice_id);
create index coupon_redemptions_coupon_idx on public.coupon_redemptions (client_id, coupon_id, contact_id);
create index coupon_redemptions_contact_idx on public.coupon_redemptions (client_id, contact_id);
create trigger set_updated_at before update on public.coupon_redemptions for each row execute function private.set_updated_at();

alter table public.coupon_redemptions enable row level security;
revoke all on public.coupon_redemptions from anon, authenticated, service_role;
grant select on public.coupon_redemptions to authenticated;
grant select, insert, update, delete on public.coupon_redemptions to service_role;
create policy coupon_redemptions_select on public.coupon_redemptions for select to authenticated
  using (client_id = any (array(select private.payment_reader_ids())));

-- A coupon used on a draft invoice of its contact, by a member who reaches the client's invoices (42501 "client not found" otherwise, the
-- money rule EN10). The coupon row is locked, so two uses at the limit make one. False when it does not apply: off, before its start or
-- after its end (the client's local day), used up, or used up by this contact (uses on void invoices do not count). True when it is
-- used (or already was on this invoice).
create function public.coupon_redeem(p_coupon_id bigint, p_contact_id bigint, p_invoice_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  k public.coupons;
  v_today date;
begin
  select * into k from public.coupons x where x.id = p_coupon_id;
  if not found or not private.has_client_access(k.client_id) or not k.client_id = any (array(select private.payment_reader_ids())) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not exists (select 1 from public.invoices i where i.client_id = k.client_id and i.id = p_invoice_id and i.status = 'draft'
                 and i.contact_id is not distinct from p_contact_id) then
    raise exception 'not a draft invoice of this contact' using errcode = '22023';
  end if;
  select * into k from public.coupons x where x.id = p_coupon_id for update;
  if exists (select 1 from public.coupon_redemptions r where r.coupon_id = k.id and r.invoice_id = p_invoice_id) then
    return true;
  end if;
  select (now() at time zone c.timezone)::date into v_today from public.clients c where c.id = k.client_id;
  if not k.active or k.starts_on > v_today or k.ends_on < v_today
     or k.max_redemptions <= (select count(*) from public.coupon_redemptions r join public.invoices i on i.client_id = r.client_id and i.id = r.invoice_id
                              where r.coupon_id = k.id and i.status <> 'void')
     or (p_contact_id is not null
         and k.limit_per_contact <= (select count(*) from public.coupon_redemptions r join public.invoices i on i.client_id = r.client_id and i.id = r.invoice_id
                                     where r.coupon_id = k.id and r.contact_id = p_contact_id and i.status <> 'void')) then
    return false;
  end if;
  insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (k.client_id, k.id, p_contact_id, p_invoice_id);
  return true;
end;
$$;
revoke execute on function public.coupon_redeem(bigint, bigint, bigint) from public, anon, service_role;
grant execute on function public.coupon_redeem(bigint, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- tax rates and the late-fee policy (payment_settings)

alter table public.payment_settings
  add column tax_rates jsonb not null default '[]',
  add column late_fee jsonb;
grant insert (tax_rates, late_fee), update (tax_rates, late_fee) on public.payment_settings to authenticated;

-- tax_rates: up to 10 of {label (1-40 characters, each once), rate_ppm (1 to 300,000: 8.875% = 88,750)}. late_fee: null (off) or
-- {kind: flat, cents (1 to $100,000) | percent, bp (1 to 5,000: up to 50% of the amount still due), grace_days 0-365, every_days null
-- (once) or 1-365, max_count 1-100 (with every_days), cap_cents null or 1 to $1,000,000,000}. Security definer, owned by postgres.
create function private.payment_settings_money_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  p jsonb := new.late_fee;
begin
  if jsonb_typeof(new.tax_rates) is distinct from 'array' or jsonb_array_length(new.tax_rates) > 10
     or exists (select 1 from jsonb_array_elements(new.tax_rates) t
                where not coalesce(jsonb_typeof(t) = 'object' and (select count(*) from jsonb_object_keys(t)) = 2
                                   and jsonb_typeof(t -> 'label') = 'string' and char_length(btrim(t ->> 'label')) between 1 and 40
                                   and jsonb_typeof(t -> 'rate_ppm') = 'number' and (t ->> 'rate_ppm') ~ '^[1-9][0-9]{0,5}$'
                                   and (t ->> 'rate_ppm')::int <= 300000, false))
     or (select count(distinct lower(btrim(t ->> 'label'))) from jsonb_array_elements(new.tax_rates) t) <> jsonb_array_length(new.tax_rates) then
    raise exception 'Use up to 10 tax rates, each with its own name and a rate from 0.0001%% to 30%%.' using errcode = '22023';
  end if;
  if p is not null and not coalesce(
       jsonb_typeof(p) = 'object'
       and (select array_agg(k order by k) from jsonb_object_keys(p) k) <@ array['bp', 'cap_cents', 'cents', 'every_days', 'grace_days', 'kind', 'max_count']
       and ((p ->> 'kind' = 'flat' and (p ->> 'cents') ~ '^[1-9][0-9]{0,6}$' and (p ->> 'cents')::bigint <= 10000000 and not p ? 'bp')
            or (p ->> 'kind' = 'percent' and (p ->> 'bp') ~ '^[1-9][0-9]{0,3}$' and (p ->> 'bp')::int <= 5000 and not p ? 'cents'))
       and (p ->> 'grace_days') ~ '^[0-9]{1,3}$' and (p ->> 'grace_days')::int <= 365
       and ((jsonb_typeof(p -> 'every_days') is distinct from 'number' and coalesce(jsonb_typeof(p -> 'max_count'), 'null') = 'null')
            or ((p ->> 'every_days') ~ '^[1-9][0-9]{0,2}$' and (p ->> 'every_days')::int <= 365
                and (p ->> 'max_count') ~ '^[1-9][0-9]{0,2}$' and (p ->> 'max_count')::int <= 100))
       and coalesce(jsonb_typeof(p -> 'every_days'), 'null') in ('null', 'number')
       and (coalesce(jsonb_typeof(p -> 'cap_cents'), 'null') = 'null'
            or ((p ->> 'cap_cents') ~ '^[1-9][0-9]{0,11}$' and (p ->> 'cap_cents')::bigint <= 100000000000)), false) then
    raise exception 'The late fee is not valid.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.payment_settings_money_guard() from public, anon, authenticated, service_role;
create trigger payment_settings_money_guard before insert or update of tax_rates, late_fee on public.payment_settings
  for each row execute function private.payment_settings_money_guard();

-- ---------------------------------------------------------------- late fees (#17)

-- The next late fee due on an invoice (0: none now), as lateFeeDue in src/lib/payments/invoice-math.ts: nothing while the days late are
-- within the grace days; then one fee, or with every_days one more each every_days up to max_count; a percent of the amount still due
-- (half up to the cent) or a flat amount; never more than the cap less what was charged (void late fees are not counted in the cap, but
-- a waived, voided one is not charged again).
create function private.late_fee_due(p_due bigint, p_due_on date, p_today date, p_policy jsonb, p_count bigint, p_charged bigint) returns bigint
language plpgsql immutable set search_path = ''
as $$
declare
  v_late int := p_today - p_due_on;
  v_grace int := (p_policy ->> 'grace_days')::int;
  v_steps int;
  v_fee bigint;
begin
  if p_due <= 0 or v_late <= v_grace then
    return 0;
  end if;
  v_steps := 1;
  if p_policy ->> 'every_days' is not null then
    v_steps := least(1 + (v_late - v_grace - 1) / (p_policy ->> 'every_days')::int, (p_policy ->> 'max_count')::int);
  end if;
  if p_count >= v_steps then
    return 0;
  end if;
  v_fee := case p_policy ->> 'kind' when 'flat' then (p_policy ->> 'cents')::bigint else (p_due * (p_policy ->> 'bp')::bigint + 5000) / 10000 end;
  if p_policy ->> 'cap_cents' is not null then
    v_fee := least(v_fee, (p_policy ->> 'cap_cents')::bigint - p_charged);
  end if;
  return greatest(v_fee, 0);
end;
$$;
revoke execute on function private.late_fee_due(bigint, date, date, jsonb, bigint, bigint) from public, anon, authenticated, service_role;

-- Hourly: every open or part-paid invoice (not itself a late fee) of a client with a late-fee policy, not in Deleted, past its due date
-- on the client's local day, gets the late fee due now as a draft "Late fee" invoice linked to it (one per step: late_fee_seq), on the
-- client's default provider, due today; each owner and admin is told it is ready to send, with no amount (EN10). A member sends it as any
-- invoice. At most p_limit new late fees a run; the rest wait for the next hour.
-- ponytail: scans every overdue invoice of the clients with a policy each hour; index or batch it when that gets slow.
create function private.invoice_late_fees(p_limit int default 200) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_fee bigint;
  v_id bigint;
  v_number text;
  v_user uuid;
  v_n int := 0;
  v_what text;
begin
  for r in
    select i.id, i.client_id, i.contact_id, i.opportunity_id, i.number, i.total_cents - i.amount_paid_cents as due, i.due_on,
           s.late_fee as policy, s.default_provider, (now() at time zone c.timezone)::date as today,
           (select count(*) from public.invoices f where f.client_id = i.client_id and f.parent_invoice_id = i.id) as charged_count,
           (select coalesce(sum(f.total_cents), 0) from public.invoices f where f.client_id = i.client_id and f.parent_invoice_id = i.id
            and f.status <> 'void')::bigint as charged_cents
    from public.invoices i
    join public.clients c on c.id = i.client_id
    join public.payment_settings s on s.client_id = i.client_id
    where c.deleted_at is null and s.late_fee is not null and i.kind = 'invoice' and i.status in ('open', 'partially_paid')
      and i.parent_invoice_id is null and i.due_on is not null and i.due_on < (now() at time zone c.timezone)::date
    order by i.id
  loop
    exit when v_n >= greatest(coalesce(p_limit, 0), 0);
    v_fee := private.late_fee_due(r.due, r.due_on, r.today, r.policy, r.charged_count, r.charged_cents);
    continue when v_fee <= 0;
    v_what := left('Late fee on ' || coalesce(r.number, 'an invoice'), 200);
    v_id := null;
    insert into public.invoices (client_id, contact_id, opportunity_id, provider, status, kind, total_cents, subtotal_cents, lines, description,
                                 title, due_on, parent_invoice_id, late_fee_seq)
    values (r.client_id, r.contact_id, r.opportunity_id, r.default_provider, 'draft', 'invoice', v_fee, v_fee,
            jsonb_build_array(jsonb_build_object('description', v_what, 'quantity', 1, 'unit_cents', v_fee, 'taxable', false)), v_what,
            'Late fee', r.today, r.id, r.charged_count + 1)
    on conflict (client_id, parent_invoice_id, late_fee_seq) where parent_invoice_id is not null do nothing
    returning id, number into v_id, v_number;
    continue when v_id is null;
    v_n := v_n + 1;
    for v_user in select u from public.engine_owners_and_admins(r.client_id) u loop
      perform public.notification_add(r.client_id, v_user, format('Late fee %s on %s is ready to send', v_number, coalesce(r.number, 'an invoice')),
                                       case when r.contact_id is not null then format('/clients/%s/contacts/%s', r.client_id, r.contact_id)
                                            else format('/clients/%s/invoices', r.client_id) end,
                                       'late-fee:' || v_id || ':' || v_user);
    end loop;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.invoice_late_fees(int) from public, anon, authenticated, service_role;

select cron.schedule('invoice-late-fees', '9 * * * *', 'select private.invoice_late_fees()');

-- ---------------------------------------------------------------- carries

-- As in 20261014082621_invoices_run_fixes.sql, except: a line invoiced in another tool (status invoiced, a typed reference, no invoice
-- here) is refused as "This fee was invoiced in another tool." (Task 34a re-review); one still to invoice keeps the "Clear it" words.
create or replace function public.fee_invoice(p_fee_id bigint, p_due_on date) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  f public.deal_fees;
  v_contact bigint;
  s public.payment_settings;
  v_tz text;
  v_id bigint;
  v_number text;
begin
  select x.* into f from public.deal_fees x where x.id = p_fee_id;
  perform private.require_money(f.client_id);
  select x.* into f from public.deal_fees x where x.id = p_fee_id for update;
  if f.status = 'void' then
    raise exception 'This fee is void.' using errcode = '22023';
  end if;
  -- EN191 (review I1): billed elsewhere (a reference typed from another tool, no invoice here) is never billed again here
  if f.invoice_id is null and f.invoice_ref is not null then
    if f.status = 'invoiced' then
      raise exception 'This fee was invoiced in another tool.' using errcode = '22023';
    end if;
    raise exception 'This fee has an invoice reference from another tool. Clear it under Change the fee line first.' using errcode = '22023';
  end if;
  -- invoiced again only when its own invoice is void
  if f.status = 'paid'
     or (f.status = 'invoiced'
         and not exists (select 1 from public.invoices i where i.client_id = f.client_id and i.id = f.invoice_id and i.status = 'void')) then
    raise exception 'This fee is already invoiced.' using errcode = '22023';
  end if;
  if coalesce(f.amount_cents, 0) <= 0 then
    raise exception 'The fee is $0, so there is nothing to invoice.' using errcode = '22023';
  end if;
  select o.contact_id into v_contact from public.opportunities o where o.client_id = f.client_id and o.id = f.opportunity_id;
  if v_contact is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  select x.* into s from public.payment_settings x where x.client_id = f.client_id;
  select c.timezone into v_tz from public.clients c where c.id = f.client_id;
  insert into public.invoices (client_id, contact_id, opportunity_id, provider, status, kind, total_cents, description, due_on, title, terms, created_by, deal_fee_id)
  values (f.client_id, v_contact, f.opportunity_id, coalesce(s.default_provider, 'manual'), 'draft', 'invoice', f.amount_cents, 'Client fee',
          coalesce(p_due_on, (now() at time zone v_tz)::date + coalesce(s.invoice_due_days, 30)), s.invoice_title, s.invoice_terms, (select auth.uid()), f.id)
  returning id, number into v_id, v_number;
  update public.deal_fees x
  set status = 'invoiced', invoice_id = v_id, invoice_ref = v_number, invoiced_on = (now() at time zone v_tz)::date
  where x.id = f.id;
  return v_id;
end;
$$;
revoke execute on function public.fee_invoice(bigint, date) from public, anon, service_role;
grant execute on function public.fee_invoice(bigint, date) to authenticated;

-- As in 20261010103427_funding_money_fixes.sql, plus (Task 34a re-review, out of scope there): a fee line whose invoice here is still live
-- (a draft, open or part paid) is not set paid or void by hand; its invoice's payment marks it paid (payment_effects runs once the
-- invoice is paid), or the invoice is voided first.
create or replace function private.deal_fees_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.status in ('paid', 'void') and (new.rate_bp is distinct from old.rate_bp or new.base_cents is distinct from old.base_cents) then
    raise exception 'A paid or void fee cannot change. Void it and record a new line if needed.' using errcode = '22023';
  end if;
  if (old.status = 'void' and new.status <> 'void')
     or (new.status is distinct from old.status
         and not (new.status = 'void' or (old.status, new.status) in (('to_invoice', 'invoiced'), ('invoiced', 'paid')))) then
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

-- As in 20261014082621_invoices_run_fixes.sql, except: the lines are the invoice's own when it has them (else its one line, as before),
-- and the totals' parts are given (subtotal, the discount and its percent, the coupon, each tax, whether prices include tax).
create or replace function public.invoice_view(p_token text, p_record boolean) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_hash bytea;
  i public.invoices;
  c public.clients;
  s public.payment_settings;
  l public.locations;
  k public.contacts;
  v_company text;
  v_first boolean;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;
  v_hash := sha256(convert_to(p_token, 'UTF8'));
  select * into i from public.invoices x where x.link_token_hash = v_hash and x.kind = 'invoice' and x.status <> 'draft';
  if not found then
    return null;
  end if;
  select * into c from public.clients x where x.id = i.client_id and x.deleted_at is null; -- EN100
  if not found then
    return null;
  end if;
  select * into s from public.payment_settings x where x.client_id = i.client_id;
  -- EN191 (review M7): a voided invoice's page says only that, with the business name; nothing of the customer or the line
  if i.status = 'void' then
    return jsonb_build_object('status', 'void', 'business', jsonb_build_object('name', coalesce(s.business_name, c.name)));
  end if;
  select * into l from public.locations x where x.client_id = i.client_id order by x.id limit 1;
  select * into k from public.contacts x where x.client_id = i.client_id and x.id = i.contact_id;
  select co.name into v_company from public.companies co where co.client_id = i.client_id and co.id = k.company_id;

  if p_record and (i.last_viewed_at is null or i.last_viewed_at <= now() - interval '30 minutes') then
    update public.invoices x set viewed_at = coalesce(x.viewed_at, now()), last_viewed_at = now()
    where x.id = i.id and (x.last_viewed_at is null or x.last_viewed_at <= now() - interval '30 minutes')
    returning x.viewed_at = x.last_viewed_at into v_first;
    if v_first then
      perform private.engine_emit(i.client_id, 'invoice.viewed', 'invoice', i.id, i.contact_id,
                                  jsonb_build_object('match', jsonb_build_object('provider', i.provider, 'kind', i.kind)));
      if i.contact_id is not null or i.opportunity_id is not null then
        insert into public.activities (client_id, contact_id, opportunity_id, type, body)
        values (i.client_id, i.contact_id, i.opportunity_id, 'system', jsonb_build_object('text', format('Invoice %s opened', i.number)));
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'number', i.number,
    'title', coalesce(i.title, s.invoice_title, 'Invoice'),
    'status', i.status,
    'issued_on', ((coalesce(i.sent_at, i.created_at)) at time zone c.timezone)::date,
    'due_on', i.due_on,
    'total_cents', i.total_cents,
    'paid_cents', i.amount_paid_cents,
    'due_cents', greatest(i.total_cents - i.amount_paid_cents, 0),
    'lines', case when jsonb_array_length(i.lines) > 0 then
               (select jsonb_agg(jsonb_build_object('description', e ->> 'description', 'quantity', (e ->> 'quantity')::int,
                                                    'unit_cents', (e ->> 'unit_cents')::bigint,
                                                    'amount_cents', (e ->> 'quantity')::bigint * (e ->> 'unit_cents')::bigint) order by n)
                from jsonb_array_elements(i.lines) with ordinality x (e, n))
             else jsonb_build_array(jsonb_build_object('description', coalesce(i.description, 'Invoice'), 'quantity', 1, 'unit_cents', i.total_cents,
                                                       'amount_cents', i.total_cents)) end,
    'money', case when jsonb_array_length(i.lines) > 0 then jsonb_build_object(
               'subtotal_cents', i.subtotal_cents, 'discount_cents', i.discount_cents,
               'discount_bp', case when i.discount ->> 'kind' = 'percent' then (i.discount ->> 'bp')::int end,
               'coupon_code', i.coupon_code, 'coupon_cents', i.coupon_cents,
               'taxes', (select coalesce(jsonb_agg(jsonb_build_object('label', t ->> 'label', 'rate_ppm', (t ->> 'rate_ppm')::int, 'cents', (t ->> 'cents')::bigint) order by n), '[]'::jsonb)
                         from jsonb_array_elements(i.taxes) with ordinality x (t, n)),
               'tax_inclusive', i.tax_inclusive) end,
    'terms', i.terms,
    'pay_url', case when i.status in ('open', 'partially_paid') and i.hosted_url ~ '^https://' then i.hosted_url end,
    'business', jsonb_build_object('name', coalesce(s.business_name, c.name), 'address', coalesce(s.business_address, l.address),
                                   'phone', coalesce(s.business_phone, l.phone), 'logo_url', s.logo_url),
    'customer', case when k.id is not null then jsonb_build_object(
      'name', nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''),
      'company', v_company,
      'email', k.email,
      'address', (select coalesce(jsonb_agg(x.line order by x.n), '[]'::jsonb) from (values
                    (1, nullif(btrim(k.address_street), '')),
                    (2, nullif(btrim(concat_ws(' ', nullif(btrim(concat_ws(', ', nullif(btrim(k.address_city), ''), nullif(btrim(k.address_state), ''))), ''),
                                                    nullif(btrim(k.address_zip), ''))), ''))) x (n, line)
                  where x.line is not null)) end
  );
end;
$$;
revoke execute on function public.invoice_view(text, boolean) from public, anon, authenticated;
grant execute on function public.invoice_view(text, boolean) to service_role;
