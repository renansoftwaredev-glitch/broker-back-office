-- Grant intelligence Phase 3 Task 44 fix round 1 (task-44-review.md; ruling T44-c). 20261124000142, 004310 and 004400 are unchanged; each function
-- re-created here carries its whole newest body with only the change named, its security setting, an empty search path, its revokes and its grants.
--  * I-1: public.grant_program_verify (from 004310): on a grant that exists (one entered by hand, then checked on its verification screen), it takes
--    back that grant's unread "A grant is waiting for review" notices, as it already did for a grant it creates, so owners and admins are told once,
--    by "A program is waiting for review" (ruling T43a-c). A notice someone already read stays.
--  * M-7: public.grant_program_candidate_add (from 004300): p.client_id (optional) names the client the lead is added from; the lead is filed under
--    that client's agency, which the caller must reach as an owner, admin or staff member (42501 otherwise). With no client named it keeps the
--    caller's own agency (private.grant_caller_agency), as before.
--  * M-8: private.grant_programs_daily (from 004310): a program's re-check reminder links its verification screen (/programs/grant/<id>), where staff
--    record the new check; a lead's reminder already opens /programs/<id>.

-- ---------------------------------------------------------------- M-7: a lead goes to the client's agency

-- As 20261124000142; new (fix round 1, M-7): p.client_id, as above. Its comment in 4300 holds the rest.
create or replace function public.grant_program_candidate_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'A program lead takes its name, where it was found and how, and an optional note.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(p) x
             where x.key not in ('client_id', 'title', 'funder_name', 'jurisdiction', 'coverage', 'lead_url', 'lead_source', 'official_url', 'note', 'assigned_to')
                or (x.key = 'client_id' and jsonb_typeof(x.value) not in ('number', 'null'))
                or (x.key <> 'client_id' and jsonb_typeof(x.value) not in ('string', 'null'))) then
    raise exception 'A program lead takes its name, where it was found and how, and an optional note.' using errcode = '22023';
  end if;
  -- fix round 1 (M-7): the client the screen is on decides the agency, so a member of two agencies files the lead where they work on it
  if p ->> 'client_id' is null then
    v_agency := private.grant_caller_agency();
  else
    select c.agency_id into v_agency from public.clients c
    where c.id = (p ->> 'client_id')::bigint and c.id in (select private.accessible_client_ids())
      and c.agency_id in (select private.agency_ids_with_role(array['owner', 'admin', 'staff']));
    if v_agency is null then
      raise exception 'client not found' using errcode = '42501';
    end if;
  end if;
  perform private.grant_program_assignee_check(v_agency, p ->> 'assigned_to');
  perform private.grant_program_words_check(v_agency, '{}', array[p ->> 'note']);

  insert into public.grant_program_candidates (owner_agency_id, title, funder_name, jurisdiction, coverage, lead_url, lead_source, official_url, note,
                                               created_by, assigned_to)
  values (v_agency, btrim(p ->> 'title'), nullif(btrim(p ->> 'funder_name'), ''), nullif(upper(btrim(p ->> 'jurisdiction')), ''), p ->> 'coverage',
          btrim(p ->> 'lead_url'), p ->> 'lead_source', nullif(btrim(p ->> 'official_url'), ''), nullif(btrim(p ->> 'note'), ''), v_me,
          (p ->> 'assigned_to')::uuid)
  returning id into v_id;
  perform private.audit(v_agency, null, 'grant_program.candidate_add', 'grant_program_candidate', v_id::text, null,
    jsonb_build_object('title', btrim(p ->> 'title'), 'lead_url', btrim(p ->> 'lead_url'), 'lead_source', p ->> 'lead_source'), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_program_candidate_add(jsonb) from public, anon, service_role;
grant execute on function public.grant_program_candidate_add(jsonb) to authenticated;

-- ---------------------------------------------------------------- I-1: one notice per grant

-- As 20261124000143; new (fix round 1, I-1): the existing-grant path deletes that grant's unread grant_review:grant:<id>:% notices. Its comments in
-- 4300 and 4310 hold the rest.
create or replace function public.grant_program_verify(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_status text;
  v_evidence jsonb;
  v_grant jsonb;
  v_details jsonb;
  v_rules jsonb;
  v_cand public.grant_program_candidates;
  v_old public.grant_opportunities;
  v_new public.grant_opportunities;
  v_det public.grant_program_details;
  v_agency bigint;
  v_opp bigint;
  v_official text;
  v_changed text[];
  v_bad text;
  v_rules_added int := 0;
  v_vid bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'A verification names its lead or its program, the status the official page shows, and the evidence for it.' using errcode = '22023';
  end if;
  v_status := p ->> 'status_set';
  v_evidence := coalesce(nullif(p -> 'evidence', 'null'::jsonb), '[]');
  v_grant := coalesce(nullif(p -> 'grant', 'null'::jsonb), '{}');
  v_details := coalesce(nullif(p -> 'details', 'null'::jsonb), '{}');
  v_rules := coalesce(nullif(p -> 'rules', 'null'::jsonb), '[]');
  if exists (select 1 from jsonb_each(p) x
             where x.key not in ('candidate_id', 'opportunity_id', 'status_set', 'evidence', 'for_profit_quote', 'for_profit_url', 'contact_note', 'grant',
                                 'details', 'rules')
                or (x.key in ('status_set', 'for_profit_quote', 'for_profit_url', 'contact_note') and jsonb_typeof(x.value) not in ('string', 'null'))
                or (x.key in ('candidate_id', 'opportunity_id') and jsonb_typeof(x.value) not in ('number', 'null')))
     or num_nonnulls(p ->> 'candidate_id', p ->> 'opportunity_id') <> 1
     or coalesce(v_status, '') not in ('open', 'upcoming', 'closed', 'unverifiable')
     or jsonb_typeof(v_evidence) <> 'array' or jsonb_typeof(v_grant) <> 'object' or jsonb_typeof(v_details) <> 'object' or jsonb_typeof(v_rules) <> 'array' then
    raise exception 'A verification names its lead or its program, the status the official page shows, and the evidence for it.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_evidence) > 10 or jsonb_array_length(v_rules) > 20
     or exists (select 1 from jsonb_array_elements(v_evidence) e
                where jsonb_typeof(e) <> 'object'
                   or exists (select 1 from jsonb_each(case when jsonb_typeof(e) = 'object' then e else '{}' end) x
                              where x.key not in ('url', 'quote', 'seen_at', 'snapshot_hash') or jsonb_typeof(x.value) not in ('string', 'null')))
     or exists (select 1 from jsonb_array_elements(v_rules) r
                where jsonb_typeof(r) <> 'object'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(r) = 'object' then r else '{}' end) k
                              where k not in ('kind', 'rule', 'requirement_text', 'citation_url', 'citation_section', 'severity'))) then
    raise exception 'Each piece of evidence is a page with its words and when it was seen, and each rule its kind, words and citation (at most 10 and 20).'
      using errcode = '22023';
  end if;

  -- the lead or the program, of the caller's agency
  if p ->> 'candidate_id' is not null then
    select * into v_cand from public.grant_program_candidates c where c.id = (p ->> 'candidate_id')::bigint for update;
    if not found or not private.is_agency_member(v_cand.owner_agency_id) then
      raise exception 'program lead not found' using errcode = '42501';
    end if;
    if v_cand.status in ('duplicate', 'dismissed') then
      raise exception 'This lead was closed as a duplicate or dismissed. Set it back to new before verifying it.' using errcode = '22023';
    end if;
    v_agency := v_cand.owner_agency_id;
    v_opp := v_cand.opportunity_id;
  else
    v_opp := (p ->> 'opportunity_id')::bigint;
  end if;
  if v_opp is not null then
    select * into v_old from public.grant_opportunities o where o.id = v_opp for update;
    if not found or v_old.source_key <> 'staff' or not private.is_agency_member(v_old.owner_agency_id) then
      raise exception 'grant not found' using errcode = '42501';
    end if;
    v_agency := v_old.owner_agency_id;
    if v_cand.id is null then
      select * into v_cand from public.grant_program_candidates c where c.opportunity_id = v_opp order by c.id limit 1 for update;
    end if;
  end if;

  -- Open shows only with its official page, its sentence and the day it was seen, and who may apply (GR039, spec §12.3)
  if v_status = 'open' then
    v_official := coalesce(v_grant ->> 'official_url', v_old.official_url, v_cand.official_url);
    if jsonb_array_length(v_evidence) = 0 or nullif(btrim(p ->> 'for_profit_quote'), '') is null or v_official is null
       or exists (select 1 from jsonb_array_elements(v_evidence) e
                  where nullif(btrim(e ->> 'url'), '') is null or nullif(btrim(e ->> 'quote'), '') is null or nullif(btrim(e ->> 'seen_at'), '') is null)
       or not exists (select 1 from jsonb_array_elements(v_evidence) e where private.grant_page_host(btrim(e ->> 'url')) = private.grant_page_host(v_official)) then
      raise exception 'A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.'
        using errcode = 'GR039';
    end if;
  end if;
  if exists (select 1 from jsonb_array_elements(v_evidence) e
             where coalesce(btrim(e ->> 'url'), '') !~ '^https://[^[:space:]]+$' or char_length(e ->> 'url') > 2000 or char_length(e ->> 'quote') > 2000
                or (e ->> 'snapshot_hash' is not null and e ->> 'snapshot_hash' !~ '^[0-9a-f]{64}$')
                or (e ->> 'seen_at' is not null and e ->> 'seen_at' !~ '(Z|[+-][0-9]{2}:[0-9]{2})$')) then
    raise exception 'Each piece of evidence is an https page, with the words quoted from it and when it was seen (with its offset).' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_evidence) e where (e ->> 'seen_at')::timestamptz > now() + interval '5 minutes') then
    raise exception 'The day the page was seen cannot be in the future.' using errcode = '22023';
  end if;
  -- fix round 1 (M-4): Open's own evidence, the sentence that says it is open and the for-profit sentence, at most 30 words each (GR039); any
  -- other quote over 30 words is GR054 (grant_program_words_check)
  if v_status = 'open' and exists (select 1 from unnest(array(select e ->> 'quote' from jsonb_array_elements(v_evidence) e) || array[p ->> 'for_profit_quote']) q
                                   where cardinality(string_to_array(private.grant_quote_clean(q), ' ')) > 30) then
    raise exception 'A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.'
      using errcode = 'GR039';
  end if;
  perform private.grant_program_words_check(v_agency,
    array(select e ->> 'quote' from jsonb_array_elements(v_evidence) e)
      || array[p ->> 'for_profit_quote', v_details ->> 'expense_quote', v_details ->> 'excluded_quote', v_details ->> 'funds_quote'],
    array[p ->> 'contact_note']);
  v_evidence := coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('url', btrim(e ->> 'url'), 'quote', nullif(btrim(e ->> 'quote'), ''),
                                                                                 'seen_at', (e ->> 'seen_at')::timestamptz, 'snapshot_hash', e ->> 'snapshot_hash')) order by x.n)
                          from jsonb_array_elements(v_evidence) with ordinality x (e, n)), '[]');

  if v_status = 'unverifiable' then
    if jsonb_array_length(v_evidence) = 0 and nullif(btrim(p ->> 'contact_note'), '') is null then
      raise exception 'Record what was tried: the pages opened, or who at the program office was asked.' using errcode = '22023';
    end if;
    if v_opp is not null then
      -- automatic and unverifiable changes only move a program down (spec §12.3): it shows Unverified from now
      update public.grant_opportunities o set recheck_due = least(coalesce(o.recheck_due, now()), now()) where o.id = v_opp;
    elsif v_cand.id is not null then
      perform private.grant_program_candidate_try(v_cand.id);
    end if;
  else
    -- the grant: the lead's name, funder and official page, then p.grant; its status is the page's
    select k into v_bad from jsonb_object_keys(v_grant) k
    where k <> all (array(select f from unnest(private.grant_opportunity_fields()) f
                          where f not in ('record_type', 'backend', 'simpler_id', 'source_updated_at', 'source_status'))) limit 1;
    if v_bad is not null then
      raise exception 'Unknown field: %', v_bad using errcode = '22023';
    end if;
    if v_grant ->> 'close_time_basis' = 'source_default' then
      raise exception 'A grant added by hand states its closing time or leaves it unknown.' using errcode = '22023';
    end if;
    perform private.grant_instants_check(v_grant, array['close_at']);
    if v_old.id is null then
      v_new := private.grant_opportunity_new(jsonb_strip_nulls(jsonb_build_object('title', v_cand.title, 'funder_name', v_cand.funder_name,
                                                                                  'official_url', v_cand.official_url)) || v_grant);
      v_new.source_key := 'staff';
      v_new.source_id := gen_random_uuid()::text;
      v_new.owner_agency_id := v_agency;
      v_new.data_origin := 'live';
      v_new.created_by := v_me;
    else
      v_new := jsonb_populate_record(v_old, v_grant);
    end if;
    v_new.source_status := v_status;
    v_new.retrieved_from := substring(v_new.official_url from '^https://[^/?#]+');
    v_new.review_state := 'pending';
    v_new.content_hash := private.grant_opportunity_hash(v_new);
    if v_old.id is null then
      v_opp := private.grant_opportunity_insert(v_new);
      -- its insert told the owners and admins "A grant is waiting for review"; the program's own notice below says it instead (T43a-c)
      delete from public.notifications n where n.engine_key like 'grant_review:grant:' || v_opp || ':%';
    else
      -- fix round 1 (I-1): a grant entered by hand told them too when it was added; the notice below says it instead, once (one a person read stays)
      delete from public.notifications n where n.engine_key like 'grant_review:grant:' || v_opp || ':%' and n.read_at is null;
      v_changed := array(select f from unnest(private.grant_opportunity_fields()) with ordinality x (f, n)
                         where to_jsonb(v_old) -> f is distinct from to_jsonb(v_new) -> f order by n);
      update public.grant_opportunities o
      set retrieved_from = v_new.retrieved_from, content_hash = v_new.content_hash, review_state = 'pending', opportunity_number = v_new.opportunity_number,
          title = v_new.title, funder_name = v_new.funder_name, funder_code = v_new.funder_code, official_url = v_new.official_url,
          additional_info_url = v_new.additional_info_url, instruments = v_new.instruments, source_status = v_new.source_status, open_date = v_new.open_date,
          close_date = v_new.close_date, close_date_text = v_new.close_date_text, rolling = v_new.rolling, archive_date = v_new.archive_date,
          close_at = v_new.close_at, close_tz = v_new.close_tz, close_time_basis = v_new.close_time_basis, award_floor_cents = v_new.award_floor_cents,
          award_ceiling_cents = v_new.award_ceiling_cents, total_funding_cents = v_new.total_funding_cents, expected_awards = v_new.expected_awards,
          cost_sharing = v_new.cost_sharing, applicant_codes = v_new.applicant_codes, eligibility_text = v_new.eligibility_text, locations = v_new.locations,
          assistance_listings = v_new.assistance_listings, description = v_new.description, activities = v_new.activities,
          submission_text = v_new.submission_text, attachments = v_new.attachments
      where o.id = v_opp;
      if v_changed <> '{}' then
        insert into public.grant_opportunity_changes (opportunity_id, fields, before, after)
        select v_opp, v_changed, jsonb_object_agg(f, to_jsonb(v_old) -> f), jsonb_object_agg(f, to_jsonb(v_new) -> f) from unnest(v_changed) f;
      end if;
    end if;

    -- its details: what p.details leaves out keeps its value (a new program's limits stay "not stated")
    select k into v_bad from jsonb_object_keys(v_details) k
    where k not in ('funder_id', 'coverage', 'eligible_expense_types', 'excluded_expense_types', 'expense_quote', 'excluded_quote', 'payment_basis',
                    'funds_limited', 'funds_quote', 'window_type', 'deadline_kind', 'reapply_limit', 'approved_provider_required', 'provider_list_url',
                    'quotes_required') limit 1;
    if v_bad is not null then
      raise exception 'Unknown field: %', v_bad using errcode = '22023';
    end if;
    select * into v_det from public.grant_program_details d where d.opportunity_id = v_opp for update;
    if not found then
      v_det := jsonb_populate_record(null::public.grant_program_details, jsonb_build_object('opportunity_id', v_opp, 'eligible_expense_types', '{}'::text[],
        'excluded_expense_types', '{}'::text[], 'payment_basis', 'not_stated', 'funds_limited', false, 'window_type', 'not_stated', 'deadline_kind', 'not_stated',
        'approved_provider_required', 'not_stated', 'flags', '{}'::text[], 'created_at', now(), 'updated_at', now()));
    end if;
    v_det := jsonb_populate_record(v_det, v_details);
    v_det.expense_quote := nullif(btrim(v_det.expense_quote), '');
    v_det.excluded_quote := nullif(btrim(v_det.excluded_quote), '');
    v_det.funds_quote := case when v_det.funds_limited then nullif(btrim(v_det.funds_quote), '') end; -- the words go with the tick
    v_det.provider_list_url := nullif(btrim(v_det.provider_list_url), '');
    if v_det.funds_limited and v_det.funds_quote is null then
      raise exception 'Funds limited needs the program''s own words that say so. Paste the sentence.' using errcode = '22023';
    end if;
    v_det.retired_at := null; -- a person verified the page again: back for review (only a person moves a program up)
    v_det.retired_reason := null;
    insert into public.grant_program_details as d select (v_det).*
    on conflict (opportunity_id) do update
      set funder_id = excluded.funder_id, coverage = excluded.coverage, eligible_expense_types = excluded.eligible_expense_types,
          excluded_expense_types = excluded.excluded_expense_types, expense_quote = excluded.expense_quote, excluded_quote = excluded.excluded_quote,
          payment_basis = excluded.payment_basis, funds_limited = excluded.funds_limited, funds_quote = excluded.funds_quote,
          window_type = excluded.window_type, deadline_kind = excluded.deadline_kind, reapply_limit = excluded.reapply_limit,
          approved_provider_required = excluded.approved_provider_required, provider_list_url = excluded.provider_list_url,
          quotes_required = excluded.quotes_required, retired_at = excluded.retired_at, retired_reason = excluded.retired_reason;

    -- its rules: the agency's staff rules, pending review (the engine reads location, size, industry and applicant-type limits from them)
    insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin,
                                           review_state, created_by)
    select distinct v_opp, v_agency, r ->> 'kind', coalesce(r -> 'rule', '{}'), btrim(r ->> 'requirement_text'), btrim(r ->> 'citation_url'),
           btrim(r ->> 'citation_section'), coalesce(r ->> 'severity', 'hard'), 'staff', 'pending', v_me
    from jsonb_array_elements(v_rules) r
    where not exists (select 1 from public.grant_requirements q
                      where q.opportunity_id = v_opp and q.owner_agency_id = v_agency and q.origin = 'staff' and q.review_state <> 'rejected'
                        and (q.kind, q.rule, q.requirement_text, q.citation_url, q.citation_section, q.severity)
                            = (r ->> 'kind', coalesce(r -> 'rule', '{}'), btrim(r ->> 'requirement_text'), btrim(r ->> 'citation_url'),
                               btrim(r ->> 'citation_section'), coalesce(r ->> 'severity', 'hard')));
    get diagnostics v_rules_added = row_count;

    if v_cand.id is not null then
      update public.grant_program_candidates c
      set status = 'verified', opportunity_id = v_opp, last_tried_at = now(), official_url = coalesce(c.official_url, v_new.official_url)
      where c.id = v_cand.id;
    end if;
  end if;

  insert into public.grant_program_verifications (owner_agency_id, opportunity_id, candidate_id, status_set, evidence, for_profit_quote, for_profit_url,
                                                  contact_note, verified_by)
  values (v_agency, v_opp, v_cand.id, v_status, v_evidence, nullif(btrim(p ->> 'for_profit_quote'), ''), nullif(btrim(p ->> 'for_profit_url'), ''),
          nullif(btrim(p ->> 'contact_note'), ''), v_me)
  returning id into v_vid;
  if v_status <> 'unverifiable' then
    perform private.grant_review_notify(v_agency, private.grant_agency_admins(v_agency),
      'A program is waiting for review: ' || left(btrim(v_new.title), 150) || '. Open Review, compare it with its official page, and approve or reject it.',
      '/review', 'grant_program:verify:' || v_vid);
  end if;
  perform private.audit(v_agency, null, 'grant_program.verify', 'grant_program_verification', v_vid::text, null,
    jsonb_build_object('opportunity_id', v_opp, 'candidate_id', v_cand.id, 'status_set', v_status, 'evidence', jsonb_array_length(v_evidence),
                       'rules_added', v_rules_added), v_me);
  return v_vid;
