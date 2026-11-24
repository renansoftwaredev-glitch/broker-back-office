-- Grant intelligence residual fixes before Phase 3 (fix-wave re-review I-N1, I-N2; Phase 3 foundation check E1, D1). Earlier migrations are
-- applied, so each function changed here is re-created with its full body and its grants.
--  * I-N1: private.grant_rechecks_daily queues each open application whose latest check (or, never checked, whose start) is over 20 hours
--    old, not 24: the run is at a fixed 08:00 UTC and the scheduled check it queued saves minutes later, so at the next run that check is a
--    little under a day old and a 24-hour threshold skipped it, re-checking quiet applications every 48 hours. Oldest first, at most 1,000,
--    none on a closed grant (T23-c), as before.
--  * I-N2: private.grant_text_key breaks the text only at the BLOCK tags of sourceText (search.ts) and at blank lines; any other tag, a
--    comment, a declaration and a skipped element add nothing, as sourceText reads them. Word-style list HTML (a marker in its own inline
--    element) now keys as the page's sentences do, so its review can complete.
--  * E1: public.grant_check_save refuses an Eligible check (GR047) unless it names its agency's approved, complete review of the record's
--    current version, names that version (opportunity_hash), the record is live (F4) and a Grants.gov record was read in full (F-A1). The
--    engine (runCheck) reaches Eligible only so; this holds for any other service-role caller too. Other decisions are unchanged.
--  * D1: private.grant_sensitive_kind is private.sensitive_kind or 'ein' for the worker's EIN pattern (quote-check.ts: two digits, a space
--    or dash, seven digits). The five grant_facts guards run it (private.grant_reject_sensitive, CR020 as before) and
--    grant_facts_save_extracted skips such a fact into the run's withheld count. private.sensitive_kind is unchanged: the funding module
--    stores EINs.

-- ---------------------------------------------------------------- I-N2: the text's key

-- As 20261124100024_grants_decision_safety.sql; new: a break only at a block tag or a blank line, as sourceText (search.ts BLOCK, SKIP).
create or replace function private.grant_text_key(p text) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := coalesce(p, '');
  v_part text;
  v_out text := '';
begin
  v := regexp_replace(v, '[\x01-\x08\x0e-\x1f\x7f-\x9f]', ' ', 'g'); -- control characters read as spaces; chr(1) and chr(2) are the marks below
  -- chr(2): nothing, as sourceText reads it (a skipped element with its content, a comment or declaration, an inline tag), kept until the
  -- blank-line step so a blank line split by one is no break here either; chr(1): a break (a BLOCK tag of search.ts, a blank line)
  v := regexp_replace(v, '<(script|style|template|noscript|head|iframe|object|svg|math)\M.*?</\1[^>]*>', chr(2), 'gi');
  v := regexp_replace(v, '<!--.*?-->', chr(2), 'g');
  v := regexp_replace(v, '</?(address|article|blockquote|br|dd|div|dl|dt|h[1-6]|hr|li|ol|p|pre|section|table|td|th|tr|ul)(?=[\s/>])[^>]*>', chr(1), 'gi');
  v := regexp_replace(v, '</?[A-Za-z][^>]*>', chr(2), 'g');
  v := regexp_replace(v, '<[!?][^>]*>', chr(2), 'g');
  v := regexp_replace(v, '&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);', ' ', 'g');
  v := regexp_replace(v, '\n[ \t\r\f\v]*\n', chr(1), 'g');
  v := replace(v, chr(2), '');
  foreach v_part in array string_to_array(v, chr(1)) loop
    v_part := btrim(regexp_replace(v_part, '[\t\n\v\f\r    -     　﻿]+', ' ', 'g'));
    v_out := v_out || regexp_replace(v_part, '^([•·▪◦‣●○■□*–—-]|\(?[0-9]{1,3}[.)]|\(?[a-z]\)) +', '');
  end loop;
  return regexp_replace(lower(v_out), '[^a-z0-9]', '', 'g');
