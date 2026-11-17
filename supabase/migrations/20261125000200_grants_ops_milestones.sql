-- Grant platform Phase 5 Task 2 (spec §5.2, §5.9, D5-2; rulings P5-3, PF-1, T1-a): milestones as CRM tasks, and the date plan.
--  * grant_milestones: one row per milestone, adding only the application, its kind, the zone its date was entered in (F2), an optional label
--    (PF-1: Phase 5 pages only) and, for a planned one, the deadline it counted back from and how many days. The CRM task holds the title,
--    due time, assignee and done state; deleting the task deletes the milestone.
--  * The task is on the workspace's primary contact, titled "Grant milestone: <kind words>" with only the application's link as its
--    description: tasks are client-wide, so the title never names the grant, the company or the label (spec §5.2).
--  * grant_milestone_add (assigned staff, owners, admins): one milestone for an assignee who works on this customer's grants (GR501).
--  * grant_milestone_plan (the same): the four planned milestones for the lead, from the grant's deadline (private.grant_milestone_dates, the
--    twin of src/lib/grants/ops/milestones.ts milestonePlan); a date already past is listed as too late; a kind already planned is not planned
--    again; a rolling grant or one with no date plans nothing (GR502).
-- Additive only (C-6): one table and its functions. tasks gets no column, trigger or value.

-- ---------------------------------------------------------------- the table

create table public.grant_milestones (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  task_id bigint not null,
  kind text not null check (kind in ('internal', 'client_documents', 'client_approval', 'submit_by', 'follow_up', 'report_due')),
  label text check (char_length(label) <= 200),
  due_tz text not null check (private.grant_tz_valid(due_tz)),
  -- the deadline instant the plan counted back from (an unknown time: the close date at 09:00 in the zone); null when added by hand
  planned_from_close_at timestamptz,
  offset_days int check (offset_days > 0),
  test_data boolean not null,
  created_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_milestones_workspace_id_id_key unique (workspace_id, id),
  constraint grant_milestones_task_key unique (client_id, task_id),
  constraint grant_milestones_plan_check check ((planned_from_close_at is null) = (offset_days is null)),
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (client_id, task_id) references public.tasks (client_id, id) on delete cascade
);
create index grant_milestones_application_idx on public.grant_milestones (workspace_id, application_id);
create index grant_milestones_client_workspace_idx on public.grant_milestones (client_id, workspace_id);

create trigger set_updated_at before update on public.grant_milestones
  for each row execute function private.set_updated_at();
create trigger reject_sensitive_label before insert or update of label on public.grant_milestones
  for each row execute function private.grant_reject_sensitive('label');

alter table public.grant_milestones enable row level security;
revoke all on public.grant_milestones from public, anon, authenticated, service_role;
grant select on public.grant_milestones to authenticated, service_role; -- the service role: the daily reminders (Task 5)
create policy grant_milestones_select on public.grant_milestones for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- helpers (no API role calls them)

-- The words after "Grant milestone: " (src/lib/grants/ops/milestones.ts MILESTONE_WORDS); null for a kind outside the list.
create function private.grant_milestone_words(p_kind text) returns text
language sql immutable set search_path = ''
as $$
  select case p_kind when 'client_documents' then 'client documents due' when 'internal' then 'internal review done'
                     when 'client_approval' then 'client approval received' when 'submit_by' then 'submit by'
                     when 'follow_up' then 'funder follow-up' when 'report_due' then 'award report due' end;
$$;
revoke execute on function private.grant_milestone_words(text) from public, anon, authenticated, service_role;

-- The plan's four dates (MILESTONE_PLAN: 14, 7, 4 and 2 days before), past ones included, each on its calendar day in p_tz at the deadline's
-- wall time (17:00 stays 17:00 across a clock change; private.local_instant reads a wall time as src/lib/time.ts wallClockToIso does); 09:00
-- for an unknown time (UNKNOWN_TIME_PLAN_HOUR). GR502 for a rolling grant or one with no date. The SQL twin of milestonePlan.
create function private.grant_milestone_dates(p_close_at timestamptz, p_close_date date, p_tz text, p_basis text, p_rolling boolean)
returns table (kind text, due_at timestamptz, offset_days int, planned_from timestamptz)
language plpgsql stable set search_path = ''
as $$
declare
  v_local timestamp := case when p_rolling then null
                            when p_basis = 'unknown' then p_close_date + time '09:00'
                            else p_close_at at time zone p_tz end;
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
revoke execute on function private.grant_milestone_dates(timestamptz, date, text, text, boolean) from public, anon, authenticated, service_role;

