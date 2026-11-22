-- Grant intelligence Phase 3 Task 43a (spec §4.6, §12.2 to §12.4, §12.6; Review Focus 3; rulings T43a-a, T43a-b, T43a-c; task-43a-carries.md):
-- program candidates, details and verification. Milestone 3D begins.
--  * grant_program_details: one row per grant with program data, keyed by its grant; owner_agency_id is the grant's (a trigger copies it), and
--    it is read by the grant's own rule (T43a-b). Null in a limit field means "not stated by the program", never "no limit".
--  * grant_program_candidates: an agency's program leads, never a grant. grant_program_verifications: an agency's evidence history of a
--    program (opportunity_id) or of a lead tried and not verified (candidate_id only, status unverifiable).
--  * grant_settings gains service_expense_types and coverage_states; grant_settings_services_save (owner or admin, GR004), audited.
--  * Member writers, any staff, audited as grant_program.<verb>: grant_program_candidate_add, grant_program_candidate_set (a third unverifiable
--    try dismisses the lead), grant_program_verify (GR039 for Open without its evidence or with a quote over 30 words; GR053 for words naming one
--    of the agency's customers, T43a-a) and grant_program_retire. "A program is waiting for review" goes to owners and admins once per
--    verification (T43a-c).
--  * private.grant_program_recheck_due: spec §12.3's windows. Service role: grant_program_flag (a program moves down only).
--    private.grant_programs_daily and pg_cron grants-programs-daily at 06:30 UTC: once a day per item.
--  * Carry 1 (ruling G3A-c): public.grant_funder_of falls back to the program details' funder, so the AI-rule gate
--    (public.grant_ai_drafting_scope, whose SQL-standard body is bound to it) reads a staff grant's funder.
--  * Carry 3 (Task 10 review): spec §9.2's program link (a shared Assistance Listing and the same funder or a child of it) now reaches staff and
--    private grants through that funder: a change of the details' funder rebuilds the grant's award links. No new link rule.
--  * Carry 2 (ruling G3A-d, Gate 3A M-3): public.grant_knowledge_item_review refuses public_domain_us_gov for a state, county or city host
--    (private.grant_knowledge_state_local_host, the twin of stateLocalHost in src/lib/grants/knowledge/licence.ts), with GR032.
--  * Carry 4 (ruling G3C-c, eval gap 8): a brief claim of code's may cite a program's details (reference kind program): the reference table,
--    private.grant_claim_valid and public.grant_brief_save; the grant's built briefs go stale when what its program says about funds changes.

-- ---------------------------------------------------------------- tables

create table public.grant_program_details (
  opportunity_id bigint primary key references public.grant_opportunities (id) on delete cascade,
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- the grant's (copied by the trigger below); null: a public record
  funder_id bigint references public.grant_funders (id), -- a staff-entered or non-federal grant's funder (spec §4.1)
  coverage text check (coverage in ('federal', 'state', 'local', 'foundation', 'corporate', 'industry', 'economic_development', 'workforce_training',
                                    'research_innovation', 'other')), -- grant_sources.coverage's values
  eligible_expense_types text[] not null default '{}'
    check (eligible_expense_types <@ array['software', 'crm', 'website', 'ecommerce', 'marketing', 'advertising', 'training', 'equipment', 'consulting', 'other']),
  excluded_expense_types text[] not null default '{}'
    check (excluded_expense_types <@ array['software', 'crm', 'website', 'ecommerce', 'marketing', 'advertising', 'training', 'equipment', 'consulting', 'other']),
  expense_quote text check (char_length(expense_quote) between 1 and 2000), -- the program's own words
  excluded_quote text check (char_length(excluded_quote) between 1 and 2000),
  payment_basis text not null default 'not_stated' check (payment_basis in ('reimbursement', 'advance', 'direct_to_vendor', 'mixed', 'not_stated')),
  funds_limited boolean not null default false, -- "until funds are exhausted", or first come, first served
  funds_quote text check (char_length(funds_quote) between 1 and 2000), -- the program's own words that say so (carry 4: the brief's risk cites them)
  window_type text not null default 'not_stated' check (window_type in ('fixed', 'rolling', 'first_come', 'recurring_annual', 'not_stated')),
  deadline_kind text not null default 'not_stated' check (deadline_kind in ('full_application', 'loi', 'eligibility_form', 'not_stated')),
  -- the limits: null is "not stated by the program"
  reapply_limit int check (reapply_limit >= 1), -- the awards one business may receive
  approved_provider_required text not null default 'not_stated' check (approved_provider_required in ('yes', 'no', 'not_stated')),
  provider_list_url text check (provider_list_url ~ '^https://[^[:space:]]+$' and char_length(provider_list_url) <= 2000),
  quotes_required int check (quotes_required >= 0),
  retired_at timestamptz,
  retired_reason text check (char_length(btrim(retired_reason)) between 1 and 1000), -- the page's words or where it now leads
  flagged_at timestamptz, -- set by grant_program_flag; cleared only by an approval with newer evidence (Task 43b)
  flags text[] not null default '{}'
    check (flags <@ array['status_word', 'date_changed', 'amount_changed', 'redirect', 'not_found', 'dns_failure', 'robots_disallow']),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_program_details_funds_check check (not funds_limited or funds_quote is not null),
  constraint grant_program_details_retired_check check ((retired_at is null) = (retired_reason is null)),
  constraint grant_program_details_flagged_check check ((flagged_at is null) = (flags = '{}'))
);
create index grant_program_details_owner_agency_idx on public.grant_program_details (owner_agency_id);
create index grant_program_details_funder_idx on public.grant_program_details (funder_id);

