-- Grant writer Phase 4 Task FW-f (WL2: all 16 plan-note calls of a real brief came back HTTP 400, and only the code AI_HTTP_400 was kept, so
-- the reason could not be read): a writer run keeps why its call failed, and a request refused for its size says so.
--  * grant_writing_runs.error_type and error_message: the API error's own type and message, read from the API's answer; for an SDK failure
--    with no such answer, a fixed name and no message; null when the call did not fail on the API (an answer, a refusal, an unreadable
--    answer, a stop before any call). The writer jobs scrub the message before it is written (src/lib/ai/error-detail.ts): no part of the
--    request, no credential, header, cookie, email address, phone or ID number. Read as the rest of the run: by the owners and admins of
--    the client's agency only (the table's select policy, unchanged).
--  * grant_writing_run_add takes the two keys; everything else as 20261120001700. Nullable with no default, so adding them rewrites nothing.
--  * Fix round 1 (ruling FW-f-d): a writer job refused before any call because its input is larger than the model can take
--    (input_too_large, GRANT_WRITER_INPUT_MAX) ends its request as too_large, and its requester is told so in one sentence, never to try
--    again: the job-failed triggers of the plan notes, a section and a budget pass too_large for that code, the three request columns take
--    the value, and the four notices (the review's from the round's error) gain its words. Each function is its latest definition
--    (20261120000600, 20261120001000, 20261120001200, 20261120001500, 20261120001700) with only that branch added.
-- Fix round 1 edits this file in place, so every statement may run again on a database that has its first form.

alter table public.grant_writing_runs
  add column if not exists error_type text check (char_length(error_type) between 1 and 100),
  add column if not exists error_message text check (char_length(error_message) between 1 and 500);

-- As 20261120001700 (its comment in 20261120000100), and it takes error_type and error_message.
create or replace function public.grant_writing_run_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'a run is a JSON object' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p) k
             where k not in ('client_id', 'workspace_id', 'application_id', 'proposal_id', 'section_id', 'review_id', 'criterion_ref_key', 'workflow',
                             'prompt_version', 'model', 'input_tokens', 'output_tokens', 'cost_microcents', 'outcome', 'error_code', 'error_type',
                             'error_message', 'dropped')) then
    raise exception 'unknown key in a writing run' using errcode = '22023';
  end if;

  insert into public.grant_writing_runs (client_id, workspace_id, application_id, proposal_id, section_id, review_id, criterion_ref_key, workflow,
                                         prompt_version, model, input_tokens, output_tokens, cost_microcents, outcome, error_code, error_type,
                                         error_message, dropped)
  select r.client_id, r.workspace_id, r.application_id, r.proposal_id, r.section_id, r.review_id, r.criterion_ref_key, r.workflow, r.prompt_version,
         r.model, coalesce(r.input_tokens, 0), coalesce(r.output_tokens, 0), coalesce(r.cost_microcents, 0), r.outcome, r.error_code, r.error_type,
         r.error_message, coalesce(r.dropped, 0)
  from jsonb_to_record(p) as r (client_id bigint, workspace_id bigint, application_id bigint, proposal_id bigint, section_id bigint, review_id bigint,
                                criterion_ref_key text, workflow text, prompt_version text, model text, input_tokens bigint, output_tokens bigint,
                                cost_microcents bigint, outcome text, error_code text, error_type text, error_message text, dropped int)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.grant_writing_run_add(jsonb) from public, anon, authenticated;
grant execute on function public.grant_writing_run_add(jsonb) to service_role;

-- ---------------------------------------------------------------- FW-f-d: too_large, the request's end for input_too_large

alter table public.grant_proposal_sections drop constraint if exists grant_proposal_sections_notes_error_check;
alter table public.grant_proposal_sections
  add constraint grant_proposal_sections_notes_error_check check (notes_error in ('refused', 'bad_output', 'http_error', 'cap_reached', 'not_saved', 'failed',
                                                                                  'stale', 'too_large'));
alter table public.grant_proposal_sections drop constraint if exists grant_proposal_sections_write_error_check;
alter table public.grant_proposal_sections
  add constraint grant_proposal_sections_write_error_check check (write_error in ('refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused',
                                                                                  'not_saved', 'changed', 'failed', 'edit_refused', 'stale', 'too_large'));
alter table public.grant_budgets drop constraint if exists grant_budgets_proposal_error_check;
alter table public.grant_budgets
  add constraint grant_budgets_proposal_error_check check (proposal_error in ('refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused', 'stale',
                                                                             'not_saved', 'changed', 'failed', 'too_large'));

-- As 20261120000600, with too_large for a job that ended input_too_large.
create or replace function private.grant_writer_outline_failed() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
begin
  if new.payload ->> 'sectionId' ~ '^[1-9][0-9]{0,17}$' then
    update public.grant_proposal_sections s
    set notes_error = case when new.last_error_code = 'input_too_large' then 'too_large' else 'failed' end, notes_requested_at = null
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

-- As 20261120001200, with the words for notes too large to ask for (the title cut shorter, so the notice keeps its 300 characters).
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
                      where x.proposal_id = v_p.id and x.notes_requested_by = p_user and x.notes_error = 'too_large')
         then 'Some plan notes for ' || left(v_title, 120)
              || ' were not written: the research for a section is too large to send in one piece, and its notes can be written by hand.'
         when exists (select 1 from public.grant_proposal_sections x
                      where x.proposal_id = v_p.id and x.notes_requested_by = p_user and x.notes_error is not null)
         then 'Some plan notes for ' || left(v_title, 200) || ' could not be written. Open the plan to try again, or write them by hand.'
         else 'The plan notes for ' || left(v_title, 200) || ' are ready to review.' end,
    '/clients/' || v_p.client_id || '/grants/applications/' || v_p.application_id || '/writing/plan',
    'grant_plan_notes:' || v_p.id);
