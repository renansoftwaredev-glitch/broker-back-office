-- Grant platform Phase 5 Task 9 (spec §5.6, §5.8, §5.9, §9.9, §9.10, D5-4; contract C-1; rulings T1-a, T2-b): the recorded submission and the
-- funder's updates after it.
--  * grant_submissions: what the funder's portal accepted, as the receipt shows it: the version and the client approval in force it relied on
--    (GR505), when (with its zone, F2), who of the client submitted it (submitted_by_party is 'client' only: D5-4, staff never submit), the
--    channel, the funder's confirmation number or the receipt (GR508), the amount asked for, the funder's deadline at recording time
--    (private.grant_ops_deadline, ruling T2-b) and on_time, generated from the two. A corrected resubmission points at the one it replaces.
--  * grant_funder_events: what the funder says after a submission, with an optional follow-up date that becomes a follow_up milestone task.
--  * grant_submission_record (assigned staff, owners, admins): ready_to_submit -> submitted with an event, the open "Submit by" milestone
--    tasks done, the owners and admins told. grant_funder_event_record (the same): a rejected_technical update on the newest submission moves
--    submitted -> ready_to_submit with an event (the approval of the unchanged version stays in force); a follow-up date makes a task for the
--    lead (the recorder when no lead works on this customer's grants: ruling T1-a).
--  * private.grant_ops_stage_guard re-created with its full body (20261125000700_grants_ops_approvals.sql) and the submitted rules (GR509):
--    entering submitted, and leaving it for ready_to_submit, only inside the writer that makes the move. Each writer sets the transaction-local
--    flag app.grant_ops_move to '<target stage>:<application id>' around its stage move (the pattern of grant_dispose_confirm's
--    app.grant_disposing), and the guard also checks the writer's row of this transaction: the current version's submission, or the
--    rejected_technical update. A plain update, the database owner's included, carries no flag.
-- Additive only (C-6): two tables and their writers; grant_applications, grant_application_events and tasks are written as Phases 1-2 write
-- them (a milestone task is done by setting tasks.done_at, as grant_application_withdraw does).

-- ---------------------------------------------------------------- the tables

create table public.grant_submissions (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  version_id bigint not null,
  approval_id bigint not null, -- the client approval in force it relied on
  submitted_at timestamptz not null, -- when the funder's portal accepted it, as the receipt shows
  submitted_tz text not null check (private.grant_tz_valid(submitted_tz)),
  submitted_by_party text not null default 'client' check (submitted_by_party = 'client'), -- D5-4
  submitted_by_name text not null check (char_length(submitted_by_name) between 1 and 200), -- the client's representative
  channel text not null check (channel in ('grants_gov', 'funder_portal', 'email', 'mail', 'other')),
  confirmation_number text check (char_length(confirmation_number) between 1 and 100), -- the funder's tracking number
  confirmation_document_id bigint, -- the receipt or confirmation email
  requested_cents bigint check (requested_cents > 0), -- as written in the version; null when not stated
  deadline_at timestamptz, -- the funder's deadline when recorded (private.grant_ops_deadline); null when its time is unknown
  deadline_tz text check (private.grant_tz_valid(deadline_tz)),
  on_time boolean generated always as (submitted_at <= deadline_at) stored, -- null when deadline_at is
  supersedes_id bigint, -- a corrected resubmission: the one it replaces
  note text check (char_length(btrim(note)) between 10 and 1000),
  test_data boolean not null,
  recorded_by uuid, -- no foreign key: the record outlives the account
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_submissions_workspace_id_id_key unique (workspace_id, id),
  constraint grant_submissions_supersedes_key unique (workspace_id, supersedes_id), -- replaced once (and the index of its key)
  constraint grant_submissions_confirmation_check check (confirmation_number is not null or confirmation_document_id is not null), -- GR508
  foreign key (workspace_id, version_id) references public.grant_application_versions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, approval_id) references public.grant_client_approvals (workspace_id, id),
  -- R1: only this workspace's documents. No action on delete: the receipt stays while its submission does.
  foreign key (workspace_id, confirmation_document_id) references public.grant_documents (workspace_id, vault_document_id),
  foreign key (workspace_id, supersedes_id) references public.grant_submissions (workspace_id, id)
);
create index grant_submissions_application_idx on public.grant_submissions (workspace_id, application_id);
create index grant_submissions_version_idx on public.grant_submissions (workspace_id, version_id);
create index grant_submissions_client_workspace_idx on public.grant_submissions (client_id, workspace_id);
create index grant_submissions_approval_idx on public.grant_submissions (workspace_id, approval_id);
create index grant_submissions_document_idx on public.grant_submissions (workspace_id, confirmation_document_id);

