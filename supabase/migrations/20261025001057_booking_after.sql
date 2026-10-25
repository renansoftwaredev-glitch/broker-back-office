-- Task R5b-3 (spec R5b "After booking", "Embed", {{business.booking_link}}; Rulings EN368, EN389, EN398): after a booking.
--  1. Link parts kept for the new pages: "cancel" and "reschedule" join "t" and "confirm" (a client of that name gets "-<id>"), so no
--     client's /b/<client>/<calendar> is ever one of them. private.client_booking_slug re-created from its newest body (20261024223817).
--  2. The calendar's change policy (D18, "two switches and one number"): allow_cancel and allow_reschedule (on [A]) until change_hours
--     before the visit (24 [A]); past it, the calendar's change_message (or the page's own words) and the business's Call button.
--     calendar_save re-created from its newest body (20261024223817) with them; the calendars audit trigger lists them.
--  3. The default booking page (Settings, Calendars, Preferences): clients.calendar_default_id. public.client_booking_path is what
--     {{business.booking_link}} points to: the chosen calendar's /b/ link when it takes bookings, else the first calendar that does; null
--     when none does (the app then uses clients.booking_url, as before).
--  4. Change links /b/reschedule/<token> and /b/cancel/<token> (the house public-link pattern, as the invoice link: the server makes the
--     token, an HMAC of the appointment's ids, 43 characters; the database keeps its sha256 only, private.booking_changes). Opening one
--     changes nothing; a change is a POST (booking_change_take counts it per IP first, then booking_change_cancel or booking_change_move,
--     which re-check the policy and go through appointment_cancel or appointment_move). A link expires at the visit's start; a cancelled
--     or past visit, an unknown token and another client's read the same (no oracle). The appointments triggers emit the engine events
--     (a move moves the reminders' waits; a cancel ends them) and alert the assigned person, as for a change made in the app.
--  5. One-time links /b/t/<token> (D12): made by staff for a calendar the page books (booking_once_make: owners and admins, or someone on
--     the calendar), random 43 characters, sha256 kept; one booking or 7 days [A], whichever comes first. booking_page_book takes the link
--     (re-created from its newest body, 20261024223817, with p_once_hash; the old signature is dropped, so no overload) and spends it in the
--     same transaction as the booking, under a row lock, so two bookings on one link get one booked.
--  6. Confirm new bookers: a new booker's appointment.booked (and any appointment.changed) waits until the booking is confirmed (the link,
--     or the team setting it confirmed), so the confirmation and reminders go only then. private.engine_appointment_events re-created
--     from its newest body (20261024031503).
--  7. The counters: a change try is counted per IP (10 an hour [A]), as a booking try. private.booking_take re-created from its newest
--     body (20261024223817).
--  8. private.redact_text masks the change links ("[reschedule link]", "[cancel link]"), re-created from its newest body (20261024223817).
-- Codes: BK025 a one-time link that is used up or expired; the others as in 20261024223817.

-- ---------------------------------------------------------------- 1. link parts kept

alter table public.clients disable trigger audit_settings;
update public.clients c set booking_slug = left(c.booking_slug, 40) || '-' || c.id where c.booking_slug in ('cancel', 'reschedule');
alter table public.clients enable trigger audit_settings;
alter table public.clients drop constraint clients_booking_slug_check;
alter table public.clients
  add constraint clients_booking_slug_check check (booking_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(booking_slug) <= 60
                                                   and booking_slug not in ('t', 'confirm', 'cancel', 'reschedule'));

-- As in 20261024223817_booking_page.sql, with the two new kept parts.
create or replace function private.client_booking_slug() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v text;
  v_base text;
  v_n int := 0;
  v_member boolean := coalesce(current_setting('role', true), '') in ('authenticated', 'anon');
begin
  if tg_op = 'UPDATE' then
    if v_member then
      new.booking_slug := old.booking_slug;
    end if;
    return new;
  end if;
  if v_member or coalesce(new.booking_slug, '') = '' then
    v_base := private.booking_slug_of(new.name);
    perform pg_advisory_xact_lock(hashtextextended('client_booking_slug', 0));
    v := v_base;
    while v in ('t', 'confirm', 'cancel', 'reschedule') or exists (select 1 from public.clients c where c.booking_slug = v) loop
      v_n := v_n + 1;
      v := left(v_base, 30) || '-' || new.id || case when v_n > 1 then '-' || v_n else '' end;
    end loop;
    new.booking_slug := v;
  end if;
  return new;
end;
$$;
revoke execute on function private.client_booking_slug() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 2. the change policy

alter table public.calendars
  add column allow_cancel boolean not null default true,
  add column allow_reschedule boolean not null default true,
  add column change_hours int not null default 24 check (change_hours between 0 and 720),
  add column change_message text check (char_length(change_message) between 1 and 500);

-- As in 20261024223817_booking_page.sql, with the four settings above.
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
  if exists (select 1 from unnest(coalesce(r.questions, '{}')) q (key)
             where not exists (select 1 from public.field_definitions f where f.client_id = p_client_id and f.object = 'contact' and f.key = q.key)) then
    raise exception 'a question is one of the client''s contact fields' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.calendars (client_id, name, slug, type, owner_user_id, description, service_id, duration_min, slot_interval_min,
                                  buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, daily_cap, location_kind,
                                  location_text, active, color, search_listed, confirm_new_bookers, started_leads, questions,
                                  allow_cancel, allow_reschedule, change_hours, change_message)
    values (p_client_id, r.name, r.slug, r.type, r.owner_user_id, r.description, r.service_id, coalesce(r.duration_min, 30),
            coalesce(r.slot_interval_min, 30), coalesce(r.buffer_before_min, 0), coalesce(r.buffer_after_min, 0),
            coalesce(r.min_notice_min, 120), coalesce(r.max_days_ahead, 60), r.daily_cap, coalesce(r.location_kind, 'in_person'),
            r.location_text, coalesce(r.active, true), coalesce(r.color, 'blue'), coalesce(r.search_listed, false),
            coalesce(r.confirm_new_bookers, false), coalesce(r.started_leads, true), coalesce(r.questions, '{}'),
            coalesce(r.allow_cancel, true), coalesce(r.allow_reschedule, true), coalesce(r.change_hours, 24), r.change_message)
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
        allow_reschedule = coalesce(r.allow_reschedule, true), change_hours = coalesce(r.change_hours, 24), change_message = r.change_message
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

drop trigger audit_settings on public.calendars;
-- a save lists every column (calendar_save sets them all); calendar_archive sets `active` alone and is audited by itself
create trigger audit_settings after insert or delete or update of name, slug, type, owner_user_id, description, service_id, duration_min,
  slot_interval_min, buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, daily_cap, location_kind, location_text, color,
  search_listed, confirm_new_bookers, started_leads, questions, allow_cancel, allow_reschedule, change_hours, change_message
  on public.calendars for each row execute function private.audit_settings();

-- As in 20261024223817_booking_page.sql, with the change policy (the booked step shows only the links the calendar allows).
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
    'questions', coalesce((select jsonb_agg(jsonb_build_object('key', f.key, 'label', f.label, 'type', f.type, 'options', f.options)
                                            order by array_position(k.questions, f.key))
                           from public.field_definitions f where f.client_id = c.id and f.object = 'contact' and f.key = any (k.questions)), '[]'))
  from public.clients c
  join public.calendars k on k.client_id = c.id and k.slug = p_calendar
  left join public.services s on s.client_id = c.id and s.id = k.service_id
  where c.booking_slug = p_client and private.booking_page_open(k);