end;
$$;
revoke execute on function private.grant_plan_notes_told(bigint, uuid) from public, anon, authenticated, service_role;

-- As 20261120001000, with too_large for a job that ended input_too_large.
create or replace function private.grant_writer_section_failed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.payload ->> 'sectionId' ~ '^[1-9][0-9]{0,17}$'
     and exists (select 1 from public.grant_proposal_sections s
                 where s.id = (new.payload ->> 'sectionId')::bigint and s.write_requested_at <= new.created_at) then
    perform private.grant_section_write_ended((new.payload ->> 'sectionId')::bigint, new.client_id,
                                              case when new.last_error_code = 'input_too_large' then 'too_large' else 'failed' end);
  end if;
  return null;
exception when others then
  return null;
end;
$$;
revoke execute on function private.grant_writer_section_failed() from public, anon, authenticated, service_role;

-- As 20261120001200, with the words for too_large (the title cut shorter, so the notice keeps its 300 characters).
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
    'Section ' || left(v_s.title, case when p_error = 'too_large' then 140 else 180 end) || case
      when p_error = 'cap_reached' then ' could not be written: this month''s AI allowance is used up. An owner or admin can raise it.'
      when p_error = 'scope_refused' then ' was not written: this funder''s rule does not allow AI-written text, or it is not recorded yet. Write it by hand.'
      when p_error = 'stale' then ' was not written. The research changed. Take the new research to go on.'
      when p_error = 'too_large' then ' was not written: the research for this section is too large to send in one piece, and its text can be written by hand.'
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

-- As 20261120001500, with too_large for a job that ended input_too_large.
create or replace function private.grant_writer_budget_failed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.payload ->> 'budgetId' ~ '^[1-9][0-9]{0,17}$'
     and exists (select 1 from public.grant_budgets b
                 where b.id = (new.payload ->> 'budgetId')::bigint and b.proposal_requested_at <= new.created_at) then
    perform private.grant_budget_proposal_ended((new.payload ->> 'budgetId')::bigint, new.client_id,
                                                case when new.last_error_code = 'input_too_large' then 'too_large' else 'failed' end);
  end if;
  return null;
exception when others then
  return null;
end;
$$;
revoke execute on function private.grant_writer_budget_failed() from public, anon, authenticated, service_role;

-- As 20261120001500, with the words for too_large.
create or replace function private.grant_budget_proposal_ended(p_budget_id bigint, p_client_id bigint, p_error text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_b public.grant_budgets;
begin
  update public.grant_budgets b set proposal_error = p_error, proposal_requested_at = null
  where b.id = p_budget_id and b.client_id = p_client_id and b.proposal_requested_at is not null
  returning b.* into v_b;
  if not found then
    return;
  end if;
  perform private.grant_notify(v_b.client_id, array[v_b.proposal_requested_by],
    case p_error
      when 'cap_reached' then 'A budget structure could not be proposed: this month''s AI allowance is used up. An owner or admin can raise it.'
      when 'scope_refused' then 'A budget structure was not proposed: this funder''s rule does not allow AI-written text, or it is not recorded yet. Add the lines by hand.'
      when 'too_large' then 'A budget structure was not proposed: the research for this budget is too large to send in one piece, and its lines can be added by hand.'
      else 'A budget structure could not be proposed. Open the budget to try again, or add the lines by hand.' end,
    '/clients/' || v_b.client_id || '/grants/applications/' || (select p.application_id from public.grant_proposals p where p.id = v_b.proposal_id)
      || '/writing/budget',
    'grant_budget_proposal:' || v_b.id);
end;
$$;
revoke execute on function private.grant_budget_proposal_ended(bigint, bigint, text) from public, anon, authenticated, service_role;

-- As 20261120001700, with the words for a round that failed input_too_large.
create or replace function private.grant_review_ended(p_review_id bigint, p_client_id bigint, p_error text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_r public.grant_reviews;
  v_code text := coalesce(nullif(left(regexp_replace(coalesce(p_error, ''), '[^A-Za-z0-9_]', '', 'g'), 40), ''), 'failed');
begin
  update public.grant_reviews x set status = 'failed', error = v_code
  where x.id = p_review_id and x.client_id = p_client_id and x.status = 'running'
  returning x.* into v_r;
  if not found then
    return;
  end if;
  perform private.grant_notify(v_r.client_id,
    array[v_r.requested_by] || case when v_code = 'cap_reached' then private.grant_admins(v_r.client_id) else '{}'::uuid[] end,
    'Review round ' || v_r.round_no || case v_code
      when 'cap_reached' then ' could not be finished: this month''s AI allowance is used up. An owner or admin can raise it.'
      when 'stale' then ' stopped. The research changed. Take the new research to go on.'
      when 'input_too_large'
        then ' was not finished: the research and text for one criterion are too large to send in one piece, and a person can judge that criterion by reading it.'
      else ' could not be finished. Ask for a new review.' end,
    '/clients/' || v_r.client_id || '/grants/applications/' || (select x.application_id from public.grant_proposals x where x.id = v_r.proposal_id)
      || '/writing/review',
    'grant_review:' || v_r.proposal_id);
end;
$$;
revoke execute on function private.grant_review_ended(bigint, bigint, text) from public, anon, authenticated, service_role;
