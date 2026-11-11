begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(111);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration runs, manual use).
-- Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back. The delete sits in a guard
-- block that refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task AR-1 (spec ai-readiness-spec.md revision 2.1, §14, §15, §19): the owner interview's data. Its table (members read their clients'
-- rows, nobody writes it directly, the service role included), business_audit_interview_save and _clear (members, aal2; nothing for a client
-- in Deleted), BA012 outside Trifecta's own or a demo agency's account, a full open audit only, BA009 when any version of the audit's pack
-- holds hipaa, BA010 and BA011 on finishing, the answers' shape (numbers 0 to 500 in steps of 0.5, short tokens, arrays of at most 14) and
-- size cap, and the row deleted with its audit, company and client.
-- Fixtures (superuser; rolled back). own_agency_id is null until the Trifecta checks set it.
-- M = owner of the demo agency   S = staff of the demo agency, assigned to A   U = staff of the demo agency, assigned to nothing
-- O = owner of agency "other" (not a demo)   T = owner of agency "trifecta" (not a demo; Trifecta's once own_agency_id names it)
-- Clients, each its agency's own ai-agency account: A and Z (demo agency; Z goes to Deleted later), X (other), K (trifecta).
-- Audits of A, one per company: one (no industry, running), shop (an industry without hipaa), spa (hipaa only in version 1 of its pack),
-- clinic (hipaa only in version 2), light (a light check), done (reviewed), review (in review). Z, X and K have one audit each.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('33333333-3333-3333-3333-333333333333'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name, is_demo) values ('demo', true), ('other', false), ('trifecta', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('demo', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('demo', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('demo', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('other', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('trifecta', '66666666-6666-6666-6666-666666666666', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values
  ('ai-agency', 1, 'consult', 'AI agency', '{}'),
  ('test-spa', 1, 'appointment', 'Spa', '{"compliance_flags": ["hipaa"]}'),
  ('test-spa', 2, 'appointment', 'Spa', '{"compliance_flags": []}'),
  ('test-clinic', 1, 'appointment', 'Clinic', '{}'),
  ('test-clinic', 2, 'appointment', 'Clinic', '{"compliance_flags": ["before_after_media", "hipaa"]}'),
  ('test-shop', 1, 'job-estimate', 'Shop', '{"compliance_flags": ["before_after_media"]}')
on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select a.id, v.c, 'ai-agency', 1, 'America/Chicago' from agencies a
  join (values ('demo', 'A'), ('demo', 'Z'), ('other', 'X'), ('trifecta', 'K')) v (n, c) on v.n = a.name;
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into companies (client_id, name)
  select c.id, v.k from clients c
  join (values ('A', 'one'), ('A', 'shop'), ('A', 'spa'), ('A', 'clinic'), ('A', 'light'), ('A', 'done'), ('A', 'review'), ('Z', 'z'), ('X', 'x'), ('K', 'k')) v (c, k)
    on v.c = c.name;
insert into business_audits (client_id, company_id, url, pack_key, mode, status, report, reviewed_at)
  select k.client_id, k.id, 'https://' || k.name || '.example/', v.p, v.m, v.s, v.r::jsonb, case when v.s = 'done' then now() end
  from companies k
  join (values ('one', null, 'full', 'running', null), ('shop', 'test-shop', 'full', 'running', null), ('spa', 'test-spa', 'full', 'running', null),
               ('clinic', 'test-clinic', 'full', 'running', null), ('light', null, 'light', 'running', null), ('done', null, 'full', 'done', '{}'),
               ('review', null, 'full', 'review', null), ('z', null, 'full', 'running', null), ('x', null, 'full', 'running', null),
               ('k', null, 'full', 'review', null)) v (k, p, m, s, r) on v.k = k.name;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'Z') as z,
       (select id from clients where name = 'X') as x, (select id from clients where name = 'K') as k,
       (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'one') as one,
       (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'shop') as shop,
       (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'spa') as spa,
       (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'clinic') as clinic,
       (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'light') as light,
       (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'done') as done,
       (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'review') as review,
       (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'z') as az,
       (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'x') as ax,
       (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'k') as ak;
grant select on fx to authenticated, service_role;

create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"%s","role":"authenticated"}', p_user, p_user, p_aal), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_m() returns void language sql as $$ select pg_temp.as_user('11111111-1111-1111-1111-111111111111') $$;
create function pg_temp.as_s() returns void language sql as $$ select pg_temp.as_user('44444444-4444-4444-4444-444444444444') $$;
create function pg_temp.as_u() returns void language sql as $$ select pg_temp.as_user('55555555-5555-5555-5555-555555555555') $$;
create function pg_temp.as_o() returns void language sql as $$ select pg_temp.as_user('33333333-3333-3333-3333-333333333333') $$;
create function pg_temp.as_t() returns void language sql as $$ select pg_temp.as_user('66666666-6666-6666-6666-666666666666') $$;
-- a draft save of these answers on A's audit "one" (no industry, no confirmation): 'kept' or the error's code
create function pg_temp.shape(p_answers jsonb) returns text language plpgsql as $$
begin
  perform public.business_audit_interview_save((select a from fx), (select one from fx), null, p_answers, 'phone', false, false, false);
  return 'kept';
exception when others then
  return sqlstate;
end;
$$;
-- fix round 1 (M1): a save's refusal as it leaves the definer: its code, words, detail and hint (an answer must appear in none)
create function pg_temp.refusal(p_type text, p_answers jsonb, p_how text) returns text language plpgsql as $$
declare
  v_state text; v_msg text; v_detail text; v_hint text;
begin
  perform public.business_audit_interview_save((select a from fx), (select one from fx), p_type, p_answers, p_how, false, false, false);
  return 'kept';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail, v_hint = pg_exception_hint;
  return format('%s|%s|detail: %s|hint: %s', v_state, v_msg, v_detail, v_hint);
end;
$$;
-- n keys spelled in letters only (aa, ab, ... the shape allows no digit in a key), each holding the value given
create function pg_temp.keys(p_n int, p_value jsonb) returns jsonb language sql as $$
  select jsonb_object_agg(chr(97 + i / 26) || chr(97 + i % 26), p_value) from generate_series(0, p_n - 1) i
$$;
-- Task AR-2 (C359): the interview's answer keys, as AR-3a's registry lists them (ANSWER_KEYS); the save refuses any other key
create function pg_temp.answer_keys() returns text[] language sql as $$
  select array['office_hours_week', 'wage', 'tasks', 'hours_answering', 'hours_call_backs', 'hours_messages', 'hours_new_leads', 'hours_scheduling',
               'hours_quotes', 'hours_billing', 'hours_reviews', 'hours_repeat', 'hours_admin', 'hours_bookkeeping', 'hours_money_reports',
               'hours_residents', 'first_task', 'message_channels', 'business_line', 'customer_records', 'card_payments', 'accounting', 'list_export',
               'marketing_consent', 'price_list', 'review_link', 'handover_person', 'approver', 'accountant', 'kickoff', 'goal']
$$;
-- the first n of those keys, each holding the value given
create function pg_temp.listed(p_n int, p_value jsonb) returns jsonb language sql as $$
  select jsonb_object_agg(k, p_value) from unnest((pg_temp.answer_keys())[1:p_n]) k
$$;
-- an array of n tokens of 40 letters
create function pg_temp.tokens(p_n int) returns jsonb language sql as $$
  select jsonb_agg(repeat(chr(97 + i % 26), 40)) from generate_series(0, p_n - 1) i
$$;
-- an interview as it is stored: status, business type, how, who agreed and who ticked the health line, who took it, finished or not
create function pg_temp.row(p_audit bigint) returns text language sql as $$
  select format('%s|%s|%s|%s:%s|%s:%s|%s|%s', status, coalesce(business_type, '-'), coalesce(how, '-'),
                coalesce(left(owner_agreed_by::text, 4), '-'), (owner_agreed_at is not null)::text,
                coalesce(left(not_health_by::text, 4), '-'), (not_health_at is not null)::text,
                coalesce(left(taken_by::text, 4), '-'), (finished_at is not null)::text)
  from public.business_audit_interviews where audit_id = p_audit
$$;

-- ---------------------------------------------------------------- the table, its grants and its functions

select is(array[has_table_privilege('anon', 'public.business_audit_interviews', 'select'),
                has_table_privilege('authenticated', 'public.business_audit_interviews', 'select'),
                has_table_privilege('service_role', 'public.business_audit_interviews', 'select')],
          array[false, true, true], 'members and the service role read the interviews; anon nothing');
select is(array[has_table_privilege('authenticated', 'public.business_audit_interviews', 'insert'),
                has_table_privilege('authenticated', 'public.business_audit_interviews', 'update'),
                has_table_privilege('authenticated', 'public.business_audit_interviews', 'delete'),
                has_table_privilege('service_role', 'public.business_audit_interviews', 'insert'),
                has_table_privilege('service_role', 'public.business_audit_interviews', 'update'),
                has_table_privilege('service_role', 'public.business_audit_interviews', 'delete'),
                has_table_privilege('anon', 'public.business_audit_interviews', 'insert')],
          array[false, false, false, false, false, false, false], 'only its definers write it, the service role included');
select ok((select relrowsecurity from pg_class where oid = 'public.business_audit_interviews'::regclass), 'row-level security is on');
select is((select array_agg(cmd::text) from pg_policies where tablename = 'business_audit_interviews'), array['SELECT'], 'its only policy reads');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.business_audit_interview_clear(bigint, bigint)',
                             'public.business_audit_interview_save(bigint, bigint, text, jsonb, text, boolean, boolean, boolean)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
          array[false, true, false, false, true, false], 'save and clear are members'' only (each checks who they are); never anon or the service role');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'business_audit_interview%'
             and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig = array['search_path=""']),
          2::bigint, 'two postgres-owned definers with an empty search_path');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'business_audit_interview%'),
          2::bigint, '... and no overloads');

