-- Grant writer Phase 4 Task 10 (spec §7.1 to §7.3, §10.2 to §10.5; contract §8.1): the model's section drafts, behind Phase 3's AI-use gate.
--  * grant_proposal_sections gains the open write request: write_requested_by and write_requested_at (set while a write_section job for
--    the section is to run, as notes_requested_* for plan notes) and write_error (how the last request ended without a version).
--  * private.grant_section_version_write: the version write both savers share (the counts, flags, cites, current version and gap
--    requests of Task 9's staff writer, moved here unchanged), so a staff and a model save keep one set of rules. grant_section_version_save
--    is re-created to call it, with its checks, refusals and audit row as before.
--  * grant_section_write_request (members who reach the workspace, audited): asks the AI gate first (GR043, GR046), so nothing is queued
--    or spent for a funder whose rule bars AI-written text or is not recorded; then one write_section job.
--  * grant_section_version_save_model (service role, the write_section job): the AI gate first (contract §8.1), GR101 on research that
--    was replaced, GR103 before the plan is confirmed, then the staff writer's rules with author_kind model, its run and its dropped count;
--    a cite outside the input is GR117 (checkDraft drops such sentences first, so this is a bug guard). The person who asked is told.
--  * grant_section_write_end (service role) and the trigger grant_writer_section_failed: a request that ends without a version (refused,
--    a bad or cut-off answer, the monthly limit, the gate, a section changed meanwhile, a job that failed for good) is closed and the
--    person who asked is told what to do next.
--  * Fix round 1 (review I1, ruling T10-c; edited in place, nothing has merged this migration): grant_section_versions gains ai_derived,
--    true for every model version and for a version whose parent (for a revert, the version it copies) is ai_derived, so a person editing
--    or restoring AI-drafted text does not make it hand-written. Only a version with no parent, or whose parent is not ai_derived, is
--    hand-written. Every save of an ai_derived version, staff or model, asks the AI gate first (GR043, GR046), so under a strict rule
--    staff may still edit or restore hand-written text only.

-- ---------------------------------------------------------------- AI-derived versions (ruling T10-c)

-- Every version before this migration is a staff version with no model ancestor, so the default fills them correctly; it is then dropped,
-- so each insert says what it is.
alter table public.grant_section_versions
  add column ai_derived boolean not null default false,
  add constraint grant_section_versions_ai_derived_check check (author_kind <> 'model' or ai_derived);
alter table public.grant_section_versions alter column ai_derived drop default;

-- ---------------------------------------------------------------- the open write request

alter table public.grant_proposal_sections
  add column write_requested_by uuid, -- no foreign key: the record outlives the account
  add column write_requested_at timestamptz, -- set while a write_section job for this section is to run
  -- a run's outcome; not_saved: an answer that was lost; changed: the section changed since the request; failed: the job ended with no
  -- run to say why
  add column write_error text check (write_error in ('refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused', 'not_saved', 'changed',
                                                     'failed'));

-- ---------------------------------------------------------------- the shared version write

-- A version of p_s (spec §5.2, §10.3, §10.4), with p_p its proposal, both locked by the caller. Ruling T10-c: the version is ai_derived
-- when p_author is 'model' or its parent p_parent_version_id (a version of this section) is ai_derived, and an ai_derived version asks
-- the AI gate (private.grant_ai_drafting_require: GR043, GR046) before anything else. p_body is checked in SQL
-- (private.grant_writer_body_valid); the flags stored are its structural flags plus p_trace_flags, the number_untraced and name_untraced
-- flags the caller's checkDraft found. Counts and over_limit come from SQL and the section's stored limit (a page limit is measured at
-- export, so it never sets over_limit here). Each cite of a ref of the proposal's input gets a row; each gap sentence opens a request for
-- its need unless one is open for it on this section. The section's current_version_id moves to the new version. A model body (p_author
-- 'model') with a cite that is not a ref of the input is refused (GR117) rather than flagged. GR044 for a sentence or need with a promise,
-- odds or AI-tool word; 22023 for a body or trace flags in another form. Returns the version's id and number, how many flags it holds,
-- whether it is over the limit and how many requests it opened.
create function private.grant_section_version_write(p_s public.grant_proposal_sections, p_p public.grant_proposals, p_body jsonb, p_action text,
                                                    p_author text, p_run_id bigint, p_parent_version_id bigint, p_trace_flags jsonb, p_dropped int,
                                                    p_by uuid, out o_id bigint, out o_no int, out o_flags int, out o_over boolean, out o_asked int)