create table public.grant_program_candidates (
  id bigint generated always as identity primary key,
  owner_agency_id bigint not null references public.agencies (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 1000),
  funder_name text check (char_length(funder_name) <= 500),
  jurisdiction text check (jurisdiction ~ '^[A-Z]{2}$'), -- a state code, as grant_sources.jurisdiction; null: national or not known
  coverage text check (coverage in ('federal', 'state', 'local', 'foundation', 'corporate', 'industry', 'economic_development', 'workforce_training',
                                    'research_innovation', 'other')),
  lead_url text not null check (lead_url ~ '^https://[^[:space:]]+$' and char_length(lead_url) <= 2000),
  lead_source text not null check (lead_source in ('staff', 'monitor_alert', 'aggregator_seat', 'sbdc', 'news', 'client', 'other')),
  official_url text check (official_url ~ '^https://[^[:space:]]+$' and char_length(official_url) <= 2000), -- null until found
  status text not null default 'new' check (status in ('new', 'in_review', 'verified', 'unverifiable', 'duplicate', 'dismissed')),
  opportunity_id bigint references public.grant_opportunities (id) on delete cascade, -- the grant it became
  tries int not null default 0 check (tries >= 0), -- the tries that could not verify it (spec §12.3: three, then dismissed)
  last_tried_at timestamptz,
  note text check (char_length(note) <= 2000),
  created_by uuid, -- no foreign key: the record outlives the account
  assigned_to uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_program_candidates_verified_check check ((status = 'verified') = (opportunity_id is not null))
);
create index grant_program_candidates_owner_agency_idx on public.grant_program_candidates (owner_agency_id, status);
create index grant_program_candidates_opportunity_idx on public.grant_program_candidates (opportunity_id);

create table public.grant_program_verifications (
  id bigint generated always as identity primary key,
  owner_agency_id bigint not null references public.agencies (id) on delete cascade,
  opportunity_id bigint references public.grant_opportunities (id) on delete cascade, -- null: a lead tried and not verified
  candidate_id bigint references public.grant_program_candidates (id) on delete cascade,
  status_set text not null check (status_set in ('open', 'upcoming', 'closed', 'retired', 'unverifiable')),
  evidence jsonb not null default '[]' check (jsonb_typeof(evidence) = 'array'), -- each { url, quote, seen_at, snapshot_hash }
  for_profit_quote text check (char_length(for_profit_quote) between 1 and 2000),
  for_profit_url text check (for_profit_url ~ '^https://[^[:space:]]+$' and char_length(for_profit_url) <= 2000),
  contact_note text check (char_length(contact_note) between 1 and 2000), -- who at the program office confirmed, when a call or email was needed
  verified_by uuid not null, -- no foreign key, as created_by
  verified_at timestamptz not null default now(),
  second_reviewer uuid,
  second_reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_program_verifications_target_check check (num_nonnulls(opportunity_id, candidate_id) >= 1 and (opportunity_id is not null or status_set = 'unverifiable')),
  constraint grant_program_verifications_second_check check ((second_reviewer is null) = (second_reviewed_at is null))
);
create index grant_program_verifications_opportunity_idx on public.grant_program_verifications (opportunity_id, verified_at);
create index grant_program_verifications_owner_agency_idx on public.grant_program_verifications (owner_agency_id);
create index grant_program_verifications_candidate_idx on public.grant_program_verifications (candidate_id);

create trigger set_updated_at before update on public.grant_program_details for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_program_candidates for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_program_verifications for each row execute function private.set_updated_at();

-- every free-text column a person writes (CR020: an SSN, a card number or an EIN)
create trigger reject_sensitive_title before insert or update of title on public.grant_program_candidates
  for each row execute function private.grant_reject_sensitive('title');
create trigger reject_sensitive_funder_name before insert or update of funder_name on public.grant_program_candidates
  for each row execute function private.grant_reject_sensitive('funder_name');
create trigger reject_sensitive_note before insert or update of note on public.grant_program_candidates
  for each row execute function private.grant_reject_sensitive('note');
create trigger reject_sensitive_evidence before insert or update of evidence on public.grant_program_verifications
  for each row execute function private.grant_reject_sensitive('evidence');
create trigger reject_sensitive_for_profit_quote before insert or update of for_profit_quote on public.grant_program_verifications
  for each row execute function private.grant_reject_sensitive('for_profit_quote');
create trigger reject_sensitive_contact_note before insert or update of contact_note on public.grant_program_verifications
  for each row execute function private.grant_reject_sensitive('contact_note');
create trigger reject_sensitive_expense_quote before insert or update of expense_quote on public.grant_program_details
  for each row execute function private.grant_reject_sensitive('expense_quote');
create trigger reject_sensitive_excluded_quote before insert or update of excluded_quote on public.grant_program_details
  for each row execute function private.grant_reject_sensitive('excluded_quote');
create trigger reject_sensitive_funds_quote before insert or update of funds_quote on public.grant_program_details
  for each row execute function private.grant_reject_sensitive('funds_quote');
create trigger reject_sensitive_retired_reason before insert or update of retired_reason on public.grant_program_details
  for each row execute function private.grant_reject_sensitive('retired_reason');

-- the details' owner is always their grant's, whoever writes
create function private.grant_program_details_owner() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.owner_agency_id := (select o.owner_agency_id from public.grant_opportunities o where o.id = new.opportunity_id);
  return new;
end;
$$;
revoke execute on function private.grant_program_details_owner() from public, anon, authenticated, service_role;
create trigger grant_program_details_owner before insert or update of opportunity_id, owner_agency_id on public.grant_program_details
  for each row execute function private.grant_program_details_owner();

alter table public.grant_settings
  add column service_expense_types text[] not null default '{}'
    check (service_expense_types <@ array['software', 'crm', 'website', 'ecommerce', 'marketing', 'advertising', 'training', 'equipment', 'consulting', 'other']),
  add column coverage_states text[] not null default '{}' check (array_to_string(coverage_states, ',') ~ '^([A-Z]{2}(,[A-Z]{2})*)?$');

