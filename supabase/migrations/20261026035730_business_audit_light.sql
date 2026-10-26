-- Task R6a-3 (lead engine spec, Ruling EN414; EN428 C2, C22, C28): the light audit and the finding contract v2.
--  * business_audits.mode: 'full' (the default: every audit before this one, and every audit a person starts) or 'light'. A light audit has
--    exactly the 7 automated checks the lead engine needs (speed, search, booking, tools, offers, basics, industry; LIGHT_CHECKS in
--    src/lib/business-audit/checks.ts), makes no person task and ends in its own status, never review or done: auto_done, or auto_failed
--    with its reason (business_audits.reason_code) when none of its checks could be done (the site could not be read) or a person's full
--    audit of the company stopped it (FULL_AUDIT_STARTED). So it has no review, no frozen report and no printed report (a table check says
--    so), and people add nothing to it (business_audit_open).
--  * Fix round 1 (EN440; review I1, m1 to m5): the worker claims a person's (full) audits before the engine's light ones
--    (business_audit_claim); a person's start stops a running light audit of the company instead of answering BA004; the deletion log
--    records the mode, and BA003 counts deleted full audits only.
--  * business_audit_findings.origin: 'automatic' (the worker's) or 'person' (a person's: Not on Google, the person checks). The rows kept
--    from before are classified by where they came from: the person checks (response, reviews, ads), Not on Google (profile), the social
--    check's person finding and the test call's after-hours gap under booking.
--  * AUDIT_LIGHT_MONTHLY_CAP: 1,000 light audits a calendar month (UTC) per agency (BA008); they do not count against the 200 full ones
--    (BA003). BA001, BA002 and BA004 apply to both.
--  * EN428 C2: the service role cannot pass private.require_client_access (20261009064258_client_assignments.sql), so each function has one
--    private implementation and thin entry points:
--      - private.business_audit_start_impl; the people's business_audit_start (require_client_access first, as before), and the service
--        role's business_audit_light_start and business_audit_reply_start (EN428 C28: a full audit for a positive reply, its person tasks
--        the run owner's and marked optional; the owner must reach the client);
--      - private.business_audit_findings_v2, the contract v2 (EN414 point 4), for the service role's
--        business_audit_findings_v2_for_worker: the open gaps of the newest reviewed audit and of the newest auto_done light audit when no
--        reviewed audit started after it, one row per key (the newest), never a key a person dismissed on a reviewed audit of the company,
--        with each row's mode, origin and audit status. Version 1 (business_audit_findings_for_company: reviewed audits only, every
--        reviewed gap) is not touched.
-- Re-created from their newest bodies, grants restated, no overloads: business_audit_start (20261024153716_business_audit_usage.sql),
-- business_audit_check_save (20261024203747_business_audit_check_save_person_gaps.sql), business_audit_findings_replace
-- (20261024192246_business_audit_person_finding_checks.sql), business_audit_claim (20261024013922_business_audit_claim_skip_locked.sql),
-- business_audit_delete (20261024011745_business_audit_cap_counts_deleted.sql), private.business_audit_open
-- (20261024010200_business_audit_functions.sql) and private.business_audit_settle (20261024010300_business_audit_worker.sql).

-- ---------------------------------------------------------------- columns

alter table public.business_audits
  add column mode text not null default 'full' check (mode in ('full', 'light')),
  add column tasks_optional boolean not null default false, -- EN428 C28: a reply-started audit's person tasks are offered, not required
  add column reason_code text check (reason_code ~ '^[A-Z][A-Z0-9_]{2,39}$'), -- why a light audit ended auto_failed: a code, never a message
  drop constraint business_audits_status_check,
  add constraint business_audits_status_check check (status in ('running', 'review', 'done', 'failed', 'auto_done', 'auto_failed')),
  -- a light audit is never reviewed, frozen or printed; only a light audit ends auto_done or auto_failed, and only auto_failed has a reason
  add constraint business_audits_mode_status_check check (
    (case mode when 'light' then status in ('running', 'auto_done', 'auto_failed') and report is null and reviewed_at is null
               else status not in ('auto_done', 'auto_failed') end)
    and (reason_code is null or status = 'auto_failed'));

alter table public.business_audit_findings add column origin text not null default 'automatic' check (origin in ('automatic', 'person'));
update public.business_audit_findings f set origin = 'person'
where f.check_key in ('response', 'reviews', 'ads', 'profile', 'competitors')
   or (f.check_key = 'social' and f.key <> 'no_social_links')
   or (f.check_key = 'booking' and f.key = 'after_hours_not_answered');

