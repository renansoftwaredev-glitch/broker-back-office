-- Grant platform Phase 5 Task 7 (spec §5.5, §5.8, §5.9, §6, §9.8, D5-3; rulings PF-1, PF-3, PF-4, T1-a, T5-a): the client's written approval
-- of an exact application version.
--  * grant_client_approvals (append-only): the client's decision on one version (approved or changes requested) with the approver, a contact
--    at the workspace's company (GR507), their word that they can approve for it, the method and its written evidence (D5-3: only a signed
--    form, a saved email or an e-signature carries approval), the version's fingerprint and the statement's version; a revocation is a new
--    row pointing at the approval it ends. No role changes or deletes a row, the service role and the owner included (42501); only a delete
--    that cascades from the workspace, application or version going passes (a client purged from the trash).
--  * private.grant_version_approved(version): the approval in force (approved, not revoked, the fingerprint the version's, the version
--    current), or null. The stage guard calls it, and Task 9's submission writer will.
--  * grant_client_approval_record (assigned staff, owners, admins): approved at client_review moves the application to ready_to_submit with an
--    event and tells the lead; changes_requested keeps the stage, opens a client_approval milestone task for the lead and tells them.
--    e_signature is refused until Task 8 enables it (the signing_request_id column waits for it).
--  * grant_client_approval_revoke (the same): the revoked row; an application at ready_to_submit goes back to client_review with an event.
--  * private.grant_ops_stage_guard re-created with its full body (20261125000100_grants_ops_foundation.sql) and the ready_to_submit rule
--    (GR505). public.grant_ops_daily re-created with its full body (20261125000510_grants_ops_reminders_fix.sql) and the "client approval
--    waiting" reminder (ruling PF-4).
-- Additive only (C-6): one table and its functions; grant_applications, grant_application_events and tasks are written as before.

-- ---------------------------------------------------------------- the table

create table public.grant_client_approvals (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  version_id bigint not null,
  decision text not null check (decision in ('approved', 'changes_requested', 'revoked')),
  revokes_id bigint, -- for revoked: the approval it ends
  approver_contact_id bigint, -- no foreign key: the record outlives the contact (the name and title are kept as given)
  approver_name text check (char_length(approver_name) between 1 and 200),
  approver_title text check (char_length(approver_title) between 1 and 200),
  authority_confirmed boolean, -- the approver stated they can approve for the company
  method text check (method in ('e_signature', 'signed_document', 'email', 'phone', 'in_person')),
  evidence_document_id bigint,
  signing_request_id bigint, -- for e_signature (Task 8)
  fingerprint_approved text check (fingerprint_approved ~ '^[0-9a-f]{64}$'), -- the version's, copied when recorded
  statement_version text check (char_length(statement_version) between 1 and 40), -- APPROVAL_STATEMENT_VERSION of approval.ts
  client_decided_at timestamptz, -- when the client decided, from the evidence
  client_decided_tz text check (private.grant_tz_valid(client_decided_tz)), -- the zone it was entered in (F2)
  note text check (char_length(btrim(note)) between 10 and 1000),
  test_data boolean not null,
  recorded_by uuid, -- no foreign key: the record outlives the account
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_client_approvals_workspace_id_id_key unique (workspace_id, id),
  constraint grant_client_approvals_revokes_key unique (workspace_id, revokes_id), -- one revocation per approval (and the index of its key)
  -- a revocation names the approval it ends and says why; a decision names the approver, the method and what was approved
  constraint grant_client_approvals_shape_check check (case when decision = 'revoked'
    then revokes_id is not null and note is not null and approver_contact_id is null and approver_name is null and approver_title is null
         and authority_confirmed is null and method is null and evidence_document_id is null and signing_request_id is null
         and fingerprint_approved is null and statement_version is null and client_decided_at is null and client_decided_tz is null
    else revokes_id is null and approver_contact_id is not null and approver_name is not null and authority_confirmed is not null
         and method is not null and fingerprint_approved is not null and statement_version is not null and client_decided_at is not null
         and client_decided_tz is not null end),
  -- D5-3, for every writer: only written evidence with the approver's authority carries approval; a form or an email is attached; an
  -- e-signature is its signing request
  constraint grant_client_approvals_approved_check check (decision <> 'approved'
    or (authority_confirmed and method in ('e_signature', 'signed_document', 'email'))),
  constraint grant_client_approvals_evidence_check check (method not in ('signed_document', 'email') or evidence_document_id is not null),
  constraint grant_client_approvals_signing_check check ((method = 'e_signature') = (signing_request_id is not null)),
  foreign key (workspace_id, version_id) references public.grant_application_versions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- R1: only this workspace's documents. No action on delete: the evidence stays while its approval does.
  foreign key (workspace_id, evidence_document_id) references public.grant_documents (workspace_id, vault_document_id),
  foreign key (client_id, signing_request_id) references public.signing_requests (client_id, id),
  foreign key (workspace_id, revokes_id) references public.grant_client_approvals (workspace_id, id)
);
create index grant_client_approvals_version_idx on public.grant_client_approvals (workspace_id, version_id);
create index grant_client_approvals_application_idx on public.grant_client_approvals (workspace_id, application_id);
create index grant_client_approvals_client_workspace_idx on public.grant_client_approvals (client_id, workspace_id);
create index grant_client_approvals_evidence_idx on public.grant_client_approvals (workspace_id, evidence_document_id);
create index grant_client_approvals_signing_idx on public.grant_client_approvals (client_id, signing_request_id);

