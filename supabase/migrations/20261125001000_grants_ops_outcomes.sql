-- Grant platform Phase 5 Task 10 (spec §5.7, §5.8, §5.9, §9.11, §9.12, D5-8; P12 §4.3.2; rulings T1-a, T2-b): the funder's decision on a
-- submission, its corrections, and the closeout of an award with the retention event dates it sets.
--  * grant_outcomes (append-only): awarded, declined or withdrawn (the client withdrew after submitting), with the funder's notice (GR510;
--    not for a withdrawal), the amount awarded (GR511), the award's number, period and cost share, and the reviewer feedback in staff's words
--    (never sent to a model, D5-8) with the score as the funder wrote it. A correction is a new row naming the one it corrects (owners and
--    admins only, GR004, with a note); the newest row nothing supersedes is the outcome (one per application, as analytics count it).
--  * grant_closeouts: one per awarded application (GR517 before the award): the final financial report date and the closeout date. Each date
--    given is set as the event date of the application's retention assignments for its event (final_financial_report, award_closeout) through
--    public.grant_retention_assign, which checks the caller is an owner or admin, recomputes vault_documents.retain_until by the existing rules
--    and audits each change; a legal hold still stops disposal (grant_dispose_confirm is unchanged).
--  * grant_outcome_record (assigned staff, owners, admins): submitted -> the decision's stage with an event; a correction that changes the
--    decision moves the stage the same way. Owners, admins and the lead are told (not the recorder). grant_closeout_record (owners, admins).
--  * private.grant_ops_stage_guard re-created with its full body (20261125000900_grants_ops_submissions.sql) and the outcome rule (GR510):
--    leaving submitted for awarded, declined or withdrawn only inside grant_outcome_record (the transaction-local app.grant_ops_move flag),
--    with its outcome row of this transaction. Phase 2's grant_application_withdraw never runs from submitted, so it is untouched.
-- Additive only (C-6): two tables and their writers; grant_applications, grant_application_events and the retention tables are written as
-- Phases 1-2 write them, through their own functions.

-- ---------------------------------------------------------------- the tables

create table public.grant_outcomes (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  submission_id bigint not null,
  decision text not null check (decision in ('awarded', 'declined', 'withdrawn')),
  decided_on date not null, -- the date on the notice
  notice_document_id bigint, -- the award or decline letter or email
  amount_awarded_cents bigint check (amount_awarded_cents > 0),
  award_number text check (char_length(award_number) between 1 and 100),
  period_start date,
  period_end date,
  match_required_cents bigint check (match_required_cents >= 0), -- the cost share the award requires, if stated
  feedback_summary text check (char_length(feedback_summary) between 1 and 4000), -- staff's words, never sent to a model (D5-8)
  feedback_score_text text check (char_length(feedback_score_text) between 1 and 100), -- as the funder wrote it; never turned into a number
  feedback_document_id bigint, -- the reviewer comments file
  supersedes_id bigint, -- a correction: the row it corrects
  correction_note text check (char_length(btrim(correction_note)) between 10 and 1000),
  test_data boolean not null,
  recorded_by uuid, -- no foreign key: the record outlives the account
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_outcomes_workspace_id_id_key unique (workspace_id, id),
  constraint grant_outcomes_supersedes_key unique (workspace_id, supersedes_id), -- corrected once (and the index of its key)
  constraint grant_outcomes_notice_check check (decision = 'withdrawn' or notice_document_id is not null), -- GR510
  constraint grant_outcomes_amount_check check ((decision = 'awarded') = (amount_awarded_cents is not null)), -- GR511
  constraint grant_outcomes_period_check check (period_end >= period_start),
  constraint grant_outcomes_correction_check check ((supersedes_id is null) = (correction_note is null)),
  foreign key (workspace_id, submission_id) references public.grant_submissions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- R1: only this workspace's documents. No action on delete: the notice stays while its outcome does.
  foreign key (workspace_id, notice_document_id) references public.grant_documents (workspace_id, vault_document_id),
  foreign key (workspace_id, feedback_document_id) references public.grant_documents (workspace_id, vault_document_id),
  foreign key (workspace_id, supersedes_id) references public.grant_outcomes (workspace_id, id)
);
create index grant_outcomes_application_idx on public.grant_outcomes (workspace_id, application_id);
create index grant_outcomes_submission_idx on public.grant_outcomes (workspace_id, submission_id);
create index grant_outcomes_client_workspace_idx on public.grant_outcomes (client_id, workspace_id);
create index grant_outcomes_notice_idx on public.grant_outcomes (workspace_id, notice_document_id);
create index grant_outcomes_feedback_idx on public.grant_outcomes (workspace_id, feedback_document_id);

