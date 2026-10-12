-- Appointments and Google Calendar (engine Task 22).
--  * public.appointments: client conventions; members select, insert, update and delete them as they do tasks. Composite foreign keys
--    keep the contact and the deal in the same client (the contact's delete takes its appointments; a deal's delete leaves them).
--  * Capture: appointment.booked on insert, appointment.changed when starts_at moves, and appointment.confirmed / no_show / completed /
--    cancelled when the status becomes one of them, each once, subject the appointment, through private.engine_emit (nothing while
--    engine.bulk is on). A status change also writes one line on the contact's (and the deal's) timeline.
--  * The calendar poll (service role, through scopedDb): engine_calendar_contacts finds the contacts behind guests' addresses;
--    engine_appointments_sync records a page of Google's events (a quiet sync turns engine.bulk on, so a full sync starts no workflow,
--    EN104 and carry 14). A poll never moves a status backwards (EN107) and never touches another client's appointment.
--  * EN104: restoring a client from Deleted clears its Google connection's sync cursor, so the next poll is a quiet full sync.
--  * Carry 2: Google connections made before the calendar poll existed start polling.

create table public.appointments (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  opportunity_id bigint,
  title text not null check (char_length(title) between 1 and 200),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'booked' check (status in ('booked', 'confirmed', 'cancelled', 'no_show', 'completed')),
  source text not null default 'manual'
    check (source in ('manual', 'google', 'microsoft', 'calendly', 'calcom', 'jobber', 'housecallpro', 'servicetitan')),
  external_id text check (char_length(external_id) between 1 and 1024),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  unique (client_id, id),
  unique (client_id, source, external_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade,
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id)
);
create index appointments_contact_idx on public.appointments (client_id, contact_id, starts_at);
create index appointments_opportunity_idx on public.appointments (client_id, opportunity_id);

create trigger set_updated_at before update on public.appointments for each row execute function private.set_updated_at();
create trigger reject_sensitive before insert or update of title on public.appointments
  for each row execute function private.reject_sensitive('title');

alter table public.appointments enable row level security;
revoke all on public.appointments from anon, authenticated, service_role;
grant select, insert, update, delete on public.appointments to authenticated, service_role;

create policy appointments_select on public.appointments for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy appointments_insert on public.appointments for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy appointments_update on public.appointments for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy appointments_delete on public.appointments for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- capture

-- Security definer, owned by postgres: members fire it, and private and the timeline's actor column are written for them.
create function private.engine_appointment_events() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_words text;
begin
  if tg_op = 'INSERT' then
    perform private.engine_emit(new.client_id, 'appointment.booked', 'appointment', new.id, new.contact_id, '{"match": {}}');
    return null;
  end if;
  if new.starts_at is distinct from old.starts_at then
    perform private.engine_emit(new.client_id, 'appointment.changed', 'appointment', new.id, new.contact_id, '{"match": {}}');
  end if;
  if new.status is distinct from old.status and new.status <> 'booked' then
    perform private.engine_emit(new.client_id, 'appointment.' || new.status, 'appointment', new.id, new.contact_id, '{"match": {}}');
    v_words := case new.status when 'no_show' then 'no-show' else new.status end;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (new.client_id, new.contact_id, new.opportunity_id, 'system',
            jsonb_build_object('text', format('Appointment "%s" marked %s', new.title, v_words)), (select auth.uid()));
  end if;
  return null;
end;
$$;
revoke execute on function private.engine_appointment_events() from public, anon, authenticated, service_role;

create trigger engine_appointment_booked after insert on public.appointments
  for each row execute function private.engine_appointment_events();
create trigger engine_appointment_changed after update of starts_at, status on public.appointments
  for each row when (old.starts_at is distinct from new.starts_at or old.status is distinct from new.status)
  execute function private.engine_appointment_events();

-- ---------------------------------------------------------------- the calendar poll (service role)

-- The client's contacts behind these addresses, by lower(email) (contacts_email_idx); the oldest contact when two share one.
create function public.engine_calendar_contacts(p_client_id bigint, p_emails text[]) returns table (email text, contact_id bigint)
language sql stable set search_path = ''
as $$
  select distinct on (lower(k.email)) lower(k.email), k.id
  from public.contacts k
  where k.client_id = p_client_id and lower(k.email) = any (select lower(x) from unnest(p_emails) as x)
  order by lower(k.email), k.id;
