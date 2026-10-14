-- Engine Task 34a, "Invoices you can run" (Ruling EN188; ghl-gaps #2-#7, #11; Task 24, 26 and 38 carries).
--  * payment_settings gains the invoice defaults (#6, #7): invoice_prefix ('INV-'; only future numbers, EN169), invoice_due_days,
--    invoice_title, invoice_terms, and the business details shown on an invoice (business_name, business_address, business_phone,
--    logo_url; each empty falls back to the client's name and its first location). Owners and admins write them (column grants, the
--    existing admin policies); invoice_terms refuses a sensitive number (CR020).
--  * private.invoice_number re-created from its newest body (20261014020655_invoice_sweep.sql): the client's prefix on the same per-client
--    sequence.
--  * invoices gains title and terms (copied from the defaults, editable while a draft), provider_tried_at (the first try at the provider's
--    hosted invoice: the draft is no longer edited, and Stripe's due date is figured from it, Task 26 N1), the /i/ link
--    (link_token_hash, link_issued_at) and the view times (viewed_at, last_viewed_at).
--  * The /i/ token is issued by the server only (EN153/EN154): invoices_guard_token lets the hash change only inside
--    public.invoice_issue_token (service role, its marker); members write no invoice at all.
--  * public.invoice_view (service role, as the signer link's page; ruling 52's anon allow-list is unchanged): the hosted page's data by token, never a draft, never a client in Deleted; p_record (the page's beacon)
--    records the view, emits invoice.viewed and writes a timeline line on the first view (no amount).
--  * public.invoice_void and public.invoice_remove_draft (service role; the app checks the member and voids at the provider first): void
--    an unpaid draft or open invoice (invoice.voided: the sweep and the chaser read open invoices only, and the chaser's goal is
--    invoice.voided), remove a draft (Task 26 N2); both audited.
--  * The funding fee to an invoice (#2): deal_fees.invoice_id; public.fee_invoice (members with the money power, EN10) makes a draft
--    invoice of the fee on the client's default provider for the deal and its contact and marks the fee line invoiced; a fee whose invoice
--    was voided is invoiced again. private.payment_effects re-created from its newest body (20261013233401_payments_fixes.sql): an
--    invoice that becomes paid moves its fee line to paid (paid_on the client's local day, paid_cents the net paid); the deal move's quiet
--    list is CR024 only (Ruling EN160c).
--  * contacts gain address_street, address_city, address_state, address_zip, date_of_birth and website (#11); the invoice page shows
--    the address.
--  * private.redact_text and private.redact_json re-created from their newest bodies (20261012201958_email_and_alerts.sql,
--    20261013144804_signing.sql): an /i/ link is masked as [invoice link] in stored copies (EN14), so staff without the money power never
--    open a funding client's invoice from a stored message.
--  * public.invoice_totals (security invoker, so EN10 holds through payment_reader_ids): the Invoices page's four totals.

-- ---------------------------------------------------------------- invoice defaults (#6, #7)

alter table public.payment_settings
  add column invoice_prefix text not null default 'INV-' check (invoice_prefix ~ '^[A-Z0-9-]{1,12}$'),
  add column invoice_due_days int not null default 30 check (invoice_due_days between 0 and 365),
  add column invoice_title text not null default 'Invoice' check (char_length(btrim(invoice_title)) between 1 and 60),
  add column invoice_terms text check (char_length(btrim(invoice_terms)) between 1 and 2000),
  add column business_name text check (char_length(btrim(business_name)) between 1 and 120),
  add column business_address text check (char_length(btrim(business_address)) between 1 and 300),
  add column business_phone text check (char_length(btrim(business_phone)) between 1 and 40),
  add column logo_url text check (logo_url ~ '^https://[^[:space:]]+$' and char_length(logo_url) <= 2048);

create trigger reject_sensitive_terms before insert or update of invoice_terms on public.payment_settings
  for each row execute function private.reject_sensitive('invoice_terms');

grant insert (invoice_prefix, invoice_due_days, invoice_title, invoice_terms, business_name, business_address, business_phone, logo_url),
      update (invoice_prefix, invoice_due_days, invoice_title, invoice_terms, business_name, business_address, business_phone, logo_url)
  on public.payment_settings to authenticated;

-- As in 20261014020655_invoice_sweep.sql, with the client's prefix (#6): a new prefix numbers only future invoices, on the same sequence.
create or replace function private.invoice_number() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_n bigint;
begin
  insert into private.invoice_counters as k (client_id, last_number) values (new.client_id, 1)
  on conflict (client_id) do update set last_number = k.last_number + 1
  returning k.last_number into v_n;
  new.number := coalesce((select s.invoice_prefix from public.payment_settings s where s.client_id = new.client_id), 'INV-') || lpad(v_n::text, 4, '0');
  return new;
end;
$$;
revoke execute on function private.invoice_number() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- invoices: title, terms, the /i/ link, views

alter table public.invoices
  add column title text check (char_length(btrim(title)) between 1 and 60),
  add column terms text check (char_length(btrim(terms)) between 1 and 2000),
  add column provider_tried_at timestamptz,
  add column link_token_hash bytea check (octet_length(link_token_hash) = 32),
  add column link_issued_at timestamptz,
  add column viewed_at timestamptz,
  add column last_viewed_at timestamptz;
create unique index invoices_link_token_key on public.invoices (link_token_hash) where link_token_hash is not null;
comment on column public.invoices.provider_tried_at is 'The first try at the provider''s hosted invoice: the draft is no longer edited, and the provider''s due date is figured from this time (Task 26 N1).';

create trigger reject_sensitive_terms before insert or update of terms on public.invoices
  for each row execute function private.reject_sensitive('terms');
create trigger reject_sensitive_title before insert or update of title on public.invoices
  for each row execute function private.reject_sensitive('title');

-- The /i/ hash is set only inside invoice_issue_token (its marker); an insert never names one. Security definer, owned by postgres.
create function private.invoices_guard_token() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.link_token_hash := null;
    new.link_issued_at := null;
    return new;
  end if;
  if (new.link_token_hash is distinct from old.link_token_hash or new.link_issued_at is distinct from old.link_issued_at)
     and coalesce(current_setting('trifecta.invoice_token', true), '') <> new.id::text then
    raise exception 'An invoice link''s token is issued by the server only.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.invoices_guard_token() from public, anon, authenticated, service_role;
create trigger invoices_guard_token before insert or update on public.invoices
  for each row execute function private.invoices_guard_token();

-- The SHA-256 of a token only the server saw becomes the invoice's link (an earlier token stops working). Kind invoice, not void.
create function public.invoice_issue_token(p_client_id bigint, p_invoice_id bigint, p_token_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  perform set_config('trifecta.invoice_token', p_invoice_id::text, true);
  update public.invoices i set link_token_hash = p_token_hash, link_issued_at = now()
  where i.client_id = p_client_id and i.id = p_invoice_id and i.kind = 'invoice' and i.status <> 'void';
  if not found then
    raise exception 'not an invoice of this client' using errcode = '22023';
  end if;
  perform set_config('trifecta.invoice_token', '', true);
end;
$$;
revoke execute on function public.invoice_issue_token(bigint, bigint, bytea) from public, anon, authenticated;
grant execute on function public.invoice_issue_token(bigint, bigint, bytea) to service_role;

-- ---------------------------------------------------------------- the hosted page (#3)

-- The invoice behind a token, for the page /i/<token> (no user; the page calls it with the service role, as /s/ does). Never a draft, never a client in Deleted. Business details: the settings',
-- else the client's name and its first location's address and phone. The pay button only for an open or part-paid invoice with an
-- https link. p_record (the page's beacon, never the render): the view time; the first view emits invoice.viewed and writes the timeline
-- line "Invoice <number> opened" (no amount); another view within 30 minutes writes nothing.
create function public.invoice_view(p_token text, p_record boolean) returns jsonb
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

-- ---------------------------------------------------------------- void and remove (#5, Task 26 N2)

-- A draft or open invoice with nothing paid becomes void: invoice.voided (the chaser's goal; the sweep reads open invoices only) and an
-- audit row. False when it is already void or not voidable here (paid in part: a payment stays until it is removed or refunded).
-- Service role only: the app checks the member's access and voids at the provider first.
create function public.invoice_void(p_client_id bigint, p_invoice_id bigint, p_actor uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_inv public.invoices;
begin
  update public.invoices i set status = 'void'
  where i.client_id = p_client_id and i.id = p_invoice_id and i.status in ('draft', 'open') and i.amount_paid_cents = 0
  returning * into v_inv;
  if not found then
    return false;
  end if;
  perform private.engine_emit(v_inv.client_id, 'invoice.voided', 'invoice', v_inv.id, v_inv.contact_id,
                              jsonb_build_object('match', jsonb_build_object('provider', v_inv.provider, 'kind', v_inv.kind)));
  perform private.audit((select c.agency_id from public.clients c where c.id = v_inv.client_id), v_inv.client_id, 'invoice.void', 'invoice',
                        v_inv.id::text, null, null, p_actor);
  return true;
end;
$$;
revoke execute on function public.invoice_void(bigint, bigint, uuid) from public, anon, authenticated;
grant execute on function public.invoice_void(bigint, bigint, uuid) to service_role;

-- A draft removed (Task 26 N2: a hosted invoice that never finished, or one not wanted). Its number is not used again. Audited.
create function public.invoice_remove_draft(p_client_id bigint, p_invoice_id bigint, p_actor uuid) returns boolean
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
  delete from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'invoice.remove', 'invoice',
                        p_invoice_id::text, null, null, p_actor);
  return true;
end;
$$;
revoke execute on function public.invoice_remove_draft(bigint, bigint, uuid) from public, anon, authenticated;
grant execute on function public.invoice_remove_draft(bigint, bigint, uuid) to service_role;

-- ---------------------------------------------------------------- the funding fee to an invoice (#2)

alter table public.deal_fees add column invoice_id bigint;
alter table public.deal_fees add constraint deal_fees_invoice_fkey foreign key (client_id, invoice_id)
  references public.invoices (client_id, id) on delete set null (invoice_id);
create index deal_fees_invoice_idx on public.deal_fees (client_id, invoice_id);

-- The fee line becomes a draft invoice on the client's default provider (Manual today), for the deal and its contact: total the fee,
-- "Client fee" as its line, the due date given (else the default due-after days), the title and terms from the defaults. The fee line is
-- marked invoiced with the invoice's number. Members with the money power only (EN10). Once per fee, unless its invoice was voided.
-- The app checks that the default provider can be used before calling (a provider not connected makes no invoice).
create function public.fee_invoice(p_fee_id bigint, p_due_on date) returns bigint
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
  if f.status = 'void' or f.status = 'paid'
     or (f.status = 'invoiced' and exists (select 1 from public.invoices i where i.client_id = f.client_id and i.id = f.invoice_id and i.status <> 'void')) then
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
  insert into public.invoices (client_id, contact_id, opportunity_id, provider, status, kind, total_cents, description, due_on, title, terms, created_by)
  values (f.client_id, v_contact, f.opportunity_id, coalesce(s.default_provider, 'manual'), 'draft', 'invoice', f.amount_cents, 'Client fee',
          coalesce(p_due_on, (now() at time zone v_tz)::date + coalesce(s.invoice_due_days, 30)), s.invoice_title, s.invoice_terms, (select auth.uid()))
  returning id, number into v_id, v_number;
  update public.deal_fees x
  set status = 'invoiced', invoice_id = v_id, invoice_ref = v_number, invoiced_on = (now() at time zone v_tz)::date
  where x.id = f.id;
  return v_id;
end;
$$;
revoke execute on function public.fee_invoice(bigint, date) from public, anon, service_role;
grant execute on function public.fee_invoice(bigint, date) to authenticated;

-- As in 20261013233401_payments_fixes.sql, except: an invoice that becomes paid moves its fee line (deal_fees.invoice_id) to paid, in a
-- subtransaction that never rolls the payment back; the deal move's quiet list is CR024 only (EN160c).
create or replace function private.payment_effects(p_payment_id bigint, p_old_status text, p_old_refunded bigint, p_actor uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  p public.payments;
  v_inv public.invoices;
  v_paid bigint;
  v_status text;
  v_became_paid boolean := false;
  v_counted constant text[] := array['succeeded', 'partially_refunded', 'refunded'];
  v_newly boolean;
  v_deal public.opportunities;
  v_won bigint;
  v_subject text;
  v_payload jsonb;
  v_status_only boolean;
begin
  select * into p from public.payments x where x.id = p_payment_id;
  v_newly := p.status = any (v_counted) and (p_old_status is null or not p_old_status = any (v_counted));
  v_status_only := exists (select 1 from public.clients c where c.id = p.client_id and c.pack_key in ('funding', 'credit-repair'));

  if p.invoice_id is not null then
    select * into v_inv from public.invoices i where i.client_id = p.client_id and i.id = p.invoice_id for update;
    if v_inv.status in ('draft', 'open', 'partially_paid', 'paid') then
      select coalesce(sum(x.amount_cents - x.refunded_cents), 0) into v_paid
      from public.payments x where x.client_id = p.client_id and x.invoice_id = v_inv.id and x.status = any (v_counted);
      v_status := case when v_paid > 0 and v_paid >= v_inv.total_cents then 'paid'
                       when v_paid > 0 then 'partially_paid'
                       when v_inv.status = 'draft' then 'draft'
                       else 'open' end;
      v_became_paid := v_status = 'paid' and v_inv.status <> 'paid';
      update public.invoices i
      set amount_paid_cents = v_paid, status = v_status,
          paid_at = case when v_status = 'paid' then coalesce(i.paid_at, p.paid_at, now()) end
      where i.id = v_inv.id and (i.amount_paid_cents, i.status) is distinct from (v_paid, v_status);
    end if;
  end if;

  -- the funding fee line this invoice bills (Task 34a, #2): paid with the invoice
  if v_became_paid and p.status = any (v_counted) then
    begin
      update public.deal_fees f
      set status = 'paid', paid_cents = v_paid,
          paid_on = (now() at time zone (select c.timezone from public.clients c where c.id = p.client_id))::date
      where f.client_id = p.client_id and f.invoice_id = v_inv.id and f.status = 'invoiced';
    exception when others then
      raise warning 'payment_effects: the fee line of invoice % was not marked paid (%)', v_inv.id, sqlstate;
    end;
  end if;

  if v_became_paid and p.status = any (v_counted) and v_inv.opportunity_id is not null then
    select * into v_deal from public.opportunities o where o.client_id = p.client_id and o.id = v_inv.opportunity_id for update;
    if v_deal.status = 'open'
       and not exists (select 1 from public.pipelines pl where pl.id = v_deal.pipeline_id and pl.key in ('business_funding', 'personal_funding')) then
      select s.id into v_won from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.kind = 'won' order by s.position, s.id limit 1;
      if v_won is not null then
        begin
          update public.opportunities o
          set stage_id = v_won, status = 'won', closed_at = now(),
              value_cents = case when v_status_only then o.value_cents
                                 else (select coalesce(sum(i.amount_paid_cents), 0) from public.invoices i
                                       where i.client_id = p.client_id and i.opportunity_id = v_deal.id and i.status = 'paid') end
          where o.id = v_deal.id;
          insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
          values (p.client_id, v_deal.contact_id, v_deal.id, 'stage_change',
                  jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_won), p_actor);
        exception when others then
          -- the payment stands and the deal stays where it was; the funding guard's refusal is expected, anything else is said
          if sqlstate <> 'CR024' then
            raise warning 'payment_effects: the deal % was not moved (%)', v_deal.id, sqlstate;
          end if;
        end;
      end if;
    end if;
  end if;

  if v_newly then
    if p.contact_id is not null or p.opportunity_id is not null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (p.client_id, p.contact_id, p.opportunity_id, 'system',
              jsonb_build_object('text', case when v_status_only then format('Payment received (%s)', private.provider_words(p.provider))
                                              else format('Payment received: %s (%s)', private.money_words(p.amount_cents), private.provider_words(p.provider)) end,
                                 'payment_id', p.id),
              p_actor);
    end if;
    if p.invoice_id is not null then
      update public.payments x
      set recovered_by_enrollment_id = (select max(e.id) from public.enrollments e
                                        where e.client_id = p.client_id and e.subject_type = 'invoice' and e.subject_id = p.invoice_id and not e.test)
      where x.id = p.id;
    end if;
  end if;

  v_subject := case when p.invoice_id is not null then 'invoice' when p.contact_id is not null then 'contact' end;
  if v_subject is not null then
    v_payload := jsonb_build_object('match', jsonb_strip_nulls(jsonb_build_object('provider', p.provider, 'kind', v_inv.kind)));
    if v_newly then
      perform private.engine_emit(p.client_id, 'payment.received', v_subject, coalesce(p.invoice_id, p.contact_id), p.contact_id, v_payload);
    end if;
    if p.status = 'failed' and p_old_status is distinct from 'failed' and p.failure_code is distinct from 'VOIDED' then
      perform private.engine_emit(p.client_id, 'payment.failed', v_subject, coalesce(p.invoice_id, p.contact_id), p.contact_id, v_payload);
    end if;
    if p.refunded_cents > coalesce(p_old_refunded, 0) then
      perform private.engine_emit(p.client_id, 'payment.refunded', v_subject, coalesce(p.invoice_id, p.contact_id), p.contact_id, v_payload);
    end if;
    if v_became_paid then
      perform private.engine_emit(p.client_id, 'invoice.paid', 'invoice', p.invoice_id, p.contact_id, v_payload);
    end if;
  end if;
end;
$$;
revoke execute on function private.payment_effects(bigint, text, bigint, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the contact's address (#11)

alter table public.contacts
  add column address_street text check (char_length(btrim(address_street)) between 1 and 200),
  add column address_city text check (char_length(btrim(address_city)) between 1 and 100),
  add column address_state text check (char_length(btrim(address_state)) between 1 and 50),
  add column address_zip text check (char_length(btrim(address_zip)) between 1 and 20),
  add column date_of_birth date check (date_of_birth >= date '1900-01-01'),
  add column website text check (website ~* '^https?://[^[:space:]]+$' and char_length(website) <= 2048);

-- ---------------------------------------------------------------- stored copies mask /i/ links (EN14)

-- As in 20261012201958_email_and_alerts.sql, plus the invoice link (/i/).
create or replace function private.redact_text(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.mask_sensitive(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(p_text,
      'https?://\S*/d/[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      'https?://\S*/p/[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      'https?://\S*/s/[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      'https?://\S*/i/[A-Za-z0-9_-]{43}', '[invoice link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)d(?:/|%2f)[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)p(?:/|%2f)[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)s(?:/|%2f)[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)i(?:/|%2f)[A-Za-z0-9_-]{43}', '[invoice link]', 'gi'),
      'https?://\S*/u/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      'https?://\S*/r/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)u(?:/|%2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)r(?:/|%2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'));
$$;
revoke execute on function private.redact_text(text) from public, anon, authenticated, service_role;

-- As in 20261013144804_signing.sql, with the quick check also looking for an invoice link.
create or replace function private.redact_json(p_value jsonb) returns jsonb
language plpgsql immutable parallel safe set search_path = ''
as $$
begin
  if private.sensitive_kind(p_value::text) is null and p_value::text !~* '(?:/|%2f)[dpsi](?:/|%2f)[A-Za-z0-9_-]{43}' then
    return p_value;
  end if;
  return case jsonb_typeof(p_value)
    when 'string' then to_jsonb(private.redact_text(p_value #>> '{}'))
    when 'object' then (select coalesce(jsonb_object_agg(x.k, private.redact_json(x.v)), '{}'::jsonb) from jsonb_each(p_value) as x (k, v))
    when 'array' then (select coalesce(jsonb_agg(private.redact_json(x.v) order by x.i), '[]'::jsonb)
                       from jsonb_array_elements(p_value) with ordinality as x (v, i))
    else p_value
  end;
end;
$$;
revoke execute on function private.redact_json(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the Invoices page's totals (#4)

-- Over the client's invoices and payment links (not estimates) made between p_from and p_to on the client's local days (either may be
-- null): Draft (count, total), Due (open or part paid, not past due: count, amount still due), Overdue (past the due date on the
-- client's local today: count, amount still due) and Received (any amount paid: count, amount paid). Security invoker: row-level
-- security reads only what the caller may (EN10).
create function public.invoice_totals(p_client_id bigint, p_from date, p_to date)
returns table (status text, invoices bigint, cents bigint)
language sql stable security invoker set search_path = ''
as $$
  with base as (
    select i.status as s, i.total_cents, i.amount_paid_cents, i.due_on, (now() at time zone c.timezone)::date as today
    from public.invoices i
    join public.clients c on c.id = i.client_id
    where i.client_id = p_client_id and i.kind in ('invoice', 'payment_link')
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
