-- Engine Task 35 fix round 1 (task-35-review.md M-1, M-2). 20261015085339 and 20261015094342 stay as committed.
--  * M-2: private.invoices_plan_guard (newest body: 20261015085339) refuses a repeat sent a whole period or more before it is due (7 days
--    a week, 28 a month, 365 a year, N for every N days): the sweep would otherwise make several periods' invoices at once.
--  * M-1: private.installments_sync (newest body: 20261015085339) voids the invoice when every one of its payments is void and nothing was
--    paid (invoice.voided once), so it never stays open with nothing payable.
--  * M-1: public.invoice_view (newest body: 20261015094342) shows a paid invoice with nothing due, and the part waived (a payment voided
--    after the others were paid) as waived_cents.
-- Grants restated; same signatures, so no overloads. Not re-created: payment_effects, payment_record, send_gate, call_record, health_check.

-- As in 20261015085339_payment_schedules.sql, except: a repeat is sent less than a whole period before it is due (review M-2).
create or replace function private.invoices_plan_guard() returns trigger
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
  -- review M-2: sent a whole period (or more) ahead, the sweep would make several periods' invoices at once
  if p is not null and (p ->> 'send_days_before')::int >= (p ->> 'interval')::int * (case p ->> 'frequency' when 'weekly' then 7 when 'monthly' then 28 when 'yearly' then 365 else 1 end) then
    raise exception 'Send each one less than a whole period before it is due.' using errcode = '22023';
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

-- As in 20261015085339_payment_schedules.sql, except: every payment void and nothing paid voids the invoice (review M-1).
create or replace function private.installments_sync() returns trigger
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
  -- review M-1: every payment void (here or at the provider) and nothing paid: the invoice is void too, and said once
  if v_count = 0 and v_paid = 0 and v_parent.status in ('draft', 'open') then
    update public.invoices x set status = 'void' where x.id = v_parent.id;
    perform private.engine_emit(v_parent.client_id, 'invoice.voided', 'invoice', v_parent.id, v_parent.contact_id,
                                jsonb_build_object('match', jsonb_build_object('provider', v_parent.provider, 'kind', v_parent.kind)));
    return null;
  end if;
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

-- As in 20261015094342_invoice_view_plan_late_fee.sql, except: a paid invoice has nothing due, and the part waived is given (review M-1).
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

  if s.late_fee is not null and i.parent_invoice_id is null and i.sent_at is not null
     and (i.due_on is not null or exists (select 1 from public.invoices x where x.client_id = i.client_id and x.installment_of = i.id))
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
    'due_cents', case when i.status = 'paid' then 0 else greatest(i.total_cents - i.amount_paid_cents, 0) end,
    'waived_cents', case when i.status = 'paid' and i.total_cents > i.amount_paid_cents then i.total_cents - i.amount_paid_cents end,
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
