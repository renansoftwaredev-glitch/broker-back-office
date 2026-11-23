-- Grant intelligence Phase 3 Task 43a fix round 1 (task-43a-review.md; ruling T43a-d). 20261115004300 is unchanged; each function re-created here
-- carries its full newest body with only the change named, its security settings, revokes and grants.
--  * M-1: private.grant_knowledge_federal_host (from 20261115000500) names doe.gov, neh.gov and sbir.gov too: the federal grant-making bodies the
--    repo itself names (the knowledge seed's SBA and NEH sources, and the Department of Energy on a recorded Grants.gov notice). FEDERAL_DOMAINS
--    in src/lib/grants/knowledge/licence.ts is the same list (licence.test.ts reads this file). private.grant_knowledge_state_local_host reads it.
--  * M-2 (ruling T42c-d): a change to what the program says about funds while a brief is built never throws the paid work away.
--    private.grant_claim_valid (from 004300) holds a program reference to the brief's own grant's details only; public.grant_brief_save (from
--    004300) marks the saved brief stale when the details' funds_limited and the brief's funds risk disagree.
--  * M-3: private.grant_program_details_links (from 004300) also stales the grant's built briefs when the details' funder changes.
--  * M-4 and M-8: private.grant_program_words_check (from 004300): a quote over 30 words is GR054 (GR039 stays for Open's own evidence, in
--    public.grant_program_verify, from 004300), and the customer-name guard reads the staff's notes only (GR055), never words quoted from the
--    official page.
--  * M-5: one re-check reminder per program a day across both jobs: private.grant_staff_recheck_notices (from 20261114002210) leaves a staff grant
--    with program details to private.grant_programs_daily (from 004300), which tells the program's author too.
--  * M-7: grant_program_candidates.jurisdiction and grant_settings.coverage_states take only STATES (src/lib/grants/facts.ts).

-- ---------------------------------------------------------------- M-1: the federal bodies the repo names

-- As 20261115000500; new (Task 43a fix round 1, M-1): doe.gov, neh.gov and sbir.gov join the list. A federal body's host: under FEDERAL_DOMAINS
-- (the list of knowledge/licence.ts, which its unit test compares with this one), .mil or .fed.us.
create or replace function private.grant_knowledge_federal_host(p_host text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_host like '%.mil' or p_host like '%.fed.us' or exists (
    select 1 from unnest(
      -- FEDERAL_DOMAINS
      array['grants.gov', 'nsf.gov', 'nih.gov', 'hhs.gov', 'energy.gov', 'usda.gov', 'sba.gov', 'ed.gov', 'commerce.gov', 'eda.gov', 'osti.gov', 'ftc.gov', 'ecfr.gov', 'govinfo.gov', 'federalregister.gov', 'sam.gov', 'usaspending.gov', 'doe.gov', 'neh.gov', 'sbir.gov']
    ) d
    where p_host = d or right(p_host, char_length(d) + 1) = '.' || d), false);
$$;
revoke execute on function private.grant_knowledge_federal_host(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M-7: a state is one of STATES

alter table public.grant_program_candidates drop constraint grant_program_candidates_jurisdiction_check;
alter table public.grant_program_candidates add constraint grant_program_candidates_jurisdiction_check check (
  -- STATES (facts.ts)
  jurisdiction in ('AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'PR', 'GU', 'VI', 'AS', 'MP'));
alter table public.grant_settings drop constraint grant_settings_coverage_states_check;
alter table public.grant_settings add constraint grant_settings_coverage_states_check check (
  -- STATES (facts.ts)
  coverage_states <@ array['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'PR', 'GU', 'VI', 'AS', 'MP']);

-- ---------------------------------------------------------------- M-4, M-8: the words a person stores on a program

-- As 20261115004300; new (Task 43a fix round 1, M-4 and M-8): a quote over 30 words is GR054, in words that fit any status (Open's own
-- evidence keeps GR039, in grant_program_verify); and only the staff's notes are held to the customer-name guard (GR055), since a quote is the
-- official page's words as written. From 4300 (ruling T43a-a): the shared quote rule, each quote read as private.grant_quote_clean reads it.
create or replace function private.grant_program_words_check(p_agency_id bigint, p_quotes text[], p_notes text[]) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_names text[];
begin
  if exists (select 1 from unnest(p_quotes) q where cardinality(string_to_array(private.grant_quote_clean(q), ' ')) > 30) then
    raise exception 'A quote from a program''s page can be at most 30 words. Paste only the sentence that says it.' using errcode = 'GR054';
  end if;
  v_names := private.grant_agency_customer_names(p_agency_id);
  if exists (select 1 from unnest(p_notes) t where t is not null and private.grant_names_customer(t, t, false, v_names)) then
    raise exception 'A note on a program is read by everyone in your agency. Leave out the customer''s name.' using errcode = 'GR055';
  end if;
end;
$$;
revoke execute on function private.grant_program_words_check(bigint, text[], text[]) from public, anon, authenticated, service_role;

-- As 20261115004300; new (Task 43a fix round 1, M-4, M-8): GR039 for Open's own evidence over 30 words is checked here; any other quote over
-- 30 words is GR054 and a note naming one of the agency's customers GR055 (private.grant_program_words_check); a quote naming one is kept as
-- the official page writes it. Its comment in 4300 holds the rest.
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

-- ---------------------------------------------------------------- M-2: the funds words changed while a brief was built

-- As 20261115004300; new (Task 43a fix round 1, M-2): a program reference names the details of the brief's own grant; what they say about
-- funds is read by grant_brief_save, which marks the brief stale instead of refusing it. Otherwise as 4300.
create or replace function private.grant_claim_valid(p_claim jsonb, p_refs jsonb, p_agency_id bigint) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_hash text;
  v_refs jsonb := coalesce(p_refs, '[]');
  v_type text := p_claim ->> 'claim_type';
  v_awards bigint[];
  v_numbers jsonb;
  v_bad text;
  v_numbers_ok boolean;
  v_known bigint[];
  v_held text;
begin
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = (p_claim ->> 'brief_id')::bigint;
  if not found then
    return 'brief_not_found';
  end if;
  if jsonb_typeof(v_refs) <> 'array' or exists (select 1 from jsonb_array_elements(v_refs) r where jsonb_typeof(r) <> 'object') then
    return 'refs_not_a_list';
  end if;
  v_hash := (select o.content_hash from public.grant_opportunities o where o.id = v_brief.opportunity_id);

  -- each reference: its target exists for this brief and is one the agency may cite
  select x.reason into v_bad
  from jsonb_array_elements(v_refs) with ordinality r (e, n)
  cross join lateral (select case r.e ->> 'kind'
    when 'fact' then case when not exists (
      select 1 from public.grant_facts f where f.id = (r.e ->> 'fact_id')::bigint and f.workspace_id = v_brief.workspace_id) then 'fact_not_found' end
    when 'finding' then case when not exists (
      select 1 from public.grant_eligibility_findings g where g.id = (r.e ->> 'finding_id')::bigint and g.workspace_id = v_brief.workspace_id) then 'finding_not_found' end
    when 'award' then case when not exists (select 1 from public.grant_awards a where a.id = (r.e ->> 'award_id')::bigint) then 'award_not_found' end
    when 'requirement' then case when not exists (
      select 1 from public.grant_requirements q
      where q.id = (r.e ->> 'requirement_id')::bigint and q.opportunity_id = v_brief.opportunity_id
        and (q.owner_agency_id is null or q.owner_agency_id = p_agency_id) and q.review_state = 'approved'
        and (q.origin = 'source_field' or q.approved_hash = v_hash)) then 'requirement_not_approved' end
    when 'profile_item' then case when not exists (
      select 1 from public.grant_funder_profiles p cross join lateral public.grant_profile_visible_items(p.id, p_agency_id) i
      where p.opportunity_id = v_brief.opportunity_id and private.grant_profile_approved(p.id, p_agency_id)
        and i.id = (r.e ->> 'profile_item_id')::bigint) then 'profile_item_not_approved' end
    when 'section' then case
      when not exists (
        select 1 from public.grant_knowledge_sections s join public.grant_funder_profiles p on s.version_id = any (p.source_version_ids)
        where s.id = (r.e ->> 'section_id')::bigint and p.opportunity_id = v_brief.opportunity_id
          and private.grant_profile_approved(p.id, p_agency_id)) then 'section_not_in_research'
      when r.e ->> 'quote' is null then null
      when coalesce(char_length(private.grant_quote_clean(r.e ->> 'quote')) < 30
                    or cardinality(string_to_array(private.grant_quote_clean(r.e ->> 'quote'), ' ')) < 4, true) then 'section_quote_short'
      when not exists (
        select 1 from public.grant_knowledge_sections s
        where s.id = (r.e ->> 'section_id')::bigint and s.text is not null and private.grant_ai_quote_in(s.text, r.e ->> 'quote')) then 'section_quote_not_found'
      when not exists (
        select 1 from public.grant_knowledge_sections s join public.grant_knowledge_items k on k.id = s.item_id
        where s.id = (r.e ->> 'section_id')::bigint and private.grant_knowledge_allows(k, 'quote')
          and coalesce(cardinality(string_to_array(private.grant_quote_clean(r.e ->> 'quote'), ' '))
                       <= case when k.licence_status = 'link_only' then coalesce(k.max_quote_words, 0) else k.max_quote_words end, true))
        then 'section_quote_licence'
      end
    -- Task 43a (ruling G3C-c): code's own claim on the program's details of the brief's grant, in the brief's agency's sight; never a
    -- model's or a person's claim. Fix round 1 (M-2, ruling T42c-d): whether they still say funds are limited is grant_brief_save's to judge (it
    -- saves and marks the brief stale), so a change while the brief was built never throws the paid work away
    when 'program' then case
      when p_claim ->> 'origin' is distinct from 'code' then 'ref_kind'
      when not exists (
        select 1 from public.grant_program_details d
        where d.opportunity_id = (r.e ->> 'program_id')::bigint and d.opportunity_id = v_brief.opportunity_id
          and (d.owner_agency_id is null or d.owner_agency_id = p_agency_id)) then 'program_not_found' end
    when 'claim' then case when not exists (
      select 1 from public.grant_brief_claims c
      where c.id = (r.e ->> 'ref_claim_id')::bigint and c.brief_id = v_brief.id and c.removed_at is null
        and c.id is distinct from (p_claim ->> 'id')::bigint) then 'claim_not_found' end
    else 'ref_kind' end as reason) x
  where x.reason is not null
  order by r.n
  limit 1;
  if v_bad is not null then
    return v_bad;
  end if;

  if v_type = 'verified_fact' then
    -- every fact it cites is confirmed, on or before its last day, not replaced by an edit, and its evidence not gone
    if exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_facts f on f.id = (r ->> 'fact_id')::bigint
               where r ->> 'kind' = 'fact'
                 and not (f.state = 'confirmed' and (f.valid_until is null or f.valid_until >= current_date) and not private.grant_fact_evidence_gone(f)
                          and not exists (select 1 from public.grant_facts n where n.workspace_id = f.workspace_id and n.supersedes_id = f.id))) then
      return 'fact_not_usable';
    end if;
    -- Task 42d (Minor 8; ruling T42b-b): and a fact of a key is that key's newest fact, never an older value of it. Fix round 1 (M-1): for a
    -- person's claim, here; a code or model claim cites what its build read, and grant_brief_save marks the brief stale when a newer value
    -- was confirmed while it ran, so the paid work is never thrown away
    if p_claim ->> 'origin' = 'staff' and exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_facts f on f.id = (r ->> 'fact_id')::bigint
               where r ->> 'kind' = 'fact' and f.field_key is not null) then
      v_known := private.grant_known_fact_ids(
        (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from public.grant_facts f where f.workspace_id = v_brief.workspace_id), current_date);
      if exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_facts f on f.id = (r ->> 'fact_id')::bigint
                 where r ->> 'kind' = 'fact' and f.field_key is not null and not (f.id = any (v_known))) then
        return 'fact_not_usable';
      end if;
    end if;
    if not exists (select 1 from jsonb_array_elements(v_refs) r where r ->> 'kind' in ('fact', 'finding', 'award')) then
      return 'no_fact_finding_or_award';
    end if;
  elsif v_type = 'official_requirement' then
    -- an approved rule or an official statement of the research, or else a section quote that writes the claim's numbers
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
                   where r ->> 'kind' = 'requirement' or i.claim_type = 'official_requirement') then
      if not exists (select 1 from jsonb_array_elements(v_refs) r where r ->> 'kind' = 'section' and r ->> 'quote' is not null) then
        return 'no_official_source';
      end if;
      if not exists (select 1 from jsonb_array_elements(v_refs) r
                     where r ->> 'kind' = 'section' and r ->> 'quote' is not null
                       -- fix round 1 (M-4): the claim's numbers outside its own whole dates
                       and private.grant_claim_numbers_in(private.grant_without_dates(coalesce(p_claim ->> 'text', '')), r ->> 'quote')
                       -- Task 42a (I-5): and that quote writes each whole date of the claim
                       and not exists (select d.v from private.grant_dates_of(coalesce(p_claim ->> 'text', '')) d (v)
                                       except select q.v from private.grant_dates_of(private.grant_quote_clean(r ->> 'quote')) q (v))) then
        return 'claim_numbers';
      end if;
    end if;
  elsif v_type = 'historical_pattern' then
    if p_claim ->> 'origin' is distinct from 'code' then
      return 'pattern_not_by_code';
    end if;
    if jsonb_typeof(p_claim -> 'computed') is distinct from 'object' then
      return 'pattern_not_computed';
    end if;
    -- at least PATTERN_MIN_AWARDS (3) distinct award records, or the research's own pattern with its numbers. Task 42c (Gate 3C M-1 and M-2,
    -- eval gaps 1 and 4; ruling G3C-d): the records are exactly the grant's linked set (never a selection, as grant_profile_save holds the
    -- research's patterns), and computed is the value grant_pattern_value gives over grant_award_pattern_numbers for its kind and filters.
    -- Task 42d (Minor 5): over the numbers the build read, when the save passes them (grant_brief_save marks the brief stale if they changed)
    v_awards := array(select (r ->> 'award_id')::bigint from jsonb_array_elements(v_refs) r where r ->> 'kind' = 'award');
    v_numbers := coalesce(nullif(p_claim -> 'award_numbers', 'null'::jsonb), public.grant_award_pattern_numbers(v_brief.opportunity_id));
    if not coalesce(cardinality(v_awards) >= 3 and private.grant_ids_distinct(v_awards)
                    and array(select x from unnest(v_awards) x order by x)
                        = array(select x::bigint from jsonb_array_elements_text(v_numbers -> 'award_ids') x order by 1)
                    and p_claim -> 'computed' = private.grant_pattern_value(v_numbers, p_claim -> 'computed' ->> 'pattern_kind',
                                                                             p_claim -> 'computed' -> 'query' -> 'filters'), false)
       and not exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_profile_items i on i.id = (r ->> 'profile_item_id')::bigint
                       where r ->> 'kind' = 'profile_item' and i.claim_type = 'historical_pattern'
                         and coalesce(p_claim -> 'computed' -> 'm' = i.value -> 'm' and p_claim -> 'computed' -> 'n' = i.value -> 'n', false)
                         and (p_claim -> 'computed' -> 'numbers') is not distinct from (i.value -> 'numbers')) then
      return 'pattern_sources';
    end if;
  elsif v_type = 'reasonable_analysis' then
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   left join public.grant_brief_claims c on r ->> 'kind' = 'claim' and c.id = (r ->> 'ref_claim_id')::bigint
                   left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
                   where coalesce(c.claim_type, i.claim_type) <> 'reasonable_analysis') then
      return 'analysis_basis';
    end if;
  elsif v_type = 'missing_evidence' then
    if num_nonnulls(p_claim ->> 'needed_fact_key', p_claim ->> 'needed_doc_kind', p_claim ->> 'needed_other') <> 1 then
      return 'missing_names_one';
    end if;
    -- Task 42d (ruling T42c-b): a person's request for evidence already given (heldEvidence's twin), the facts read by the newest-fact rule
    -- and the documents in hand as documentInHand reads them
    if p_claim ->> 'origin' = 'staff' then
      v_known := private.grant_known_fact_ids(
        (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from public.grant_facts f where f.workspace_id = v_brief.workspace_id), current_date);
      v_held := private.grant_evidence_held(p_claim ->> 'needed_fact_key', p_claim ->> 'needed_doc_kind', p_claim ->> 'needed_other',
        array(select f.field_key from public.grant_facts f where f.id = any (v_known)),
        array(select distinct d.kind from public.grant_documents d join public.vault_documents v on v.id = d.vault_document_id
              where d.workspace_id = v_brief.workspace_id and v.status = 'stored' and (d.kind = 'reviewer_feedback' or d.text_status = 'read')
                and (d.valid_until is null or d.valid_until >= current_date)));
      if v_held is not null then
        return v_held;
      end if;
    end if;
    -- what creates the need; a fact (the disposed-document claim) or a finding (an unknown one) only for code's
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   where r ->> 'kind' in ('requirement', 'profile_item', 'section')
                      or (p_claim ->> 'origin' = 'code' and r ->> 'kind' in ('fact', 'finding', 'program'))) then
      return 'missing_cause';
    end if;
    -- Task 42d (eval gap 6, ruling T42c-a): a cited rule or statement whose stored need is another (needDiffers' twin)
    if exists (select 1 from jsonb_array_elements(v_refs) r
               left join public.grant_requirements q on r ->> 'kind' = 'requirement' and q.id = (r ->> 'requirement_id')::bigint
               left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
               where r ->> 'kind' in ('requirement', 'profile_item')
                 and private.grant_need_differs(p_claim ->> 'needed_fact_key', p_claim ->> 'needed_doc_kind',
                                                coalesce(q.needs_fact_key, i.needs_fact_key), coalesce(q.needs_doc_kind, i.needs_doc_kind))) then
      return 'cause_need_differs';
    end if;
  else
    return 'unknown_label';
  end if;
  -- Task 37 (carry 5; fix round 1, T37-a): a staff claim's numbers, from the cited sources its label reads (checkBrief's rule)
  if p_claim ->> 'origin' = 'staff' then
    with src as (
      select r ->> 'kind' as kind, coalesce(c.claim_type, i.claim_type) as claim_type,
             private.grant_quote_clean(concat_ws(' ', f.claim, f.quote, g.requirement_text, g.explanation, q.requirement_text, i.text, i.quote, c.text,
               case when r ->> 'kind' = 'section' then r ->> 'quote' end, a.recipient_name, a.recipient_state, a.fiscal_year::text,
               trim_scale(a.amount_obligated_cents / 100.0)::text, a.award_date::text)) as words -- fix round 1 (M-3): and the award date
      from jsonb_array_elements(v_refs) r
      left join public.grant_facts f on r ->> 'kind' = 'fact' and f.id = (r ->> 'fact_id')::bigint
      left join public.grant_eligibility_findings g on r ->> 'kind' = 'finding' and g.id = (r ->> 'finding_id')::bigint
      left join public.grant_requirements q on r ->> 'kind' = 'requirement' and q.id = (r ->> 'requirement_id')::bigint
      left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
      left join public.grant_brief_claims c on r ->> 'kind' = 'claim' and c.id = (r ->> 'ref_claim_id')::bigint
      left join public.grant_awards a on r ->> 'kind' = 'award' and a.id = (r ->> 'award_id')::bigint
    ), said as (
      -- fix round 1 (M-4): the claim's numbers outside its own whole dates, which dated reads whole
      select n.v from private.grant_numbers_of(private.grant_without_dates(coalesce(p_claim ->> 'text', ''))) n (v)
    ), dated as (
      -- Task 42a (Gate 3C I-5; spec §6.1 S8): each whole date the claim writes is a date of ONE cited source, never pieced from several
      select d.v from private.grant_dates_of(coalesce(p_claim ->> 'text', '')) d (v)
    )
    select case
      -- a verified fact: from its facts, findings and award records, never from a rule
      when v_type = 'verified_fact' then not exists (
        select s.v from said s except
        select x.v from src cross join lateral private.grant_numbers_of(src.words) x (v) where src.kind in ('fact', 'finding', 'award'))
        and not exists (select 1 from dated d where not exists (
          select 1 from src cross join lateral private.grant_dates_of(src.words) y (v) where src.kind in ('fact', 'finding', 'award') and y.v = d.v))
      -- an official requirement: one rule, official statement or section quote writes every number and every whole date
      -- fix round 1 (M-4): a claim with no number left but a whole date is not exempt (its date is checked below)
      when v_type = 'official_requirement' then (not exists (select 1 from said) and not exists (select 1 from dated)) or exists (
        select 1 from src
        where (src.kind in ('requirement', 'section') or (src.kind = 'profile_item' and src.claim_type = 'official_requirement'))
          and not exists (select s.v from said s except select x.v from private.grant_numbers_of(src.words) x (v))
          and not exists (select d.v from dated d except select y.v from private.grant_dates_of(src.words) y (v)))
      -- an analysis built on a pattern writes no number; any other analysis and a missing item, from every cited source, each date from one
      when v_type = 'reasonable_analysis' and exists (select 1 from src where src.claim_type = 'historical_pattern')
        then not exists (select 1 from said) and not exists (select 1 from dated) -- fix round 1 (M-4): nor a date
      else not exists (select s.v from said s except select x.v from src cross join lateral private.grant_numbers_of(src.words) x (v))
        and not exists (select 1 from dated d where not exists (
          select 1 from src cross join lateral private.grant_dates_of(src.words) y (v) where y.v = d.v))
    end into v_numbers_ok;
    if not v_numbers_ok then
      return 'staff_numbers';
    end if;
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_claim_valid(jsonb, jsonb, bigint) from public, anon, authenticated, service_role;

