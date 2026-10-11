-- Automation engine Task 75: the counts per path of an A/B split, for the step card ("Path A (50%): 52 · Path B (50%): 48 in the last 30
-- days"). Security invoker, so a member reads only what the select policy of enrollment_events already lets them read (accessible
-- clients, MFA done). Test runs never count. EN13: re-stamped before the engine merges, like the other engine migrations.

-- Per path of one split of the workflow, over the last 30 days of run history: the runs that took it. A run that comes round a split twice
-- (a go back) counts once, as the step counts do. Only the executor's split lines count: a branch line with the `split` mark and a path
-- number (an if/else's line has neither, and a test run's lines are marked test).
-- It reads one workflow's recent history through enrollment_events_workflow_id_created_at_idx (workflow_id, created_at), grouped in the
-- database: no row per run comes back.
create function public.workflow_split_counts(p_workflow_id bigint, p_node_id text)
returns table (path int, runs int)
language sql stable security invoker set search_path = ''
as $$
  select (h.detail ->> 'branch')::int, count(distinct h.enrollment_id)::int
  from public.enrollment_events h
  where h.workflow_id = p_workflow_id and h.created_at > now() - interval '30 days' and not h.test
    and h.node_id = p_node_id and h.kind = 'branch' and h.detail ->> 'split' = 'true' and h.detail ->> 'branch' ~ '^[0-9]{1,2}$'
  group by 1
$$;
revoke execute on function public.workflow_split_counts(bigint, text) from public, anon;
grant execute on function public.workflow_split_counts(bigint, text) to authenticated;
