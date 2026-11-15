-- Grant intelligence final review, fix wave A: decision safety (R2 "never ELIGIBLE by absence", F1, F2). Each changed function is re-created
-- here with its full body and its grants; the migrations it replaces are applied and later ones build on them.
--  * F-A5 (I-2): public.grant_requirement_review_save no longer takes the caller's `outcome` or `eligibility_text_resolved`. The save names
--    the version it read (`content_hash`; GR013 when it is no longer current) and the sentences it resolved (`sentences`, kept on the row),
--    and the database derives both: the text is resolved when those sentences, joined, are the record's eligibility text (compared on
--    private.grant_text_key: markup, entities, list markers and spacing aside) and each is quoted by a staff rule of the agency on the grant
--    (not a rejected one) or by a "no requirement"; the review is complete when it is resolved, every listed source (the record's page, each
--    attachment, the linked page) is read and none could not be got.
--  * F-A1 (C-1): a review of a Grants.gov record never read in full (detail_retrieved_at null) is not completed and not approved: GR007.
--  * Minor 3: public.grant_requirement_review_approve's GR013 belt counts a rule rejected at the same moment as the save (>=).
--  * F-A3 (C-3): the open applications on the grant are re-checked when an approved review is saved again and loses its approval, and when a
--    staff rule is added (beside the existing triggers: a review approved, a staff rule approved or rejected). Through
--    private.grant_rules_recheck and private.grant_recheck_open, so never an application on a closed grant (T23-c).
--  * F-A4 (I-1): private.grant_rechecks_daily queues, every morning after the syncs, the re-check of each open application whose latest
--    check (or, never checked, whose start) is over 24 hours old, oldest first, at most 1,000, none on a closed grant; trigger 'scheduled'.
--    private.grant_rechecks_retry retries a failed one as 'scheduled' too.
--  * F-A7 (I-4): a `program` size rule says whether affiliates count (a table check; an `sba_naics` one always counts them, in the engine).
--  * The final review's carry: a staff rule is kept once per grant, agency, quote, kind and parameters (not counting rejected ones).

-- ---------------------------------------------------------------- F-A5: the review's sentences, and the text's key

alter table public.grant_requirement_reviews
  add column sentences jsonb not null default '[]' check (jsonb_typeof(sentences) = 'array'); -- the eligibility sentences the save resolved

-- The letters and digits of an eligibility text as the requirement review reads it (src/lib/grants/sentences.ts reviewSentences over
-- search.ts sourceText): scripts, styles and comments dropped with their content, every other tag and each blank line a break, entities
-- dropped, then each part's leading list marker ("•", "-", "1.", "1)", "a)", "(a)"), as the page drops it. Lower-cased, so the sentences the
-- page splits, joined, have the same key as the text they came from. Kept to letters and digits, so spacing and punctuation never decide; a
-- text the page reads differently (rare markup) gets another key, which leaves its review unresolved (fail closed).
create or replace function private.grant_text_key(p text) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := coalesce(p, '');
  v_part text;
  v_out text := '';
begin
  v := regexp_replace(v, '[\x01-\x08\x0e-\x1f\x7f-\x9f]', ' ', 'g'); -- control characters read as spaces; chr(1) is the break below
  v := regexp_replace(v, '<(script|style|template|noscript|head|iframe|object|svg|math)\M.*?</\1[^>]*>', ' ', 'gi');
  v := regexp_replace(v, '<!--.*?-->', ' ', 'g');
  v := regexp_replace(v, '</?[A-Za-z][^>]*>', chr(1), 'g');
  v := regexp_replace(v, '<[!?][^>]*>', ' ', 'g');
  v := regexp_replace(v, '&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);', ' ', 'g');
  v := regexp_replace(v, '\n[ \t\r\f\v]*\n', chr(1), 'g');
  foreach v_part in array string_to_array(v, chr(1)) loop
    v_part := btrim(regexp_replace(v_part, '[\t\n\v\f\r    -     　﻿]+', ' ', 'g'));
    v_out := v_out || regexp_replace(v_part, '^([•·▪◦‣●○■□*–—-]|\(?[0-9]{1,3}[.)]|\(?[a-z]\)) +', '');
  end loop;
  return regexp_replace(lower(v_out), '[^a-z0-9]', '', 'g');
end;
$$;
revoke execute on function private.grant_text_key(text) from public, anon, authenticated, service_role;

