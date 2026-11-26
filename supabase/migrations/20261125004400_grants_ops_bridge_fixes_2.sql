-- Phase 5 bridge B4, fix round 2 (task-b456-fix-2-brief.md; review-fix1-security.md and review-fix1-spec.md). Each function below is re-created whole
-- from its newest body (named), with its grants; only the lines its comment names change.
--  * M-d (security m4): private.grant_package_name (from 20261125004300) writes the letters NFKD does not take apart as asciiName does, and
--    private.grant_version_add (from 20261125004300) names a released package by its customer and its grant.
--  * M-f (security m2): private.grant_release_export (from 20261125004000): a release a newer version came after is no version any more (22023 hint
--    package), as private.grant_package_waiting reads it.
--  * M-b, M-c (security m1, m3): public.grant_client_approval_record (from 20261125004300): a package made here is the evidence of no decision (GR506),
--    and a platform export's audit row names the hash of the file the client holds beside the sealed file's fingerprint.

-- ---------------------------------------------------------------- the package's name (M-d)

-- The name of a released package's version: p_title (grant_version_add gives the customer's name and the grant's title) as asciiName
-- (src/lib/grants/writer/export/package.ts) writes a title: letters without their accents (the combining marks of the Unicode blocks of diacritics; asciiName
-- drops any mark, so a rarer one after a letter is a hyphen here), the letters NFKD does not take apart as its LETTERS, anything else a hyphen, at most 80;
-- then what it is and its number. Letters, digits, hyphens and ".zip" only, so it is safe as a download's name. No API role calls it.
create or replace function private.grant_package_name(p_title text, p_version_no int) returns text
language sql immutable set search_path = ''
as $$
  select coalesce(nullif(btrim(left(btrim(regexp_replace(
           translate(replace(replace(replace(replace(replace(replace(replace(
             regexp_replace(normalize(coalesce(p_title, ''), nfkd), E'[̀-ͯ᪰-᫿᷀-᷿⃐-⃿︠-︯]', '', 'g'),
             'ß', 'ss'), 'æ', 'ae'), 'Æ', 'AE'), 'œ', 'oe'), 'Œ', 'OE'), 'þ', 'th'), 'Þ', 'TH'), 'øØłŁđĐðÐı', 'oOlLdDdDi'),
           '[^A-Za-z0-9]+', '-', 'g'), '-'), 80), '-'), ''), 'application')
         || '-client-package-v' || p_version_no || '.zip';
$$;
revoke execute on function private.grant_package_name(text, int) from public, anon, authenticated, service_role;

-- As 20261125004300; new (M-d): the name holds the customer's name before the grant's title.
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
  if p_source = 'platform_export' then -- S M-4: the name the client gets it under, which says what it is and which version; M-d: and whose
    v_file := (select private.grant_package_name(concat_ws(' ', k.name, o.title), v_no)
               from public.grant_opportunities o, public.grant_workspaces w join public.companies k on k.client_id = w.client_id and k.id = w.company_id
               where o.id = p_app.opportunity_id and w.id = p_app.workspace_id);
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

-- ---------------------------------------------------------------- which package (M-f)

-- As 20261125004000 (its comment holds); new (M-f): 22023 hint package while a version other than its own, neither superseded nor withdrawn, was
-- registered at or after the release (private.grant_package_waiting's rule): a file uploaded by hand since is the newest, and the release stays unused.
create or replace function private.grant_release_export(p_app public.grant_applications, p_export_id bigint) returns public.grant_exports
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_e public.grant_exports;
begin
  if p_app.stage <> 'client_review' or p_app.prep_track is not distinct from 'outside' then
    raise exception 'A released package is used while the application is at client review, written on the platform.' using errcode = '22023', hint = 'stage';
  end if;
  select e.* into v_e
  from public.grant_exports e join public.grant_proposals p on p.workspace_id = e.workspace_id and p.id = e.proposal_id
  where e.id = p_export_id and e.workspace_id = p_app.workspace_id and p.application_id = p_app.id and e.purpose = 'client_package'
    and e.consumed_at is not null and e.grant_document_id is not null
    and not exists (select 1 from public.grant_exports x
                    where x.workspace_id = e.workspace_id and x.proposal_id = e.proposal_id and x.purpose = 'client_package' and x.consumed_at is not null
                      and (x.consumed_at, x.id) > (e.consumed_at, e.id));
  if not found then
    raise exception 'This is not the package released to the client.' using errcode = '22023', hint = 'package';
  end if;
  if exists (select 1 from public.grant_application_versions v -- M-f
             where v.workspace_id = p_app.workspace_id and v.application_id = p_app.id and v.export_ref is distinct from v_e.id
               and v.status not in ('superseded', 'withdrawn') and v.created_at >= v_e.consumed_at) then
    raise exception 'A file uploaded after this package was released is the newest version. To use the released package instead, withdraw that version first.'
      using errcode = '22023', hint = 'package';
  end if;
  return v_e;
end;
$$;
revoke execute on function private.grant_release_export(public.grant_applications, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the client's decision (M-b, M-c)

-- As 20261125004300 (its comment holds); new (M-b): GR506 for a package made here as the evidence of any decision; (M-c) a platform export's audit row
-- carries grant_exports.content_hash, the hash of the file the client holds, beside fingerprint_approved, the sealed stored file's (contract C-2).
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
  v_hash text; -- M-c: the hash of the file the client holds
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
  select e.consumed_at, e.content_hash into v_released_at, v_hash from public.grant_exports e where e.workspace_id = v_version.workspace_id and e.id = v_version.export_ref;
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
       or exists (select 1 from public.grant_documents g -- M-b: a package made here, for every decision (approved ones: GR506 in the trigger too)
                  where g.workspace_id = v_app.workspace_id and g.vault_document_id = v_evidence and g.kind = 'platform_export')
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
         then jsonb_build_object('signing_request_id', v_request, 'signed_document_id', v_req.signed_document_id) else '{}'::jsonb end
    || case when v_version.export_ref is not null -- M-c: the sealed stored file's fingerprint, and the hash of the file the client holds
         then jsonb_build_object('fingerprint_approved', v_version.fingerprint, 'content_hash', v_hash) else '{}'::jsonb end,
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
