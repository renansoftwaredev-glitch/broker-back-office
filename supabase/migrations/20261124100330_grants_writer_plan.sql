-- Grant writer Phase 4 Task 6 (spec §5.2, §7.1, §7.3, §9; ruling T6-a): the application plan and its notes.
--  * grant_proposal_sections: the plan, one row a section, written from the skeleton the server action computes from the proposal's
--    input (src/lib/grants/writer/plan/skeleton.ts). Every source, criterion and limit key is a ref of that input (GR117). plan_notes holds
--    the cited notes (the model's, through write_outline, or staff's); notes_requested_* marks a request that is still running and
--    notes_error how the last request ended without notes. current_version_id gets its key in Task 9.
--  * grant_proposals gains plan_unplaced (the criteria the skeleton could not place, each with staff's "answered across sections" note) and
--    plan_hand_checks (the limits a person checks by hand): the skeleton's leftovers (T6-a).
--  * grant_writing_runs.section_id and (T6-c) proposal_id get their workspace-bound keys; a section or proposal that goes keeps its runs
--    (the key is set to null).
--  * Writers: grant_plan_build, grant_plan_save, grant_plan_confirm and grant_plan_notes_request (members who reach the workspace, audited;
--    T6-d: only while the application is at drafting, never for one prepared outside the platform); grant_plan_notes_save (service role,
--    the write_outline job). The plan is allowed under every AI rule (spec §7.1, P3 §8.4): no gate call.
--  * Fix round 1 (I1): a write_outline job that ends failed ends its section's open request (trigger grant_writer_outline_failed), so no
--    request waits for a job that will not run again, and the requester is still told.
--  * Task 9 (rulings T6-M9, T7-c; edited in place, nothing has merged this migration): private.grant_writer_banned is the one SQL word
--    check, the twin of bannedIn (src/lib/grants/writer/draft/words.ts); every plan writer refuses a title, a note or an unplaced note
--    holding a promise, odds or AI-tool word (GR044). A section's limit is named by its submission item only: private.grant_writer_limit
--    reads the kind and number from the input's packet, as limitOf does, and a limit no item states is refused (22023).

-- ---------------------------------------------------------------- the sections

create table public.grant_proposal_sections (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  proposal_id bigint not null,
  position int not null check (position between 1 and 1000),
  section_key text not null check (section_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(section_key) <= 64), -- stable slug
  title text not null check (char_length(btrim(title)) between 1 and 600), -- the funder's own heading where it gives one
  required boolean not null default true,
  source_ref_keys text[] not null check (cardinality(source_ref_keys) between 1 and 50 and array_position(source_ref_keys, null) is null),
  criterion_ref_keys text[] not null default '{}' check (cardinality(criterion_ref_keys) <= 50 and array_position(criterion_ref_keys, null) is null),
  limit_kind text check (limit_kind in ('words', 'characters', 'pages')),
  limit_value int check (limit_value > 0),
  limit_ref_key text,
  word_budget jsonb check (jsonb_typeof(word_budget) = 'object'), -- words per criterion, a guide (spec §9.3)
  plan_notes jsonb check (jsonb_typeof(plan_notes) = 'object'), -- PlanNotes (src/lib/grants/writer/plan/notes.ts)
  notes_requested_by uuid, -- no foreign key: the record outlives the account
  notes_requested_at timestamptz, -- set while a write_outline job for this section is to run
  -- a run's outcome; not_saved: an answer that was lost; failed: the job ended with no run to say why (I1)
  notes_error text check (notes_error in ('refused', 'bad_output', 'http_error', 'cap_reached', 'not_saved', 'failed')),
  current_version_id bigint, -- Task 9 adds the key
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_proposal_sections_proposal_id_section_key_key unique (proposal_id, section_key),
  constraint grant_proposal_sections_workspace_id_id_key unique (workspace_id, id),
  constraint grant_proposal_sections_limit_check check ((limit_kind is null) = (limit_value is null) and (limit_kind is null) = (limit_ref_key is null)),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, proposal_id) references public.grant_proposals (workspace_id, id) on delete cascade
);
create index grant_proposal_sections_client_workspace_idx on public.grant_proposal_sections (client_id, workspace_id);
create index grant_proposal_sections_workspace_proposal_idx on public.grant_proposal_sections (workspace_id, proposal_id);

create trigger set_updated_at before update on public.grant_proposal_sections
  for each row execute function private.set_updated_at();
-- staff write titles and notes
create trigger reject_sensitive_title before insert or update of title on public.grant_proposal_sections
  for each row execute function private.grant_reject_sensitive('title');
create trigger reject_sensitive_plan_notes before insert or update of plan_notes on public.grant_proposal_sections
  for each row execute function private.grant_reject_sensitive('plan_notes');

alter table public.grant_proposal_sections enable row level security;
revoke all on public.grant_proposal_sections from public, anon, authenticated, service_role;
grant select on public.grant_proposal_sections to authenticated, service_role;
create policy grant_proposal_sections_select on public.grant_proposal_sections for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy and no write grant: the plan writers below (security definer) write.

-- ---------------------------------------------------------------- the skeleton's leftovers (T6-a)

