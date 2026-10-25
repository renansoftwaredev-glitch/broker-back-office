-- Task R5b-4 (spec R5b; Rulings EN392, EN412, EN433): app bookings are written to the client's connected Google Calendar.
--  1. appointments.google_event_id (the event this app wrote, src/lib/connectors/google/calendar.ts writtenId: "trb<client>a<appointment>"),
--     google_synced_at (when Google last matched the appointment), google_sync (pending, synced, failed or off; null for an appointment
--     that is not the app's own, such as one that came from Google) and google_sync_code (why it failed or is off).
--  2. clients.calendar_google_invite, Settings → Calendars → Preferences "Invite the person booked to the Google event" (EN412, off).
--  3. The queue, in the engine's pattern (a claim with a lease, a done under it): private.google_event_jobs holds an appointment while
--     Google does not match it yet. An AFTER trigger on appointments queues a booking ahead, a move, a change of person and a cancel (or a
--     cancel undone) of the app's own appointments, so the booking's own transaction never waits on Google and no booking function is
--     re-created. appointment_book, appointment_move, appointment_cancel and appointment_status_set are unchanged.
--  4. Write-back is off for a demo agency's client (DEMO: never Google), a client with no connected Google (NO_GOOGLE) and one whose
--     Google lacks calendar.events (NO_SCOPE); the appointment says so and nothing is queued. The claim checks again, so a job queued
--     before Google lost the permission is turned off instead of sent.
--  5. public.google_events_claim (cross-client, the engine tick's) and public.google_event_done (through scopedDb), the service role's.
-- Fix round 1 (task-r5b-4-review.md, EN433):
--  * M1: one lock order everywhere, the appointment before its job: done locks the appointment first; the backfill takes the appointments
--    first; the claim takes an appointment without waiting (skip locked), so it never waits while holding a job.
--  * M2: an appointment never in Google and not queued is written only while it is a booking ahead (booked or confirmed, not over): a
--    past visit, a no-show, or an old appointment whose person is taken off it writes nothing.
--  * Concern 4: an appointment deleted (with its contact) whose event is in Google, or on its way there, leaves a tombstone in the queue
--    (gone, with the event id it had): the tick deletes that event by its id (ours when none was stored); 404 or 410 is done.
--  * Concern 2: Google connected, or connected again, with calendar.events: the client's bookings ahead that have no event, and the failed
--    ones, are queued.
-- The job itself (src/lib/automation/run.ts googleWrites) brings Google to the appointment: insert, patch or delete.

-- ---------------------------------------------------------------- 1. and 2. columns

alter table public.appointments
  add column google_event_id text check (google_event_id ~ '^[a-v0-9]+$' and char_length(google_event_id) between 5 and 1024),
  add column google_synced_at timestamptz,
  add column google_sync text check (google_sync in ('pending', 'synced', 'failed', 'off')),
  add column google_sync_code text check (google_sync_code ~ '^[A-Z0-9_]{1,64}$');
comment on column public.appointments.google_sync is
  'Task R5b-4: the app''s own appointment in the client''s Google Calendar: pending, synced, failed or off (google_sync_code says why).';

alter table public.clients add column calendar_google_invite boolean not null default false;
comment on column public.clients.calendar_google_invite is
  'Task R5b-4 (EN412): the person booked is added as a guest of the Google event (Google emails them its invite). Off by default.';

-- ---------------------------------------------------------------- 3. the queue

-- One row per appointment Google does not match yet. gen counts the changes queued: a done for an older gen leaves the row to run again.
-- Fix round 1 (concern 4): no foreign key to appointments, so the row outlives its appointment as a tombstone (gone: delete the event,
-- gone_event_id the id it had, or ours).
create table private.google_event_jobs (
  appointment_id bigint primary key,
  client_id bigint not null,
  due_at timestamptz not null default now(),
  locked_until timestamptz,
  tries int not null default 0,
  gen int not null default 1,
  gone boolean not null default false,
  gone_event_id text
);
create index google_event_jobs_due_idx on private.google_event_jobs (due_at);
create index google_event_jobs_client_idx on private.google_event_jobs (client_id);
alter table private.google_event_jobs enable row level security;
revoke all on private.google_event_jobs from public, anon, authenticated, service_role;

-- Why write-back is off for the client, or null when it is on: a demo agency's (never Google), no connected Google (or no client any more),
-- or Google without calendar.events (src/lib/connectors/google/spec.ts GOOGLE_SCOPES.calendar; carry 8b takes it away after a refused write).
create function private.google_write_off(p_client_id bigint) returns text
language sql stable security definer set search_path = ''
as $$
  select case when c.id is null then 'NO_GOOGLE'
              when a.is_demo then 'DEMO'
              when k.status is distinct from 'connected' then 'NO_GOOGLE'
              when not coalesce(k.scopes, '{}') @> array['https://www.googleapis.com/auth/calendar.events'] then 'NO_SCOPE' end
  from (select p_client_id as id) x
  left join public.clients c on c.id = x.id
  left join public.agencies a on a.id = c.agency_id
  left join public.connections k on k.client_id = c.id and k.provider = 'google';
$$;
revoke execute on function private.google_write_off(bigint) from public, anon, authenticated, service_role;

-- The app's own appointment was booked or changed: queued for Google (a change while queued marks the row again, so a job that is
-- running does it once more), or marked off with why. Fix round 1 (M2): one never in Google and not queued is written only while it is a
-- booking ahead (a cancel, a no-show, a past visit, a person taken off an old one: nothing to do).
create function private.google_write_enqueue() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_off text;
begin
  if tg_op = 'UPDATE' and new.google_event_id is null and not (new.status in ('booked', 'confirmed') and new.ends_at > now())
     and not exists (select 1 from private.google_event_jobs j where j.appointment_id = new.id) then
    return null;
  end if;
  v_off := private.google_write_off(new.client_id);
  if v_off is not null then
    delete from private.google_event_jobs j where j.appointment_id = new.id;
    update public.appointments a set google_sync = 'off', google_sync_code = v_off
    where a.id = new.id and (a.google_sync, a.google_sync_code) is distinct from ('off'::text, v_off);
    return null;
  end if;
  insert into private.google_event_jobs as j (appointment_id, client_id) values (new.id, new.client_id)
  on conflict (appointment_id) do update set due_at = now(), tries = 0, gen = j.gen + 1;
  update public.appointments a set google_sync = 'pending', google_sync_code = null
  where a.id = new.id and (a.google_sync, a.google_sync_code) is distinct from ('pending'::text, null::text);
  return null;
end;
$$;
revoke execute on function private.google_write_enqueue() from public, anon, authenticated, service_role;

-- The app's own appointments (source manual: the Book dialog, the booking page, a one-time link, a change link, a workflow): a booking
-- ahead (booked or confirmed and not over; a visit recorded after it happened, appointment_record's completed one, is not a booking), and
-- a change Google shows (the time, the person, cancelled or not). Confirmed, completed and no-show change nothing in Google.
create trigger google_write_back_booked after insert on public.appointments
  for each row when (new.source = 'manual' and new.status in ('booked', 'confirmed') and new.ends_at > now())
  execute function private.google_write_enqueue();
create trigger google_write_back_changed after update of starts_at, ends_at, status, assigned_user_id on public.appointments
  for each row when (new.source = 'manual' and (old.starts_at is distinct from new.starts_at or old.ends_at is distinct from new.ends_at
                     or old.assigned_user_id is distinct from new.assigned_user_id or (old.status = 'cancelled') <> (new.status = 'cancelled')))
  execute function private.google_write_enqueue();

-- Fix round 1 (concern 4): the app's own appointment deleted (the app has no delete of its own: a contact's delete takes them with it)
-- while its event is in Google or on its way there: a tombstone, so the tick deletes the event (by the id stored, else ours). A client
-- that is going itself takes its Google connection with it, so it leaves none.
create function private.google_write_gone() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.clients c where c.id = old.client_id) then
    delete from private.google_event_jobs j where j.appointment_id = old.id;
    return null;
  end if;
  if old.google_event_id is null and not exists (select 1 from private.google_event_jobs j where j.appointment_id = old.id) then
    return null;
  end if;
  insert into private.google_event_jobs as j (appointment_id, client_id, gone, gone_event_id)
  values (old.id, old.client_id, true, old.google_event_id)
  on conflict (appointment_id) do update set gone = true, gone_event_id = coalesce(excluded.gone_event_id, j.gone_event_id), due_at = now(),
                                             tries = 0, gen = j.gen + 1;
  return null;
