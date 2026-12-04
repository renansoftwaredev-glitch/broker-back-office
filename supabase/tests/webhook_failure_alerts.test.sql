begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(35);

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

-- Task 92-1 fix round 2 (Ruling EN240; review m3): a webhook delivery that fails the same way on every retry (SQLSTATE class 22 or 23)
-- is answered 200, so the provider never sends it again. For money (Stripe, Authorize.net) each one opens a Health problem at once, which
-- stays open until an owner or admin marks it done; for any other provider a Health problem opens only when the same code repeats more
-- than 3 times within the hour. Fixtures (superuser; rolled back at the end): owner O, admin D and staff S of one agency, whose alert
-- client is Clearflow (back-dated one day).
delete from public.health_problems;
delete from public.app_errors;
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
    (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('22222222-2222-2222-2222-222222222222', 'admin'),
            ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at) select id, 'Clearflow', now() - interval '1 day' from agencies;
update agencies set alert_client_id = (select id from clients where name = 'Clearflow');
-- Task R6f-3 (P1): Health is the platform's own agency's (its owners read it and get its alerts): agency 1 here
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1') where true;
create temp table fx as select (select id from clients where name = 'Clearflow') as a;
grant select on fx to authenticated, service_role;
create function pg_temp.open_count(p_prefix text) returns bigint language sql as $$
  select count(*) from public.health_problems where resolved_at is null and split_part(key, ':', 1) = p_prefix $$;

-- ---------------------------------------------------------------- money: one lasting problem per notification
set local role service_role;
select lives_ok($$select public.webhook_failure_record('stripe', (select a from fx), 'evt_1A2b3C', 'DB_23505', 'payment')$$,
  'the webhook routes record a failure that every retry repeats');
reset role;
select is(pg_temp.open_count('payment_unrecorded'), 1::bigint, 'a money failure opens one Health problem at once');
select is((select words from health_problems where key like 'payment\_unrecorded:%'),
  'A payment notification from Stripe for Clearflow could not be recorded (code 23505).', 'its words name the provider, the client and the code');
select ok((select todo from health_problems where key like 'payment\_unrecorded:%')
          like 'Open Clearflow, Payments, and check the payment by hand against Stripe (notification evt_1A2b3C)%Mark done%',
  'what to do: check that payment by hand, then mark it done');
select is((select count(*) from notifications where user_id = '11111111-1111-1111-1111-111111111111'
           and text like 'Health problem: A payment notification from Stripe for Clearflow%'), 1::bigint, 'the owner gets one alert');
set local role service_role;
select public.webhook_failure_record('stripe', (select a from fx), 'evt_1A2b3C', 'DB_23505', 'payment');
reset role;
select is(pg_temp.open_count('payment_unrecorded'), 1::bigint, 'the same failure again does not open a second problem');
select is((select count(*) from notifications where text like 'Health problem: A payment notification%'), 1::bigint, '... nor send a second alert');
select is((select count from app_errors where kind = 'webhook' and name = 'WebhookNotRecorded' and code = 'DB_23505'), 2,
  'Errors counts every one, by provider, code and hour');
set local role service_role;
select public.webhook_failure_record('authorize_net', (select a from fx), '7b7c9e0e-1d0e-4a4f-9a51-0c2f1c3a9f10', 'DB_22001', 'payment');
select public.webhook_failure_record('stripe', null, 'evt_platform1', 'DB_23514', 'payment');
reset role;
select is((select array_agg(words order by words) from health_problems where key like 'payment\_unrecorded:%'),
  array['A payment notification from Authorize.net for Clearflow could not be recorded (code 22001).',
        'A payment notification from Stripe for Clearflow could not be recorded (code 23505).',
        'A payment notification from Stripe for the platform''s own account could not be recorded (code 23514).'],
  'each notification is its own problem; one with no client is Trifecta''s own account''s');

-- the health check closes what it no longer finds, but never these: only a person does
select private.health_check();
select is(pg_temp.open_count('payment_unrecorded'), 3::bigint, 'the health check leaves them open');
update health_problems set resolved_at = now() where key like 'payment\_unrecorded:%';
select is(pg_temp.open_count('payment_unrecorded'), 3::bigint, 'and so does any other update that is not Mark done');

-- ---------------------------------------------------------------- any other provider: a problem only past 3 in the hour
set local role service_role;
select public.webhook_failure_record('twilio', (select a from fx), null, 'DB_23514', null) from generate_series(1, 3);
reset role;
select is(pg_temp.open_count('webhook_repeat'), 0::bigint, 'three of the same code within the hour open nothing (the log has them)');
set local role service_role;
select public.webhook_failure_record('twilio', (select a from fx), null, 'DB_23514', null);
select public.webhook_failure_record('twilio', (select a from fx), null, 'DB_23514', null);
reset role;
select is(pg_temp.open_count('webhook_repeat'), 1::bigint, 'the fourth opens one problem; the fifth does not open another');
select is((select words from health_problems where key like 'webhook\_repeat:%'),
  'Twilio webhooks could not be saved 5 times within an hour, the same way each time (code 23514).', 'its words keep the count');