-- No role changes, deletes or truncates a decision, the service role and the owner included; a correction is a new row. A row delete passes
-- only when it cascades from the submission, its application or its workspace going (they are gone by the time it runs), so a purged client
-- takes its outcomes with it. (The pattern of private.grant_client_approvals_append_only, 20261125000710_grants_ops_approvals_fix.sql.)
create function private.grant_outcomes_append_only() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if not exists (
      select 1 from public.grant_submissions s
      join public.grant_applications a on a.id = s.application_id
      join public.grant_workspaces w on w.id = a.workspace_id
      where s.id = old.submission_id) then
      return old;
    end if;
  end if;
  raise exception 'A funder''s decision is never changed or deleted. Record a correction instead.' using errcode = '42501';
end;
$$;
revoke execute on function private.grant_outcomes_append_only() from public, anon, authenticated, service_role;
-- named to fire first: nothing else runs on a refused change
create trigger append_only before update or delete on public.grant_outcomes
  for each row execute function private.grant_outcomes_append_only();
create trigger append_only_truncate before truncate on public.grant_outcomes
  for each statement execute function private.grant_outcomes_append_only();
create trigger set_updated_at before update on public.grant_outcomes
  for each row execute function private.set_updated_at();
create trigger reject_sensitive_award_number before insert or update of award_number on public.grant_outcomes
  for each row execute function private.grant_reject_sensitive('award_number');
create trigger reject_sensitive_feedback_summary before insert or update of feedback_summary on public.grant_outcomes
  for each row execute function private.grant_reject_sensitive('feedback_summary');
create trigger reject_sensitive_feedback_score_text before insert or update of feedback_score_text on public.grant_outcomes
  for each row execute function private.grant_reject_sensitive('feedback_score_text');
create trigger reject_sensitive_correction_note before insert or update of correction_note on public.grant_outcomes
  for each row execute function private.grant_reject_sensitive('correction_note');

alter table public.grant_outcomes enable row level security;
revoke all on public.grant_outcomes from public, anon, authenticated, service_role;
grant select on public.grant_outcomes to authenticated, service_role;
create policy grant_outcomes_select on public.grant_outcomes for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: the functions below (security definer) write.

create table public.grant_closeouts (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  final_report_on date, -- the final financial report's date (retention event final_financial_report)
  closed_out_on date, -- the funder's closeout date (retention event award_closeout)
  closeout_document_id bigint, -- the funder's closeout letter
  note text check (char_length(btrim(note)) between 10 and 1000),
  test_data boolean not null,
  recorded_by uuid, -- no foreign key: the record outlives the account
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_closeouts_application_key unique (application_id), -- one per awarded application
  constraint grant_closeouts_workspace_id_id_key unique (workspace_id, id),
  constraint grant_closeouts_date_check check (final_report_on is not null or closed_out_on is not null),
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- R1: only this workspace's documents. No action on delete, as above.
  foreign key (workspace_id, closeout_document_id) references public.grant_documents (workspace_id, vault_document_id)
);
create index grant_closeouts_application_idx on public.grant_closeouts (workspace_id, application_id);
create index grant_closeouts_client_workspace_idx on public.grant_closeouts (client_id, workspace_id);
create index grant_closeouts_document_idx on public.grant_closeouts (workspace_id, closeout_document_id);

create trigger set_updated_at before update on public.grant_closeouts
  for each row execute function private.set_updated_at();
create trigger reject_sensitive_note before insert or update of note on public.grant_closeouts
  for each row execute function private.grant_reject_sensitive('note');

alter table public.grant_closeouts enable row level security;
revoke all on public.grant_closeouts from public, anon, authenticated, service_role;
grant select on public.grant_closeouts to authenticated, service_role;
create policy grant_closeouts_select on public.grant_closeouts for select to authenticated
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

-- ---------------------------------------------------------------- the writers (spec §5.9)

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
create function public.grant_outcome_record(p jsonb) returns bigint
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
      || case v_decision when 'awarded' then 'The funder awarded ' || v_words || '. Add the reporting dates.'
                         when 'declined' then 'The funder declined ' || v_words || '. Save the reviewer feedback.'
                         else 'The client withdrew ' || v_words || ' after submitting it.' end,
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:outcome:' || v_id);
  return v_id;
end;
$$;
revoke execute on function public.grant_outcome_record(jsonb) from public, anon;
grant execute on function public.grant_outcome_record(jsonb) to authenticated;