-- As 20261115004300; new (Task 43a fix round 1, M-2, ruling T42c-d): a brief whose funds risk and the program's details disagree at the save
-- (funds limited, or no longer, while it was built) is saved and marked stale with "What the program says about its funds changed while it
-- was built."; the reasons join in one sentence, the earlier ones word for word. Otherwise as 4300.
create or replace function public.grant_brief_save(p_brief_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_claims jsonb := coalesce(p -> 'claims', '[]');
  v_notes jsonb := coalesce(p -> 'section_notes', '{}');
  v_ids jsonb;
  v_bad text;
  v_numbers jsonb := nullif(p -> 'award_numbers', 'null'::jsonb);
  v_live jsonb;
  v_awards boolean;
  v_facts boolean;
  v_funds boolean;
  v_parts text[];
  v_reason text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'claims', 'section_notes', 'dropped', 'recommendation_proposed', 'recommendation_cap', 'facts_used', 'awards_used', 'missing_keys',
       'professional_points', 'prompt_version', 'schema_version', 'research_run_id', 'award_numbers'))
     or jsonb_typeof(coalesce(v_numbers, '{}')) <> 'object'
     or jsonb_typeof(v_claims) <> 'array' or jsonb_typeof(v_notes) <> 'object'
     or jsonb_typeof(p -> 'dropped') is distinct from 'number' or p ->> 'recommendation_cap' is null
     or jsonb_typeof(coalesce(p -> 'facts_used', '[]')) <> 'array' or jsonb_typeof(coalesce(p -> 'awards_used', '[]')) <> 'array'
     or exists (select 1 from unnest(array['missing_keys', 'professional_points']) k
                where jsonb_typeof(coalesce(p -> k, '[]')) <> 'array'
                   or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p -> k) = 'array' then p -> k else '[]' end) x
                              where jsonb_typeof(x) <> 'string'))
     or exists (select 1 from jsonb_array_elements(v_claims) e
                where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'key') is distinct from 'string'
                   or coalesce(e ->> 'origin', '') not in ('code', 'model') or jsonb_typeof(coalesce(e -> 'refs', '[]')) <> 'array'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(e) = 'object' then e else '{}' end) k where k not in (
                        'key', 'section', 'claim_type', 'text', 'origin', 'confidence', 'computed', 'needed_fact_key', 'needed_doc_kind', 'needed_other',
                        'needs', 'refs')))
     or (select count(*) <> count(distinct e ->> 'key') from jsonb_array_elements(v_claims) e)
     or exists (select 1 from jsonb_array_elements(v_claims) e
                cross join jsonb_array_elements(case when jsonb_typeof(e -> 'refs') = 'array' then e -> 'refs' else '[]' end) r
                where jsonb_typeof(r) <> 'object'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(r) = 'object' then r else '{}' end) k
                              where k not in ('kind', 'id', 'quote', 'char_start', 'char_end'))
                   or jsonb_typeof(r -> 'id') is distinct from case when r ->> 'kind' = 'claim' then 'string' else 'number' end
                   or (r ->> 'kind' = 'claim' and (r ->> 'id' = e ->> 'key'
                                                   or not exists (select 1 from jsonb_array_elements(v_claims) o where o ->> 'key' = r ->> 'id'))))
     -- each of the twelve sections has claims or a note saying why it has none, never both
     or exists (select 1 from jsonb_each(v_notes) n
                -- BRIEF_SECTIONS (claims.ts)
                where n.key not in ('eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation')
                   or coalesce(n.value #>> '{}', '') not in ('no_supported_claims', 'all_claims_dropped', 'inputs_missing') or jsonb_typeof(n.value) <> 'string'
                   or exists (select 1 from jsonb_array_elements(v_claims) e where e ->> 'section' = n.key))
     or (select count(distinct e ->> 'section') from jsonb_array_elements(v_claims) e) + (select count(*) from jsonb_object_keys(v_notes)) <> 12 then
    raise exception 'A brief saves its claims with their sources, a reason for each section with none, and its dropped count and cap.'
      using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_claims) e where private.grant_banned_words(e ->> 'text') or private.grant_banned_words(e ->> 'needed_other'))
     or private.grant_banned_words(v_notes::text) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;

  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built is saved, once.' using errcode = '22023';
  end if;

  -- each claim takes its id first, so a claim reference is written with the id of the key it names
  v_ids := (select coalesce(jsonb_object_agg(s.k, nextval(pg_get_serial_sequence('public.grant_brief_claims', 'id'))), '{}')
            from (select e ->> 'key' as k from jsonb_array_elements(v_claims) with ordinality x (e, o) order by o) s);
  insert into public.grant_brief_claims (id, client_id, workspace_id, brief_id, section, position, claim_type, text, origin, confidence, computed,
                                         needed_fact_key, needed_doc_kind, needed_other, needs)
  overriding system value
  select (v_ids ->> (x.e ->> 'key'))::bigint, v_brief.client_id, v_brief.workspace_id, v_brief.id, x.e ->> 'section',
         (row_number() over (partition by x.e ->> 'section' order by x.o) - 1)::int, x.e ->> 'claim_type', x.e ->> 'text', x.e ->> 'origin',
         x.e ->> 'confidence', nullif(x.e -> 'computed', 'null'::jsonb), x.e ->> 'needed_fact_key', x.e ->> 'needed_doc_kind', x.e ->> 'needed_other',
         coalesce(x.e ->> 'needs', 'none')
  from jsonb_array_elements(v_claims) with ordinality x (e, o);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id,
                                             award_id, section_id, ref_claim_id, program_id, quote, char_start, char_end)
  select v_brief.client_id, v_brief.workspace_id, v_brief.id, (v_ids ->> (x.e ->> 'key'))::bigint, r ->> 'kind',
         case when r ->> 'kind' = 'fact' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'finding' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'requirement' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'profile_item' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'award' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'section' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'claim' then (v_ids ->> (r ->> 'id'))::bigint end, case when r ->> 'kind' = 'program' then (r ->> 'id')::bigint end,
         r ->> 'quote', (r ->> 'char_start')::int, (r ->> 'char_end')::int
  from jsonb_array_elements(v_claims) with ordinality x (e, o)
  cross join jsonb_array_elements(coalesce(x.e -> 'refs', '[]')) r;

  -- the first stored claim that does not fit its label, as the brief's agency reads the research; Task 42d: with the numbers the build read
  select x.reason into v_bad
  from (select c.id, private.grant_claim_valid(to_jsonb(c) || jsonb_build_object('award_numbers', v_numbers),
                 coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from public.grant_brief_claim_refs r where r.claim_id = c.id), '[]'),
                 (select k.agency_id from public.clients k where k.id = v_brief.client_id)) as reason
        from public.grant_brief_claims c where c.brief_id = v_brief.id) x
  where x.reason is not null
  order by x.id
  limit 1;
  if v_bad is not null then
    raise exception 'A statement''s sources do not fit its label (%).', v_bad using errcode = '23514';
  end if;

  update public.grant_strategy_briefs b
  set status = 'ready', built_at = now(), section_notes = v_notes, dropped = (p ->> 'dropped')::int,
      recommendation_proposed = p ->> 'recommendation_proposed', recommendation_cap = p ->> 'recommendation_cap',
      facts_used = coalesce(p -> 'facts_used', '[]'), awards_used = coalesce(p -> 'awards_used', '[]'),
      missing_keys = array(select jsonb_array_elements_text(coalesce(p -> 'missing_keys', '[]'))),
      professional_points = coalesce(p -> 'professional_points', '[]'), prompt_version = p ->> 'prompt_version',
      schema_version = p ->> 'schema_version', research_run_id = (p ->> 'research_run_id')::bigint, draft_claims = '{}'
  where b.id = v_brief.id
  returning b.* into v_brief;
  update public.grant_strategy_briefs b set status = 'superseded'
  where b.application_id = v_brief.application_id and b.id <> v_brief.id and b.status in ('ready', 'stale');
  -- Task 42d (Minor 5): the paid work is kept, and the brief says it is out of date when the linked records changed while it was built. Fix
  -- round 1 (M-1): or when a newer value of a fact a code or model claim cites was confirmed while it ran (grant_claim_valid leaves that to here)
  v_live := case when v_numbers is not null then public.grant_award_pattern_numbers(v_brief.opportunity_id) end;
  v_awards := exists (select 1 from unnest(array['award_ids', 'm', 'capped', 'listings', 'fiscal_years', 'kinds']) k
                      where v_numbers is not null and v_numbers -> k is distinct from v_live -> k);
  v_facts := exists (select 1 from public.grant_brief_claims c join public.grant_brief_claim_refs r on r.claim_id = c.id
                     join public.grant_facts f on f.id = r.fact_id
                     where c.brief_id = v_brief.id and c.claim_type = 'verified_fact' and c.origin in ('code', 'model') and f.field_key is not null
                       and not (f.id = any (private.grant_known_fact_ids(
                         (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.grant_facts x where x.workspace_id = v_brief.workspace_id), current_date))));
  -- Task 43a fix round 1 (M-2, ruling T42c-d): or when the program's details and the brief disagree on funds (code writes the funds risk exactly
  -- when the details it read said funds are limited), so they changed while it was built
  v_funds := exists (select 1 from public.grant_program_details d where d.opportunity_id = v_brief.opportunity_id and d.funds_limited)
             is distinct from exists (select 1 from public.grant_brief_claim_refs r where r.brief_id = v_brief.id and r.kind = 'program');
  v_parts := array_remove(array[case when v_awards then 'the award records linked to this grant' end, case when v_facts then 'a fact it cites' end,
                                case when v_funds then 'what the program says about its funds' end], null);
  v_reason := case cardinality(v_parts) when 0 then null when 1 then v_parts[1] when 2 then v_parts[1] || ' and ' || v_parts[2]
                   else v_parts[1] || ', ' || v_parts[2] || ' and ' || v_parts[3] end;
  v_reason := upper(left(v_reason, 1)) || substr(v_reason, 2) || ' changed while it was built.';
  if v_reason is null then
    perform private.grant_brief_ready_notify(v_brief, v_brief.requested_by);
  else
    -- fix round 1 (I-3): one notice to each person, the requester and the workspace's assigned staff, with one story and who acts; no "ready"
    perform public.grant_briefs_mark_stale(array[v_brief.id], v_reason);
    perform private.grant_notify(v_brief.client_id,
      array_append(array(select s.user_id from public.grant_workspace_staff s join public.grant_workspaces w on w.id = s.workspace_id
                         where s.workspace_id = v_brief.workspace_id and w.status = 'active'), v_brief.requested_by),
      'The strategy brief for ' || (select left(btrim(o.title), 100) from public.grant_opportunities o where o.id = v_brief.opportunity_id)
        || ' was built, but it is already out of date: ' || lower(left(v_reason, 1)) || substr(v_reason, 2, char_length(v_reason) - 2)
        || '. Build it again on the Strategy page before it is approved.',
      '/clients/' || v_brief.client_id || '/grants/applications/' || v_brief.application_id || '/strategy', 'grant_brief_stale_at_save:' || v_brief.id);
  end if;
