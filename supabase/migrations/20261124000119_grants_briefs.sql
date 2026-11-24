-- Grant intelligence Phase 3 Task 29 (spec §4.7, §10, §13.2; rulings P3-12, P7; Review Focus 4; task-29-carries.md): strategy briefs, their
-- claims and references, the label rules in SQL and the evidence-gone rule.
--  * private.grant_fact_evidence_gone: a fact whose document was disposed of (it cites a document and carries the marker grant_dispose_confirm
--    writes). evidenceGone (src/lib/grants/evidence.ts) is its twin; grants_p3_briefs.test.sql holds the case table both answer.
--  * private.grant_banned_words: bannedWords (src/lib/grants/research/claims.ts) in SQL, for our own sentences only (claim text, section notes,
--    notes), never a quoted official sentence (carry 4).
--  * grant_strategy_briefs: one row per build of an application's brief. Two columns the spec leaves without a home: professional_points (the
--    keys of the spec §13.2 points that apply, written by the worker, so approval can check that a sign-off covers each) and draft_claims
--    (ruling P3-12: the kept claims of each finished model call of a building brief, by call number). requested_by is the person told when it is
--    ready. test_data (spec §4.7) stands for F4's data_origin: a brief is built from the grant and its research, and is test data when either is.
--  * grant_brief_claims and grant_brief_claim_refs: each reference has exactly one target, and every target key is workspace- or brief-bound
--    where the spec says so. The keys that guard a citation are deferrable initially deferred, as 20261124000102's: a client or agency delete
--    reaches a reference and what it cites on several cascade paths.
--  * private.grant_claim_valid: whether a claim fits its label by the rules of spec §4.7, as the calling agency sees the research.
--  * Members (audited): grant_brief_request, grant_brief_claim_add, grant_brief_claim_remove. Service role: grant_brief_save, grant_brief_reuse,
--    grant_brief_draft_put, grant_briefs_mark_stale.
--  * grant_eligibility_findings gains unique (workspace_id, id); grant_research_runs.brief_id gets its key (carry 1).

-- ---------------------------------------------------------------- the two SQL helpers

-- spec §4.7 (re-review 2): keyed on document_id, as disposal is, never on source (an edit keeps its document and its quote)
create function private.grant_fact_evidence_gone(f public.grant_facts) returns boolean
language sql immutable set search_path = ''
as $$ select f.document_id is not null and f.quote is not distinct from '[document disposed]' $$;
revoke execute on function private.grant_fact_evidence_gone(public.grant_facts) from public, anon, authenticated, service_role;

