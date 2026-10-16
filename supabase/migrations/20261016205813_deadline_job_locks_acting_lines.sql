-- Automation engine Task 92-9, fix round 2 (re-review R-3; ruling EN255). EN13: re-stamped before the engine merges; nothing depends on the
-- stamp.
--  * private.state_deadline_alerts (newest: 20261016185038_deadline_fix_round_1.sql): before it takes a client's deadline lock, the job
--    checks without locks whether the line acts this hour: its task is still to make (no alert yet for this date) or an owner still lacks
--    this mark's alert. Only those lines are locked and read again under the lock; a line already alerted for this mark takes no lock, so
--    an owner's skip or mark waits for the job only on the hour that line acts. Every other line is unchanged.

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
    v_mark := case when v_left <= 7 then 7 when v_left <= 30 then 30 else 60 end;
    v_key := 'deadline:' || v.state || ':' || v.kind || ':' || v_due;
    -- without a lock: does the line act this hour? Its task is still to make (no alert yet for this date), or an owner lacks this mark's
    -- alert. Most hours nothing is due, and the line takes no lock.
    continue when exists (select 1 from public.notifications n where n.client_id = v.client_id and starts_with(n.engine_key, v_key || ':'))
              and not exists (select 1 from public.agency_members m
                              where m.agency_id = v.agency_id and m.role = 'owner'
                                and not exists (select 1 from public.notifications n
                                                where n.client_id = v.client_id and n.engine_key = v_key || ':' || v_mark || ':' || m.user_id));
    -- the lock state_deadline_skip and state_deadline_done take, then the line read again by a new statement: a skip or a mark that
    -- committed since this job began is seen here, and one that waits for this lock sees the task made here.
    -- ponytail: the job is one transaction, so it holds the lock of every client whose line acts this hour until it commits: on a mark day
    -- (Texas's 60, 30 and 7 days before Dec 31) every funding client's, and an owner's skip or mark on one of them waits for the rest of the
    -- job (authenticated's 8 s statement timeout). The shared lock table holds about max_locks_per_transaction x max_connections locks
    -- (11,000 held at once worked locally, 14,000 did not). Run the job one client per transaction (a procedure that commits after each)
    -- when funding clients near a few thousand.
    perform pg_advisory_xact_lock(hashtextextended('state_deadlines:' || v.client_id, 0));
    continue when not exists (select 1 from private.state_deadlines_open(array[v.client_id], p_today) o
                              where o.state = v.state and o.kind = v.kind and o.due_on = v.due_on);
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