-- ---------------------------------------------------------------- who may save and clear

select pg_temp.as_u();
select throws_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{}', 'phone', false, false, false)$$, '42501', null,
  'staff not assigned to the account cannot save an interview');
select throws_ok($$select business_audit_interview_clear((select a from fx), (select one from fx))$$, '42501', null, '... or clear one');
select pg_temp.as_o();
select throws_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{}', 'phone', false, false, false)$$, '42501', null,
  'another agency''s owner cannot');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{}', 'phone', false, false, false)$$, '42501', null,
  'the owner without MFA cannot');
-- fix round 1 (M3): the access check comes before BA012, so a non-member learns nothing of an account (whether it is Trifecta's or a demo's)
select pg_temp.as_u();
select throws_ok($$select business_audit_interview_save((select x from fx), (select ax from fx), null, '{}', 'phone', false, false, false)$$, '42501', null,
  'a non-member gets 42501 on an account BA012 refuses too, never BA012');

-- ---------------------------------------------------------------- BA012: Trifecta's own account or a demo agency's only

select pg_temp.as_o();
select throws_ok($$select business_audit_interview_save((select x from fx), (select ax from fx), null, '{}', 'phone', false, false, false)$$, 'BA012',
  'The owner interview isn''t offered in this account.', 'another agency''s own account (not a demo) gets BA012');