language plpgsql set search_path = ''
as $$
declare
  v_trace jsonb := coalesce(p_trace_flags, '[]');
  v_flags jsonb;
  v_words int;
  v_chars int;
  v_ai boolean := p_author = 'model'
    or coalesce((select v.ai_derived from public.grant_section_versions v where v.id = p_parent_version_id and v.section_id = p_s.id), false);
begin
  if v_ai then
    perform private.grant_ai_drafting_require(p_p.application_id);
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
                                or f ->> 'rule' not in ('number_untraced', 'name_untraced')
                                or jsonb_typeof(f -> 'detail') <> 'string' or char_length(f ->> 'detail') not between 1 and 2000
                                or not exists (select 1 from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*].id') i where i = f -> 'sentenceId') end)
     or (select count(*) <> count(distinct (f -> 'sentenceId', f ->> 'rule')) from jsonb_array_elements(v_trace) f) then
    raise exception 'These flags are not in the expected form.' using errcode = '22023';
  end if;

  -- the flags of both halves, sentences in order and rules in checkDraft's order
  select coalesce(jsonb_agg(f.v order by o.n, array_position(array['cite_unknown', 'basis_only_cited', 'cite_missing', 'number_untraced', 'name_untraced',
                                                                    'banned_word', 'quote_too_long', 'link_only_quoted', 'gap_shape'], f.v ->> 'rule')), '[]')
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

-- ---------------------------------------------------------------- staff saves (as 20261120000900, the write moved to the shared helper)

-- A staff version of a section (spec §5.2, §10.3, §10.4): p_action manual_edit saves p_body on top of p_parent_version_id, which must be
-- the section's current version (null for its first); revert copies the body of p_parent_version_id, a version of this section, as a new
-- number (p_body null). The body is checked and written by private.grant_section_version_write: the flags stored are its structural flags
-- plus p_trace_flags, the number_untraced and name_untraced flags the server action's checkDraft found; counts, over_limit, cites, the
-- current version and gap requests as that helper says. Hand-written text calls no AI gate; a hand edit on top of an ai_derived version,
-- or a revert to one, is ai_derived too and asks the gate first (ruling T10-c). Returns the version's id. 42501 for a section the
-- caller does not reach; 22023 off drafting or outside the platform, for another action, a body or trace flags in another form, a revert
-- with a body or to another section's version; GR103 before the plan is confirmed; GR043 or GR046 for AI-derived text the funder's rule
-- does not allow now; GR044 for a sentence or need with a promise, odds or AI-tool word; 40001 when the section changed since the page
-- read it. Audited.
create or replace function public.grant_section_version_save(p_section_id bigint, p_body jsonb, p_action text, p_parent_version_id bigint,
                                                             p_trace_flags jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
  v_body jsonb := p_body;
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
    select v.body into v_body from public.grant_section_versions v where v.id = p_parent_version_id and v.section_id = v_s.id;
    if not found then
      raise exception 'Choose a version of this section.' using errcode = '22023';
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

-- ---------------------------------------------------------------- asking for a model draft

-- Asks for the model's text of a section (the screen asks the spend question of spec §7.3 first): p_action draft for a section with no
-- text yet, regenerate (or, from Task 11, an edit) for one with text. The AI gate is asked before anything else is checked, queued or
-- spent. The section is marked requested by the caller and gets one write_section job, whose payload names the section's current version
-- as the parent its text goes on top of. 42501 for a section the caller does not reach; 22023 off drafting or outside the platform (T6-d),
-- for another action, a draft of a section with text or another action on one without; GR043 or GR046 (the gate); GR103 before the plan
-- is confirmed; 55000 while a request for the section is still open. Audited. The job has no dedupe key: the open request already allows
-- one job a section, and a request made just after the last one ended must get a job of its own, not merge into the ending one.
create function public.grant_section_write_request(p_section_id bigint, p_action text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
  v_me uuid := (select auth.uid());
begin
  select s.* into v_s from public.grant_proposal_sections s
  where s.id = p_section_id and s.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'section not found' using errcode = '42501';
  end if;
  v_p := private.grant_plan_proposal(v_s.proposal_id); -- reach, drafting and the platform's track; the proposal locked
  perform private.grant_ai_drafting_require(v_p.application_id); -- GR043, GR046: before anything is queued or spent
  if v_p.plan_confirmed_at is null then
    raise exception 'Confirm the application plan before writing sections.' using errcode = 'GR103';
  end if;
  select s.* into v_s from public.grant_proposal_sections s where s.id = p_section_id for update;
  if p_action is null or p_action not in ('draft', 'regenerate', 'improve_clarity', 'strengthen_evidence', 'align_criteria')
     or (p_action = 'draft') <> (v_s.current_version_id is null) then
    raise exception 'Draft a section that has no text yet; regenerate or edit one that has text.' using errcode = '22023';
  end if;
  if v_s.write_requested_at is not null then
    raise exception 'This section is being written. It appears here when it is ready.' using errcode = '55000';
  end if;

  update public.grant_proposal_sections s set write_requested_by = v_me, write_requested_at = now(), write_error = null where s.id = v_s.id;
  perform private.grant_job_enqueue('write_section',
    jsonb_build_object('proposalId', v_p.id, 'sectionId', v_s.id, 'action', p_action, 'parentVersionId', v_s.current_version_id),
    v_s.client_id, null, null);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_s.client_id), v_s.client_id, 'grant_section.write_request',
    'grant_section', v_s.id::text, null, jsonb_build_object('action', p_action, 'parent_version_id', v_s.current_version_id), v_me);
