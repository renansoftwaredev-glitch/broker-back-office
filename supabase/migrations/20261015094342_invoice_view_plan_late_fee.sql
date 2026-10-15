-- Engine Task 35 design round: an invoice paid in parts has no due date of its own, so its page left out the late-fee policy; its payments
-- each take a late fee when late, so the parent's page says it too.
-- public.invoice_view re-created from its newest body (20261015085339_payment_schedules.sql); the only change is that condition. Grants
-- restated; same signature, so no overload.

-- As in 20261015085339_payment_schedules.sql, except: late_fee is also given for a parent with installments (it has no due date).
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
