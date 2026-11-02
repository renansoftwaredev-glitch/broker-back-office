-- Task R5d-4 (spec R5d, D23): custom appointment statuses, renamed system statuses and saved appointment lists.
--  1. public.appointment_statuses: a client's own statuses (custom), each with a name, a colour from the calendar swatches, an order (sort)
--     and the system status it sits under (booked, confirmed, completed or no_show [A]; a cancel stays the one Cancel with its reason and
--     refund rules); up to 20 not archived [A]. Its key (made from its first name, kept through renames) is what a workflow's trigger names,
--     so a definition stays portable (catalog.ts). The same table holds a client's renames of the system statuses (custom false, key = the
--     status): the stored status never changes, only how it reads. Members read it; only these definers write it.
--  2. appointments.custom_status_id: the custom status an appointment shows, always one that sits under its stored status. A status set by
--     any other path (a cancel, a C or R reply, a payment, a sync, the series tick) clears it (private.appointment_status_fit), so every rule
--     that reads the stored status (slots, reminders, deposits and the balance invoice, series holds, staff alerts, reports, the engine's
--     appointment.* events) works as before: a custom status is its system status everywhere but on screen.
--  3. public.appointment_status_set re-created from its only body (20261024031503_calendar_page.sql) with p_custom: setting a custom status
--     sets its system status in the same update (so "On the way" on a booked visit also confirms it, with every effect of a confirm). The old
--     two-argument signature is dropped first (no overload); p_custom defaults to null, so the old calls read the same. Access guard first.
--  4. The engine: appointment.status_changed (match {status_key}) once per change to a custom status, through private.engine_emit (no new
--     send path: a workflow's messages go through the send gate and quiet hours as any run's), never while the booking is held (Confirm new
--     bookers, a deposit, a series' unannounced visit), as the other appointment events. private.engine_appointment_events is re-created from
--     its newest body (20261102011643_appointment_series.sql); its timeline line names the custom status, or the client's name for a system
--     status, and (fix round 1, m5) a custom status cleared back to its plain system status says that status. The trigger
--     engine_appointment_changed (20261012224119_appointments.sql) also watches custom_status_id. Fix round 1 (m4):
--     private.appointment_alerts is re-created from its newest body (20261102011643_appointment_series.sql) so the team's no-show alert
--     names a no-show as the client does.
--  5. Archive, not delete, while appointments use a status (appointment_status_remove): an archived status stays on its appointments and
--     is offered nowhere; Restore offers it again.
--  6. public.appointment_lists: each person's saved lists of the Calendar's List view (a status, calendars, people and a span of days from
--     today [A]); read, added and removed by that person only, in a client they reach.
-- Grants restated; search_path '' everywhere.

-- ---------------------------------------------------------------- 1. the statuses

create table public.appointment_statuses (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  status text not null check (status in ('booked', 'confirmed', 'completed', 'no_show', 'cancelled')),
  custom boolean not null,
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  name text not null check (char_length(name) between 1 and 40 and name = btrim(name) and name !~ '[[:cntrl:]]'),
  color text check (color in ('blue', 'violet', 'green', 'amber', 'rose', 'teal', 'slate')),
  sort int not null default 0 check (sort between 0 and 1000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, key),
  -- a rename: keyed by its status, no colour of its own, never archived
  constraint appointment_statuses_rename check (custom or (key = status and color is null and archived_at is null)),
  -- a custom status: under a status it can be set to, with a colour, never keyed like a system status
  constraint appointment_statuses_custom check (not custom or (status <> 'cancelled' and color is not null
                                                              and key not in ('booked', 'confirmed', 'completed', 'no_show', 'cancelled')))
);
comment on table public.appointment_statuses is
  'Task R5d-4: a client''s own appointment statuses (each under a system status) and its names for the system statuses.';
create trigger set_updated_at before update on public.appointment_statuses for each row execute function private.set_updated_at();

alter table public.appointment_statuses enable row level security;
revoke all on public.appointment_statuses from anon, authenticated, service_role;
grant select on public.appointment_statuses to authenticated;
grant select, insert, update, delete on public.appointment_statuses to service_role;
create policy appointment_statuses_select on public.appointment_statuses for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

alter table public.appointments
  add column custom_status_id bigint,
  add constraint appointments_custom_status_fkey foreign key (client_id, custom_status_id)
    references public.appointment_statuses (client_id, id);
comment on column public.appointments.custom_status_id is
  'Task R5d-4: the client''s own status it shows, always one under its stored status (cleared when the stored status moves on).';
create index appointments_custom_status_idx on public.appointments (client_id, custom_status_id) where custom_status_id is not null;

-- ---------------------------------------------------------------- 2. a custom status always sits under the stored one

-- Before an insert or an update of status or custom_status_id: a custom status that no longer sits under the stored status is cleared when
-- only the status changed (another path moved it on: a cancel, a reply, a payment, a sync), and refused when it was set in this very change
-- (only appointment_status_set sets one, always with its own status). A rename row is never an appointment's status.
create function private.appointment_status_fit() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointment_statuses;
begin
  if new.custom_status_id is null then
    return new;
  end if;
  select * into v from public.appointment_statuses s where s.client_id = new.client_id and s.id = new.custom_status_id;
  if v.custom and v.status = new.status then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.custom_status_id is not distinct from old.custom_status_id then
    new.custom_status_id := null;
    return new;
  end if;
  raise exception 'that status sits under another one' using errcode = '22023';
end;
$$;
revoke execute on function private.appointment_status_fit() from public, anon, authenticated, service_role;

create trigger appointment_status_fit before insert or update of status, custom_status_id on public.appointments
  for each row execute function private.appointment_status_fit();

-- ---------------------------------------------------------------- 3. the client's names (owners and admins)

-- Whether p_name (any case) is taken in the client: a system status's own name (but p_status's, which its rename may keep) and "Pending
-- payment" (a paid booking's hold), another system status's new name, or another custom status not archived (but p_id).
create function private.appointment_status_taken(p_client_id bigint, p_name text, p_id bigint, p_status text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select lower(p_name) = any (array(select lower(d.name)
                                    from (values ('booked', 'Booked'), ('confirmed', 'Confirmed'), ('completed', 'Completed'), ('no_show', 'No-show'),
                                                 ('cancelled', 'Cancelled'), ('', 'Pending payment')) d (status, name)
                                    where d.status is distinct from p_status))
      or exists (select 1 from public.appointment_statuses s
                 where s.client_id = p_client_id and lower(s.name) = lower(p_name)
                   and ((not s.custom and s.status is distinct from p_status) or (s.custom and s.archived_at is null and s.id is distinct from p_id)));
$$;
revoke execute on function private.appointment_status_taken(bigint, text, bigint, text) from public, anon, authenticated, service_role;

-- Adds a custom status (p_id null: under p_under, BK038 past 20 not archived) or changes one's name, colour and place (the status it sits
-- under is set when it is made: 22023 for another). BK039: the name is another status's; BK037: no such custom status here. Returns its id.
create function public.appointment_status_save(p_client_id bigint, p_id bigint, p_name text, p_color text, p_under text, p_sort int)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := btrim(p_name);
  v_base text;
  v_key text;
  v_n int := 1;
  v_id bigint;
  v_under text;
