-- Grant writer Phase 4 Task 12 (spec §10.6): new research during writing.
--  * Taking new research writes a new input, which supersedes the proposal's (for a fixture, the seed's grant_writer_input_seed; for live
--    research, Task 26's grant_writer_input_take). The proposal stays on the old input until the writing is moved: until then its research
--    is not current, so model jobs end stale with no call and the model save refuses (GR101).
--  * grant_writing_input_move (assigned staff, audited): moves the proposal onto its application's current input, never while a section is
--    being written or noted (a job on the old research is then still running), and tells the workspace's staff.
--  * grant_section_rebase (assigned staff, audited): a section's current text, written on earlier research, saved again on the proposal's
--    input as a rebase version: the body and flags come from rebaseBody (src/lib/grants/writer/draft/rebase.ts), and SQL refuses any other
--    body (private.grant_writer_rebase, its twin). Ruling T10-c: a rebase of AI-derived text is AI-derived and asks the AI gate.
--  * private.grant_section_version_write (re-created, full body): takes rebaseBody's source_changed flags on a rebase, and refuses (GR101)
--    a hand edit or a model save on top of text written on other research than the proposal's (it is rebased first).
--  * A stale job (spec §10.6): a run with outcome stale, and the section's request ends stale (write_error or notes_error) with the
--    research-changed words.
-- Controller rulings (edited in place, nothing has merged this migration):
--  * T12-a: a revert of a version written on other research is rebased onto the proposal's input on the way (private.grant_writer_rebase),
--    its changed sources dropped and flagged source_changed as a rebase does (grant_section_version_save re-created).
--  * T12-b: moving the writing checks the plan. A section's source, criterion or limit key missing from the new input, or whose text
--    changed, clears the plan's confirmation and is listed in grant_proposals.plan_changed_refs for the Plan page; keys that carry keep
--    working. Limits are derived again from the new packet (T7-c). Confirming the plan clears the list (and refuses a key the input does
--    not have, GR117); building it again empties it (grant_plan_confirm and grant_plan_build re-created).
--  * T12-c: a source_changed flag stays on its sentence through later saves, staff and model alike, while the sentence's text, kind and
--    cites are unchanged; every other flag is worked out again as before. Fix round 1 (review I1): the sentence is found by its content
--    (text with single spaces, kind, cites), not its id, since a model answer numbers its sentences afresh; every match is flagged.

alter table public.grant_proposals
  -- T12-b: [{sectionId, refKey, change}] (change: changed or missing), the plan's keys the last research moves changed, until confirmed
  add column plan_changed_refs jsonb not null default '[]' check (jsonb_typeof(plan_changed_refs) = 'array');

-- ---------------------------------------------------------------- stale ends

alter table public.grant_writing_runs drop constraint grant_writing_runs_outcome_check;
alter table public.grant_writing_runs
  add constraint grant_writing_runs_outcome_check check (outcome in ('ok', 'refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused', 'stale'));
alter table public.grant_proposal_sections drop constraint grant_proposal_sections_notes_error_check;
alter table public.grant_proposal_sections
  add constraint grant_proposal_sections_notes_error_check check (notes_error in ('refused', 'bad_output', 'http_error', 'cap_reached', 'not_saved', 'failed',
                                                                                  'stale'));
alter table public.grant_proposal_sections drop constraint grant_proposal_sections_write_error_check;
alter table public.grant_proposal_sections
  add constraint grant_proposal_sections_write_error_check check (write_error in ('refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused',
                                                                                  'not_saved', 'changed', 'failed', 'edit_refused', 'stale'));

