-- Grant platform Phase 5 Task 15 fix wave (final-review.md Important 1 with ruling F-1, Minors 1 and 2).
--  * Ruling F-1: at submission, the open pre-submission milestone tasks of the application (client documents, internal review, client
--    approval: the kinds ruling T11-a silences) are closed in the same transaction, and each milestone names the submission that closed it
--    (grant_milestones.closed_by_submission_id), so the CRM task list, the client digest and Agency HQ no longer count them as overdue and the
--    milestone says why it is done. The "Submit by" task is ticked by the submission itself, so it is done but not marked. Milestones already
--    done stay as they were. Applications submitted before this migration are closed the same way, marked with their newest submission.
--  * Final review Minor 2: the "Submit by" task is done when the client submitted (submitted_at), not when staff recorded it.
--  * Analytics: a milestone the submission closed counts as closed without being ticked, never as done on time or late.
--  * Final review Minor 1: five staff notices about test data start with "Test data: " (lead chosen, lead cleared, version waiting for
--    approval, version approved inside the agency, outside track started), as the later writers' notices do.
-- Each function is re-created from its newest body with its full body and grants; only the lines named above change. Additive only (C-6): one
-- column on a Phase 5 table; tasks rows are closed as the writer already closes them (the grant_application_withdraw precedent).

-- ---------------------------------------------------------------- the column

-- On delete set null, never no action: a client's or an agency's delete cascades to both tables, in either order (baseline B2).
alter table public.grant_milestones
  add column closed_by_submission_id bigint,
  add constraint grant_milestones_closed_by_submission_fkey foreign key (workspace_id, closed_by_submission_id)
    references public.grant_submissions (workspace_id, id) on delete set null (closed_by_submission_id);
create index grant_milestones_closed_by_submission_idx on public.grant_milestones (workspace_id, closed_by_submission_id);

-- ---------------------------------------------------------------- the submission writer (from 20261125000900_grants_ops_submissions.sql)

-- Records the submission the client made in the funder's portal (spec §5.6, §9.9) and returns its id. p: version_id, submitted_at and
-- submitted_tz (F2), submitted_by_name (the client's representative), channel, confirmation_number and confirmation_document_id (one at
-- least), requested_cents (optional), supersedes_id (a corrected resubmission), note (optional); any other key, submitted_by_party,
-- deadline_at and test_data included, is ignored (D5-4, T2-b, C-8). At ready_to_submit it moves the application to submitted with an event;
-- at submitted it records a corrected resubmission and the stage stays. Once the application has a submission, each new one names the newest
-- it replaces (after a technical rejection, the rejected one), so one submission counts per application. Every open "Submit by" milestone
-- task of the application is done at the client's submitted_at; every other open pre-submission milestone task (client documents, internal
-- review, client approval) is closed now and its milestone names this submission (ruling F-1). The owners and admins are told (not the
-- recorder).
-- 42501, GR014 as private.grant_version_for_write; 22008 for a time dated before the client's approval in force (a person approves before
-- anything is submitted); 22023 for a channel outside the list, a time missing or in the future, a zone that does not exist, a name missing
-- or over 200 characters, a confirmation number over 100, an amount of 0 or less, a note outside 10 to 1,000, a withdrawn version, an application not at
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
  v_at timestamptz := (p ->> 'submitted_at')::timestamptz;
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
                                        deadline_tz, supersedes_id, note, test_data, recorded_by)
  select v_app.client_id, v_app.workspace_id, v_app.id, v_version.id, v_approval.id, v_at, v_tz, v_name, v_channel, v_number, v_receipt, v_cents,
         d.deadline_at, d.deadline_tz, v_supersedes, v_note, o.data_origin <> 'live', v_me
  from public.grant_opportunities o
  left join lateral private.grant_ops_deadline(v_app.id) d on true -- the funder's deadline (ruling T2-b)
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

-- ---------------------------------------------------------------- the backfill (ruling F-1)

-- Applications submitted before this migration: their open pre-submission milestone tasks are closed now, each marked with the application's
-- newest submission (the one nothing replaces). The "Submit by" tasks were done by the writer then.
with newest as (
  select s.workspace_id, s.application_id, s.id
  from public.grant_submissions s
  where not exists (select 1 from public.grant_submissions n where n.workspace_id = s.workspace_id and n.supersedes_id = s.id)
),
closed as (
  update public.tasks t set done_at = now()
  from public.grant_milestones m
  join newest s on s.workspace_id = m.workspace_id and s.application_id = m.application_id
  where m.kind in ('client_documents', 'internal', 'client_approval') and t.client_id = m.client_id and t.id = m.task_id and t.done_at is null
  returning m.id as milestone_id, s.id as submission_id
)
update public.grant_milestones m set closed_by_submission_id = closed.submission_id from closed where m.id = closed.milestone_id;