select pg_temp.as_t();
select throws_ok($$select business_audit_interview_save((select k from fx), (select ak from fx), null, '{}', 'phone', false, false, false)$$, 'BA012', null,
  'so does agency "trifecta" while own_agency_id names no agency');
reset role;
update private.platform_settings set own_agency_id = (select id from agencies where name = 'trifecta') where true;
select pg_temp.as_t();
select lives_ok($$select business_audit_interview_save((select k from fx), (select ak from fx), null, '{}', 'video', false, false, false)$$,
  'Trifecta''s own account saves one once own_agency_id names it');
select is(pg_temp.row((select ak from fx)), 'draft|-|video|-:false|-:false|6666|false', '... a draft, taken by its owner');
reset role;
update private.platform_settings set own_agency_id = null where true;

-- ---------------------------------------------------------------- a full audit, running or in review

select pg_temp.as_s();
select throws_ok($$select business_audit_interview_save((select a from fx), (select light from fx), null, '{}', 'phone', false, false, false)$$, '22023', null,
  'a light check takes no interview');
select throws_ok($$select business_audit_interview_save((select a from fx), (select done from fx), null, '{}', 'phone', false, false, false)$$, '22023', null,
  'a reviewed audit takes none');
select throws_ok($$select business_audit_interview_save((select a from fx), (select ax from fx), null, '{}', 'phone', false, false, false)$$, '22023', null,
  'another client''s audit is not found');
