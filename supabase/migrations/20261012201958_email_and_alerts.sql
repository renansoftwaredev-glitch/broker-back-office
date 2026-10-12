-- Automation engine Task 21: email through Gmail, the unsubscribe and review links, staff notices and the daily "Workflow failing" alert.
--  * agencies.alert_client_id: the client whose email provider sends the agency's alerts ("Use this client's email for agency alerts").
--    Set by an owner of that client's agency (agency_set_alert_client, audited); deleting the client clears it. Its index (EF28).
--  * engine_due_alerts / engine_alert_sent (service role, ruling 53's cross-client list): the workflows with a problem of the agencies
--    that chose an alert client, at most one alert per workflow per day [A] in the client's own date (workflows.alerted_on). The problems
--    are the per-workflow sources of public.workflow_problems (EN61; a broken connection names no workflow, so it sends no alert here).
--    A demo agency never gets one (EN85).
--  * private.engine_problems(): the stalled runs and set-aside events of every client, unfiltered; public.hq_engine_problems() is
--    re-created from its newest body (20261011204017_stale_set_aside_targeting.sql) to answer it for the clients the caller reaches, as
--    before. Same signature: create or replace; grants restated.
--  * engine_owners_and_admins (service role): the members a "Notify the team" step to the owners and admins, and an alert, go to.
--  * private.redact_text re-created from its newest body (20261011050736_send_gate_fixes.sql): stored copies also lose unsubscribe and
--    review link tokens (EN95: [unsubscribe link], [review link]). Grants restated.
--  * Consents (carry 4): a link unsubscribe is the contact's own act. A member cannot grant email marketing again while a link
--    unsubscribe is the newest word of the contact (EN005); a grant the contact gives later (a form, through the service role) ends that.

-- ---------------------------------------------------------------- the agency's alert client

alter table public.agencies add column alert_client_id bigint references public.clients (id) on delete set null;
create index agencies_alert_client_id_idx on public.agencies (alert_client_id);
comment on column public.agencies.alert_client_id is
  'The client whose email sender sends this agency''s daily "Workflow failing" alerts (engine Task 21). Set by agency_set_alert_client.';

-- An owner of that client's agency only (staff and admins: CR007), after MFA. Audited with ids only.
create function public.agency_set_alert_client(p_client_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_before bigint;
begin
  perform private.require_client_access(p_client_id);
  select c.agency_id into strict v_agency from public.clients c where c.id = p_client_id;
  if not exists (select 1 from public.agency_members m where m.agency_id = v_agency and m.user_id = (select auth.uid()) and m.role = 'owner') then
    raise exception 'Only the agency owner can choose where agency alerts come from.' using errcode = 'CR007';
  end if;
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select a.alert_client_id into v_before from public.agencies a where a.id = v_agency for update;
  update public.agencies a set alert_client_id = p_client_id where a.id = v_agency;
  perform private.audit(v_agency, p_client_id, 'agency.alert_client_set', 'agencies', v_agency::text,
    jsonb_build_object('alert_client_id', v_before), jsonb_build_object('alert_client_id', p_client_id), (select auth.uid()));
end;
$$;
revoke execute on function public.agency_set_alert_client(bigint) from public, anon, authenticated, service_role;
grant execute on function public.agency_set_alert_client(bigint) to authenticated;

-- ---------------------------------------------------------------- the engine's own problem sources

-- Every client's stalled runs (EN43) and the events set aside for a workflow in the last 24 hours, per workflow not in the trash. The body
-- of hq_engine_problems (20261011204017) without its access filter: only definers call it.
create function private.engine_problems() returns table (client_id bigint, workflow_id bigint, reason text, problems int)
language sql stable set search_path = ''
as $$
  select x.client_id, x.workflow_id, x.reason, count(*)::int
  from (
    -- Test runs are written completed by workflow_test_log today, so none is active; the filter keeps it that way if that changes.
    select s.client_id, s.workflow_id, 'stalled' as reason
    from private.engine_stalled_runs s
    join public.enrollments e on e.id = s.enrollment_id
    join public.workflows w on w.client_id = s.client_id and w.id = s.workflow_id
    where not e.test and w.deleted_at is null
    union all
    select a.client_id, w.id, 'set_aside'
    from private.automation_events a
    join public.workflows w on w.client_id = a.client_id
     and (a.kind = any (w.trigger_kinds)
          -- EN51, as engine_match_events: a delivery that made its contact was also meant for "Contact created"
          or a.kind in ('lead.received', 'webhook.received') and a.payload #> '{match,created}' = 'true'::jsonb
             and 'contact.created' = any (w.trigger_kinds))
    where a.error_code is not null and a.processed_at >= now() - interval '24 hours' and w.deleted_at is null
      -- as engine_match_events picks workflows: a manual start, and a stale deal's catch-up (match.workflow_id, EN83), name their workflow
      and ((a.kind <> 'manual' and not (a.kind = 'opportunity.stale' and a.payload #> '{match,workflow_id}' is not null))
           or a.payload -> 'match' ->> 'workflow_id' = w.id::text)
  ) x
  group by x.client_id, x.workflow_id, x.reason;
$$;
revoke execute on function private.engine_problems() from public, anon, authenticated, service_role;

create or replace function public.hq_engine_problems() returns table (client_id bigint, workflow_id bigint, reason text, problems int)
language sql stable security definer set search_path = ''
as $$
  select p.client_id, p.workflow_id, p.reason, p.problems
  from private.engine_problems() p
  where p.client_id = any (array(select private.accessible_client_ids()));
$$;
revoke execute on function public.hq_engine_problems() from public, anon, service_role;
grant execute on function public.hq_engine_problems() to authenticated; -- agency_hq_summary and workflow_problems run as the caller

-- ---------------------------------------------------------------- the daily alert (service role)

-- The workflows with a problem, per workflow not in the trash, of agencies that chose an alert client (never a demo agency), not yet
-- alerted today in the client's own date. The sources of workflow_problems that name a workflow: runs that failed or a loop guard paused,
-- RUNS_PER_DAY refusals in the last 24 hours, schedules that stopped firing, and private.engine_problems(). At most 100 a call.
create function public.engine_due_alerts() returns table (client_id bigint, workflow_id bigint, workflow_name text, problems int, alert_client_id bigint)
language sql stable security definer set search_path = ''
as $$
  with targets as (
    select c.id, c.timezone, a.alert_client_id
    from public.clients c
    join public.agencies a on a.id = c.agency_id
    where a.alert_client_id is not null and not a.is_demo
  ),
  problems as (
    select e.client_id, e.workflow_id, count(*)::int as n
    from public.enrollments e
    where e.client_id in (select t.id from targets t)
      and (e.status = 'failed' or (e.status = 'paused' and e.error_code in ('SELF_TRIGGER', 'LOOP_NODE_VISITS'))) and not e.test
    group by e.client_id, e.workflow_id
    union all
    select h.client_id, h.workflow_id, count(*)::int
    from public.enrollment_events h
    where h.client_id in (select t.id from targets t) and h.enrollment_id is null and h.kind = 'blocked' and h.reason_code = 'RUNS_PER_DAY'
      and not h.test and h.created_at >= now() - interval '24 hours'
    group by h.client_id, h.workflow_id
    union all
    select w.client_id, w.id, 1
    from public.workflows w
    where w.client_id in (select t.id from targets t) and w.enabled and w.next_fire_at is null and w.trigger_kinds @> array['schedule']
    union all
    select p.client_id, p.workflow_id, p.problems from private.engine_problems() p where p.client_id in (select t.id from targets t)
  )
  select w.client_id, w.id, w.name, sum(p.n)::int, t.alert_client_id
  from problems p
  join public.workflows w on w.client_id = p.client_id and w.id = p.workflow_id
  join targets t on t.id = w.client_id
  where w.deleted_at is null and (w.alerted_on is null or w.alerted_on < (now() at time zone t.timezone)::date)
  group by w.client_id, w.id, w.name, t.alert_client_id
  order by w.client_id, w.id
  limit 100;
$$;

-- The alert for this workflow went today (the client's own date): it is not due again until tomorrow.
create function public.engine_alert_sent(p_client_id bigint, p_workflow_id bigint) returns void
language sql security definer set search_path = ''
as $$
  update public.workflows w
  set alerted_on = (now() at time zone c.timezone)::date
  from public.clients c
  where c.id = w.client_id and w.client_id = p_client_id and w.id = p_workflow_id;
$$;

-- The owners and admins of the client's agency: they reach every client of it (private.client_ids_of).
create function public.engine_owners_and_admins(p_client_id bigint) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select m.user_id
  from public.agency_members m
  join public.clients c on c.agency_id = m.agency_id
  where c.id = p_client_id and m.role in ('owner', 'admin')
  order by m.user_id;
$$;

revoke execute on function public.engine_due_alerts(), public.engine_alert_sent(bigint, bigint), public.engine_owners_and_admins(bigint)
  from public, anon, authenticated;
grant execute on function public.engine_due_alerts(), public.engine_alert_sent(bigint, bigint), public.engine_owners_and_admins(bigint)
  to service_role;

-- ---------------------------------------------------------------- stored bodies keep no unsubscribe or review link (EN95)

-- An unsubscribe or review token is "<ids>.<tag>" (src/lib/automation/links.ts): base64url, a dot, a 43-character tag. The same
-- patterns as src/lib/automation/redact.ts, in the same order.
create or replace function private.redact_text(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.mask_sensitive(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(p_text,
      'https?://\S*/d/[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      'https?://\S*/p/[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)d(?:/|%2f)[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)p(?:/|%2f)[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      'https?://\S*/u/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      'https?://\S*/r/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)u(?:/|%2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)r(?:/|%2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'));
$$;
revoke execute on function private.redact_text(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- a link unsubscribe is the contact's own act (carry 4)

-- A member (role authenticated) cannot grant email marketing to a contact whose link unsubscribe (source 'unsubscribe_link') no grant has
-- followed since. Only the contact undoes it: a sign-up of theirs arrives through the service role (a form's webhook), which members
-- cannot write as. Revokes and every other channel and purpose stay the member's to record. Security invoker, so current_user tells a
-- member from the engine; it reads consents through the member's own row-level security (they are inserting for that contact).
create function private.consents_unsubscribe_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if current_user = 'authenticated' and new.channel = 'email' and new.purpose = 'marketing' and new.status = 'granted'
     and exists (select 1 from public.consents u
                 where u.client_id = new.client_id and u.contact_id = new.contact_id and u.channel = 'email' and u.purpose = 'marketing'
                   and u.status = 'revoked' and u.source = 'unsubscribe_link'
                   and not exists (select 1 from public.consents g
                                   where g.client_id = u.client_id and g.contact_id = u.contact_id and g.channel = 'email'
                                     and g.purpose = 'marketing' and g.status = 'granted'
                                     and (g.captured_at, g.id) > (u.captured_at, u.id))) then
    raise exception 'This contact unsubscribed with the link in an email. Only they can sign up again, for example through a form.'
      using errcode = 'EN005';
  end if;
  return new;
end;
$$;
revoke execute on function private.consents_unsubscribe_guard() from public, anon, authenticated, service_role;

create trigger unsubscribe_guard before insert on public.consents
  for each row execute function private.consents_unsubscribe_guard();
