-- Grant writer Phase 4 Task 1 (spec §5.5, §7.4; contract §11; rulings T1-a, T1-b): the closed lists that gain the writer's values, and
-- the writing runs.
--  * grant_jobs.kind: every value it holds when this runs, plus the writer's four kinds.
--  * grant_documents.kind: every value it holds when this runs, plus platform_export, the stored client package (Phase 5 C-6). It is not
--    on the upload form's list (GRANT_DOC_KINDS, T1-a).
--  * grant_writing_runs: one row per Phase 4 model call (or the stop before one), read by the owners and admins of the client's agency
--    only, as grant_ai_runs after fix wave C. proposal_id, section_id and review_id are plain columns until Tasks 4, 6 and 17 make their
--    tables and add the keys. Only grant_writing_run_add (service role) writes.

-- ---------------------------------------------------------------- the closed lists

-- A union of what stands, not a literal list (T1-b): values Phase 3 adds later (watch_page, reviewer_feedback) come in its own migrations,
-- which sort before this one, so they are kept and never dropped. The values are read from the check's definition, in its order, then
-- Phase 4's are appended; a check that reads as no values stops the migration rather than leave an empty list.
do $$
declare
  r record;
  v_def text;
  v_list text;
begin
  for r in select * from (values
      ('grant_jobs', 'grant_jobs_kind_check', array['write_outline', 'write_section', 'build_budget', 'review_proposal']),
      ('grant_documents', 'grant_documents_kind_check', array['platform_export'])) t (tbl, con, added)
  loop
    select pg_get_constraintdef(c.oid) into v_def
    from pg_constraint c where c.conrelid = ('public.' || r.tbl)::regclass and c.conname = r.con;
    if not exists (select 1 from regexp_matches(coalesce(v_def, ''), '''([^'']+)''', 'g')) then
      raise exception 'no values read from %', r.con;
    end if;
    select string_agg(quote_literal(x.v), ', ' order by x.n) into v_list
    from (select u.v, min(u.n) as n
          from (select m.a[1] as v, m.n from regexp_matches(v_def, '''([^'']+)''', 'g') with ordinality as m (a, n)
                union all
                select a.v, 1000 + a.n from unnest(r.added) with ordinality as a (v, n)) u
          group by u.v) x;
    execute format('alter table public.%I drop constraint %I', r.tbl, r.con);
    execute format('alter table public.%I add constraint %I check (kind in (%s))', r.tbl, r.con, v_list);
  end loop;
end $$;

-- ---------------------------------------------------------------- the runs

create table public.grant_writing_runs (
  id bigint generated always as identity primary key,
  client_id bigint not null, -- the account that pays (one monthly AI limit, P3 §6.7)
  workspace_id bigint not null,
  application_id bigint,
  proposal_id bigint, -- Task 4 adds the key
  section_id bigint, -- Task 6
  review_id bigint, -- Task 17
  workflow text not null check (workflow in ('plan', 'section_write', 'section_edit', 'budget', 'review')),
  prompt_version text check (char_length(prompt_version) <= 60),
  model text check (char_length(model) <= 100), -- null when no call was made (cap_reached)
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  cost_microcents bigint not null default 0 check (cost_microcents >= 0),
  outcome text not null check (outcome in ('ok', 'refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused')),
  error_code text check (char_length(error_code) <= 40),
  dropped int not null default 0 check (dropped >= 0), -- sentences removed because they could not be traced to a source
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- R1: a run names only an application of its own workspace
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade
);
create index grant_writing_runs_client_workspace_idx on public.grant_writing_runs (client_id, workspace_id);
create index grant_writing_runs_workspace_application_idx on public.grant_writing_runs (workspace_id, application_id);

create trigger set_updated_at before update on public.grant_writing_runs
  for each row execute function private.set_updated_at();

alter table public.grant_writing_runs enable row level security;
revoke all on public.grant_writing_runs from public, anon, authenticated, service_role;
grant select on public.grant_writing_runs to authenticated, service_role;
create policy grant_writing_runs_select on public.grant_writing_runs for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())) and client_id in (select private.admin_client_ids()));
-- No write policy and no write grant: grant_writing_run_add (security definer) writes.

-- One run: p is {client_id, workspace_id, workflow, outcome, and any of application_id, proposal_id, section_id, review_id, prompt_version,
-- model, input_tokens, output_tokens, cost_microcents, error_code, dropped}; a missing count is 0. Returns its id. 22023 for anything but an
-- object or for an unknown key (a misspelt cost would be lost); 23503 for a workspace not of that client or an application not of
-- that workspace; 23514 as the table's checks.
create function public.grant_writing_run_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'a run is a JSON object' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p) k
             where k not in ('client_id', 'workspace_id', 'application_id', 'proposal_id', 'section_id', 'review_id', 'workflow', 'prompt_version',
                             'model', 'input_tokens', 'output_tokens', 'cost_microcents', 'outcome', 'error_code', 'dropped')) then
    raise exception 'unknown key in a writing run' using errcode = '22023';
  end if;

  insert into public.grant_writing_runs (client_id, workspace_id, application_id, proposal_id, section_id, review_id, workflow, prompt_version,
                                         model, input_tokens, output_tokens, cost_microcents, outcome, error_code, dropped)
  select r.client_id, r.workspace_id, r.application_id, r.proposal_id, r.section_id, r.review_id, r.workflow, r.prompt_version, r.model,
         coalesce(r.input_tokens, 0), coalesce(r.output_tokens, 0), coalesce(r.cost_microcents, 0), r.outcome, r.error_code, coalesce(r.dropped, 0)
  from jsonb_to_record(p) as r (client_id bigint, workspace_id bigint, application_id bigint, proposal_id bigint, section_id bigint, review_id bigint,
                                workflow text, prompt_version text, model text, input_tokens bigint, output_tokens bigint, cost_microcents bigint,
                                outcome text, error_code text, dropped int)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.grant_writing_run_add(jsonb) from public, anon, authenticated;
grant execute on function public.grant_writing_run_add(jsonb) to service_role;
