-- Audit Task 7 (audit spec §4.2, §14; plan refresh §T7): the audit worker's database side.
--  * business_audit_claim(p_keys, p_audits) (service role, across clients by design, as engine_claim): the due checks of the given keys
--    for at most p_audits audits, oldest first, each leased for 150 s [A, CHECK_LEASE_SECONDS: longer than the route's 120 s, so a check
--    never runs twice at once] and counted a try. A client in Deleted (EN100) and a demo agency (spec §11) are never claimed. A check whose
--    run was lost after its second try fails as CHECK_LOST.
--  * business_audit_check_save (service role, one client, called through scopedDb): writes only under the claim's lease (R44). Its evidence
--    first, then its findings with their evidence indexes turned into the saved ids; the check's open findings are replaced and dismissed
--    ones kept. A failure on the first try goes back to the queue. The cost adds to the check and the audit. A booking check that saw
--    texting makes the "send a test text" task (spec §4.3). The audit moves to review when no check is queued or running.
--  * private.call_audit_worker: the engine tick's pattern (Vault audit_worker_url and worker_secret, trimmed), every minute as audit-worker.
--  * private.health_check re-created from its newest body (20261019225124_health_check_new_job_grace.sql) with audit_behind added;
--    revoke restated.

-- An audit with no check queued or running moves to review.
create function private.business_audit_settle(p_client_id bigint, p_audit_id bigint) returns void
language sql security definer set search_path = ''
as $$
  update public.business_audits a set status = 'review'
  where a.id = p_audit_id and a.client_id = p_client_id and a.status = 'running'
    and not exists (select 1 from public.business_audit_checks k where k.audit_id = p_audit_id and k.status in ('queued', 'running'));
$$;
revoke execute on function private.business_audit_settle(bigint, bigint) from public, anon, authenticated, service_role;

