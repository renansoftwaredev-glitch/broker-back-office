-- Grant writer Phase 4 fix wave FW-d2 (ruling FW-d2; whole-branch review M2): a budget link (grant_budget_links) names a sentence of a
-- section by its id, and the checks (grant_budget_confirm, private.grant_writer_ready_check, reconcile in src/lib/grants/writer/budget/
-- reconcile.ts) only ask that a sentence with that id is in the section's current text. A model answer is numbered from 1 (bodyOf), so
-- after a redraft a line stayed "explained" by an unrelated sentence.
--  * private.grant_section_version_write (re-created, full body, as 20261120001410; every version save passes through it): a save that does
--    not keep its parent's sentence ids clears the section's budget links and returns a confirmed budget to draft when a line of it lost a
--    link; the lines then need a link or a note before the budget is confirmed again. It clears for draft, regenerate, improve_clarity,
--    strengthen_evidence and align_criteria (the model's answer, numbered afresh), revert (the restored version's ids) and a manual_edit
--    with no parent (a start over, or a section's first text), and for any action added later; it keeps them for a manual_edit on top of
--    the current version (the editor keeps a kept sentence's id), a rebase (the same sentences, changed cites taken out) and
--    review_suggestion (one sentence's text replaced in place), except (ruling FW-d2-b, fix round 1, review I1) a link to a sentence the
--    new body does not have, which goes by id: the editor gives a new sentence the highest id plus one, so a removed sentence's id can come
--    back on unrelated text. Each clearing is audited (grant_budget.links_clear), in the saver's name.

-- ---------------------------------------------------------------- the shared version write

-- The shared version write, as 20261120001410 (see its comment there, and 20261120001300's), and (FW-d2) a save that does not keep its
-- parent's sentence ids clears the section's budget links, and one that keeps them clears the links to sentences it took out (FW-d2-b),
-- returning a confirmed budget whose line lost one to draft.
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
  v_cleared bigint;
  v_drafted boolean;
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

  -- FW-d2: a budget link names a sentence by its id, so a save that does not keep the parent's sentence ids (a model answer, numbered from
  -- 1; a restored version, with its own; a start over, with no parent) clears the section's links, and a confirmed budget a line of which
  -- lost one goes back to draft. A hand edit, a rebase and "Use this wording" keep each kept sentence's id: their links stay, but
  -- (FW-d2-b) a link to a sentence the save took out goes too, by id only, so a sentence added later with that id (the editor gives the
  -- next one the highest id plus one) never inherits it. Audited when a link is cleared, with the links the section keeps.
  with gone as (delete from public.grant_budget_links k
                where k.section_id = p_s.id
                  and (not (p_action in ('manual_edit', 'rebase', 'review_suggestion') and p_parent_version_id is not null)
                       or not exists (select 1 from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*].id') i where i = to_jsonb(k.sentence_id)))
                returning k.line_id),
       drafted as (update public.grant_budgets b set status = 'draft', confirmed_by = null, confirmed_at = null
                   where b.proposal_id = p_p.id and b.current and b.status = 'confirmed'
                     and exists (select 1 from gone join public.grant_budget_lines l on l.id = gone.line_id where l.budget_id = b.id)
                   returning b.id)
  select (select count(*) from gone), exists (select 1 from drafted) into v_cleared, v_drafted;
  if v_cleared > 0 then
    perform private.audit((select c.agency_id from public.clients c where c.id = p_s.client_id), p_s.client_id, 'grant_budget.links_clear', 'grant_section',
      p_s.id::text, jsonb_build_object('links', v_cleared),
      jsonb_build_object('links', (select count(*) from public.grant_budget_links k where k.section_id = p_s.id), 'version_id', o_id, 'action', p_action,
                         'budget_to_draft', v_drafted), p_by);
  end if;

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