-- PROMISE, then AWARD_WORDING (claims.ts), with JavaScript's \b (an ASCII word boundary) and . (any character but a line break) spelled out,
-- so both answer alike next to an accented letter or across a line break (brief-sql-lists.test.ts)
create function private.grant_banned_words(t text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(t ~* 'guarantee|will win|likely to win|(?<![A-Za-z0-9_])chances?(?![A-Za-z0-9_])|(?<![A-Za-z0-9_])odds(?![A-Za-z0-9_])|probability|%[^\n\r\u2028\u2029]{0,40}(?:success|approval)|(?:success|approval)[^\n\r\u2028\u2029]{0,40}%'
                  or t ~* 'winning application|successful proposal|winners', false);
$$;
revoke execute on function private.grant_banned_words(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- tables

-- a finding is cited workspace-bound (R1)
alter table public.grant_eligibility_findings add constraint grant_eligibility_findings_workspace_id_id_key unique (workspace_id, id);

create table public.grant_strategy_briefs (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  opportunity_id bigint not null references public.grant_opportunities (id) on delete cascade,
  version int not null check (version >= 1),
  status text not null default 'building' check (status in ('building', 'ready', 'approved', 'stale', 'failed', 'superseded')),
  inputs_hash text check (inputs_hash ~ '^[0-9a-f]{64}$'), -- set by grant_brief_reuse on the first call (spec §6.6)
  opportunity_hash text, -- the grant's content_hash when it was asked for
  profile_id bigint references public.grant_funder_profiles (id) on delete set null,
  profile_inputs_hash text,
  eligibility_check_id bigint,
  prompt_version text check (char_length(prompt_version) <= 60),
  schema_version text check (char_length(schema_version) <= 60),
  facts_used jsonb not null default '[]' check (jsonb_typeof(facts_used) = 'array'), -- fact ids with their states
  awards_used jsonb not null default '[]' check (jsonb_typeof(awards_used) = 'array'), -- award ids with the rule each matched
  missing_keys text[] not null default '{}',
  dropped int not null default 0 check (dropped >= 0), -- claims the checker removed
  stale_reason text check (char_length(stale_reason) between 1 and 500),
  section_notes jsonb not null default '{}' check (jsonb_typeof(section_notes) = 'object'), -- a section with no claim: its reason
  recommendation_proposed text check (recommendation_proposed in ('proceed', 'investigate', 'decline')),
  recommendation_cap text check (recommendation_cap in ('proceed', 'investigate', 'decline')),
  recommendation text check (recommendation in ('proceed', 'investigate', 'decline')), -- the person's choice (Task 33)
  recommendation_note text check (char_length(recommendation_note) <= 1000),
  professional_review text check (professional_review in ('recorded', 'waived')),
  professional_points jsonb not null default '[]' check (jsonb_typeof(professional_points) = 'array'),
  draft_claims jsonb not null default '{}' check (jsonb_typeof(draft_claims) = 'object'),
  test_data boolean not null default false,
  requested_by uuid, -- no foreign key: the record outlives the account
  built_at timestamptz,
  submitted_by uuid,
  submitted_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  research_run_id bigint references public.grant_research_runs (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_strategy_briefs_version_key unique (application_id, version),
  constraint grant_strategy_briefs_workspace_id_id_key unique (workspace_id, id),
  -- a built brief has the inputs it was built from (spec §10.2 step 6), and a stale one says why
  constraint grant_strategy_briefs_built_check check (status in ('building', 'failed') or (inputs_hash is not null and built_at is not null)),
  constraint grant_strategy_briefs_stale_check check (status <> 'stale' or stale_reason is not null),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (workspace_id, eligibility_check_id) references public.grant_eligibility_checks (workspace_id, id) on delete set null (eligibility_check_id)
);
create index grant_strategy_briefs_client_workspace_idx on public.grant_strategy_briefs (client_id, workspace_id);
create index grant_strategy_briefs_application_idx on public.grant_strategy_briefs (workspace_id, application_id);
create index grant_strategy_briefs_opportunity_idx on public.grant_strategy_briefs (opportunity_id);
create index grant_strategy_briefs_profile_idx on public.grant_strategy_briefs (profile_id);
create index grant_strategy_briefs_check_idx on public.grant_strategy_briefs (workspace_id, eligibility_check_id);
create index grant_strategy_briefs_run_idx on public.grant_strategy_briefs (research_run_id);
create trigger set_updated_at before update on public.grant_strategy_briefs for each row execute function private.set_updated_at();
create trigger reject_sensitive_recommendation_note before insert or update of recommendation_note on public.grant_strategy_briefs
  for each row execute function private.grant_reject_sensitive('recommendation_note');

create table public.grant_brief_claims (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  brief_id bigint not null,
  -- BRIEF_SECTIONS (claims.ts)
  section text not null check (section in ('eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation')),
  position int not null check (position >= 0),
  -- CLAIM_TYPES (claims.ts)
  claim_type text not null check (claim_type in ('verified_fact', 'official_requirement', 'historical_pattern', 'reasonable_analysis', 'missing_evidence')),
  text text not null check (char_length(btrim(text)) between 1 and 600),
  origin text not null check (origin in ('code', 'model', 'staff')),
  confidence text check (confidence in ('low', 'medium', 'high')),
  computed jsonb check (jsonb_typeof(computed) = 'object'), -- a pattern's query, m, n and numbers, written by code
  -- ELIGIBILITY_KEYS (facts.ts)
  needed_fact_key text check (needed_fact_key in ('entity_type', 'state', 'employees', 'annual_revenue', 'founded_on', 'desired_amount')),
  -- GRANT_DOC_KINDS (documents.ts)
  needed_doc_kind text check (needed_doc_kind in ('business_plan', 'financial_statement', 'project_budget', 'registration', 'past_application', 'award_notice', 'impact_report', 'support_letter', 'other')),
  needed_other text check (char_length(btrim(needed_other)) between 1 and 300),
  needs text not null default 'none' check (needs in ('none', 'ask_client', 'grant_professional')), -- set by code (spec §13.2)
  removed_by uuid,
  removed_at timestamptz,
  remove_note text check (char_length(btrim(remove_note)) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_brief_claims_brief_id_id_key unique (brief_id, id),
  constraint grant_brief_claims_position_key unique (brief_id, section, position),
  -- spec §10.1: every objectives claim asks the client; every budget claim is for a grant professional
  constraint grant_brief_claims_section_needs_check check ((section <> 'objectives' or needs = 'ask_client') and (section <> 'budget' or needs = 'grant_professional')),
  constraint grant_brief_claims_removed_check check ((removed_at is null) = (remove_note is null)),
  foreign key (workspace_id, brief_id) references public.grant_strategy_briefs (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade
);
create index grant_brief_claims_brief_idx on public.grant_brief_claims (workspace_id, brief_id);
create index grant_brief_claims_client_workspace_idx on public.grant_brief_claims (client_id, workspace_id);
create trigger set_updated_at before update on public.grant_brief_claims for each row execute function private.set_updated_at();
-- the free text a person writes (CR020); a model's or code's sentence goes through the same guard
create trigger reject_sensitive_text before insert or update of text on public.grant_brief_claims
  for each row execute function private.grant_reject_sensitive('text');
create trigger reject_sensitive_needed_other before insert or update of needed_other on public.grant_brief_claims
  for each row execute function private.grant_reject_sensitive('needed_other');
create trigger reject_sensitive_remove_note before insert or update of remove_note on public.grant_brief_claims
  for each row execute function private.grant_reject_sensitive('remove_note');

create table public.grant_brief_claim_refs (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  brief_id bigint not null,
  claim_id bigint not null,
  -- REF_KINDS (claims.ts)
  kind text not null check (kind in ('fact', 'finding', 'requirement', 'profile_item', 'award', 'section', 'claim')),
  fact_id bigint,
  finding_id bigint,
  requirement_id bigint,
  profile_item_id bigint,
  award_id bigint,
  section_id bigint,
  ref_claim_id bigint,
  quote text check (char_length(quote) between 1 and 2000), -- a section's: the words cited, offsets in its version's text
  char_start int check (char_start >= 0),
  char_end int check (char_end >= char_start),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_brief_claim_refs_target_check check (num_nonnulls(fact_id, finding_id, requirement_id, profile_item_id, award_id, section_id, ref_claim_id) = 1),
  constraint grant_brief_claim_refs_kind_target_check check (case kind
    when 'fact' then fact_id is not null when 'finding' then finding_id is not null when 'requirement' then requirement_id is not null
    when 'profile_item' then profile_item_id is not null when 'award' then award_id is not null when 'section' then section_id is not null
    else ref_claim_id is not null end),
  constraint grant_brief_claim_refs_section_quote_check check (kind = 'section' or num_nonnulls(quote, char_start, char_end) = 0),
  constraint grant_brief_claim_refs_claim_fkey foreign key (brief_id, claim_id) references public.grant_brief_claims (brief_id, id) on delete cascade,
  foreign key (workspace_id, brief_id) references public.grant_strategy_briefs (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- R1: only a fact or finding of the brief's own workspace; only a claim of the same brief
  constraint grant_brief_claim_refs_workspace_id_fact_id_fkey foreign key (workspace_id, fact_id)
    references public.grant_facts (workspace_id, id) deferrable initially deferred,
  constraint grant_brief_claim_refs_workspace_id_finding_id_fkey foreign key (workspace_id, finding_id)
    references public.grant_eligibility_findings (workspace_id, id) deferrable initially deferred,
  constraint grant_brief_claim_refs_requirement_id_fkey foreign key (requirement_id)
    references public.grant_requirements (id) deferrable initially deferred,
  constraint grant_brief_claim_refs_profile_item_id_fkey foreign key (profile_item_id)
    references public.grant_profile_items (id) deferrable initially deferred,
  constraint grant_brief_claim_refs_section_id_fkey foreign key (section_id)
    references public.grant_knowledge_sections (id) deferrable initially deferred,
  constraint grant_brief_claim_refs_award_id_fkey foreign key (award_id) references public.grant_awards (id),
  constraint grant_brief_claim_refs_ref_claim_fkey foreign key (brief_id, ref_claim_id) references public.grant_brief_claims (brief_id, id) on delete cascade
);
create index grant_brief_claim_refs_claim_idx on public.grant_brief_claim_refs (brief_id, claim_id);
create index grant_brief_claim_refs_brief_idx on public.grant_brief_claim_refs (workspace_id, brief_id);
create index grant_brief_claim_refs_client_workspace_idx on public.grant_brief_claim_refs (client_id, workspace_id);
create index grant_brief_claim_refs_fact_idx on public.grant_brief_claim_refs (workspace_id, fact_id) where fact_id is not null;
create index grant_brief_claim_refs_finding_idx on public.grant_brief_claim_refs (workspace_id, finding_id) where finding_id is not null;
create index grant_brief_claim_refs_requirement_idx on public.grant_brief_claim_refs (requirement_id) where requirement_id is not null;
create index grant_brief_claim_refs_profile_item_idx on public.grant_brief_claim_refs (profile_item_id) where profile_item_id is not null;
create index grant_brief_claim_refs_award_idx on public.grant_brief_claim_refs (award_id) where award_id is not null;
create index grant_brief_claim_refs_section_idx on public.grant_brief_claim_refs (section_id) where section_id is not null;
create index grant_brief_claim_refs_ref_claim_idx on public.grant_brief_claim_refs (brief_id, ref_claim_id) where ref_claim_id is not null;
create trigger set_updated_at before update on public.grant_brief_claim_refs for each row execute function private.set_updated_at();
create trigger reject_sensitive_quote before insert or update of quote on public.grant_brief_claim_refs
  for each row execute function private.grant_reject_sensitive('quote');

-- carry 1 (T21): a research run's brief
alter table public.grant_research_runs add constraint grant_research_runs_brief_id_fkey
  foreign key (brief_id) references public.grant_strategy_briefs (id) on delete set null;
create index grant_research_runs_brief_idx on public.grant_research_runs (brief_id);

alter table public.grant_strategy_briefs enable row level security;
alter table public.grant_brief_claims enable row level security;
alter table public.grant_brief_claim_refs enable row level security;
revoke all on public.grant_strategy_briefs, public.grant_brief_claims, public.grant_brief_claim_refs from public, anon, authenticated, service_role;
grant select on public.grant_strategy_briefs, public.grant_brief_claims, public.grant_brief_claim_refs to authenticated, service_role;
-- a brief also needs its grant to be visible (private grants stay private)
create policy grant_strategy_briefs_select on public.grant_strategy_briefs for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids()))
         and exists (select 1 from public.grant_opportunities o where o.id = opportunity_id));
create policy grant_brief_claims_select on public.grant_brief_claims for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_brief_claim_refs_select on public.grant_brief_claim_refs for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- the label rules (spec §4.7)

-- null when the claim fits its label, otherwise the reason (a code). p_claim is a claim row as jsonb (brief_id, claim_type, origin, computed,
-- needed_*; id when stored); p_refs its references as rows (kind and the one target column, quote). Read as p_agency_id sees the research:
-- a statement or a section counts only from research of the brief's grant that the agency approved (private.grant_profile_approved), a
-- statement only as the agency sees it (not removed, not on a removed one's chain, not another agency's own), and a rule only when approved
-- for the grant as it is now. A statement carried forward on the same-hash path may still cite an older version's section: it stands as
-- the agency's approved research states it. A section cited directly must be of a version that research read (carry 2). A quote a section
-- reference stores must be one its document's licence allows, as grant_profile_save requires. No API role calls it.
create function private.grant_claim_valid(p_claim jsonb, p_refs jsonb, p_agency_id bigint) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_hash text;
  v_refs jsonb := coalesce(p_refs, '[]');
  v_type text := p_claim ->> 'claim_type';
  v_awards bigint[];
  v_bad text;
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
      when r.e ->> 'quote' is not null and not exists (
        select 1 from public.grant_knowledge_sections s join public.grant_knowledge_items k on k.id = s.item_id
        where s.id = (r.e ->> 'section_id')::bigint and private.grant_knowledge_allows(k, 'quote')
          and coalesce(cardinality(string_to_array(private.grant_fold(r.e ->> 'quote'), ' '))
                       <= case when k.licence_status = 'link_only' then coalesce(k.max_quote_words, 0) else k.max_quote_words end, true))
        then 'section_quote_licence'
      end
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
    if not exists (select 1 from jsonb_array_elements(v_refs) r where r ->> 'kind' in ('fact', 'finding', 'award')) then
      return 'no_fact_finding_or_award';
    end if;
  elsif v_type = 'official_requirement' then
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
                   where (r ->> 'kind' = 'section' and r ->> 'quote' is not null) or r ->> 'kind' = 'requirement'
                      or i.claim_type = 'official_requirement') then
      return 'no_official_source';
    end if;
  elsif v_type = 'historical_pattern' then
    if p_claim ->> 'origin' is distinct from 'code' then
      return 'pattern_not_by_code';
    end if;
    if jsonb_typeof(p_claim -> 'computed') is distinct from 'object' then
      return 'pattern_not_computed';
    end if;
    -- at least PATTERN_MIN_AWARDS (3) distinct award records whose count is computed.m, or the research's own pattern with its numbers
    v_awards := array(select (r ->> 'award_id')::bigint from jsonb_array_elements(v_refs) r where r ->> 'kind' = 'award');
    if not coalesce(cardinality(v_awards) >= 3 and private.grant_ids_distinct(v_awards)
                    and p_claim -> 'computed' -> 'm' = to_jsonb(cardinality(v_awards)), false)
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
    -- what creates the need; a fact (the disposed-document claim) or a finding (an unknown one) only for code's
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   where r ->> 'kind' in ('requirement', 'profile_item', 'section')
                      or (p_claim ->> 'origin' = 'code' and r ->> 'kind' in ('fact', 'finding'))) then
      return 'missing_cause';
    end if;
  else
    return 'unknown_label';
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_claim_valid(jsonb, jsonb, bigint) from public, anon, authenticated, service_role;

-- spec §15.3: the requester is told the brief is ready, with the count of removed statements, linking to the application's Strategy page. No
-- API role calls it.
create function private.grant_brief_ready_notify(p_brief public.grant_strategy_briefs, p_user uuid) returns void
language sql security definer set search_path = ''
as $$
  select private.grant_notify(p_brief.client_id, array[p_user],
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = p_brief.opportunity_id) || ' is ready'
      || case p_brief.dropped when 0 then '' when 1 then '. 1 statement was removed because it could not be traced to a source.'
         else '. ' || p_brief.dropped || ' statements were removed because they could not be traced to a source.' end,
    '/clients/' || p_brief.client_id || '/grants/applications/' || p_brief.application_id || '/strategy', 'grant_brief_ready:' || p_brief.id);
