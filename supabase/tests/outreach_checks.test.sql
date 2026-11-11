begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(48);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6b-1 (lead engine spec rev 8 "Structured writing", "Data"; EN428 C4, C6, C8; fix round 1, EN444): the checks table, its computed
-- `passed`, its revisions, the service role's save, row-level security, and the one SQL copy of OB_WORDS_FL.
-- Fixtures (superuser; rolled back). Agency 1 is Trifecta's (the platform setting names it): client A, its own ai-agency account. Agency 2 is
-- another agency: client C, its own ai-agency account. M owner, S staff assigned to A, U staff with no assignment (agency 1); M2 owner of
-- agency 2. A has two leads (L1, L2) of the contact Maria, and a second contact, Ben; each contact has a workflow run (enrollment) and an
-- inbound message, and Maria an email we sent. C has one lead.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version)
  select a.id, v.n, 'ai-agency', 1 from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
insert into contacts (client_id, first_name) select id, 'Maria' from clients;
insert into contacts (client_id, first_name) select id, 'Ben' from clients where name = 'A';
insert into outbound_runs (client_id, kind, name) select id, 'prospecting', 'Run' from clients;
insert into outbound_leads (client_id, run_id, state, contact_id)
  select r.client_id, r.id, 'ready', (select k.id from contacts k where k.client_id = r.client_id and k.first_name = 'Maria') from outbound_runs r, generate_series(1, 2) g
  where g = 1 or r.client_id = (select id from clients where name = 'A');
insert into workflows (client_id, name, draft) select id, 'W', '{}' from clients where name = 'A';
insert into workflow_versions (client_id, workflow_id, version, definition) select client_id, id, 1, '{}' from workflows;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id)
  select v.client_id, v.workflow_id, v.id, k.id, 'contact', k.id from workflow_versions v join contacts k on k.client_id = v.client_id;
insert into messages (client_id, contact_id, channel, direction, purpose, status, body)
  select client_id, id, 'email', 'in', 'transactional', 'received', 'Sure, send it.' from contacts where client_id = (select id from clients where name = 'A');
insert into messages (client_id, contact_id, channel, direction, purpose, status, body, subject)
  select client_id, id, 'email', 'out', 'transactional', 'sent', 'About your site.', 'About the site' from contacts
  where client_id = (select id from clients where name = 'A') and first_name = 'Maria';
-- fix round 2 (EN446 N-6): an email we sent Ben, and one to Maria that failed
insert into messages (client_id, contact_id, channel, direction, purpose, status, body, subject)
  select client_id, id, 'email', 'out', 'transactional', case first_name when 'Ben' then 'sent' else 'failed' end, 'About your site.', 'About the site.' from contacts
  where client_id = (select id from clients where name = 'A');

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select min(l.id) from outbound_leads l join clients k on k.id = l.client_id where k.name = 'A') as l1,
  (select max(l.id) from outbound_leads l join clients k on k.id = l.client_id where k.name = 'A') as l2,
  (select l.id from outbound_leads l join clients k on k.id = l.client_id where k.name = 'C') as lc,
  (select e.id from enrollments e join contacts k on k.id = e.contact_id where k.first_name = 'Maria') as enr,
  (select e.id from enrollments e join contacts k on k.id = e.contact_id where k.first_name = 'Ben') as enr_ben,
  (select m.id from messages m join contacts k on k.id = m.contact_id where k.first_name = 'Maria' and m.direction = 'in') as msg,
  (select m.id from messages m join contacts k on k.id = m.contact_id where k.first_name = 'Ben' and m.direction = 'in') as msg_ben,
  (select m.id from messages m join contacts k on k.id = m.contact_id where k.first_name = 'Maria' and m.direction = 'out' and m.status = 'sent') as sent,
  (select m.id from messages m join contacts k on k.id = m.contact_id where k.first_name = 'Ben' and m.direction = 'out') as sent_ben,
  (select m.id from messages m join contacts k on k.id = m.contact_id where k.first_name = 'Maria' and m.status = 'failed') as failed;
grant select on fx to authenticated, service_role;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
-- a check through the service role's save: an engine step (p_enrollment), a first email (p_step) or an answer (p_reply). Task R6b-2: with
-- the text it checked, whose hash it keeps
create function pg_temp.save(p_client bigint, p_lead bigint, p_kind text, p_step int, p_enrollment bigint, p_reply bigint, p_rules text, p_fact text,
                             p_sender uuid default null, p_previous bigint default null)
returns bigint language sql as $$
  select public.outreach_check_save(p_client, p_lead, p_kind, p_step, p_enrollment, case when p_enrollment is null then null else 'n_write' end,
    case when p_enrollment is null then null else 1 end, p_reply, encode(sha256(convert_to('About the site' || E'\n\n' || 'Hello.', 'UTF8')), 'hex'),
    '{"subject": {"phrase": "subject_site", "slots": []}, "sentences": []}',
    'Trifecta', p_sender, p_previous, p_rules, case when p_rules = 'passed' then '[]' else '[{"code": "UNBOUND"}]' end::jsonb, p_fact, '[]',
    'About the site', 'Hello.');
