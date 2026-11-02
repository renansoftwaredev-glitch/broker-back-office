-- Task R5d-2 (spec R5d, D11): repeating bookings ("series").
--  1. public.appointment_series: a rule (daily; weekly on chosen weekdays; monthly on the same day or the nth weekday; every N of them; until
--     a date, a number of visits, or no end) in the client's local time (its zone kept on the series, so 9:00 stays 9:00 across a clock
--     change). Members read it; only these definers write it. Each visit is an ordinary appointment with series_id and series_index (its
--     place in the rule), so reminders, the Calendar, the record, Google write-back, Meet links, staff alerts and round robin see one
--     appointment each.
--  2. Places (private.series_local_at): a day the month lacks (the 31st in February) is the month's last day [A]; a fifth weekday the month
--     lacks is its last such weekday [A]; a local time a spring clock change skips is read as Postgres reads it (moved forward by the gap),
--     and one an autumn change repeats as its standard-time instant [A]. `shift` is a local wall-clock offset that moves every place from
--     first_index on (a "this and following" or "all" move), so places never renumber.
--  3. The horizon [A]: visits are made up to 24 ahead and up to 13 months ahead, whichever comes first (13, so a yearly series always has its
--     next visit made); the tick (pg_cron "appointment-series", every 15 minutes [A]) makes more. A series that cannot make its next visits
--     keeps a problem code, tells the client's owners and admins once, and holds a Health problem open until it can (never a silent stop).
--  4. Taken times (private.series_slot_problem): another appointment of the person then (with the calendar's buffers), a Google busy time,
--     or the person's hours, a closed day, their day's cap (private.calendar_rule_broken in reassign mode: the notice, the booking window and
--     the calendar's own cap are the booking page's rules, not a series'). The person chooses per change [A]: leave that visit out ('skip'),
--     or the nearest free time that day on the calendar's step ('nearest'). Every visit is checked under the person's booking lock.
--  5. One announcement at a time [A]: a made visit is held (private.series_holds): no appointment.* event and no staff alert, so no
--     confirmation or reminder yet, and a bulk change tells nobody of it. The tick announces a series' next visit (its appointment.booked,
--     so its confirmation and reminders, as any booking's) once no announced visit of the series is ahead and it starts within 60 days [A];
--     never while a visit of the series waits on Confirm new bookers or a deposit. So reminders run per visit, never 24 confirmations at
--     once, and never past the engine's 10 runs a day per contact and workflow.
--  6. Changes (public.appointment_series_change): this visit, this and the following ones, or all of them ahead (never one that has started
--     or is completed or a no-show [A]); a move shifts each by the same local offset and checks each again: a taken one stays at its old
--     time ('skip') or goes to the nearest free time that day ('nearest'); "this and following" from a later visit makes a new series from
--     it (Google Calendar's way [A]). The team's alert goes once per change (trifecta.series_quiet); the contact's words go once per change
--     from the server (src/lib/actions/series.ts), through the send gate and quiet hours.
--  7. Payments (D19 x D11): a service with a deposit is refused for a series (BK033) [A]; the deposit and balance paths are per booking and
--     a series' own rule for them is a carry. One visit of a series may still be asked for a deposit by itself (R5d-1's Ask).
--  8. The booking page: only when the calendar's repeat_booking switch is on (off by default [A]); weekly, every N weeks or monthly, 2 to 12
--     visits, never open-ended [A]; taken visits left out; Confirm new bookers holds the whole series until the first visit is confirmed.
--  Every p_dry_run runs the change itself inside a block that is then rolled back (BKDRY), so a preview is exactly what the change does.
--  Fix round 1 (EN521; this migration is unmerged, so it is edited in place): a held visit is announced once no announced visit of its line
--  (a series and the series split from it, root_id) is ahead of it (I1, M1); the tick closes the problems of series no longer on (I2),
--  takes deadlocks, serialization failures and lock or statement timeouts as a try for the next tick (I6), cancels, silently, the visits
--  ahead of a series whose Confirm new bookers visit was cancelled or passed unconfirmed, telling the team once of a lapse (I8), and drops
--  the holds of visits no longer booked ahead (M12); a change says when the series waits on Confirm new bookers, so nobody is told (I3);
--  a series a member makes is the staff's, and the booking page's day cap counts a series once (I5, private.booking_page_full); the plan
--  marks visits past the days Google Calendar is read (I7); the page takes only its own cadences (M3); a visit being moved does not count
--  against its person's day cap (M8, private.calendar_rule_broken's p_ignore).
--  Fix round 2 (EN522): the tick, not the trigger, decides a line waiting on Confirm new bookers: a visit of the line the team confirmed or
--  marked Completed is the booker's confirmation (the wait ends; a waiting visit still ahead is announced then, one that is over is not);
--  a lapse only once the waiting visit is over by 12 hours [A], or a No-show; a lapse, or the team's cancel of the waiting visit, cancels
--  the line's held visits ahead (never one already announced), and a lapse tells the team once; one announcement candidate per line (Rm1).

-- ---------------------------------------------------------------- 1. the series

create table public.appointment_series (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  calendar_id bigint,
  assigned_user_id uuid references auth.users (id) on delete set null,
  service_id bigint,
  opportunity_id bigint,
  title text not null check (char_length(title) between 1 and 200),
  minutes int not null check (minutes between 5 and 1440),
  location_text text check (char_length(location_text) between 1 and 300),
  notes text check (char_length(notes) between 1 and 2000),
  visitor_zone text check (char_length(visitor_zone) between 1 and 64), -- the booker's own zone (appointments.timezone)
  timezone text not null check (char_length(timezone) between 1 and 64), -- the zone the rule's local times are in
  anchor_local timestamp not null, -- place 1, local wall time
  freq text not null check (freq in ('daily', 'weekly', 'monthly')),
  every smallint not null,
  weekdays smallint[],
  month_by text check (month_by in ('day', 'weekday')),
  until_on date,
  max_count int check (max_count between 2 and 500),
  shift interval not null default interval '0',
  first_index int not null default 1 check (first_index >= 1),
  root_id bigint, -- fix 1 (M1): the series this one was split from by "this and following" (the first of the line); null: the first itself
  last_index int,
  made_index int not null default 1,
  taken text not null default 'skip' check (taken in ('skip', 'nearest')),
  status text not null default 'active' check (status in ('active', 'ended', 'cancelled')),
  problem text check (problem ~ '^[A-Z0-9_]{1,64}$'),
  problem_at timestamptz,
  checked_at timestamptz,
  booked_via text not null default 'staff' check (booked_via in ('staff', 'booking_page')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  check (every between 1 and case freq when 'daily' then 30 else 12 end),
  check ((freq = 'weekly') = (weekdays is not null)),
  check (weekdays is null or (cardinality(weekdays) between 1 and 7 and weekdays <@ '{0,1,2,3,4,5,6}'::smallint[])),
  check ((freq = 'monthly') = (month_by is not null)),
  check (until_on is null or max_count is null),
  check (last_index is null or last_index >= first_index - 1),
  check (made_index >= first_index - 1),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade,
  foreign key (client_id, calendar_id) references public.calendars (client_id, id) on delete set null (calendar_id),
  foreign key (client_id, service_id) references public.services (client_id, id) on delete set null (service_id),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id)
);
comment on table public.appointment_series is
  'Task R5d-2 (D11): a repeating booking''s rule; its visits are appointments (series_id). Written only by the appointment_series_* definers.';
create index appointment_series_contact_idx on public.appointment_series (client_id, contact_id);
create index appointment_series_calendar_idx on public.appointment_series (client_id, calendar_id) where calendar_id is not null;
create index appointment_series_service_idx on public.appointment_series (client_id, service_id) where service_id is not null;
create index appointment_series_deal_idx on public.appointment_series (client_id, opportunity_id) where opportunity_id is not null;
create index appointment_series_person_idx on public.appointment_series (assigned_user_id) where assigned_user_id is not null;
create index appointment_series_created_by_idx on public.appointment_series (created_by) where created_by is not null;
create index appointment_series_active_idx on public.appointment_series (checked_at nulls first) where status = 'active';
create trigger set_updated_at before update on public.appointment_series for each row execute function private.set_updated_at();
create trigger reject_sensitive before insert or update of title on public.appointment_series
  for each row execute function private.reject_sensitive('title');
create trigger reject_sensitive_notes before insert or update of notes on public.appointment_series
  for each row execute function private.reject_sensitive('notes');

alter table public.appointment_series enable row level security;
revoke all on public.appointment_series from anon, authenticated, service_role;
grant select on public.appointment_series to authenticated;
grant select, insert, update, delete on public.appointment_series to service_role;
create policy appointment_series_select on public.appointment_series for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

alter table public.appointments
  add column series_id bigint,
  add column series_index int check (series_index >= 1),
  add constraint appointments_series_fkey foreign key (client_id, series_id)
    references public.appointment_series (client_id, id) on delete set null (series_id);
comment on column public.appointments.series_id is 'Task R5d-2: the repeating booking this visit belongs to (series_index: its place in the rule).';
-- one visit per place of a series: a place is never made twice (and the series' foreign key's index)
create unique index appointments_series_index_key on public.appointments (client_id, series_id, series_index) where series_id is not null;

-- Visits made and not yet announced (5. above): their events and alerts wait; the tick announces the next one.
create table private.series_holds (
  appointment_id bigint primary key references public.appointments (id) on delete cascade,
  client_id bigint not null,
  series_id bigint not null
);
create index series_holds_series_idx on private.series_holds (series_id);
alter table private.series_holds enable row level security;
revoke all on private.series_holds from public, anon, authenticated, service_role;

-- The booking page offers repeating only when the calendar turns it on (off by default [A]).
alter table public.calendars add column repeat_booking boolean not null default false;
comment on column public.calendars.repeat_booking is 'R5d-2: the booking page offers "Repeat this visit" (weekly or monthly, 2 to 12 visits).';
-- a booking page setting, so audited: the trigger as 20261030195335_booking_payments.sql left it, plus repeat_booking
drop trigger audit_settings on public.calendars;
create trigger audit_settings after insert or delete or update of name, slug, type, owner_user_id, description, service_id, duration_min,
  slot_interval_min, buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, daily_cap, location_kind, location_text, color,
  search_listed, confirm_new_bookers, started_leads, questions, allow_cancel, allow_reschedule, change_hours, change_message, rr_mode, group_id,
  balance_invoice, repeat_booking
  on public.calendars for each row execute function private.audit_settings();

-- ---------------------------------------------------------------- 2. the rule

-- The rule from the screen's JSON {freq, every, weekdays, month_by, until, count} with place 1 at p_first (local wall time in p_zone), as
-- an unsaved series row; BK032 for anything else. A weekly rule's weekdays include place 1's day; until is after place 1 and within 5
-- years of it [A]; count is 2 to 500 [A]; every is 1 to 30 days, or 1 to 12 weeks or months [A]; until and count not both.
create function private.series_rule(p_rule jsonb, p_first timestamp, p_zone text) returns public.appointment_series
language plpgsql stable set search_path = ''
as $$
declare
  s public.appointment_series;
  v_days text[];
begin
  if jsonb_typeof(p_rule) is distinct from 'object' or coalesce(p_rule ->> 'freq', '') not in ('daily', 'weekly', 'monthly')
     or coalesce(p_rule ->> 'every', '') !~ '^[0-9]{1,2}$'
     or coalesce(jsonb_typeof(p_rule -> 'until'), 'null') not in ('string', 'null')
     or coalesce(jsonb_typeof(p_rule -> 'count'), 'null') not in ('number', 'null')
     or coalesce(jsonb_typeof(p_rule -> 'weekdays'), 'null') not in ('array', 'null') then
    raise exception 'how often it repeats' using errcode = 'BK032';
  end if;
  s.freq := p_rule ->> 'freq';
  s.every := (p_rule ->> 'every')::smallint;
  s.timezone := p_zone;
  s.anchor_local := p_first;
  s.shift := interval '0';
  s.first_index := 1;
  s.made_index := 1;
  s.status := 'active';
  if s.every < 1 or s.every > (case s.freq when 'daily' then 30 else 12 end) then
    raise exception 'how often it repeats' using errcode = 'BK032';
  end if;
  if s.freq = 'weekly' then
    v_days := array(select jsonb_array_elements_text(coalesce(p_rule -> 'weekdays', '[]')));
    if cardinality(v_days) = 0 or exists (select 1 from unnest(v_days) d where d !~ '^[0-6]$') then
      raise exception 'which days of the week' using errcode = 'BK032';
    end if;
    s.weekdays := array(select distinct d::smallint from unnest(v_days) d order by 1);
    if not extract(dow from p_first)::smallint = any (s.weekdays) then
      raise exception 'the first visit''s day is one of them' using errcode = 'BK032';
    end if;
  elsif s.freq = 'monthly' then
    s.month_by := p_rule ->> 'month_by';
    if s.month_by is null or s.month_by not in ('day', 'weekday') then
      raise exception 'which day of the month' using errcode = 'BK032';
    end if;
  end if;
  if nullif(p_rule ->> 'until', '') is not null then
    if p_rule ->> 'until' !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'the last day' using errcode = 'BK032';
    end if;
    begin
      s.until_on := (p_rule ->> 'until')::date;
    exception when others then
      raise exception 'the last day' using errcode = 'BK032';
    end;
    if s.until_on <= p_first::date or s.until_on > (p_first + interval '5 years')::date then
      raise exception 'the last day' using errcode = 'BK032';
    end if;
  end if;
  if p_rule ->> 'count' is not null then
    if (case when p_rule ->> 'count' ~ '^[0-9]{1,3}$' then (p_rule ->> 'count')::int else 0 end) not between 2 and 500 or s.until_on is not null then
      raise exception 'how many visits' using errcode = 'BK032';
    end if;
    s.max_count := (p_rule ->> 'count')::int;
  end if;
  return s;
end;
$$;
revoke execute on function private.series_rule(jsonb, timestamp, text) from public, anon, authenticated, service_role;

-- Place n's local wall time by the rule, before the shift; null past the series' end (its count, its last day, or where it was cut).
-- Weekly: the chosen weekdays from place 1's week on, every N weeks; monthly: place 1's day of the month (or the month's last day), or its
-- nth weekday (a fifth one: the month's last such weekday).
create function private.series_local_at(s public.appointment_series, n int) returns timestamp
language plpgsql immutable set search_path = ''
as $$
declare
  v_day date := s.anchor_local::date;
  v_dow int := extract(dow from s.anchor_local)::int;
  v_days int[];
  v_first int;
  v_m int;
  v_month date;
  v_last date;
  v_nth int;
  v_out date;
begin
  if n is null or n < 1 or (s.max_count is not null and n > s.max_count) or (s.last_index is not null and n > s.last_index) then
    return null;
  end if;
  if s.freq = 'daily' then
    v_out := v_day + (n - 1) * s.every;
  elsif s.freq = 'weekly' then
    v_days := array(select distinct d from unnest(s.weekdays) d order by 1);
    v_first := (select count(*) from unnest(v_days) d where d >= v_dow); -- the chosen days left in place 1's week, place 1's included
    if n <= v_first then
      v_out := v_day - v_dow + v_days[cardinality(v_days) - v_first + n];
    else
      v_m := n - v_first - 1;
      v_out := v_day - v_dow + 7 * s.every * (v_m / cardinality(v_days) + 1) + v_days[v_m % cardinality(v_days) + 1];
    end if;
  else
    v_month := (date_trunc('month', v_day::timestamp) + make_interval(months => (n - 1) * s.every))::date;
    v_last := (v_month + interval '1 month - 1 day')::date;
    if s.month_by = 'day' then
      v_out := least(v_month + (extract(day from v_day)::int - 1), v_last);
    else
      v_nth := (extract(day from v_day)::int - 1) / 7 + 1;
      if v_nth = 5 then
        v_out := v_last - ((extract(dow from v_last)::int - v_dow + 7) % 7);
      else
        v_out := v_month + ((v_dow - extract(dow from v_month)::int + 7) % 7) + 7 * (v_nth - 1);
      end if;
    end if;
  end if;
  if s.until_on is not null and v_out > s.until_on then
    return null;
  end if;
  return v_out + s.anchor_local::time;
end;
$$;
revoke execute on function private.series_local_at(public.appointment_series, int) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 3. taken times

-- Why p_member cannot take p_start for p_len on calendar c, or null: PAST (it has started), TAKEN (another appointment of theirs then, with
-- the calendar's buffers, as private.appointment_taken, leaving out p_ignore), BUSY (a Google busy time), or calendar_rule_broken's code
-- in reassign mode: BK014 their hours, BK015 a closed day, BK018 their day's cap.
create function private.series_slot_problem(c public.calendars, p_member uuid, p_start timestamptz, p_len interval, p_ignore bigint[])
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_before interval := make_interval(mins => c.buffer_before_min);
  v_after interval := make_interval(mins => c.buffer_after_min);
begin
  if p_start <= now() then
    return 'PAST';
  end if;
  if exists (select 1 from public.appointments a
             where a.client_id = c.client_id and a.assigned_user_id = p_member and a.status <> 'cancelled'
               and a.id <> all (coalesce(p_ignore, '{}'))
               and a.starts_at > p_start - interval '2 days' and a.starts_at < p_start + p_len + v_after + v_before
               and a.ends_at > p_start - v_before - v_after) then
    return 'TAKEN';
  end if;
  if private.google_busy_at(c, p_member, p_start, p_len) then
    return 'BUSY';
  end if;
  return private.calendar_rule_broken(c, p_member, p_start, p_len, true, p_ignore);
end;
$$;
revoke execute on function private.series_slot_problem(public.calendars, uuid, timestamptz, interval, bigint[]) from public, anon, authenticated, service_role;

-- The free start nearest p_want on its local day (zone p_zone), stepping by the calendar's slot interval from p_want, the earlier one first
-- on a tie; null when the day has none.
-- ponytail: up to two checks per step across the day (288 at a 5-minute step); read the day's free starts once if full days get slow.
create function private.series_nearest(c public.calendars, p_member uuid, p_want timestamptz, p_len interval, p_zone text, p_ignore bigint[])
returns timestamptz
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_local timestamp := p_want at time zone p_zone;
  v_step interval := make_interval(mins => c.slot_interval_min);
  v_k int := 1;
  v_side int;
  v_try timestamp;
  v_any boolean;
begin
  loop
    v_any := false;
    foreach v_side in array array[-1, 1] loop
      v_try := v_local + v_side * v_k * v_step;
      continue when v_try::date <> v_local::date;
      v_any := true;
      if private.series_slot_problem(c, p_member, v_try at time zone p_zone, p_len, p_ignore) is null then
        return v_try at time zone p_zone;
      end if;
    end loop;
    exit when not v_any;
    v_k := v_k + 1;
  end loop;
  return null;
end;
$$;
revoke execute on function private.series_nearest(public.calendars, uuid, timestamptz, interval, text, bigint[]) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 4. making visits

-- Fix 1 (I7): how far ahead the person's Google busy times are read (the poll's window: the client's longest booking window plus a day, as
-- public.engine_busy_people asks), or null when their busy times do not count. A visit from then on is checked against the calendar only.
create function private.series_busy_read(p_client_id bigint, p_member uuid) returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select case when private.person_busy_on(p_client_id, p_member)
              then now() + make_interval(days => coalesce((select max(k.max_days_ahead) from public.calendars k where k.client_id = p_client_id and k.active), 1) + 1)
         end;
$$;
revoke execute on function private.series_busy_read(bigint, uuid) from public, anon, authenticated, service_role;

-- Fix 1 (I3): whether a series' line (it and the series split from the same first) has a visit waiting on Confirm new bookers: then nobody
-- is told of a change, and the screens show no Tell box.
create function private.series_confirm_held(p_series bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.appointment_series x
                 join public.appointment_series y on coalesce(y.root_id, y.id) = coalesce(x.root_id, x.id) and y.client_id = x.client_id
                 join public.appointments b on b.series_id = y.id
                 join private.booking_confirms f on f.appointment_id = b.id
                 where x.id = p_series and f.held);
$$;
revoke execute on function private.series_confirm_held(bigint) from public, anon, authenticated, service_role;

-- Fix 1 (I3): the board's read of which of these series wait on Confirm new bookers (the member's own clients only).
create function public.appointment_series_held(p_ids bigint[]) returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select x.id from public.appointment_series x
  where x.id = any (p_ids) and x.client_id = any (array(select private.accessible_client_ids())) and private.series_confirm_held(x.id);
$$;
revoke execute on function public.appointment_series_held(bigint[]) from public, anon, authenticated, service_role;
grant execute on function public.appointment_series_held(bigint[]) to authenticated;

-- Makes series s's places after made_index up to the horizon (24 visits ahead, 13 months ahead [A]), each under the person's booking lock
-- and checked; a taken place is left out, or moved to the nearest free time that day when s.taken says so. A made visit is held and tells
-- nobody. Returns {visits: [{index, starts_at, wanted, problem, moved}], ended}: ended when the rule has no place left. BK002: the calendar
-- is gone; BK007: the person is no longer on it.
create function private.series_make(s public.appointment_series) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calendars;
  v_len interval := make_interval(mins => s.minutes);
  v_n int := s.made_index;
  v_ahead int;
  v_local timestamp;
  v_want timestamptz;
  v_at timestamptz;
  v_problem text;
  v_moved boolean;
  v_rows jsonb := '[]';
  v_ended boolean := false;
  v_id bigint;
  v_hold text := coalesce(current_setting('trifecta.booking_hold', true), '');
  v_quiet text := coalesce(current_setting('trifecta.series_quiet', true), '');
  v_read timestamptz;
begin
  select * into c from public.calendars k where k.client_id = s.client_id and k.id = s.calendar_id;
  if not found then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  if s.assigned_user_id is null
     or not exists (select 1 from public.calendar_members cm where cm.client_id = c.client_id and cm.calendar_id = c.id and cm.user_id = s.assigned_user_id) then
    raise exception 'not a member of this calendar' using errcode = 'BK007';
  end if;
  v_read := private.series_busy_read(s.client_id, s.assigned_user_id);
  v_ahead := (select count(*) from public.appointments a where a.series_id = s.id and a.status in ('booked', 'confirmed') and a.starts_at > now());
  loop
    v_local := private.series_local_at(s, v_n + 1);
    if v_local is null then
      v_ended := true;
      exit;
    end if;
    v_want := (v_local + s.shift) at time zone s.timezone;
    exit when v_ahead >= 24 or v_want >= now() + interval '13 months';
    v_n := v_n + 1;
    v_at := v_want;
    v_moved := false;
    perform private.booking_locks(c, array[s.assigned_user_id], v_want);
    v_problem := private.series_slot_problem(c, s.assigned_user_id, v_want, v_len, null);
    if v_problem is not null and v_problem <> 'PAST' and s.taken = 'nearest' then
      v_at := private.series_nearest(c, s.assigned_user_id, v_want, v_len, s.timezone, null);
      if v_at is null then
        v_at := v_want;
      else
        perform private.booking_locks(c, array[s.assigned_user_id], v_at);
        v_problem := null;
        v_moved := true;
      end if;
    end if;
    v_rows := v_rows || jsonb_build_object('index', v_n, 'starts_at', v_at, 'wanted', v_want, 'problem', v_problem, 'moved', v_moved,
                                           'beyond', v_read is not null and v_at >= v_read);
    continue when v_problem is not null;
    v_ahead := v_ahead + 1;
    perform set_config('trifecta.booking_hold', 'on', true);
    perform set_config('trifecta.series_quiet', 'on', true);
    insert into public.appointments (client_id, contact_id, opportunity_id, title, starts_at, ends_at, calendar_id, assigned_user_id, service_id,
                                     location_text, notes, timezone, booked_via, series_id, series_index)
    values (s.client_id, s.contact_id, s.opportunity_id, s.title, v_at, v_at + v_len, s.calendar_id, s.assigned_user_id, s.service_id,
            s.location_text, s.notes, s.visitor_zone, s.booked_via, s.id, v_n)
    returning id into v_id;
    insert into private.series_holds (appointment_id, client_id, series_id) values (v_id, s.client_id, s.id);
    perform set_config('trifecta.booking_hold', v_hold, true);
    perform set_config('trifecta.series_quiet', v_quiet, true);
  end loop;
  update public.appointment_series x
  set made_index = v_n, status = case when v_ended and x.status = 'active' then 'ended' else x.status end, checked_at = now()
  where x.id = s.id;
  return jsonb_build_object('visits', v_rows, 'ended', v_ended);
end;
$$;
revoke execute on function private.series_make(public.appointment_series) from public, anon, authenticated, service_role;

-- A series with visit v (booked or confirmed, ahead, in no series) as its place 1, the rule p_rule in the client's zone, and p_taken for a
-- taken place ('skip' or 'nearest'). BK033: its service takes a deposit, or it has one; BK034: v repeats already; BK020: v has started;
-- BK007: v has no calendar or person. Returns the plan with series_id and appointment_id.
create function private.series_start(v public.appointments, p_rule jsonb, p_taken text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s public.appointment_series;
  v_zone text := (select k.timezone from public.clients k where k.id = v.client_id);
  v_plan jsonb;
begin
  if coalesce(p_taken, '') not in ('skip', 'nearest') then
    raise exception 'what happens to a taken time' using errcode = '22023';
  end if;
  if v.series_id is not null then
    raise exception 'already repeats' using errcode = 'BK034';
  end if;
  if v.starts_at <= now() then
    raise exception 'that time has passed' using errcode = 'BK020';
  end if;
  if v.calendar_id is null or v.assigned_user_id is null then
    raise exception 'a series has its calendar and its person' using errcode = 'BK007';
  end if;
  if private.booking_deposit_of(v.client_id, v.service_id) > 0 or exists (select 1 from public.booking_payments b where b.appointment_id = v.id) then
    raise exception 'a series takes no deposit' using errcode = 'BK033';
  end if;
  s := private.series_rule(p_rule, v.starts_at at time zone v_zone, v_zone);
  insert into public.appointment_series (client_id, contact_id, calendar_id, assigned_user_id, service_id, opportunity_id, title, minutes,
                                         location_text, notes, visitor_zone, timezone, anchor_local, freq, every, weekdays, month_by, until_on,
                                         max_count, taken, booked_via, created_by)
  values (v.client_id, v.contact_id, v.calendar_id, v.assigned_user_id, v.service_id, v.opportunity_id, v.title,
          greatest(5, least(1440, (extract(epoch from v.ends_at - v.starts_at) / 60)::int)), v.location_text, v.notes, v.timezone, v_zone,
          s.anchor_local, s.freq, s.every, s.weekdays, s.month_by, s.until_on, s.max_count, p_taken,
          case when coalesce(current_setting('role', true), '') <> 'authenticated' and v.booked_via = 'booking_page' then 'booking_page' else 'staff' end, (select auth.uid()))
  returning * into s;
  update public.appointments a set series_id = s.id, series_index = 1 where a.id = v.id;
  v_plan := private.series_make(s);
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (s.client_id, s.contact_id, s.opportunity_id, 'system',
          jsonb_build_object('text', format('Repeating booking "%s" made: %s visits so far', s.title,
                                            1 + (select count(*) from jsonb_array_elements(v_plan -> 'visits') x where x ->> 'problem' is null))),
          (select auth.uid()));
  return v_plan || jsonb_build_object('series_id', s.id, 'appointment_id', v.id);
end;
$$;
revoke execute on function private.series_start(public.appointments, jsonb, text) from public, anon, authenticated, service_role;

-- The Book dialog's "Repeats every...": books the first visit exactly as appointment_book does (its checks, Book anyway), with the person
-- p_member, and makes the series from it, in one transaction. p_dry_run: the same, then rolled back (the plan only).
create function public.appointment_series_book(p_calendar bigint, p_starts_at timestamptz, p_contact bigint, p_new jsonb, p_service bigint,
                                               p_member uuid, p_notes text, p_deal bigint, p_timezone text, p_anyway boolean,
                                               p_rule jsonb, p_taken text, p_dry_run boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointments;
  v_id bigint;
  v_out jsonb;
begin
  if coalesce(p_dry_run, false) then
    begin
      v_out := public.appointment_series_book(p_calendar, p_starts_at, p_contact, p_new, p_service, p_member, p_notes, p_deal, p_timezone,
                                              p_anyway, p_rule, p_taken, false);
      raise exception 'only a plan' using errcode = 'BKDRY';
    exception when sqlstate 'BKDRY' then
      null;
    end;
    return v_out - 'series_id' - 'appointment_id';
  end if;
  if p_member is null then
    raise exception 'a series has its person' using errcode = 'BK007';
  end if;
  v_id := public.appointment_book(p_calendar, p_starts_at, p_contact, p_new, p_service, p_member, 'staff', p_notes, p_deal, p_timezone, p_anyway);
  select * into v from public.appointments a where a.id = v_id;
  return private.series_start(v, p_rule, p_taken);
end;
$$;
revoke execute on function public.appointment_series_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, bigint, text, boolean, jsonb, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.appointment_series_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, bigint, text, boolean, jsonb, text, boolean) to authenticated;

-- The appointment panel's "Repeats every...": the series from a booked or confirmed visit ahead that the member may change. p_dry_run: the
-- same, then rolled back.
create function public.appointment_series_start(p_id bigint, p_rule jsonb, p_taken text, p_dry_run boolean default false) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if coalesce(p_dry_run, false) then
    begin
      v_out := public.appointment_series_start(p_id, p_rule, p_taken, false);
      raise exception 'only a plan' using errcode = 'BKDRY';
    exception when sqlstate 'BKDRY' then
      null;
    end;
    return v_out - 'series_id';
  end if;
  return private.series_start(private.appointment_for_change(p_id), p_rule, p_taken);
end;
$$;
revoke execute on function public.appointment_series_start(bigint, jsonb, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.appointment_series_start(bigint, jsonb, text, boolean) to authenticated;

-- ---------------------------------------------------------------- 5. changes

-- Cancels or moves visit p_id ('one'), it and its series' later places ('following'), or every visit of its series ahead ('all'): only
-- booked or confirmed visits that have not started [A], each one the member may change (private.appointment_for_change) and under the
-- person's booking lock. A move shifts each by p_id's own local offset (to p_starts_at) and checks each again where it lands, latest first
-- for a later time (earliest first for an earlier one), so a visit never lands on one that has not moved yet; a taken one stays at its old
-- time ('skip') or goes to the nearest free time that day ('nearest'); 'one' moves a repeating visit to any time its person is free (else
-- the code of what is in the way) and any other as appointment_move does (free times only). The series
-- follows: a cancel ends it before p_id ('following') or cancels it ('all'); a move shifts it from its first place, or makes a new series
-- from p_id's place when that is a later one. Only the first visit changed alerts the team (trifecta.series_quiet). p_dry_run: the same,
-- then rolled back. Returns {action, scope, contact_id, series_id, count, visits: [{id, index, from, starts_at, wanted, problem, moved}]}.
create function public.appointment_series_change(p_id bigint, p_scope text, p_action text, p_starts_at timestamptz default null,
                                                 p_reason text default null, p_taken text default 'skip', p_dry_run boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointments;
  s public.appointment_series;
  c public.calendars;
  t public.appointments;
  v_zone text;
  v_ids bigint[];
  v_delta interval;
  v_want timestamptz;
  v_at timestamptz;
  v_len interval;
  v_problem text;
  v_moved boolean;
  v_rows jsonb := '[]';
  v_count int := 0;
  v_from int;
  v_new bigint;
  v_quiet text := coalesce(current_setting('trifecta.series_quiet', true), '');
  v_out jsonb;
  v_held boolean;
  v_read timestamptz;
begin
  if coalesce(p_dry_run, false) then
    begin
      v_out := public.appointment_series_change(p_id, p_scope, p_action, p_starts_at, p_reason, p_taken, false);
      raise exception 'only a plan' using errcode = 'BKDRY';
    exception when sqlstate 'BKDRY' then
      null;
    end;
    return v_out;
  end if;
  if coalesce(p_scope, '') not in ('one', 'following', 'all') or coalesce(p_action, '') not in ('cancel', 'move')
     or coalesce(p_taken, '') not in ('skip', 'nearest') then
    raise exception 'not a change this makes' using errcode = '22023';
  end if;
  v := private.appointment_for_change(p_id);
  if p_action = 'move' and p_starts_at is null then
    raise exception 'choose a time' using errcode = 'BK001';
  end if;
  if p_scope <> 'one' and v.series_id is null then
    raise exception 'not a repeating booking' using errcode = 'BK035';
  end if;
  v_held := exists (select 1 from private.booking_confirms f where f.appointment_id = v.id and f.held)
            or (v.series_id is not null and private.series_confirm_held(v.series_id));
  -- this visit alone: as the Move and Cancel buttons do, except that a repeating visit moves to any time its person is free (their hours,
  -- no other booking, not Google busy: series_slot_problem), the booking window and notice being the booking page's [A]
  if p_scope = 'one' then
    if p_action = 'move' and v.series_id is not null then
      select * into c from public.calendars k where k.client_id = v.client_id and k.id = v.calendar_id;
      if c.id is null or v.assigned_user_id is null then
        raise exception 'calendar not found' using errcode = 'BK002';
      end if;
      perform private.booking_locks(c, array[v.assigned_user_id], p_starts_at);
      v_problem := private.series_slot_problem(c, v.assigned_user_id, p_starts_at, v.ends_at - v.starts_at, array[v.id]);
      if v_problem is not null then
        raise exception 'not free then'
          using errcode = case v_problem when 'TAKEN' then 'BK001' when 'BUSY' then 'BK023' when 'PAST' then 'BK020' else v_problem end;
      end if;
      update public.appointments a set starts_at = p_starts_at, ends_at = p_starts_at + (v.ends_at - v.starts_at) where a.id = v.id;
    elsif p_action = 'move' then
      perform public.appointment_move(v.id, p_starts_at);
    else
      perform public.appointment_cancel(v.id, p_reason);
    end if;
    return jsonb_build_object('action', p_action, 'scope', p_scope, 'contact_id', v.contact_id, 'series_id', v.series_id, 'count', 1,
                              'held', v_held, 'visits', jsonb_build_array(jsonb_build_object('id', v.id, 'index', v.series_index, 'from', v.starts_at,
                                                                             'starts_at', coalesce(p_starts_at, v.starts_at),
                                                                             'wanted', coalesce(p_starts_at, v.starts_at), 'problem', null,
                                                                             'moved', false)));
  end if;
  if v.series_id is not null then
    select * into s from public.appointment_series x where x.id = v.series_id for update;
  end if;
  select * into c from public.calendars k where k.client_id = v.client_id and k.id = v.calendar_id;
  if p_action = 'move' and c.id is null then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  v_zone := coalesce(s.timezone, (select k.timezone from public.clients k where k.id = v.client_id));
  if v.starts_at <= now() then
    raise exception 'that visit has started' using errcode = 'BK020';
  end if;
  v_delta := (p_starts_at at time zone v_zone) - (v.starts_at at time zone v_zone);
  v_read := private.series_busy_read(v.client_id, v.assigned_user_id);
  v_ids := array(select a.id from public.appointments a
                 where a.series_id = v.series_id and a.status in ('booked', 'confirmed') and a.starts_at > now()
                   and (p_scope = 'all' or a.series_index >= v.series_index));
  for t in
    select a.* from public.appointments a where a.id = any (v_ids)
    order by case when v_delta > interval '0' then a.starts_at end desc, a.starts_at, a.id
  loop
    t := private.appointment_for_change(t.id);
    v_len := t.ends_at - t.starts_at;
    perform set_config('trifecta.series_quiet', case when v_count = 0 then v_quiet else 'on' end, true);
    if p_action = 'cancel' then
      if c.id is not null and t.assigned_user_id is not null then
        perform private.booking_locks(c, array[t.assigned_user_id], t.starts_at);
      end if;
      update public.appointments a set status = 'cancelled', cancel_reason = nullif(btrim(left(p_reason, 300)), '') where a.id = t.id;
      v_count := v_count + 1;
      v_rows := v_rows || jsonb_build_object('id', t.id, 'index', t.series_index, 'from', t.starts_at, 'starts_at', t.starts_at,
                                             'wanted', t.starts_at, 'problem', null, 'moved', false);
      continue;
    end if;
    v_want := ((t.starts_at at time zone v_zone) + v_delta) at time zone v_zone;
    v_at := v_want;
    v_moved := false;
    if t.assigned_user_id is null then
      v_problem := 'BK007';
    else
      perform private.booking_locks(c, array[t.assigned_user_id], v_want);
      v_problem := private.series_slot_problem(c, t.assigned_user_id, v_want, v_len, array[t.id]);
      if v_problem is not null and v_problem <> 'PAST' and p_taken = 'nearest' then
        v_at := private.series_nearest(c, t.assigned_user_id, v_want, v_len, v_zone, array[t.id]);
        if v_at is null then
          v_at := v_want;
        else
          perform private.booking_locks(c, array[t.assigned_user_id], v_at);
          v_problem := null;
          v_moved := true;
        end if;
      end if;
    end if;
    if v_problem is null then
      update public.appointments a set starts_at = v_at, ends_at = v_at + v_len where a.id = t.id;
      v_count := v_count + 1;
    end if;
    v_rows := v_rows || jsonb_build_object('id', t.id, 'index', t.series_index, 'from', t.starts_at,
                                           'starts_at', case when v_problem is null then v_at else t.starts_at end,
                                           'wanted', v_want, 'problem', v_problem, 'moved', v_moved,
                                           'beyond', v_read is not null and v_problem is null and v_at >= v_read);
  end loop;
  perform set_config('trifecta.series_quiet', v_quiet, true);

  -- the series follows
  if s.id is not null then
    v_from := case when p_scope = 'all' then (select min(a.series_index) from public.appointments a where a.id = any (v_ids))
                   else v.series_index end;
    if p_action = 'cancel' then
      update public.appointment_series x
      set last_index = greatest(x.first_index - 1, least(coalesce(x.last_index, v_from - 1), v_from - 1)),
          status = case when p_scope = 'all' or v_from <= x.first_index then 'cancelled' else 'ended' end
      where x.id = s.id;
    elsif v_from <= s.first_index then
      update public.appointment_series x set shift = x.shift + v_delta where x.id = s.id;
    else
      insert into public.appointment_series (client_id, contact_id, calendar_id, assigned_user_id, service_id, opportunity_id, title, minutes,
                                             location_text, notes, visitor_zone, timezone, anchor_local, freq, every, weekdays, month_by,
                                             until_on, max_count, shift, first_index, root_id, last_index, made_index, taken, status,
                                             checked_at, booked_via, created_by)
      values (s.client_id, s.contact_id, s.calendar_id, s.assigned_user_id, s.service_id, s.opportunity_id, s.title, s.minutes,
              s.location_text, s.notes, s.visitor_zone, s.timezone, s.anchor_local, s.freq, s.every, s.weekdays, s.month_by, s.until_on,
              s.max_count, s.shift + v_delta, v_from, coalesce(s.root_id, s.id), s.last_index, greatest(s.made_index, v_from - 1), s.taken,
              s.status, s.checked_at, s.booked_via, (select auth.uid()))
      returning id into v_new;
      update public.appointments a set series_id = v_new where a.series_id = s.id and a.series_index >= v_from;
      update private.series_holds h set series_id = v_new
      where h.appointment_id in (select a.id from public.appointments a where a.series_id = v_new);
      update public.appointment_series x set last_index = v_from - 1, status = case when x.status = 'active' then 'ended' else x.status end
      where x.id = s.id;
    end if;
  end if;
  return jsonb_build_object('action', p_action, 'scope', p_scope, 'contact_id', v.contact_id, 'series_id', coalesce(v_new, v.series_id),
                            'count', v_count, 'held', v_held, 'visits', v_rows);
end;
$$;
revoke execute on function public.appointment_series_change(bigint, text, text, timestamptz, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.appointment_series_change(bigint, text, text, timestamptz, text, text, boolean) to authenticated;

-- ---------------------------------------------------------------- 6. the tick (pg_cron, every 15 minutes [A])

-- (0) The holds of visits no longer booked ahead go (fix 1, M12). (1) A line waiting on Confirm new bookers (fix 1, I8; fix 2, RI1): a visit
-- of the line the team confirmed or marked Completed is the booker's confirmation, so the wait ends (its waiting visit, if still ahead, is
-- announced now; one that is over gets no confirmation); a waiting visit the team cancelled, a No-show, or one still booked 12 hours [A]
-- after it ended cancels the line's held visits ahead, silently (never announced: no event and no message reaches the booker; series_quiet:
-- no team alert), with a reason that names the case, and a lapse (No-show or no confirmation) tells the team once. (2)
-- Problems of series no longer on (cancelled, ended, gone, a deleted client's) close (fix 1, I2). (3) Each series' next held visit is
-- announced (appointment.booked: its confirmation and reminders) once no announced visit of its line is ahead of it (fix 1, I1, M1) and it
-- starts within 60 days [A], never while a visit of its line waits on Confirm new bookers or a deposit. (4) Series that are on make their
-- next visits (private.series_make), the least recently checked first, 100 a tick [A], each on its own: a deadlock, a serialization
-- failure or a lock timeout waits for the next tick (fix 1, I6); any other failure keeps the code (problem), tells the
-- client's owners and admins once per code, and opens a Health problem (series_extend:<id>, kept open against the health check's sweep by
-- private.health_problems_keep_manual) until the series adds visits again or is no longer on.
create function private.series_tick() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  s public.appointment_series;
  v_code text;
  v_id bigint;
  v_visit bigint;
  v_who text;
  v_n int;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('series_tick', 0)) then
    return; -- another tick is at it
  end if;
  delete from private.series_holds h using public.appointments a
  where a.id = h.appointment_id and not (a.status in ('booked', 'confirmed') and a.starts_at > now());

  for r in
    select f.appointment_id as visit, b.client_id, b.contact_id, b.status in ('booked', 'confirmed') and b.starts_at > now() as ahead
    from private.booking_confirms f
    join public.appointments b on b.id = f.appointment_id
    cross join lateral (select coalesce(y.root_id, y.id) as line from public.appointment_series y where y.id = b.series_id) l
    where f.held
      and exists (select 1 from public.appointments c join public.appointment_series z on z.id = c.series_id
                  where coalesce(z.root_id, z.id) = l.line and c.status in ('confirmed', 'completed'))
  loop
    update private.booking_confirms f set held = false where f.appointment_id = r.visit;
    if r.ahead then
      perform private.engine_emit(r.client_id, 'appointment.booked', 'appointment', r.visit, r.contact_id, '{"match": {}}');
    end if;
  end loop;

  for r in
    select distinct on (l.line) l.line, b.id as visit, b.client_id, b.contact_id, b.status <> 'cancelled' as lapsed
    from private.booking_confirms f
    join public.appointments b on b.id = f.appointment_id
    cross join lateral (select coalesce(y.root_id, y.id) as line from public.appointment_series y where y.id = b.series_id) l
    where f.held
      and (b.status in ('cancelled', 'no_show') or (b.status = 'booked' and b.ends_at + interval '12 hours' <= now()))
      and exists (select 1 from public.appointments a join public.appointment_series z on z.id = a.series_id
                  join private.series_holds x on x.appointment_id = a.id
                  where coalesce(z.root_id, z.id) = l.line and a.status in ('booked', 'confirmed') and a.starts_at > now())
    order by l.line, b.starts_at
  loop
    perform set_config('trifecta.series_quiet', 'on', true);
    with gone as (
      update public.appointments a
      set status = 'cancelled',
          cancel_reason = case when r.lapsed then 'The booker did not confirm the booking.'
                               else 'The team cancelled the first visit, which the booker had not confirmed.' end
      from public.appointment_series z
      where z.id = a.series_id and coalesce(z.root_id, z.id) = r.line and a.status in ('booked', 'confirmed') and a.starts_at > now()
        and exists (select 1 from private.series_holds x where x.appointment_id = a.id) -- held: never announced, so no event reaches a workflow
      returning a.id
    )
    select count(*) into v_n from gone;
    perform set_config('trifecta.series_quiet', '', true);
    update public.appointment_series z set status = 'cancelled' where coalesce(z.root_id, z.id) = r.line and z.status <> 'cancelled';
    if r.lapsed then
      select coalesce(nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''), k.phone, k.email, 'A booker') into v_who
      from public.contacts k where k.client_id = r.client_id and k.id = r.contact_id;
      perform private.booking_tell_team(r.client_id, r.visit, 'series-lapse:' || r.line,
        format('%s did not confirm their repeating booking, so its %s ahead %s cancelled.', v_who,
               case when v_n = 1 then '1 visit' else v_n || ' visits' end, case when v_n = 1 then 'was' else 'were' end));
    end if;
  end loop;

  perform set_config('app.health_problem_done', 'on', true);
  update public.health_problems h set resolved_at = now()
  where h.resolved_at is null and h.key like 'series\_extend:%'
    and not exists (select 1 from public.appointment_series x join public.clients k on k.id = x.client_id and k.deleted_at is null
                    where x.id::text = substr(h.key, 15) and x.status = 'active');
  perform set_config('app.health_problem_done', '', true);
  update public.appointment_series x set problem = null, problem_at = null where x.problem is not null and x.status <> 'active';

  for r in
    select n.id, n.client_id, n.contact_id
    from (select distinct on (l.line) a.id, a.client_id, a.contact_id, a.starts_at, l.line -- fix 2 (Rm1): one candidate per line
          from private.series_holds h join public.appointments a on a.id = h.appointment_id
          cross join lateral (select coalesce(y.root_id, y.id) as line from public.appointment_series y where y.id = h.series_id) l
          where a.status in ('booked', 'confirmed') and a.starts_at > now()
          order by l.line, a.starts_at, a.id) n
    join public.clients k on k.id = n.client_id and k.deleted_at is null
    cross join lateral (select n.line) l
    where n.starts_at <= now() + interval '60 days'
      and not exists (select 1 from public.appointments b join public.appointment_series y on y.id = b.series_id
                      where coalesce(y.root_id, y.id) = l.line and b.status in ('booked', 'confirmed') and b.starts_at > now()
                        and b.starts_at < n.starts_at
                        and not exists (select 1 from private.series_holds x where x.appointment_id = b.id))
      and not exists (select 1 from public.appointments b join public.appointment_series y on y.id = b.series_id
                        join private.booking_confirms f on f.appointment_id = b.id
                      where coalesce(y.root_id, y.id) = l.line and f.held)
      and not exists (select 1 from public.appointments b join public.appointment_series y on y.id = b.series_id
                        join public.booking_payments p on p.appointment_id = b.id
                      where coalesce(y.root_id, y.id) = l.line and p.held)
    limit 500
  loop
    delete from private.series_holds h where h.appointment_id = r.id;
    perform private.engine_emit(r.client_id, 'appointment.booked', 'appointment', r.id, r.contact_id, '{"match": {}}');
  end loop;

  for s in
    select x.* from public.appointment_series x join public.clients k on k.id = x.client_id and k.deleted_at is null
    where x.status = 'active'
    order by x.checked_at nulls first, x.id
    limit 100
    for update of x skip locked
  loop
    begin
      perform private.series_make(s);
      if s.problem is not null then
        update public.appointment_series x set problem = null, problem_at = null where x.id = s.id;
        perform set_config('app.health_problem_done', 'on', true);
        update public.health_problems h set resolved_at = now() where h.key = 'series_extend:' || s.id and h.resolved_at is null;
        perform set_config('app.health_problem_done', '', true);
      end if;
    exception when others then
      v_code := left(regexp_replace(upper(sqlstate), '[^A-Z0-9_]', '_', 'g'), 64);
      -- a deadlock, a serialization failure or a lock timeout: tried again next tick
      -- ponytail: a statement timeout or a cancel (57014, query_canceled) is not caught by WHEN OTHERS, and catching it would swallow a
      -- real cancel: it ends the whole tick, and the next tick starts again from the least recently checked series
      if v_code in ('40P01', '40001', '55P03') then
        update public.appointment_series x set checked_at = now() where x.id = s.id;
        continue;
      end if;
      update public.appointment_series x set problem = v_code, problem_at = coalesce(x.problem_at, now()), checked_at = now() where x.id = s.id;
      insert into public.health_problems as h (key, words, todo)
      values ('series_extend:' || s.id,
              left(format('A repeating booking of %s stopped adding visits (code %s).',
                          coalesce((select left(k.name, 80) from public.clients k where k.id = s.client_id), 'a client'), v_code), 220),
              'Its client''s owners and admins were told in the app. If its person left its calendar (BK007), they add the person back to the ' ||
              'calendar or cancel its visits ahead; if its calendar was removed (BK002), they cancel its visits ahead and book again on ' ||
              'another calendar. This clears by itself once it adds visits again or is no longer on.')
      on conflict (key) where resolved_at is null do update set seen_at = now()
      returning h.id into v_id;
      if (select h.alerted_at from public.health_problems h where h.id = v_id) is null then
        perform private.health_alert(v_id);
      end if;
      select a.id into v_visit from public.appointments a where a.series_id = s.id order by a.series_index desc limit 1;
      select coalesce(nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''), k.phone, k.email, 'a contact') into v_who
      from public.contacts k where k.client_id = s.client_id and k.id = s.contact_id;
      perform private.booking_tell_team(s.client_id, v_visit, 'series:' || s.id || ':' || v_code,
        format('A repeating booking for %s stopped adding visits: %s', v_who,
               case v_code when 'BK007' then 'its person is no longer on its calendar. Add them back to the calendar, or cancel its visits ahead.'
                           when 'BK002' then 'its calendar was removed. Cancel its visits ahead and book again on another calendar.'
                           else format('something stopped it (code %s). Cancel its visits ahead and book them again, or ask for help.', v_code) end));
    end;
  end loop;
end;
$$;
revoke execute on function private.series_tick() from public, anon, authenticated, service_role;
select cron.schedule('appointment-series', '*/15 * * * *', 'select private.series_tick()');

-- ---------------------------------------------------------------- 7. re-created from their newest bodies

-- As in 20261030195335_booking_payments.sql, except (R5d-2) that a series visit not announced yet (private.series_holds) waits as a
-- Confirm new bookers one does: no appointment.* event while held; confirmed by the team, it is announced (appointment.booked) then.
create or replace function private.engine_appointment_events() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_words text;
  v_held boolean;
  v_released boolean := false;
begin
  if tg_op = 'INSERT' then
    if new.status in ('booked', 'confirmed') and coalesce(current_setting('trifecta.booking_hold', true), '') <> 'on' then
      perform private.engine_emit(new.client_id, 'appointment.booked', 'appointment', new.id, new.contact_id, '{"match": {}}');
    end if;
    return null;
  end if;
  if new.starts_at is distinct from old.starts_at then
    update private.booking_confirms b set expires_at = least(new.starts_at, b.created_at + interval '14 days')
    where b.appointment_id = new.id and b.used_at is null;
  end if;
  v_held := exists (select 1 from private.booking_confirms b where b.appointment_id = new.id and b.held)
            or exists (select 1 from public.booking_payments b where b.appointment_id = new.id and b.held)
            or exists (select 1 from private.series_holds h where h.appointment_id = new.id); -- R5d-2: not announced yet
  if v_held and new.status = 'confirmed' and old.status <> 'confirmed' then
    update private.booking_confirms b set held = false where b.appointment_id = new.id;
    update public.booking_payments b set held = false where b.appointment_id = new.id and b.held;
    delete from private.series_holds h where h.appointment_id = new.id;
    perform private.engine_emit(new.client_id, 'appointment.booked', 'appointment', new.id, new.contact_id, '{"match": {}}');
    v_held := false;
    v_released := true;
  end if;
  if new.starts_at is distinct from old.starts_at and not v_held then
    perform private.engine_emit(new.client_id, 'appointment.changed', 'appointment', new.id, new.contact_id, '{"match": {}}');
  end if;
  if old.status = 'cancelled' and new.status in ('booked', 'confirmed') then
    -- fix round 2 (m4): marked again, so lead scoring (private.apply_scoring) does not count the booking twice; a trigger with no params
    -- still matches it. Fix round 1 (m1): none while it waits, nor when it was just released (its appointment.booked went above)
    if not v_held and not v_released then
      perform private.engine_emit(new.client_id, 'appointment.booked', 'appointment', new.id, new.contact_id, '{"match": {"again": true}}');
    end if;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (new.client_id, new.contact_id, new.opportunity_id, 'system',
            jsonb_build_object('text', format('Appointment "%s" booked again%s', new.title, case when new.status = 'confirmed' then ' and confirmed' end)),
            (select auth.uid()));
  end if;
  if new.status is distinct from old.status and new.status <> 'booked' then
    if not v_held then -- fix round 1 (m1)
      perform private.engine_emit(new.client_id, 'appointment.' || new.status, 'appointment', new.id, new.contact_id,
                                  case when new.status = 'cancelled'
                                       then jsonb_build_object('match', jsonb_build_object('late', new.starts_at > now() and new.starts_at <= now() + interval '48 hours'))
                                       else '{"match": {}}'::jsonb end);
    end if;
    v_words := case new.status when 'no_show' then 'no-show' else new.status end;
    if not (old.status = 'cancelled' and new.status = 'confirmed') then -- that change's one line is "booked again and confirmed" (m4)
      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (new.client_id, new.contact_id, new.opportunity_id, 'system',
              jsonb_build_object('text', format('Appointment "%s" marked %s', new.title, v_words)), (select auth.uid()));
    end if;
  end if;
  -- R5d-1 fix round 1 (I2): a hold that ended unpaid (released, or cancelled before its payment) holds nothing back any more, so the team
  -- booking it again is heard (appointment.booked and its alerts); its release itself fired nothing (above, and appointment_alerts first)
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.booking_payments b set held = false where b.appointment_id = new.id and b.held and b.state <> 'pending';
  end if;
  return null;
end;
$$;
revoke execute on function private.engine_appointment_events() from public, anon, authenticated, service_role;

-- As in 20261030195335_booking_payments.sql, except (R5d-2) that a series' visits made with it, and every visit after the first of one
-- change of a series, tell nobody (trifecta.series_quiet): the team hears of a series, and of each change to it, once.
create or replace function private.appointment_alerts() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_kind text;
  v_pref text;
  v_tz text;
  v_who text;
  v_when text;
  v_actor uuid := (select auth.uid());
  v_others boolean := true; -- the calendar's other people who opted in hear of it (never of a reassignment)
  r record;
begin
  if coalesce(current_setting('trifecta.series_quiet', true), '') = 'on' then
    return null; -- R5d-2
  end if;
  if tg_op = 'INSERT' then
    if coalesce(current_setting('trifecta.booking_pay', true), '') = 'on' then
      return null;
    end if;
    v_kind := 'booked';
  elsif exists (select 1 from public.booking_payments b where b.appointment_id = new.id and b.held) then
    if not (new.status = 'confirmed' and old.status <> 'confirmed') then
      return null;
    end if;
    v_kind := 'booked';
  elsif new.assigned_user_id is distinct from old.assigned_user_id then
    v_kind := 'booked';
    v_others := false;
  elsif old.status = 'cancelled' and new.status in ('booked', 'confirmed') then
    v_kind := 'again';
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    v_kind := 'cancelled';
  elsif new.starts_at is distinct from old.starts_at then
    v_kind := 'moved';
  elsif new.status = 'confirmed' and old.status = 'booked' and v_actor is null then
    v_kind := 'confirmed'; -- the customer's own: their link or a reply (nobody signed in); the team's "confirmed" tells nobody, as before
  elsif new.status = 'no_show' and old.status <> 'no_show' then
    v_kind := 'no_show';
  else
    return null;
  end if;
  v_pref := case v_kind when 'again' then 'booked' else v_kind end;
  select coalesce(nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''), k.phone, k.email, 'a contact') into v_who
  from public.contacts k where k.client_id = new.client_id and k.id = new.contact_id;
  for r in
    select u.user_id, bool_or(u.assignee) as assignee
    from (select new.assigned_user_id as user_id, true as assignee where new.assigned_user_id is not null
          union all
          select m.user_id, false from public.calendar_members m
          join public.user_alert_settings s on s.user_id = m.user_id and s.others
          where v_others and m.client_id = new.client_id and m.calendar_id = new.calendar_id) u
    where u.user_id is distinct from v_actor and new.client_id in (select private.client_ids_of(u.user_id))
    group by u.user_id
  loop
    select coalesce((select s.timezone from public.calendar_members cm
                     join public.availability_schedules s on s.client_id = cm.client_id and s.id = cm.schedule_id
                     where cm.client_id = new.client_id and cm.calendar_id = new.calendar_id and cm.user_id = r.user_id),
                    k.timezone)
    into v_tz from public.clients k where k.id = new.client_id;
    v_when := to_char(new.starts_at at time zone v_tz, 'Dy Mon FMDD, FMHH12:MI AM');
    perform public.notification_add(new.client_id, r.user_id,
      case v_kind when 'booked' then format('New booking: %s, %s, %s', new.title, v_who, v_when)
                  when 'again' then format('Appointment booked again: %s, %s, %s', new.title, v_who, v_when)
                  when 'moved' then format('Appointment moved: %s, %s, now %s', new.title, v_who, v_when)
                  when 'confirmed' then format('Confirmed by the customer: %s, %s, %s', new.title, v_who, v_when)
                  when 'no_show' then format('Marked no-show: %s, %s, %s', new.title, v_who, v_when)
                  else format('Appointment cancelled: %s, %s, %s', new.title, v_who, v_when) end,
      '/clients/' || new.client_id || '/contacts/' || new.contact_id,
      'appointment:' || new.id || ':' || v_kind || ':' || r.user_id || ':' || (extract(epoch from clock_timestamp()) * 1000000)::bigint);
    if tg_op = 'UPDATE' or new.status in ('booked', 'confirmed') then
      insert into private.staff_alert_jobs (client_id, appointment_id, user_id, channel, kind, assignee, starts_at, zone)
      select new.client_id, new.id, r.user_id, ch.channel, v_kind, r.assignee, new.starts_at, v_tz
      from (values ('email'), ('sms')) ch (channel)
      where v_pref = any (private.alert_kinds(r.user_id, ch.channel))
        and (ch.channel = 'email' or private.staff_cell(r.user_id) is not null);
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function private.appointment_alerts() from public, anon, authenticated, service_role;