alter table public.grant_proposals
  add column plan_unplaced jsonb not null default '[]' check (jsonb_typeof(plan_unplaced) = 'array'), -- [{refKey, note}]
  add column plan_hand_checks jsonb not null default '[]' check (jsonb_typeof(plan_hand_checks) = 'array'); -- [{refKey, reason}]
create trigger reject_sensitive_plan_unplaced before insert or update of plan_unplaced on public.grant_proposals
  for each row execute function private.grant_reject_sensitive('plan_unplaced');

-- ---------------------------------------------------------------- the runs' section and proposal

alter table public.grant_writing_runs
  add constraint grant_writing_runs_section_fkey foreign key (workspace_id, section_id)
    references public.grant_proposal_sections (workspace_id, id) on delete set null (section_id),
  -- T6-c: Task 4 left proposal_id plain
  add constraint grant_writing_runs_proposal_fkey foreign key (workspace_id, proposal_id)
    references public.grant_proposals (workspace_id, id) on delete set null (proposal_id);
create index grant_writing_runs_workspace_section_idx on public.grant_writing_runs (workspace_id, section_id);
create index grant_writing_runs_workspace_proposal_idx on public.grant_writing_runs (workspace_id, proposal_id);

-- ---------------------------------------------------------------- checks

-- GR117 unless every key is a ref of the input (a null key is not one).
create function private.grant_plan_refs_require(p_input_id bigint, p_keys text[]) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if exists (select 1 from unnest(coalesce(p_keys, '{}')) k
             where not exists (select 1 from public.grant_writer_refs r where r.input_id = p_input_id and r.ref_key = k)) then
    raise exception 'This source is not part of the research this text was written from.' using errcode = 'GR117';
  end if;
end;
$$;

-- Task 9 (T6-M9): the first promise, odds or AI-tool phrase in p_text, as bannedIn (src/lib/grants/writer/draft/words.ts) finds it:
-- BANNED_WORDS in its order, then a percent beside "success" or "approv". JavaScript's \b (an ASCII word edge) is written out as the
-- lookarounds below. supabase/tests/grants_p4_versions.test.sql runs a sample of every TypeScript pattern through it. Null for none.
create function private.grant_writer_banned(p_text text) returns text
language sql immutable set search_path = ''
as $$
  select coalesce(
    (select (regexp_match(p_text, w.re, 'i'))[1]
     from unnest(array[
       '(?<![A-Za-z0-9_])guarantee',
       '(?<![A-Za-z0-9_])will win(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])likely to win(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])chances?(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])odds(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])probabilit(?:y|ies)(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])winning applications?(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])successful proposals?(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])winners?(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])(?:claude|anthropic|openai|chatgpt|gpt|gemini|co-?pilot)(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])AI[- ](?:generated|written)(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])(?:written|generated) by (?:an )?AI(?![A-Za-z0-9_])']) with ordinality w (re, n)
     where p_text ~* w.re
     order by w.n
     limit 1),
    case when p_text ~* '%|(?<![A-Za-z0-9_])per ?cent(?![A-Za-z0-9_])' and p_text ~* '(?<![A-Za-z0-9_])(?:success|approv)'
         then (regexp_match(p_text, '%|(?<![A-Za-z0-9_])per ?cent(?![A-Za-z0-9_])', 'i'))[1] end)
$$;

-- GR044 when any of p_texts holds a promise, odds or AI-tool phrase (nulls pass).
create function private.grant_writer_banned_refuse(p_texts text[]) returns void
language plpgsql immutable set search_path = ''
as $$
begin
  if exists (select 1 from unnest(p_texts) t where private.grant_writer_banned(t) is not null) then
    raise exception 'Remove the promise or the odds.' using errcode = 'GR044';
  end if;
end;
$$;

-- Task 9 fix round 1: JavaScript's \s (WhiteSpace and LineTerminator) as code-point ranges for a bracket expression, so a twin of
-- split(/\s+/), trim() or /\S/ does not follow the database's locale provider as [[:space:]] does. tests/unit/grants/writer/sql-twins.test.ts
-- checks it equals \s.
create function private.grant_js_space() returns text
language sql immutable set search_path = ''
as $$
  select '\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028-\u2029\u202F\u205F\u3000\uFEFF'::text
$$;

