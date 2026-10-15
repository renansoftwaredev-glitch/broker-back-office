-- Engine Task 91, "Monthly results: page and email" (Ruling EN224; task-91-brief.md).
--  * public.results_month(client, month): one month's numbers for the Results page and the email, from the client's own rows, on the
--    client's local month. A member reads it after require_client_access (42501 otherwise); the money lines (revenue by source, money
--    recovered, a funding client's fees) are null unless the caller holds the money power (money_client_ids: owners, admins, staff with the
--    money grant; EN10). The service role (the email) reads every line. Each number's definition is beside it below.
--  * The monthly email: on the 2nd of each month from 9:00 in the client's own time zone (until the month ends, so a missed hour catches
--    up), private.results_email_sweep (hourly) claims the clients due (EN190's CTE claim with a batch cap), marks the client's month done
--    once (private.results_months) and queues one row per owner of the client's agency who has not turned it off: the row's key
--    (client, owner, month) is the dedupe key, so an owner gets one email per client per month. The engine claims the rows
--    (public.results_email_claim), checks the transactional email rules (public.results_email_gate) and records each outcome
--    (public.results_email_done). A client in Deleted, not active, made this month, or in a demo agency is not swept.
--  * Per-user unsubscribe: public.results_email_set (any member, for themselves, on one client), audited results.email_on /
--    results.email_off; public.results_email_status tells the page whether there is a sender, whether the caller is an owner, gets the
--    email, and when it was last sent to them.
-- New functions only (no overloads); send_gate, call_record and health_check are not touched.

-- ---------------------------------------------------------------- the numbers

-- Workflow messages of a client in a period: the Results page's "Texts and emails sent by workflows" read.
create index messages_results_idx on public.messages (client_id, created_at) where enrollment_id is not null and direction = 'out';

create function public.results_month(p_client_id bigint, p_month date) returns jsonb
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

    -- Money recovered (money): payment_summary's recovered_cents for the month (Task 24: a payment whose invoice had a workflow run when
    -- it came in), plus deposits and installments collected (payments on an installment invoice, Task 35). Net of refunds, the payments
    -- that counted (succeeded or refunded in part or whole), by payment time; a payment that is both is counted once in the total.
    select jsonb_build_object(
             'after_reminder_cents', (select s.recovered_cents from public.payment_summary(p_client_id, p_month, v_last) s),
             'after_reminder_payments', count(*) filter (where p.recovered_by_enrollment_id is not null),
             'installments_cents', coalesce(sum(p.amount_cents - p.refunded_cents) filter (where i.installment_of is not null), 0),
             'installments_payments', count(*) filter (where i.installment_of is not null),
             'cents', coalesce(sum(p.amount_cents - p.refunded_cents) filter (where p.recovered_by_enrollment_id is not null or i.installment_of is not null), 0))
    into v_recovered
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

  return jsonb_build_object('month', p_month, 'money', v_money, 'leads', v_leads, 'revenue', v_revenue, 'recovered', v_recovered,
                            'done', v_done, 'funding', v_funding);
end;
$$;
revoke execute on function public.results_month(bigint, date) from public, anon;
grant execute on function public.results_month(bigint, date) to authenticated, service_role;

-- ---------------------------------------------------------------- the monthly email