-- As 20261114001300_grants_opportunities.sql; new (F-A5, F-A1): p names the version read (content_hash, required; GR013 when it is no
-- longer current) and the sentences it resolved (sentences, a list of strings, default none); outcome and eligibility_text_resolved are
-- derived here, never taken (22023 as unknown fields); a review of a Grants.gov record never read in full is not completed (GR007). Saves
-- p.agency_id's completeness review of a record's current version (any member prepares it) and returns its id: one row per agency, record
-- and version, so saving again replaces its content and asks for approval again. p: opportunity_id, content_hash, sources_read,
-- missing_sources, no_requirement, sentences (lists), outcome_note, and the funder's stated deadline: deadline_at, deadline_tz,
-- deadline_citation { quote, url }, all three or none (F2). 42501 for an agency the caller is not in and a record that agency does not
-- read (or none); 22023 for an unknown field, a missing version, a list that is not one (or sentences that are not strings) or a deadline
-- without its offset; 23514 as the table's checks. Audited, with what was derived.
create or replace function public.grant_requirement_review_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_opportunity bigint;
  v_record public.grant_opportunities;
  v_bad text;
  v_read jsonb := coalesce(p -> 'sources_read', '[]');
  v_missing jsonb := coalesce(p -> 'missing_sources', '[]');
  v_none jsonb := coalesce(p -> 'no_requirement', '[]');
  v_sentences jsonb := coalesce(p -> 'sentences', '[]');
  v_resolved boolean;
  v_all_read boolean;
  v_complete boolean;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A review is a JSON object.' using errcode = '22023';
  end if;
  v_agency := (p ->> 'agency_id')::bigint;
  if not private.is_agency_member(v_agency) then
    raise exception 'agency not found' using errcode = '42501';
  end if;
  v_opportunity := (p ->> 'opportunity_id')::bigint;
  -- for share: the worker's upsert cannot move the version while this save runs
  select o.* into v_record from public.grant_opportunities o where o.id = v_opportunity for share;
  if not found or (v_record.owner_agency_id is not null and v_record.owner_agency_id <> v_agency) then
    raise exception 'grant not found' using errcode = '42501';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['agency_id', 'opportunity_id', 'content_hash', 'sources_read', 'missing_sources', 'no_requirement', 'sentences',
                        'outcome_note', 'deadline_at', 'deadline_tz', 'deadline_citation']) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  if nullif(p ->> 'content_hash', '') is null then
    raise exception 'A review names the version of the grant it read.' using errcode = '22023';
  end if;
  if p ->> 'content_hash' is distinct from v_record.content_hash then
    raise exception 'This grant changed after the review was saved. Save the review again before approving it.' using errcode = 'GR013';
  end if;
  if jsonb_typeof(v_read) <> 'array' or jsonb_typeof(v_missing) <> 'array' or jsonb_typeof(v_none) <> 'array' or jsonb_typeof(v_sentences) <> 'array' then
    raise exception 'The sources read, the sources missing, the sentences and the "no requirement" quotes are lists.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_sentences) s where jsonb_typeof(s) <> 'string') then
    raise exception 'The sentences are a list of the funder''s sentences.' using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['deadline_at']);

  -- the text is resolved: the sentences are the whole text, and each is quoted by a live staff rule of the agency or a "no requirement"
  v_resolved := private.grant_text_key(v_record.eligibility_text)
        = regexp_replace(lower(coalesce((select string_agg(s, '' order by n) from jsonb_array_elements_text(v_sentences) with ordinality x (s, n)), '')),
                         '[^a-z0-9]', '', 'g')
    and not exists (
      select 1 from jsonb_array_elements_text(v_sentences) s
      where not exists (select 1 from public.grant_requirements q
                        where q.opportunity_id = v_opportunity and q.owner_agency_id = v_agency and q.origin = 'staff' and q.review_state <> 'rejected'
                          and q.requirement_text = btrim(s))
        and not exists (select 1 from jsonb_array_elements(v_none) n where n ->> 'quote' = s));
  -- every listed source read, by its address (one with none is never read): the record's page, each attachment, the linked page
  v_all_read := not exists (
    select 1 from (
      select v_record.official_url as url
      union all select nullif(btrim(a ->> 'url'), '')
        from jsonb_array_elements(case when jsonb_typeof(v_record.attachments) = 'array' then v_record.attachments else '[]' end) a
      union all select v_record.additional_info_url where v_record.additional_info_url is not null
    ) s
    where s.url is null or not exists (select 1 from jsonb_array_elements(v_read) r where btrim(r ->> 'url') = btrim(s.url)));
  v_complete := v_resolved and v_all_read and v_missing = '[]';
  -- F-A1 (C-1): a search hit carries no applicant codes, text or attachments; only the record read in full can be reviewed in full
  if v_complete and v_record.source_key = 'grants_gov' and v_record.detail_retrieved_at is null then
    raise exception 'This review cannot be approved while official documents are missing.' using errcode = 'GR007';
  end if;

  insert into public.grant_requirement_reviews as r (owner_agency_id, opportunity_id, content_hash, sources_read, missing_sources,
    no_requirement, sentences, eligibility_text_resolved, outcome, outcome_note, deadline_at, deadline_tz, deadline_citation, reviewed_by, reviewed_at)
  values (v_agency, v_opportunity, v_record.content_hash, v_read, v_missing, v_none, v_sentences, v_resolved,
          case when v_complete then 'complete' else 'incomplete' end, nullif(btrim(p ->> 'outcome_note'), ''), (p ->> 'deadline_at')::timestamptz,
          p ->> 'deadline_tz', nullif(p -> 'deadline_citation', 'null'), v_me, now())
  on conflict (owner_agency_id, opportunity_id, content_hash) do update
    set sources_read = excluded.sources_read, missing_sources = excluded.missing_sources, no_requirement = excluded.no_requirement,
        sentences = excluded.sentences, eligibility_text_resolved = excluded.eligibility_text_resolved, outcome = excluded.outcome,
        outcome_note = excluded.outcome_note, deadline_at = excluded.deadline_at, deadline_tz = excluded.deadline_tz,
        deadline_citation = excluded.deadline_citation, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at,
        approved_by = null, approved_at = null
  returning r.id into v_id;
  perform private.audit(v_agency, null, 'grant_requirement_review.save', 'grant_requirement_review', v_id::text, null,
    jsonb_build_object('opportunity_id', v_opportunity, 'outcome', case when v_complete then 'complete' else 'incomplete' end,
                       'missing_sources', jsonb_array_length(v_missing), 'eligibility_text_resolved', v_resolved,
                       'sentences', jsonb_array_length(v_sentences)), v_me);
  return v_id;