select is(pg_temp.open_count('payment_unrecorded'), 3::bigint, 'a non-money failure never opens a payment problem');

-- ---------------------------------------------------------------- refusals
set local role service_role;
select throws_ok($$select public.webhook_failure_record('paypal', null, 'x', 'DB_23505', 'payment')$$, '22023', null, 'an unknown provider is refused');
select throws_ok($$select public.webhook_failure_record('stripe', null, 'evt 1', 'DB_23505', 'payment')$$, '22023', null, 'an event id with spaces is refused');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.webhook_failure_record('stripe', null, 'evt_x', 'DB_23505', 'payment')$$, '42501', null, 'members cannot record one');
reset role;

-- ---------------------------------------------------------------- Mark done: an owner or admin, with MFA
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.health_problem_done((select min(id) from public.health_problems))$$, 'CR007', null, 'staff cannot mark one done');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select public.health_problem_done(1)$$, 'CR007', null, 'nor an owner without MFA');
reset role;
create temp table done_ids as select id from health_problems where key like 'payment\_unrecorded:%' order by id limit 2;
grant select on done_ids to authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is(public.health_problem_done((select min(id) from done_ids)), true, 'an owner marks a payment problem done');
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is(public.health_problem_done((select max(id) from done_ids)), true, 'so does an admin');
reset role;
select is(pg_temp.open_count('payment_unrecorded'), 1::bigint, 'both are closed');
insert into health_problems (key, words, todo) values ('engine_behind', 'The automation engine is behind.', 'Check the engine.');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is(public.health_problem_done((select id from public.health_problems where key = 'engine_behind')), false,
  'a problem the health check owns is not closed by hand (it clears by itself)');
reset role;
select is((select count(*) from audit_log where action = 'health.problem_done'), 2::bigint, 'each Mark done is audited');

-- ---------------------------------------------------------------- fix round 3 (re-review R1-m4): the words follow the notice's kind
set local role service_role;
select public.webhook_failure_record('stripe', (select a from fx), 'evt_sub1', 'DB_23514', 'subscription');
select public.webhook_failure_record('stripe', (select a from fx), 'evt_dsp1', 'DB_23514', 'dispute');
select public.webhook_failure_record('stripe', (select a from fx), 'evt_dea1', 'DB_23514', 'deauthorize');
select public.webhook_failure_record('stripe', (select a from fx), 'evt_oth1', 'DB_23514', 'other');
select public.webhook_failure_record('stripe', null, 'evt_psub1', 'DB_23514', 'subscription');
select throws_ok($$select public.webhook_failure_record('stripe', null, 'evt_k', 'DB_23505', 'refund')$$, '22023', null, 'an unknown kind is refused');
reset role;
create function pg_temp.problem(p_event text) returns public.health_problems language sql as $$
  select h from public.health_problems h where h.todo like '%' || p_event || '%' and h.resolved_at is null $$;
select is((pg_temp.problem('evt_sub1')).words, 'A subscription update from Stripe for Clearflow could not be recorded (code 23514).', 'a subscription update says so');
select ok((pg_temp.problem('evt_sub1')).todo like 'Open Clearflow, Payments, and check the subscription by hand against Stripe (notification evt_sub1)%',
  '... and what to check');
select is((pg_temp.problem('evt_dsp1')).words, 'A dispute notice from Stripe for Clearflow could not be recorded (code 23514).', 'a dispute notice says so');
select ok((pg_temp.problem('evt_dsp1')).todo like 'Open the dispute in Clearflow''s own Stripe account (notification evt_dsp1) and answer it there before its deadline%',
  '... and to answer it in Stripe');
select is((pg_temp.problem('evt_dea1')).words, 'A Stripe disconnect notice for Clearflow could not be recorded (code 23514).', 'a deauthorization says so');
select ok((pg_temp.problem('evt_dea1')).todo like 'Open Clearflow, Settings, Connections: if the Stripe card still says Connected%',
  '... and to check the Stripe card');
select is((pg_temp.problem('evt_oth1')).words, 'A notification from Stripe for Clearflow could not be recorded (code 23514).', 'any other notice is a notification');
select ok((pg_temp.problem('evt_oth1')).todo like 'Open Clearflow, Payments, and check what Stripe''s notification evt_oth1 names, by hand.%', '... and to check what it names');
select is((pg_temp.problem('evt_psub1')).words, 'A subscription update from Stripe for the platform''s own account could not be recorded (code 23514).',
  'Trifecta''s own account''s subscription update says so too');

select * from finish();
rollback;