-- No role changes or deletes a decision, the service role and the owner included; a revocation is a new row. A delete passes only when it
-- cascades from the version, its application or its workspace going (they are gone by the time it runs), so a purged client takes its
-- approvals with it.
create function private.grant_client_approvals_append_only() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and not exists (
    select 1 from public.grant_application_versions v
    join public.grant_applications a on a.id = v.application_id
    join public.grant_workspaces w on w.id = a.workspace_id
    where v.id = old.version_id) then
    return old;
  end if;
  raise exception 'A client''s decision is never changed or deleted. Record a revocation instead.' using errcode = '42501';
end;
$$;
revoke execute on function private.grant_client_approvals_append_only() from public, anon, authenticated, service_role;
-- named to fire first: nothing else runs on a refused change
create trigger append_only before update or delete on public.grant_client_approvals
  for each row execute function private.grant_client_approvals_append_only();
create trigger set_updated_at before update on public.grant_client_approvals
  for each row execute function private.set_updated_at();
create trigger reject_sensitive_approver_name before insert or update of approver_name on public.grant_client_approvals
  for each row execute function private.grant_reject_sensitive('approver_name');
create trigger reject_sensitive_approver_title before insert or update of approver_title on public.grant_client_approvals
  for each row execute function private.grant_reject_sensitive('approver_title');
create trigger reject_sensitive_note before insert or update of note on public.grant_client_approvals
  for each row execute function private.grant_reject_sensitive('note');

alter table public.grant_client_approvals enable row level security;
revoke all on public.grant_client_approvals from public, anon, authenticated, service_role;
grant select on public.grant_client_approvals to authenticated, service_role; -- the service role: Task 9's submission reads
create policy grant_client_approvals_select on public.grant_client_approvals for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- the approval in force (no API role calls it)

-- The approval in force for a version: approved, not revoked, its fingerprint the version's, and the version the application's current one;
-- the newest such, or null.
create function private.grant_version_approved(p_version_id bigint) returns bigint
language sql stable security definer set search_path = ''
as $$
  select c.id from public.grant_application_versions v
  join public.grant_client_approvals c on c.workspace_id = v.workspace_id and c.version_id = v.id
  where v.id = p_version_id and c.decision = 'approved' and c.fingerprint_approved = v.fingerprint
    and v.id = private.grant_version_current(v.application_id)
    and not exists (select 1 from public.grant_client_approvals r where r.workspace_id = c.workspace_id and r.revokes_id = c.id)
  order by c.id desc
  limit 1;