end;
$$;
revoke execute on function private.grant_text_key(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- I-N1: the daily re-check

-- As 20261124100024_grants_decision_safety.sql; new: a check over 20 hours old (was 24), so yesterday's 08:00 check is due at today's run.
create or replace function private.grant_rechecks_daily(p_limit int default 1000) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_n int := 0;
begin
  for v in
    select a.id, a.client_id
    from public.grant_applications a
    join public.grant_workspaces w on w.id = a.workspace_id
    join public.clients c on c.id = a.client_id
    left join public.grant_eligibility_checks k on k.id = a.latest_check_id
    where private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
      and coalesce(k.checked_at, a.created_at) < now() - interval '20 hours'
      and not private.grant_application_closed(a.id)
    order by coalesce(k.checked_at, a.created_at), a.id
    limit greatest(coalesce(p_limit, 1000), 0)
  loop
    perform private.grant_recheck_enqueue(v.id, v.client_id, 'scheduled');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.grant_rechecks_daily(int) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- E1: the check's save (service role, ruling P7)

-- As 20261124100019_grants_closed_no_recheck.sql; new: GR047 for an Eligible check without its agency's approved, complete review of the
-- record's current version, without that version, on test data, or on a Grants.gov record never read in full. After GR006, before writing.
create or replace function public.grant_check_save(p_application_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_ws public.grant_workspaces;
  v_record public.grant_opportunities;
  v_bad text;
  v_at timestamptz;
  v_latest timestamptz;
  v_id bigint;
  v_new text := p ->> 'decision';
  v_stage text;
  v_task bigint;
  v_items int;
  v_link text;
  v_company text;
  v_title text;
  v_words constant jsonb := '{"eligible": "Eligible", "ineligible": "Ineligible", "needs_verification": "Needs verification"}';
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A check is a JSON object.' using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['decision', 'reasons', 'opportunity_status', 'readiness', 'days_left', 'requirement_review_id', 'opportunity_hash',
                        'facts_used', 'engine_version', 'trigger', 'checked_by', 'checked_at', 'findings', 'what_changed']) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['checked_at']);
  v_at := (p ->> 'checked_at')::timestamptz;
  if v_at is null or v_at > now() + interval '1 minute' then
    raise exception 'A check needs the time it read its data, and not one in the future.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p -> 'findings', '[]')) <> 'array' or jsonb_typeof(coalesce(p -> 'reasons', '[]')) <> 'array' then
    raise exception 'Findings and reasons are lists.' using errcode = '22023';
  end if;
  select * into v_app from public.grant_applications a where a.id = p_application_id for update;
  if not found then
    raise exception 'application not found' using errcode = '22023';
  end if;
  -- T23-c (R3): a check of an application whose grant is certainly closed is never saved, so it keeps its decision, stage and task
  if private.grant_application_closed(v_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;
  -- E1 (foundation check): a backstop for ELIGIBLE (R2), whoever saves it. It checks only that the check names its agency's approved, complete
  -- review of the record's current version and that version, that the record is live (F4) and, from Grants.gov, read in full (F-A1).
  -- Freshness, staff-record approval, the hard applicant rule and confirmed facts stay the engine's: every caller saves through runCheck.
  if v_new = 'eligible' then
    -- for share: the worker's upsert cannot move the version while this save runs
    select o.* into v_record from public.grant_opportunities o where o.id = v_app.opportunity_id for share;
    if not exists (select 1 from public.grant_requirement_reviews r join public.clients c on c.id = v_app.client_id
                   where r.id = (p ->> 'requirement_review_id')::bigint and r.opportunity_id = v_app.opportunity_id and r.owner_agency_id = c.agency_id
                     and r.content_hash = v_record.content_hash and r.approved_at is not null and r.outcome = 'complete') then
      raise exception 'An Eligible check names its agency''s approved, complete review of this version of the grant.' using errcode = 'GR047';
    end if;
    if p ->> 'opportunity_hash' is distinct from v_record.content_hash then
      raise exception 'An Eligible check names the version of the grant it read.' using errcode = 'GR047';
    end if;
    if v_record.data_origin <> 'live' then
      raise exception 'Test data is never Eligible.' using errcode = 'GR047';
    end if;
    if v_record.source_key = 'grants_gov' and v_record.detail_retrieved_at is null then
      raise exception 'A Grants.gov record never read in full is never Eligible.' using errcode = 'GR047';
    end if;
  end if;

  insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, reasons, opportunity_status,
    readiness, days_left, requirement_review_id, opportunity_hash, facts_used, engine_version, trigger, checked_by, checked_at)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_app.opportunity_id, v_new,
          array(select jsonb_array_elements_text(coalesce(p -> 'reasons', '[]'))), p ->> 'opportunity_status', p ->> 'readiness',
          (p ->> 'days_left')::int, (p ->> 'requirement_review_id')::bigint, p ->> 'opportunity_hash',
          coalesce(nullif(p -> 'facts_used', 'null'), '[]'), p ->> 'engine_version', p ->> 'trigger', (p ->> 'checked_by')::uuid, v_at)
  returning id into v_id;
  insert into public.grant_eligibility_findings (workspace_id, check_id, requirement_id, kind, outcome, severity, requirement_text, citation_url,
    citation_section, fact_id, explanation, missing, action)
  select v_app.workspace_id, v_id, (e.f ->> 'requirement_id')::bigint, e.f ->> 'kind', e.f ->> 'outcome', e.f ->> 'severity',
         left(e.f ->> 'requirement_text', 20000), e.f ->> 'citation_url', left(e.f ->> 'citation_section', 300), (e.f ->> 'fact_id')::bigint,
         left(e.f ->> 'explanation', 2000), left(e.f ->> 'missing', 500), left(e.f ->> 'action', 500)
  from jsonb_array_elements(coalesce(p -> 'findings', '[]')) with ordinality e (f, n)
  order by e.n;

  if not private.grant_stage_open(v_app.stage) then
    return v_id; -- an application that ended keeps its result: this check is history only
  end if;
  -- concurrent re-checks: only a newer reading becomes the result
  select k.checked_at into v_latest from public.grant_eligibility_checks k where k.id = v_app.latest_check_id;
  if v_latest is not null and v_latest >= v_at then
    return v_id;
  end if;
  v_stage := case when v_app.stage in ('discovered', 'eligibility_review', 'client_information_needed')
                  then case when v_new = 'needs_verification' then 'client_information_needed' else 'eligibility_review' end
                  else v_app.stage end;
  update public.grant_applications a set latest_check_id = v_id, eligibility_decision = v_new, stage = v_stage where a.id = v_app.id;
  if v_stage <> v_app.stage then
    insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
    values (v_app.client_id, v_app.workspace_id, v_app.id, (p ->> 'checked_by')::uuid, v_app.stage, v_stage,
            'Eligibility check: ' || (v_words ->> v_new));
  end if;

  select * into v_ws from public.grant_workspaces w where w.id = v_app.workspace_id;
  v_link := '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id;
  -- the missing-information task (spec §9.4, T20-b): one open task per application, with no workspace data in it. An item is each hard
  -- finding not met (or with an action to take), once: by its missing item, else by its action for its rule.
  if v_new = 'needs_verification'
     and not exists (select 1 from public.tasks t where t.client_id = v_app.client_id and t.id = v_app.missing_task_id and t.done_at is null) then
    select count(distinct coalesce(f.missing, f.action || ':' || coalesce(f.requirement_id::text, f.kind))) into v_items
    from public.grant_eligibility_findings f
    where f.check_id = v_id and f.severity = 'hard' and (f.outcome <> 'met' or f.action is not null) and coalesce(f.missing, f.action) is not null;
    insert into public.tasks (client_id, contact_id, title, assignee_user_id, description)
    values (v_app.client_id, v_ws.primary_contact_id, 'Get missing grant information',
            coalesce((private.grant_workspace_audience(v_ws.id))[1], (p ->> 'checked_by')::uuid),
            case v_items when 0 then 'Open the application to see what is missing: '
                         when 1 then '1 item is missing. Open the application to see it: '
                         else v_items || ' items are missing. Open the application to see them: ' end || v_link)
    returning id into v_task;
    update public.grant_applications a set missing_task_id = v_task where a.id = v_app.id;
  end if;

  -- who is told (spec §9.6): a re-check that changed the decision, once per change
  if v_app.eligibility_decision is not null and v_app.eligibility_decision <> v_new and p ->> 'trigger' <> 'manual' then
    select k.name, o.title into v_company, v_title
    from public.companies k, public.grant_opportunities o
    where k.client_id = v_ws.client_id and k.id = v_ws.company_id and o.id = v_app.opportunity_id;
    perform private.grant_notify(v_app.client_id,
      coalesce(nullif(private.grant_workspace_audience(v_ws.id), '{}'), private.grant_admins(v_app.client_id)),
      left(v_company, 60) || ': ' || left(v_title, 120) || ' is now ' || (v_words ->> v_new) || ' (was '
        || (v_words ->> v_app.eligibility_decision) || '). What changed: '
        || left(coalesce(nullif(btrim(p ->> 'what_changed'), ''), 'the data the check uses'), 100) || '.',
      v_link, 'grant_application_decision:' || v_app.id || ':' || v_id);
  end if;
  return v_id;