end;
$$;
revoke execute on function public.grant_brief_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_brief_save(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- M-3: the details' funder changed

-- As 20261115004300; new (Task 43a fix round 1, M-3): the grant's ready and approved briefs are stale too (private.grant_briefs_stale), told once
-- per change. Fires on the details' insert with a funder and on a change of it, as before.
create or replace function private.grant_program_details_links() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.grant_award_links_rebuild(new.opportunity_id);
  -- fix round 1 (M-3): its built briefs were read under the old funder (its AI-use rule and research among them)
  perform private.grant_briefs_stale(array(select b.id from public.grant_strategy_briefs b where b.opportunity_id = new.opportunity_id),
    'The program''s funder changed since it was built.',
    'grant_brief_stale:program_funder:' || new.opportunity_id || ':' || coalesce(new.funder_id::text, 'none'));
  return null;
end;
$$;
revoke execute on function private.grant_program_details_links() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M-5: one re-check reminder per program a day

-- As 20261114002210; new (Task 43a fix round 1, M-5): a staff grant with program details is left to private.grant_programs_daily, so a program
-- gets one re-check reminder a day. Otherwise as 2210 (Minor 6: those already told are left out before the 500 limit).
create or replace function private.grant_staff_recheck_notices() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_n int := 0;
begin
  for v in
    select o.id, o.owner_agency_id, o.created_by, o.title, 'grant_review:recheck:' || o.id || ':' || (o.recheck_due at time zone 'UTC')::date as key
    from public.grant_opportunities o
    where o.source_key = 'staff' and o.review_state = 'approved' and o.recheck_due <= now() and o.created_by is not null
      -- Task 43a fix round 1 (M-5): a program's reminder is private.grant_programs_daily's, its author's included
      and not exists (select 1 from public.grant_program_details d where d.opportunity_id = o.id)
      and not exists (select 1 from public.notifications n
                      where n.user_id = o.created_by
                        and n.engine_key = 'grant_review:recheck:' || o.id || ':' || (o.recheck_due at time zone 'UTC')::date || ':' || o.created_by)
    order by o.recheck_due, o.id
    limit 500
  loop
    perform private.grant_review_notify(v.owner_agency_id, array[v.created_by],
      left(btrim(v.title), 150) || ' is due for its 30-day re-check. Check its official page; an owner or admin approves it again on Review.',
      '/' || v.id, v.key);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.grant_staff_recheck_notices() from public, anon, authenticated, service_role;

-- As 20261115004300; new (Task 43a fix round 1, M-5): a program's re-check reminder goes to its author too (private.grant_staff_recheck_notices
-- leaves programs to this job), so each program gets one reminder a day; and an item counts only when someone who can be told was (one with a
-- client to file it under, never the person acting). Leads still go to owners and admins. Otherwise as 4300.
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
        '/' || v.id, v_key);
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