$$;
revoke execute on function private.grant_version_approved(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the stage guard (spec §5.8)

-- Refuses a stage move that breaks a Phase 5 invariant, whoever moves it. Every move no section names passes unchanged (C-1).
create or replace function private.grant_ops_stage_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  -- the outside track (Task 1): the strategy steps do not apply
  if new.prep_track = 'outside' and new.stage in ('strategy_in_progress', 'strategy_approval') then
    raise exception 'This application is being prepared outside the platform, so the strategy steps do not apply.' using errcode = 'GR512';
  end if;
  -- the client's approval (Task 7): ready to submit only with an approval in force for the current version
  if new.stage = 'ready_to_submit' and private.grant_version_approved(private.grant_version_current(new.id)) is null then
    raise exception 'The client must approve this exact version in writing before it can be submitted.' using errcode = 'GR505';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_ops_stage_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the writers (spec §5.9)

-- Records the client's decision on a version (spec §5.5, §9.8) and returns its id. p: version_id, decision ('approved' or
-- 'changes_requested'), approver_contact_id, approver_name, approver_title (optional), authority_confirmed, method, evidence_document_id,
-- signing_request_id, client_decided_at and client_decided_tz (F2), note (optional); any other key, test_data included, is ignored (C-8).
-- The fingerprint is the version's and the statement p5-approval-1. approved moves the application from client_review to ready_to_submit
-- with an event; changes_requested keeps the stage and makes a client_approval milestone task, due in 3 days (CLIENT_APPROVAL_WAIT_DAYS), for
-- the lead (or the recorder when no lead works on this customer's grants: ruling T1-a), its title naming no grant or company (ruling PF-1).
-- The lead is told when they still work on this customer's grants and did not record it. 42501, GR014 as private.grant_version_for_write;
-- 22023 for a decision or method outside the list, an e-signature (not available yet: Task 8), a signing request on another method, a decision
-- time missing or in the future, a zone that does not exist, a name missing or over 200 characters, a title over 200, a note outside 10 to
-- 1,000, a withdrawn version, an application not at client_review (ready_to_submit: revoke the approval in force first; from submitted on:
-- history); GR504 for a version a newer one replaced; GR518 for one not approved inside the agency (ruling PF-3); GR513 while the latest
-- eligibility decision is INELIGIBLE; GR507 for an approver who is not a contact at the workspace's company; GR515 for approval by phone or in
-- person; GR514 for approval without the approver's authority; GR506 for a signed form or email with no file; 23503 for evidence that is not
-- this workspace's document (R1); 55000 for one not stored; P0002 for changes requested on a workspace with no primary contact (the task's
-- contact); CR020 for a sensitive number in the name, title or note. Audited (ids only).
create function public.grant_client_approval_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_version public.grant_application_versions := private.grant_version_for_write((p ->> 'version_id')::bigint);
  v_app public.grant_applications;
  v_decision text := p ->> 'decision';
  v_method text := p ->> 'method';
  v_contact bigint := (p ->> 'approver_contact_id')::bigint;
  v_name text := nullif(btrim(p ->> 'approver_name'), '');
  v_title text := nullif(btrim(p ->> 'approver_title'), '');
  v_authority boolean := coalesce((p ->> 'authority_confirmed')::boolean, false);
  v_evidence bigint := (p ->> 'evidence_document_id')::bigint;
  v_decided_at timestamptz := (p ->> 'client_decided_at')::timestamptz;
  v_tz text := p ->> 'client_decided_tz';
  v_note text := nullif(btrim(p ->> 'note'), '');
  v_stored boolean;
  v_lead uuid;
  v_task_tz text;
  v_milestone bigint;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if v_decision is null or v_decision not in ('approved', 'changes_requested') then
    raise exception 'Choose the client''s decision: approved or changes requested.' using errcode = '22023';
  end if;
  if v_method is null or v_method not in ('e_signature', 'signed_document', 'email', 'phone', 'in_person') then
    raise exception 'Choose how the client decided.' using errcode = '22023';
  elsif v_method = 'e_signature' then
    raise exception 'Recording an e-signature is not available yet.' using errcode = '22023';
  elsif p ->> 'signing_request_id' is not null then
    raise exception 'Only an e-signature has a signing request.' using errcode = '22023';
  end if;
  if v_decided_at is null or v_decided_at > now() or v_tz is null or not private.grant_tz_valid(v_tz) then
    raise exception 'Enter when the client decided, with its time zone; it cannot be in the future.' using errcode = '22023';
  end if;
  if v_name is null or char_length(v_name) > 200 or char_length(v_title) > 200 then
    raise exception 'Enter the approver''s name and title as they gave them, 200 characters at most each.' using errcode = '22023';
  end if;
  if char_length(v_note) not between 10 and 1000 then
    raise exception 'A note is 10 to 1,000 characters.' using errcode = '22023';
  end if;
  if v_version.status = 'withdrawn' then
    raise exception 'This version was withdrawn.' using errcode = '22023';
  elsif v_version.status = 'superseded' or v_version.id is distinct from private.grant_version_current(v_version.application_id) then
    raise exception 'A newer version replaced this one. Use the newest version.' using errcode = 'GR504';
  elsif v_version.status <> 'internal_approved' then
    raise exception 'Approve this version inside the agency first.' using errcode = 'GR518';
  end if;
  select a.* into v_app from public.grant_applications a where a.id = v_version.application_id;
  if v_app.stage <> 'client_review' then
    raise exception 'The client''s decision is recorded while the application is at client review.' using errcode = '22023';
  end if;
  if v_app.eligibility_decision = 'ineligible' then
    raise exception 'This customer must be eligible for the grant as it is now before writing starts. Check eligibility again.'
      using errcode = 'GR513';
  end if;
  if not exists (select 1 from public.contacts ct join public.grant_workspaces w on w.id = v_app.workspace_id
                 where ct.client_id = v_app.client_id and ct.id = v_contact and ct.company_id = w.company_id) then
    raise exception 'The person approving must be a contact at this customer''s company.' using errcode = 'GR507';
  end if;
  if v_decision = 'approved' and v_method in ('phone', 'in_person') then
    raise exception 'Only a signed form, a saved email or an e-signature counts as approval.' using errcode = 'GR515';
  end if;
  if v_decision = 'approved' and not v_authority then
    raise exception 'The approver must confirm they can approve for the company.' using errcode = 'GR514';
  end if;
  if v_method in ('signed_document', 'email') and v_evidence is null then
    raise exception 'Attach the client''s written approval: the signed form, or their email saved as a PDF.' using errcode = 'GR506';
  end if;
  if v_evidence is not null then
    select d.status = 'stored' into v_stored
    from public.grant_documents g
    join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    where g.workspace_id = v_app.workspace_id and g.vault_document_id = v_evidence;
    if not found then
      raise exception 'Choose one of this customer''s grant documents.' using errcode = '23503';
    elsif not v_stored then
      raise exception 'This file is not stored. Finish the upload first.' using errcode = '55000';
    end if;
  end if;

  insert into public.grant_client_approvals (client_id, workspace_id, application_id, version_id, decision, approver_contact_id, approver_name,
                                             approver_title, authority_confirmed, method, evidence_document_id, fingerprint_approved,
                                             statement_version, client_decided_at, client_decided_tz, note, test_data, recorded_by)
  select v_app.client_id, v_app.workspace_id, v_app.id, v_version.id, v_decision, v_contact, v_name, v_title, v_authority, v_method, v_evidence,
         v_version.fingerprint, 'p5-approval-1', v_decided_at, v_tz, v_note, o.data_origin <> 'live', v_me
  from public.grant_opportunities o where o.id = v_app.opportunity_id
  returning id into v_id;

  v_lead := case when v_app.lead_user_id = any (private.grant_ops_reachable_users(v_app.workspace_id)) then v_app.lead_user_id end;
  if v_decision = 'approved' then
    perform private.grant_version_stage_move(v_app, 'ready_to_submit', 'Version ' || v_version.version_no || ' approved by the client in writing.');
  else
    select d.deadline_tz into v_task_tz from private.grant_ops_deadline(v_app.id) d; -- the funder's zone, New York when none (T3-b)
    v_milestone := private.grant_milestone_make(v_app, 'client_approval', now() + interval '3 days', coalesce(v_task_tz, 'America/New_York'),
                                                coalesce(v_lead, v_me), 'The client asked for changes', null, null);
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_client_approval.record',
    'grant_client_approval', v_id::text, null,
    jsonb_build_object('version_id', v_version.id, 'decision', v_decision, 'method', v_method, 'approver_contact_id', v_contact,
                       'evidence_document_id', v_evidence,
                       'stage', case when v_decision = 'approved' then 'ready_to_submit' else v_app.stage end, 'milestone_id', v_milestone),
    v_me);
  if v_lead is not null then
    perform private.grant_notify(v_app.client_id, array_remove(array[v_lead], v_me),
      case when v_decision = 'approved'
        then 'The client approved version ' || v_version.version_no || ' of ' || private.grant_ops_application_words(v_app.id)
             || ' in writing. The client submits it in the funder''s portal. Record the submission when they have.'
        else 'The client asked for changes to version ' || v_version.version_no || ' of ' || private.grant_ops_application_words(v_app.id)
             || '. Your task is on the application.' end,
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id,
      case when v_decision = 'approved' then 'gops:client_approved:' else 'gops:client_changes:' end || v_id);
  end if;
  return v_id;
