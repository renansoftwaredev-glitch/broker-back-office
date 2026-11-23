-- Grant intelligence Phase 3 Task 22 (spec §4.4, §8, §13; rulings P3-12, P7; F4; task-22-carries.md): funder profiles, their items and each
-- agency's review of them.
--  * grant_funder_profiles: one row per version of the research on one grant (ruling P3-12: the table allows a funder-level row, with a null
--    opportunity_id, but no job writes one). owner_agency_id is the grant's. funder_id is the grant's funder when its code maps to one, so a
--    grant with no known funder can still be researched. unclear_items (P3-12) holds the gating items the support check answered no or unclear
--    on. Origin guard GR008.
--  * grant_profile_items: one statement each, held to its label by the checks below. A worker item (owner_agency_id null) of a private grant is
--    hidden through its profile; a staff item (origin staff) belongs to the agency that added it. criterion parent links (value.parent_item_id,
--    value.criterion_item_id) are left as the worker writes them: Task 24's assembly sets them (carry 8).
--  * grant_profile_reviews: the H1 review, one per agency and version (modelled on grant_requirement_reviews).
--  * private.grant_profile_inputs_hash: sha-256 over the sorted (part, claim_type, text, quote, value) of the worker's items (published,
--    computed and inferred, spec §4.4). A staff item is one agency's own and is not part of it, so no agency's addition voids another's approval.
--  * Service role: grant_profile_save, grant_profile_supersede, grant_profile_approved_for. Members (any staff unless named, audited):
--    grant_profile_review_save, grant_profile_review_approve (owner or admin, GR004; GR033), grant_profile_item_add (GR031, GR032) and
--    grant_profile_item_remove. Readers: grant_profile_current, grant_profile_visible_items, grant_profile_item_search.
--  * private.grant_knowledge_retrievable is re-created: a grant's own federal attachment counts as reviewed for an agency once that agency's
--    approved review of the grant's current research covers its version with licence_checked (spec §4.2, §7.2).

-- ---------------------------------------------------------------- tables

