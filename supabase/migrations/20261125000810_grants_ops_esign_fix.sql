-- Grant platform Phase 5 Task 8 fix round 1 (task-8-review.md I1, M4, M5; ruling T8-a): a signed request is bound to the version it was
-- sent for.
--  * public.grant_approval_requests: which version an approval request for e-signature was sent for, one row per signing request (unique),
--    written at send time by grant_approval_request_link only. Read by the workspace's audience (private.grant_workspace_ids()); no member
--    write policy; the service role reads only.
--  * public.grant_approval_request_link(p_version_id, p_request_id) (assigned staff, owners, admins): ties the request sendApprovalForSignature
--    just made to the version. The version current (GR504) and approved inside the agency (GR518; withdrawn 22023); the request of this
--    client account (23503), titled "Grant application approval", written in the app (source text), still sent (not opened, signed or
--    stopped), created on or after the version was registered, not tied to another version (22023), and sent to a contact at the workspace's
--    company (GR507). Tying it again to the same version returns the first row's id. Audited as grant_client_approval.send.
--  * public.grant_client_approval_record re-created from its newest body (20261125000800_grants_ops_esign.sql), every rule kept, except that
--    an e-signature's request must be tied to this version (GR506; this replaces 000800's title, source, date and reuse checks, which the
--    link already holds), carries no evidence document (22023, M4), and is locked while it is recorded (M5). Full body and grants.
-- Additive only (C-6): one table and its writer; no signing table, function or file changes.

-- ---------------------------------------------------------------- the table

create table public.grant_approval_requests (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  version_id bigint not null,
  signing_request_id bigint not null,
  test_data boolean not null,
  created_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_approval_requests_request_key unique (client_id, signing_request_id), -- one version per request (and its key's index)
  foreign key (workspace_id, version_id) references public.grant_application_versions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (client_id, signing_request_id) references public.signing_requests (client_id, id) on delete cascade
);
create index grant_approval_requests_version_idx on public.grant_approval_requests (workspace_id, version_id);
create index grant_approval_requests_application_idx on public.grant_approval_requests (workspace_id, application_id);
create index grant_approval_requests_client_workspace_idx on public.grant_approval_requests (client_id, workspace_id);
create trigger set_updated_at before update on public.grant_approval_requests for each row execute function private.set_updated_at();

alter table public.grant_approval_requests enable row level security;
revoke all on public.grant_approval_requests from public, anon, authenticated, service_role;
grant select on public.grant_approval_requests to authenticated, service_role;
create policy grant_approval_requests_select on public.grant_approval_requests for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));

-- ---------------------------------------------------------------- the link writer

-- Ties the approval request sendApprovalForSignature just sent to the version it was sent for, and returns the row's id. 42501, GR014 as
-- private.grant_version_for_write; 22023 for a withdrawn version, and for a request that is not this version's fresh approval request
-- (another title, not written in the app, no longer sent, created before the version was registered, or tied to another version); GR504 for a
-- version a newer one replaced; GR518 for one not approved inside the agency; 23503 for a request of another client account; GR507 for one
-- not sent to a contact at the workspace's company. The same request and version again returns the first id. Audited (ids only).
create function public.grant_approval_request_link(p_version_id bigint, p_request_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_version public.grant_application_versions := private.grant_version_for_write(p_version_id);
  v_req public.signing_requests;
  v_link public.grant_approval_requests;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if v_version.status = 'withdrawn' then
    raise exception 'This version was withdrawn.' using errcode = '22023';
  elsif v_version.status = 'superseded' or v_version.id is distinct from private.grant_version_current(v_version.application_id) then
    raise exception 'A newer version replaced this one. Use the newest version.' using errcode = 'GR504';
  elsif v_version.status <> 'internal_approved' then
    raise exception 'Approve this version inside the agency first.' using errcode = 'GR518';
  end if;
  select r.* into v_req from public.signing_requests r where r.client_id = v_version.client_id and r.id = p_request_id for update;
  if not found then
    raise exception 'Choose a signing request of this customer.' using errcode = '23503';
  end if;
  select g.* into v_link from public.grant_approval_requests g where g.client_id = v_req.client_id and g.signing_request_id = v_req.id;
  if v_link.version_id = v_version.id then
    return v_link.id;
  elsif v_link.id is not null or v_req.title <> 'Grant application approval' or v_req.source <> 'text' or v_req.status <> 'sent'
        or v_req.created_at < v_version.created_at then
    raise exception 'This signing request is not this version''s approval request.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contacts ct join public.grant_workspaces w on w.id = v_version.workspace_id
                 where ct.client_id = v_req.client_id and ct.id = v_req.contact_id and ct.company_id = w.company_id) then
    raise exception 'The person approving must be a contact at this customer''s company.' using errcode = 'GR507';
  end if;
  insert into public.grant_approval_requests (client_id, workspace_id, application_id, version_id, signing_request_id, test_data, created_by)
  select v_version.client_id, v_version.workspace_id, v_version.application_id, v_version.id, v_req.id, o.data_origin <> 'live', v_me
  from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id
  where a.id = v_version.application_id
  returning id into v_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_version.client_id), v_version.client_id,
    'grant_client_approval.send', 'grant_approval_request', v_id::text, null,
    jsonb_build_object('version_id', v_version.id, 'signing_request_id', v_req.id, 'contact_id', v_req.contact_id), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_approval_request_link(bigint, bigint) from public, anon;
