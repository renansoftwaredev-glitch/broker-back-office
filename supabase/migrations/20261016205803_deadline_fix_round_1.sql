-- Automation engine Task 92-9, fix round 1 (review M-1, M-2, M-3; ruling EN251). EN13: re-stamped before the engine merges; nothing
-- depends on the stamp.
--  * M-1: the hourly job and a skip or a mark take one lock per client (pg_advisory_xact_lock on 'state_deadlines:<client id>', the
--    codebase's advisory-lock pattern). public.state_deadline_skip and public.state_deadline_done take it before they read or write; the
--    job takes it before it makes a line's task and alerts, then reads the line again. Whichever comes second sees what the first committed:
--    a skip or a mark that waited closes the task the job made, and a job that waited makes no task for a line skipped or marked meanwhile.
--    Two "Mark as done" at once: the second finds the line done and returns false, with no second audit row.
--  * M-2(a): while a yearly date stays missed (C26), the job also alerts for the next date, so the next cycle still gets its 60/30/7 alerts
--    and its task. "Mark as done" on the missed date closes the deadline's tasks up to that date only, not the next cycle's.
--  * M-2(b): private.registration_firsts keeps the first time a client recorded a registration of each state and kind, also after the record
--    is deleted. A renewal's "the line was there that day" reads it, so deleting a held registration and recording it again does not clear
--    a missed date. Backfilled from today's registrations.
--  * M-3: skips recorded before C31 on a renewal (if_registered) are removed, each with one audit row (deadline.unskipped, no actor: the
--    system) whose `before` keeps who skipped it and when. The append-only audit log keeps the history, and the skip table, Funding HQ's
--    Not applying list and the open lines agree.
--  * Newest bodies: private.state_deadlines_open, private.state_deadline_alerts and public.state_deadline_skip from
--    20261016173943_deadline_audit_and_hq_setup.sql; public.state_deadline_done from 20261016182500_deadline_done_closes_task.sql. Grants
--    restated.

-- ---------------------------------------------------------------- the first time a registration was recorded (M-2b)

-- The first time the client recorded a registration of each state and kind. Kept when the record is deleted; gone with the client.
create table private.registration_firsts (
  client_id bigint not null references public.clients (id) on delete cascade,
  state char(2) not null,
  kind text not null,
  first_at timestamptz not null,
  primary key (client_id, state, kind)
);
revoke all on private.registration_firsts from public, anon, authenticated, service_role;
insert into private.registration_firsts (client_id, state, kind, first_at)
select client_id, state, kind, created_at from public.registrations;

-- After a registration is recorded (or its state or kind changed): its creation time is the first for that state and kind, unless an
-- earlier one is kept. Security definer: members write registrations, and private is closed to them.
create function private.registration_first() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.registration_firsts as f (client_id, state, kind, first_at) values (new.client_id, new.state, new.kind, new.created_at)
  on conflict (client_id, state, kind) do update set first_at = least(f.first_at, excluded.first_at);
  return null;
end;
$$;
revoke execute on function private.registration_first() from public, anon, authenticated, service_role;

create trigger registration_first after insert or update of client_id, state, kind on public.registrations
  for each row execute function private.registration_first();

-- ---------------------------------------------------------------- skips of renewals recorded before C31 (M-3)

with gone as (
  delete from private.state_deadline_skips s
  using private.state_deadlines d
  where d.state = s.state and d.kind = s.kind and d.if_registered
  returning s.client_id, s.state, s.kind, s.skipped_by, s.skipped_at
)
select private.audit(c.agency_id, g.client_id, 'deadline.unskipped', 'state_deadline', g.state || ':' || g.kind,
                     jsonb_build_object('skipped_by', g.skipped_by, 'skipped_at', g.skipped_at), null, null)
from gone g join public.clients c on c.id = g.client_id;

-- ---------------------------------------------------------------- the open deadlines (M-2b)

-- The deadlines not yet done of the funding clients in p_client_ids (null: every funding client), soonest first. A one-time date stays
-- listed after it passes until it is marked done. A yearly date: the last one before today while it is missed (the line was there that day
-- and nothing marked it done), else the next one on or after today.
create or replace function private.state_deadlines_open(p_client_ids bigint[], p_today date)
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
                                   or exists (select 1 from private.registration_firsts f
                                              where f.client_id = c.id and f.state = d.state and f.kind = d.kind
                                                and (f.first_at at time zone c.timezone)::date <= y.prev))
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

