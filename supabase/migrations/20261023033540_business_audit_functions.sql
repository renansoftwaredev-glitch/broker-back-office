-- Audit Task 3 (audit spec §4, §13; plan refresh §T3): the functions people call. Each is a definer in public that checks the caller first
-- (private.require_client_access, require_client_admin for a delete, is_agency_admin for the opt-out list), is executable by members only
-- and answers with a code (BA001-BA005, BA007, CR007; 42501 when the client is out of reach). The tables stay read-only for members.
--  * business_audit_start: Trifecta's own account only (BA001: the ai-agency pack and an own account, refresh G7), not an opted-out site
--    (BA002), at most 200 audits a month per agency (BA003), one running audit per company (BA004). It finds or makes the company, makes
--    the 14 checks and the person tasks of spec §4.3, and notes the start on the deal. A demo agency's audit calls nothing (spec §11): its
--    automated checks are skipped at once.
--  * Until the place step exists (Task 9), an audit with no Google listing chosen skips the profile, reviews and competitors checks
--    (NO_PLACE) and stores no "not on Google" gap: no one looked.
--  * business_audit_test_log and business_audit_observe keep a person's test or observation with its evidence (BA007: never in the future,
--    never a reply before the test); a missed call makes the 48-hour call-back task.
--  * business_audit_findings_replace: the person checks' findings only (the worker writes the rest).
--  * business_audit_finding_dismiss, business_audit_review (freezes the report), business_audit_delete (audit log) and
--    business_audit_optout_set (audit log).
-- The [A] numbers are named in src/lib/business-audit/thresholds.ts: AUDIT_MONTHLY_CAP, AFTER_HOURS_CALL_LOCAL, CALLBACK_WINDOW_HOURS.

-- An audit of this client that people may still add to (running or in review), else 22023.
create function private.business_audit_open(p_client_id bigint, p_audit_id bigint) returns public.business_audits
language plpgsql stable security definer set search_path = ''
as $$
declare
  v public.business_audits;
begin
  select * into v from public.business_audits a where a.id = p_audit_id and a.client_id = p_client_id;
  if not found then
    raise exception 'Audit not found.' using errcode = '22023';
  end if;
  if v.status not in ('running', 'review') then
    raise exception 'This audit is reviewed; start a new one.' using errcode = '22023';
  end if;
  return v;
