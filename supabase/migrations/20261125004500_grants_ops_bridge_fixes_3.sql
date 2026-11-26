-- Phase 5 bridges B4 and B6, fix round 3 (task-b456-fix-3-brief.md, review-fix2.md). Each function re-created below is whole from its newest body (named),
-- with its grants; only the lines its comment names change.
--  * I-A: public.grant_opportunities.source_missing_at, when Grants.gov answered a detail read that it has no such record (public.grant_opportunity_source_missing,
--    the worker's), and public.grant_record_reads, what reads a written application's grant record again and whether its source still gives it.
--  * Ruling 2: private.grant_review_ended (from 20261124100540): a round the research stopped at internal review says to send the writing back first.
--  * m5: public.grant_version_begin (from 20261125004300): a platform export's own version comes back before the release is checked, as
--    grant_version_from_release gives it.
--  * m7: private.grant_version_add (from 20261125004400): a released package is named by the applicant's legal name its research holds (the package's
--    "Applicant:"), the company's name only when none is on file.

-- ---------------------------------------------------------------- what a source said (I-A)

alter table public.grant_opportunities add column source_missing_at timestamptz;
comment on column public.grant_opportunities.source_missing_at is
  'when its source last answered a read of this record that it has no such record (a Grants.gov detail read); true only while newer than retrieved_at';

-- Records that Grants.gov answered a detail read of p_id that it has no such record (fetch-detail.ts). A later upsert sets retrieved_at after it, so it
-- says so only until the source gives the record again. The service role's only.
create function public.grant_opportunity_source_missing(p_id bigint) returns void
language sql security definer set search_path = ''
as $$
  update public.grant_opportunities o set source_missing_at = now() where o.id = p_id;
$$;
revoke execute on function public.grant_opportunity_source_missing(bigint) from public, anon, authenticated, service_role;
grant execute on function public.grant_opportunity_source_missing(bigint) to service_role;

-- the newest job of a key, as grant_record_reads and queueDetailFetch read it
create index grant_jobs_dedupe_key_created_idx on public.grant_jobs (dedupe_key, created_at);

-- For each of p_application_ids the caller reaches (grant_workspace_ids), what reads its grant's record again: `read_after`, when a detail read that
-- waits or runs is asked (null: none); `asked_at`, when the newest detail read was asked for, whatever became of it (queueDetailFetch asks at most once a
-- day); `gone`, its source no longer gives it: Grants.gov answered a detail read so after it last gave the record (source_missing_at), or a source whose
-- daily sync reads every listing whole (SAM.gov, the California Grants Portal) finished a run more than a day after the record was last read (a run
-- takes less than a day, so that run started after the read and did not give the record). Nothing for an application the caller does not reach.
create function public.grant_record_reads(p_application_ids bigint[])
returns table (application_id bigint, read_after timestamptz, asked_at timestamptz, gone boolean)
language sql stable security definer set search_path = ''
as $$
  select a.id,
         (select min(j.run_after) from public.grant_jobs j where j.dedupe_key = 'fetch_detail:' || o.id and j.status in ('queued', 'running')),
         (select max(j.created_at) from public.grant_jobs j where j.dedupe_key = 'fetch_detail:' || o.id),
         case when o.source_key = 'grants_gov' then coalesce(o.source_missing_at > o.retrieved_at, false)
              when o.source_key in ('sam_listings', 'ca_grants_portal')
                then coalesce((select s.last_success_at > o.retrieved_at + interval '1 day' from public.grant_sources s where s.key = o.source_key), false)
              else false end
  from public.grant_applications a
  join public.grant_opportunities o on o.id = a.opportunity_id
  where a.id = any (p_application_ids) and a.workspace_id in (select private.grant_workspace_ids());
$$;
revoke execute on function public.grant_record_reads(bigint[]) from public, anon, service_role;
grant execute on function public.grant_record_reads(bigint[]) to authenticated;

-- ---------------------------------------------------------------- a round the research stopped (ruling 2)

-- As 20261124100540; new: at internal review the round the research stopped says to send the writing back to drafting first (the research is taken at
-- drafting only), as grant_brief_proceed_words and the writing pages' note say.
create or replace function private.grant_review_ended(p_review_id bigint, p_client_id bigint, p_error text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_r public.grant_reviews;
  v_code text := coalesce(nullif(left(regexp_replace(coalesce(p_error, ''), '[^A-Za-z0-9_]', '', 'g'), 40), ''), 'failed');
begin
  update public.grant_reviews x set status = 'failed', error = v_code
  where x.id = p_review_id and x.client_id = p_client_id and x.status = 'running'
  returning x.* into v_r;
  if not found then
    return;
  end if;
  perform private.grant_notify(v_r.client_id,
    array[v_r.requested_by] || case when v_code = 'cap_reached' then private.grant_admins(v_r.client_id) else '{}'::uuid[] end,
    'Review round ' || v_r.round_no || case v_code
      when 'cap_reached' then ' could not be finished: this month''s AI allowance is used up. An owner or admin can raise it.'
      when 'stale' then case when (select a.stage from public.grant_proposals x join public.grant_applications a on a.workspace_id = x.workspace_id and a.id = x.application_id
                                   where x.id = v_r.proposal_id) = 'internal_review'
                             then ' stopped. The research changed. Send the writing back to drafting first, then take the new research there.'
                             else ' stopped. The research changed. Take the new research to go on.' end
      when 'input_too_large'
        then ' was not finished: the research and text for one criterion are too large to send in one piece, and a person can judge that criterion by reading it.'
      else ' could not be finished. Ask for a new review.' end,
    '/clients/' || v_r.client_id || '/grants/applications/' || (select x.application_id from public.grant_proposals x where x.id = v_r.proposal_id)
      || '/writing/review',
    'grant_review:' || v_r.proposal_id);
end;
$$;
revoke execute on function private.grant_review_ended(bigint, bigint, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- a released package's version (m5, m7)

-- As 20261125004300; new (m5): a platform export's own version (this application's, of this file and this export) comes back first, whatever was
-- registered after it, as grant_version_from_release returns it.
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
    select x.id into v_id from public.grant_application_versions x -- m5
    where x.application_id = v_app.id and x.export_ref = p_export_ref and x.grant_document_id = p_grant_document_id;
    if found then
      return v_id;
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

-- As 20261125004400; new (m7): the name holds the applicant's legal name from the research the package was made from (its manifest's inputId, the
-- "Applicant:" of package.ts, legalNameOf), the company's name only when that names none.
create or replace function private.grant_version_add(p_app public.grant_applications, p_grant_document_id bigint, p_source text, p_export_ref bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_file text;
  v_stored boolean;
  v_no int;
  v_superseded bigint[];
  v_id bigint;
  v_legal text;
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
    select nullif(btrim(f ->> 'value'), '') into v_legal -- m7
    from public.grant_exports e
    join public.grant_writer_inputs i on i.workspace_id = e.workspace_id
      and i.id = case when e.manifest ->> 'inputId' ~ '^[1-9][0-9]{0,17}$' then (e.manifest ->> 'inputId')::bigint end
    cross join lateral jsonb_array_elements(case when jsonb_typeof(i.packet #> '{packet,client,facts}') = 'array' then i.packet #> '{packet,client,facts}' else '[]' end) f
    where e.id = p_export_ref and e.workspace_id = p_app.workspace_id and f ->> 'fieldKey' = 'legal_name' and jsonb_typeof(f -> 'value') = 'string'
    limit 1;
    v_file := (select private.grant_package_name(concat_ws(' ', coalesce(v_legal, k.name), o.title), v_no)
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
