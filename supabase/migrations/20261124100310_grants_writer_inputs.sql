-- Grant writer Phase 4 Task 3 (spec §5.1, §6; contract §5, §9): the frozen research the writer works from, and its refs.
--  * grant_writer_inputs: one frozen WriterInputV1 per take, in packet (the whole input, at most 2,000,000 bytes as canonical JSON), with
--    Phase 3's versions, the database's own packet_hash (sha-256 of the canonical JSON: keys sorted, no spaces) and what the AI gate said at
--    the take. One current input per application; a new one supersedes it (superseded_at, superseded_by).
--    origin fixture means data_origin fixture, origin phase3 means live (Phase 3 refuses non-live packets, P3 §18.3); a fixture row needs
--    app.grants_seed = 'on' in its transaction (GR008, F4).
--  * grant_writer_refs: every citable row of an input (contract §5.1), written in the input's transaction by private.grant_writer_refs_of,
--    so the index can never disagree with the packet. text is the ref's display text cut to 4,000 characters for the source picker;
--    text_hash is over the whole text (contract §5.2).
--  * grant_writer_input_seed (service role): the only writer of fixture inputs. grant_writer_input_take (members): raises GR120 for every
--    call until Task 26 re-creates it, so no live path exists before it can be verified (spec §5.1).
-- Neither table holds text a person writes (both are snapshots of research), so neither has the grant_reject_sensitive trigger.

-- ---------------------------------------------------------------- canonical JSON

-- The canonical text of a JSON value: object keys sorted by code point, no spaces, arrays in order, scalars as JSON writes them. The same
-- value always gives the same text, whatever order its keys came in.
create function private.grant_json_canonical(p jsonb) returns text
language sql immutable set search_path = ''
as $$
  select case jsonb_typeof(p)
    when 'object' then '{' || coalesce((select string_agg(to_jsonb(e.key)::text || ':' || private.grant_json_canonical(e.value), ',' order by e.key collate "C")
                                        from jsonb_each(p) e), '') || '}'
    when 'array' then '[' || coalesce((select string_agg(private.grant_json_canonical(e.value), ',' order by e.n)
                                       from jsonb_array_elements(p) with ordinality e (value, n)), '') || ']'
    else p::text
  end
