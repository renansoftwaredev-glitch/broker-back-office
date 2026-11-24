-- Task F2-O fix round 1 (review task-f2-o-review.md; Rulings EN963, EN964).
--  * private.twilio_number_moves gains service_sid (the Messaging Service the CRM added the number to; null when it was on one already, so
--    a move back takes it off that very service, whatever the client texts through by then: I3, m3) and repointed_at (the Twilio poll found
--    it pointed elsewhere again: m7e). public.twilio_number_move_save takes the service instead of a yes or no (the old signature is
--    dropped; added_to_service stays, kept equal to service_sid is not null); its audits and the move back's name the Twilio number
--    (object_type 'twilio_number', the PN SID: m9), as a move outlives its phone_numbers row. public.twilio_number_moves_of gives both.
--    public.twilio_number_move_checked (service role): the poll's mark, set or cleared.
--  * private.phone_numbers_member_left re-created from its body in 20261122062933_f2_o_staff_numbers.sql: whether the member still reaches
--    the client is read whatever the client's Deleted state (m2): client_ids_of leaves Deleted clients out, so any change for that member
--    used to clear their numbers on a client only in Deleted.
--  * public.sms_number_member (service role): who a text to a number reaches, the number's member only while they reach the client (m2).
--  * private.twilio_disconnected re-created from its newest body (20261018012623_calls_browser.sql): Disconnect also clears
--    twilio_service_shared (m1).
--  * private.health_check re-created from its newest body (20261116014457_health_check_one_pass.sql) with one more kind of problem: a moved
--    number the poll found pointed elsewhere (m7e). Revokes restated.

-- ---------------------------------------------------------------- the stored moves

alter table private.twilio_number_moves
  add column service_sid text check (service_sid is null or service_sid ~ '^MG[0-9a-f]{32}$'),
  add column repointed_at timestamptz;

drop function public.twilio_number_move_save(bigint, text, text, jsonb, boolean, uuid);

