-- Grant writer Phase 4 Task 11 (spec §11): the guided edits (improve clarity, strengthen evidence, align with criteria) run as the
-- write_section job's section_edit runs and save through grant_section_version_save_model, both of which Task 10 built for them. An edit
-- whose answer changes or drops a fact, adds one where it may not, or leaves a criterion unanswered (editAllowed,
-- src/lib/grants/writer/draft/edits.ts) saves nothing: its run is bad_output with the reason as its code.
-- Controller rulings (edited in place, nothing has merged this migration):
--  * T11-c: the request then ends with write_error edit_refused, and the reason in the new column write_error_reason, which the section
--    editor reads. A reason stands only with edit_refused: any other write of write_error clears it (a trigger), and a check holds both.
--    grant_section_write_end and private.grant_section_write_ended take the reason (both re-created: a new argument, full bodies).
--  * T11-b: the person who asked is told "This edit left a criterion unanswered, so it was not saved. Your text is unchanged." for an
--    unanswered criterion, and "This edit changed or added a fact, so it was not saved. Your text is unchanged." for every other reason.

-- ---------------------------------------------------------------- the refusal and its reason (ruling T11-c)

alter table public.grant_proposal_sections drop constraint grant_proposal_sections_write_error_check;
alter table public.grant_proposal_sections
  add constraint grant_proposal_sections_write_error_check check (write_error in ('refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused',
                                                                                  'not_saved', 'changed', 'failed', 'edit_refused')),
  add column write_error_reason text check (write_error_reason in ('cite_lost', 'fact_changed', 'fact_added', 'gap_lost', 'sentence_lost',
                                                                   'criterion_unanswered')),
  add constraint grant_proposal_sections_write_refusal_check check ((write_error is not distinct from 'edit_refused') = (write_error_reason is not null));

-- A new write_error that is not edit_refused (a new request, a saved version, another end) takes the old reason away.
create function private.grant_section_write_reason_clear() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.write_error is distinct from 'edit_refused' then
    new.write_error_reason := null;
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_section_write_reason_clear() from public, anon, authenticated, service_role;
create trigger grant_section_write_reason_clear before update of write_error on public.grant_proposal_sections
  for each row execute function private.grant_section_write_reason_clear();

-- ---------------------------------------------------------------- ending a request without a version (as 20261120001000, with the reason)

drop function public.grant_section_write_end(bigint, bigint, text);
drop function private.grant_section_write_ended(bigint, bigint, text);

-- Ends p_section_id's open write request (if it is of p_client_id and still open) with write_error p_error and write_error_reason
-- p_reason, and tells the person who asked what to do next, keyed by the section so a later round refreshes the notice. No API role
-- calls it.
create function private.grant_section_write_ended(p_section_id bigint, p_client_id bigint, p_error text, p_reason text default null) returns void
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

-- The write_section job's end without a version (service role; scopedDb passes the job's client): the run's outcome (refused, bad_output,
-- http_error, cap_reached, scope_refused), not_saved for an answered run whose text was lost or refused at the save, changed for a
-- section whose text changed since the request, or edit_refused for an edit editAllowed refused, with p_reason its reason (and only
-- then). A request already over is left as it is. 22023 for any other p_error, or a reason missing, unknown or given with another end.
create function public.grant_section_write_end(p_client_id bigint, p_section_id bigint, p_error text, p_reason text default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_error is null or p_error not in ('refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused', 'not_saved', 'changed', 'edit_refused')
     or (p_error = 'edit_refused') <> (p_reason is not null)
     or p_reason not in ('cite_lost', 'fact_changed', 'fact_added', 'gap_lost', 'sentence_lost', 'criterion_unanswered') then
    raise exception 'A write request ends with a run''s outcome, not_saved, changed, or edit_refused with its reason.' using errcode = '22023';
  end if;
  perform private.grant_section_write_ended(p_section_id, p_client_id, p_error, p_reason);
end;
$$;
revoke execute on function public.grant_section_write_end(bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.grant_section_write_end(bigint, bigint, text, text) to service_role;