-- ---------------------------------------------------------------- who reads (ruling T43a-b)

alter table public.grant_program_details enable row level security;
alter table public.grant_program_candidates enable row level security;
alter table public.grant_program_verifications enable row level security;
revoke all on public.grant_program_details, public.grant_program_candidates, public.grant_program_verifications from public, anon, authenticated, service_role;
grant select on public.grant_program_details, public.grant_program_candidates, public.grant_program_verifications to authenticated, service_role;
-- details: the grant's own rule (a public grant's, any agency member; a private grant's, its agency only), and the grant visible
create policy grant_program_details_select on public.grant_program_details for select to authenticated
  using (((owner_agency_id is null and (select private.is_any_agency_member()))
          or owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))))
         and exists (select 1 from public.grant_opportunities o where o.id = opportunity_id));
-- leads and verifications are the agency's own; one tied to a grant also needs the grant visible
create policy grant_program_candidates_select on public.grant_program_candidates for select to authenticated
  using (owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff'])))
         and (opportunity_id is null or exists (select 1 from public.grant_opportunities o where o.id = opportunity_id)));
create policy grant_program_verifications_select on public.grant_program_verifications for select to authenticated
  using (owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff'])))
         and (opportunity_id is null or exists (select 1 from public.grant_opportunities o where o.id = opportunity_id)));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- carry 1: the grant's funder (ruling G3A-c)

-- As 20261115000400; new (Task 43a): when (source_key, funder_code) maps to no funder, the funder named in the grant's program details (spec
-- §4.1: a staff-entered or non-federal grant names its funder there). Security invoker: read as the caller reads the grant and its details.
create or replace function public.grant_funder_of(p_opportunity_id bigint) returns bigint
language sql stable security invoker set search_path = ''
as $$
  select coalesce(
    (select c.funder_id from public.grant_opportunities o
     join public.grant_funder_codes c on c.source_key = o.source_key and c.code = o.funder_code
     where o.id = p_opportunity_id),
    (select d.funder_id from public.grant_program_details d where d.opportunity_id = p_opportunity_id));
