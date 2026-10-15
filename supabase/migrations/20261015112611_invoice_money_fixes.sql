-- Engine Task 34b fix round 1 (task-34b-review.md, fix-round list 1-5). 20261015062201_invoice_money.sql stays as committed.
--  * I-1: a late-fee policy applies only to invoices sent after it took effect. private.payment_settings_money_guard (newest body:
--    20261015062201) stamps late_fee.since (the server's now()) when a policy is turned on or its terms change, and keeps it when only
--    the tax rates change; a member never sets it. private.invoice_late_fees (newest body: 20261015062201) takes only invoices whose
--    sent_at is at or after since. The policies saved before this migration get since = now() (no invoice sent before today is charged).
--  * M-3: in the same function, one invoice's failure (a guard, a bad row) is said as a warning and the run goes on for the others.
--  * I-2: public.invoice_remove_draft (newest body: 20261014082621) refuses a late fee's draft: removing it would let the next run make it
--    again (its step number frees up), so it is voided instead and never charged again.
--  * I-4: private.invoices_money_guard (newest body: 20261015062201) refuses tax on an invoice that bills a funding fee (deal_fee_id): its
--    payment becomes the fee's paid amount, which the partner commission is worked out from, and tax is not fee revenue.
-- Grants restated; same signatures, so no overloads.

-- ---------------------------------------------------------------- I-1: late_fee.since

-- As in 20261015062201_invoice_money.sql, except: late_fee may hold since, and the server sets it (now() when the policy is new or its
-- terms changed, else the one it had).
create or replace function private.payment_settings_money_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  p jsonb := new.late_fee - 'since';
  v_old jsonb;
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
  -- I-1: since, set here only
  if p is not null then
    if tg_op = 'UPDATE' then
      v_old := old.late_fee;
    end if;
    if v_old is not null and v_old ? 'since' and (v_old - 'since') = p then
      new.late_fee := p || jsonb_build_object('since', v_old -> 'since');
    else
      new.late_fee := p || jsonb_build_object('since', to_jsonb(now()));
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.payment_settings_money_guard() from public, anon, authenticated, service_role;

-- the policies saved before this migration: since = now()
update public.payment_settings s set late_fee = s.late_fee where s.late_fee is not null;

-- As in 20261015062201_invoice_money.sql, except: only invoices sent at or after the policy's since (I-1), and one invoice's failure is a
-- warning, not the end of the run (M-3).
create or replace function private.invoice_late_fees(p_limit int default 200) returns int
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
  v_link text;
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
      and i.sent_at is not null and i.sent_at >= (s.late_fee ->> 'since')::timestamptz
    order by i.id
  loop
    exit when v_n >= greatest(coalesce(p_limit, 0), 0);
    begin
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
      v_link := format('/clients/%s/invoices', r.client_id);
      if r.contact_id is not null then
        v_link := format('/clients/%s/contacts/%s', r.client_id, r.contact_id);
      end if;
      for v_user in select u from public.engine_owners_and_admins(r.client_id) u loop
        perform public.notification_add(r.client_id, v_user, format('Late fee %s on %s is ready to send', v_number, coalesce(r.number, 'an invoice')),
                                         v_link, 'late-fee:' || v_id || ':' || v_user);
      end loop;
    exception when others then
      raise warning 'invoice_late_fees: invoice % was skipped (%)', r.id, sqlstate;
    end;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.invoice_late_fees(int) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- I-2: a late fee's draft is voided, not removed

-- As in 20261014082621_invoices_run_fixes.sql, except that a late fee's draft is refused too (Void it instead).
create or replace function public.invoice_remove_draft(p_client_id bigint, p_invoice_id bigint, p_actor uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
begin
  select i.status into v_status from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id for update;
  if not found then
    return false;
  end if;
  if v_status <> 'draft' or exists (select 1 from public.payments p where p.client_id = p_client_id and p.invoice_id = p_invoice_id) then
    raise exception 'Only a draft with no payment can be removed.' using errcode = '22023';
  end if;
  -- EN191 (review I1): a fee's draft is voided instead, so the fee line keeps a true record and can be invoiced again
  if exists (select 1 from public.deal_fees f where f.client_id = p_client_id and f.invoice_id = p_invoice_id)
     or exists (select 1 from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id and i.deal_fee_id is not null) then
    raise exception 'This draft bills a fee. Void it instead; the fee can then be invoiced again.' using errcode = '22023';
  end if;
  -- Task 34b review I-2: removed, a late fee would be made again at the next run; voided, it is never charged again
  if exists (select 1 from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id and i.parent_invoice_id is not null) then
    raise exception 'This draft is a late fee. Void it instead; it is not charged again.' using errcode = '22023';
  end if;
  delete from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'invoice.remove', 'invoice',
                        p_invoice_id::text, null, null, p_actor);
  return true;
end;
$$;
revoke execute on function public.invoice_remove_draft(bigint, bigint, uuid) from public, anon, authenticated;
grant execute on function public.invoice_remove_draft(bigint, bigint, uuid) to service_role;

-- ---------------------------------------------------------------- I-4: no tax on a fee invoice

-- As in 20261015062201_invoice_money.sql, except: an invoice that bills a funding fee takes no tax.
create or replace function private.invoices_money_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_sub bigint;
  v_tax bigint;
  v_added bigint;
begin
  -- review I-4: the fee's paid amount (and the partner's commission on it) must never hold tax
  if new.deal_fee_id is not null and (new.tax_cents > 0 or jsonb_array_length(new.taxes) > 0) then
    raise exception 'A fee invoice is not taxed.' using errcode = '22023';
  end if;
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
