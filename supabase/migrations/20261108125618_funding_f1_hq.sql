-- Task F1-2c: Funding HQ's reads (funding spec §17.0, §17.2, §18.2). All new; nothing re-created, no table or grant on a table changed.
--  * private.funding_phase(p_pipeline, p_stage): the SQL twin of src/lib/funding/phases.ts (PHASE_STAGES); a lost stage, a stage the map
--    does not name and another pipeline give null. tests/fixtures/funding/phases.json holds the map: the unit test checks phases.ts and the
--    pgTAP literal against it, and pgTAP checks this function against that literal.
--  * public.funding_hq_route(p_client_id, p_owner default null) returns jsonb (members: client access, the funding pack, the lender hub):
--    per phase the open files, the dollars asked, the stages' counts, the stuck files and the oldest; the sentence's facts; "needs you".
--    Counted in SQL over every open file, with no row cap (FX-0's C399 rule). p_owner keeps one owner's files.
--  * public.funding_hq_money(p_client_id, p_from, p_to) returns jsonb (the same, and the money grant, private.money_client_ids(); else
--    CR007): by the month the files funded, the funded amount, the commissions promised, not stated, paid, late, clawed back and not due;
--    the fees still to invoice.
--  * public.funding_scorecard(p_client_id, p_from, p_to) returns jsonb (members as the route): per lender, over the submissions sent in the
--    period, sent, approved, the median days to a decision, the funded files and, for money-grant holders only, their dollars and
--    commissions. Without the grant those keys are absent, never null.
-- Definers that check access first: their reads bypass row-level security, so each one repeats it (client access with MFA, the lender
-- hub's restrictive policy on the lender tables, the money grant on commissions and fees). search_path ''; the reads revoked from public
-- and anon and granted to authenticated; the private helpers no API role's. No registrations item and no state rule anywhere (Renan,
-- 2026-11-07). Indexes: none added; the plans at 1,001 files use existing ones (task-f1-2c-report.md).

-- ---------------------------------------------------------------- the phase map

create function private.funding_phase(p_pipeline text, p_stage text) returns text
language sql immutable set search_path = ''
as $$
  select case p_pipeline
    when 'business_funding' then case p_stage
      when 'new_application' then 'apply' when 'pre_qualified' then 'apply'
      when 'docs_needed' then 'documents' when 'docs_complete' then 'documents'
      when 'in_review' then 'review'
      when 'matching' then 'lenders' when 'submitted' then 'lenders'
      when 'decisions_in' then 'offers' when 'offer_accepted' then 'offers'
      when 'closing' then 'funded' when 'funded' then 'funded'
    end
    when 'personal_funding' then case p_stage
      when 'new_application' then 'apply' when 'pre_qualified' then 'apply'
      when 'docs_needed' then 'documents'
      when 'readiness_review' then 'review'
      when 'soft_pull_shopping' then 'lenders' when 'client_confirmed' then 'lenders' when 'applied' then 'lenders'
      when 'decisions_in' then 'offers'
      when 'funded' then 'funded'
    end
  end
$$;

-- ---------------------------------------------------------------- helpers

-- A deal's funding field as cents or a date, as funding_files reads them: null unless it is a whole number of cents or a YYYY-MM-DD day.
create function private.funding_custom_cents(p_custom jsonb, p_key text) returns bigint
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p_custom -> p_key) = 'number' and pg_input_is_valid(p_custom ->> p_key, 'bigint') then (p_custom ->> p_key)::bigint end
$$;
create function private.funding_custom_date(p_custom jsonb, p_key text) returns date
language sql immutable set search_path = ''
as $$
  select case when p_custom ->> p_key ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(p_custom ->> p_key, 'date') then (p_custom ->> p_key)::date end
$$;

-- The client of a Funding HQ read: 42501 when the caller cannot reach it (with MFA), 22023 for a client on another pack, PL001 without
-- the lender hub on its plan.
create function private.funding_hq_client(p_client_id bigint) returns public.clients
language plpgsql stable set search_path = ''
as $$
declare
  c public.clients;
