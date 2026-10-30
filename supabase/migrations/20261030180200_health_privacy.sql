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

-- ---------------------------------------------------------------- P1: Health is Trifecta's own

-- Whether the caller is an owner (with MFA) of the platform's own agency (private.platform_settings.own_agency_id: Trifecta's; nobody while
-- it is null). Health's policy reads it, and Agency HQ asks it before it shows System health.
create function public.is_platform_owner() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.agency_ids_with_role(array['owner']) x
                 where x = (select s.own_agency_id from private.platform_settings s));
$$;
revoke execute on function public.is_platform_owner() from public, anon, authenticated, service_role;
grant execute on function public.is_platform_owner() to authenticated; -- the policy runs as the caller

drop policy health_problems_select on public.health_problems;
create policy health_problems_select on public.health_problems for select to authenticated using ((select public.is_platform_owner()));
comment on table public.health_problems is
  'Health problems found by the health-check job (Task 89): one open row per problem until the check stops finding it. Owners of the platform''s own agency read it (R6f-3).';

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
  v_to record;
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
  update public.health_problems h set alerted_at = now() where h.id = v_id;
  -- one alert for each owner of the platform's own agency once it chose its alert client, as the health check sends (Task 82's channel;
  -- R6f-3 P1)
  for v_to in
    select a.alert_client_id, m.user_id from public.agencies a join public.agency_members m on m.agency_id = a.id and m.role = 'owner'
    where a.alert_client_id is not null and a.id = (select s.own_agency_id from private.platform_settings s)
  loop
    perform public.notification_add(v_to.alert_client_id, v_to.user_id, 'Health problem: ' || left(v_words, 220) || ' Open Agency HQ for what to do.',
                                    null, 'health:' || v_id || ':' || v_to.user_id);
  end loop;
end;
$$;
revoke execute on function public.webhook_failure_record(text, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.webhook_failure_record(text, bigint, text, text, text) to service_role;

-- Mark done (newest body: 20261016023446_webhook_failure_alerts.sql): an owner or admin (with MFA) of the platform's own agency only.
create or replace function public.health_problem_done(p_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := (select x from private.agency_ids_with_role(array['owner', 'admin']) x
                      where x = (select s.own_agency_id from private.platform_settings s));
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
    update public.health_problems h set alerted_at = now() where h.id = v_id;
    -- one alert per newly opened problem, for each owner of the platform's own agency once it chose its alert client (Task 82's channel;
    -- R6f-3 P1: Health is Trifecta's own)
    for v_to in
      select a.alert_client_id, m.user_id from public.agencies a join public.agency_members m on m.agency_id = a.id and m.role = 'owner'
      where a.alert_client_id is not null and a.id = (select s.own_agency_id from private.platform_settings s)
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