-- Task 9 (T7-c): the limit the input's item:<id> submission rule states, as limitOf (src/lib/grants/writer/plan/skeleton.ts) reads it:
-- {kind, value} for a page_limit (pages) or a word_limit whose unit is words or characters, with a whole number of at least 1; null for
-- any other key, kind, unit or number.
create function private.grant_writer_limit(p_input_id bigint, p_ref_key text) returns jsonb
language sql stable set search_path = ''
as $$
  select case when x.kind is null or jsonb_typeof(x.v -> 'number') is distinct from 'number' then null
              when (x.v ->> 'number')::numeric between 1 and 2147483647 and (x.v ->> 'number')::numeric = trunc((x.v ->> 'number')::numeric)
                then jsonb_build_object('kind', x.kind, 'value', (x.v ->> 'number')::int) end
  from (select r.v -> 'value' as v,
               case when r.v #>> '{value,kind}' = 'page_limit' then 'pages'
                    when r.v #>> '{value,kind}' = 'word_limit' then
                      case regexp_replace(lower(btrim(regexp_replace(coalesce(r.v #>> '{value,unit}', ''), '[' || private.grant_js_space() || ']+', ' ', 'g'))), 's$', '')
                        when 'word' then 'words' when 'character' then 'characters' end end as kind
        from public.grant_writer_inputs i,
          jsonb_array_elements(case when jsonb_typeof(i.packet #> '{packet,requirements,submission}') = 'array'
                                    then i.packet #> '{packet,requirements,submission}' else '[]' end) r (v)
        where i.id = p_input_id and 'item:' || (r.v ->> 'id') = p_ref_key
        limit 1) x
$$;

-- Whether p is a JSON array of at most p_max strings of 1 to p_len characters.
create function private.grant_json_texts(p jsonb, p_max int, p_len int) returns boolean
language plpgsql immutable set search_path = ''
as $$
begin
  if jsonb_typeof(p) is distinct from 'array' then
    return false;
  end if;
  return jsonb_array_length(p) <= p_max
    and not exists (select 1 from jsonb_array_elements(p) e where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and p_len);
end;
$$;

-- Plan notes as PlanNotes (src/lib/grants/writer/plan/notes.ts) has them: exactly purpose (at most 600 characters), answers, evidence and
-- carry (ref keys of the input), gaps (each exactly one of factKey, docKind or other) and questions, each list at most 50, each string of
-- 1 to 500 characters. 22023 for any other form; GR044 for a purpose, question or gap with a promise, odds or AI-tool word (T6-M9); GR117
-- for a key that is not a ref of the input. Null passes.
create function private.grant_plan_notes_check(p_input_id bigint, p_notes jsonb) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_list text;
  v_gap jsonb;
  v_bad boolean := false;
begin
  if p_notes is null then
    return;
  end if;
  if jsonb_typeof(p_notes) is distinct from 'object'
     or array(select k from jsonb_object_keys(p_notes) k order by k) <> array['answers', 'carry', 'evidence', 'gaps', 'purpose', 'questions']
     or jsonb_typeof(p_notes -> 'purpose') <> 'string' or char_length(p_notes ->> 'purpose') > 600
     or jsonb_typeof(p_notes -> 'gaps') <> 'array' or jsonb_array_length(p_notes -> 'gaps') > 50 then
    v_bad := true;
  else
    foreach v_list in array array['answers', 'evidence', 'carry', 'questions'] loop
      v_bad := v_bad or not private.grant_json_texts(p_notes -> v_list, 50, 500);
    end loop;
    for v_gap in select e from jsonb_array_elements(p_notes -> 'gaps') e loop
      if jsonb_typeof(v_gap) <> 'object' then
        v_bad := true;
      elsif (select count(*) from jsonb_object_keys(v_gap)) <> 1 or not (v_gap ?| array['factKey', 'docKind', 'other']) then
        v_bad := true;
      else
        v_bad := v_bad or not private.grant_json_texts(jsonb_path_query_array(v_gap, '$.*'), 1, 500);
      end if;
    end loop;
  end if;
  if v_bad then
    raise exception 'These plan notes are not in the expected form.' using errcode = '22023';
  end if;
  perform private.grant_writer_banned_refuse(array[p_notes ->> 'purpose'] || array(select jsonb_array_elements_text(p_notes -> 'questions'))
                                             || array(select g ->> 'other' from jsonb_array_elements(p_notes -> 'gaps') g));
  perform private.grant_plan_refs_require(p_input_id,
    array(select jsonb_array_elements_text(p_notes -> f) from unnest(array['answers', 'evidence', 'carry']) f));
end;
$$;

-- The sections of a plan as a plan writer takes them (the skeleton's SkeletonSection fields): 22023 unless p is an array of at most 50
-- objects whose limit is null or {refKey} (with, as the skeleton gives them, the kind and value its item states) and whose wordBudget is
-- null or an object of the section's own criteria to whole numbers; GR044 for a title with a promise, odds or AI-tool word (T6-M9); GR117
-- unless every source, criterion and limit key is a ref of the input; 22023 for a limit its submission item does not state (T7-c:
-- private.grant_writer_limit, the writers store that item's kind and number). The table's checks do the rest.
create function private.grant_plan_sections_check(p_input_id bigint, p jsonb) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) > 50
     or exists (select 1 from jsonb_array_elements(p) e where jsonb_typeof(e) <> 'object') then
    raise exception 'This plan is not in the expected form.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p) s ("criterionRefKeys" text[], "limit" jsonb, "wordBudget" jsonb)
             where coalesce(jsonb_typeof(s."limit"), 'null') not in ('null', 'object')
                or case when jsonb_typeof(s."limit") = 'object'
                        then jsonb_typeof(s."limit" -> 'refKey') is distinct from 'string'
                             or exists (select 1 from jsonb_object_keys(s."limit") k where k not in ('kind', 'value', 'refKey'))
                        else false end
                or coalesce(jsonb_typeof(s."wordBudget"), 'null') not in ('null', 'object')
                or jsonb_typeof(s."wordBudget") = 'object'
                   and exists (select 1 from jsonb_each(s."wordBudget") x
                               where not (x.key = any (coalesce(s."criterionRefKeys", '{}'))) or jsonb_typeof(x.value) <> 'number'
                                  or (x.value #>> '{}') !~ '^[0-9]{1,9}$')) then
    raise exception 'This plan is not in the expected form.' using errcode = '22023';
  end if;
  perform private.grant_writer_banned_refuse(array(select e ->> 'title' from jsonb_array_elements(p) e));
  perform private.grant_plan_refs_require(p_input_id,
    array(select k from jsonb_to_recordset(p) s ("sourceRefKeys" text[], "criterionRefKeys" text[], "limit" jsonb),
            unnest(coalesce(s."sourceRefKeys", '{}') || coalesce(s."criterionRefKeys", '{}')
                   || case when jsonb_typeof(s."limit") = 'object' then array[s."limit" ->> 'refKey'] else '{}' end) k));
  -- T7-c: a limit is the one its submission item states; a kind or value given with it must be that item's
  if exists (select 1 from jsonb_to_recordset(p) s ("limit" jsonb), lateral (select private.grant_writer_limit(p_input_id, s."limit" ->> 'refKey') as l) d
             where jsonb_typeof(s."limit") = 'object'
               and (d.l is null or s."limit" ? 'kind' and s."limit" -> 'kind' <> d.l -> 'kind'
                    or s."limit" ? 'value' and s."limit" -> 'value' <> d.l -> 'value')) then
    raise exception 'This limit is not one the funder''s documents state.' using errcode = '22023';
  end if;
end;
$$;

-- sha-256 of the plan as confirmed: the sections in order with their titles, sources, criteria and limits, and the unplaced criteria
-- with their notes (spec §5.2 plan_hash). Notes and word budgets are not in it, so editing them keeps a confirmation.
create function private.grant_plan_hash(p_proposal_id bigint) returns text
language sql stable set search_path = ''
as $$
  select encode(sha256(convert_to(private.grant_json_canonical(jsonb_build_object(
    'sections', coalesce((select jsonb_agg(jsonb_build_object('key', s.section_key, 'title', s.title, 'required', s.required,
                                                              'sources', to_jsonb(s.source_ref_keys), 'criteria', to_jsonb(s.criterion_ref_keys),
                                                              'limit', jsonb_build_array(s.limit_kind, s.limit_value, s.limit_ref_key))
                                           order by s.position, s.id)
                          from public.grant_proposal_sections s where s.proposal_id = p_proposal_id), '[]'),
    'unplaced', (select p.plan_unplaced from public.grant_proposals p where p.id = p_proposal_id))), 'UTF8')), 'hex');
$$;

revoke execute on function private.grant_writer_banned(text), private.grant_writer_banned_refuse(text[]), private.grant_js_space(),
  private.grant_writer_limit(bigint, text),
  private.grant_plan_refs_require(bigint, text[]), private.grant_json_texts(jsonb, int, int),
  private.grant_plan_notes_check(bigint, jsonb), private.grant_plan_sections_check(bigint, jsonb), private.grant_plan_hash(bigint)
  from public, anon, authenticated, service_role;

-- The proposal the caller reaches, locked; 42501 otherwise (or none). T6-d: 22023 for an application prepared outside the platform (read
-- through to_jsonb, as Task 4's functions do: the column does not exist on this branch) and for one at any stage but drafting.
create function private.grant_plan_proposal(p_proposal_id bigint) returns public.grant_proposals
language plpgsql security definer set search_path = ''
as $$
declare
  v public.grant_proposals;
  v_app jsonb;
begin
  select p.* into v from public.grant_proposals p
  where p.id = p_proposal_id and p.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'proposal not found' using errcode = '42501';
  end if;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v.application_id;
  if v_app ->> 'prep_track' = 'outside' then
    raise exception 'This application is prepared outside the platform.' using errcode = '22023';
  end if;
  if v_app ->> 'stage' is distinct from 'drafting' then
    raise exception 'The plan can be changed only while the application is at drafting.' using errcode = '22023';
  end if;
  return v;
end;
$$;
revoke execute on function private.grant_plan_proposal(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- build

-- Writes the plan from p_skeleton, the Skeleton (src/lib/grants/writer/plan/skeleton.ts) the server action built from the proposal's input:
-- the sections replace the plan's (only while no section has a version), the unplaced criteria and hand checks go on the proposal, and a
-- confirmation is cleared. An empty skeleton writes no section (confirm then says GR118). 42501 for a proposal the caller does not reach; 22023 off drafting or outside the platform (T6-d);
-- 22023 for a skeleton in another form, or a section that has text; GR117 for a key that is not a ref of the proposal's input. Audited.
create function public.grant_plan_build(p_proposal_id bigint, p_skeleton jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals := private.grant_plan_proposal(p_proposal_id);
  v_before int;
  v_n int;
  v_me uuid := (select auth.uid());
begin
  if exists (select 1 from public.grant_proposal_sections s where s.proposal_id = v_p.id and s.current_version_id is not null) then
    raise exception 'Some sections already have text, so the plan cannot be built again. Edit it instead.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_skeleton) is distinct from 'object'
     or not private.grant_json_texts(p_skeleton -> 'unplacedCriteria', 200, 100)
     or jsonb_typeof(p_skeleton -> 'handChecks') is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_skeleton -> 'handChecks') = 'array' then p_skeleton -> 'handChecks' else '[]' end) h
                where jsonb_typeof(h) <> 'object' or h ->> 'reason' is null or h ->> 'reason' not in ('unknown_unit', 'no_matching_section', 'second_limit')) then
    raise exception 'This plan is not in the expected form.' using errcode = '22023';
  end if;
  perform private.grant_plan_sections_check(v_p.input_id, p_skeleton -> 'sections');
  perform private.grant_plan_refs_require(v_p.input_id,
    array(select jsonb_array_elements_text(p_skeleton -> 'unplacedCriteria')) || array(select h ->> 'refKey' from jsonb_array_elements(p_skeleton -> 'handChecks') h));

  select count(*) into v_before from public.grant_proposal_sections s where s.proposal_id = v_p.id;
  delete from public.grant_proposal_sections s where s.proposal_id = v_p.id;
  insert into public.grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, required, source_ref_keys,
                                              criterion_ref_keys, limit_kind, limit_value, limit_ref_key, word_budget)
  select v_p.client_id, v_p.workspace_id, v_p.id, e.n::int, s."sectionKey", s.title, coalesce(s.required, true), s."sourceRefKeys",
         coalesce(s."criterionRefKeys", '{}'), private.grant_writer_limit(v_p.input_id, s."limit" ->> 'refKey') ->> 'kind',
         (private.grant_writer_limit(v_p.input_id, s."limit" ->> 'refKey') ->> 'value')::int, s."limit" ->> 'refKey', nullif(s."wordBudget", 'null')
  from jsonb_array_elements(p_skeleton -> 'sections') with ordinality e (v, n),
    jsonb_to_record(e.v) s ("sectionKey" text, title text, required boolean, "sourceRefKeys" text[], "criterionRefKeys" text[], "limit" jsonb,
                            "wordBudget" jsonb);
  get diagnostics v_n = row_count;
  update public.grant_proposals p
  set plan_unplaced = coalesce((select jsonb_agg(jsonb_build_object('refKey', u.k, 'note', null) order by u.n)
                                from jsonb_array_elements_text(p_skeleton -> 'unplacedCriteria') with ordinality u (k, n)), '[]'),
      plan_hand_checks = coalesce((select jsonb_agg(jsonb_build_object('refKey', h ->> 'refKey', 'reason', h ->> 'reason') order by n)
                                   from jsonb_array_elements(p_skeleton -> 'handChecks') with ordinality x (h, n)), '[]'),
      plan_confirmed_by = null, plan_confirmed_at = null, plan_hash = null
  where p.id = v_p.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_plan.build',
    'grant_proposal', v_p.id::text, jsonb_build_object('sections', v_before, 'confirmed', v_p.plan_confirmed_at is not null),
    jsonb_build_object('sections', v_n, 'unplaced', jsonb_array_length(p_skeleton -> 'unplacedCriteria'),
                       'hand_checks', jsonb_array_length(p_skeleton -> 'handChecks')), v_me);
end;
$$;

-- ---------------------------------------------------------------- save

-- Staff edit the plan (Task 7 fix round 1, ruling T7-a: saves are partial and checked). p_sections: the sections to change, each {id}
-- with only the fields it changes, of position, title, required, sourceRefKeys, criterionRefKeys, limit, wordBudget and planNotes; every
-- id a section of this proposal, once; a field left out keeps its stored value. planNotes comes with updatedAt, the section's updated_at
-- as the page read it: 40001 when the row changed since, so a job's notes or another person's edit are never overwritten unseen.
-- p_unplaced, when given: [{refKey, note}] for exactly the proposal's unplaced criteria, each note null or 10 to 1,000 characters
-- ("answered across sections"); it never touches a section's notes, and p_sections may then be empty. A limit applied to a section leaves
-- the hand checks; a limit no section applies any more goes back to them (reason not_applied). A confirmed plan whose sections, sources,
-- limits or unplaced notes change (its plan_hash) is no longer confirmed. 42501 for a proposal the caller does not reach; 22023 off
-- drafting or outside the platform (T6-d); 22023 for another form or another proposal's section, or a limit no submission item states
-- (T7-c); GR044 for a title, note or unplaced note with a promise, odds or AI-tool word (T6-M9); GR117 for a key that is not a ref of the
-- proposal's input. Audited.
create function public.grant_plan_save(p_proposal_id bigint, p_sections jsonb, p_unplaced jsonb default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals := private.grant_plan_proposal(p_proposal_id);
  v_hash text;
  v_cleared boolean := false;
  v_limits text[];
  v_me uuid := (select auth.uid());
begin
  perform private.grant_plan_sections_check(v_p.input_id, p_sections);
  if exists (select 1 from jsonb_array_elements(p_sections) e
             where jsonb_typeof(e -> 'id') is distinct from 'number'
                or exists (select 1 from jsonb_object_keys(e) k
                           where k not in ('id', 'position', 'title', 'required', 'sourceRefKeys', 'criterionRefKeys', 'limit', 'wordBudget',
                                           'planNotes', 'updatedAt'))
                or e ? 'position' and jsonb_typeof(e -> 'position') <> 'number'
                or e ? 'title' and jsonb_typeof(e -> 'title') <> 'string'
                or e ? 'required' and jsonb_typeof(e -> 'required') <> 'boolean'
                or e ? 'sourceRefKeys' and not private.grant_json_texts(e -> 'sourceRefKeys', 50, 200)
                or e ? 'criterionRefKeys' and not private.grant_json_texts(e -> 'criterionRefKeys', 50, 200)
                or e ? 'planNotes' and jsonb_typeof(e -> 'updatedAt') is distinct from 'string') then
    raise exception 'This plan is not in the expected form.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_sections) s (id bigint)
             where not exists (select 1 from public.grant_proposal_sections x where x.id = s.id and x.proposal_id = v_p.id))
     or (select count(*) from jsonb_to_recordset(p_sections) s (id bigint)) <> (select count(distinct s.id) from jsonb_to_recordset(p_sections) s (id bigint)) then
    raise exception 'A section in this list is not part of this plan.' using errcode = '22023';
  end if;
  perform private.grant_plan_notes_check(v_p.input_id, nullif(s."planNotes", 'null')) from jsonb_to_recordset(p_sections) s ("planNotes" jsonb);

  -- the plan's rows held while they are compared and written (grant_plan_notes_save locks its section the same way)
  perform 1 from public.grant_proposal_sections x where x.proposal_id = v_p.id order by x.id for update;
  if exists (select 1 from jsonb_array_elements(p_sections) e join public.grant_proposal_sections x on x.id = (e ->> 'id')::bigint
             where e ? 'planNotes' and x.updated_at is distinct from (e ->> 'updatedAt')::timestamptz) then
    raise exception 'These notes changed while you were editing. Open the plan again.' using errcode = '40001';
  end if;
  v_limits := array(select distinct x.limit_ref_key from public.grant_proposal_sections x where x.proposal_id = v_p.id and x.limit_ref_key is not null);

  update public.grant_proposal_sections x
  set position = case when e ? 'position' then (e ->> 'position')::int else x.position end,
      title = case when e ? 'title' then e ->> 'title' else x.title end,
      required = case when e ? 'required' then (e ->> 'required')::boolean else x.required end,
      source_ref_keys = case when e ? 'sourceRefKeys' then array(select jsonb_array_elements_text(e -> 'sourceRefKeys')) else x.source_ref_keys end,
      criterion_ref_keys = case when e ? 'criterionRefKeys' then array(select jsonb_array_elements_text(e -> 'criterionRefKeys'))
                                else x.criterion_ref_keys end,
      limit_kind = case when e ? 'limit' then private.grant_writer_limit(v_p.input_id, e -> 'limit' ->> 'refKey') ->> 'kind' else x.limit_kind end,
      limit_value = case when e ? 'limit' then (private.grant_writer_limit(v_p.input_id, e -> 'limit' ->> 'refKey') ->> 'value')::int
                         else x.limit_value end,
      limit_ref_key = case when e ? 'limit' then e -> 'limit' ->> 'refKey' else x.limit_ref_key end,
      word_budget = case when e ? 'wordBudget' then nullif(e -> 'wordBudget', 'null') else x.word_budget end,
      plan_notes = case when e ? 'planNotes' then nullif(e -> 'planNotes', 'null') else x.plan_notes end
  from jsonb_array_elements(p_sections) e
  where x.id = (e ->> 'id')::bigint and x.proposal_id = v_p.id;

  -- I2: a limit applied to a section is no longer checked by hand; one no section applies any more is checked by hand again
  update public.grant_proposals p
  set plan_hand_checks = coalesce((
        select jsonb_agg(a.h order by a.n) from (
          select t.h, t.n from jsonb_array_elements(p.plan_hand_checks) with ordinality t (h, n)
          where not exists (select 1 from public.grant_proposal_sections x where x.proposal_id = p.id and x.limit_ref_key = t.h ->> 'refKey')
          union all
          select jsonb_build_object('refKey', k.k, 'reason', 'not_applied'), 1000 + k.n from unnest(v_limits) with ordinality k (k, n)
          where not exists (select 1 from public.grant_proposal_sections x where x.proposal_id = p.id and x.limit_ref_key = k.k)
            and not exists (select 1 from jsonb_array_elements(p.plan_hand_checks) h where h ->> 'refKey' = k.k)) a), '[]')
  where p.id = v_p.id;

  if p_unplaced is not null then
    if jsonb_typeof(p_unplaced) <> 'array'
       or exists (select 1 from jsonb_array_elements(p_unplaced) u where jsonb_typeof(u) <> 'object' or jsonb_typeof(u -> 'refKey') <> 'string'
                  or coalesce(jsonb_typeof(u -> 'note'), 'null') not in ('null', 'string')
                  or jsonb_typeof(u -> 'note') = 'string' and char_length(btrim(u ->> 'note')) not between 10 and 1000)
       or array(select u ->> 'refKey' from jsonb_array_elements(p_unplaced) u order by 1)
          <> array(select u ->> 'refKey' from jsonb_array_elements(v_p.plan_unplaced) u order by 1) then
      raise exception 'Say how the sections answer each criterion not yet placed, in 10 to 1,000 characters.' using errcode = '22023';
    end if;
    perform private.grant_writer_banned_refuse(array(select u ->> 'note' from jsonb_array_elements(p_unplaced) u));
    update public.grant_proposals p
    set plan_unplaced = coalesce((select jsonb_agg(jsonb_build_object('refKey', o.u ->> 'refKey',
                                                                      'note', (select btrim(n ->> 'note') from jsonb_array_elements(p_unplaced) n
                                                                               where n ->> 'refKey' = o.u ->> 'refKey' limit 1)) order by o.i)
                                  from jsonb_array_elements(v_p.plan_unplaced) with ordinality o (u, i)), '[]')
    where p.id = v_p.id;
  end if;

  if v_p.plan_confirmed_at is not null then
    v_hash := private.grant_plan_hash(v_p.id);
    if v_hash is distinct from v_p.plan_hash then
      update public.grant_proposals p set plan_confirmed_by = null, plan_confirmed_at = null, plan_hash = null where p.id = v_p.id;
      v_cleared := true;
    end if;
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_plan.save',
    'grant_proposal', v_p.id::text, jsonb_build_object('confirmed', v_p.plan_confirmed_at is not null),
    jsonb_build_object('sections', (select jsonb_agg(s.id) from jsonb_to_recordset(p_sections) s (id bigint)), 'unplaced', p_unplaced is not null,
                       'confirmation_cleared', v_cleared), v_me);
end;
$$;

-- ---------------------------------------------------------------- confirm

-- Confirms the plan (spec §9.4) and records its plan_hash. 42501 for a proposal the caller does not reach; 22023 off drafting or outside the platform (T6-d); GR118 when no section has a
-- source (the funder's documents name no part and no criterion); 22023 while a criterion not yet placed in a section has no note. Audited.
create function public.grant_plan_confirm(p_proposal_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals := private.grant_plan_proposal(p_proposal_id);
  v_hash text;
  v_me uuid := (select auth.uid());
begin
  if not exists (select 1 from public.grant_proposal_sections s where s.proposal_id = v_p.id and cardinality(s.source_ref_keys) > 0) then
    raise exception 'The funder''s documents we read list no application questions or criteria.' using errcode = 'GR118';
  end if;
  if exists (select 1 from jsonb_array_elements(v_p.plan_unplaced) u
             where u ->> 'note' is null
               and not exists (select 1 from public.grant_proposal_sections s where s.proposal_id = v_p.id and u ->> 'refKey' = any (s.criterion_ref_keys))) then
    raise exception 'Place each criterion not yet placed in a section, or say how the sections answer it.' using errcode = '22023';
  end if;
  v_hash := private.grant_plan_hash(v_p.id);
  update public.grant_proposals p set plan_confirmed_by = v_me, plan_confirmed_at = now(), plan_hash = v_hash where p.id = v_p.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_plan.confirm',
    'grant_proposal', v_p.id::text, jsonb_build_object('plan_hash', v_p.plan_hash), jsonb_build_object('plan_hash', v_hash), v_me);
end;
$$;

-- ---------------------------------------------------------------- notes

-- Asks for plan notes on some sections of the plan (the screen asks the spend question of spec §7.3 first): each is marked requested by
-- the caller and gets one write_outline job (a job already queued or running for a section is kept). Returns how many were asked.
-- 42501 for a proposal the caller does not reach; 22023 off drafting or outside the platform (T6-d); 22023 for no section, more than 50, or a section of another plan. Audited.
create function public.grant_plan_notes_request(p_proposal_id bigint, p_section_ids bigint[]) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals := private.grant_plan_proposal(p_proposal_id);
  v_n int;
  v_me uuid := (select auth.uid());
begin
  if coalesce(cardinality(p_section_ids), 0) not between 1 and 50
     or exists (select 1 from unnest(p_section_ids) i
                where not exists (select 1 from public.grant_proposal_sections s where s.id = i and s.proposal_id = v_p.id)) then
    raise exception 'Choose the sections of this plan to write notes for.' using errcode = '22023';
  end if;
  update public.grant_proposal_sections s set notes_requested_by = v_me, notes_requested_at = now(), notes_error = null
  where s.proposal_id = v_p.id and s.id = any (p_section_ids);
  get diagnostics v_n = row_count;
  perform private.grant_job_enqueue('write_outline', jsonb_build_object('proposalId', v_p.id, 'sectionId', s.id), v_p.client_id,
                                    'write_outline:' || s.id, null)
  from public.grant_proposal_sections s where s.proposal_id = v_p.id and s.id = any (p_section_ids);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_plan.notes_request',
    'grant_proposal', v_p.id::text, null,
    jsonb_build_object('sections', (select jsonb_agg(distinct i) from unnest(p_section_ids) i)), v_me);
  return v_n;
end;
$$;

-- After a request of p_user's ended in the plan: once none of their sections in it is still asked for, one notice to them (keyed by the
-- proposal, so a later round refreshes it), linking to the Plan page. No API role calls it.
create function private.grant_plan_notes_told(p_proposal_id bigint, p_user uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals;
  v_title text;
begin
  if p_user is null or exists (select 1 from public.grant_proposal_sections x
                               where x.proposal_id = p_proposal_id and x.notes_requested_by = p_user and x.notes_requested_at is not null) then
    return;
  end if;
  select p.* into v_p from public.grant_proposals p where p.id = p_proposal_id;
  select o.title into v_title from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id
  where a.id = v_p.application_id;
  perform private.grant_notify(v_p.client_id, array[p_user],
    case when exists (select 1 from public.grant_proposal_sections x
                      where x.proposal_id = v_p.id and x.notes_requested_by = p_user and x.notes_error is not null)
         then 'Some plan notes for ' || left(v_title, 200) || ' could not be written. Open the plan to try again, or write them by hand.'
         else 'The plan notes for ' || left(v_title, 200) || ' are ready to review.' end,
    '/clients/' || v_p.client_id || '/grants/applications/' || v_p.application_id || '/writing/plan',
    'grant_plan_notes:' || v_p.id);
end;
$$;
revoke execute on function private.grant_plan_notes_told(bigint, uuid) from public, anon, authenticated, service_role;

-- The write_outline job's end for a section: with an ok run of this section, its checked notes are saved; with notes null, the request
-- ends without notes and notes_error says why (the run's outcome; not_saved for an ok run whose answer was lost). Either way the request
-- is over, and the person who asked is told once the last of their sections in this plan has ended. No AI gate: the plan is allowed under
-- every AI rule (spec §7.1). P0002 for a section that is gone; 22023 for a run that is not this section's plan run, or notes from a run
-- that did not answer; as private.grant_plan_notes_check for the notes.
create function public.grant_plan_notes_save(p_section_id bigint, p_notes jsonb, p_run_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
  v_run public.grant_writing_runs;
begin
  select s.* into v_s from public.grant_proposal_sections s where s.id = p_section_id for update;
  if not found then
    raise exception 'section not found' using errcode = 'P0002';
  end if;
  select r.* into v_run from public.grant_writing_runs r
  where r.id = p_run_id and r.workspace_id = v_s.workspace_id and r.section_id = v_s.id and r.workflow = 'plan';
  if not found or (p_notes is not null and v_run.outcome <> 'ok') then
    raise exception 'This is not an answered plan run of this section.' using errcode = '22023';
  end if;
  select p.* into v_p from public.grant_proposals p where p.id = v_s.proposal_id;

  if p_notes is not null then
    perform private.grant_plan_notes_check(v_p.input_id, p_notes);
    update public.grant_proposal_sections s set plan_notes = p_notes, notes_error = null, notes_requested_at = null where s.id = v_s.id;
  else
    update public.grant_proposal_sections s
    set notes_error = case when v_run.outcome = 'ok' then 'not_saved' else v_run.outcome end, notes_requested_at = null
    where s.id = v_s.id;
  end if;

  if v_s.notes_requested_at is not null then -- this call ended an open request
    perform private.grant_plan_notes_told(v_p.id, v_s.notes_requested_by);
  end if;
end;
$$;

-- Fix round 1 (I1; extract-document.ts T7-m): a write_outline job that ends failed (a refusal before any end, such as GR100 for an input
-- that does not parse; its last try, whatever failed; a lock that ran out on its last try, lock_expired in grant_jobs_claim, where no
-- handler runs) ends its section's request if it is still open: notes_error failed, the request cleared, the requester told as above. A
-- request the job already ended (a refused or capped run) is left as it is. Best effort, as T7-m's: it never stops the job's own end.
create function private.grant_writer_outline_failed() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
begin
  if new.payload ->> 'sectionId' ~ '^[1-9][0-9]{0,17}$' then
    update public.grant_proposal_sections s set notes_error = 'failed', notes_requested_at = null
    where s.id = (new.payload ->> 'sectionId')::bigint and s.client_id = new.client_id and s.notes_requested_at is not null
    returning s.* into v_s;
    if found then
      perform private.grant_plan_notes_told(v_s.proposal_id, v_s.notes_requested_by);
    end if;
  end if;
  return null;
exception when others then
  return null;
end;
$$;
revoke execute on function private.grant_writer_outline_failed() from public, anon, authenticated, service_role;
create trigger grant_writer_outline_failed after update of status on public.grant_jobs
  for each row when (new.kind = 'write_outline' and new.status = 'failed' and old.status is distinct from 'failed')
  execute function private.grant_writer_outline_failed();

revoke execute on function public.grant_plan_build(bigint, jsonb), public.grant_plan_save(bigint, jsonb, jsonb), public.grant_plan_confirm(bigint),
  public.grant_plan_notes_request(bigint, bigint[]) from public, anon;
grant execute on function public.grant_plan_build(bigint, jsonb), public.grant_plan_save(bigint, jsonb, jsonb), public.grant_plan_confirm(bigint),
  public.grant_plan_notes_request(bigint, bigint[]) to authenticated;
revoke execute on function public.grant_plan_notes_save(bigint, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.grant_plan_notes_save(bigint, jsonb, bigint) to service_role;
