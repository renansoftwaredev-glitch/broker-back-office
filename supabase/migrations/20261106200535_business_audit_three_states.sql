-- Task AU-1 (audit upgrade spec revision 4, §5.6, §7.1, §7.4, §8, §13; Ruling EN624): three states per item and the person's 1-minute check.
--  * business_audit_findings.kind gains 'unsure' (the reader could not answer: "Still to check" on every screen). Found is 'ok', Gap is
--    'lack' as before, each on the item's lack key, so every reader that filters kind = 'lack' (the finding contract v1 and v2, the proposal,
--    the deal timeline) is unchanged.
--  * BA014: an ok or unsure row needs evidence of its own audit, as a lack does (BA005, kept); the evidence trigger says which.
--  * Fix round 1 (EN628, I2): every ok row keeps the severity of the lack it stands for, as an unsure row does, so a Found a person turns into
--    a gap ("It is not there") ranks like that gap in the report and in contract v2; no answer changes a finding's severity.
--  * business_audits.reader: 1 (today's page and report) or 2 (the walk-through), default 1 for every audit, old and new, until AU-7's own
--    migration switches the default (R-I1). Only reader 2 audits get the speed save's still-to-check step, the confirm task and the person's
--    answer.
--  * business_audit_findings.met_by: 'booking' on a twin signal row (private.business_audit_booking_twins(), the packs' met_by: "booking")
--    whose state comes from book online; null when its own words decided it, or once a person answered it directly (R-I2, R2-I2).
--  * business_audit_claim: a speed check is due only once its audit's booking check is finished (not queued or running).
--  * business_audit_check_save takes p_unsure (the speed save's still-to-check list), deletes only the worker's own (automatic) open rows of
--    its check, never adds an automatic row beside a person's answer of the same key, carries each finding's met_by, and makes the confirm
--    task once on a walk-through audit.
--  * private.business_audit_start_impl: a chosen listing is the profile item's Found, the person's choice (CR M15).
--  * business_audit_finding_confirm (new, service role only): a person's answer on an unsure item, or "It is not there" on an automatic
--    Found visitor item, with the server's sentence (carry C186); book online's answer moves its twins whose basis is book online.
-- Re-created from their newest bodies (20261026035730_business_audit_light.sql: business_audit_claim, business_audit_check_save,
-- private.business_audit_start_impl; 20261024010100_business_audit_tables.sql: private.business_audit_finding_evidence), grants restated;
-- check_save's signature changes, so the old one is dropped (no overloads). search_path '' everywhere. No new index: the twin and gate reads
-- go by (audit_id, check_key) and (client_id, audit_id), which business_audit_checks_audit_id_check_key_key and the audit indexes serve.

-- ---------------------------------------------------------------- columns

alter table public.business_audit_findings
  drop constraint business_audit_findings_kind_check,
  add constraint business_audit_findings_kind_check check (kind in ('lack', 'ok', 'info', 'unsure')),
  add column met_by text check (met_by is null or met_by = 'booking');

alter table public.business_audits add column reader smallint not null default 1 check (reader in (1, 2));

-- ---------------------------------------------------------------- BA014

-- BA014: a Found or a still-to-check item names at least one evidence row, each of its own audit; BA005 as before for a lack and for
-- information: a lack names one, and every id a finding names is evidence of its own audit (fix round 1, m11: an ok or unsure row with
-- foreign proof reads BA014's words). Definer: it reads the evidence whoever writes the finding.
create or replace function private.business_audit_finding_evidence() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_foreign boolean := exists (select 1 from unnest(new.evidence_ids) i
                               where i is null or not exists (select 1 from public.business_audit_evidence e
                                                              where e.id = i and e.client_id = new.client_id and e.audit_id = new.audit_id));
begin
  if new.kind in ('ok', 'unsure') and (cardinality(new.evidence_ids) = 0 or v_foreign) then
    raise exception 'Every check needs its proof.' using errcode = 'BA014';
  end if;
  if (new.kind = 'lack' and cardinality(new.evidence_ids) = 0) or v_foreign then
    raise exception 'Every gap needs its evidence.' using errcode = 'BA005';
  end if;
  return new;
end;
$$;
revoke execute on function private.business_audit_finding_evidence() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the twins of book online

-- The pack signals met by any booking the site shows (industries.ts BOOKING_TWINS, read from the packs' met_by). Held equal to the TS list
-- through tests/fixtures/business-audit/booking-twins.json (pgTAP and a unit test, as tests/unit/outreach/parity.test.ts).
create function private.business_audit_booking_twins() returns text[]
language sql immutable set search_path = ''
as $$
  select array['no_consult_booking', 'no_free_consultation_path'];
$$;
revoke execute on function private.business_audit_booking_twins() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the claim gate (re-created from 20261026035730, grants restated)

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
      -- AU-1 (spec §7.1): the speed check waits until the audit's booking check is finished (not queued or running), so the site check's
      -- booking findings exist before the speed check's save turns any into still to check
      and (k.check_key <> 'speed' or not exists (select 1 from public.business_audit_checks b
                                                 where b.audit_id = k.audit_id and b.check_key = 'booking' and b.status in ('queued', 'running')))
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

-- ---------------------------------------------------------------- the worker's save (dropped and made again with p_unsure)

drop function public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb);
create function public.business_audit_check_save(p_client_id bigint, p_check_id bigint, p_lock timestamptz, p_status text, p_reason_code text,
                                                 p_result jsonb, p_cost_microcents bigint, p_evidence jsonb, p_findings jsonb, p_unsure jsonb default '[]') returns void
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
  v_twins constant text[] := private.business_audit_booking_twins();
  v_site constant text[] := array['no_web_form', 'no_online_booking', 'no_chat_or_text'];
  v_unsure jsonb := coalesce(p_unsure, '[]');
  v_u jsonb;
  v_booked boolean := false;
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
    -- the worker replaces only the findings it makes (origin automatic): a person's answer stored under this check (the after-hours call
    -- under booking, a 1-minute check's answer, AU-1) is never removed by a check save, and no automatic row of its key is added beside it
    delete from public.business_audit_findings f
    where f.client_id = p_client_id and f.audit_id = v_check.audit_id and f.check_key = v_check.check_key and f.status = 'open' and f.origin = 'automatic';
    insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, values, tool, evidence_ids,
                                                measured_at, origin, met_by)
    select p_client_id, v_check.audit_id, v_audit.company_id, v_check.check_key, f ->> 'key', f ->> 'kind', (f ->> 'severity')::smallint, f ->> 'sentence',
           coalesce(f -> 'values', '[]'), nullif(f -> 'tool', 'null'::jsonb),
           array(select v_ids[i::int + 1] from jsonb_array_elements_text(coalesce(f -> 'evidence', '[]')) i), (f ->> 'measured_at')::timestamptz, 'automatic',
           f ->> 'met_by'
    from jsonb_array_elements(coalesce(p_findings, '[]')) f
    where not exists (select 1 from public.business_audit_findings d
                      where d.client_id = p_client_id and d.audit_id = v_check.audit_id and d.check_key = v_check.check_key and d.status = 'dismissed'
                        and d.key = f ->> 'key' and d.sentence = f ->> 'sentence')
      and not exists (select 1 from public.business_audit_findings p
                      where p.client_id = p_client_id and p.audit_id = v_check.audit_id and p.check_key = v_check.check_key and p.status = 'open'
                        and p.origin = 'person' and p.key = f ->> 'key');
  end if;

  -- AU-1 (spec §7.4, §13): the speed check's request-only hits turn the site's open automatic gaps of the form, booking and chat items into
  -- still to check, on a walk-through audit only (reader 2: a reader 1 page cannot show one). Book online's twins whose basis is book
  -- online (met_by booking) move with it, only when it moved in this save; a Found, a dismissed gap and a person's answer never change.
  if v_check.check_key = 'speed' and v_status = 'done' and v_audit.reader = 2 and v_unsure <> '[]'::jsonb then
    if jsonb_typeof(v_unsure) <> 'array' or jsonb_array_length(v_unsure) > 6 then
      raise exception 'Send at most 6 items still to check.' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(v_unsure) u where (u ->> 'key') is null or (u ->> 'key') <> all (v_site || v_twins)) then
      raise exception 'Only the form, booking and chat items and book online''s twins can be still to check here.' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(v_unsure) u where (u ->> 'key') = any (v_twins))
       and not exists (select 1 from jsonb_array_elements(v_unsure) u where (u ->> 'key') = 'no_online_booking') then
      raise exception 'A twin of book online moves only with book online.' using errcode = '22023';
    end if;
    for v_u in select u from jsonb_array_elements(v_unsure) u order by (u ->> 'key') = any (v_twins) loop
      if (v_u ->> 'key') = any (v_twins) and not v_booked then
        continue;
      end if;
      update public.business_audit_findings f
      set kind = 'unsure', sentence = v_u ->> 'sentence',
          measured_at = coalesce((p_evidence -> ((v_u -> 'evidence' ->> 0)::int) ->> 'captured_at')::timestamptz, now()),
          evidence_ids = f.evidence_ids || array(select v_ids[i::int + 1] from jsonb_array_elements_text(coalesce(v_u -> 'evidence', '[]')) i)
      where f.client_id = p_client_id and f.audit_id = v_check.audit_id and f.status = 'open' and f.kind = 'lack' and f.origin = 'automatic'
        and f.key = v_u ->> 'key'
        and case when f.key = any (v_twins) then f.check_key = 'industry' and f.met_by = 'booking' else f.check_key = 'booking' end;
      if found and (v_u ->> 'key') = 'no_online_booking' then
        v_booked := true;
      end if;
    end loop;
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
  -- AU-1 (spec §8.2): a walk-through audit (full, reader 2) with an item still to check after this save gets one task, once, for the person
  -- who started it, on the deal, as the test text's
  if v_audit.mode = 'full' and v_audit.reader = 2
     and exists (select 1 from public.business_audit_findings f
                 where f.client_id = p_client_id and f.audit_id = v_check.audit_id and f.status = 'open' and f.kind = 'unsure') then
    select format('Audit%s: confirm what the site reader could not see (%s)', case when v_audit.tasks_optional then ' (optional)' else '' end, left(c.name, 80))
    into v_title from public.companies c where c.id = v_audit.company_id;
    insert into public.tasks (client_id, opportunity_id, title, due_at, assignee_user_id)
    select p_client_id, v_audit.opportunity_id, v_title, now(), v_audit.requested_by
    where not exists (select 1 from public.tasks t
                      where t.client_id = p_client_id and t.title = v_title and t.opportunity_id is not distinct from v_audit.opportunity_id);
  end if;
  perform private.business_audit_settle(p_client_id, v_check.audit_id);
end;
$$;
revoke execute on function public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------- the start (re-created from 20261026035730; same signature)

create or replace function private.business_audit_start_impl(p_client_id bigint, p_url text, p_company_id bigint, p_company_name text, p_opportunity_id bigint,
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
  -- AU-1 (spec §8.1, CR M15): a listing chosen is the profile item's Found, the person's choice; its proof is what happened, and no Google
  -- value is kept beyond place_id
  if v_place is not null then
    insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, captured_at, note, recorded_by)
    values (p_client_id, v_id, 'profile', 'person', now(), 'Chose the business''s listing from Google''s search results', p_user_id)
    returning id into v_evidence;
    insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at, origin)
    values (p_client_id, v_id, v_company_id, 'profile', 'profile_not_found', 'ok', 2,
            format('We found your business''s Google listing when we searched on %s.', to_char((now() at time zone v_tz)::date, 'Mon FMDD, YYYY')),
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

-- ---------------------------------------------------------------- the person's answer

-- The 1-minute check (spec §8.2), called by confirmAuditCheck through scopedDb after the member's own session read the finding and its audit.
-- The caller is p_user_id, who must reach the client (private.client_ids_of, as business_audit_review), else 42501. The audit row is held
-- for share to the end of the call (a freeze, which locks it for update, waits for this answer or this answer reads the audit as the freeze
-- left it, C358's pattern), then it must be open to people (running or review, never light) and a walk-through (reader 2). The finding, of
-- this audit and open, is either still to check, or an automatic Found on a visitor item (the booking, offers and industry checks, the
-- phone number and the privacy policy) answered "It is not there" (p_found false); anything else is answered already. One person evidence
-- row is added (who, the answer, the note, the screenshot of this audit's folder), and the finding becomes the person's: Found or Gap,
-- its severity kept (the lack's, fix round 1, I2), with the server's sentence, its basis cleared (a twin answered directly is the person's
-- own, R2-I2). Any answer
-- on book online moves its open twins whose basis is book online (met_by booking) to the same state, each with its sentence from p_twins
-- and the same evidence; a twin found by its own words (met_by null) stays.
create function public.business_audit_finding_confirm(p_client_id bigint, p_audit_id bigint, p_finding_id bigint, p_found boolean, p_sentence text,
                                                      p_twins jsonb, p_user_id uuid, p_note text, p_storage_path text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.business_audits;
  v_f public.business_audit_findings;
  v_twins constant text[] := private.business_audit_booking_twins();
  v_list jsonb := coalesce(p_twins, '[]');
  v_kind text := case when p_found then 'ok' else 'lack' end;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_ev bigint;
begin
  if p_user_id is null or p_client_id not in (select private.client_ids_of(p_user_id)) then
    raise exception 'You do not have access to this client.' using errcode = '42501';
  end if;
  perform 1 from public.business_audits a where a.id = p_audit_id and a.client_id = p_client_id for share;
  v := private.business_audit_open(p_client_id, p_audit_id);
  if v.reader <> 2 then
    raise exception 'Run this audit again to use this check.' using errcode = '22023';
  end if;
  select * into v_f from public.business_audit_findings f where f.id = p_finding_id and f.client_id = p_client_id and f.audit_id = p_audit_id for update;
  if not found then
    raise exception 'Finding not found.' using errcode = '22023';
  end if;
  if p_found is null or v_f.status <> 'open'
     or not (v_f.kind = 'unsure'
             or (v_f.kind = 'ok' and v_f.origin = 'automatic' and not p_found
                 and (v_f.check_key in ('booking', 'offers', 'industry') or v_f.key in ('phone_not_on_site', 'no_privacy_policy')))) then
    raise exception 'This check is answered already.' using errcode = '22023';
  end if;
  if p_sentence is null or char_length(p_sentence) not between 1 and 300 then
    raise exception 'The answer needs its sentence, in 300 characters or fewer.' using errcode = '22023';
  end if;
  -- fix round 1, m4: "A person checked the page: yes. " is 32 characters, so the note's 268 fit the evidence note's 300 whole
  if char_length(v_note) > 268 then
    raise exception 'Keep the note to 268 characters.' using errcode = '22023';
  end if;
  if p_storage_path is not null and p_storage_path not like (p_client_id || '/' || p_audit_id || '/%') then
    raise exception 'The screenshot is not this audit''s.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_list) <> 'array'
     or (jsonb_array_length(v_list) > 0 and v_f.key <> 'no_online_booking')
     or exists (select 1 from jsonb_array_elements(v_list) t
                where (t ->> 'key') is null or (t ->> 'key') <> all (v_twins) or char_length(coalesce(t ->> 'sentence', '')) not between 1 and 300) then
    raise exception 'Only book online''s twins move with it, each with its sentence.' using errcode = '22023';
  end if;

  insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, captured_at, note, storage_path, recorded_by)
  values (p_client_id, p_audit_id, v_f.check_key, 'person', now(),
          format('A person checked the page: %s.', case when p_found then 'yes' else 'no' end) || coalesce(' ' || v_note, ''), p_storage_path, p_user_id)
  returning id into v_ev;
  update public.business_audit_findings f
  set kind = v_kind, sentence = p_sentence, origin = 'person', measured_at = now(), met_by = null, evidence_ids = f.evidence_ids || v_ev
  where f.id = v_f.id;
  if v_f.key = 'no_online_booking' then
    update public.business_audit_findings f
    set kind = v_kind, sentence = t.sentence, origin = 'person', measured_at = now(), evidence_ids = f.evidence_ids || v_ev
    from (select distinct on (x ->> 'key') x ->> 'key' as key, x ->> 'sentence' as sentence from jsonb_array_elements(v_list) x order by x ->> 'key') t
    where f.client_id = p_client_id and f.audit_id = p_audit_id and f.check_key = 'industry' and f.status = 'open' and f.met_by = 'booking' and f.key = t.key;
  end if;
end;
$$;
revoke execute on function public.business_audit_finding_confirm(bigint, bigint, bigint, boolean, text, jsonb, uuid, text, text) from public, anon, authenticated;
grant execute on function public.business_audit_finding_confirm(bigint, bigint, bigint, boolean, text, jsonb, uuid, text, text) to service_role;
