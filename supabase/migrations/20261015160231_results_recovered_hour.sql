-- Engine Task 91 fix round 2 (re-review 1: N-1, N-2; Ruling EN228).
--  * private.payment_effects re-created from its newest body (20261015152741_monthly_results_fixes.sql): a message counts as a reminder only
--    when it went more than 1 hour [A] after the invoice was sent (or made, for a payment link never sent), so the first "here is your
--    invoice" text is not one; the clause on kind 'invoice' is dropped (the hour covers it). Nothing else changes. No backfill (EN228: no
--    real payment predates the rule).
--  * public.results_email_status re-created from the same file: the agency's sending client's name only for an owner (another client's
--    name is outside a staff member's assignment). Same return type; grants restated.
-- No overloads. send_gate, call_record and health_check are not touched.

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
      -- EN227 + EN228 (Task 91): recovered only when that run sent a reminder about the invoice before the payment came in: a message of
      -- the run (out, sent, delivered or a demo client's recorded send) made more than 1 hour [A] after the invoice was sent (or made, when
      -- it was never sent: a payment link) and before the payment. The first "here is your invoice" text, sent at once, is not a reminder; a
      -- payment made on time, before any reminder, is not recovered.
      set recovered_by_enrollment_id = (select max(e.id) from public.enrollments e
                                        where e.client_id = p.client_id and e.subject_type = 'invoice' and e.subject_id = p.invoice_id and not e.test
                                          and exists (select 1 from public.messages m
                                                      where m.client_id = p.client_id and m.enrollment_id = e.id and m.direction = 'out'
                                                        and m.status in ('sent', 'delivered', 'demo')
                                                        and m.created_at > coalesce(v_inv.sent_at, v_inv.created_at) + interval '1 hour'
                                                        and m.created_at < coalesce(p.paid_at, p.created_at)))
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

create or replace function public.results_email_status(p_client_id bigint)
returns table (sender boolean, demo boolean, owner boolean, emailed boolean, last_sent_at timestamptz, alert_client_id bigint, alert_client_name text,
               last_month date, last_status text, last_code text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  return query
  select exists (select 1 from public.messaging_settings s where s.client_id = x.id and s.email_provider is not null),
         a.is_demo,
         o.owner,
         not exists (select 1 from private.results_email_optouts o where o.client_id = p_client_id and o.user_id = (select auth.uid())),
         (select max(e.sent_at) from private.results_emails e
          where e.client_id = p_client_id and e.user_id = (select auth.uid()) and e.status = 'sent'),
         x.id,
         case when o.owner then x.name end, -- N-2: another client's name, for owners only
         l.month, l.status, l.code
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  cross join lateral (select exists (select 1 from public.agency_members m
                                     where m.agency_id = a.id and m.user_id = (select auth.uid()) and m.role = 'owner') as owner) o
  left join public.clients x on x.id = a.alert_client_id and x.deleted_at is null
  left join lateral (select e.month, e.status, e.code from private.results_emails e
                     where e.client_id = p_client_id and e.user_id = (select auth.uid())
                     order by e.month desc limit 1) l on true
  where c.id = p_client_id;
end;
$$;
revoke execute on function public.results_email_status(bigint) from public, anon;
grant execute on function public.results_email_status(bigint) to authenticated;