create table public.grant_funder_profiles (
  id bigint generated always as identity primary key,
  funder_id bigint references public.grant_funders (id), -- grant_funder_of at the save; null when the grant's code maps to no funder
  opportunity_id bigint references public.grant_opportunities (id) on delete cascade, -- null: a funder-level profile (none in Phase 3)
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- the grant's: a private grant's agency, otherwise null
  version int not null check (version >= 1),
  status text not null check (status in ('building', 'ready', 'failed', 'superseded')),
  inputs_hash text not null check (inputs_hash ~ '^[0-9a-f]{64}$'), -- set only from private.grant_profile_inputs_hash
  source_text_hashes text[] not null default '{}', -- recorded beside inputs_hash, not part of it (spec §8.3)
  source_version_ids bigint[] not null, -- the knowledge versions read: the profile's source rows
  prompt_versions jsonb not null default '{}' check (jsonb_typeof(prompt_versions) = 'object'),
  opportunity_hash text, -- the grant's content_hash when this version was written
  sections_read int not null default 0 check (sections_read >= 0),
  sections_total int not null default 0 check (sections_total >= sections_read),
  as_of date, -- when the award data was read ("Award numbers as of <date>")
  published_count int not null default 0 check (published_count >= 0),
  inferred_count int not null default 0 check (inferred_count >= 0),
  dropped_unsupported int not null default 0 check (dropped_unsupported >= 0),
  dropped_unclear int not null default 0 check (dropped_unclear >= 0),
  unclear_items jsonb not null default '[]' check (jsonb_typeof(unclear_items) = 'array'), -- each { part, text, quote, section_id, answer }
  built_at timestamptz not null default now(),
  data_origin text not null check (data_origin in ('live', 'simulated', 'fixture')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_funder_profiles_target_check check (num_nonnulls(funder_id, opportunity_id) >= 1 and (opportunity_id is not null or owner_agency_id is null))
);
create unique index grant_funder_profiles_version_key on public.grant_funder_profiles ((coalesce(funder_id, 0)), (coalesce(opportunity_id, 0)), version);
create index grant_funder_profiles_funder_idx on public.grant_funder_profiles (funder_id);
create index grant_funder_profiles_opportunity_idx on public.grant_funder_profiles (opportunity_id);
create index grant_funder_profiles_owner_agency_idx on public.grant_funder_profiles (owner_agency_id);
create trigger set_updated_at before update on public.grant_funder_profiles for each row execute function private.set_updated_at();
-- F4: test data only from the seed scripts (the knowledge store's guard: the pattern of private.grant_opportunity_origin_guard)
create trigger grant_funder_profiles_origin_guard before insert or update of data_origin on public.grant_funder_profiles
  for each row when (new.data_origin = 'fixture') execute function private.grant_knowledge_origin_guard();

-- true when no id repeats (a check constraint takes no subquery)
create function private.grant_ids_distinct(p bigint[]) returns boolean
language sql immutable set search_path = ''
as $$ select count(distinct x) = count(*) from unnest(p) x $$;
revoke execute on function private.grant_ids_distinct(bigint[]) from public, anon, authenticated, service_role;

create table public.grant_profile_items (
  id bigint generated always as identity primary key,
  profile_id bigint not null references public.grant_funder_profiles (id) on delete cascade,
  position int not null check (position >= 0),
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- null: the worker's; set: added by that agency's staff
  origin text not null check (origin in ('extract', 'code', 'infer', 'staff')),
  part text not null check (part in ('mission', 'priority', 'program_purpose', 'eligibility', 'application_instruction', 'submission_rule',
                                     'restriction', 'criterion', 'budget_rule', 'reviewer_guidance', 'historical_award', 'outcome_information',
                                     'ai_use_rule')), -- PROFILE_PARTS (src/lib/grants/research/claims.ts)
  claim_type text not null check (claim_type in ('verified_fact', 'official_requirement', 'historical_pattern', 'reasonable_analysis',
                                                 'missing_evidence')), -- CLAIM_TYPES
  text text not null check (char_length(btrim(text)) between 1 and 600),
  value jsonb check (jsonb_typeof(value) = 'object'),
  section_id bigint references public.grant_knowledge_sections (id), -- the citation; a cited section is never deleted under an item
  quote text check (char_length(quote) between 1 and 2000),
  char_start int check (char_start >= 0), -- offsets in the version's normalized text and the page are set by code, never by the model
  char_end int check (char_end >= char_start),
  page int check (page >= 1),
  occurrences int check (occurrences >= 1),
  support text check (support in ('code', 'code_model', 'staff')),
  award_ids bigint[] not null default '{}',
  n int check (n >= 0),
  builds_on bigint[] not null default '{}', -- the ids of the items an analysis rests on
  confidence text check (confidence in ('low', 'medium', 'high')),
  search tsvector generated always as (to_tsvector('english', text)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_profile_items_position_key unique (profile_id, position),
  -- published and inferred never share a row, and no model-written row is a pattern (spec §4.4)
  constraint grant_profile_items_origin_label_check check ((origin <> 'extract' or claim_type = 'official_requirement')
                                                     and (origin <> 'infer' or claim_type in ('reasonable_analysis', 'missing_evidence'))
                                                     and ((origin = 'staff') = (owner_agency_id is not null))),
  -- the database holds each label's meaning (spec §4.4)
  constraint grant_profile_items_requirement_check check (claim_type <> 'official_requirement'
                                                          or (section_id is not null and quote is not null and char_start is not null and char_end is not null)),
  constraint grant_profile_items_fact_check check (claim_type <> 'verified_fact' or cardinality(award_ids) >= 1),
  -- PATTERN_MIN_AWARDS 3, the ids distinct, value.m the set's size and value.n the matching rows (spec §9.5); coalesce, because a check that
  -- comes out null (a value with no m) would pass
  constraint grant_profile_items_pattern_check check (claim_type <> 'historical_pattern'
    or coalesce(origin = 'code' and cardinality(award_ids) >= 3 and private.grant_ids_distinct(award_ids) and n <= cardinality(award_ids)
                and value -> 'm' = to_jsonb(cardinality(award_ids)) and value -> 'n' = to_jsonb(n) and value ? 'query', false)),
  constraint grant_profile_items_analysis_check check (claim_type <> 'reasonable_analysis' or (cardinality(builds_on) >= 1 and confidence is not null)),
  constraint grant_profile_items_missing_check check (claim_type <> 'missing_evidence' or origin = 'code' or cardinality(builds_on) >= 1)
);
create index grant_profile_items_search_idx on public.grant_profile_items using gin (search);
create index grant_profile_items_owner_agency_idx on public.grant_profile_items (owner_agency_id);
create index grant_profile_items_section_idx on public.grant_profile_items (section_id);
create trigger set_updated_at before update on public.grant_profile_items for each row execute function private.set_updated_at();

create table public.grant_profile_reviews (
  id bigint generated always as identity primary key,
  owner_agency_id bigint not null references public.agencies (id) on delete cascade,
  profile_id bigint not null references public.grant_funder_profiles (id) on delete cascade,
  inputs_hash text not null check (inputs_hash ~ '^[0-9a-f]{64}$'), -- the version reviewed
  removed_item_ids bigint[] not null default '{}', -- the statements this agency rejected
  removed_notes jsonb not null default '{}' check (jsonb_typeof(removed_notes) = 'object'), -- { "<item id>": "<why>" }
  licence_checked boolean not null default false, -- the reviewer ticked that each source is the funder's own document
  reviewed_by uuid, -- no foreign key: the record outlives the account
  reviewed_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_profile_reviews_profile_key unique (owner_agency_id, profile_id)
);
create index grant_profile_reviews_profile_idx on public.grant_profile_reviews (profile_id);
create trigger set_updated_at before update on public.grant_profile_reviews for each row execute function private.set_updated_at();
-- the free text a person writes (CR020); a staff item's text and quote are checked in grant_profile_item_add, since the worker's official
-- quotes share those columns
create trigger reject_sensitive_removed_notes before insert or update of removed_notes on public.grant_profile_reviews
  for each row execute function private.grant_reject_sensitive('removed_notes');

alter table public.grant_funder_profiles enable row level security;
alter table public.grant_profile_items enable row level security;
alter table public.grant_profile_reviews enable row level security;
revoke all on public.grant_funder_profiles, public.grant_profile_items, public.grant_profile_reviews from public, anon, authenticated, service_role;
grant select on public.grant_funder_profiles, public.grant_profile_items, public.grant_profile_reviews to authenticated, service_role;
-- a profile: any agency member, and a private grant's only its agency's, always with the grant's own rule
create policy grant_funder_profiles_select on public.grant_funder_profiles for select to authenticated
  using (((owner_agency_id is null and (select private.is_any_agency_member()))
          or owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))))
         and (opportunity_id is null or exists (select 1 from public.grant_opportunities o where o.id = opportunity_id)));
-- an item through its profile (never by its own owner column alone); a staff item only for its agency's members
create policy grant_profile_items_select on public.grant_profile_items for select to authenticated
  using ((owner_agency_id is null or owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))))
         and exists (select 1 from public.grant_funder_profiles p where p.id = profile_id));
create policy grant_profile_reviews_select on public.grant_profile_reviews for select to authenticated
  using (owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff'])))
         and exists (select 1 from public.grant_funder_profiles p where p.id = profile_id));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- helpers (SQL only)

