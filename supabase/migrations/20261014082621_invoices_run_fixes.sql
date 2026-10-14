-- Engine Task 34a fix round 1 (review of fabbd47..86fba10; Ruling EN191). 20261014070602_invoices_run.sql stays as committed.
--  * I1: a funding fee is always billable again once its invoice is void, and never twice.
--    - invoices.deal_fee_id names the fee line an invoice bills (composite FK, set null; backfilled from deal_fees.invoice_id); the app's
--      copy of a fee's invoice goes through fee_invoice, so it stays the fee's.
--    - public.fee_invoice re-created from its newest body (20261014070602): a fee line is invoiced again only when its own invoice is void;
--      a line billed in another tool (a typed invoice reference and no invoice here) is refused, whatever its status; a void line too.
--    - public.invoice_remove_draft re-created from its newest body (20261014070602): a draft that bills a fee is not removed (Void it
--      instead), so a fee never points at nothing with an old number.
--  * M7: public.invoice_view re-created from its newest body (20261014070602): a voided invoice's page has only its status and the
--    business name; no customer details, lines or totals; nothing is recorded for it.
--  * M4 (a comment only): 20261014070602's comment says private.redact_text was re-created from 20261012201958_email_and_alerts.sql, but
--    the body it copied is the newer one in 20261013144804_signing.sql (it already holds the /s/ lines). The body is right; only that
--    provenance comment was wrong.
-- Grants restated; same signatures, so no overloads.

-- ---------------------------------------------------------------- I1: which fee an invoice bills

alter table public.invoices add column deal_fee_id bigint;
alter table public.invoices add constraint invoices_deal_fee_fkey foreign key (client_id, deal_fee_id)
  references public.deal_fees (client_id, id) on delete set null (deal_fee_id);
create index invoices_deal_fee_idx on public.invoices (client_id, deal_fee_id);
comment on column public.invoices.deal_fee_id is 'The funding fee line this invoice bills (fee_invoice, EN191). A copy of it is made by fee_invoice, so it stays the fee''s.';
update public.invoices i set deal_fee_id = f.id from public.deal_fees f where f.client_id = i.client_id and f.invoice_id = i.id;

-- As in 20261014070602_invoices_run.sql, except: invoiced again only when its own invoice is void; a reference typed from another tool or a
-- void line is refused; the new invoice names its fee line.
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


-- As in 20261014070602_invoices_run.sql, except that a draft that bills a fee is refused (Void it instead).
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
  delete from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'invoice.remove', 'invoice',
                        p_invoice_id::text, null, null, p_actor);
  return true;
end;
$$;
revoke execute on function public.invoice_remove_draft(bigint, bigint, uuid) from public, anon, authenticated;
grant execute on function public.invoice_remove_draft(bigint, bigint, uuid) to service_role;


-- As in 20261014070602_invoices_run.sql, except that a voided invoice answers its status and the business name only (M7).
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
    'lines', jsonb_build_array(jsonb_build_object('description', coalesce(i.description, 'Invoice'), 'quantity', 1, 'unit_cents', i.total_cents,
                                                  'amount_cents', i.total_cents)),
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
