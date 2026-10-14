-- Automation engine Task 90 (EN178, R2): state deadlines for funding clients. EN13: re-stamped before the engine merges; nothing depends
-- on the stamp.
--  * public.state_deadlines: the dated duties of src/lib/funding/state-rules.json (each rule's `deadlines`), one row per state and
--    registration kind, each with the official source it came from. Seeded here; tests/integration/deadlines.test.ts checks the rows equal
--    the JSON. Reference data: every member reads it, nobody writes it through the API.
--  * public.state_deadlines_due (security invoker): for each funding client the caller reaches, each deadline not yet done, with its next
--    due date in the client's time zone. Done: the client holds a registration (public.registrations, not lapsed) of that state and kind;
--    for a yearly duty its renewal date must also be past this due date (Mark as done records the next one). A renewal (if_registered)
--    is listed only while the client holds that registration.
--  * registrations: kind annual_report (a yearly filing, such as California's report), and updated_by: who last wrote the row (with
--    updated_at: who marked a deadline done, and when), set by a trigger from the session, never from the request.
--  * private.state_deadline_alerts (job state-deadlines, hourly): 60, 30 and 7 days before a due date, one team alert (Task 82's
--    notification_add) to each owner of the client's agency, once per deadline, due date, mark and owner; with the first alert, one task
--    for the agency's first owner. Hourly so a new client's day starts in its own zone; the keys make every later run add nothing.

-- ---------------------------------------------------------------- registrations

alter table public.registrations drop constraint registrations_kind_check,
  add constraint registrations_kind_check
    check (kind in ('commercial_broker', 'sales_based_broker', 'credit_services', 'credit_services_bond', 'annual_report'));

alter table public.registrations add column updated_by uuid references auth.users (id) on delete set null;
create index registrations_updated_by_idx on public.registrations (updated_by);

-- Security invoker: it reads only the session's user id. Null for the service role and the superuser.
create function private.set_updated_by() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  new.updated_by := (select auth.uid());
  return new;
end;
$$;
revoke execute on function private.set_updated_by() from public, anon, authenticated, service_role;

create trigger set_updated_by before insert or update on public.registrations for each row execute function private.set_updated_by();

-- ---------------------------------------------------------------- the deadlines

create table public.state_deadlines (
  state char(2) not null check (state ~ '^[A-Z]{2}$'),
  state_name text not null check (char_length(state_name) between 1 and 40),
  kind text not null check (kind in ('commercial_broker', 'sales_based_broker', 'credit_services', 'credit_services_bond', 'annual_report')),
  what text not null check (char_length(what) between 1 and 120),
  due_on date, -- a one-time date
  every_year text check (every_year ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'), -- a yearly date, MM-DD
  if_registered boolean not null default false,
  applies_to text check (char_length(applies_to) between 1 and 200),
  source_url text not null check (source_url ~ '^https://' and char_length(source_url) <= 500),
  primary key (state, kind),
  check ((due_on is null) <> (every_year is null))
);
comment on table public.state_deadlines is
  'Dated state duties from src/lib/funding/state-rules.json, each with its official source (engine Task 90). Reference data.';

alter table public.state_deadlines enable row level security;
revoke all on public.state_deadlines from anon, authenticated, service_role;
grant select on public.state_deadlines to authenticated, service_role;
create policy state_deadlines_select on public.state_deadlines for select to authenticated using (true);

insert into public.state_deadlines (state, state_name, kind, what, due_on, every_year, if_registered, applies_to, source_url) values
  ('CA', 'California', 'annual_report', 'file the commercial financing annual report', null, '03-15', false,
   'Only for businesses this law covers: the source says who files.',
   'https://dfpi.ca.gov/rules-enforcement/laws-and-regulations/california-consumer-financial-protection-law/ccfpl-commercial-financing-annual-report-information/'),
  ('VA', 'Virginia', 'sales_based_broker', 'pay the annual registration fee', null, '09-15', true, null,
   'https://law.lis.virginia.gov/vacodefull/title6.2/chapter22.1/'),
  ('CT', 'Connecticut', 'sales_based_broker', 'renew your registration', null, '09-15', true, null,
   'https://portal.ct.gov/dob/consumer-credit-licensing-info/consumer-credit-licensing-information/commercial-financing-provider-or-broker-registration-information'),
  ('MO', 'Missouri', 'commercial_broker', 'renew your broker registration', null, '01-31', true, null,
   'https://revisor.mo.gov/main/OneSection.aspx?section=427.300'),
  ('TX', 'Texas', 'sales_based_broker', 'register your business with the state', '2026-12-31', null, false, null,
   'https://occc.texas.gov/industry/regulated-lenders/commercial-sales-based-finance/');

-- The deadlines not yet done of the funding clients the caller reaches (or of one client), soonest first. `p_today` is for tests; the app
-- leaves it out and each client's own today is used. A one-time date stays listed after it passes until it is marked done; a yearly one
-- moves to next year's date once its day has passed.
create function public.state_deadlines_due(p_client_id bigint default null, p_today date default null)
returns table (client_id bigint, agency_id bigint, client_name text, state text, state_name text, kind text, what text, due_on date,
               applies_to text, source_url text)
language sql stable security invoker set search_path = ''
as $$
  select c.id, c.agency_id, c.name, d.state::text, d.state_name, d.kind, d.what, x.due, d.applies_to, d.source_url
  from public.clients c
  cross join public.state_deadlines d
  cross join lateral (select coalesce(p_today, (now() at time zone c.timezone)::date) as today) t
  cross join lateral (
    select coalesce(d.due_on,
                    case when make_date(extract(year from t.today)::int, md.m, md.dd) >= t.today
                         then make_date(extract(year from t.today)::int, md.m, md.dd)
                         else make_date(extract(year from t.today)::int + 1, md.m, md.dd) end) as due
    from (select split_part(d.every_year, '-', 1)::int as m, split_part(d.every_year, '-', 2)::int as dd) md
  ) x
  where c.pack_key = 'funding' and c.deleted_at is null and (p_client_id is null or c.id = p_client_id)
    and (not d.if_registered
         or exists (select 1 from public.registrations r where r.client_id = c.id and r.state = d.state and r.kind = d.kind and r.status <> 'lapsed'))
    and not exists (select 1 from public.registrations r
                    where r.client_id = c.id and r.state = d.state and r.kind = d.kind and r.status <> 'lapsed'
                      and (d.every_year is null or r.renews_on > x.due))
  order by x.due, c.name, d.state;
$$;
revoke execute on function public.state_deadlines_due(bigint, date) from public, anon;
grant execute on function public.state_deadlines_due(bigint, date) to authenticated, service_role;

-- ---------------------------------------------------------------- the alerts

-- For each deadline due within 60 days (and not past): the mark reached (60, 30 or 7 days before), one alert per owner of the client's
-- agency for that mark, linking to Funding HQ; with the deadline's first alert, one task "<State>: <what> by <date>" for the agency's first
-- owner (a task deleted later is not made again). A missed run catches up with the latest mark only, never three alerts at once.
-- `p_today` and `p_client_id` are for tests. The alert keys are checked against public.notifications (kept 13 months), not only
-- notification_add's own step keys (kept 7 days), so a mark is never alerted twice.
create function private.state_deadline_alerts(p_today date default null, p_client_id bigint default null) returns integer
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
    from public.state_deadlines_due(p_client_id, p_today) d join public.clients c on c.id = d.client_id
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

select cron.schedule('state-deadlines', '7 * * * *', 'select private.state_deadline_alerts()');