begin
  perform private.require_client_admin(p_client_id);
  perform pg_advisory_xact_lock(hashtextextended('appointment_statuses:' || p_client_id, 0));
  if p_id is not null then
    select s.status into v_under from public.appointment_statuses s where s.client_id = p_client_id and s.id = p_id and s.custom;
    if not found then
      raise exception 'status not found' using errcode = 'BK037';
    end if;
    if p_under is distinct from v_under then
      raise exception 'the status it sits under stays as it was made' using errcode = '22023';
    end if;
  elsif p_under is null or p_under not in ('booked', 'confirmed', 'completed', 'no_show') then
    raise exception 'not a status this sits under' using errcode = '22023';
  end if;
  if private.appointment_status_taken(p_client_id, v_name, p_id, null) then
    raise exception 'another status has this name' using errcode = 'BK039';
  end if;
  if p_id is not null then
    update public.appointment_statuses s set name = v_name, color = p_color, sort = coalesce(p_sort, s.sort)
    where s.client_id = p_client_id and s.id = p_id
    returning s.id into v_id;
    return v_id;
  end if;
  if (select count(*) from public.appointment_statuses s where s.client_id = p_client_id and s.custom and s.archived_at is null) >= 20 then
    raise exception 'at most 20 statuses' using errcode = 'BK038';
  end if;
  -- the key: the name's letters and numbers joined by _, kept through renames; _2, _3... when another (or a system status) has it
  v_base := left(btrim(regexp_replace(lower(coalesce(v_name, '')), '[^a-z0-9]+', '_', 'g'), '_'), 36);
  if v_base !~ '^[a-z]' then
    v_base := left(rtrim('s_' || v_base, '_'), 36);
  end if;
  v_key := v_base;
  while v_key in ('booked', 'confirmed', 'completed', 'no_show', 'cancelled')
        or exists (select 1 from public.appointment_statuses s where s.client_id = p_client_id and s.key = v_key) loop
    v_n := v_n + 1;
    v_key := v_base || '_' || v_n;
  end loop;
  insert into public.appointment_statuses (client_id, status, custom, key, name, color, sort)
  values (p_client_id, p_under, true, v_key, v_name, p_color, coalesce(p_sort, 0))
  returning id into v_id;
  return v_id;