-- ---------------------------------------------------------------- analytics (from 20261125001310_grants_ops_analytics_fix.sql)

-- Re-created with its full body and grants; only the milestone part changes: a milestone the submission closed (ruling F-1) counts as
-- closed without being ticked, as the open ones after submission do (ruling T11-a), never as done on time or late.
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
             g.closed_by_submission_id is not null -- closed by the submission (ruling F-1)
               or (t.done_at is null and g.kind in ('client_documents', 'internal', 'client_approval', 'submit_by')
                   and l.stage in ('submitted', 'awarded', 'declined', 'withdrawn')) as unticked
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

-- ---------------------------------------------------------------- "Test data: " on five staff notices (final review Minor 1)

-- From 20261125000100_grants_ops_foundation.sql; only the notice's prefix is new.
-- Makes p_user_id the application's lead and tells them (unless they chose themselves). The same lead again changes nothing. 42501 for an
-- application the caller does not reach (or none); GR004 for staff choosing someone else or replacing a lead; GR501 for a person who is not
-- an owner or admin of the agency nor assigned to the workspace (or no one). A test-data notice starts with "Test data: ". Audited.
create or replace function public.grant_application_lead_set(p_application_id bigint, p_user_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_company text;
  v_title text;
  v_pre text;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if v_app.lead_user_id = p_user_id then
    return;
  end if;
  if not private.is_client_admin(v_app.client_id) and (v_app.lead_user_id is not null or p_user_id is distinct from v_me) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_user_id is null or p_user_id <> all (private.grant_ops_reachable_users(v_app.workspace_id)) then
    raise exception 'Choose a person who works on this customer''s grants.' using errcode = 'GR501';
  end if;

  update public.grant_applications a set lead_user_id = p_user_id where a.id = v_app.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_application.lead_set',
    'grant_application', v_app.id::text, jsonb_build_object('lead_user_id', v_app.lead_user_id), jsonb_build_object('lead_user_id', p_user_id), v_me);
  select k.name, o.title, case when o.data_origin <> 'live' then 'Test data: ' else '' end into v_company, v_title, v_pre
  from public.grant_workspaces w
  join public.companies k on k.client_id = w.client_id and k.id = w.company_id
  join public.grant_opportunities o on o.id = v_app.opportunity_id
  where w.id = v_app.workspace_id;
  perform private.grant_notify(v_app.client_id, array_remove(array[p_user_id], v_me),
    v_pre || 'You lead the ' || left(v_company, 80) || ' application for ' || left(v_title, 180) || '.',
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:lead:' || v_app.id);
end;
$$;
revoke execute on function public.grant_application_lead_set(bigint, uuid) from public, anon;
grant execute on function public.grant_application_lead_set(bigint, uuid) to authenticated;

-- From 20261125000100_grants_ops_foundation.sql (its trigger stays); only the notice's prefix is new.
-- A staff row gone (taken off the workspace, or off the client account): each application of the workspace this person led loses its lead,
-- unless they still reach it as an owner or admin, and the owners and admins are told. A workspace deleted with its staff tells no one. A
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

-- From 20261125000400_grants_ops_versions.sql; only the notice's prefix is new (the version's test_data, from the grant: C-8).
-- Records the stored object's SHA-256 (lowercase hex) and size, and tells the owners and admins the version waits for their approval
-- (spec §9.6). Service role only: the server action downloads the object, hashes it and discards it. Only a version in fingerprinting takes
-- it; one superseded or withdrawn while it was hashed (or none) is left as it is. 22023 for a value that is not a SHA-256 hex or a size under
-- 1 byte. A test-data notice starts with "Test data: ". Audited (the server, no actor).
create or replace function public.grant_version_fingerprint_set(p_version_id bigint, p_fingerprint text, p_byte_size int) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_version public.grant_application_versions;
begin
  if p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$' or p_byte_size is null or p_byte_size < 1 then
    raise exception 'A fingerprint is the SHA-256 hex of a stored object with its size.' using errcode = '22023';
  end if;
  update public.grant_application_versions x set status = 'registered', fingerprint = p_fingerprint, byte_size = p_byte_size
  where x.id = p_version_id and x.status = 'fingerprinting'
  returning x.* into v_version;
  if not found then
    return;
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_version.client_id), v_version.client_id,
    'grant_version.fingerprint', 'grant_version', v_version.id::text, jsonb_build_object('status', 'fingerprinting'),
    jsonb_build_object('status', 'registered', 'fingerprint', p_fingerprint, 'byte_size', p_byte_size), null);
  perform private.grant_notify(v_version.client_id, private.grant_admins(v_version.client_id),
    case when v_version.test_data then 'Test data: ' else '' end
      || 'Version ' || v_version.version_no || ' of ' || private.grant_ops_application_words(v_version.application_id)
      || ' is waiting for your approval.',
    '/clients/' || v_version.client_id || '/grants/applications/' || v_version.application_id, 'gops:version_ready:' || v_version.id);
