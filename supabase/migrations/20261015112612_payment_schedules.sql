-- Engine Task 35, "Deposits, installments, recurring invoices and invoice reminders" (lane 2; task-35-brief.md).
--  * Split into payments: a draft invoice may hold a split_plan (an optional deposit percent, then N payments, the first due date, the days
--    between). When it is sent, public.invoice_installments_make (a member who reaches the client's invoices; 42501 "client not found"
--    otherwise, the money rule EN10) makes each installment its own invoice (installment_of, installment_seq): one line, not taxed, on the
--    parent's provider, so it gets its own provider link or invoice on every provider, its own /i/ page, its own reminder, chase and late
--    fee. The amounts are worked out here (private.installment_rows, the same as splitInstallments in src/lib/payments/schedule.ts) and
--    add up to the parent's total exactly. The parent has no due date of its own (no chase, no late fee, no reminder on it) and takes no
--    payment of its own (private.payments_installment_guard); private.installments_sync keeps its amount paid and status from its
--    installments and makes it paid only when every installment is: then its funding fee line is marked paid once, on the full paid fee
--    (the partner commission, Task 94d, is worked out from it once), its deal moves to won as payment_effects does, and invoice.paid is
--    emitted for it.
--  * Repeat: a draft may hold a repeat_plan (weekly, monthly, yearly or every N days; an end by count or date; how many days before the due
--    date each one is sent). When it is sent, the server keeps the rule in public.recurring_invoices (the money parts as they were worked
--    out, with and without the coupon, and the day the coupon stops: its duration, once / forever / months). private.recurring_invoice_sweep
--    (hourly) makes the next invoice on the client's local date (CTE claim with a batch cap, EN190), emits invoice.created, queues it for
--    the engine to send (private.invoice_send_queue; public.invoice_send_claim and public.invoice_send_done, service role), advances
--    next_issue_on and stops after max_count or ends_on.
--  * public.invoice_totals (newest body 20261014070602) leaves out a parent with installments: its installments are counted instead.
--  * public.invoice_view (newest body 20261015062201) gives the late-fee policy when it applies to the invoice (Task 34b carry), a parent's
--    installments (each one's amount, due date, status and Pay link) and an installment's place in its plan.
-- Grants restated on every re-created function; same signatures, so no overloads. Not re-created: payment_effects, payment_record,
-- send_gate, call_record, health_check.

-- ---------------------------------------------------------------- invoices: plans and installments

alter table public.invoices
  add column split_plan jsonb,
  add column repeat_plan jsonb,
  add column installment_of bigint,
  add column installment_seq int check (installment_seq between 1 and 24),
  add column recurring_invoice_id bigint,
  add column recurring_seq int check (recurring_seq between 1 and 100000),
  add constraint invoices_installment_pair check ((installment_of is null) = (installment_seq is null)),
  add constraint invoices_one_plan check (split_plan is null or repeat_plan is null),
  add constraint invoices_installment_fkey foreign key (client_id, installment_of) references public.invoices (client_id, id) on delete cascade;
create unique index invoices_installment_key on public.invoices (client_id, installment_of, installment_seq) where installment_of is not null;
comment on column public.invoices.split_plan is
  'Split into payments (Task 35): {deposit_bp?, count, first_due, every_days}; its installments are invoices with installment_of = this id.';
comment on column public.invoices.repeat_plan is
  'Repeat (Task 35): {frequency, interval, send_days_before, max_count?, ends_on?}; kept as a recurring_invoices rule when it is sent.';

-- A plan's shape. Security definer, owned by postgres: the service role fires it.
create function private.invoices_plan_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  p jsonb;
begin
  p := new.split_plan;
  if p is not null and not coalesce(
       jsonb_typeof(p) = 'object'
       and (select array_agg(k order by k) from jsonb_object_keys(p) k) <@ array['count', 'deposit_bp', 'every_days', 'first_due']
       and (p ->> 'count') ~ '^[1-9][0-9]?$' and (p ->> 'count')::int + (p ? 'deposit_bp')::int between 2 and 24
       and (not p ? 'deposit_bp' or ((p ->> 'deposit_bp') ~ '^[1-9][0-9]{0,3}$' and (p ->> 'deposit_bp')::int <= 9900))
       and (p ->> 'every_days') ~ '^[1-9][0-9]{0,2}$' and (p ->> 'every_days')::int <= 365
       and (p ->> 'first_due') ~ '^\d{4}-\d{2}-\d{2}$', false) then
    raise exception 'The payment plan is not valid.' using errcode = '22023';
  end if;
  if p is not null then
    perform (p ->> 'first_due')::date; -- a real day
  end if;
  p := new.repeat_plan;
  if p is not null and not coalesce(
       jsonb_typeof(p) = 'object'
       and (select array_agg(k order by k) from jsonb_object_keys(p) k) <@ array['ends_on', 'frequency', 'interval', 'max_count', 'send_days_before']
       and p ->> 'frequency' in ('weekly', 'monthly', 'yearly', 'every_n_days')
       and (p ->> 'interval') ~ '^[1-9][0-9]{0,2}$' and (p ->> 'interval')::int <= 365
       and (p ->> 'send_days_before') ~ '^[0-9]{1,2}$' and (p ->> 'send_days_before')::int <= 60
       and (coalesce(jsonb_typeof(p -> 'max_count'), 'null') = 'null' or ((p ->> 'max_count') ~ '^[1-9][0-9]{0,2}$' and (p ->> 'max_count')::int between 2 and 120))
       and (coalesce(jsonb_typeof(p -> 'ends_on'), 'null') = 'null' or (p ->> 'ends_on') ~ '^\d{4}-\d{2}-\d{2}$'), false) then
    raise exception 'The repeat is not valid.' using errcode = '22023';
  end if;
  if p ? 'ends_on' and jsonb_typeof(p -> 'ends_on') = 'string' then
    perform (p ->> 'ends_on')::date;
  end if;
  if (new.split_plan is not null or new.repeat_plan is not null)
     and (new.kind <> 'invoice' or new.installment_of is not null or new.parent_invoice_id is not null or new.recurring_invoice_id is not null) then
    raise exception 'Only an invoice of its own can be split or repeated.' using errcode = '22023';
  end if;
  if new.repeat_plan is not null and new.deal_fee_id is not null then
    raise exception 'A fee invoice is not repeated.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.invoices_plan_guard() from public, anon, authenticated, service_role;
create trigger invoices_plan_guard before insert or update of split_plan, repeat_plan on public.invoices
  for each row execute function private.invoices_plan_guard();

-- The installments of a total (splitInstallments in src/lib/payments/schedule.ts): the deposit (its percent of the total, half up) due on
-- first_due, then `count` payments of the rest, split evenly with the remainder on the last, every_days apart.
create function private.installment_rows(p_total bigint, p_plan jsonb)
returns table (seq int, due_on date, amount_cents bigint)
language sql immutable set search_path = ''
as $$
  with v as (
    select (p_plan ->> 'count')::int as n, (p_plan ->> 'every_days')::int as days, (p_plan ->> 'first_due')::date as first,
           (p_total * (p_plan ->> 'deposit_bp')::bigint + 5000) / 10000 as deposit
  ), r as (
    select v.*, p_total - coalesce(v.deposit, 0) as rest from v
  )
  select 1, r.first, r.deposit from r where r.deposit is not null
  union all
  select k + (r.deposit is not null)::int, r.first + r.days * (k - (r.deposit is null)::int),
         case when k = r.n then r.rest - (r.rest / r.n) * (r.n - 1) else r.rest / r.n end
  from r cross join generate_series(1, r.n) k
  order by 1;
$$;
revoke execute on function private.installment_rows(bigint, jsonb) from public, anon, authenticated, service_role;

-- Split a draft into its installments, when it is sent (the app calls it in the member's own session, then makes each installment at the
-- provider and sends the parent's link). Money rule: a member who reaches the client's invoices (has_client_access, payment_reader_ids),
-- else 42501 "client not found". Only a draft with a split plan and no payment; a second call answers the installments already made.
-- Each installment: one line ("Deposit on INV-0012", "Payment 2 of 3 on INV-0012"), not taxed, the parent's contact, provider, title and
-- terms, its own due date; no deal (the parent carries it: the deal moves once, when the parent is paid). The parent loses its own due
-- date and is marked tried at the provider, so it is no longer changed (its installments may already be at the provider).
create function public.invoice_installments_make(p_invoice_id bigint) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
  v_n int;
  v_made int;
begin
  select * into i from public.invoices x where x.id = p_invoice_id;
  if not found or not private.has_client_access(i.client_id) or not i.client_id = any (array(select private.payment_reader_ids())) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  select * into i from public.invoices x where x.id = p_invoice_id for update;
  select count(*) into v_made from public.invoices x where x.client_id = i.client_id and x.installment_of = i.id;
  if v_made > 0 then
    return v_made;
  end if;
  if i.split_plan is null or i.status <> 'draft' or i.kind <> 'invoice' then
    raise exception 'Only a draft with a payment plan is split.' using errcode = '22023';
  end if;
  if exists (select 1 from public.payments p where p.client_id = i.client_id and p.invoice_id = i.id) then
    raise exception 'This invoice has a payment on it, so it cannot be split.' using errcode = '22023';
  end if;
  if exists (select 1 from private.installment_rows(i.total_cents, i.split_plan) r where r.amount_cents < 1) then
    raise exception 'Each payment must be at least $0.01. Use fewer payments.' using errcode = '22023';
  end if;
  select count(*) into v_n from private.installment_rows(i.total_cents, i.split_plan);
  insert into public.invoices (client_id, contact_id, provider, status, kind, total_cents, subtotal_cents, lines, description, title, terms,
                               due_on, installment_of, installment_seq, created_by)
  select i.client_id, i.contact_id, i.provider, 'draft', 'invoice', r.amount_cents, r.amount_cents,
         jsonb_build_array(jsonb_build_object('description', w.words, 'quantity', 1, 'unit_cents', r.amount_cents, 'taxable', false)),
         w.words, i.title, i.terms, r.due_on, i.id, r.seq, auth.uid()
  from private.installment_rows(i.total_cents, i.split_plan) r
  cross join lateral (select case when r.seq = 1 and i.split_plan ? 'deposit_bp' then format('Deposit on %s', i.number) else format('Payment %s of %s on %s', r.seq, v_n, i.number) end as words) w;
  update public.invoices x set due_on = null, provider_tried_at = coalesce(x.provider_tried_at, now()) where x.id = i.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = i.client_id), i.client_id, 'invoice.split', 'invoice',
                        i.id::text, null, jsonb_build_object('installments', v_n), auth.uid());
  return v_n;
