-- Merge gate, Grant Intelligence Phase 3 with origin/main (55646c6, release 10.20): the shared objects both lines changed.
--
-- The check found no function, table, check or policy that both origin/main's migrations since f4ee0f35 and the grant migrations define or
-- alter, so no grant body needed origin/main's lines added (task-merge-report.md lists what was compared). One function changes for the
-- merge itself:
--  * private.ai_job_known (origin/main's AIO-1 fix round 1, 20261123080644_aio_1a_fix_1.sql, its newest body): the grant desk's model calls
--    now go through the AI run ledger under their own job, 'grants' (src/lib/ai/activity-words.ts AI_JOBS and AI_DOOR_JOBS: the doors
--    grant_documents, grant_research and grant_brief), so ai_run_begin, ai_job_set and client_ai_jobs_off's check know it. Only the list
--    changes; its language, volatility, search_path and privileges are as they were.

create or replace function private.ai_job_known(p_job text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_job in ('suggest', 'autopilot', 'receptionist', 'call_summary', 'workflow', 'review_replies', 'statement', 'audit', 'outreach',
                            'demo_line', 'grants'), false);
$$;
revoke execute on function private.ai_job_known(text) from public, anon, authenticated, service_role;
