-- Task SEC-1 (Rulings EN965, EN966), M1: the customer links of invoices, estimates and appointments. Earlier migrations stay as committed
-- (G9): each changed function is re-created from its newest body with only the change named, keeping its signature, security mode and
-- search_path, its revokes and grants restated.
--
-- Until now an /i/, /e/ or booking link was the server's HMAC (LINK_TOKEN_SECRET) of the record's ids alone, so a leaked secret would
-- have opened every invoice ever sent, and a link never expired. Now:
--  * Each record has its own random key (32 bytes, gen_random_bytes), kept here only (private.invoice_link_keys,
--    private.appointment_link_keys), made on the record's first link. The link is the HMAC of the ids and that key: the secret alone opens
--    nothing, and the database alone cannot make a link. One record keeps one link (Send again, Copy link, every reminder and the estimate
--    page's invoice link give the link the customer already has), which a random token kept only as its hash could not do.
--  * public.link_key (service role): the record's key, made on its first link. A record linked before SEC-1 (its hash already stored,
--    and no key) answers null: its link stays the old HMAC of its ids, so every link already sent keeps working.
--  * public.invoice_link_renew (service role; the app checks the owner or admin first): "Make a new link". The record gets a new key and
--    its old link stops at once (its hash is cleared); the next issue stores the new link's hash.
--  * private.invoice_link_gone: a paid, voided, accepted or declined record's link stops 30 days [A] after that (paid_at; decided_at;
--    a void one by its last change, updated_at, since nothing changes it after it is voided), or after the link was last issued if that
--    came later (Copy link or a new link opens it again for 30 days). public.invoice_view and public.estimate_view re-created from their
--    newest bodies (20261107053451_funding_fx0_invoice_view.sql, 20261015160232_estimates.sql) with only that check: the page then says
--    "Link not active", the one page for any link that opens nothing.
--  * A booking's pay link (/b/pay/) was verified by recomputing the HMAC of the ids it carries. Now it is the HMAC of the ids and the
--    appointment's key, and its hash is kept (booking_pay_issue, booking_pay_find). An old-style pay link (its ids signed with the secret
--    alone) still opens a booking made before this migration (booking_pay_legacy, by private.link_keys_since), and no other.
--  * Change links (/b/reschedule/, /b/cancel/) keep their stored hash (private.booking_changes); they already stop once the appointment's
--    time has come (private.booking_change_state, 20261025001057_booking_after.sql), so nothing changes there.

-- ---------------------------------------------------------------- the keys

create table private.invoice_link_keys (
  invoice_id bigint primary key references public.invoices (id) on delete cascade,
  link_key bytea not null check (octet_length(link_key) = 32),
  created_at timestamptz not null default now()
);
revoke all on private.invoice_link_keys from public, anon, authenticated, service_role;

create table private.appointment_link_keys (
  appointment_id bigint primary key references public.appointments (id) on delete cascade,
  link_key bytea not null check (octet_length(link_key) = 32),
  pay_hash bytea unique check (octet_length(pay_hash) = 32),
  created_at timestamptz not null default now()
);
revoke all on private.appointment_link_keys from public, anon, authenticated, service_role;

-- When this migration ran: an old-style pay link opens only a booking made before it.
create table private.link_keys_since (
  one boolean primary key default true check (one),
  since timestamptz not null default now()
);
insert into private.link_keys_since default values;
revoke all on private.link_keys_since from public, anon, authenticated, service_role;

-- The record's key as 64 hex characters, made on its first link; null for a record linked before SEC-1 (an invoice or estimate whose link
-- hash is stored, an appointment whose change link is), whose link stays the HMAC of its ids. p_kind: 'invoice' (an invoice or an
-- estimate) or 'appointment'. Another client's record: 22023 (an invoice) or BK006 (an appointment), as their issue functions say.
create function public.link_key(p_client_id bigint, p_kind text, p_id bigint) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_old boolean;
  v_key bytea;