-- True when stored now; false when this number's move is already stored (its first settings stay). p_service_sid: the service the CRM added
-- it to, null when it was on it already.
create function public.twilio_number_move_save(p_client_id bigint, p_provider_ref text, p_e164 text, p_before jsonb, p_service_sid text, p_actor uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.twilio_number_moves (client_id, provider_ref, e164, before, added_to_service, service_sid)
  values (p_client_id, p_provider_ref, p_e164, p_before, p_service_sid is not null, p_service_sid)
  on conflict (client_id, provider_ref) do nothing;
  if not found then
    return false;
  end if;
  perform private.audit(c.agency_id, c.id, 'messaging.number_moved', 'twilio_number', p_provider_ref, null, null, p_actor)
  from public.clients c
  where c.id = p_client_id;
  return true;
end;
$$;
revoke execute on function public.twilio_number_move_save(bigint, text, text, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.twilio_number_move_save(bigint, text, text, jsonb, text, uuid) to service_role;

create or replace function public.twilio_number_moves_of(p_client_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('provider_ref', m.provider_ref, 'e164', m.e164, 'before', m.before, 'added', m.added_to_service,
                                               'service_sid', m.service_sid, 'repointed', m.repointed_at is not null)
                            order by m.created_at, m.provider_ref), '[]'::jsonb)
  from private.twilio_number_moves m
  where m.client_id = p_client_id;
$$;
revoke execute on function public.twilio_number_moves_of(bigint) from public, anon, authenticated;
grant execute on function public.twilio_number_moves_of(bigint) to service_role;

create or replace function public.twilio_number_move_drop(p_client_id bigint, p_provider_ref text, p_actor uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.twilio_number_moves m where m.client_id = p_client_id and m.provider_ref = p_provider_ref;
  if not found then
    return false;
  end if;
  perform private.audit(c.agency_id, c.id, 'messaging.number_moved_back', 'twilio_number', p_provider_ref, null, null, p_actor)
  from public.clients c
  where c.id = p_client_id;
  return true;
end;
$$;
revoke execute on function public.twilio_number_move_drop(bigint, text, uuid) from public, anon, authenticated;
grant execute on function public.twilio_number_move_drop(bigint, text, uuid) to service_role;

-- The Twilio poll's reading of a moved number: p_here false marks it pointed elsewhere (since the first such reading), true clears the mark.
-- True when the number has a stored move.
create function public.twilio_number_move_checked(p_client_id bigint, p_provider_ref text, p_here boolean) returns boolean
language sql security definer set search_path = ''
as $$
  update private.twilio_number_moves m
  set repointed_at = case when p_here then null else coalesce(m.repointed_at, now()) end
  where m.client_id = p_client_id and m.provider_ref = p_provider_ref
  returning true;
$$;
revoke execute on function public.twilio_number_move_checked(bigint, text, boolean) from public, anon, authenticated;
grant execute on function public.twilio_number_move_checked(bigint, text, boolean) to service_role;

-- ---------------------------------------------------------------- staff numbers: the member's reach, Deleted or not

create or replace function private.phone_numbers_member_left() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- fix round 1 (m2): reach read whatever the client's Deleted state (an owner or admin of its agency, or assigned to it), so a client only
  -- in Deleted keeps its numbers' members until they no longer reach it themselves
  update public.phone_numbers n set member_user_id = null
  where n.member_user_id = old.user_id
    and n.client_id in (select c.id from public.clients c where c.agency_id = old.agency_id)
    and not exists (select 1 from public.agency_members m join public.clients c on c.agency_id = m.agency_id
                    where c.id = n.client_id and m.user_id = old.user_id and m.role in ('owner', 'admin'))
    and not exists (select 1 from public.client_assignments a where a.client_id = n.client_id and a.user_id = old.user_id);
  return null;
end;
$$;
revoke execute on function private.phone_numbers_member_left() from public, anon, authenticated, service_role;

-- The member a text to this number reaches: the number's member while they reach the client; null otherwise.
create function public.sms_number_member(p_client_id bigint, p_e164 text) returns uuid
language sql stable security definer set search_path = ''
as $$
  select n.member_user_id
  from public.phone_numbers n
  where n.client_id = p_client_id and n.provider = 'twilio' and n.e164 = p_e164 and n.member_user_id is not null
    and p_client_id in (select private.client_ids_of(n.member_user_id))
  order by n.id
  limit 1;
$$;
revoke execute on function public.sms_number_member(bigint, text) from public, anon, authenticated;
grant execute on function public.sms_number_member(bigint, text) to service_role;

-- ---------------------------------------------------------------- Disconnect (newest body: 20261018012623_calls_browser.sql)

-- As there, and twilio_service_shared cleared with the account and the service (fix round 1, m1).

create or replace function private.twilio_disconnected() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.provider = 'twilio' then
    delete from public.phone_numbers n where n.client_id = old.client_id and n.provider = 'twilio';
    update public.messaging_settings s
    set twilio_account_sid = null,
        messaging_service_sid = null,
        twilio_service_shared = false -- fix round 1 (m1)
    where s.client_id = old.client_id;
    -- Task R4b-2: the calling key and app's secret and lease go too (the app deletes them at Twilio first, when it can). Under the same
    -- per-client lock as call_voice_store (fix round 1, M-1): a store that committed first is seen and deleted here; one that waits finds
    -- no connection and stores nothing
    perform pg_advisory_xact_lock(hashtextextended('call_voice:' || old.client_id, 0));
    delete from vault.secrets v where v.name = 'conn_twilio_voice_' || old.client_id;
    delete from private.voice_leases l where l.client_id = old.client_id;
    -- a live client is told through a2p_status_set (it emits to the client and its onboarding deal); a client being deleted, or in
    -- Deleted, is reset directly (nothing may be emitted for a client on its way out)
    if exists (select 1 from public.clients c where c.id = old.client_id and c.deleted_at is null) then
      if exists (select 1 from public.messaging_settings s where s.client_id = old.client_id and s.a2p_provider = 'twilio') then
        perform public.a2p_status_set(old.client_id, 'not_started', 'Not started');
      end if;
    else
      update public.messaging_settings s set a2p_status = 'not_started' where s.client_id = old.client_id and s.a2p_provider = 'twilio';
    end if;
  end if;
  return old;
end;
$$;
revoke execute on function private.twilio_disconnected() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- Health (newest body: 20261116014457_health_check_one_pass.sql)

-- As there, with one more kind of problem, marked: a moved number the Twilio poll found pointed elsewhere (fix round 1, m7e).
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
    -- Task P-1: pg_cron's run history in one grouped pass (it has no index on jobid): each job's last finished status (the newest run by
    -- runid, as a run with no start time has one too: EN871), its last start and its first start
    with runs as (
      select d.jobid,
             (array_agg(d.status order by d.runid desc) filter (where d.status in ('succeeded', 'failed')))[1] as last_status,
             max(d.start_time) as last_start, min(d.start_time) as first_start
      from cron.job_run_details d
      group by d.jobid
    ),
    jobs as (
      select j.jobname, j.schedule, private.cron_interval(j.schedule) as every, r.last_status, r.last_start,
             (select s.first_seen from private.cron_jobs_seen s where s.jobid = j.jobid) as first_seen
      from cron.job j left join runs r on r.jobid = j.jobid
      where j.active and j.jobname <> 'health-check'
    ),
    -- a job with no run in pg_cron's history (kept 7 days) is late only once the health check itself has been running that long, and
    -- (C165) the job itself was first seen that long ago, so a job scheduled minutes ago is not late before its first run
    watching as (
      select min(r.first_start) as since from runs r join cron.job j on j.jobid = r.jobid where j.jobname = 'health-check'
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
    union all
    -- F2-O fix round 1 (review m7e): a number moved here from a shared service that the Twilio poll last found pointed elsewhere (often
    -- GoHighLevel saving its own phone settings); it clears once the poll finds it pointed here again, or once it is moved back
    select 'twilio_number_repointed:' || m.client_id || '.' || m.provider_ref,
           format('%s on %s no longer gets its texts here: something in Twilio pointed it elsewhere.', m.e164, left(k.name, 80)),
           'Open the client''s Settings, Phone numbers and press Move back for this number, then Move here if it should text from here ' ||
           '(if GoHighLevel keeps changing it, stop its own setup of the number there first). This clears by itself once the number points ' ||
           'here again or is moved back.'
    from private.twilio_number_moves m join public.clients k on k.id = m.client_id
    where m.repointed_at is not null and k.deleted_at is null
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
