-- Task R5c-4 (spec R5, Ruling EN368 amendment 3; carries C201 and C204; Rulings EN409, EN423): staff alerts by email and text, and the
-- confirmation link by every way the booker allows.
--  * public.user_alert_settings: each person's own row (not per client, as user_call_settings): which appointment alerts reach them by
--    email and which by text, per kind (booked, cancelled, moved, confirmed, no_show; [A] email for booked and cancelled, no texts), and
--    whether they hear of their calendars' bookings that are someone else's (others, off [A]). verified_cell: the cell a texted code
--    proved; texts go only while My calls holds that same cell (private.staff_cell). Row-level security: their own row, after MFA; the
--    kinds and the opt-in through column grants, the verified cell only through staff_cell_verify.
--  * private.staff_cell_codes, public.staff_cell_code_make (service role) and public.staff_cell_verify (the person): a 6-digit code made by
--    the server, texted to the person's My calls cell from the client's own number; only its hash is kept (with the person's id), for 10
--    minutes [A], 5 tries [A], one code a minute and 5 a day [A]. The stored copy of the text never holds the code.
--  * private.staff_alert_jobs: an email or a text alert waiting for the engine tick (the kind, the time and the person's zone as they were).
--  * private.appointment_alerts (newest body 20261024031503_calendar_page.sql): also a booking the customer confirmed (their link or a
--    reply, nobody signed in) and a no-show; tells
--    the assigned person and the calendar's other people who opted in (never on a reassignment, never whoever made the change), in the app,
--    then queues an email and a text per each one's settings (a text only to a checked cell; nothing by email or text for a visit recorded
--    as already done).
--  * public.staff_alerts_claim (service role, across clients, a 120 s [A] lease each): the due jobs through the staff gate
--    (private.staff_alert_gate): still a member of the client, the kind still ticked (and the opt-in, for someone else's booking), a demo
--    agency sends nothing; an email needs the client's sender and an address that never bounced; a text the client's own Twilio texting,
--    approved, never a funding or credit-repair client (texts through GoHighLevel reach contacts only), a checked cell that never texted
--    STOP, and waits through the person's quiet hours (9 PM to 8 AM [A] in their zone; no kind is urgent [A]). A job begun whose outcome
--    was lost is never sent again (its message unknown); one claimed 5 times [A] with no outcome gives up. Fix rounds (EN494 M6, EN496 R1):
--    a text held through the night is dropped (SUPERSEDED) when a newer job of that booking replaced it, when the booking no longer says what
--    the text says (its status, its time, its person), when its visit has ended, or when the booking is someone else's on a calendar the
--    person has left. M1: the words name the service, else the calendar, never the title a person typed.
--  * public.staff_alert_begin and public.staff_message_done (service role): the message row before the send (purpose internal, no contact,
--    so it never reaches a conversation or a contact's timeline) and its outcome after.
--  * public.my_alerts (members): Settings, My appointment alerts: the person's kinds, the opt-in, their My calls cell, whether a code
--    checked it, whether that cell texted STOP to this business (EN494 M3), and why this business cannot text the team, if it cannot.
--  * public.staff_cell_of_client (service role; EN494 I1): whether a number is the checked cell of someone who works on the client, so an
--    inbound text from it records its opt-out or opt-in and nothing else (no contact, no event, no AI reply).
--  * Fix round (EN494 M5): staff_alert_begin keeps the stored copy it is given (an email's leaves out the customer); M8: a checked code
--    keeps its row (spent), so the day's count of codes holds.
--  * C204: private.booking_confirms.sent_via takes 'both'; public.booking_confirm_sent re-created from its only body
--    (20261024223817_booking_page.sql) to take it. Grants restated.

-- ---------------------------------------------------------------- each person's alert settings

create table public.user_alert_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  email_kinds text[] not null default '{booked,cancelled}',
  sms_kinds text[] not null default '{}',
  others boolean not null default false,
  -- the cell a code proved (US or Canada, as user_call_settings.cell_e164)
  verified_cell text check (verified_cell is null or verified_cell ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_alert_settings_kinds check (email_kinds <@ '{booked,cancelled,moved,confirmed,no_show}'::text[]
                                              and sms_kinds <@ '{booked,cancelled,moved,confirmed,no_show}'::text[])
);
comment on table public.user_alert_settings is
  'Task R5c-4: which appointment alerts reach each person by email and by text, besides the app; the cell a code checked.';
create trigger set_updated_at before update on public.user_alert_settings for each row execute function private.set_updated_at();

alter table public.user_alert_settings enable row level security;
revoke all on public.user_alert_settings from anon, authenticated, service_role;
grant select, delete on public.user_alert_settings to authenticated;
grant insert (user_id, email_kinds, sms_kinds, others), update (user_id, email_kinds, sms_kinds, others) on public.user_alert_settings to authenticated;
grant select, insert, update, delete on public.user_alert_settings to service_role;
create policy user_alert_settings_select on public.user_alert_settings for select to authenticated
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');
create policy user_alert_settings_insert on public.user_alert_settings for insert to authenticated
  with check (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');
create policy user_alert_settings_update on public.user_alert_settings for update to authenticated
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');
create policy user_alert_settings_delete on public.user_alert_settings for delete to authenticated
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');

-- The kinds a person gets on a channel: their own, else the default [A] (the table's defaults, kept here for a person with no row).
create function private.alert_kinds(p_user uuid, p_channel text) returns text[]
language sql stable set search_path = ''
as $$
  select coalesce((select case p_channel when 'email' then s.email_kinds else s.sms_kinds end from public.user_alert_settings s where s.user_id = p_user),
                  case p_channel when 'email' then '{booked,cancelled}'::text[] else '{}'::text[] end);
$$;
revoke execute on function private.alert_kinds(uuid, text) from public, anon, authenticated, service_role;

-- The person's cell for texts: the one a code checked, while My calls still holds it; else null.
create function private.staff_cell(p_user uuid) returns text
language sql stable set search_path = ''
as $$
  select s.verified_cell from public.user_alert_settings s
  join public.user_call_settings c on c.user_id = s.user_id and c.cell_e164 = s.verified_cell
  where s.user_id = p_user;
$$;
revoke execute on function private.staff_cell(uuid) from public, anon, authenticated, service_role;

-- Why the client cannot text its team, or null: a demo agency sends nothing; texts to the team go through the client's own Twilio
-- texting only (GoHighLevel texts its contacts, and a funding or credit-repair client texts through it only); and only once approved.
create function private.staff_texts_off(p_client_id bigint) returns text
language sql stable set search_path = ''
as $$
  select case
           when g.is_demo then 'DEMO'
           when private.status_only_sms(c.id) or coalesce(s.sms_provider, 'twilio') <> 'twilio' then 'SMS_NOT_FOR_TEAM'
           when not coalesce(s.a2p_status = 'approved' and s.a2p_provider = s.sms_provider, false) then 'A2P_NOT_APPROVED'
         end
  from public.clients c join public.agencies g on g.id = c.agency_id
  left join public.messaging_settings s on s.client_id = c.id
  where c.id = p_client_id;
$$;
revoke execute on function private.staff_texts_off(bigint) from public, anon, authenticated, service_role;

-- A text to the team waits through the person's quiet hours, 9 PM to 8 AM [A] in their zone: until 8 AM, or null when it may go now.
create function private.staff_quiet_until(p_zone text, p_at timestamptz) returns timestamptz
language sql stable set search_path = ''
as $$
  select case
           when (p_at at time zone p_zone)::time >= time '21:00' then ((p_at at time zone p_zone)::date + 1 + time '08:00') at time zone p_zone
           when (p_at at time zone p_zone)::time < time '08:00' then ((p_at at time zone p_zone)::date + time '08:00') at time zone p_zone
         end;
$$;
revoke execute on function private.staff_quiet_until(text, timestamptz) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- checking a cell

create table private.staff_cell_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  cell text not null,
  code_hash bytea not null check (octet_length(code_hash) = 32),
  expires_at timestamptz not null,
  tries int not null default 0,
  sent_at timestamptz not null default now(),
  day date not null default current_date,
  sends int not null default 1
);
alter table private.staff_cell_codes enable row level security;
revoke all on private.staff_cell_codes from public, anon, authenticated, service_role;

-- The server's code for p_user_id's My calls cell, sent from p_client_id's own number: the code's hash is kept and the text's row is made
-- (sending; p_stored is its copy, "[code]" for the code). Answers {cell, message_id}, or {refused: NOT_A_MEMBER | NO_CELL | DEMO |
-- SMS_NOT_FOR_TEAM | A2P_NOT_APPROVED | OPTED_OUT | TOO_SOON | TOO_MANY}. The caller (the person's own action) gives their own user id.
create function public.staff_cell_code_make(p_client_id bigint, p_user_id uuid, p_code text, p_stored text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_cell text;
  v_off text;
  r private.staff_cell_codes;
  v_message bigint;
begin
  if p_code is null or p_code !~ '^[0-9]{6}$' or coalesce(btrim(p_stored), '') = '' or strpos(p_stored, p_code) > 0 or char_length(p_stored) > 320 then
    raise exception 'a 6-digit code and a stored copy without it' using errcode = '22023';
  end if;
  if p_user_id is null or not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null)
     or p_client_id not in (select private.client_ids_of(p_user_id)) then
    return '{"refused": "NOT_A_MEMBER"}';
  end if;
  select s.cell_e164 into v_cell from public.user_call_settings s where s.user_id = p_user_id;
  if v_cell is null then
    return '{"refused": "NO_CELL"}';
  end if;
  v_off := coalesce(private.staff_texts_off(p_client_id),
                    case when exists (select 1 from private.sms_suppressions x where x.client_id = p_client_id
                                      and x.phone_sha256 = private.phone_hash(v_cell) and x.lifted_at is null) then 'OPTED_OUT' end);
  if v_off is not null then
    return jsonb_build_object('refused', v_off);
  end if;
  select * into r from private.staff_cell_codes c where c.user_id = p_user_id for update;
  if found and r.sent_at > now() - interval '1 minute' then
    return '{"refused": "TOO_SOON"}';
  end if;
  if found and r.day = current_date and r.sends >= 5 then
    return '{"refused": "TOO_MANY"}';
  end if;
  insert into private.staff_cell_codes as c (user_id, cell, code_hash, expires_at)
  values (p_user_id, v_cell, sha256(convert_to(p_user_id::text || ':' || p_code, 'UTF8')), now() + interval '10 minutes')
  on conflict (user_id) do update
  set cell = excluded.cell, code_hash = excluded.code_hash, expires_at = excluded.expires_at, tries = 0, sent_at = now(),
      sends = case when c.day = current_date then c.sends + 1 else 1 end, day = current_date;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, body)
  values (p_client_id, null, 'sms', 'out', 'internal', 'staff_code', 'sending', 'twilio', p_stored)
  returning id into v_message;
  return jsonb_build_object('cell', v_cell, 'message_id', v_message);
end;
$$;
revoke execute on function public.staff_cell_code_make(bigint, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.staff_cell_code_make(bigint, uuid, text, text) to service_role;

-- The person's code: true when it is the one texted to the cell My calls still holds, unexpired, within 5 tries; the cell is then theirs
-- for texts, and the code is spent. Every wrong code counts a try.
create function public.staff_cell_verify(p_code text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  r private.staff_cell_codes;
begin
  if v_user is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into r from private.staff_cell_codes c where c.user_id = v_user for update;
  if not found or r.expires_at <= now() or r.tries >= 5 then
    return false;
  end if;
  if r.code_hash is distinct from sha256(convert_to(v_user::text || ':' || coalesce(p_code, ''), 'UTF8'))
     or r.cell is distinct from (select s.cell_e164 from public.user_call_settings s where s.user_id = v_user) then
    update private.staff_cell_codes c set tries = c.tries + 1 where c.user_id = v_user;
    return false;
  end if;
  insert into public.user_alert_settings as s (user_id, verified_cell, verified_at) values (v_user, r.cell, now())
  on conflict (user_id) do update set verified_cell = excluded.verified_cell, verified_at = excluded.verified_at;
  -- spent, not deleted (EN494 M8): the row keeps the day's count of codes
  update private.staff_cell_codes c set expires_at = now() where c.user_id = v_user;
  return true;
end;
$$;
revoke execute on function public.staff_cell_verify(text) from public, anon, authenticated, service_role;
grant execute on function public.staff_cell_verify(text) to authenticated;

-- Settings, My appointment alerts, for the person on p_client_id: {email, sms, others, cell, verified, opted_out, texts_off}. opted_out:
-- the My calls cell texted STOP to this business (EN494 M3; the gate refuses its texts OPTED_OUT).
create function public.my_alerts(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  perform private.require_client_access(p_client_id); -- membership and aal2
  return jsonb_build_object(
    'email', to_jsonb(private.alert_kinds(v_user, 'email')),
    'sms', to_jsonb(private.alert_kinds(v_user, 'sms')),
    'others', coalesce((select s.others from public.user_alert_settings s where s.user_id = v_user), false),
    'cell', (select s.cell_e164 from public.user_call_settings s where s.user_id = v_user),
    'verified', private.staff_cell(v_user) is not null,
    'opted_out', exists (select 1 from public.user_call_settings s join private.sms_suppressions x on x.phone_sha256 = private.phone_hash(s.cell_e164)
                         where s.user_id = v_user and x.client_id = p_client_id and x.lifted_at is null),
    'texts_off', private.staff_texts_off(p_client_id));
end;
$$;
revoke execute on function public.my_alerts(bigint) from public, anon, authenticated, service_role;
grant execute on function public.my_alerts(bigint) to authenticated;

-- EN494 I1: true when p_phone is the checked cell of someone who works on p_client_id, while My calls still holds it (EN496 R3: the test
-- of private.staff_cell). src/lib/connectors/sms-inbound.ts asks only for a number no contact of the client has (EN496 R2), and then
-- records the reply's opt-out or opt-in and nothing else.
create function public.staff_cell_of_client(p_client_id bigint, p_phone text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.user_alert_settings s
                 join public.user_call_settings c on c.user_id = s.user_id and c.cell_e164 = s.verified_cell
                 where s.verified_cell = p_phone and p_client_id in (select private.client_ids_of(s.user_id)));
$$;
revoke execute on function public.staff_cell_of_client(bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.staff_cell_of_client(bigint, text) to service_role;

-- ---------------------------------------------------------------- the alerts waiting for email and text

create table private.staff_alert_jobs (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  appointment_id bigint not null references public.appointments (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  channel text not null check (channel in ('email', 'sms')),
  kind text not null check (kind in ('booked', 'again', 'moved', 'cancelled', 'confirmed', 'no_show')),
  assignee boolean not null, -- false: a booking of the person's calendar that is someone else's (the opt-in)
  starts_at timestamptz not null, -- the time as the change left it
  zone text not null, -- the person's zone then (their schedule's on the calendar, else the client's)
  due_at timestamptz not null default now(),
  locked_until timestamptz,
  tries int not null default 0,
  message_id bigint references public.messages (id) on delete set null,
  done_at timestamptz,
  code text check (char_length(code) <= 64), -- why nothing went
  created_at timestamptz not null default now()
);
create index staff_alert_jobs_due_idx on private.staff_alert_jobs (due_at) where done_at is null;
create index staff_alert_jobs_client_id_idx on private.staff_alert_jobs (client_id);
create index staff_alert_jobs_appointment_id_idx on private.staff_alert_jobs (appointment_id);
create index staff_alert_jobs_user_id_idx on private.staff_alert_jobs (user_id);
create index staff_alert_jobs_message_id_idx on private.staff_alert_jobs (message_id);
create index staff_alert_jobs_done_at_idx on private.staff_alert_jobs (done_at) where done_at is not null; -- the claim's 7-day purge
alter table private.staff_alert_jobs enable row level security;
revoke all on private.staff_alert_jobs from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the alerts (re-created from 20261024031503_calendar_page.sql)

-- A booking (or one given to another person, or set on again after a cancel), a move, a cancel, the customer's confirmation and a no-show
-- tell the assigned person, and the calendar's other people who opted in (never of a reassignment), in the app; never whoever made the
-- change. Then each one's email and text per their settings (EN368 amendment 3), as jobs for the engine tick; a text only to a checked
-- cell, and nothing by email or text for a visit recorded as already done.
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
  if tg_op = 'INSERT' then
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

-- ---------------------------------------------------------------- the staff gate and the claim

-- One job's way out, as the send gate decides a customer's: (code, null, null) refused with its reason; (null, until, null) waits;
-- (null, null, to_address) goes to that address.
create function private.staff_alert_gate(j private.staff_alert_jobs) returns table (code text, until timestamptz, to_address text)
language plpgsql stable set search_path = ''
as $$
declare
  v_s public.messaging_settings;
  v_email text;
  v_cell text;
  v_off text;
begin
  if j.client_id not in (select private.client_ids_of(j.user_id)) then
    return query select 'NOT_A_MEMBER'::text, null::timestamptz, null::text;
    return;
  end if;
  if not (case j.kind when 'again' then 'booked' else j.kind end) = any (private.alert_kinds(j.user_id, j.channel))
     or (not j.assignee and not coalesce((select s.others from public.user_alert_settings s where s.user_id = j.user_id), false)) then
    return query select 'TURNED_OFF'::text, null::timestamptz, null::text;
    return;
  end if;
  -- EN494 M6, EN496 R1: a job held through the person's night (due later than it was made) that no longer says what is true: a newer job
  -- of that booking, person and channel; or the booking as it is now: a booking (booked, again, moved, confirmed) no longer on, at another
  -- time, or whose visit has ended (EN496: the end, not the start); a cancellation of a booking that is not cancelled; a no-show of one not
  -- marked no-show; the person's own booking now someone else's
  if j.due_at > j.created_at
     and (exists (select 1 from private.staff_alert_jobs x
                  where x.appointment_id = j.appointment_id and x.user_id = j.user_id and x.channel = j.channel and x.id > j.id)
          or exists (select 1 from public.appointments a
                     where a.id = j.appointment_id
                       and ((j.kind in ('booked', 'again', 'moved', 'confirmed')
                             and (a.status not in ('booked', 'confirmed') or a.starts_at is distinct from j.starts_at or a.ends_at <= now()))
                            or (j.kind = 'cancelled' and a.status <> 'cancelled')
                            or (j.kind = 'no_show' and a.status <> 'no_show')
                            or (j.assignee and a.assigned_user_id is distinct from j.user_id)))
          or (not j.assignee and not exists (select 1 from public.appointments a join public.calendar_members m on m.calendar_id = a.calendar_id
                                             where a.id = j.appointment_id and m.user_id = j.user_id))) then
    return query select 'SUPERSEDED'::text, null::timestamptz, null::text;
    return;
  end if;
  if (select g.is_demo from public.clients c join public.agencies g on g.id = c.agency_id where c.id = j.client_id) then
    return query select 'DEMO'::text, null::timestamptz, null::text;
    return;
  end if;
  if j.channel = 'email' then
    select * into v_s from public.messaging_settings m where m.client_id = j.client_id;
    select u.email::text into v_email from auth.users u where u.id = j.user_id;
    v_off := case
               when v_s.email_provider is null then 'NO_EMAIL_SENDER'
               when v_email is null then 'NO_EMAIL'
               when exists (select 1 from private.email_suppressions x
                            where x.client_id = j.client_id and x.email_sha256 = private.email_hash(v_email)) then 'EMAIL_BOUNCED'
             end;
    return query select v_off, null::timestamptz, case when v_off is null then v_email end;
    return;
  end if;
  v_cell := private.staff_cell(j.user_id);
  v_off := coalesce(private.staff_texts_off(j.client_id),
                    case when v_cell is null then 'NO_VERIFIED_PHONE'
                         when exists (select 1 from private.sms_suppressions x where x.client_id = j.client_id
                                      and x.phone_sha256 = private.phone_hash(v_cell) and x.lifted_at is null) then 'OPTED_OUT' end);
  if v_off is not null then
    return query select v_off, null::timestamptz, null::text;
    return;
  end if;
  return query select null::text, private.staff_quiet_until(j.zone, now()), v_cell;
end;
$$;
revoke execute on function private.staff_alert_gate(private.staff_alert_jobs) from public, anon, authenticated, service_role;

-- The due alerts across clients (none of a client in Deleted), each under a 120 s [A] lease, with what their words need: the service's
-- name, else the calendar's (EN494 M1: never the appointment's title, which a person may have typed). A job refused by the gate is done
-- with its reason, one that waits is due again then; done jobs are kept 7 days [A].
create function public.staff_alerts_claim(p_limit int)
returns table (job_id bigint, client_id bigint, locked_until timestamptz, channel text, kind text, to_address text, business text, service text,
               starts_at timestamptz, zone text, client_zone text, calendar text, contact_name text, contact_id bigint, appointment_id bigint)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  j private.staff_alert_jobs;
  g record;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  delete from private.staff_alert_jobs x where x.done_at < now() - interval '7 days';
  for j in
    select x.* from private.staff_alert_jobs x join public.clients c on c.id = x.client_id
    where x.done_at is null and x.due_at <= now() and (x.locked_until is null or x.locked_until < now()) and c.deleted_at is null
    order by x.due_at, x.id
    limit p_limit
    for update of x skip locked
  loop
    -- begun before and its outcome lost: it may have gone, so it never goes again
    if j.message_id is not null then
      update public.messages m set status = 'unknown' where m.id = j.message_id and m.status = 'sending';
      update private.staff_alert_jobs x set done_at = now(), code = 'SEND_UNKNOWN', locked_until = null where x.id = j.id;
      continue;
    end if;
    if j.tries >= 5 then -- [A]
      update private.staff_alert_jobs x set done_at = now(), code = 'TRIES', locked_until = null where x.id = j.id;
      continue;
    end if;
    select * into g from private.staff_alert_gate(j);
    if g.code is not null then
      update private.staff_alert_jobs x set done_at = now(), code = g.code, locked_until = null where x.id = j.id;
      continue;
    end if;
    if g.until is not null then
      update private.staff_alert_jobs x set due_at = g.until, locked_until = null where x.id = j.id;
      continue;
    end if;
    update private.staff_alert_jobs x set locked_until = now() + interval '120 seconds', tries = x.tries + 1 where x.id = j.id; -- [A]
    return query
      select x.id, x.client_id, x.locked_until, x.channel, x.kind, g.to_address, c.name, coalesce(sv.name, k.name, 'Appointment'), x.starts_at,
             x.zone, c.timezone, k.name,
             nullif(btrim(concat_ws(' ', t.first_name, t.last_name)), ''), a.contact_id, a.id
      from private.staff_alert_jobs x
      join public.clients c on c.id = x.client_id
      join public.appointments a on a.id = x.appointment_id
      left join public.calendars k on k.id = a.calendar_id
      left join public.services sv on sv.id = a.service_id
      left join public.contacts t on t.client_id = a.client_id and t.id = a.contact_id
      where x.id = j.id;
  end loop;
end;
$$;
revoke execute on function public.staff_alerts_claim(int) from public, anon, authenticated, service_role;
grant execute on function public.staff_alerts_claim(int) to service_role;

-- A claimed job's message, made under its lease before anything is sent (sending; a text's id is its status address's): its id, or null
-- when the lease is gone or the job was begun already. An email has a subject; a text has none and at most 1600 characters. p_stored: the
-- copy kept (EN494 M5: an email's leaves out the customer), else the body.
create function public.staff_alert_begin(p_client_id bigint, p_job_id bigint, p_lock timestamptz, p_subject text, p_body text, p_stored text default null)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  j private.staff_alert_jobs;
  v_id bigint;
begin
  select * into j from private.staff_alert_jobs x
  where x.id = p_job_id and x.client_id = p_client_id and x.locked_until = p_lock and x.locked_until > now() and x.done_at is null
  for update;
  if not found or j.message_id is not null then
    return null;
  end if;
  if coalesce(btrim(p_body), '') = '' or (j.channel = 'email' and coalesce(btrim(p_subject), '') = '')
     or (j.channel = 'sms' and (p_subject is not null or char_length(p_body) > 1600)) then
    raise exception 'an email has a subject and a body; a text a body of at most 1600 characters' using errcode = '22023';
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, null, j.channel, 'out', 'internal', 'staff_alert', 'sending',
          case j.channel when 'sms' then 'twilio' else (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id) end,
          p_subject, coalesce(p_stored, p_body))
  returning id into v_id;
  update private.staff_alert_jobs x set message_id = v_id where x.id = j.id;
  return v_id;
end;
$$;
revoke execute on function public.staff_alert_begin(bigint, bigint, timestamptz, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.staff_alert_begin(bigint, bigint, timestamptz, text, text, text) to service_role;

-- A staff message's outcome (an alert's or a code's): sent with the provider's id, failed with a code, or unknown (it may have gone).
-- Recorded once (false after); an alert's job is then done.
create function public.staff_message_done(p_client_id bigint, p_message_id bigint, p_outcome text, p_provider_id text, p_code text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_outcome is null or p_outcome not in ('sent', 'failed', 'unknown') or (p_outcome = 'sent') <> (p_provider_id is not null)
     or (p_outcome <> 'sent' and coalesce(p_code, '') !~ '^[A-Z0-9_]{1,64}$') or char_length(p_provider_id) > 200 then
    raise exception 'sent with the provider''s id, or failed or unknown with a code' using errcode = '22023';
  end if;
  update public.messages m
  set status = p_outcome, provider_id = p_provider_id, error_code = case when p_outcome <> 'sent' then p_code end,
      sent_at = case when p_outcome = 'sent' then now() end
  where m.client_id = p_client_id and m.id = p_message_id and m.status = 'sending' and m.purpose = 'internal' and m.contact_id is null
    and m.kind in ('staff_alert', 'staff_code');
  if not found then
    return false;
  end if;
  update private.staff_alert_jobs x set done_at = now(), code = case when p_outcome <> 'sent' then p_code end, locked_until = null
  where x.message_id = p_message_id;
  return true;
end;
$$;
revoke execute on function public.staff_message_done(bigint, bigint, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.staff_message_done(bigint, bigint, text, text, text) to service_role;

-- ---------------------------------------------------------------- C204: the confirmation link by email and by text

alter table private.booking_confirms drop constraint booking_confirms_sent_via_check;
alter table private.booking_confirms add constraint booking_confirms_sent_via_check check (sent_via in ('sms', 'email', 'both'));

-- Re-created from 20261024223817_booking_page.sql: p_channel may be 'both' (the link went by email and by text, C204).
create or replace function public.booking_confirm_sent(p_client_id bigint, p_appointment_id bigint, p_channel text, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  a public.appointments;
begin
  if (p_channel is null) = (p_code is null) or coalesce(p_channel, 'sms') not in ('sms', 'email', 'both') then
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
