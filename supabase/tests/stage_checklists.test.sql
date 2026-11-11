begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(17);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Fixtures (superuser; rolled back at the end).
-- M = owner of agency 1, who owns client A. Pack checkpack v1 has one pipeline (sales: new, quoted, won, lost) and a
-- checklist on quoted only. v2 adds a stage (review) with its own checklist.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name) select id, 'A' from agencies;
insert into packs (key, version, archetype, name, definition) values
  ('checkpack', 1, 'job-estimate', 'Check pack', $json$
  {"pipelines": [
     {"key": "sales", "name": "Sales", "stages": [
       {"key": "new", "name": "New", "kind": "open"},
       {"key": "quoted", "name": "Quoted", "kind": "open"},
       {"key": "won", "name": "Won", "kind": "won"},
       {"key": "lost", "name": "Lost", "kind": "lost"}]}],
   "checklists": {"sales": {"quoted": [{"title": "Send quote", "due_in_days": 1}, {"title": "Call back", "due_in_days": 3}]}}}
  $json$::jsonb),
  ('checkpack', 2, 'job-estimate', 'Check pack', $json$
  {"pipelines": [
     {"key": "sales", "name": "Sales", "stages": [
       {"key": "new", "name": "New", "kind": "open"},
       {"key": "quoted", "name": "Quoted", "kind": "open"},
       {"key": "review", "name": "Review", "kind": "open"},
       {"key": "won", "name": "Won", "kind": "won"},
       {"key": "lost", "name": "Lost", "kind": "lost"}]}],
   "checklists": {"sales": {
     "quoted": [{"title": "Send quote", "due_in_days": 1}, {"title": "Call back", "due_in_days": 3}],
     "review": [{"title": "Ask for a review", "due_in_days": 7}]}}}
  $json$::jsonb);

create temp table fx as select (select id from clients where name = 'A') as a;
grant select on fx to authenticated;

-- ---------------------------------------------------------------- owner M (MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is(
  (select apply_pack(a, 'checkpack', 1) from fx),
  '{"pipelines": 1, "stages": 4, "fields": 0, "segments": 0, "tags": 0}'::jsonb,
  'apply_pack still counts only the rows it adds');
select is((select checklist from pipeline_stages where key = 'quoted'), '[{"title": "Send quote", "due_in_days": 1}, {"title": "Call back", "due_in_days": 3}]'::jsonb, 'apply_pack stores the checklist with its stage');
select is((select count(*) from pipeline_stages where checklist is not null), 1::bigint, 'stages without a checklist keep null');
select throws_ok($$update pipeline_stages set checklist = '{"title": "x"}'::jsonb where key = 'new'$$, '23514', null, 'a checklist must be a json array');

-- The deal sits at quoted. Created by the superuser: M cannot write into the select-only fx.
reset role;
insert into contacts (client_id, first_name) select a, 'c' from fx;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, (select id from contacts), v.n
  from pipeline_stages s cross join (values ('d'), ('d2')) v (n) where s.key = 'quoted';
alter table fx add column d bigint, add column d2 bigint, add column s bigint;
update fx set d = (select id from opportunities where name = 'd'),
              d2 = (select id from opportunities where name = 'd2'),
              s = (select id from pipeline_stages where key = 'quoted');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select lives_ok($$insert into tasks (client_id, opportunity_id, title, checklist_stage_id, checklist_item) select a, d, 'Send quote', s, 0 from fx$$, 'a checklist task is added');
select throws_ok($$insert into tasks (client_id, opportunity_id, title, checklist_stage_id, checklist_item) select a, d, 'Send quote', s, 0 from fx$$, '23505', null, 'the same checklist item cannot be added twice to a deal');
select lives_ok($$insert into tasks (client_id, opportunity_id, title, checklist_stage_id, checklist_item) select a, d, 'x', s, 1 from fx on conflict (opportunity_id, checklist_stage_id, checklist_item) do nothing$$, 'first press of item 1');
select lives_ok($$insert into tasks (client_id, opportunity_id, title, checklist_stage_id, checklist_item) select a, d, 'x', s, 1 from fx on conflict (opportunity_id, checklist_stage_id, checklist_item) do nothing$$, 'second press of item 1');
select is((select count(*) from tasks where checklist_item = 1), 1::bigint, 'a repeated press adds nothing');
select lives_ok($$insert into tasks (client_id, opportunity_id, title, checklist_stage_id, checklist_item) select a, d2, 'Send quote', s, 0 from fx$$, 'the same item can be added to another deal');
select throws_ok($$insert into tasks (client_id, opportunity_id, title, checklist_stage_id) select a, d, 'half', s from fx$$, '23514', null, 'stage and item are set together');
select throws_ok($$insert into tasks (client_id, opportunity_id, title, checklist_item) select a, d, 'half', 2 from fx$$, '23514', null, 'an item without its stage is refused too');
select lives_ok($$insert into tasks (client_id, opportunity_id, title) select a, d, 'plain' from fx cross join generate_series(1, 2)$$, 'plain tasks on one deal never conflict');

-- ---------------------------------------------------------------- re-apply (pack v2)
-- Ruling 19: a re-apply writes only the stages it adds. An edited checklist on an existing stage stays as it is.
select lives_ok($$update pipeline_stages set checklist = '[]'::jsonb where key = 'quoted'$$, 'M empties the checklist of quoted');
select is(
  (select apply_pack(a, 'checkpack', 2) from fx),
  '{"pipelines": 0, "stages": 1, "fields": 0, "segments": 0, "tags": 0}'::jsonb,
  'v2 adds the review stage only');
select is((select checklist from pipeline_stages where key = 'quoted'), '[]'::jsonb, 'a re-apply leaves the checklist of an existing stage alone');
select is((select checklist from pipeline_stages where key = 'review'), '[{"title": "Ask for a review", "due_in_days": 7}]'::jsonb, 'a stage added by a re-apply gets its checklist');

select * from finish();
rollback;
