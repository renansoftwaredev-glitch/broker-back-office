-- Grant platform Phase 5 Task 4 (spec §5.4, §5.9, §9.6, §9.7, D5-6; contract C-2; rulings PF-2, T1-a, T2-b, T3-b): numbered versions of an
-- application, each pinned to one stored vault file, and the agency's own approval of a version.
--  * grant_application_versions: the version's number, where the file comes from (an outside upload, or Phase 4's export with its id), the
--    workspace's document it is (R1), the SHA-256 of the stored (sealed) object and its size, the status, the internal approval and the
--    withdrawal. A stored vault object is never overwritten (D5-6: no storage policy, a fresh <client>/<uuid> path per upload, signed upload
--    URLs without upsert), so its hash pins the exact file.
--  * grant_version_begin (assigned staff, owners, admins): a version in fingerprinting; it supersedes every older one, and an application at
--    ready_to_submit goes back to client_review with an event. grant_version_fingerprint_set (service role only): fingerprinting ->
--    registered, and the owners and admins are told it waits for them. The server action hashes the object and discards it (no plaintext is
--    read, so no vault access reason is added).
--  * grant_version_internal_approve (owners and admins): needs registered (GR503 while it is hashed, GR504 once superseded), a complete
--    checklist or a note (GR516), and refuses while the latest eligibility decision is INELIGIBLE (GR513). On the outside track at drafting it
--    moves the application to client_review with an event (ruling PF-2). The lead is told.
--  * grant_version_withdraw (assigned staff, owners, admins): with the reason; an application at ready_to_submit goes back to client_review.
--  * private.grant_version_current: the newest version not superseded or withdrawn.
-- Additive only (C-6): one table and its functions; grant_applications and grant_application_events are written as Phases 1-2 write them.

-- ---------------------------------------------------------------- the table

create table public.grant_application_versions (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  version_no int not null check (version_no >= 1),
  source text not null check (source in ('outside_upload', 'platform_export')),
  export_ref text check (char_length(export_ref) between 1 and 200), -- Phase 4's export id; a foreign key in the bridge (C-5)
  grant_document_id bigint not null,
  fingerprint text check (fingerprint ~ '^[0-9a-f]{64}$'), -- SHA-256 hex of the stored object; null while it is computed
  byte_size int check (byte_size > 0), -- the stored object's size
  file_name text not null check (char_length(file_name) between 1 and 200), -- the vault's name for the file (class and number)
  status text not null default 'fingerprinting'
    check (status in ('fingerprinting', 'registered', 'internal_approved', 'superseded', 'withdrawn')),
  internal_approved_by uuid, -- no foreign key: the record outlives the account
  internal_approved_at timestamptz,
  internal_note text check (char_length(btrim(internal_note)) between 10 and 1000),
  withdrawn_by uuid, -- no foreign key, as above
  withdrawn_at timestamptz,
  withdrawn_note text check (char_length(btrim(withdrawn_note)) between 10 and 1000),
  test_data boolean not null,
  created_by uuid, -- no foreign key, as above
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_application_versions_application_version_no_key unique (application_id, version_no),
  constraint grant_application_versions_workspace_id_id_key unique (workspace_id, id),
  constraint grant_application_versions_export_ref_source_check check ((source = 'platform_export') = (export_ref is not null)),
  -- the hash and its size come together; registered and approved versions have them, a version being hashed has none
  constraint grant_application_versions_fingerprint_status_check check ((fingerprint is null) = (byte_size is null)
    and (status not in ('registered', 'internal_approved') or fingerprint is not null) and (status <> 'fingerprinting' or fingerprint is null)),
  constraint grant_application_versions_internal_check check ((internal_approved_by is null) = (internal_approved_at is null)
    and (status <> 'internal_approved' or internal_approved_at is not null)),
  constraint grant_application_versions_withdrawn_check check ((status = 'withdrawn') = (withdrawn_at is not null)
    and (withdrawn_at is null) = (withdrawn_note is null)),
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- R1: only this workspace's documents. No action on delete: a version keeps its file (the vault's sweeps keep a row something points at).
  foreign key (workspace_id, grant_document_id) references public.grant_documents (workspace_id, vault_document_id)
);
create index grant_application_versions_application_idx on public.grant_application_versions (workspace_id, application_id);
create index grant_application_versions_client_workspace_idx on public.grant_application_versions (client_id, workspace_id);
create index grant_application_versions_document_idx on public.grant_application_versions (workspace_id, grant_document_id);

create trigger set_updated_at before update on public.grant_application_versions
  for each row execute function private.set_updated_at();
create trigger reject_sensitive_internal_note before insert or update of internal_note on public.grant_application_versions
  for each row execute function private.grant_reject_sensitive('internal_note');
create trigger reject_sensitive_withdrawn_note before insert or update of withdrawn_note on public.grant_application_versions
  for each row execute function private.grant_reject_sensitive('withdrawn_note');

alter table public.grant_application_versions enable row level security;
revoke all on public.grant_application_versions from public, anon, authenticated, service_role;
grant select on public.grant_application_versions to authenticated, service_role; -- the service role: the daily reminders (Task 5)
create policy grant_application_versions_select on public.grant_application_versions for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- helpers (no API role calls them)

-- The current version of an application: the newest one not superseded or withdrawn, or null.
create function private.grant_version_current(p_application_id bigint) returns bigint
language sql stable security definer set search_path = ''
as $$
  select v.id from public.grant_application_versions v
  where v.application_id = p_application_id and v.status not in ('superseded', 'withdrawn')
  order by v.version_no desc
  limit 1;
$$;