select lives_ok($$select business_audit_interview_save((select a from fx), (select review from fx), null, '{}', 'in_person', false, false, false)$$,
  'an audit in review takes one');

-- ---------------------------------------------------------------- BA009: never a health business, in any version of its pack

select throws_ok($$select business_audit_interview_save((select a from fx), (select spa from fx), null, '{}', 'phone', false, false, false)$$, 'BA009',
  'The owner interview isn''t offered for health businesses.', 'an audit whose pack held hipaa in an older version gets BA009');
select throws_ok($$select business_audit_interview_save((select a from fx), (select clinic from fx), null, '{}', 'phone', false, false, false)$$, 'BA009', null,
  '... and one whose newest version holds it');
select lives_ok($$select business_audit_interview_save((select a from fx), (select shop from fx), null, '{}', 'phone', false, false, false)$$,
  'a pack with other flags but no hipaa takes one');

-- ---------------------------------------------------------------- the business type and how

select throws_ok($$select business_audit_interview_save((select a from fx), (select shop from fx), 'job_estimate', '{}', 'phone', false, false, false)$$, '22023', null,
  'no business type when the audit''s industry sets it');
select lives_ok($$select business_audit_interview_save((select a from fx), (select one from fx), 'job_estimate', '{}', 'phone', false, false, false)$$,
  'an audit with no industry takes one of the seven');
select is(pg_temp.row((select one from fx)), 'draft|job_estimate|phone|-:false|-:false|4444|false', '... stored, with who took it');
select throws_ok($$select business_audit_interview_save((select a from fx), (select one from fx), 'bakery', '{}', 'phone', false, false, false)$$, '22023', null,
  'a business type outside the seven is refused');
select throws_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{}', 'fax', false, false, false)$$, '22023', null,
  'how is phone, video or in person');
-- fix round 1 (M1): a table check's refusal leaves the definer with plain words and the check's name (re-check R1), no row in its detail
-- (the server log would keep it)
select is(pg_temp.refusal('bakery', '{"office_hours_week": 40, "wage": 22.5, "goal": "time"}', 'phone'),
          '22023|The answers are numbers and choices only (business_audit_interviews_business_type_check).|detail: |hint: ',
  'a refused business type''s error holds no answer: no detail, no hint');
select is(pg_temp.refusal(null, '{"office_hours_week": 40, "wage": 22.5, "goal": "time"}', 'fax'),
          '22023|The answers are numbers and choices only (business_audit_interviews_how_check).|detail: |hint: ',
  '... nor does a refused how''s');
select is(pg_temp.refusal(null, pg_temp.listed(7, pg_temp.tokens(14)), 'phone'),
          '22023|The answers are numbers and choices only (business_audit_interviews_answers_check).|detail: |hint: ',
  '... nor do answers over the size cap');

-- ---------------------------------------------------------------- the answers' shape

