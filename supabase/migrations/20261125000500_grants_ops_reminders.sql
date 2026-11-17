-- Grant platform Phase 5 Task 5 (spec §6, D5-7; rulings T1-a, T2-b, T3-b, PF-4): the daily reminders to staff. Nothing goes to the client.
--  * public.grant_ops_daily(p_now) (service role only): one pass over the applications of active workspaces of clients not Deleted, test data
--    included (each text then starts "Test data: "), and returns how many people each kind of notice told. It takes p_now so tests move time.
--    Each rule sends through private.grant_ops_remind, which keys the notice as spec §6 says:
--      deadline           the funder's deadline (private.grant_ops_deadline, T2-b) 14, 7, 3, 1 and 0 UTC days away, before submission: the lead
--                         and the workspace's assigned staff; key application, deadline, threshold (src/lib/grants/ops/deadlines.ts twin)
--      deadline_changed   a planned milestone counted back from another deadline than today's (its instant, or its date for an unknown
--                         time): the lead; key application, new deadline
--      milestone_due      a milestone task not done, 2 days before (or 1) and on its day in its zone: the assignee; key task, due day, threshold
--      milestone_overdue  from the day after: the assignee, and the lead after 3 days; weekly; key task, due day, week
--      checklist_missing  required items missing or requested, deadline 0 to 14 days away in its zone (T3-b): the lead; weekly, the weeks
--                         counted back from the deadline; key application, deadline, week
--      document_expires   an accepted document valid until before the deadline: the lead; key item, document
--      version_waiting    a version registered more than 2 days ago: the owners and admins; key version
--    The due day and the deadline are in the keys so a moved date gets its notices again. The client approval reminder is Task 7's (PF-4).
--    Who is told: only people in private.grant_ops_reachable_users of the workspace (T1-a): a lead or assignee outside it is no one.
--  * cron grants-ops-daily at 12:00 UTC.
-- Additive only (C-6): two functions and a cron job; notifications and tasks are read, and written only by private.grant_notify.

-- ---------------------------------------------------------------- one reminder (no API role calls it)

-- Sends through private.grant_notify to each person who reaches the client and does not hold the key yet, and returns how many: a notice
-- already sent is left as it is (no repeat counted, not unread again), so a second run the same day changes nothing.
create function private.grant_ops_remind(p_client_id bigint, p_user_ids uuid[], p_text text, p_link text, p_key text) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_new uuid[] := array(select distinct u from unnest(p_user_ids) u
                        where u is not null and p_client_id in (select private.client_ids_of(u))
                          and not exists (select 1 from public.notifications n where n.client_id = p_client_id and n.engine_key = p_key || ':' || u));
begin
  perform private.grant_notify(p_client_id, v_new, p_text, p_link, p_key);
  return cardinality(v_new);
