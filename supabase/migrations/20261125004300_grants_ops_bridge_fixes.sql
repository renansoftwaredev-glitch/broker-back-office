-- Phase 5 bridges B4 and B6, fix round 1 (task-b456-fix-1-brief.md; review-b456-security.md and the spec review). Each function below is re-created
-- whole from its newest body (named), with its grants; only the lines its comment names change.
--  * S M-4: private.grant_package_name, and private.grant_version_add (from 20261125004000): a released package's version is named by its grant and its
--    number, the name the client gets the file under.
--  * S M-1: public.grant_version_begin (from 20261125004000): a platform export is registered by owners and admins only (GR004).
--  * S M-2: private.grant_client_approval_release (from 20261125004000) and public.grant_disclosure_record (from 20261124100154): a package made here is
--    never the client's written approval (GR506), nor the evidence of a disclosure (22023 hint package).
--  * I4: public.grant_client_approval_record (from 20261125000810): the client's decision on a released package is compared with the release, and on
--    an uploaded file with its registration, each cut to the minute.
--  * S I-1: public.grant_brief_submit (from 20261125004200): a brief is submitted once while its application is being written (22023).
--  * M9: public.grant_brief_approve (from 20261125004200): at internal review the Proceed notice names the send-back first.
--  * I2: public.grant_rechecks_waiting: which of the caller's applications have an eligibility check queued or running (as GR058 reads them).
--  * M7: private.grant_package_waiting; public.grant_ops_daily and public.grant_ops_my_work (from 20261125002000): the owners and admins are reminded
--    of a released package that is no version after a day, and see it in their work at once.

-- ---------------------------------------------------------------- the version of a released package (S M-4, S M-1)

-- The name of a released package's version: the grant's title as asciiName (src/lib/grants/writer/export/package.ts) writes it, then what it is and
-- its number. Letters, digits, hyphens and ".zip" only, so it is safe as a download's name. No API role calls it.
create function private.grant_package_name(p_title text, p_version_no int) returns text
language sql immutable set search_path = ''
as $$
  select coalesce(nullif(btrim(left(btrim(regexp_replace(
           regexp_replace(normalize(coalesce(p_title, ''), nfkd), E'[\u0300-\u036f]', '', 'g'), '[^A-Za-z0-9]+', '-', 'g'), '-'), 80), '-'), ''), 'application')
         || '-client-package-v' || p_version_no || '.zip';
$$;
revoke execute on function private.grant_package_name(text, int) from public, anon, authenticated, service_role;

