-- Task F2-P fix round 1 (task-f2-p-review.md M4): send_gate_preview's grants as they stood before F2-P re-made it with p_body. Its old body
-- (20261011050752_workflow_test_log.sql) revoked execute from public and anon only and granted it to authenticated, so the service role kept
-- whatever the database's default privileges give a new function; 20261122104608 also revoked it from service_role. Its siblings, made by
-- the same statements in the same migration (client_closed_until, workflow_test_log), still hold exactly that, so the service role gets
-- what they have: locally nothing (as before), on a database whose default privileges grant it execute, execute again. No body changes.
revoke execute on function public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz, text) from public, anon;
grant execute on function public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz, text) to authenticated;
do $$
begin
  if has_function_privilege('service_role', 'public.client_closed_until(bigint, timestamptz)', 'execute') then
    grant execute on function public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz, text) to service_role;
  end if;
end $$;