-- ---------------------------------------------------------------- the hourly job (M-1, M-2a)

create or replace function private.state_deadline_alerts(p_today date default null, p_client_id bigint default null) returns integer
language plpgsql set search_path = ''
as $$
declare
  v record;
  v_owner record;
  v_due date;
  v_left integer;
  v_mark integer;
  v_key text;
  v_text text;
  v_sent integer := 0;
begin
  for v in
    select d.*, c.timezone, coalesce(p_today, (now() at time zone c.timezone)::date) as today, s.every_year
    from private.state_deadlines_open(case when p_client_id is not null then array[p_client_id] end, p_today) d
    join public.clients c on c.id = d.client_id
    join private.state_deadlines s on s.state = d.state and s.kind = d.kind
  loop
    -- a missed yearly date stays listed (C26); the next one still gets its alerts and its task
    v_due := case when v.due_on < v.today and v.every_year is not null then (v.due_on + interval '1 year')::date else v.due_on end;
    v_left := v_due - v.today;
    continue when v_left < 0 or v_left > 60;
    -- the lock state_deadline_skip and state_deadline_done take, then the line read again by a new statement: a skip or a mark that
    -- committed since this job began is seen here, and one that waits for this lock sees the task made here
    perform pg_advisory_xact_lock(hashtextextended('state_deadlines:' || v.client_id, 0));
    continue when not exists (select 1 from private.state_deadlines_open(array[v.client_id], p_today) o
                              where o.state = v.state and o.kind = v.kind and o.due_on = v.due_on);
    v_mark := case when v_left <= 7 then 7 when v_left <= 30 then 30 else 60 end;
    v_key := 'deadline:' || v.state || ':' || v.kind || ':' || v_due;
    v_text := v.state_name || ': ' || v.what || ' by ' || to_char(v_due, 'Mon FMDD, YYYY');
    if not exists (select 1 from public.notifications n where n.client_id = v.client_id and starts_with(n.engine_key, v_key || ':')) then
      insert into public.tasks (client_id, title, due_at, assignee_user_id, engine_key)
      select v.client_id, v_text, (v_due + time '17:00') at time zone v.timezone, m.user_id, v_key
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

-- ---------------------------------------------------------------- does not apply (M-1)

-- Says that a deadline does not apply to a funding client (p_skip true), or that it does again (false). Owners and admins of the client's
-- agency, after MFA. A renewal of a registration the client holds always applies. A skip closes the deadline's open task; an undo reopens
-- nothing (the next due date's alert makes its own task). Each change writes one audit row. Returns whether anything changed. Takes the
-- client's deadline lock first, as the hourly job does.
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
  perform pg_advisory_xact_lock(hashtextextended('state_deadlines:' || p_client_id, 0));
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

-- ---------------------------------------------------------------- mark as done (M-1, M-2a)

-- Marks one of a funding client's open state deadlines done: records the registration (or the filing) of that state and kind as active,
-- with the next renewal date for a yearly duty (a year after the date it was due), who marked it and when, closes the deadline's open tasks
-- up to that date (a later cycle's task stays), and writes one audit row. Owners and admins of the client's agency, after MFA. Returns false
-- when the deadline is not open (marked a moment ago, or skipped). Takes the client's deadline lock before it reads the line, as the hourly
-- job does.
create or replace function public.state_deadline_done(p_client_id bigint, p_state text, p_kind text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_due date;
  v_renews date;
begin
  perform private.require_client_admin(p_client_id);
  perform pg_advisory_xact_lock(hashtextextended('state_deadlines:' || p_client_id, 0));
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
  update public.tasks t set done_at = now()
  where t.client_id = p_client_id and starts_with(t.engine_key, 'deadline:' || p_state || ':' || p_kind || ':')
    and right(t.engine_key, 10) <= v_due::text and t.done_at is null;
  perform private.audit(v_agency, p_client_id, 'deadline.marked_done', 'state_deadline', p_state || ':' || p_kind, null,
                        jsonb_build_object('due_on', v_due, 'renews_on', v_renews), (select auth.uid()));
  return true;
end;
$$;
revoke execute on function public.state_deadline_done(bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.state_deadline_done(bigint, text, text) to authenticated;