end;
$$;

-- How a system status reads on the client's screens; empty, or its own name, puts it back. The stored status never changes. BK039 as above.
create function public.appointment_status_rename(p_client_id bigint, p_status text, p_name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := nullif(btrim(p_name), '');
begin
  perform private.require_client_admin(p_client_id);
  if p_status is null or p_status not in ('booked', 'confirmed', 'completed', 'no_show', 'cancelled') then
    raise exception 'not a system status' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('appointment_statuses:' || p_client_id, 0));
  if v_name is null or v_name = (case p_status when 'booked' then 'Booked' when 'confirmed' then 'Confirmed' when 'completed' then 'Completed'
                                                when 'no_show' then 'No-show' else 'Cancelled' end) then
    delete from public.appointment_statuses s where s.client_id = p_client_id and not s.custom and s.status = p_status;
    return;
  end if;
  if private.appointment_status_taken(p_client_id, v_name, null, p_status) then
    raise exception 'another status has this name' using errcode = 'BK039';
  end if;
  insert into public.appointment_statuses as s (client_id, status, custom, key, name)
  values (p_client_id, p_status, false, p_status, v_name)
  on conflict (client_id, key) do update set name = excluded.name;
end;
$$;

-- Removes a custom status: deleted when no appointment shows it, else archived (it stays on those appointments and is offered nowhere).
-- Returns 'deleted' or 'archived'. A status set on an appointment while this runs makes the delete fail on the foreign key: archived then.
create function public.appointment_status_remove(p_id bigint) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
begin
  select s.client_id into v_client from public.appointment_statuses s where s.id = p_id and s.custom;
  if v_client is null or not private.has_client_access(v_client) then
    raise exception 'status not found' using errcode = 'BK037';
  end if;
  perform private.require_client_admin(v_client);
  if not exists (select 1 from public.appointments a where a.client_id = v_client and a.custom_status_id = p_id) then
    begin
      delete from public.appointment_statuses s where s.id = p_id;
      return 'deleted';
    exception when foreign_key_violation then
      null; -- set on an appointment meanwhile: archived below
    end;
  end if;
  update public.appointment_statuses s set archived_at = coalesce(s.archived_at, now()) where s.id = p_id;
  return 'archived';
end;
$$;

