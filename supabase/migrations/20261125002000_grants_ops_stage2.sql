-- Grant platform Phase 5 stage 2, worker W1 (stage-2-decisions.md; final-review.md triage). Each function below is re-created from its newest
-- body with its full body and grants; only the lines its header names change.
--  * private.grant_milestone_silenced(kind, stage): the T11-a rule in one place (T12 M9): a planned pre-submission milestone (client documents,
--    internal review, client approval, submit by) stops reminding and counting once the application is submitted, awarded, declined or
--    withdrawn. The daily reminders, the board, Deadlines, My grant work and the analytics call it.
--  * Ruling D-1: a funder deadline with a date and no time ends at 23:59:59 on that date in the deadline's zone (America/New_York when none,
--    as ruling T5-a). grant_submissions.deadline_day_end records that the deadline was taken so; on_time stays generated from deadline_at.
--    A deadline with no date stays unknown. Rows recorded before this migration keep what they had.
--  * T9 M3: GR519 when a funder update's follow-up date is before the submission. T9 M1, M8 and T10 M4 change words and one code path.
--  * Re-review M2, T1 M3, T2 M3, T5 M4, T5 M5: one rule each, named in the function's header.
-- Additive only (C-6): one helper, one column on a Phase 5 table; no trigger, column or function on a shared CRM table; notifications are read
-- as private.grant_ops_remind reads them.

-- ---------------------------------------------------------------- the T11-a rule (T12 M9)

-- True for a planned pre-submission milestone of an application that is submitted or later: it sends no reminder, shows on no list and counts
-- as closed without being ticked (ruling T11-a). Follow-ups and reports never are.
create function private.grant_milestone_silenced(p_kind text, p_stage text) returns boolean
language sql immutable set search_path = ''
as $$
  select p_kind in ('client_documents', 'internal', 'client_approval', 'submit_by')
     and p_stage in ('submitted', 'awarded', 'declined', 'withdrawn');
$$;
revoke execute on function private.grant_milestone_silenced(text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the day-only deadline (ruling D-1)

alter table public.grant_submissions
  add column deadline_day_end boolean not null default false; -- the deadline had a date and no time, so deadline_at is 23:59:59 that day
comment on column public.grant_submissions.deadline_day_end is
  'Ruling D-1: the funder stated a day with no time, so deadline_at is 23:59:59 that day in deadline_tz (America/New_York when none).';

-- ---------------------------------------------------------------- public.grant_ops_daily

-- As 20261125001110_grants_ops_reminders_after_submit.sql; new: the T11-a rule through private.grant_milestone_silenced (T12 M9); "check your dates" also when the deadline is
-- removed, or moves back to the one the dates were planned from after an earlier notice (T5 M4); an attached document that has expired counts
-- as missing, as the checklist shows it (T5 M5).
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
             app.pre || 'The funder''s deadline for ' || app.words
               || case when app.deadline_date is null then ' was removed' else ' changed' end || ' after its dates were planned. Check your dates.',
             app.link, 'gops:dates_check:' || app.id || ':' || coalesce(app.deadline_key, 'none'))), 0) as n
    from app
    where app.open
      and exists (select 1 from public.grant_milestones m
                  where m.workspace_id = app.workspace_id and m.application_id = app.id and m.offset_days is not null)
      and (app.deadline_date is null -- removed (T5 M4)
           or exists (select 1 from public.grant_milestones m
                      where m.workspace_id = app.workspace_id and m.application_id = app.id and m.offset_days is not null
                        and case when app.deadline_at is not null then m.planned_from_close_at <> app.deadline_at
                                 else (m.planned_from_close_at at time zone m.due_tz)::date <> app.deadline_date end)
           -- moved back to the deadline the dates were planned from, after a "check your dates" for another one (T5 M4)
           or exists (select 1 from public.notifications n
                      where n.client_id = app.client_id and n.engine_key like 'gops:dates_check:' || app.id || ':%'
                        and n.engine_key not like 'gops:dates_check:' || app.id || ':' || app.deadline_key || ':%'))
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
      and not private.grant_milestone_silenced(m.kind, app.stage) -- ruling T11-a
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
                    and private.grant_package_item_status(i, app.deadline_date, app.today) in ('missing', 'requested', 'expired')) as missing -- expired counts as missing (T5 M5)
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

-- ---------------------------------------------------------------- public.grant_ops_board

-- As 20261125001210_grants_ops_views_fix.sql; new: the T11-a rule through private.grant_milestone_silenced (T12 M9).
create or replace function public.grant_ops_board(p_client_id bigint)
returns table (application_id bigint, workspace_id bigint, company text, opportunity_id bigint, grant_title text, funder_name text, stage text,
               column_key text, lead_user_id uuid, close_at timestamptz, close_tz text, close_date date, close_basis text, next_milestone_kind text,
               next_milestone_label text, next_milestone_due_at timestamptz, next_milestone_tz text, checklist_required int, checklist_ready int,
               test_data boolean)
language sql stable security definer set search_path = ''
as $$
  select a.id, a.workspace_id, k.name, o.id, o.title, o.funder_name, a.stage,
         case when a.stage in ('discovered', 'eligibility_review', 'client_information_needed') then 'finding'
              when a.stage in ('strategy_in_progress', 'strategy_approval') then 'strategy'
              when a.stage in ('drafting', 'internal_review') then 'writing'
              when a.stage = 'client_review' then 'client_review'
              when a.stage = 'ready_to_submit' then 'ready'
              when a.stage = 'submitted' then 'submitted'
              when a.stage in ('awarded', 'declined') then 'decided'
              else 'withdrawn' end,
         case when a.lead_user_id = any (private.grant_ops_reachable_users(a.workspace_id)) then a.lead_user_id end,
         d.deadline_at, d.deadline_tz, d.deadline_date, d.basis,
         m.kind, m.label, m.due_at, m.due_tz, c.required, c.ready, o.data_origin <> 'live'
  from public.grant_applications a
  join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id and w.status = 'active'
  join public.companies k on k.client_id = w.client_id and k.id = w.company_id
  join public.grant_opportunities o on o.id = a.opportunity_id
  left join lateral private.grant_ops_deadline(a.id) d on true
  left join lateral (
    select g.kind, g.label, t.due_at, g.due_tz
    from public.grant_milestones g
    join public.tasks t on t.client_id = g.client_id and t.id = g.task_id
    where g.workspace_id = a.workspace_id and g.application_id = a.id and t.done_at is null and t.due_at is not null
      and not private.grant_milestone_silenced(g.kind, a.stage) -- ruling T11-a
    order by t.due_at, g.id
    limit 1
  ) m on true
  cross join lateral (
    select count(*)::int as required,
           count(*) filter (where private.grant_package_item_status(i, d.deadline_date,
                                    (now() at time zone coalesce(d.deadline_tz, 'America/New_York'))::date) in ('accepted', 'waived'))::int as ready
    from public.grant_package_items i
    where i.workspace_id = a.workspace_id and i.application_id = a.id and i.required
  ) c
  where a.client_id = p_client_id and a.workspace_id in (select private.grant_workspace_ids())
  order by d.deadline_date nulls last, a.id;
