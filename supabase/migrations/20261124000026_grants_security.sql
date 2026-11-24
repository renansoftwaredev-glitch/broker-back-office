-- Grant intelligence final review, fix wave C (security review M1, L1, L5, L6; controller addition 1). Earlier migrations are applied, so
-- each function changed here is re-created with its full body and its grants.
--  * F-C1 (M1, spec §4.2.1): grant_facts refuses an SSN or a card number (spaced or dashed included) in claim, quote, value, confirm_note
--    and reject_note: private.reject_sensitive, as every other guarded column (CR020; on update only new strings are checked).
--    grant_facts_save_extracted skips a proposed fact holding one (private.sensitive_kind on its claim, quote and value strings), so one such
--    row never fails the run: it is added to the run's withheld count and never stored. The worker withholds them first (quote-check.ts,
--    findSensitive); this is the database's own guard.
--  * L1 (spec §8): grant_ai_runs, with its cost and token columns, is read by the owners and admins of the workspace's agency only. No staff
--    screen reads a run, so there is no column-limited path.
--  * L5: Try again (grant_document_retry) at most 3 times per document per UTC day for staff (GR028); owners and admins may go on. Every
--    Try again is audited, with which one of the day it was.
--  * L6: private.call_grants_worker sends the worker secret only to an https address, or to http on localhost or 127.0.0.1 (local runs).
--    Any other address calls nothing and logs only a code.
--  * Controller addition 1: one code per refusal the actions word apart, so no action reads the message text. GR021 a grant not found
--    (start); GR022 a note refused (withdraw, judgement, disposal); GR023 a rule no longer on the grant; GR024 an application that ended or
--    a grant that closed, for judgements; GR025, GR026, GR027 a retention rule, document or application not found (assign).

-- ---------------------------------------------------------------- F-C1: the table's guards

create trigger reject_sensitive_claim before insert or update of claim on public.grant_facts
  for each row execute function private.reject_sensitive('claim');
create trigger reject_sensitive_quote before insert or update of quote on public.grant_facts
  for each row execute function private.reject_sensitive('quote');
create trigger reject_sensitive_value before insert or update of value on public.grant_facts
  for each row execute function private.reject_sensitive('value');
create trigger reject_sensitive_confirm_note before insert or update of confirm_note on public.grant_facts
  for each row execute function private.reject_sensitive('confirm_note');
create trigger reject_sensitive_reject_note before insert or update of reject_note on public.grant_facts
  for each row execute function private.reject_sensitive('reject_note');

-- ---------------------------------------------------------------- F-C1: the extraction save skips such a fact

-- As 20261124000006_grants_ai_runs.sql; new: a fact whose claim, quote or value holds an SSN or a card number is skipped and added to the
-- run's withheld count (the rest are saved). Every other line is unchanged.
create or replace function public.grant_facts_save_extracted(p_run_id bigint, p_facts jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.grant_ai_runs;
  v_ids bigint[];
  v_skipped int;
begin
  if p_run_id is null or jsonb_typeof(p_facts) is distinct from 'array' then
    raise exception 'a run id and an array of facts' using errcode = '22023';
  end if;
  if jsonb_array_length(p_facts) > 60 then
    raise exception 'at most 60 facts a run' using errcode = '22023';
  end if;
  select * into v_run from public.grant_ai_runs r where r.id = p_run_id for update;
  if not found then
    raise exception 'run not found' using errcode = '23503';
  end if;
  if v_run.outcome <> 'ok' then
    raise exception 'only a run that answered saves facts' using errcode = '22023';
  end if;
  if v_run.facts is not null then
    return 0; -- saved already
  end if;
  if not exists (select 1 from public.grant_workspaces w where w.id = v_run.workspace_id and w.status = 'active') then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vault_documents d where d.client_id = v_run.client_id and d.id = v_run.document_id and d.status = 'stored') then
    raise exception 'This document has been disposed of.' using errcode = '22023';
  end if;

  with x as (
    select * from jsonb_to_recordset(p_facts) as x (field_key text, claim text, value jsonb, location text, quote text, extraction_confidence numeric)
  ), kept as (
    select * from x
    where private.sensitive_kind(x.claim) is null and private.sensitive_kind(x.quote) is null
      and not exists (select 1 from private.json_strings(x.value) as s (v) where private.sensitive_kind(s.v) is not null)
  ), saved as (
    insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, extraction_confidence,
                                    ai_run_id, valid_until)
    select v_run.client_id, v_run.workspace_id, k.field_key, btrim(k.claim), nullif(k.value, 'null'::jsonb), 'document', v_run.document_id,
           btrim(k.location), k.quote, k.extraction_confidence, p_run_id, private.grant_fact_valid_until(k.field_key, nullif(k.value, 'null'::jsonb))
    from kept k
    returning id)
  select coalesce(array_agg(s.id order by s.id), '{}') into v_ids from saved s;
  v_skipped := jsonb_array_length(p_facts) - cardinality(v_ids);
  update public.grant_ai_runs r set facts = cardinality(v_ids), withheld = r.withheld + v_skipped where r.id = p_run_id;

  if cardinality(v_ids) > 0 then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_run.client_id), v_run.client_id, 'grant_fact.extract',
      'grant_workspace', v_run.workspace_id::text, null, jsonb_build_object('ai_run_id', p_run_id, 'fact_ids', to_jsonb(v_ids)), null);
  end if;
  return cardinality(v_ids);
