begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

-- Self-contained, as every file here: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-P fix round 1 (task-f2-p-review.md M4): send_gate_preview's grants as they stood before F2-P re-made it with p_body. Its old body
-- (20261011050752_workflow_test_log.sql) revoked execute from public and anon only, as its siblings made by the same statements in the same
-- migration (client_closed_until, workflow_test_log), so whatever the default privileges give service_role it has the same as them.
select is(array[has_function_privilege('anon', 'public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz, text)', 'execute'),
                has_function_privilege('authenticated', 'public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz, text)', 'execute')],
  array[false, true], 'members run send_gate_preview; anon does not');
select is(has_function_privilege('service_role', 'public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz, text)', 'execute'),
          has_function_privilege('service_role', 'public.client_closed_until(bigint, timestamptz)', 'execute'),
  'the service role has what its siblings from the same migration have (as before F2-P)');

select * from finish();
rollback;