end;
$$;

revoke execute on function public.grant_check_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_check_save(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- D1: a spaced or dashed EIN in a grant fact

-- An SSN or a card number (private.sensitive_kind), or an EIN as the worker finds it (quote-check.ts ID_NUMBER: \b\d{2}[- ]\d{7}\b).
-- Grant facts only: the shared guard stays SSN and card, as the funding module stores EINs.
create or replace function private.grant_sensitive_kind(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select coalesce(private.sensitive_kind(p_text), case when p_text ~ '\y[0-9]{2}[- ][0-9]{7}\y' then 'ein' end);
$$;
revoke execute on function private.grant_sensitive_kind(text) from public, anon, authenticated, service_role;

-- As private.reject_sensitive (20261009102656_sensitive_guard.sql), with private.grant_sensitive_kind: tg_argv[0] names the guarded column;
-- on update only strings that are new are checked; CR020. Security definer, owned by postgres: members fire it and `private` is closed to them.
create or replace function private.grant_reject_sensitive() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_new jsonb := to_jsonb(new) -> tg_argv[0];
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) -> tg_argv[0] end;
begin
  if v_new is not distinct from v_old then
    return new;
  end if;
  if exists (
    select 1 from private.json_strings(v_new) as s (value)
    where not exists (select 1 from private.json_strings(v_old) as o (value) where o.value = s.value)
      and private.grant_sensitive_kind(s.value) is not null
  ) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_reject_sensitive() from public, anon, authenticated, service_role;

-- the five guards of 20261124100026_grants_security.sql, same names, now with the grant check
create or replace trigger reject_sensitive_claim before insert or update of claim on public.grant_facts
  for each row execute function private.grant_reject_sensitive('claim');
create or replace trigger reject_sensitive_quote before insert or update of quote on public.grant_facts
  for each row execute function private.grant_reject_sensitive('quote');
create or replace trigger reject_sensitive_value before insert or update of value on public.grant_facts
  for each row execute function private.grant_reject_sensitive('value');
create or replace trigger reject_sensitive_confirm_note before insert or update of confirm_note on public.grant_facts
  for each row execute function private.grant_reject_sensitive('confirm_note');
create or replace trigger reject_sensitive_reject_note before insert or update of reject_note on public.grant_facts
  for each row execute function private.grant_reject_sensitive('reject_note');

-- As 20261124100026_grants_security.sql; new: the claim, quote and value strings are checked with private.grant_sensitive_kind (an EIN too).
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
    where private.grant_sensitive_kind(x.claim) is null and private.grant_sensitive_kind(x.quote) is null
      and not exists (select 1 from private.json_strings(x.value) as s (v) where private.grant_sensitive_kind(s.v) is not null)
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