end;
$$;
revoke execute on function public.grant_facts_save_extracted(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_facts_save_extracted(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- L1: the runs are the owners' and admins'

alter policy grant_ai_runs_select on public.grant_ai_runs
  using (workspace_id = any (array(select private.grant_workspace_ids())) and client_id in (select private.admin_client_ids()));

-- ---------------------------------------------------------------- L6: the worker's address

-- As 20261124000005_grants_jobs.sql; new: the secret goes only to https, or to http on localhost or 127.0.0.1 (a port and a path
-- allowed); any other address calls nothing and logs the code grants_worker_url_refused (never the address).
create or replace function private.call_grants_worker() returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if not exists (select 1 from public.grant_jobs j left join public.clients c on c.id = j.client_id
                 where ((j.status = 'queued' and j.run_after <= now()) or (j.status = 'running' and j.locked_until < now()))
                   and (j.client_id is null or c.deleted_at is null)) then
    return null;
  end if;
  select btrim(d.decrypted_secret, E' \t\r\n') into v_url from vault.decrypted_secrets d where d.name = 'grants_worker_url';
  select btrim(d.decrypted_secret, E' \t\r\n') into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  if not (v_url ~* '^https://' or v_url ~* '^http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?(/|$)') then
    raise warning 'grants_worker_url_refused';
    return null;
  end if;
  return net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 300000);
end;
$$;
revoke execute on function private.call_grants_worker() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- L5: Try again, 3 a UTC day for staff

-- As 20261124000025_grants_data_quality.sql; new: after every other check, staff's fourth Try again of the UTC day on one document is
-- GR028 (counted from its audit rows); owners and admins are not capped. The audit row says which Try again of the day it was.
create or replace function public.grant_document_retry(p_grant_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.grant_documents;
  v_workspace_status text;
  v_status text;
  v_policy text;
  v_agency bigint;
  v_today int;
begin
  select g.* into v_doc from public.grant_documents g where g.id = p_grant_document_id and g.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  select w.status into v_workspace_status from public.grant_workspaces w where w.id = v_doc.workspace_id;
  select d.status into v_status from public.vault_documents d where d.client_id = v_doc.client_id and d.id = v_doc.vault_document_id;
  if v_workspace_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if v_status = 'pending' then
    raise exception 'This upload has not finished.' using errcode = 'GR011';
  end if;
  if v_status is distinct from 'stored' then
    raise exception 'This document has been disposed of.' using errcode = 'GR015';
  end if;
  if not (v_doc.text_status in ('failed', 'no_text', 'awaiting_ack') or (v_doc.text_status = 'blocked' and v_doc.scan_status = 'unscanned'))
     or v_doc.scan_status in ('infected', 'scan_failed') then
    raise exception 'nothing to read again' using errcode = 'GR019';
  end if;
  v_policy := coalesce((select s.unscanned_policy from public.grant_settings s join public.clients c on c.agency_id = s.agency_id
                        where c.id = v_doc.client_id), 'ask');
  if v_doc.scan_status = 'unscanned' and v_policy = 'block' then
    raise exception 'Your agency does not read files that have not been scanned for malware.' using errcode = 'GR010';
  end if;
  if v_doc.scan_status = 'unscanned' and v_policy = 'ask' and v_doc.unscanned_ack_at is null then
    raise exception 'This file has not been scanned for malware. Choose Read it anyway to continue.' using errcode = 'GR009';
  end if;
  if exists (select 1 from public.grant_jobs j where j.dedupe_key = 'extract_document:' || p_grant_document_id and j.status = 'running') then
    raise exception 'being read' using errcode = 'GR020';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_doc.client_id);
  -- the row lock above makes a second Try again wait, then count this one
  select count(*) into v_today from public.audit_log a
  where a.object_type = 'grant_document' and a.object_id = p_grant_document_id::text and a.action = 'grant_document.retry'
    and a.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  if v_today >= 3 and not private.is_agency_admin(v_agency) then
    raise exception 'Try again was used 3 times on this document today.' using errcode = 'GR028';
  end if;

  update public.grant_documents g set text_status = 'pending', retried_at = now() where g.id = p_grant_document_id;
  perform private.audit(v_agency, v_doc.client_id, 'grant_document.retry',
    'grant_document', p_grant_document_id::text, jsonb_build_object('text_status', v_doc.text_status),
    jsonb_build_object('text_status', 'pending', 'unscanned_policy', v_policy, 'retry_of_day', v_today + 1), (select auth.uid()));
  perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', p_grant_document_id), v_doc.client_id,
    'extract_document:' || p_grant_document_id, null);