-- An owner who turned the email off for a client (no row: it is on).
create table private.results_email_optouts (
  client_id bigint not null references public.clients (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (client_id, user_id)
);
create index results_email_optouts_user_idx on private.results_email_optouts (user_id);
revoke all on private.results_email_optouts from public, anon, authenticated, service_role;

-- A client's month swept (its emails queued), once.
create table private.results_months (
  client_id bigint not null references public.clients (id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  created_at timestamptz not null default now(),
  primary key (client_id, month)
);
revoke all on private.results_months from public, anon, authenticated, service_role;

-- One email per owner per client per month (the key is the dedupe key).
-- ponytail: rows are kept (one per owner per client per month); add a trim with the alerts' trim if the table ever grows large.
create table private.results_emails (
  client_id bigint not null references public.clients (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  status text not null default 'queued' check (status in ('queued', 'sent', 'skipped', 'failed')),
  code text check (code ~ '^[A-Z][A-Z0-9_]{0,39}$'),
  tries int not null default 0,
  lease_until timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (client_id, user_id, month)
);
create index results_emails_queued_idx on private.results_emails (created_at) where status = 'queued';
create index results_emails_user_idx on private.results_emails (user_id);
revoke all on private.results_emails from public, anon, authenticated, service_role;

-- The clients due (from 9:00 on the 2nd of their own month until it ends, made before that month, active, not in Deleted, not a demo
-- agency's), at most p_limit of them in id order (EN190: one claim, locked and skipped by a second sweep); each one's last month marked
-- swept, then one queued email per owner of its agency who has not turned it off. Returns the emails queued. p_now: the tests' clock.
create function private.results_email_sweep(p_limit int default 50, p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_n int;
begin
  with claimed as materialized (
    select c.id, (date_trunc('month', p_now at time zone c.timezone) - interval '1 month')::date as month
    from public.clients c
    join public.agencies a on a.id = c.agency_id
    where c.status = 'active' and c.deleted_at is null and not a.is_demo
      and (p_now at time zone c.timezone) >= date_trunc('month', p_now at time zone c.timezone) + interval '1 day 9 hours'
      and c.created_at < (date_trunc('month', p_now at time zone c.timezone) at time zone c.timezone)
      and not exists (select 1 from private.results_months m
                      where m.client_id = c.id and m.month = (date_trunc('month', p_now at time zone c.timezone) - interval '1 month')::date)
    order by c.id
    limit greatest(coalesce(p_limit, 0), 0)
    for no key update of c skip locked
  ), marked as (
    insert into private.results_months (client_id, month)
    select k.id, k.month from claimed k
    on conflict do nothing
    returning client_id, month
  )
  insert into private.results_emails (client_id, user_id, month)
  select k.client_id, m.user_id, k.month
  from marked k
  join public.clients c on c.id = k.client_id
  join public.agency_members m on m.agency_id = c.agency_id and m.role = 'owner'
  where not exists (select 1 from private.results_email_optouts o where o.client_id = k.client_id and o.user_id = m.user_id)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function private.results_email_sweep(int, timestamptz) from public, anon, authenticated, service_role;

select cron.schedule('results-emails', '7 * * * *', 'select private.results_email_sweep()');

-- The engine's claim on the queued emails (service role): at most p_limit whose lease ran out, each leased for 5 minutes and counted as a
-- try (EN190's claim pattern).
create function public.results_email_claim(p_limit int) returns table (client_id bigint, user_id uuid, month date, tries int)
language sql security definer set search_path = ''
as $$
  with claimed as materialized (
    select e.client_id, e.user_id, e.month from private.results_emails e
    where e.status = 'queued' and (e.lease_until is null or e.lease_until < now())
    order by e.created_at, e.client_id, e.user_id
    limit greatest(coalesce(p_limit, 0), 0)
    for update skip locked
  )
  update private.results_emails e set lease_until = now() + interval '5 minutes', tries = e.tries + 1
  from claimed k
  where e.client_id = k.client_id and e.user_id = k.user_id and e.month = k.month
  returning e.client_id, e.user_id, e.month, e.tries;
$$;
revoke execute on function public.results_email_claim(int) from public, anon, authenticated;
grant execute on function public.results_email_claim(int) to service_role;

-- The transactional email rules that apply to an email to the team (service role), before it goes; null when it may go, else why not:
-- NOT_OWNER (no longer an owner of the client's agency), UNSUBSCRIBED (turned it off since it was queued), CLIENT_CLOSED (in Deleted or not
-- active), COUNSEL_HOLD (the sending client holds every message, send_gate's gate 2), EMAIL_BOUNCED (the address bounced for good from the
-- sending client, gate 4b). The send_gate itself is for customers (a contact); this applies its email rules to a member's address.
create function public.results_email_gate(p_client_id bigint, p_user_id uuid, p_sender_client_id bigint, p_email text) returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when not exists (select 1 from public.clients c join public.agency_members m on m.agency_id = c.agency_id
                     where c.id = p_client_id and m.user_id = p_user_id and m.role = 'owner') then 'NOT_OWNER'
    when exists (select 1 from private.results_email_optouts o where o.client_id = p_client_id and o.user_id = p_user_id) then 'UNSUBSCRIBED'
    when not exists (select 1 from public.clients c where c.id = p_client_id and c.status = 'active' and c.deleted_at is null) then 'CLIENT_CLOSED'
    when coalesce((select (s.holds ->> 'all')::boolean from public.messaging_settings s where s.client_id = p_sender_client_id), false) then 'COUNSEL_HOLD'
    when p_email is null or exists (select 1 from private.email_suppressions x
                                    where x.client_id = p_sender_client_id and x.email_sha256 = private.email_hash(p_email)) then 'EMAIL_BOUNCED'
  end;
$$;
revoke execute on function public.results_email_gate(bigint, uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.results_email_gate(bigint, uuid, bigint, text) to service_role;

-- What happened to a claimed email (service role): sent; skipped (with why); or retry (tried again in 15 minutes, failed after 3 tries).
-- Only a queued row changes.
create function public.results_email_done(p_client_id bigint, p_user_id uuid, p_month date, p_outcome text, p_code text default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry') or (p_code is not null and p_code !~ '^[A-Z][A-Z0-9_]{0,39}$') then
    raise exception 'an outcome is sent, skipped or retry, with a code in capitals' using errcode = '22023';
  end if;
  update private.results_emails e
  set status = case p_outcome when 'sent' then 'sent' when 'skipped' then 'skipped' else case when e.tries >= 3 then 'failed' else 'queued' end end,
      code = case when p_outcome = 'sent' then null else p_code end,
      sent_at = case when p_outcome = 'sent' then now() end,
      lease_until = case when p_outcome = 'retry' and e.tries < 3 then now() + interval '15 minutes' end
  where e.client_id = p_client_id and e.user_id = p_user_id and e.month = p_month and e.status = 'queued';
end;
$$;
revoke execute on function public.results_email_done(bigint, uuid, date, text, text) from public, anon, authenticated;
grant execute on function public.results_email_done(bigint, uuid, date, text, text) to service_role;

-- The page's email card (a member of the client, 42501 otherwise): whether the agency has a sender (its alert client's email provider,
-- that client outside Deleted), whether it is a demo agency (nothing is sent), whether the caller is an owner (owners get it), whether
-- they get it for this client, and when it was last sent to them.
create function public.results_email_status(p_client_id bigint)
returns table (sender boolean, demo boolean, owner boolean, emailed boolean, last_sent_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  return query
  select exists (select 1 from public.messaging_settings s join public.clients x on x.id = s.client_id
                 where s.client_id = a.alert_client_id and s.email_provider is not null and x.deleted_at is null),
         a.is_demo,
         exists (select 1 from public.agency_members m where m.agency_id = a.id and m.user_id = (select auth.uid()) and m.role = 'owner'),
         not exists (select 1 from private.results_email_optouts o where o.client_id = p_client_id and o.user_id = (select auth.uid())),
         (select max(e.sent_at) from private.results_emails e
          where e.client_id = p_client_id and e.user_id = (select auth.uid()) and e.status = 'sent')
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  where c.id = p_client_id;
end;
$$;
revoke execute on function public.results_email_status(bigint) from public, anon;
grant execute on function public.results_email_status(bigint) to authenticated;

-- Turn the monthly email on or off for the caller on one client (any member who reaches it; only owners are sent it). Audited
-- results.email_on / results.email_off when it changes; asking for what is already so changes nothing.
create function public.results_email_set(p_client_id bigint, p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_changed int;
begin
  perform private.require_client_access(p_client_id);
  if p_on is null then
    raise exception 'on or off' using errcode = '22023';
  end if;
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  if p_on then
    delete from private.results_email_optouts o where o.client_id = p_client_id and o.user_id = (select auth.uid());
  else
    insert into private.results_email_optouts (client_id, user_id) values (p_client_id, (select auth.uid())) on conflict do nothing;
  end if;
  get diagnostics v_changed = row_count;
  if v_changed > 0 then
    perform private.audit(v_agency, p_client_id, case when p_on then 'results.email_on' else 'results.email_off' end, 'client',
                          p_client_id::text, null, null, (select auth.uid()));
  end if;
end;
$$;
revoke execute on function public.results_email_set(bigint, boolean) from public, anon;
grant execute on function public.results_email_set(bigint, boolean) to authenticated;
