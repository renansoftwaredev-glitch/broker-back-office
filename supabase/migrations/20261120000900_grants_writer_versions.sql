-- Grant writer Phase 4 Task 9 (spec §5.2, §10.1 to §10.4; rulings T6-M9, T7-c): section versions, their cites, information requests and
-- staff saves.
--  * private.grant_writer_counts: a body's words and characters, the twin of counts (src/lib/grants/writer/draft/counts.ts).
--  * private.grant_writer_body_valid: the form of SectionBodySchema and the structural sentence rules of spec §10.3 (1, 2, 5, 6, 7), the
--    twin of checkDraft's (src/lib/grants/writer/draft/check.ts) for those rules. The tracing rules (3, 4) run in TypeScript only and come
--    in as flags. supabase/tests/grants_p4_versions.test.sql runs both twins on the shared case tables.
--  * grant_section_versions: every revision of a section, never changed or deleted by any role (a trigger refuses both, 42501); only the
--    removal of what holds it (the section, the workspace, the client) takes it, by its keys' cascade.
--  * grant_section_cites: one row per (version, sentence, source); a source is a ref of the version's own input (composite keys, 23503).
--    budget_line_id waits for the budget (Task 14 adds its key and lifts the null check).
--  * grant_writer_requests: missing information to ask the client for, opened by a gap sentence or by staff. Phase 4 sends nothing.
--  * Writers (members who reach the workspace, audited): grant_section_version_save (staff hand edits and reverts, while the application is
--    at drafting and its plan is confirmed), grant_writer_request_add, grant_writer_request_set. Staff text calls no AI gate.

-- ---------------------------------------------------------------- the counts and the sentence rules

-- A string's length as JavaScript counts it (UTF-16 code units): a character past U+FFFF counts twice. Zod's max() counts this way.
create function private.grant_utf16_length(p text) returns int
language sql immutable set search_path = ''
as $$
  select char_length(p) + (select count(*)::int from regexp_matches(p, '[\U00010000-\U0010FFFF]', 'g'))
$$;

-- Fix round 1: JavaScript's \p{N} (Unicode General_Category N, as the Node of this build has it) as code-point ranges for a bracket
-- expression, generated from Node; tests/unit/grants/writer/sql-twins.test.ts generates it again and compares.
create function private.grant_js_number() returns text
language sql immutable set search_path = ''
as $$
  select '\u0030-\u0039\u00B2-\u00B3\u00B9\u00BC-\u00BE\u0660-\u0669\u06F0-\u06F9\u07C0-\u07C9\u0966-\u096F\u09E6-\u09EF\u09F4-\u09F9\u0A66-\u0A6F\u0AE6-\u0AEF\u0B66-\u0B6F\u0B72-\u0B77\u0BE6-\u0BF2\u0C66-\u0C6F\u0C78-\u0C7E\u0CE6-\u0CEF\u0D58-\u0D5E\u0D66-\u0D78\u0DE6-\u0DEF\u0E50-\u0E59\u0ED0-\u0ED9\u0F20-\u0F33\u1040-\u1049\u1090-\u1099\u1369-\u137C\u16EE-\u16F0\u17E0-\u17E9\u17F0-\u17F9\u1810-\u1819\u1946-\u194F\u19D0-\u19DA\u1A80-\u1A89\u1A90-\u1A99\u1B50-\u1B59\u1BB0-\u1BB9\u1C40-\u1C49\u1C50-\u1C59\u2070\u2074-\u2079\u2080-\u2089\u2150-\u2182\u2185-\u2189\u2460-\u249B\u24EA-\u24FF\u2776-\u2793\u2CFD\u3007\u3021-\u3029\u3038-\u303A\u3192-\u3195\u3220-\u3229\u3248-\u324F\u3251-\u325F\u3280-\u3289\u32B1-\u32BF\uA620-\uA629\uA6E6-\uA6EF\uA830-\uA835\uA8D0-\uA8D9\uA900-\uA909\uA9D0-\uA9D9\uA9F0-\uA9F9\uAA50-\uAA59\uABF0-\uABF9\uFF10-\uFF19\U00010107-\U00010133\U00010140-\U00010178\U0001018A-\U0001018B\U000102E1-\U000102FB\U00010320-\U00010323\U00010341\U0001034A\U000103D1-\U000103D5\U000104A0-\U000104A9\U00010858-\U0001085F\U00010879-\U0001087F\U000108A7-\U000108AF\U000108FB-\U000108FF\U00010916-\U0001091B\U000109BC-\U000109BD\U000109C0-\U000109CF\U000109D2-\U000109FF\U00010A40-\U00010A48\U00010A7D-\U00010A7E\U00010A9D-\U00010A9F\U00010AEB-\U00010AEF\U00010B58-\U00010B5F\U00010B78-\U00010B7F\U00010BA9-\U00010BAF\U00010CFA-\U00010CFF\U00010D30-\U00010D39\U00010D40-\U00010D49\U00010E60-\U00010E7E\U00010F1D-\U00010F26\U00010F51-\U00010F54\U00010FC5-\U00010FCB\U00011052-\U0001106F\U000110F0-\U000110F9\U00011136-\U0001113F\U000111D0-\U000111D9\U000111E1-\U000111F4\U000112F0-\U000112F9\U00011450-\U00011459\U000114D0-\U000114D9\U00011650-\U00011659\U000116C0-\U000116C9\U000116D0-\U000116E3\U00011730-\U0001173B\U000118E0-\U000118F2\U00011950-\U00011959\U00011BF0-\U00011BF9\U00011C50-\U00011C6C\U00011D50-\U00011D59\U00011DA0-\U00011DA9\U00011DE0-\U00011DE9\U00011F50-\U00011F59\U00011FC0-\U00011FD4\U00012400-\U0001246E\U00016130-\U00016139\U00016A60-\U00016A69\U00016AC0-\U00016AC9\U00016B50-\U00016B59\U00016B5B-\U00016B61\U00016D70-\U00016D79\U00016E80-\U00016E96\U00016FF4-\U00016FF6\U0001CCF0-\U0001CCF9\U0001D2C0-\U0001D2D3\U0001D2E0-\U0001D2F3\U0001D360-\U0001D378\U0001D7CE-\U0001D7FF\U0001E140-\U0001E149\U0001E2F0-\U0001E2F9\U0001E4F0-\U0001E4F9\U0001E5F1-\U0001E5FA\U0001E8C7-\U0001E8CF\U0001E950-\U0001E959\U0001EC71-\U0001ECAB\U0001ECAD-\U0001ECAF\U0001ECB1-\U0001ECB4\U0001ED01-\U0001ED2D\U0001ED2F-\U0001ED3D\U0001F100-\U0001F10C\U0001FBF0-\U0001FBF9'::text