create trigger set_updated_at before update on public.grant_submissions
  for each row execute function private.set_updated_at();
create trigger reject_sensitive_submitted_by_name before insert or update of submitted_by_name on public.grant_submissions
  for each row execute function private.grant_reject_sensitive('submitted_by_name');
create trigger reject_sensitive_confirmation_number before insert or update of confirmation_number on public.grant_submissions
  for each row execute function private.grant_reject_sensitive('confirmation_number');
create trigger reject_sensitive_note before insert or update of note on public.grant_submissions
  for each row execute function private.grant_reject_sensitive('note');

alter table public.grant_submissions enable row level security;
revoke all on public.grant_submissions from public, anon, authenticated, service_role;
grant select on public.grant_submissions to authenticated, service_role;
create policy grant_submissions_select on public.grant_submissions for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: the functions below (security definer) write.

create table public.grant_funder_events (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  submission_id bigint not null,
  kind text not null check (kind in ('received', 'validated', 'rejected_technical', 'under_review', 'information_requested',
                                     'interview_or_site_visit', 'other')),
  occurred_at timestamptz not null,
  occurred_tz text not null check (private.grant_tz_valid(occurred_tz)),
  channel text not null check (channel in ('portal', 'email', 'letter', 'phone', 'meeting')),
  summary text check (char_length(summary) between 1 and 1000), -- typed by staff
  document_id bigint, -- the message saved as a workspace document
  follow_up_due_at timestamptz,
  follow_up_milestone_id bigint, -- the follow_up milestone the date made; cleared if its task is deleted
  test_data boolean not null,
  recorded_by uuid, -- no foreign key: the record outlives the account
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_funder_events_workspace_id_id_key unique (workspace_id, id),
  constraint grant_funder_events_follow_up_check check (follow_up_milestone_id is null or follow_up_due_at is not null),
  foreign key (workspace_id, submission_id) references public.grant_submissions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- R1: only this workspace's documents. No action on delete, as above.
  foreign key (workspace_id, document_id) references public.grant_documents (workspace_id, vault_document_id),
  -- a CRM task can be deleted in the task list, which deletes its milestone: the update keeps its date
  foreign key (workspace_id, follow_up_milestone_id) references public.grant_milestones (workspace_id, id) on delete set null (follow_up_milestone_id)
);
create index grant_funder_events_submission_idx on public.grant_funder_events (workspace_id, submission_id);
create index grant_funder_events_application_idx on public.grant_funder_events (workspace_id, application_id);
create index grant_funder_events_client_workspace_idx on public.grant_funder_events (client_id, workspace_id);
create index grant_funder_events_document_idx on public.grant_funder_events (workspace_id, document_id);
create index grant_funder_events_milestone_idx on public.grant_funder_events (workspace_id, follow_up_milestone_id);

create trigger set_updated_at before update on public.grant_funder_events
  for each row execute function private.set_updated_at();
create trigger reject_sensitive_summary before insert or update of summary on public.grant_funder_events
  for each row execute function private.grant_reject_sensitive('summary');

alter table public.grant_funder_events enable row level security;
revoke all on public.grant_funder_events from public, anon, authenticated, service_role;
grant select on public.grant_funder_events to authenticated, service_role;
create policy grant_funder_events_select on public.grant_funder_events for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- the stage guard (spec §5.8)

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
    raise exception 'A submitted application goes back to ready to submit only through the funder''s technical rejection.' using errcode = 'GR509';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_ops_stage_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the writers (spec §5.9)