-- As 20261124100360, with the stale end's words.
-- Ends p_section_id's open write request (if it is of p_client_id and still open) with write_error p_error and write_error_reason
-- p_reason, and tells the person who asked what to do next, keyed by the section so a later round refreshes the notice. No API role
-- calls it.
create or replace function private.grant_section_write_ended(p_section_id bigint, p_client_id bigint, p_error text, p_reason text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
begin
  update public.grant_proposal_sections s set write_error = p_error, write_error_reason = p_reason, write_requested_at = null
  where s.id = p_section_id and s.client_id = p_client_id and s.write_requested_at is not null
  returning s.* into v_s;
  if not found then
    return;
  end if;
  perform private.grant_notify(v_s.client_id, array[v_s.write_requested_by],
    'Section ' || left(v_s.title, 180) || case
      when p_error = 'cap_reached' then ' could not be written: this month''s AI allowance is used up. An owner or admin can raise it.'
      when p_error = 'scope_refused' then ' was not written: this funder''s rule does not allow AI-written text, or it is not recorded yet. Write it by hand.'
      when p_error = 'stale' then ' was not written. The research changed. Take the new research to go on.'
      when p_error = 'edit_refused' and p_reason = 'criterion_unanswered'
        then ': This edit left a criterion unanswered, so it was not saved. Your text is unchanged.'
      when p_error = 'edit_refused' then ': This edit changed or added a fact, so it was not saved. Your text is unchanged.'
      else ' could not be written. Open it to try again, or write it by hand.' end,
    '/clients/' || v_s.client_id || '/grants/applications/' || (select p.application_id from public.grant_proposals p where p.id = v_s.proposal_id)
      || '/writing/sections/' || v_s.id,
    'grant_section_write:' || v_s.id);
end;
$$;
revoke execute on function private.grant_section_write_ended(bigint, bigint, text, text) from public, anon, authenticated, service_role;

-- As 20261124100360, with stale (the job found the research changed since the request, and made no call).
-- The write_section job's end without a version (service role; scopedDb passes the job's client): the run's outcome (refused, bad_output,
-- http_error, cap_reached, scope_refused, stale), not_saved for an answered run whose text was lost or refused at the save, changed for a
-- section whose text changed since the request, or edit_refused for an edit editAllowed refused, with p_reason its reason (and only
-- then). A request already over is left as it is. 22023 for any other p_error, or a reason missing, unknown or given with another end.
create or replace function public.grant_section_write_end(p_client_id bigint, p_section_id bigint, p_error text, p_reason text default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_error is null or p_error not in ('refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused', 'stale', 'not_saved', 'changed', 'edit_refused')
     or (p_error = 'edit_refused') <> (p_reason is not null)
     or p_reason not in ('cite_lost', 'fact_changed', 'fact_added', 'gap_lost', 'sentence_lost', 'criterion_unanswered') then
    raise exception 'A write request ends with a run''s outcome, not_saved, changed, or edit_refused with its reason.' using errcode = '22023';
  end if;
  perform private.grant_section_write_ended(p_section_id, p_client_id, p_error, p_reason);
end;
$$;
revoke execute on function public.grant_section_write_end(bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.grant_section_write_end(bigint, bigint, text, text) to service_role;

-- As 20261124100330, with the stale words.
-- After a request of p_user's ended in the plan: once none of their sections in it is still asked for, one notice to them (keyed by the
-- proposal, so a later round refreshes it), linking to the Plan page. No API role calls it.
create or replace function private.grant_plan_notes_told(p_proposal_id bigint, p_user uuid) returns void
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
                      where x.proposal_id = v_p.id and x.notes_requested_by = p_user and x.notes_error = 'stale')
         then 'Some plan notes for ' || left(v_title, 200) || ' were not written. The research changed. Take the new research to go on.'
         when exists (select 1 from public.grant_proposal_sections x
                      where x.proposal_id = v_p.id and x.notes_requested_by = p_user and x.notes_error is not null)
         then 'Some plan notes for ' || left(v_title, 200) || ' could not be written. Open the plan to try again, or write them by hand.'
         else 'The plan notes for ' || left(v_title, 200) || ' are ready to review.' end,
    '/clients/' || v_p.client_id || '/grants/applications/' || v_p.application_id || '/writing/plan',
    'grant_plan_notes:' || v_p.id);
