-- Grant writer Phase 4 Task FW-f (WL2: all 16 plan-note calls of a real brief came back HTTP 400, and only the code AI_HTTP_400 was kept, so
-- the reason could not be read): a writer run keeps why its call failed.
--  * grant_writing_runs.error_type and error_message: the API error's own type and message, or the SDK's error name and message when no
--    answer came back; null when the call did not fail on the API (an answer, a refusal, an unreadable answer, a stop before any call).
--    The writer jobs scrub the message before it is written (src/lib/ai/error-detail.ts): no key, no header value, no text of the
--    request. Read as the rest of the run: by the owners and admins of the client's agency only (the table's select policy, unchanged).
--  * grant_writing_run_add takes the two keys; everything else as 20261120001700. Nullable with no default, so adding them rewrites nothing.

alter table public.grant_writing_runs
  add column error_type text check (char_length(error_type) between 1 and 100),
  add column error_message text check (char_length(error_message) between 1 and 500);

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