-- As in 20261016023446_webhook_failure_alerts.sql, plus (R5d-2) series_extend: a repeating booking's problem stays open until the
-- series tick clears it (private.series_tick), not the health check's sweep.
create or replace function private.health_problems_keep_manual() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.resolved_at is null and new.resolved_at is not null
     and split_part(old.key, ':', 1) in ('payment_unrecorded', 'webhook_repeat', 'series_extend')
     and coalesce(current_setting('app.health_problem_done', true), '') <> 'on' then
    return null; -- the row is left as it was (the health check's sweep, or any other write)
  end if;
  return new;
end;
$$;
revoke execute on function private.health_problems_keep_manual() from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261030195335_booking_payments.sql): the same, plus repeat_booking (off by default).
create or replace function public.calendar_save(p_client_id bigint, p_id bigint, p_calendar jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  r public.calendars;
  v_old public.calendars;
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  if jsonb_typeof(p_calendar) is distinct from 'object' then
    raise exception 'a calendar is an object' using errcode = '22023';
  end if;
  r := jsonb_populate_record(null::public.calendars, p_calendar);
  if p_id is not null then
    select * into v_old from public.calendars k where k.client_id = p_client_id and k.id = p_id for update;
    if not found then
      raise exception 'calendar not found' using errcode = 'BK002';
    end if;
    perform private.calendar_may_edit(p_client_id, case when v_old.type = 'personal' then v_old.owner_user_id end);
  end if;
  perform private.calendar_may_edit(p_client_id, case when r.type = 'personal' then r.owner_user_id end);
  if r.type = 'personal' and r.owner_user_id is null then
    raise exception 'a personal calendar has its person' using errcode = 'BK007';
  end if;
  if r.service_id is not null and not exists (select 1 from public.services s where s.client_id = p_client_id and s.id = r.service_id) then
    raise exception 'service not found' using errcode = 'BK008';
  end if;
  -- fix round 1 (m9): a personal calendar whose person left the client stays off (C193); another person can be given it (owner_guard)
  if p_id is not null and r.type = 'personal' and coalesce(r.active, true) and r.owner_user_id is not distinct from v_old.owner_user_id
     and p_client_id not in (select private.client_ids_of(r.owner_user_id)) then
    raise exception 'its person no longer works on this client' using errcode = 'BK027';
  end if;
  if exists (select 1 from unnest(coalesce(r.questions, '{}')) q (key)
             where not exists (select 1 from public.field_definitions f where f.client_id = p_client_id and f.object = 'contact' and f.key = q.key)) then
    raise exception 'a question is one of the client''s contact fields' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.calendars (client_id, name, slug, type, owner_user_id, description, service_id, duration_min, slot_interval_min,
                                  buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, daily_cap, location_kind,
                                  location_text, active, color, search_listed, confirm_new_bookers, started_leads, questions,
                                  allow_cancel, allow_reschedule, change_hours, change_message, rr_mode, balance_invoice, repeat_booking)
    values (p_client_id, r.name, r.slug, r.type, r.owner_user_id, r.description, r.service_id, coalesce(r.duration_min, 30),
            coalesce(r.slot_interval_min, 30), coalesce(r.buffer_before_min, 0), coalesce(r.buffer_after_min, 0),
            coalesce(r.min_notice_min, 120), coalesce(r.max_days_ahead, 60), r.daily_cap, coalesce(r.location_kind, 'in_person'),
            r.location_text, coalesce(r.active, true), coalesce(r.color, 'blue'), coalesce(r.search_listed, false),
            coalesce(r.confirm_new_bookers, false), coalesce(r.started_leads, true), coalesce(r.questions, '{}'),
            coalesce(r.allow_cancel, true), coalesce(r.allow_reschedule, true), coalesce(r.change_hours, 24), r.change_message,
            coalesce(r.rr_mode, 'availability'), coalesce(r.balance_invoice, true), coalesce(r.repeat_booking, false))
    returning id into v_id;
  else
    update public.calendars k
    set name = r.name, slug = r.slug, type = r.type, owner_user_id = r.owner_user_id, description = r.description,
        service_id = r.service_id, duration_min = coalesce(r.duration_min, 30), slot_interval_min = coalesce(r.slot_interval_min, 30),
        buffer_before_min = coalesce(r.buffer_before_min, 0), buffer_after_min = coalesce(r.buffer_after_min, 0),
        min_notice_min = coalesce(r.min_notice_min, 120), max_days_ahead = coalesce(r.max_days_ahead, 60), daily_cap = r.daily_cap,
        location_kind = coalesce(r.location_kind, 'in_person'), location_text = r.location_text, active = coalesce(r.active, true),
        color = coalesce(r.color, 'blue'), search_listed = coalesce(r.search_listed, false),
        confirm_new_bookers = coalesce(r.confirm_new_bookers, false), started_leads = coalesce(r.started_leads, true),
        questions = coalesce(r.questions, '{}'), allow_cancel = coalesce(r.allow_cancel, true),
        allow_reschedule = coalesce(r.allow_reschedule, true), change_hours = coalesce(r.change_hours, 24), change_message = r.change_message,
        rr_mode = coalesce(r.rr_mode, 'availability'), balance_invoice = coalesce(r.balance_invoice, true),
        repeat_booking = coalesce(r.repeat_booking, false)
    where k.id = p_id
    returning k.id into v_id;
    -- a personal calendar's one member is its person
    if r.type = 'personal' then
      delete from public.calendar_members m where m.calendar_id = p_id and m.user_id is distinct from r.owner_user_id;
    end if;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.calendar_save(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.calendar_save(bigint, bigint, jsonb) to authenticated;

-- As in 20261030195335_booking_payments.sql, plus (R5d-2) 'repeat': the page offers Repeat this visit (the calendar's switch, and no
-- deposit to take).
create or replace function public.booking_page_view(p_client text, p_calendar text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'calendar_id', k.id, 'client_id', c.id, 'business', c.name, 'timezone', c.timezone, 'status_only', private.status_only_sms(c.id),
    'logo_url', (select p.logo_url from public.payment_settings p where p.client_id = c.id and p.logo_url ~ '^https://\S+$'),
    'phone', (select l.phone from public.locations l where l.client_id = c.id order by l.id limit 1),
    'name', k.name, 'description', coalesce(k.description, s.description), 'duration_min', coalesce(s.duration_min, k.duration_min),
    'price_cents', s.price_cents, 'location_kind', k.location_kind, 'location_text', k.location_text, 'max_days_ahead', k.max_days_ahead,
    'search_listed', k.search_listed, 'started_leads', k.started_leads, 'confirm_new_bookers', k.confirm_new_bookers,
    'allow_cancel', k.allow_cancel, 'allow_reschedule', k.allow_reschedule, 'change_hours', k.change_hours,
    'deposit_cents', nullif(d.cents, 0), 'balance_cents', case when d.cents > 0 then s.price_cents - d.cents end,
    'pay_ready', d.cents > 0 and private.booking_pay_provider(c.id) is not null,
    'repeat', k.repeat_booking and d.cents = 0,
    'questions', coalesce((select jsonb_agg(jsonb_build_object('key', f.key, 'label', f.label, 'type', f.type, 'options', f.options)
                                            order by array_position(k.questions, f.key))
                           from public.field_definitions f where f.client_id = c.id and f.object = 'contact' and f.key = any (k.questions)), '[]'))
  from public.clients c
  join public.calendars k on k.client_id = c.id and k.slug = p_calendar
  left join public.services s on s.client_id = c.id and s.id = k.service_id
  cross join lateral (select private.booking_deposit_of(c.id, k.service_id) as cents) d
  where c.booking_slug = p_client and private.booking_page_open(k);
$$;
revoke execute on function public.booking_page_view(text, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_page_view(text, text) to service_role;

-- As in 20261030195335_booking_payments.sql, plus (R5d-2) p_repeat: the booker's repeat (weekly, every N weeks or monthly, 2 to 12
-- visits [A]) when the calendar takes it (BK036), never with a deposit (BK033); its taken visits are left out. A new parameter, so the
-- old signature is dropped first (no overload).
drop function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea, bytea);
create function public.booking_page_book(p_calendar bigint, p_starts_at timestamptz, p_booker jsonb, p_timezone text, p_evidence jsonb,
                                         p_confirm_hash bytea, p_once_hash bytea default null, p_repeat jsonb default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calendars;
  v_name text;
  v_phone text;
  v_email text;
  v_address text;
  v_notes text;
  v_first text;
  v_reminders boolean;
  v_offers boolean;
  v_contact bigint;
  v_id bigint;
  v_evidence jsonb;
  v_confirm text;
  v_bulk text;
  v_hold boolean;
  v_once private.booking_once;
  v_new boolean;
  v_deposit bigint;
  v_price bigint;
  v_until timestamptz;
  v_series jsonb;
begin
  select * into c from public.calendars k where k.id = p_calendar;
  if not private.booking_page_open(c) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  if jsonb_typeof(p_booker) is distinct from 'object' or jsonb_typeof(coalesce(p_evidence, '{}')) <> 'object' then
    raise exception 'the booker is an object' using errcode = '22023';
  end if;
  v_name := nullif(regexp_replace(btrim(p_booker ->> 'name'), '\s+', ' ', 'g'), '');
  v_phone := nullif(btrim(p_booker ->> 'phone'), '');
  v_email := nullif(btrim(p_booker ->> 'email'), '');
  v_address := nullif(regexp_replace(btrim(p_booker ->> 'address'), '\s+', ' ', 'g'), '');
  v_notes := nullif(btrim(p_booker ->> 'notes'), '');
  v_reminders := coalesce((p_booker -> 'reminders') = 'true'::jsonb, false);
  v_offers := coalesce((p_booker -> 'offers') = 'true'::jsonb, false);
  -- the page asks for all three (the approved mockup)
  if v_name is null or char_length(v_name) > 200 or v_phone is null or v_phone !~ '^\+[1-9][0-9]{1,14}$'
     or v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or (c.location_kind = 'customer_address' and (v_address is null or char_length(v_address) > 300))
     or char_length(v_notes) > 2000 then
    raise exception 'a name, a phone, an email and the address' using errcode = 'BK005';
  end if;
  -- fix round 1 (I1): a card or SSN shape in any typed field is refused for every booker, before any matching (the same answer whoever
  -- the booker is), and never reaches a contact's name or a timeline line
  if exists (select 1 from unnest(array[v_name, v_email, v_address, v_notes]) t (x) where x is not null and private.mask_sensitive(x) <> x) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  if (v_reminders and coalesce(p_booker ->> 'reminders_sha256', '') !~ '^[0-9a-f]{64}$')
     or (v_offers and coalesce(p_booker ->> 'offers_sha256', '') !~ '^[0-9a-f]{64}$')
     or (p_confirm_hash is not null and octet_length(p_confirm_hash) <> 32)
     or (p_once_hash is not null and octet_length(p_once_hash) <> 32) then
    raise exception 'consent wording and the token' using errcode = '22023';
  end if;
  -- Task R5b-3: a one-time link of this calendar, unused and in date, locked until the booking is made (a second booking on it waits, then
  -- finds it spent)
  if p_once_hash is not null then
    select * into v_once from private.booking_once o where o.token_hash = p_once_hash and o.calendar_id = c.id for update;
    if not found or v_once.used_at is not null or v_once.expires_at <= now() then
      raise exception 'the one-time link has expired' using errcode = 'BK025';
    end if;
  end if;
  if private.booking_page_full(c) then
    raise exception 'the page takes no more bookings today' using errcode = 'BK024';
  end if;
  -- R5d-1: the calendar's service with a deposit is paid for online, or not booked here
  v_deposit := private.booking_deposit_of(c.client_id, c.service_id);
  if v_deposit > 0 and private.booking_pay_provider(c.client_id) is null then
    raise exception 'online payment is off' using errcode = 'BK028';
  end if;
  -- R5d-2: the booker's repeat, only where the calendar takes it, never with a deposit, weekly or monthly, 2 to 12 visits, never open
  if p_repeat is not null then
    if not c.repeat_booking then
      raise exception 'this calendar does not repeat' using errcode = 'BK036';
    end if;
    if v_deposit > 0 then
      raise exception 'a series takes no deposit' using errcode = 'BK033';
    end if;
    -- a count is required, so never open-ended, and never with a last day (private.series_rule refuses both)
    if jsonb_typeof(p_repeat) is distinct from 'object' or coalesce(p_repeat ->> 'freq', '') not in ('weekly', 'monthly')
       or (case when coalesce(p_repeat ->> 'count', '') ~ '^[0-9]{1,2}$' then (p_repeat ->> 'count')::int else 0 end) not between 2 and 12
       or coalesce(p_repeat ->> 'every', '') <> all (case when p_repeat ->> 'freq' = 'weekly' then array['1', '2', '4'] else array['1'] end)
       or nullif(p_repeat ->> 'until', '') is not null then
      raise exception 'how often it repeats' using errcode = 'BK032';
    end if;
    -- fix 1 (M3): only the page's own cadences (every 1, 2 or 4 weeks, or every month on the same day) and only the keys it sends; a weekly
    -- repeat is on the first visit's own weekday (in the client's zone, as the rule's times are), whatever the page sent
    p_repeat := jsonb_build_object('freq', p_repeat ->> 'freq', 'every', (p_repeat ->> 'every')::int, 'count', (p_repeat ->> 'count')::int,
                                   'month_by', case when p_repeat ->> 'freq' = 'monthly' then 'day' end)
                || jsonb_build_object('weekdays', case when p_repeat ->> 'freq' = 'weekly' then jsonb_build_array(
                     extract(dow from p_starts_at at time zone (select k.timezone from public.clients k where k.id = c.client_id))::int) end);
  end if;

  -- a contact a partial lead made minutes ago (still marked) gets what it lacked, and its contact.created now (it waited for this)
  select k.id into v_contact from public.contacts k
  where k.client_id = c.client_id and (k.phone = v_phone or k.email_key = lower(v_email))
  order by k.id limit 1;
  -- fix round 1 (m6): appointment_book makes the contact; fix round 2 (n1): a contact the page's own lead capture made (still marked) is
  -- the booking's too, and takes the zone as it takes the name and email it lacked
  v_new := v_contact is null or private.booking_lead_made(c.client_id, v_contact);
  -- Confirm new bookers: a booker with no other appointment and no message (the contact appointment_book will match, the same rule, or
  -- none) gets a link, and the appointment's events wait for it (Task R5b-3). R5d-1: never for a paid booking (its payment confirms it).
  v_hold := v_deposit = 0 and c.confirm_new_bookers and p_confirm_hash is not null
            and (v_contact is null
                 or (not exists (select 1 from public.appointments a where a.client_id = c.client_id and a.contact_id = v_contact)
                     and not exists (select 1 from public.messages m where m.client_id = c.client_id and m.contact_id = v_contact)));
  if v_contact is not null and private.booking_lead_made(c.client_id, v_contact) then
    v_first := split_part(v_name, ' ', 1);
    update public.contacts k
    set first_name = coalesce(k.first_name, v_first), last_name = coalesce(k.last_name, nullif(btrim(substr(v_name, char_length(v_first) + 1)), '')),
        phone = coalesce(k.phone, v_phone), email = coalesce(k.email, v_email), tags = array_remove(k.tags, 'Started a booking')
    where k.id = v_contact;
    perform private.engine_emit(c.client_id, 'contact.created', 'contact', v_contact, v_contact, '{"match": {}}');
  end if;

  -- the slot again, under the person's lock, and the match by phone or email (never changing the contact): appointment_book
  if v_hold or v_deposit > 0 then
    perform set_config('trifecta.booking_hold', 'on', true);
  end if;
  if v_deposit > 0 then
    perform set_config('trifecta.booking_pay', 'on', true);
  end if;
  v_id := public.appointment_book(c.id, p_starts_at, null, jsonb_build_object('name', v_name, 'phone', v_phone, 'email', v_email), null, null,
                                  'booking_page', v_notes, null, p_timezone);
  perform set_config('trifecta.booking_hold', '', true);
  perform set_config('trifecta.booking_pay', '', true);
  select a.contact_id into v_contact from public.appointments a where a.id = v_id;
  -- fix round 1 (m6): a contact this booking (or its lead) made takes the booker's zone, so the send gate's quiet hours are theirs; a contact it matched
  -- keeps its own (EN368: never overwritten), and a zone the contacts check refuses (an offset such as '+05') is left out
  if v_new and p_timezone in (select z.name from pg_catalog.pg_timezone_names z where z.name <> 'Factory') then
    update public.contacts k set timezone = p_timezone where k.id = v_contact and k.timezone is null;
  end if;
  if c.location_kind = 'customer_address' then
    update public.appointments a set location_text = v_address where a.id = v_id;
  end if;
  if p_repeat is not null then
    v_series := private.series_start((select a from public.appointments a where a.id = v_id), p_repeat, 'skip');
  end if;
  if p_once_hash is not null then
    update private.booking_once o set used_at = now(), appointment_id = v_id where o.token_hash = p_once_hash;
  end if;
  -- R5d-1: Pending payment, held for 30 minutes [A] (or until it starts, when that is sooner)
  if v_deposit > 0 then
    select s.price_cents into v_price from public.services s where s.client_id = c.client_id and s.id = c.service_id;
    v_until := least(now() + interval '30 minutes', p_starts_at); -- fix round 1 (M11): never past the visit's start
    insert into public.booking_payments (appointment_id, client_id, price_cents, deposit_cents, state, held, hold_until)
    values (v_id, c.client_id, v_price, v_deposit, 'pending', true, v_until);
  end if;

  -- the partial lead is done (fix round 1, m7: every lead of this calendar the booker matches by phone or email, not only the contact
  -- booked): its tasks close, and a contact a lead made loses the mark (contact.created comes only for the contact booked, above). Fix
  -- round 2 (RI1): silent (engine.bulk, which engine_emit honours), so no tag_removed or task.completed starts a workflow for a person who
  -- only typed a phone or an email
  v_bulk := current_setting('engine.bulk', true);
  perform set_config('engine.bulk', 'on', true);
  update public.contacts k set tags = array_remove(k.tags, 'Started a booking')
  where k.client_id = c.client_id and k.id <> v_contact and (k.phone = v_phone or k.email_key = lower(v_email))
    and private.booking_lead_made(c.client_id, k.id);
  update public.tasks t set done_at = now()
  from private.booking_leads l join public.contacts k on k.id = l.contact_id
  where l.calendar_id = c.id and (l.contact_id = v_contact or k.phone = v_phone or k.email_key = lower(v_email))
    and t.id = l.task_id and t.done_at is null;
  delete from private.booking_leads l using public.contacts k
  where k.id = l.contact_id and l.calendar_id = c.id and (l.contact_id = v_contact or k.phone = v_phone or k.email_key = lower(v_email));
  perform set_config('engine.bulk', coalesce(v_bulk, ''), true);

  -- each ticked box is a new consent row with its evidence (always new, whoever the booker matched)
  v_evidence := jsonb_build_object('appointment_id', v_id, 'calendar_id', c.id, 'ip', coalesce(left(nullif(btrim(p_evidence ->> 'ip'), ''), 100), 'unknown'),
                                   'user_agent', left(coalesce(p_evidence ->> 'user_agent', ''), 500), 'at', now());
  -- fix round 1 (m4): a box on an opt-out stays revoked; the row keeps what was asked. Fix round 2 (n1): each purpose is judged by its own
  -- newest row, so a marketing-only revoke never turns appointment texts off (a STOP and the unsubscribe link revoke what they cover)
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select c.client_id, v_contact, b.ch, b.purpose, case when o.status = 'revoked' then 'revoked' else 'granted' end, 'booking_page',
         (v_evidence || jsonb_build_object('wording_sha256', b.sha)
                     || case when o.status = 'revoked' then '{"asked": "granted", "kept": "an earlier opt-out stands"}'::jsonb else '{}'::jsonb end)::text
  from (select 'sms' as ch, 'transactional' as purpose, p_booker ->> 'reminders_sha256' as sha, 1 as n where v_reminders
        union all
        -- funding and credit repair clients (status-only texts): offers never by text
        select x.ch, 'marketing', p_booker ->> 'offers_sha256', 2
        from unnest(case when private.status_only_sms(c.client_id) then array['email'] else array['sms', 'email'] end) x (ch) where v_offers) b
  left join lateral (select y.status from public.consents y where y.client_id = c.client_id and y.contact_id = v_contact and y.channel = b.ch
                       and y.purpose = b.purpose
                     order by y.captured_at desc, y.id desc limit 1) o on true
  order by b.n, b.ch desc;

  -- Confirm new bookers: the link (by text only with the reminders box ticked); held: the appointment's events wait for it
  if v_hold then
    insert into private.booking_confirms (appointment_id, client_id, token_hash, expires_at, held)
    values (v_id, c.client_id, p_confirm_hash, least(p_starts_at, now() + interval '14 days'), true);
    v_confirm := case when v_reminders then 'sms' else 'email' end;
  end if;
  return jsonb_build_object('appointment_id', v_id, 'contact_id', v_contact, 'confirm', v_confirm,
                            'with', (select private.first_name_of(a.assigned_user_id) from public.appointments a where a.id = v_id),
                            'pay', case when v_deposit > 0 then jsonb_build_object('deposit_cents', v_deposit, 'balance_cents', v_price - v_deposit,
                                                                                   'hold_until', v_until) end,
                            'series', v_series);
end;
$$;
revoke execute on function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea, bytea, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea, bytea, jsonb) to service_role;

-- ---------------------------------------------------------------- 8. fix round 1: re-created from their newest bodies

-- As in 20261024223817_booking_page.sql, except (fix 1, I5) that a repeating booking counts once (its first visit) toward the page's 50
-- bookings a day: one booker's submit, one count; the 12-visit limit and Confirm new bookers bound the rest.
create or replace function private.booking_page_full(c public.calendars) returns boolean
language sql stable set search_path = ''
as $$
  select count(*) >= 50 from public.appointments a
  where a.calendar_id = c.id and a.booked_via = 'booking_page' and a.created_at > now() - interval '1 day' and coalesce(a.series_index, 1) = 1;
$$;
revoke execute on function private.booking_page_full(public.calendars) from public, anon, authenticated, service_role;

-- As in 20261025213333_round_robin_groups.sql, plus (fix 1, M8) p_ignore: the visits being moved do not count against the person's or the
-- calendar's day cap. A new parameter, so the old signature is dropped first (no overload); its callers name four or five arguments.
drop function private.calendar_rule_broken(public.calendars, uuid, timestamptz, interval, boolean);
create function private.calendar_rule_broken(c public.calendars, p_member uuid, p_start timestamptz, p_len interval, p_reassign boolean default false,
                                             p_ignore bigint[] default null)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client_tz text;
  v_tz text;
  v_schedule bigint;
  v_cap int;
  v_day date;
  v_before interval := make_interval(mins => c.buffer_before_min);
  v_after interval := make_interval(mins => c.buffer_after_min);
begin
  select k.timezone into v_client_tz from public.clients k where k.id = c.client_id;
  select s.timezone, cm.schedule_id, coalesce(cm.daily_max, c.daily_cap) into v_tz, v_schedule, v_cap
  from public.calendar_members cm join public.availability_schedules s on s.client_id = cm.client_id and s.id = cm.schedule_id
  where cm.client_id = c.client_id and cm.calendar_id = c.id and cm.user_id = p_member;
  if private.closed_until(c.client_id, ((p_start at time zone v_client_tz)::date + time '12:00') at time zone v_client_tz) is not null then
    return 'BK015';
  end if;
  if not p_reassign and p_start < now() + make_interval(mins => c.min_notice_min) then
    return 'BK016';
  end if;
  if not p_reassign and p_start > now() + make_interval(days => c.max_days_ahead) then
    return 'BK017';
  end if;
  if (not p_reassign and c.daily_cap is not null and (select count(*) from public.appointments a
                                   where a.client_id = c.client_id and a.calendar_id = c.id and a.status <> 'cancelled'
                                     and a.id <> all (coalesce(p_ignore, '{}'))
                                     and a.starts_at > p_start - interval '2 days' and a.starts_at < p_start + interval '2 days'
                                     and (a.starts_at at time zone v_client_tz)::date = (p_start at time zone v_client_tz)::date) >= c.daily_cap)
     or (v_cap is not null and (select count(*) from public.appointments a
                                where a.client_id = c.client_id and a.calendar_id = c.id and a.assigned_user_id = p_member and a.status <> 'cancelled'
                                  and a.id <> all (coalesce(p_ignore, '{}'))
                                  and a.starts_at > p_start - interval '2 days' and a.starts_at < p_start + interval '2 days'
                                  and (a.starts_at at time zone v_tz)::date = (p_start at time zone v_tz)::date) >= v_cap) then
    return 'BK018';
  end if;
  v_day := (p_start at time zone v_tz)::date;
  if not exists (
    with ov as (
      select o.closed, o.opens, o.closes from public.availability_overrides o
      where o.client_id = c.client_id and o.schedule_id = v_schedule and v_day between o.starts_on and o.ends_on
        and (o.weekday is null or o.weekday = extract(dow from v_day)) and (not o.every_2_weeks or (v_day - o.starts_on) % 14 = 0)
    ),
    w as (
      select ov.opens, ov.closes from ov where not ov.closed and not exists (select 1 from ov x where x.closed)
      union all
      select r.opens, r.closes from public.availability_rules r
      where r.client_id = c.client_id and r.schedule_id = v_schedule and r.weekday = extract(dow from v_day) and not exists (select 1 from ov)
    )
    select 1 from w
    where p_start - v_before >= (v_day + w.opens) at time zone v_tz and p_start + p_len + v_after <= (v_day + w.closes) at time zone v_tz
  ) then
    return 'BK014';
  end if;
  return null;
end;
$$;
revoke execute on function private.calendar_rule_broken(public.calendars, uuid, timestamptz, interval, boolean, bigint[]) from public, anon, authenticated, service_role;