select is(pg_temp.shape('{"tasks": "two words"}'), '22023', 'a string with a space is refused');
select is(pg_temp.shape(jsonb_build_object('tasks', repeat('a', 41))), '22023', 'a token of 41 letters is refused');
select is(pg_temp.shape('{"tasks": "Answering"}'), '22023', 'an uppercase letter in a token is refused');
select is(pg_temp.shape('{"goal": "time1"}'), '22023', 'a digit in a token is refused');
select is(pg_temp.shape('{"tasks": {"answering": 1}}'), '22023', 'a nested object is refused');
select is(pg_temp.shape(jsonb_build_object('tasks', pg_temp.tokens(15))), '22023', 'an array of 15 tokens is refused');
select is(pg_temp.shape('{"tasks": ["answering", 1]}'), '22023', 'a number inside an array is refused');
select is(pg_temp.shape('{"tasks": ["answering", "two words"]}'), '22023', 'a string with a space inside an array is refused');
select is(pg_temp.shape('{"tasks": [["answering"]]}'), '22023', 'an array inside an array is refused');
select is(pg_temp.shape('{"wage": 123456789}'), '22023', 'a 9-digit number is refused');
select is(pg_temp.shape('{"wage": 4111111111111111}'), '22023', 'a 16-digit number is refused');
select is(pg_temp.shape('{"wage": 500.5}'), '22023', '500.5 is refused');
select is(pg_temp.shape('{"wage": 0.25}'), '22023', '0.25 is refused (steps of 0.5)');
select is(pg_temp.shape('{"wage": -1}'), '22023', '-1 is refused');
select is(pg_temp.shape('{"kickoff": true}'), '22023', 'a true or false is refused');
select is(pg_temp.shape('{"kickoff": null}'), '22023', 'a null is refused');
select is(pg_temp.shape('{"Wage": 20}'), '22023', 'a key with an uppercase letter is refused');
select is(pg_temp.shape(jsonb_build_object(repeat('k', 41), 20)), '22023', 'a key of 41 letters is refused');
select is(pg_temp.shape('{"hours_2": 20}'), '22023', 'a key with a digit is refused');
select is(pg_temp.shape(pg_temp.keys(61, '1')), '22023', '61 keys are refused');
select is(pg_temp.shape('["answering"]'), '22023', 'answers that are not an object are refused');
select is(pg_temp.shape(null), '22023', '... and so are no answers at all');
select is(pg_temp.shape('{"wage": 0}'), 'kept', '0 is kept');
select is(pg_temp.shape('{"wage": 0.5}'), 'kept', '0.5 is kept');
select is(pg_temp.shape('{"wage": 500}'), 'kept', '500 is kept');
select is(pg_temp.shape(jsonb_build_object('tasks', pg_temp.tokens(14), 'goal', repeat('z', 40), 'message_channels', '[]'::jsonb, 'office_hours_week', 37.5)), 'kept',
  'a token of 40 letters, an array of 14 tokens, an empty array and a half hour are kept');
-- Task AR-2 (C359): only the keys the interview asks; every one of them is kept, any other key refused in the same words style as a check
select is(pg_temp.shape(pg_temp.listed(31, '1')), 'kept', 'every key the interview asks is kept');
select is((select array_agg(k order by k) from business_audit_interviews, jsonb_object_keys(answers) k where audit_id = (select one from fx)),
          (select array_agg(k order by k) from unnest(pg_temp.answer_keys()) k), '... all 31 of them');
select is(pg_temp.refusal(null, '{"goal": "time", "owner_name": "sam"}', 'phone'),
          '22023|The answers are numbers and choices only (answer_keys).|detail: |hint: ', 'a key the interview does not ask is refused, naming the rule only');
select is(pg_temp.shape('{"hours_typing": 2}'), '22023', '... so is an hours key for a task it does not list');
-- the size cap: six arrays of 14 tokens of 40 letters under the first six keys are 3,803 bytes, seven are 4,440
select is(pg_temp.shape(pg_temp.listed(6, pg_temp.tokens(14))), 'kept', 'answers under 4,000 bytes are kept');
select is((select octet_length(answers::text) from business_audit_interviews where audit_id = (select one from fx)), 3803, '... (3,803 bytes)');
select is(pg_temp.shape(pg_temp.listed(7, pg_temp.tokens(14))), '22023', 'answers over 4,000 bytes are refused');
select is(pg_temp.shape('{"office_hours_week": 40, "tasks": ["answering", "billing"], "hours_answering": 6.5, "goal": "time"}'), 'kept', 'a real draft is kept');
select is((select answers from business_audit_interviews where audit_id = (select one from fx)),
          '{"office_hours_week": 40, "tasks": ["answering", "billing"], "hours_answering": 6.5, "goal": "time"}'::jsonb, '... as given');