$$;
create temp table ids (k text primary key, id bigint);
grant all on ids to service_role;
grant select on ids to authenticated;

-- ---------------------------------------------------------------- catalog
select is(
  (select array_agg(has_function_privilege(r, p.oid, 'execute') order by r) || array[bool_and(p.prosecdef), bool_and(coalesce(p.proconfig @> array['search_path=""'], false))]
   from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r where p.proname = 'outreach_check_save' and p.pronamespace = 'public'::regnamespace),
  array[false, false, true, true, true], 'outreach_check_save is the service role''s only, one signature, security definer with an empty search_path');
select is(
  (select count(*) from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, 'private.ob_words()', 'execute')),
  0::bigint, 'private.ob_words() is executable by no API role');
-- EN428 C8, EN444, EN446: the one SQL copy of OB_WORDS_FL ("*": a stem); tests/unit/outreach/parity.test.ts checks this literal against the TypeScript list
select is(private.ob_words(), array(select jsonb_array_elements_text($ob_words$["fund*","loan*","lend","lends","lender","lenders","lending","credit*","financ*","income*","profit*","invest*","ROI","return on investment","earn","earns","earned","earning","earnings","revenue*","make money","more money","business opportunit*","passive income","wealth"]$ob_words$::jsonb)),
  'private.ob_words() is OB_WORDS_FL, in order');
select is(
  (select relrowsecurity from pg_class where oid = 'public.outreach_checks'::regclass), true, 'outreach_checks has row-level security');
select is(
  (select attgenerated::text from pg_attribute where attrelid = 'public.outreach_checks'::regclass and attname = 'passed'), 's', '`passed` is computed in SQL');

-- ---------------------------------------------------------------- passed (EN428 C4)
set local role service_role;
insert into ids select 'step1', pg_temp.save((select a from fx), (select l1 from fx), 'draft', null, (select enr from fx), null, 'passed', null);
reset role;
select is((select passed from outreach_checks where id = (select id from ids where k = 'step1')), false,
  'the Rules check passed but the Fact check has not run: not passed (a null Fact check is never passed)');
set local role service_role;
-- each its own first email (steps 1 to 5), so each is the newest revision of its key
insert into ids select 'first' || v.n, pg_temp.save((select a from fx), (select l1 from fx), 'draft', v.n, null, null, v.r, v.f)
  from (values (1, 'passed', 'supported'), (2, 'passed', 'unsupported'), (3, 'passed', 'unavailable'), (4, 'refused', 'supported'), (5, 'refused', null)) v (n, r, f)
  order by v.n;
select is(
  (select array_agg(c.rules_result || '/' || coalesce(c.fact_result, 'null') || ':' || c.passed order by c.id)
   from outreach_checks c where c.id in (select id from ids where k like 'first%')),
  array['passed/supported:true', 'passed/unsupported:false', 'passed/unavailable:false', 'refused/supported:false', 'refused/null:false'],
  'passed is true only for (passed, supported)');
select throws_ok($$ update public.outreach_checks set passed = true where id = (select id from ids where k = 'step1') $$, '428C9', null,
  'nobody writes passed, not even the service role');
reset role;

-- ---------------------------------------------------------------- revisions (EN428 C6)
set local role service_role;
insert into ids select 'step2', pg_temp.save((select a from fx), (select l1 from fx), 'draft', null, (select enr from fx), null, 'passed', 'supported');
reset role;
select is((select passed from outreach_checks where id = (select id from ids where k = 'step2')), true, 'a passed revision, while it is the newest');
set local role service_role;
insert into ids select 'step3', pg_temp.save((select a from fx), (select l1 from fx), 'draft', null, (select enr from fx), null, 'refused', null);
reset role;
select is(
  (select array_agg(revision || ':' || coalesce(superseded_by = (select id from ids where k = case revision when 1 then 'step2' when 2 then 'step3' end), false)
                    || ':' || (superseded_by is null) order by revision)
   from outreach_checks where enrollment_id = (select enr from fx)),
  array['1:true:false', '2:true:false', '3:false:true'],
  'a second revision of the same (enrollment, node, visit) is accepted and supersedes the first; the newest is superseded by none');
-- review M5: an edited-away version is never sendable
select is((select passed from outreach_checks where id = (select id from ids where k = 'step2')), false, 'a superseded revision is never passed');
set local role service_role;
select pg_temp.save((select a from fx), (select l1 from fx), 'draft', 6, null, null, 'passed', null) from generate_series(1, 3);
reset role;
select is((select array_agg(revision || ':' || (superseded_by is null) order by revision) from outreach_checks where lead_id = (select l1 from fx) and step = 6),
  array['1:false', '2:false', '3:true'], 'a first email''s revisions (lead, step) count up, and only the newest stands');