end;
$$;

revoke execute on function public.grant_requirement_review_save(jsonb) from public, anon;
grant execute on function public.grant_requirement_review_save(jsonb) to authenticated;

-- As 20261114002210_grants_review_fix.sql; new: GR007 also for a Grants.gov record never read in full (F-A1), and the GR013 belt counts a
-- rule rejected at the same moment as the save (Minor 3: a rejection and a save in one transaction share now()). 42501 for another
-- agency's review (or none); GR004 for staff; GR013 when the record changed after the review was saved or a rule was rejected since; GR007
-- while no source was read, official documents are missing, the eligibility text is unresolved, the review is incomplete or the record was
-- never read in full; GR012 while the agency has a staff rule on the record waiting for a decision (pending, or approved for an older
-- version). Approving an approved review changes nothing. Audited.
create or replace function public.grant_requirement_review_approve(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_review public.grant_requirement_reviews;
  v_record public.grant_opportunities;
  v_me uuid := (select auth.uid());
begin
  select * into v_review from public.grant_requirement_reviews r where r.id = p_id;
  if not found or not private.is_agency_member(v_review.owner_agency_id) then
    raise exception 'review not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_review.owner_agency_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  select * into v_review from public.grant_requirement_reviews r where r.id = p_id for update;
  -- for share: the worker's upsert cannot move the version while this approval runs
  select o.* into v_record from public.grant_opportunities o where o.id = v_review.opportunity_id for share;
  if v_review.content_hash is distinct from v_record.content_hash then
    raise exception 'This grant changed after the review was saved. Save the review again before approving it.' using errcode = 'GR013';
  end if;
  if exists (select 1 from public.grant_requirements q
             where q.opportunity_id = v_review.opportunity_id and q.owner_agency_id = v_review.owner_agency_id and q.origin = 'staff'
               and q.review_state = 'rejected' and q.reviewed_at >= v_review.reviewed_at) then
    raise exception 'This grant changed after the review was saved. Save the review again before approving it.' using errcode = 'GR013';
  end if;
  if jsonb_array_length(v_review.sources_read) = 0 or v_review.missing_sources <> '[]' or not v_review.eligibility_text_resolved
     or v_review.outcome <> 'complete' or (v_record.source_key = 'grants_gov' and v_record.detail_retrieved_at is null) then
    raise exception 'This review cannot be approved while official documents are missing.' using errcode = 'GR007';
  end if;
  if exists (select 1 from public.grant_requirements q
             where q.opportunity_id = v_review.opportunity_id and q.owner_agency_id = v_review.owner_agency_id and q.origin = 'staff'
               and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from v_review.content_hash))) then
    raise exception 'Approve or reject each staff rule on this grant before approving the review.' using errcode = 'GR012';
  end if;
  if v_review.approved_at is not null then
    return;
  end if;

  update public.grant_requirement_reviews r set approved_by = v_me, approved_at = now() where r.id = p_id;
  perform private.audit(v_review.owner_agency_id, null, 'grant_requirement_review.approve', 'grant_requirement_review', p_id::text, null,
    jsonb_build_object('opportunity_id', v_review.opportunity_id, 'content_hash', v_review.content_hash), v_me);
end;
$$;

revoke execute on function public.grant_requirement_review_approve(bigint) from public, anon;
grant execute on function public.grant_requirement_review_approve(bigint) to authenticated;