grant execute on function public.grant_approval_request_link(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- the writer (I1, M4, M5)

-- Records the client's decision on a version (spec §5.5, §9.8) and returns its id. p: version_id, decision ('approved' or
-- 'changes_requested'), approver_contact_id, approver_name, approver_title (optional), authority_confirmed, method, evidence_document_id,
-- signing_request_id, client_decided_at and client_decided_tz (F2), note (optional); any other key, test_data included, is ignored (C-8).
-- The fingerprint is the version's and the statement p5-approval-1. approved moves the application from client_review to ready_to_submit
-- with an event; changes_requested keeps the stage and makes a client_approval milestone task, due in 3 days (CLIENT_APPROVAL_WAIT_DAYS), for
-- the lead (or the recorder when no lead works on this customer's grants: ruling T1-a), its title naming no grant or company (ruling PF-1).
-- The lead is told when they still work on this customer's grants and did not record it. An e-signature (Task 8) is recorded from its
-- signing request: of this client account (23503 otherwise), sent to the approver and signed by them (GR507), signed (GR506), and tied to
-- this version when it was sent (grant_approval_request_link; GR506 otherwise: fix round 1, I1); its signer's name and signing time are
-- recorded, the caller's ignored. 42501, GR014 as private.grant_version_for_write; 22023 for a decision or method outside the list, an
-- e-signature without its signing request, with changes requested or with an evidence document (fix round 1, M4), a signing request on
-- another method, a decision time missing, in the future or before this version was registered (fix
-- round 1, I1), a zone that does not exist, a name missing or over 200 characters, a title over 200, a note outside 10 to 1,000, a withdrawn
-- version, an application not at client_review (ready_to_submit: revoke the approval in force first; from submitted on: history); GR504 for
-- a version a newer one replaced; GR518 for one not approved inside the agency (ruling PF-3); GR513 while the latest eligibility decision is
-- INELIGIBLE; GR507 for an approver who is not a contact at the workspace's company; GR515 for approval by phone or in person; GR514 for
-- approval without the approver's authority; GR506 for a signed form or email with no file, and for evidence that is an application
-- version's file or was already used for another version's decision (fix round 1, I1: reusing it for the same version after a revocation is
-- allowed); 23503 for evidence that is not this workspace's document (R1); 55000 for one not stored; P0002 for changes requested on a
-- workspace with no primary contact (the task's contact); CR020 for a sensitive number in the name, title or note. A test-data notice starts
-- with "Test data: " (fix round 1, M2). Audited (ids only).
create or replace function public.grant_client_approval_record(p jsonb) returns bigint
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
  v_request bigint := (p ->> 'signing_request_id')::bigint;
  v_req public.signing_requests;
  v_signed_name text;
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
    if v_request is null then
      raise exception 'An e-signature is recorded from its signing request.' using errcode = '22023';
    elsif v_decision <> 'approved' then
      raise exception 'An e-signature records an approval.' using errcode = '22023';
    elsif v_evidence is not null then
      raise exception 'An e-signature''s evidence is its signed copy. Attach no file.' using errcode = '22023'; -- fix round 1, M4
    end if;
    -- Task 8: the signing request is the evidence (its signed copy, signed_document_id). It is of this client account (23503), sent to the
    -- approver and signed by them (GR507), signed (GR506), and tied to this version when it was sent (GR506; fix round 1, I1: the link
    -- holds the title, the source, the date and one version per request). Locked while it is recorded (M5). The name signed with and
    -- the time it was signed are recorded; the caller's are ignored.
    select r.* into v_req from public.signing_requests r where r.client_id = v_version.client_id and r.id = v_request for update;
    if not found then
      raise exception 'Choose a signing request of this customer.' using errcode = '23503';
    end if;
    select s.signed_name into v_signed_name from public.signing_signers s
    where s.client_id = v_req.client_id and s.request_id = v_req.id and s.contact_id = v_contact and s.status = 'signed'
    order by s.position limit 1;
    if v_req.contact_id is distinct from v_contact then
      raise exception 'The person approving must be the contact the signing request was sent to.' using errcode = 'GR507';
    elsif v_req.status <> 'signed' or v_signed_name is null then
      raise exception 'The approver has not signed it yet. Record it once the signing request shows signed.' using errcode = 'GR506';
    elsif not exists (select 1 from public.grant_approval_requests g
                      where g.client_id = v_req.client_id and g.signing_request_id = v_req.id and g.version_id = v_version.id) then
      raise exception 'This signing request is not the client''s approval of this version. Send this version''s approval for e-signature.'
        using errcode = 'GR506';
    end if;
    v_name := v_signed_name;
    v_decided_at := v_req.signed_at;
  elsif v_request is not null then
    raise exception 'Only an e-signature has a signing request.' using errcode = '22023';
  end if;
  if v_decided_at is null or v_tz is null or not private.grant_tz_valid(v_tz) then
    raise exception 'Enter when the client decided, with its time zone.' using errcode = '22023';
  elsif v_decided_at > now() then
    raise exception 'The client''s decision cannot be in the future. Check the date, time and zone.' using errcode = '22023';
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
  -- fix round 1 (I1): a decision made before this version existed is about another file
  if v_decided_at < v_version.created_at then
    raise exception 'The client decided before this version was registered. Enter the date of their decision on this version.'
      using errcode = '22023';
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
    -- fix round 1 (I1): the evidence names this version. An application file is not its own approval, and a form or email already used for
    -- another version's decision does not approve this one (the same version again, after a revocation, may reuse it).
    if exists (select 1 from public.grant_application_versions x where x.workspace_id = v_app.workspace_id and x.grant_document_id = v_evidence)
       or exists (select 1 from public.grant_client_approvals c
                  where c.workspace_id = v_app.workspace_id and c.evidence_document_id = v_evidence and c.version_id <> v_version.id) then
      raise exception 'Attach the client''s written approval of this version: an application file or another version''s approval does not count.'
        using errcode = 'GR506';
    end if;
  end if;

  insert into public.grant_client_approvals (client_id, workspace_id, application_id, version_id, decision, approver_contact_id, approver_name,
                                             approver_title, authority_confirmed, method, evidence_document_id, signing_request_id,
                                             fingerprint_approved, statement_version, client_decided_at, client_decided_tz, note, test_data,
                                             recorded_by)
  select v_app.client_id, v_app.workspace_id, v_app.id, v_version.id, v_decision, v_contact, v_name, v_title, v_authority, v_method, v_evidence,
         v_request, v_version.fingerprint, 'p5-approval-1', v_decided_at, v_tz, v_note, o.data_origin <> 'live', v_me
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
                       'stage', case when v_decision = 'approved' then 'ready_to_submit' else v_app.stage end, 'milestone_id', v_milestone)
    || case when v_method = 'e_signature'
         then jsonb_build_object('signing_request_id', v_request, 'signed_document_id', v_req.signed_document_id) else '{}'::jsonb end,
    v_me);
  if v_lead is not null then
    perform private.grant_notify(v_app.client_id, array_remove(array[v_lead], v_me),
      (select case when o.data_origin <> 'live' then 'Test data: ' else '' end from public.grant_opportunities o where o.id = v_app.opportunity_id)
      || case when v_decision = 'approved'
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