-- ---------------------------------------------------------------- the worker's side

-- An audit with no check queued or running moves on: a full one to review; a light one to auto_done, or to auto_failed when none of its
-- checks was done (the site could not be read: review m3), with the site read's reason (the search check's), else the first check's.
create or replace function private.business_audit_settle(p_client_id bigint, p_audit_id bigint) returns void
language sql security definer set search_path = ''
as $$
  with outcome as (
    select exists (select 1 from public.business_audit_checks k where k.audit_id = p_audit_id and k.status = 'done') as any_done,
           (select k.reason_code from public.business_audit_checks k where k.audit_id = p_audit_id and k.reason_code is not null
            order by k.check_key = 'search' desc, k.id limit 1) as reason
  )
  update public.business_audits a
  set status = case when a.mode = 'full' then 'review' when o.any_done then 'auto_done' else 'auto_failed' end,
      reason_code = case when a.mode = 'light' and not o.any_done then coalesce(o.reason, 'NO_CHECK_DONE') end
  from outcome o
  where a.id = p_audit_id and a.client_id = p_client_id and a.status = 'running'
    and not exists (select 1 from public.business_audit_checks k where k.audit_id = p_audit_id and k.status in ('queued', 'running'));
$$;
revoke execute on function private.business_audit_settle(bigint, bigint) from public, anon, authenticated, service_role;