end;
$$;
revoke execute on function public.grant_program_verify(jsonb) from public, anon, service_role;
grant execute on function public.grant_program_verify(jsonb) to authenticated;

-- ---------------------------------------------------------------- M-8: the re-check reminder opens the verification screen

-- As 20261124000143; new (fix round 1, M-8): a program's reminder links '/programs/grant/' || id. Its comments in 4300 and 4310 hold the rest.
create or replace function private.grant_programs_daily() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_day text := to_char((now() at time zone 'UTC')::date, 'YYYY-MM-DD');
  v_key text;
  v_users uuid[];
  v_n int := 0;
begin
  for v in
    select o.id, o.owner_agency_id as agency, o.title, o.recheck_due, o.created_by
    from public.grant_opportunities o join public.grant_program_details d on d.opportunity_id = o.id
    where o.source_key = 'staff' and o.review_state = 'approved' and d.retired_at is null and o.recheck_due <= now() + interval '2 days'
    order by o.recheck_due, o.id
    limit 500
  loop
    v_key := 'grant_program:recheck:' || v.id || ':' || v_day;
    -- fix round 1 (M-5): its author too, whom the staff-grant job no longer tells of a program; and only someone who can be told (a client
    -- to file it under, never the person acting), so the count is the items someone was told of
    v_users := array(select u from unnest(array_append(private.grant_agency_admins(v.agency), v.created_by)) u
                     where u is not null and u is distinct from (select auth.uid()) and private.grant_agency_client(v.agency, u) is not null
                       and not exists (select 1 from public.notifications n where n.engine_key = v_key || ':' || u));
    if cardinality(v_users) > 0 then
      perform private.grant_review_notify(v.agency, v_users,
        left(btrim(v.title), 150) || ' is due for a check of its official page by ' || to_char((v.recheck_due at time zone 'UTC')::date, 'FMMonth FMDD, YYYY')
          || '. Open it, compare the page with what we recorded, and verify it again.',
        '/programs/grant/' || v.id, v_key);
      v_n := v_n + 1;
    end if;
  end loop;
  for v in
    select c.id, c.owner_agency_id as agency, c.title
    from public.grant_program_candidates c
    where c.status in ('new', 'in_review')
      and private.grant_business_days_between((c.created_at at time zone 'UTC')::date, (now() at time zone 'UTC')::date) > 5
    order by c.created_at, c.id
    limit 500
  loop
    v_key := 'grant_program:candidate_waiting:' || v.id || ':' || v_day;
    v_users := array(select u from unnest(private.grant_agency_admins(v.agency)) u
                     where u is distinct from (select auth.uid()) and private.grant_agency_client(v.agency, u) is not null
                       and not exists (select 1 from public.notifications n where n.engine_key = v_key || ':' || u));
    if cardinality(v_users) > 0 then
      perform private.grant_review_notify(v.agency, v_users,
        'A program lead has waited more than 5 business days: ' || left(btrim(v.title), 150)
          || '. Open Programs to verify and check it against its official page, or dismiss it.',
        '/programs/' || v.id, v_key);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.grant_programs_daily() from public, anon, authenticated, service_role;
