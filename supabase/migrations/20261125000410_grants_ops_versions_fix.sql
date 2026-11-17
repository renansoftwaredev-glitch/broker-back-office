-- Grant platform Phase 5 Task 4 fix round 1 (task-4-review.md M2): a submitted version is history.
--  * public.grant_version_begin refuses (22023) an application from submitted on (submitted, awarded, declined, withdrawn): a new version would
--    supersede the submitted one while the stage stays submitted. Re-created with its full body and grants.
--  * public.grant_version_withdraw refuses (22023) the same stages for the same reason; withdrawing one already withdrawn still changes nothing.
--    Re-created with its full body and grants.
-- The fingerprint retry of review I1 (ruling T4-b) is the server action's (src/lib/actions/grant-versions.ts); no SQL changes for it.

-- Registers a version of the application's final file and returns its id: the next number, in fingerprinting, the stored file's name, and
-- every older version that still counted superseded. An application at ready_to_submit goes back to client_review with an event (spec §5.4).
-- 42501 for an application the caller does not reach (or none); GR014 for an archived workspace; 22023 for an application from submitted on
-- (submitted, awarded, declined, withdrawn: its versions are history, fix round 1 M2), a source outside the list, and a platform export
-- without its export id or an upload with one; 23503 for a document not linked to this workspace (R1); 55000 for a file not stored (still
-- uploading, or disposed of: there is no object to pin, and the older versions would be superseded by one that can never be checked).
-- test_data comes from the grant (C-8). Audited (ids only).
create or replace function public.grant_version_begin(p_application_id bigint, p_grant_document_id bigint, p_source text, p_export_ref text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_ref text := nullif(btrim(p_export_ref), '');
  v_file text;
  v_stored boolean;
  v_no int;
  v_superseded bigint[];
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
  if p_source is null or p_source not in ('outside_upload', 'platform_export') or (p_source = 'platform_export') <> (v_ref is not null) then
    raise exception 'Say where the file comes from; a platform export needs its export id.' using errcode = '22023';
  end if;
  select d.file_name, d.status = 'stored' into v_file, v_stored
  from public.grant_documents g
  join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
  where g.workspace_id = v_app.workspace_id and g.vault_document_id = p_grant_document_id;
  if not found then
    raise exception 'Choose one of this customer''s grant documents.' using errcode = '23503';
  end if;
  if not v_stored then
    raise exception 'This file is not stored. Finish the upload first.' using errcode = '55000';
  end if;

  select coalesce(max(x.version_no), 0) + 1 into v_no from public.grant_application_versions x where x.application_id = v_app.id;
  with s as (
    update public.grant_application_versions x set status = 'superseded'
    where x.application_id = v_app.id and x.status in ('fingerprinting', 'registered', 'internal_approved')
    returning x.id
  )
  select coalesce(array_agg(s.id order by s.id), '{}') into v_superseded from s;
  insert into public.grant_application_versions (client_id, workspace_id, application_id, version_no, source, export_ref, grant_document_id,
                                                 file_name, test_data, created_by)
  select v_app.client_id, v_app.workspace_id, v_app.id, v_no, p_source, v_ref, p_grant_document_id, v_file, o.data_origin <> 'live',
         (select auth.uid())
  from public.grant_opportunities o where o.id = v_app.opportunity_id
  returning id into v_id;
  if v_app.stage = 'ready_to_submit' then
    perform private.grant_version_stage_move(v_app, 'client_review', 'A new version replaced the approved one.');
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_version.begin',
    'grant_version', v_id::text, null,
    jsonb_build_object('application_id', v_app.id, 'version_no', v_no, 'source', p_source, 'grant_document_id', p_grant_document_id,
                       'superseded', to_jsonb(v_superseded)),
    (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.grant_version_begin(bigint, bigint, text, text) from public, anon;
grant execute on function public.grant_version_begin(bigint, bigint, text, text) to authenticated;

-- Withdraws the version, with the reason (10 to 1,000 characters). The same withdrawal again changes nothing. An application at
-- ready_to_submit goes back to client_review with an event: the version the client approved is gone. 42501, GR014 as
-- private.grant_version_for_write; 22023 for a reason outside the length and for an application from submitted on (its versions are history,
-- fix round 1 M2); GR504 for a superseded version; CR020 for a sensitive number. Audited.
create or replace function public.grant_version_withdraw(p_version_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_version public.grant_application_versions := private.grant_version_for_write(p_version_id);
  v_app public.grant_applications;
  v_note text := btrim(p_note);
begin
  if coalesce(char_length(v_note), 0) not between 10 and 1000 then
    raise exception 'Say in 10 to 1,000 characters why this version is withdrawn.' using errcode = '22023';
  end if;
  if v_version.status = 'withdrawn' then
    return;
  elsif v_version.status = 'superseded' then
    raise exception 'A newer version replaced this one. Use the newest version.' using errcode = 'GR504';
  end if;
  select a.* into v_app from public.grant_applications a where a.id = v_version.application_id;
  if v_app.stage in ('submitted', 'awarded', 'declined', 'withdrawn') then
    raise exception 'This application was submitted or has ended, so its versions are history.' using errcode = '22023';
  end if;

  update public.grant_application_versions x
  set status = 'withdrawn', withdrawn_by = (select auth.uid()), withdrawn_at = now(), withdrawn_note = v_note
  where x.id = v_version.id;
  if v_app.stage = 'ready_to_submit' then
    perform private.grant_version_stage_move(v_app, 'client_review', 'The approved version was withdrawn.');
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_version.withdraw',
    'grant_version', v_version.id::text, jsonb_build_object('status', v_version.status), jsonb_build_object('status', 'withdrawn'),
    (select auth.uid()));
end;
$$;
revoke execute on function public.grant_version_withdraw(bigint, text) from public, anon;
grant execute on function public.grant_version_withdraw(bigint, text) to authenticated;