-- New (review I1): a person's (full) audits are picked before the lead engine's light ones, oldest first within each, so a light day's
-- queue never delays a person's audit. Otherwise its newest body (20261024013922), grants restated.
create or replace function public.business_audit_claim(p_keys text[], p_audits int)
returns table (id bigint, client_id bigint, audit_id bigint, check_key text, locked_until timestamptz, url text, pack_key text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  r record;
  v_audits bigint[];
begin
  with lost as (
    select k.id from public.business_audit_checks k
    where k.status = 'running' and k.locked_until < now() and k.attempts >= 2
    order by k.id
    for update of k skip locked
  ), failed as (
    update public.business_audit_checks k set status = 'failed', reason_code = 'CHECK_LOST', locked_until = null
    from lost l where k.id = l.id
    returning k.audit_id
  )
  select coalesce(array_agg(f.audit_id), '{}') into v_audits from failed f;

  -- the opt-out list, read again: the audit's host in lower case without www., as business_audit_start reads it
  with opted as (
    select k.id from public.business_audit_checks k
    join public.business_audits a on a.id = k.audit_id
    join public.clients c on c.id = k.client_id
    where k.check_key = any (p_keys)
      and (k.status = 'queued' or k.status = 'running')
      and (k.locked_until is null or k.locked_until < now())
      and exists (select 1 from public.business_audit_optouts o,
                    lateral (select regexp_replace(rtrim(substring(lower(a.url) from '^https?://([a-z0-9.-]+)'), '.'), '^www\.', '') as host) h
                  where o.agency_id = c.agency_id and (h.host = o.domain or h.host like ('%.' || o.domain)))
    order by k.id
    for update of k skip locked
  ), skipped as (
    update public.business_audit_checks k set status = 'skipped', reason_code = 'OPTED_OUT', locked_until = null
    from opted o where k.id = o.id
    returning k.audit_id
  )
  select v_audits || coalesce(array_agg(s.audit_id), '{}') into v_audits from skipped s;

  for r in select a.client_id, a.id from public.business_audits a where a.id = any (v_audits) order by a.id loop
    perform private.business_audit_settle(r.client_id, r.id);
  end loop;

  -- ponytail: every due row of these keys is locked to pick the audits; a few hundred audits a month keeps that small. Pick the audits in
  -- a subquery first if the queue ever holds thousands.
  return query
  with due as (
    select k.id, k.audit_id, a.mode
    from public.business_audit_checks k
    join public.business_audits a on a.id = k.audit_id
    join public.clients c on c.id = k.client_id
    join public.agencies g on g.id = c.agency_id
    where k.check_key = any (p_keys)
      and (k.status = 'queued' or k.status = 'running')
      and (k.locked_until is null or k.locked_until < now())
      and c.deleted_at is null and not g.is_demo
    order by k.id
    for update of k skip locked
  ),
  picked as (
    select d.audit_id from due d group by d.audit_id, d.mode order by (d.mode = 'full') desc, min(d.id) limit greatest(coalesce(p_audits, 0), 0)
  )
  update public.business_audit_checks k
  set status = 'running', locked_until = now() + interval '150 seconds', attempts = k.attempts + 1
  from due d, public.business_audits a
  where k.id = d.id and d.audit_id in (select p.audit_id from picked p) and a.id = k.audit_id
  returning k.id, k.client_id, k.audit_id, k.check_key, k.locked_until, a.url, a.pack_key;
end;
$$;
revoke execute on function public.business_audit_claim(text[], int) from public, anon, authenticated;
grant execute on function public.business_audit_claim(text[], int) to service_role;

-- New: its findings are automatic; a light audit makes no test-text task; a reply-started audit's is marked optional.
create or replace function public.business_audit_check_save(p_client_id bigint, p_check_id bigint, p_lock timestamptz, p_status text, p_reason_code text,
                                                 p_result jsonb, p_cost_microcents bigint, p_evidence jsonb, p_findings jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_check public.business_audit_checks;
  v_audit public.business_audits;
  v_status text := p_status;
  v_cost bigint := greatest(coalesce(p_cost_microcents, 0), 0);
  v_ids bigint[] := '{}';
  v_id bigint;
  v_e jsonb;
  v_title text;
begin
  select * into v_check from public.business_audit_checks k where k.id = p_check_id and k.client_id = p_client_id for update;
  if not found or v_check.status <> 'running' or v_check.locked_until is distinct from p_lock then
    return; -- another run holds it, or it is gone (R44)
  end if;
  if p_status is null or p_status not in ('done', 'skipped', 'failed', 'person') then
    raise exception 'unknown check status' using errcode = '22023';
  end if;
  -- the audit's row is locked, so the saves of its checks take turns and the last one sees the others done (the move to review)
  select * into v_audit from public.business_audits a where a.id = v_check.audit_id and a.client_id = p_client_id for update;
  if p_status = 'failed' and v_check.attempts < 2 then
    v_status := 'queued'; -- tried once more
  end if;

  if v_status in ('done', 'person') then
    for v_e in select e from jsonb_array_elements(coalesce(p_evidence, '[]')) e loop
      insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, url, pages, fields, captured_at, quote, content_sha256, storage_path, note)
      values (p_client_id, v_check.audit_id, v_check.check_key, v_e ->> 'kind', v_e ->> 'url',
              case when jsonb_typeof(v_e -> 'pages') = 'array' then array(select jsonb_array_elements_text(v_e -> 'pages')) end,
              case when jsonb_typeof(v_e -> 'fields') = 'array' then array(select jsonb_array_elements_text(v_e -> 'fields')) end,
              (v_e ->> 'captured_at')::timestamptz, v_e ->> 'quote', decode(v_e ->> 'sha256', 'hex'), v_e ->> 'storage_path', v_e ->> 'note')
      returning id into v_id;
      v_ids := v_ids || v_id;
    end loop;
    -- the worker replaces only the findings it makes: a person's gap stored under this check (the after-hours call under booking,
    -- business_audit_findings_replace's v_person_booking) is never removed by a check save (fix round 2, R-I1)
    delete from public.business_audit_findings f
    where f.client_id = p_client_id and f.audit_id = v_check.audit_id and f.check_key = v_check.check_key and f.status = 'open'
      and not (v_check.check_key = 'booking' and f.key = any (array['after_hours_not_answered']));
    insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, values, tool, evidence_ids,
                                                measured_at, origin)
    select p_client_id, v_check.audit_id, v_audit.company_id, v_check.check_key, f ->> 'key', f ->> 'kind', (f ->> 'severity')::smallint, f ->> 'sentence',
           coalesce(f -> 'values', '[]'), nullif(f -> 'tool', 'null'::jsonb),
           array(select v_ids[i::int + 1] from jsonb_array_elements_text(coalesce(f -> 'evidence', '[]')) i), (f ->> 'measured_at')::timestamptz, 'automatic'
    from jsonb_array_elements(coalesce(p_findings, '[]')) f
    where not exists (select 1 from public.business_audit_findings d
                      where d.client_id = p_client_id and d.audit_id = v_check.audit_id and d.check_key = v_check.check_key and d.status = 'dismissed'
                        and d.key = f ->> 'key' and d.sentence = f ->> 'sentence');
  end if;

  update public.business_audit_checks k
  set status = v_status, reason_code = p_reason_code, result = coalesce(p_result, '{}'), locked_until = null, cost_microcents = k.cost_microcents + v_cost
  where k.id = p_check_id;
  if v_cost > 0 then
    update public.business_audits a set cost_microcents = a.cost_microcents + v_cost where a.id = v_check.audit_id;
  end if;

  -- spec §4.3: pages that show texting (an sms: link or texting words) get a test text, once, from the person who started the audit; never
  -- for a light audit (no person tasks, EN414)
  if v_audit.mode = 'full' and v_check.check_key = 'booking' and v_status = 'done' and jsonb_typeof(p_result -> 'texting') = 'boolean'
     and (p_result ->> 'texting')::boolean then
    select format('Audit%s: send a test text (%s)', case when v_audit.tasks_optional then ' (optional)' else '' end, left(c.name, 80)) into v_title
    from public.companies c where c.id = v_audit.company_id;
    insert into public.tasks (client_id, opportunity_id, title, due_at, assignee_user_id)
    select p_client_id, v_audit.opportunity_id, v_title, now(), v_audit.requested_by
    where not exists (select 1 from public.tasks t
                      where t.client_id = p_client_id and t.title = v_title and t.opportunity_id is not distinct from v_audit.opportunity_id);
  end if;
  perform private.business_audit_settle(p_client_id, v_check.audit_id);
