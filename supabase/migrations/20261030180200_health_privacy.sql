-- Task R6f-3 (Ruling EN498; task-r6f-2-review.md P1, M1, M2, M3; carry C249): Health privacy and the last R6f-2 review items. Lane 1; no new
-- OB code (next OB063).
--  * P1: Health is Trifecta's own. Health words name clients, so only owners (with MFA) of the platform's own agency
--    (private.platform_settings.own_agency_id) read Health problems (public.is_platform_owner, the policy) and get their alerts (the health
--    check's and the money webhooks'), and only its owners and admins mark one done. Before, any agency's owner did.
--  * M1: a positive reply's full audit with a deal of another company starts without the deal instead of being refused
--    (business_audit_reply_start); it still never lands on another company's deal.
--  * M2: replies_off_at (the owners' alert and the Health problem) only when replies went off on their own: the write carries one of the three
--    replies codes (the daily re-check's new RESEND_REPLY_RECORD_GONE, a refusal's or another holder's), never a person's own Connect.
--  * M3: the C262 Health line is "Gate 2 on <domain>: no first email in 10 business days." (always within 220 characters); the round's wait
--    words lead its what to do.
--  * C249: the send gate (private.send_gate, newest body 20261029141220) refuses any email to a prospect who is no customer and has booked no
--    call (private.outreach_answered_only) that is not the prospecting engine's own: a workflow's email step or the engine's own send too, in
--    OB053's words, with a task. A person's own was refused already (message_begin's own check, unchanged).
-- Fix round (task-r6f-3-review.md; Rulings EN502, EN503):
--  * I1: a demo agency is never the platform's own for Health (private.platform_agency_id): locally the demo seed makes it the own one
--    (EN434), and then nobody reads Health or app errors, marks a problem done or gets an alert. Prospecting still reads own_agency_id itself.
--  * M2: app errors are read by the platform's own agency's owners only (app_errors_select), as HQ already showed them.
--  * M7: a problem counts as alerted only once an alert went (private.health_alert), so one opened while nobody could be told alerts on the
--    next health check once someone can; none twice.
--  * M1 (accepted): public.outreach_attention shows open Health words to any member (with MFA) of Trifecta's own account, not only its
--    owners. Acceptable: it reads only the problems of that account's own domains, mailboxes and light checks and the platform's imports,
--    whose words name no client (health_privacy.test.sql pins those kinds).
--  * EN503: C249 holds for the email a person or a workflow starts; a system email that the prospect's own action or a sales step starts
--    (a signing email, the engine's invoice send, a run the contact's own form or a booking event started) still goes (last section).
-- Re-created from their newest bodies (grants restated, same signatures, so no overloads): public.webhook_failure_record,
-- public.health_problem_done, private.health_check, public.business_audit_reply_start, private.resend_replies_set, private.send_gate,
-- public.message_begin, public.engine_begin, public.signing_message_begin. New: private.platform_agency_id, private.health_alert.

-- ---------------------------------------------------------------- P1: Health is Trifecta's own

-- The platform's own agency as Health knows it (private.platform_settings.own_agency_id: Trifecta's), or null while it is null or names a
-- demo agency (fix round, EN502 I1: locally the demo seed makes the demo agency the own one, EN434, and a demo login must never read
-- another agency's client names). Prospecting is not Health: private.is_trifecta_account reads own_agency_id itself, a demo agency too.
create function private.platform_agency_id() returns bigint
language sql stable set search_path = ''
as $$
  select a.id from private.platform_settings s join public.agencies a on a.id = s.own_agency_id and not a.is_demo;
$$;
revoke execute on function private.platform_agency_id() from public, anon, authenticated, service_role;

-- Whether the caller is an owner (with MFA) of the platform's own agency (nobody while there is none). Health's and Errors' policies read
-- it, and Agency HQ asks it before it shows System health.
create function public.is_platform_owner() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.agency_ids_with_role(array['owner']) x where x = private.platform_agency_id());
$$;
revoke execute on function public.is_platform_owner() from public, anon, authenticated, service_role;
grant execute on function public.is_platform_owner() to authenticated; -- the policy runs as the caller

drop policy health_problems_select on public.health_problems;
create policy health_problems_select on public.health_problems for select to authenticated using ((select public.is_platform_owner()));
comment on table public.health_problems is
  'Health problems found by the health-check job (Task 89): one open row per problem until the check stops finding it. Owners of the platform''s own agency read it (R6f-3).';

-- fix round (EN502 M2): app errors too (no personal data, but the platform's: HQ shows them with System health)
drop policy app_errors_select on public.app_errors;
create policy app_errors_select on public.app_errors for select to authenticated using ((select public.is_platform_owner()));
comment on table public.app_errors is
  'Server and browser errors, no personal data (Task 89). Written only by app_error_record; read by the platform''s own agency''s owners on Agency HQ (R6f-3).';

-- A Health problem's alert: one for each owner of the platform's own agency once it chose its alert client (Task 82's channel), each once
-- (its key). Fix round (EN502 M7): the problem counts as alerted only once an alert went, so one opened while nobody could be told (no own
-- agency, a demo one, no alert client, fix round 2 (EN504 R2): an alert client in Deleted, which notification_add skips) stays unalerted,
-- and the health check tries every such problem again.
create function private.health_alert(p_id bigint) returns void
language plpgsql set search_path = ''
as $$
declare
  v_words text := (select h.words from public.health_problems h where h.id = p_id);
  v_to record;
  v_sent boolean := false;
begin
  for v_to in
    select a.alert_client_id, m.user_id from public.agencies a join public.agency_members m on m.agency_id = a.id and m.role = 'owner'
    join public.clients c on c.id = a.alert_client_id and c.deleted_at is null
    where a.id = private.platform_agency_id()
  loop
    perform public.notification_add(v_to.alert_client_id, v_to.user_id, 'Health problem: ' || v_words || ' Open Agency HQ for what to do.',
                                    null, 'health:' || p_id || ':' || v_to.user_id); -- per owner (review I1): the step key is per client
    v_sent := true;
  end loop;
  if v_sent then
    update public.health_problems h set alerted_at = now() where h.id = p_id;
  end if;
end;
$$;
revoke execute on function private.health_alert(bigint) from public, anon, authenticated, service_role;

-- Health's alerts (newest body: 20261030034219_outreach_results_health.sql, re-created below with M3) and the money webhooks' alerts
-- (newest body: 20261016033709_webhook_alert_kinds.sql) go only to the owners of the platform's own agency.
create or replace function public.webhook_failure_record(p_provider text, p_client_id bigint, p_event text, p_code text, p_kind text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
  v_client text;
  v_for text;
  v_event text;
  v_code text;
  v_count integer;
  v_key text;
  v_words text;
  v_todo text;
  v_id bigint;
  v_alerted timestamptz;
begin
  if p_provider is null or p_provider not in ('stripe', 'authorize_net', 'twilio', 'resend', 'calendly', 'hooks_in')
     or coalesce(p_code, '') !~ '^[A-Za-z0-9_.-]{1,64}$' or (p_event is not null and p_event !~ '^[A-Za-z0-9_.:-]{1,255}$')
     or (p_kind is not null and p_kind not in ('payment', 'subscription', 'dispute', 'deauthorize', 'other')) then
    raise exception 'not a webhook failure this app records' using errcode = '22023';
  end if;
  v_name := case p_provider when 'stripe' then 'Stripe' when 'authorize_net' then 'Authorize.net' when 'twilio' then 'Twilio'
                            when 'resend' then 'Resend' when 'calendly' then 'Calendly' else 'Incoming' end;
  v_code := regexp_replace(p_code, '^DB_', '');
  -- every one is counted in Errors: one row per provider, code and clock hour [A]
  insert into public.app_errors as e (fingerprint, source, kind, route, name, code)
  values (md5(concat_ws('|', 'webhook', p_provider, p_code, extract(epoch from date_trunc('hour', now()))::bigint)),
          'server', 'webhook',
          '/api/hooks/' || case p_provider when 'authorize_net' then 'authorizenet' when 'hooks_in' then 'in' else p_provider end,
          'WebhookNotRecorded', p_code)
  on conflict (fingerprint) do update set count = e.count + 1, last_at = now()
  returning e.count into v_count;

  if p_provider in ('stripe', 'authorize_net') then
    -- money: one problem per notification, at once, in the words of its kind (R1-m4)
    v_client := (select left(c.name, 80) from public.clients c where c.id = p_client_id);
    v_for := coalesce(v_client, case when p_client_id is null then 'Trifecta''s own account' else 'a client' end);
    v_event := coalesce(left(p_event, 100), 'unknown');
    v_key := 'payment_unrecorded:' || p_provider || '.' || md5(concat_ws('|', coalesce(p_event, p_code), p_client_id));
    v_words := case coalesce(p_kind, 'other')
      when 'payment' then format('A payment notification from %s for %s could not be recorded (code %s).', v_name, v_for, v_code)
      when 'subscription' then format('A subscription update from %s for %s could not be recorded (code %s).', v_name, v_for, v_code)
      when 'dispute' then format('A dispute notice from %s for %s could not be recorded (code %s).', v_name, v_for, v_code)
      when 'deauthorize' then format('A %s disconnect notice for %s could not be recorded (code %s).', v_name, v_for, v_code)
      else format('A notification from %s for %s could not be recorded (code %s).', v_name, v_for, v_code)
    end;
    v_todo := case
      when p_client_id is null then
        format('In Stripe (Trifecta''s own account), Developers, Events, open %s and check the subscription or payment it names against the ' ||
               'app by hand; fix what is missing. Then press Mark done here.', v_event)
      when p_kind = 'payment' then
        format('Open %s, Payments, and check the payment by hand against %s (notification %s): record it if it is missing. ' ||
               'Then press Mark done here.', v_for, v_name, v_event)
      when p_kind = 'subscription' then
        format('Open %s, Payments, and check the subscription by hand against %s (notification %s): change it in the app if it differs. ' ||
               'Then press Mark done here.', v_for, v_name, v_event)
      when p_kind = 'dispute' then
        format('Open the dispute in %s''s own %s account (notification %s) and answer it there before its deadline; the app did not ' ||
               'record it on the payment. Then press Mark done here.', v_for, v_name, v_event)
      when p_kind = 'deauthorize' then
        format('Open %s, Settings, Connections: if the %s card still says Connected, the client disconnected Trifecta in %s (notification %s). ' ||
               'Press Disconnect, then Connect again if the client wants %s. Then press Mark done here.', v_for, v_name, v_name, v_event, v_name)
      else
        format('Open %s, Payments, and check what %s''s notification %s names, by hand. Then press Mark done here.', v_for, v_name, v_event)
    end;
  else
    -- any other provider: a problem only when the same code repeats more than 3 times within the hour [A]
    if v_count <= 3 then
      return;
    end if;
    v_key := 'webhook_repeat:' || p_provider || '.' || p_code;
    v_words := format('%s webhooks could not be saved %s times within an hour, the same way each time (code %s).', v_name, v_count, v_code);
    v_todo := 'The sender was told each one arrived, so it will not send them again, and what they carried was not saved. Send the code ' ||
              'to whoever maintains the app (Errors below lists it as WebhookNotRecorded). Once it is fixed, press Mark done here.';
  end if;

  insert into public.health_problems as h (key, words, todo) values (v_key, left(v_words, 220), left(v_todo, 600))
  on conflict (key) where resolved_at is null do update set seen_at = now(), words = excluded.words
  returning h.id, h.alerted_at into v_id, v_alerted;
  if v_alerted is not null then
    return; -- open already, and alerted
  end if;
  -- the platform's own agency's owners, as the health check alerts (R6f-3 P1; fix round EN502 I1, M7: private.health_alert)
  perform private.health_alert(v_id);
end;
$$;
revoke execute on function public.webhook_failure_record(text, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.webhook_failure_record(text, bigint, text, text, text) to service_role;

-- Mark done (newest body: 20261016023446_webhook_failure_alerts.sql): an owner or admin (with MFA) of the platform's own agency only.
create or replace function public.health_problem_done(p_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := (select x from private.agency_ids_with_role(array['owner', 'admin']) x where x = private.platform_agency_id());
  v_key text;
begin
  if v_agency is null then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
  perform set_config('app.health_problem_done', 'on', true);
  update public.health_problems h set resolved_at = now()
  where h.id = p_id and h.resolved_at is null and split_part(h.key, ':', 1) in ('payment_unrecorded', 'webhook_repeat')
  returning h.key into v_key;
  perform set_config('app.health_problem_done', '', true);
  if v_key is null then
    return false;
  end if;
  perform private.audit(v_agency, null, 'health.problem_done', 'health_problem', p_id::text, null, jsonb_build_object('key', v_key),
                        (select auth.uid()));
  return true;
end;
$$;
revoke execute on function public.health_problem_done(bigint) from public, anon, service_role;
grant execute on function public.health_problem_done(bigint) to authenticated;

-- ---------------------------------------------------------------- Health (newest body: 20261030034219_outreach_results_health.sql)

-- As in 20261030034219, with R6f-3's alerts (P1: the platform's own agency's owners only) and the C262 line's shorter words (M3).
create or replace function private.health_check() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_found record;
  v_id bigint;
  v_alerted timestamptz;
  v_keys text[] := '{}';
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
    union all
    -- Task R6c-3 (spec "Deliverability plan"): an outreach domain with a connected mailbox whose unsubscribe links are not on u.<domain> yet
    -- (they use the app's own address, which filters can read as a mismatch); Trifecta's own account only, never one in Deleted
    select 'links_not_aligned:' || d.id,
           format('Links not aligned yet: unsubscribe links in prospecting email from %s use the app''s own address.', left(d.domain, 100)),
           format('Add the link address u.%s: a CNAME record where the domain is registered, pointing at the app''s hosting, and the same name ', left(d.domain, 100)) ||
           'added to the app''s domains there. Then open Settings, Sending in Trifecta''s own account and select Check again on the domain. ' ||
           'This clears by itself once the link address answers.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.links_aligned_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
      and exists (select 1 from public.sender_mailboxes b where b.client_id = d.client_id and b.domain_id = d.id and b.status = 'connected')
    union all
    -- Task R6c-4 (spec "Deliverability plan": a pause names its reason and needs a person to resume): a paused outreach mailbox of Trifecta's
    -- own account (never one in Deleted); its leads' held emails end after 5 business days
    select 'outreach_paused:' || b.id,
           format('Prospecting email from %s is paused: %s', left(b.address, 100), left(b.paused_reason, 110)),
           'Open Settings, Sending, then Sending today, in Trifecta''s own account. Move the mailbox''s waiting leads to another mailbox on its ' ||
           'domain, or fix the cause and select Resume. Its leads'' held emails end 5 business days after they were held. This clears by itself ' ||
           'once the mailbox is resumed.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    where b.paused_reason is not null and b.paused_kind is distinct from 'gate_stop' and b.status = 'connected' and c.deleted_at is null
      and private.is_trifecta_account(c.id)
    union all
    -- Task R6c-4 (EN463 D3, EN465 N2): gate 1 stopped the domain (keyed on the domain, whatever its mailboxes' state); an owner keeps or
    -- retires it within 14 days
    select 'outreach_gate_stop:' || d.id,
           format('Gate 1 stopped prospecting email from %s. An owner decides by %s whether to keep or retire the domain.', left(d.domain, 100),
                  to_char((d.gate_stopped_at + interval '14 days') at time zone c.timezone, 'Mon FMDD')),
           'Open Settings, Sending, then Sending today, in Trifecta''s own account to see what failed. An owner selects Keep this domain (gate 1 ' ||
           'is judged again on the next 200 sends) or Retire this domain (prospecting email from it stays off for good). This clears by itself ' ||
           'once an owner decides.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.gate_stopped_at is not null and d.retired_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
    union all
    -- Task R6d-1 fix round 1 (EN468 Y1): a message in an outreach mailbox the poll could not read 3 times in a row was passed over (its Gmail
    -- id and the failure's code are kept, never its content); open for 7 days [A] after the newest one
    -- (fix round 2, EN470 Z9: the date is when the message was passed over; the message itself came before then)
    select 'outreach_skipped:' || b.id,
           format('A message in %s could not be read 3 times in a row and was passed over on %s, so it was not checked for a stop request or a bounce.',
                  left(b.address, 100), to_char(f.at at time zone c.timezone, 'Mon FMDD')),
           'Open the mailbox in Gmail and read by hand the replies that came before then and are not on the Replies board. A request to stop ' ||
           'there needs Do not contact on its lead in Prospecting; a bounce needs nothing. This clears by itself 7 days after the message was ' ||
           'passed over.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    cross join lateral (select max(x.skipped_at) as at from private.outreach_poll_failures x where x.client_id = b.client_id and x.mailbox_id = b.id) f
    where f.at > now() - interval '7 days' and c.deleted_at is null and private.is_trifecta_account(c.id)
    union all
    -- EN472 W3: an outreach mailbox the send gate has held more than 2 hours [A]: its polls failing (the hold begins 30 minutes in: OB015), or
    -- the mail it missed still being read (OB052); it clears by itself once the mailbox is read
    select 'outreach_held:' || b.id,
           format('%s has been held from sending for more than 2 hours: %s.', left(b.address, 100),
                  case when x.failing then 'its mail could not be read since ' || to_char(b.poll_failing_since at time zone c.timezone, 'Mon FMDD, FMHH12:MI AM')
                       else 'it is still reading the mail it missed' end),
           case when x.failing
             then 'Open Settings, Sending, in Trifecta''s own account. The poll tries again every minute, and the mailbox sends again by itself once a read ' ||
                  'works; if it says Broken: reconnect, reconnect it. This clears by itself once the mailbox is read.'
             else 'Nothing to do yet: the poll reads the missed mail (up to 30 days back) a page at a time, and the mailbox sends again by itself once it ' ||
                  'is read. If this lasts a day, check the mailbox on Settings, Sending. This clears by itself once the missed mail is read.' end
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    cross join lateral (select coalesce(b.poll_failing_since <= now() - interval '150 minutes', false) as failing) x
    where b.status = 'connected' and b.readable and c.deleted_at is null and private.is_trifecta_account(c.id)
      and (x.failing or b.backlog_since <= now() - interval '2 hours')
    union all
    -- Task R6e-1 (spec "HQ tile and Health"): an outreach mailbox we cannot read (its polls failed for 30 minutes), so it sends nothing
    select 'outreach_broken:' || b.id,
           format('We can''t read %s, so prospecting email from it is held: bounces and stop replies arrive there.', left(b.address, 100)),
           'Open Settings, Sending in Trifecta''s own account and reconnect the mailbox (usually it needs signing in again). Move its waiting ' ||
           'leads on Sending today meanwhile. This clears by itself once the mailbox is read again.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    where b.status = 'connected' and not b.readable and c.deleted_at is null and private.is_trifecta_account(c.id)
    union all
    -- Task R6e-1: an outreach domain whose records passed before and fail now (its mailboxes pause for it), not retired
    select 'outreach_dns:' || d.id,
           format('The records of %s stopped passing, so prospecting email from it is paused.', left(d.domain, 100)),
           'Open Settings, Sending in Trifecta''s own account and select Check again on the domain: it names the record that fails. Fix it ' ||
           'where the domain is registered. This clears by itself once its records pass.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.status = 'failing' and d.passed_at is not null and d.retired_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
      and exists (select 1 from public.sender_mailboxes b where b.client_id = d.client_id and b.domain_id = d.id and b.status = 'connected')
    union all
    -- Task R6e-1: replies to a readable outreach mailbox not checked for more than an hour [A] (the poll runs every 5 minutes), once the
    -- outreach worker's address is in Vault; a failing poll is outreach_held's
    select 'outreach_poll_silent:' || b.id,
           format('Replies to %s have not been checked for more than an hour.', left(b.address, 100)),
           'Check the outreach-worker job and that POST /api/outreach-worker answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ. This clears by itself after the next check.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    where exists (select 1 from vault.secrets s where s.name = 'outreach_worker_url')
      and b.status = 'connected' and b.readable and b.poll_failing_since is null and c.deleted_at is null and private.is_trifecta_account(c.id)
      and coalesce(b.last_poll_at, b.connected_at) < now() - interval '1 hour'
    union all
    -- Task R6e-1: an import of open map data or licence records with a part that failed (it is tried again a day later)
    select 'outreach_import_failed:' || f.source,
           format('The %s import has %s part%s that failed to load, the last on %s.',
                  case f.source when 'overture' then 'open map data' when 'dbpr_construction' then 'Florida construction licence records'
                                when 'dbpr_electrical' then 'Florida electrical licence records' else 'Texas licence records' end,
                  f.n, case when f.n = 1 then '' else 's' end, to_char(f.at at time zone 'UTC', 'Mon FMDD')),
           'Nothing to do at first: a failed part is tried again a day later. If this stays for two days, read the import job''s failure codes ' ||
           'in Vercel''s logs (outreach-worker, "import chunk failed") and ask for help. This clears by itself once every part loads.'
    from (select x.source, count(*) as n, max(x.updated_at) as at from private.import_chunks x where x.status = 'failed' group by x.source) f
    union all
    -- Task R6e-1: light site checks of prospecting leads still running more than 2 hours [A] after they started (never a demo agency's)
    select 'outreach_light_stuck:' || c.id,
           format('%s light site check%s of prospecting leads %s been running for more than 2 hours.', s.n, case when s.n = 1 then '' else 's' end,
                  case when s.n = 1 then 'has' else 'have' end),
           'Check that the audit-worker and outreach-worker jobs run and that POST /api/audit-worker and /api/outreach-worker answer 200 in ' ||
           'Vercel''s logs (docs/go-live.md section 3). The leads wait meanwhile. This clears by itself once the checks finish.'
    from public.clients c join public.agencies g on g.id = c.agency_id
    cross join lateral (select count(*) as n from public.outbound_leads l join public.business_audits a on a.client_id = l.client_id and a.id = l.audit_id
                        where l.client_id = c.id and l.state = 'finding' and a.mode = 'light' and a.status = 'running'
                          and a.started_at < now() - interval '2 hours') s
    where s.n > 0 and c.deleted_at is null and not g.is_demo and private.is_trifecta_account(c.id)
    union all
    -- Task R6e-1 (C233): gate 2 failed on an outreach domain and waits for an owner's choice
    select 'outreach_gate_choice:' || d.id,
           format('Gate 2 failed for %s: its runs hold at their cap until an owner chooses what happens next.', left(d.domain, 100)),
           'Open Sending today in Trifecta''s own account. An owner chooses: change the offer and send another 1,000, strength 4 for the next ' ||
           '200 sends, or stop email on the domain. This clears by itself once an owner chooses.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.retired_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
      and exists (select 1 from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2 and g.result = 'fail'
                  and g.choice is null)
    union all
    -- Task R6f-2 (carry C260): a client's Resend replies went off (the daily re-check found the record gone, Check again or Connect was
    -- refused, or another client of the agency reads that domain's replies now) and are not back; never a client in Deleted
    select 'resend_replies_off:' || k.id,
           format('Replies to %s''s email are no longer read (since %s): %s.', left(k.name, 80),
                  to_char(c.replies_off_at at time zone coalesce(nullif(k.timezone, ''), 'UTC'), 'Mon FMDD'), private.resend_replies_off_words(c.last_error_code)),
           'Open the client, Settings, Connections, the Resend card, and press Check again: it shows the record for replies to add at the domain host, ' ||
           'or says why replies are read in another business''s account. Until then the client''s email goes out with no reply address, so replies go to ' ||
           'its From address. This clears by itself once replies are read again.'
    from public.connections c join public.clients k on k.id = c.client_id
    where c.provider = 'resend' and c.replies_off_at is not null and k.deleted_at is null -- null again once receiving is back (its trigger)
    union all
    -- Task R6f-2 (carry C262): a later gate 2 round (opened by an owner's new-offer or strength 4 choice) still waiting, with no first email in
    -- it for 10 business days [A] in the account's zone: since the choice, else since its newest first email (a lead's step 1 email from the
    -- domain's mailboxes after the choice; a strength 4 lead's in the strength 4 round), with what it waits for (roundWaitWords' words, gates.ts).
    -- R6f-3 (M3): short fixed words, so the line always fits Health's 220 characters (the domain up to 100: 147 at most); what the round waits
    -- for leads what to do (600 allows it)
    select 'outreach_round_stalled:' || x.domain_id,
           format('Gate 2 on %s: no first email in 10 business days.', left(x.domain, 100)),
           case when x.opened_by = 'strength_4'
                then format('This round waits for strength 4 leads: %s ready. A person''s call or seen reviews makes one. ', to_char(x.ready, 'FM999,999,990'))
                else format('This round waits for first emails written without the old offer: %s lead%s ready. Each one approved and sent counts. ',
                            to_char(x.ready, 'FM999,999,990'), case when x.ready = 1 then '' else 's' end) end ||
           'Open Sending today in Trifecta''s own account: approve and send first emails to the ready leads (for strength 4, a person''s call or ' ||
           'seen reviews makes a lead strength 4), or an owner chooses Stop email on the domain. This clears by itself once a first email goes in ' ||
           'this round or the round is decided.'
    from (
      select d.id as domain_id, d.domain, o.opened_by, coalesce(nullif(c.timezone, ''), 'UTC') as zone,
             coalesce((select max(m.created_at) from public.messages m
                       join public.sender_mailboxes b on b.client_id = m.client_id and b.id = m.mailbox_id and b.domain_id = d.id
                       join public.outreach_checks k on k.client_id = m.client_id and k.id = m.check_id and k.kind = 'draft' and k.step = 1
                       join public.outbound_leads l on l.client_id = k.client_id and l.id = k.lead_id
                       where m.client_id = d.client_id and m.purpose = 'outreach' and m.direction = 'out'
                         and m.status in ('sent', 'delivered', 'undelivered', 'unknown') and m.created_at > o.chosen_at
                         and (o.opened_by <> 'strength_4' or coalesce(l.strength, 0) >= 4)), o.chosen_at) as since,
             -- the leads that could fill it, as HQ counts them (outreach_attention's rounds): Ready or approved and not yet released
             (select count(*) from public.outbound_leads l join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id
              where l.client_id = d.client_id and r.kind = 'prospecting' and l.state in ('ready', 'approved') and l.released_at is null
                and (o.opened_by <> 'strength_4' or coalesce(l.strength, 0) >= 4)) as ready
      from public.sender_domains d join public.clients c on c.id = d.client_id
      cross join lateral (select g.choice as opened_by, g.chosen_at, g.round + 1 as opened from public.outreach_gates g
                          where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2 and g.choice in ('new_offer', 'strength_4')
                          order by g.round desc limit 1) o
      where d.retired_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
        and not exists (select 1 from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2 and g.round >= o.opened
                        and g.decided_at is not null)) x
    where private.add_business_days((x.since at time zone x.zone)::date, 10) <= (now() at time zone x.zone)::date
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
    -- one alert per newly opened problem, for each owner of the platform's own agency (R6f-3 P1: Health is Trifecta's own; fix round EN502
    -- I1, M7: private.health_alert, which marks it alerted only once one went, so a problem found while nobody could be told alerts here later)
    perform private.health_alert(v_id);
  end loop;
  -- fix round (EN502 M7): and a problem only a person closes (a money webhook's, a repeating webhook's: webhook_failure_record) that opened
  -- while nobody could be told
  perform private.health_alert(h.id) from public.health_problems h
  where h.resolved_at is null and h.alerted_at is null and split_part(h.key, ':', 1) in ('payment_unrecorded', 'webhook_repeat');
  update public.health_problems h set resolved_at = now() where h.resolved_at is null and h.key <> all (v_keys);
  return cardinality(v_keys);
end;
$$;
revoke execute on function private.health_check() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M1: the reply's audit with a deal of another company (newest body: 20261030034219)

-- As in 20261030034219_outreach_results_health.sql, except that a deal which is not the company's own in this client (a person moved it to
-- another company) is left off instead of refused (23503 stopped the audit altogether): the audit starts with no deal, as before C246, and
-- never lands on another company's deal. Same signature, so no overload.
create or replace function public.business_audit_reply_start(p_client_id bigint, p_company_id bigint, p_owner_user_id uuid, p_opportunity_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_pack text;
  v_city text;
  v_deal bigint;
begin
  if p_owner_user_id is null or p_client_id not in (select private.client_ids_of(p_owner_user_id)) then
    raise exception 'You do not have access to this client.' using errcode = '42501';
  end if;
  -- R6f-3 (M1): the deal only when it is the company's own in this client; another one starts the audit without a deal, as before C246
  select o.id into v_deal from public.opportunities o where o.client_id = p_client_id and o.id = p_opportunity_id and o.company_id = p_company_id;
  select a.url, a.pack_key, a.city into v_url, v_pack, v_city from public.business_audits a
  where a.client_id = p_client_id and a.company_id = p_company_id order by a.started_at desc, a.id desc limit 1;
  if v_url is null then
    select 'https://' || c.domain into v_url from public.companies c where c.id = p_company_id and c.client_id = p_client_id;
  end if;
  return private.business_audit_start_impl(p_client_id, v_url, p_company_id, null, v_deal, v_pack, null, v_city, false, 'full', p_owner_user_id, true);
end;
$$;
revoke execute on function public.business_audit_reply_start(bigint, bigint, uuid, bigint) from public, anon, authenticated;
grant execute on function public.business_audit_reply_start(bigint, bigint, uuid, bigint) to service_role;

-- ---------------------------------------------------------------- M2: replies off only on their own (newest body: 20261030034219)

-- As in 20261030034219_outreach_results_health.sql, except that the time is set only when replies went off on their own: the write that drops
-- receiving carries one of the three replies codes, the daily re-check's (RESEND_REPLY_RECORD_GONE, new: the record for replies is gone), a
-- refusal's (RESEND_REPLY_DOMAIN_REFUSED) or another holder's (RESEND_REPLIES_ELSEWHERE). A person's own Connect to a new sending domain writes
-- no code until Check again finds the new record, so it alerts nobody and opens no Health problem. The trigger is unchanged.
create or replace function private.resend_replies_set() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.provider <> 'resend' then
    return new;
  end if;
  if 'receiving' = any (new.scopes) then
    new.replies_off_at := null;
  elsif tg_op = 'UPDATE' and 'receiving' = any (old.scopes)
        and new.last_error_code in ('RESEND_REPLY_RECORD_GONE', 'RESEND_REPLY_DOMAIN_REFUSED', 'RESEND_REPLIES_ELSEWHERE') then
    new.replies_off_at := clock_timestamp();
  end if;
  return new;
end;
$$;
revoke execute on function private.resend_replies_set() from public, anon, authenticated, service_role;
comment on column public.connections.replies_off_at is
  'Task R6f-2 (C260): when this Resend connection''s replies went off on their own (receiving left scopes with a replies code: the daily re-check, a refusal or another holder; R6f-3 M2); null while on or never on. Written only by private.resend_replies_set.';

-- ---------------------------------------------------------------- C249: OB053 for every sender (newest body: 20261029141220)

-- As in 20261029141220_outreach_send_later.sql, with step 4c: the OB053 rule for any email to a prospect that is not the prospecting
-- engine's own, but a system email (fix round, EN503: p_outreach {"system": true} for any other purpose, below).
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz, p_outreach jsonb) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  c_modes constant text[] := array['off', 'by_hand', 'automatic'];
  v_sms boolean := p_channel = 'sms';
  v_s public.messaging_settings;
  v_phone text;
  v_email text;
  v_zone text;
  v_first boolean;
  v_consent text;
  v_until timestamptz;
  v_marketing int;
  v_marketing_oldest timestamptz;
  v_texts int;
  v_texts_oldest timestamptz;
  v_chase_oldest timestamptz;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_run public.outbound_runs;
  v_box public.sender_mailboxes;
  v_domain public.sender_domains;
  v_site text;
  v_mode text;
  v_day timestamptz;
  v_prefix text;
  v_suffix text;
  v_rest text;
  v_at int;
  v_link text;
  v_read text;
  v_reply public.messages;
  v_thread text;
  v_booking text;
  v_wait date;
begin
  if p_client_id is null or p_contact_id is null or p_at is null or p_channel is null or p_channel not in ('sms', 'email', 'voice')
     or p_purpose is null or p_purpose not in ('marketing', 'transactional', 'outreach') then
    raise exception 'not a customer message' using errcode = '22023';
  end if;
  select k.phone, k.timezone, k.email into strict v_phone, v_zone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id;
  select * into v_s from public.messaging_settings m where m.client_id = p_client_id;

  -- ---------------------------------------------------------------- Task R6c-3: the outreach branch, in the spec's order
  if p_purpose = 'outreach' then
    if p_channel <> 'email' or jsonb_typeof(p_outreach) is distinct from 'object' then
      raise exception 'outreach is an email with its check and mailbox' using errcode = '22023'; -- a gate error: held, then blocked
    end if;
    select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_outreach ->> 'check_id')::bigint;
    select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = v_lead.run_id;
    select * into v_box from public.sender_mailboxes b where b.client_id = p_client_id and b.id = (p_outreach ->> 'mailbox_id')::bigint;
    select * into v_domain from public.sender_domains d where d.client_id = p_client_id and d.id = v_box.domain_id;
    select k.domain into v_site from public.companies k where k.client_id = p_client_id and k.id = v_lead.company_id;
    -- 1 holds: Stop all (EN428 C7), then the counsel holds
    if coalesce(v_s.outreach_stopped, false) then
      return private.gate_result('hold', 'OUTREACH_STOPPED', p_at + interval '1 hour', null, false);
    end if;
    if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(v_run.workflow_id), false) then
      return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', false);
    end if;
    -- 2 Do not disturb for email
    if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = 'email') then
      return private.gate_result('block', 'DND', null, 'none', false);
    end if;
    -- 3 a revoked email consent, of either purpose (its newest row); no consent row at all does not block outreach
    if exists (select 1 from (select distinct on (c.purpose) c.status from public.consents c
                              where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = 'email'
                              order by c.purpose, c.captured_at desc, c.id desc) n
               where n.status = 'revoked') then
      return private.gate_result('block', 'OPTED_OUT', null, 'none', false);
    end if;
    -- 4 an address to send to, its bounces, and the outreach blocks (address, its domain; the client's and the platform's)
    if v_email is null then
      return private.gate_result('block', 'NO_EMAIL', null, 'task', false);
    end if;
    if exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
      return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', false);
    end if;
    -- (fix round 1, EN457 M2: and the business's own website domain, "Do not contact this business")
    if private.outreach_blocked(p_client_id, v_email, v_site, null) is not null then
      return private.gate_result('block', 'OUTREACH_BLOCKED', null, 'none', false);
    end if;
    -- Task R6c-4 fix round 3 (EN466 P1): a lead's first email waits while its address source is stopped (released before the stop or
    -- not): a hold that retries, so C226 ends it after 5 business days unless an owner or admin lifts the stop first
    if exists (select 1 from public.outreach_source_stops s where s.client_id = p_client_id
               and s.address_source = coalesce(v_lead.address_source, 'unknown') and s.lifted_at is null)
       and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.purpose = 'outreach'
                       and m.direction = 'out' and m.status = any (c_counted)) then
      return private.gate_result('hold', 'OB049', p_at + interval '1 hour', null, false);
    end if;
    -- Task R6d-2 (carry C227): an answer goes only to a reply from this contact, from the mailbox that received it, in the Gmail thread of
    -- the send that reply answered (private.outreach_answer_thread), and its booking link is on the app's own address, an unused, unexpired
    -- one-time link of the run's calendar made for this contact
    if v_check.kind = 'answer' then
      select * into v_reply from public.messages m where m.client_id = p_client_id and m.id = v_check.reply_message_id;
      v_thread := private.outreach_answer_thread(p_client_id, v_reply.id);
      if v_reply.direction is distinct from 'in' or v_reply.contact_id is distinct from p_contact_id or v_reply.mailbox_id is distinct from v_box.id
         or v_thread is null or (p_outreach ->> 'thread_id') is distinct from v_thread then
        return private.gate_result('block', 'OUTREACH_ANSWER', null, 'task', false);
      end if;
      -- Task R6f-1 (carry C248): and only to the address that wrote it (its sender's hash, kept with the reply). Fix round (EN491 M4): a reply
      -- someone else at the business wrote (the contact's address is still the one the email it answers went to) is OB062; an address edited
      -- since, or a reply whose sender was not kept, OB059
      if not exists (select 1 from private.outreach_reply_origin o where o.client_id = p_client_id and o.message_id = v_reply.id
                     and o.email_sha256 = private.email_hash(private.email_canonical(v_email))) then
        return private.gate_result('block',
          case when exists (select 1 from private.outreach_reply_origin o where o.client_id = p_client_id and o.message_id = v_reply.id and o.email_sha256 is not null)
                    and private.email_hash(private.email_canonical(v_email))
                        = (select private.outreach_send_address(s) from public.messages s where s.client_id = p_client_id and s.id = v_reply.answered_id)
               then 'OB062' else 'OB059' end, null, 'task', false);
      end if;
      v_booking := substring(p_outreach ->> 'booking_link' from '/b/t/([A-Za-z0-9_-]{43})$');
      if p_outreach ->> 'booking_link' is not null
         and (v_booking is null
              or (p_outreach ->> 'booking_link') is distinct from (select ps.app_origin from private.platform_settings ps) || '/b/t/' || v_booking
              or not exists (select 1 from private.booking_once o
                             where o.client_id = p_client_id and o.contact_id = p_contact_id and o.calendar_id = v_run.calendar_id and o.used_at is null
                               and o.expires_at > p_at and o.token_hash = sha256(convert_to(v_booking, 'UTF8')))) then
        return private.gate_result('block', 'OUTREACH_ANSWER', null, 'task', false);
      end if;
    end if;
    -- Task R6d-2 (carry C236): a first email or an answer waits while a fact it quotes is no longer on its lead's sheet (a finding measured
    -- more than 30 days ago or no longer open, an expired fact), by R6b-4's one rule; a lead held so long ends after 5 business days (C226)
    if (v_check.step = 1 or v_check.kind = 'answer')
       and exists (select 1 from private.outreach_facts_not_current(p_client_id, v_check.lead_id, v_check.structure)) then
      return private.gate_result('hold', 'OB033', p_at + interval '1 day', null, false);
    end if;
    -- Task R6d-2 (R6d-1 not built 3): a follow-up waits until the day after the one the contact's newest reply asked us to wait until (an
    -- out-of-office return, a "not now" date, or the default when no date could be read: outreach_reply_wait). Task R6f-1 (C252): read by
    -- private.outreach_wait_of, which a new reply compares to wake the follow-ups held for it
    v_wait := private.outreach_wait_of(p_client_id, p_contact_id);
    if v_check.kind = 'draft' and v_wait is not null then
      v_until := (v_wait + 1)::timestamp at time zone coalesce(v_zone, (select c.timezone from public.clients c where c.id = p_client_id));
      if v_until > p_at then
        return private.gate_result('hold', 'OB054', v_until, null, false);
      end if;
    end if;
    -- 5 the mode: the account's is a ceiling over the run's (Screen decision 6); by hand, the person who pressed Send for this email. Task
    -- R6d-2: an answer is always by hand, whatever the mode (it answers a person who wrote to us: Phone first still answers them)
    if v_check.kind = 'answer' then
      if v_check.sent_by is null or (p_outreach ->> 'user_id') is distinct from v_check.sent_by::text then
        return private.gate_result('hold', 'WAITING_FOR_SEND', p_at + interval '1 day', null, false);
      end if;
    else
      v_mode := c_modes[least(coalesce(array_position(c_modes, v_s.outreach_email_mode), 2), coalesce(array_position(c_modes, v_run.email_mode), 1))];
      if v_mode = 'off' then
        return private.gate_result('hold', 'OB015', p_at + interval '1 day', null, false);
      end if;
      if v_mode = 'by_hand' and (v_check.sent_by is null or (p_outreach ->> 'user_id') is distinct from v_check.sent_by::text) then
        return private.gate_result('hold', 'WAITING_FOR_SEND', p_at + interval '1 day', null, false);
      end if;
    end if;
    -- 6 a mailbox the app can read (OB015), not paused (OB011, EN428 C32); R6d-1 fix round 2 (EN470 Z6): and whose poll has not failed for
    -- the last 30 minutes (OB015); (Z5, fix round 1's review Y11) once the poll read the mail it missed (a reconnect's or an out-of-date
    -- cursor's: OB052)
    if v_box.id is null or v_box.status <> 'connected' or not v_box.readable or v_box.poll_failing_since <= p_at - interval '30 minutes' then
      return private.gate_result('hold', 'OB015', p_at + interval '1 hour', null, false);
    end if;
    if v_box.backlog_pending then
      return private.gate_result('hold', 'OB052', p_at + interval '1 hour', null, false);
    end if;
    if v_box.paused_reason is not null then -- fix round 1 (EN457 M3): with the pause's reason
      return private.gate_result('hold', 'OB011', p_at + interval '1 hour', null, false) || jsonb_build_object('detail', jsonb_build_object('reason', v_box.paused_reason));
    end if;
    -- 7 closed days, then the window in the lead's zone (the account's when the contact has none)
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, false);
    end if;
    v_until := private.outreach_window_opens(p_at, coalesce(v_zone, (select c.timezone from public.clients c where c.id = p_client_id)));
    if v_until is not null then
      return private.gate_result('hold', 'OUTREACH_WINDOW', v_until, null, false);
    end if;
    -- 8 the three caps, under the lock. Task R6d-2 (Screen decision 7): an answer counts in the mailbox's day (it is an outreach message)
    -- but is never held by the caps; cold sends yield to it
    v_day := private.outreach_day(p_client_id, p_at);
    if v_check.kind is distinct from 'answer' and not public.sender_mailbox_take(v_box.id, p_at) then
      return private.gate_result('hold', 'OUTREACH_CAP', v_day + interval '1 day', null, false);
    end if;
    -- 9 the content: one recipient; no same-day duplicate from this mailbox; the sender the draft was written for (C225); the exact footer
    -- with this message's token (C217); no "Re:" on a first message
    if coalesce((p_outreach ->> 'extra')::boolean, true) or v_email ~ '[,;<>[:space:]]' then
      return private.gate_result('block', 'OUTREACH_RECIPIENTS', null, 'task', false);
    end if;
    if exists (select 1 from public.messages m
               where m.client_id = p_client_id and m.mailbox_id = v_box.id and m.purpose = 'outreach' and m.direction = 'out'
                 and m.status = any (c_counted) and m.content_sha256 = v_check.content_sha256 and m.created_at >= v_day) then
      return private.gate_result('hold', 'OUTREACH_DUPLICATE', v_day + interval '1 day', null, false);
    end if;
    if v_box.person_id is distinct from v_check.sender_id
       or exists (select 1 from jsonb_path_query(v_check.structure, '$.**.slots[*] ? (@.name == "sender_first_name")') s
                  where s ->> 'value' is distinct from v_box.first_name) then
      return private.gate_result('block', 'OB029', null, 'task', false);
    end if;
    -- the footer, exactly (spec "Footer"; EN424): the mailbox's person, the check's company_name, the account's postal address, the lead's
    -- site, the day we read it (fix round 1, EN457 M1: the newest site-read finding of the lead's company, its day in New York as the fact
    -- sheet dates it, written as the renderer writes it), and this message's own link: on u.<domain> once that alias answered, else on the
    -- app's own origin (EN457 M1). Task R6d-2 fix round 2 (EN482 R1): an answer names the newest read whatever its age, so a reply answered
    -- weeks after its site was read still says the day we looked (the facts it quotes still go through OB033 above)
    -- ponytail: the site checks are src/lib/business-audit/checks.ts LIGHT_CHECKS, copied (the integration send test fails if they part)
    select to_char((max(f.measured_at) at time zone 'America/New_York')::date, 'Mon FMDD, YYYY') into v_read
    from private.business_audit_findings_v2(p_client_id, v_lead.company_id) f
    where (not f.stale or v_check.kind = 'answer') and f.check_key = any (array['speed', 'search', 'booking', 'tools', 'offers', 'basics', 'industry']);
    v_prefix := v_box.first_name || ' ' || v_box.last_name || ', ' || v_check.company_name || ', ' || v_s.postal_address
                || '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ' || v_site || ' on ';
    v_suffix := '. Not interested? Reply "stop" or use this link and we will not email you again: ';
    v_rest := substr(p_outreach ->> 'footer', char_length(v_prefix) + 1);
    v_at := coalesce(strpos(v_rest, v_suffix), 0);
    v_link := case when v_at > 0 then substr(v_rest, v_at + char_length(v_suffix)) end;
    if v_prefix is null or left(p_outreach ->> 'footer', char_length(v_prefix)) is distinct from v_prefix or v_at = 0
       or left(v_rest, v_at - 1) is distinct from v_read
       or coalesce(p_outreach ->> 'token', '') !~ '^[A-Za-z0-9_-]{43}$'
       or v_link is distinct from ((case when v_domain.links_aligned_at is not null then 'https://u.' || v_domain.domain
                                         else (select ps.app_origin from private.platform_settings ps) end) || '/u/' || (p_outreach ->> 'token') || '.') then
      return private.gate_result('block', 'OUTREACH_FOOTER', null, 'task', false);
    end if;
    if (p_outreach ->> 'subject') ~* '^\s*(re|fwd?)\s*:'
       and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.purpose = 'outreach'
                                                         and m.direction = 'out' and m.status = any (c_counted)) then
      return private.gate_result('block', 'OUTREACH_RE_FIRST', null, 'task', false);
    end if;
    -- 10 the sending name (EN424)
    if private.outreach_name_restricted(v_check.company_name) then
      return private.gate_result('block', 'OB020', null, 'task', false);
    end if;
    return private.gate_result('send', null, null, null, false);
  end if;

  -- EN189: only a text that went counts as the first one (sent, delivered, demo); one stuck in sending or unknown does not cost the next
  -- text its business name and STOP line. The caps below still count c_counted.
  v_first := not exists (select 1 from public.messages m
                         where m.client_id = p_client_id and m.contact_id = p_contact_id and m.channel = 'sms' and m.direction = 'out'
                           and m.status in ('sent', 'delivered', 'demo'));

  -- 1 (Task 93, EN179: a transactional text in a workflow that only a missed call starts is the missed-call reply and passes; every gate
  -- below still applies to it. Task R4b-1: After a call (call.outcome) is no call trigger here: its texts meet the gates below as any other)
  if v_sms and not (p_purpose = 'transactional' and exists (select 1 from public.workflows w
                                                             where w.id = p_workflow_id and w.client_id = p_client_id
                                                               and cardinality(w.trigger_kinds) > 0 and w.trigger_kinds <@ array['call.missed']))
     and (exists (select 1 from public.workflows w, unnest(w.trigger_kinds) t (kind)
                        where w.id = p_workflow_id and w.client_id = p_client_id and t.kind like 'call.%' and t.kind <> 'call.outcome')
                or exists (select 1 from public.enrollments r
                           where r.client_id = p_client_id and r.workflow_id = p_workflow_id and r.contact_id = p_contact_id and r.from_call
                             and r.status in ('active', 'paused', 'failed'))) then
    return private.gate_result('block', 'TEXT_BACK_BLOCKED', null, 'task', v_first);
  end if;
  -- 2
  if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(p_workflow_id), false) then
    return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', v_first);
  end if;
  -- 2b Do not disturb (Task 28b): the contact's switch for this channel blocks every customer message on it; consents stay as they are
  if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = p_channel) then
    return private.gate_result('block', 'DND', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  -- 2a
  if v_sms and private.status_only_sms(p_client_id) then
    if v_s.sms_provider is distinct from 'ghl' then
      return private.gate_result('block', 'SMS_PROVIDER_NOT_ALLOWED', null, 'email', v_first);
    end if;
    if p_purpose <> 'transactional' or p_content_class is null or p_content_class not in ('status', 'document', 'stip', 'appointment') then
      return private.gate_result('block', 'SMS_CONTENT_CLASS', null, 'email', v_first);
    end if;
    if not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id) then
      return private.gate_result('block', 'SMS_NOT_A_CLIENT', null, 'email', v_first);
    end if;
  end if;
  -- 3 (Ruling EN311: the missed-call reply's consent never counts for a workflow After a call; the exception is one reply)
  select c.status into v_consent
  from public.consents c
  where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = p_channel and c.purpose = p_purpose
    and not (coalesce(c.source, '') = 'missed_call' and exists (select 1 from public.workflows w
                                                   where w.id = p_workflow_id and w.client_id = p_client_id and 'call.outcome' = any (w.trigger_kinds)))
  order by c.captured_at desc, c.id desc
  limit 1;
  if v_consent = 'revoked' then
    return private.gate_result('block', 'OPTED_OUT', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  if v_consent is null and (v_sms or p_purpose = 'marketing') then
    return private.gate_result('block', 'NO_CONSENT', null, case when v_sms then 'email' else 'task' end, v_first);
  end if;
  -- 4 (a text needs a number to check)
  if v_sms and v_phone is null then
    return private.gate_result('block', 'NO_PHONE', null, 'email', v_first);
  end if;
  if v_sms and exists (select 1 from private.sms_suppressions x
                       where x.client_id = p_client_id and x.phone_sha256 = private.phone_hash(v_phone) and x.lifted_at is null) then
    return private.gate_result('block', 'OPTED_OUT', null, 'email', v_first);
  end if;
  -- 4b (Task 58, EN139) an address that bounced for good: no email to it from this client until the contact's address changes
  if p_channel = 'email' and v_email is not null and exists (select 1 from private.email_suppressions x
                                                   where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
    return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', v_first);
  end if;
  -- 4c Task R6f-3 (carry C249): an email to a prospect of Trifecta's own account who is no customer and has booked no call goes only as the
  -- answer on Replies (the prospecting engine's own, above), whoever sends it: a workflow's email step or Auto-pilot too, in OB053's words,
  -- with a task for a person (a person's own is refused before this, by message_begin). Fix round (EN503): but a system email that the
  -- prospect's own action or a sales step starts (p_outreach {"system": true}, which only trusted callers pass: the signing emails, the
  -- engine's invoice send, a run the contact's own form or a booking event started)
  if p_channel = 'email' and (p_outreach -> 'system') is distinct from 'true'::jsonb and private.outreach_answered_only(p_client_id, p_contact_id) then
    return private.gate_result('block', 'OB053', null, 'task', v_first);
  end if;
  -- 5
  if v_sms and not coalesce(v_s.a2p_status = 'approved' and v_s.a2p_provider = v_s.sms_provider, false) then
    return private.gate_result('block', 'A2P_NOT_APPROVED', null, 'email', v_first);
  end if;
  -- 6
  if not coalesce(p_send_anyway, false) then
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, v_first);
    end if;
  end if;
  if v_sms then
    v_until := private.quiet_until(v_zone, v_phone, p_at, v_s);
    if v_until is not null then
      return private.gate_result('hold', 'QUIET_HOURS', v_until, null, v_first);
    end if;
  end if;
  -- 7
  if v_sms or p_kind = 'chase' then
    select count(*) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           min(m.created_at) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           count(*) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.kind = 'chase')
    into v_marketing, v_marketing_oldest, v_texts, v_texts_oldest, v_chase_oldest
    from public.messages m
    where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.status = any (c_counted)
      and m.created_at > p_at - interval '24 hours';
    -- a cap of 0 with nothing counted holds a day at a time
    if v_sms and p_purpose = 'marketing' and v_marketing >= v_s.marketing_sms_per_day then
      return private.gate_result('hold', 'CAP_MARKETING', coalesce(v_marketing_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if v_sms and v_texts >= v_s.sms_per_day then
      return private.gate_result('hold', 'CAP_SMS', coalesce(v_texts_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if p_kind = 'chase' and v_chase_oldest is not null then
      return private.gate_result('hold', 'CAP_CHASE', v_chase_oldest + interval '24 hours', null, v_first);
    end if;
  end if;
  return private.gate_result('send', null, null, null, v_first);
exception
  when sqlstate 'ZN001' then
    return private.gate_result('hold', 'ZONE_NEEDED', p_at + interval '24 hours', 'task', v_first);
  when others then
    return private.gate_result('hold', 'GATE_ERROR', coalesce(p_at, now()) + interval '15 minutes', null, v_first);
end;
$$;
revoke execute on function private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- C249 fix round (EN503): system emails reach a prospect

-- C249 refuses the email a person or a workflow starts; a system email that the prospect's own action or a sales step starts still goes.
-- The send gate reads which one an email is from {"system": true} in its last argument (any purpose but outreach), which only these
-- callers pass, each from what only trusted code sets:
--  * the signing emails (signing_message_begin: the request to sign, its reminders and turns, the signed copy, the cancellation notice; a
--    bulk send's own check, signing_bulk_send, stays as it was: a person reaching many contacts at once);
--  * the engine's invoice send (message_begin, "system": "invoice" from src/lib/payments/send.ts, never with a person or Auto-pilot);
--  * the first customer email of a run that the contact's own form (lead.received: the auto-confirmation) or a booking event
--    (appointment.*: the cancellation confirmation) started (engine_begin, from the run's event and its messages; never from the step's
--    send). Fix round 2 (EN504 R1): only the first; the run's later emails (Speed to lead's follow-ups) are workflow steps again.
-- Re-created from their newest bodies (grants restated, same signatures): public.message_begin (20261029032540),
-- public.engine_begin (20261027064349), public.signing_message_begin (20261013200806).

create or replace function public.message_begin(p_client_id bigint, p_contact_id bigint, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_assist text := p_send ->> 'ai_assist';
  v_request uuid;
  v_user uuid;
  v_phone text;
  v_email text;
  v_gate jsonb;
  v_found public.messages;
  v_message bigint;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_parts text[];
  v_booking text;
  v_system boolean;
begin
  if p_send is null or jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
     or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'outreach') or p_send ->> 'body' is null
     or p_send ->> 'request_id' is null then
    raise exception 'p_send is not a customer message with a request id' using errcode = '22023';
  end if;
  -- Task R6c-1: outreach is email only
  if v_purpose = 'outreach' and v_channel <> 'email' then
    raise exception 'Outreach is sent by email only.' using errcode = '22023';
  end if;
  -- fix round 1 (EN454 M5): an outreach email never goes as send anyway
  if v_purpose = 'outreach' and coalesce((p_send ->> 'send_anyway')::boolean, false) then
    raise exception 'Outreach never goes as send anyway.' using errcode = '22023';
  end if;
  -- Task R4c-2: only Auto-pilot's own send (no member) is marked here, with what it used
  if v_assist is not null and (v_assist <> 'auto' or p_send ->> 'user_id' is not null or coalesce(jsonb_typeof(p_send -> 'ai_sources'), '') <> 'object'
                               or coalesce(p_send ->> 'reply_to', '') !~ '^[0-9]{1,18}$') then
    raise exception 'only Auto-pilot''s own send is marked as it begins, with what it used and the text it answers' using errcode = '22023';
  end if;
  v_request := (p_send ->> 'request_id')::uuid;
  v_user := (p_send ->> 'user_id')::uuid;
  -- R6f-3 fix round (EN503): the engine's own invoice send (src/lib/payments/send.ts, server code) is a system email, which the send gate
  -- lets reach a prospect (C249); never Auto-pilot's (a person's own email to a prospect is refused below, before the gate)
  v_system := coalesce(p_send ->> 'system' = 'invoice', false) and v_assist is null;
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null) then
    raise exception 'The client was not found' using errcode = '23503';
  end if;
  if v_user is not null and p_client_id not in (select private.client_ids_of(v_user)) then
    raise exception 'That person does not work on this client.' using errcode = 'EN001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('send:' || p_contact_id, 0));
  select * into v_found from public.messages m where m.client_id = p_client_id and m.request_id = v_request;
  if found then
    return jsonb_build_object('existing', v_found.status, 'message_id', v_found.id);
  end if;
  -- locked for share to the end of this call: the address the gate checks is the one returned
  select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id for share;
  if not found then
    raise exception 'The contact was not found' using errcode = '23503';
  end if;
  -- Task R6d-2 (R6d-1 concern 5): a person's own email to a prospect of Trifecta's own account who has booked no call goes only as the
  -- answer on Replies, from the outreach mailbox and through its gate
  if v_user is not null and v_channel = 'email' and v_purpose <> 'outreach' and private.outreach_answered_only(p_client_id, p_contact_id) then
    raise exception 'This prospect is answered from Prospecting, Replies.' using errcode = 'OB053';
  end if;
  -- Task R6c-1 (EN428 C4): an outreach email is the text of a passed check of this contact's lead, from a mailbox, with the footer
  if v_purpose = 'outreach' then
    if coalesce(p_send ->> 'check_id', '') ~ '^[1-9][0-9]{0,17}$' then
      select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_send ->> 'check_id')::bigint for share;
      select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    end if;
    -- fix round 1 (EN453, EN454 I1): approved by a person (approved_at; approved_by is set null when a login is removed)
    if v_check.id is null or not v_check.passed or v_check.approved_at is null or v_lead.contact_id is distinct from p_contact_id then
      raise exception 'Outreach needs a passed and approved check of this contact''s lead.' using errcode = 'OB010';
    end if;
    -- the footer is the body's last paragraph; the hash is of the subject, a blank line and the body above it. Task R6d-2: an answer may
    -- carry its one-time booking link as a paragraph of its own just above the footer (made when it is sent, so never checked or stored
    -- in the clear); the gate checks the link
    if v_check.kind = 'answer' then
      v_parts := regexp_match(p_send ->> 'body', '^(.*)\n\n(If it helps to talk it through, pick a time that suits you: (https?://[^[:space:]]+)\. The link works for one booking within 7 days\.)\n\n([^\n]*)$');
      if v_parts is not null then
        v_booking := v_parts[3];
        v_parts := array[v_parts[1], v_parts[4]];
      end if;
    end if;
    v_parts := coalesce(v_parts, regexp_match(p_send ->> 'body', '^(.*)\n\n([^\n]*)$'));
    if v_parts is null or v_check.content_sha256 is distinct from
         encode(sha256(convert_to((p_send ->> 'subject') || E'\n\n' || v_parts[1], 'UTF8')), 'hex') then
      raise exception 'Outreach is sent exactly as checked.' using errcode = 'OB010';
    end if;
    if coalesce(p_send ->> 'mailbox_id', '') !~ '^[1-9][0-9]{0,17}$' then
      raise exception 'Outreach is sent from a mailbox.' using errcode = 'OB010';
    end if;
    -- spec "Footer": "{Person}, {company_name}, {postal address}. This is a sales email from {company_name}. Why you got it: we looked at
    -- {site} on {date}. Not interested? Reply "stop" or use this link and we will not email you again: {link}." (R6c-3 checks its token)
    if v_parts[2] ~ '[[:cntrl:]]' or strpos(v_parts[2], ', ' || v_check.company_name || ', ') < 2
       or strpos(v_parts[2], '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ') = 0
       or v_parts[2] !~ '\. Not interested\? Reply "stop" or use this link and we will not email you again: https?://[^[:space:]]+\.$'
       -- fix round 1 (EN454 M1): the postal address, between the sender line and the sales sentence, is not blank (carry C217: R6c-3
       -- compares the whole footer, the postal address and the site and day included, and checks its words)
       or btrim(split_part(substr(v_parts[2], strpos(v_parts[2], ', ' || v_check.company_name || ', ') + char_length(v_check.company_name) + 4),
                           '. This is a sales email from ', 1)) = '' then
      raise exception 'Outreach ends with the footer.' using errcode = 'OB010';
    end if;
  end if;
  if v_assist = 'auto' and exists (select 1 from public.messages m
                                   where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out'
                                     and m.sent_by is not null and m.id > (p_send ->> 'reply_to')::bigint) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'STAFF_REPLIED');
  end if;
  -- Task R6c-3: the gate's outreach branch reads the outreach email (its check, mailbox, subject, footer and token, who pressed Send); Task
  -- R6d-2: an answer's Gmail thread and booking link
  v_gate := private.send_gate(p_client_id, p_contact_id, v_channel, v_purpose, null, p_send ->> 'kind', p_send ->> 'content_class',
                              coalesce((p_send ->> 'send_anyway')::boolean, false), now(),
                              case when v_purpose = 'outreach' then
                                jsonb_build_object('check_id', v_check.id, 'mailbox_id', (p_send ->> 'mailbox_id')::bigint, 'subject', p_send ->> 'subject',
                                                   'footer', v_parts[2], 'token', p_send ->> 'unsubscribe_token', 'user_id', v_user,
                                                   'extra', p_send ?| array['to', 'cc', 'bcc'], 'thread_id', p_send ->> 'thread_id', 'booking_link', v_booking)
                              when v_system then '{"system": true}'::jsonb
                              end);
  -- the gate checks a text's number (NO_PHONE); an email needs an address too
  if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
    v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    return jsonb_build_object('go', false) || v_gate;
  end if;
  -- Ruling EN363: Auto-pilot never takes the contact's last text of the day (send_gate's CAP_SMS count over 24 hours), so the person it hands
  -- over to can always reply ({go: false, reason: LAST_TEXT})
  if v_assist = 'auto' and v_channel = 'sms'
     and (select count(*) from public.messages m
          where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.channel = 'sms'
            and m.status = any (array['sending', 'sent', 'delivered', 'unknown', 'demo']) and m.created_at > now() - interval '24 hours') + 1
         >= (select s.sms_per_day from public.messaging_settings s where s.client_id = p_client_id) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'LAST_TEXT');
  end if;

  -- the redact_message trigger stores the masked copy (Task 5)
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body, request_id, sent_by,
                               ai_assist, ai_sources, check_id, content_sha256, mailbox_id, address_source)
  values (p_client_id, p_contact_id, v_channel, 'out', v_purpose, p_send ->> 'kind', 'sending', p_send ->> 'provider', p_send ->> 'subject',
          p_send ->> 'body', v_request, v_user, v_assist, case when v_assist is not null then p_send -> 'ai_sources' end,
          v_check.id, v_check.content_sha256, case when v_purpose = 'outreach' then (p_send ->> 'mailbox_id')::bigint end, v_lead.address_source)
  returning id into v_message;
  -- Task R6c-3: the message's unsubscribe link (its token's hash and the block hash of the address it goes to; never expires). The lead is
  -- contacted once the email went (fix round 1, EN457 M10: private.outreach_lead_contacted)
  if v_purpose = 'outreach' and coalesce(p_send ->> 'unsubscribe_token', '') ~ '^[A-Za-z0-9_-]{43}$' then
    insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
    values (sha256(convert_to(p_send ->> 'unsubscribe_token', 'UTF8')), p_client_id, v_message, private.email_hash(private.email_canonical(v_email)));
  end if;
  -- carry C216: a demo agency's outreach is recorded as a demo send, as every demo send is (message_finish's demo path: status demo, sent_at,
  -- the timeline line), and is never handed to a sender: no go and no address
  if v_purpose = 'outreach' and exists (select 1 from public.clients c join public.agencies g on g.id = c.agency_id where c.id = p_client_id and g.is_demo) then
    perform public.message_finish(p_client_id, v_message, 'sent', 'demo', null);
    return jsonb_build_object('go', false, 'decision', 'demo', 'message_id', v_message);
  end if;
  return jsonb_build_object('go', true, 'message_id', v_message, 'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false),
                            'to', to_jsonb(case when v_channel = 'sms' then v_phone else v_email end));
