-- Grant writer Phase 4 Task 11 (spec §11): the guided edits (improve clarity, strengthen evidence, align with criteria) run as the
-- write_section job's section_edit runs and save through grant_section_version_save_model, both of which Task 10 built for them. An edit
-- whose answer changes or adds a fact (editAllowed, src/lib/grants/writer/draft/edits.ts) saves nothing: its run is bad_output with the
-- refusal's reason as its code, and the request ends bad_output. The person who asked is then told the edit's own words, so
-- private.grant_section_write_ended is re-created (its full body; as 20261120001000 otherwise) to tell an edit refusal from any other
-- bad answer by the section's last run, which is the ending request's own (the job records its run before it ends the request).

create or replace function private.grant_section_write_ended(p_section_id bigint, p_client_id bigint, p_error text) returns void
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
    'Section ' || left(v_s.title, 180) || case
      when p_error = 'cap_reached' then ' could not be written: this month''s AI allowance is used up. An owner or admin can raise it.'
      when p_error = 'scope_refused' then ' was not written: this funder''s rule does not allow AI-written text, or it is not recorded yet. Write it by hand.'
      when p_error = 'bad_output' and exists (
        select 1 from public.grant_writing_runs r
        where r.id = (select max(l.id) from public.grant_writing_runs l where l.workspace_id = v_s.workspace_id and l.section_id = v_s.id)
          and r.workflow = 'section_edit'
          and r.error_code in ('cite_lost', 'fact_changed', 'fact_added', 'gap_lost', 'sentence_lost', 'criterion_unanswered'))
        then ': This edit changed or added a fact, so it was not saved. Your text is unchanged.'
      else ' could not be written. Open it to try again, or write it by hand.' end,
    '/clients/' || v_s.client_id || '/grants/applications/' || (select p.application_id from public.grant_proposals p where p.id = v_s.proposal_id)
      || '/writing/sections/' || v_s.id,
    'grant_section_write:' || v_s.id);
end;
$$;
revoke execute on function private.grant_section_write_ended(bigint, bigint, text) from public, anon, authenticated, service_role;
