-- Engine Task 36, "Estimates with accept and decline" (ghl-gaps #6, #8, #18; GP match 5; EN153/EN154).
--  * An estimate is an invoices row with kind 'estimate' (the column and its statuses exist since Task 24): its lines, discount, coupon and
--    taxes as an invoice's (Task 34b), and optionally the deposit and payments it is paid in once accepted (split_plan, Task 35). A check
--    keeps the two kinds apart: an estimate is draft, open, accepted, declined, expired or void, is never paid, repeated or a funding fee's
--    bill (fees come from the funding flow); an invoice is never accepted, declined or expired and has no expiry.
--  * Its number: the client's own prefix (payment_settings.estimate_prefix, 'EST-', never the invoice prefix) on its own per-client counter
--    (private.estimate_counters). private.invoice_number re-created from its newest body (20261014070602_invoices_run.sql).
--  * How long it is valid: invoices.expires_on, from payment_settings.estimate_expiry_days (30 by default) when the member leaves it blank.
--    private.estimate_expiry_sweep (hourly, the client's local date, a batch cap) marks an open one past its date expired and emits
--    estimate.expired.
--  * The customer's link /e/<token>: the server issues it (EN153/EN154). public.estimate_issue_token (service role) sets the SHA-256 of a
--    token only the server saw, as invoice_issue_token does for /i/ (the same column and its guard); an invoice's page never opens it.
--  * public.estimate_view (service role, the page's read; it writes nothing, so a link preview decides nothing) and public.estimate_decide
--    (service role, the page's POST): the estimate locked, answered once. Accept: accepted, one draft invoice made from it (estimate_id,
--    unique) on the estimate's provider with its lines and money, due after the client's default days, or split from the day it is accepted
--    when it names a deposit and payments; estimate.accepted; its open deal won at the estimate's total (never a funding pipeline's deal;
--    a status-only client's value stays, EN159); a timeline line; the owners and admins told (no amount, EN10); audited. Decline: declined,
--    the reason kept trimmed and masked (500 characters at most); estimate.declined; a note on the contact and deal with the reason; the
--    owners and admins told; audited. Past its date (the client's local day): expired instead, emitted once. The app then makes the invoice
--    at the provider and opens it (src/lib/payments/estimates.ts).
--  * private.installments_make: invoice_installments_make's body (20261015085339_payment_schedules.sql) after its money check, so the
--    acceptance splits the new invoice with no member; public.invoice_installments_make re-created to call it, grants restated.
--  * private.invoices_plan_guard re-created from its newest body (20261015103454_payment_schedules_fixes.sql): an estimate may name a split.
--  * private.engine_invoice_sent re-created from its newest body (20261013222233_payments.sql): an estimate's first send emits estimate.sent,
--    never invoice.sent (so no invoice reminder or chaser runs for it).
--  * private.redact_text and private.redact_json re-created from their newest bodies (20261014070602_invoices_run.sql): an /e/ link is masked
--    as [estimate link] in stored copies (EN14).

-- ---------------------------------------------------------------- settings: the prefix, how long one is valid

alter table public.payment_settings
  add column estimate_prefix text not null default 'EST-' check (estimate_prefix ~ '^[A-Z0-9-]{1,12}$'),
  add column estimate_expiry_days int not null default 30 check (estimate_expiry_days between 1 and 365),
  add constraint payment_settings_estimate_prefix_own check (estimate_prefix <> invoice_prefix);
grant insert (estimate_prefix, estimate_expiry_days), update (estimate_prefix, estimate_expiry_days) on public.payment_settings to authenticated;

create table private.estimate_counters (
  client_id bigint primary key references public.clients (id) on delete cascade,
  last_number bigint not null check (last_number > 0)
);
revoke all on private.estimate_counters from public, anon, authenticated, service_role;

-- As in 20261014070602_invoices_run.sql, with an estimate's own prefix and counter.
create or replace function private.invoice_number() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_n bigint;
begin
  if new.kind = 'estimate' then
    insert into private.estimate_counters as k (client_id, last_number) values (new.client_id, 1)
    on conflict (client_id) do update set last_number = k.last_number + 1
    returning k.last_number into v_n;
    new.number := coalesce((select s.estimate_prefix from public.payment_settings s where s.client_id = new.client_id), 'EST-') || lpad(v_n::text, 4, '0');
    return new;
  end if;
  insert into private.invoice_counters as k (client_id, last_number) values (new.client_id, 1)
  on conflict (client_id) do update set last_number = k.last_number + 1
  returning k.last_number into v_n;
  new.number := coalesce((select s.invoice_prefix from public.payment_settings s where s.client_id = new.client_id), 'INV-') || lpad(v_n::text, 4, '0');
  return new;
end;
$$;
revoke execute on function private.invoice_number() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- invoices: the estimate's columns

alter table public.invoices
  add column expires_on date,
  add column decided_at timestamptz,
  add column decline_reason text check (char_length(decline_reason) between 1 and 500),
  add column estimate_id bigint;
alter table public.invoices add constraint invoices_estimate_fkey foreign key (client_id, estimate_id)
  references public.invoices (client_id, id) on delete set null (estimate_id);
create unique index invoices_estimate_key on public.invoices (client_id, estimate_id) where estimate_id is not null;
alter table public.invoices add constraint invoices_estimate_shape check (
  case when kind = 'estimate'
       then status in ('draft', 'open', 'accepted', 'declined', 'expired', 'void') and amount_paid_cents = 0 and repeat_plan is null
            and deal_fee_id is null and estimate_id is null and installment_of is null and parent_invoice_id is null
       else status not in ('accepted', 'declined', 'expired') and expires_on is null and decided_at is null and decline_reason is null end);
comment on column public.invoices.expires_on is 'An estimate''s last valid day (the client''s local date); after it the estimate expires (Task 36).';
comment on column public.invoices.estimate_id is 'The accepted estimate this invoice was made from (one invoice per estimate, Task 36).';

-- As in 20261015103454_payment_schedules_fixes.sql; an estimate may name the split it is paid in once accepted (never a repeat: the check
-- above).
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
     and (new.kind not in ('invoice', 'estimate') or new.installment_of is not null or new.parent_invoice_id is not null or new.recurring_invoice_id is not null) then
    raise exception 'Only an invoice of its own can be split or repeated.' using errcode = '22023';
  end if;
  if new.repeat_plan is not null and new.deal_fee_id is not null then
    raise exception 'A fee invoice is not repeated.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.invoices_plan_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the split, with or without a member

-- invoice_installments_make's body (20261015085339_payment_schedules.sql) once its money check passed: p_actor is the member, or null for
-- an estimate the customer accepted.
create function private.installments_make(p_invoice_id bigint, p_actor uuid) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
  v_n int;
  v_made int;
begin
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
         w.words, i.title, i.terms, r.due_on, i.id, r.seq, p_actor
  from private.installment_rows(i.total_cents, i.split_plan) r
  cross join lateral (select case when r.seq = 1 and i.split_plan ? 'deposit_bp' then format('Deposit on %s', i.number) else format('Payment %s of %s on %s', r.seq, v_n, i.number) end as words) w;
  update public.invoices x set due_on = null, provider_tried_at = coalesce(x.provider_tried_at, now()) where x.id = i.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = i.client_id), i.client_id, 'invoice.split', 'invoice',
                        i.id::text, null, jsonb_build_object('installments', v_n), p_actor);
  return v_n;
end;
$$;
revoke execute on function private.installments_make(bigint, uuid) from public, anon, authenticated, service_role;

-- As in 20261015085339_payment_schedules.sql: the money check, then the split in the member's name.
create or replace function public.invoice_installments_make(p_invoice_id bigint) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
begin
  select * into i from public.invoices x where x.id = p_invoice_id;
  if not found or not private.has_client_access(i.client_id) or not i.client_id = any (array(select private.payment_reader_ids())) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  return private.installments_make(p_invoice_id, auth.uid());
end;
$$;
revoke execute on function public.invoice_installments_make(bigint) from public, anon, service_role;
grant execute on function public.invoice_installments_make(bigint) to authenticated;

-- ---------------------------------------------------------------- sent: estimate.sent

-- As in 20261013222233_payments.sql; an estimate's first send is estimate.sent.
create or replace function private.engine_invoice_sent() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.engine_emit(new.client_id, case when new.kind = 'estimate' then 'estimate.sent' else 'invoice.sent' end, 'invoice', new.id,
                              new.contact_id, jsonb_build_object('match', jsonb_build_object('provider', new.provider, 'kind', new.kind)));
  return null;
end;
$$;
revoke execute on function private.engine_invoice_sent() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the link

-- As invoice_issue_token: the SHA-256 of a token only the server saw becomes the estimate's link. Kind estimate, not void.
create function public.estimate_issue_token(p_client_id bigint, p_invoice_id bigint, p_token_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  perform set_config('trifecta.invoice_token', p_invoice_id::text, true);
  update public.invoices i set link_token_hash = p_token_hash, link_issued_at = now()
  where i.client_id = p_client_id and i.id = p_invoice_id and i.kind = 'estimate' and i.status <> 'void';
  if not found then
    raise exception 'not an estimate of this client' using errcode = '22023';
  end if;
  perform set_config('trifecta.invoice_token', '', true);
end;
$$;
revoke execute on function public.estimate_issue_token(bigint, bigint, bytea) from public, anon, authenticated;
grant execute on function public.estimate_issue_token(bigint, bigint, bytea) to service_role;

-- ---------------------------------------------------------------- the page

-- The estimate behind a token, for /e/<token> (no user: the page calls it with the service role). Never a draft, never a client in
-- Deleted; a void one says only that, with the business name. An open one past its date shows as expired (nothing is written: the page's
-- GET decides nothing). An accepted one names its invoice (its id for the page's /i/ link, made only once the invoice is opened).
create function public.estimate_view(p_token text) returns jsonb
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

-- ---------------------------------------------------------------- the answer

-- The owners and admins told of an answer: no amount (EN10); each once per estimate and person.
create function private.estimate_tell(p_estimate public.invoices, p_words text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid;
  v_link text := case when p_estimate.contact_id is not null then format('/clients/%s/contacts/%s', p_estimate.client_id, p_estimate.contact_id)
                      else format('/clients/%s/invoices', p_estimate.client_id) end;
begin
  for v_user in select u from public.engine_owners_and_admins(p_estimate.client_id) u loop
    perform public.notification_add(p_estimate.client_id, v_user, p_words, v_link, 'estimate:' || p_estimate.id || ':' || v_user);
  end loop;
end;
$$;
revoke execute on function private.estimate_tell(public.invoices, text) from public, anon, authenticated, service_role;

-- The customer's Accept or Decline, by the estimate's token (the page's POST, with the service role). Answered once: the estimate is locked
-- and only an open one changes; anything else answers what it is now. outcome: accepted, declined, expired, already, void or not_found.
create function public.estimate_decide(p_token text, p_choice text, p_reason text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  e public.invoices;
  c public.clients;
  s public.payment_settings;
  v_today date;
  v_plan jsonb;
  v_inv bigint;
  v_reason text;
  v_deal public.opportunities;
  v_won bigint;
  v_status_only boolean;
begin
  if p_choice is null or p_choice not in ('accept', 'decline') then
    raise exception 'Accept or decline.' using errcode = '22023';
  end if;
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  select * into e from public.invoices x where x.link_token_hash = sha256(convert_to(p_token, 'UTF8')) and x.kind = 'estimate' for update;
  if not found or e.status = 'draft' then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  select * into c from public.clients x where x.id = e.client_id and x.deleted_at is null;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if e.status = 'void' then
    return jsonb_build_object('outcome', 'void');
  end if;
  if e.status <> 'open' then
    return jsonb_build_object('outcome', 'already', 'status', e.status, 'client_id', e.client_id,
                              'invoice_id', (select x.id from public.invoices x where x.client_id = e.client_id and x.estimate_id = e.id));
  end if;
  v_today := (now() at time zone c.timezone)::date;
  if e.expires_on < v_today then
    update public.invoices x set status = 'expired' where x.id = e.id;
    perform private.engine_emit(e.client_id, 'estimate.expired', 'invoice', e.id, e.contact_id, '{"match": {"kind": "estimate"}}'::jsonb);
    return jsonb_build_object('outcome', 'expired');
  end if;
  select * into s from public.payment_settings x where x.client_id = e.client_id;
  v_status_only := c.pack_key in ('funding', 'credit-repair');

  if p_choice = 'decline' then
    v_reason := nullif(left(btrim(private.redact_text(left(coalesce(p_reason, ''), 2000))), 500), '');
    update public.invoices x set status = 'declined', decided_at = now(), decline_reason = v_reason where x.id = e.id;
    perform private.engine_emit(e.client_id, 'estimate.declined', 'invoice', e.id, e.contact_id, '{"match": {"kind": "estimate"}}'::jsonb);
    if e.contact_id is not null or e.opportunity_id is not null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body)
      values (e.client_id, e.contact_id, e.opportunity_id, 'note',
              jsonb_build_object('text', format('Estimate %s declined. %s', e.number, coalesce('Their reason: ' || v_reason, 'No reason given.'))));
    end if;
    perform private.estimate_tell(e, format('Estimate %s was declined', e.number));
    perform private.audit(c.agency_id, e.client_id, 'estimate.declined', 'invoice', e.id::text, null, null, null);
    return jsonb_build_object('outcome', 'declined', 'client_id', e.client_id);
  end if;

  update public.invoices x set status = 'accepted', decided_at = now() where x.id = e.id;
  -- the plan it names counts from the day it is accepted
  v_plan := case when e.split_plan is not null then jsonb_set(e.split_plan, '{first_due}', to_jsonb(v_today::text)) end;
  insert into public.invoices (client_id, contact_id, opportunity_id, provider, status, kind, total_cents, subtotal_cents, lines, description,
                               discount, discount_cents, coupon_id, coupon_code, coupon_cents, taxes, tax_cents, tax_inclusive, due_on, title,
                               terms, split_plan, estimate_id)
  values (e.client_id, e.contact_id, e.opportunity_id, e.provider, 'draft', 'invoice', e.total_cents, e.subtotal_cents, e.lines, e.description,
          e.discount, e.discount_cents, e.coupon_id, e.coupon_code, e.coupon_cents, e.taxes, e.tax_cents, e.tax_inclusive,
          case when v_plan is null then v_today + coalesce(s.invoice_due_days, 30) end, coalesce(s.invoice_title, 'Invoice'), e.terms, v_plan, e.id)
  returning id into v_inv;
  if v_plan is not null then
    perform private.installments_make(v_inv, null);
  end if;
  perform private.engine_emit(e.client_id, 'estimate.accepted', 'invoice', e.id, e.contact_id, '{"match": {"kind": "estimate"}}'::jsonb);

  -- its open deal is won, as a paid invoice's is (payment_effects): never a funding pipeline's; a status-only client's value stays (EN159)
  if e.opportunity_id is not null then
    select * into v_deal from public.opportunities o where o.client_id = e.client_id and o.id = e.opportunity_id for update;
    if v_deal.status = 'open'
       and not exists (select 1 from public.pipelines pl where pl.id = v_deal.pipeline_id and pl.key in ('business_funding', 'personal_funding')) then
      select st.id into v_won from public.pipeline_stages st where st.pipeline_id = v_deal.pipeline_id and st.kind = 'won' order by st.position, st.id limit 1;
      if v_won is not null then
        begin
          update public.opportunities o
          set stage_id = v_won, status = 'won', closed_at = now(), value_cents = case when v_status_only then o.value_cents else e.total_cents end
          where o.id = v_deal.id;
          insert into public.activities (client_id, contact_id, opportunity_id, type, body)
          values (e.client_id, v_deal.contact_id, v_deal.id, 'stage_change', jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_won));
        exception when others then
          -- the acceptance stands and the deal stays where it was; the funding guard's refusal is expected, anything else is said
          if sqlstate <> 'CR024' then
            raise warning 'estimate_decide: the deal % was not moved (%)', v_deal.id, sqlstate;
          end if;
        end;
      end if;
    end if;
  end if;
  if e.contact_id is not null or e.opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (e.client_id, e.contact_id, e.opportunity_id, 'system', jsonb_build_object('text', format('Estimate %s accepted', e.number)));
  end if;
  perform private.estimate_tell(e, format('Estimate %s was accepted', e.number));
  perform private.audit(c.agency_id, e.client_id, 'estimate.accepted', 'invoice', e.id::text, null, jsonb_build_object('invoice_id', v_inv), null);
  return jsonb_build_object('outcome', 'accepted', 'client_id', e.client_id, 'invoice_id', v_inv);
end;
$$;
revoke execute on function public.estimate_decide(text, text, text) from public, anon, authenticated;
grant execute on function public.estimate_decide(text, text, text) to service_role;

-- ---------------------------------------------------------------- expiry

-- Hourly: open estimates past their last valid day on their client's local date (clients not in Deleted) expire, a batch at a time (the CTE
-- claim with a cap, EN190), each emitting estimate.expired once.
create function private.estimate_expiry_sweep(p_limit int default 200) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_n int := 0;
begin
  for r in
    with due as materialized (
      select i.id from public.invoices i join public.clients c on c.id = i.client_id
      where c.deleted_at is null and i.kind = 'estimate' and i.status = 'open' and i.expires_on < (now() at time zone c.timezone)::date
      order by i.id limit p_limit
      for update of i skip locked)
    update public.invoices i set status = 'expired' from due where i.id = due.id and i.status = 'open'
    returning i.id, i.client_id, i.contact_id
  loop
    perform private.engine_emit(r.client_id, 'estimate.expired', 'invoice', r.id, r.contact_id, '{"match": {"kind": "estimate"}}'::jsonb);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.estimate_expiry_sweep(int) from public, anon, authenticated, service_role;
select cron.schedule('estimate-expiry', '13 * * * *', 'select private.estimate_expiry_sweep()');

-- ---------------------------------------------------------------- stored copies mask the /e/ link (EN14)

-- As in 20261014070602_invoices_run.sql, with the estimate link.
create or replace function private.redact_text(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.mask_sensitive(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(p_text,
      'https?://\S*/d/[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      'https?://\S*/p/[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      'https?://\S*/s/[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      'https?://\S*/i/[A-Za-z0-9_-]{43}', '[invoice link]', 'gi'),
      'https?://\S*/e/[A-Za-z0-9_-]{43}', '[estimate link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)d(?:/|%2f)[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)p(?:/|%2f)[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)s(?:/|%2f)[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)i(?:/|%2f)[A-Za-z0-9_-]{43}', '[invoice link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)e(?:/|%2f)[A-Za-z0-9_-]{43}', '[estimate link]', 'gi'),
      'https?://\S*/u/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      'https?://\S*/r/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)u(?:/|%2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)r(?:/|%2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'));
$$;
revoke execute on function private.redact_text(text) from public, anon, authenticated, service_role;

create or replace function private.redact_json(p_value jsonb) returns jsonb
language plpgsql immutable parallel safe set search_path = ''
as $$
begin
  if private.sensitive_kind(p_value::text) is null and p_value::text !~* '(?:/|%2f)[dpsie](?:/|%2f)[A-Za-z0-9_-]{43}' then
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