-- spec §4.4: the only place inputs_hash is computed. Each worker item as the JSON array [part, claim_type, text, quote, value] (jsonb's text
-- is canonical, so an equal value prints the same), sorted bytewise, one per line.
create function private.grant_profile_inputs_hash(p_profile_id bigint) returns text
language sql stable set search_path = ''
as $$
  select encode(sha256(convert_to(coalesce(string_agg(x.e, chr(10) order by x.e collate "C"), ''), 'UTF8')), 'hex')
  from (select jsonb_build_array(i.part, i.claim_type, i.text, i.quote, i.value)::text as e
        from public.grant_profile_items i where i.profile_id = p_profile_id and i.owner_agency_id is null) x;
$$;
revoke execute on function private.grant_profile_inputs_hash(bigint) from public, anon, authenticated, service_role;

-- Whether p_agency_id approved the profile: its review is approved for this inputs_hash and the profile is still its grant's current ready
-- version (a superseded version is approved for no one). Security invoker: the item search runs it as the member, who reads only their own
-- agency's reviews; the service role reaches it through grant_profile_approved_for.
create function private.grant_profile_approved(p_profile_id bigint, p_agency_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.grant_funder_profiles p join public.grant_profile_reviews r on r.profile_id = p.id
    where p.id = p_profile_id and p.status = 'ready' and (p.owner_agency_id is null or p.owner_agency_id = p_agency_id)
      and r.owner_agency_id = p_agency_id and r.approved_at is not null and r.inputs_hash = p.inputs_hash);