end;
$$;
revoke execute on function public.grant_document_retry(bigint) from public, anon, service_role;
grant execute on function public.grant_document_retry(bigint) to authenticated;

-- ---------------------------------------------------------------- addition 1: start and withdraw by code

-- As 20261124000015_grants_applications.sql; new: GR021 (was 42501) for a record the agency does not read (or none). Every other line is
-- unchanged.
create or replace function public.grant_application_start(p_workspace_id bigint, p_opportunity_id bigint, p_prep_days int default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_ws public.grant_workspaces;
  v_agency bigint;
  v_owner bigint;
  v_id bigint;
  v_stage text;
  v_me uuid := (select auth.uid());
begin
  select w.* into v_ws from public.grant_workspaces w where w.id = p_workspace_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if v_ws.status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_ws.client_id);
  select o.owner_agency_id into v_owner from public.grant_opportunities o where o.id = p_opportunity_id;
  if not found or (v_owner is not null and v_owner <> v_agency) then
    raise exception 'grant not found' using errcode = 'GR021';
  end if;

  select a.id, a.stage into v_id, v_stage from public.grant_applications a
  where a.workspace_id = p_workspace_id and a.opportunity_id = p_opportunity_id;
  if v_stage = 'withdrawn' then
    raise exception 'This customer withdrew from this grant.' using errcode = '23505';
  end if;
  if v_id is not null then
    return v_id;
  end if;
  if private.grant_opportunity_closed(p_opportunity_id, v_agency, now()) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;

  insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage, prep_days, created_by)
  values (v_ws.client_id, p_workspace_id, p_opportunity_id, 'eligibility_review', coalesce(p_prep_days, 21), v_me)
  on conflict (workspace_id, opportunity_id) do nothing
  returning id into v_id;
  if v_id is null then -- another start won the race: that application
    return (select a.id from public.grant_applications a where a.workspace_id = p_workspace_id and a.opportunity_id = p_opportunity_id);
  end if;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_ws.client_id, p_workspace_id, v_id, v_me, 'discovered', 'eligibility_review', 'Application started');

  if exists (select 1 from public.grant_opportunities o
             where o.id = p_opportunity_id and o.source_key = 'grants_gov' and o.data_origin = 'live'
               and (o.detail_retrieved_at is null or o.detail_retrieved_at < now() - interval '24 hours')) then
    perform private.grant_job_enqueue('fetch_detail', jsonb_build_object('opportunity_id', p_opportunity_id), null,
      'fetch_detail:' || p_opportunity_id, now());
  end if;

  perform private.audit(v_agency, v_ws.client_id, 'grant_application.start', 'grant_application', v_id::text, null,
    jsonb_build_object('workspace_id', p_workspace_id, 'opportunity_id', p_opportunity_id, 'prep_days', coalesce(p_prep_days, 21)), v_me);
  return v_id;