end;
$$;
revoke execute on function public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------- people's additions

-- An audit of this client that people may still add to (a full one, running or in review), else 22023. New: never a light audit.
create or replace function private.business_audit_open(p_client_id bigint, p_audit_id bigint) returns public.business_audits
language plpgsql stable security definer set search_path = ''
as $$
declare
  v public.business_audits;
begin
  select * into v from public.business_audits a where a.id = p_audit_id and a.client_id = p_client_id;
  if not found then
    raise exception 'Audit not found.' using errcode = '22023';
  end if;
  if v.mode = 'light' then
    raise exception 'A light check takes no additions; run a full check.' using errcode = '22023';
  end if;
  if v.status not in ('running', 'review') then
    raise exception 'This audit is reviewed; start a new one.' using errcode = '22023';
  end if;
  return v;
end;
$$;
revoke execute on function private.business_audit_open(bigint, bigint) from public, anon, authenticated, service_role;

-- New: a person check's findings are person findings.
create or replace function public.business_audit_findings_replace(p_client_id bigint, p_audit_id bigint, p_check_key text, p_findings jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.business_audits;
  -- the booking check's gaps that come from the test calls (people.ts: after_hours_not_answered)
  v_person_booking constant text[] := array['after_hours_not_answered'];
  v_checks text[];
begin
  v := private.business_audit_open(p_client_id, p_audit_id);
  if p_check_key is null or p_check_key not in ('response', 'reviews', 'ads', 'social') then
    raise exception 'Only the person checks take findings from people.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_findings) is distinct from 'array' or jsonb_array_length(p_findings) > 20 then
    raise exception 'Send at most 20 findings.' using errcode = '22023';
  end if;
  v_checks := case when p_check_key = 'response' then array['response', 'booking'] else array[p_check_key] end;
  if exists (select 1 from jsonb_array_elements(p_findings) f
             where coalesce(f ->> 'check_key', p_check_key) <> all (v_checks)
                or (coalesce(f ->> 'check_key', p_check_key) = 'booking' and (f ->> 'key') <> all (v_person_booking))) then
    raise exception 'A person check stores findings under its own check only.' using errcode = '22023';
  end if;
  delete from public.business_audit_findings f
  where f.client_id = p_client_id and f.audit_id = p_audit_id and f.status = 'open'
    and (f.check_key = p_check_key or (p_check_key = 'response' and f.check_key = 'booking' and f.key = any (v_person_booking)));
  insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, values, evidence_ids, measured_at, origin)
  select p_client_id, p_audit_id, v.company_id, coalesce(f ->> 'check_key', p_check_key), f ->> 'key', f ->> 'kind', (f ->> 'severity')::smallint, f ->> 'sentence',
         coalesce(f -> 'values', '[]'), coalesce(array(select e::bigint from jsonb_array_elements_text(f -> 'evidence_ids') e), '{}'),
         (f ->> 'measured_at')::timestamptz, 'person'
  from jsonb_array_elements(p_findings) f
  where not exists (select 1 from public.business_audit_findings d
                    where d.client_id = p_client_id and d.audit_id = p_audit_id and d.check_key = coalesce(f ->> 'check_key', p_check_key) and d.status = 'dismissed'
                      and d.key = f ->> 'key' and d.sentence = f ->> 'sentence');
  update public.business_audit_checks k set status = 'done', reason_code = null
  where k.client_id = p_client_id and k.audit_id = p_audit_id and k.check_key = p_check_key and k.status = 'person'
    and case p_check_key
          when 'response' then exists (select 1 from public.business_audit_tests t where t.client_id = p_client_id and t.audit_id = p_audit_id)
          else exists (select 1 from public.business_audit_observations o
                       where o.client_id = p_client_id and o.audit_id = p_audit_id and o.check_key = p_check_key)
        end;