-- Records the submission the client made in the funder's portal (spec §5.6, §9.9) and returns its id. p: version_id, submitted_at and
-- submitted_tz (F2), submitted_by_name (the client's representative), channel, confirmation_number and confirmation_document_id (one at
-- least), requested_cents (optional), supersedes_id (a corrected resubmission), note (optional); any other key, submitted_by_party,
-- deadline_at and test_data included, is ignored (D5-4, T2-b, C-8). At ready_to_submit it moves the application to submitted with an event;
-- at submitted it records a corrected resubmission and the stage stays. Once the application has a submission, each new one names the newest
-- it replaces (after a technical rejection, the rejected one), so one submission counts per application. Every open "Submit by" milestone task of the application is done. The owners and admins are told (not the recorder).
-- 42501, GR014 as private.grant_version_for_write; 22008 for a time dated before the client's approval in force (a person approves before
-- anything is submitted); 22023 for a channel outside the list, a time missing or in the future, a zone that does not exist, a name missing
-- or over 200 characters, a confirmation number over 100, an amount of 0 or less, a note outside 10 to 1,000, a withdrawn version, an application not at
-- ready_to_submit or submitted, and a later submission that does not name the one it replaces; GR508 with neither a confirmation number nor a
-- receipt; GR504 for a version a newer one replaced; GR513 while the latest eligibility decision is INELIGIBLE; GR505 with no client approval
-- in force; P0002 for a replaced submission that is not this application's newest; 23503 for a receipt that is not this workspace's document
-- (R1); 55000 for one not stored; CR020 for a sensitive number in the name, number or note. A test-data notice starts with "Test data: ".
-- Audited (ids only).
create function public.grant_submission_record(p jsonb) returns bigint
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
  -- the "Submit by" milestone is met (as grant_application_withdraw completes its task)
  with done as (
    update public.tasks t set done_at = now()
    from public.grant_milestones m
    where m.workspace_id = v_app.workspace_id and m.application_id = v_app.id and m.kind = 'submit_by'
      and t.client_id = m.client_id and t.id = m.task_id and t.done_at is null
    returning t.id
  )
  select coalesce(array_agg(done.id order by done.id), '{}') into v_tasks from done;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_submission.record',
    'grant_submission', v_id::text, null,
    jsonb_build_object('version_id', v_version.id, 'approval_id', v_approval.id, 'supersedes_id', v_supersedes, 'channel', v_channel,
                       'confirmation_document_id', v_receipt, 'on_time', v_on_time, 'stage', 'submitted', 'completed_task_ids', to_jsonb(v_tasks)),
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

-- Records what the funder said about a submission (spec §5.6, §9.10) and returns its id. p: submission_id, kind, occurred_at and occurred_tz
-- (F2), channel, summary (optional, at most 1,000 characters), document_id (optional), follow_up_due_at (optional); any other key, test_data
-- included, is ignored (C-8). A follow-up date makes a follow_up milestone task, due then in occurred_tz, for the lead (the recorder when no
-- lead works on this customer's grants: ruling T1-a), its title naming no grant or company (ruling PF-1), and tells its assignee (not the
-- recorder). A rejected_technical update on the application's newest submission while it is submitted moves it back to ready_to_submit with
-- an event (the approval of the unchanged version stays in force), and tells the lead, owners and admins (not the recorder). 42501 for a
-- submission the caller does not reach (or none); GR014 for an archived workspace; 22023 for a kind or channel outside the list, a time missing
-- or in the future, a zone that does not exist, a summary over 1,000 characters, and a technical rejection of a submission another replaced or
-- of an application not at submitted; 23503 for a document that is not this workspace's (R1); 55000 for one not stored; P0002 for a follow-up
-- on a workspace with no primary contact (the task's contact); CR020 for a sensitive number in the summary. A test-data notice starts with
-- "Test data: ". Audited (ids only).
create function public.grant_funder_event_record(p jsonb) returns bigint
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