end;
$$;
revoke execute on function public.grant_version_fingerprint_set(bigint, text, int) from public, anon, authenticated;
grant execute on function public.grant_version_fingerprint_set(bigint, text, int) to service_role;

-- From 20261125000400_grants_ops_versions.sql; only the notice's prefix is new (the version's test_data, from the grant: C-8).
-- Approves the version inside the agency (spec §5.9, §9.7). Owners and admins only (GR004). The same approval again changes nothing. The
-- checklist is complete when every required item is accepted or waived (private.grant_package_item_status with the funder's deadline date of
-- private.grant_ops_deadline and today in its zone, America/New_York when none: rulings T2-b, T3-b); otherwise the note says why it can go
-- ahead (GR516). On the outside track at drafting the application moves to client_review with an event (ruling PF-2). The lead is told when
-- they still work on this customer's grants (ruling T1-a) and did not approve it themselves; a test-data notice starts with "Test data: ".
-- 42501, GR014 as private.grant_version_for_write; GR503 while the file is being checked; GR504 for a superseded version; 22023 for a
-- withdrawn one or a note outside 10 to 1,000 characters; GR513 while the latest eligibility decision is INELIGIBLE; CR020 for a sensitive
-- number in the note. Audited.
create or replace function public.grant_version_internal_approve(p_version_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_version public.grant_application_versions := private.grant_version_for_write(p_version_id);
  v_app public.grant_applications;
  v_note text := nullif(btrim(p_note), '');
  v_deadline date;
  v_tz text;
  v_ready boolean;
  v_moved boolean;
  v_me uuid := (select auth.uid());
begin
  if not private.is_client_admin(v_version.client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if v_version.status = 'internal_approved' then
    return;
  elsif v_version.status = 'fingerprinting' then
    raise exception 'This file is still being checked. Try again in a minute.' using errcode = 'GR503';
  elsif v_version.status = 'superseded' then
    raise exception 'A newer version replaced this one. Use the newest version.' using errcode = 'GR504';
  elsif v_version.status = 'withdrawn' then
    raise exception 'This version was withdrawn.' using errcode = '22023';
  end if;
  select a.* into v_app from public.grant_applications a where a.id = v_version.application_id;
  if v_app.eligibility_decision = 'ineligible' then
    raise exception 'This customer must be eligible for the grant as it is now before writing starts. Check eligibility again.'
      using errcode = 'GR513';
  end if;
  if char_length(v_note) not between 10 and 1000 then
    raise exception 'Say in 10 to 1,000 characters why it can go ahead.' using errcode = '22023';
  end if;
  select d.deadline_date, coalesce(d.deadline_tz, 'America/New_York') into v_deadline, v_tz from private.grant_ops_deadline(v_app.id) d;
  v_ready := not exists (
    select 1 from public.grant_package_items i
    where i.workspace_id = v_app.workspace_id and i.application_id = v_app.id and i.required
      and private.grant_package_item_status(i, v_deadline, (now() at time zone v_tz)::date) not in ('accepted', 'waived'));
  if not v_ready and v_note is null then
    raise exception 'Some required documents are not ready. Add a note saying why it can go ahead anyway.' using errcode = 'GR516';
  end if;

  update public.grant_application_versions x
  set status = 'internal_approved', internal_approved_by = v_me, internal_approved_at = now(), internal_note = v_note
  where x.id = v_version.id;
  v_moved := v_app.prep_track = 'outside' and v_app.stage = 'drafting';
  if v_moved then
    perform private.grant_version_stage_move(v_app, 'client_review', 'Version ' || v_version.version_no || ' approved inside the agency.');
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_version.internal_approve',
    'grant_version', v_version.id::text, jsonb_build_object('status', v_version.status),
    jsonb_build_object('status', 'internal_approved', 'checklist_ready', v_ready, 'with_note', v_note is not null,
                       'stage', case when v_moved then 'client_review' else v_app.stage end),
    v_me);
  if v_app.lead_user_id = any (private.grant_ops_reachable_users(v_app.workspace_id)) then
    perform private.grant_notify(v_app.client_id, array_remove(array[v_app.lead_user_id], v_me),
      case when v_version.test_data then 'Test data: ' else '' end
        || 'Version ' || v_version.version_no || ' of ' || private.grant_ops_application_words(v_app.id)
        || ' is approved inside the agency. Get the client''s written approval next.',
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:version_approved:' || v_version.id);
  end if;
end;
$$;
revoke execute on function public.grant_version_internal_approve(bigint, text) from public, anon;
grant execute on function public.grant_version_internal_approve(bigint, text) to authenticated;

-- From 20261125000610_grants_ops_outside_fix.sql; only the notice's prefix is new.
-- Starts the outside track and moves the application to drafting. 42501 for an application the caller does not reach (or none); GR004 for
-- staff; 22023 for a target other than 'drafting', a note outside 10 to 1,000 characters, an application not at eligibility_review or
-- client_information_needed, and one already on a track (a platform application cannot use this); GR014 for an archived workspace; GR006 for a
-- grant that is certainly closed; GR513 unless the latest check is ELIGIBLE for the grant as it is now (the check's version is the record's
-- current content_hash), or, for a test-data grant (C-8, fixtures can never be eligible), any decision but INELIGIBLE. The lead is told when
-- they still work on this customer's grants (ruling T1-a); a test-data notice starts with "Test data: ". CR020 for a sensitive number in the
-- note; GR513 also for an application with no saved check (fix round 1 I1). Audited (grant_application.outside_move).
create or replace function public.grant_application_outside_move(p_application_id bigint, p_to_stage text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_note text := btrim(p_note);
  v_live boolean;
  v_decision text;
  v_current boolean;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if not private.is_client_admin(v_app.client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_to_stage is distinct from 'drafting' then
    raise exception 'This move only starts the outside track, at drafting.' using errcode = '22023';
  end if;
  if coalesce(char_length(v_note), 0) not between 10 and 1000 then
    raise exception 'Say in 10 to 1,000 characters why this is prepared outside the platform.' using errcode = '22023';
  end if;
  if private.grant_sensitive_kind(v_note) is not null then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020'; -- the note lands in grant_application_events, which has no guard
  end if;
  if v_app.prep_track is not null or v_app.stage not in ('eligibility_review', 'client_information_needed') then
    raise exception 'The outside track starts once, from the eligibility stages.' using errcode = '22023';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if private.grant_application_closed(v_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;

  -- for share: the worker's upsert cannot move the version while this runs (as grant_check_save's backstop)
  select k.decision, k.opportunity_hash = o.content_hash, o.data_origin = 'live' into v_decision, v_current, v_live
  from public.grant_opportunities o
  left join public.grant_eligibility_checks k on k.id = v_app.latest_check_id
  where o.id = v_app.opportunity_id
  for share of o;
  -- every application starts with no check: a check must have run. Live: ELIGIBLE for this version. Test data: any decision but INELIGIBLE.
  if v_decision is null or (v_live and (v_decision <> 'eligible' or not coalesce(v_current, false))) or (not v_live and v_decision = 'ineligible') then
    raise exception 'This customer must be eligible for the grant as it is now before writing starts. Check eligibility again.' using errcode = 'GR513';
  end if;

  update public.grant_applications a set prep_track = 'outside' where a.id = v_app.id;
  perform private.grant_version_stage_move(v_app, 'drafting', v_note);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_application.outside_move',
    'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage, 'prep_track', null),
    jsonb_build_object('stage', 'drafting', 'prep_track', 'outside'), v_me);
  if v_app.lead_user_id is not null and v_app.lead_user_id = any (private.grant_ops_reachable_users(v_app.workspace_id)) then
    perform private.grant_notify(v_app.client_id, array_remove(array[v_app.lead_user_id], v_me),
      case when not v_live then 'Test data: ' else '' end
        || 'Preparing ' || private.grant_ops_application_words(v_app.id) || ' outside the platform has started. Upload the final file.',
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:outside:' || v_app.id);
  end if;
end;
$$;
revoke execute on function public.grant_application_outside_move(bigint, text, text) from public, anon;
grant execute on function public.grant_application_outside_move(bigint, text, text) to authenticated;