end;
$$;
revoke execute on function public.business_audit_findings_replace(bigint, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.business_audit_findings_replace(bigint, bigint, text, jsonb) to service_role;

-- ---------------------------------------------------------------- the start

-- The body of business_audit_start (20261024153716) with the caller's access check moved to the entry points; the caller is p_user_id
-- (null for the lead engine's light audits). New: p_mode ('full' or 'light': its 7 checks, BA008 for its own monthly cap, no person
-- task, no evidence or finding of a person, no deal note; a demo agency's ends auto_done at once), and p_tasks_optional (EN428 C28).
-- Not a definer: only the entry points (definers) call it.
-- ponytail: a deleted audit's log row keeps only when it started, so a deleted light audit (people never see one; only the API reaches
-- it) still counts against the 200 full audits; add its mode to the log row if that ever matters.
create function private.business_audit_start_impl(p_client_id bigint, p_url text, p_company_id bigint, p_company_name text, p_opportunity_id bigint,
                                                  p_pack_key text, p_place_id text, p_city text, p_not_on_google boolean, p_mode text, p_user_id uuid,
                                                  p_tasks_optional boolean) returns bigint
language plpgsql set search_path = ''
as $$
declare
  v_client public.clients;
  v_demo boolean;
  v_host text;
  v_company_id bigint := p_company_id;
  v_company text;
  v_contact_id bigint;
  v_place text := nullif(btrim(coalesce(p_place_id, '')), '');
  v_city text := nullif(btrim(coalesce(p_city, '')), '');
  v_not_on_google boolean := coalesce(p_not_on_google, false);
  v_light boolean := p_mode = 'light';
  v_task text := case when coalesce(p_tasks_optional, false) then 'Audit (optional): %s (%s)' else 'Audit: %s (%s)' end;
  v_tz text;
  v_after_hours timestamptz;
  v_id bigint;
  v_evidence bigint;
begin
  if p_mode is null or p_mode not in ('full', 'light') then
    raise exception 'unknown audit mode' using errcode = '22023';
  end if;
  select * into v_client from public.clients c where c.id = p_client_id;
  if v_client.pack_key is distinct from 'ai-agency'
     or not coalesce((select p.internal from public.client_plans p where p.client_id = p_client_id), false) then
    raise exception 'Audits run in the agency''s own account.' using errcode = 'BA001';
  end if;
  -- the host, lower case, without www. (the action sends a normalised address; this guards the database itself)
  v_host := substring(lower(coalesce(p_url, '')) from '^https?://([a-z0-9.-]+)(?::[0-9]{1,5})?(?:[/?#]|$)');
  if v_host is null or position('.' in v_host) = 0 or length(p_url) > 2048 then
    raise exception 'Enter the website address, like https://example.com' using errcode = '22023';
  end if;
  v_host := regexp_replace(rtrim(v_host, '.'), '^www\.', '');
  if v_place is not null and v_not_on_google then
    raise exception 'Choose a Google listing or Not on Google, not both.' using errcode = '22023';
  end if;
  if char_length(v_city) > 100 then
    raise exception 'Enter the city in 100 characters or fewer.' using errcode = '22023';
  end if;
  -- one start at a time per agency, so the monthly count and the company lookup see each other
  perform pg_advisory_xact_lock(hashtextextended('business_audit_start:' || v_client.agency_id, 0));
  if exists (select 1 from public.business_audit_optouts o
             where o.agency_id = v_client.agency_id and (v_host = o.domain or v_host like ('%.' || o.domain))) then
    raise exception 'This site asked not to be read.' using errcode = 'BA002';
  end if;
  if v_light then
    -- AUDIT_LIGHT_MONTHLY_CAP: 1,000 light audits started this calendar month (UTC) across the agency's clients
    if (select count(*) from public.business_audits a join public.clients c on c.id = a.client_id
        where c.agency_id = v_client.agency_id and a.mode = 'light' and a.started_at >= date_trunc('month', now(), 'UTC')) >= 1000 then
      raise exception 'This month''s light check limit is reached.' using errcode = 'BA008';
    end if;
  -- AUDIT_MONTHLY_CAP: 200 full audits started this calendar month (UTC) across the agency's clients, the deleted ones too (their audit-log
  -- rows; a row logged before the mode was recorded is a full audit's)
  elsif (select count(*) from public.business_audits a join public.clients c on c.id = a.client_id
         where c.agency_id = v_client.agency_id and a.mode = 'full' and a.started_at >= date_trunc('month', now(), 'UTC'))
        + (select count(*) from public.audit_log l
           where l.agency_id = v_client.agency_id and l.action = 'business_audit.deleted' and l.created_at >= date_trunc('month', now(), 'UTC')
             and (l.before ->> 'started_at')::timestamptz >= date_trunc('month', now(), 'UTC')
             and (l.before ->> 'mode') is distinct from 'light') >= 200 then
    raise exception 'This month''s audit limit is reached.' using errcode = 'BA003';
  end if;

  -- the company: the one given, else this client's company with that domain, else a new one
  if v_company_id is not null then
    select c.name into v_company from public.companies c where c.id = v_company_id and c.client_id = p_client_id;
    if not found then
      raise exception 'Company not found.' using errcode = '23503';
    end if;
  else
    select c.id, c.name into v_company_id, v_company from public.companies c
    where c.client_id = p_client_id and regexp_replace(rtrim(lower(c.domain), '.'), '^www\.', '') = v_host order by c.id limit 1;
    if v_company_id is null then
      v_company := btrim(coalesce(p_company_name, ''));
      if v_company = '' or char_length(v_company) > 200 then
        raise exception 'Enter the business name.' using errcode = '22023';
      end if;
      insert into public.companies (client_id, name, domain) values (p_client_id, v_company, v_host) returning id into v_company_id;
    end if;
  end if;
  if p_opportunity_id is not null then
    select o.contact_id into v_contact_id from public.opportunities o where o.id = p_opportunity_id and o.client_id = p_client_id;
    if not found then
      raise exception 'Deal not found.' using errcode = '23503';
    end if;
  end if;

  -- a person's full audit is never blocked by the lead engine's light one (review m5): a running light audit of the company stops, and its
  -- checks are skipped, so the worker neither claims nor saves them (check_save keeps only a running check's result)
  if not v_light then
    with stopped as (
      update public.business_audits a set status = 'auto_failed', reason_code = 'FULL_AUDIT_STARTED'
      where a.client_id = p_client_id and a.company_id = v_company_id and a.mode = 'light' and a.status = 'running'
      returning a.id
    )
    update public.business_audit_checks k set status = 'skipped', reason_code = 'FULL_AUDIT_STARTED', locked_until = null
    from stopped s where k.audit_id = s.id and k.status in ('queued', 'running');
  end if;

  v_demo := coalesce((select g.is_demo from public.agencies g where g.id = v_client.agency_id), false);
  begin
    insert into public.business_audits (client_id, company_id, opportunity_id, url, pack_key, place_id, city, status, requested_by, mode, tasks_optional)
    values (p_client_id, v_company_id, p_opportunity_id, p_url, nullif(p_pack_key, ''), v_place, v_city,
            case when not v_demo then 'running' when v_light then 'auto_done' else 'review' end, p_user_id, p_mode, coalesce(p_tasks_optional, false))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'An audit of this business is still running.' using errcode = 'BA004';
  end;

  -- the 14 checks (CHECK_KEYS), or a light audit's 7 (LIGHT_CHECKS): the automated ones queued for the worker, the person ones waiting,
  -- the live Google ones done (read when the page shows them) or skipped with no listing chosen; "Not on Google" makes the profile check
  -- done with its lack (below)
  insert into public.business_audit_checks (client_id, audit_id, check_key, status, reason_code)
  select p_client_id, v_id, k.key,
         case when k.key in ('response', 'ads') then 'person'
              when k.key = 'reviews' then case when v_place is null then 'skipped' else 'person' end
              when k.key = 'profile' and v_not_on_google then 'done'
              when k.key in ('profile', 'competitors') then case when v_place is null then 'skipped' else 'done' end
              when v_demo then 'skipped'
              else 'queued' end,
         case when k.key in ('response', 'ads') then null
              when k.key = 'reviews' then case when v_place is null then 'NO_PLACE' end
              when k.key = 'profile' and v_not_on_google then null
              when k.key in ('profile', 'competitors') then case when v_place is null then 'NO_PLACE' else 'LIVE' end
              when v_demo then 'DEMO' end
  from unnest(case when v_light then array['speed', 'search', 'booking', 'tools', 'offers', 'basics', 'industry']
                   else array['speed', 'search', 'answers', 'booking', 'response', 'reviews', 'profile', 'ads', 'social', 'competitors', 'tools', 'offers',
                              'basics', 'industry'] end) k (key);
  if v_light then
    return v_id; -- automated checks only: no person evidence, finding, task or deal note
  end if;

  v_tz := coalesce(nullif(v_client.timezone, ''), 'UTC');
  -- "Not on Google": the person searched Google Maps and found no listing (spec §5.7); a fixed sentence, never the person's words
  if v_not_on_google then
    insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, captured_at, note, recorded_by)
    values (p_client_id, v_id, 'profile', 'person', now(), 'Searched Google Maps for the business: no listing found', p_user_id)
    returning id into v_evidence;
    insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at, origin)
    values (p_client_id, v_id, v_company_id, 'profile', 'profile_not_found', 'lack', 2,
            format('We did not find your business on Google Maps when we searched on %s.', to_char((now() at time zone v_tz)::date, 'Mon FMDD, YYYY')),
            array[v_evidence], now(), 'person');
  end if;

  -- the person tasks (spec §4.3), the caller's, on the deal; AFTER_HOURS_CALL_LOCAL: the next 7:30 pm in the account's time zone [A]
  v_after_hours := ((now() at time zone v_tz)::date + time '19:30') at time zone v_tz;
  if v_after_hours <= now() then
    v_after_hours := ((now() at time zone v_tz)::date + 1 + time '19:30') at time zone v_tz; -- past it today: tomorrow's
  end if;
  v_company := left(v_company, 80);
  insert into public.tasks (client_id, opportunity_id, title, due_at, assignee_user_id)
  select p_client_id, p_opportunity_id, format(v_task, t.what, v_company), t.due, p_user_id
  from (values ('place a test call in business hours', now()),
               ('place a test call after hours', v_after_hours),
               ('check the Google reviews and replies', now()),
               ('check the ad libraries', now()),
               ('check the social profiles', now())) t (what, due)
  where t.what <> 'check the Google reviews and replies' or v_place is not null;

  if p_opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (p_client_id, v_contact_id, p_opportunity_id, 'system', jsonb_build_object('text', 'Audit started'), p_user_id);
  end if;
  return v_id;