end;
$$;
revoke execute on function private.business_audit_open(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- start

create function public.business_audit_start(p_client_id bigint, p_url text, p_company_id bigint, p_company_name text, p_opportunity_id bigint,
                                            p_pack_key text, p_place_id text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client public.clients;
  v_demo boolean;
  v_host text;
  v_company_id bigint := p_company_id;
  v_company text;
  v_contact_id bigint;
  v_place text := nullif(btrim(coalesce(p_place_id, '')), '');
  v_tz text;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  perform private.require_client_access(p_client_id);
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
  -- one start at a time per agency, so the monthly count and the company lookup see each other
  perform pg_advisory_xact_lock(hashtextextended('business_audit_start:' || v_client.agency_id, 0));
  if exists (select 1 from public.business_audit_optouts o
             where o.agency_id = v_client.agency_id and (v_host = o.domain or v_host like ('%.' || o.domain))) then
    raise exception 'This site asked not to be read.' using errcode = 'BA002';
  end if;
  -- AUDIT_MONTHLY_CAP: 200 audits started this calendar month (UTC) across the agency's clients
  if (select count(*) from public.business_audits a join public.clients c on c.id = a.client_id
      where c.agency_id = v_client.agency_id and a.started_at >= date_trunc('month', now(), 'UTC')) >= 200 then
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

  v_demo := coalesce((select g.is_demo from public.agencies g where g.id = v_client.agency_id), false);
  begin
    insert into public.business_audits (client_id, company_id, opportunity_id, url, pack_key, place_id, status, requested_by)
    values (p_client_id, v_company_id, p_opportunity_id, p_url, nullif(p_pack_key, ''), v_place, case when v_demo then 'review' else 'running' end, v_me)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'An audit of this business is still running.' using errcode = 'BA004';
  end;

  -- the 14 checks (CHECK_KEYS): the automated ones queued for the worker, the person ones waiting, the live Google ones done (read when the
  -- page shows them) or skipped with no listing chosen
  insert into public.business_audit_checks (client_id, audit_id, check_key, status, reason_code)
  select p_client_id, v_id, k.key,
         case when k.key in ('response', 'ads') then 'person'
              when k.key = 'reviews' then case when v_place is null then 'skipped' else 'person' end
              when k.key in ('profile', 'competitors') then case when v_place is null then 'skipped' else 'done' end
              when v_demo then 'skipped'
              else 'queued' end,
         case when k.key in ('response', 'ads') then null
              when k.key = 'reviews' then case when v_place is null then 'NO_PLACE' end
              when k.key in ('profile', 'competitors') then case when v_place is null then 'NO_PLACE' else 'LIVE' end
              when v_demo then 'DEMO' end
  from unnest(array['speed', 'search', 'answers', 'booking', 'response', 'reviews', 'profile', 'ads', 'social', 'competitors', 'tools', 'offers',
                    'basics', 'industry']) k (key);

  -- the person tasks (spec §4.3), the caller's, on the deal; AFTER_HOURS_CALL_LOCAL: 7:30 pm today in the account's time zone [A]
  v_tz := coalesce(nullif(v_client.timezone, ''), 'UTC');
  v_company := left(v_company, 80);
  insert into public.tasks (client_id, opportunity_id, title, due_at, assignee_user_id)
  select p_client_id, p_opportunity_id, format('Audit: %s (%s)', t.what, v_company), t.due, v_me
  from (values ('place a test call in business hours', now()),
               ('place a test call after hours', ((now() at time zone v_tz)::date + time '19:30') at time zone v_tz),
               ('check the Google reviews and replies', now()),
               ('check the ad libraries', now()),
               ('check the social profiles', now())) t (what, due)
  where t.what <> 'check the Google reviews and replies' or v_place is not null;

  if p_opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (p_client_id, v_contact_id, p_opportunity_id, 'system', jsonb_build_object('text', 'Audit started'), v_me);
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- a person's tests and observations

create function public.business_audit_test_log(p_client_id bigint, p_audit_id bigint, p_channel text, p_to_number text, p_placed_at timestamptz,
                                               p_outside_hours boolean, p_outcome text, p_answer_seconds int, p_reply_at timestamptz, p_note text,
                                               p_storage_path text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v public.business_audits;
  v_evidence bigint;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  perform private.require_client_access(p_client_id);
  v := private.business_audit_open(p_client_id, p_audit_id);
  if p_placed_at > now() + interval '1 minute' or p_reply_at < p_placed_at or p_reply_at > now() + interval '1 minute' then
    raise exception 'A test result cannot be in the future or before the test.' using errcode = 'BA007';
  end if;
  insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, captured_at, note, storage_path, recorded_by)
  values (p_client_id, p_audit_id, 'response', 'person', now(), nullif(btrim(p_note), ''), nullif(p_storage_path, ''), v_me)
  returning id into v_evidence;
  insert into public.business_audit_tests (client_id, audit_id, channel, to_number, placed_at, placed_by, outside_hours, outcome, answer_seconds, reply_at,
                                           note, evidence_id)
  values (p_client_id, p_audit_id, p_channel, p_to_number, p_placed_at, v_me, p_outside_hours, p_outcome, p_answer_seconds, p_reply_at,
          nullif(btrim(p_note), ''), v_evidence)
  returning id into v_id;
  -- CALLBACK_WINDOW_HOURS: a missed test call is checked for a call back 48 hours after it [A]
  if p_channel = 'call' and p_outcome in ('rang_out', 'voicemail', 'busy', 'phone_menu') then
    insert into public.tasks (client_id, opportunity_id, title, due_at, assignee_user_id)
    select p_client_id, v.opportunity_id, format('Audit: check for a call back (%s)', left(c.name, 80)), p_placed_at + interval '48 hours', v_me
    from public.companies c where c.id = v.company_id and c.client_id = p_client_id;
  end if;
  return v_id;
end;
$$;

-- One value per field: seeing it again replaces the value, with new evidence.
create function public.business_audit_observe(p_client_id bigint, p_audit_id bigint, p_check_key text, p_field text, p_value jsonb, p_seen_at timestamptz,
                                              p_note text, p_storage_path text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v public.business_audits;
  v_evidence bigint;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  perform private.require_client_access(p_client_id);
  v := private.business_audit_open(p_client_id, p_audit_id);
  if p_seen_at > now() + interval '1 minute' then
    raise exception 'A test result cannot be in the future or before the test.' using errcode = 'BA007';
  end if;
  insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, captured_at, note, storage_path, recorded_by)
  values (p_client_id, p_audit_id, p_check_key, 'person', now(), nullif(btrim(p_note), ''), nullif(p_storage_path, ''), v_me)
  returning id into v_evidence;
  insert into public.business_audit_observations (client_id, audit_id, check_key, field, value, seen_at, seen_by, evidence_id)
  values (p_client_id, p_audit_id, p_check_key, p_field, p_value, p_seen_at, v_me, v_evidence)
  on conflict (audit_id, field) do update
    set check_key = excluded.check_key, value = excluded.value, seen_at = excluded.seen_at, seen_by = excluded.seen_by, evidence_id = excluded.evidence_id
  returning id into v_id;
  return v_id;
end;
$$;

-- The person checks' findings, recomputed by the server from the logged rows: the check's open findings are replaced, dismissed ones (and a
-- new one that repeats a dismissed one) stay as they are. The check is done once it has a test (response) or an observation (the others).
create function public.business_audit_findings_replace(p_client_id bigint, p_audit_id bigint, p_check_key text, p_findings jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.business_audits;
begin
  perform private.require_client_access(p_client_id);
  v := private.business_audit_open(p_client_id, p_audit_id);
  if p_check_key is null or p_check_key not in ('response', 'reviews', 'ads', 'social') then
    raise exception 'Only the person checks take findings from people.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_findings) is distinct from 'array' or jsonb_array_length(p_findings) > 20 then
    raise exception 'Send at most 20 findings.' using errcode = '22023';
  end if;
  delete from public.business_audit_findings f
  where f.client_id = p_client_id and f.audit_id = p_audit_id and f.check_key = p_check_key and f.status = 'open';
  insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, values, evidence_ids, measured_at)
  select p_client_id, p_audit_id, v.company_id, p_check_key, f ->> 'key', f ->> 'kind', (f ->> 'severity')::smallint, f ->> 'sentence',
         coalesce(f -> 'values', '[]'), coalesce(array(select e::bigint from jsonb_array_elements_text(f -> 'evidence_ids') e), '{}'),
         (f ->> 'measured_at')::timestamptz
  from jsonb_array_elements(p_findings) f
  where not exists (select 1 from public.business_audit_findings d
                    where d.client_id = p_client_id and d.audit_id = p_audit_id and d.check_key = p_check_key and d.status = 'dismissed'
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

-- ---------------------------------------------------------------- review

-- Dismiss a finding with a reason of 3 to 300 characters, or open it again (p_dismiss false). Not once the report is frozen.
create function public.business_audit_finding_dismiss(p_client_id bigint, p_finding_id bigint, p_reason text, p_dismiss boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_audit bigint;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_client_access(p_client_id);
  select f.audit_id into v_audit from public.business_audit_findings f where f.id = p_finding_id and f.client_id = p_client_id;
  if not found then
    raise exception 'Finding not found.' using errcode = '22023';
  end if;
  perform private.business_audit_open(p_client_id, v_audit);
  if p_dismiss then
    if char_length(v_reason) not between 3 and 300 then
      raise exception 'Say why, in 3 to 300 characters.' using errcode = '22023';
    end if;
    update public.business_audit_findings f set status = 'dismissed', dismissed_reason = v_reason, dismissed_by = (select auth.uid())
    where f.id = p_finding_id and f.client_id = p_client_id;
  else
    update public.business_audit_findings f set status = 'open', dismissed_reason = null, dismissed_by = null
    where f.id = p_finding_id and f.client_id = p_client_id;
  end if;
end;
$$;

-- Freezes the report (built and checked by the server, Task 12) once no check is left to run, and notes it on the deal with the open gaps.
create function public.business_audit_review(p_client_id bigint, p_audit_id bigint, p_report jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.business_audits;
  v_gaps bigint;
begin
  perform private.require_client_access(p_client_id);
  select * into v from public.business_audits a where a.id = p_audit_id and a.client_id = p_client_id for update;
  if not found or v.status <> 'review' then
    raise exception 'This audit is not ready for review.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_report) is distinct from 'object' then
    raise exception 'The report is missing.' using errcode = '22023';
  end if;
  if exists (select 1 from public.business_audit_findings f
             where f.client_id = p_client_id and f.audit_id = p_audit_id and f.status = 'open' and f.kind = 'lack' and cardinality(f.evidence_ids) = 0) then
    raise exception 'Every gap needs its evidence.' using errcode = 'BA005';
  end if;
  select count(*) into v_gaps from public.business_audit_findings f
  where f.client_id = p_client_id and f.audit_id = p_audit_id and f.status = 'open' and f.kind = 'lack';
  update public.business_audits a set report = p_report, status = 'done', reviewed_at = now(), reviewed_by = (select auth.uid())
  where a.id = p_audit_id;
  if v.opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    select p_client_id, o.contact_id, o.id, 'system',
           jsonb_build_object('text', format('Audit reviewed: %s %s found', v_gaps, case when v_gaps = 1 then 'gap' else 'gaps' end)), (select auth.uid())
    from public.opportunities o where o.id = v.opportunity_id and o.client_id = p_client_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------- delete and the opt-out list

-- Owners and admins (CR007). Its evidence files are removed by the retention pass (Task 15).
create function public.business_audit_delete(p_client_id bigint, p_audit_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);
  delete from public.business_audits a where a.id = p_audit_id and a.client_id = p_client_id;
  if found then
    perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'business_audit.deleted', 'business_audit',
                          p_audit_id::text, null, null, (select auth.uid()));
  end if;
end;
$$;

-- Owners and admins of the agency (CR007). The site is kept as its host in lower case without www. (an address pasted whole is read for its
-- host), so business_audit_start finds it and every host under it.
create function public.business_audit_optout_set(p_agency_id bigint, p_domain text, p_on boolean, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_domain text := lower(btrim(coalesce(p_domain, '')));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not private.is_agency_admin(p_agency_id) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
  v_domain := coalesce(substring(v_domain from '^https?://([^/:?#]+)'), v_domain);
  v_domain := regexp_replace(rtrim(v_domain, '.'), '^www\.', '');
  if v_domain !~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$' or char_length(v_domain) > 253 then
    raise exception 'Enter a site address, like example.com' using errcode = '22023';
  end if;
  if p_on then
    insert into public.business_audit_optouts (agency_id, domain, reason, created_by) values (p_agency_id, v_domain, left(v_reason, 300), (select auth.uid()))
    on conflict (agency_id, domain) do update set reason = excluded.reason;
    perform private.audit(p_agency_id, null, 'audit_optout.added', 'business_audit_optout', v_domain, null, jsonb_build_object('reason', left(v_reason, 300)),
                          (select auth.uid()));
  else
    delete from public.business_audit_optouts o where o.agency_id = p_agency_id and o.domain = v_domain;
    if found then
      perform private.audit(p_agency_id, null, 'audit_optout.removed', 'business_audit_optout', v_domain, null, null, (select auth.uid()));
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------- grants

revoke execute on function public.business_audit_start(bigint, text, bigint, text, bigint, text, text) from public, anon;
revoke execute on function public.business_audit_test_log(bigint, bigint, text, text, timestamptz, boolean, text, int, timestamptz, text, text) from public, anon;
revoke execute on function public.business_audit_observe(bigint, bigint, text, text, jsonb, timestamptz, text, text) from public, anon;
revoke execute on function public.business_audit_findings_replace(bigint, bigint, text, jsonb) from public, anon;
revoke execute on function public.business_audit_finding_dismiss(bigint, bigint, text, boolean) from public, anon;
revoke execute on function public.business_audit_review(bigint, bigint, jsonb) from public, anon;
revoke execute on function public.business_audit_delete(bigint, bigint) from public, anon;
revoke execute on function public.business_audit_optout_set(bigint, text, boolean, text) from public, anon;
grant execute on function public.business_audit_start(bigint, text, bigint, text, bigint, text, text) to authenticated;
grant execute on function public.business_audit_test_log(bigint, bigint, text, text, timestamptz, boolean, text, int, timestamptz, text, text) to authenticated;
grant execute on function public.business_audit_observe(bigint, bigint, text, text, jsonb, timestamptz, text, text) to authenticated;
grant execute on function public.business_audit_findings_replace(bigint, bigint, text, jsonb) to authenticated;
grant execute on function public.business_audit_finding_dismiss(bigint, bigint, text, boolean) to authenticated;
grant execute on function public.business_audit_review(bigint, bigint, jsonb) to authenticated;
grant execute on function public.business_audit_delete(bigint, bigint) to authenticated;
grant execute on function public.business_audit_optout_set(bigint, text, boolean, text) to authenticated;