set local role service_role;
insert into ids select 'answer1', pg_temp.save((select a from fx), (select l2 from fx), 'answer', null, null, (select msg from fx), 'passed', null);
insert into ids select 'answer2', pg_temp.save((select a from fx), (select l2 from fx), 'answer', null, null, (select msg from fx), 'passed', 'supported');
insert into ids select 'other_step', pg_temp.save((select a from fx), (select l2 from fx), 'draft', 1, null, null, 'passed', null);
reset role;
select is(
  (select array_agg(kind || ':' || revision || ':' || (superseded_by is null) order by id) from outreach_checks where lead_id = (select l2 from fx)),
  array['answer:1:false', 'answer:2:true', 'draft:1:true'],
  'answers are keyed by the message replied to, and another lead''s first email starts at revision 1');
set local role service_role;
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'answer', null, null, (select msg from fx), 'passed', null) $$, '22023', null,
  'an answer to a message whose checks belong to another lead is refused');
-- review M6: a key of another contact never carries this lead's check
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'draft', null, (select enr_ben from fx), null, 'passed', null) $$, '22023', null,
  'an engine step of another contact''s run is refused');
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'answer', null, null, (select msg_ben from fx), 'passed', null) $$, '22023', null,
  'an answer to another contact''s message is refused');
-- review C1 and the hash's reach: who the draft was checked for, and the sent message a follow-up stands on
insert into ids select 'with_sender', pg_temp.save((select a from fx), (select l1 from fx), 'draft', 7, null, null, 'passed', null,
  '11111111-1111-1111-1111-111111111111', (select sent from fx));
reset role;
select is((select sender_id::text || ':' || (previous_message_id = (select sent from fx)) from outreach_checks where id = (select id from ids where k = 'with_sender')),
  '11111111-1111-1111-1111-111111111111:true', 'the check keeps its sender and the earlier message it stands on');
-- fix round 2 (EN446 N-6): the earlier message is an email this lead was really sent, and the sender is a member who reaches the account
set local role service_role;
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'draft', 8, null, null, 'passed', null, null, (select sent_ben from fx)) $$, '22023', null,
  'an earlier message sent to another contact is refused');
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'draft', 8, null, null, 'passed', null, null, (select msg from fx)) $$, '22023', null,
  'so is one the lead sent us');
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'draft', 8, null, null, 'passed', null, null, (select failed from fx)) $$, '22023', null,
  'and one that was never sent');
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'draft', 8, null, null, 'passed', null, '66666666-6666-6666-6666-666666666666') $$, '22023', null,
  'a sender who does not reach the account is refused (staff with no assignment)');
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'draft', 8, null, null, 'passed', null, '22222222-2222-2222-2222-222222222222') $$, '22023', null,
  'so is another agency''s owner');
select lives_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'draft', 8, null, null, 'passed', null, '44444444-4444-4444-4444-444444444444', (select sent from fx)) $$,
  'staff assigned to the account may be the sender');
reset role;

-- the keys, written straight in (as a racing save would)
select throws_ok($$ insert into public.outreach_checks (client_id, lead_id, kind, enrollment_id, node_id, visit_no, revision, content_sha256, structure,
                     company_name, rules_result) values ((select a from fx), (select l1 from fx), 'draft', (select enr from fx), 'n_write', 1, 1,
                     repeat('b', 64), '{}', 'Trifecta', 'passed') $$, '23505', null, 'one row per (enrollment, node, visit, revision)');
select throws_ok($$ insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result)
                     values ((select a from fx), (select l1 from fx), 'draft', 6, 2, repeat('b', 64), '{}', 'Trifecta', 'passed') $$, '23505', null,
  'one row per (lead, step, revision)');
select throws_ok($$ insert into public.outreach_checks (client_id, lead_id, kind, reply_message_id, revision, content_sha256, structure, company_name, rules_result)
                     values ((select a from fx), (select l2 from fx), 'answer', (select msg from fx), 1, repeat('b', 64), '{}', 'Trifecta', 'passed') $$, '23505', null,
  'one row per (reply message, revision)');
select throws_ok($$ insert into public.outreach_checks (client_id, lead_id, kind, reply_message_id, revision, content_sha256, structure, company_name, rules_result)
                     values ((select a from fx), (select l2 from fx), 'draft', (select msg from fx), 9, repeat('b', 64), '{}', 'Trifecta', 'passed') $$, '23514', null,
  'a draft has no reply message');