end;
$$;
revoke execute on function private.grant_plan_notes_told(bigint, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the shared version write (as 20261124100350, with rebase and GR101)

-- A version of p_s (spec §5.2, §10.3, §10.4), with p_p its proposal, both locked by the caller. Ruling T10-c: the version is ai_derived
-- when p_author is 'model' or its parent p_parent_version_id (a version of this section) is ai_derived, and an ai_derived version asks
-- the AI gate (private.grant_ai_drafting_require: GR043, GR046) before anything else. Task 12: a hand edit or a model save on top of a
-- version written on other research than the proposal's is refused (GR101: the section is rebased first); a rebase moves such text, and
-- a revert copies the version it names. p_body is checked in SQL (private.grant_writer_body_valid); the flags stored are its structural
-- flags plus p_trace_flags, the number_untraced and name_untraced flags the caller's checkDraft found (and, on a rebase or a revert,
-- rebaseBody's source_changed flags), plus (T12-c) each source_changed flag of the parent, on every sentence that repeats the flagged one's
-- text, kind and cites.
-- Counts and over_limit come from SQL and the section's stored limit (a page limit is measured at export, so it
-- never sets over_limit here). Each cite of a ref of the proposal's input gets a row; each gap sentence opens a request for its need unless
-- one is open for it on this section. The section's current_version_id moves to the new version. A model body (p_author 'model') with a
-- cite that is not a ref of the input is refused (GR117) rather than flagged. GR044 for a sentence or need with a promise, odds or
-- AI-tool word; 22023 for a body or trace flags in another form. Returns the version's id and number, how many flags it holds, whether it
-- is over the limit and how many requests it opened.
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

-- ---------------------------------------------------------------- rebaseBody in SQL

