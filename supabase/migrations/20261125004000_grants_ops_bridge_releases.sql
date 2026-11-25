-- Phase 5 bridge B4 (docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md): the client package Phase 4's "Release to the client"
-- stores becomes the version the client approves. Contract C-2 1.2.
--  * grant_application_versions.export_ref is the export's id (bigint) with a foreign key inside the workspace, one version per export (B4-d). No
--    live row holds one yet; a value that is not an id stops this migration.
--  * private.grant_release_export: the package an application's version may come from: its own proposal's client package, stored and released
--    (consumed), the newest released one, while the application is at client review on the platform track (B4-a).
--  * private.grant_version_add: the writing half of grant_version_begin (from 20261125000410), shared with the release.
--  * public.grant_version_begin (from 20261125000410; export_ref bigint): a platform export is taken only as that package with its own stored file,
--    and a package made here is never registered as an upload; the rest as it was.
--  * public.grant_version_from_release (owners and admins): registers the released package as the newest version. Asked for again, the same version.
--  * public.grant_version_fingerprint_set (from 20261125001510): no "waiting for your approval" notice for a released package, which the release
--    itself approves inside the agency (B4-b).
--  * trigger grant_client_approvals_release: the client's approval of a version registered before the newest release is refused (GR504) until that
--    release's package is a version: between the two, the file in front of the client is not the one released last.
-- Every function here checks reach itself and keeps its revokes; grant_version_internal_approve (owners and admins) is unchanged.

-- ---------------------------------------------------------------- export_ref (B4-d)

do $$ begin
  if exists (select 1 from public.grant_application_versions v where v.export_ref !~ '^[1-9][0-9]{0,17}$') then
    raise exception 'grant_application_versions.export_ref holds a value that is not an export''s id. Resolve those rows, then run this migration again.';
  end if;
end $$;
alter table public.grant_application_versions drop constraint grant_application_versions_export_ref_check;
alter table public.grant_application_versions alter column export_ref type bigint using export_ref::bigint;
alter table public.grant_application_versions add constraint grant_application_versions_workspace_id_export_ref_fkey
  foreign key (workspace_id, export_ref) references public.grant_exports (workspace_id, id); -- no action: a registered package is kept
create unique index grant_application_versions_export_idx on public.grant_application_versions (workspace_id, export_ref); -- one version per package
comment on column public.grant_application_versions.export_ref is 'A platform export''s grant_exports.id (the released client package); null for an upload.';

-- ---------------------------------------------------------------- which package (no API role calls it)

-- The released client package p_export_id of the application (locked by the caller), or 22023: the application is at client review on the platform
-- track; the export is a client package of its own proposal, stored and released (consumed), and no later release consumed another.
create function private.grant_release_export(p_app public.grant_applications, p_export_id bigint) returns public.grant_exports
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
  return v_e;
end;
$$;

-- Registers a version of the application (locked by the caller, which checked reach, role, stage and source) and returns its id: the writing half of
-- grant_version_begin, as 20261125000410 wrote it, its words there hold (23503, 55000, what it supersedes, ready to submit back to client review,
-- test data from the grant). The audit row names a platform export's id.
create function private.grant_version_add(p_app public.grant_applications, p_grant_document_id bigint, p_source text, p_export_ref bigint) returns bigint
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
revoke execute on function private.grant_release_export(public.grant_applications, bigint),
  private.grant_version_add(public.grant_applications, bigint, text, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the writers

-- As 20261125000410 (its comment's words hold), and (B4-a, B4-d): the export's id is a bigint; a platform export is taken only as the application's
-- released package (private.grant_release_export: 22023) with that package's own stored file (22023), and asked for again gives its version; a
-- package made here is never registered as an upload (22023 hint package).
drop function public.grant_version_begin(bigint, bigint, text, text);
create function public.grant_version_begin(p_application_id bigint, p_grant_document_id bigint, p_source text, p_export_ref bigint) returns bigint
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

-- B4-a: registers the released client package as the application's newest version and returns its id; asked for again, the same id, wherever the
-- application is by then. Owners and admins. 42501 for an application the caller does not reach (or none); GR004 for staff; GR014 archived; 22023
-- for any package but the one released last, and off client review or on the outside track (private.grant_release_export). The stored file is
-- then fingerprinted by the server and the version approved inside the agency by the same person (grant_version_internal_approve).
create function public.grant_version_from_release(p_application_id bigint, p_export_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_e public.grant_exports;
  v_id bigint;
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
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  select x.id into v_id from public.grant_application_versions x where x.application_id = v_app.id and x.export_ref = p_export_id;
  if found then
    return v_id;
  end if;
  v_e := private.grant_release_export(v_app, p_export_id);
  return private.grant_version_add(v_app, (select g.vault_document_id from public.grant_documents g
                                           where g.workspace_id = v_app.workspace_id and g.id = v_e.grant_document_id), 'platform_export', v_e.id);
end;
$$;
revoke execute on function public.grant_version_from_release(bigint, bigint) from public, anon, service_role;
grant execute on function public.grant_version_from_release(bigint, bigint) to authenticated;

-- As 20261125001510 (its comment holds); new (B4-b): a released package's registration tells no one it waits for approval, since the release approves it.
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
  if v_version.source <> 'platform_export' then -- B4-b: the release approves its own package (grant_version_internal_approve tells the lead)
    perform private.grant_notify(v_version.client_id, private.grant_admins(v_version.client_id),
      case when v_version.test_data then 'Test data: ' else '' end
        || 'Version ' || v_version.version_no || ' of ' || private.grant_ops_application_words(v_version.application_id)
        || ' is waiting for your approval.',
      '/clients/' || v_version.client_id || '/grants/applications/' || v_version.application_id, 'gops:version_ready:' || v_version.id);
  end if;
end;
$$;
revoke execute on function public.grant_version_fingerprint_set(bigint, text, int) from public, anon, authenticated;
grant execute on function public.grant_version_fingerprint_set(bigint, text, int) to service_role;

-- ---------------------------------------------------------------- a release after the version

-- The client's approval of a version registered before the newest release of its application, while that release's package is no version yet
-- (its registration failed, B4-c): GR504. A note of the changes asked for is not an approval. The approvals' writer checks everything else.
create function private.grant_client_approval_release() returns trigger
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
  return new;
end;
$$;
revoke execute on function private.grant_client_approval_release() from public, anon, authenticated, service_role;
create trigger grant_client_approvals_release before insert on public.grant_client_approvals
  for each row when (new.decision = 'approved') execute function private.grant_client_approval_release();
