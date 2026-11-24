-- Grant writer Phase 4 Task 14 fix round 1 (ruling T14-a, review I1; spec §5.2, §10.3 rule 1): a sentence may cite a line of its
-- proposal's current budget, as budget:<line id>.
--  * private.grant_writer_body_valid (re-created, full body, as 20261124100340): a line of the proposal's current budget is a known cite and
--    backs a fact sentence (rule 2); a line of any other budget is still cite_unknown. budgetCheckOf (src/lib/grants/writer/budget/
--    reconcile.ts) gives checkDraft the same lines.
--  * private.grant_section_version_write (re-created, full body, as 20261124100380): a budget cite gets its row too, its budget_line_id one
--    of the proposal's current budget.
--  * A trigger on grant_section_cites refuses (23503) a budget_line_id whose line is in no budget of the cited version's own proposal: the
--    workspace-bound key alone would take a line of another application of the same workspace.

-- ---------------------------------------------------------------- the structural sentence rules

-- The structural flags of a body against an input (spec §10.3 rules 1, 2, 5, 6 and 7), as checkDraft gives them in staff mode: one flag
-- per rule a sentence fails, sentences in order and rules in checkDraft's order, with its words. 22023 for a body not in SectionBodySchema's
-- form. T14-a: a cite budget:<id> of a line of p_proposal_id's current budget is known and backs a fact sentence.
create or replace function private.grant_writer_body_valid(p_body jsonb, p_input_id bigint, p_proposal_id bigint) returns jsonb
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
    lines as (
      select 'budget:' || l.id as key
      from public.grant_budget_lines l join public.grant_budgets b on b.id = l.budget_id
      where b.proposal_id = p_proposal_id and b.current
    ),
    c as (
      select s.pos, k.n, k.key, r.usable_for, r.ref_key is not null or l.key is not null as known, l.key is not null as line,
             private.grant_writer_quote_limit(v_packet, k.key) as max_words
      from s cross join lateral jsonb_array_elements_text(s.cites) with ordinality k (key, n)
      left join public.grant_writer_refs r on r.input_id = p_input_id and r.ref_key = k.key
      left join lines l on l.key = k.key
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
      from s where s.kind = 'fact' and not exists (select 1 from c where c.pos = s.pos and (c.usable_for = 'fact' or c.line))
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
revoke execute on function private.grant_writer_body_valid(jsonb, bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the shared version write

-- The shared version write, as 20261124100380 (see its comment there), and (T14-a) each cite of a line of the proposal's current budget
-- gets its row, with budget_line_id.
create or replace function private.grant_section_version_write(p_s public.grant_proposal_sections, p_p public.grant_proposals, p_body jsonb, p_action text,
                                                               p_author text, p_run_id bigint, p_parent_version_id bigint, p_trace_flags jsonb, p_dropped int,
                                                               p_by uuid, out o_id bigint, out o_no int, out o_flags int, out o_over boolean, out o_asked int)
language plpgsql set search_path = ''
as $$
declare
  v_trace jsonb := coalesce(p_trace_flags, '[]');
  v_flags jsonb;
  v_words int;
  v_chars int;
  v_parent public.grant_section_versions;
  v_ai boolean;
begin
  select v.* into v_parent from public.grant_section_versions v where v.id = p_parent_version_id and v.section_id = p_s.id;
  v_ai := p_author = 'model' or coalesce(v_parent.ai_derived, false);
  if v_ai then
    perform private.grant_ai_drafting_require(p_p.application_id);
  end if;
  -- Task 13 fix round 1 (review I2, T12-d): nothing is restored onto research that newer research has replaced; take the new research first
  if p_action = 'revert' and exists (select 1 from public.grant_writer_inputs i where i.id = p_p.input_id and i.superseded_at is not null) then
    raise exception 'The research changed. Take the new research to go on.' using errcode = 'GR101';
  end if;
  if p_action not in ('rebase', 'revert') and v_parent.input_id <> p_p.input_id then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101';
  end if;
  v_flags := private.grant_writer_body_valid(p_body, p_p.input_id, p_p.id);
  if p_author = 'model' and exists (select 1 from jsonb_array_elements(v_flags) f where f ->> 'rule' = 'cite_unknown') then
    raise exception 'This source is not part of the research this text was written from.' using errcode = 'GR117';
  end if;
  perform private.grant_writer_banned_refuse(array(select x ->> 'text' from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') x)
                                             || array(select x #>> '{gap,other}' from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') x));
  if jsonb_typeof(v_trace) <> 'array' then
    raise exception 'These flags are not in the expected form.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_trace) > 2000
     or exists (select 1 from jsonb_array_elements(v_trace) f
                where case when jsonb_typeof(f) <> 'object' then true
                           else array(select k from jsonb_object_keys(f) k order by k collate "C") <> array['detail', 'rule', 'sentenceId']
                                or not coalesce(f ->> 'rule' in ('number_untraced', 'name_untraced')
                                                or (p_action in ('rebase', 'revert') and f ->> 'rule' = 'source_changed'), false)
                                or jsonb_typeof(f -> 'detail') <> 'string' or char_length(f ->> 'detail') not between 1 and 2000
                                or not exists (select 1 from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*].id') i where i = f -> 'sentenceId') end)
     or (select count(*) <> count(distinct (f -> 'sentenceId', f ->> 'rule')) from jsonb_array_elements(v_trace) f) then
    raise exception 'These flags are not in the expected form.' using errcode = '22023';
  end if;
  -- T12-c (fix round 1): a parent's source_changed flag goes to every sentence of the new body with the flagged sentence's text (spaces
  -- made single), kind and cites, whatever its id (a model answer numbers its sentences afresh), as verbatim in edits.ts matches (T11-d)
  v_trace := v_trace || coalesce((
    select jsonb_agg(m.f order by m.id)
    from (select distinct on ((n ->> 'id')::bigint) (n ->> 'id')::bigint as id,
                 jsonb_build_object('sentenceId', n -> 'id', 'rule', 'source_changed', 'detail', f -> 'detail') as f
          from jsonb_array_elements(coalesce(v_parent.flags, '[]')) f
          join jsonb_path_query(v_parent.body, '$.paragraphs[*].sentences[*]') o on o -> 'id' = f -> 'sentenceId'
          join jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') n
            on btrim(regexp_replace(n ->> 'text', '[' || private.grant_js_space() || ']+', ' ', 'g'), ' ')
               = btrim(regexp_replace(o ->> 'text', '[' || private.grant_js_space() || ']+', ' ', 'g'), ' ')
           and n -> 'kind' = o -> 'kind'
           and array(select jsonb_array_elements_text(n -> 'cites') order by 1) = array(select jsonb_array_elements_text(o -> 'cites') order by 1)
          where f ->> 'rule' = 'source_changed'
            and not exists (select 1 from jsonb_array_elements(v_trace) t where t ->> 'rule' = 'source_changed' and t -> 'sentenceId' = n -> 'id')
          order by (n ->> 'id')::bigint, f -> 'sentenceId') m), '[]');

  -- the flags of both halves, sentences in order and rules in the order of check.ts's Flag
  select coalesce(jsonb_agg(f.v order by o.n, array_position(array['cite_unknown', 'basis_only_cited', 'cite_missing', 'number_untraced', 'name_untraced',
                                                                    'banned_word', 'quote_too_long', 'link_only_quoted', 'gap_shape', 'source_changed'],
                                                              f.v ->> 'rule')), '[]')
  into v_flags
  from (select e as v from jsonb_array_elements(v_flags) e union all select e from jsonb_array_elements(v_trace) e) f
  join jsonb_path_query(p_body, '$.paragraphs[*].sentences[*].id') with ordinality o (id, n) on o.id = f.v -> 'sentenceId';

  select c.words, c.characters into v_words, v_chars from private.grant_writer_counts(p_body) c;
  o_over := case p_s.limit_kind when 'words' then v_words > p_s.limit_value when 'characters' then v_chars > p_s.limit_value else false end;
  select coalesce(max(v.version_no), 0) + 1 into o_no from public.grant_section_versions v where v.section_id = p_s.id;
  insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, parent_version_id, input_id, action, author_kind,
                                             run_id, created_by, body, body_hash, word_count, char_count, dropped, flags, over_limit, ai_derived)
  values (p_s.client_id, p_s.workspace_id, p_s.id, o_no, p_parent_version_id, p_p.input_id, p_action, p_author, p_run_id, p_by, p_body,
          encode(sha256(convert_to(private.grant_json_canonical(p_body), 'UTF8')), 'hex'), v_words, v_chars, p_dropped, v_flags, o_over, v_ai)
  returning id into o_id;

  insert into public.grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, ref_key)
  select p_s.client_id, p_s.workspace_id, o_id, p_p.input_id, (x ->> 'id')::bigint, c.key
  from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') x, jsonb_array_elements_text(x -> 'cites') c (key)
  where exists (select 1 from public.grant_writer_refs r where r.input_id = p_p.input_id and r.ref_key = c.key);
  -- T14-a: a cite of a line of the proposal's current budget
  insert into public.grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, budget_line_id)
  select p_s.client_id, p_s.workspace_id, o_id, p_p.input_id, (x ->> 'id')::bigint, l.id
  from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') x
  cross join lateral jsonb_array_elements_text(x -> 'cites') c (key)
  join public.grant_budget_lines l on c.key = 'budget:' || l.id
  join public.grant_budgets b on b.id = l.budget_id and b.proposal_id = p_p.id and b.current;
  update public.grant_proposal_sections s set current_version_id = o_id where s.id = p_s.id;

  -- spec §10.2: a gap sentence opens a request for its need, once while one is open
  insert into public.grant_writer_requests (client_id, workspace_id, proposal_id, section_id, needed_fact_key, needed_doc_kind, needed_other, question,
                                            created_by)
  select distinct on (g.fact_key, g.doc_kind, g.other) p_s.client_id, p_s.workspace_id, p_p.id, p_s.id, g.fact_key, g.doc_kind, g.other, g.question, p_by
  from (select x.v #>> '{gap,factKey}' as fact_key, x.v #>> '{gap,docKind}' as doc_kind, btrim(x.v #>> '{gap,other}') as other,
               left(btrim(x.v ->> 'text'), 500) as question, x.n
        from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') with ordinality x (v, n)
        where x.v ->> 'kind' = 'gap' and private.grant_writer_gap_ok(x.v -> 'gap')) g
  where not exists (select 1 from public.grant_writer_requests r
                    where r.section_id = p_s.id and r.status = 'open' and r.needed_fact_key is not distinct from g.fact_key
                      and r.needed_doc_kind is not distinct from g.doc_kind and r.needed_other is not distinct from g.other)
  order by g.fact_key, g.doc_kind, g.other, g.n;
  get diagnostics o_asked = row_count;
  o_flags := jsonb_array_length(v_flags);
end;
$$;
revoke execute on function private.grant_section_version_write(public.grant_proposal_sections, public.grant_proposals, jsonb, text, text, bigint, bigint,
  jsonb, int, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- a cite's line is its own application's (review I1)

-- Spec §5.2: a cite's budget_line_id is a line of the same proposal. 23503 for a line in a budget of any other proposal, as a key would
-- refuse it.
create function private.grant_section_cites_budget_line_check() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if not exists (select 1 from public.grant_budget_lines l
                 join public.grant_budgets b on b.id = l.budget_id
                 join public.grant_section_versions v on v.id = new.version_id
                 join public.grant_proposal_sections s on s.id = v.section_id
                 where l.id = new.budget_line_id and b.proposal_id = s.proposal_id) then
    raise exception 'A sentence cites a line of its own application''s budget only.' using errcode = '23503';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_section_cites_budget_line_check() from public, anon, authenticated, service_role;
create trigger grant_section_cites_budget_line_check before insert or update of budget_line_id, version_id on public.grant_section_cites
  for each row when (new.budget_line_id is not null) execute function private.grant_section_cites_budget_line_check();
