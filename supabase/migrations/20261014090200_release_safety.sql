-- Automation engine Task 89 (release safety; EN178, R1a): error capture, webhook outcomes and a health check.
--  * public.app_errors: server and browser errors with no personal data (no request body, header, query value or message: a route
--    pattern, the error's class name, a code, Next's digest and stack frames, each scrubbed again here with private.redact_text). One row
--    per fingerprint with a count, so a loop that throws is one row. Written only by public.app_error_record (service role: the app's
--    instrumentation and POST /api/errors); at most 60 new rows a minute and 1,000 rows in all [A], the rest dropped. Read by agency
--    owners (Agency HQ, Errors). Trimmed daily (app-errors-trim): rows not seen for 30 days, and all but the newest 500 [A].
--  * private.webhook_health and public.webhook_outcome (service role: the provider webhook routes, src/lib/monitoring/webhooks.ts): per
--    provider, how many answers in a row failed (a 5xx, or a 401/403 refusal of the signature); a success sets it back to 0.
--  * public.health_problems and private.health_check (job health-check, every 15 minutes [A]): one open problem per key while it lasts,
--    resolved when the check no longer finds it. Problems: a pg_cron job whose last run failed; a job that has not run within twice its
--    schedule; a provider's webhooks failing 5 times in a row [A]; the engine behind (runs due more than 10 minutes [A] ago that the tick
--    would claim, checked only once Vault holds engine_url, i.e. the engine is switched on). A newly opened problem raises one team alert
--    (Task 82's notification_add) for each owner of every agency that chose an alert client; the next checks only keep it open.
--  New functions only; nothing existing is re-created.

-- ---------------------------------------------------------------- errors

create table public.app_errors (
  id bigint generated always as identity primary key,
  fingerprint text not null unique check (fingerprint ~ '^[0-9a-f]{32}$'),
  source text not null check (source in ('server', 'browser')),
  kind text not null check (kind ~ '^[a-z_]{1,30}$'), -- render, route, action, proxy (Next's routeType), or browser
  route text not null check (char_length(route) between 1 and 200), -- a route pattern such as /clients/[clientId]/contacts
  name text not null check (name ~ '^[A-Za-z][A-Za-z0-9_]{0,63}$'),
  code text check (code ~ '^[A-Za-z0-9_.-]{1,64}$'),
  digest text check (digest ~ '^[A-Za-z0-9_-]{1,64}$'),
  stack text check (char_length(stack) <= 4000),
  count integer not null default 1 check (count >= 1),
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index app_errors_last_at_idx on public.app_errors (last_at desc);
create trigger set_updated_at before update on public.app_errors for each row execute function private.set_updated_at();
comment on table public.app_errors is
  'Server and browser errors, no personal data (Task 89). Written only by app_error_record; read by agency owners on Agency HQ.';

alter table public.app_errors enable row level security;
revoke all on public.app_errors from anon, authenticated, service_role;
grant select on public.app_errors to authenticated;
grant select, insert, update, delete on public.app_errors to service_role;
create policy app_errors_select on public.app_errors for select to authenticated
  using ((select exists (select 1 from private.agency_ids_with_role(array['owner']))));

create function public.app_error_record(p_source text, p_kind text, p_route text, p_name text, p_code text, p_digest text, p_stack text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  -- the route: no query or fragment, numbers and long tokens as placeholders, redacted (the app scrubs first; this is the second guard)
  v_route text := coalesce(nullif(left(regexp_replace(regexp_replace(regexp_replace(private.redact_text(split_part(split_part(coalesce(p_route, ''), '?', 1), '#', 1)),
                    '/[0-9]+(?=/|$)', '/[id]', 'g'), '/[A-Za-z0-9_-]{20,}(?=/|$)', '/[token]', 'g'), '\s', '', 'g'), 200), ''), '/');
  v_name text := case when p_name ~ '^[A-Za-z][A-Za-z0-9_]{0,63}$' then p_name else 'Error' end;
  v_code text := case when p_code ~ '^[A-Za-z0-9_.-]{1,64}$' then p_code end;
  v_digest text := case when p_digest ~ '^[A-Za-z0-9_-]{1,64}$' then p_digest end;
  v_stack text := nullif(left(regexp_replace(private.redact_text(coalesce(p_stack, '')), '[^[:space:]@]+@[^[:space:]@]+\.[A-Za-z]{2,}', '[email]', 'g'), 4000), '');
  v_print text;
begin
  if p_source not in ('server', 'browser') or coalesce(p_kind, '') !~ '^[a-z_]{1,30}$' then
    raise exception 'not an error this app records' using errcode = '22023';
  end if;
  v_print := md5(concat_ws('|', p_source, p_kind, v_route, v_name, v_code, split_part(coalesce(v_stack, ''), E'\n', 1)));
  update public.app_errors e set count = e.count + 1, last_at = now(), digest = coalesce(v_digest, e.digest) where e.fingerprint = v_print;
  if found then
    return;
  end if;
  -- bounded: a flood of new errors (or of made-up browser reports) adds at most 60 rows a minute and 1,000 in all [A]
  if (select count(*) from public.app_errors where created_at > now() - interval '1 minute') >= 60
     or (select count(*) from public.app_errors) >= 1000 then
    return;
  end if;
  insert into public.app_errors as e (fingerprint, source, kind, route, name, code, digest, stack)
  values (v_print, p_source, p_kind, v_route, v_name, v_code, v_digest, v_stack)
  on conflict (fingerprint) do update set count = e.count + 1, last_at = now();
end;
$$;
revoke execute on function public.app_error_record(text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.app_error_record(text, text, text, text, text, text, text) to service_role;

-- ---------------------------------------------------------------- webhook outcomes

create table private.webhook_health (
  provider text primary key check (provider in ('stripe', 'twilio', 'resend')),
  failures_in_row integer not null default 0 check (failures_in_row >= 0),
  last_status integer,
  last_failed_at timestamptz,
  updated_at timestamptz not null default now()
);
revoke all on private.webhook_health from public, anon, authenticated, service_role;

-- A failure is a 5xx (our side failed) or a 401/403 (the signature was refused: a wrong signing secret refuses every real delivery).
-- A 2xx, 3xx or another 4xx (an unknown or stale delivery, answered on purpose) sets the count back to 0.
create function public.webhook_outcome(p_provider text, p_status integer) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_provider is null or p_provider not in ('stripe', 'twilio', 'resend') or p_status is null or p_status not between 100 and 599 then
    raise exception 'not a webhook outcome this app records' using errcode = '22023';
  end if;
  if p_status >= 500 or p_status in (401, 403) then
    insert into private.webhook_health as w (provider, failures_in_row, last_status, last_failed_at)
    values (p_provider, 1, p_status, now())
    on conflict (provider) do update set failures_in_row = w.failures_in_row + 1, last_status = p_status, last_failed_at = now(), updated_at = now();
  else
    update private.webhook_health w set failures_in_row = 0, updated_at = now() where w.provider = p_provider and w.failures_in_row > 0;
  end if;
end;
$$;
revoke execute on function public.webhook_outcome(text, integer) from public, anon, authenticated;
grant execute on function public.webhook_outcome(text, integer) to service_role;

-- ---------------------------------------------------------------- health problems

create table public.health_problems (
  id bigint generated always as identity primary key,
  key text not null check (key ~ '^[a-z_]{1,40}(:[A-Za-z0-9_.-]{1,100})?$'),
  words text not null check (char_length(words) between 1 and 220),
  todo text not null check (char_length(todo) between 1 and 600),
  opened_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index health_problems_open on public.health_problems (key) where resolved_at is null;
create trigger set_updated_at before update on public.health_problems for each row execute function private.set_updated_at();
comment on table public.health_problems is
  'Health problems found by the health-check job (Task 89): one open row per problem until the check stops finding it. Agency owners read it.';

alter table public.health_problems enable row level security;
revoke all on public.health_problems from anon, authenticated, service_role;
grant select on public.health_problems to authenticated;
grant select, insert, update, delete on public.health_problems to service_role;
create policy health_problems_select on public.health_problems for select to authenticated
  using ((select exists (select 1 from private.agency_ids_with_role(array['owner']))));

-- How often a schedule runs, for the schedules this app uses ('N seconds', every minute, every N minutes, hourly, daily); null otherwise
-- (such a job is checked for failures only).
create function private.cron_interval(p_schedule text) returns interval
language sql immutable set search_path = ''
as $$
  select case
    when p_schedule ~ '^[1-5]?[0-9] seconds$' then make_interval(secs => split_part(p_schedule, ' ', 1)::int)
    when p_schedule = '* * * * *' then interval '1 minute'
    when p_schedule ~ '^\*/[1-5]?[0-9] \* \* \* \*$' then make_interval(mins => substr(split_part(p_schedule, ' ', 1), 3)::int)
    when p_schedule ~ '^[1-5]?[0-9] \* \* \* \*$' then interval '1 hour'
    when p_schedule ~ '^[1-5]?[0-9] (1?[0-9]|2[0-3]) \* \* \*$' then interval '1 day'
  end;
$$;
revoke execute on function private.cron_interval(text) from public, anon, authenticated, service_role;

create function private.health_check() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_found record;
  v_id bigint;
  v_new boolean;
  v_keys text[] := '{}';
  v_to record;
begin
  perform pg_advisory_xact_lock(hashtextextended('health_check', 0));
  for v_found in
    with jobs as (
      select j.jobname, j.schedule, private.cron_interval(j.schedule) as every,
             (select d.status from cron.job_run_details d where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
              order by d.start_time desc limit 1) as last_status,
             (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid) as last_start
      from cron.job j
      where j.active and j.jobname <> 'health-check'
    ),
    -- a job with no run in pg_cron's history (kept 7 days) is late only once the health check itself has been running that long
    watching as (
      select min(d.start_time) as since from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = 'health-check'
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
    union all
    select 'webhook_failing:' || w.provider,
           format('%s webhooks failed %s times in a row (last answer %s).', initcap(w.provider), w.failures_in_row, w.last_status),
           'A 401 or 403 means the signing secret in Vercel does not match the one in the provider''s dashboard: copy it again ' ||
           '(docs/go-live.md section 11, step (d)) and redeploy. A 500 means the app failed: read Errors below. This clears after one delivery succeeds.'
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
  loop
    v_keys := v_keys || v_found.key;
    insert into public.health_problems as h (key, words, todo) values (v_found.key, left(v_found.words, 220), v_found.todo)
    on conflict (key) where resolved_at is null do update set seen_at = now(), words = excluded.words, todo = excluded.todo
    returning h.id, (h.xmax = 0) into v_id, v_new;
    continue when not v_new;
    -- one alert per newly opened problem, for each owner of every agency that chose its alert client (Task 82's channel)
    for v_to in
      select a.alert_client_id, m.user_id from public.agencies a join public.agency_members m on m.agency_id = a.id and m.role = 'owner'
      where a.alert_client_id is not null
    loop
      perform public.notification_add(v_to.alert_client_id, v_to.user_id, 'Health problem: ' || left(v_found.words, 220) || ' Open Agency HQ for what to do.',
                                      null, 'health:' || v_id);
    end loop;
  end loop;
  update public.health_problems h set resolved_at = now() where h.resolved_at is null and h.key <> all (v_keys);
  return cardinality(v_keys);
end;
$$;
revoke execute on function private.health_check() from public, anon, authenticated, service_role;

select cron.schedule('health-check', '*/15 * * * *', 'select private.health_check()');

-- ---------------------------------------------------------------- the daily trim

create function private.app_errors_trim() returns void
language sql set search_path = ''
as $$
  delete from public.app_errors where last_at < now() - interval '30 days';
  delete from public.app_errors where id in (select id from public.app_errors order by last_at desc offset 500);
  delete from public.health_problems where resolved_at < now() - interval '90 days';
$$;
revoke execute on function private.app_errors_trim() from public, anon, authenticated, service_role;

select cron.schedule('app-errors-trim', '13 4 * * *', 'select private.app_errors_trim()');
