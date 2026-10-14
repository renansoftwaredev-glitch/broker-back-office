-- Automation engine Task 90, schema rules (rls.test.sql, schema.test.sql: every public table is a tenant table that nobody reads without
-- MFA). The deadlines are reference data, not a tenant's, so they move to private; members reach them only through state_deadlines_due.
-- EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * private.state_deadlines: the table of 20261014112206_state_deadlines.sql, moved; no API role reads it.
--  * private.state_deadlines_open: the body of public.state_deadlines_due (newest: 20261014112206_state_deadlines.sql), reading the moved
--    table, for every funding client (the job's view).
--  * public.state_deadlines_due: now security definer, the same rows filtered to the clients the caller reaches after MFA
--    (private.accessible_client_ids); registrations follow the client (their select policy is the same rule). Grants restated.
--  * private.state_deadline_alerts (newest: 20261014112206_state_deadlines.sql): reads private.state_deadlines_open; every other line is
--    unchanged.

alter table public.state_deadlines set schema private;
drop policy state_deadlines_select on private.state_deadlines;
alter table private.state_deadlines disable row level security;
revoke all on private.state_deadlines from public, anon, authenticated, service_role;

create function private.state_deadlines_open(p_client_id bigint, p_today date)
returns table (client_id bigint, agency_id bigint, client_name text, state text, state_name text, kind text, what text, due_on date,
               applies_to text, source_url text)
language sql stable set search_path = ''
as $$
  select c.id, c.agency_id, c.name, d.state::text, d.state_name, d.kind, d.what, x.due, d.applies_to, d.source_url
  from public.clients c
  cross join private.state_deadlines d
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
revoke execute on function private.state_deadlines_open(bigint, date) from public, anon, authenticated, service_role;

create or replace function public.state_deadlines_due(p_client_id bigint default null, p_today date default null)
returns table (client_id bigint, agency_id bigint, client_name text, state text, state_name text, kind text, what text, due_on date,
               applies_to text, source_url text)
language sql stable security definer set search_path = ''
as $$
  select d.* from private.state_deadlines_open(p_client_id, p_today) d
  where d.client_id = any (array(select private.accessible_client_ids()))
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
    from private.state_deadlines_open(p_client_id, p_today) d join public.clients c on c.id = d.client_id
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