$$;
revoke execute on function public.grant_funder_of(bigint) from public, anon;
grant execute on function public.grant_funder_of(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- carry 3: award links follow the details' funder

-- The grant's award links are rebuilt when its details name a funder or another one (grant_award_links_rebuild, as 20261115004200: §9.2's
-- program rule, now able to find a staff or private grant's funder through grant_funder_of). No API role calls it.
create function private.grant_program_details_links() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.grant_award_links_rebuild(new.opportunity_id);
  return null;
end;
$$;
revoke execute on function private.grant_program_details_links() from public, anon, authenticated, service_role;
create trigger grant_program_details_award_links_new after insert on public.grant_program_details
  for each row when (new.funder_id is not null) execute function private.grant_program_details_links();
create trigger grant_program_details_award_links after update of funder_id on public.grant_program_details
  for each row when (old.funder_id is distinct from new.funder_id) execute function private.grant_program_details_links();

-- ---------------------------------------------------------------- helpers (SQL only)

-- spec §12.3's re-check windows: Open 7 days after seen_at, or 1 day when the close date is within 14 days of it; Upcoming 7 days, or the open
-- date (its start, in UTC) if sooner; Closed 30 days; Unverifiable 30 days. Null for any other state (Retired: none).
create function private.grant_program_recheck_due(p_status text, p_seen_at timestamptz, p_close_date date, p_open_date date) returns timestamptz
language sql immutable set search_path = ''
as $$
  select case p_status
    when 'open' then p_seen_at + case when p_close_date <= (p_seen_at at time zone 'UTC')::date + 14 then interval '1 day' else interval '7 days' end
    when 'upcoming' then least(p_seen_at + interval '7 days', p_open_date::timestamp at time zone 'UTC')
    when 'closed' then p_seen_at + interval '30 days'
    when 'unverifiable' then p_seen_at + interval '30 days'
  end;
$$;
revoke execute on function private.grant_program_recheck_due(text, timestamptz, date, date) from public, anon, authenticated, service_role;

-- An official page's host, its leading "www." dropped, so www.example.gov and example.gov are one site; null for an address that is not one
create function private.grant_page_host(p_url text) returns text
language sql immutable set search_path = ''
as $$
  select regexp_replace(private.grant_knowledge_host(p_url), '^www\.', '');
$$;
revoke execute on function private.grant_page_host(text) from public, anon, authenticated, service_role;

-- Weekdays from the day after p_from through p_to (Saturdays and Sundays do not count; public holidays do); 0 when p_to is not later
create function private.grant_business_days_between(p_from date, p_to date) returns int
language sql immutable set search_path = ''
as $$
  select count(*)::int from generate_series(1, p_to - p_from) i where extract(isodow from p_from + i) < 6;
$$;
revoke execute on function private.grant_business_days_between(date, date) from public, anon, authenticated, service_role;

-- The agency's customers' names: its grant workspaces' companies and their confirmed legal names (as grant_profile_item_add gathers them)
create function private.grant_agency_customer_names(p_agency_id bigint) returns text[]
language sql stable security definer set search_path = ''
as $$
  select array(select c.name from public.grant_workspaces w join public.clients k on k.id = w.client_id join public.companies c on c.id = w.company_id
               where k.agency_id = p_agency_id
               union
               select f.value #>> '{}' from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
               join public.clients k on k.id = w.client_id
               where k.agency_id = p_agency_id and f.field_key = 'legal_name' and f.state = 'confirmed');
$$;
revoke execute on function private.grant_agency_customer_names(bigint) from public, anon, authenticated, service_role;

-- Ruling T43a-a: the shared quote rule on the words a person stores on a program. Each quote, read as private.grant_quote_clean reads it, is at
-- most 30 words (STATE_LOCAL_QUOTE_WORDS; GR039, the brief's code), and no quote or note names one of the agency's customers
-- (private.grant_names_customer, GR053): every staff member of the agency reads a program and its leads, whichever customers they serve.
create function private.grant_program_words_check(p_agency_id bigint, p_quotes text[], p_notes text[]) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_names text[];
begin
  if exists (select 1 from unnest(p_quotes) q where cardinality(string_to_array(private.grant_quote_clean(q), ' ')) > 30) then
    raise exception 'A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.'
      using errcode = 'GR039';
  end if;
  v_names := private.grant_agency_customer_names(p_agency_id);
  if exists (select 1 from unnest(p_quotes || p_notes) t where t is not null and private.grant_names_customer(t, t, false, v_names)) then
    raise exception 'Write only what the funder''s document says. This statement names one of your customers.' using errcode = 'GR053';
  end if;
end;
$$;
revoke execute on function private.grant_program_words_check(bigint, text[], text[]) from public, anon, authenticated, service_role;

-- One more try that could not verify a lead (spec §12.3): it counts, with its time, and the third dismisses the lead
create function private.grant_program_candidate_try(p_id bigint) returns void
language sql set search_path = ''
as $$
  update public.grant_program_candidates c
  set tries = c.tries + 1, last_tried_at = now(), status = case when c.tries + 1 >= 3 then 'dismissed' else 'unverifiable' end
  where c.id = p_id;
$$;
revoke execute on function private.grant_program_candidate_try(bigint) from public, anon, authenticated, service_role;

-- 22023 when p_user is set and is not a member of p_agency_id
create function private.grant_program_assignee_check(p_agency_id bigint, p_user text) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p_user is not null and not exists (select 1 from public.agency_members m where m.agency_id = p_agency_id and m.user_id = p_user::uuid) then
    raise exception 'Assign the lead to a member of your agency.' using errcode = '22023';
  end if;
end;
$$;
revoke execute on function private.grant_program_assignee_check(bigint, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the services we sell and the states we cover (spec §12.5, §12.6)

-- Saves p_agency_id's service_expense_types and coverage_states (each a list; one p leaves out keeps its value), each once and in order, the
-- states as capital codes. 42501 for an agency the caller is not in, GR004 for staff, 22023 for another shape, 23514 for a value off the list.
-- Audited as grant_settings.services_save when either changes.
create function public.grant_settings_services_save(p_agency_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.grant_settings;
  v_types text[];
  v_states text[];
begin
  if not private.is_agency_member(p_agency_id) then
    raise exception 'agency not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(p_agency_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'The services and states are lists of words.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(p) x
             where x.key not in ('service_expense_types', 'coverage_states') or jsonb_typeof(x.value) <> 'array'
                or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(x.value) = 'array' then x.value else '[]' end) e
                           where jsonb_typeof(e) <> 'string')) then
    raise exception 'The services and states are lists of words.' using errcode = '22023';
  end if;

  select * into v_before from public.grant_settings s where s.agency_id = p_agency_id for update;
  v_types := case when p ? 'service_expense_types'
                  then array(select distinct btrim(e) from jsonb_array_elements_text(p -> 'service_expense_types') e order by 1)
                  else coalesce(v_before.service_expense_types, '{}') end;
  v_states := case when p ? 'coverage_states'
                   then array(select distinct upper(btrim(e)) from jsonb_array_elements_text(p -> 'coverage_states') e order by 1)
                   else coalesce(v_before.coverage_states, '{}') end;
  insert into public.grant_settings as s (agency_id, service_expense_types, coverage_states, updated_by)
  values (p_agency_id, v_types, v_states, (select auth.uid()))
  on conflict (agency_id) do update
    set service_expense_types = excluded.service_expense_types, coverage_states = excluded.coverage_states, updated_by = excluded.updated_by;

  if (coalesce(v_before.service_expense_types, '{}'), coalesce(v_before.coverage_states, '{}')) is distinct from (v_types, v_states) then
    perform private.audit(p_agency_id, null, 'grant_settings.services_save', 'grant_settings', p_agency_id::text,
      jsonb_build_object('service_expense_types', coalesce(v_before.service_expense_types, '{}'), 'coverage_states', coalesce(v_before.coverage_states, '{}')),
      jsonb_build_object('service_expense_types', v_types, 'coverage_states', v_states), (select auth.uid()));
  end if;
end;
$$;
revoke execute on function public.grant_settings_services_save(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_settings_services_save(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- program leads (spec §12.2 step 1)

-- Adds a program lead to the caller's agency (any staff) and returns its id: new, no tries, never a grant. p: title, lead_url (https) and
-- lead_source (required); funder_name, jurisdiction (a state code), coverage, official_url, note, assigned_to (a member of the agency).
-- 42501 for a session in no agency; 22023 for another shape or an assignee outside the agency; GR053 for a note naming one of the agency's
-- customers; CR020 for an SSN, a card number or an EIN; 23514 and 23502 as the table's checks. Audited as grant_program.candidate_add.
create function public.grant_program_candidate_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'A program lead takes its name, where it was found and how, and an optional note.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(p) x
             where x.key not in ('title', 'funder_name', 'jurisdiction', 'coverage', 'lead_url', 'lead_source', 'official_url', 'note', 'assigned_to')
                or jsonb_typeof(x.value) not in ('string', 'null')) then
    raise exception 'A program lead takes its name, where it was found and how, and an optional note.' using errcode = '22023';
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

-- Changes a lead of the caller's agency (any staff). p: any of title, funder_name, jurisdiction, coverage, lead_url, official_url, note,
-- assigned_to, and status: new, in_review, duplicate, dismissed, or unverifiable, which counts one more try (the third dismisses it, spec §12.3).
-- A lead becomes verified only through grant_program_verify, and a verified lead (now a grant) keeps its status (22023). 42501 for another
-- agency's lead (or none); 22023, GR053, CR020, 23514 as grant_program_candidate_add. Audited as grant_program.candidate_set.
create function public.grant_program_candidate_set(p_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.grant_program_candidates;
  v_new public.grant_program_candidates;
  v_me uuid := (select auth.uid());
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'A lead''s change names the fields it changes.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(p) x
             where x.key not in ('status', 'title', 'funder_name', 'jurisdiction', 'coverage', 'lead_url', 'official_url', 'note', 'assigned_to')
                or jsonb_typeof(x.value) not in ('string', 'null'))
     or (p ? 'status' and coalesce(p ->> 'status', '') not in ('new', 'in_review', 'unverifiable', 'duplicate', 'dismissed', 'verified')) then
    raise exception 'A lead''s change names the fields it changes.' using errcode = '22023';
  end if;
  select * into v_old from public.grant_program_candidates c where c.id = p_id for update;
  if not found or not private.is_agency_member(v_old.owner_agency_id) then
    raise exception 'program lead not found' using errcode = '42501';
  end if;
  if p ->> 'status' = 'verified' or (p ? 'status' and v_old.status = 'verified') then
    raise exception 'A lead is verified only by checking it against its official page, and a verified lead is its grant now.' using errcode = '22023';
  end if;
  perform private.grant_program_assignee_check(v_old.owner_agency_id, p ->> 'assigned_to');
  perform private.grant_program_words_check(v_old.owner_agency_id, '{}', array[p ->> 'note']);

  update public.grant_program_candidates c
  set title = case when p ? 'title' then btrim(p ->> 'title') else c.title end,
      funder_name = case when p ? 'funder_name' then nullif(btrim(p ->> 'funder_name'), '') else c.funder_name end,
      jurisdiction = case when p ? 'jurisdiction' then nullif(upper(btrim(p ->> 'jurisdiction')), '') else c.jurisdiction end,
      coverage = case when p ? 'coverage' then p ->> 'coverage' else c.coverage end,
      lead_url = case when p ? 'lead_url' then btrim(p ->> 'lead_url') else c.lead_url end,
      official_url = case when p ? 'official_url' then nullif(btrim(p ->> 'official_url'), '') else c.official_url end,
      note = case when p ? 'note' then nullif(btrim(p ->> 'note'), '') else c.note end,
      assigned_to = case when p ? 'assigned_to' then (p ->> 'assigned_to')::uuid else c.assigned_to end,
      status = case when p ->> 'status' in ('new', 'in_review', 'duplicate', 'dismissed') then p ->> 'status' else c.status end
  where c.id = p_id;
  if p ->> 'status' = 'unverifiable' then
    perform private.grant_program_candidate_try(p_id);
  end if;
  select * into v_new from public.grant_program_candidates c where c.id = p_id;
  perform private.audit(v_old.owner_agency_id, null, 'grant_program.candidate_set', 'grant_program_candidate', p_id::text,
    jsonb_build_object('status', v_old.status, 'tries', v_old.tries),
    jsonb_build_object('status', v_new.status, 'tries', v_new.tries, 'fields', to_jsonb(array(select k from jsonb_object_keys(p) k order by 1))), v_me);
end;
$$;
revoke execute on function public.grant_program_candidate_set(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_program_candidate_set(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- verifying a program (spec §12.2 step 2, §12.3, §12.4)

-- A program checked against its official page (any staff prepares it; an owner or admin approves it on Review). p names candidate_id (a lead
-- of the caller's agency; once verified, its grant) or opportunity_id (a staff grant of the caller's agency), and status_set: open, upcoming,
-- closed or unverifiable. Returns the verification's id.
--  * evidence: up to 10 pages, each { url (https), quote, seen_at (with its offset, not in the future), snapshot_hash }; for_profit_quote,
--    for_profit_url, contact_note. Open needs at least one page on the official page's site (the grant's official_url) with its quote and
--    seen_at, every page with all three, and the for-profit sentence (GR039). Every quote is at most 30 words (GR039) and no quote or note names
--    one of the agency's customers (GR053, ruling T43a-a).
--  * open, upcoming and closed create the source_key 'staff' grant (from the lead's title, funder and official page, then p.grant: the fields
--    grant_opportunity_add_staff takes, but its status, which is status_set) or update it, pending review, with its content hash and its change
--    row; write its details (p.details: a field left out keeps its stored value, or for a new program is null or "not stated"; funds_limited
--    needs funds_quote, and unticking it drops the quote; verifying a retired program again brings it back for review); add p.rules as pending
--    staff grant_requirements (a rule already there is not added again); mark the lead verified; and tell the agency's owners and admins once
--    "A program is waiting for review" (ruling T43a-c), in place of the generic notice the new grant's insert sends.
--  * unverifiable keeps only what was tried (a page or a contact note; anything else in p is not stored): a lead's try counts (the third
--    dismisses it), and a program's re-check moves to now, so it shows Unverified until a person verifies it again.
-- 42501 for a lead or grant outside the caller's agency; 22023 for another shape, a dismissed or duplicate lead, a future seen_at or Funds
-- limited without its words; CR020, 23514 and 23502 as the tables' checks. Audited as grant_program.verify.
create function public.grant_program_verify(p jsonb) returns bigint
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

-- Retires a staff grant of the caller's agency whose program ended or whose page now leads elsewhere (any staff; spec §12.3 Retired): its
-- details keep retired_at and the reason (the page's words, or where it now leads), it shows Closed with no re-check, and its history gets a
-- retired verification. 42501 for a grant outside the caller's agency; 22023 for no reason, a reason over 1,000 characters or one retired already;
-- GR053 and CR020 as the verification's notes. Audited as grant_program.retire.
create function public.grant_program_retire(p_opportunity_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.grant_opportunities;
  v_new public.grant_opportunities;
  v_me uuid := (select auth.uid());
begin
  select * into v_old from public.grant_opportunities o where o.id = p_opportunity_id for update;
  if not found or v_old.source_key <> 'staff' or not private.is_agency_member(v_old.owner_agency_id) then
    raise exception 'grant not found' using errcode = '42501';
  end if;
  if nullif(btrim(p_reason), '') is null or char_length(btrim(p_reason)) > 1000 then
    raise exception 'Say why it ended: the page''s words, or where its address now leads.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_program_details d where d.opportunity_id = p_opportunity_id and d.retired_at is not null) then
    raise exception 'This program is retired already.' using errcode = '22023';
  end if;
  perform private.grant_program_words_check(v_old.owner_agency_id, '{}', array[p_reason]);

  insert into public.grant_program_details as d (opportunity_id, retired_at, retired_reason) values (p_opportunity_id, now(), btrim(p_reason))
  on conflict (opportunity_id) do update set retired_at = excluded.retired_at, retired_reason = excluded.retired_reason;
  v_new := v_old;
  v_new.source_status := 'closed';
  v_new.content_hash := private.grant_opportunity_hash(v_new);
  update public.grant_opportunities o set source_status = 'closed', content_hash = v_new.content_hash, recheck_due = null where o.id = p_opportunity_id;
  if v_old.source_status <> 'closed' then
    insert into public.grant_opportunity_changes (opportunity_id, fields, before, after)
    values (p_opportunity_id, array['source_status'], jsonb_build_object('source_status', v_old.source_status), '{"source_status": "closed"}');
  end if;
  insert into public.grant_program_verifications (owner_agency_id, opportunity_id, candidate_id, status_set, verified_by)
  values (v_old.owner_agency_id, p_opportunity_id,
          (select min(c.id) from public.grant_program_candidates c where c.opportunity_id = p_opportunity_id), 'retired', v_me);
  perform private.audit(v_old.owner_agency_id, null, 'grant_program.retire', 'grant_opportunity', p_opportunity_id::text,
    jsonb_build_object('source_status', v_old.source_status), jsonb_build_object('source_status', 'closed', 'reason', btrim(p_reason)), v_me);
end;
$$;
revoke execute on function public.grant_program_retire(bigint, text) from public, anon, service_role;
grant execute on function public.grant_program_retire(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the monitor's flag (service role, ruling P7)

-- A watched page's check found a change (spec §4.6, §5.7): the program's details keep the flags (added to any open ones) and when, and its
-- re-check moves to now, so grantStatus shows it Unverified (recheck_due is not in the content hash). A program moves down only: no status,
-- date or amount is changed. Only an approval with newer evidence clears a flag (Task 43b). 22023 for no flag or one off the list; P0002 for
-- no such grant.
create function public.grant_program_flag(p_opportunity_id bigint, p_flags text[]) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(cardinality(p_flags), 0) = 0
     or not p_flags <@ array['status_word', 'date_changed', 'amount_changed', 'redirect', 'not_found', 'dns_failure', 'robots_disallow'] then
    raise exception 'A flag is one of status_word, date_changed, amount_changed, redirect, not_found, dns_failure or robots_disallow.' using errcode = '22023';
  end if;
  perform 1 from public.grant_opportunities o where o.id = p_opportunity_id for update;
  if not found then
    raise exception 'No such grant.' using errcode = 'P0002';
  end if;
  insert into public.grant_program_details as d (opportunity_id, flagged_at, flags)
  values (p_opportunity_id, now(), array(select distinct f from unnest(p_flags) f order by 1))
  on conflict (opportunity_id) do update
    set flagged_at = excluded.flagged_at, flags = array(select distinct f from unnest(d.flags || excluded.flags) f order by 1);
  update public.grant_opportunities o set recheck_due = least(coalesce(o.recheck_due, now()), now()) where o.id = p_opportunity_id;
end;
$$;
revoke execute on function public.grant_program_flag(bigint, text[]) from public, anon, authenticated;
grant execute on function public.grant_program_flag(bigint, text[]) to service_role;

-- ---------------------------------------------------------------- the daily reminders (ruling T43a-c)

-- Tells each agency's owners and admins, once a day per item: of each approved, unretired program whose re-check falls within 2 days (or has
-- passed), which page to check and by when; and of each lead still new or in review after more than 5 business days (spec §12.3: worked within
-- 5 business days). Someone already told today is left out, so a second run the same day tells nobody and marks nothing unread again. Returns
-- how many items it told someone of. No API role calls it; pg_cron runs it.
create function private.grant_programs_daily() returns int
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
    select o.id, o.owner_agency_id as agency, o.title, o.recheck_due
    from public.grant_opportunities o join public.grant_program_details d on d.opportunity_id = o.id
    where o.source_key = 'staff' and o.review_state = 'approved' and d.retired_at is null and o.recheck_due <= now() + interval '2 days'
    order by o.recheck_due, o.id
    limit 500
  loop
    v_key := 'grant_program:recheck:' || v.id || ':' || v_day;
    v_users := array(select u from unnest(private.grant_agency_admins(v.agency)) u
                     where not exists (select 1 from public.notifications n where n.engine_key = v_key || ':' || u));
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
                     where not exists (select 1 from public.notifications n where n.engine_key = v_key || ':' || u));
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

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('grants-programs-daily', '30 6 * * *', 'select private.grant_programs_daily()');

-- ---------------------------------------------------------------- carry 2: a state or city page is not a federal work (ruling G3A-d)

-- stateLocalHost (src/lib/grants/knowledge/licence.ts) in SQL, on a host as private.grant_knowledge_host gives it (lower case): a .gov host the
-- federal list does not name (private.grant_knowledge_federal_host: ruling P3-12 counts only FEDERAL_DOMAINS, .mil and .fed.us as federal, so a
-- state's ca.gov, a city's boston.gov, and a federal body outside the list such as epa.gov, all count here), or one in the .us locality
-- namespace (<place>.<state>.us, as state.nj.us or ci.berkeley.ca.us; never .fed.us). Any other host is not a government's.
create function private.grant_knowledge_state_local_host(p_host text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_host ~ '^[a-z0-9-]+(\.[a-z0-9-]+)*$' and not private.grant_knowledge_federal_host(p_host)
                  and (p_host like '%.gov' or p_host ~ '(^|\.)[a-z]{2}\.us$'), false);
$$;
revoke execute on function private.grant_knowledge_state_local_host(text) from public, anon, authenticated, service_role;

-- As 20261115000910 (its Needs, codes and defaults are described in 20261115000510); new (Task 43a, ruling G3A-d): public_domain_us_gov is
-- refused (GR032) for an item whose official address is a state, county or city host (private.grant_knowledge_state_local_host).
create or replace function public.grant_knowledge_item_review(p_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.grant_knowledge_items;
  v_after public.grant_knowledge_items;
  v_status text := nullif(btrim(p ->> 'licence_status'), '');
  v_basis text := nullif(btrim(p ->> 'licence_basis'), '');
  v_reference text := nullif(btrim(p ->> 'licence_reference'), '');
  v_attribution text := nullif(btrim(p ->> 'attribution_text'), '');
  v_scope text[] := case when jsonb_typeof(p -> 'licence_scope') = 'array' then array(select jsonb_array_elements_text(p -> 'licence_scope')) end;
  v_expires date := (p ->> 'licence_expires_on')::date;
  v_label text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'licence_status', 'licence_basis', 'licence_reference', 'licence_scope', 'licence_expires_on', 'third_party_flags', 'attribution_text',
       'max_quote_words', 'evidence_label'))
     or (p ? 'licence_scope' and jsonb_typeof(p -> 'licence_scope') not in ('array', 'null'))
     or (p ? 'third_party_flags' and jsonb_typeof(p -> 'third_party_flags') not in ('array', 'null'))
     or (p ? 'evidence_label' and coalesce(p ->> 'evidence_label', '') not in ('verified', 'verified_mirror'))
     or v_status = 'excluded' then
    raise exception 'A licence check takes the licence fields and, once the official page was read, verified or verified_mirror.' using errcode = '22023';
  end if;
  v_before := private.grant_knowledge_reach(p_id);
  if v_before.licence_status = 'excluded' then
    raise exception 'This item is excluded. Take it off the excluded list before its licence check.' using errcode = '22023';
  end if;
  -- ruling T9-e (spec §5.8 "No text is copied", §7.3): a sample application is its applicant's copyrighted work, so it stays link only
  if v_before.doc_type = 'sample_application' and v_status is distinct from 'link_only' then
    raise exception 'This item has no recorded licence, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  -- Task 43a (Gate 3A M-3, ruling G3A-d): 17 U.S.C. 105 covers works of the U.S. federal government only, so a state, county or city page is never
  -- recorded as public domain, whoever attests it
  if v_status = 'public_domain_us_gov' and private.grant_knowledge_state_local_host(private.grant_knowledge_host(v_before.source_url)) then
    raise exception 'This item has no recorded licence, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  v_label := coalesce(p ->> 'evidence_label', v_before.evidence_label);
  if v_label = 'reported' then
    raise exception 'This item was reported by another site. Check it on the official page before it is used.' using errcode = 'GR045';
  end if;
  if v_label = 'verified_mirror' and v_before.mirror_url is null then
    raise exception 'verified_mirror names the mirror that was read, and this item has no mirror address.' using errcode = '22023';
  end if;
  if v_status is null
     or (v_status <> 'link_only' and v_basis is null)
     or (v_status = 'public_domain_us_gov' and (position('17 U.S.C. 105' in v_basis) = 0 or jsonb_typeof(p -> 'third_party_flags') is distinct from 'array'))
     or (v_status = 'open_licence' and (v_reference is null or v_reference !~ '^https://[^[:space:]]+$' or v_attribution is null))
     or (v_status in ('licensed', 'permission_on_file') and (v_reference is null or coalesce(cardinality(v_scope), 0) = 0 or v_expires is null)) then
    raise exception 'This item has no recorded licence, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  if v_status = 'open_licence' and coalesce(cardinality(v_scope), 0) > 0 and not v_scope @> array['store', 'quote', 'summarize', 'model_processing'] then
    raise exception 'An open licence allows every use (it permits commercial use and derivatives) or none; record its scope as all four uses or empty.'
      using errcode = '22023';
  end if;
  if v_status in ('licensed', 'permission_on_file') and v_before.owner_agency_id is null then
    raise exception 'A licence or a permission is one agency''s. Record it on the agency''s own item.' using errcode = '22023';
  end if;

  update public.grant_knowledge_items i
  set licence_status = v_status, licence_basis = v_basis, licence_reference = v_reference, licence_scope = v_scope, licence_expires_on = v_expires,
      third_party_flags = array(select jsonb_array_elements_text(case when jsonb_typeof(p -> 'third_party_flags') = 'array' then p -> 'third_party_flags' end)),
      attribution_text = v_attribution, evidence_label = v_label,
      max_quote_words = case when p ? 'max_quote_words' then (p ->> 'max_quote_words')::int
                             when v_status = i.licence_status then i.max_quote_words
                             when v_status = 'link_only' then 0 end,
      reviewed_by = auth.uid(), reviewed_at = now()
  where i.id = p_id
  returning * into v_after;

  perform private.audit(coalesce(v_after.owner_agency_id, private.platform_agency_id()), null, 'grant_knowledge.review', 'grant_knowledge_item',
    p_id::text,
    jsonb_build_object('licence_status', v_before.licence_status, 'licence_basis', v_before.licence_basis, 'licence_scope', v_before.licence_scope,
                       'licence_expires_on', v_before.licence_expires_on, 'evidence_label', v_before.evidence_label, 'reviewed_by', v_before.reviewed_by),
    jsonb_build_object('licence_status', v_after.licence_status, 'licence_basis', v_after.licence_basis, 'licence_scope', v_after.licence_scope,
                       'licence_expires_on', v_after.licence_expires_on, 'licence_reference', v_after.licence_reference,
                       'attribution_text', v_after.attribution_text, 'third_party_flags', v_after.third_party_flags,
                       'evidence_label', v_after.evidence_label, 'max_quote_words', v_after.max_quote_words),
    auth.uid());
end;
$$;
revoke execute on function public.grant_knowledge_item_review(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_review(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- carry 4: the brief's funds risk cites the program (ruling G3C-c)

alter table public.grant_brief_claim_refs add column program_id bigint;
alter table public.grant_brief_claim_refs drop constraint grant_brief_claim_refs_kind_check;
alter table public.grant_brief_claim_refs add constraint grant_brief_claim_refs_kind_check check (
  -- CODE_REF_KINDS (claims.ts)
  kind in ('fact', 'finding', 'requirement', 'profile_item', 'award', 'section', 'claim', 'program'));
alter table public.grant_brief_claim_refs drop constraint grant_brief_claim_refs_target_check;
alter table public.grant_brief_claim_refs add constraint grant_brief_claim_refs_target_check
  check (num_nonnulls(fact_id, finding_id, requirement_id, profile_item_id, award_id, section_id, ref_claim_id, program_id) = 1);
alter table public.grant_brief_claim_refs drop constraint grant_brief_claim_refs_kind_target_check;
alter table public.grant_brief_claim_refs add constraint grant_brief_claim_refs_kind_target_check check (case kind
  when 'fact' then fact_id is not null when 'finding' then finding_id is not null when 'requirement' then requirement_id is not null
  when 'profile_item' then profile_item_id is not null when 'award' then award_id is not null when 'section' then section_id is not null
  when 'program' then program_id is not null
  else ref_claim_id is not null end);
alter table public.grant_brief_claim_refs add constraint grant_brief_claim_refs_program_id_fkey
  foreign key (program_id) references public.grant_program_details (opportunity_id) deferrable initially deferred;
create index grant_brief_claim_refs_program_idx on public.grant_brief_claim_refs (program_id) where program_id is not null;

-- As 20261115004240; new (Task 43a, ruling G3C-c, eval gap 8): a reference of kind program (a code claim's only) names the program details of
-- the brief's grant that say funds are limited, with their words ('program_not_found' otherwise; 'ref_kind' for a model's or a person's), and
-- it is a code missing-evidence claim's cause, as a fact or a finding is. Otherwise as 4240 (Task 42d fix round 1, M-1: the newest-fact
-- check holds a person's claim only).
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
    -- Task 43a (ruling G3C-c): code's own claim on the program's details of the brief's grant, saying funds are limited, in the brief's
    -- agency's sight; never a model's or a person's claim
    when 'program' then case
      when p_claim ->> 'origin' is distinct from 'code' then 'ref_kind'
      when not exists (
        select 1 from public.grant_program_details d
        where d.opportunity_id = (r.e ->> 'program_id')::bigint and d.opportunity_id = v_brief.opportunity_id and d.funds_limited
          and d.funds_quote is not null and (d.owner_agency_id is null or d.owner_agency_id = p_agency_id)) then 'program_not_found' end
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

-- As 20261115004240; new (Task 43a, ruling G3C-c): a reference of kind program is stored in program_id. Otherwise as 4240 (Task 42d fix round 1,
-- I-3 and M-1: a value confirmed during the build marks the saved brief stale, with one notice each).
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
  v_reason := case when v_awards and v_facts then 'The award records linked to this grant and a fact it cites changed while it was built.'
                   when v_awards then 'The award records linked to this grant changed while it was built.'
                   when v_facts then 'A fact it cites changed while it was built.' end;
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

-- The grant's ready and approved briefs are stale when what its program says about funds changes (Review Focus 5: something approved that
-- stopped being true): every one, not only those citing the details, since a brief built before funds were limited holds no funds risk and the
-- brief key does not read the details, so it would otherwise be reused (grant_brief_reuse takes ready and approved briefs only). The
-- workspace's assigned staff are told once per change (private.grant_briefs_stale). No API role calls it.
create function private.grant_program_details_briefs_stale() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_briefs_stale(array(select b.id from public.grant_strategy_briefs b where b.opportunity_id = new.opportunity_id),
    'What the program says about its funds changed since it was built.',
    'grant_brief_stale:program:' || new.opportunity_id || ':' || md5(concat_ws('|', new.funds_limited, new.funds_quote)));
  return null;
end;
$$;
revoke execute on function private.grant_program_details_briefs_stale() from public, anon, authenticated, service_role;
create trigger grant_program_details_briefs_stale_new after insert on public.grant_program_details
  for each row when (new.funds_limited) execute function private.grant_program_details_briefs_stale();
create trigger grant_program_details_briefs_stale after update of funds_limited, funds_quote on public.grant_program_details
  for each row when (old.funds_limited is distinct from new.funds_limited or old.funds_quote is distinct from new.funds_quote)
  execute function private.grant_program_details_briefs_stale();