-- Records the closeout of an award (spec §5.7, §9.12) and returns its id; one row per application, so a later record fills in or changes the
-- dates it gives and keeps the rest. p: application_id, final_report_on and closed_out_on (one at least), closeout_document_id and note
-- (optional); any other key, test_data included, is ignored (C-8). Each date given becomes the event date of the application's retention
-- assignments for its event (final_financial_report, award_closeout) through public.grant_retention_assign, so the keep-until dates are
-- recomputed by the existing rules; the stage stays awarded and nobody is told. 42501 for an application the caller does not reach (or none);
-- GR004 for staff; GR014 for an archived workspace; 22023 with neither date or a note outside 10 to 1,000; 22008 for a date in the future;
-- GR517 unless the application's outcome (the newest row nothing supersedes) is an award; 23503 for a letter that is not this workspace's
-- document (R1); 55000 for one not stored; CR020 for a sensitive number in the note. Audited (ids and dates only).
create function public.grant_closeout_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_agency bigint;
  v_report date := (p ->> 'final_report_on')::date;
  v_closed date := (p ->> 'closed_out_on')::date;
  v_document bigint := (p ->> 'closeout_document_id')::bigint;
  v_note text := nullif(btrim(p ->> 'note'), '');
  v_stored boolean;
  v_before public.grant_closeouts;
  v_row public.grant_closeouts;
  v_assignment record;
  v_assignments bigint[] := '{}';
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = (p ->> 'application_id')::bigint and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_app.client_id);
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if v_report is null and v_closed is null then
    raise exception 'Enter the final financial report date or the closeout date.' using errcode = '22023';
  elsif greatest(v_report, v_closed) > current_date then
    raise exception 'A closeout date cannot be in the future.' using errcode = '22008';
  end if;
  if char_length(v_note) not between 10 and 1000 then
    raise exception 'A note is 10 to 1,000 characters.' using errcode = '22023';
  end if;
  if not exists (
      select 1 from public.grant_outcomes o
      where o.workspace_id = v_app.workspace_id and o.application_id = v_app.id and o.decision = 'awarded'
        and not exists (select 1 from public.grant_outcomes n where n.workspace_id = o.workspace_id and n.supersedes_id = o.id)) then
    raise exception 'A closeout needs the award recorded first.' using errcode = 'GR517';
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

  select c.* into v_before from public.grant_closeouts c where c.application_id = v_app.id;
  insert into public.grant_closeouts as c (client_id, workspace_id, application_id, final_report_on, closed_out_on, closeout_document_id, note,
                                           test_data, recorded_by)
  select v_app.client_id, v_app.workspace_id, v_app.id, v_report, v_closed, v_document, v_note, o.data_origin <> 'live', v_me
  from public.grant_opportunities o where o.id = v_app.opportunity_id
  on conflict (application_id) do update
    set final_report_on = coalesce(excluded.final_report_on, c.final_report_on), closed_out_on = coalesce(excluded.closed_out_on, c.closed_out_on),
        closeout_document_id = coalesce(excluded.closeout_document_id, c.closeout_document_id), note = coalesce(excluded.note, c.note),
        recorded_by = excluded.recorded_by, recorded_at = now()
  returning c.* into v_row;

  -- the retention event dates (P12 §4.3.2), each through the retention writer: its owner-or-admin check (the caller's), its recompute, its audit
  for v_assignment in
    select a.id, a.workspace_id, a.policy_id, a.vault_document_id,
           case r.starts_on_event when 'final_financial_report' then v_row.final_report_on else v_row.closed_out_on end as event_date
    from public.grant_retention_assignments a
    join public.grant_retention_policies r on r.id = a.policy_id
    where a.workspace_id = v_app.workspace_id and a.application_id = v_app.id
      and ((r.starts_on_event = 'final_financial_report' and v_row.final_report_on is not null)
           or (r.starts_on_event = 'award_closeout' and v_row.closed_out_on is not null))
    order by a.id
  loop
    perform public.grant_retention_assign(v_assignment.workspace_id, v_assignment.policy_id, v_assignment.vault_document_id,
                                          v_assignment.event_date, true, v_app.id);
    v_assignments := v_assignments || v_assignment.id;
  end loop;

  perform private.audit(v_agency, v_app.client_id, 'grant_closeout.record', 'grant_closeout', v_row.id::text,
    case when v_before.id is not null then jsonb_build_object('final_report_on', v_before.final_report_on, 'closed_out_on', v_before.closed_out_on,
                                                               'closeout_document_id', v_before.closeout_document_id) end,
    jsonb_build_object('application_id', v_app.id, 'final_report_on', v_row.final_report_on, 'closed_out_on', v_row.closed_out_on,
                       'closeout_document_id', v_row.closeout_document_id, 'retention_assignment_ids', to_jsonb(v_assignments)),
    v_me);
  return v_row.id;
end;
$$;
revoke execute on function public.grant_closeout_record(jsonb) from public, anon;
grant execute on function public.grant_closeout_record(jsonb) to authenticated;