-- ---------------------------------------------------------------- F-A3: every change to a grant's rules re-checks its open applications

-- private.grant_rules_recheck (20261114002000) queues private.grant_recheck_open(opportunity, agency, 'review_approved') for both.
create trigger grant_requirement_reviews_unapproved_recheck after update of approved_at on public.grant_requirement_reviews
  for each row when (old.approved_at is not null and new.approved_at is null) execute function private.grant_rules_recheck();
create trigger grant_requirements_added_recheck after insert on public.grant_requirements
  for each row when (new.origin = 'staff') execute function private.grant_rules_recheck();

-- ---------------------------------------------------------------- F-A4: the daily re-check

alter table public.grant_eligibility_checks drop constraint grant_eligibility_checks_trigger_check,
  add constraint grant_eligibility_checks_trigger_check
    check (trigger in ('manual', 'fact_change', 'opportunity_change', 'fact_expired', 'review_approved', 'scheduled'));

-- Queues the re-check ('scheduled') of each open application of an active workspace and a live client whose latest check (or, never
-- checked, whose start) is over 24 hours old, oldest first, at most p_limit, none whose grant is certainly closed (T23-c). Returns how many.
-- Time alone changes a result (a record past 72 hours without a sync, a staff grant past its re-check, a close day reached, a year in
-- business crossed, a size standard taking effect), and this also covers any trigger not yet found (final review I-1).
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
      and coalesce(k.checked_at, a.created_at) < now() - interval '24 hours'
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

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely. After the 06:00 expiry and the 07:00 syncs.
select cron.schedule('grants-recheck-daily', '0 8 * * *', 'select private.grant_rechecks_daily()');

-- As 20261114002300_grants_closed_no_recheck.sql; new: a failed 'scheduled' re-check is retried as 'scheduled'.
create or replace function private.grant_rechecks_retry() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_n int := 0;
begin
  for v in
    select a.id, a.client_id, f.trigger
    from (select (j.payload ->> 'application_id')::bigint as application_id, max(j.created_at) as failed_at,
                 (array_agg(j.payload ->> 'trigger' order by j.created_at desc))[1] as trigger
          from public.grant_jobs j
          where j.kind = 'recheck' and j.status = 'failed' and j.finished_at > now() - interval '2 days'
            and j.payload ->> 'application_id' ~ '^[0-9]{1,18}$'
          group by 1) f
    join public.grant_applications a on a.id = f.application_id
    join public.grant_workspaces w on w.id = a.workspace_id
    join public.clients c on c.id = a.client_id
    where private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
      and not exists (select 1 from public.grant_eligibility_checks k where k.application_id = a.id and k.checked_at > f.failed_at)
      and not private.grant_application_closed(a.id) -- T23-c
    order by a.id
    limit 500
  loop
    perform private.grant_recheck_enqueue(v.id, v.client_id,
      case when v.trigger in ('manual', 'fact_change', 'opportunity_change', 'fact_expired', 'review_approved', 'scheduled') then v.trigger
           else 'fact_change' end);
    v_n := v_n + 1;
  end loop;

  for v in
    select f.opportunity_id
    from (select (j.payload ->> 'opportunity_id')::bigint as opportunity_id, max(j.created_at) as failed_at
          from public.grant_jobs j
          where j.kind = 'recheck' and j.status = 'failed' and j.client_id is null and j.finished_at > now() - interval '2 days'
            and j.payload ->> 'opportunity_id' ~ '^[0-9]{1,18}$'
          group by 1) f
    where exists (select 1 from public.grant_opportunities o where o.id = f.opportunity_id)
      and not exists (select 1 from public.grant_jobs d where d.kind = 'recheck' and d.dedupe_key = 'recheck:' || f.opportunity_id
                        and d.status <> 'failed' and d.created_at > f.failed_at)
    order by f.opportunity_id
    limit 500
  loop
    perform private.grant_job_enqueue('recheck', jsonb_build_object('opportunity_id', v.opportunity_id), null, 'recheck:' || v.opportunity_id, now());
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.grant_rechecks_retry() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- F-A7 and the unique staff rule

-- a program's own size standard says whether affiliates count, with no default (the SBA's always counts them: the engine)
alter table public.grant_requirements add constraint grant_requirements_size_affiliates_check
  check (kind <> 'small_business_size' or rule ->> 'standard' is distinct from 'program' or jsonb_typeof(rule -> 'include_affiliates') is not distinct from 'boolean');

-- a staff rule once: two saves of the same review never add it twice (a rejected one can be added again, as a new rule); the quote and the
-- parameters by their hash, as a quote may be longer than an index entry
create unique index grant_requirements_staff_rule_key on public.grant_requirements (opportunity_id, owner_agency_id, kind, md5(requirement_text), md5(rule::text))
  where origin = 'staff' and review_state <> 'rejected';
