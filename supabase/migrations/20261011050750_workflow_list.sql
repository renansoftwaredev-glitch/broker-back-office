-- Automation engine Task 13: the numbers on the Workflows list and on the builder's step cards. Both functions are security invoker,
-- so a member reads only what the select policies of enrollments and enrollment_events already let them read (accessible clients,
-- MFA done). Test runs never count. EN13: re-stamped before the engine merges, like the other engine migrations; nothing depends on it.

-- Per workflow of the client: live runs (active), the active ones waiting for a later time (waiting), failed runs, and when the last
-- run started. A workflow with no runs has no row.
-- ponytail: counts every run of the client on each list load; a per-workflow summary table if a client keeps very many runs.
create function public.workflow_run_counts(p_client_id bigint)
returns table (workflow_id bigint, active int, waiting int, failed int, last_run_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  select e.workflow_id,
         (count(*) filter (where e.status = 'active'))::int,
         (count(*) filter (where e.status = 'active' and e.next_run_at > now()))::int,
         (count(*) filter (where e.status = 'failed'))::int,
         max(e.started_at)
  from public.enrollments e
  where e.client_id = p_client_id and not e.test
  group by e.workflow_id
$$;
revoke execute on function public.workflow_run_counts(bigint) from public, anon;
grant execute on function public.workflow_run_counts(bigint) to authenticated;

-- Per step of the workflow, over the last 30 days of run history: the runs that reached it (any line at the step), the runs held there
-- and the runs that failed there. Each is a number of runs, not of lines, so a run held five times counts once.
create function public.workflow_step_counts(p_workflow_id bigint)
returns table (node_id text, reached int, held int, failed int)
language sql stable security invoker set search_path = ''
as $$
  select h.node_id,
         count(distinct h.enrollment_id)::int,
         (count(distinct h.enrollment_id) filter (where h.kind = 'held'))::int,
         (count(distinct h.enrollment_id) filter (where h.kind in ('step_failed', 'failed')))::int
  from public.enrollment_events h
  where h.workflow_id = p_workflow_id and h.created_at > now() - interval '30 days' and not h.test and h.node_id is not null
  group by h.node_id
$$;
revoke execute on function public.workflow_step_counts(bigint) from public, anon;
grant execute on function public.workflow_step_counts(bigint) to authenticated;

-- The step counts read one workflow's recent history; made on every monthly partition too.
create index enrollment_events_workflow_id_created_at_idx on public.enrollment_events (workflow_id, created_at);