-- Offers an archived custom status again (BK038 past 20, BK039 when its name was taken meanwhile).
create function public.appointment_status_restore(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointment_statuses;
begin
  select * into v from public.appointment_statuses s where s.id = p_id and s.custom;
  if not found or not private.has_client_access(v.client_id) then
    raise exception 'status not found' using errcode = 'BK037';
  end if;
  perform private.require_client_admin(v.client_id);
  perform pg_advisory_xact_lock(hashtextextended('appointment_statuses:' || v.client_id, 0));
  if v.archived_at is null then
    return;
  end if;
  if (select count(*) from public.appointment_statuses s where s.client_id = v.client_id and s.custom and s.archived_at is null) >= 20 then
    raise exception 'at most 20 statuses' using errcode = 'BK038';
  end if;
  if private.appointment_status_taken(v.client_id, v.name, v.id, null) then
    raise exception 'another status has this name' using errcode = 'BK039';
  end if;
  update public.appointment_statuses s set archived_at = null where s.id = p_id;
end;
$$;

-- ---------------------------------------------------------------- 4. setting a status (members who may change the appointment)

drop function public.appointment_status_set(bigint, text);

-- Sets an appointment's status: a system one (booked, confirmed, completed, no_show; cancelling is appointment_cancel), or p_custom, a custom
-- status of its client not archived (BK037 otherwise), whose own system status p_status must be. Both in one update, so the system status's
-- effects (and events) come with it; a system status alone clears a custom one. A cancelled appointment set on again checks its time first
-- (BK019), as before.
create function public.appointment_status_set(p_id bigint, p_status text, p_custom bigint default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointments;
  c public.calendars;
  v_under text;
begin
  v := private.appointment_for_member(p_id);
  if p_custom is not null then
    select s.status into v_under from public.appointment_statuses s
    where s.client_id = v.client_id and s.id = p_custom and s.custom and s.archived_at is null;
    if not found then
      raise exception 'status not found' using errcode = 'BK037';
    end if;
    if p_status is distinct from v_under then
      raise exception 'that status sits under another one' using errcode = '22023';
    end if;
  end if;
  if p_status is null or p_status not in ('booked', 'confirmed', 'completed', 'no_show') then
    raise exception 'not a status this sets' using errcode = '22023';
  end if;
  if v.status = p_status and v.custom_status_id is not distinct from p_custom then
    return;
  end if;
  if v.status = 'cancelled' and v.assigned_user_id is not null then
    select * into c from public.calendars k where k.client_id = v.client_id and k.id = v.calendar_id;
    perform private.booking_locks(c, array[v.assigned_user_id], v.starts_at);
    if private.appointment_taken(v.client_id, v.assigned_user_id, v.starts_at, v.ends_at - v.starts_at,
                                 make_interval(mins => coalesce(c.buffer_before_min, 0)), make_interval(mins => coalesce(c.buffer_after_min, 0)), v.id) then
      raise exception 'that time is taken now' using errcode = 'BK019';
    end if;
  end if;
  update public.appointments a
  set status = p_status, custom_status_id = p_custom, cancel_reason = case when v.status = 'cancelled' then null else a.cancel_reason end
  where a.id = p_id;
end;
$$;

-- ---------------------------------------------------------------- 5. the engine's events

-- Re-created from its newest body (20261102011643_appointment_series.sql). R5d-4: appointment.status_changed with the custom status's key,
-- once per change to one (not while held); the timeline line names the custom status, or the client's name for a system status.
create or replace function private.engine_appointment_events() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_words text;
  v_held boolean;
  v_released boolean := false;
  v_custom public.appointment_statuses;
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
  -- R5d-4: the custom status set in this change, if any (a custom status always sits under the stored one: private.appointment_status_fit)
  if new.custom_status_id is not null and new.custom_status_id is distinct from old.custom_status_id then
    select * into v_custom from public.appointment_statuses s where s.client_id = new.client_id and s.id = new.custom_status_id;
  end if;
  -- R5d-4: the status in the client's words (a renamed system status reads as renamed)
  v_words := coalesce((select s.name from public.appointment_statuses s where s.client_id = new.client_id and not s.custom and s.status = new.status),
                      case new.status when 'no_show' then 'no-show' else new.status end);
  if new.status is distinct from old.status and new.status <> 'booked' then
    if not v_held then -- fix round 1 (m1)
      perform private.engine_emit(new.client_id, 'appointment.' || new.status, 'appointment', new.id, new.contact_id,
                                  case when new.status = 'cancelled'
                                       then jsonb_build_object('match', jsonb_build_object('late', new.starts_at > now() and new.starts_at <= now() + interval '48 hours'))
                                       else '{"match": {}}'::jsonb end);
    end if;
    -- that change's one line is "booked again and confirmed" (m4); R5d-4: or the custom status's, below
    if not (old.status = 'cancelled' and new.status = 'confirmed') and v_custom.id is null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (new.client_id, new.contact_id, new.opportunity_id, 'system',
              jsonb_build_object('text', format('Appointment "%s" marked %s', new.title, v_words)), (select auth.uid()));
    end if;
  end if;
  if v_custom.id is not null then
    if not v_held then
      perform private.engine_emit(new.client_id, 'appointment.status_changed', 'appointment', new.id, new.contact_id,
                                  jsonb_build_object('match', jsonb_build_object('status_key', v_custom.key)));
    end if;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (new.client_id, new.contact_id, new.opportunity_id, 'system',
            jsonb_build_object('text', format('Appointment "%s" marked %s', new.title, v_custom.name)), (select auth.uid()));
  end if;
  -- R5d-4 fix round 1 (m5): a custom status cleared with the status kept (On the way back to plain Confirmed) says so, so the timeline's last
  -- line never still reads the custom status
  if new.status = old.status and new.custom_status_id is null and old.custom_status_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (new.client_id, new.contact_id, new.opportunity_id, 'system',
            jsonb_build_object('text', format('Appointment "%s" marked %s', new.title, v_words)), (select auth.uid()));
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

-- The trigger (20261012224119_appointments.sql) also watches the custom status
drop trigger engine_appointment_changed on public.appointments;
create trigger engine_appointment_changed after update of starts_at, status, custom_status_id on public.appointments
  for each row when (old.starts_at is distinct from new.starts_at or old.status is distinct from new.status
                     or old.custom_status_id is distinct from new.custom_status_id)
  execute function private.engine_appointment_events();

-- ---------------------------------------------------------------- 5b. the team's alert of a no-show (fix round 1, m4)

-- Re-created from its newest body (20261102011643_appointment_series.sql); R5d-4 only names a no-show as the client does (the custom status
-- it was marked with, else the client's name for No-show).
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
  v_noshow text; -- R5d-4: what a no-show is called here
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
  -- R5d-4: a no-show in the client's words: the custom status it was marked with, else its name for No-show
  if v_kind = 'no_show' then
    v_noshow := coalesce((select s.name from public.appointment_statuses s where s.client_id = new.client_id and s.id = new.custom_status_id),
                         (select s.name from public.appointment_statuses s where s.client_id = new.client_id and not s.custom and s.status = 'no_show'),
                         'no-show');
  end if;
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
                  when 'no_show' then format('Marked %s: %s, %s, %s', v_noshow, new.title, v_who, v_when)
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

-- ---------------------------------------------------------------- 6. saved lists (each person's own)

create table public.appointment_lists (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name) and name !~ '[[:cntrl:]]'),
  status text check (status ~ '^[a-z][a-z0-9_]{0,39}$'), -- a system status or a custom status's key; null: every status
  calendars text[] not null default '{}'
    check (cardinality(calendars) <= 50 and array_to_string(calendars, ',') ~ '^(([0-9]{1,18}|none)(,([0-9]{1,18}|none))*)?$'),
  people uuid[] not null default '{}' check (cardinality(people) <= 50),
  days int not null default 30 check (days between 1 and 366), -- the list's span, from the day it is opened [A]
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, client_id, name)
);
comment on table public.appointment_lists is
  'Task R5d-4: a person''s saved lists of the Calendar''s List view (a status, calendars, people and a span of days from today).';
create index appointment_lists_client_idx on public.appointment_lists (client_id);
create trigger set_updated_at before update on public.appointment_lists for each row execute function private.set_updated_at();

alter table public.appointment_lists enable row level security;
revoke all on public.appointment_lists from anon, authenticated, service_role;
grant select, delete on public.appointment_lists to authenticated;
grant insert (client_id, name, status, calendars, people, days) on public.appointment_lists to authenticated;
grant select, insert, update, delete on public.appointment_lists to service_role;
create policy appointment_lists_select on public.appointment_lists for select to authenticated
  using (user_id = (select auth.uid()) and client_id = any (array(select private.accessible_client_ids())));
create policy appointment_lists_insert on public.appointment_lists for insert to authenticated
  with check (user_id = (select auth.uid()) and client_id = any (array(select private.accessible_client_ids())));
create policy appointment_lists_delete on public.appointment_lists for delete to authenticated
  using (user_id = (select auth.uid()) and client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- grants

revoke execute on function public.appointment_status_save(bigint, bigint, text, text, text, int) from public, anon, authenticated, service_role;
revoke execute on function public.appointment_status_rename(bigint, text, text) from public, anon, authenticated, service_role;
revoke execute on function public.appointment_status_remove(bigint) from public, anon, authenticated, service_role;
revoke execute on function public.appointment_status_restore(bigint) from public, anon, authenticated, service_role;
revoke execute on function public.appointment_status_set(bigint, text, bigint) from public, anon, authenticated, service_role;
grant execute on function public.appointment_status_save(bigint, bigint, text, text, text, int) to authenticated;
grant execute on function public.appointment_status_rename(bigint, text, text) to authenticated;
grant execute on function public.appointment_status_remove(bigint) to authenticated;
grant execute on function public.appointment_status_restore(bigint) to authenticated;
grant execute on function public.appointment_status_set(bigint, text, bigint) to authenticated;