end;
$$;
revoke execute on function private.grant_ops_remind(bigint, uuid[], text, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the daily pass (spec §6)

-- Texts stay under 300 characters: the application's words are at most 171 (company 50, grant title 100), an item title 40.
create function public.grant_ops_daily(p_now timestamptz) returns jsonb
language sql security definer set search_path = ''
as $$
  with app as (
    select a.id, a.client_id, a.workspace_id, private.grant_stage_open(a.stage) as open, r.reach,
           case when a.lead_user_id = any (r.reach) then a.lead_user_id end as lead,
           private.grant_workspace_audience(a.workspace_id) as staff,
           case when o.data_origin <> 'live' then 'Test data: ' else '' end as pre,
           'the ' || left(k.name, 50) || ' application for ' || left(o.title, 100) as words,
           '/clients/' || a.client_id || '/grants/applications/' || a.id as link,
           d.deadline_at, d.deadline_date,
           coalesce(to_char(d.deadline_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), d.deadline_date::text) as deadline_key,
           coalesce((d.deadline_at at time zone 'UTC')::date, d.deadline_date) - (p_now at time zone 'UTC')::date as utc_days,
           (p_now at time zone coalesce(d.deadline_tz, 'America/New_York'))::date as today
    from public.grant_applications a
    join public.clients c on c.id = a.client_id and c.deleted_at is null
    join public.grant_workspaces w on w.id = a.workspace_id and w.status = 'active'
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    cross join lateral (select private.grant_ops_reachable_users(a.workspace_id) as reach) r
    left join lateral private.grant_ops_deadline(a.id) d on true
    where a.stage <> 'withdrawn'
  ),
  deadline as (
    select coalesce(sum(private.grant_ops_remind(x.client_id, array[x.lead] || x.staff,
             x.pre || 'The funder''s deadline for ' || x.words
               || case x.utc_days when 0 then ' is today.' when 1 then ' is tomorrow.' else ' is in ' || x.utc_days || ' days.' end,
             x.link, 'gops:deadline:' || x.id || ':' || x.deadline_key || ':' || x.threshold)), 0) as n
    from (select app.*, (select min(s) from unnest(array[14, 7, 3, 1, 0]) s where s >= app.utc_days) as threshold
          from app where app.open and app.utc_days between 0 and 14) x
  ),
  moved as (
    select coalesce(sum(private.grant_ops_remind(app.client_id, array[app.lead],
             app.pre || 'The funder''s deadline for ' || app.words || ' changed after its dates were planned. Check your dates.',
             app.link, 'gops:dates_check:' || app.id || ':' || app.deadline_key)), 0) as n
    from app
    where app.open and app.deadline_date is not null
      and exists (select 1 from public.grant_milestones m
                  where m.workspace_id = app.workspace_id and m.application_id = app.id and m.offset_days is not null
                    and case when app.deadline_at is not null then m.planned_from_close_at <> app.deadline_at
                             else (m.planned_from_close_at at time zone m.due_tz)::date <> app.deadline_date end)
  ),
  task as (
    select app.client_id, app.pre, app.words, app.link, app.lead, t.id, private.grant_milestone_words(m.kind) as what,
           case when t.assignee_user_id = any (app.reach) then t.assignee_user_id end as assignee,
           (t.due_at at time zone m.due_tz)::date as due_day,
           (t.due_at at time zone m.due_tz)::date - (p_now at time zone m.due_tz)::date as days
    from app
    join public.grant_milestones m on m.workspace_id = app.workspace_id and m.application_id = app.id
    join public.tasks t on t.client_id = m.client_id and t.id = m.task_id
    where t.done_at is null and t.due_at is not null
  ),
  due as (
    select coalesce(sum(private.grant_ops_remind(task.client_id, array[task.assignee],
             task.pre || 'Milestone due ' || case task.days when 0 then 'today' when 1 then 'tomorrow' else 'in 2 days' end || ': '
               || task.what || ' for ' || task.words || '.',
             task.link, 'gops:task_due:' || task.id || ':' || task.due_day || ':' || case when task.days = 0 then 0 else 2 end)), 0) as n
    from task where task.days between 0 and 2
  ),
  overdue as (
    select coalesce(sum(private.grant_ops_remind(task.client_id, array[task.assignee, case when -task.days > 3 then task.lead end],
             task.pre || 'Milestone overdue by ' || -task.days || case when task.days = -1 then ' day: ' else ' days: ' end
               || task.what || ' for ' || task.words || '.',
             task.link, 'gops:task_overdue:' || task.id || ':' || task.due_day || ':' || (-task.days - 1) / 7)), 0) as n
    from task where task.days < 0
  ),
  checklist as (
    select coalesce(sum(private.grant_ops_remind(x.client_id, array[x.lead],
             x.pre || case when x.missing = 1 then '1 required document is' else x.missing || ' required documents are' end
               || ' still missing for ' || x.words || ' with the funder''s deadline '
               || case x.days when 0 then 'today' when 1 then 'tomorrow' else 'in ' || x.days || ' days' end || '.',
             x.link, 'gops:checklist:' || x.id || ':' || x.deadline_key || ':' || (x.days + 6) / 7)), 0) as n
    from (select app.*, app.deadline_date - app.today as days,
                 (select count(*) from public.grant_package_items i
                  where i.workspace_id = app.workspace_id and i.application_id = app.id and i.required
                    and private.grant_package_item_status(i, app.deadline_date, app.today) in ('missing', 'requested')) as missing
          from app where app.open and app.deadline_date - app.today between 0 and 14) x
    where x.missing > 0
  ),
  expiring as (
    select coalesce(sum(private.grant_ops_remind(app.client_id, array[app.lead],
             app.pre || 'The document for "' || left(i.title, 40) || '" on ' || app.words || ' expires before the funder''s deadline.',
             app.link, 'gops:document_expires:' || i.id || ':' || i.grant_document_id)), 0) as n
    from app
    join public.grant_package_items i on i.workspace_id = app.workspace_id and i.application_id = app.id
    where app.open and private.grant_package_item_status(i, app.deadline_date, app.today) = 'expires_before_deadline'
  ),
  waiting as (
    select coalesce(sum(private.grant_ops_remind(app.client_id, private.grant_admins(app.client_id),
             app.pre || 'Version ' || v.version_no || ' of ' || app.words || ' has waited more than 2 days for your approval.',
             app.link, 'gops:version_waiting:' || v.id)), 0) as n
    from app
    join public.grant_application_versions v on v.workspace_id = app.workspace_id and v.application_id = app.id
    where app.open and v.status = 'registered' and v.created_at < p_now - interval '2 days'
  )
  select jsonb_build_object('deadline', (select n from deadline), 'deadline_changed', (select n from moved),
    'milestone_due', (select n from due), 'milestone_overdue', (select n from overdue), 'checklist_missing', (select n from checklist),
    'document_expires', (select n from expiring), 'version_waiting', (select n from waiting));
$$;
revoke execute on function public.grant_ops_daily(timestamptz) from public, anon, authenticated;
grant execute on function public.grant_ops_daily(timestamptz) to service_role;

-- ---------------------------------------------------------------- the daily schedule (UTC)

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('grants-ops-daily', '0 12 * * *', $$select public.grant_ops_daily(now())$$);