end;
$$;
revoke execute on function public.grant_client_approval_record(jsonb) from public, anon;
grant execute on function public.grant_client_approval_record(jsonb) to authenticated;

-- Revokes a client approval with the reason (10 to 1,000 characters) and returns the revoked row's id: the client withdrew it, or it no
-- longer stands. The same revocation again returns the first one's id and changes nothing. An application at ready_to_submit with no other
-- approval in force goes back to client_review with an event, and the lead is told when they still work on this customer's grants and did not
-- revoke it. 42501 for an approval the caller does not reach (or none); GR014 for an archived workspace; 22023 for a reason outside the
-- length, a decision that is not an approval, and an application from submitted on (the submission relied on it); CR020 for a sensitive
-- number. Audited.
create function public.grant_client_approval_revoke(p_approval_id bigint, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_approval public.grant_client_approvals;
  v_version public.grant_application_versions;
  v_app public.grant_applications;
  v_note text := btrim(p_note);
  v_id bigint;
  v_moved boolean := false;
  v_me uuid := (select auth.uid());
begin
  select c.* into v_approval from public.grant_client_approvals c
  where c.id = p_approval_id and c.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'approval not found' using errcode = '42501';
  end if;
  v_version := private.grant_version_for_write(v_approval.version_id); -- the application's lock, then the version's
  if coalesce(char_length(v_note), 0) not between 10 and 1000 then
    raise exception 'Say in 10 to 1,000 characters why the approval is revoked.' using errcode = '22023';
  end if;
  if v_approval.decision <> 'approved' then
    raise exception 'Only an approval is revoked.' using errcode = '22023';
  end if;
  select r.id into v_id from public.grant_client_approvals r where r.workspace_id = v_approval.workspace_id and r.revokes_id = v_approval.id;
  if found then
    return v_id;
  end if;
  select a.* into v_app from public.grant_applications a where a.id = v_approval.application_id;
  if not private.grant_stage_open(v_app.stage) then
    raise exception 'This application was submitted or has ended, so its approval is history.' using errcode = '22023';
  end if;

  insert into public.grant_client_approvals (client_id, workspace_id, application_id, version_id, decision, revokes_id, note, test_data, recorded_by)
  select v_approval.client_id, v_approval.workspace_id, v_approval.application_id, v_approval.version_id, 'revoked', v_approval.id, v_note,
         o.data_origin <> 'live', v_me
  from public.grant_opportunities o where o.id = v_app.opportunity_id
  returning id into v_id;
  if v_app.stage = 'ready_to_submit' and private.grant_version_approved(private.grant_version_current(v_app.id)) is null then
    perform private.grant_version_stage_move(v_app, 'client_review', 'The client''s approval was revoked.');
    v_moved := true;
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_client_approval.revoke',
    'grant_client_approval', v_id::text, null,
    jsonb_build_object('revokes_id', v_approval.id, 'version_id', v_approval.version_id,
                       'stage', case when v_moved then 'client_review' else v_app.stage end),
    v_me);
  if v_app.lead_user_id = any (private.grant_ops_reachable_users(v_app.workspace_id)) then
    perform private.grant_notify(v_app.client_id, array_remove(array[v_app.lead_user_id], v_me),
      'The client''s approval of version ' || v_version.version_no || ' of ' || private.grant_ops_application_words(v_app.id)
        || ' was revoked. Get a new written approval before it is submitted.',
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:client_revoked:' || v_id);
  end if;
  return v_id;
end;
$$;
revoke execute on function public.grant_client_approval_revoke(bigint, text) from public, anon;
grant execute on function public.grant_client_approval_revoke(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the daily reminders (spec §6, ruling PF-4)

-- As 20261125000510_grants_ops_reminders_fix.sql, every rule and key unchanged, plus "client approval waiting": a version approved inside the
-- agency more than 3 days ago (CLIENT_APPROVAL_WAIT_DAYS, counted from internal_approved_at) with no client decision standing (no approval in
-- force or not revoked, no changes requested) tells the lead once, then every 7 days (key: version, week).
-- Texts stay under 300 characters: the application's words are at most 171 (company 50, grant title 100), an item title 40.
create or replace function public.grant_ops_daily(p_now timestamptz) returns jsonb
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
    where app.open and v.status = 'internal_approved' and v.internal_approved_at < p_now - interval '3 days'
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