end;
$$;
revoke execute on function public.invoice_installments_make(bigint) from public, anon, service_role;
grant execute on function public.invoice_installments_make(bigint) to authenticated;

-- A parent with installments takes no payment of its own: each payment is recorded on one of its installments.
create function private.payments_installment_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.invoice_id is not null
     and exists (select 1 from public.invoices x where x.client_id = new.client_id and x.installment_of = new.invoice_id) then
    raise exception 'This invoice is paid in parts. Record the payment on one of its payments.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.payments_installment_guard() from public, anon, authenticated, service_role;
create trigger payments_installment_guard before insert or update of invoice_id on public.payments
  for each row execute function private.payments_installment_guard();

-- An installment's payment moves its parent: the parent's amount paid is what its installments (not void) have taken; it is paid only
-- when every one of them is, part paid when any money came in, else open (or draft). When it becomes paid: its funding fee line is marked
-- paid on the full paid fee (capped at the fee invoice's total: an overpaid installment is not commission), its open deal moves to the won
-- stage as payment_effects moves it (newest body 20261014070602: never a funding pipeline, CR024 stays quiet, a status-only client's
-- value is left alone), and invoice.paid is emitted for it. Neither refusal ever rolls the payment back.
create function private.installments_sync() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_parent public.invoices;
  v_paid bigint;
  v_open int;
  v_count int;
  v_status text;
  v_deal public.opportunities;
  v_won bigint;
  v_status_only boolean;
begin
  select * into v_parent from public.invoices x where x.client_id = new.client_id and x.id = new.installment_of for update;
  if not found or v_parent.status in ('void', 'uncollectible') then
    return null;
  end if;
  select coalesce(sum(x.amount_paid_cents), 0), count(*) filter (where x.status <> 'paid'), count(*)
  into v_paid, v_open, v_count
  from public.invoices x where x.client_id = v_parent.client_id and x.installment_of = v_parent.id and x.status <> 'void';
  v_status := case when v_count > 0 and v_open = 0 then 'paid' when v_paid > 0 then 'partially_paid' when v_parent.status = 'draft' then 'draft' else 'open' end;
  update public.invoices x
  set amount_paid_cents = v_paid, status = v_status, paid_at = case when v_status = 'paid' then coalesce(x.paid_at, now()) end
  where x.id = v_parent.id and (x.amount_paid_cents, x.status) is distinct from (v_paid, v_status);
  if v_status <> 'paid' or v_parent.status = 'paid' then
    return null;
  end if;

  begin
    update public.deal_fees f
    set status = 'paid', paid_cents = least(v_paid, v_parent.total_cents - v_parent.tax_cents),
        paid_on = (now() at time zone (select c.timezone from public.clients c where c.id = v_parent.client_id))::date
    where f.client_id = v_parent.client_id and f.invoice_id = v_parent.id and f.status = 'invoiced';
  exception when others then
    raise warning 'installments_sync: the fee line of invoice % was not marked paid (%)', v_parent.id, sqlstate;
  end;

  if v_parent.opportunity_id is not null then
    v_status_only := exists (select 1 from public.clients c where c.id = v_parent.client_id and c.pack_key in ('funding', 'credit-repair'));
    select * into v_deal from public.opportunities o where o.client_id = v_parent.client_id and o.id = v_parent.opportunity_id for update;
    if v_deal.status = 'open'
       and not exists (select 1 from public.pipelines pl where pl.id = v_deal.pipeline_id and pl.key in ('business_funding', 'personal_funding')) then
      select s.id into v_won from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.kind = 'won' order by s.position, s.id limit 1;
      if v_won is not null then
        begin
          update public.opportunities o
          set stage_id = v_won, status = 'won', closed_at = now(),
              value_cents = case when v_status_only then o.value_cents else (select coalesce(sum(x.amount_paid_cents), 0) from public.invoices x where x.client_id = v_parent.client_id and x.opportunity_id = v_deal.id and x.status = 'paid') end
          where o.id = v_deal.id;
          insert into public.activities (client_id, contact_id, opportunity_id, type, body)
          values (v_parent.client_id, v_deal.contact_id, v_deal.id, 'stage_change', jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_won));
        exception when others then
          if sqlstate <> 'CR024' then
            raise warning 'installments_sync: the deal % was not moved (%)', v_deal.id, sqlstate;
          end if;
        end;
      end if;
    end if;
  end if;

  perform private.engine_emit(v_parent.client_id, 'invoice.paid', 'invoice', v_parent.id, v_parent.contact_id,
                              jsonb_build_object('match', jsonb_build_object('provider', v_parent.provider, 'kind', v_parent.kind)));
  return null;
