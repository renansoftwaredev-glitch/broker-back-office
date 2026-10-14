-- Automation engine Task 89, security review fix (task-89-security.md, S2): Stripe's webhook routes answer 400 to a missing or wrong
-- signature (Stripe's convention; Twilio answers 403 and Resend 401), so a wrong STRIPE_WEBHOOK_SECRET or STRIPE_CONNECT_WEBHOOK_SECRET
-- was never counted and never raised the health check's "webhooks failing" problem. For Stripe a 400 now counts as a failure; for the
-- other providers a 400 stays an answered bad payload. private.health_check's "what to do" names Stripe's 400 too. Both re-created from
-- their newest bodies (20261014033352_release_safety.sql) with only those lines changed; grants restated.

create or replace function public.webhook_outcome(p_provider text, p_status integer) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_provider is null or p_provider not in ('stripe', 'twilio', 'resend') or p_status is null or p_status not between 100 and 599 then
    raise exception 'not a webhook outcome this app records' using errcode = '22023';
  end if;
  if p_status >= 500 or p_status in (401, 403) or (p_provider = 'stripe' and p_status = 400) then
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

create or replace function private.health_check() returns integer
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
           'A 401 or 403 (a 400 from Stripe) means the signing secret in Vercel does not match the one in the provider''s dashboard: copy it again ' ||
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