$$;
revoke execute on function public.engine_calendar_contacts(bigint, text[]) from public, anon, authenticated;
grant execute on function public.engine_calendar_contacts(bigint, text[]) to service_role;

-- One page of the client's calendar events, each as mapCalendarEvent made it: {external_id, appointment_id?, contact_id?, title?,
-- starts_at?, ends_at?, cancelled}. An event this app made (appointment_id) updates that appointment of this client; another one finds its
-- appointment by (google, external_id), or is booked when it names a contact. A cancellation cancels a booked or confirmed appointment
-- only, and one never seen is ignored; Google's own statuses never set one (EN107). p_quiet (a full sync): nothing starts a workflow.
-- Returns how many appointments it wrote.
create function public.engine_appointments_sync(p_client_id bigint, p_events jsonb, p_quiet boolean) returns int
language plpgsql set search_path = ''
as $$
declare
  e jsonb;
  v_id bigint;
  v_rows int;
  v_count int := 0;
  v_bulk text := current_setting('engine.bulk', true);
begin
  if jsonb_typeof(p_events) is distinct from 'array' then
    raise exception 'p_events must be an array' using errcode = '22023';
  end if;
  if p_quiet then
    perform set_config('engine.bulk', 'on', true);
  end if;
  for e in select x from jsonb_array_elements(p_events) as x
  loop
    v_id := null;
    if e ? 'appointment_id' then
      select a.id into v_id from public.appointments a where a.client_id = p_client_id and a.id = (e ->> 'appointment_id')::bigint;
    else
      select a.id into v_id from public.appointments a where a.client_id = p_client_id and a.source = 'google' and a.external_id = e ->> 'external_id';
    end if;
    if coalesce((e ->> 'cancelled')::boolean, false) then
      update public.appointments a set status = 'cancelled' where a.id = v_id and a.status in ('booked', 'confirmed');
    elsif v_id is not null then
      update public.appointments a
      set title = e ->> 'title', starts_at = (e ->> 'starts_at')::timestamptz, ends_at = (e ->> 'ends_at')::timestamptz
      where a.id = v_id
        and (a.title, a.starts_at, a.ends_at) is distinct from (e ->> 'title', (e ->> 'starts_at')::timestamptz, (e ->> 'ends_at')::timestamptz);
    elsif not e ? 'appointment_id' and e ? 'contact_id' then
      insert into public.appointments (client_id, contact_id, title, starts_at, ends_at, source, external_id)
      values (p_client_id, (e ->> 'contact_id')::bigint, e ->> 'title', (e ->> 'starts_at')::timestamptz, (e ->> 'ends_at')::timestamptz,
              'google', e ->> 'external_id')
      on conflict (client_id, source, external_id) do nothing;
    end if;
    get diagnostics v_rows = row_count;
    v_count := v_count + v_rows;
  end loop;
  if p_quiet then
    perform set_config('engine.bulk', coalesce(v_bulk, ''), true);  -- the rest of the caller's transaction is as it was
  end if;
  return v_count;
end;
$$;
revoke execute on function public.engine_appointments_sync(bigint, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.engine_appointments_sync(bigint, jsonb, boolean) to service_role;

-- ---------------------------------------------------------------- EN104: a restore starts the calendar again from a quiet full sync

-- A trigger, not a new body of client_restore: whichever path restores a client, its Google sync cursor goes, so the first poll after the
-- restore records what changed while it was in Deleted without starting a workflow.
create function private.client_restored_polls() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.connections c set poll_cursor = null where c.client_id = new.id and c.provider = 'google';
  return null;
end;
$$;
revoke execute on function private.client_restored_polls() from public, anon, authenticated, service_role;

create trigger client_restored_polls after update of deleted_at on public.clients
  for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.client_restored_polls();

-- ---------------------------------------------------------------- carry 2: Google connections made before the poll existed

update public.connections
set next_poll_at = now()
where provider = 'google' and status = 'connected' and next_poll_at is null
  and scopes @> array['https://www.googleapis.com/auth/calendar.events'];