end;
$$;
revoke execute on function private.installments_sync() from public, anon, authenticated, service_role;
create trigger installments_sync after update of status, amount_paid_cents on public.invoices
  for each row when (new.installment_of is not null) execute function private.installments_sync();

-- ---------------------------------------------------------------- repeating invoices

create table public.recurring_invoices (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  source_invoice_id bigint,
  title text check (char_length(btrim(title)) between 1 and 60),
  terms text check (char_length(btrim(terms)) between 1 and 2000),
  description text not null check (char_length(description) between 1 and 200),
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) between 1 and 100),
  tax_inclusive boolean not null default false,
  -- the money parts as the server worked them out (subtotal_cents, discount, discount_cents, coupon_cents, taxes, tax_cents, total_cents);
  -- private.invoices_money_guard checks each invoice made from them
  money jsonb not null check (jsonb_typeof(money) = 'object'),
  money_coupon jsonb check (money_coupon is null or jsonb_typeof(money_coupon) = 'object'),
  coupon_id bigint,
  coupon_code text check (char_length(coupon_code) between 1 and 30),
  coupon_until date, -- an invoice due before this day takes the coupon (its duration: none after the first, months, or forever = infinity)
  frequency text not null check (frequency in ('weekly', 'monthly', 'yearly', 'every_n_days')),
  interval int not null check (interval between 1 and 365),
  anchor_on date not null,
  ends_on date,
  max_count int check (max_count between 2 and 120),
  issued_count int not null default 1 check (issued_count >= 1),
  send_days_before int not null default 0 check (send_days_before between 0 and 60),
  next_issue_on date not null,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  check ((money_coupon is null) = (coupon_until is null)),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade,
  foreign key (client_id, source_invoice_id) references public.invoices (client_id, id) on delete set null (source_invoice_id),
  foreign key (client_id, coupon_id) references public.coupons (client_id, id) on delete set null (coupon_id)
);
create index recurring_invoices_due_idx on public.recurring_invoices (next_issue_on) where active;
create index recurring_invoices_contact_idx on public.recurring_invoices (client_id, contact_id);
create index recurring_invoices_coupon_idx on public.recurring_invoices (client_id, coupon_id) where coupon_id is not null;
create unique index recurring_invoices_source_key on public.recurring_invoices (client_id, source_invoice_id); -- one rule per invoice that started it (nulls distinct)
create trigger set_updated_at before update on public.recurring_invoices for each row execute function private.set_updated_at();
create trigger reject_sensitive_lines before insert or update of lines on public.recurring_invoices
  for each row execute function private.reject_sensitive('lines');
