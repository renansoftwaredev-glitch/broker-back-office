-- Grant platform Phase 5 Task 2 fix round 1 (review I1 and M1; ruling T2-b): the plan counts back from the funder's deadline, not the raw record.
--  * private.grant_ops_deadline(application): "the funder's deadline" every Phase 5 function reads, as src/lib/grants/status.ts
--    effectiveDeadline gives it: the stated deadline of the agency's approved requirement review of the record's current version first (the
--    rule of private.grant_opportunity_closed and check-service evaluate), then the record's close_at when its time is stated or a cited source
--    default; otherwise no instant, with the record's close date (time unknown) or none. Rolling is not read: as in deadlineWords, it only
--    explains a missing date.
--  * private.grant_milestone_dates takes that deadline (instant, date, zone, basis) and drops its rolling argument: a reviewed deadline on a
--    rolling record plans, no date plans nothing (GR502). src/lib/grants/ops/milestones.ts milestonePlan follows the same rule.
--  * private.grant_milestone_make raises P0002 (not 22023) for a workspace with no primary contact, so the action reads that refusal by a code
--    no other branch raises (review M1). grant_milestone_add's body is unchanged and now refuses with P0002 through it.
--  * public.grant_milestone_plan re-created with its full body and grants: it reads private.grant_ops_deadline; the zone of an unknown time
--    with no zone stays America/New_York.

-- ---------------------------------------------------------------- the funder's deadline (ruling T2-b)

-- One row for an application (none when it does not exist): deadline_at, the instant or null; deadline_tz, its zone (the record's close_tz when
-- there is no instant, which may be null); basis, 'stated' (a reviewed deadline is the funder's stated one), 'source_default' or 'unknown';
-- deadline_date, the deadline's calendar day in its zone, or the record's close date when the time is unknown, or null.
create function private.grant_ops_deadline(p_application_id bigint)
returns table (deadline_at timestamptz, deadline_tz text, basis text, deadline_date date)
language sql stable security definer set search_path = ''
as $$
  select d.at, d.tz, d.basis, case when d.at is null then o.close_date else (d.at at time zone d.tz)::date end
  from public.grant_applications a
  join public.clients c on c.id = a.client_id
  join public.grant_opportunities o on o.id = a.opportunity_id
  left join public.grant_requirement_reviews r
    on r.opportunity_id = o.id and r.owner_agency_id = c.agency_id and r.content_hash = o.content_hash and r.approved_at is not null
       and r.deadline_at is not null
  cross join lateral (select case when r.id is not null then r.deadline_at when o.close_time_basis <> 'unknown' then o.close_at end as at,
                             coalesce(r.deadline_tz, o.close_tz) as tz, -- a review's deadline always has its zone (its deadline check)
                             case when r.id is not null then 'stated' else o.close_time_basis end as basis) d
  where a.id = p_application_id;
$$;
revoke execute on function private.grant_ops_deadline(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the plan's dates

drop function private.grant_milestone_dates(timestamptz, date, text, text, boolean);

-- The plan's four dates (MILESTONE_PLAN: 14, 7, 4 and 2 days before), past ones included, from a deadline as private.grant_ops_deadline gives
-- it: each on its calendar day in p_tz at the deadline's wall time (17:00 stays 17:00 across a clock change; private.local_instant reads a wall
-- time as src/lib/time.ts wallClockToIso does); 09:00 for an unknown time (UNKNOWN_TIME_PLAN_HOUR). GR502 when there is no date. The SQL twin
-- of milestonePlan.
create function private.grant_milestone_dates(p_at timestamptz, p_date date, p_tz text, p_basis text)
returns table (kind text, due_at timestamptz, offset_days int, planned_from timestamptz)
language plpgsql stable set search_path = ''
as $$
declare
  v_local timestamp := case when p_basis = 'unknown' then p_date + time '09:00' else p_at at time zone p_tz end;
begin
  if v_local is null then
    raise exception 'This grant has no fixed deadline, so dates cannot be planned from it. Add each date by hand.' using errcode = 'GR502';
  end if;
  return query
    select p.kind, private.local_instant(v_local - make_interval(days => p.offset_days), p_tz), p.offset_days, private.local_instant(v_local, p_tz)
    from (values ('client_documents', 14), ('internal', 7), ('client_approval', 4), ('submit_by', 2)) p (kind, offset_days)
    order by p.offset_days desc;
end;
$$;
revoke execute on function private.grant_milestone_dates(timestamptz, date, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the task and its row

-- The milestone's CRM task and its row, for a writer that checked reach, role and input. P0002 when the workspace has no primary contact
-- (tasks attach to a contact). test_data comes from the application's grant (C-8).
create or replace function private.grant_milestone_make(p_app public.grant_applications, p_kind text, p_due_at timestamptz, p_due_tz text,
                                                        p_assignee uuid, p_label text, p_planned_from timestamptz, p_offset_days int) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_contact bigint;
  v_task bigint;
  v_id bigint;
begin
  select w.primary_contact_id into v_contact from public.grant_workspaces w where w.id = p_app.workspace_id;
  if v_contact is null then
    raise exception 'This customer has no primary contact to put the milestone task on. Choose one first.' using errcode = 'P0002';
  end if;
  insert into public.tasks (client_id, contact_id, title, due_at, assignee_user_id, description)
  values (p_app.client_id, v_contact, 'Grant milestone: ' || private.grant_milestone_words(p_kind), p_due_at, p_assignee,
          '/clients/' || p_app.client_id || '/grants/applications/' || p_app.id)
  returning id into v_task;
  insert into public.grant_milestones (client_id, workspace_id, application_id, task_id, kind, label, due_tz, planned_from_close_at, offset_days,
                                       test_data, created_by)
  select p_app.client_id, p_app.workspace_id, p_app.id, v_task, p_kind, p_label, p_due_tz, p_planned_from, p_offset_days,
         o.data_origin <> 'live', (select auth.uid())
  from public.grant_opportunities o where o.id = p_app.opportunity_id
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function private.grant_milestone_make(public.grant_applications, text, timestamptz, text, uuid, text, timestamptz, int)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the plan (spec §5.2)

-- Plans the dates (spec §5.2): each of the four milestones still ahead becomes a task for the lead, counted back from the funder's deadline
-- (private.grant_ops_deadline: the agency's approved review first), in its zone (New York for an unknown time when the record names none: the
-- US federal default grantStatus already uses for archive dates); returns {"made": [milestone ids], "too_late": [kinds]}. A kind this
-- application already has a planned milestone of is skipped (a second click makes no second set). 42501 for an application the caller does not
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
               where m.workspace_id = v_app.workspace_id and m.application_id = v_app.id and m.kind = r.kind and m.offset_days is not null) then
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
