-- The payment seam, fix round 1 (review of 76e6132..42a940c; Ruling EN159). 20261013222233_payments.sql stays as committed.
--  * I1 (EN10): a funding or credit-repair client's payment amounts stay behind the money grant. Every member reads activities and deal
--    values, so for those clients the timeline lines say "Payment received (Manual)" / "Payment removed (Manual), recorded by mistake" (the
--    payment_id stays: an id, not an amount), and a paid invoice still moves the deal to won but never writes the paid amount into
--    opportunities.value_cents. private.payment_effects and public.payment_void_manual re-created from their only bodies (20261013222233)
--    with those changes; grants restated.
--  * M2: the deal move's subtransaction catches the guards' refusals (CR024, CR033, 22023) quietly and anything else with a warning that
--    names its SQLSTATE; either way the payment stands (carry 5).
--  * I2 (EN158): invoice numbers count per client, INV-0001 up, from private.invoice_counters (one row per client, taken with insert ... on
--    conflict do update ... returning, so two invoices of one client queue on that row and two of different clients never wait). The
--    counter rolls back with a refused insert, so a refusal uses no number. Existing INV-<id> rows (local data only) are renumbered in id
--    order per client and the counters seeded. unique (client_id, number): no stored number conflicts (only INV- numbers exist; no provider
--    has issued any), so a provider's number that matches one of ours is refused rather than duplicated. A provider's own number is kept.
--    The per-client prefix is Task 34's (EN156).

-- ---------------------------------------------------------------- I2: invoice numbers per client

create table private.invoice_counters (
  client_id bigint primary key references public.clients (id) on delete cascade,
  last_number bigint not null check (last_number > 0)
);
revoke all on private.invoice_counters from public, anon, authenticated, service_role;

-- As in 20261013222233_payments.sql, numbered per client. Security definer: the service role, which inserts invoices, has no right on
-- schema private.
create or replace function private.invoice_number() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_n bigint;
begin
  if new.number is not null then
    return new; -- a provider's own number
  end if;
  insert into private.invoice_counters as k (client_id, last_number) values (new.client_id, 1)
  on conflict (client_id) do update set last_number = k.last_number + 1
  returning k.last_number into v_n;
  new.number := 'INV-' || lpad(v_n::text, 4, '0');
  return new;
end;
$$;
revoke execute on function private.invoice_number() from public, anon, authenticated, service_role;

with n as (
  select id, row_number() over (partition by client_id order by id) as k from public.invoices where number = 'INV-' || id
)
update public.invoices i set number = 'INV-' || lpad(n.k::text, 4, '0') from n where i.id = n.id;
insert into private.invoice_counters (client_id, last_number)
select client_id, max(substr(number, 5)::bigint) from public.invoices where number ~ '^INV-[0-9]+$' group by client_id;

create unique index invoices_client_number_key on public.invoices (client_id, number);
comment on column public.invoices.number is 'The provider''s own number, else INV-0001 up, counted per client (private.invoice_counters, EN158).';

-- ---------------------------------------------------------------- I1, M2: the effects

-- As in 20261013222233_payments.sql, except: for a funding or credit-repair client the timeline line has no amount and the deal's value is
-- left as it is (I1, EN10); the deal move's handler catches the guards' refusals and warns on anything else (M2).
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
          -- the payment stands and the deal stays where it was; a guard's refusal is expected, anything else is said
          if sqlstate not in ('CR024', 'CR033', '22023') then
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

-- As in 20261013222233_payments.sql, except that a funding or credit-repair client's line has no amount (I1, EN10).
create or replace function public.payment_void_manual(p_payment_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  p public.payments;
  v_status_only boolean;
begin
  select x.client_id into v_client from public.payments x where x.id = p_payment_id;
  if not found then
    raise exception 'payment not found' using errcode = '42501';
  end if;
  perform private.require_client_admin(v_client);
  select * into p from public.payments x where x.id = p_payment_id for update;
  if p.provider <> 'manual' or p.status <> 'succeeded' then
    raise exception 'only a manual payment that counts can be removed' using errcode = '22023';
  end if;
  v_status_only := exists (select 1 from public.clients c where c.id = p.client_id and c.pack_key in ('funding', 'credit-repair'));
  update public.payments x set status = 'failed', failure_code = 'VOIDED' where x.id = p.id;
  perform private.payment_effects(p.id, p.status, p.refunded_cents, (select auth.uid()));
  if p.contact_id is not null or p.opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (p.client_id, p.contact_id, p.opportunity_id, 'system',
            jsonb_build_object('text', case when v_status_only then format('Payment removed (%s), recorded by mistake', private.provider_words(p.provider))
                                            else format('Payment removed: %s (%s), recorded by mistake', private.money_words(p.amount_cents), private.provider_words(p.provider)) end,
                               'payment_id', p.id),
            (select auth.uid()));
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = p.client_id), p.client_id, 'payment.void', 'payment', p.id::text,
                        null, null, (select auth.uid()));
end;
$$;
revoke execute on function public.payment_void_manual(bigint) from public, anon, service_role;
grant execute on function public.payment_void_manual(bigint) to authenticated;