create trigger reject_sensitive_terms before insert or update of terms on public.recurring_invoices
  for each row execute function private.reject_sensitive('terms');
create trigger audit_money after insert or update or delete on public.recurring_invoices
  for each row execute function private.audit_money('active', 'frequency', 'interval', 'anchor_on', 'ends_on', 'max_count', 'send_days_before',
                                                   'next_issue_on', 'issued_count', 'coupon_id', 'coupon_until');

alter table public.recurring_invoices enable row level security;
revoke all on public.recurring_invoices from anon, authenticated, service_role;
grant select on public.recurring_invoices to authenticated;
grant select, insert, update, delete on public.recurring_invoices to service_role;
create policy recurring_invoices_select on public.recurring_invoices for select to authenticated
  using (client_id = any (array(select private.payment_reader_ids())));

alter table public.invoices add constraint invoices_recurring_fkey foreign key (client_id, recurring_invoice_id)
  references public.recurring_invoices (client_id, id) on delete set null (recurring_invoice_id);
create unique index invoices_recurring_key on public.invoices (client_id, recurring_invoice_id, recurring_seq) where recurring_invoice_id is not null;

-- The n-th date of a rule (n = 0 is the anchor), counted from the anchor each time (issueDate in src/lib/payments/schedule.ts): a monthly
-- rule on the 31st falls on each month's last day.
create function private.recurring_date(p_frequency text, p_interval int, p_anchor date, p_n int) returns date
language sql immutable set search_path = ''
as $$
  select case p_frequency
           when 'weekly' then p_anchor + 7 * p_interval * p_n
           when 'every_n_days' then p_anchor + p_interval * p_n
           when 'monthly' then (p_anchor + make_interval(months => p_interval * p_n))::date
           else (p_anchor + make_interval(years => p_interval * p_n))::date end;
