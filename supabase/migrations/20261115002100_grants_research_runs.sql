-- Grant intelligence Phase 3 Task 21 (spec §4.5, §6.6, §6.7): the research cache and the research runs.
--  * grant_research_runs: one row per Phase 3 model call (or the stop before one at the monthly AI limit): the workflow, the model, tokens,
--    cost, outcome and code, and how many claims were dropped. client_id is the account that pays; workspace_id is required for a
--    strategy_brief and forbidden for the three public workflows (a public step takes no customer data). Owners and admins of the client's
--    agency read the rows, as grant_ai_runs after fix wave C; a run that names a grant also needs that grant to be visible (private grants
--    stay private). Only grant_research_run_add writes.
--  * grant_research_cache: the model's output for a public step, by cache key. No privilege and no policy: only the two definers below reach
--    it, and only the service role calls them. brief_id stays a plain column: the briefs' task adds its foreign key.

create table public.grant_research_runs (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  workspace_id bigint,
  workflow text not null check (workflow in ('source_extract', 'support_check', 'profile_infer', 'strategy_brief')),
  step text not null check (char_length(step) between 1 and 40),
  prompt_version text not null check (char_length(prompt_version) between 1 and 60),
  source_hash text check (char_length(source_hash) <= 128),
  opportunity_id bigint references public.grant_opportunities (id) on delete set null,
  application_id bigint references public.grant_applications (id) on delete set null,
  brief_id bigint, -- the briefs' task adds the foreign key
  model text check (char_length(model) <= 100), -- null when no call was made (cap_reached)
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  cost_microcents bigint not null default 0 check (cost_microcents >= 0),
  outcome text not null check (outcome in ('ok', 'refused', 'bad_output', 'http_error', 'cap_reached')),
  error_code text check (char_length(error_code) <= 40),
  dropped_unsupported int not null default 0 check (dropped_unsupported >= 0),
  dropped_unclear int not null default 0 check (dropped_unclear >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_research_runs_workspace_check check ((workflow = 'strategy_brief') = (workspace_id is not null)),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade
);
create index grant_research_runs_client_created_idx on public.grant_research_runs (client_id, created_at);
create index grant_research_runs_workspace_idx on public.grant_research_runs (client_id, workspace_id);
create index grant_research_runs_opportunity_idx on public.grant_research_runs (opportunity_id);
create index grant_research_runs_application_idx on public.grant_research_runs (application_id);

create trigger set_updated_at before update on public.grant_research_runs
  for each row execute function private.set_updated_at();

alter table public.grant_research_runs enable row level security;
revoke all on public.grant_research_runs from public, anon, authenticated, service_role;
grant select on public.grant_research_runs to authenticated, service_role;
create policy grant_research_runs_select on public.grant_research_runs for select to authenticated
  using (client_id in (select private.admin_client_ids())
         and (opportunity_id is null or exists (select 1 from public.grant_opportunities o where o.id = opportunity_id)));

create table public.grant_research_cache (
  id bigint generated always as identity primary key,
  cache_key text not null unique check (char_length(cache_key) between 1 and 128),
  step text not null check (step in ('extract', 'support', 'infer')),
  output jsonb not null,
  research_run_id bigint references public.grant_research_runs (id) on delete set null,
  hits int not null default 0 check (hits >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index grant_research_cache_run_idx on public.grant_research_cache (research_run_id);

create trigger set_updated_at before update on public.grant_research_cache
  for each row execute function private.set_updated_at();

alter table public.grant_research_cache enable row level security;
revoke all on public.grant_research_cache from public, anon, authenticated, service_role;
-- No grant and no policy: grant_research_cache_get and grant_research_cache_put (security definer) are the only way in.

-- ---------------------------------------------------------------- the writers (service role only, ruling P7)

-- One run. p holds the table's columns by name; the table's own checks refuse the rest (23514 a workflow, an outcome or a workspace that
-- does not fit; 23503 a workspace of another client account). Returns the new id.
create function public.grant_research_run_add(p jsonb) returns bigint
language sql security definer set search_path = ''
as $$
  insert into public.grant_research_runs (client_id, workspace_id, workflow, step, prompt_version, source_hash, opportunity_id, application_id,
                                          brief_id, model, input_tokens, output_tokens, cost_microcents, outcome, error_code,
                                          dropped_unsupported, dropped_unclear)
  values ((p ->> 'client_id')::bigint, (p ->> 'workspace_id')::bigint, p ->> 'workflow', p ->> 'step', p ->> 'prompt_version', p ->> 'source_hash',
          (p ->> 'opportunity_id')::bigint, (p ->> 'application_id')::bigint, (p ->> 'brief_id')::bigint, p ->> 'model',
          coalesce((p ->> 'input_tokens')::bigint, 0), coalesce((p ->> 'output_tokens')::bigint, 0), coalesce((p ->> 'cost_microcents')::bigint, 0),
          p ->> 'outcome', p ->> 'error_code', coalesce((p ->> 'dropped_unsupported')::int, 0), coalesce((p ->> 'dropped_unclear')::int, 0))
  returning id;
$$;

-- The stored output of a key, or null on a miss; a hit adds one to hits.
create function public.grant_research_cache_get(p_key text) returns jsonb
language sql security definer set search_path = ''
as $$
  update public.grant_research_cache c set hits = c.hits + 1 where c.cache_key = p_key returning c.output;
$$;

-- Stores an output under a key. A key already stored keeps its first output (two workers may race to the same answer).
create function public.grant_research_cache_put(p_key text, p_step text, p_output jsonb, p_run_id bigint) returns void
language sql security definer set search_path = ''
as $$
  insert into public.grant_research_cache (cache_key, step, output, research_run_id) values (p_key, p_step, p_output, p_run_id)
  on conflict (cache_key) do nothing;
$$;

revoke execute on function public.grant_research_run_add(jsonb), public.grant_research_cache_get(text),
  public.grant_research_cache_put(text, text, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.grant_research_run_add(jsonb), public.grant_research_cache_get(text),
  public.grant_research_cache_put(text, text, jsonb, bigint) to service_role;