-- ---------------------------------------------------------------- the confirmations and finishing

select throws_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{}', 'phone', false, true, true)$$, 'BA010',
  'Confirm the owner agreed to these questions first.', 'finishing without the owner''s agreement gets BA010');
select throws_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{}', 'phone', null, true, true)$$, 'BA010', null,
  '... and so does no answer to it');
select throws_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{}', 'phone', true, false, true)$$, 'BA011',
  'Confirm this business is not a health provider first.', 'finishing without the health line gets BA011');
select throws_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{}', 'phone', true, null, true)$$, 'BA011', null,
  '... and so does no answer to it');
select lives_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{"goal": "time"}', 'phone', true, false, false)$$,
  'a draft keeps the owner''s agreement alone');
select is(pg_temp.row((select one from fx)), 'draft|-|phone|4444:true|-:false|4444|false', '... who agreed and when, and no health line yet');
select pg_temp.as_m();
select lives_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{"goal": "time"}', 'phone', true, true, false)$$,
  'the owner ticks the health line on the same draft');
select is(pg_temp.row((select one from fx)), 'draft|-|phone|4444:true|1111:true|4444|false',
  '... the agreement keeps who first ticked it, the health line is the owner''s, who took it unchanged');
select pg_temp.as_s();
-- fix round 1 (N2): how the owner was reached is required to finish (spec §6.2 row 0a)
select throws_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{"goal": "money"}', null, true, true, true)$$, '22023',
  'The answers are numbers and choices only (business_audit_interviews_done_check).', 'finishing without how the owner was reached is refused');
select is(pg_temp.row((select one from fx)), 'draft|-|phone|4444:true|1111:true|4444|false', '... and the draft stays as it was');
select is(business_audit_interview_save((select a from fx), (select one from fx), null, '{"goal": "money"}', 'phone', true, true, true),
          (select id from business_audit_interviews where audit_id = (select one from fx)), 'finishing returns the interview''s id');
select is(pg_temp.row((select one from fx)), 'done|-|phone|4444:true|1111:true|4444|true', '... done, finished, the confirmations kept');
select is((select count(*) from business_audit_interviews where audit_id = (select one from fx)), 1::bigint, '... one interview per audit');
-- fix round 1 (M2): now() is one time in this transaction, so the first times are set back to 2026-01-01 to tell them from a later save's
reset role;
update business_audit_interviews set owner_agreed_at = '2026-01-01', not_health_at = '2026-01-01', finished_at = '2026-01-01', created_at = '2026-01-01'
where audit_id = (select one from fx);
select throws_ok($$update business_audit_interviews set how = null where audit_id = (select one from fx)$$, '23514', null,
  'the table itself refuses a finished interview with no how');
select pg_temp.as_m();
select lives_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{"goal": "money"}', 'video', true, true, true)$$,
  'the owner saves it as done again');
select is((select array[owner_agreed_at, not_health_at, created_at, finished_at] from business_audit_interviews where audit_id = (select one from fx)),
          array['2026-01-01', '2026-01-01', '2026-01-01', '2026-01-01']::timestamptz[],
          '... when each confirmation was first ticked, when it was taken and when it was first finished all stay');
select is(pg_temp.row((select one from fx)), 'done|-|video|4444:true|1111:true|4444|true', '... and so do who ticked each and who took it');
select pg_temp.as_s();
select lives_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{"goal": "money"}', 'phone', false, true, false)$$,
  'saving it as a draft again with the agreement unticked');
select is(pg_temp.row((select one from fx)), 'draft|-|phone|-:false|1111:true|4444|false', '... is a draft, not finished, with no agreement stored');
select is((select array[owner_agreed_by::text, owner_agreed_at::text, finished_at::text] from business_audit_interviews where audit_id = (select one from fx)),
          array[null, null, null]::text[], '... who agreed, when, and when it was finished are cleared');