create function public.business_audit_claim(p_keys text[], p_audits int)
returns table (id bigint, client_id bigint, audit_id bigint, check_key text, locked_until timestamptz, url text, pack_key text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  r record;
begin
  for r in
    update public.business_audit_checks k set status = 'failed', reason_code = 'CHECK_LOST', locked_until = null
    where k.status = 'running' and k.locked_until < now() and k.attempts >= 2
    returning k.client_id, k.audit_id
  loop
    perform private.business_audit_settle(r.client_id, r.audit_id);
  end loop;

  -- ponytail: every due row of these keys is locked to pick the audits; a few hundred audits a month keeps that small. Pick the audits in
  -- a subquery first if the queue ever holds thousands.
  return query
  with due as (
    select k.id, k.audit_id
    from public.business_audit_checks k
    join public.clients c on c.id = k.client_id
    join public.agencies g on g.id = c.agency_id
    where k.check_key = any (p_keys)
      and (k.status = 'queued' or k.status = 'running')
      and (k.locked_until is null or k.locked_until < now())
      and c.deleted_at is null and not g.is_demo
    order by k.id
    for update of k skip locked
  ),
  picked as (
    select d.audit_id from due d group by d.audit_id order by min(d.id) limit greatest(coalesce(p_audits, 0), 0)
  )
  update public.business_audit_checks k
  set status = 'running', locked_until = now() + interval '150 seconds', attempts = k.attempts + 1
  from due d, public.business_audits a
  where k.id = d.id and d.audit_id in (select p.audit_id from picked p) and a.id = k.audit_id
  returning k.id, k.client_id, k.audit_id, k.check_key, k.locked_until, a.url, a.pack_key;
end;
$$;

create function public.business_audit_check_save(p_client_id bigint, p_check_id bigint, p_lock timestamptz, p_status text, p_reason_code text,
                                                 p_result jsonb, p_cost_microcents bigint, p_evidence jsonb, p_findings jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_check public.business_audit_checks;
  v_audit public.business_audits;
  v_status text := p_status;
  v_cost bigint := greatest(coalesce(p_cost_microcents, 0), 0);
  v_ids bigint[] := '{}';
  v_id bigint;
  v_e jsonb;
  v_title text;
begin
  select * into v_check from public.business_audit_checks k where k.id = p_check_id and k.client_id = p_client_id for update;
  if not found or v_check.status <> 'running' or v_check.locked_until is distinct from p_lock then
    return; -- another run holds it, or it is gone (R44)
  end if;
  if p_status is null or p_status not in ('done', 'skipped', 'failed', 'person') then
    raise exception 'unknown check status' using errcode = '22023';
  end if;
  -- the audit's row is locked, so the saves of its checks take turns and the last one sees the others done (the move to review)
  select * into v_audit from public.business_audits a where a.id = v_check.audit_id and a.client_id = p_client_id for update;
  if p_status = 'failed' and v_check.attempts < 2 then
    v_status := 'queued'; -- tried once more
  end if;

  if v_status in ('done', 'person') then
    for v_e in select e from jsonb_array_elements(coalesce(p_evidence, '[]')) e loop
      insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, url, pages, fields, captured_at, quote, content_sha256, storage_path, note)
      values (p_client_id, v_check.audit_id, v_check.check_key, v_e ->> 'kind', v_e ->> 'url',
              case when jsonb_typeof(v_e -> 'pages') = 'array' then array(select jsonb_array_elements_text(v_e -> 'pages')) end,
              case when jsonb_typeof(v_e -> 'fields') = 'array' then array(select jsonb_array_elements_text(v_e -> 'fields')) end,
              (v_e ->> 'captured_at')::timestamptz, v_e ->> 'quote', decode(v_e ->> 'sha256', 'hex'), v_e ->> 'storage_path', v_e ->> 'note')
      returning id into v_id;
      v_ids := v_ids || v_id;
    end loop;
    delete from public.business_audit_findings f
    where f.client_id = p_client_id and f.audit_id = v_check.audit_id and f.check_key = v_check.check_key and f.status = 'open';
    insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, values, tool, evidence_ids,
                                                measured_at)
    select p_client_id, v_check.audit_id, v_audit.company_id, v_check.check_key, f ->> 'key', f ->> 'kind', (f ->> 'severity')::smallint, f ->> 'sentence',
           coalesce(f -> 'values', '[]'), nullif(f -> 'tool', 'null'::jsonb),
           array(select v_ids[i::int + 1] from jsonb_array_elements_text(coalesce(f -> 'evidence', '[]')) i), (f ->> 'measured_at')::timestamptz
    from jsonb_array_elements(coalesce(p_findings, '[]')) f
    where not exists (select 1 from public.business_audit_findings d
                      where d.client_id = p_client_id and d.audit_id = v_check.audit_id and d.check_key = v_check.check_key and d.status = 'dismissed'
                        and d.key = f ->> 'key' and d.sentence = f ->> 'sentence');
  end if;

  update public.business_audit_checks k
  set status = v_status, reason_code = p_reason_code, result = coalesce(p_result, '{}'), locked_until = null, cost_microcents = k.cost_microcents + v_cost
  where k.id = p_check_id;
  if v_cost > 0 then
    update public.business_audits a set cost_microcents = a.cost_microcents + v_cost where a.id = v_check.audit_id;
  end if;

  -- spec §4.3: pages that show texting (an sms: link or texting words) get a test text, once, from the person who started the audit
  if v_check.check_key = 'booking' and v_status = 'done' and jsonb_typeof(p_result -> 'texting') = 'boolean' and (p_result ->> 'texting')::boolean then
    select format('Audit: send a test text (%s)', left(c.name, 80)) into v_title from public.companies c where c.id = v_audit.company_id;
    insert into public.tasks (client_id, opportunity_id, title, due_at, assignee_user_id)
    select p_client_id, v_audit.opportunity_id, v_title, now(), v_audit.requested_by
    where not exists (select 1 from public.tasks t
                      where t.client_id = p_client_id and t.title = v_title and t.opportunity_id is not distinct from v_audit.opportunity_id);
  end if;
  perform private.business_audit_settle(p_client_id, v_check.audit_id);
end;
$$;

revoke execute on function public.business_audit_claim(text[], int) from public, anon, authenticated;
revoke execute on function public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.business_audit_claim(text[], int) to service_role;
grant execute on function public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------- the cron call

-- Returns the pg_net request id, or null when nothing was called. pg_net sends the request after the transaction commits. The timeout
-- covers a run (AUDIT_BUDGET_MS = 90 s, then the checks in flight; the route's maxDuration is 120 s).
create function private.call_audit_worker() returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select btrim(d.decrypted_secret, E' \t\r\n') into v_url from vault.decrypted_secrets d where d.name = 'audit_worker_url';
  select btrim(d.decrypted_secret, E' \t\r\n') into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000);
end;
$$;
revoke execute on function private.call_audit_worker() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('audit-worker', '* * * * *', 'select private.call_audit_worker()');

-- ---------------------------------------------------------------- Health

create or replace function private.health_check() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_found record;
  v_id bigint;
  v_alerted timestamptz;
  v_keys text[] := '{}';
  v_to record;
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