end;
$$;
revoke execute on function public.message_begin(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.message_begin(bigint, bigint, jsonb) to service_role;

create or replace function public.engine_begin(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_node_id text, p_visit_no int,
                                    p_provider text, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  s public.step_runs;
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_users uuid[];
  v_phone text;
  v_email text;
  v_gate jsonb := '{"first_sms": false}';
  v_to jsonb;
  v_step bigint;
  v_message bigint;
  v_begun jsonb;
begin
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  -- an expired lease may be claimed again at any moment: no step begins on it
  if r.id is null or r.node_id is distinct from p_node_id or r.visit_no is distinct from p_visit_no or r.locked_until <= now() then
    return '{"applied": false, "reason": "STALE"}';
  end if;
  if r.visit_no >= 500 then
    return private.engine_loop_pause(r);
  end if;

  select * into s from public.step_runs x where x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no;
  if found then
    return jsonb_build_object('existing', s.status, 'step_run_id', s.id, 'message_id', s.message_id);
  end if;

  if p_send is not null then
    if jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
       or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'internal', 'outreach') or p_send ->> 'body' is null then
      raise exception 'p_send is not a message' using errcode = '22023';
    end if;
    if p_send ? 'tag' and (jsonb_typeof(p_send -> 'tag') <> 'string' or char_length(btrim(p_send ->> 'tag')) not between 1 and 50 or v_purpose = 'internal') then
      raise exception 'a message''s tag is 1 to 50 characters, on a message to a customer' using errcode = '22023';
    end if;
    if v_purpose = 'outreach' then
      -- Task R6c-3: the one way out for prospecting email (message_begin: the check, the footer, the gate); a new request each try, since a
      -- step begins once (its step run) and a freed step's message failed
      if r.contact_id is null or p_send ? 'tag' or p_send ? 'request_id' then
        raise exception 'an outreach email is to the run''s contact, with no tag, and begins with its own request' using errcode = '22023';
      end if;
      v_begun := public.message_begin(r.client_id, r.contact_id, p_send || jsonb_build_object('request_id', gen_random_uuid()));
      if v_begun ->> 'decision' = 'demo' then
        v_to := null; -- recorded as a demo send by message_begin; nothing to hand over
      elsif coalesce((v_begun ->> 'go')::boolean, false) then
        v_message := (v_begun ->> 'message_id')::bigint;
        v_to := v_begun -> 'to';
      else
        return jsonb_build_object('go', false) || (v_begun - 'go');
      end if;
    elsif v_purpose = 'internal' then
      -- a staff notice: no gate and no send lock; members who reach the client only (Task 82 adds texts)
      if v_channel <> 'email' or jsonb_typeof(p_send -> 'to_user_ids') is distinct from 'array' then
        raise exception 'a staff notice is an email to members' using errcode = '22023';
      end if;
      v_users := array(select x::uuid from jsonb_array_elements_text(p_send -> 'to_user_ids') as x);
      if cardinality(v_users) = 0 then
        raise exception 'a staff notice needs a member' using errcode = '22023';
      end if;
      if exists (select 1 from unnest(v_users) as u where r.client_id not in (select private.client_ids_of(u))) then
        raise exception 'That person does not work on this client.' using errcode = 'EN001';
      end if;
      select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb) into v_to
      from auth.users u where u.id = any (v_users) and u.email is not null;
      if jsonb_array_length(v_to) = 0 then
        raise exception 'None of these members has an email address' using errcode = '22023';
      end if;
    else
      if r.contact_id is null then
        raise exception 'A message to a customer needs the run''s contact' using errcode = '23514';
      end if;
      perform pg_advisory_xact_lock(hashtextextended('send:' || r.contact_id, 0));
      -- locked for share to the end of this call: the address the gate checks is the one returned
      select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = r.contact_id for share;
      -- R6f-3 fix round (EN503): a run the contact's own form (lead.received) or a booking event started sends its first customer email (the
      -- auto-confirmation, the cancellation confirmation) as a system email, which the send gate lets reach a prospect (C249): read from the
      -- run's event, which only the engine records, never from the step's send. Fix round 2 (EN504 R1): only while no email of the run to a
      -- customer went (a staff notice does not count, nor a send that did not go, so its retry is still the first)
      v_gate := private.send_gate(r.client_id, r.contact_id, v_channel, v_purpose, r.workflow_id, p_send ->> 'kind', p_send ->> 'content_class',
                                  coalesce((p_send ->> 'send_anyway')::boolean, false), now(),
                                  case when exists (select 1 from private.automation_events e
                                                    where e.id = r.caused_by_event_id and e.client_id = r.client_id and e.contact_id = r.contact_id
                                                      and (e.kind = 'lead.received' or e.kind like 'appointment.%'))
                                            and not exists (select 1 from public.step_runs x join public.messages m on m.id = x.message_id
                                                            where x.client_id = r.client_id and x.enrollment_id = r.id and m.channel = 'email'
                                                              and m.purpose <> 'internal'
                                                              and m.status = any (array['sending', 'sent', 'delivered', 'unknown', 'demo']))
                                       then '{"system": true}'::jsonb end);
      -- the gate checks a text's number (NO_PHONE); an email needs an address too
      if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
        v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
      end if;
      if v_gate ->> 'decision' is distinct from 'send' then
        return jsonb_build_object('go', false) || v_gate;
      end if;
      v_to := to_jsonb(case when v_channel = 'sms' then v_phone else v_email end);
      -- Task 92-8 fix round 1 (review I-1): the step's "tag when it goes" must fit. A contact with 50 tags (the most a contact holds) who
      -- lacks it is held as the gate holds (TAGS_FULL, a day [A] as ZONE_NEEDED, a task for staff): nothing goes, so the ask is never sent
      -- without its "asked" mark. The tag itself is added when the outcome is recorded (engine_finish, review M-1).
      if p_send ? 'tag' and exists (select 1 from public.contacts k
                                    where k.id = r.contact_id and not btrim(p_send ->> 'tag') = any (k.tags) and cardinality(k.tags) >= 50) then
        return jsonb_build_object('go', false, 'decision', 'hold', 'reason', 'TAGS_FULL', 'until', now() + interval '24 hours', 'fallback', 'task');
      end if;
    end if;
  end if;

  insert into public.step_runs (client_id, enrollment_id, node_id, visit_no, status, attempt, provider, lease_until, tag_when_sent)
  values (r.client_id, r.id, r.node_id, r.visit_no, 'started', r.attempt, p_provider, r.locked_until, btrim(p_send ->> 'tag'))
  returning id into v_step;
  if v_purpose = 'outreach' then
    -- Task R6c-3: message_begin wrote the email; it joins this run and step
    if v_message is not null then
      update public.messages m set enrollment_id = r.id, step_run_id = v_step where m.client_id = r.client_id and m.id = v_message;
      update public.step_runs x set message_id = v_message where x.id = v_step;
    end if;
  elsif p_send is not null then
    -- the redact_message trigger stores the masked copy (Task 5)
    insert into public.messages (client_id, contact_id, enrollment_id, step_run_id, channel, direction, purpose, kind, status, provider,
                                 subject, body)
    values (r.client_id, case when v_purpose <> 'internal' then r.contact_id end, r.id, v_step, v_channel, 'out', v_purpose, p_send ->> 'kind',
            'sending', p_provider, p_send ->> 'subject', p_send ->> 'body')
    returning id into v_message;
    update public.step_runs x set message_id = v_message where x.id = v_step;
  end if;
  return jsonb_build_object('go', true, 'step_run_id', v_step, 'message_id', v_message,
                            'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false), 'to', v_to);
end;
$$;
revoke execute on function public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb) from public, anon, authenticated;
grant execute on function public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb) to service_role;