select lives_ok($$select business_audit_interview_save((select a from fx), (select one from fx), null, '{"goal": "money"}', 'phone', true, false, false)$$,
  'unticking the health line on a draft');
select is((select array[not_health_by::text, not_health_at::text] from business_audit_interviews where audit_id = (select one from fx)),
          array[null, null]::text[], '... clears who ticked it and when');
reset role;
select throws_ok($$update business_audit_interviews set status = 'done', finished_at = now() where audit_id = (select one from fx)$$, '23514', null,
  'the table itself refuses a finished interview without both confirmations');

-- ---------------------------------------------------------------- reads and direct writes

select pg_temp.as_s();
select is((select count(*) from business_audit_interviews), 3::bigint, 'assigned staff read the account''s interviews (one, shop, review), not Trifecta''s');
select throws_ok($$insert into business_audit_interviews (client_id, audit_id) select a, done from fx$$, '42501', null, 'no member inserts one directly');
select throws_ok($$update business_audit_interviews set status = 'draft'$$, '42501', null, '... updates one');
select throws_ok($$delete from business_audit_interviews$$, '42501', null, '... or deletes one');
select pg_temp.as_u();
select is((select count(*) from business_audit_interviews), 0::bigint, 'unassigned staff read none');
select pg_temp.as_o();
select is((select count(*) from business_audit_interviews), 0::bigint, 'another agency''s owner reads none');

-- ---------------------------------------------------------------- clear

select pg_temp.as_s();
select lives_ok($$select business_audit_interview_clear((select a from fx), (select one from fx))$$, 'staff clear an interview while its audit is open');
select is((select count(*) from business_audit_interviews where audit_id = (select one from fx)), 0::bigint, '... and it is gone');
select lives_ok($$select business_audit_interview_clear((select a from fx), (select one from fx))$$, 'clearing again changes nothing');
select is((select count(*) from business_audit_interviews where audit_id = (select shop from fx)), 1::bigint, '... and the account''s other interviews stay');
reset role;
insert into business_audit_interviews (client_id, audit_id) select a, done from fx;
select pg_temp.as_s();
select throws_ok($$select business_audit_interview_clear((select a from fx), (select done from fx))$$, '22023', null, 'a reviewed audit''s interview is not cleared');
select is((select count(*) from business_audit_interviews where audit_id = (select done from fx)), 1::bigint, '... it stays with the audit');
select throws_ok($$select business_audit_interview_clear((select a from fx), (select light from fx))$$, '22023', null, 'a light check has none to clear');

-- ---------------------------------------------------------------- a client in Deleted

select pg_temp.as_m();
select lives_ok($$select business_audit_interview_save((select z from fx), (select az from fx), null, '{}', 'phone', false, false, false)$$, 'an interview on Z');
reset role;
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where id = (select z from fx);
select pg_temp.as_m();
select throws_ok($$select business_audit_interview_save((select z from fx), (select az from fx), null, '{}', 'phone', false, false, false)$$, '42501', null,
  'once Z is in Deleted, no one saves its interview');
select throws_ok($$select business_audit_interview_clear((select z from fx), (select az from fx))$$, '42501', null, '... or clears it');
select is((select count(*) from business_audit_interviews where client_id = (select z from fx)), 0::bigint, '... and it is hidden');
reset role;
select is((select count(*) from business_audit_interviews where client_id = (select z from fx)), 1::bigint, '... but kept, for a restore');

-- ---------------------------------------------------------------- deleted with its audit, its company and its client

select pg_temp.as_m();
select lives_ok($$select business_audit_delete((select a from fx), (select review from fx))$$, 'the owner deletes the audit in review');
reset role;
select is((select count(*) from business_audit_interviews where audit_id = (select review from fx)), 0::bigint, '... and its interview goes with it');
delete from companies where name = 'shop';
select is((select count(*) from business_audit_interviews where audit_id = (select shop from fx)), 0::bigint, 'a company''s delete takes its audits'' interviews');
delete from clients where id = (select k from fx);
select is((select count(*) from business_audit_interviews where client_id = (select k from fx)), 0::bigint, 'a client''s delete takes its interviews');

select * from finish();
rollback;