-- rebaseBody (src/lib/grants/writer/draft/rebase.ts) in SQL: p_body with every ref cite removed but those whose key is a ref of both
-- p_old_input and p_new_input with the same text hash; budget cites stay. grant_section_rebase compares the body it is given with this,
-- and a revert across research (T12-a) saves it.
create function private.grant_writer_rebase(p_body jsonb, p_old_input bigint, p_new_input bigint) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('paragraphs', coalesce(jsonb_agg(jsonb_build_object('sentences', (
    select jsonb_agg(s.v || jsonb_build_object('cites', coalesce((
             select jsonb_agg(c.v order by c.n)
             from jsonb_array_elements(s.v -> 'cites') with ordinality c (v, n)
             where c.v #>> '{}' like 'budget:%'
                or exists (select 1 from public.grant_writer_refs a join public.grant_writer_refs b on b.ref_key = a.ref_key and b.text_hash = a.text_hash
                           where a.input_id = p_old_input and b.input_id = p_new_input and a.ref_key = c.v #>> '{}')), '[]'::jsonb)) order by s.n)
    from jsonb_array_elements(p.v -> 'sentences') with ordinality s (v, n))) order by p.n), '[]'::jsonb))
  from jsonb_array_elements(p_body -> 'paragraphs') with ordinality p (v, n)
$$;

-- Whether p_flags (an array) puts a source_changed flag on exactly the sentences of p_after, a rebase of p_before, that lost a cite.
create function private.grant_writer_rebase_flagged(p_before jsonb, p_after jsonb, p_flags jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select jsonb_typeof(p_flags) = 'array'
     and array(select f -> 'sentenceId' from jsonb_array_elements(case when jsonb_typeof(p_flags) = 'array' then p_flags else '[]' end) f
               where f ->> 'rule' = 'source_changed' order by 1)
         is not distinct from
         array(select o -> 'id' from jsonb_path_query(p_before, '$.paragraphs[*].sentences[*]') o
               join jsonb_path_query(p_after, '$.paragraphs[*].sentences[*]') n on n -> 'id' = o -> 'id'
               where jsonb_array_length(n -> 'cites') < jsonb_array_length(o -> 'cites') order by 1)
$$;
revoke execute on function private.grant_writer_rebase(jsonb, bigint, bigint), private.grant_writer_rebase_flagged(jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- staff saves (as 20261124100350, with the revert across research)

-- A staff version of a section (spec §5.2, §10.3, §10.4): p_action manual_edit saves p_body on top of p_parent_version_id, which must be
-- the section's current version (null for its first); revert copies the body of p_parent_version_id, a version of this section, as a new
-- number (p_body null). T12-a: a version written on other research than the proposal's comes back rebased onto it
-- (private.grant_writer_rebase), and p_trace_flags then holds rebaseBody's source_changed flags, on exactly the sentences that lost a cite.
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
    if v_s.current_version_id is distinct from p_parent_version_id then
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

-- ---------------------------------------------------------------- moving the writing onto new research

-- Moves the writing of an application onto its current input (spec §10.6) and returns that input's id; the same call again returns it
-- and changes nothing. The sections' text stays on the research it was written from until each is rebased (grant_section_rebase). T12-b:
-- every source, criterion and limit key of the plan that the new input lacks (missing) or whose text changed (changed) joins
-- plan_changed_refs, and the plan is then no longer confirmed; each limit is derived again from the new packet (T7-c; a limit it no longer
-- states is taken away). 42501 for an application whose proposal the caller does not reach (or none); 22023 off drafting or outside the
-- platform (T6-d), or for an input of other data than the proposal's (a proposal never turns from fixture to live); GR100 with no current
-- input; 55000 while a section's text or plan notes are being written (that job works from the old research: it ends first). Audited; the
-- workspace's staff are told, and that the plan needs confirming again when it does.
create function public.grant_writing_input_move(p_application_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals;
  v_input public.grant_writer_inputs;
  v_changed jsonb;
  v_limits int;
  v_cleared boolean;
  v_title text;
  v_me uuid := (select auth.uid());
begin
  select p.* into v_p from public.grant_proposals p
  where p.application_id = p_application_id and p.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'proposal not found' using errcode = '42501';
  end if;
  v_p := private.grant_plan_proposal(v_p.id); -- drafting and the platform's track; the proposal locked
  select i.* into v_input from public.grant_writer_inputs i where i.application_id = v_p.application_id and i.superseded_at is null;
  if not found then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100';
  end if;
  if v_input.id = v_p.input_id then
    return v_input.id;
  end if;
  if v_input.data_origin <> v_p.data_origin then
    raise exception 'A proposal never changes between test data and live data.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_proposal_sections s
             where s.proposal_id = v_p.id and (s.write_requested_at is not null or s.notes_requested_at is not null)) then
    raise exception 'A section is being written. Take the new research when it is ready.' using errcode = '55000';
  end if;

  -- T12-b: the plan's keys this research drops or changes, with those an earlier move listed and no confirmation has cleared since
  v_changed := coalesce((
    select jsonb_agg(c.e order by s.position, c.e ->> 'refKey')
    from (select distinct on ((a.e ->> 'sectionId')::bigint, a.e ->> 'refKey') a.e
          from (select jsonb_build_object('sectionId', s.id, 'refKey', k.key, 'change', case when n.ref_key is null then 'missing' else 'changed' end) as e,
                       0 as rank
                from public.grant_proposal_sections s
                cross join lateral unnest(s.source_ref_keys || s.criterion_ref_keys || array_remove(array[s.limit_ref_key], null)) k (key)
                left join public.grant_writer_refs n on n.input_id = v_input.id and n.ref_key = k.key
                left join public.grant_writer_refs o on o.input_id = v_p.input_id and o.ref_key = k.key
                where s.proposal_id = v_p.id and (n.ref_key is null or n.text_hash is distinct from o.text_hash)
                union all
                select l.e, 1 from jsonb_array_elements(v_p.plan_changed_refs) l (e)) a
          order by (a.e ->> 'sectionId')::bigint, a.e ->> 'refKey', a.rank) c
    join public.grant_proposal_sections s on s.id = (c.e ->> 'sectionId')::bigint and s.proposal_id = v_p.id), '[]');
  update public.grant_proposal_sections s
  set limit_kind = d.l ->> 'kind', limit_value = (d.l ->> 'value')::int, limit_ref_key = case when d.l is null then null else s.limit_ref_key end
  from (select x.id, private.grant_writer_limit(v_input.id, x.limit_ref_key) as l
        from public.grant_proposal_sections x where x.proposal_id = v_p.id and x.limit_ref_key is not null) d
  where s.id = d.id and (s.limit_kind, s.limit_value) is distinct from (d.l ->> 'kind', (d.l ->> 'value')::int);
  get diagnostics v_limits = row_count;
  v_cleared := v_p.plan_confirmed_at is not null and (v_changed <> '[]' or v_limits > 0);

  update public.grant_proposals p
  set input_id = v_input.id, plan_changed_refs = v_changed,
      plan_confirmed_by = case when v_cleared then null else p.plan_confirmed_by end,
      plan_confirmed_at = case when v_cleared then null else p.plan_confirmed_at end,
      plan_hash = case when v_cleared then null else p.plan_hash end
  where p.id = v_p.id;
  select o.title into v_title from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id where a.id = v_p.application_id;
  perform private.grant_notify(v_p.client_id,
    coalesce(nullif(private.grant_workspace_audience(v_p.workspace_id), '{}'), private.grant_admins(v_p.client_id)),
    'The writing for ' || left(v_title, 200) || ' now uses new research. Sentences whose source changed are marked.'
      || case when v_cleared then ' Some sources of the plan changed: check the plan and confirm it again.' else '' end,
    '/clients/' || v_p.client_id || '/grants/applications/' || v_p.application_id || '/writing',
    'grant_writing_input:' || v_p.id);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_writing.input_move',
    'grant_proposal', v_p.id::text, jsonb_build_object('input_id', v_p.input_id, 'confirmed', v_p.plan_confirmed_at is not null),
    jsonb_build_object('input_id', v_input.id, 'plan_changed_refs', jsonb_array_length(v_changed), 'limits', v_limits, 'confirmation_cleared', v_cleared),
    v_me);
  return v_input.id;
end;
$$;

-- ---------------------------------------------------------------- the plan after a move (as 20261124100330, with plan_changed_refs)

-- Writes the plan from p_skeleton, the Skeleton (src/lib/grants/writer/plan/skeleton.ts) the server action built from the proposal's input:
-- the sections replace the plan's (only while no section has a version), the unplaced criteria and hand checks go on the proposal, and a
-- confirmation is cleared, with the keys a research move listed (T12-b: they named the old sections). An empty skeleton writes no section
-- (confirm then says GR118). 42501 for a proposal the caller does not reach; 22023 off drafting or outside the platform (T6-d); 22023 for a
-- skeleton in another form, or a section that has text; GR117 for a key that is not a ref of the proposal's input. Audited.
create or replace function public.grant_plan_build(p_proposal_id bigint, p_skeleton jsonb) returns void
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
      plan_confirmed_by = null, plan_confirmed_at = null, plan_hash = null, plan_changed_refs = '[]'
  where p.id = v_p.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_plan.build',
    'grant_proposal', v_p.id::text, jsonb_build_object('sections', v_before, 'confirmed', v_p.plan_confirmed_at is not null),
    jsonb_build_object('sections', v_n, 'unplaced', jsonb_array_length(p_skeleton -> 'unplacedCriteria'),
                       'hand_checks', jsonb_array_length(p_skeleton -> 'handChecks')), v_me);
end;
$$;

-- Confirms the plan (spec §9.4), records its plan_hash and clears the keys a research move listed (T12-b: confirming says they were
-- checked). 42501 for a proposal the caller does not reach; 22023 off drafting or outside the platform (T6-d); GR118 when no section has a
-- source (the funder's documents name no part and no criterion); 22023 while a criterion not yet placed in a section has no note; GR117
-- while a section names a source, criterion or limit the proposal's input does not have (new research dropped it). Audited.
create or replace function public.grant_plan_confirm(p_proposal_id bigint) returns void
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
  perform private.grant_plan_refs_require(v_p.input_id,
    array(select k from public.grant_proposal_sections s,
            unnest(s.source_ref_keys || s.criterion_ref_keys || array_remove(array[s.limit_ref_key], null)) k
          where s.proposal_id = v_p.id));
  v_hash := private.grant_plan_hash(v_p.id);
  update public.grant_proposals p set plan_confirmed_by = v_me, plan_confirmed_at = now(), plan_hash = v_hash, plan_changed_refs = '[]' where p.id = v_p.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_plan.confirm',
    'grant_proposal', v_p.id::text, jsonb_build_object('plan_hash', v_p.plan_hash), jsonb_build_object('plan_hash', v_hash), v_me);
end;
$$;
revoke execute on function public.grant_plan_build(bigint, jsonb), public.grant_plan_confirm(bigint) from public, anon;
grant execute on function public.grant_plan_build(bigint, jsonb), public.grant_plan_confirm(bigint) to authenticated;

-- ---------------------------------------------------------------- rebasing a section

-- A section's current text, written on earlier research, saved on the proposal's input as a rebase version (spec §10.6): p_body and
-- p_flags are rebaseBody's (the cites that no longer hold taken out, a source_changed flag on each sentence that lost one) plus the
-- number_untraced and name_untraced flags the server action's checkDraft found against the new research. Run after
-- grant_writing_input_move, whatever the plan's confirmation. The version is AI-derived when the text was (ruling T10-c), and then asks
-- the AI gate. 42501 for a section the caller does not reach; 22023 off drafting or outside the platform, for a section with no text on
-- other research than the proposal's, a body other than the current text with those cites taken out (so a section changed meanwhile is
-- never overwritten), or source_changed flags on other sentences than those that lost a cite; GR117 for a cite outside the new research;
-- GR043 or GR046 for AI-derived text the funder's rule does not allow now; as private.grant_section_version_write otherwise. Audited.
create function public.grant_section_rebase(p_section_id bigint, p_body jsonb, p_flags jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
  v_old public.grant_section_versions;
  v_w record;
  v_me uuid := (select auth.uid());
begin
  select s.* into v_s from public.grant_proposal_sections s
  where s.id = p_section_id and s.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'section not found' using errcode = '42501';
  end if;
  v_p := private.grant_plan_proposal(v_s.proposal_id); -- reach, drafting and the platform's track; the proposal locked first, as the other writers
  select s.* into v_s from public.grant_proposal_sections s where s.id = p_section_id for update;
  select v.* into v_old from public.grant_section_versions v where v.id = v_s.current_version_id;
  if not found or v_old.input_id = v_p.input_id then
    raise exception 'This section has no text on earlier research to move.' using errcode = '22023';
  end if;
  if not private.grant_writer_body_form_ok(p_body) or jsonb_typeof(p_flags) is distinct from 'array' then
    raise exception 'This text is not in the expected form.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*].cites[*]') c
             where c #>> '{}' not like 'budget:%'
               and not exists (select 1 from public.grant_writer_refs r where r.input_id = v_p.input_id and r.ref_key = c #>> '{}')) then
    raise exception 'This source is not part of the research this text was written from.' using errcode = 'GR117';
  end if;
  if p_body <> private.grant_writer_rebase(v_old.body, v_old.input_id, v_p.input_id) or not private.grant_writer_rebase_flagged(v_old.body, p_body, p_flags) then
    raise exception 'This is not the section''s current text with its changed sources taken out. Open it again.' using errcode = '22023';
  end if;

  select * into v_w from private.grant_section_version_write(v_s, v_p, p_body, 'rebase', 'staff', null, v_old.id, p_flags, 0, v_me);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_s.client_id), v_s.client_id, 'grant_section.rebase', 'grant_section',
    v_s.id::text, jsonb_build_object('version_id', v_old.id, 'input_id', v_old.input_id),
    jsonb_build_object('version_id', v_w.o_id, 'version_no', v_w.o_no, 'input_id', v_p.input_id, 'flags', v_w.o_flags, 'over_limit', v_w.o_over,
                       'requests', v_w.o_asked), v_me);
  return v_w.o_id;
end;
$$;

revoke execute on function public.grant_writing_input_move(bigint), public.grant_section_rebase(bigint, jsonb, jsonb) from public, anon, service_role;
grant execute on function public.grant_writing_input_move(bigint), public.grant_section_rebase(bigint, jsonb, jsonb) to authenticated;
