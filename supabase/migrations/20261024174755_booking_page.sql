-- Task R5b-2 (spec R5b; Rulings EN368 amendments 2 and 4, EN389, EN391): the public booking page /b/<client>/<calendar>.
--  1. clients.booking_slug: the client's part of the link, made from its name when the client is made (a taken one gets "-<id>"); "t"
--     and "confirm" are kept for /b/t/ (R5b-3) and /b/confirm/. Existing clients get theirs here.
--  2. calendars: search_listed ("Let search engines list this page", off [A]), confirm_new_bookers (off [A]), started_leads ("Started a
--     booking" leads, on [A]) and questions (up to 5 of the client's contact fields the page asks). calendar_save re-created from its
--     newest body (20261022200537_calendars.sql) with them; the calendars audit trigger lists them.
--  3. The anti-spam counters (EN368 #2), in the database so every server shares them: private.booking_hits, one row per booking try (before
--     the Google read: booking_page_take) and per partial lead, by a sha256 of the IP. 10 booking tries and 20 partial leads an hour per IP
--     [A]; 50 bookings and 50 partial leads a day per calendar [A]. The day is the last 24 hours.
--  4. The page (service role): booking_page_view, only for a personal calendar that is on, has its person, and whose client is not in
--     Deleted. Round robin, class and service menu calendars wait for R5c. Anything else is null, the same answer (no oracle).
--  5. The partial lead (D14 Better): booking_page_lead saves a contact marked "Started a booking" (no consent, no messages: its
--     contact.created waits until it books), a timeline line and a task, once a day per contact and calendar. A match is never changed
--     (EN368 #4); a contact the lead made gets only what it lacked.
--  6. Booking (service role): booking_page_book books through appointment_book (which re-checks the slot under its locks), writes a new
--     consents row for each ticked box with its evidence (wording sha256, IP, user agent, time), the visitor's address, and, when the
--     calendar's "Confirm new bookers" is on and the booker has no other appointment or message, a confirmation token's hash
--     (booking_confirm_view, booking_confirm_use: POST only). The answer never says whether the booker was known.
--  7. Health: "Booking spike" when a calendar's page took more than 5 times its 7-day daily average [A] of bookings and partial leads in the
--     last day, and at least 10 [A] (private.health_check re-created from its newest body, 20261024120147_google_busy.sql). The counters
--     older than 8 days go there too.
--  8. Fix round 1 (task-r5b-2-review.md, Ruling EN399; edited in place, unpushed): R1 private.redact_text masks /b/confirm/<token> and
--     /b/t/<token> (re-created from 20261017014903_redact_text_cap.sql); I1 a card or SSN shape in any typed field is CR020 for every booker
--     before any matching (and a partial lead with one saves nothing); m3 booking_confirm_sent records whether the link went; m4 a ticked
--     box never overrides an opt-out (the referral rule): the row keeps the evidence but stays revoked; m6 the link part is made by the server
--     only, under a lock per name, so no conflict reaches a member; m7 a lead's mark and task clear on booking (every lead the booker
--     matches) or after 30 days [A].
--  9. Fix round 2 (task-r5b-2-re-review-1.md, Ruling EN401; edited in place, unpushed): RI1 the m7 clean-ups are silent (engine.bulk);
--     n1 a ticked box is judged against its own purpose's newest row; n2 the link part's fallback is checked too, under one lock; n4 a link
--     that may have gone (SEND_UNKNOWN) reads "may not have been sent".
-- Codes: BK002 not bookable here; BK024 the page takes no more bookings today; BK005 the booker's details; CR020 a sensitive number in a
-- typed field; 22023 anything else malformed.

-- ---------------------------------------------------------------- 1. the client's part of the link

create function private.booking_slug_of(p_name text) returns text
language sql immutable set search_path = ''
as $$
  select coalesce(nullif(trim(both '-' from left(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g'), 50)), ''), 'business');
$$;
revoke execute on function private.booking_slug_of(text) from public, anon, authenticated, service_role;

alter table public.clients add column booking_slug text not null default '';

-- the existing clients, oldest first keeping the plain name; the audit log is left out (no one changed a setting)
alter table public.clients disable trigger audit_settings;
update public.clients c
set booking_slug = case when s.n = 1 and s.base not in ('t', 'confirm') then s.base else left(s.base, 40) || '-' || c.id end
from (select x.id, private.booking_slug_of(x.name) as base, row_number() over (partition by private.booking_slug_of(x.name) order by x.id) as n
      from public.clients x) s
where s.id = c.id;
alter table public.clients enable trigger audit_settings;

alter table public.clients
  add constraint clients_booking_slug_check check (booking_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(booking_slug) <= 60
                                                   and booking_slug not in ('t', 'confirm')),
  add constraint clients_booking_slug_key unique (booking_slug);

-- A client's part of the link, made by the server only (fix round 1, m6). Security definer: whoever makes the client (a member, through
-- row-level security) must see every client's slug to pick a free one; it reads slugs only. Made from the name, else "<name>-<id>", else
-- "<name>-<id>-<n>" (fix round 2, n2: the fallback is checked too), under one lock for every new link part, so two clients made at once
-- wait for each other and no conflict reaches anyone. A member's own value (on insert or update) is never used; the service role's (tests,
-- a later rename tool) is.
-- ponytail: one lock for all client inserts (a few ms each, and clients are made rarely); a lock per name if that ever matters.
create function private.client_booking_slug() returns trigger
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
    while v in ('t', 'confirm') or exists (select 1 from public.clients c where c.booking_slug = v) loop
      v_n := v_n + 1;
      v := left(v_base, 30) || '-' || new.id || case when v_n > 1 then '-' || v_n else '' end;
    end loop;
    new.booking_slug := v;
  end if;
  return new;
end;
$$;
revoke execute on function private.client_booking_slug() from public, anon, authenticated, service_role;
create trigger client_booking_slug before insert or update of booking_slug on public.clients
  for each row execute function private.client_booking_slug();

-- ---------------------------------------------------------------- 2. the calendar's booking page settings

alter table public.calendars
  add column search_listed boolean not null default false,
  add column confirm_new_bookers boolean not null default false,
  add column started_leads boolean not null default true,
  add column questions text[] not null default '{}' check (cardinality(questions) <= 5 and array_position(questions, null) is null);

-- As in 20261022200537_calendars.sql, with the four settings above. questions: keys of the client's own contact fields (22023 otherwise).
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
                                  location_text, active, color, search_listed, confirm_new_bookers, started_leads, questions)
    values (p_client_id, r.name, r.slug, r.type, r.owner_user_id, r.description, r.service_id, coalesce(r.duration_min, 30),
            coalesce(r.slot_interval_min, 30), coalesce(r.buffer_before_min, 0), coalesce(r.buffer_after_min, 0),
            coalesce(r.min_notice_min, 120), coalesce(r.max_days_ahead, 60), r.daily_cap, coalesce(r.location_kind, 'in_person'),
            r.location_text, coalesce(r.active, true), coalesce(r.color, 'blue'), coalesce(r.search_listed, false),
            coalesce(r.confirm_new_bookers, false), coalesce(r.started_leads, true), coalesce(r.questions, '{}'))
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
        questions = coalesce(r.questions, '{}')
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
  search_listed, confirm_new_bookers, started_leads, questions
  on public.calendars for each row execute function private.audit_settings();

-- ---------------------------------------------------------------- 3. the counters

create table private.booking_hits (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  calendar_id bigint not null references public.calendars (id) on delete cascade,
  kind text not null check (kind in ('book', 'lead')),
  ip_hash bytea not null check (octet_length(ip_hash) = 32),
  at timestamptz not null default now()
);
create index booking_hits_ip_idx on private.booking_hits (ip_hash, kind, at);
create index booking_hits_calendar_idx on private.booking_hits (calendar_id, kind, at);
create index booking_hits_client_id_idx on private.booking_hits (client_id);
revoke all on private.booking_hits from public, anon, authenticated, service_role;

-- the page's bookings: the calendar's cap and the Booking spike count read them
create index appointments_page_idx on public.appointments (calendar_id, created_at) where booked_via = 'booking_page';

-- A calendar the page books: a personal one that is on, with its person, a service that is on (if it has one), of a client not in Deleted.
create function private.booking_page_open(c public.calendars) returns boolean
language sql stable set search_path = ''
as $$
  select c.id is not null and c.active and c.type = 'personal'
     and exists (select 1 from public.clients x where x.id = c.client_id and x.deleted_at is null)
     and exists (select 1 from public.calendar_members m where m.client_id = c.client_id and m.calendar_id = c.id)
     and (c.service_id is null or exists (select 1 from public.services s where s.client_id = c.client_id and s.id = c.service_id and s.active));
$$;
revoke execute on function private.booking_page_open(public.calendars) from public, anon, authenticated, service_role;

-- 50 bookings [A] from the page in the last 24 hours, cancelled ones too
create function private.booking_page_full(c public.calendars) returns boolean
language sql stable set search_path = ''
as $$
  select count(*) >= 50 from public.appointments a where a.calendar_id = c.id and a.booked_via = 'booking_page' and a.created_at > now() - interval '1 day';
$$;
revoke execute on function private.booking_page_full(public.calendars) from public, anon, authenticated, service_role;

-- Counts one try of p_kind from this IP, or says why not: 'ip' (10 booking tries or 20 partial leads [A] in the last hour) or 'calendar'
-- (the calendar's 50 bookings or 50 partial leads [A] in the last 24 hours). Nothing is counted when refused.
-- ponytail: counted without a lock, so tries at the same instant can pass a limit by a few; a lock per IP if that ever matters.
create function private.booking_take(c public.calendars, p_kind text, p_ip text) returns text
language plpgsql set search_path = ''
as $$
declare
  v_ip bytea := sha256(convert_to(coalesce(left(nullif(btrim(p_ip), ''), 100), 'unknown'), 'UTF8'));
begin
  if (select count(*) from private.booking_hits h where h.ip_hash = v_ip and h.kind = p_kind and h.at > now() - interval '1 hour')
     >= (case p_kind when 'book' then 10 else 20 end) then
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

-- The page's booking try, before anything else is asked (the Google read costs a request): null when it may go on, else 'ip' or 'calendar'.
create function public.booking_page_take(p_calendar bigint, p_ip text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calendars;
begin
  select * into c from public.calendars k where k.id = p_calendar;
  if not private.booking_page_open(c) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  return private.booking_take(c, 'book', p_ip);
end;
$$;
revoke execute on function public.booking_page_take(bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_page_take(bigint, text) to service_role;

-- ---------------------------------------------------------------- 4. the page

-- What the page shows of a calendar it books, by the link's two parts; null for anything else (an unknown client or calendar, one that is
-- off, a type not bookable yet, a client in Deleted: the same answer).
create function public.booking_page_view(p_client text, p_calendar text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'calendar_id', k.id, 'client_id', c.id, 'business', c.name, 'timezone', c.timezone, 'status_only', private.status_only_sms(c.id),
    'logo_url', (select p.logo_url from public.payment_settings p where p.client_id = c.id and p.logo_url ~ '^https://\S+$'),
    'phone', (select l.phone from public.locations l where l.client_id = c.id order by l.id limit 1),
    'name', k.name, 'description', coalesce(k.description, s.description), 'duration_min', coalesce(s.duration_min, k.duration_min),
    'price_cents', s.price_cents, 'location_kind', k.location_kind, 'location_text', k.location_text, 'max_days_ahead', k.max_days_ahead,
    'search_listed', k.search_listed, 'started_leads', k.started_leads, 'confirm_new_bookers', k.confirm_new_bookers,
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

-- ---------------------------------------------------------------- 5. the partial lead

-- One lead a day per contact and calendar; made_contact: the lead made the contact (its contact.created waits for the booking).
create table private.booking_leads (
  calendar_id bigint not null references public.calendars (id) on delete cascade,
  contact_id bigint not null references public.contacts (id) on delete cascade,
  client_id bigint not null references public.clients (id) on delete cascade,
  made_contact boolean not null,
  task_id bigint references public.tasks (id) on delete set null,
  at timestamptz not null default now(),
  primary key (calendar_id, contact_id)
);
create index booking_leads_contact_id_idx on private.booking_leads (contact_id);
create index booking_leads_client_id_idx on private.booking_leads (client_id);
create index booking_leads_task_id_idx on private.booking_leads (task_id);
revoke all on private.booking_leads from public, anon, authenticated, service_role;

-- A contact a partial lead made that has not booked yet (it still carries the mark).
create function private.booking_lead_made(p_client_id bigint, p_contact_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from private.booking_leads l join public.contacts k on k.id = l.contact_id
                 where l.client_id = p_client_id and l.contact_id = p_contact_id and l.made_contact and 'Started a booking' = any (k.tags));
$$;
revoke execute on function private.booking_lead_made(bigint, bigint) from public, anon, authenticated, service_role;

-- A partial lead's contact.created waits (no messages before a booking): the insert is marked for this trigger, as the partner's own contact
-- is (20261015185740_partner_carries_fixes.sql).
drop trigger engine_contact_created on public.contacts;
create trigger engine_contact_created after insert on public.contacts
  for each row when (new.imported_at is null and coalesce(current_setting('trifecta.partner_contact', true), '') <> 'on'
                     and coalesce(current_setting('trifecta.booking_lead', true), '') <> 'on')
  execute function private.engine_contact_events();

-- The page's partial lead (once a valid phone or email is typed and the field is left): {name?, phone?, email?}. Says nothing back, whatever
-- happened (made, matched, already today, over a limit, the switch off).
create function public.booking_page_lead(p_calendar bigint, p_lead jsonb, p_ip text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calendars;
  v_name text;
  v_phone text;
  v_email text;
  v_first text;
  v_contact bigint;
  v_made boolean := false;
  v_task bigint;
begin
  select * into c from public.calendars k where k.id = p_calendar;
  if not private.booking_page_open(c) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  if jsonb_typeof(p_lead) is distinct from 'object' then
    raise exception 'a lead is an object' using errcode = '22023';
  end if;
  v_name := nullif(regexp_replace(btrim(p_lead ->> 'name'), '\s+', ' ', 'g'), '');
  v_phone := nullif(btrim(p_lead ->> 'phone'), '');
  v_email := nullif(btrim(p_lead ->> 'email'), '');
  if char_length(v_name) > 200 or (v_phone is null and v_email is null)
     or coalesce(v_phone ~ '^\+[1-9][0-9]{1,14}$', true) is false
     or coalesce(char_length(v_email) <= 254 and v_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$', true) is false then
    raise exception 'a phone or an email' using errcode = 'BK005';
  end if;
  -- fix round 1 (I1): a card or SSN shape typed in is never kept, and says nothing back
  if exists (select 1 from unnest(array[v_name, v_email]) t (x) where x is not null and private.mask_sensitive(x) <> x) then
    return;
  end if;
  if not c.started_leads then
    return;
  end if;
  if private.booking_take(c, 'lead', p_ip) is not null then
    return;
  end if;
  select k.id into v_contact from public.contacts k
  where k.client_id = c.client_id and ((v_phone is not null and k.phone = v_phone) or (v_email is not null and k.email_key = lower(v_email)))
  order by k.id limit 1;
  if v_contact is not null and exists (select 1 from private.booking_leads l where l.calendar_id = c.id and l.contact_id = v_contact
                                                                              and l.at > now() - interval '1 day') then
    -- already a lead today: the lead's own contact gets what it lacked; a contact it did not make stays as it is
    if private.booking_lead_made(c.client_id, v_contact) then
      v_first := split_part(v_name, ' ', 1);
      update public.contacts k
      set first_name = coalesce(k.first_name, nullif(v_first, '')), last_name = coalesce(k.last_name, nullif(btrim(substr(v_name, char_length(v_first) + 1)), '')),
          phone = coalesce(k.phone, v_phone), email = coalesce(k.email, v_email)
      where k.id = v_contact and (k.first_name is null or k.phone is null or k.email is null);
    end if;
    return;
  end if;
  if v_contact is null then
    v_first := split_part(v_name, ' ', 1);
    perform set_config('trifecta.booking_lead', 'on', true);
    insert into public.contacts (client_id, first_name, last_name, phone, email, source, tags)
    values (c.client_id, nullif(v_first, ''), nullif(btrim(substr(v_name, char_length(v_first) + 1)), ''), v_phone, v_email, 'booking',
            array['Started a booking'])
    returning id into v_contact;
    perform set_config('trifecta.booking_lead', '', true);
    v_made := true;
  end if;
  insert into public.activities (client_id, contact_id, type, body)
  values (c.client_id, v_contact, 'system', jsonb_build_object('text', format('Started a booking on %s and has not chosen a time yet.', c.name)));
  insert into public.tasks (client_id, contact_id, title, due_at, assignee_user_id)
  values (c.client_id, v_contact, left(format('Started a booking on %s: follow up if they do not book', c.name), 200), now() + interval '1 hour',
          c.owner_user_id)
  returning id into v_task;
  insert into private.booking_leads (calendar_id, contact_id, client_id, made_contact, task_id)
  values (c.id, v_contact, c.client_id, v_made, v_task)
  on conflict (calendar_id, contact_id) do update set at = now(), task_id = excluded.task_id,
    made_contact = private.booking_leads.made_contact or excluded.made_contact;
end;
$$;
revoke execute on function public.booking_page_lead(bigint, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_page_lead(bigint, jsonb, text) to service_role;

-- ---------------------------------------------------------------- 6. booking

-- "Confirm new bookers": the confirmation link's token hash (house pattern: 43 characters, sha256 kept), until the visit or 14 days [A].
create table private.booking_confirms (
  appointment_id bigint primary key references public.appointments (id) on delete cascade,
  client_id bigint not null references public.clients (id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  expires_at timestamptz not null,
  used_at timestamptz,
  sent_via text check (sent_via in ('sms', 'email')), -- fix round 1 (m3): how the link went, or null
  send_code text check (char_length(send_code) <= 64), -- why it did not
  created_at timestamptz not null default now()
);
create index booking_confirms_client_id_idx on private.booking_confirms (client_id);
revoke all on private.booking_confirms from public, anon, authenticated, service_role;

-- The page's booking. p_booker: {name, phone, email, address (a customer_address calendar), notes, reminders, offers (booleans),
-- reminders_sha256, offers_sha256 (the exact words ticked)}; p_evidence: {ip, user_agent}; p_confirm_hash: a new token's hash, kept only
-- when a confirmation is asked for. Answers {appointment_id, contact_id, confirm: 'sms' | 'email' | null}; the page shows none of it.
create function public.booking_page_book(p_calendar bigint, p_starts_at timestamptz, p_booker jsonb, p_timezone text, p_evidence jsonb,
                                         p_confirm_hash bytea) returns jsonb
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
     or (p_confirm_hash is not null and octet_length(p_confirm_hash) <> 32) then
    raise exception 'consent wording and the token' using errcode = '22023';
  end if;
  if private.booking_page_full(c) then
    raise exception 'the page takes no more bookings today' using errcode = 'BK024';
  end if;

  -- a contact a partial lead made minutes ago (still marked) gets what it lacked, and its contact.created now (it waited for this)
  select k.id into v_contact from public.contacts k
  where k.client_id = c.client_id and (k.phone = v_phone or k.email_key = lower(v_email))
  order by k.id limit 1;
  if v_contact is not null and private.booking_lead_made(c.client_id, v_contact) then
    v_first := split_part(v_name, ' ', 1);
    update public.contacts k
    set first_name = coalesce(k.first_name, v_first), last_name = coalesce(k.last_name, nullif(btrim(substr(v_name, char_length(v_first) + 1)), '')),
        phone = coalesce(k.phone, v_phone), email = coalesce(k.email, v_email), tags = array_remove(k.tags, 'Started a booking')
    where k.id = v_contact;
    perform private.engine_emit(c.client_id, 'contact.created', 'contact', v_contact, v_contact, '{"match": {}}');
  end if;

  -- the slot again, under the person's lock, and the match by phone or email (never changing the contact): appointment_book
  v_id := public.appointment_book(c.id, p_starts_at, null, jsonb_build_object('name', v_name, 'phone', v_phone, 'email', v_email), null, null,
                                  'booking_page', v_notes, null, p_timezone);
  select a.contact_id into v_contact from public.appointments a where a.id = v_id;
  if c.location_kind = 'customer_address' then
    update public.appointments a set location_text = v_address where a.id = v_id;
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

  -- Confirm new bookers: a booker with no other appointment and no message gets a link (by text only with the reminders box ticked)
  if c.confirm_new_bookers and p_confirm_hash is not null
     and not exists (select 1 from public.appointments a where a.client_id = c.client_id and a.contact_id = v_contact and a.id <> v_id)
     and not exists (select 1 from public.messages m where m.client_id = c.client_id and m.contact_id = v_contact) then
    insert into private.booking_confirms (appointment_id, client_id, token_hash, expires_at)
    values (v_id, c.client_id, p_confirm_hash, least(p_starts_at, now() + interval '14 days'));
    v_confirm := case when v_reminders then 'sms' else 'email' end;
  end if;
  return jsonb_build_object('appointment_id', v_id, 'contact_id', v_contact, 'confirm', v_confirm);
end;
$$;
revoke execute on function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea) to service_role;

-- The confirmation link's page: {state: open | done | expired, business, phone, title, starts_at, ends_at, timezone}; null for a token
-- nobody holds. Expired: past its time, or the appointment cancelled or over.
create function public.booking_confirm_view(p_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'state', case when b.used_at is not null and a.status = 'confirmed' then 'done'
                  when b.used_at is null and b.expires_at > now() and a.status = 'booked' then 'open'
                  else 'expired' end,
    'business', c.name, 'phone', (select l.phone from public.locations l where l.client_id = c.id order by l.id limit 1),
    'title', a.title, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'timezone', coalesce(a.timezone, c.timezone))
  from private.booking_confirms b
  join public.appointments a on a.id = b.appointment_id
  join public.clients c on c.id = a.client_id
  where b.token_hash = p_hash and c.deleted_at is null;
$$;
revoke execute on function public.booking_confirm_view(bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_confirm_view(bytea) to service_role;

-- The confirmation link's button (POST): the appointment is confirmed (appointment.confirmed). True when it is confirmed, now or before.
create function public.booking_confirm_use(p_hash bytea) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  b private.booking_confirms;
begin
  select * into b from private.booking_confirms x where x.token_hash = p_hash for update;
  if not found then
    return false;
  end if;
  if b.used_at is not null then
    return exists (select 1 from public.appointments a where a.id = b.appointment_id and a.status = 'confirmed');
  end if;
  if b.expires_at <= now() then
    return false;
  end if;
  update public.appointments a set status = 'confirmed' where a.id = b.appointment_id and a.status = 'booked';
  if not found then
    return false;
  end if;
  update private.booking_confirms x set used_at = now() where x.appointment_id = b.appointment_id;
  return true;
end;
$$;
revoke execute on function public.booking_confirm_use(bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_confirm_use(bytea) to service_role;

-- Fix round 1 (m3): whether the confirmation link went (p_channel) or not (p_code, a code). Not sent: the contact's timeline says so, so the
-- team can confirm the booking with the customer. Once per link.
create function public.booking_confirm_sent(p_client_id bigint, p_appointment_id bigint, p_channel text, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  a public.appointments;
begin
  if (p_channel is null) = (p_code is null) or coalesce(p_channel, 'sms') not in ('sms', 'email') then
    raise exception 'a channel or a code' using errcode = '22023';
  end if;
  update private.booking_confirms b set sent_via = p_channel, send_code = left(p_code, 64)
  where b.client_id = p_client_id and b.appointment_id = p_appointment_id and b.sent_via is null and b.send_code is null;
  if not found or p_code is null then
    return;
  end if;
  select * into a from public.appointments x where x.client_id = p_client_id and x.id = p_appointment_id;
  insert into public.activities (client_id, contact_id, type, body)
  values (p_client_id, a.contact_id, 'system',
          jsonb_build_object('text', format('The link to confirm the booking "%s" %s. Confirm it with the customer.', a.title,
                                            -- fix round 2 (n4): a send whose outcome was lost may have gone
                                            case when p_code = 'SEND_UNKNOWN' then 'may not have been sent' else 'could not be sent' end)));
end;
$$;
revoke execute on function public.booking_confirm_sent(bigint, bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_confirm_sent(bigint, bigint, text, text) to service_role;

-- ---------------------------------------------------------------- 7. Health: Booking spike

-- As in 20261024120147_google_busy.sql, with the Booking spike problem and the counters' trim (8 days, the spike's window).
create or replace function private.health_check() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_found record;
  v_id bigint;
  v_alerted timestamptz;
  v_keys text[] := '{}';
  v_to record;
  v_bulk text;
begin
  perform pg_advisory_xact_lock(hashtextextended('health_check', 0));
  -- C165: the first check that sees a job notes when; a job that is gone loses its row
  insert into private.cron_jobs_seen (jobid) select j.jobid from cron.job j on conflict (jobid) do nothing;
  delete from private.cron_jobs_seen s where not exists (select 1 from cron.job j where j.jobid = s.jobid);
  -- review N3: a client's streak outlives nothing: once the client is gone or its Twilio, Resend or Authorize.net connection was removed,
  -- the row goes (and with it any problem it held, resolved below)
  delete from private.webhook_health w
  where w.provider in ('twilio', 'resend', 'authorize_net') and w.account <> 'app'
    and not exists (select 1 from public.connections c where c.client_id::text = w.account and c.provider = w.provider);
  -- Task R5b-2: the booking page's counters live 8 days (the Booking spike's window)
  delete from private.booking_hits h where h.at < now() - interval '8 days';
  -- fix round 1 (m7): a partial lead that never booked loses its mark and its task after 30 days [A]; fix round 2 (RI1): silent
  -- (engine.bulk), so no tag_removed or task.completed starts a workflow for a person who never booked
  v_bulk := current_setting('engine.bulk', true);
  perform set_config('engine.bulk', 'on', true);
  update public.tasks t set done_at = now()
  from private.booking_leads l where l.at < now() - interval '30 days' and t.id = l.task_id and t.done_at is null;
  update public.contacts k set tags = array_remove(k.tags, 'Started a booking')
  from private.booking_leads l
  where l.at < now() - interval '30 days' and l.made_contact and k.id = l.contact_id and 'Started a booking' = any (k.tags)
    and not exists (select 1 from private.booking_leads n where n.contact_id = l.contact_id and n.at >= now() - interval '30 days');
  delete from private.booking_leads l where l.at < now() - interval '30 days';
  perform set_config('engine.bulk', coalesce(v_bulk, ''), true);
  for v_found in
    with jobs as (
      select j.jobname, j.schedule, private.cron_interval(j.schedule) as every,
             (select d.status from cron.job_run_details d where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
              order by d.start_time desc limit 1) as last_status,
             (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid) as last_start,
             (select s.first_seen from private.cron_jobs_seen s where s.jobid = j.jobid) as first_seen
      from cron.job j
      where j.active and j.jobname <> 'health-check'
    ),
    -- a job with no run in pg_cron's history (kept 7 days) is late only once the health check itself has been running that long, and
    -- (C165) the job itself was first seen that long ago, so a job scheduled minutes ago is not late before its first run
    watching as (
      select min(d.start_time) as since from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = 'health-check'
    ),
    -- Task R5b-2: each calendar's booking page, bookings and partial leads, in the last day and the 7 days before
    page as (
      select x.calendar_id, count(*) filter (where x.at > now() - interval '1 day') as today,
             count(*) filter (where x.at <= now() - interval '1 day') as week
      from (select a.calendar_id, a.created_at as at from public.appointments a
            where a.booked_via = 'booking_page' and a.calendar_id is not null and a.created_at > now() - interval '8 days'
            union all
            select h.calendar_id, h.at from private.booking_hits h where h.kind = 'lead' and h.at > now() - interval '8 days') x
      group by x.calendar_id
    )
    select 'cron_failed:' || jobs.jobname as key,
           format('The scheduled job %s failed the last time it ran.', jobs.jobname) as words,
           'Read its error in Supabase (SQL editor, the query in docs/go-live.md section 11, step (b)) and fix what it names. ' ||
           'This clears by itself after the job next succeeds.' as todo
    from jobs where jobs.last_status = 'failed'
    union all
    select 'cron_late:' || jobs.jobname,
           format('The scheduled job %s has not run for more than twice its schedule (%s).', jobs.jobname, jobs.schedule),
           'In Supabase, SQL editor, check the job is listed and active (docs/go-live.md section 11, step (b)). If every job is late, ' ||
           'pg_cron has stopped: restart the project (Settings, General, Restart project) and ask for help if it stays late.'
    from jobs, watching
    where jobs.every is not null and coalesce(jobs.last_start, watching.since) < now() - 2 * jobs.every
      and coalesce(jobs.last_start, jobs.first_seen) < now() - 2 * jobs.every
    union all
    select 'webhook_failing:' || w.provider || '.' || w.account,
           case
             when w.account = 'app' then format('%s webhooks failed inside the app %s times in a row.',
                                                case w.provider when 'authorize_net' then 'Authorize.net' else initcap(w.provider) end, w.failures_in_row)
             when w.provider = 'stripe' then format('Stripe webhooks for %s failed their signature check %s times in a row.',
                                                    case w.account when 'connect' then 'connected accounts' else 'Trifecta''s own account' end, w.failures_in_row)
             else format('%s webhooks for %s failed their signature check %s times in a row.',
                         case w.provider when 'authorize_net' then 'Authorize.net' else initcap(w.provider) end,
                         coalesce((select left(c.name, 80) from public.clients c where c.id::text = w.account), 'a client'), w.failures_in_row)
           end,
           case
             when w.account = 'app' then 'Read Errors below for this provider''s webhook address and fix what fails. This clears after one delivery goes through.'
             when w.provider = 'stripe' then
               'In Stripe, Developers, Webhooks, open this destination. If its recent deliveries failed, its signing secret does not match ' ||
               'STRIPE_WEBHOOK_SECRET (Trifecta''s account) or STRIPE_CONNECT_WEBHOOK_SECRET (connected accounts) in Vercel: copy it again ' ||
               '(docs/go-live.md section 11, step (d)) and redeploy. If Stripe shows them delivered, these posts did not come from Stripe: nothing to do.'
             when w.provider = 'twilio' then
               'The Auth Token the app holds for this client no longer matches its Twilio account (it was probably changed in Twilio). ' ||
               'Open the client, Settings, Connections, the Twilio card, and connect again with the current Auth Token. This clears after one delivery goes through.'
             when w.provider = 'authorize_net' then
               'In the client''s Authorize.net account, Account, Webhooks, look at the recent deliveries. If they failed, the Signature Key the app ' ||
               'holds no longer matches (a new one was probably made in Authorize.net): open the client, Settings, Connections, the Authorize.net card, ' ||
               'and connect again with the current keys. If Authorize.net shows them delivered, these posts did not come from Authorize.net: nothing to do. ' ||
               'This clears after one delivery goes through.'
             else
               'Open the client, Settings, Connections, the Resend card, and connect again: the app sets up the webhook and its secret itself. ' ||
               'This clears after one delivery goes through.'
           end
    from private.webhook_health w where w.failures_in_row >= 5
    union all
    select 'engine_behind',
           'The automation engine is behind: workflow steps due more than 10 minutes ago have not run.',
           'Check the engine-tick job and that POST /api/engine answers 200 in Vercel''s logs (docs/go-live.md section 9, step 10). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ.'
    where exists (select 1 from vault.secrets s where s.name = 'engine_url')
      and exists (
        select 1 from public.enrollments e join public.workflows w on w.id = e.workflow_id
        where e.status = 'active' and e.next_run_at < now() - interval '10 minutes'
          and (e.locked_until is null or e.locked_until < now()) and e.pause_pending is null and (w.enabled or e.test)
          and not exists (select 1 from public.clients c where c.id = e.client_id and c.deleted_at is not null)
          and not exists (select 1 from public.messaging_settings s where s.client_id = e.client_id and s.paused_reason is not null))
    union all
    -- Task C164 (C151): a file due for removal (no vault document has its path) that has waited more than 3 days [A]
    select 'vault_removals_behind',
           'Vault files waiting to leave Storage have waited more than 3 days.',
           'Check that the vault-dispose job succeeds and POST /api/vault/dispose answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'If it does and says "Removal failed", Storage refuses the removals: ask for help. This clears by itself once they are removed.'
    where exists (
      select 1 from private.vault_removals r
      where r.created_at < now() - interval '3 days'
        and not exists (select 1 from public.vault_documents d where d.storage_path = r.storage_path))
    union all
    -- Audit Task 7: audit checks queued and untouched for more than 10 minutes [A], once the audit worker's address is in Vault. A demo
    -- agency's checks and a client's in Deleted are never claimed, so they never count.
    select 'audit_behind',
           'The audit worker is behind: audit checks queued more than 10 minutes ago have not run.',
           'Check the audit-worker job and that POST /api/audit-worker answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ.'
    where exists (select 1 from vault.secrets s where s.name = 'audit_worker_url')
      and exists (
        select 1 from public.business_audit_checks k join public.clients c on c.id = k.client_id join public.agencies g on g.id = c.agency_id
        where k.status = 'queued' and k.updated_at < now() - interval '10 minutes' and c.deleted_at is null and not g.is_demo)
    union all
    -- Task R5b-1: a client's Google connection that blocked busy times stopped (a revoked or failing token) while the client takes
    -- bookings: its booking times now leave out nothing Google holds
    select 'google_busy:' || c.id,
           format('Google busy times for %s stopped: its Google connection needs to be connected again.', left(c.name, 80)),
           'Open the client, Settings, Connections, the Google card, and select Connect Google again (an owner or admin of the client, or ' ||
           'send them the invite link). Until then, booking times come from each person''s hours in the app only. This clears by itself ' ||
           'once Google is connected again.'
    from private.google_busy_broken() k join public.clients c on c.id = k.client_id
    union all
    -- Task R5b-2 (EN368 amendment 2): a calendar's booking page took more than 5 times its 7-day daily average [A] of bookings and partial
    -- leads in the last day, and at least 10 [A]; a client in Deleted never counts
    select 'booking_spike:' || k.id,
           format('Booking spike on %s for %s: %s bookings and started bookings from its booking page in the last day, more than 5 times its daily average.',
                  left(k.name, 60), left(c.name, 60), page.today),
           'Open the client''s Calendar and Contacts and check that the new bookings and "Started a booking" leads are real people. If they are not, ' ||
           'turn the calendar off in Settings, Calendars, or turn on "Confirm new bookers" in its booking rules. This clears by itself once the ' ||
           'last day''s count falls back.'
    from page join public.calendars k on k.id = page.calendar_id join public.clients c on c.id = k.client_id
    where c.deleted_at is null and page.today >= 10 and page.today > 5 * page.week / 7.0
  loop
    v_keys := v_keys || v_found.key;
    insert into public.health_problems as h (key, words, todo) values (v_found.key, left(v_found.words, 220), v_found.todo)
    on conflict (key) where resolved_at is null do update set seen_at = now(), words = excluded.words, todo = excluded.todo
    returning h.id, h.alerted_at into v_id, v_alerted;
    -- re-review 2 R2-2: a problem alerts once: when it opens, or, held back by the cooldown below, on a later check once the cooldown
    -- has passed while it is still open
    continue when v_alerted is not null;
    -- review N2: the same problem alerted less than 6 hours ago [A]: open again on Agency HQ, but no new alert (a flapping problem alerts at
    -- most every 6 hours, and a problem that alerted long ago alerts again however recently it cleared)
    continue when exists (select 1 from public.health_problems p where p.key = v_found.key and p.id <> v_id and p.alerted_at > now() - interval '6 hours');
    update public.health_problems h set alerted_at = now() where h.id = v_id;
    -- one alert per newly opened problem, for each owner of every agency that chose its alert client (Task 82's channel)
    for v_to in
      select a.alert_client_id, m.user_id from public.agencies a join public.agency_members m on m.agency_id = a.id and m.role = 'owner'
      where a.alert_client_id is not null
    loop
      perform public.notification_add(v_to.alert_client_id, v_to.user_id, 'Health problem: ' || left(v_found.words, 220) || ' Open Agency HQ for what to do.',
                                      null, 'health:' || v_id || ':' || v_to.user_id); -- per owner (review I1): the step key is per client
    end loop;
  end loop;
  update public.health_problems h set resolved_at = now() where h.resolved_at is null and h.key <> all (v_keys);
  return cardinality(v_keys);
end;
$$;
revoke execute on function private.health_check() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 9. fix round 1, R1: booking links never kept

-- As in 20261017014903_redact_text_cap.sql (its newest body), with the confirmation link (/b/confirm/<token>, this task) and the one-time
-- link (/b/t/<token>, reserved for R5b-3) after the others, scheme and bare forms, as the TypeScript twin (src/lib/automation/redact.ts).
-- Same signature, so no overload; the revoke is restated.
create or replace function private.redact_text(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.mask_sensitive(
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
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)b(?:/|%(?:25)*2f)t(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[booking link]', 'gi'));
$$;
revoke execute on function private.redact_text(text) from public, anon, authenticated, service_role;