-- As 20261125004000; new (S M-4): a platform export's file_name is private.grant_package_name, not its vault row's label.
create or replace function private.grant_version_add(p_app public.grant_applications, p_grant_document_id bigint, p_source text, p_export_ref bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_file text;
  v_stored boolean;
  v_no int;
  v_superseded bigint[];
  v_id bigint;
begin
  select d.file_name, d.status = 'stored' into v_file, v_stored
  from public.grant_documents g
  join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
  where g.workspace_id = p_app.workspace_id and g.vault_document_id = p_grant_document_id;
  if not found then
    raise exception 'Choose one of this customer''s grant documents.' using errcode = '23503';
  end if;
  if not v_stored then
    raise exception 'This file is not stored. Finish the upload first.' using errcode = '55000';
  end if;

  select coalesce(max(x.version_no), 0) + 1 into v_no from public.grant_application_versions x where x.application_id = p_app.id;
  if p_source = 'platform_export' then -- S M-4: the name the client gets it under, which says what it is and which version
    v_file := (select private.grant_package_name(o.title, v_no) from public.grant_opportunities o where o.id = p_app.opportunity_id);
  end if;
  with s as (
    update public.grant_application_versions x set status = 'superseded'
    where x.application_id = p_app.id and x.status in ('fingerprinting', 'registered', 'internal_approved')
    returning x.id
  )
  select coalesce(array_agg(s.id order by s.id), '{}') into v_superseded from s;
  insert into public.grant_application_versions (client_id, workspace_id, application_id, version_no, source, export_ref, grant_document_id,
                                                 file_name, test_data, created_by)
  select p_app.client_id, p_app.workspace_id, p_app.id, v_no, p_source, p_export_ref, p_grant_document_id, v_file, o.data_origin <> 'live',
         (select auth.uid())
  from public.grant_opportunities o where o.id = p_app.opportunity_id
  returning id into v_id;
  if p_app.stage = 'ready_to_submit' then
    perform private.grant_version_stage_move(p_app, 'client_review', 'A new version replaced the approved one.');
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = p_app.client_id), p_app.client_id, 'grant_version.begin',
    'grant_version', v_id::text, null,
    jsonb_build_object('application_id', p_app.id, 'version_no', v_no, 'source', p_source, 'grant_document_id', p_grant_document_id,
                       'superseded', to_jsonb(v_superseded)) || case when p_export_ref is null then '{}'::jsonb else jsonb_build_object('export_ref', p_export_ref) end,
    (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function private.grant_version_add(public.grant_applications, bigint, text, bigint) from public, anon, authenticated, service_role;

-- As 20261125004000; new (S M-1): GR004 for a platform export from anyone but an owner or admin.
create or replace function public.grant_version_begin(p_application_id bigint, p_grant_document_id bigint, p_source text, p_export_ref bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_e public.grant_exports;
  v_id bigint;
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update; -- one version at a time per application: its number and what it supersedes
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if v_app.stage in ('submitted', 'awarded', 'declined', 'withdrawn') then
    raise exception 'This application was submitted or has ended, so its versions are history.' using errcode = '22023';
  end if;
  if p_source is null or p_source not in ('outside_upload', 'platform_export') or (p_source = 'platform_export') <> (p_export_ref is not null) then
    raise exception 'Say where the file comes from; a platform export needs its export id.' using errcode = '22023';
  end if;
  if p_source = 'platform_export' then
    if not private.is_client_admin(v_app.client_id) then -- S M-1: as grant_version_from_release
      raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
    end if;
    v_e := private.grant_release_export(v_app, p_export_ref);
    if not exists (select 1 from public.grant_documents g
                   where g.workspace_id = v_app.workspace_id and g.id = v_e.grant_document_id and g.vault_document_id = p_grant_document_id) then
      raise exception 'This is not the package released to the client.' using errcode = '22023', hint = 'package';
    end if;
    select x.id into v_id from public.grant_application_versions x where x.workspace_id = v_app.workspace_id and x.export_ref = v_e.id;
    if found then
      return v_id;
    end if;
  elsif exists (select 1 from public.grant_documents g
                where g.workspace_id = v_app.workspace_id and g.vault_document_id = p_grant_document_id and g.kind = 'platform_export') then
    raise exception 'A package made here becomes a version through its release.' using errcode = '22023', hint = 'package';
  end if;
  return private.grant_version_add(v_app, p_grant_document_id, p_source, p_export_ref);
end;
$$;
revoke execute on function public.grant_version_begin(bigint, bigint, text, bigint) from public, anon, service_role;
grant execute on function public.grant_version_begin(bigint, bigint, text, bigint) to authenticated;

-- ---------------------------------------------------------------- the client's decision (S M-2, I4)

-- As 20261125004000; new (S M-2): GR506 for a package made here given as the client's written approval.
create or replace function private.grant_client_approval_release() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.grant_exports e
             join public.grant_proposals p on p.workspace_id = e.workspace_id and p.id = e.proposal_id
             join public.grant_application_versions v on v.workspace_id = new.workspace_id and v.id = new.version_id
             where e.workspace_id = new.workspace_id and p.application_id = v.application_id and e.purpose = 'client_package' and e.consumed_at > v.created_at
               and not exists (select 1 from public.grant_application_versions x where x.workspace_id = e.workspace_id and x.export_ref = e.id)) then
    raise exception 'A newer version replaced this one. Use the newest version.' using errcode = 'GR504';
  end if;
  -- S M-2: a package made here, released or not, is never the client's written approval
  if exists (select 1 from public.grant_documents g
             where g.workspace_id = new.workspace_id and g.vault_document_id = new.evidence_document_id and g.kind = 'platform_export') then
    raise exception 'Attach the client''s written approval of this version: a client package made here does not count.' using errcode = 'GR506';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_client_approval_release() from public, anon, authenticated, service_role;

-- As 20261125000810 (its comment holds); new (I4): a decision dated before a released package's release, not before its registration as a version, is
-- refused (22023, naming the release in the client's zone); both that and an uploaded file's registration are cut to the minute.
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
  v_released_at timestamptz; -- I4: when a platform export was released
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
  -- I4: a released package is in front of the client from its release, whenever its registration as a version came; the form takes whole minutes,
  -- so the moment is cut to its minute
  v_released_at := (select e.consumed_at from public.grant_exports e where e.workspace_id = v_version.workspace_id and e.id = v_version.export_ref);
  if v_decided_at < date_trunc('minute', coalesce(v_released_at, v_version.created_at)) then
    raise exception '%', case when v_released_at is null
        then 'The client decided before this version was registered. Enter the date of their decision on this version.'
        else 'The client decided before this package was released ('
             || to_char(v_released_at at time zone (select c.timezone from public.clients c where c.id = v_version.client_id), 'FMMonth FMDD, YYYY, FMHH12:MI AM')
             || '). Enter the date of their decision on this version.' end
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

-- As 20261124100154 (its comment holds); new (S M-2): 22023 hint package for a client package made here.
create or replace function public.grant_disclosure_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  c_version constant int := 1; -- DISCLOSURE_VERSION (src/lib/grants/discovery/services.ts)
  v_ws public.grant_workspaces;
  v_grant public.grant_opportunities;
  v_agency bigint;
  v_ws_id bigint;
  v_opp bigint;
  v_evidence bigint;
  v_at timestamptz;
  v_name text := btrim(p ->> 'client_person_name');
  v_how text := p ->> 'told_how';
  v_app bigint;
  v_me uuid := (select auth.uid());
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'workspace_id', 'opportunity_id', 'client_person_name', 'told_how', 'told_at', 'evidence_document_id')) then
    raise exception 'The disclosure is recorded with who was told, how and when.' using errcode = '22023';
  end if;
  begin
    v_ws_id := (p ->> 'workspace_id')::bigint;
    v_opp := (p ->> 'opportunity_id')::bigint;
    v_evidence := (p ->> 'evidence_document_id')::bigint;
    v_at := (p ->> 'told_at')::timestamptz;
  exception when data_exception then
    raise exception 'The disclosure is recorded with who was told, how and when.' using errcode = '22023';
  end;

  select w.* into v_ws from public.grant_workspaces w where w.id = v_ws_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if v_ws.status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_ws.client_id);
  -- a public record, or the agency's own (another agency's private grant stays private)
  select o.* into v_grant from public.grant_opportunities o where o.id = v_opp and (o.owner_agency_id is null or o.owner_agency_id = v_agency);
  if not found then
    raise exception 'grant not found' using errcode = '42501';
  end if;
  if not private.grant_may_cover_services(v_grant.id, v_agency) then
    raise exception 'This grant does not pay for what we sell, so no disclosure is needed.' using errcode = '22023';
  end if;
  if coalesce(char_length(v_name), 0) not between 1 and 200 or v_how is null or v_how not in ('in_person', 'phone', 'email', 'signed_document')
     or v_at is null or v_at > now() + interval '5 minutes' then
    raise exception 'The disclosure is recorded with who was told, how and when.' using errcode = '22023';
  end if;
  if v_evidence is not null and not exists (select 1 from public.grant_documents d where d.id = v_evidence and d.workspace_id = v_ws.id) then
    raise exception 'Choose the evidence from this customer''s documents.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_documents d where d.id = v_evidence and d.kind = 'platform_export') then -- S M-2
    raise exception 'A client package made here is not evidence that the client was told.' using errcode = '22023', hint = 'package';
  end if;

  insert into public.grant_service_disclosures (client_id, workspace_id, opportunity_id, owner_agency_id, disclosure_version, client_person_name, told_how,
                                                told_at, recorded_by, evidence_document_id)
  values (v_ws.client_id, v_ws.id, v_grant.id, v_grant.owner_agency_id, c_version, v_name, v_how, v_at, v_me, v_evidence)
  returning id into v_id;
  v_app := (select a.id from public.grant_applications a where a.workspace_id = v_ws.id and a.opportunity_id = v_grant.id);
  perform private.grant_notify(v_ws.client_id,
    array(select u from unnest(private.grant_workspace_audience(v_ws.id) || private.grant_admins(v_ws.client_id)) u where u is distinct from v_me),
    'The client was told that ' || left(btrim(v_grant.title), 150) || ' may pay for our services. A second person must review it before strategy work starts.',
    '/clients/' || v_ws.client_id || '/grants/' || coalesce('applications/' || v_app || '#disclosure', 'customers/' || v_ws.id),
    'grant_disclosure_review:' || v_id);
  perform private.audit(v_agency, v_ws.client_id, 'grant_disclosure.record', 'grant_service_disclosure', v_id::text, null,
    jsonb_build_object('workspace_id', v_ws.id, 'opportunity_id', v_grant.id, 'disclosure_version', c_version, 'told_how', v_how, 'told_at', v_at,
                       'evidence_document_id', v_evidence), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_disclosure_record(jsonb) from public, anon, service_role;
grant execute on function public.grant_disclosure_record(jsonb) to authenticated;

-- ---------------------------------------------------------------- the brief while the application is being written (S I-1, M9)

-- As 20261125004200; new (S I-1): 22023 for a brief submitted already while the application is being written.
create or replace function public.grant_brief_submit(p_brief_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_app public.grant_applications;
  v_me uuid := (select auth.uid());
begin
  select b.* into v_brief from public.grant_strategy_briefs b
  where b.id = p_brief_id and b.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'brief not found' using errcode = '42501';
  end if;
  -- the application, then the brief, as grant_brief_request locks them
  select a.* into v_app from public.grant_applications a where a.id = v_brief.application_id for update;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_brief.status = 'stale' then
    raise exception 'This brief is out of date. Build it again before approving it.' using errcode = 'GR035';
  end if;
  if v_brief.status <> 'ready' then
    raise exception 'Only a ready brief is submitted for approval.' using errcode = '22023';
  end if;
  if v_app.stage <> 'strategy_in_progress' and not private.grant_brief_while_writing(v_app) then
    raise exception 'This application is not in strategy work.' using errcode = '22023';
  end if;
  -- S I-1: while the application is being written no stage moves, so the submission itself is what says it was done
  if v_brief.submitted_at is not null and private.grant_brief_while_writing(v_app) then
    raise exception 'This brief was submitted for approval already.' using errcode = '22023';
  end if;
  perform private.grant_strategy_guard(v_app);

  update public.grant_strategy_briefs b set submitted_by = v_me, submitted_at = now() where b.id = v_brief.id;
  if not private.grant_brief_while_writing(v_app) then -- B6: an application being written stays where it is
    update public.grant_applications a set stage = 'strategy_approval' where a.id = v_app.id;
    insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
    values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, 'strategy_in_progress', 'strategy_approval', 'Strategy brief submitted for approval');
  end if;
  perform private.grant_notify(v_app.client_id, array(select u from unnest(private.grant_admins(v_app.client_id)) u where u is distinct from v_me),
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_app.opportunity_id) || ' waits for approval.',
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id || '/strategy', 'grant_brief_submitted:' || v_brief.id);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_brief.submit',
    'grant_strategy_brief', v_brief.id::text, null, jsonb_build_object('application_id', v_app.id, 'version', v_brief.version), v_me);