end;
$$;

-- As 20261124000015_grants_applications.sql; new: GR022 (was 22023) for a missing, too long or sensitive reason; 22023 stays for an
-- application that ended. Every other line is unchanged.
create or replace function public.grant_application_withdraw(p_application_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_note text := nullif(btrim(p_note), '');
  v_task bigint;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if v_note is null or char_length(v_note) > 500 or private.sensitive_kind(v_note) is not null then
    raise exception 'Say why the customer is withdrawing, in up to 500 characters and with no ID or card number.' using errcode = 'GR022';
  end if;
  if v_app.stage = 'withdrawn' then
    return;
  end if;
  if not private.grant_stage_open(v_app.stage) then
    raise exception 'This application has ended.' using errcode = '22023';
  end if;

  update public.grant_applications a set stage = 'withdrawn' where a.id = v_app.id;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, v_app.stage, 'withdrawn', v_note);
  update public.tasks t set done_at = now()
  where t.client_id = v_app.client_id and t.id = v_app.missing_task_id and t.done_at is null
  returning t.id into v_task;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_application.withdraw',
    'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage),
    jsonb_build_object('stage', 'withdrawn', 'note', v_note, 'completed_task_id', v_task), v_me);
end;
$$;

revoke execute on function public.grant_application_start(bigint, bigint, int), public.grant_application_withdraw(bigint, text) from public, anon;
grant execute on function public.grant_application_start(bigint, bigint, int), public.grant_application_withdraw(bigint, text) to authenticated;

-- ---------------------------------------------------------------- addition 1: judgements by code

-- As 20261124000021_grants_judgements_fix.sql; new: GR023 (was 42501) for a requirement that is not an `other` rule of the grant the agency
-- reads, GR022 (was 22023) for a missing note, GR024 (was 22023) for an application that ended or a grant that closed. 42501 stays for
-- the application, 22023 for an archived workspace. Every other line is unchanged.
create or replace function public.grant_judgement_add(p_application_id bigint, p_requirement_id bigint, p_outcome text, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_agency bigint;
  v_status text;
  v_title text;
  v_note text := nullif(btrim(p_note), '');
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  select w.status, c.agency_id into v_status, v_agency
  from public.grant_workspaces w join public.clients c on c.id = w.client_id where w.id = v_app.workspace_id;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.grant_requirements q
                 where q.id = p_requirement_id and q.opportunity_id = v_app.opportunity_id and q.kind = 'other' and q.review_state <> 'rejected'
                   and (q.owner_agency_id is null or q.owner_agency_id = v_agency)) then
    raise exception 'requirement not found' using errcode = 'GR023';
  end if;
  if v_note is null then
    raise exception 'Say what the judgement rests on.' using errcode = 'GR022';
  end if;
  if not private.grant_stage_open(v_app.stage) or private.grant_application_closed(v_app.id) then
    raise exception 'This application has ended or its grant is closed, so its judgements no longer change.' using errcode = 'GR024'; -- M-2, T23-c
  end if;

  insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, requirement_id, created_by)
  values (v_app.client_id, v_app.workspace_id, null, v_note, jsonb_build_object('outcome', p_outcome), 'staff_entry', p_requirement_id, v_me)
  returning id into v_id;
  perform private.audit(v_agency, v_app.client_id, 'grant_fact.judge', 'grant_fact', v_id::text, null,
    jsonb_build_object('workspace_id', v_app.workspace_id, 'application_id', v_app.id, 'requirement_id', p_requirement_id, 'state', 'unconfirmed'), v_me);

  begin
    select left(btrim(o.title), 150) into v_title from public.grant_opportunities o where o.id = v_app.opportunity_id;
    perform private.grant_notify(v_app.client_id, array(select u from unnest(private.grant_admins(v_app.client_id)) u where u is distinct from v_me),
      'A staff judgement on ' || v_title || ' waits for an owner or admin to confirm it.',
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id || '#judge-' || p_requirement_id, 'grant_judgement:' || v_id);
  exception when others then
    raise warning 'grant_judgement_add: judgement % not reported: %', v_id, sqlstate;
  end;
  return v_id;