create or replace function public.signing_message_begin(p_client_id bigint, p_signer_id bigint, p_kind text, p_subject text, p_body text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers;
  r public.signing_requests;
  v_gate jsonb;
  v_message bigint;
begin
  if p_kind is null or p_kind not in ('signing_request', 'signing_reminder', 'signing_done', 'signing_turn', 'signing_cancelled') then
    raise exception 'not a signing email' using errcode = '22023';
  end if;
  if p_kind = 'signing_done' then
    select x.* into s from public.signing_signers x join public.signing_requests q on q.id = x.request_id join public.clients c on c.id = x.client_id
    where x.id = p_signer_id and x.client_id = p_client_id and x.status = 'signed' and q.status = 'signed' and c.deleted_at is null;
    if s.id is null then
      raise exception 'This document can no longer be signed.' using errcode = 'SG005';
    end if;
  elsif p_kind = 'signing_cancelled' then
    select x.* into s from public.signing_signers x join public.signing_requests q on q.id = x.request_id join public.clients c on c.id = x.client_id
    where x.id = p_signer_id and x.client_id = p_client_id and q.status in ('declined', 'voided', 'paper_requested') and c.deleted_at is null
      and exists (select 1 from public.signing_events e where e.signer_id = x.id and e.kind in ('sent', 'link_sent'));
    if s.id is null then
      raise exception 'This document can no longer be signed.' using errcode = 'SG005';
    end if;
  else
    s := private.signing_open(p_client_id, p_signer_id);
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id;
  if s.contact_id is not null and s.email is not null then
    perform pg_advisory_xact_lock(hashtextextended('send:' || s.contact_id, 0));
    -- R6f-3 fix round (EN503): a signing email is a system email (a sales step), which the send gate lets reach a prospect (C249)
    v_gate := private.send_gate(p_client_id, s.contact_id, 'email', 'transactional', null, p_kind, 'document', false, now(), '{"system": true}');
  elsif s.email is null or (s.user_id is null and r.contact_id is null) then
    v_gate := '{"decision": "block", "reason": "NO_EMAIL"}';
  elsif exists (select 1 from public.messaging_settings m where m.client_id = p_client_id and coalesce((m.holds ->> 'all')::boolean, false)) then
    v_gate := '{"decision": "block", "reason": "COUNSEL_HOLD"}';
  else
    v_gate := '{"decision": "send"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    perform private.signing_event(p_client_id, s.id, 'email_blocked', null, null, s.email,
                                  jsonb_build_object('code', v_gate ->> 'reason', 'decision', v_gate ->> 'decision'));
    return jsonb_build_object('go', false, 'decision', v_gate ->> 'decision', 'reason', v_gate ->> 'reason');
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, s.contact_id, 'email', 'out', 'transactional', p_kind, 'sending',
          (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id), p_subject, p_body)
  returning id into v_message;
  insert into private.signing_messages (message_id, signer_id) values (v_message, s.id);
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', s.email);
end;
$$;
revoke execute on function public.signing_message_begin(bigint, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.signing_message_begin(bigint, bigint, text, text, text) to service_role;