end;
$$;
revoke execute on function private.business_audit_start_impl(bigint, text, bigint, text, bigint, text, text, text, boolean, text, uuid, boolean)
  from public, anon, authenticated, service_role;

-- The people's start: a member who reaches the client (require_client_access: membership, then aal2) starts a full audit, as before.
create or replace function public.business_audit_start(p_client_id bigint, p_url text, p_company_id bigint, p_company_name text, p_opportunity_id bigint,
                                                       p_pack_key text, p_place_id text, p_city text, p_not_on_google boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  return private.business_audit_start_impl(p_client_id, p_url, p_company_id, p_company_name, p_opportunity_id, p_pack_key, p_place_id, p_city,
                                           p_not_on_google, 'full', (select auth.uid()), false);
end;
$$;
revoke execute on function public.business_audit_start(bigint, text, bigint, text, bigint, text, text, text, boolean) from public, anon;
grant execute on function public.business_audit_start(bigint, text, bigint, text, bigint, text, text, text, boolean) to authenticated;

-- The lead engine's light audit of a company's site (the service role, through scopedDb for Trifecta's own account).
create function public.business_audit_light_start(p_client_id bigint, p_company_id bigint, p_url text, p_pack_key text) returns bigint
language plpgsql security definer set search_path = ''
as $$
begin
  return private.business_audit_start_impl(p_client_id, p_url, p_company_id, null, null, p_pack_key, null, null, false, 'light', null, false);
end;
$$;
revoke execute on function public.business_audit_light_start(bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.business_audit_light_start(bigint, bigint, text, text) to service_role;

-- A full audit for a positive reply (EN414 point 7; EN428 C28): the company's site, industry and city from its newest audit (else its
-- domain), requested by the run owner, who must reach the client (private.client_ids_of, as business_audit_review), else 42501; its person
-- tasks are the owner's and marked optional.
create function public.business_audit_reply_start(p_client_id bigint, p_company_id bigint, p_owner_user_id uuid) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_pack text;
  v_city text;
begin
  if p_owner_user_id is null or p_client_id not in (select private.client_ids_of(p_owner_user_id)) then
    raise exception 'You do not have access to this client.' using errcode = '42501';
  end if;
  select a.url, a.pack_key, a.city into v_url, v_pack, v_city from public.business_audits a
  where a.client_id = p_client_id and a.company_id = p_company_id order by a.started_at desc, a.id desc limit 1;
  if v_url is null then
    select 'https://' || c.domain into v_url from public.companies c where c.id = p_company_id and c.client_id = p_client_id;
  end if;
  return private.business_audit_start_impl(p_client_id, v_url, p_company_id, null, null, v_pack, null, v_city, false, 'full', p_owner_user_id, true);
end;
$$;
revoke execute on function public.business_audit_reply_start(bigint, bigint, uuid) from public, anon, authenticated;
grant execute on function public.business_audit_reply_start(bigint, bigint, uuid) to service_role;

-- Owners and admins (CR007), as before (20261024011745). New (review m4): the log row also keeps the audit's mode, so BA003 and the cost
-- panel count a deleted full audit only.
create or replace function public.business_audit_delete(p_client_id bigint, p_audit_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_started timestamptz;
  v_mode text;
begin
  perform private.require_client_admin(p_client_id);
  delete from public.business_audits a where a.id = p_audit_id and a.client_id = p_client_id returning a.started_at, a.mode into v_started, v_mode;
  if found then
    perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'business_audit.deleted', 'business_audit',
                          p_audit_id::text, jsonb_build_object('started_at', v_started, 'mode', v_mode), null, (select auth.uid()));
  end if;
end;
$$;
revoke execute on function public.business_audit_delete(bigint, bigint) from public, anon;
grant execute on function public.business_audit_delete(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- the finding contract

-- Version 2 (EN414 point 4): the open gaps of the company's newest reviewed audit (version 1's choice of audit), and those of its newest
-- auto_done light audit when no reviewed audit started after it (an auto_failed one read nothing, so it is skipped), each with its audit's
-- mode and status and its own origin. Fix round 1 (review m2): one row per key, the newest (measured_at, then id), and never a key a person
-- dismissed on any reviewed audit of the company, so a light re-check never undoes a person's dismissal. `stale`: measured more than 30
-- days ago (FINDING_RECHECK_DAYS). Not a definer: only the entry point (a definer) calls it. Version 1 (business_audit_findings_for_company)
-- is not touched: the reviewed audit's open gaps, every one.
create function private.business_audit_findings_v2(p_client_id bigint, p_company_id bigint)
returns table (v smallint, id bigint, kind text, severity smallint, measured_at timestamptz, evidence_ids bigint[], sentence text, key text, check_key text,
               audit_id bigint, stale boolean, mode text, origin text, status text)
language sql stable set search_path = ''
as $$
  with reviewed as (
    select a.id from public.business_audits a
    where a.client_id = p_client_id and a.company_id = p_company_id and a.status = 'done'
    order by a.reviewed_at desc, a.id desc limit 1
  ), light as (
    select a.id from public.business_audits a
    where a.client_id = p_client_id and a.company_id = p_company_id and a.status = 'auto_done'
      and not exists (select 1 from public.business_audits r
                      where r.client_id = p_client_id and r.company_id = p_company_id and r.status = 'done' and (r.started_at, r.id) > (a.started_at, a.id))
    order by a.started_at desc, a.id desc limit 1
  ), newest as (
    select distinct on (f.key) f.id, f.kind, f.severity, f.measured_at, f.evidence_ids, f.sentence, f.key, f.check_key, f.audit_id, a.mode, f.origin, a.status
    from public.business_audit_findings f join public.business_audits a on a.id = f.audit_id
    where f.client_id = p_client_id and f.kind = 'lack' and f.status = 'open'
      and f.audit_id in (select r.id from reviewed r union all select l.id from light l)
      and not exists (select 1 from public.business_audit_findings d join public.business_audits r on r.id = d.audit_id
                      where d.client_id = p_client_id and d.company_id = p_company_id and d.status = 'dismissed' and d.key = f.key and r.status = 'done')
    order by f.key, f.measured_at desc, f.id desc
  )
  select 2::smallint, n.id, n.kind, n.severity, n.measured_at, n.evidence_ids, n.sentence, n.key, n.check_key, n.audit_id,
         n.measured_at < now() - interval '30 days', n.mode, n.origin, n.status
  from newest n
  order by n.severity desc, n.id;
$$;
revoke execute on function private.business_audit_findings_v2(bigint, bigint) from public, anon, authenticated, service_role;

-- Version 2 for the lead engine (the service role, through scopedDb for Trifecta's own account).
create function public.business_audit_findings_v2_for_worker(p_client_id bigint, p_company_id bigint)
returns table (v smallint, id bigint, kind text, severity smallint, measured_at timestamptz, evidence_ids bigint[], sentence text, key text, check_key text,
               audit_id bigint, stale boolean, mode text, origin text, status text)
language sql stable security definer set search_path = ''
as $$
  select * from private.business_audit_findings_v2(p_client_id, p_company_id);
$$;
revoke execute on function public.business_audit_findings_v2_for_worker(bigint, bigint) from public, anon, authenticated;
grant execute on function public.business_audit_findings_v2_for_worker(bigint, bigint) to service_role;