end;
$$;
revoke execute on function public.grant_brief_submit(bigint) from public, anon, service_role;
grant execute on function public.grant_brief_submit(bigint) to authenticated;

-- What a brief approved as Proceed leads to, where its application stands (M9: the research is taken at drafting only, grant_writing_input_move). Its
-- own function, so that the approval, which updates the application, names no stage of Phases 4 and 5 (contract C-1). No API role calls it.
create function private.grant_brief_proceed_words(p_app public.grant_applications) returns text
language sql immutable set search_path = ''
as $$
  select case when not private.grant_brief_while_writing(p_app) then 'Proceed. Next: start writing.'
              when p_app.stage = 'internal_review' then 'Proceed. Next: send the writing back to drafting on the Writing page, then take the new research there.'
              else 'Proceed. Next: take the new research on the Writing page.' end;
$$;
revoke execute on function private.grant_brief_proceed_words(public.grant_applications) from public, anon, authenticated, service_role;

-- As 20261125004200; new (M9): the Proceed notice at internal review.
create or replace function public.grant_brief_approve(p_brief_id bigint, p_recommendation text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_app public.grant_applications;
  v_note text := nullif(btrim(p_note), '');
  v_review text;
  v_ranks constant text[] := array['decline', 'investigate', 'proceed'];
  v_me uuid := (select auth.uid());
begin
  select b.* into v_brief from public.grant_strategy_briefs b
  where b.id = p_brief_id and b.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'brief not found' using errcode = '42501';
  end if;
  if not private.is_client_admin(v_brief.client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  select a.* into v_app from public.grant_applications a where a.id = v_brief.application_id for update;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_brief.status <> 'ready' then
    raise exception 'This brief is out of date. Build it again before approving it.' using errcode = 'GR035';
  end if;
  -- B6-a: at strategy approval, or, once submitted, while the application is written on the platform
  if v_app.stage <> 'strategy_approval' and not (private.grant_brief_while_writing(v_app) and v_brief.submitted_at is not null) then
    raise exception 'Submit the brief for approval first.' using errcode = '22023';
  end if;
  if coalesce(p_recommendation, '') not in ('proceed', 'investigate', 'decline') or char_length(v_note) > 1000 then
    raise exception 'Choose proceed, investigate or decline, with a note of at most 1,000 characters.' using errcode = '22023';
  end if;
  if private.grant_banned_words(v_note) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  -- fix round 1 (I-1): a grant certainly closed now is capped at decline (spec §10.3); the stored cap is from when the brief was built
  if p_recommendation <> 'decline' and private.grant_application_closed(v_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;
  if array_position(v_ranks, p_recommendation) > array_position(v_ranks, coalesce(v_brief.recommendation_cap, 'decline'))
     or (p_recommendation = 'proceed'
         and (v_brief.test_data or v_app.eligibility_decision is distinct from 'eligible'
              or not exists (select 1 from public.grant_eligibility_checks k join public.grant_opportunities o on o.id = k.opportunity_id
                             where k.id = v_app.latest_check_id and k.decision = 'eligible' and k.opportunity_hash = o.content_hash))) then
    raise exception 'This brief cannot be approved as Proceed yet. The page lists what is still open.' using errcode = 'GR036';
  end if;

  -- the sign-offs of this build of the brief (spec §13.2 steps 8 and 9)
  v_review := case
    when exists (select 1 from public.grant_step_signoffs s
                 where s.application_id = v_app.id and s.kind = 'professional_reviewed' and s.recorded_at >= v_brief.built_at
                   and s.points_acknowledged @> v_brief.professional_points) then 'recorded'
    when exists (select 1 from public.grant_step_signoffs s
                 where s.application_id = v_app.id and s.kind = 'professional_waived' and s.recorded_at >= v_brief.built_at
                   and s.points_acknowledged @> v_brief.professional_points) then 'waived' end;
  if p_recommendation = 'proceed'
     and ((select count(distinct s.step_key) from public.grant_step_signoffs s
           where s.application_id = v_app.id and s.kind = 'client_confirmed' and s.step_key in ('objectives', 'budget')
             and s.recorded_at >= v_brief.built_at) < 2
          or (jsonb_array_length(v_brief.professional_points) > 0 and v_review is null)) then
    raise exception 'Record who confirmed this, and how, before going on.' using errcode = 'GR040';
  end if;

  update public.grant_strategy_briefs b
  set status = 'approved', recommendation = p_recommendation, recommendation_note = v_note, professional_review = v_review, approved_by = v_me,
      approved_at = now()
  where b.id = v_brief.id;
  update public.grant_strategy_briefs b set status = 'superseded'
  where b.application_id = v_app.id and b.id <> v_brief.id and b.status = 'approved';
  if private.grant_recheck_enqueue(v_app.id, v_app.client_id, 'review_approved') is not null then
    update public.grant_applications a set latest_assessment_id = null where a.id = v_app.id and a.latest_assessment_id is not null;
  end if;
  -- final review I-3: the outcome and the next step, to the submitter and the assigned staff
  perform private.grant_notify(v_app.client_id,
    array(select u from unnest(private.grant_workspace_audience(v_app.workspace_id) || v_brief.submitted_by) u where u is distinct from v_me),
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_app.opportunity_id) || ' was approved: '
      || case p_recommendation when 'proceed' then private.grant_brief_proceed_words(v_app)
                               when 'investigate' then 'Investigate further. Next: check what the brief lists, then build it again.'
                               else 'Decline. Next: withdraw the application.' end,
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id
      || case when p_recommendation = 'decline' then ''
              when p_recommendation = 'proceed' and private.grant_brief_while_writing(v_app) then '/writing' else '/strategy' end,
    'grant_brief_approved:' || v_brief.id);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_brief.approve',
    'grant_strategy_brief', v_brief.id::text, null,
    jsonb_build_object('application_id', v_app.id, 'recommendation', p_recommendation, 'note', v_note, 'professional_review', v_review), v_me);
end;
$$;
revoke execute on function public.grant_brief_approve(bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_brief_approve(bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- which checks wait (I2)

-- The applications among p_application_ids that the caller reaches and whose eligibility check is queued or running: the same two keys GR058 reads
-- (grant_brief_request). Nothing for an application the caller does not reach.
create function public.grant_rechecks_waiting(p_application_ids bigint[]) returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select a.id
  from public.grant_applications a
  where a.id = any (p_application_ids) and a.workspace_id in (select private.grant_workspace_ids())
    and exists (select 1 from public.grant_jobs j
                where j.dedupe_key in ('recheck:application:' || a.id, 'recheck:application:' || a.id || ':next') and j.status in ('queued', 'running'));
$$;
revoke execute on function public.grant_rechecks_waiting(bigint[]) from public, anon, service_role;
grant execute on function public.grant_rechecks_waiting(bigint[]) to authenticated;

-- ---------------------------------------------------------------- a released package that is no version (M7)

-- The newest client package released to the client of an application at client review on the platform track, while no version holds it and no version
-- was registered since: the page's "Use the released package" as the step to do (releasedPackageOf, snapshot.ts). No API role calls it.
create function private.grant_package_waiting(p_application_id bigint) returns table (export_id bigint, released_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select e.id, e.consumed_at
  from public.grant_applications a
  join public.grant_proposals p on p.workspace_id = a.workspace_id and p.application_id = a.id
  join public.grant_exports e on e.workspace_id = p.workspace_id and e.proposal_id = p.id and e.purpose = 'client_package' and e.consumed_at is not null
  where a.id = p_application_id and a.stage = 'client_review' and a.prep_track is distinct from 'outside'
    and not exists (select 1 from public.grant_exports x
                    where x.workspace_id = e.workspace_id and x.proposal_id = e.proposal_id and x.purpose = 'client_package' and x.consumed_at is not null
                      and (x.consumed_at, x.id) > (e.consumed_at, e.id))
    and not exists (select 1 from public.grant_application_versions v
                    where v.workspace_id = a.workspace_id and v.application_id = a.id
                      and (v.export_ref = e.id or (v.status not in ('superseded', 'withdrawn') and v.created_at >= e.consumed_at)));
$$;
revoke execute on function private.grant_package_waiting(bigint) from public, anon, authenticated, service_role;

-- As 20261125002000 (its comment holds); new (M7): package_waiting, once per package, to the client's owners and admins.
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
  package_waiting as (
    -- M7: the client package released a day ago that is no version yet (its registration failed, B4-c)
    select coalesce(sum(private.grant_ops_remind(app.client_id, private.grant_admins(app.client_id),
             app.pre || 'The package released to the client for ' || app.words || ' is not a version yet. Open the application and press Use the released package.',
             app.link || '#ops-versions', 'gops:package_waiting:' || w.export_id)), 0) as n
    from app cross join lateral private.grant_package_waiting(app.id) w
    where w.released_at < p_now - interval '1 day'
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
    'package_waiting', (select n from package_waiting), 'client_approval_waiting', (select n from client_waiting));
$$;
revoke execute on function public.grant_ops_daily(timestamptz) from public, anon, authenticated;
grant execute on function public.grant_ops_daily(timestamptz) to service_role;

-- As 20261125002000 (its comment holds); new (M7): kind package, for owners and admins.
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
    union all
    -- M7: released packages that are no version yet (owners and admins)
    select 'package', a.id, k.name, o.title, a.stage, p.released_at, null, null, null, null, null, null, false, o.data_origin <> 'live'
    from public.grant_applications a
    join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id and w.status = 'active'
    join public.companies k on k.client_id = w.client_id and k.id = w.company_id
    join public.grant_opportunities o on o.id = a.opportunity_id
    cross join lateral private.grant_package_waiting(a.id) p
    where a.client_id = p_client_id and a.workspace_id in (select private.grant_workspace_ids()) and private.is_client_admin(p_client_id)
  ) x
  order by x.overdue desc, x.at nulls last, x.application_id;
$$;
revoke execute on function public.grant_ops_my_work(bigint) from public, anon;
grant execute on function public.grant_ops_my_work(bigint) to authenticated;