$$;

-- A body's counts, as counts (src/lib/grants/writer/draft/counts.ts): the text is a paragraph's sentences joined by one space,
-- paragraphs by one newline; a word is a run of letters or numbers, numbers joined by a point or comma staying one word; characters are
-- code points. \p{N} is private.grant_js_number, written out (fix round 1), so numbers never follow the database's locale provider;
-- \p{L} is [[:alpha:]], which is \p{L} under ICU (this stack). shortcut: on a libc database [[:alpha:]] may also take some marks; generate
-- \p{L} as grant_js_number is generated if such a database ever runs the writer.
create function private.grant_writer_counts(p_body jsonb) returns table (words int, characters int)
language sql immutable set search_path = ''
as $$
  with t as (
    select coalesce(string_agg(coalesce((select string_agg(x.v ->> 'text', ' ' order by x.n)
                                         from jsonb_array_elements(p.v -> 'sentences') with ordinality x (v, n)), ''), E'\n' order by p.n), '') as text
    from jsonb_array_elements(case when jsonb_typeof(p_body -> 'paragraphs') = 'array' then p_body -> 'paragraphs' else '[]' end) with ordinality p (v, n)
  )
  select (select count(*)::int
          from regexp_matches(t.text, '[[:alpha:]' || private.grant_js_number() || ']+(?:[.,][' || private.grant_js_number() || ']+)*', 'g')),
         char_length(t.text)
  from t
$$;

-- The fact keys (FACT_CATALOGUE, the grant_facts field_key check) and the document kinds of the upload list (GRANT_DOC_KINDS) a gap may
-- name. The versions test compares both with those checks.
create function private.grant_writer_fact_keys() returns text[]
language sql immutable set search_path = ''
as $$
  select array['legal_name', 'entity_type', 'state', 'city', 'service_area', 'naics', 'founded_on', 'website', 'activities', 'annual_revenue',
               'average_annual_receipts', 'employees', 'has_affiliates', 'affiliate_employees', 'affiliate_receipts', 'budget_capacity', 'matching_funds',
               'financial_history', 'existing_funding', 'desired_amount', 'intended_use', 'project_summary', 'project_start', 'project_end',
               'expected_outcomes', 'beneficiaries', 'impact', 'registrations', 'certifications', 'size_standard', 'past_grants', 'staff_experience',
               'prior_outcomes', 'resources']
$$;
create function private.grant_writer_doc_kinds() returns text[]
language sql immutable set search_path = ''
as $$
  select array['business_plan', 'financial_statement', 'project_budget', 'registration', 'past_application', 'award_notice', 'impact_report',
               'support_letter', 'other']
$$;

-- Whether a need is one need of a known kind, as gapOk (src/lib/grants/writer/plan/notes.ts): exactly one of factKey (a fact key), docKind
-- (a document kind) or other (words that are not blank, at most 500 characters, with no promise or odds word and no ID number).
create function private.grant_writer_gap_ok(p_gap jsonb) returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v text;
begin
  if jsonb_typeof(p_gap) is distinct from 'object' then
    return false;
  end if;
  if (select count(*) from jsonb_object_keys(p_gap)) <> 1 then
    return false;
  end if;
  if p_gap ? 'factKey' then
    return jsonb_typeof(p_gap -> 'factKey') = 'string' and p_gap ->> 'factKey' = any (private.grant_writer_fact_keys());
  end if;
  if p_gap ? 'docKind' then
    return jsonb_typeof(p_gap -> 'docKind') = 'string' and p_gap ->> 'docKind' = any (private.grant_writer_doc_kinds());
  end if;
  if not (p_gap ? 'other') or jsonb_typeof(p_gap -> 'other') <> 'string' then
    return false;
  end if;
  v := p_gap ->> 'other';
  return regexp_replace(v, '[' || private.grant_js_space() || ']', '', 'g') <> '' and private.grant_utf16_length(v) <= 500 and private.grant_writer_banned(v) is null
    and private.sensitive_kind(v) is null and v !~ '(?<![A-Za-z0-9_])[0-9]{2}[- ][0-9]{7}(?![A-Za-z0-9_])';