-- The version for a writer, locked after its application (the order grant_version_begin locks in): 42501 for one the caller does not reach
-- (or none), GR014 on an archived workspace.
create function private.grant_version_for_write(p_version_id bigint) returns public.grant_application_versions
language plpgsql security definer set search_path = ''
as $$
declare
  v_version public.grant_application_versions;
begin
  perform 1 from public.grant_applications a
  where a.id = (select x.application_id from public.grant_application_versions x where x.id = p_version_id)
    and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  select x.* into v_version from public.grant_application_versions x
  where x.id = p_version_id and x.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'version not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_version.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  return v_version;
end;
$$;

-- Moves the application's stage with its event, the caller as the actor.
create function private.grant_version_stage_move(p_app public.grant_applications, p_to text, p_note text) returns void
language sql security definer set search_path = ''
as $$
  update public.grant_applications a set stage = p_to where a.id = p_app.id;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (p_app.client_id, p_app.workspace_id, p_app.id, (select auth.uid()), p_app.stage, p_to, p_note);
$$;

-- "the <company> application for <grant title>", as the lead's notices say it.
create function private.grant_ops_application_words(p_application_id bigint) returns text
language sql stable security definer set search_path = ''
as $$
  select 'the ' || left(k.name, 80) || ' application for ' || left(o.title, 150)
  from public.grant_applications a
  join public.grant_workspaces w on w.id = a.workspace_id
  join public.companies k on k.client_id = w.client_id and k.id = w.company_id
  join public.grant_opportunities o on o.id = a.opportunity_id
  where a.id = p_application_id;
$$;

revoke execute on function private.grant_version_current(bigint), private.grant_version_for_write(bigint),
  private.grant_version_stage_move(public.grant_applications, text, text), private.grant_ops_application_words(bigint)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the writers (spec §5.9)

-- Registers a version of the application's final file and returns its id: the next number, in fingerprinting, the stored file's name, and
-- every older version that still counted superseded. An application at ready_to_submit goes back to client_review with an event (spec §5.4).
-- 42501 for an application the caller does not reach (or none); GR014 for an archived workspace; 22023 for an application that ended (awarded,
-- declined, withdrawn), a source outside the list, and a platform export without its export id or an upload with one; 23503 for a document
-- not linked to this workspace (R1); 55000 for a file not stored (still uploading, or disposed of: there is no object to pin, and the older
-- versions would be superseded by one that can never be checked). test_data comes from the grant (C-8). Audited (ids only).
create function public.grant_version_begin(p_application_id bigint, p_grant_document_id bigint, p_source text, p_export_ref text) returns bigint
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
  if v_app.stage in ('awarded', 'declined', 'withdrawn') then
    raise exception 'This application has ended.' using errcode = '22023';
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

-- Records the stored object's SHA-256 (lowercase hex) and size, and tells the owners and admins the version waits for their approval
-- (spec §9.6). Service role only: the server action downloads the object, hashes it and discards it. Only a version in fingerprinting takes
-- it; one superseded or withdrawn while it was hashed (or none) is left as it is. 22023 for a value that is not a SHA-256 hex or a size under
-- 1 byte. Audited (the server, no actor).
create function public.grant_version_fingerprint_set(p_version_id bigint, p_fingerprint text, p_byte_size int) returns void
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
    'Version ' || v_version.version_no || ' of ' || private.grant_ops_application_words(v_version.application_id)
      || ' is waiting for your approval.',
    '/clients/' || v_version.client_id || '/grants/applications/' || v_version.application_id, 'gops:version_ready:' || v_version.id);
end;
$$;
revoke execute on function public.grant_version_fingerprint_set(bigint, text, int) from public, anon, authenticated;
grant execute on function public.grant_version_fingerprint_set(bigint, text, int) to service_role;

-- Approves the version inside the agency (spec §5.9, §9.7). Owners and admins only (GR004). The same approval again changes nothing. The
-- checklist is complete when every required item is accepted or waived (private.grant_package_item_status with the funder's deadline date of
-- private.grant_ops_deadline and today in its zone, America/New_York when none: rulings T2-b, T3-b); otherwise the note says why it can go
-- ahead (GR516). On the outside track at drafting the application moves to client_review with an event (ruling PF-2). The lead is told when
-- they still work on this customer's grants (ruling T1-a) and did not approve it themselves. 42501, GR014 as private.grant_version_for_write;
-- GR503 while the file is being checked; GR504 for a superseded version; 22023 for a withdrawn one or a note outside 10 to 1,000 characters;
-- GR513 while the latest eligibility decision is INELIGIBLE; CR020 for a sensitive number in the note. Audited.
create function public.grant_version_internal_approve(p_version_id bigint, p_note text) returns void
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
      'Version ' || v_version.version_no || ' of ' || private.grant_ops_application_words(v_app.id)
        || ' is approved inside the agency. Get the client''s written approval next.',
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'gops:version_approved:' || v_version.id);
  end if;
end;
$$;
revoke execute on function public.grant_version_internal_approve(bigint, text) from public, anon;
grant execute on function public.grant_version_internal_approve(bigint, text) to authenticated;

-- Withdraws the version, with the reason (10 to 1,000 characters). The same withdrawal again changes nothing. An application at
-- ready_to_submit goes back to client_review with an event: the version the client approved is gone. 42501, GR014 as
-- private.grant_version_for_write; 22023 for a reason outside the length; GR504 for a superseded version; CR020 for a sensitive number.
-- Audited.
create function public.grant_version_withdraw(p_version_id bigint, p_note text) returns void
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

  update public.grant_application_versions x
  set status = 'withdrawn', withdrawn_by = (select auth.uid()), withdrawn_at = now(), withdrawn_note = v_note
  where x.id = v_version.id;
  select a.* into v_app from public.grant_applications a where a.id = v_version.application_id;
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