end;
$$;
revoke execute on function private.google_write_gone() from public, anon, authenticated, service_role;
create trigger google_write_back_deleted after delete on public.appointments
  for each row when (old.source = 'manual') execute function private.google_write_gone();

-- Fix round 1 (concern 2): Google connected, or connected again, with calendar.events (it had not been): the client's own bookings ahead
-- that have no event in Google, and the ones that failed, are queued (appointments first, then their jobs: M1's order). Never a demo
-- agency's (google_write_off).
create function private.google_write_backfill() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.status = 'connected' and coalesce(old.scopes, '{}') @> array['https://www.googleapis.com/auth/calendar.events'] then
    return null;
  end if;
  if private.google_write_off(new.client_id) is not null then
    return null;
  end if;
  with due as (
    select a.id from public.appointments a
    where a.client_id = new.client_id and a.source = 'manual' and a.ends_at > now()
      and ((a.google_event_id is null and a.status in ('booked', 'confirmed')) or a.google_sync = 'failed')
    order by a.id
    for update of a
  ), queued as (
    insert into private.google_event_jobs as j (appointment_id, client_id) select d.id, new.client_id from due d
    on conflict (appointment_id) do update set due_at = now(), tries = 0, gen = j.gen + 1
    returning j.appointment_id
  )
  update public.appointments a set google_sync = 'pending', google_sync_code = null from queued q where a.id = q.appointment_id;
  return null;
end;
$$;
revoke execute on function private.google_write_backfill() from public, anon, authenticated, service_role;
create trigger google_write_back_granted after insert or update of status, scopes on public.connections
  for each row when (new.provider = 'google' and new.status = 'connected'
                     and coalesce(new.scopes, '{}') @> array['https://www.googleapis.com/auth/calendar.events'])
  execute function private.google_write_backfill();

-- ---------------------------------------------------------------- 5. the claim and done (service role)

-- The due jobs across clients (not a client in Deleted), a 120-second lease each, with what the event needs: the service (the
-- appointment's title), the contact's first name only (no phone, email or notes go to Google), the person booked (their name, else their
-- sign-in address), whether they are the connected account's own (account_ref, EN412), and their sign-in address only when the client
-- invites them and they are not. A job whose client's write-back went off since is turned off instead (its appointment taken without
-- waiting, M1: one a move holds now is left for the next claim). A tombstone (concern 4) is given as a cancel of the event it had.
create function public.google_events_claim(p_limit int)
returns table (client_id bigint, appointment_id bigint, locked_until timestamptz, gen int, tries int, event_id text, status text,
               starts_at timestamptz, ends_at timestamptz, time_zone text, client_zone text, service text, location text, first_name text,
               person text, person_email text, own boolean, invite boolean)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  r record;
  v_off text;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  for r in
    select j.appointment_id as id, j.client_id as client, j.gone
    from private.google_event_jobs j
    left join public.clients c on c.id = j.client_id
    where j.due_at <= now() and (j.locked_until is null or j.locked_until < now()) and c.deleted_at is null
    order by j.due_at, j.appointment_id
    limit p_limit
    for update of j skip locked
  loop
    v_off := private.google_write_off(r.client);
    if v_off is not null then
      if not r.gone then
        perform 1 from public.appointments a where a.id = r.id for update skip locked;
        if not found then
          continue;
        end if;
        update public.appointments a set google_sync = 'off', google_sync_code = v_off where a.id = r.id;
      end if;
      delete from private.google_event_jobs j where j.appointment_id = r.id;
      continue;
    end if;
    update private.google_event_jobs j set locked_until = now() + interval '120 seconds', tries = j.tries + 1 where j.appointment_id = r.id;
    return query
      select j.client_id, j.appointment_id, j.locked_until, j.gen, j.tries,
             case when j.gone then j.gone_event_id else a.google_event_id end, case when j.gone then 'cancelled' else a.status end,
             a.starts_at, a.ends_at, coalesce(a.timezone, c.timezone), c.timezone, a.title, a.location_text, nullif(btrim(k.first_name), ''),
             coalesce(left(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 200), u.email::text),
             case when c.calendar_google_invite and not o.own then u.email::text end, o.own, c.calendar_google_invite
      from private.google_event_jobs j
      join public.clients c on c.id = j.client_id
      left join public.appointments a on a.id = j.appointment_id and not j.gone
      left join public.contacts k on k.client_id = a.client_id and k.id = a.contact_id
      left join auth.users u on u.id = a.assigned_user_id
      left join public.connections g on g.client_id = j.client_id and g.provider = 'google'
      cross join lateral (select coalesce(lower(u.email) = lower(btrim(g.account_ref)), false) as own) o
      where j.appointment_id = r.id;
  end loop;
end;
$$;
revoke execute on function public.google_events_claim(int) from public, anon, authenticated, service_role;
grant execute on function public.google_events_claim(int) to service_role;

-- A claimed job's outcome, under its lease (else false: another claim has it): what Google holds now (p_event_id, null when there is
-- none) is kept whatever came after; synced or failed ends the job, retry waits until p_retry_at. A change queued while it ran (gen moved
-- on) keeps the job, free for the next claim, and the appointment pending. Fix round 1 (M1): the appointment is locked before the job,
-- the order a move or cancel takes them in (it holds the appointment, then its trigger queues the job). A tombstone has no appointment.
create function public.google_event_done(p_client_id bigint, p_appointment_id bigint, p_lock timestamptz, p_gen int, p_outcome text,
                                         p_event_id text default null, p_code text default null, p_retry_at timestamptz default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_gen int;
begin
  if p_outcome is null or p_outcome not in ('synced', 'failed', 'retry') or (p_outcome <> 'synced' and p_code is null)
     or p_code !~ '^[A-Z0-9_]{1,64}$' or (p_outcome = 'retry' and p_retry_at is null) or p_event_id !~ '^[a-v0-9]+$'
     or char_length(p_event_id) not between 5 and 1024 then
    raise exception 'p_outcome must be synced, failed (with a code) or retry (with a code and a time); p_event_id Google''s' using errcode = '22023';
  end if;
  perform 1 from public.appointments a where a.id = p_appointment_id and a.client_id = p_client_id for update;
  select j.gen into v_gen
  from private.google_event_jobs j
  where j.appointment_id = p_appointment_id and j.client_id = p_client_id and j.locked_until = p_lock
  for update;
  if not found then
    return false;
  end if;
  update public.appointments a
  set google_event_id = p_event_id,
      google_synced_at = case when p_outcome = 'synced' then now() else a.google_synced_at end,
      google_sync = case when v_gen <> p_gen or p_outcome = 'retry' then 'pending' else p_outcome end,
      google_sync_code = case when v_gen <> p_gen or p_outcome = 'synced' then null else p_code end
  where a.id = p_appointment_id and a.client_id = p_client_id;
  if v_gen <> p_gen then
    update private.google_event_jobs j set locked_until = null where j.appointment_id = p_appointment_id;
  elsif p_outcome = 'retry' then
    update private.google_event_jobs j set locked_until = null, due_at = p_retry_at where j.appointment_id = p_appointment_id;
  else
    delete from private.google_event_jobs j where j.appointment_id = p_appointment_id;
  end if;
  return true;
end;
$$;
revoke execute on function public.google_event_done(bigint, bigint, timestamptz, int, text, text, text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.google_event_done(bigint, bigint, timestamptz, int, text, text, text, timestamptz) to service_role;