select throws_ok($$ insert into public.outreach_checks (client_id, lead_id, kind, revision, content_sha256, structure, company_name, rules_result)
                     values ((select a from fx), (select l2 from fx), 'answer', 9, repeat('b', 64), '{}', 'Trifecta', 'passed') $$, '23514', null,
  'an answer names its message');
select throws_ok($$ insert into public.outreach_checks (client_id, lead_id, kind, step, enrollment_id, node_id, visit_no, revision, content_sha256, structure,
                     company_name, rules_result) values ((select a from fx), (select l2 from fx), 'draft', 1, (select enr from fx), 'n_x', 1, 9, repeat('b', 64),
                     '{}', 'Trifecta', 'passed') $$, '23514', null, 'a draft has one key, never two');
select throws_ok($$ insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result,
                     rules_problems) values ((select a from fx), (select l2 from fx), 'draft', 2, 1, repeat('b', 64), '{}', 'Trifecta', 'passed',
                     '[{"code": "UNBOUND"}]') $$, '23514', null, 'a passed Rules check has no problem');
select throws_ok($$ insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result)
                     values ((select a from fx), (select l2 from fx), 'draft', 2, 1, 'not-a-hash', '{}', 'Trifecta', 'passed') $$, '23514', null,
  'the content hash is SHA-256 in hex');
select throws_ok($$ insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result, fact_result)
                     values ((select a from fx), (select l2 from fx), 'draft', 2, 1, repeat('b', 64), '{}', 'Trifecta', 'passed', 'pending') $$, '23514', null,
  'a pending Fact check is stored as null, never as a result');

-- ---------------------------------------------------------------- who may save
set local role service_role;
select throws_ok($$ select pg_temp.save((select c from fx), (select lc from fx), 'draft', 1, null, null, 'passed', null) $$, 'OB001', null,
  'another agency''s own account cannot save a check (prospecting is Trifecta''s own account''s only)');
select throws_ok($$ select pg_temp.save((select a from fx), (select lc from fx), 'draft', 1, null, null, 'passed', null) $$, '42501', null,
  'a lead of another account is refused');
reset role;
update clients set deleted_at = now(), deleted_from_status = 'active' where id = (select a from fx);
set local role service_role;
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'draft', 1, null, null, 'passed', null) $$, '42501', null,
  'an account in Deleted saves nothing');
reset role;
update clients set deleted_at = null, deleted_from_status = null where id = (select a from fx);

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 'draft', 1, null, null, 'passed', 'supported') $$, '42501', null,
  'a member cannot call the save');
select throws_ok($$ insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result, fact_result)
                     values ((select a from fx), (select l1 from fx), 'draft', 3, 1, repeat('b', 64), '{}', 'Trifecta', 'passed', 'supported') $$, '42501', null,
  'a member cannot write a check, not even the owner');
select throws_ok($$ update public.outreach_checks set fact_result = 'supported' $$, '42501', null, 'nor change one');
select throws_ok($$ delete from public.outreach_checks $$, '42501', null, 'nor delete one');

reset role;

-- ---------------------------------------------------------------- row-level security
-- one check in C too (superuser, as a fixture), so each reader's count says whose rows it sees
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result)
  values ((select c from fx), (select lc from fx), 'draft', 1, 1, repeat('c', 64), '{}', 'Trifecta', 'passed');
insert into ids select 'count_a', count(*) from outreach_checks where client_id = (select a from fx);
select ok((select id from ids where k = 'count_a') > 1, 'A holds several checks');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is((select count(*) from outreach_checks), (select id from ids where k = 'count_a'), 'the owner reads every check of the account, and no other''s');
reset role;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select count(*) from outreach_checks), (select id from ids where k = 'count_a'), 'staff assigned to the account read them');
reset role;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
set local role authenticated;
select is((select count(*) from outreach_checks), 0::bigint, 'staff with no assignment read none');
reset role;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
set local role authenticated;
select is((select array_agg(client_id) from outreach_checks), array[(select c from fx)], 'another agency''s owner reads only its own account''s');
reset role;
set local role anon;
select throws_ok($$ select count(*) from public.outreach_checks $$, '42501', null, 'anon reads nothing');
reset role;

-- ---------------------------------------------------------------- deletion
delete from outbound_leads where id = (select l2 from fx);
select is((select count(*) from outreach_checks where lead_id = (select l2 from fx)), 0::bigint, 'an erased lead takes its checks with it');
delete from outreach_checks where id = (select id from ids where k = 'step2');
select is((select superseded_by from outreach_checks where id = (select id from ids where k = 'step1')), null::bigint,
  'removing a revision clears the pointer to it, never the row before');
delete from messages where id = (select sent from fx);
select is((select previous_message_id from outreach_checks where id = (select id from ids where k = 'with_sender')), null::bigint,
  'removing the earlier message clears the pointer to it, never the check');

select * from finish();
rollback;
