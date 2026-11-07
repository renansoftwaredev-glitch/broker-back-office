-- Task FX-0 fix round 2 (ruling EN646; the re-review's I1 and M1). Earlier migrations stay as committed. Each changed function is a create
-- or replace from its newest body, keeping its signature, security mode and search_path, with its revokes and grants restated.
--  * I1: the client's page of a fee invoice, or of a part of a split one, names no late fee (invoice_view's late_fee is null for them):
--    no late fee is ever charged on a fee (20261107045117), so the page neither names a charge the fee consent does not, nor promises one
--    that never comes. Every other invoice is as before.
--  * M1: a file accepted closes its checklist task too, so a file sent back by mistake and then accepted leaves the task done.

-- ---------------------------------------------------------------- I1: no late-fee words on a fee

-- As 20261015112614_payment_schedules_fixes.sql, plus the two fee clauses of invoice_late_fees in the late-fee condition.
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
     and i.sent_at >= (s.late_fee ->> 'since')::timestamptz
     -- FX-0 fix round 2 (I1): not a fee invoice, nor a part of one (no late fee is ever charged on a fee)
     and i.deal_fee_id is null
     and not exists (select 1 from public.invoices p where p.client_id = i.client_id and p.id = i.installment_of and p.deal_fee_id is not null) then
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

-- ---------------------------------------------------------------- M1: accepted closes the task too

-- As 20261107045117_funding_fx0_late_fees.sql, except that an accepted file closes the task as a received one does.
create or replace function private.checklist_task_received() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.tasks t
  set done_at = case when new.status <> 'replace' then now() end
  from public.document_links l
  join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id and o.contact_id = l.contact_id
  where l.client_id = new.client_id and l.id = new.link_id
    and t.client_id = l.client_id and t.opportunity_id = l.opportunity_id and t.checklist_stage_id is not null
    and (t.done_at is null) = (new.status <> 'replace')
    and lower(t.title) in (lower('Collect ' || new.title),
                           case when position(': ' in new.title) > 0 then lower(regexp_replace(new.title, '^(.+?): ', '\1: collect ')) end);
  return null;
end;
$$;
revoke execute on function private.checklist_task_received() from public, anon, authenticated, service_role;

drop trigger checklist_task_received on public.document_requests;
create trigger checklist_task_received after update of status on public.document_requests
  for each row when (new.kind = 'document' and new.status in ('received', 'accepted', 'replace') and old.status is distinct from new.status)
  execute function private.checklist_task_received();
