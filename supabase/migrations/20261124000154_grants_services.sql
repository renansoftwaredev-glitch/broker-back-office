-- Grant intelligence Phase 3 Task 47 (spec §4.7, §12.6, §13.3; task-47-brief.md, task-47-carries.md): grants that may cover our services, the
-- client disclosure and the stage guard.
--  * private.grant_may_cover_services: a program may cover the services the agency sells when its eligible_expense_types overlaps the agency's
--    grant_settings.service_expense_types (Task 43a). Computed, never stored. Its TypeScript twin is mayCoverServices
--    (src/lib/grants/discovery/services.ts).
--  * grant_service_disclosures: that the client was told this grant may pay for our services (DISCLOSURE_TEXT, version DISCLOSURE_VERSION), by
--    whom, how and when, and a second person's review of it. evidence_document_id is a grant_documents id of the same workspace
--    (grant_documents (workspace_id, id), Task 39's key), never a vault id. One row per customer, grant and version.
--  * Members (audited, ruling P7): grant_disclosure_record (any member who reaches the workspace: its staff, the agency's owners and admins, as
--    grant_signoff_add and grant_consent_record) and grant_disclosure_review (the same; GR038 when the reviewer recorded it, unless the agency
--    has one member only, who then says how they checked it in a note the row keeps).
--  * private.grant_strategy_guard (from 20261124000126) gains GR037 (the grant may cover our services and no disclosure of the current
--    version is recorded) and GR038 (recorded, not reviewed). It is the one place these checks live (Task 42a, Gate 3C I-3): the move into
--    strategy_in_progress (grant_application_stage_move), grant_brief_submit and grant_brief_request (both of its paths) already call it, so
--    none of the three is re-created here.

-- ---------------------------------------------------------------- may it cover our services (spec §12.6)

-- True when p_opportunity_id's program pays for an expense type p_agency_id sells (an empty list on either side is none). No API role calls it.
create function private.grant_may_cover_services(p_opportunity_id bigint, p_agency_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.grant_program_details d join public.grant_settings s on s.agency_id = p_agency_id
                 where d.opportunity_id = p_opportunity_id and d.eligible_expense_types && s.service_expense_types);
$$;
revoke execute on function private.grant_may_cover_services(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the disclosures (spec §4.7)

create table public.grant_service_disclosures (
  id bigint generated always as identity primary key,
  client_id bigint not null, -- the workspace's, set by grant_disclosure_record
  workspace_id bigint not null,
  opportunity_id bigint not null references public.grant_opportunities (id) on delete cascade,
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- the grant's (copied by the writer); null: a public record
  disclosure_version int not null check (disclosure_version >= 1), -- DISCLOSURE_VERSION (services.ts) when recorded
  client_person_name text not null check (char_length(btrim(client_person_name)) between 1 and 200),
  told_how text not null check (told_how in ('in_person', 'phone', 'email', 'signed_document')),
  told_at timestamptz not null,
  recorded_by uuid, -- no foreign key: the record outlives the account
  second_reviewer uuid, -- no foreign key, as above
  second_reviewed_at timestamptz,
  review_note text check (char_length(btrim(review_note)) between 10 and 1000),
  evidence_document_id bigint, -- optional: a document of the same workspace, never a vault id
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_service_disclosures_version_key unique (workspace_id, opportunity_id, disclosure_version),
  check ((second_reviewer is null) = (second_reviewed_at is null)),
  -- spec §12.6 [A] (§22 Q9): the recorder reviews their own record only in an agency of one member, and then says how in a note
  constraint grant_service_disclosures_self_review_check check (second_reviewer is null or second_reviewer is distinct from recorded_by
                                                              or review_note is not null),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, evidence_document_id) references public.grant_documents (workspace_id, id) on delete set null (evidence_document_id)
);
create index grant_service_disclosures_client_workspace_idx on public.grant_service_disclosures (client_id, workspace_id);
create index grant_service_disclosures_opportunity_idx on public.grant_service_disclosures (opportunity_id);
create index grant_service_disclosures_owner_agency_idx on public.grant_service_disclosures (owner_agency_id);
create index grant_service_disclosures_evidence_idx on public.grant_service_disclosures (workspace_id, evidence_document_id);
create trigger set_updated_at before update on public.grant_service_disclosures for each row execute function private.set_updated_at();
create trigger reject_sensitive_client_person_name before insert or update of client_person_name on public.grant_service_disclosures
  for each row execute function private.grant_reject_sensitive('client_person_name');
create trigger reject_sensitive_review_note before insert or update of review_note on public.grant_service_disclosures
  for each row execute function private.grant_reject_sensitive('review_note');

alter table public.grant_service_disclosures enable row level security;
revoke all on public.grant_service_disclosures from public, anon, authenticated, service_role;
grant select on public.grant_service_disclosures to authenticated, service_role;
-- the workspace's readers, and only while the grant is one they read (private grants stay private)
create policy grant_service_disclosures_select on public.grant_service_disclosures for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids()))
         and exists (select 1 from public.grant_opportunities o where o.id = opportunity_id));
-- No write policy: grant_disclosure_record and grant_disclosure_review (security definer) write.

-- ---------------------------------------------------------------- the writers