$$;
revoke execute on function private.grant_profile_approved(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function private.grant_profile_approved(bigint, bigint) to authenticated; -- the item search runs as the caller

-- The caller's agency (one agency per account, SA1), or 42501 for a session in none.
create function private.grant_caller_agency() returns bigint
language plpgsql stable set search_path = ''
as $$
declare
  v bigint := (select min(a) from private.agency_ids_with_role(array['owner', 'admin', 'staff']) a);
begin
  if v is null then
    raise exception 'agency not found' using errcode = '42501';
  end if;
  return v;
end;
$$;
revoke execute on function private.grant_caller_agency() from public, anon, authenticated, service_role;

-- The profile a member's change names. Another agency's private grant reads as not found (P0002); a version that is no longer its grant's
-- ready one is GR033 (the research changed since it was opened).
create function private.grant_profile_reach(p_profile_id bigint, p_agency_id bigint) returns public.grant_funder_profiles
language plpgsql stable set search_path = ''
as $$
declare
  v public.grant_funder_profiles;
begin
  select f.* into v from public.grant_funder_profiles f where f.id = p_profile_id;
  if not found or (v.owner_agency_id is not null and v.owner_agency_id <> p_agency_id) then
    raise exception 'No such funder research.' using errcode = 'P0002';
  end if;
  if v.status <> 'ready' then
    raise exception 'This research changed after the review was saved. Open it again before approving.' using errcode = 'GR033';
  end if;
  return v;
end;
$$;
revoke execute on function private.grant_profile_reach(bigint, bigint) from public, anon, authenticated, service_role;

-- p_text to the assigned staff of every open application on the grant (of p_agency_id only, when given; a private grant's only ever of its
-- agency), each under the application's client, linking to its research page; never to the person acting (carry 4). No API role calls it.
create function private.grant_profile_notify(p_opportunity_id bigint, p_agency_id bigint, p_text text, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_notify(a.client_id, array_remove(private.grant_workspace_audience(a.workspace_id), (select auth.uid())), p_text,
                               '/clients/' || a.client_id || '/grants/' || p_opportunity_id || '/research', p_key)
  from public.grant_applications a
  join public.grant_workspaces w on w.id = a.workspace_id
  join public.clients c on c.id = a.client_id
  join public.grant_opportunities o on o.id = a.opportunity_id
  where a.opportunity_id = p_opportunity_id and private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
    and (o.owner_agency_id is null or c.agency_id = o.owner_agency_id)
    and (p_agency_id is null or c.agency_id = p_agency_id);
end;
$$;
revoke execute on function private.grant_profile_notify(bigint, bigint, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the worker's writers (service role, P7)

-- One version of a grant's research and its items, in one transaction. p: opportunity_id, data_origin and items (required); each item:
-- position, origin (extract, code or infer), part, claim_type, text, value, section_id, quote, char_start, char_end, page, occurrences,
-- support, award_ids, n, builds_on_positions (other items of this save, by position; stored as their ids) and confidence. Also
-- source_version_ids (required), source_text_hashes, prompt_versions, sections_read, sections_total, as_of, published_count, inferred_count,
-- dropped_unsupported, dropped_unclear, unclear_items; client_id and requested_by, the requester to tell.
-- Refused: a quote from a section that is not of a shared document or of the grant's own agency (22023: never another agency's private
-- document in shared research); a quote its document's licence does not allow, or longer than its max_quote_words (GR032; carry 2: no limit
-- counts as none, but as 0 for a link-only document); a label check (23514); a pattern whose award_ids is not the grant's whole linked set
-- (23514); test data outside the seed (GR008).
-- When the items say what the grant's current ready version says (the same inputs_hash) with the same origin, no version is written: that
-- row takes the new source hashes, versions, sections read and award date, and its id is returned, so its approvals stand (spec §8.3).
-- Otherwise the new version is ready, the older one superseded, and the requester and the assigned staff of open applications on the grant
-- are told "Funder research for <grant> is ready to review". Returns the profile's id.
create function public.grant_profile_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_items jsonb := coalesce(p -> 'items', '[]');
  v_unclear jsonb := coalesce(p -> 'unclear_items', '[]');
  v_grant public.grant_opportunities;
  v_current public.grant_funder_profiles;
  v_bad text;
  v_id bigint;
  v_hash text;
  v_text text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'opportunity_id', 'data_origin', 'items', 'source_version_ids', 'source_text_hashes', 'prompt_versions', 'sections_read', 'sections_total',
       'as_of', 'published_count', 'inferred_count', 'dropped_unsupported', 'dropped_unclear', 'unclear_items', 'client_id', 'requested_by'))
     or p ->> 'opportunity_id' is null or jsonb_typeof(v_items) <> 'array' or jsonb_typeof(v_unclear) <> 'array'
     or jsonb_typeof(p -> 'source_version_ids') is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(v_items) e
                where jsonb_typeof(e) <> 'object' or coalesce(e ->> 'origin', '') not in ('extract', 'code', 'infer')
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(e) = 'object' then e else '{}' end) k where k not in (
                        'position', 'origin', 'part', 'claim_type', 'text', 'value', 'section_id', 'quote', 'char_start', 'char_end', 'page',
                        'occurrences', 'support', 'award_ids', 'n', 'builds_on_positions', 'confidence')))
     or exists (select 1 from jsonb_array_elements(v_unclear) u
                where jsonb_typeof(u) <> 'object' or coalesce(u ->> 'answer', '') not in ('no', 'unclear')
                   or not (u ?& array['part', 'text', 'quote', 'section_id'])) then
    raise exception 'Funder research takes its grant, origin, source versions and the worker''s items.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_items) e, jsonb_array_elements(coalesce(e -> 'builds_on_positions', '[]')) b
             where b = e -> 'position' or not exists (select 1 from jsonb_array_elements(v_items) o where o -> 'position' = b)) then
    raise exception 'An item builds only on other items of the same research.' using errcode = '22023';
  end if;

  -- one save of a grant's research at a time
  perform pg_advisory_xact_lock(hashtextextended('grant_profile_save', (p ->> 'opportunity_id')::bigint));
  select o.* into v_grant from public.grant_opportunities o where o.id = (p ->> 'opportunity_id')::bigint;
  if not found then
    raise exception 'This grant was not found. Open the Grant Finder again.' using errcode = 'GR021';
  end if;

  -- every stored quote: its section is of a shared document or of the grant's own agency's, and its licence lets us quote these words
  select case when k.id is null or (k.owner_agency_id is not null and k.owner_agency_id is distinct from v_grant.owner_agency_id) then 'source'
              else 'licence' end
  into v_bad
  from (select e ->> 'section_id' as sid, e ->> 'quote' as q from jsonb_array_elements(v_items) e where e ->> 'quote' is not null
        union all
        select u ->> 'section_id', u ->> 'quote' from jsonb_array_elements(v_unclear) u) x
  left join public.grant_knowledge_sections s on s.id = x.sid::bigint
  left join public.grant_knowledge_items k on k.id = s.item_id
  where k.id is null or (k.owner_agency_id is not null and k.owner_agency_id is distinct from v_grant.owner_agency_id)
     or not private.grant_knowledge_allows(k, 'quote')
     or cardinality(string_to_array(private.grant_fold(x.q), ' '))
        > case when k.licence_status = 'link_only' then coalesce(k.max_quote_words, 0) else k.max_quote_words end
  order by 1 desc
  limit 1;
  if v_bad = 'source' then
    raise exception 'A quote must come from the grant''s own or a shared official document.' using errcode = '22023';
  elsif v_bad = 'licence' then
    raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
  end if;

  select f.* into v_current from public.grant_funder_profiles f where f.opportunity_id = v_grant.id and f.status = 'ready'
  order by f.version desc limit 1;

  -- the new version (a placeholder hash until its items are in)
  insert into public.grant_funder_profiles (funder_id, opportunity_id, owner_agency_id, version, status, inputs_hash, source_text_hashes,
                                            source_version_ids, prompt_versions, opportunity_hash, sections_read, sections_total, as_of,
                                            published_count, inferred_count, dropped_unsupported, dropped_unclear, unclear_items, data_origin)
  values (public.grant_funder_of(v_grant.id), v_grant.id, v_grant.owner_agency_id,
          coalesce((select max(f.version) from public.grant_funder_profiles f where f.opportunity_id = v_grant.id), 0) + 1, 'building', repeat('0', 64),
          array(select jsonb_array_elements_text(coalesce(p -> 'source_text_hashes', '[]'))),
          array(select jsonb_array_elements_text(p -> 'source_version_ids')::bigint), coalesce(p -> 'prompt_versions', '{}'), v_grant.content_hash,
          coalesce((p ->> 'sections_read')::int, 0), coalesce((p ->> 'sections_total')::int, 0), (p ->> 'as_of')::date,
          coalesce((p ->> 'published_count')::int, 0), coalesce((p ->> 'inferred_count')::int, 0), coalesce((p ->> 'dropped_unsupported')::int, 0),
          coalesce((p ->> 'dropped_unclear')::int, 0), v_unclear, p ->> 'data_origin')
  returning id into v_id;

  -- each item takes its id first, so builds_on is written with the ids of the positions it names in the same statement
  with src as materialized (
    select e, (e ->> 'position')::int as pos, nextval(pg_get_serial_sequence('public.grant_profile_items', 'id')) as new_id
    from jsonb_array_elements(v_items) e
  )
  insert into public.grant_profile_items (id, profile_id, position, origin, part, claim_type, text, value, section_id, quote, char_start, char_end,
                                          page, occurrences, support, award_ids, n, builds_on, confidence)
  overriding system value
  select s.new_id, v_id, s.pos, s.e ->> 'origin', s.e ->> 'part', s.e ->> 'claim_type', s.e ->> 'text', nullif(s.e -> 'value', 'null'::jsonb),
         (s.e ->> 'section_id')::bigint, s.e ->> 'quote', (s.e ->> 'char_start')::int, (s.e ->> 'char_end')::int, (s.e ->> 'page')::int,
         (s.e ->> 'occurrences')::int, s.e ->> 'support', array(select jsonb_array_elements_text(coalesce(s.e -> 'award_ids', '[]'))::bigint),
         (s.e ->> 'n')::int,
         array(select m.new_id from src m
               where m.e -> 'position' in (select jsonb_array_elements(coalesce(s.e -> 'builds_on_positions', '[]'))) order by m.pos),
         s.e ->> 'confidence'
  from src s;

  -- spec §4.4, §9.5: a pattern is computed over the whole retrieved set, never a selection
  if exists (select 1 from public.grant_profile_items i
             where i.profile_id = v_id and i.claim_type = 'historical_pattern'
               and array(select x from unnest(i.award_ids) x order by x)
                   is distinct from array(select l.award_id from public.grant_award_links l where l.opportunity_id = v_grant.id order by l.award_id)) then
    raise exception 'A pattern is computed over every award record linked to the grant, never a selection.' using errcode = '23514';
  end if;

  v_hash := private.grant_profile_inputs_hash(v_id);
  if v_current.id is not null and v_current.inputs_hash = v_hash and v_current.data_origin = p ->> 'data_origin' then
    delete from public.grant_funder_profiles f where f.id = v_id;
    update public.grant_funder_profiles f
    set source_text_hashes = array(select jsonb_array_elements_text(coalesce(p -> 'source_text_hashes', '[]'))),
        source_version_ids = array(select jsonb_array_elements_text(p -> 'source_version_ids')::bigint),
        sections_read = coalesce((p ->> 'sections_read')::int, f.sections_read),
        sections_total = coalesce((p ->> 'sections_total')::int, f.sections_total),
        as_of = coalesce((p ->> 'as_of')::date, f.as_of)
    where f.id = v_current.id;
    return v_current.id;
  end if;

  update public.grant_funder_profiles f set inputs_hash = v_hash, status = 'ready' where f.id = v_id;
  update public.grant_funder_profiles f set status = 'superseded' where f.opportunity_id = v_grant.id and f.status = 'ready' and f.id <> v_id;
  v_text := 'Funder research for ' || left(btrim(v_grant.title), 150) || ' is ready to review';
  -- the requester, under the client that pays (for a private grant, only a client of its own agency)
  perform private.grant_notify(c.id, array[(p ->> 'requested_by')::uuid], v_text, '/clients/' || c.id || '/grants/' || v_grant.id || '/research',
                               'grant_profile_ready:' || v_id)
  from public.clients c
  where c.id = (p ->> 'client_id')::bigint and (v_grant.owner_agency_id is null or c.agency_id = v_grant.owner_agency_id);
  perform private.grant_profile_notify(v_grant.id, null, v_text, 'grant_profile_ready:' || v_id);
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_save(jsonb) from public, anon, authenticated;
grant execute on function public.grant_profile_save(jsonb) to service_role;