$$;
revoke execute on function public.grant_ops_board(bigint) from public, anon;
grant execute on function public.grant_ops_board(bigint) to authenticated;

-- ---------------------------------------------------------------- public.grant_ops_deadlines

-- As 20261125001210_grants_ops_views_fix.sql; new: the T11-a rule through private.grant_milestone_silenced (T12 M9).
create or replace function public.grant_ops_deadlines(p_client_id bigint, p_from timestamptz, p_to timestamptz)
returns table (kind text, application_id bigint, company text, grant_title text, at timestamptz, tz text, due_date date, basis text,
               milestone_kind text, milestone_label text, assignee_user_id uuid, done boolean, test_data boolean)
language sql stable security definer set search_path = ''
as $$
  select x.kind, x.application_id, x.company, x.grant_title, x.at, x.tz, x.due_date, x.basis, x.milestone_kind, x.milestone_label,
         x.assignee_user_id, x.done, x.test_data
  from (
    select 'deadline' as kind, a.id as application_id, k.name as company, o.title as grant_title, d.deadline_at as at, d.deadline_tz as tz,
           d.deadline_date as due_date, d.basis, null::text as milestone_kind, null::text as milestone_label, null::uuid as assignee_user_id,
           false as done, o.data_origin <> 'live' as test_data
    from public.grant_applications a
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id and w.status = 'active'
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    cross join lateral private.grant_ops_deadline(a.id) d
    cross join lateral (select coalesce(d.deadline_tz, 'America/New_York') as z) z
    where a.client_id = p_client_id and a.workspace_id in (select private.grant_workspace_ids())
      and a.stage not in ('submitted', 'awarded', 'declined', 'withdrawn') and d.deadline_date is not null
      and case when d.deadline_at is not null then d.deadline_at >= p_from and d.deadline_at < p_to
               else (d.deadline_date + 1)::timestamp at time zone z.z > p_from and d.deadline_date::timestamp at time zone z.z < p_to end
    union all
    select 'milestone', a.id, k.name, o.title, t.due_at, g.due_tz, (t.due_at at time zone g.due_tz)::date, null, g.kind, g.label,
           t.assignee_user_id, t.done_at is not null, g.test_data
    from public.grant_milestones g
    join public.tasks t on t.client_id = g.client_id and t.id = g.task_id
    join public.grant_applications a on a.workspace_id = g.workspace_id and a.id = g.application_id
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id and w.status = 'active'
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    where g.client_id = p_client_id and g.workspace_id in (select private.grant_workspace_ids()) and t.due_at >= p_from and t.due_at < p_to
      and not private.grant_milestone_silenced(g.kind, a.stage) -- ruling T11-a
  ) x
  order by x.due_date, x.at nulls first, x.application_id;