$$;
revoke execute on function private.grant_json_canonical(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the tables

create table public.grant_writer_inputs (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  contract_version text not null check (contract_version = 'writer-packet/1'), -- the versions this writer reads (contract §6)
  origin text not null check (origin in ('phase3', 'fixture')),
  data_origin text not null check (data_origin in ('live', 'simulated', 'fixture')),
  versions jsonb not null check (jsonb_typeof(versions) = 'object'), -- Phase 3's PacketVersions
  packet jsonb not null check (jsonb_typeof(packet) = 'object'), -- the whole WriterInputV1
  packet_hash text not null check (packet_hash ~ '^[0-9a-f]{64}$'),
  ai_scope text not null check (ai_scope in ('full_drafting', 'strategy_outline_review_only')),
  ai_rule text not null check (ai_rule in ('prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed', 'not_stated')),
  ai_rule_id bigint,
  taken_by uuid, -- no foreign key: the record outlives the account; null for the seed
  taken_at timestamptz not null default now(),
  superseded_at timestamptz,
  superseded_by bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_writer_inputs_workspace_id_id_key unique (workspace_id, id),
  constraint grant_writer_inputs_fixture_check check (origin <> 'fixture' or data_origin = 'fixture'),
  constraint grant_writer_inputs_phase3_check check (origin <> 'phase3' or data_origin = 'live'),
  -- the writer marks the old row superseded, inserts the new one, then names it
  constraint grant_writer_inputs_superseded_check check (superseded_by is null or superseded_at is not null),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (workspace_id, superseded_by) references public.grant_writer_inputs (workspace_id, id)
);
create index grant_writer_inputs_client_workspace_idx on public.grant_writer_inputs (client_id, workspace_id);
create index grant_writer_inputs_workspace_application_idx on public.grant_writer_inputs (workspace_id, application_id);
create index grant_writer_inputs_workspace_superseded_by_idx on public.grant_writer_inputs (workspace_id, superseded_by);
create unique index grant_writer_inputs_current_idx on public.grant_writer_inputs (application_id) where superseded_at is null;

create table public.grant_writer_refs (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  input_id bigint not null,
  ref_key text not null check (ref_key ~ '^[a-z]+:-?[0-9]+$'),
  kind text not null check (kind in ('fact', 'finding', 'requirement', 'item', 'claim', 'award', 'section', 'document')),
  claim_type text not null check (claim_type in ('official_requirement', 'verified_fact', 'historical_pattern', 'reasonable_analysis',
                                                 'missing_evidence', 'document')),
  label text not null check (char_length(label) between 1 and 300), -- REF_LABEL_MAX
  text text not null check (char_length(text) <= 4000),
  text_hash text not null check (text_hash ~ '^[0-9a-f]{64}$'),
  usable_for text not null check (usable_for in ('fact', 'plan', 'basis_only', 'document')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_writer_refs_input_ref_key_key unique (input_id, ref_key),
  constraint grant_writer_refs_kind_check1 check (split_part(ref_key, ':', 1) = kind),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, input_id) references public.grant_writer_inputs (workspace_id, id) on delete cascade
);
create index grant_writer_refs_client_workspace_idx on public.grant_writer_refs (client_id, workspace_id);
create index grant_writer_refs_workspace_input_idx on public.grant_writer_refs (workspace_id, input_id);

create trigger set_updated_at before update on public.grant_writer_inputs
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_writer_refs
  for each row execute function private.set_updated_at();

-- F4: test data only from the seed (the guard is Phase 2's, which names no table)
create trigger grant_writer_inputs_origin_guard before insert or update of data_origin on public.grant_writer_inputs
  for each row when (new.data_origin = 'fixture') execute function private.grant_opportunity_origin_guard();

alter table public.grant_writer_inputs enable row level security;
alter table public.grant_writer_refs enable row level security;
revoke all on public.grant_writer_inputs, public.grant_writer_refs from public, anon, authenticated, service_role;
grant select on public.grant_writer_inputs, public.grant_writer_refs to authenticated, service_role;
create policy grant_writer_inputs_select on public.grant_writer_inputs for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_writer_refs_select on public.grant_writer_refs for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy and no write grant: grant_writer_input_seed and (from Task 26) grant_writer_input_take write.

-- ---------------------------------------------------------------- the refs of an input

-- Every citable row of a stored input (p_packet: the whole WriterInputV1, as grant_writer_inputs.packet holds it), exactly as refsOf in
-- src/lib/grants/writer/contract/refs.ts lists them: the same walk order, keys, kinds, claim types, labels (300 characters), texts, hashes
-- and usable_for, and a key met again keeps its first ref. tests/integration/grants/writer-seed.test.ts proves the two equal on every
-- fixture. Walk: facts, findings, requirements, items, claims (in the brief's section order), awards, examples, guidance sections, the
-- sections only a citation names, documents. A ref's text is its parts one per line, nulls left out (refsOf's lines()).
create function private.grant_writer_refs_of(p_packet jsonb)
returns table (ref_key text, kind text, claim_type text, label text, text text, text_hash text, usable_for text)
language sql immutable set search_path = ''
as $$
  with p as (select p_packet -> 'packet' as j),
  -- every profile item, in refsOf's itemsOf order
  items as (
    select i.v, row_number() over (order by l.n, i.n) as n
    from p,
      lateral (values (1, p.j #> '{requirements,submission}'), (2, p.j #> '{requirements,instructions}'), (3, p.j #> '{requirements,budgetRules}'),
                      (4, case when p.j #> '{rubric,published}' = 'true'::jsonb then p.j #> '{rubric,criteria}' else jsonb_build_array(p.j #> '{rubric,note}') end),
                      (5, p.j #> '{funder,mission}'), (6, p.j #> '{funder,priorities}'), (7, p.j #> '{funder,purpose}'), (8, p.j #> '{funder,restrictions}'),
                      (9, p.j #> '{funder,reviewerGuidance}'), (10, p.j #> '{funder,outcomes}'), (11, p.j #> '{funder,analysis}'),
                      (12, p.j #> '{awards,patterns}')) l (n, list),
      lateral jsonb_array_elements(case when jsonb_typeof(l.list) = 'array' then l.list else '[]' end) with ordinality i (v, n)
  ),
  -- every brief claim with its section, in the brief's section order (BRIEF_SECTION_KEYS)
  claims as (
    select c.v, s.key as section, row_number() over (order by s.n, c.n) as n
    from p,
      unnest(array['eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses', 'missing_evidence', 'objectives',
                   'positioning', 'budget', 'risks', 'recommendation']) with ordinality s (key, n),
      lateral jsonb_array_elements(coalesce(p.j #> array['strategy', 'sections', s.key], '[]')) with ordinality c (v, n)
  ),
  -- the citations whose section may be met only here: the AI rule's, the rules', the items' and the claims'
  cites as (
    select t.c, row_number() over (order by t.g, t.n1, t.n2) as n
    from (select 1 as g, 0::bigint as n1, 0::bigint as n2, p.j #> '{aiUse,citation}' as c from p
          union all
          select 2, r.n, 0, r.v -> 'citation' from p, jsonb_array_elements(coalesce(p.j #> '{requirements,rules}', '[]')) with ordinality r (v, n)
          union all
          select 3, i.n, 0, i.v -> 'citation' from items i
          union all
          select 4, c.n, x.n, x.v from claims c, jsonb_array_elements(coalesce(c.v -> 'citations', '[]')) with ordinality x (v, n)) t
    where jsonb_typeof(t.c) = 'object'
  ),
  walk as (
    select 1 as g, f.n, 'fact' as kind, f.v ->> 'id' as id, f.v ->> 'claim_type' as claim_type, f.v ->> 'claim' as label,
           concat_ws(E'\n', f.v ->> 'claim', f.v ->> 'quote') as text, 'fact' as usable_for
    from p, jsonb_array_elements(coalesce(p.j #> '{client,facts}', '[]')) with ordinality f (v, n)
    union all
    select 2, f.n, 'finding', f.v ->> 'id', f.v ->> 'claim_type', f.v ->> 'text', f.v ->> 'text', 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{eligibility,findings}', '[]')) with ordinality f (v, n)
    union all
    select 3, r.n, 'requirement', r.v ->> 'id', r.v ->> 'claim_type', r.v ->> 'text', concat_ws(E'\n', r.v ->> 'text', r.v #>> '{citation,quote}'), 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{requirements,rules}', '[]')) with ordinality r (v, n)
    union all
    select 4, i.n, 'item', i.v ->> 'id', i.v ->> 'claim_type', i.v ->> 'text', concat_ws(E'\n', i.v ->> 'text', i.v #>> '{citation,quote}'),
           case when i.v ->> 'claim_type' = 'official_requirement' then 'fact' else 'basis_only' end
    from items i
    union all
    -- spec §8, ruling T2-d (refs.ts claimUse): patterns and gaps support nothing; an objectives claim supports a plan sentence; any other
    -- goes by its label
    select 5, c.n, 'claim', c.v ->> 'id', c.v ->> 'claim_type', c.v ->> 'text',
           (select string_agg(x.t, E'\n' order by x.o)
            from (select c.v ->> 'text' as t, 0::bigint as o
                  union all
                  select q.v ->> 'quote', q.n from jsonb_array_elements(coalesce(c.v -> 'citations', '[]')) with ordinality q (v, n)) x),
           case when c.v ->> 'claim_type' in ('historical_pattern', 'missing_evidence') then 'basis_only'
                when c.section = 'objectives' then 'plan'
                when c.v ->> 'claim_type' in ('verified_fact', 'official_requirement') then 'fact'
                else 'basis_only' end
    from claims c
    union all
    select 6, a.n, 'award', a.v ->> 'id', a.v ->> 'claim_type', coalesce(a.v ->> 'title', 'Award record'),
           concat_ws(E'\n', a.v ->> 'title', a.v ->> 'recipientName', a.v ->> 'amountObligatedCents', a.v ->> 'awardDate'), 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{awards,comparables}', '[]')) with ordinality a (v, n)
    union all
    -- examples are read for structure and wording, never cited (spec §10.5); a link_only one has no text (G5)
    select 7, e.n, 'section', e.v ->> 'sectionId', 'document',
           case when e.v ->> 'heading' is null then e.v ->> 'title' else (e.v ->> 'title') || ': ' || (e.v ->> 'heading') end,
           coalesce(e.v ->> 'text', ''), 'document'
    from p, jsonb_array_elements(coalesce(p.j #> '{guidance,examples}', '[]')) with ordinality e (v, n)
    union all
    select 8, s.n, 'section', s.v ->> 'id', 'official_requirement',
           case when s.v ->> 'heading' is null then s.v ->> 'title' else (s.v ->> 'title') || ': ' || (s.v ->> 'heading') end,
           concat_ws(E'\n', s.v ->> 'heading', s.v ->> 'text'), 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{guidance,sections}', '[]')) with ordinality s (v, n)
    union all
    select 9, c.n, 'section', c.c ->> 'sectionId', 'official_requirement', c.c ->> 'title', '', 'fact'
    from cites c
    union all
    -- DOC_KIND_LABELS of src/lib/grants/documents.ts
    select 10, d.n, 'document', d.v ->> 'id', 'document',
           concat_ws(', ', case d.v ->> 'kind' when 'business_plan' then 'Business plan' when 'financial_statement' then 'Financial statement'
                                               when 'project_budget' then 'Project budget' when 'registration' then 'Registration'
                                               when 'past_application' then 'Past application' when 'award_notice' then 'Award notice'
                                               when 'impact_report' then 'Impact report' when 'support_letter' then 'Support letter'
                                               when 'other' then 'Other' end,
                     d.v ->> 'docDate'),
           '', 'document'
    from (select x.v, row_number() over (order by x.l, x.n) as n
          from p, lateral (select 1 as l, y.v, y.n from jsonb_array_elements(coalesce(p.j #> '{client,documents}', '[]')) with ordinality y (v, n)
                           union all
                           select 2, y.v, y.n from jsonb_array_elements(coalesce(p.j #> '{client,ownPastApplications}', '[]')) with ordinality y (v, n)) x) d
  ),
  firsts as (
    select distinct on (w.kind, w.id) w.* from walk w order by w.kind, w.id, w.g, w.n
  )
  select f.kind || ':' || f.id, f.kind, f.claim_type, left(f.label, 300), f.text,
         encode(sha256(convert_to(normalize(f.text, NFC), 'UTF8')), 'hex'), f.usable_for
  from firsts f
  order by f.g, f.n
$$;
revoke execute on function private.grant_writer_refs_of(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the writers

-- Freezes one input for an application: refuses (22023) anything but an object with a packet, or one over 2,000,000 bytes as canonical
-- JSON (PACKET_MAX_BYTES); supersedes the current input; writes the new one and its refs; returns its id. P0002 for no such application.
-- The caller has checked who may write and which origin; the table's checks and guard check origin against data_origin (23514, GR008).
create function private.grant_writer_input_add(p_application_id bigint, p_input jsonb, p_taken_by uuid) returns bigint
language plpgsql set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_text text;
  v_old bigint;
  v_id bigint;
begin
  if jsonb_typeof(p_input) is distinct from 'object' or jsonb_typeof(p_input -> 'packet') is distinct from 'object' then
    raise exception 'The research input is a JSON object with a packet.' using errcode = '22023';
  end if;
  select a.* into v_app from public.grant_applications a where a.id = p_application_id for update;
  if not found then
    raise exception 'application not found' using errcode = 'P0002';
  end if;
  v_text := private.grant_json_canonical(p_input);
  if octet_length(v_text) > 2000000 then
    raise exception 'The research packet is over 2 MB.' using errcode = '22023';
  end if;

  update public.grant_writer_inputs i set superseded_at = now()
  where i.application_id = v_app.id and i.superseded_at is null
  returning i.id into v_old;
  insert into public.grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet,
                                          packet_hash, ai_scope, ai_rule, ai_rule_id, taken_by)
  values (v_app.client_id, v_app.workspace_id, v_app.id, p_input ->> 'contractVersion', p_input ->> 'origin', p_input ->> 'dataOrigin',
          p_input #> '{packet,versions}', p_input, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), p_input #>> '{packet,aiUse,scope}',
          p_input #>> '{packet,aiUse,rule}', (p_input #>> '{packet,aiUse,ruleId}')::bigint, p_taken_by)
  returning id into v_id;
  update public.grant_writer_inputs i set superseded_by = v_id where i.id = v_old;
  insert into public.grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select v_app.client_id, v_app.workspace_id, v_id, r.ref_key, r.kind, r.claim_type, r.label, left(r.text, 4000), r.text_hash, r.usable_for
  from private.grant_writer_refs_of(p_input) r;
  return v_id;
end;
$$;
revoke execute on function private.grant_writer_input_add(bigint, jsonb, uuid) from public, anon, authenticated, service_role;

-- The seed's writer (scripts/seed-grant-writer.ts, contract §9): freezes a fixture input for an application on a test grant and returns
-- its id. 22023 for an input that is not a fixture (origin and dataOrigin both "fixture"), or an application on a live grant (a fixture
-- never stands on one); GR008 without app.grants_seed = 'on'; as private.grant_writer_input_add otherwise.
create function public.grant_writer_input_seed(p_application_id bigint, p_input jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
begin
  if p_input ->> 'origin' is distinct from 'fixture' or p_input ->> 'dataOrigin' is distinct from 'fixture' then
    raise exception 'The seed writes fixture inputs only.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id
             where a.id = p_application_id and o.data_origin = 'live') then
    raise exception 'A fixture never stands on a live grant.' using errcode = '22023';
  end if;
  return private.grant_writer_input_add(p_application_id, p_input, null);
end;
$$;
revoke execute on function public.grant_writer_input_seed(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_writer_input_seed(bigint, jsonb) to service_role;

-- Takes Phase 3's research for an application (spec §5.1). Until the integration sync point (S3, Task 26 re-creates this function with
-- the checks of spec §5.1 and its audit row, grant_writing.input_take) it refuses every call with GR120 once the caller reaches the
-- application; 42501 for an application the caller does not reach (or none).
create function public.grant_writer_input_take(p_application_id bigint, p_input jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.grant_applications a
                 where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())) then
    raise exception 'application not found' using errcode = '42501';
  end if;
  raise exception 'Writing cannot start yet: the research handoff is not switched on in this build.' using errcode = 'GR120';
end;
$$;
revoke execute on function public.grant_writer_input_take(bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.grant_writer_input_take(bigint, jsonb) to authenticated;
