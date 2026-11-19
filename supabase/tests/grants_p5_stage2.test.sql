begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

-- the house guard every pgTAP file carries (tests/unit/scripts/pgtap-guard.test.ts); this file reads only the catalog and SQL helpers
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant platform Phase 5 stage 2 (stage-2-decisions.md, W1): the catalog checks of 20261125002000_grants_ops_stage2.sql. The behaviour of each
-- fix is tested in its own file (grants_p5_reminders, _views, _analytics, _foundation, _milestones, _submissions, _outcomes).

-- T12 M9: the T11-a rule lives in one private helper, and the five readers that apply it call it
select is(array[private.grant_milestone_silenced('client_documents', 'submitted'), private.grant_milestone_silenced('internal', 'awarded'),
                private.grant_milestone_silenced('client_approval', 'declined'), private.grant_milestone_silenced('submit_by', 'withdrawn'),
                private.grant_milestone_silenced('follow_up', 'submitted'), private.grant_milestone_silenced('report_due', 'awarded'),
                private.grant_milestone_silenced('internal', 'ready_to_submit')],
  array[true, true, true, true, false, false, false],
  'a planned pre-submission milestone is silenced once the application is submitted or later; follow-ups and reports never are');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.prosrc like '%private.grant_milestone_silenced(%'),
  array['grant_ops_analytics', 'grant_ops_board', 'grant_ops_daily', 'grant_ops_deadlines', 'grant_ops_my_work'],
  'the daily reminders, the board, Deadlines, My grant work and the analytics use it');
select is(array[has_function_privilege('authenticated', 'private.grant_milestone_silenced(text, text)', 'execute'),
                has_function_privilege('service_role', 'private.grant_milestone_silenced(text, text)', 'execute'),
                has_function_privilege('anon', 'private.grant_milestone_silenced(text, text)', 'execute')],
  array[false, false, false], 'the helper is SQL''s only');

-- ruling D-1: the submission says when its deadline was taken as the end of its day
select is((select row(data_type, is_nullable, column_default)::text from information_schema.columns
           where table_schema = 'public' and table_name = 'grant_submissions' and column_name = 'deadline_day_end'),
  row('boolean', 'NO', 'false')::text, 'grant_submissions.deadline_day_end is a boolean, never null, false unless the writer sets it');

-- T9 M3: the follow-up refusal has its own Phase 5 code
select ok((select p.prosrc like '%errcode = ''GR519''%' from pg_proc p where p.oid = 'public.grant_funder_event_record(jsonb)'::regprocedure),
  'grant_funder_event_record raises GR519 for a follow-up dated before the submission');

select * from finish();
rollback;