-- The milestone's CRM task and its row, for a writer that checked reach, role and input. 22023 when the workspace has no primary contact
-- (tasks attach to a contact). test_data comes from the application's grant (C-8).
create function private.grant_milestone_make(p_app public.grant_applications, p_kind text, p_due_at timestamptz, p_due_tz text, p_assignee uuid,
                                             p_label text, p_planned_from timestamptz, p_offset_days int) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_contact bigint;
  v_task bigint;
  v_id bigint;
begin
  select w.primary_contact_id into v_contact from public.grant_workspaces w where w.id = p_app.workspace_id;
  if v_contact is null then
    raise exception 'This customer has no primary contact to put the milestone task on. Choose one first.' using errcode = '22023';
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

-- ---------------------------------------------------------------- the writers (spec §5.9)

-- Adds one milestone by hand and returns its id. 42501 for an application the caller does not reach (or none); GR014 for an archived
-- workspace; 22023 for a kind outside the list, no due time, a zone that does not exist or no primary contact; GR501 for an assignee who is not
-- an owner or admin of the agency nor assigned to the workspace (or no one); 23514 for a label over 200 characters, CR020 for a sensitive
-- number in it. Audited.
create function public.grant_milestone_add(p_application_id bigint, p_kind text, p_due_at timestamptz, p_due_tz text, p_assignee uuid,
                                           p_label text default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_label text := nullif(btrim(p_label), '');
  v_id bigint;
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if private.grant_milestone_words(p_kind) is null or p_due_at is null or p_due_tz is null or not private.grant_tz_valid(p_due_tz) then
    raise exception 'Choose a milestone kind, a due time and its time zone.' using errcode = '22023';
  end if;
  if p_assignee is null or p_assignee <> all (private.grant_ops_reachable_users(v_app.workspace_id)) then
    raise exception 'Choose a person who works on this customer''s grants.' using errcode = 'GR501';
  end if;

  v_id := private.grant_milestone_make(v_app, p_kind, p_due_at, p_due_tz, p_assignee, v_label, null, null);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_milestone.add',
    'grant_milestone', v_id::text, null,
    jsonb_build_object('application_id', v_app.id, 'kind', p_kind, 'due_at', p_due_at, 'due_tz', p_due_tz, 'assignee_user_id', p_assignee,
                       'label', v_label), (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.grant_milestone_add(bigint, text, timestamptz, text, uuid, text) from public, anon;
grant execute on function public.grant_milestone_add(bigint, text, timestamptz, text, uuid, text) to authenticated;

-- Plans the dates (spec §5.2): each of the four milestones still ahead becomes a task for the lead, in the grant's zone (New York when the
-- record names none: the US federal default grantStatus already uses for archive dates); returns {"made": [milestone ids], "too_late": [kinds]}.
-- A kind this application already has a planned milestone of is skipped (a second click makes no second set). 42501 for an application the
-- caller does not reach (or none); GR014 for an archived workspace; GR502 for a rolling grant or one with no date; GR501 when the application
-- has no lead who works on this customer's grants (ruling T1-a: choose the lead first); 22023 for a workspace with no primary contact. Audited
-- when it made something.
create function public.grant_milestone_plan(p_application_id bigint) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_o public.grant_opportunities;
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
  select o.* into v_o from public.grant_opportunities o where o.id = v_app.opportunity_id;
  v_tz := coalesce(v_o.close_tz, 'America/New_York');
  v_no_lead := v_app.lead_user_id is null or v_app.lead_user_id <> all (private.grant_ops_reachable_users(v_app.workspace_id));

  -- the dates raise GR502 before the lead is asked for: a rolling grant needs dates by hand whoever leads it
  for r in select * from private.grant_milestone_dates(v_o.close_at, v_o.close_date, v_tz, v_o.close_time_basis, v_o.rolling) loop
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