$$;
revoke execute on function public.booking_page_view(text, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_page_view(text, text) to service_role;

-- ---------------------------------------------------------------- 3. the default booking page

-- A calendar of the client itself (the pair is the calendars' (client_id, id) key); deleting the calendar clears the choice.
alter table public.clients add column calendar_default_id bigint;
alter table public.clients
  add constraint clients_calendar_default_fkey foreign key (id, calendar_default_id) references public.calendars (client_id, id)
    on delete set null (calendar_default_id);
-- Every foreign key has an index led by its columns (schema.test.sql); only the clients that chose one are in it.
create index clients_calendar_default_idx on public.clients (calendar_default_id, id) where calendar_default_id is not null;
comment on column public.clients.calendar_default_id is
  'The default booking page {{business.booking_link}} points to (Task R5b-3); none or one that takes no bookings: the first one that does.';

-- The path of the booking page {{business.booking_link}} points to ("/b/<client>/<calendar>"): the chosen calendar when its page takes
-- bookings, else the oldest calendar whose page does; null when none does (the caller then uses clients.booking_url). Fix round 1 (m5,
-- EN410): a client with a booking link saved in Settings, Connections (Calendly, say) keeps it until the owner picks a calendar here: then
-- only the picked one, while its page takes bookings. Members read their own clients' only (the same null for any other); the service
-- role (the engine) any client's.
create function public.client_booking_path(p_client_id bigint) returns text
language sql stable security definer set search_path = ''
as $$
  select '/b/' || c.booking_slug || '/' || k.slug
  from public.clients c
  cross join lateral (select x.slug from public.calendars x
                      where x.client_id = c.id and private.booking_page_open(x) and (c.booking_url is null or x.id = c.calendar_default_id)
                      order by (x.id = c.calendar_default_id) desc nulls last, x.id
                      limit 1) k
  where c.id = p_client_id and c.deleted_at is null
    and (coalesce(current_setting('role', true), '') <> 'authenticated' or private.has_client_access(c.id));
$$;
revoke execute on function public.client_booking_path(bigint) from public, anon, authenticated, service_role;
grant execute on function public.client_booking_path(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- 7. the counters (a change try)

alter table private.booking_hits drop constraint booking_hits_kind_check;
alter table private.booking_hits add constraint booking_hits_kind_check check (kind in ('book', 'lead', 'change'));

-- As in 20261024223817_booking_page.sql; new: 'change' (a reschedule or cancel try, 10 an hour per IP [A], no calendar cap).
create or replace function private.booking_take(c public.calendars, p_kind text, p_ip text) returns text
language plpgsql set search_path = ''
as $$
declare
  v_ip bytea := sha256(convert_to(coalesce(left(nullif(btrim(p_ip), ''), 100), 'unknown'), 'UTF8'));
begin
  if (select count(*) from private.booking_hits h where h.ip_hash = v_ip and h.kind = p_kind and h.at > now() - interval '1 hour')
     >= (case p_kind when 'lead' then 20 else 10 end) then
    return 'ip';
  end if;
  if (p_kind = 'book' and private.booking_page_full(c))
     or (p_kind = 'lead' and (select count(*) from private.booking_hits h
                              where h.calendar_id = c.id and h.kind = 'lead' and h.at > now() - interval '1 day') >= 50) then
    return 'calendar';
  end if;
  insert into private.booking_hits (client_id, calendar_id, kind, ip_hash) values (c.client_id, c.id, p_kind, v_ip);
  return null;
end;
$$;
revoke execute on function private.booking_take(public.calendars, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 6. Confirm new bookers: the events wait

-- held: the booking's appointment.booked waits for its confirmation (rows made before this task: their events went).
alter table private.booking_confirms add column held boolean not null default false;

-- As in 20261024031503_calendar_page.sql. New: an appointment booked while trifecta.booking_hold is on (booking_page_book, for a new booker
-- of a calendar that confirms new bookers) emits no appointment.booked, and no appointment.changed while it waits; once it is confirmed
-- (the link, or the team), its appointment.booked goes, then appointment.confirmed. Fix round 1 (m1): while it waits it emits no
-- appointment event at all (a cancel or a no-show of a booking nobody confirmed starts no workflow; the timeline lines stay), a team's
-- "confirmed" after a cancel releases it too (appointment.booked once), and an unused confirmation link follows a move (until the new
-- start, or 14 days after it was made, as when it was made). Every other event and line is unchanged.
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
  v_held := exists (select 1 from private.booking_confirms b where b.appointment_id = new.id and b.held);
  if v_held and new.status = 'confirmed' and old.status <> 'confirmed' then
    update private.booking_confirms b set held = false where b.appointment_id = new.id;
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
  return null;
end;
$$;
revoke execute on function private.engine_appointment_events() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 4. change links

create table private.booking_changes (
  appointment_id bigint primary key references public.appointments (id) on delete cascade,
  client_id bigint not null references public.clients (id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  created_at timestamptz not null default now()
);
create index booking_changes_client_id_idx on private.booking_changes (client_id);
revoke all on private.booking_changes from public, anon, authenticated, service_role;

-- The server's token for one appointment of p_client_id, by its sha256 (the token is the server's HMAC of the ids, so the booking page and
-- a message give the same link). Kept when the appointment is the client's; a new secret's token replaces the old one.
create function public.booking_change_issue(p_client_id bigint, p_appointment_id bigint, p_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_hash is null or octet_length(p_hash) <> 32 then
    raise exception 'a token hash' using errcode = '22023';
  end if;
  if not exists (select 1 from public.appointments a where a.client_id = p_client_id and a.id = p_appointment_id) then
    raise exception 'appointment not found' using errcode = 'BK006';
  end if;
  insert into private.booking_changes (appointment_id, client_id, token_hash) values (p_appointment_id, p_client_id, p_hash)
  on conflict (appointment_id) do update set token_hash = excluded.token_hash
  where private.booking_changes.token_hash <> excluded.token_hash;
end;
$$;
revoke execute on function public.booking_change_issue(bigint, bigint, bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_change_issue(bigint, bigint, bytea) to service_role;

-- The link's appointment, locked; null for a token nobody holds or a client in Deleted.
create function private.booking_change_of(p_hash bytea) returns public.appointments
language sql security definer set search_path = ''
as $$
  select a.* from private.booking_changes b
  join public.appointments a on a.id = b.appointment_id
  join public.clients c on c.id = a.client_id
  where b.token_hash = p_hash and c.deleted_at is null
  for update of a;
$$;
revoke execute on function private.booking_change_of(bytea) from public, anon, authenticated, service_role;

-- What a change link may do now, for p_what ('cancel' | 'reschedule'): 'open', 'closed' (not online for this booking: no calendar, the
-- calendar does not allow it, or less than change_hours before the visit; a reschedule also needs a calendar the page books with the
-- appointment's person), or 'expired' (not booked or confirmed, or its time has come).
create function private.booking_change_state(a public.appointments, k public.calendars, p_what text) returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when a.id is null or a.status not in ('booked', 'confirmed') or a.starts_at <= now() then 'expired'
    when k.id is null or now() > a.starts_at - make_interval(hours => k.change_hours) then 'closed'
    when p_what = 'cancel' and k.allow_cancel then 'open'
    when p_what = 'reschedule' and k.allow_reschedule and a.assigned_user_id is not null and private.booking_page_open(k) then 'open'
    else 'closed' end;
$$;
revoke execute on function private.booking_change_state(public.appointments, public.calendars, text) from public, anon, authenticated, service_role;

-- A change link's page: {cancel, reschedule (each 'open' | 'closed' | 'expired'), message (the calendar's own, or null), hours, business,
-- phone, title, starts_at, ends_at, timezone (the booker's), client, calendar (the link parts, for the page's times)}; null for a token
-- nobody holds. Opening it changes nothing.
create function public.booking_change_view(p_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'cancel', private.booking_change_state(a, k, 'cancel'), 'reschedule', private.booking_change_state(a, k, 'reschedule'),
    'message', k.change_message, 'hours', k.change_hours, 'business', c.name,
    'phone', (select l.phone from public.locations l where l.client_id = c.id order by l.id limit 1),
    'title', a.title, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'timezone', coalesce(a.timezone, c.timezone),
    'client', c.booking_slug, 'calendar', k.slug)
  from private.booking_changes b
  join public.appointments a on a.id = b.appointment_id
  join public.clients c on c.id = a.client_id
  left join public.calendars k on k.client_id = a.client_id and k.id = a.calendar_id
  where b.token_hash = p_hash and c.deleted_at is null;
$$;
revoke execute on function public.booking_change_view(bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_change_view(bytea) to service_role;

-- The free starts a reschedule may move to (the appointment's own person and length, its own time not counted as taken); none unless a
-- reschedule is open. At most 62 days, as calendar_slots_for.
create function public.booking_change_slots(p_hash bytea, p_from timestamptz, p_to timestamptz, p_tz text)
returns table (day date, starts_at timestamptz, member uuid, reason text)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  a public.appointments;
  k public.calendars;
begin
  select x.* into a from private.booking_changes b join public.appointments x on x.id = b.appointment_id
  join public.clients c on c.id = x.client_id where b.token_hash = p_hash and c.deleted_at is null;
  select * into k from public.calendars x where x.client_id = a.client_id and x.id = a.calendar_id;
  if private.booking_change_state(a, k, 'reschedule') <> 'open' then
    return;
  end if;
  return query select f.day, f.starts_at, f.member, f.reason
               from private.calendar_slots_for(k.id, p_from, p_to, p_tz, a.assigned_user_id, null, a.id, a.ends_at - a.starts_at) f;
end;
$$;
revoke execute on function public.booking_change_slots(bytea, timestamptz, timestamptz, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_change_slots(bytea, timestamptz, timestamptz, text) to service_role;

-- A change try, counted per IP before anything else is asked (a reschedule then reads the person's Google busy times, a request): null
-- when it may go on (and it is counted), else 'ip', 'closed' or 'expired' (nothing counted).
create function public.booking_change_take(p_hash bytea, p_what text, p_ip text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  a public.appointments := private.booking_change_of(p_hash);
  k public.calendars;
  v_state text;
begin
  if p_what not in ('cancel', 'reschedule') then
    raise exception 'cancel or reschedule' using errcode = '22023';
  end if;
  select * into k from public.calendars x where x.client_id = a.client_id and x.id = a.calendar_id;
  v_state := private.booking_change_state(a, k, p_what);
  if v_state <> 'open' then
    return v_state;
  end if;
  return private.booking_take(k, 'change', p_ip);
end;
$$;
revoke execute on function public.booking_change_take(bytea, text, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_change_take(bytea, text, text) to service_role;

-- The customer cancels (POST): null when cancelled, else 'closed' or 'expired' (nothing changes). appointment_cancel, with the reason
-- "Cancelled by the customer": appointment.cancelled (late when inside 48 hours), the timeline line and the person's alert.
create function public.booking_change_cancel(p_hash bytea) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  a public.appointments := private.booking_change_of(p_hash);
  k public.calendars;
  v_state text;
begin
  select * into k from public.calendars x where x.client_id = a.client_id and x.id = a.calendar_id;
  v_state := private.booking_change_state(a, k, 'cancel');
  if v_state <> 'open' then
    return v_state;
  end if;
  perform public.appointment_cancel(a.id, 'Cancelled by the customer');
  return null;
end;
$$;
revoke execute on function public.booking_change_cancel(bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_change_cancel(bytea) to service_role;

-- The customer moves the booking to p_starts_at (POST): null when moved, else 'closed' or 'expired'. appointment_move re-checks the time
-- under the person's lock (BK001 when it is taken, BK007 when the person left the calendar) and keeps the length and the booker's zone;
-- appointment.changed moves the reminders' waits, and the person is told.
create function public.booking_change_move(p_hash bytea, p_starts_at timestamptz) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  a public.appointments := private.booking_change_of(p_hash);
  k public.calendars;
  v_state text;
begin
  select * into k from public.calendars x where x.client_id = a.client_id and x.id = a.calendar_id;
  v_state := private.booking_change_state(a, k, 'reschedule');
  if v_state <> 'open' then
    return v_state;
  end if;
  perform public.appointment_move(a.id, p_starts_at);
  return null;
end;
$$;
revoke execute on function public.booking_change_move(bytea, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.booking_change_move(bytea, timestamptz) to service_role;

-- ---------------------------------------------------------------- 5. one-time links

create table private.booking_once (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  client_id bigint not null references public.clients (id) on delete cascade,
  calendar_id bigint not null references public.calendars (id) on delete cascade,
  contact_id bigint references public.contacts (id) on delete set null, -- who it was sent to, when sent from a record
  created_by uuid references auth.users (id) on delete set null,
  expires_at timestamptz not null,
  used_at timestamptz,
  appointment_id bigint references public.appointments (id) on delete set null,
  created_at timestamptz not null default now()
);
create index booking_once_client_id_idx on private.booking_once (client_id);
create index booking_once_calendar_id_idx on private.booking_once (calendar_id);
create index booking_once_contact_id_idx on private.booking_once (contact_id);
create index booking_once_created_by_idx on private.booking_once (created_by);
create index booking_once_appointment_id_idx on private.booking_once (appointment_id);
revoke all on private.booking_once from public, anon, authenticated, service_role;

-- A member's one-time link for a calendar the page books: owners and admins, or someone on the calendar (CR007 otherwise). The server
-- makes the token and passes its sha256; p_contact is the record it is sent from (or null). Returns when it expires: 7 days [A].
create function public.booking_once_make(p_client_id bigint, p_calendar bigint, p_hash bytea, p_contact bigint) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calendars;
  v_until timestamptz := now() + interval '7 days';
begin
  perform private.require_client_access(p_client_id);
  select * into c from public.calendars k where k.client_id = p_client_id and k.id = p_calendar;
  if not private.booking_page_open(c) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  if not private.is_client_admin(p_client_id)
     and not exists (select 1 from public.calendar_members cm where cm.client_id = c.client_id and cm.calendar_id = c.id and cm.user_id = (select auth.uid())) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
  if p_contact is not null and not exists (select 1 from public.contacts k where k.client_id = p_client_id and k.id = p_contact) then
    raise exception 'contact not found' using errcode = 'BK005';
  end if;
  if p_hash is null or octet_length(p_hash) <> 32 then
    raise exception 'a token hash' using errcode = '22023';
  end if;
  insert into private.booking_once (token_hash, client_id, calendar_id, contact_id, created_by, expires_at)
  values (p_hash, p_client_id, c.id, p_contact, (select auth.uid()), v_until);
  return v_until;
end;
$$;
revoke execute on function public.booking_once_make(bigint, bigint, bytea, bigint) from public, anon, authenticated, service_role;
grant execute on function public.booking_once_make(bigint, bigint, bytea, bigint) to authenticated;

-- A one-time link's page: {state: open | expired, business, phone, client, calendar (the link parts the page books with)}; null for a
-- token nobody holds. Expired: used, past its 7 days, its calendar no longer booked by the page, or a client in Deleted (null).
create function public.booking_once_view(p_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'state', case when o.used_at is null and o.expires_at > now() and private.booking_page_open(k) then 'open' else 'expired' end,
    'business', c.name, 'phone', (select l.phone from public.locations l where l.client_id = c.id order by l.id limit 1),
    'client', c.booking_slug, 'calendar', k.slug)
  from private.booking_once o
  join public.calendars k on k.id = o.calendar_id
  join public.clients c on c.id = o.client_id
  where o.token_hash = p_hash and c.deleted_at is null;
$$;
revoke execute on function public.booking_once_view(bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_once_view(bytea) to service_role;

-- As in 20261024223817_booking_page.sql, with p_once_hash (a one-time link's sha256, or null: the calendar's own link): the link must be of
-- this calendar, unused and in date (BK025 otherwise); it is spent with the booking. And Confirm new bookers' hold (section 6): for a new
-- booker, the appointment's events wait for its confirmation. Fix round 1 (m6): a contact the booking makes takes the booker's zone. A new
-- signature, so the old one is dropped first (no overload).
drop function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea);
create function public.booking_page_book(p_calendar bigint, p_starts_at timestamptz, p_booker jsonb, p_timezone text, p_evidence jsonb,
                                         p_confirm_hash bytea, p_once_hash bytea default null) returns jsonb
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

  -- a contact a partial lead made minutes ago (still marked) gets what it lacked, and its contact.created now (it waited for this)
  select k.id into v_contact from public.contacts k
  where k.client_id = c.client_id and (k.phone = v_phone or k.email_key = lower(v_email))
  order by k.id limit 1;
  -- fix round 1 (m6): appointment_book makes the contact; fix round 2 (n1): a contact the page's own lead capture made (still marked) is
  -- the booking's too, and takes the zone as it takes the name and email it lacked
  v_new := v_contact is null or private.booking_lead_made(c.client_id, v_contact);
  -- Confirm new bookers: a booker with no other appointment and no message (the contact appointment_book will match, the same rule, or
  -- none) gets a link, and the appointment's events wait for it (Task R5b-3)
  v_hold := c.confirm_new_bookers and p_confirm_hash is not null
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
  if v_hold then
    perform set_config('trifecta.booking_hold', 'on', true);
  end if;
  v_id := public.appointment_book(c.id, p_starts_at, null, jsonb_build_object('name', v_name, 'phone', v_phone, 'email', v_email), null, null,
                                  'booking_page', v_notes, null, p_timezone);
  perform set_config('trifecta.booking_hold', '', true);
  select a.contact_id into v_contact from public.appointments a where a.id = v_id;
  -- fix round 1 (m6): a contact this booking (or its lead) made takes the booker's zone, so the send gate's quiet hours are theirs; a contact it matched
  -- keeps its own (EN368: never overwritten), and a zone the contacts check refuses (an offset such as '+05') is left out
  if v_new and p_timezone in (select z.name from pg_catalog.pg_timezone_names z where z.name <> 'Factory') then
    update public.contacts k set timezone = p_timezone where k.id = v_contact and k.timezone is null;
  end if;
  if c.location_kind = 'customer_address' then
    update public.appointments a set location_text = v_address where a.id = v_id;
  end if;
  if p_once_hash is not null then
    update private.booking_once o set used_at = now(), appointment_id = v_id where o.token_hash = p_once_hash;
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
  return jsonb_build_object('appointment_id', v_id, 'contact_id', v_contact, 'confirm', v_confirm);
end;
$$;
revoke execute on function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea, bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea, bytea) to service_role;

-- ---------------------------------------------------------------- 8. change links never kept

-- As in 20261024223817_booking_page.sql (its newest body), with the reschedule and cancel links (/b/reschedule/<token>, /b/cancel/<token>)
-- after the others, scheme and bare forms, as the TypeScript twin (src/lib/automation/redact.ts). Same signature, so no overload; the
-- revoke is restated.
create or replace function private.redact_text(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.mask_sensitive(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(p_text,
      'https?://\S{0,255}/d/[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      'https?://\S{0,255}/p/[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      'https?://\S{0,255}/s/[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      'https?://\S{0,255}/i/[A-Za-z0-9_-]{43}', '[invoice link]', 'gi'),
      'https?://\S{0,255}/e/[A-Za-z0-9_-]{43}', '[estimate link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)d(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)p(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)s(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)i(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[invoice link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)e(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[estimate link]', 'gi'),
      'https?://\S{0,255}/u/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      'https?://\S{0,255}/r/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)u(?:/|%(?:25)*2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)r(?:/|%(?:25)*2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'),
      'https?://\S{0,255}/pay/[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9_-]{43}', '[payment link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)pay(?:/|%(?:25)*2f)[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9_-]{43}', '[payment link]', 'gi'),
      'https?://\S{0,255}/b/confirm/[A-Za-z0-9_-]{43}', '[confirmation link]', 'gi'),
      'https?://\S{0,255}/b/t/[A-Za-z0-9_-]{43}', '[booking link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)b(?:/|%(?:25)*2f)confirm(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[confirmation link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)b(?:/|%(?:25)*2f)t(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[booking link]', 'gi'),
      'https?://\S{0,255}/b/reschedule/[A-Za-z0-9_-]{43}', '[reschedule link]', 'gi'),
      'https?://\S{0,255}/b/cancel/[A-Za-z0-9_-]{43}', '[cancel link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)b(?:/|%(?:25)*2f)reschedule(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[reschedule link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)b(?:/|%(?:25)*2f)cancel(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[cancel link]', 'gi'));
$$;
revoke execute on function private.redact_text(text) from public, anon, authenticated, service_role;
