-- Grant writer Phase 4 Task 13 (spec §11; ruling T10-c): "Start this section over by hand". Under a funder rule that does not allow
-- AI-written text, AI-derived text can be neither edited nor restored (GR043, GR046); the section editor offers to start it over instead: a
-- staff save of an empty body with no parent, which is hand-written (no AI-derived parent), so it asks no gate.
--  * public.grant_section_version_save (re-created, full body, as 20261124100370): a manual_edit of the empty body {"paragraphs": []} with
--    no parent saves on top of the section's current version when that version is ai_derived (fix round 1, review I3: never on top of
--    hand-written text, so a start over from a page opened earlier cannot blank a person's newer save). Every other manual_edit still names
--    the section's current version as its parent (40001 otherwise). Nothing is lost: every earlier version stays in the history. With no
--    parent it is written on the proposal's research, so it is also the way on for AI-drafted text that new research left on the earlier
--    research (I1).
--  * private.grant_section_version_write (re-created, full body, as 20261124100370; fix round 1, review I2): a revert while the proposal's
--    research has been replaced by newer research is refused (GR101, T12-d), as every other write already waits for the take.

-- The shared version write, as 20261124100370 (see its comment there), and: a revert while the proposal's research is replaced by newer
-- research is refused (GR101).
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

-- A staff version of a section (spec §5.2, §10.3, §10.4): p_action manual_edit saves p_body on top of p_parent_version_id, which must be
-- the section's current version (null for its first); Task 13 (T10-c): an empty body with no parent starts the section over by hand, on
-- top of a current version that is ai_derived. revert copies the body of p_parent_version_id, a version of this section, as a new number
-- (p_body null), never while the proposal's research is replaced (GR101).
-- T12-a: a version written on other research than the proposal's comes back rebased onto it (private.grant_writer_rebase), and
-- p_trace_flags then holds rebaseBody's source_changed flags, on exactly the sentences that lost a cite.
-- The body is checked and written by private.grant_section_version_write: the flags stored are its structural flags plus p_trace_flags,
-- the number_untraced and name_untraced flags the server action's checkDraft found (and the parent's source_changed flags that still hold,
-- T12-c); counts, over_limit, cites, the current version and gap requests as that helper says. Hand-written text calls no AI gate; a hand
-- edit on top of an ai_derived version, or a revert to one, is ai_derived too and asks the gate first (ruling T10-c). Returns the
-- version's id. 42501 for a section the caller does not reach; 22023 off drafting or outside the platform, for another action, a body or
-- trace flags in another form, a revert with a body or to another section's version; GR103 before the plan is confirmed; GR043 or GR046
-- for AI-derived text the funder's rule does not allow now; GR101 for a hand edit on top of text written on other research (it is
-- rebased first); GR044 for a sentence or need with a promise, odds or AI-tool word; 40001 when the section changed since the page read
-- it. Audited.
create or replace function public.grant_section_version_save(p_section_id bigint, p_body jsonb, p_action text, p_parent_version_id bigint,
                                                             p_trace_flags jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
  v_body jsonb := p_body;
  v_from public.grant_section_versions;
  v_w record;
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
    -- T10-c: the empty body with no parent starts AI-derived text over by hand (fix round 1, I3: only AI-derived text)
    if v_s.current_version_id is distinct from p_parent_version_id
       and not (p_parent_version_id is null and p_body = '{"paragraphs": []}'::jsonb
                and coalesce((select v.ai_derived from public.grant_section_versions v where v.id = v_s.current_version_id), false)) then
      raise exception 'This section changed while you were editing. Open it again.' using errcode = '40001';
    end if;
  elsif p_action = 'revert' then
    if p_body is not null then
      raise exception 'A revert copies the version it names.' using errcode = '22023';
    end if;
    select v.* into v_from from public.grant_section_versions v where v.id = p_parent_version_id and v.section_id = v_s.id;
    if not found then
      raise exception 'Choose a version of this section.' using errcode = '22023';
    end if;
    -- T12-a: text written on other research comes back with its changed sources taken out, flagged as a rebase flags them
    v_body := case when v_from.input_id = v_p.input_id then v_from.body else private.grant_writer_rebase(v_from.body, v_from.input_id, v_p.input_id) end;
    if not private.grant_writer_rebase_flagged(v_from.body, v_body, coalesce(p_trace_flags, '[]')) then
      raise exception 'These flags are not in the expected form.' using errcode = '22023';
    end if;
  else
    raise exception 'Staff save a hand edit or go back to an earlier version.' using errcode = '22023';
  end if;

  select * into v_w from private.grant_section_version_write(v_s, v_p, v_body, p_action, 'staff', null, p_parent_version_id, p_trace_flags, 0, v_me);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_s.client_id), v_s.client_id,
    case p_action when 'revert' then 'grant_section.revert' else 'grant_section.save' end, 'grant_section', v_s.id::text,
    jsonb_build_object('version_id', v_s.current_version_id),
    jsonb_build_object('version_id', v_w.o_id, 'version_no', v_w.o_no, 'flags', v_w.o_flags, 'over_limit', v_w.o_over, 'requests', v_w.o_asked), v_me);
  return v_w.o_id;
end;
$$;
revoke execute on function public.grant_section_version_save(bigint, jsonb, text, bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_section_version_save(bigint, jsonb, text, bigint, jsonb) to authenticated;
