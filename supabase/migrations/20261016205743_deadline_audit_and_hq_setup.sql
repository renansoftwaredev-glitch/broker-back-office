-- Automation engine Task 92-9 (ruling EN251): the funding deadline carries C24, C25, C26, C29, C30, C31 and C32, and Agency HQ's set-up
-- facts in SQL (C126). EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * registrations.done_by and done_at (C25): who marked a state deadline done, and when, set only by public.state_deadline_done from the
--    session (updated_by stays "who last wrote the row"). Members now write registrations through column grants that leave out who and
--    when (done_by, done_at, updated_by, created_at, updated_at); every column the registrations form writes is granted as before.
--  * private.state_deadlines_open (newest: 20261014115057_state_deadline_skips.sql) takes the client ids to work out (null: every
--    funding client, the hourly job's view), so it filters before it computes (C24). A yearly date that has passed stays due ("Past due")
--    until it is marked done, the registration lapses or the deadline is marked as not applying; it never rolls silently to next year
--    (C26). It counts as missed only if the line was there on that day: the client existed and, for a renewal, so did the registration.
--  * public.state_deadlines_due (newest: 20261014115057): the same rows, worked out only for the clients the caller reaches (C24; the
--    ponytail note goes). Grants restated.
--  * private.state_deadline_alerts (newest: 20261014113056_state_deadlines_private.sql): passes its one client as an array; every other
--    line is unchanged.
--  * public.state_deadline_skip (newest: 20261014115057): refuses "Does not apply" on a renewal of a held registration (C31); a skip
--    closes the open deadline:<state>:<kind>:* task in the same transaction (C29; an undo reopens nothing); each change writes one audit
--    row, deadline.skipped or deadline.unskipped (C25). Grants restated.
--  * public.state_deadlines_skipped (newest: 20261014115057): funding clients only, as state_deadlines_open (C30). Grants restated.
--  * public.state_deadline_done (new, C25): "Mark as done" in one transaction: the open line's renewal date, the registration with who and
--    when, and one audit row, deadline.marked_done. Owners and admins after MFA (private.require_client_admin: an unknown client and
--    another agency's both get 42501). It replaces the server action's read and upsert.
--  * public.agency_hq_summary (newest: 20261013222233_payments.sql): adds each client's Getting started facts (C126): has_contact,
--    workflow_on, its first location's phone and address, its sending providers and its connections, so Agency HQ's "x of y set up" is
--    one call that the 1,000-row cap never cuts. A new return type: dropped and re-created; grants restated.
--  * public.clients_with_contacts (20261016161240): dropped; agency_hq_summary's has_contact replaces it.

-- ---------------------------------------------------------------- registrations: who marked done, and when (C25)

alter table public.registrations
  add column done_by uuid references auth.users (id) on delete set null,
  add column done_at timestamptz;
create index registrations_done_by_idx on public.registrations (done_by);

revoke insert, update on public.registrations from authenticated;
grant insert (client_id, state, kind, number, status, renews_on, bond_cents, bond_expires_on, vault_document_id),
      update (client_id, state, kind, number, status, renews_on, bond_cents, bond_expires_on, vault_document_id)
  on public.registrations to authenticated;

-- ---------------------------------------------------------------- the open deadlines (C24, C26)

drop function private.state_deadlines_open(bigint, date);

-- The deadlines not yet done of the funding clients in p_client_ids (null: every funding client), soonest first. A one-time date stays
-- listed after it passes until it is marked done. A yearly date: the last one before today while it is missed (the line was there that day
-- and nothing marked it done), else the next one on or after today.
create function private.state_deadlines_open(p_client_ids bigint[], p_today date)
returns table (client_id bigint, agency_id bigint, client_name text, state text, state_name text, kind text, what text, due_on date,
               applies_to text, source_url text)
language sql stable set search_path = ''
as $$
  select c.id, c.agency_id, c.name, d.state::text, d.state_name, d.kind, d.what, x.due, d.applies_to, d.source_url
  from public.clients c
  cross join private.state_deadlines d
  cross join lateral (select coalesce(p_today, (now() at time zone c.timezone)::date) as today) t
  cross join lateral (
    select case when make_date(extract(year from t.today)::int, md.m, md.dd) < t.today
                then make_date(extract(year from t.today)::int, md.m, md.dd)
                else make_date(extract(year from t.today)::int - 1, md.m, md.dd) end as prev,
           case when make_date(extract(year from t.today)::int, md.m, md.dd) >= t.today
                then make_date(extract(year from t.today)::int, md.m, md.dd)
                else make_date(extract(year from t.today)::int + 1, md.m, md.dd) end as next
    from (select split_part(d.every_year, '-', 1)::int as m, split_part(d.every_year, '-', 2)::int as dd) md
  ) y
  cross join lateral (
    select coalesce(d.due_on,
                    case when (c.created_at at time zone c.timezone)::date <= y.prev
                              and (not d.if_registered
                                   or exists (select 1 from public.registrations r
                                              where r.client_id = c.id and r.state = d.state and r.kind = d.kind and r.status <> 'lapsed'
                                                and (r.created_at at time zone c.timezone)::date <= y.prev))
                              and not exists (select 1 from public.registrations r
                                              where r.client_id = c.id and r.state = d.state and r.kind = d.kind and r.status <> 'lapsed'
                                                and r.renews_on > y.prev)
                         then y.prev else y.next end) as due
  ) x
  where c.pack_key = 'funding' and c.deleted_at is null and (p_client_ids is null or c.id = any (p_client_ids))
    and (not d.if_registered
         or exists (select 1 from public.registrations r where r.client_id = c.id and r.state = d.state and r.kind = d.kind and r.status <> 'lapsed'))
    and not exists (select 1 from public.registrations r
                    where r.client_id = c.id and r.state = d.state and r.kind = d.kind and r.status <> 'lapsed'
                      and (d.every_year is null or r.renews_on > x.due))
    and not exists (select 1 from private.state_deadline_skips s where s.client_id = c.id and s.state = d.state and s.kind = d.kind)
  order by x.due, c.name, d.state;
$$;
revoke execute on function private.state_deadlines_open(bigint[], date) from public, anon, authenticated, service_role;

create or replace function public.state_deadlines_due(p_client_id bigint default null, p_today date default null)
returns table (client_id bigint, agency_id bigint, client_name text, state text, state_name text, kind text, what text, due_on date,
               applies_to text, source_url text)
language sql stable security definer set search_path = ''
as $$
  select d.* from private.state_deadlines_open(
    array(select a from private.accessible_client_ids() a where p_client_id is null or a = p_client_id), p_today) d
  order by d.due_on, d.client_name, d.state;
$$;
revoke execute on function public.state_deadlines_due(bigint, date) from public, anon, authenticated;
grant execute on function public.state_deadlines_due(bigint, date) to authenticated, service_role;

create or replace function private.state_deadline_alerts(p_today date default null, p_client_id bigint default null) returns integer
language plpgsql set search_path = ''
as $$
declare
  v record;
  v_owner record;
  v_left integer;
  v_mark integer;
  v_key text;
  v_text text;
  v_sent integer := 0;
begin
  for v in
    select d.*, c.timezone, coalesce(p_today, (now() at time zone c.timezone)::date) as today
    from private.state_deadlines_open(case when p_client_id is not null then array[p_client_id] end, p_today) d
    join public.clients c on c.id = d.client_id
  loop
    v_left := v.due_on - v.today;
    continue when v_left < 0 or v_left > 60;
    v_mark := case when v_left <= 7 then 7 when v_left <= 30 then 30 else 60 end;
    v_key := 'deadline:' || v.state || ':' || v.kind || ':' || v.due_on;
    v_text := v.state_name || ': ' || v.what || ' by ' || to_char(v.due_on, 'Mon FMDD, YYYY');
    if not exists (select 1 from public.notifications n where n.client_id = v.client_id and starts_with(n.engine_key, v_key || ':')) then
      insert into public.tasks (client_id, title, due_at, assignee_user_id, engine_key)
      select v.client_id, v_text, (v.due_on + time '17:00') at time zone v.timezone, m.user_id, v_key
      from public.agency_members m where m.agency_id = v.agency_id and m.role = 'owner'
      order by m.created_at, m.id limit 1
      on conflict (client_id, engine_key) do nothing;
    end if;
    for v_owner in
      select m.user_id from public.agency_members m where m.agency_id = v.agency_id and m.role = 'owner' order by m.created_at, m.id
    loop
      continue when exists (select 1 from public.notifications n
                            where n.client_id = v.client_id and n.engine_key = v_key || ':' || v_mark || ':' || v_owner.user_id);
      perform public.notification_add(v.client_id, v_owner.user_id,
        v_text || '. ' || case v_left when 0 then 'Due today.' when 1 then '1 day left.' else v_left || ' days left.' end,
        '/clients/' || v.client_id || '/funding', v_key || ':' || v_mark || ':' || v_owner.user_id);
      v_sent := v_sent + 1;
    end loop;
  end loop;
  return v_sent;
end;
$$;
revoke execute on function private.state_deadline_alerts(date, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- does not apply (C29, C30, C31, C25)

-- Says that a deadline does not apply to a funding client (p_skip true), or that it does again (false). Owners and admins of the client's
-- agency, after MFA. A renewal of a registration the client holds always applies. A skip closes the deadline's open task; an undo reopens
-- nothing (the next due date's alert makes its own task). Each change writes one audit row. Returns whether anything changed.
create or replace function public.state_deadline_skip(p_client_id bigint, p_state text, p_kind text, p_skip boolean) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_changed boolean;
begin
  perform private.require_client_admin(p_client_id);
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.pack_key = 'funding')
     or not exists (select 1 from private.state_deadlines d where d.state = p_state and d.kind = p_kind)
     or p_skip is null then
    raise exception 'not a deadline of this client' using errcode = '22023';
  end if;
  if p_skip then
    if exists (select 1 from private.state_deadlines d where d.state = p_state and d.kind = p_kind and d.if_registered) then
      raise exception 'a renewal of a registration the client holds always applies' using errcode = '22023';
    end if;
    insert into private.state_deadline_skips (client_id, state, kind, skipped_by) values (p_client_id, p_state, p_kind, (select auth.uid()))
    on conflict do nothing;
    v_changed := found;
    if v_changed then
      update public.tasks t set done_at = now()
      where t.client_id = p_client_id and starts_with(t.engine_key, 'deadline:' || p_state || ':' || p_kind || ':') and t.done_at is null;
    end if;
  else
    delete from private.state_deadline_skips s where s.client_id = p_client_id and s.state = p_state and s.kind = p_kind;
    v_changed := found;
  end if;
  if v_changed then
    perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id,
                          case when p_skip then 'deadline.skipped' else 'deadline.unskipped' end, 'state_deadline',
                          p_state || ':' || p_kind, null, null, (select auth.uid()));
  end if;
  return v_changed;
end;
$$;
revoke execute on function public.state_deadline_skip(bigint, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.state_deadline_skip(bigint, text, text, boolean) to authenticated;

-- The deadlines marked as not applying, of the funding clients the caller reaches after MFA (or of one client), with who and when.
create or replace function public.state_deadlines_skipped(p_client_id bigint default null)
returns table (client_id bigint, agency_id bigint, client_name text, state text, state_name text, kind text, what text, skipped_by uuid,
               skipped_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.agency_id, c.name, d.state::text, d.state_name, d.kind, d.what, s.skipped_by, s.skipped_at
  from private.state_deadline_skips s
  join public.clients c on c.id = s.client_id
  join private.state_deadlines d on d.state = s.state and d.kind = s.kind
  where c.pack_key = 'funding' and c.deleted_at is null and (p_client_id is null or c.id = p_client_id)
    and c.id = any (array(select private.accessible_client_ids()))
  order by c.name, d.state, d.kind;
$$;
revoke execute on function public.state_deadlines_skipped(bigint) from public, anon, authenticated;
grant execute on function public.state_deadlines_skipped(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- mark as done (C25)

-- Marks one of a funding client's open state deadlines done: records the registration (or the filing) of that state and kind as active,
-- with the next renewal date for a yearly duty (a year after the date it was due), who marked it and when, and one audit row. Owners and
-- admins of the client's agency, after MFA. Returns false when the deadline is not open (marked a moment ago, or skipped).
create function public.state_deadline_done(p_client_id bigint, p_state text, p_kind text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_due date;
  v_renews date;
begin
  perform private.require_client_admin(p_client_id);
  select o.agency_id, o.due_on, case when d.every_year is not null then (o.due_on + interval '1 year')::date end
  into v_agency, v_due, v_renews
  from private.state_deadlines_open(array[p_client_id], null) o
  join private.state_deadlines d on d.state = o.state and d.kind = o.kind
  where o.state = p_state and o.kind = p_kind;
  if not found then
    return false;
  end if;
  insert into public.registrations as r (client_id, state, kind, status, renews_on, done_by, done_at)
  values (p_client_id, p_state, p_kind, 'active', v_renews, (select auth.uid()), now())
  on conflict (client_id, state, kind) do update
    set status = 'active', renews_on = coalesce(excluded.renews_on, r.renews_on), done_by = excluded.done_by, done_at = excluded.done_at;
  perform private.audit(v_agency, p_client_id, 'deadline.marked_done', 'state_deadline', p_state || ':' || p_kind, null,
                        jsonb_build_object('due_on', v_due, 'renews_on', v_renews), (select auth.uid()));
  return true;
end;
$$;
revoke execute on function public.state_deadline_done(bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.state_deadline_done(bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- Agency HQ's set-up facts (C126)

drop function public.clients_with_contacts(bigint[]);

drop function public.agency_hq_summary();

create function public.agency_hq_summary()
returns table (
  client_id bigint,
  name text,
  pack_key text,
  pack_version int,
  timezone text,
  today date,
  client_since date,
  leads_7d int,
  leads_week int,
  last_lead_on date,
  open_value_cents bigint,
  won_month_cents bigint,
  overdue_tasks int,
  oldest_overdue_on date,
  last_sync_status text,
  billing_status text,
  monthly_fee_cents bigint,
  term_ends_on date,
  started_on date,
  went_live_on date,
  workflow_problems int,
  collected_month_cents bigint,
  has_contact boolean,
  workflow_on boolean,
  location_phone text,
  location_address text,
  email_provider text,
  sms_provider text,
  connections jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  with c as (
    select cl.id, cl.name, cl.pack_key, cl.pack_version, cl.timezone,
           (now() at time zone cl.timezone)::date as today,
           (cl.created_at at time zone cl.timezone)::date as client_since
    from public.clients cl
    where cl.status = 'active'
  ),
  -- Leads: contacts a person made, not imported ones (the dashboard rule). The week starts on the client's local Monday.
  -- parity Task 21: add deleted_at is null filters here
  leads as (
    select c.id as client_id,
           count(*) filter (where (k.created_at at time zone c.timezone)::date >= c.today - 6)::int as leads_7d,
           count(*) filter (where (k.created_at at time zone c.timezone)::date >= c.today - (extract(isodow from c.today)::int - 1))::int as leads_week,
           max((k.created_at at time zone c.timezone)::date) as last_lead_on
    from c
    join public.contacts k on k.client_id = c.id
    where k.imported_at is null
      and k.created_at >= now() - interval '61 days'
      and k.created_at <= now()
    group by c.id
  ),
  -- Deals: everything open, plus the won ones inside the 32-day window, summed per client; the month is the client's local month.
  -- date_trunc runs on a timestamp, so the result does not depend on the session time zone.
  -- parity Task 21: add deleted_at is null filters here
  deals as (
    select c.id as client_id,
           coalesce(sum(o.value_cents) filter (where o.status = 'open'), 0)::bigint as open_value_cents,
           coalesce(sum(o.value_cents) filter (
             where o.status = 'won' and (o.closed_at at time zone c.timezone)::date >= date_trunc('month', c.today::timestamp)::date
           ), 0)::bigint as won_month_cents
    from c
    join public.opportunities o on o.client_id = c.id
    where o.status = 'open'
       or (o.status = 'won' and o.closed_at >= now() - interval '32 days' and o.closed_at <= now())
    group by c.id
  ),
  -- Overdue: every open task past its due time, whoever it is assigned to.
  overdue as (
    select c.id as client_id,
           count(*)::int as overdue_tasks,
           min((t.due_at at time zone c.timezone)::date) as oldest_overdue_on
    from c
    join public.tasks t on t.client_id = c.id
    where t.done_at is null and t.due_at < now() and t.due_at >= now() - interval '5 years'
    group by c.id
  ),
  -- The newest sync job per client (highest id), whatever its status.
  sync as (
    select distinct on (j.client_id) j.client_id, j.status
    from public.sync_jobs j
    join c on c.id = j.client_id
    order by j.client_id, j.id desc
  ),
  -- Workflow problems (engine Task 16): what in the client's automations waits for a person, one count per client from one pass over
  -- each source. Test runs never count, nor a run paused because its workflow is off (it goes on by itself when the workflow is on), nor
  -- anything of a workflow in the trash. public.workflow_problems(client) names the same reasons per workflow for the workflow list (EN61):
  -- change both together (agency_hq_summary.test.sql checks that the two agree for every client).
  problems as (
    select p.client_id, sum(p.n)::int as workflow_problems
    from (
      -- runs that failed, or that a loop guard paused (spec §4.6); read through enrollments_problem_idx
      select e.client_id, 1 as n
      from public.enrollments e
      join public.workflows w on w.client_id = e.client_id and w.id = e.workflow_id
      where (e.status = 'failed' or (e.status = 'paused' and e.error_code in ('SELF_TRIGGER', 'LOOP_NODE_VISITS'))) and not e.test
        and w.deleted_at is null
      union all
      -- starts the 10-runs-a-day guard refused in the last 24 hours (the matcher's lines, which belong to no run)
      select h.client_id, 1
      from public.enrollment_events h
      join public.workflows w on w.client_id = h.client_id and w.id = h.workflow_id
      where h.enrollment_id is null and h.kind = 'blocked' and h.reason_code = 'RUNS_PER_DAY' and not h.test
        and h.created_at >= now() - interval '24 hours' and w.deleted_at is null
      union all
      -- connections that stopped working while a workflow that is on needs them in its live version (one count per connection)
      select k.client_id, 1
      from public.connections k
      where k.status = 'invalid'
        and exists (select from public.workflows w
                    join public.workflow_versions v on v.client_id = w.client_id and v.id = w.current_version_id
                    where w.client_id = k.client_id and w.enabled and w.deleted_at is null and k.provider = any (v.needs))
      union all
      -- schedules that stopped firing: engine_fire_schedules could not work out their next time (next_fire_at null while on)
      select w.client_id, 1
      from public.workflows w
      where w.enabled and w.deleted_at is null and w.next_fire_at is null and w.trigger_kinds @> array['schedule']
      union all
      -- stalled runs and events set aside in the last 24 hours, per workflow: members cannot read them, so a definer counts them for the
      -- caller's clients
      select x.client_id, x.problems from public.hq_engine_problems() x
    ) p
    group by p.client_id
  ),
  -- Collected (engine Task 24): payment_summary's rule over the client's local month so far. payments are read under row-level security
  -- (payment_reader_ids), through payments_paid_idx.
  collected as (
    select c.id as client_id, coalesce(sum(y.amount_cents - y.refunded_cents), 0)::bigint as collected_cents
    from c
    join public.payments y on y.client_id = c.id
    where y.status in ('succeeded', 'partially_refunded', 'refunded')
      and y.paid_at >= (date_trunc('month', c.today::timestamp) at time zone c.timezone) and y.paid_at <= now()
    group by c.id
  )
  select c.id, c.name, c.pack_key, c.pack_version, c.timezone, c.today, c.client_since,
         coalesce(l.leads_7d, 0), coalesce(l.leads_week, 0), l.last_lead_on,
         coalesce(d.open_value_cents, 0), coalesce(d.won_month_cents, 0),
         coalesce(o.overdue_tasks, 0), o.oldest_overdue_on,
         s.status,
         case when p.internal then null else b.billing_status end,
         case when p.internal then null else b.monthly_fee_cents end,
         case when p.internal then null else b.term_ends_on end,
         case when p.internal then null else b.started_on end,
         case when p.internal then null else b.went_live_on end,
         coalesce(pr.workflow_problems, 0),
         -- members have no usage on schema private: the money power comes from public.client_powers (security definer)
         case when coalesce(c.pack_key, '') in ('funding', 'credit-repair')
                   and not coalesce((select w.money from public.client_powers(c.id) w), false) then null
              else coalesce(y.collected_cents, 0) end,
         -- Getting started (C126): the facts Home's checklist reads, each under the caller's row-level security as Home's own reads
         exists (select from public.contacts k where k.client_id = c.id),
         exists (select from public.workflows w where w.client_id = c.id and w.enabled and w.deleted_at is null),
         loc.phone, loc.address,
         ms.email_provider, ms.sms_provider,
         (select coalesce(jsonb_agg(jsonb_build_object('provider', k.provider, 'status', k.status, 'scopes', k.scopes) order by k.id), '[]')
          from public.connections k where k.client_id = c.id)
  from c
  left join leads l on l.client_id = c.id
  left join deals d on d.client_id = c.id
  left join overdue o on o.client_id = c.id
  left join sync s on s.client_id = c.id
  left join public.client_billing b on b.client_id = c.id
  left join public.client_plans p on p.client_id = c.id
  left join problems pr on pr.client_id = c.id
  left join collected y on y.client_id = c.id
  left join public.messaging_settings ms on ms.client_id = c.id
  -- the client's first location (lowest id), as Home reads it
  left join lateral (select l.phone, l.address from public.locations l where l.client_id = c.id order by l.id limit 1) loc on true
  order by c.name, c.id;
$$;

revoke execute on function public.agency_hq_summary() from public, anon;
grant execute on function public.agency_hq_summary() to authenticated;
