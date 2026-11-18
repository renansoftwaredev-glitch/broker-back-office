-- Grant platform Phase 5 Task 12 (spec §8, §10; rulings T11-c, T1-a, T2-b, T3-b, T11-a; C-8): the readers of the agency board, the Deadlines
-- tab and My grant work. Each page reads one of them, one set-based query (T11-c), and each answers only for what the caller reaches: owners
-- and admins every workspace of the client, staff only the workspaces they are assigned to, anyone else nothing (spec §8).
-- Definers with the writers' reach check (private.grant_workspace_ids(), the predicate of every Phase 5 select policy), not security
-- invoker: they read the funder's deadline, the lead's reach and the checklist status through private helpers whose execute stays revoked
-- from every API role (global constraints; the Tasks 1 to 3 tests hold it), and an invoker cannot call those. Every other row they read hangs
-- off a reached application by its workspace's composite keys, so no row of another workspace can come back.
--  * grant_ops_board(client): one card per application: customer, grant, stage and its board column (spec §10: finding, strategy, writing,
--    client_review, ready, submitted, decided; withdrawn on its own, behind the page's toggle), the lead (none when they no longer reach the
--    workspace, T1-a), the funder's deadline from private.grant_ops_deadline (T2-b; close_at null when its time is unknown), the next open
--    milestone and the checklist's required and ready counts (T3-b, on the deadline's day in its zone), and whether it is test data (C-8).
--  * grant_ops_deadlines(client, from, to): the funder deadlines of applications not yet submitted (a day with no stated time counts while it
--    overlaps the window) and the milestone tasks due in [from, to), done ones included, each with its application.
--  * grant_ops_my_work(client): the caller's open milestone tasks, the applications they lead (not declined, withdrawn or closed out) and,
--    for owners and admins, the versions waiting for the agency's approval; overdue first, then by date.
-- A planned milestone (client documents, internal review, client approval, submit by) is left out once its application is submitted, decided
-- or withdrawn; follow-ups and award reports stay (T11-a, as grant_ops_daily).
-- Additive only (C-6): three readers.

create function public.grant_ops_board(p_client_id bigint)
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
  join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id
  join public.companies k on k.client_id = w.client_id and k.id = w.company_id
  join public.grant_opportunities o on o.id = a.opportunity_id
  left join lateral private.grant_ops_deadline(a.id) d on true
  left join lateral (
    select g.kind, g.label, t.due_at, g.due_tz
    from public.grant_milestones g
    join public.tasks t on t.client_id = g.client_id and t.id = g.task_id
    where g.workspace_id = a.workspace_id and g.application_id = a.id and t.done_at is null and t.due_at is not null
      and (g.kind in ('follow_up', 'report_due') or a.stage not in ('submitted', 'awarded', 'declined', 'withdrawn'))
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

create function public.grant_ops_deadlines(p_client_id bigint, p_from timestamptz, p_to timestamptz)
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
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id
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
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    where g.client_id = p_client_id and g.workspace_id in (select private.grant_workspace_ids()) and t.due_at >= p_from and t.due_at < p_to
      and (g.kind in ('follow_up', 'report_due') or a.stage not in ('submitted', 'awarded', 'declined', 'withdrawn'))
  ) x
  order by x.due_date, x.at nulls first, x.application_id;
$$;
revoke execute on function public.grant_ops_deadlines(bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.grant_ops_deadlines(bigint, timestamptz, timestamptz) to authenticated;

create function public.grant_ops_my_work(p_client_id bigint)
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
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    where g.client_id = p_client_id and g.workspace_id in (select private.grant_workspace_ids())
      and t.assignee_user_id = (select auth.uid()) and t.done_at is null and t.due_at is not null
      and (g.kind in ('follow_up', 'report_due') or a.stage not in ('submitted', 'awarded', 'declined', 'withdrawn'))
    union all
    -- the applications I lead, with the funder's deadline
    select 'lead', a.id, k.name, o.title, a.stage, d.deadline_at, d.deadline_tz, d.deadline_date, null, null, null, null, false,
           o.data_origin <> 'live'
    from public.grant_applications a
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id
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
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    where v.client_id = p_client_id and v.workspace_id in (select private.grant_workspace_ids()) and v.status = 'registered'
      and private.is_client_admin(p_client_id)
  ) x
  order by x.overdue desc, x.at nulls last, x.application_id;
$$;
revoke execute on function public.grant_ops_my_work(bigint) from public, anon;
grant execute on function public.grant_ops_my_work(bigint) to authenticated;