begin
  if p_kind = 'invoice' then
    select i.link_token_hash is not null into v_old from public.invoices i where i.client_id = p_client_id and i.id = p_id;
    if not found then
      raise exception 'not an invoice of this client' using errcode = '22023';
    end if;
    select k.link_key into v_key from private.invoice_link_keys k where k.invoice_id = p_id;
    if v_key is null and not v_old then
      insert into private.invoice_link_keys (invoice_id, link_key) values (p_id, extensions.gen_random_bytes(32)) on conflict (invoice_id) do nothing;
      select k.link_key into v_key from private.invoice_link_keys k where k.invoice_id = p_id;
    end if;
  elsif p_kind = 'appointment' then
    perform 1 from public.appointments a where a.client_id = p_client_id and a.id = p_id;
    if not found then
      raise exception 'appointment not found' using errcode = 'BK006';
    end if;
    select k.link_key into v_key from private.appointment_link_keys k where k.appointment_id = p_id;
    if v_key is null and not exists (select 1 from private.booking_changes b where b.appointment_id = p_id) then
      insert into private.appointment_link_keys (appointment_id, link_key) values (p_id, extensions.gen_random_bytes(32))
      on conflict (appointment_id) do nothing;
      select k.link_key into v_key from private.appointment_link_keys k where k.appointment_id = p_id;
    end if;
  else
    raise exception 'an invoice or an appointment' using errcode = '22023';
  end if;
  return encode(v_key, 'hex');
end;
$$;
revoke execute on function public.link_key(bigint, text, bigint) from public, anon, authenticated, service_role;
grant execute on function public.link_key(bigint, text, bigint) to service_role;

