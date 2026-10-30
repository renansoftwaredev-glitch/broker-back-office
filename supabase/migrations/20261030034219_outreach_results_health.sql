-- Task R6f-2 (lead engine spec rev 8 R6d "The yes flow", R6e "Results and costs", "HQ tile and Health"; carries C246, C251, C260, C262, C263):
-- the lead engine's results, audit and health carries before go-live. Lane 1; no new OB code (next OB063).
--  * C246: the full audit a positive reply starts is on the reply's deal (business_audit_reply_start takes the deal; one of the company's own),
--    so "Use audit findings" finds it from the deal and its person tasks and "Audit started" are on the deal.
--  * C263: weekly grading compares an offer only within emails that state one of the findings it answers, on both sides
--    (outreach_grading_read takes each offer's findings from the phrase library).
--  * C251: the later job's read (outreach_later_due): the not-now replies whose day came, for a light audit, then the answer from its findings.
--  * C260: a client's Resend replies going off (connections.replies_off_at, kept by a trigger) alert the owners of its agency in the client and
--    open a Health problem; both clear once replies are read again. private.health_check is re-created from its newest body.
--  * C262: a Health line when a later gate 2 round has had no first email for 10 business days [A], with the round's wait words.

-- ---------------------------------------------------------------- C246: the reply-started audit on its deal (newest body: 20261026035730)

-- As in 20261026035730_business_audit_light.sql, with the deal the reply made (outreach_yes_start's): it must be the company's own deal in
-- this client (23503 otherwise, as business_audit_start_impl's own check), so one prospect's audit never lands on another prospect's deal.
-- The audit is started on the deal, so its person tasks and the deal's "Audit started" line are on it too. A null deal starts it as before.
drop function public.business_audit_reply_start(bigint, bigint, uuid);
create function public.business_audit_reply_start(p_client_id bigint, p_company_id bigint, p_owner_user_id uuid, p_opportunity_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_pack text;
  v_city text;
begin
  if p_owner_user_id is null or p_client_id not in (select private.client_ids_of(p_owner_user_id)) then
    raise exception 'You do not have access to this client.' using errcode = '42501';
  end if;
  if p_opportunity_id is not null and not exists (select 1 from public.opportunities o
                                                  where o.client_id = p_client_id and o.id = p_opportunity_id and o.company_id = p_company_id) then
    raise exception 'Deal not found.' using errcode = '23503';
  end if;
  select a.url, a.pack_key, a.city into v_url, v_pack, v_city from public.business_audits a
  where a.client_id = p_client_id and a.company_id = p_company_id order by a.started_at desc, a.id desc limit 1;
  if v_url is null then
    select 'https://' || c.domain into v_url from public.companies c where c.id = p_company_id and c.client_id = p_client_id;
  end if;
  return private.business_audit_start_impl(p_client_id, v_url, p_company_id, null, p_opportunity_id, v_pack, null, v_city, false, 'full', p_owner_user_id, true);
end;
$$;
revoke execute on function public.business_audit_reply_start(bigint, bigint, uuid, bigint) from public, anon, authenticated;
grant execute on function public.business_audit_reply_start(bigint, bigint, uuid, bigint) to service_role;

-- ---------------------------------------------------------------- C263: grading's eligibility for offers (newest body: 20261029061925)

-- As in 20261029061925_outreach_results.sql, with p_answers: each offer phrase's finding keys ({"offer_booking": ["no_online_booking"]}, the
-- library's `answers`, src/lib/outreach/phrases.ts). An offer is offered only to a lead with a finding it answers, so for an offer both sides
-- of the comparison are the step's emails to the hook that state one of those findings (a sentence's or the subject's fact
-- "finding:<id>", a finding of the email's own client): `sends` and `replies` are those emails', and `with_sends` and `with_replies` the ones
-- among them with the offer. Any other phrase is compared within the step's emails to the hook, as before. Phrases a lead could take or not
-- for a reason other than its findings (the sender's or the area's introduction, the follow-ups) are left out by the job (grading.ts).
drop function public.outreach_grading_read();
create function public.outreach_grading_read(p_answers jsonb)
returns table (client_id bigint, run_id bigint, step int, hook text, sends int, replies int, phrase text, with_sends int, with_replies int, sample_body text,
               sample_structure jsonb)
language sql stable security definer set search_path = ''
as $$
  -- Trifecta's own account(s) once, before any message is read (the gate's integration run: the test once per message timed out, 57014)
  with own as materialized (
    select k.id from public.clients k
    where k.deleted_at is null and k.pack_key = 'ai-agency' and k.agency_id = (select s.own_agency_id from private.platform_settings s)
      and private.is_trifecta_account(k.id)),
  went as (
    select m.client_id, l.run_id, coalesce(l.tier, 'fits') as hook, m.contact_id, m.created_at, m.id, c.body, c.structure,
           row_number() over (partition by m.client_id, m.contact_id order by m.created_at, m.id) as step,
           lead(m.created_at) over (partition by m.client_id, m.contact_id order by m.created_at, m.id) as next_at
    from own
    join public.messages m on m.client_id = own.id
    join public.outreach_checks c on c.client_id = m.client_id and c.id = m.check_id and c.kind = 'draft'
    join public.outbound_leads l on l.client_id = c.client_id and l.id = c.lead_id
    join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id and r.kind = 'prospecting' and r.status in ('running', 'paused')
    where m.purpose = 'outreach' and m.direction = 'out' and m.status in ('sent', 'delivered', 'undelivered', 'unknown')),
  graded as (
    select w.*,
           exists (select 1 from public.messages x where x.client_id = w.client_id and x.contact_id = w.contact_id and x.direction = 'in'
                   and x.created_at > w.created_at and (w.next_at is null or x.created_at < w.next_at)
                   and coalesce(x.reply_label, '') not in ('out_of_office', 'auto_reply')) as replied,
           -- C263: the finding keys the email states (its sentences' and subject's facts, findings of its own client)
           array(select distinct f.key
                 from jsonb_array_elements(case when jsonb_typeof(w.structure -> 'sentences') = 'array' then w.structure -> 'sentences' else '[]'::jsonb end
                                           || jsonb_build_array(coalesce(w.structure -> 'subject', '{}'::jsonb))) s
                 cross join lateral jsonb_array_elements_text(case when jsonb_typeof(s -> 'facts') = 'array' then s -> 'facts' else '[]'::jsonb end) t (fact)
                 join public.business_audit_findings f on f.client_id = w.client_id and f.id = substring(t.fact from '^finding:([0-9]{1,18})$')::bigint) as stated
    from went w where w.step <= 3),
  -- C263: each offer and the finding keys it answers
  offers as (
    select o.key as phrase, array(select jsonb_array_elements_text(o.value)) as answers
    from jsonb_each(case when jsonb_typeof(p_answers) = 'object' then p_answers else '{}'::jsonb end) o where jsonb_typeof(o.value) = 'array'),
  -- fix round (Ruling EN488 M4): each side within one hook, the leads whose email leads with the same finding (who could take the same phrases)
  steps as (
    select g.client_id, g.run_id, g.step, g.hook, count(*)::int as sends, count(*) filter (where g.replied)::int as replies
    from graded g group by 1, 2, 3, 4),
  -- C263: an offer's whole: the step's emails to the hook that state a finding it answers
  offer_steps as (
    select g.client_id, g.run_id, g.step, g.hook, o.phrase, count(*)::int as sends, count(*) filter (where g.replied)::int as replies
    from graded g join offers o on g.stated && o.answers group by 1, 2, 3, 4, 5),
  phrases as (
    select g.client_id, g.run_id, g.step, g.hook, p.phrase, count(*)::int as with_sends, count(*) filter (where g.replied)::int as with_replies,
           (array_agg(g.id order by g.created_at desc, g.id desc))[1] as newest
    from graded g
    cross join lateral (select distinct s ->> 'phrase' as phrase from jsonb_array_elements(coalesce(g.structure -> 'sentences', '[]'::jsonb)) s
                        where jsonb_typeof(s) = 'object' and s ? 'phrase') p
    left join offers o on o.phrase = p.phrase
    where o.phrase is null or g.stated && o.answers -- C263: an offer's emails with it that state a finding it answers
    group by 1, 2, 3, 4, 5)
  select s.client_id, s.run_id, s.step::int, s.hook, coalesce(os.sends, s.sends), coalesce(os.replies, s.replies), p.phrase, p.with_sends, p.with_replies,
         g.body, g.structure
  from steps s join phrases p on p.client_id = s.client_id and p.run_id = s.run_id and p.step = s.step and p.hook = s.hook
  left join offer_steps os on os.client_id = s.client_id and os.run_id = s.run_id and os.step = s.step and os.hook = s.hook and os.phrase = p.phrase
  join graded g on g.id = p.newest
  order by s.client_id, s.run_id, s.step, s.hook, p.phrase;
$$;
revoke execute on function public.outreach_grading_read(jsonb) from public, anon, authenticated;
grant execute on function public.outreach_grading_read(jsonb) to service_role;

-- ---------------------------------------------------------------- C251: a not-now reply's answer from fresh findings

-- The later job's read (service role; src/lib/outreach/jobs/later.ts): Trifecta's own not-now replies (never a client in Deleted) whose day
-- has come in the account's zone (waits_until, from its start), with no answer drafted on or after that day and no answer that went (or is
-- going), and that are still the contact's newest reply a person wrote (an out-of-office or automatic reply after it does not count; a newer
-- one has its own flow). Each with its prospecting lead's company, the site and pack its newest audit read (for the light audit), its day's
-- start, and the newest audit of the company started on or after that start (null before one starts). At most 50 a run [A], oldest day first.
create function public.outreach_later_due(p_at timestamptz)
returns table (client_id bigint, message_id bigint, company_id bigint, url text, pack_key text, day_start timestamptz, audit_status text,
               audit_started_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select m.client_id, m.id, l.company_id, n.url, n.pack_key, x.day_start, a.status, a.started_at
  from public.messages m
  join public.clients k on k.id = m.client_id and k.deleted_at is null
  cross join lateral (select m.waits_until::timestamp at time zone coalesce(nullif(k.timezone, ''), 'UTC') as day_start) x
  join lateral (select o.company_id from public.outbound_leads o join public.outbound_runs r on r.client_id = o.client_id and r.id = o.run_id
                where o.client_id = m.client_id and o.contact_id = m.contact_id and r.kind = 'prospecting' order by o.id desc limit 1) l on true
  left join lateral (select b.url, b.pack_key from public.business_audits b where b.client_id = m.client_id and b.company_id = l.company_id
                     order by b.started_at desc, b.id desc limit 1) n on true
  left join lateral (select b.status, b.started_at from public.business_audits b
                     where b.client_id = m.client_id and b.company_id = l.company_id and b.started_at >= x.day_start
                     order by b.started_at desc, b.id desc limit 1) a on true
  where m.direction = 'in' and m.mailbox_id is not null and m.reply_label = 'not_now' and x.day_start <= p_at -- no day kept: never due
    and private.is_trifecta_account(m.client_id)
    and not exists (select 1 from public.outreach_checks c where c.client_id = m.client_id and c.kind = 'answer' and c.reply_message_id = m.id
                    and c.created_at >= x.day_start)
    and not exists (select 1 from public.outreach_checks c join public.messages s on s.client_id = c.client_id and s.check_id = c.id
                    where c.client_id = m.client_id and c.kind = 'answer' and c.reply_message_id = m.id)
    and not exists (select 1 from public.messages y where y.client_id = m.client_id and y.contact_id = m.contact_id and y.direction = 'in'
                    and y.mailbox_id is not null and (y.created_at, y.id) > (m.created_at, m.id)
                    and (y.reply_label is null or y.reply_label not in ('out_of_office', 'auto_reply')))
  order by x.day_start, m.id
  limit 50;
$$;
revoke execute on function public.outreach_later_due(timestamptz) from public, anon, authenticated;
grant execute on function public.outreach_later_due(timestamptz) to service_role;

-- ---------------------------------------------------------------- C260: a client's Resend replies going off

-- When a client's Resend replies went off: receiving left the connection's scopes (the daily re-check found the record for replies gone, a
-- Check again or Connect was refused, or another client of the agency reads that domain's replies now). Null while replies are on, or when
-- they never were. Written only by its trigger; members do not read it (the card says what is wrong, from scopes and last_error_code).
alter table public.connections add column replies_off_at timestamptz;
comment on column public.connections.replies_off_at is
  'Task R6f-2 (C260): when this Resend connection''s replies went off (receiving left scopes); null while on or never on. Written only by private.resend_replies_set.';

-- Why replies went off, in a business owner's words, from the connection's replies code (src/lib/connectors/resend/spec.ts's codes).
create function private.resend_replies_off_words(p_code text) returns text
language sql immutable set search_path = ''
as $$
  select case p_code
    when 'RESEND_REPLIES_ELSEWHERE' then 'another business in the agency reads replies to its sending domain now'
    when 'RESEND_REPLY_DOMAIN_REFUSED' then 'Resend did not keep its reply subdomain set up'
    else 'Resend no longer finds the record for replies at its domain host' end;
$$;

-- The time, kept on the row: set when receiving leaves the scopes of a Resend connection that had it, cleared when receiving is back. The
-- clock's own time, so each time replies go off is its own (its alert's key), even twice in one transaction.
create function private.resend_replies_set() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.provider <> 'resend' then
    return new;
  end if;
  if 'receiving' = any (new.scopes) then
    new.replies_off_at := null;
  elsif tg_op = 'UPDATE' and 'receiving' = any (old.scopes) then
    new.replies_off_at := clock_timestamp();
  end if;
  return new;
end;
$$;
create trigger resend_replies_set before insert or update of scopes on public.connections
  for each row execute function private.resend_replies_set();

-- Replies just went off: each owner of the client's agency is alerted in the client, once per time they go off; replies back on: those
-- alerts are marked read (the Health problem clears by itself on the next check).
create function private.resend_replies_alert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_to record;
begin
  if new.replies_off_at is not null then
    for v_to in
      select m.user_id from public.clients k join public.agency_members m on m.agency_id = k.agency_id and m.role = 'owner' where k.id = new.client_id
    loop
      perform public.notification_add(new.client_id, v_to.user_id,
        format('Replies to this business''s email are no longer read: %s. Its email goes out with no reply address, so replies go to its From address. ' ||
               'Open Settings, Connections, the Resend card, and press Check again.', private.resend_replies_off_words(new.last_error_code)),
        '/clients/' || new.client_id || '/settings/connections',
        'replies_off:' || new.id || ':' || (extract(epoch from new.replies_off_at) * 1000000)::bigint || ':' || v_to.user_id);
    end loop;
  else
    update public.notifications n set read_at = now()
    where n.client_id = new.client_id and n.engine_key like 'replies\_off:' || new.id || ':%' and n.read_at is null;
  end if;
  return null;
end;
$$;
create trigger resend_replies_alert after update of scopes on public.connections
  for each row when (old.replies_off_at is distinct from new.replies_off_at) execute function private.resend_replies_alert();
revoke execute on function private.resend_replies_off_words(text), private.resend_replies_set(), private.resend_replies_alert()
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- Health (newest body: 20261029061925_outreach_results.sql)

-- As in 20261029061925, with Task R6f-2's problems: a client's Resend replies that went off (C260), and a later gate 2 round with no first
-- email for 10 business days (C262).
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
    -- domain's mailboxes after the choice; a strength 4 lead's in the strength 4 round), with what it waits for (roundWaitWords' words, gates.ts)
    select 'outreach_round_stalled:' || x.domain_id,
           format('Gate 2 on %s has had no first email in this round for 10 business days. %s', left(x.domain, 40),
                  case when x.opened_by = 'strength_4'
                       then format('This round waits for strength 4 leads: %s ready. A person''s call or seen reviews makes one.', to_char(x.ready, 'FM999,999,990'))
                       else format('This round waits for first emails written without the old offer: %s lead%s ready. Each one approved and sent counts.',
                                   to_char(x.ready, 'FM999,999,990'), case when x.ready = 1 then '' else 's' end) end),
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