end;
$$;
revoke execute on function public.grant_section_write_request(bigint, text) from public, anon, service_role;
grant execute on function public.grant_section_write_request(bigint, text) to authenticated;

-- ---------------------------------------------------------------- ending a request without a version

-- Ends p_section_id's open write request (if it is of p_client_id and still open) with write_error p_error, and tells the person who asked
-- what to do next, keyed by the section so a later round refreshes the notice. No API role calls it.
create function private.grant_section_write_ended(p_section_id bigint, p_client_id bigint, p_error text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
begin
  update public.grant_proposal_sections s set write_error = p_error, write_requested_at = null
  where s.id = p_section_id and s.client_id = p_client_id and s.write_requested_at is not null
  returning s.* into v_s;
  if not found then
    return;
  end if;
  perform private.grant_notify(v_s.client_id, array[v_s.write_requested_by],
    'Section ' || left(v_s.title, 180) || case p_error
      when 'cap_reached' then ' could not be written: this month''s AI allowance is used up. An owner or admin can raise it.'
      when 'scope_refused' then ' was not written: this funder''s rule does not allow AI-written text, or it is not recorded yet. Write it by hand.'
      else ' could not be written. Open it to try again, or write it by hand.' end,
    '/clients/' || v_s.client_id || '/grants/applications/' || (select p.application_id from public.grant_proposals p where p.id = v_s.proposal_id)
      || '/writing/sections/' || v_s.id,
    'grant_section_write:' || v_s.id);
end;
$$;
revoke execute on function private.grant_section_write_ended(bigint, bigint, text) from public, anon, authenticated, service_role;

-- The write_section job's end without a version (service role; scopedDb passes the job's client): the run's outcome (refused, bad_output,
-- http_error, cap_reached, scope_refused), not_saved for an answered run whose text was lost or refused at the save, or changed for a
-- section whose text changed since the request. A request already over is left as it is. 22023 for any other p_error.
create function public.grant_section_write_end(p_client_id bigint, p_section_id bigint, p_error text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_error is null or p_error not in ('refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused', 'not_saved', 'changed') then
    raise exception 'A write request ends with a run''s outcome, not_saved or changed.' using errcode = '22023';
  end if;
  perform private.grant_section_write_ended(p_section_id, p_client_id, p_error);
end;
$$;
revoke execute on function public.grant_section_write_end(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.grant_section_write_end(bigint, bigint, text) to service_role;

-- As grant_writer_outline_failed (Task 6 fix round 1, I1; extract-document.ts T7-m): a write_section job that ends failed (a refusal before
-- any end, such as GR100 for an input that does not parse; its last try, whatever failed; a lock that ran out on its last try,
-- lock_expired, where no handler runs) ends its section's request if it is still open and was opened no later than the job was queued (so
-- an older job never ends a newer request): write_error failed, the requester told. Best effort: it never stops the job's own end.
create function private.grant_writer_section_failed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.payload ->> 'sectionId' ~ '^[1-9][0-9]{0,17}$'
     and exists (select 1 from public.grant_proposal_sections s
                 where s.id = (new.payload ->> 'sectionId')::bigint and s.write_requested_at <= new.created_at) then
    perform private.grant_section_write_ended((new.payload ->> 'sectionId')::bigint, new.client_id, 'failed');
  end if;
  return null;
exception when others then
  return null;
end;
$$;
revoke execute on function private.grant_writer_section_failed() from public, anon, authenticated, service_role;
create trigger grant_writer_section_failed after update of status on public.grant_jobs
  for each row when (new.kind = 'write_section' and new.status = 'failed' and old.status is distinct from 'failed')
  execute function private.grant_writer_section_failed();

-- ---------------------------------------------------------------- the model's save

-- A model version of a section (spec §10.5; contract §8.1), saved by the write_section job after checkDraft dropped every sentence that
-- failed a rule (p_dropped of them). The AI gate is asked first (private.grant_ai_drafting_require: GR043, GR046), so a rule recorded
-- after the request still binds. GR101 when the proposal's input was replaced by newer research; GR103 before the plan is confirmed; 22023
-- off drafting or outside the platform, for an action that is not the model's, a dropped count below 0, or a run that is not an answered
-- run of this section of the action's workflow (section_write for a draft or a new draft, section_edit for an edit) or already holds a
-- version; 40001 when the section's current version is not p_parent_version_id (it changed while the job ran). Then the staff writer's
-- rules (private.grant_section_version_write) with author_kind model, the run and the dropped count, created_by the person who asked; a
-- cite outside the input is GR117. The request is over and the person who asked is told "Section <title> is ready to review.", with the
-- dropped line when any sentence was removed. P0002 for a section that is gone.
create function public.grant_section_version_save_model(p_section_id bigint, p_body jsonb, p_action text, p_run_id bigint, p_parent_version_id bigint,
                                                        p_trace_flags jsonb, p_dropped int) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
  v_app jsonb;
  v_w record;
begin
  select s.* into v_s from public.grant_proposal_sections s where s.id = p_section_id;
  if not found then
    raise exception 'section not found' using errcode = 'P0002';
  end if;
  select p.* into v_p from public.grant_proposals p where p.id = v_s.proposal_id for update;
  perform private.grant_ai_drafting_require(v_p.application_id);
  if exists (select 1 from public.grant_writer_inputs i where i.id = v_p.input_id and i.superseded_at is not null) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101';
  end if;
  if v_p.plan_confirmed_at is null then
    raise exception 'Confirm the application plan before writing sections.' using errcode = 'GR103';
  end if;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v_p.application_id;
  if v_app ->> 'prep_track' = 'outside' or v_app ->> 'stage' is distinct from 'drafting' then
    raise exception 'Sections are written only while the application is at drafting, on the platform.' using errcode = '22023';
  end if;
  select s.* into v_s from public.grant_proposal_sections s where s.id = p_section_id for update;

  if p_action is null or p_action not in ('draft', 'regenerate', 'improve_clarity', 'strengthen_evidence', 'align_criteria') then
    raise exception 'The model saves a draft, a new draft or an edit.' using errcode = '22023';
  end if;
  if v_s.current_version_id is distinct from p_parent_version_id then
    raise exception 'This section changed while it was being written.' using errcode = '40001';
  end if;
  if coalesce(p_dropped, -1) < 0
     or not exists (select 1 from public.grant_writing_runs r
                    where r.id = p_run_id and r.workspace_id = v_s.workspace_id and r.section_id = v_s.id and r.outcome = 'ok'
                      and r.workflow = case when p_action in ('draft', 'regenerate') then 'section_write' else 'section_edit' end)
     or exists (select 1 from public.grant_section_versions v where v.workspace_id = v_s.workspace_id and v.run_id = p_run_id) then
    raise exception 'This is not an answered writing run of this section, or its text is saved already.' using errcode = '22023';
  end if;

  select * into v_w from private.grant_section_version_write(v_s, v_p, p_body, p_action, 'model', p_run_id, p_parent_version_id, p_trace_flags,
                                                             p_dropped, v_s.write_requested_by);
  update public.grant_proposal_sections s set write_requested_at = null, write_error = null where s.id = v_s.id;
  perform private.grant_notify(v_s.client_id, array[v_s.write_requested_by],
    'Section ' || left(v_s.title, 180) || ' is ready to review.' || case
      when p_dropped = 1 then ' 1 sentence was removed because it could not be traced to a source.'
      when p_dropped > 1 then ' ' || p_dropped || ' sentences were removed because they could not be traced to a source.'
      else '' end,
    '/clients/' || v_s.client_id || '/grants/applications/' || v_p.application_id || '/writing/sections/' || v_s.id,
    'grant_section_write:' || v_s.id);
  return v_w.o_id;
end;
$$;
revoke execute on function public.grant_section_version_save_model(bigint, jsonb, text, bigint, bigint, jsonb, int) from public, anon, authenticated;
grant execute on function public.grant_section_version_save_model(bigint, jsonb, text, bigint, bigint, jsonb, int) to service_role;