begin
  perform private.require_client_access(p_client_id);
  select * into c from public.clients x where x.id = p_client_id and x.pack_key = 'funding';
  if not found then
    raise exception 'not a funding client' using errcode = '22023';
  end if;
  perform private.require_module(p_client_id, 'lender_hub');
  return c;
end;
$$;

-- A period of whole days, at most ten years [A] (so no read runs over an endless range), else 22023.
create function private.funding_hq_period(p_from date, p_to date) returns void
language plpgsql immutable set search_path = ''
as $$
begin
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_from > p_to or p_to - p_from > 3660 then
    raise exception 'a period from one day to the same or a later one, at most ten years' using errcode = '22023';
  end if;
end;
$$;

revoke execute on function private.funding_phase(text, text), private.funding_custom_cents(jsonb, text), private.funding_custom_date(jsonb, text),
  private.funding_hq_client(bigint), private.funding_hq_period(date, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the route

-- Keys (dates as YYYY-MM-DD, money in cents):
--   today, money (whether the caller holds the money grant)
--   open {files, asked_cents}: every open deal of the two funding pipelines; asked is amount_requested, a bad figure counts nothing
--   phases: the six, in order, each {phase, files, asked_cents, stages [{key, name, files}] (only stages with files, by position), stuck
--     (more than 7 days in its stage: STUCK_STAGE_DAYS, src/lib/funding/thresholds.ts), oldest_days (null with no file)}. A stage the map
--     does not name takes the phase of the nearest named one before it in the pipeline, else Apply (fileStagePhase in phases.ts).
--   funded_month {files, cents (money only)}: won funding deals whose funded_on is in the client's current month
--   stuck {files, oldest {opportunity_id, name, stage, phase, days} or null}
--   late_commissions (money only) {files, newest {opportunity_id, name, lender, cents, due_on, late_on} or null}: not received, its amount
--     stated, its late date past (payoutState in src/lib/funding/money.ts; Mark funded sets the late date only with the due date); the newest
--     by late date
--   needs {new_applications (open files in New Application with an online application's link), message_fallbacks (client messages whose
--     fallback task is still open), broker_address_missing (no address on the broker profile), renewals [{opportunity_id, name, check_on,
--     lender}] (funded files whose renewal check date is past or within 30 days [A], soonest first, with the lender of the newest funded
--     submission, or null)}
-- With p_owner, every part but broker_address_missing counts only deals of that owner (a message by its deal).
create function public.funding_hq_route(p_client_id bigint, p_owner uuid default null) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.clients := private.funding_hq_client(p_client_id);
  v_today date := (now() at time zone c.timezone)::date;
  v_money boolean := p_client_id in (select private.money_client_ids());
begin
  return (
    with st as (
      select s.id, s.key, s.name, s.position,
             coalesce(private.funding_phase(p.key, s.key),
                      (select private.funding_phase(p.key, b.key) from public.pipeline_stages b
                       where b.pipeline_id = s.pipeline_id and (b.position, b.id) < (s.position, s.id) and private.funding_phase(p.key, b.key) is not null
                       order by b.position desc, b.id desc limit 1),
                      'apply') as phase
      from public.pipelines p
      join public.pipeline_stages s on s.pipeline_id = p.id
      where p.client_id = p_client_id and p.key in ('business_funding', 'personal_funding')
    ),
    f as (
      select o.id, o.name, st.key, st.name as stage, st.position, st.phase, private.funding_custom_cents(o.custom, 'amount_requested') as asked,
             v_today - (o.stage_entered_at at time zone c.timezone)::date as days
      from public.opportunities o
      join st on st.id = o.stage_id
      where o.client_id = p_client_id and o.status = 'open' and (p_owner is null or o.owner_user_id = p_owner)
    ),
    w as (
      select o.id, o.name, private.funding_custom_cents(o.custom, 'funded_amount') as cents, private.funding_custom_date(o.custom, 'funded_on') as funded_on,
             private.funding_custom_date(o.custom, 'renewal_check_on') as check_on
      from public.opportunities o
      join public.pipelines p on p.id = o.pipeline_id
      where o.client_id = p_client_id and o.status = 'won' and p.client_id = p_client_id and p.key in ('business_funding', 'personal_funding')
        and (p_owner is null or o.owner_user_id = p_owner)
    ),
    lc as (
      select o.id, o.name, l.name as lender, m.expected_cents, m.due_on, m.late_on
      from public.commissions m
      join public.opportunities o on o.client_id = m.client_id and o.id = m.opportunity_id
      join public.lenders l on l.client_id = m.client_id and l.id = m.lender_id
      where m.client_id = p_client_id and v_money and m.received_on is null and m.expected_cents is not null and m.late_on < v_today
        and (p_owner is null or o.owner_user_id = p_owner)
    )
    select jsonb_build_object(
      'today', v_today,
      'money', v_money,
      'open', jsonb_build_object('files', (select count(*) from f), 'asked_cents', (select coalesce(sum(f.asked), 0) from f)),
      'phases', (select jsonb_agg(jsonb_build_object(
                   'phase', ph.phase,
                   'files', (select count(*) from f where f.phase = ph.phase),
                   'asked_cents', (select coalesce(sum(f.asked), 0) from f where f.phase = ph.phase),
                   'stages', coalesce((select jsonb_agg(jsonb_build_object('key', g.key, 'name', g.name, 'files', g.files) order by g.position, g.key)
                                       from (select f.key, (array_agg(f.stage order by f.position))[1] as name, min(f.position) as position, count(*) as files
                                             from f where f.phase = ph.phase group by f.key) g), '[]'),
                   'stuck', (select count(*) from f where f.phase = ph.phase and f.days > 7),
                   'oldest_days', (select max(f.days) from f where f.phase = ph.phase)) order by ph.n)
                 from unnest(array['apply', 'documents', 'review', 'lenders', 'offers', 'funded']) with ordinality ph (phase, n)),
      'funded_month', (select jsonb_build_object('files', count(*))
                              || case when v_money then jsonb_build_object('cents', coalesce(sum(w.cents), 0)) else '{}' end
                       from w where date_trunc('month', w.funded_on) = date_trunc('month', v_today)),
      'stuck', jsonb_build_object('files', (select count(*) from f where f.days > 7),
                                  'oldest', (select jsonb_build_object('opportunity_id', f.id, 'name', f.name, 'stage', f.stage, 'phase', f.phase, 'days', f.days)
                                             from f where f.days > 7 order by f.days desc, f.id limit 1)),
      'needs', jsonb_build_object(
        'new_applications', (select count(*) from f
                             where f.key = 'new_application'
                               and exists (select 1 from public.document_links l
                                           where l.client_id = p_client_id and l.opportunity_id = f.id and l.source = 'online_application')),
        'message_fallbacks', (select count(*) from public.client_messages q
                              join public.tasks t on t.id = q.task_id and t.client_id = q.client_id
                              left join public.opportunities o on o.client_id = q.client_id and o.id = q.opportunity_id
                              where q.client_id = p_client_id and q.status = 'task' and t.done_at is null
                                and (p_owner is null or o.owner_user_id = p_owner)),
        'broker_address_missing', not exists (select 1 from public.broker_profiles b where b.client_id = p_client_id and b.address ~ '\S'),
        'renewals', coalesce((select jsonb_agg(jsonb_build_object('opportunity_id', w.id, 'name', w.name, 'check_on', w.check_on, 'lender',
                                                 (select l.name from public.submissions x join public.lenders l on l.client_id = x.client_id and l.id = x.lender_id
                                                  where x.client_id = p_client_id and x.opportunity_id = w.id and x.status = 'funded'
                                                  order by x.id desc limit 1))
                                               order by w.check_on, w.id)
                              from w where w.check_on <= v_today + 30), '[]')))
      || case when v_money
              then jsonb_build_object('late_commissions', jsonb_build_object(
                     'files', (select count(*) from lc),
                     'newest', (select jsonb_build_object('opportunity_id', lc.id, 'name', lc.name, 'lender', lc.lender, 'cents', lc.expected_cents,
                                                          'due_on', lc.due_on, 'late_on', lc.late_on)
                                from lc order by lc.late_on desc, lc.id desc limit 1)))
              else '{}' end
  );
end;
$$;
revoke execute on function public.funding_hq_route(bigint, uuid) from public, anon;
grant execute on function public.funding_hq_route(bigint, uuid) to authenticated;

-- ---------------------------------------------------------------- the money

-- Keys: months [{month (YYYY-MM), files, funded_cents, promised_cents, not_stated, paid_cents, late_files, late_cents, clawback_cents,
-- not_due_cents}], one per month of the period, oldest first, over the won funding deals whose funded_on is in the period and each one's
-- commission (promised: the amount the agreement's rule gave; not stated: a commission with none; late and not due as payoutState says;
-- clawbacks: clawed back so far); to_invoice {files, cents}: those deals' fee lines still To invoice.
create function public.funding_hq_money(p_client_id bigint, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.clients := private.funding_hq_client(p_client_id);
  v_today date := (now() at time zone c.timezone)::date;
begin
  perform private.funding_hq_period(p_from, p_to);
  if not (p_client_id in (select private.money_client_ids())) then
    raise exception 'Only owners, admins and staff with money access see the money.' using errcode = 'CR007';
  end if;
  return (
    with d as (
      select o.id, private.funding_custom_cents(o.custom, 'funded_amount') as cents, private.funding_custom_date(o.custom, 'funded_on') as funded_on
      from public.opportunities o
      join public.pipelines p on p.id = o.pipeline_id
      where o.client_id = p_client_id and o.status = 'won' and p.client_id = p_client_id and p.key in ('business_funding', 'personal_funding')
        and private.funding_custom_date(o.custom, 'funded_on') between p_from and p_to
    ),
    dm as (
      select date_trunc('month', d.funded_on)::date as month, count(*) as files, coalesce(sum(d.cents), 0) as cents from d group by 1
    ),
    mm as (
      select date_trunc('month', d.funded_on)::date as month,
             coalesce(sum(m.expected_cents), 0) as promised,
             count(*) filter (where m.expected_cents is null) as not_stated,
             coalesce(sum(m.received_cents), 0) as paid,
             count(*) filter (where m.received_on is null and m.expected_cents is not null and m.late_on < v_today) as late_files,
             coalesce(sum(m.expected_cents) filter (where m.received_on is null and m.late_on < v_today), 0) as late_cents,
             coalesce(sum(m.clawed_back_cents), 0) as clawed,
             coalesce(sum(m.expected_cents) filter (where m.received_on is null and v_today < m.due_on), 0) as not_due
      from d
      join public.commissions m on m.client_id = p_client_id and m.opportunity_id = d.id
      group by 1
    )
    select jsonb_build_object(
      'months', (select jsonb_agg(jsonb_build_object(
                   'month', to_char(mo.month, 'YYYY-MM'), 'files', coalesce(dm.files, 0), 'funded_cents', coalesce(dm.cents, 0),
                   'promised_cents', coalesce(mm.promised, 0), 'not_stated', coalesce(mm.not_stated, 0), 'paid_cents', coalesce(mm.paid, 0),
                   'late_files', coalesce(mm.late_files, 0), 'late_cents', coalesce(mm.late_cents, 0), 'clawback_cents', coalesce(mm.clawed, 0),
                   'not_due_cents', coalesce(mm.not_due, 0)) order by mo.month)
                 from (select g::date as month from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') g) mo
                 left join dm on dm.month = mo.month
                 left join mm on mm.month = mo.month),
      'to_invoice', (select jsonb_build_object('files', count(*), 'cents', coalesce(sum(e.amount_cents), 0))
                     from d join public.deal_fees e on e.client_id = p_client_id and e.opportunity_id = d.id
                     where e.status = 'to_invoice'))
  );
end;
$$;
revoke execute on function public.funding_hq_money(bigint, date, date) from public, anon;
grant execute on function public.funding_hq_money(bigint, date, date) to authenticated;

-- ---------------------------------------------------------------- the lender scorecard

-- Keys: lenders [{lender_id, name, status, sent, approved, median_days_to_decision, funded_files} and, for money-grant holders only,
-- {funded_cents, promised_cents, not_stated, paid_cents, late_files, late_cents, short_files, short_cents, clawback_cents}], by name: every
-- active or paused lender and any other one sent to in the period. Counted over the submissions sent in the period (on the client's
-- calendar; a packaged one has no sent time), withdrawn ones not counted, as funding_lender_stats counts them: approved is at offer,
-- accepted or funded; the median days run from sent to decided over the decided ones (1 decimal); funded files are the deals of its funded
-- submissions, and the commission columns are those deals' commissions with that lender (a deal funded again with another lender credits
-- only that one; short: paid less than promised; late and clawbacks as funding_hq_money says).
create function public.funding_scorecard(p_client_id bigint, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.clients := private.funding_hq_client(p_client_id);
  v_today date := (now() at time zone c.timezone)::date;
  v_money boolean := p_client_id in (select private.money_client_ids());
begin
  perform private.funding_hq_period(p_from, p_to);
  return (
    with sent as (
      select x.lender_id, x.opportunity_id, x.status, extract(epoch from x.decided_at - x.submitted_at) / 86400 as decision_days
      from public.submissions x
      where x.client_id = p_client_id and x.status <> 'withdrawn' and (x.submitted_at at time zone c.timezone)::date between p_from and p_to
    ),
    k as (
      select s.lender_id, count(*) as sent, count(*) filter (where s.status in ('offer', 'accepted', 'funded')) as approved,
             round((percentile_cont(0.5) within group (order by s.decision_days::float8)
                      filter (where s.status in ('offer', 'accepted', 'funded', 'declined')))::numeric, 1) as decision
      from sent s
      group by s.lender_id
    ),
    fm as (
      select fd.lender_id, count(*) as files, coalesce(sum(private.funding_custom_cents(o.custom, 'funded_amount')), 0) as cents,
             coalesce(sum(m.expected_cents), 0) as promised,
             count(m.id) filter (where m.expected_cents is null) as not_stated,
             coalesce(sum(m.received_cents), 0) as paid,
             count(*) filter (where m.received_on is null and m.expected_cents is not null and m.late_on < v_today) as late_files,
             coalesce(sum(m.expected_cents) filter (where m.received_on is null and m.late_on < v_today), 0) as late_cents,
             count(*) filter (where m.received_cents < m.expected_cents) as short_files,
             coalesce(sum(m.expected_cents - m.received_cents) filter (where m.received_cents < m.expected_cents), 0) as short_cents,
             coalesce(sum(m.clawed_back_cents), 0) as clawed
      from (select distinct s.lender_id, s.opportunity_id from sent s where s.status = 'funded') fd
      join public.opportunities o on o.client_id = p_client_id and o.id = fd.opportunity_id
      left join public.commissions m on m.client_id = p_client_id and m.opportunity_id = fd.opportunity_id and m.lender_id = fd.lender_id
      group by fd.lender_id
    )
    select jsonb_build_object('lenders', coalesce(jsonb_agg(
             jsonb_build_object('lender_id', l.id, 'name', l.name, 'status', l.status, 'sent', coalesce(k.sent, 0), 'approved', coalesce(k.approved, 0),
                                'median_days_to_decision', k.decision, 'funded_files', coalesce(fm.files, 0))
             || case when v_money
                     then jsonb_build_object('funded_cents', coalesce(fm.cents, 0), 'promised_cents', coalesce(fm.promised, 0),
                                             'not_stated', coalesce(fm.not_stated, 0), 'paid_cents', coalesce(fm.paid, 0),
                                             'late_files', coalesce(fm.late_files, 0), 'late_cents', coalesce(fm.late_cents, 0),
                                             'short_files', coalesce(fm.short_files, 0), 'short_cents', coalesce(fm.short_cents, 0),
                                             'clawback_cents', coalesce(fm.clawed, 0))
                     else '{}' end
             order by l.name, l.id), '[]'))
    from public.lenders l
    left join k on k.lender_id = l.id
    left join fm on fm.lender_id = l.id
    where l.client_id = p_client_id and (l.status in ('active', 'paused') or k.lender_id is not null)
  );
end;
$$;
revoke execute on function public.funding_scorecard(bigint, date, date) from public, anon;
grant execute on function public.funding_scorecard(bigint, date, date) to authenticated;
