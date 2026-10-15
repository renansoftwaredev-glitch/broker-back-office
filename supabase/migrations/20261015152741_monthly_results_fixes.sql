-- Engine Task 91 fix round 1 (review I-1, I-3, I-4, M-1, M-2; Ruling EN227).
--  * private.payment_effects re-created from its newest body (20261014070602_invoices_run.sql): a payment is recovered only when the
--    invoice's run sent a message about it (not the invoice itself) after the invoice went and before the payment (EN227 a). Nothing else
--    changes; payments already recorded keep what they hold.
--  * public.results_month re-created from its body (20261015125258_monthly_results.sql): `recovered` is that money only; `installments`
--    (deposits and installments collected) is its own line; `done.messages_one_to_one` counts the transactional sends, the only ones Time
--    given back counts (EN227 c). Grants restated.
--  * public.results_email_claim no longer counts a try (a row left at a tick's deadline keeps its tries); results_email_done counts the
--    failed sends (M-1). Same signatures, grants restated.
--  * public.results_email_status gains the client the agency's mail goes out from (none when it is in Deleted) and its name, and the
--    caller's newest email row for this client (month, status, code) (I-4, M-2): a new return type, so dropped and re-created; grants
--    restated.
-- No overloads. send_gate, call_record and health_check are not touched.

-- ---------------------------------------------------------------- recovered (EN227 a)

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
      -- EN227 (Task 91): recovered only when that run sent a message about the invoice before the payment came in: a message of the run
      -- (out, sent, delivered or a demo client's recorded send) that is not the invoice itself (kind invoice), made after the invoice was
      -- first sent and before the payment. A payment made on time, before any reminder, is not recovered.
      set recovered_by_enrollment_id = (select max(e.id) from public.enrollments e
                                        where e.client_id = p.client_id and e.subject_type = 'invoice' and e.subject_id = p.invoice_id and not e.test
                                          and exists (select 1 from public.messages m
                                                      where m.client_id = p.client_id and m.enrollment_id = e.id and m.direction = 'out'
                                                        and m.status in ('sent', 'delivered', 'demo') and m.kind is distinct from 'invoice'
                                                        and m.created_at > coalesce(v_inv.sent_at, '-infinity'::timestamptz)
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

-- ---------------------------------------------------------------- the numbers

create or replace function public.results_month(p_client_id bigint, p_month date) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.clients;
  v_money boolean;
  v_status_only boolean;
  v_from timestamptz;
  v_to timestamptz;
  v_last date;
  v_leads jsonb;
  v_revenue jsonb;
  v_recovered jsonb;
  v_installments jsonb;
  v_done jsonb;
  v_funding jsonb;
begin
  if p_client_id is null or p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'a month is given by its first day' using errcode = '22023';
  end if;
  if (select auth.role()) = 'service_role' then
    v_money := true;
  else
    perform private.require_client_access(p_client_id);
    v_money := p_client_id in (select private.money_client_ids());
  end if;
  select * into c from public.clients x where x.id = p_client_id;
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  v_status_only := coalesce(c.pack_key in ('funding', 'credit-repair'), false);
  -- the client's local month, as instants
  v_from := p_month::timestamp at time zone c.timezone;
  v_to := (p_month + interval '1 month')::timestamp at time zone c.timezone;
  v_last := (p_month + interval '1 month' - interval '1 day')::date;

  -- Leads in: contacts made in the month that came in as leads, by the source saved on the contact (its first touch: Tasks 45/47 fill it
  -- from the UTM when no source was sent). As the dashboard counts new leads: an import is not a lead; nor is a lead tool's test lead.
  select jsonb_build_object('total', coalesce(sum(s.n), 0),
                            'sources', coalesce(jsonb_agg(jsonb_build_object('source', s.source, 'leads', s.n) order by s.n desc, s.source nulls last), '[]'))
  into v_leads
  from (select nullif(btrim(k.source), '') as source, count(*)::int as n
        from public.contacts k
        where k.client_id = p_client_id and k.imported_at is null and not ('test_lead' = any (k.tags))
          and k.created_at >= v_from and k.created_at < v_to
        group by 1) s;

  -- Revenue by source (money; not for a funding or credit-repair client, whose deal values stay off the board, EN159): the totals of the
  -- invoices paid in the month, by the source of the deal's contact (an installment takes its parent's deal; no deal, the invoice's own
  -- contact). A parent split into installments is left out: its installments are counted as each is paid (invoice_totals' rule).
  if v_money and not v_status_only then
    select jsonb_build_object('cents', coalesce(sum(r.cents), 0), 'invoices', coalesce(sum(r.n), 0),
                              'sources', coalesce(jsonb_agg(jsonb_build_object('source', r.source, 'cents', r.cents, 'invoices', r.n) order by r.cents desc, r.source nulls last), '[]'))
    into v_revenue
    from (select nullif(btrim(k.source), '') as source, sum(i.total_cents)::bigint as cents, count(*)::int as n
          from public.invoices i
          left join public.invoices par on par.id = i.installment_of
          left join public.opportunities o on o.id = coalesce(i.opportunity_id, par.opportunity_id)
          left join public.contacts k on k.id = coalesce(o.contact_id, i.contact_id, par.contact_id)
          where i.client_id = p_client_id and i.status = 'paid' and i.kind in ('invoice', 'payment_link')
            and i.paid_at >= v_from and i.paid_at < v_to
            and not exists (select 1 from public.invoices x where x.installment_of = i.id)
          group by 1) r;

    -- Money recovered (money): payment_summary's recovered_cents for the month, Task 24's rule as EN227 tightened it (payment_effects: a
    -- message from the invoice's run went before the payment); its payments counted by the same rule. Net of refunds, by payment time.
    -- Deposits and installments collected (money) are their own line, never summed into recovered (EN227): payments on an installment
    -- invoice (Task 35), net of refunds, the payments that counted, by payment time.
    select jsonb_build_object('cents', (select s.recovered_cents from public.payment_summary(p_client_id, p_month, v_last) s),
                              'payments', count(*) filter (where p.recovered_by_enrollment_id is not null)),
           jsonb_build_object('cents', coalesce(sum(p.amount_cents - p.refunded_cents) filter (where i.installment_of is not null), 0),
                              'payments', count(*) filter (where i.installment_of is not null))
    into v_recovered, v_installments
    from public.payments p
    left join public.invoices i on i.id = p.invoice_id
    where p.client_id = p_client_id and p.status in ('succeeded', 'partially_refunded', 'refunded')
      and p.paid_at >= v_from and p.paid_at < v_to;
  end if;

  -- Done for you: what the CRM did in the month without a person doing it.
  select jsonb_build_object(
           -- texts and emails to customers that workflows sent (accepted by the provider, or recorded for a demo client), test runs left out
           'messages', count(*),
           'texts', count(*) filter (where m.channel = 'sms'),
           -- one-to-one: the transactional ones (a reply, a reminder, a confirmation), the only ones Time given back counts (EN227 c)
           'messages_one_to_one', count(*) filter (where m.purpose = 'transactional'),
           -- missed calls answered: the runs of a workflow only a missed call starts (Task 93's text-back) that sent a text
           'text_back', count(distinct m.enrollment_id) filter (where m.channel = 'sms' and cardinality(w.trigger_kinds) > 0
                                                               and w.trigger_kinds <@ array['call.missed'])
         )
  into v_done
  from public.messages m
  join public.enrollments e on e.id = m.enrollment_id and not e.test
  join public.workflows w on w.id = e.workflow_id
  where m.client_id = p_client_id and m.enrollment_id is not null and m.direction = 'out' and m.contact_id is not null
    and m.purpose in ('marketing', 'transactional') and m.status in ('sent', 'delivered', 'demo')
    and m.created_at >= v_from and m.created_at < v_to;

  v_done := v_done || jsonb_build_object(
    -- review replies posted on Google through Trifecta (Task 31 audits each one; actor null when a workflow posted it)
    'review_replies', (select count(*) from public.audit_log a
                       where a.client_id = p_client_id and a.action = 'review.replied' and a.created_at >= v_from and a.created_at < v_to),
    'review_replies_auto', (select count(*) from public.audit_log a
                            where a.client_id = p_client_id and a.action = 'review.replied' and a.actor_user_id is null
                              and a.created_at >= v_from and a.created_at < v_to),
    -- messages a person approved at an approval step (Task 32), test runs left out
    'approvals', (select count(*) from public.enrollment_events v
                  where v.client_id = p_client_id and v.kind = 'approved' and not v.test and v.created_at >= v_from and v.created_at < v_to),
    -- appointments customers booked online (Calendly, Cal.com; Task 48), made in the month and not cancelled
    'appointments', (select count(*) from public.appointments a
                     where a.client_id = p_client_id and a.source in ('calendly', 'calcom') and a.status <> 'cancelled'
                       and a.created_at >= v_from and a.created_at < v_to));

  -- A funding client's results in its own words (Funding HQ's rules): applications in = deals made in the funding pipelines; funded =
  -- won funding deals by their funding date; fees collected (money) = funding_money_stats, by each fee's last payment date.
  if c.pack_key = 'funding' then
    select jsonb_build_object(
             'applications', count(*) filter (where o.created_at >= v_from and o.created_at < v_to),
             'funded', count(*) filter (where s.kind = 'won' and o.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$'
                                          and pg_input_is_valid(o.custom ->> 'funded_on', 'date')
                                          and (o.custom ->> 'funded_on')::date between p_month and v_last),
             'fees_cents', case when v_money then (select f.fees_collected_cents from public.funding_money_stats(p_client_id, p_month, v_last) f) end)
    into v_funding
    from public.opportunities o
    join public.pipelines p on p.id = o.pipeline_id and p.key in ('business_funding', 'personal_funding')
    join public.pipeline_stages s on s.id = o.stage_id
    where o.client_id = p_client_id;
  end if;

  return jsonb_build_object('month', p_month, 'money', v_money, 'leads', v_leads, 'revenue', v_revenue, 'recovered', v_recovered, 'installments', v_installments,
                            'done', v_done, 'funding', v_funding);
end;
$$;

revoke execute on function public.results_month(bigint, date) from public, anon;
grant execute on function public.results_month(bigint, date) to authenticated, service_role;

-- ---------------------------------------------------------------- the email queue (M-1, M-2, I-4)

create or replace function public.results_email_claim(p_limit int) returns table (client_id bigint, user_id uuid, month date, tries int)
language sql security definer set search_path = ''
as $$
  with claimed as materialized (
    select e.client_id, e.user_id, e.month from private.results_emails e
    where e.status = 'queued' and (e.lease_until is null or e.lease_until < now())
    order by e.created_at, e.client_id, e.user_id
    limit greatest(coalesce(p_limit, 0), 0)
    for update skip locked
  )
  update private.results_emails e set lease_until = now() + interval '5 minutes'
  from claimed k
  where e.client_id = k.client_id and e.user_id = k.user_id and e.month = k.month
  returning e.client_id, e.user_id, e.month, e.tries;
$$;
revoke execute on function public.results_email_claim(int) from public, anon, authenticated;
grant execute on function public.results_email_claim(int) to service_role;

-- `tries` counts the failed sends: a retry adds one and waits 15 minutes; the third failure fails it.
create or replace function public.results_email_done(p_client_id bigint, p_user_id uuid, p_month date, p_outcome text, p_code text default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry') or (p_code is not null and p_code !~ '^[A-Z][A-Z0-9_]{0,39}$') then
    raise exception 'an outcome is sent, skipped or retry, with a code in capitals' using errcode = '22023';
  end if;
  update private.results_emails e
  set status = case p_outcome when 'sent' then 'sent' when 'skipped' then 'skipped' else case when e.tries + 1 >= 3 then 'failed' else 'queued' end end,
      code = case when p_outcome = 'sent' then null else p_code end,
      tries = e.tries + case when p_outcome = 'retry' then 1 else 0 end,
      sent_at = case when p_outcome = 'sent' then now() end,
      lease_until = case when p_outcome = 'retry' and e.tries + 1 < 3 then now() + interval '15 minutes' end
  where e.client_id = p_client_id and e.user_id = p_user_id and e.month = p_month and e.status = 'queued';
end;
$$;
revoke execute on function public.results_email_done(bigint, uuid, date, text, text) from public, anon, authenticated;
grant execute on function public.results_email_done(bigint, uuid, date, text, text) to service_role;

-- The page's email card (a member of the client, 42501 otherwise): the client the agency's mail goes out from (null when none is chosen or
-- it is in Deleted) and its name, whether that client has an email sender, a demo agency, whether the caller is an owner and gets it for
-- this client, when it was last sent to them, and their newest email row for this client (its month, status and code).
drop function public.results_email_status(bigint);
create function public.results_email_status(p_client_id bigint)
returns table (sender boolean, demo boolean, owner boolean, emailed boolean, last_sent_at timestamptz, alert_client_id bigint, alert_client_name text,
               last_month date, last_status text, last_code text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  return query
  select exists (select 1 from public.messaging_settings s where s.client_id = x.id and s.email_provider is not null),
         a.is_demo,
         exists (select 1 from public.agency_members m where m.agency_id = a.id and m.user_id = (select auth.uid()) and m.role = 'owner'),
         not exists (select 1 from private.results_email_optouts o where o.client_id = p_client_id and o.user_id = (select auth.uid())),
         (select max(e.sent_at) from private.results_emails e
          where e.client_id = p_client_id and e.user_id = (select auth.uid()) and e.status = 'sent'),
         x.id,
         x.name,
         l.month, l.status, l.code
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  left join public.clients x on x.id = a.alert_client_id and x.deleted_at is null
  left join lateral (select e.month, e.status, e.code from private.results_emails e
                     where e.client_id = p_client_id and e.user_id = (select auth.uid())
                     order by e.month desc limit 1) l on true
  where c.id = p_client_id;
end;
$$;
revoke execute on function public.results_email_status(bigint) from public, anon;
grant execute on function public.results_email_status(bigint) to authenticated;