-- A version stops being current (its documents went, or a refresh replaces it). Superseding a superseded one changes nothing.
create function public.grant_profile_supersede(p_profile_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.grant_funder_profiles f where f.id = p_profile_id) then
    raise exception 'No such funder research.' using errcode = 'P0002';
  end if;
  update public.grant_funder_profiles f set status = 'superseded' where f.id = p_profile_id and f.status <> 'superseded';
end;
$$;
revoke execute on function public.grant_profile_supersede(bigint) from public, anon, authenticated;
grant execute on function public.grant_profile_supersede(bigint) to service_role;

-- private.grant_profile_approved for the worker (server code never calls a private function).
create function public.grant_profile_approved_for(p_profile_id bigint, p_agency_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$ select private.grant_profile_approved(p_profile_id, p_agency_id) $$;
revoke execute on function public.grant_profile_approved_for(bigint, bigint) from public, anon, authenticated;
grant execute on function public.grant_profile_approved_for(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- member writers (P7)

-- The caller's agency's review of one version (§8.3 step 2). p: removed (each { item_id, note }: a statement of this version that the agency
-- reads, and why it is wrong; the whole list) and licence_checked (each source is the funder's own document). Saving again replaces the review
-- and clears its approval. Any staff member. P0002 for another agency's private research, GR033 for a version no longer current. Returns its id.
create function public.grant_profile_review_save(p_profile_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_removed jsonb := coalesce(p -> 'removed', '[]');
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in ('removed', 'licence_checked'))
     or jsonb_typeof(v_removed) <> 'array' or jsonb_typeof(coalesce(p -> 'licence_checked', 'false')) <> 'boolean'
     or exists (select 1 from jsonb_array_elements(v_removed) e
                where jsonb_typeof(e -> 'item_id') is distinct from 'number' or coalesce(char_length(btrim(e ->> 'note')), 0) not between 1 and 1000
                   or not exists (select 1 from public.grant_profile_items i
                                  where i.id = (e ->> 'item_id')::bigint and i.profile_id = v_prof.id
                                    and (i.owner_agency_id is null or i.owner_agency_id = v_agency)))
     or (select count(*) <> count(distinct e -> 'item_id') from jsonb_array_elements(v_removed) e) then
    raise exception 'A review lists the statements it removes, each with a note, and whether each source is the funder''s own document.'
      using errcode = '22023';
  end if;

  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, licence_checked,
                                                 reviewed_by, reviewed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash,
          array(select (e ->> 'item_id')::bigint from jsonb_array_elements(v_removed) e order by 1),
          coalesce((select jsonb_object_agg(e ->> 'item_id', btrim(e ->> 'note')) from jsonb_array_elements(v_removed) e), '{}'),
          coalesce((p ->> 'licence_checked')::boolean, false), (select auth.uid()), now())
  on conflict (owner_agency_id, profile_id) do update
    set inputs_hash = excluded.inputs_hash, removed_item_ids = excluded.removed_item_ids, removed_notes = excluded.removed_notes,
        licence_checked = excluded.licence_checked, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at,
        approved_by = null, approved_at = null
  returning r.id into v_id;
  perform private.audit(v_agency, null, 'grant_profile_review.save', 'grant_profile_review', v_id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'opportunity_id', v_prof.opportunity_id, 'removed', jsonb_array_length(v_removed),
                       'licence_checked', coalesce((p ->> 'licence_checked')::boolean, false)), (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_review_save(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_profile_review_save(bigint, jsonb) to authenticated;

-- An owner or admin approves the caller's agency's saved review (§8.3 step 3; self-approval allowed, both people recorded). GR004 for staff;
-- 22023 before a review is saved; GR033 when the research changed after the review was saved. Approving an approved review changes nothing.
-- The assigned staff of the agency's open applications on the grant are told.
create function public.grant_profile_review_approve(p_profile_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_review public.grant_profile_reviews;
begin
  perform private.grant_knowledge_require_admin(v_agency);
  select r.* into v_review from public.grant_profile_reviews r where r.owner_agency_id = v_agency and r.profile_id = v_prof.id for update;
  if not found or v_review.reviewed_at is null then
    raise exception 'Save the review of this research before approving it.' using errcode = '22023';
  end if;
  if v_review.inputs_hash is distinct from v_prof.inputs_hash then
    raise exception 'This research changed after the review was saved. Open it again before approving.' using errcode = 'GR033';
  end if;
  if v_review.approved_at is not null then
    return;
  end if;

  update public.grant_profile_reviews r set approved_by = (select auth.uid()), approved_at = now() where r.id = v_review.id;
  perform private.audit(v_agency, null, 'grant_profile_review.approve', 'grant_profile_review', v_review.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'opportunity_id', v_prof.opportunity_id, 'inputs_hash', v_prof.inputs_hash), (select auth.uid()));
  perform private.grant_profile_notify(v_prof.opportunity_id, v_agency,
    'Funder research for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_prof.opportunity_id) || ' is approved',
    'grant_profile_approved:' || v_prof.id);
end;
$$;
revoke execute on function public.grant_profile_review_approve(bigint) from public, anon, service_role;
grant execute on function public.grant_profile_review_approve(bigint) to authenticated;

-- A statement the worker missed, quoted from an official document (§8.3 step 2). p: part, text, quote, section_id, value (optional object).
-- The section is of the grant's own document or one of its funder or an ancestor, shared or this agency's, in the item's current version, and
-- not replaced, revoked, excluded, a sample or reported (test data only for test research). The quote is at least 30 characters and 4 words
-- and found word-bounded in the stored section text (private.grant_ai_quote_in; GR031); where no text is stored it is kept as the staff member
-- wrote it with support 'staff'. Its document's licence must allow quoting it (GR032). The item belongs to the caller's agency, and the
-- agency's approval of this version is cleared. Any staff member. Returns the item's id.
create function public.grant_profile_item_add(p_profile_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_quote text := private.grant_fold(p ->> 'quote');
  v_section public.grant_knowledge_sections;
  v_item public.grant_knowledge_items;
  v_at int;
  v_start int;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in ('part', 'text', 'quote', 'section_id', 'value'))
     or p ->> 'section_id' is null or char_length(p ->> 'quote') > 2000 or (p ? 'value' and jsonb_typeof(p -> 'value') not in ('object', 'null')) then
    raise exception 'A statement takes its part, its words, and the quote and section it comes from.' using errcode = '22023';
  end if;
  if private.grant_sensitive_kind(p ->> 'text') is not null or private.grant_sensitive_kind(p ->> 'quote') is not null
     or exists (select 1 from private.json_strings(p -> 'value') s (value) where private.grant_sensitive_kind(s.value) is not null) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  if coalesce(char_length(v_quote) < 30 or cardinality(string_to_array(v_quote, ' ')) < 4, true) then
    raise exception 'A quote is at least 30 characters and 4 words. Copy the whole sentence as it is written.' using errcode = 'GR031';
  end if;

  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for update; -- one added statement at a time takes the next position
  select s.* into v_section
  from public.grant_knowledge_sections s
  join public.grant_knowledge_items i on i.id = s.item_id and i.current_version_id = s.version_id
  join public.grant_knowledge_versions v on v.id = s.version_id
  where s.id = (p ->> 'section_id')::bigint
    and i.superseded_by is null and i.revoked_at is null and i.licence_status <> 'excluded' and i.doc_type <> 'sample_application'
    and i.evidence_label <> 'reported' and (i.owner_agency_id is null or i.owner_agency_id = v_agency)
    and (i.opportunity_id = v_prof.opportunity_id
         or (i.opportunity_id is null and i.scope in ('global', 'funder') and i.funder_id = any (public.grant_funder_chain(v_prof.funder_id))))
    and (v_prof.data_origin <> 'live' or (i.data_origin = 'live' and v.data_origin = 'live'));
  if not found then
    raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
  end if;
  select i.* into v_item from public.grant_knowledge_items i where i.id = v_section.item_id;
  -- carry 2: the licence lets us quote it, within its word limit (none recorded: no limit; a link-only document: 0). The case is in
  -- parentheses: an IF condition ends at its first THEN outside them.
  if not private.grant_knowledge_allows(v_item, 'quote')
     or cardinality(string_to_array(v_quote, ' '))
        > (case when v_item.licence_status = 'link_only' then coalesce(v_item.max_quote_words, 0) else v_item.max_quote_words end) then
    raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
  end if;
  if v_section.text is not null then
    if not private.grant_ai_quote_in(v_section.text, p ->> 'quote') then
      raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
    end if;
    -- the document's own words and offsets: the section text is normalized (single spaces), so the folded quote lines up with it
    v_at := strpos(lower(v_section.text), v_quote);
  end if;
  v_start := case when v_at > 0 then v_section.char_start + v_at - 1 else v_section.char_start end;

  insert into public.grant_profile_items (profile_id, position, owner_agency_id, origin, part, claim_type, text, value, section_id, quote,
                                          char_start, char_end, page, support)
  values (v_prof.id, (select coalesce(max(i.position), -1) + 1 from public.grant_profile_items i where i.profile_id = v_prof.id), v_agency, 'staff',
          p ->> 'part', 'official_requirement', btrim(p ->> 'text'), nullif(p -> 'value', 'null'::jsonb), v_section.id,
          case when v_at > 0 then substr(v_section.text, v_at, char_length(v_quote)) else btrim(p ->> 'quote') end,
          v_start, case when v_at > 0 then v_start + char_length(v_quote) else v_section.char_end end,
          case when v_at > 0 then greatest(1, (select count(*)::int from public.grant_knowledge_versions v, unnest(v.page_starts) x
                                               where v.id = v_section.version_id and x <= v_start))
               else v_section.page_from end,
          case when v_section.text is not null then 'code' else 'staff' end)
  returning id into v_id;
  update public.grant_profile_reviews r set approved_by = null, approved_at = null
  where r.owner_agency_id = v_agency and r.profile_id = v_prof.id and r.approved_at is not null;
  perform private.audit(v_agency, null, 'grant_profile_item.add', 'grant_profile_item', v_id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', p ->> 'part', 'section_id', v_section.id,
                       'support', case when v_section.text is not null then 'code' else 'staff' end), (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_item_add(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_profile_item_add(bigint, jsonb) to authenticated;

-- One statement the caller's agency rejects, with why: it joins the agency's review's removed list (made if none is saved yet) and the
-- agency's approval of this version is cleared. A removed statement, and every one whose builds_on chain reaches it, is hidden for that agency
-- only. An AI-use rule pointer goes the same way: the rule itself is grant_ai_use_rules', which no review touches. Any staff member. P0002 for
-- a statement the agency does not read.
create function public.grant_profile_item_remove(p_item_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_item public.grant_profile_items;
  v_prof public.grant_funder_profiles;
begin
  if coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A statement is removed with a note saying why.' using errcode = '22023';
  end if;
  select i.* into v_item from public.grant_profile_items i where i.id = p_item_id;
  if not found or (v_item.owner_agency_id is not null and v_item.owner_agency_id <> v_agency) then
    raise exception 'No such funder research.' using errcode = 'P0002';
  end if;
  v_prof := private.grant_profile_reach(v_item.profile_id, v_agency);

  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes)
  values (v_agency, v_prof.id, v_prof.inputs_hash, array[v_item.id], jsonb_build_object(v_item.id::text, btrim(p_note)))
  on conflict (owner_agency_id, profile_id) do update
    set removed_item_ids = array(select distinct x from unnest(r.removed_item_ids || excluded.removed_item_ids) x order by x),
        removed_notes = r.removed_notes || excluded.removed_notes, approved_by = null, approved_at = null;
  perform private.audit(v_agency, null, 'grant_profile_item.remove', 'grant_profile_item', v_item.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', v_item.part, 'origin', v_item.origin, 'note', btrim(p_note)), (select auth.uid()));
end;
$$;
revoke execute on function public.grant_profile_item_remove(bigint, text) from public, anon, service_role;
grant execute on function public.grant_profile_item_remove(bigint, text) to authenticated;

-- ---------------------------------------------------------------- readers

-- The grant's current ready version, or null (security invoker: another agency's private grant has none).
create function public.grant_profile_current(p_opportunity_id bigint) returns bigint
language sql stable security invoker set search_path = ''
begin atomic
  select f.id from public.grant_funder_profiles f where f.opportunity_id = p_opportunity_id and f.status = 'ready' order by f.version desc, f.id desc limit 1;
end;
revoke execute on function public.grant_profile_current(bigint) from public, anon;
grant execute on function public.grant_profile_current(bigint) to authenticated, service_role;

-- The profile's statements as one agency sees them: the worker's and that agency's own, without the ones it removed and without any whose
-- builds_on chain reaches a removed one. p_agency_id null is the caller's agency (one per account, SA1); a member naming another agency, or
-- the service role naming none, gets nothing; the worker names the application's agency. The agency filters are in the body, not left to
-- row-level security, so the service role (which bypasses it) gets the same answer. Security invoker with an SQL-standard body: names are
-- bound when it is made, so a member needs no usage on private.
create function public.grant_profile_visible_items(p_profile_id bigint, p_agency_id bigint default null)
returns setof public.grant_profile_items
language sql stable security invoker set search_path = ''
begin atomic
  with recursive me as (
    -- agencies: a member reads only their own; the service role, any
    select a.id from public.agencies a
    where a.id = coalesce(p_agency_id, (select min(m.agency_id) from public.agency_members m where m.user_id = (select auth.uid())))
  ),
  prof as (
    select f.id, me.id as agency_id
    from public.grant_funder_profiles f cross join me
    where f.id = p_profile_id and (f.owner_agency_id is null or f.owner_agency_id = me.id)
      and (f.opportunity_id is null or exists (select 1 from public.grant_opportunities o
                                               where o.id = f.opportunity_id and (o.owner_agency_id is null or o.owner_agency_id = me.id)))
  ),
  hidden (id) as (
    select x.id from public.grant_profile_reviews r join prof on r.profile_id = prof.id and r.owner_agency_id = prof.agency_id
    cross join unnest(r.removed_item_ids) x (id)
    union
    select i.id from public.grant_profile_items i join hidden h on h.id = any (i.builds_on) where i.profile_id = p_profile_id
  )
  select i.* from public.grant_profile_items i join prof on prof.id = i.profile_id
  where (i.owner_agency_id is null or i.owner_agency_id = prof.agency_id)
    and not exists (select 1 from hidden h where h.id = i.id)
  order by i.position, i.id;
end;
revoke execute on function public.grant_profile_visible_items(bigint, bigint) from public, anon;
grant execute on function public.grant_profile_visible_items(bigint, bigint) to authenticated, service_role;

-- The statements of research the caller's agency approved, searched by their words (websearch_to_tsquery('english', p_query), ranked by
-- ts_rank_cd, best first), as that agency sees them (grant_profile_visible_items). p_filters: agency_id (one of the caller's: the client's),
-- funder_id (the funder and its parents), opportunity_id, part[], claim_type[]. The headline marks the matched words of our sentence between
-- chr(2) and chr(3); the quote shows only while its document's licence still allows quoting. A statement with no citation (a pattern, a
-- missing-evidence note) names its grant and official page. Security invoker, SQL-standard body (as grant_knowledge_search).
create function public.grant_profile_item_search(p_query text, p_filters jsonb default '{}'::jsonb, p_limit int default 20)
returns table (item_id bigint, profile_id bigint, opportunity_id bigint, part text, claim_type text, statement text, headline text, quote text,
               section_id bigint, heading text, title text, licence_status text, source_url text, retrieved_at timestamptz, data_origin text,
               attribution_text text)
language sql stable security invoker set search_path = ''
begin atomic
  with args as (
    select websearch_to_tsquery('english', left(coalesce(p_query, ''), 200)) as q, coalesce(p_filters, '{}'::jsonb) as f,
           array(select g from private.agency_ids_with_role(array['owner', 'admin', 'staff']) g
                 where coalesce(p_filters ->> 'agency_id', '') = '' or g = (p_filters ->> 'agency_id')::bigint) as agencies
  ),
  hit as (
    select distinct on (i.id) i.id, i.profile_id, i.part, i.claim_type, i.text, i.quote, i.section_id, ts_rank_cd(i.search, a.q) as rank, a.q,
           f.opportunity_id, f.data_origin, f.built_at
    from args a
    cross join unnest(a.agencies) g (id)
    join public.grant_funder_profiles f on f.status = 'ready' and private.grant_profile_approved(f.id, g.id)
    cross join lateral public.grant_profile_visible_items(f.id, g.id) i
    where btrim(left(coalesce(p_query, ''), 200)) <> '' and i.search @@ a.q
      and (a.f ->> 'funder_id' is null or f.funder_id = any (public.grant_funder_chain((a.f ->> 'funder_id')::bigint)))
      and (a.f ->> 'opportunity_id' is null or f.opportunity_id = (a.f ->> 'opportunity_id')::bigint)
      and (jsonb_typeof(a.f -> 'part') is distinct from 'array' or i.part in (select jsonb_array_elements_text(a.f -> 'part')))
      and (jsonb_typeof(a.f -> 'claim_type') is distinct from 'array' or i.claim_type in (select jsonb_array_elements_text(a.f -> 'claim_type')))
    order by i.id
  )
  select h.id, h.profile_id, h.opportunity_id, h.part, h.claim_type, h.text,
         ts_headline('english', translate(h.text, chr(2) || chr(3), ''), h.q, format('StartSel="%s", StopSel="%s"', chr(2), chr(3))),
         case when k.id is null or private.grant_knowledge_allows(k, 'quote') then h.quote end,
         h.section_id, s.heading, coalesce(k.title, o.title), k.licence_status, coalesce(k.source_url, o.official_url),
         coalesce(v.retrieved_at, h.built_at), h.data_origin, k.attribution_text
  from hit h
  left join public.grant_knowledge_sections s on s.id = h.section_id
  left join public.grant_knowledge_items k on k.id = s.item_id
  left join public.grant_knowledge_versions v on v.id = s.version_id
  left join public.grant_opportunities o on o.id = h.opportunity_id
  order by h.rank desc, h.id
  limit greatest(1, least(coalesce(p_limit, 20), 100));
end;
revoke execute on function public.grant_profile_item_search(text, jsonb, int) from public, anon, service_role;
grant execute on function public.grant_profile_item_search(text, jsonb, int) to authenticated;

-- ---------------------------------------------------------------- retrievable (re-created whole; carry 5)

-- As 20261124000033 (granted to authenticated by 20261124000037); new: an item counts as reviewed for p_agency_id also when it is a grant's own
-- federal attachment (grant_knowledge_item_auto's: program scope, public domain, made by the worker) and that agency's approved review of the
-- grant's current research covers its current version with licence_checked (spec §4.2, §7.2 bullet 3). The approval test is written out
-- here, over public tables only: the knowledge search runs this as the member, who has no usage on private.
create or replace function private.grant_knowledge_retrievable(i public.grant_knowledge_items, p_agency_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select (i.owner_agency_id is null or i.owner_agency_id = p_agency_id)
     and (i.reviewed_by is not null
          or (i.scope = 'program' and i.created_by is null and i.licence_status = 'public_domain_us_gov' and exists (
                select 1 from public.grant_funder_profiles f join public.grant_profile_reviews r on r.profile_id = f.id
                where f.opportunity_id = i.opportunity_id and f.status = 'ready' and i.current_version_id = any (f.source_version_ids)
                  and r.owner_agency_id = p_agency_id and r.licence_checked and r.approved_at is not null and r.inputs_hash = f.inputs_hash)))
     and i.revoked_at is null
     and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
     and i.evidence_label <> 'reported'
     and i.licence_status <> 'excluded';
$$;
revoke execute on function private.grant_knowledge_retrievable(public.grant_knowledge_items, bigint) from public, anon, authenticated, service_role;
grant execute on function private.grant_knowledge_retrievable(public.grant_knowledge_items, bigint) to authenticated;
