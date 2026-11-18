-- Grant writer Phase 4 Task 13 (spec §11; ruling T10-c): "Start this section over by hand". Under a funder rule that does not allow
-- AI-written text, AI-derived text can be neither edited nor restored (GR043, GR046); the section editor offers to start it over instead: a
-- staff save of an empty body with no parent, which is hand-written (no AI-derived parent), so it asks no gate.
--  * public.grant_section_version_save (re-created, full body, as 20261120001200): a manual_edit of the empty body {"paragraphs": []} with
--    no parent saves on top of any current version. Every other manual_edit still names the section's current version as its parent
--    (40001 otherwise). Nothing is lost: every earlier version stays in the history.

-- A staff version of a section (spec §5.2, §10.3, §10.4): p_action manual_edit saves p_body on top of p_parent_version_id, which must be
-- the section's current version (null for its first); Task 13 (T10-c): an empty body with no parent starts the section over by hand, on
-- top of any current version. revert copies the body of p_parent_version_id, a version of this section, as a new number (p_body null).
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
    -- T10-c: the empty body with no parent starts the section over by hand
    if v_s.current_version_id is distinct from p_parent_version_id
       and not (p_parent_version_id is null and p_body = '{"paragraphs": []}'::jsonb) then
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
