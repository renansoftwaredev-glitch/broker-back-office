begin;
create extension if not exists pgtap with schema extensions;
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(25);

-- Broker P1 Task 1 (spec 6.1): agent signup requests. Off until the broker turns it on; limits per email and per address; confirm makes the
-- request wait with a task and alerts; an owner or admin approves (partner_add) or declines, once. Signup never starts a session.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- M = owner, D = admin, S = staff (assigned to A), all of agency 1
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('55555555-5555-5555-5555-555555555555'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'),
    ('55555555-5555-5555-5555-555555555555', 'admin'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key, created_at) select id, 'A', 'funding', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c;
insert into partner_programs (client_id, code, name) select id, 'acmeprog1', 'Acme Funding' from clients;
insert into partners (client_id, code, name, kind) select id, 'P-0001', 'Old Partner', 'other' from clients;
insert into partner_users (client_id, partner_id, name, email) select p.client_id, p.id, 'Olive Old', 'olive@example.test' from partners p;

create temp table fx as select (select id from clients) as a;
grant select on fx to authenticated, service_role;
create function pg_temp.h(p text) returns bytea language sql immutable as $$ select extensions.digest(p, 'sha256') $$;
create function pg_temp.ask(p_email text, p_ip text, p_token text) returns text language sql as $$
  select public.partner_application_submit('acmeprog1', 'Ann Agent', 'Agent Co', p_email, '+12125550100', p_ip, pg_temp.h(p_token)) ->> 'result'
$$;

-- ---------------------------------------------------------------- submit

select is(pg_temp.ask('ann@example.test', 'ip-1', 't0'), 'none', 'signup off: the request is not stored (the same reply as any other)');
select is((select count(*) from partner_applications), 0::bigint, 'and nothing is stored');
update partner_programs set self_signup = true;
select is(pg_temp.ask('ann@example.test', 'ip-1', 't1'), 'sent', 'signup on: the first request is stored and its confirm email goes');
select is((select status from partner_applications where token_hash = pg_temp.h('t1')), 'unconfirmed', 'as unconfirmed');
select is(pg_temp.ask('ANN@example.test ', 'ip-1', 't2') || pg_temp.ask('ann@example.test', 'ip-1', 't3'), 'sentsent', 'two more for the email');
select is(pg_temp.ask('ann@example.test', 'ip-1', 't4'), 'none', 'a fourth request for one email in 24 hours is not stored');
select is((select count(*) from partner_applications where email = 'ann@example.test'), 3::bigint, 'three are stored');
select is(pg_temp.ask('b1@example.test', 'ip-2', 'b1') || pg_temp.ask('b2@example.test', 'ip-2', 'b2') || pg_temp.ask('b3@example.test', 'ip-2', 'b3')
          || pg_temp.ask('b4@example.test', 'ip-2', 'b4') || pg_temp.ask('b5@example.test', 'ip-2', 'b5'), 'sentsentsentsentsent', 'five from one address');
select is(pg_temp.ask('b6@example.test', 'ip-2', 'b6'), 'limited', 'the sixth from one address in an hour is limited');
select is(pg_temp.ask('olive@example.test', 'ip-3', 'o1'), 'none', 'an email that already belongs to someone in the program is not stored');

-- ---------------------------------------------------------------- confirm

select is(public.partner_application_confirm('acmeprog1', pg_temp.h('nope')), null, 'a wrong token confirms nothing');
select isnt(public.partner_application_confirm('acmeprog1', pg_temp.h('t1')), null, 'the emailed token confirms');
select is((select status from partner_applications where id = (select min(id) from partner_applications)), 'waiting', 'the request waits');
select is((select count(*) from tasks where engine_key like 'partner_request:%' and title = 'Approve or decline the partner request from Ann Agent'),
          1::bigint, 'one task for the broker');
select is((select count(*) from notifications where text = 'New partner request: Ann Agent, Agent Co'), 2::bigint, 'an alert for the owner and the admin');
select is(public.partner_application_confirm('acmeprog1', pg_temp.h('t1')), null, 'the token works once');
update partner_applications set created_at = now() - interval '25 hours', token_expires_at = now() - interval '1 hour' where token_hash = pg_temp.h('b1');
select is(public.partner_application_confirm('acmeprog1', pg_temp.h('b1')), null, 'an expired token confirms nothing');
do $$ begin perform public.partner_application_confirm('acmeprog1', pg_temp.h('b2')); end $$;
select is(pg_temp.ask('b2@example.test', 'ip-4', 't9'), 'none', 'a new request while one waits is not stored');

-- ---------------------------------------------------------------- decide

create temp table apps as select (select min(id) from partner_applications where status = 'waiting') as ann,
  (select id from partner_applications where email = 'b2@example.test') as b2;
grant select on apps to authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$ select public.partner_application_decide((select ann from apps), true) $$, 'CR007', null, 'staff cannot decide');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$ select public.partner_application_decide((select ann from apps), true) $$, 'the owner approves');
select throws_ok($$ select public.partner_application_decide((select ann from apps), false) $$, 'PD014', 'This request was already decided.',
  'a request is decided once');
select lives_ok($$ select public.partner_application_decide((select b2 from apps), false) $$, 'the owner declines another');
reset role;
select results_eq($$ select p.kind, p.earns_commission, u.email, a.status, t.done_at is not null
                     from partner_applications a join partners p on p.id = a.partner_id join partner_users u on u.partner_id = p.id
                     join tasks t on t.engine_key = 'partner_request:' || a.id where a.id = (select ann from apps) $$,
  $$ values ('iso'::text, true, 'ann@example.test'::text, 'approved'::text, true) $$,
  'approval adds an iso partner earning commission with the request''s email, and the task is done');
select is((select status || coalesce(partner_id::text, '-') from partner_applications where id = (select b2 from apps)), 'declined-',
  'a declined request makes no partner');
select is((select count(*) from partner_sessions), 0::bigint, 'signup never starts a partner session');

select * from finish();
rollback;