$$;
revoke execute on function private.grant_brief_ready_notify(public.grant_strategy_briefs, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the member writers

-- Asks for a brief of an application (spec §10.2): a building brief on the grant's current research, and its first build_brief job. Any
-- member who reaches the workspace. 42501 for an application the caller does not reach; 22023 for an archived workspace or an application not
-- at strategy_in_progress; GR034 when the decision is INELIGIBLE; GR006 when the grant is Closed; GR033 when the agency has not approved the
-- grant's current research (an approval of an older version does not count, carry 6); GR008 when a live grant's approved research is test
-- data (carry 5: a test grant builds from its own test research, and its brief is test data). A brief already building is returned as it is.
-- Audited. Returns the brief's id.
create function public.grant_brief_request(p_application_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_grant public.grant_opportunities;
  v_prof public.grant_funder_profiles;
  v_agency bigint;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_app.stage <> 'strategy_in_progress' then
    raise exception 'Start strategy work on this application before building its brief.' using errcode = '22023';
  end if;
  if v_app.eligibility_decision = 'ineligible' then
    raise exception 'This customer is not eligible for this grant, so strategy work cannot start.' using errcode = 'GR034';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_app.client_id);
  if private.grant_opportunity_closed(v_app.opportunity_id, v_agency, now()) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;
  select o.* into v_grant from public.grant_opportunities o where o.id = v_app.opportunity_id;
  select f.* into v_prof from public.grant_funder_profiles f
  where f.opportunity_id = v_grant.id and f.status = 'ready' order by f.version desc, f.id desc limit 1;
  if v_prof.id is null or not private.grant_profile_approved(v_prof.id, v_agency) then
    raise exception 'This research changed after the review was saved. Open it again before approving.' using errcode = 'GR033';
  end if;
  if v_grant.data_origin = 'live' and v_prof.data_origin <> 'live' then
    raise exception 'Test data can only be written by the seed scripts.' using errcode = 'GR008';
  end if;

  select b.id into v_id from public.grant_strategy_briefs b where b.application_id = v_app.id and b.status = 'building';
  if v_id is not null then
    return v_id;
  end if;
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, opportunity_hash, profile_id,
                                            profile_inputs_hash, eligibility_check_id, test_data, requested_by)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_grant.id,
          coalesce((select max(b.version) from public.grant_strategy_briefs b where b.application_id = v_app.id), 0) + 1, v_grant.content_hash,
          v_prof.id, v_prof.inputs_hash, v_app.latest_check_id, v_grant.data_origin <> 'live' or v_prof.data_origin <> 'live', v_me)
  returning id into v_id;
  perform private.grant_job_enqueue('build_brief', jsonb_build_object('brief_id', v_id, 'call', 0), v_app.client_id, 'brief:' || v_id || ':0', now());
  perform private.audit(v_agency, v_app.client_id, 'grant_brief.request', 'grant_strategy_brief', v_id::text, null,
    jsonb_build_object('application_id', v_app.id, 'opportunity_id', v_grant.id, 'profile_id', v_prof.id), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_brief_request(bigint) from public, anon, service_role;
grant execute on function public.grant_brief_request(bigint) to authenticated;

-- A staff member's claim on a ready brief (spec §10.4), with its references, held to its label by private.grant_claim_valid. p: section,
-- claim_type, text, confidence, needed_fact_key, needed_doc_kind, needed_other and refs (each { kind, id, quote, char_start, char_end }; a
-- claim reference names a claim of the same brief by its id). It goes last in its section; needs is set by its section (spec §10.1). Staff
-- write no computed numbers, so no pattern. 42501 for a brief the caller does not reach; 22023 for a brief that is not ready or a malformed
-- p; GR044 for a promise or odds in its words; 23514 for sources that do not fit its label (the reason in the message). Audited. Returns its id.
create function public.grant_brief_claim_add(p_brief_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_refs jsonb := coalesce(p -> 'refs', '[]');
  v_agency bigint;
  v_id bigint;
  v_bad text;
  v_me uuid := (select auth.uid());
begin
  select b.* into v_brief from public.grant_strategy_briefs b
  where b.id = p_brief_id and b.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'brief not found' using errcode = '42501';
  end if;
  if v_brief.status <> 'ready' then
    raise exception 'Statements are added to a ready brief, before it is approved.' using errcode = '22023';
  end if;
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'section', 'claim_type', 'text', 'confidence', 'needed_fact_key', 'needed_doc_kind', 'needed_other', 'refs'))
     or jsonb_typeof(v_refs) <> 'array' or jsonb_array_length(v_refs) > 10
     or exists (select 1 from jsonb_array_elements(v_refs) r
                where jsonb_typeof(r) <> 'object' or jsonb_typeof(r -> 'id') is distinct from 'number'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(r) = 'object' then r else '{}' end) k
                              where k not in ('kind', 'id', 'quote', 'char_start', 'char_end'))) then
    raise exception 'A statement takes its section, label, words and up to ten sources.' using errcode = '22023';
  end if;
  if private.grant_banned_words(p ->> 'text') or private.grant_banned_words(p ->> 'needed_other') then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_brief.client_id);

  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, confidence, needed_fact_key,
                                         needed_doc_kind, needed_other, needs)
  values (v_brief.client_id, v_brief.workspace_id, v_brief.id, p ->> 'section',
          coalesce((select max(c.position) + 1 from public.grant_brief_claims c where c.brief_id = v_brief.id and c.section = p ->> 'section'), 0),
          p ->> 'claim_type', p ->> 'text', 'staff', p ->> 'confidence', p ->> 'needed_fact_key', p ->> 'needed_doc_kind', p ->> 'needed_other',
          case p ->> 'section' when 'objectives' then 'ask_client' when 'budget' then 'grant_professional' else 'none' end)
  returning id into v_id;
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id,
                                             award_id, section_id, ref_claim_id, quote, char_start, char_end)
  select v_brief.client_id, v_brief.workspace_id, v_brief.id, v_id, r ->> 'kind',
         case when r ->> 'kind' = 'fact' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'finding' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'requirement' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'profile_item' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'award' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'section' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'claim' then (r ->> 'id')::bigint end, r ->> 'quote', (r ->> 'char_start')::int, (r ->> 'char_end')::int
  from jsonb_array_elements(v_refs) r;
  v_bad := private.grant_claim_valid((select to_jsonb(c) from public.grant_brief_claims c where c.id = v_id),
             coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from public.grant_brief_claim_refs r where r.claim_id = v_id), '[]'), v_agency);
  if v_bad is not null then
    raise exception 'This statement''s sources do not fit its label (%).', v_bad using errcode = '23514';
  end if;
  perform private.audit(v_agency, v_brief.client_id, 'grant_brief_claim.add', 'grant_brief_claim', v_id::text, null,
    jsonb_build_object('brief_id', v_brief.id, 'section', p ->> 'section', 'claim_type', p ->> 'claim_type', 'refs', jsonb_array_length(v_refs)), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_brief_claim_add(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_brief_claim_add(bigint, jsonb) to authenticated;

-- A staff member removes a claim of a ready brief, with why (1 to 1,000 characters, no promise or odds: GR044). The claim keeps its words and
-- references, with who removed it, when and why. 42501 for a claim the caller does not reach; 22023 for no note or a brief that is not ready;
-- removing a removed claim changes nothing. Audited.
create function public.grant_brief_claim_remove(p_claim_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_claim public.grant_brief_claims;
  v_status text;
  v_me uuid := (select auth.uid());
begin
  select c.* into v_claim from public.grant_brief_claims c
  where c.id = p_claim_id and c.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'statement not found' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A statement is removed with a note saying why.' using errcode = '22023';
  end if;
  if private.grant_banned_words(p_note) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  select b.status into v_status from public.grant_strategy_briefs b where b.id = v_claim.brief_id for update;
  if v_status <> 'ready' then
    raise exception 'Statements are removed from a ready brief, before it is approved.' using errcode = '22023';
  end if;
  update public.grant_brief_claims c set removed_by = v_me, removed_at = now(), remove_note = btrim(p_note)
  where c.id = v_claim.id and c.removed_at is null;
  if found then
    perform private.audit((select k.agency_id from public.clients k where k.id = v_claim.client_id), v_claim.client_id, 'grant_brief_claim.remove',
      'grant_brief_claim', v_claim.id::text, null, jsonb_build_object('brief_id', v_claim.brief_id, 'note', btrim(p_note)), v_me);
  end if;
end;
$$;
revoke execute on function public.grant_brief_claim_remove(bigint, text) from public, anon, service_role;
grant execute on function public.grant_brief_claim_remove(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the worker's writers (service role, P7)

-- The brief's claims and references, written once, and the brief made ready (spec §10.2). p: claims (each { key, section, claim_type, text,
-- origin (code or model), confidence, computed, needed_fact_key, needed_doc_kind, needed_other, needs, refs }; a claim's position is its
-- order within its section; a ref is { kind, id, quote, char_start, char_end }, and a claim reference's id is the key of another claim of this
-- save), section_notes ({ <section>: no_supported_claims | all_claims_dropped | inputs_missing } for each of the twelve sections with no
-- claim), dropped, recommendation_proposed, recommendation_cap (required), facts_used, awards_used, missing_keys, professional_points,
-- prompt_version, schema_version, research_run_id. Every claim goes through private.grant_claim_valid: one that does not fit its label
-- refuses the whole save (23514, the reason in the message). Refused too: a brief that is not building (22023), a malformed p or a section
-- with claims and a note, or neither (22023), a promise or odds in our own words (GR044), and the tables' checks (23514). The drafts are
-- cleared; an older ready or stale brief of the application is superseded; the requester is told "The strategy brief for <grant> is ready",
-- with the count of removed statements.
create function public.grant_brief_save(p_brief_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_claims jsonb := coalesce(p -> 'claims', '[]');
  v_notes jsonb := coalesce(p -> 'section_notes', '{}');
  v_ids jsonb;
  v_bad text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'claims', 'section_notes', 'dropped', 'recommendation_proposed', 'recommendation_cap', 'facts_used', 'awards_used', 'missing_keys',
       'professional_points', 'prompt_version', 'schema_version', 'research_run_id'))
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
                                             award_id, section_id, ref_claim_id, quote, char_start, char_end)
  select v_brief.client_id, v_brief.workspace_id, v_brief.id, (v_ids ->> (x.e ->> 'key'))::bigint, r ->> 'kind',
         case when r ->> 'kind' = 'fact' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'finding' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'requirement' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'profile_item' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'award' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'section' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'claim' then (v_ids ->> (r ->> 'id'))::bigint end, r ->> 'quote', (r ->> 'char_start')::int, (r ->> 'char_end')::int
  from jsonb_array_elements(v_claims) with ordinality x (e, o)
  cross join jsonb_array_elements(coalesce(x.e -> 'refs', '[]')) r;

  -- the first stored claim that does not fit its label, as the brief's agency reads the research
  select x.reason into v_bad
  from (select c.id, private.grant_claim_valid(to_jsonb(c),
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
  perform private.grant_brief_ready_notify(v_brief, v_brief.requested_by);
end;
$$;
revoke execute on function public.grant_brief_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_brief_save(bigint, jsonb) to service_role;

-- The first call's question (spec §6.6; Review Focus 4): when another ready or approved brief of the same application was built from these
-- inputs, the building row is deleted, its requester is told that brief is ready, and its id is returned. Otherwise the building brief takes
-- the hash and null is returned. A brief of another application, of this customer or any other, is never returned. 22023 for a hash that is
-- not sha-256 hex or a brief that is not building.
create function public.grant_brief_reuse(p_brief_id bigint, p_inputs_hash text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_found public.grant_strategy_briefs;
begin
  if coalesce(p_inputs_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'A brief''s inputs hash is sha-256 hex.' using errcode = '22023';
  end if;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built asks for an earlier one.' using errcode = '22023';
  end if;
  select b.* into v_found from public.grant_strategy_briefs b
  where b.application_id = v_brief.application_id and b.id <> v_brief.id and b.status in ('ready', 'approved') and b.inputs_hash = p_inputs_hash
  order by b.version desc limit 1;
  if v_found.id is null then
    update public.grant_strategy_briefs b set inputs_hash = p_inputs_hash where b.id = v_brief.id;
    return null;
  end if;
  delete from public.grant_strategy_briefs b where b.id = v_brief.id;
  perform private.grant_brief_ready_notify(v_found, v_brief.requested_by);
  return v_found.id;
end;
$$;
revoke execute on function public.grant_brief_reuse(bigint, text) from public, anon, authenticated;
grant execute on function public.grant_brief_reuse(bigint, text) to service_role;

-- One finished model call's kept claims and dropped count on a building brief (ruling P3-12), under its call number (0 to 3). A second put
-- for the same call changes nothing, so a job run again after its lock expired stores nothing twice. 22023 for a malformed draft or a brief
-- that is not building.
create function public.grant_brief_draft_put(p_brief_id bigint, p_call int, p_claims jsonb, p_dropped int) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_call is null or p_call not between 0 and 3 or jsonb_typeof(p_claims) is distinct from 'array' or p_dropped is null or p_dropped < 0 then
    raise exception 'A draft names its call (0 to 3), its kept claims and how many were dropped.' using errcode = '22023';
  end if;
  perform 1 from public.grant_strategy_briefs b where b.id = p_brief_id and b.status = 'building' for update;
  if not found then
    raise exception 'Only a brief being built takes a draft.' using errcode = '22023';
  end if;
  update public.grant_strategy_briefs b
  set draft_claims = b.draft_claims || jsonb_build_object(p_call::text, jsonb_build_object('claims', p_claims, 'dropped', p_dropped))
  where b.id = p_brief_id and not b.draft_claims ? p_call::text;
end;
$$;
revoke execute on function public.grant_brief_draft_put(bigint, int, jsonb, int) from public, anon, authenticated;
grant execute on function public.grant_brief_draft_put(bigint, int, jsonb, int) to service_role;

-- Marks the ready and approved briefs among p_brief_ids stale, with why (1 to 500 characters; spec §4.7): a stale brief keeps its claims and
-- cannot be approved. Briefs in any other status are left as they are. Returns how many it marked.
create function public.grant_briefs_mark_stale(p_brief_ids bigint[], p_reason text) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_n int;
begin
  if coalesce(char_length(btrim(p_reason)), 0) not between 1 and 500 then
    raise exception 'A brief goes stale with the reason.' using errcode = '22023';
  end if;
  update public.grant_strategy_briefs b set status = 'stale', stale_reason = btrim(p_reason)
  where b.id = any (p_brief_ids) and b.status in ('ready', 'approved');
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.grant_briefs_mark_stale(bigint[], text) from public, anon, authenticated;
grant execute on function public.grant_briefs_mark_stale(bigint[], text) to service_role;