end;
$$;

-- The quote limit of a ref key in a stored input (spec §10.3 rule 6, P3 §7.2): for a knowledge section, 0 when it is link_only (never
-- quoted), else its maxQuoteWords (null: no limit); null for any other key. An example's sectionId is met first, as in the refs' walk.
-- quoteLimitsOf (src/lib/grants/writer/contract/refs.ts) is the TypeScript twin.
create function private.grant_writer_quote_limit(p_packet jsonb, p_ref_key text) returns int
language sql immutable set search_path = ''
as $$
  select case when x.v ->> 'licenceStatus' = 'link_only' then 0 else (x.v ->> 'maxQuoteWords')::int end
  from (select e.v, 1 as g, e.n from jsonb_array_elements(case when jsonb_typeof(p_packet #> '{packet,guidance,examples}') = 'array'
                                                              then p_packet #> '{packet,guidance,examples}' else '[]' end) with ordinality e (v, n)
        where 'section:' || (e.v ->> 'sectionId') = p_ref_key
        union all
        select s.v, 2, s.n from jsonb_array_elements(case when jsonb_typeof(p_packet #> '{packet,guidance,sections}') = 'array'
                                                          then p_packet #> '{packet,guidance,sections}' else '[]' end) with ordinality s (v, n)
        where 'section:' || (s.v ->> 'id') = p_ref_key) x
  where p_ref_key like 'section:%'
  order by x.g, x.n
  limit 1
$$;

-- Whether p_body has SectionBodySchema's form (src/lib/grants/writer/draft/body.ts): {paragraphs} of at most 200, each {sentences} of 1 to
-- 100, at most 1,000 sentences in all with distinct ids; a sentence has exactly id (a whole number of at least 1), text (not blank, at most
-- 1,200 characters as JavaScript counts them), kind, cites (at most 30 distinct ref keys or budget:<id>) and, optionally, gap.
create function private.grant_writer_body_form_ok(p_body jsonb) returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v_p jsonb;
  v_s jsonb;
  v_n int := 0;
  v_id numeric;
begin
  -- each check only on a value the check before it proved has that shape
  if jsonb_typeof(p_body) is distinct from 'object' then
    return false;
  end if;
  if array(select k from jsonb_object_keys(p_body) k) <> array['paragraphs'] or jsonb_typeof(p_body -> 'paragraphs') <> 'array' then
    return false;
  end if;
  if jsonb_array_length(p_body -> 'paragraphs') > 200 then
    return false;
  end if;
  for v_p in select e from jsonb_array_elements(p_body -> 'paragraphs') e loop
    if jsonb_typeof(v_p) <> 'object' then
      return false;
    end if;
    if array(select k from jsonb_object_keys(v_p) k) <> array['sentences'] or jsonb_typeof(v_p -> 'sentences') <> 'array' then
      return false;
    end if;
    if jsonb_array_length(v_p -> 'sentences') not between 1 and 100 then
      return false;
    end if;
    for v_s in select e from jsonb_array_elements(v_p -> 'sentences') e loop
      v_n := v_n + 1;
      if jsonb_typeof(v_s) <> 'object' then
        return false;
      end if;
      if not (v_s ?& array['id', 'text', 'kind', 'cites'])
         or exists (select 1 from jsonb_object_keys(v_s) k where k not in ('id', 'text', 'kind', 'cites', 'gap'))
         or jsonb_typeof(v_s -> 'id') <> 'number' or jsonb_typeof(v_s -> 'text') <> 'string' or jsonb_typeof(v_s -> 'kind') <> 'string'
         or jsonb_typeof(v_s -> 'cites') <> 'array' then
        return false;
      end if;
      v_id := (v_s ->> 'id')::numeric;
      if v_id < 1 or v_id > 9007199254740991 or v_id <> trunc(v_id)
         or private.grant_utf16_length(v_s ->> 'text') > 1200 or regexp_replace(v_s ->> 'text', '[' || private.grant_js_space() || ']', '', 'g') = ''
         or v_s ->> 'kind' not in ('fact', 'plan', 'framing', 'gap')
         or jsonb_array_length(v_s -> 'cites') > 30
         or exists (select 1 from jsonb_array_elements(v_s -> 'cites') c where jsonb_typeof(c) <> 'string' or c #>> '{}' !~ '^[a-z]+:-?[0-9]{1,19}$')
         or (select count(distinct c) <> count(*) from jsonb_array_elements(v_s -> 'cites') c) then
        return false;
      end if;
      if v_s ? 'gap' then
        if jsonb_typeof(v_s -> 'gap') <> 'object' then
          return false;
        end if;
        if exists (select 1 from jsonb_object_keys(v_s -> 'gap') k where k not in ('factKey', 'docKind', 'other')) then
          return false;
        end if;
        if v_s -> 'gap' ? 'factKey' and (jsonb_typeof(v_s #> '{gap,factKey}') <> 'string' or v_s #>> '{gap,factKey}' !~ '^[a-z_]{1,100}$')
           or v_s -> 'gap' ? 'docKind' and (jsonb_typeof(v_s #> '{gap,docKind}') <> 'string' or v_s #>> '{gap,docKind}' !~ '^[a-z_]{1,100}$')
           or v_s -> 'gap' ? 'other' and (jsonb_typeof(v_s #> '{gap,other}') <> 'string'
                                          or private.grant_utf16_length(v_s #>> '{gap,other}') not between 1 and 500) then
          return false;
        end if;
      end if;
    end loop;
  end loop;
  return v_n <= 1000
    and (select count(distinct x) = count(*) from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*].id') x);
end;
$$;

-- The structural flags of a body against an input (spec §10.3 rules 1, 2, 5, 6 and 7), as checkDraft gives them in staff mode: one flag
-- per rule a sentence fails, sentences in order and rules in checkDraft's order, with its words. 22023 for a body not in SectionBodySchema's
-- form. shortcut: p_proposal_id names the proposal whose budget lines a sentence may cite; there is no budget until Task 14, so a budget
-- cite is unknown here and backs no fact sentence. Task 14 re-creates this with its lines.
create function private.grant_writer_body_valid(p_body jsonb, p_input_id bigint, p_proposal_id bigint) returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  v_packet jsonb := (select i.packet from public.grant_writer_inputs i where i.id = p_input_id);
begin
  if not private.grant_writer_body_form_ok(p_body) then
    raise exception 'This text is not in the expected form.' using errcode = '22023';
  end if;
  return (
    with s as (
      select x.v -> 'id' as id, x.v ->> 'text' as text, x.v ->> 'kind' as kind, x.v -> 'gap' as gap, x.v -> 'cites' as cites, x.n as pos
      from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') with ordinality x (v, n)
    ),
    c as (
      select s.pos, k.n, k.key, r.usable_for, r.ref_key is not null as known, private.grant_writer_quote_limit(v_packet, k.key) as max_words
      from s cross join lateral jsonb_array_elements_text(s.cites) with ordinality k (key, n)
      left join public.grant_writer_refs r on r.input_id = p_input_id and r.ref_key = k.key
    ),
    q as (
      select s.pos, coalesce(m[1], m[2]) as quote from s cross join lateral regexp_matches(s.text, '"([^"]+)"|“([^”]+)”', 'g') m
    ),
    f as (
      -- 1
      select c.pos, 1 as r, 'cite_unknown' as rule,
             'Not a source of this research or a line of the budget: ' || string_agg(c.key, ', ' order by c.n) || '.' as detail
      from c where not c.known group by c.pos
      union all
      -- 2
      select c.pos, 2, 'basis_only_cited',
             'A pattern, an analysis, missing evidence or a customer document cannot back a sentence: ' || string_agg(c.key, ', ' order by c.n) || '.'
      from c where c.usable_for in ('basis_only', 'document') group by c.pos
      union all
      select s.pos, 3, 'cite_missing', 'A fact sentence needs a verified source or a budget line.'
      from s where s.kind = 'fact' and not exists (select 1 from c where c.pos = s.pos and c.usable_for = 'fact')
      union all
      -- 5
      select s.pos, 6, 'banned_word', 'No promise, odds, award called an application, or AI tool: ' || private.grant_writer_banned(s.text) || '.'
      from s where private.grant_writer_banned(s.text) is not null
      union all
      -- 6: a quote in a sentence citing a knowledge section stays within its limit; a link_only one is never quoted
      select c.pos, 7, 'quote_too_long',
             'The quote is longer than its source allows: ' || string_agg(c.key || ' (at most ' || c.max_words || ' words)', ', ' order by c.n) || '.'
      from c where c.max_words > 0
        and exists (select 1 from q where q.pos = c.pos
                    and cardinality(array_remove(regexp_split_to_array(q.quote, '[' || private.grant_js_space() || ']+'), '')) > c.max_words)
      group by c.pos
      union all
      select c.pos, 8, 'link_only_quoted', 'This source may be linked but never quoted: ' || string_agg(c.key, ', ' order by c.n) || '.'
      from c where c.max_words = 0 and exists (select 1 from q where q.pos = c.pos) group by c.pos
      union all
      -- 7
      select s.pos, 9, 'gap_shape', 'Only a gap sentence names a need, and it names exactly one: a fact, a document kind or other words.'
      from s where case when s.kind = 'gap' then s.gap is null or not private.grant_writer_gap_ok(s.gap) else s.gap is not null end
    )
    select coalesce(jsonb_agg(jsonb_build_object('sentenceId', s.id, 'rule', f.rule, 'detail', f.detail) order by f.pos, f.r), '[]')
    from f join s on s.pos = f.pos);
end;
$$;

-- ---------------------------------------------------------------- the tables

-- the key a version's run takes (the model writer, Task 10)
alter table public.grant_writing_runs add constraint grant_writing_runs_workspace_id_id_key unique (workspace_id, id);

create table public.grant_section_versions (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  section_id bigint not null,
  version_no int not null check (version_no >= 1), -- per section
  parent_version_id bigint,
  input_id bigint not null, -- the research it was written against
  action text not null check (action in ('draft', 'regenerate', 'improve_clarity', 'strengthen_evidence', 'align_criteria', 'manual_edit', 'revert', 'rebase')),
  author_kind text not null check (author_kind in ('model', 'staff')),
  run_id bigint, -- the model run that wrote it
  created_by uuid, -- no foreign key: the record outlives the account
  body jsonb not null check (jsonb_typeof(body) = 'object'), -- SectionBody (src/lib/grants/writer/draft/body.ts)
  body_hash text not null check (body_hash ~ '^[0-9a-f]{64}$'), -- sha-256 of the body's canonical JSON
  word_count int not null check (word_count >= 0),
  char_count int not null check (char_count >= 0),
  dropped int not null default 0 check (dropped >= 0), -- model sentences removed by the check
  flags jsonb not null default '[]' check (jsonb_typeof(flags) = 'array'), -- [{sentenceId, rule, detail}]: open problems (spec §10.4)
  over_limit boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_section_versions_section_id_version_no_key unique (section_id, version_no),
  constraint grant_section_versions_workspace_id_id_key unique (workspace_id, id),
  constraint grant_section_versions_section_id_id_key unique (section_id, id), -- a section's current version is one of its own
  constraint grant_section_versions_workspace_id_id_input_id_key unique (workspace_id, id, input_id), -- a cite's ref is of its version's input
  constraint grant_section_versions_author_check check ((author_kind = 'model') = (action in ('draft', 'regenerate', 'improve_clarity', 'strengthen_evidence', 'align_criteria'))
                                                        and (author_kind = 'model') = (run_id is not null) and (author_kind = 'model' or dropped = 0)),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, section_id) references public.grant_proposal_sections (workspace_id, id) on delete cascade,
  foreign key (section_id, parent_version_id) references public.grant_section_versions (section_id, id),
  foreign key (workspace_id, input_id) references public.grant_writer_inputs (workspace_id, id),
  foreign key (workspace_id, run_id) references public.grant_writing_runs (workspace_id, id)
);
create index grant_section_versions_client_workspace_idx on public.grant_section_versions (client_id, workspace_id);
create index grant_section_versions_workspace_section_idx on public.grant_section_versions (workspace_id, section_id);
create index grant_section_versions_section_parent_idx on public.grant_section_versions (section_id, parent_version_id);
create index grant_section_versions_workspace_input_idx on public.grant_section_versions (workspace_id, input_id);
create index grant_section_versions_workspace_run_idx on public.grant_section_versions (workspace_id, run_id);

-- Never changed or deleted, by any role (the writers' owner included). A delete that the removal of a section, workspace or client cascades
-- into runs under that key's own trigger (depth 2 or more) and goes through, so removing a client's data still works.
create function private.grant_section_versions_kept() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  raise exception 'Section versions are never changed or deleted.' using errcode = '42501';
end;
$$;
create trigger grant_section_versions_kept before update or delete on public.grant_section_versions
  for each row execute function private.grant_section_versions_kept();
-- staff write the text, and trace flags quote it
create trigger reject_sensitive_body before insert on public.grant_section_versions
  for each row execute function private.grant_reject_sensitive('body');
create trigger reject_sensitive_flags before insert on public.grant_section_versions
  for each row execute function private.grant_reject_sensitive('flags');

alter table public.grant_proposal_sections
  add constraint grant_proposal_sections_current_version_fkey foreign key (id, current_version_id)
    references public.grant_section_versions (section_id, id);
create index grant_proposal_sections_current_version_idx on public.grant_proposal_sections (id, current_version_id);

create table public.grant_section_cites (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  version_id bigint not null,
  input_id bigint not null, -- the version's input
  sentence_id bigint not null check (sentence_id >= 1),
  ref_key text,
  budget_line_id bigint check (budget_line_id is null), -- Task 14 adds the key to grant_budget_lines and lifts this check
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_section_cites_one_source_check check (num_nonnulls(ref_key, budget_line_id) = 1),
  constraint grant_section_cites_version_id_sentence_id_ref_key_key unique (version_id, sentence_id, ref_key),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, version_id, input_id) references public.grant_section_versions (workspace_id, id, input_id) on delete cascade,
  foreign key (workspace_id, input_id) references public.grant_writer_inputs (workspace_id, id),
  foreign key (input_id, ref_key) references public.grant_writer_refs (input_id, ref_key) -- GR117's rule as a key: a ref of this input only
);
create index grant_section_cites_client_workspace_idx on public.grant_section_cites (client_id, workspace_id);
create index grant_section_cites_workspace_version_idx on public.grant_section_cites (workspace_id, version_id, input_id);
create index grant_section_cites_workspace_input_idx on public.grant_section_cites (workspace_id, input_id);
create index grant_section_cites_input_ref_idx on public.grant_section_cites (input_id, ref_key);

create table public.grant_writer_requests (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  proposal_id bigint not null,
  section_id bigint, -- null once the section is gone (a rebuilt plan); the question stays the proposal's
  needed_fact_key text check (needed_fact_key ~ '^[a-z_]{1,100}$'),
  needed_doc_kind text check (needed_doc_kind ~ '^[a-z_]{1,100}$'),
  needed_other text check (char_length(btrim(needed_other)) between 1 and 500),
  question text not null check (char_length(btrim(question)) between 1 and 500), -- plain words, for the copyable list (P3 §13.2)
  status text not null default 'open' check (status in ('open', 'answered', 'withdrawn')),
  answered_note text check (char_length(btrim(answered_note)) between 1 and 1000),
  created_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_writer_requests_one_need_check check (num_nonnulls(needed_fact_key, needed_doc_kind, needed_other) = 1),
  constraint grant_writer_requests_note_check check (answered_note is null or status = 'answered'),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, proposal_id) references public.grant_proposals (workspace_id, id) on delete cascade,
  foreign key (workspace_id, section_id) references public.grant_proposal_sections (workspace_id, id) on delete set null (section_id)
);
create index grant_writer_requests_client_workspace_idx on public.grant_writer_requests (client_id, workspace_id);
create index grant_writer_requests_workspace_proposal_idx on public.grant_writer_requests (workspace_id, proposal_id);
create index grant_writer_requests_workspace_section_idx on public.grant_writer_requests (workspace_id, section_id);

create trigger set_updated_at before update on public.grant_section_versions -- the house convention; grant_section_versions_kept refuses first
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_section_cites
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_writer_requests
  for each row execute function private.set_updated_at();
create trigger reject_sensitive_question before insert or update of question on public.grant_writer_requests
  for each row execute function private.grant_reject_sensitive('question');
create trigger reject_sensitive_needed_other before insert or update of needed_other on public.grant_writer_requests
  for each row execute function private.grant_reject_sensitive('needed_other');
create trigger reject_sensitive_answered_note before insert or update of answered_note on public.grant_writer_requests
  for each row execute function private.grant_reject_sensitive('answered_note');

alter table public.grant_section_versions enable row level security;
alter table public.grant_section_cites enable row level security;
alter table public.grant_writer_requests enable row level security;
revoke all on public.grant_section_versions, public.grant_section_cites, public.grant_writer_requests from public, anon, authenticated, service_role;
grant select on public.grant_section_versions, public.grant_section_cites, public.grant_writer_requests to authenticated, service_role;
create policy grant_section_versions_select on public.grant_section_versions for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_section_cites_select on public.grant_section_cites for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_writer_requests_select on public.grant_writer_requests for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy and no write grant: the writers below (security definer) write.

-- ---------------------------------------------------------------- staff saves

-- A staff version of a section (spec §5.2, §10.3, §10.4): p_action manual_edit saves p_body on top of p_parent_version_id, which must be
-- the section's current version (null for its first); revert copies the body of p_parent_version_id, a version of this section, as a new
-- number (p_body null). The body is checked in SQL (private.grant_writer_body_valid): the flags stored are its structural flags plus
-- p_trace_flags, the number_untraced and name_untraced flags the server action's checkDraft found. Counts and over_limit come from SQL and
-- the section's stored limit (a page limit is measured at export, so it never sets over_limit here). Each cite of a ref of the proposal's
-- input gets a row; each gap sentence opens a request for its need unless one is open for it on this section. The section's
-- current_version_id moves to the new version. Returns its id. 42501 for a section the caller does not reach; 22023 off drafting or outside
-- the platform, for another action, a body or trace flags in another form, a revert with a body or to another section's version; GR103
-- before the plan is confirmed; GR044 for a sentence or need with a promise, odds or AI-tool word; 40001 when the section changed since
-- the page read it. Audited.
create function public.grant_section_version_save(p_section_id bigint, p_body jsonb, p_action text, p_parent_version_id bigint,
                                                  p_trace_flags jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
  v_body jsonb := p_body;
  v_trace jsonb := coalesce(p_trace_flags, '[]');
  v_flags jsonb;
  v_words int;
  v_chars int;
  v_over boolean;
  v_no int;
  v_id bigint;
  v_asked int;
  v_me uuid := (select auth.uid());
begin
  select s.* into v_s from public.grant_proposal_sections s
  where s.id = p_section_id and s.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'section not found' using errcode = '42501';
  end if;
  v_p := private.grant_plan_proposal(v_s.proposal_id); -- reach, drafting and the platform's track; the proposal locked first, as the plan writers
  select s.* into v_s from public.grant_proposal_sections s where s.id = p_section_id for update;
  if v_p.plan_confirmed_at is null then
    raise exception 'Confirm the application plan before writing sections.' using errcode = 'GR103';
  end if;

  if p_action = 'manual_edit' then
    if v_s.current_version_id is distinct from p_parent_version_id then
      raise exception 'This section changed while you were editing. Open it again.' using errcode = '40001';
    end if;
  elsif p_action = 'revert' then
    if p_body is not null then
      raise exception 'A revert copies the version it names.' using errcode = '22023';
    end if;
    select v.body into v_body from public.grant_section_versions v where v.id = p_parent_version_id and v.section_id = v_s.id;
    if not found then
      raise exception 'Choose a version of this section.' using errcode = '22023';
    end if;
  else
    raise exception 'Staff save a hand edit or go back to an earlier version.' using errcode = '22023';
  end if;

  v_flags := private.grant_writer_body_valid(v_body, v_p.input_id, v_p.id);
  perform private.grant_writer_banned_refuse(array(select x ->> 'text' from jsonb_path_query(v_body, '$.paragraphs[*].sentences[*]') x)
                                             || array(select x #>> '{gap,other}' from jsonb_path_query(v_body, '$.paragraphs[*].sentences[*]') x));
  if jsonb_typeof(v_trace) <> 'array' then
    raise exception 'These flags are not in the expected form.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_trace) > 2000
     or exists (select 1 from jsonb_array_elements(v_trace) f
                where case when jsonb_typeof(f) <> 'object' then true
                           else array(select k from jsonb_object_keys(f) k order by k collate "C") <> array['detail', 'rule', 'sentenceId']
                                or f ->> 'rule' not in ('number_untraced', 'name_untraced')
                                or jsonb_typeof(f -> 'detail') <> 'string' or char_length(f ->> 'detail') not between 1 and 2000
                                or not exists (select 1 from jsonb_path_query(v_body, '$.paragraphs[*].sentences[*].id') i where i = f -> 'sentenceId') end)
     or (select count(*) <> count(distinct (f -> 'sentenceId', f ->> 'rule')) from jsonb_array_elements(v_trace) f) then
    raise exception 'These flags are not in the expected form.' using errcode = '22023';
  end if;

  -- the flags of both halves, sentences in order and rules in checkDraft's order
  select coalesce(jsonb_agg(f.v order by o.n, array_position(array['cite_unknown', 'basis_only_cited', 'cite_missing', 'number_untraced', 'name_untraced',
                                                                    'banned_word', 'quote_too_long', 'link_only_quoted', 'gap_shape'], f.v ->> 'rule')), '[]')
  into v_flags
  from (select e as v from jsonb_array_elements(v_flags) e union all select e from jsonb_array_elements(v_trace) e) f
  join jsonb_path_query(v_body, '$.paragraphs[*].sentences[*].id') with ordinality o (id, n) on o.id = f.v -> 'sentenceId';

  select c.words, c.characters into v_words, v_chars from private.grant_writer_counts(v_body) c;
  v_over := case v_s.limit_kind when 'words' then v_words > v_s.limit_value when 'characters' then v_chars > v_s.limit_value else false end;
  select coalesce(max(v.version_no), 0) + 1 into v_no from public.grant_section_versions v where v.section_id = v_s.id;
  insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, parent_version_id, input_id, action, author_kind,
                                             created_by, body, body_hash, word_count, char_count, flags, over_limit)
  values (v_s.client_id, v_s.workspace_id, v_s.id, v_no, p_parent_version_id, v_p.input_id, p_action, 'staff', v_me, v_body,
          encode(sha256(convert_to(private.grant_json_canonical(v_body), 'UTF8')), 'hex'), v_words, v_chars, v_flags, v_over)
  returning id into v_id;

  insert into public.grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, ref_key)
  select v_s.client_id, v_s.workspace_id, v_id, v_p.input_id, (x ->> 'id')::bigint, c.key
  from jsonb_path_query(v_body, '$.paragraphs[*].sentences[*]') x, jsonb_array_elements_text(x -> 'cites') c (key)
  where exists (select 1 from public.grant_writer_refs r where r.input_id = v_p.input_id and r.ref_key = c.key);
  update public.grant_proposal_sections s set current_version_id = v_id where s.id = v_s.id;

  -- spec §10.2: a gap sentence opens a request for its need, once while one is open
  insert into public.grant_writer_requests (client_id, workspace_id, proposal_id, section_id, needed_fact_key, needed_doc_kind, needed_other, question,
                                            created_by)
  select distinct on (g.fact_key, g.doc_kind, g.other) v_s.client_id, v_s.workspace_id, v_p.id, v_s.id, g.fact_key, g.doc_kind, g.other, g.question, v_me
  from (select x.v #>> '{gap,factKey}' as fact_key, x.v #>> '{gap,docKind}' as doc_kind, btrim(x.v #>> '{gap,other}') as other,
               left(btrim(x.v ->> 'text'), 500) as question, x.n
        from jsonb_path_query(v_body, '$.paragraphs[*].sentences[*]') with ordinality x (v, n)
        where x.v ->> 'kind' = 'gap' and private.grant_writer_gap_ok(x.v -> 'gap')) g
  where not exists (select 1 from public.grant_writer_requests r
                    where r.section_id = v_s.id and r.status = 'open' and r.needed_fact_key is not distinct from g.fact_key
                      and r.needed_doc_kind is not distinct from g.doc_kind and r.needed_other is not distinct from g.other)
  order by g.fact_key, g.doc_kind, g.other, g.n;
  get diagnostics v_asked = row_count;

  perform private.audit((select c.agency_id from public.clients c where c.id = v_s.client_id), v_s.client_id,
    case p_action when 'revert' then 'grant_section.revert' else 'grant_section.save' end, 'grant_section', v_s.id::text,
    jsonb_build_object('version_id', v_s.current_version_id),
    jsonb_build_object('version_id', v_id, 'version_no', v_no, 'flags', jsonb_array_length(v_flags), 'over_limit', v_over, 'requests', v_asked), v_me);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- information requests

-- The request writers' reach: 42501 for a proposal the caller does not reach, 22023 for an application prepared outside the platform.
create function private.grant_writer_request_reach(p_proposal_id bigint) returns public.grant_proposals
language plpgsql security definer set search_path = ''
as $$
declare
  v public.grant_proposals;
begin
  select p.* into v from public.grant_proposals p where p.id = p_proposal_id and p.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'proposal not found' using errcode = '42501';
  end if;
  if (select to_jsonb(a) ->> 'prep_track' from public.grant_applications a where a.id = v.application_id) = 'outside' then
    raise exception 'This application is prepared outside the platform.' using errcode = '22023';
  end if;
  return v;
end;
$$;

-- Staff ask for missing information on a section ("Request missing information"): p_need names one need as a gap does ({factKey},
-- {docKind} or {other}), p_question says it in plain words (1 to 500 characters). Returns the request's id. 42501 for a section the caller
-- does not reach; 22023 for another form or an application prepared outside the platform; GR044 for a promise, odds or AI-tool word. Audited.
create function public.grant_writer_request_add(p_section_id bigint, p_need jsonb, p_question text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  select s.* into v_s from public.grant_proposal_sections s
  where s.id = p_section_id and s.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'section not found' using errcode = '42501';
  end if;
  v_p := private.grant_writer_request_reach(v_s.proposal_id);
  if not private.grant_writer_gap_ok(p_need) or coalesce(char_length(btrim(p_question)), 0) not between 1 and 500 then
    raise exception 'Name one thing that is needed, and ask for it in 1 to 500 characters.' using errcode = '22023';
  end if;
  perform private.grant_writer_banned_refuse(array[p_question]);
  insert into public.grant_writer_requests (client_id, workspace_id, proposal_id, section_id, needed_fact_key, needed_doc_kind, needed_other, question,
                                            created_by)
  values (v_s.client_id, v_s.workspace_id, v_p.id, v_s.id, p_need ->> 'factKey', p_need ->> 'docKind', btrim(p_need ->> 'other'), btrim(p_question), v_me)
  returning id into v_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_s.client_id), v_s.client_id, 'grant_writer_request.add',
    'grant_writer_request', v_id::text, null, jsonb_build_object('section_id', v_s.id, 'need', p_need - 'other'), v_me);
  return v_id;
end;
$$;

-- Staff mark a request answered (with a note of 1 to 1,000 characters saying what came in), withdrawn or open again (no note). 42501 for a
-- request the caller does not reach; 22023 for another status, a missing or extra note, or an application prepared outside the platform;
-- GR044 for a promise, odds or AI-tool word. Audited.
create function public.grant_writer_request_set(p_request_id bigint, p_status text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_r public.grant_writer_requests;
  v_me uuid := (select auth.uid());
begin
  select r.* into v_r from public.grant_writer_requests r
  where r.id = p_request_id and r.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'request not found' using errcode = '42501';
  end if;
  perform private.grant_writer_request_reach(v_r.proposal_id);
  if p_status is null or p_status not in ('open', 'answered', 'withdrawn')
     or (p_status = 'answered') <> (coalesce(char_length(btrim(p_note)), 0) between 1 and 1000)
     or p_status <> 'answered' and p_note is not null then
    raise exception 'Mark the request answered with a note of what came in, or withdrawn, or open again.' using errcode = '22023';
  end if;
  perform private.grant_writer_banned_refuse(array[p_note]);
  update public.grant_writer_requests r set status = p_status, answered_note = btrim(p_note) where r.id = v_r.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_r.client_id), v_r.client_id, 'grant_writer_request.set',
    'grant_writer_request', v_r.id::text, jsonb_build_object('status', v_r.status), jsonb_build_object('status', p_status), v_me);
end;
$$;

revoke execute on function private.grant_utf16_length(text), private.grant_js_number(), private.grant_writer_counts(jsonb), private.grant_writer_fact_keys(),
  private.grant_writer_doc_kinds(), private.grant_writer_gap_ok(jsonb), private.grant_writer_quote_limit(jsonb, text),
  private.grant_writer_body_form_ok(jsonb), private.grant_writer_body_valid(jsonb, bigint, bigint), private.grant_section_versions_kept(),
  private.grant_writer_request_reach(bigint)
  from public, anon, authenticated, service_role;
revoke execute on function public.grant_section_version_save(bigint, jsonb, text, bigint, jsonb), public.grant_writer_request_add(bigint, jsonb, text),
  public.grant_writer_request_set(bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_section_version_save(bigint, jsonb, text, bigint, jsonb), public.grant_writer_request_add(bigint, jsonb, text),
  public.grant_writer_request_set(bigint, text, text) to authenticated;