-- "Make a new link" for a sent invoice or estimate of p_client_id (not a draft, not void): a new key, and the old link stops at once.
create function public.invoice_link_renew(p_client_id bigint, p_invoice_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.invoices i
  where i.client_id = p_client_id and i.id = p_invoice_id and i.kind in ('invoice', 'estimate') and i.status not in ('draft', 'void')
  for update;
  if not found then
    raise exception 'not a sent invoice or estimate of this client' using errcode = '22023';
  end if;
  insert into private.invoice_link_keys (invoice_id, link_key) values (p_invoice_id, extensions.gen_random_bytes(32))
  on conflict (invoice_id) do update set link_key = excluded.link_key, created_at = now();
  perform set_config('trifecta.invoice_token', p_invoice_id::text, true); -- invoices_guard_token's marker
  update public.invoices i set link_token_hash = null, link_issued_at = null where i.id = p_invoice_id;
  perform set_config('trifecta.invoice_token', '', true);
end;
$$;
revoke execute on function public.invoice_link_renew(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.invoice_link_renew(bigint, bigint) to service_role;

-- A booking's pay link: its hash, kept on the appointment's key (made by link_key first). BK006 for an appointment of another client or
-- with no key (one linked before SEC-1 keeps its old-style pay link).
create function public.booking_pay_issue(p_client_id bigint, p_appointment_id bigint, p_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_hash is null or octet_length(p_hash) <> 32 then
    raise exception 'a token hash' using errcode = '22023';
  end if;
  update private.appointment_link_keys k set pay_hash = p_hash
  from public.appointments a
  where k.appointment_id = p_appointment_id and a.id = k.appointment_id and a.client_id = p_client_id;
  if not found then
    raise exception 'appointment not found' using errcode = 'BK006';
  end if;
end;
$$;
revoke execute on function public.booking_pay_issue(bigint, bigint, bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_pay_issue(bigint, bigint, bytea) to service_role;

-- The booking a pay link's hash opens: {client_id, appointment_id}, or null.
create function public.booking_pay_find(p_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('client_id', a.client_id, 'appointment_id', a.id)
  from private.appointment_link_keys k join public.appointments a on a.id = k.appointment_id
  where k.pay_hash = p_hash;
$$;
revoke execute on function public.booking_pay_find(bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_pay_find(bytea) to service_role;

-- Whether an old-style pay link (the ids signed with the secret alone) may still open this booking: only one made before SEC-1.
create function public.booking_pay_legacy(p_client_id bigint, p_appointment_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.appointments a
                 where a.client_id = p_client_id and a.id = p_appointment_id and a.created_at < (select s.since from private.link_keys_since s));
$$;
revoke execute on function public.booking_pay_legacy(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.booking_pay_legacy(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- 30 days after it closed

create function private.invoice_link_gone(i public.invoices) returns boolean
language sql stable set search_path = ''
as $$
  select i.status in ('paid', 'void', 'accepted', 'declined')
     and greatest(case i.status when 'paid' then coalesce(i.paid_at, i.updated_at)
                                when 'void' then i.updated_at
                                else coalesce(i.decided_at, i.updated_at) end,
                  i.link_issued_at) < now() - interval '30 days';
$$;
revoke execute on function private.invoice_link_gone(public.invoices) from public, anon, authenticated, service_role;

-- As 20261107053451_funding_fx0_invoice_view.sql, plus the SEC-1 check after the invoice is found.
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
  if private.invoice_link_gone(i) then -- SEC-1: 30 days after it was paid, voided, accepted or declined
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

-- As 20261015160232_estimates.sql, plus the SEC-1 check after the estimate is found.
create or replace function public.estimate_view(p_token text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_hash bytea;
  i public.invoices;
  c public.clients;
  s public.payment_settings;
  l public.locations;
  k public.contacts;
  v public.invoices;
  v_company text;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;
  v_hash := sha256(convert_to(p_token, 'UTF8'));
  select * into i from public.invoices x where x.link_token_hash = v_hash and x.kind = 'estimate' and x.status <> 'draft';
  if not found then
    return null;
  end if;
  if private.invoice_link_gone(i) then -- SEC-1: 30 days after it was paid, voided, accepted or declined
    return null;
  end if;
  select * into c from public.clients x where x.id = i.client_id and x.deleted_at is null; -- EN100
  if not found then
    return null;
  end if;
  select * into s from public.payment_settings x where x.client_id = i.client_id;
  if i.status = 'void' then
    return jsonb_build_object('status', 'void', 'business', jsonb_build_object('name', coalesce(s.business_name, c.name)));
  end if;
  select * into l from public.locations x where x.client_id = i.client_id order by x.id limit 1;
  select * into k from public.contacts x where x.client_id = i.client_id and x.id = i.contact_id;
  select co.name into v_company from public.companies co where co.client_id = i.client_id and co.id = k.company_id;
  select * into v from public.invoices x where x.client_id = i.client_id and x.estimate_id = i.id;

  return jsonb_build_object(
    'client_id', i.client_id,
    'number', i.number,
    'title', coalesce(i.title, 'Estimate'),
    'status', case when i.status = 'open' and i.expires_on < (now() at time zone c.timezone)::date then 'expired' else i.status end,
    'issued_on', ((coalesce(i.sent_at, i.created_at)) at time zone c.timezone)::date,
    'expires_on', i.expires_on,
    'decided_on', (i.decided_at at time zone c.timezone)::date,
    'total_cents', i.total_cents,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('description', e ->> 'description', 'quantity', (e ->> 'quantity')::int,
                                                           'unit_cents', (e ->> 'unit_cents')::bigint,
                                                           'amount_cents', (e ->> 'quantity')::bigint * (e ->> 'unit_cents')::bigint) order by n), '[]'::jsonb)
              from jsonb_array_elements(i.lines) with ordinality x (e, n)),
    'money', jsonb_build_object(
               'subtotal_cents', i.subtotal_cents, 'discount_cents', i.discount_cents,
               'discount_bp', case when i.discount ->> 'kind' = 'percent' then (i.discount ->> 'bp')::int end,
               'coupon_code', i.coupon_code, 'coupon_cents', i.coupon_cents,
               'taxes', (select coalesce(jsonb_agg(jsonb_build_object('label', t ->> 'label', 'rate_ppm', (t ->> 'rate_ppm')::int, 'cents', (t ->> 'cents')::bigint) order by n), '[]'::jsonb)
                         from jsonb_array_elements(i.taxes) with ordinality x (t, n)),
               'tax_inclusive', i.tax_inclusive),
    'split_plan', i.split_plan,
    'terms', i.terms,
    'invoice', case when v.id is not null then jsonb_build_object('id', v.id, 'number', v.number, 'open', v.status not in ('draft', 'void')) end,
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
revoke execute on function public.estimate_view(text) from public, anon, authenticated;
grant execute on function public.estimate_view(text) to service_role;