$$;
revoke execute on function private.recurring_date(text, int, date, int) from public, anon, authenticated, service_role;

-- The invoices the engine sends on their own (a repeating invoice's next one): claimed with a 2-minute lease, tried up to 3 times.
create table private.invoice_send_queue (
  invoice_id bigint primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  tries int not null default 0,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  foreign key (client_id, invoice_id) references public.invoices (client_id, id) on delete cascade
);

-- Hourly: each active rule whose next invoice is due to be sent on the client's local date (next_issue_on less send_days_before), of a
-- client not in Deleted, makes that invoice as a draft (its money parts, with the coupon while it lasts), queues it for the engine to
-- send (a coupon deleted since is left off), emits invoice.created (no amount), counts it, moves next_issue_on to the rule's next date and stops after max_count invoices or
-- past ends_on. The rules are claimed first (EN190: a materialized CTE that picks and locks at most p_limit, skip locked, so an overlapping
-- run takes others); the invoice is unique per (rule, seq), so a period is never issued twice. One rule's failure stops that rule and tells
-- its owners and admins; the run goes on.
create function private.recurring_invoice_sweep(p_limit int default 100) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  m jsonb;
  v_id bigint;
  v_number text;
  v_seq int;
  v_next date;
  v_n int := 0;
  v_user uuid;
begin
  for r in
    with claimed as materialized (
      select ri.id
      from public.recurring_invoices ri
      join public.clients c on c.id = ri.client_id
      where ri.active and c.deleted_at is null and ri.next_issue_on - ri.send_days_before <= (now() at time zone c.timezone)::date
      order by ri.next_issue_on, ri.id
      limit greatest(coalesce(p_limit, 0), 0)
      for update of ri skip locked
    )
    select ri.*, s.default_provider
    from public.recurring_invoices ri
    left join public.payment_settings s on s.client_id = ri.client_id
    where ri.id in (select id from claimed)
    order by ri.next_issue_on, ri.id
  loop
    begin
      v_seq := r.issued_count + 1;
      m := case when r.money_coupon is not null and r.coupon_id is not null and r.next_issue_on < r.coupon_until then r.money_coupon else r.money end;
      v_id := null;
      insert into public.invoices (client_id, contact_id, provider, status, kind, lines, subtotal_cents, discount, discount_cents, coupon_id, coupon_code,
                                   coupon_cents, taxes, tax_cents, tax_inclusive, total_cents, description, title, terms, due_on,
                                   recurring_invoice_id, recurring_seq)
      values (r.client_id, r.contact_id, coalesce(r.default_provider, 'manual'), 'draft', 'invoice', r.lines, (m ->> 'subtotal_cents')::bigint,
              nullif(m -> 'discount', 'null'::jsonb), (m ->> 'discount_cents')::bigint, case when (m ->> 'coupon_cents')::bigint > 0 then r.coupon_id end,
              case when (m ->> 'coupon_cents')::bigint > 0 then r.coupon_code end, (m ->> 'coupon_cents')::bigint, m -> 'taxes',
              (m ->> 'tax_cents')::bigint, r.tax_inclusive, (m ->> 'total_cents')::bigint, r.description, r.title, r.terms, r.next_issue_on,
              r.id, v_seq)
      on conflict (client_id, recurring_invoice_id, recurring_seq) where recurring_invoice_id is not null do nothing
      returning id, number into v_id, v_number;
      if v_id is not null then
        insert into private.invoice_send_queue (invoice_id, client_id) values (v_id, r.client_id);
        perform private.engine_emit(r.client_id, 'invoice.created', 'invoice', v_id, r.contact_id, '{"match": {"kind": "invoice"}}'::jsonb);
      end if;
      v_next := private.recurring_date(r.frequency, r.interval, r.anchor_on, v_seq);
      update public.recurring_invoices ri
      set issued_count = v_seq, next_issue_on = v_next,
          active = not ((ri.max_count is not null and v_seq >= ri.max_count) or (ri.ends_on is not null and v_next > ri.ends_on))
      where ri.id = r.id;
      v_n := v_n + 1;
    exception when others then
      raise warning 'recurring_invoice_sweep: rule % was stopped (%)', r.id, sqlstate;
      update public.recurring_invoices ri set active = false where ri.id = r.id;
      for v_user in select u from public.engine_owners_and_admins(r.client_id) u loop
        perform public.notification_add(r.client_id, v_user, 'A repeating invoice could not make its next invoice, so it was stopped',
                                         format('/clients/%s/contacts/%s', r.client_id, r.contact_id), 'recurring-stopped:' || r.id || ':' || v_user);
      end loop;
    end;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.recurring_invoice_sweep(int) from public, anon, authenticated, service_role;

select cron.schedule('recurring-invoices', '11 * * * *', 'select private.recurring_invoice_sweep()');

-- The engine's claim on the invoices to send (service role): at most p_limit whose lease ran out, each leased for 2 minutes and counted as
-- a try (EN190's claim pattern).
create function public.invoice_send_claim(p_limit int) returns table (client_id bigint, invoice_id bigint, tries int)
language sql security definer set search_path = ''
as $$
  with claimed as materialized (
    select q.invoice_id from private.invoice_send_queue q
    where q.lease_until is null or q.lease_until < now()
    order by q.created_at, q.invoice_id
    limit greatest(coalesce(p_limit, 0), 0)
    for update skip locked
  )
  update private.invoice_send_queue q set lease_until = now() + interval '2 minutes', tries = q.tries + 1
  from claimed where q.invoice_id = claimed.invoice_id
  returning q.client_id, q.invoice_id, q.tries;
$$;
revoke execute on function public.invoice_send_claim(int) from public, anon, authenticated;
grant execute on function public.invoice_send_claim(int) to service_role;

-- Done with a queued invoice (service role): sent, or given up (p_failed: its owners and admins are told to send it themselves, with no
-- amount). p_retry_at: not done, tried again at that time (a closed day held it).
create function public.invoice_send_done(p_client_id bigint, p_invoice_id bigint, p_failed boolean, p_retry_at timestamptz default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
  v_user uuid;
begin
  if p_retry_at is not null then
    update private.invoice_send_queue q set lease_until = p_retry_at, tries = 0 where q.client_id = p_client_id and q.invoice_id = p_invoice_id;
    return;
  end if;
  delete from private.invoice_send_queue q where q.client_id = p_client_id and q.invoice_id = p_invoice_id;
  if p_failed then
    select * into i from public.invoices x where x.client_id = p_client_id and x.id = p_invoice_id;
    for v_user in select u from public.engine_owners_and_admins(p_client_id) u loop
      perform public.notification_add(p_client_id, v_user, format('Repeating invoice %s was not sent. Open it to send it yourself', i.number),
                                       case when i.contact_id is null then format('/clients/%s/invoices', p_client_id) else format('/clients/%s/contacts/%s', p_client_id, i.contact_id) end,
                                       'invoice-not-sent:' || p_invoice_id || ':' || v_user);
    end loop;
  end if;
end;
$$;
revoke execute on function public.invoice_send_done(bigint, bigint, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.invoice_send_done(bigint, bigint, boolean, timestamptz) to service_role;

-- ---------------------------------------------------------------- the Invoices page's totals

-- As in 20261014070602_invoices_run.sql, except: a parent with installments is left out (its installments are counted instead).
create or replace function public.invoice_totals(p_client_id bigint, p_from date, p_to date)
returns table (status text, invoices bigint, cents bigint)
language sql stable security invoker set search_path = ''
as $$
  with base as (
    select i.status as s, i.total_cents, i.amount_paid_cents, i.due_on, (now() at time zone c.timezone)::date as today
    from public.invoices i
    join public.clients c on c.id = i.client_id
    where i.client_id = p_client_id and i.kind in ('invoice', 'payment_link')
      and not exists (select 1 from public.invoices x where x.client_id = i.client_id and x.installment_of = i.id)
      and (p_from is null or (i.created_at at time zone c.timezone)::date >= p_from)
      and (p_to is null or (i.created_at at time zone c.timezone)::date <= p_to)
  ), sorted as (
    select case when b.s = 'draft' then 'draft'
                when b.s in ('open', 'partially_paid') and b.due_on < b.today then 'overdue'
                when b.s in ('open', 'partially_paid') then 'due' end as bucket,
           case when b.s = 'draft' then b.total_cents else b.total_cents - b.amount_paid_cents end as cents
    from base b
    union all
    select 'received', b.amount_paid_cents from base b where b.amount_paid_cents > 0
  )
  select k.status, count(x.bucket), coalesce(sum(x.cents), 0)::bigint
  from (values ('draft'), ('due'), ('overdue'), ('received')) k (status)
  left join sorted x on x.bucket = k.status
  group by k.status;
$$;
revoke execute on function public.invoice_totals(bigint, date, date) from public, anon;
grant execute on function public.invoice_totals(bigint, date, date) to authenticated;

-- ---------------------------------------------------------------- the customer's page

-- As in 20261015062201_invoice_money.sql, except: late_fee, the client's late-fee policy (without since) when it applies to this invoice
-- (an invoice of its own or an installment, sent at or after the policy took effect, not itself a late fee: Task 34b carry); installments,
-- a parent's payments (each one's label, amount, due date, status and Pay link while it is open); installment, an installment's place in
-- its plan (the parent's number, its number and how many there are).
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
  v_late jsonb;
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

  if s.late_fee is not null and i.parent_invoice_id is null and i.due_on is not null and i.sent_at is not null
     and i.sent_at >= (s.late_fee ->> 'since')::timestamptz then
    v_late := s.late_fee - 'since';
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
    'late_fee', v_late,
    'installments', (select jsonb_agg(jsonb_build_object('label', x.description, 'number', x.number, 'due_on', x.due_on, 'amount_cents', x.total_cents,
                                                         'paid_cents', x.amount_paid_cents, 'status', x.status,
                                                         'pay_url', case when x.status in ('open', 'partially_paid') and x.hosted_url ~ '^https://' then x.hosted_url end)
                                      order by x.installment_seq)
                     from public.invoices x where x.client_id = i.client_id and x.installment_of = i.id and x.status <> 'draft'),
    'installment', (select jsonb_build_object('parent_number', p.number, 'seq', i.installment_seq,
                                              'count', (select count(*) from public.invoices x where x.client_id = i.client_id and x.installment_of = p.id))
                    from public.invoices p where p.client_id = i.client_id and p.id = i.installment_of),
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