$$;
revoke execute on function public.grant_ops_deadlines(bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.grant_ops_deadlines(bigint, timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------- public.grant_ops_my_work

-- As 20261125001210_grants_ops_views_fix.sql; new: the T11-a rule through private.grant_milestone_silenced (T12 M9).
create or replace function public.grant_ops_my_work(p_client_id bigint)
returns table (kind text, application_id bigint, company text, grant_title text, stage text, at timestamptz, tz text, due_date date,
               milestone_kind text, milestone_label text, task_id bigint, version_no int, overdue boolean, test_data boolean)
language sql stable security definer set search_path = ''
as $$
  select x.kind, x.application_id, x.company, x.grant_title, x.stage, x.at, x.tz, x.due_date, x.milestone_kind, x.milestone_label, x.task_id,
         x.version_no, x.overdue, x.test_data
  from (
    -- my open milestone tasks
    select 'task' as kind, a.id as application_id, k.name as company, o.title as grant_title, a.stage, t.due_at as at, g.due_tz as tz,
           (t.due_at at time zone g.due_tz)::date as due_date, g.kind as milestone_kind, g.label as milestone_label, t.id as task_id,
           null::int as version_no, t.due_at < now() as overdue, g.test_data
    from public.grant_milestones g
    join public.tasks t on t.client_id = g.client_id and t.id = g.task_id
    join public.grant_applications a on a.workspace_id = g.workspace_id and a.id = g.application_id
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id and w.status = 'active'
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    where g.client_id = p_client_id and g.workspace_id in (select private.grant_workspace_ids())
      and t.assignee_user_id = (select auth.uid()) and t.done_at is null and t.due_at is not null
      and not private.grant_milestone_silenced(g.kind, a.stage) -- ruling T11-a
    union all
    -- the applications I lead, with the funder's deadline
    select 'lead', a.id, k.name, o.title, a.stage, d.deadline_at, d.deadline_tz, d.deadline_date, null, null, null, null, false,
           o.data_origin <> 'live'
    from public.grant_applications a
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id and w.status = 'active'
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    left join lateral private.grant_ops_deadline(a.id) d on true
    where a.client_id = p_client_id and a.workspace_id in (select private.grant_workspace_ids())
      and a.lead_user_id = (select auth.uid()) and a.lead_user_id = any (private.grant_ops_reachable_users(a.workspace_id))
      and a.stage not in ('declined', 'withdrawn')
      and not exists (select 1 from public.grant_closeouts c
                      where c.workspace_id = a.workspace_id and c.application_id = a.id and c.closed_out_on is not null)
    union all
    -- versions waiting for the agency's approval (owners and admins)
    select 'approval', a.id, k.name, o.title, a.stage, v.created_at, null, null, null, null, null, v.version_no, false, v.test_data
    from public.grant_application_versions v
    join public.grant_applications a on a.workspace_id = v.workspace_id and a.id = v.application_id
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id and w.status = 'active'
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    where v.client_id = p_client_id and v.workspace_id in (select private.grant_workspace_ids()) and v.status = 'registered'
      and a.stage not in ('submitted', 'awarded', 'declined', 'withdrawn') and private.is_client_admin(p_client_id)
  ) x
  order by x.overdue desc, x.at nulls last, x.application_id;
$$;
revoke execute on function public.grant_ops_my_work(bigint) from public, anon;
grant execute on function public.grant_ops_my_work(bigint) to authenticated;

-- ---------------------------------------------------------------- public.grant_ops_analytics

-- As 20261125001510_grants_ops_final_fix.sql; new: the T11-a rule through private.grant_milestone_silenced (T12 M9); a task reopened after the submission closed it
-- counts as open again, as the page shows it (re-review M2).
create or replace function public.grant_ops_analytics(p_client_id bigint, p_from date, p_to date, p_lead uuid default null) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tz text;
  v_lo date := coalesce(p_from, '-infinity'::date);
  v_hi date := coalesce(p_to, 'infinity'::date);
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  select c.timezone into v_tz from public.clients c where c.id = p_client_id;

  return (
    with apps as (
      select a.id, a.workspace_id, a.stage, o.funder_name, w.status = 'active' as active, o.data_origin <> 'live' as test,
             case when a.lead_user_id = any (private.grant_ops_reachable_users(a.workspace_id)) then a.lead_user_id end as lead
      from public.grant_applications a
      join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id
      join public.grant_opportunities o on o.id = a.opportunity_id
      where a.client_id = p_client_id and a.workspace_id in (select private.grant_workspace_ids())
    ),
    scoped as (select * from apps where p_lead is null or lead = p_lead),
    live as (select * from scoped where not test),
    ms as (
      select g.application_id, t.due_at, t.done_at,
             (g.closed_by_submission_id is not null and t.done_at is not null) -- closed by the submission (ruling F-1); reopened, it is open
               or (t.done_at is null and g.closed_by_submission_id is null and private.grant_milestone_silenced(g.kind, l.stage)) as unticked
      from public.grant_milestones g
      join live l on l.workspace_id = g.workspace_id and l.id = g.application_id
      join public.tasks t on t.client_id = g.client_id and t.id = g.task_id
      where not g.test_data and t.due_at is not null
    ),
    subs as (
      select distinct on (s.application_id) s.submitted_at, s.requested_cents, s.on_time, l.funder_name
      from public.grant_submissions s
      join live l on l.workspace_id = s.workspace_id and l.id = s.application_id
      where not s.test_data
        and not exists (select 1 from public.grant_submissions n where n.workspace_id = s.workspace_id and n.supersedes_id = s.id)
      order by s.application_id, s.submitted_at desc, s.id desc
    ),
    subs_in as (select * from subs where (submitted_at at time zone v_tz)::date between v_lo and v_hi),
    outs_in as (
      select x.* from (
        select distinct on (o.application_id) o.decision, o.decided_on, o.amount_awarded_cents
        from public.grant_outcomes o
        join live l on l.workspace_id = o.workspace_id and l.id = o.application_id
        where not o.test_data
          and not exists (select 1 from public.grant_outcomes n where n.workspace_id = o.workspace_id and n.supersedes_id = o.id)
        order by o.application_id, o.id desc
      ) x
      where x.decided_on between v_lo and v_hi
    ),
    entries as (
      select e.application_id, e.to_stage, e.at
      from public.grant_application_events e
      join live l on l.workspace_id = e.workspace_id and l.id = e.application_id
    ),
    firsts as (select application_id, to_stage, min(at) as at from entries group by application_id, to_stage)
    select jsonb_build_object(
      'workload', (
        select coalesce(jsonb_agg(jsonb_build_object('lead', x.lead, 'open_applications', x.apps, 'open_tasks', x.open,
                                                     'overdue_tasks', x.overdue, 'deadlines_14_days', x.soon) order by x.lead nulls last), '[]')
        from (
          select l.lead,
                 count(*) filter (where l.stage not in ('awarded', 'declined', 'withdrawn')) as apps,
                 sum(m.open) as open, sum(m.overdue) as overdue,
                 count(*) filter (where l.stage not in ('submitted', 'awarded', 'declined', 'withdrawn')
                                    and d.deadline_date between (now() at time zone coalesce(d.deadline_tz, 'America/New_York'))::date
                                                            and (now() at time zone coalesce(d.deadline_tz, 'America/New_York'))::date + 14) as soon
          from live l
          left join lateral private.grant_ops_deadline(l.id) d on true
          cross join lateral (
            select count(*) filter (where ms.done_at is null and not ms.unticked) as open,
                   count(*) filter (where ms.done_at is null and not ms.unticked and ms.due_at < now()) as overdue
            from ms where ms.application_id = l.id
          ) m
          where l.active
          group by l.lead
        ) x
        where x.apps > 0 or x.open > 0),
      'throughput', jsonb_build_object(
        'entries', (
          select coalesce(jsonb_agg(jsonb_build_object('month', y.month, 'stage', y.to_stage, 'applications', y.n) order by y.month, y.to_stage), '[]')
          from (
            select to_char(e.at at time zone v_tz, 'YYYY-MM') as month, e.to_stage, count(distinct e.application_id) as n
            from entries e where (e.at at time zone v_tz)::date between v_lo and v_hi
            group by 1, 2
          ) y),
        'between', (
          select jsonb_agg(jsonb_build_object('from', p.a, 'to', p.b, 'days', coalesce((
                   select jsonb_agg(z.days order by z.days)
                   from (
                     select (t.at at time zone v_tz)::date - (f.at at time zone v_tz)::date as days
                     from firsts f
                     join firsts t on t.application_id = f.application_id and t.to_stage = p.b
                     join live l on l.id = f.application_id
                     where f.to_stage = p.a and t.at >= f.at and (t.at at time zone v_tz)::date between v_lo and v_hi
                       -- a decision counts where it stands: a correction to another decision moved the stage on (review I1)
                       and (p.b not in ('awarded', 'declined', 'withdrawn') or l.stage = p.b)
                   ) z), '[]')) order by p.n)
          from (values (1, 'drafting', 'submitted'), (2, 'client_review', 'ready_to_submit'), (3, 'submitted', 'awarded'),
                       (4, 'submitted', 'declined')) p (n, a, b))),
      'compliance', (
        select jsonb_build_object('on_time', count(*) filter (where on_time), 'late', count(*) filter (where not on_time),
                                  'deadline_unknown', count(*) filter (where on_time is null))
        from subs_in)
        || (
        select jsonb_build_object('tasks_on_time', count(*) filter (where done_at <= due_at and not unticked),
                                  'tasks_late', count(*) filter (where done_at > due_at and not unticked),
                                  'tasks_open', count(*) filter (where done_at is null and not unticked),
                                  'tasks_closed_unticked', count(*) filter (where unticked))
        from ms where (due_at at time zone v_tz)::date between v_lo and v_hi),
      'submitted', (
        select jsonb_build_object('cents', coalesce(sum(requested_cents), 0), 'submissions', count(*),
                                  'no_amount', count(*) filter (where requested_cents is null),
                                  'by_month', (
                                    select coalesce(jsonb_agg(jsonb_build_object('month', y.month, 'cents', y.cents, 'submissions', y.n) order by y.month), '[]')
                                    from (select to_char(submitted_at at time zone v_tz, 'YYYY-MM') as month, coalesce(sum(requested_cents), 0) as cents,
                                                 count(*) as n
                                          from subs_in group by 1) y),
                                  'by_funder', (
                                    select coalesce(jsonb_agg(jsonb_build_object('funder', y.funder_name, 'cents', y.cents, 'submissions', y.n)
                                                              order by y.funder_name nulls last), '[]')
                                    from (select funder_name, coalesce(sum(requested_cents), 0) as cents, count(*) as n
                                          from subs_in group by 1) y))
        from subs_in),
      'awards', (
        select jsonb_build_object('awarded', count(*) filter (where decision = 'awarded'), 'declined', count(*) filter (where decision = 'declined'),
                                  'withdrawn', count(*) filter (where decision = 'withdrawn'), 'cents', coalesce(sum(amount_awarded_cents), 0))
        from outs_in),
      'excluded_test_rows', (select count(*) from scoped where test)
    )
  );
end;
$$;
revoke execute on function public.grant_ops_analytics(bigint, date, date, uuid) from public, anon;
grant execute on function public.grant_ops_analytics(bigint, date, date, uuid) to authenticated;

-- ---------------------------------------------------------------- private.grant_ops_lead_cleanup

-- As 20261125001510_grants_ops_final_fix.sql; new: each cleared lead writes an audit row, as grant_application_lead_set does (T1 M3). Its trigger stays.
-- A staff row gone (taken off the workspace, or off the client account): each application of the workspace this person led loses its lead,
-- unless they still reach it as an owner or admin, and the owners and admins are told; each
-- cleared lead is audited (grant_application.lead_set, to no one). A workspace deleted with its staff tells no one. A
-- test-data notice starts with "Test data: ".
create or replace function private.grant_ops_lead_cleanup() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
begin
  if not exists (select 1 from public.grant_workspaces w where w.id = old.workspace_id)
     or old.user_id = any (private.grant_ops_reachable_users(old.workspace_id)) then
    return null;
  end if;
  for v in
    update public.grant_applications a set lead_user_id = null
    where a.workspace_id = old.workspace_id and a.lead_user_id = old.user_id
    returning a.id, a.client_id, a.opportunity_id
  loop
    perform private.audit((select c.agency_id from public.clients c where c.id = v.client_id), v.client_id, 'grant_application.lead_set',
      'grant_application', v.id::text, jsonb_build_object('lead_user_id', old.user_id), jsonb_build_object('lead_user_id', null), (select auth.uid()));
    perform private.grant_notify(v.client_id, private.grant_admins(v.client_id),
      case when o.data_origin <> 'live' then 'Test data: ' else '' end
        || 'No one leads the ' || left(k.name, 80) || ' application for ' || left(o.title, 150) || ' now. Choose a new lead.',
      '/clients/' || v.client_id || '/grants/applications/' || v.id, 'gops:lead_cleared:' || v.id)
    from public.grant_workspaces w
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = v.opportunity_id
    where w.id = old.workspace_id;
  end loop;
  return null;
end;
$$;
revoke execute on function private.grant_ops_lead_cleanup() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- public.grant_milestone_plan

-- As 20261125000210_grants_ops_milestones_fix.sql; new: a kind the application already has a milestone of, planned or added by hand, is skipped, so the plan never makes a
-- second task of it (T2 M3). src/lib/grants/ops/next-step.ts planAhead mirrors this plan.
-- Plans the dates (spec §5.2): each of the four milestones still ahead becomes a task for the lead, counted back from the funder's deadline
-- (private.grant_ops_deadline: the agency's approved review first), in its zone (New York for an unknown time when the record names none: the
-- US federal default grantStatus already uses for archive dates); returns {"made": [milestone ids], "too_late": [kinds]}. A kind this
-- application already has a milestone of, planned or added by hand, is skipped (a second click makes no second set, nor a duplicate task). 42501 for an application the caller does not
-- reach (or none); GR014 for an archived workspace; GR502 when there is no deadline date; GR501 when the application has no lead who works on
-- this customer's grants (ruling T1-a: choose the lead first); P0002 for a workspace with no primary contact. Audited when it made something.
create or replace function public.grant_milestone_plan(p_application_id bigint) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_d record;
  v_tz text;
  v_no_lead boolean;
  v_made bigint[] := '{}';
  v_late text[] := '{}';
  r record;
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update; -- one plan at a time per application
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  select d.* into v_d from private.grant_ops_deadline(v_app.id) d;
  v_tz := coalesce(v_d.deadline_tz, 'America/New_York');
  v_no_lead := v_app.lead_user_id is null or v_app.lead_user_id <> all (private.grant_ops_reachable_users(v_app.workspace_id));

  -- the dates raise GR502 before the lead is asked for: a grant with no deadline needs dates by hand whoever leads it
  for r in select * from private.grant_milestone_dates(v_d.deadline_at, v_d.deadline_date, v_tz, v_d.basis) loop
    if v_no_lead then
      raise exception 'Choose a person who works on this customer''s grants.' using errcode = 'GR501';
    end if;
    if exists (select 1 from public.grant_milestones m
               where m.workspace_id = v_app.workspace_id and m.application_id = v_app.id and m.kind = r.kind) then -- planned or by hand (T2 M3)
      continue;
    elsif r.due_at <= now() then
      v_late := v_late || r.kind;
    else
      v_made := v_made || private.grant_milestone_make(v_app, r.kind, r.due_at, v_tz, v_app.lead_user_id, null, r.planned_from, r.offset_days);
    end if;
  end loop;

  if cardinality(v_made) > 0 then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_milestone.plan',
      'grant_application', v_app.id::text, null, jsonb_build_object('made', v_made, 'too_late', v_late, 'due_tz', v_tz), (select auth.uid()));
  end if;
  return jsonb_build_object('made', to_jsonb(v_made), 'too_late', to_jsonb(v_late));
end;
$$;
revoke execute on function public.grant_milestone_plan(bigint) from public, anon;
grant execute on function public.grant_milestone_plan(bigint) to authenticated;

-- ---------------------------------------------------------------- public.grant_submission_record

-- As 20261125001510_grants_ops_final_fix.sql; new: a deadline with a date and no time is taken as ending at 23:59:59 that day in its zone (America/New_York when none),
-- so the submission is on time or late and deadline_day_end says so (ruling D-1); a deadline with no date stays unknown (on_time null). A
-- malformed or out-of-range time is 22023, so 22008 is only the approval rule (T9 M1).
-- Records the submission the client made in the funder's portal (spec §5.6, §9.9) and returns its id. p: version_id, submitted_at and
-- submitted_tz (F2), submitted_by_name (the client's representative), channel, confirmation_number and confirmation_document_id (one at
-- least), requested_cents (optional), supersedes_id (a corrected resubmission), note (optional); any other key, submitted_by_party,
-- deadline_at and test_data included, is ignored (D5-4, T2-b, C-8). At ready_to_submit it moves the application to submitted with an event;
-- at submitted it records a corrected resubmission and the stage stays. Once the application has a submission, each new one names the newest
-- it replaces (after a technical rejection, the rejected one), so one submission counts per application. Every open "Submit by" milestone
-- task of the application is done at the client's submitted_at; every other open pre-submission milestone task (client documents, internal
-- review, client approval) is closed now and its milestone names this submission (ruling F-1). The owners and admins are told (not the
-- recorder). The funder's deadline is stored as private.grant_ops_deadline gives it, or, for a date with no time, as 23:59:59 that day in its
-- zone (America/New_York when none) with deadline_day_end set (ruling D-1).
-- 42501, GR014 as private.grant_version_for_write; 22008 for a time dated before the client's approval in force (a person approves before
-- anything is submitted); 22023 for a channel outside the list, a time missing, malformed, out of range or in the future, a zone that does not
-- exist, a name missing or over 200 characters, a confirmation number over 100, an amount of 0 or less, a note outside 10 to 1,000, a withdrawn version, an application not at
-- ready_to_submit or submitted, and a later submission that does not name the one it replaces; GR508 with neither a confirmation number nor a
-- receipt; GR504 for a version a newer one replaced; GR513 while the latest eligibility decision is INELIGIBLE; GR505 with no client approval
-- in force; P0002 for a replaced submission that is not this application's newest; 23503 for a receipt that is not this workspace's document
-- (R1); 55000 for one not stored; CR020 for a sensitive number in the name, number or note. A test-data notice starts with "Test data: ".
-- Audited (ids only, and the count of milestones the submission closed).
create or replace function public.grant_submission_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_version public.grant_application_versions := private.grant_version_for_write((p ->> 'version_id')::bigint);
  v_app public.grant_applications;
  v_at timestamptz;
  v_tz text := p ->> 'submitted_tz';
  v_name text := nullif(btrim(p ->> 'submitted_by_name'), '');
  v_channel text := p ->> 'channel';
  v_number text := nullif(btrim(p ->> 'confirmation_number'), '');
  v_receipt bigint := (p ->> 'confirmation_document_id')::bigint;
  v_cents bigint := (p ->> 'requested_cents')::bigint;
  v_supersedes bigint := (p ->> 'supersedes_id')::bigint;
  v_note text := nullif(btrim(p ->> 'note'), '');
  v_approval public.grant_client_approvals;
  v_stored boolean;
  v_tasks bigint[];
  v_closed int;
  v_on_time boolean;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  -- a malformed or out-of-range time is the 22023 below, so 22008 only means "dated before the approval" (T9 M1)
  begin
    v_at := (p ->> 'submitted_at')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
    v_at := null;
  end;
  if v_channel is null or v_channel not in ('grants_gov', 'funder_portal', 'email', 'mail', 'other') then
    raise exception 'Choose how it was submitted.' using errcode = '22023';
  end if;
  if v_at is null or v_tz is null or not private.grant_tz_valid(v_tz) then
    raise exception 'Enter when the funder accepted it, with its time zone, as the receipt shows.' using errcode = '22023';
  elsif v_at > now() then
    raise exception 'A submission cannot be in the future. Check the date, time and zone.' using errcode = '22023';
  end if;
  if v_name is null or char_length(v_name) > 200 then
    raise exception 'Enter the name of the client''s representative who submitted it, 200 characters at most.' using errcode = '22023';
  end if;
  if char_length(v_number) > 100 then
    raise exception 'A confirmation number is 100 characters at most.' using errcode = '22023';
  end if;
  if v_cents <= 0 then
    raise exception 'The amount asked for is above 0, or left out when the application does not state it.' using errcode = '22023';
  end if;
  if char_length(v_note) not between 10 and 1000 then
    raise exception 'A note is 10 to 1,000 characters.' using errcode = '22023';
  end if;
  if v_number is null and v_receipt is null then
    raise exception 'Enter the funder''s confirmation number or attach the receipt.' using errcode = 'GR508';
  end if;
  if v_version.status = 'withdrawn' then
    raise exception 'This version was withdrawn.' using errcode = '22023';
  elsif v_version.status = 'superseded' or v_version.id is distinct from private.grant_version_current(v_version.application_id) then
    raise exception 'A newer version replaced this one. Use the newest version.' using errcode = 'GR504';
  end if;
  select a.* into v_app from public.grant_applications a where a.id = v_version.application_id;
  if v_app.eligibility_decision = 'ineligible' then
    raise exception 'This customer must be eligible for the grant as it is now before writing starts. Check eligibility again.'
      using errcode = 'GR513';
  end if;
  select c.* into v_approval from public.grant_client_approvals c where c.id = private.grant_version_approved(v_version.id);
  if not found then
    raise exception 'The client must approve this exact version in writing before it can be submitted.' using errcode = 'GR505';
  end if;
  -- a person approves before anything is submitted; its own code, so the action says it on the field
  if v_at < v_approval.client_decided_at then
    raise exception 'This submission is dated before the client approved this version. Check the date, time and zone on the receipt.'
      using errcode = '22008';
  end if;
  -- one submission counts per application (Review Focus 4): once there is one, each new one replaces the newest, after a technical rejection
  -- too
  if v_supersedes is null
     and exists (select 1 from public.grant_submissions s where s.workspace_id = v_app.workspace_id and s.application_id = v_app.id) then
    raise exception 'This application was submitted. A corrected submission names the submission it replaces.' using errcode = '22023';
  elsif v_app.stage not in ('ready_to_submit', 'submitted') then
    raise exception 'A submission is recorded once the client''s approval makes the application ready to submit.' using errcode = '22023';
  end if;
  -- a replaced submission is this application's newest: nothing replaced it yet
  if v_supersedes is not null and not exists (
      select 1 from public.grant_submissions s
      where s.workspace_id = v_app.workspace_id and s.application_id = v_app.id and s.id = v_supersedes
        and not exists (select 1 from public.grant_submissions n where n.workspace_id = s.workspace_id and n.supersedes_id = s.id)) then
    raise exception 'Choose the newest submission of this application to replace.' using errcode = 'P0002';
  end if;
  if v_receipt is not null then
    select d.status = 'stored' into v_stored
    from public.grant_documents g
    join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    where g.workspace_id = v_app.workspace_id and g.vault_document_id = v_receipt;
    if not found then
      raise exception 'Choose one of this customer''s grant documents.' using errcode = '23503';
    elsif not v_stored then
      raise exception 'This file is not stored. Finish the upload first.' using errcode = '55000';
    end if;
  end if;

  insert into public.grant_submissions (client_id, workspace_id, application_id, version_id, approval_id, submitted_at, submitted_tz,
                                        submitted_by_name, channel, confirmation_number, confirmation_document_id, requested_cents, deadline_at,
                                        deadline_tz, deadline_day_end, supersedes_id, note, test_data, recorded_by)
  select v_app.client_id, v_app.workspace_id, v_app.id, v_version.id, v_approval.id, v_at, v_tz, v_name, v_channel, v_number, v_receipt, v_cents,
         coalesce(d.deadline_at, (d.deadline_date + time '23:59:59') at time zone z.tz),
         case when d.deadline_at is null and d.deadline_date is not null then z.tz else d.deadline_tz end,
         d.deadline_at is null and d.deadline_date is not null, v_supersedes, v_note, o.data_origin <> 'live', v_me
  from public.grant_opportunities o
  left join lateral private.grant_ops_deadline(v_app.id) d on true -- the funder's deadline (ruling T2-b)
  -- a day with no time ends at 23:59:59 in its zone, New York when none (rulings D-1, T5-a); no date stays unknown
  cross join lateral (select coalesce(d.deadline_tz, 'America/New_York') as tz) z
  where o.id = v_app.opportunity_id
  returning id, on_time into v_id, v_on_time;

  if v_app.stage = 'ready_to_submit' then
    perform set_config('app.grant_ops_move', 'submitted:' || v_app.id, true);
    perform private.grant_version_stage_move(v_app, 'submitted', 'Version ' || v_version.version_no || ' submitted by the client.');
    perform set_config('app.grant_ops_move', '', true);
  end if;
  -- the "Submit by" milestone is met when the client submitted (final review Minor 2), as grant_application_withdraw completes its task; the
  -- other open pre-submission milestones are closed by this submission and say so (ruling F-1). A milestone already done stays as it was.
  with done as (
    update public.tasks t set done_at = case when m.kind = 'submit_by' then least(now(), v_at) else now() end
    from public.grant_milestones m
    where m.workspace_id = v_app.workspace_id and m.application_id = v_app.id
      and m.kind in ('client_documents', 'internal', 'client_approval', 'submit_by')
      and t.client_id = m.client_id and t.id = m.task_id and t.done_at is null
    returning t.id, m.id as milestone_id, m.kind
  ),
  marked as (
    update public.grant_milestones m set closed_by_submission_id = v_id
    from done where m.id = done.milestone_id and done.kind <> 'submit_by'
    returning m.id
  )
  select coalesce(array_agg(done.id order by done.id) filter (where done.kind = 'submit_by'), '{}'), (select count(*) from marked)
  into v_tasks, v_closed from done;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_submission.record',
    'grant_submission', v_id::text, null,
    jsonb_build_object('version_id', v_version.id, 'approval_id', v_approval.id, 'supersedes_id', v_supersedes, 'channel', v_channel,
                       'confirmation_document_id', v_receipt, 'on_time', v_on_time, 'stage', 'submitted', 'completed_task_ids', to_jsonb(v_tasks),
                       'closed_milestones', v_closed),
    v_me);
  perform private.grant_notify(v_app.client_id, array_remove(private.grant_admins(v_app.client_id), v_me),
    (select case when o.data_origin <> 'live' then 'Test data: ' else '' end from public.grant_opportunities o where o.id = v_app.opportunity_id)
      || 'The client submitted version ' || v_version.version_no || ' of ' || private.grant_ops_application_words(v_app.id)
      || case when not v_on_time then ', after the funder''s deadline' else '' end || '. Record what the funder says next.',
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:submitted:' || v_id);
  return v_id;
end;
$$;
revoke execute on function public.grant_submission_record(jsonb) from public, anon;
grant execute on function public.grant_submission_record(jsonb) to authenticated;

-- ---------------------------------------------------------------- public.grant_funder_event_record

-- As 20261125000900_grants_ops_submissions.sql; new: GR519 for a follow-up date before the submission's time (T9 M3).
-- Records what the funder said about a submission (spec §5.6, §9.10) and returns its id. p: submission_id, kind, occurred_at and occurred_tz
-- (F2), channel, summary (optional, at most 1,000 characters), document_id (optional), follow_up_due_at (optional); any other key, test_data
-- included, is ignored (C-8). A follow-up date makes a follow_up milestone task, due then in occurred_tz, for the lead (the recorder when no
-- lead works on this customer's grants: ruling T1-a), its title naming no grant or company (ruling PF-1), and tells its assignee (not the
-- recorder). A rejected_technical update on the application's newest submission while it is submitted moves it back to ready_to_submit with
-- an event (the approval of the unchanged version stays in force), and tells the lead, owners and admins (not the recorder). 42501 for a
-- submission the caller does not reach (or none); GR014 for an archived workspace; 22023 for a kind or channel outside the list, a time missing
-- or in the future, a zone that does not exist, a summary over 1,000 characters, and a technical rejection of a submission another replaced or
-- of an application not at submitted; 23503 for a document that is not this workspace's (R1); 55000 for one not stored; P0002 for a follow-up
-- on a workspace with no primary contact (the task's contact); CR020 for a sensitive number in the summary; GR519 for a follow-up
-- date before the submission's time. A test-data notice starts with
-- "Test data: ". Audited (ids only).
create or replace function public.grant_funder_event_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_submission public.grant_submissions;
  v_kind text := p ->> 'kind';
  v_at timestamptz := (p ->> 'occurred_at')::timestamptz;
  v_tz text := p ->> 'occurred_tz';
  v_channel text := p ->> 'channel';
  v_summary text := nullif(btrim(p ->> 'summary'), '');
  v_document bigint := (p ->> 'document_id')::bigint;
  v_follow timestamptz := (p ->> 'follow_up_due_at')::timestamptz;
  v_stored boolean;
  v_lead uuid;
  v_assignee uuid;
  v_milestone bigint;
  v_rejected boolean := v_kind = 'rejected_technical';
  v_pre text;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  -- the application's lock, as the other writers take it: one stage move at a time
  select a.* into v_app from public.grant_applications a
  where a.id = (select s.application_id from public.grant_submissions s where s.id = (p ->> 'submission_id')::bigint)
    and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'submission not found' using errcode = '42501';
  end if;
  select s.* into v_submission from public.grant_submissions s where s.id = (p ->> 'submission_id')::bigint;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if v_kind is null or v_kind not in ('received', 'validated', 'rejected_technical', 'under_review', 'information_requested',
                                      'interview_or_site_visit', 'other') then
    raise exception 'Choose what the funder said.' using errcode = '22023';
  end if;
  if v_channel is null or v_channel not in ('portal', 'email', 'letter', 'phone', 'meeting') then
    raise exception 'Choose how the funder said it.' using errcode = '22023';
  end if;
  if v_at is null or v_tz is null or not private.grant_tz_valid(v_tz) then
    raise exception 'Enter when the funder said it, with its time zone.' using errcode = '22023';
  elsif v_at > now() then
    raise exception 'A funder update cannot be in the future. Check the date, time and zone.' using errcode = '22023';
  end if;
  if char_length(v_summary) > 1000 then
    raise exception 'A summary is 1,000 characters at most.' using errcode = '22023';
  end if;
  if v_follow < v_submission.submitted_at then
    raise exception 'The follow-up date is before the client submitted the application. Choose a date after the submission.' using errcode = 'GR519';
  end if;
  if v_rejected and (v_app.stage <> 'submitted' or exists (
      select 1 from public.grant_submissions n where n.workspace_id = v_submission.workspace_id and n.supersedes_id = v_submission.id)) then
    raise exception 'A technical rejection is recorded on the newest submission while the application is submitted.' using errcode = '22023';
  end if;
  if v_document is not null then
    select d.status = 'stored' into v_stored
    from public.grant_documents g
    join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    where g.workspace_id = v_app.workspace_id and g.vault_document_id = v_document;
    if not found then
      raise exception 'Choose one of this customer''s grant documents.' using errcode = '23503';
    elsif not v_stored then
      raise exception 'This file is not stored. Finish the upload first.' using errcode = '55000';
    end if;
  end if;

  v_lead := case when v_app.lead_user_id = any (private.grant_ops_reachable_users(v_app.workspace_id)) then v_app.lead_user_id end;
  if v_follow is not null then
    v_assignee := coalesce(v_lead, v_me);
    v_milestone := private.grant_milestone_make(v_app, 'follow_up', v_follow, v_tz, v_assignee, null, null, null);
  end if;
  insert into public.grant_funder_events (client_id, workspace_id, application_id, submission_id, kind, occurred_at, occurred_tz, channel, summary,
                                          document_id, follow_up_due_at, follow_up_milestone_id, test_data, recorded_by)
  select v_app.client_id, v_app.workspace_id, v_app.id, v_submission.id, v_kind, v_at, v_tz, v_channel, v_summary, v_document, v_follow,
         v_milestone, o.data_origin <> 'live', v_me
  from public.grant_opportunities o where o.id = v_app.opportunity_id
  returning id, case when test_data then 'Test data: ' else '' end into v_id, v_pre;

  if v_rejected then
    perform set_config('app.grant_ops_move', 'ready_to_submit:' || v_app.id, true);
    perform private.grant_version_stage_move(v_app, 'ready_to_submit',
      'The funder turned back the submission for a technical problem. The client fixes it and submits it again.');
    perform set_config('app.grant_ops_move', '', true);
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_funder_event.record',
    'grant_funder_event', v_id::text, null,
    jsonb_build_object('submission_id', v_submission.id, 'kind', v_kind, 'document_id', v_document, 'follow_up_milestone_id', v_milestone,
                       'stage', case when v_rejected then 'ready_to_submit' else v_app.stage end),
    v_me);
  if v_milestone is not null then
    perform private.grant_notify(v_app.client_id, array_remove(array[v_assignee], v_me),
      v_pre || 'The funder''s update on ' || private.grant_ops_application_words(v_app.id) || ' needs a follow-up. Your task is on the application.',
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:funder_follow_up:' || v_id);
  end if;
  if v_rejected then
    perform private.grant_notify(v_app.client_id, array_remove(array[v_lead] || private.grant_admins(v_app.client_id), v_me),
      v_pre || 'The funder turned back the submission of ' || private.grant_ops_application_words(v_app.id)
        || ' for a technical problem. The client fixes it and submits it again; record the new submission when they have.',
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:funder_rejected:' || v_id);
  end if;
  return v_id;
end;
$$;
revoke execute on function public.grant_funder_event_record(jsonb) from public, anon;
grant execute on function public.grant_funder_event_record(jsonb) to authenticated;

-- ---------------------------------------------------------------- private.grant_ops_stage_guard

-- As 20261125001000_grants_ops_outcomes.sql; new: the second GR509 says the words of spec §5.10, and the rule it enforces moves to the hint (T9 M8). Its triggers stay.
-- Refuses a stage move that breaks a Phase 5 invariant, whoever moves it. Every move no section names passes unchanged (C-1).
create or replace function private.grant_ops_stage_guard() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_move text := current_setting('app.grant_ops_move', true); -- set by the writer making the move, for this transaction only
begin
  -- the outside track (Task 1): the strategy steps do not apply
  if new.prep_track = 'outside' and new.stage in ('strategy_in_progress', 'strategy_approval') then
    raise exception 'This application is being prepared outside the platform, so the strategy steps do not apply.' using errcode = 'GR512';
  end if;
  -- the client's approval (Task 7): ready to submit only with an approval in force for the current version
  if new.stage = 'ready_to_submit' and private.grant_version_approved(private.grant_version_current(new.id)) is null then
    raise exception 'The client must approve this exact version in writing before it can be submitted.' using errcode = 'GR505';
  end if;
  -- the submission (Task 9): submitted only by grant_submission_record, with the current version's submission written in this transaction
  if new.stage = 'submitted' and (v_move is distinct from 'submitted:' || new.id or not exists (
      select 1 from public.grant_submissions s
      where s.workspace_id = new.workspace_id and s.application_id = new.id and s.version_id = private.grant_version_current(new.id)
        and s.created_at = now())) then
    raise exception 'This application has not been submitted yet.' using errcode = 'GR509';
  end if;
  -- back from submitted to ready to submit only by grant_funder_event_record's technical rejection, written in this transaction
  if old.stage = 'submitted' and new.stage = 'ready_to_submit' and (v_move is distinct from 'ready_to_submit:' || new.id or not exists (
      select 1 from public.grant_funder_events e
      where e.workspace_id = new.workspace_id and e.application_id = new.id and e.kind = 'rejected_technical' and e.created_at = now())) then
    raise exception 'This application has not been submitted yet.' using errcode = 'GR509', -- the words of spec §5.10 (T9 M8)
      hint = 'A submitted application goes back to ready to submit only through the funder''s technical rejection.';
  end if;
  -- the decision (Task 10): out of submitted to awarded, declined or withdrawn only by grant_outcome_record, with that outcome written in this
  -- transaction
  if old.stage = 'submitted' and new.stage in ('awarded', 'declined', 'withdrawn') and (v_move is distinct from new.stage || ':' || new.id or not exists (
      select 1 from public.grant_outcomes o
      where o.workspace_id = new.workspace_id and o.application_id = new.id and o.decision = new.stage and o.created_at = now())) then
    raise exception 'Attach the funder''s notice (the award or decline letter or email).' using errcode = 'GR510';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_ops_stage_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- public.grant_outcome_record

-- As 20261125001000_grants_ops_outcomes.sql; new: a correction that keeps the decision (an amount-only correction) says the details changed and does not repeat the next
-- step (T10 M4).
-- Records the funder's decision on a submission (spec §5.7, §9.11) and returns its id. p: submission_id (the application's newest), decision,
-- decided_on (the date on the notice), notice_document_id (awarded and declined), amount_awarded_cents (awarded; ignored otherwise),
-- award_number, period_start, period_end, match_required_cents, feedback_summary, feedback_score_text (kept exactly as given), feedback_document_id,
-- supersedes_id and correction_note (a correction); any other key, test_data included, is ignored (C-8). A first decision moves the application
-- from submitted to the decision's stage with an event; a correction names the application's current outcome, needs an owner or admin and a
-- note, and moves the stage when the decision changes. Owners, admins and the lead (when reachable, ruling T1-a) are told, not the recorder.
-- 42501 for a submission the caller does not reach (or none); GR014 for an archived workspace; GR004 for a correction by staff; 22023 for a
-- decision outside the list, no date, an award number over 100 characters, a period ending before it starts, a cost share below 0, feedback
-- over 4,000 or a score over 100 characters, a correction note missing or outside 10 to 1,000 (or given without a correction), a submission
-- another replaced, a second decision that names no correction, and a closed-out award corrected into another decision; 22008 for a date in
-- the future; GR509 for an application not at submitted; GR510 without the notice; GR511 without an amount above 0; P0002 for a corrected row
-- that is not the application's current outcome; 23503 for a document that is not this workspace's (R1); 55000 for one not stored; CR020 for a
-- sensitive number in the text. A test-data notice starts with "Test data: ". Audited (ids only).
create or replace function public.grant_outcome_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_submission public.grant_submissions;
  v_decision text := p ->> 'decision';
  v_on date := (p ->> 'decided_on')::date;
  v_notice bigint := (p ->> 'notice_document_id')::bigint;
  v_cents bigint := case when p ->> 'decision' = 'awarded' then (p ->> 'amount_awarded_cents')::bigint end;
  v_number text := nullif(btrim(p ->> 'award_number'), '');
  v_start date := (p ->> 'period_start')::date;
  v_end date := (p ->> 'period_end')::date;
  v_match bigint := (p ->> 'match_required_cents')::bigint;
  v_summary text := nullif(btrim(p ->> 'feedback_summary'), '');
  v_score text := nullif(p ->> 'feedback_score_text', ''); -- as the funder wrote it (spec §5.7)
  v_feedback bigint := (p ->> 'feedback_document_id')::bigint;
  v_supersedes bigint := (p ->> 'supersedes_id')::bigint;
  v_note text := nullif(btrim(p ->> 'correction_note'), '');
  v_agency bigint;
  v_old public.grant_outcomes;
  v_doc bigint;
  v_stored boolean;
  v_words text;
  v_lead uuid;
  v_pre text;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  -- the application's lock, as the other writers take it: one stage move at a time
  select a.* into v_app from public.grant_applications a
  where a.id = (select s.application_id from public.grant_submissions s where s.id = (p ->> 'submission_id')::bigint)
    and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'submission not found' using errcode = '42501';
  end if;
  select s.* into v_submission from public.grant_submissions s where s.id = (p ->> 'submission_id')::bigint;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_app.client_id);
  if v_supersedes is not null and not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if v_decision is null or v_decision not in ('awarded', 'declined', 'withdrawn') then
    raise exception 'Choose what the funder decided.' using errcode = '22023';
  end if;
  if v_on is null then
    raise exception 'Enter the date on the funder''s notice.' using errcode = '22023';
  elsif v_on > current_date then
    raise exception 'A decision cannot be dated in the future. Check the date on the notice.' using errcode = '22008';
  end if;
  if v_decision <> 'withdrawn' and v_notice is null then
    raise exception 'Attach the funder''s notice (the award or decline letter or email).' using errcode = 'GR510';
  end if;
  if v_decision = 'awarded' and (v_cents is null or v_cents <= 0) then
    raise exception 'Enter the amount awarded.' using errcode = 'GR511';
  end if;
  if char_length(v_number) > 100 then
    raise exception 'An award number is 100 characters at most.' using errcode = '22023';
  end if;
  if v_end < v_start then
    raise exception 'The award period ends before it starts.' using errcode = '22023';
  end if;
  if v_match < 0 then
    raise exception 'A cost share is 0 or more, or left out when the notice does not state it.' using errcode = '22023';
  end if;
  if char_length(v_summary) > 4000 or char_length(v_score) > 100 then
    raise exception 'Feedback is 4,000 characters at most, and a score 100.' using errcode = '22023';
  end if;
  if (v_supersedes is null) <> (v_note is null) or char_length(v_note) not between 10 and 1000 then
    raise exception 'A correction names the decision it corrects and says why, in 10 to 1,000 characters.' using errcode = '22023';
  end if;
  -- one submission counts per application: the decision is on the newest
  if exists (select 1 from public.grant_submissions n where n.workspace_id = v_submission.workspace_id and n.supersedes_id = v_submission.id) then
    raise exception 'Record the decision on the newest submission of this application.' using errcode = '22023';
  end if;
  if v_supersedes is null then
    if exists (select 1 from public.grant_outcomes o where o.workspace_id = v_app.workspace_id and o.application_id = v_app.id) then
      raise exception 'This application has a decision. A correction names the decision it corrects.' using errcode = '22023';
    elsif v_app.stage <> 'submitted' then
      raise exception 'This application has not been submitted yet.' using errcode = 'GR509';
    end if;
  else
    -- the corrected row is the application's outcome: nothing corrected it yet
    select o.* into v_old from public.grant_outcomes o
    where o.workspace_id = v_app.workspace_id and o.application_id = v_app.id and o.id = v_supersedes
      and not exists (select 1 from public.grant_outcomes n where n.workspace_id = o.workspace_id and n.supersedes_id = o.id);
    if not found then
      raise exception 'Choose the current decision of this application to correct.' using errcode = 'P0002';
    end if;
    if v_old.decision = 'awarded' and v_decision <> 'awarded'
       and exists (select 1 from public.grant_closeouts c where c.application_id = v_app.id) then
      raise exception 'This award is closed out, so it stays an award.' using errcode = '22023';
    end if;
  end if;
  foreach v_doc in array array_remove(array[v_notice, v_feedback], null) loop
    select d.status = 'stored' into v_stored
    from public.grant_documents g
    join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    where g.workspace_id = v_app.workspace_id and g.vault_document_id = v_doc;
    if not found then
      raise exception 'Choose one of this customer''s grant documents.' using errcode = '23503';
    elsif not v_stored then
      raise exception 'This file is not stored. Finish the upload first.' using errcode = '55000';
    end if;
  end loop;

  insert into public.grant_outcomes (client_id, workspace_id, application_id, submission_id, decision, decided_on, notice_document_id,
                                     amount_awarded_cents, award_number, period_start, period_end, match_required_cents, feedback_summary,
                                     feedback_score_text, feedback_document_id, supersedes_id, correction_note, test_data, recorded_by)
  select v_app.client_id, v_app.workspace_id, v_app.id, v_submission.id, v_decision, v_on, v_notice, v_cents, v_number, v_start, v_end, v_match,
         v_summary, v_score, v_feedback, v_supersedes, v_note, o.data_origin <> 'live', v_me
  from public.grant_opportunities o where o.id = v_app.opportunity_id
  returning id, case when test_data then 'Test data: ' else '' end into v_id, v_pre;

  v_words := case v_decision when 'awarded' then 'The funder awarded the grant.' when 'declined' then 'The funder declined the application.'
                             else 'The client withdrew the application after submitting it.' end;
  if v_supersedes is null then
    perform set_config('app.grant_ops_move', v_decision || ':' || v_app.id, true);
    perform private.grant_version_stage_move(v_app, v_decision, v_words);
    perform set_config('app.grant_ops_move', '', true);
  elsif v_decision <> v_app.stage then
    perform private.grant_version_stage_move(v_app, v_decision, 'Decision corrected. ' || v_words);
  end if;
  perform private.audit(v_agency, v_app.client_id, case when v_supersedes is null then 'grant_outcome.record' else 'grant_outcome.correct' end,
    'grant_outcome', v_id::text, null,
    jsonb_build_object('submission_id', v_submission.id, 'decision', v_decision, 'notice_document_id', v_notice,
                       'feedback_document_id', v_feedback, 'supersedes_id', v_supersedes, 'stage', v_decision),
    v_me);
  v_lead := case when v_app.lead_user_id = any (private.grant_ops_reachable_users(v_app.workspace_id)) then v_app.lead_user_id end;
  v_words := private.grant_ops_application_words(v_app.id);
  perform private.grant_notify(v_app.client_id, array_remove(array[v_lead] || private.grant_admins(v_app.client_id), v_me),
    v_pre || case when v_supersedes is not null then 'Corrected: ' else '' end
      || case when v_old.decision = v_decision -- a correction that keeps the decision: no next step again (T10 M4)
                then 'The details of the funder''s decision on ' || v_words || ' changed. The decision is the same.'
              else case v_decision when 'awarded' then 'The funder awarded ' || v_words || '. Add the reporting dates.'
                                   when 'declined' then 'The funder declined ' || v_words || '. Save the reviewer feedback.'
                                   else 'The client withdrew ' || v_words || ' after submitting it.' end end,
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:outcome:' || v_id);
  return v_id;
end;
$$;
revoke execute on function public.grant_outcome_record(jsonb) from public, anon;
grant execute on function public.grant_outcome_record(jsonb) to authenticated;
