-- Planned pre-submission milestones (client_documents, internal, client_approval, submit_by) send no due or overdue reminder once the
-- application is submitted, awarded, declined or withdrawn (ruling T11-a); follow_up and report_due go on. No task is ticked.
-- Re-creates public.grant_ops_daily from 20261125000710 with only that stage filter added to the task part.
create or replace function public.grant_ops_daily(p_now timestamptz) returns jsonb
language sql security definer set search_path = ''
as $$
  with app as (
    select a.id, a.client_id, a.workspace_id, a.stage, private.grant_stage_open(a.stage) as open, r.reach,
           case when a.lead_user_id = any (r.reach) then a.lead_user_id end as lead,
           private.grant_workspace_audience(a.workspace_id) as staff,
           case when o.data_origin <> 'live' then 'Test data: ' else '' end as pre,
           'the ' || left(k.name, 50) || ' application for ' || left(o.title, 100) as words,
           '/clients/' || a.client_id || '/grants/applications/' || a.id as link,
           d.deadline_at, d.deadline_date,
           coalesce(to_char(d.deadline_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), d.deadline_date::text) as deadline_key,
           z.today, d.deadline_date - z.today as days -- calendar days in the deadline's zone (rulings T3-b, T5-a)
    from public.grant_applications a
    join public.clients c on c.id = a.client_id and c.deleted_at is null
    join public.grant_workspaces w on w.id = a.workspace_id and w.status = 'active'
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    cross join lateral (select private.grant_ops_reachable_users(a.workspace_id) as reach) r
    left join lateral private.grant_ops_deadline(a.id) d on true
    cross join lateral (select (p_now at time zone coalesce(d.deadline_tz, 'America/New_York'))::date as today) z
    where a.stage <> 'withdrawn'
  ),
  deadline as (
    select coalesce(sum(private.grant_ops_remind(x.client_id, array[x.lead] || x.staff,
             x.pre || 'The funder''s deadline for ' || x.words
               || case x.days when 0 then ' is today.' when 1 then ' is tomorrow.' else ' is in ' || x.days || ' days.' end,
             x.link, 'gops:deadline:' || x.id || ':' || x.deadline_key || ':' || x.threshold)), 0) as n
    from (select app.*, (select min(s) from unnest(array[14, 7, 3, 1, 0]) s where s >= app.days) as threshold
          from app where app.open and app.days between 0 and 14) x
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
      and (m.kind in ('follow_up', 'report_due') or app.stage not in ('submitted', 'awarded', 'declined', 'withdrawn'))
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
    from (select app.*,
                 (select count(*) from public.grant_package_items i
                  where i.workspace_id = app.workspace_id and i.application_id = app.id and i.required
                    and private.grant_package_item_status(i, app.deadline_date, app.today) in ('missing', 'requested')) as missing
          from app where app.open and app.days between 0 and 14) x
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
  ),
  client_waiting as (
    -- week 0 from 3 days of waiting, week 1 from 10, and so on
    select coalesce(sum(private.grant_ops_remind(app.client_id, array[app.lead],
             app.pre || 'Version ' || v.version_no || ' of ' || app.words || ' has waited more than 3 days for the client''s written approval.',
             app.link, 'gops:approval_waiting:' || v.id || ':' || (date_part('day', p_now - v.internal_approved_at)::int - 3) / 7)), 0) as n
    from app
    join public.grant_application_versions v on v.workspace_id = app.workspace_id and v.application_id = app.id
    where app.stage = 'client_review' and v.status = 'internal_approved' and v.internal_approved_at < p_now - interval '3 days'
      and not exists (select 1 from public.grant_client_approvals c
                      where c.workspace_id = v.workspace_id and c.version_id = v.id
                        and (c.decision = 'changes_requested'
                             or (c.decision = 'approved' and not exists (select 1 from public.grant_client_approvals r
                                                                          where r.workspace_id = c.workspace_id and r.revokes_id = c.id))))
  )
  select jsonb_build_object('deadline', (select n from deadline), 'deadline_changed', (select n from moved),
    'milestone_due', (select n from due), 'milestone_overdue', (select n from overdue), 'checklist_missing', (select n from checklist),
    'document_expires', (select n from expiring), 'version_waiting', (select n from waiting),
    'client_approval_waiting', (select n from client_waiting));
$$;
revoke execute on function public.grant_ops_daily(timestamptz) from public, anon, authenticated;
grant execute on function public.grant_ops_daily(timestamptz) to service_role;