-- Records that the client was told this grant may pay for our services (spec §12.6), in the current version's words (DISCLOSURE_VERSION 1,
-- services.ts). p: workspace_id, opportunity_id, client_person_name (who was told), told_how (in_person, phone, email, signed_document),
-- told_at (an instant, not in the future), evidence_document_id (optional: a document of the same workspace). Any member who reaches the
-- workspace (its staff, the agency's owners and admins). 42501 for a workspace the caller does not reach or a grant they do not read; GR014
-- for an archived workspace; 22023 for another shape, a grant that may not cover our services, or evidence from elsewhere; 23505 when this
-- version is recorded already; CR020 for an ID or card number. The workspace's other staff and the client's owners and admins are told a
-- second person must review it. Audited. Returns its id.
create function public.grant_disclosure_record(p jsonb) returns bigint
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

-- A second person's review of a recorded disclosure, before the grant is discussed with the client (spec §12.6): the same callers as
-- grant_disclosure_record. GR038 when the reviewer is the person who recorded it, unless the agency has one member only (counted as the house
-- counts members: its agency_members rows); that member then says how they checked it in p_note, which the row keeps. p_note: optional
-- otherwise, 10 to 1,000 characters when given. 42501 for one the caller does not reach; GR014 for an archived workspace; 22023 for one
-- reviewed already or a note of another length; GR044 for a promise or odds in the note; CR020 for an ID or card number. The person who
-- recorded it is told. Audited.
create function public.grant_disclosure_review(p_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.grant_service_disclosures;
  v_status text;
  v_agency bigint;
  v_note text := nullif(btrim(p_note), '');
  v_app bigint;
  v_me uuid := (select auth.uid());
begin
  select d.* into v_row from public.grant_service_disclosures d
  where d.id = p_id and d.workspace_id in (select private.grant_workspace_ids())
    and exists (select 1 from public.grant_opportunities o
                where o.id = d.opportunity_id and (o.owner_agency_id is null
                                                   or o.owner_agency_id = (select c.agency_id from public.clients c where c.id = d.client_id)))
  for update;
  if not found then
    raise exception 'disclosure not found' using errcode = '42501';
  end if;
  select w.status into v_status from public.grant_workspaces w where w.id = v_row.workspace_id;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if v_row.second_reviewed_at is not null then
    raise exception 'This disclosure was reviewed already.' using errcode = '22023';
  end if;
  if char_length(v_note) not between 10 and 1000 then
    raise exception 'A note on the review says how it was checked, in 10 to 1,000 characters.' using errcode = '22023';
  end if;
  if private.grant_banned_words(v_note) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_row.client_id);
  if v_row.recorded_by is not distinct from v_me then
    if (select count(*) from public.agency_members m where m.agency_id = v_agency) > 1 then
      raise exception 'A second person must review this before it goes to the client.' using errcode = 'GR038';
    end if;
    if v_note is null then
      raise exception 'You are the agency''s only member: say in a note how you checked it.' using errcode = '22023';
    end if;
  end if;

  update public.grant_service_disclosures d set second_reviewer = v_me, second_reviewed_at = now(), review_note = v_note where d.id = v_row.id;
  v_app := (select a.id from public.grant_applications a where a.workspace_id = v_row.workspace_id and a.opportunity_id = v_row.opportunity_id);
  perform private.grant_notify(v_row.client_id, array(select u from unnest(array[v_row.recorded_by]) u where u is distinct from v_me),
    'The disclosure for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_row.opportunity_id)
      || ' was reviewed. Strategy work can start.',
    '/clients/' || v_row.client_id || '/grants/' || coalesce('applications/' || v_app, 'customers/' || v_row.workspace_id),
    'grant_disclosure_reviewed:' || v_row.id);
  perform private.audit(v_agency, v_row.client_id, 'grant_disclosure.review', 'grant_service_disclosure', v_row.id::text,
    jsonb_build_object('second_reviewer', null), jsonb_build_object('second_reviewer', v_me, 'self_review', v_row.recorded_by is not distinct from v_me,
                                                                    'note', v_note is not null), v_me);
end;
$$;
revoke execute on function public.grant_disclosure_review(bigint, text) from public, anon, service_role;
grant execute on function public.grant_disclosure_review(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the one guard (Task 42a, Gate 3C I-3)

-- As 20261124000126; new (Task 47, spec §12.6, §13.3): after 22023, GR034 and GR006, a grant that may cover the services the application's
-- agency sells needs the client's disclosure of the current version (DISCLOSURE_VERSION 1, services.ts): GR037 when none is recorded for the
-- application's workspace and grant, GR038 when it is recorded and not reviewed. grant_application_stage_move (into strategy_in_progress),
-- grant_brief_submit and grant_brief_request (both of its paths) call it, so all three refuse alike. No API role calls it.
create or replace function private.grant_strategy_guard(p_app public.grant_applications) returns void
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_reviewed timestamptz;
begin
  if p_app.eligibility_decision is null then
    raise exception 'Check eligibility before starting strategy work.' using errcode = '22023';
  end if;
  if p_app.eligibility_decision = 'ineligible' then
    raise exception 'This customer is not eligible for this grant, so strategy work cannot start.' using errcode = 'GR034';
  end if;
  if private.grant_application_closed(p_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;
  if private.grant_may_cover_services(p_app.opportunity_id, (select c.agency_id from public.clients c where c.id = p_app.client_id)) then
    select d.second_reviewed_at into v_reviewed from public.grant_service_disclosures d
    where d.workspace_id = p_app.workspace_id and d.opportunity_id = p_app.opportunity_id and d.disclosure_version = 1; -- DISCLOSURE_VERSION
    if not found then
      raise exception 'Tell the client that this grant may pay for our services, and record it, before this step.' using errcode = 'GR037';
    end if;
    if v_reviewed is null then
      raise exception 'A second person must review this before it goes to the client.' using errcode = 'GR038';
    end if;
  end if;
end;
$$;
revoke execute on function private.grant_strategy_guard(public.grant_applications) from public, anon, authenticated, service_role;