end;
$$;
revoke execute on function public.grant_judgement_add(bigint, bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_judgement_add(bigint, bigint, text, text) to authenticated;

-- As 20261124000021_grants_judgements_fix.sql; new: GR024 (was 22023) for a judgement whose application ended or whose grant closed. Every
-- other line is unchanged.
create or replace function public.grant_fact_confirm(p_fact_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_workspace bigint;
  v_state text;
  v_status text;
  v_judgement boolean;
  v_requirement bigint;
  v_note text := nullif(btrim(p_note), '');
begin
  select f.client_id, f.workspace_id, f.state, w.status, f.field_key is null and f.value is not null, f.requirement_id
    into v_client, v_workspace, v_state, v_status, v_judgement, v_requirement
  from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
  where f.id = p_fact_id and f.workspace_id in (select private.grant_workspace_ids())
  for update of f;
  if not found then
    raise exception 'fact not found' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_judgement and not private.is_agency_admin((select c.agency_id from public.clients c where c.id = v_client)) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004'; -- T23-e
  end if;
  if v_judgement and exists (
       select 1 from public.grant_requirements q
       join public.grant_applications a on a.workspace_id = v_workspace and a.opportunity_id = q.opportunity_id
       where q.id = v_requirement and (not private.grant_stage_open(a.stage) or private.grant_application_closed(a.id))) then
    raise exception 'This application has ended or its grant is closed, so its judgements no longer change.' using errcode = 'GR024'; -- M-2
  end if;
  if v_note is null then
    raise exception 'Say what the fact was checked against to confirm it.' using errcode = '22023';
  end if;
  if v_state <> 'unconfirmed' then
    raise exception 'Only an unconfirmed fact can be confirmed.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_facts n where n.workspace_id = v_workspace and n.supersedes_id = p_fact_id) then
    raise exception 'This fact was replaced by a newer version.' using errcode = '22023';
  end if;

  update public.grant_facts f
  set state = 'confirmed', confirmed_by = (select auth.uid()), confirmed_at = now(), confirm_note = v_note, checked_on = current_date
  where f.id = p_fact_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_fact.confirm', 'grant_fact',
    p_fact_id::text, '{"state": "unconfirmed"}', '{"state": "confirmed"}', (select auth.uid()));
end;
$$;

-- As 20261124000021_grants_judgements_fix.sql; new: GR024 (was 22023) for a judgement whose application ended or whose grant closed. Every
-- other line is unchanged.
create or replace function public.grant_fact_reject(p_fact_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_workspace bigint;
  v_state text;
  v_status text;
  v_judgement boolean;
  v_author uuid;
  v_requirement bigint;
  v_app record;
  v_note text := nullif(btrim(p_note), '');
begin
  select f.client_id, f.workspace_id, f.state, w.status, f.field_key is null and f.value is not null, f.created_by, f.requirement_id
    into v_client, v_workspace, v_state, v_status, v_judgement, v_author, v_requirement
  from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
  where f.id = p_fact_id and f.workspace_id in (select private.grant_workspace_ids())
  for update of f;
  if not found then
    raise exception 'fact not found' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_judgement and not private.is_agency_admin((select c.agency_id from public.clients c where c.id = v_client)) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004'; -- T23-e
  end if;
  if v_judgement and exists (
       select 1 from public.grant_requirements q
       join public.grant_applications a on a.workspace_id = v_workspace and a.opportunity_id = q.opportunity_id
       where q.id = v_requirement and (not private.grant_stage_open(a.stage) or private.grant_application_closed(a.id))) then
    raise exception 'This application has ended or its grant is closed, so its judgements no longer change.' using errcode = 'GR024'; -- M-2
  end if;
  if v_state not in ('unconfirmed', 'confirmed') then
    raise exception 'Only an unconfirmed or confirmed fact can be rejected.' using errcode = '22023';
  end if;
  if v_state = 'confirmed' and v_note is null then
    raise exception 'Say why a confirmed fact is wrong to reject it.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_facts n where n.workspace_id = v_workspace and n.supersedes_id = p_fact_id) then
    raise exception 'This fact was replaced by a newer version.' using errcode = '22023';
  end if;

  update public.grant_facts f
  set state = 'rejected', rejected_by = (select auth.uid()), rejected_at = now(), reject_note = v_note
  where f.id = p_fact_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_fact.reject', 'grant_fact',
    p_fact_id::text, jsonb_build_object('state', v_state), '{"state": "rejected"}', (select auth.uid()));

  if v_judgement and v_requirement is not null then
    begin
      select a.id, left(btrim(o.title), 150) as title into v_app
      from public.grant_requirements q join public.grant_opportunities o on o.id = q.opportunity_id
      join public.grant_applications a on a.workspace_id = v_workspace and a.opportunity_id = q.opportunity_id
      where q.id = v_requirement;
      if found and v_author is distinct from (select auth.uid()) then
        perform private.grant_notify(v_client, array[v_author], 'A judgement you recorded on ' || v_app.title || ' was rejected. Its application shows why.',
          '/clients/' || v_client || '/grants/applications/' || v_app.id || '#judge-' || v_requirement, 'grant_judgement_rejected:' || p_fact_id);
      end if;
    exception when others then
      raise warning 'grant_fact_reject: judgement % not reported: %', p_fact_id, sqlstate;
    end;
  end if;
end;
$$;

revoke execute on function public.grant_fact_confirm(bigint, text), public.grant_fact_reject(bigint, text) from public, anon, service_role;
grant execute on function public.grant_fact_confirm(bigint, text), public.grant_fact_reject(bigint, text) to authenticated;

-- ---------------------------------------------------------------- addition 1: retention by code

-- As 20261124000015_grants_applications.sql; new: GR025, GR026 and GR027 (were 42501) for a rule, document or application not found;
-- 42501 stays for the workspace. Every other line is unchanged.
create or replace function public.grant_retention_assign(p_workspace_id bigint, p_policy_id bigint, p_vault_document_id bigint, p_event_date date,
  p_on boolean, p_application_id bigint default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_agency bigint;
  v_before public.grant_retention_assignments;
  v_app jsonb := case when p_application_id is not null then jsonb_build_object('application_id', p_application_id) else '{}' end;
begin
  select w.client_id, c.agency_id into v_client, v_agency
  from public.grant_workspaces w join public.clients c on c.id = w.client_id
  where w.id = p_workspace_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_on is null then
    raise exception 'an assignment is on or off' using errcode = '22023';
  end if;
  if not exists (select 1 from public.grant_retention_policies p where p.id = p_policy_id and p.owner_agency_id = v_agency) then
    raise exception 'policy not found' using errcode = 'GR025';
  end if;
  if p_vault_document_id is not null and not exists (
       select 1 from public.grant_documents g where g.workspace_id = p_workspace_id and g.vault_document_id = p_vault_document_id) then
    raise exception 'document not found' using errcode = 'GR026';
  end if;
  if p_application_id is not null and not exists (
       select 1 from public.grant_applications a where a.workspace_id = p_workspace_id and a.id = p_application_id) then
    raise exception 'application not found' using errcode = 'GR027';
  end if;

  select * into v_before from public.grant_retention_assignments a
  where a.workspace_id = p_workspace_id and a.policy_id = p_policy_id and a.vault_document_id is not distinct from p_vault_document_id
    and a.application_id is not distinct from p_application_id
  for update;
  if p_on and v_before.id is null then
    insert into public.grant_retention_assignments (client_id, workspace_id, application_id, vault_document_id, policy_id, event_date, set_by)
    values (v_client, p_workspace_id, p_application_id, p_vault_document_id, p_policy_id, p_event_date, (select auth.uid()));
  elsif p_on and v_before.event_date is distinct from p_event_date then
    update public.grant_retention_assignments a set event_date = p_event_date, set_by = (select auth.uid()) where a.id = v_before.id;
  elsif not p_on and v_before.id is not null then
    delete from public.grant_retention_assignments a where a.id = v_before.id;
  else
    return; -- nothing changes
  end if;

  perform private.grant_retention_recompute(g.vault_document_id)
  from public.grant_documents g
  where g.workspace_id = p_workspace_id and (p_vault_document_id is null or g.vault_document_id = p_vault_document_id);

  perform private.audit(v_agency, v_client, 'grant_retention.assign', 'grant_workspace', p_workspace_id::text,
    case when v_before.id is not null then jsonb_build_object('policy_id', p_policy_id, 'vault_document_id', p_vault_document_id,
                                                              'event_date', v_before.event_date) || v_app end,
    case when p_on then jsonb_build_object('policy_id', p_policy_id, 'vault_document_id', p_vault_document_id, 'event_date', p_event_date) || v_app end,
    (select auth.uid()));
end;
$$;
revoke execute on function public.grant_retention_assign(bigint, bigint, bigint, date, boolean, bigint) from public, anon;
grant execute on function public.grant_retention_assign(bigint, bigint, bigint, date, boolean, bigint) to authenticated;

-- As 20261124000010_grants_retention_page.sql; new: GR022 (was 22023) for a missing, too long or sensitive note; 22023 stays for a
-- document that is not waiting for disposal. Every other line is unchanged.
create or replace function public.grant_dispose_confirm(p_document_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.vault_documents;
  v_agency bigint;
  v_note text := nullif(btrim(p_note), '');
  v_keep record;
  v_facts bigint[];
begin
  select * into v_doc from public.vault_documents d
  where d.id = p_document_id and d.client_id in (select private.accessible_client_ids())
  for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_doc.client_id);
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if not private.grant_document_protected(p_document_id) then
    raise exception 'This is not a grant document waiting for disposal.' using errcode = '22023';
  end if;
  if v_note is null or char_length(v_note) > 500 or private.sensitive_kind(v_note) is not null then
    raise exception 'Say why it can be disposed of, in up to 500 characters and with no ID or card number.' using errcode = 'GR022';
  end if;
  if v_doc.legal_hold
     or v_doc.status <> 'stored' -- fix round 1 (T12-k): a pending upload is not disposed of here (the vault's own run takes an abandoned one)
     or (v_doc.class <> 'grant_evidence'
         and private.vault_basis(v_doc.client_id, v_doc.contact_id, v_doc.opportunity_id, v_doc.received_on) is null) then
    raise exception 'This company has grant documents that must still be kept.' using errcode = 'GR003';
  end if;
  perform private.grant_retention_recompute(p_document_id);
  select * into v_keep from private.grant_retention_keep(p_document_id);
  if v_keep.until is null or v_keep.until >= current_date then
    raise exception 'This company has grant documents that must still be kept.' using errcode = 'GR003';
  end if;

  perform set_config('app.grant_disposing', 'on', true);
  perform public.vault_mark_disposed(v_doc.client_id, 'document', p_document_id);
  perform set_config('app.grant_disposing', '', true);

  -- deferred from Task 3: no part of the document outlives it in a fact (the check needs a non-blank quote on a document fact)
  with u as (
    update public.grant_facts f set quote = '[document disposed]'
    from public.grant_documents g
    where g.client_id = v_doc.client_id and g.vault_document_id = p_document_id
      and f.workspace_id = g.workspace_id and f.document_id = g.vault_document_id
      and f.quote is not null and f.quote <> '[document disposed]'
    returning f.id)
  select coalesce(array_agg(u.id order by u.id), '{}') into v_facts from u;

  perform private.audit(v_agency, v_doc.client_id, 'grant_document.dispose', 'vault_document', p_document_id::text,
    jsonb_build_object('status', v_doc.status, 'retain_until', v_doc.retain_until),
    jsonb_build_object('vault_document_id', p_document_id, 'keep_until', v_keep.until, 'policy_ids', to_jsonb(v_keep.applied),
                       'deciding_policy_ids', to_jsonb(v_keep.reasons), 'fact_ids', to_jsonb(v_facts), 'note', v_note),
    (select auth.uid()));
end;
$$;
revoke execute on function public.grant_dispose_confirm(bigint, text) from public, anon;
grant execute on function public.grant_dispose_confirm(bigint, text) to authenticated;
