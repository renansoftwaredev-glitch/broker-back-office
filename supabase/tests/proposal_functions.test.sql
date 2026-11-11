begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(44);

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

-- Fixtures (superuser; rolled back at the end). Agency 1: M owner, S staff assigned to A (so its refusal tests the role). Client A in
-- Chicago with one sales pipeline and contact k.
-- Deals: d1 at discovery_held (owner M), d2 at discovery_held (no owner), d3 at contract_out, d4 won. Proposals p1–p4, one per deal.
-- Link tokens Tn = 'Trifecta_proposal-link_fixture_token_00000' || n (43 base64url characters).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  cross join (values
    ('11111111-1111-1111-1111-111111111111', 'owner'),
    ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, timezone) select id, 'A', 'America/Chicago' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind
  from pipelines p
  cross join (values
    ('sourced', 0, 'open'), ('discovery_held', 1, 'open'), ('breakdown_delivered', 2, 'open'), ('proposal_sent', 3, 'open'),
    ('contract_out', 4, 'open'), ('won', 5, 'won'), ('lost', 6, 'lost')) v (k, pos, kind);
insert into contacts (client_id, first_name) select id, 'k' from clients;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, owner_user_id)
  select p.client_id, p.id, s.id, k.id, v.n, s.kind, v.owner::uuid
  from pipelines p
  cross join (values
    ('d1', 'discovery_held', '11111111-1111-1111-1111-111111111111'),
    ('d2', 'discovery_held', null),
    ('d3', 'contract_out', null),
    ('d4', 'won', null)) v (n, st, owner)
  join pipeline_stages s on s.pipeline_id = p.id and s.key = v.st
  join contacts k on k.client_id = p.client_id;
insert into proposals (client_id, opportunity_id, created_by)
  select client_id, id, '11111111-1111-1111-1111-111111111111' from opportunities;

create temp table fx as
select
  (select id from opportunities where name = 'd1') as d1,
  (select id from opportunities where name = 'd2') as d2,
  (select id from opportunities where name = 'd3') as d3,
  (select id from opportunities where name = 'd4') as d4,
  (select p.id from proposals p join opportunities o on o.id = p.opportunity_id where o.name = 'd1') as p1,
  (select p.id from proposals p join opportunities o on o.id = p.opportunity_id where o.name = 'd2') as p2,
  (select p.id from proposals p join opportunities o on o.id = p.opportunity_id where o.name = 'd3') as p3,
  (select p.id from proposals p join opportunities o on o.id = p.opportunity_id where o.name = 'd4') as p4,
  (now() at time zone 'America/Chicago')::date as today;
grant select on fx to authenticated, anon;

-- Task 84c (Ruling EN154): the app's send. The owner's proposal_send, then, when it made the link, the server issues the token's hash
-- (proposal_issue_token, the service role). The tests name a link by that token.
create function pg_temp.send(p_proposal bigint, p_content jsonb, p_valid date, p_hash bytea) returns jsonb language plpgsql as $$
declare
  v_role text := current_setting('role');
  v_sent jsonb := public.proposal_send(p_proposal, p_content, p_valid);
begin
  if (v_sent ->> 'new_link')::boolean and p_hash is not null then
    perform set_config('role', 'service_role', true);
    perform public.proposal_issue_token(p.client_id, p.id, p_hash) from public.proposals p where p.id = p_proposal;
    perform set_config('role', v_role, true);
  end if;
  return v_sent;
end $$;

-- ---------------------------------------------------------------- owner M (MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.send((select p1 from fx), '{"mode": "proposal", "note": "first"}', (select today + 30 from fx), sha256(convert_to('Trifecta_proposal-link_fixture_token_000001', 'UTF8'))), '{"version": 1, "new_link": true}'::jsonb, 'the first send makes version 1 and the link');
select is((select s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select d1 from fx)), 'proposal_sent', 'an open deal moves forward to Proposal sent');
select is((select link_expires_at from proposals where id = (select p1 from fx)), (select ((today + 31)::timestamp at time zone 'America/Chicago') from fx), 'the link lives to the end of the valid-until day in Chicago, not UTC');
select is((select body ->> 'text' from activities where opportunity_id = (select d1 from fx) and type = 'system' order by id desc limit 1), 'Proposal v1 sent', 'the send writes the timeline');
select is(pg_temp.send((select p1 from fx), '{"mode": "proposal", "note": "second"}', (select today + 30 from fx), null), '{"version": 2, "new_link": false}'::jsonb, 'a later send makes version 2');
select ok((select link_token_hash = sha256(convert_to('Trifecta_proposal-link_fixture_token_000001', 'UTF8')) from proposals where id = (select p1 from fx)), 'a later send keeps the link');
select is((select count(*) from activities where opportunity_id = (select d1 from fx) and type = 'stage_change'), 1::bigint, 'a deal already at Proposal sent does not move again');
select is(to_regprocedure('public.proposal_send(bigint, jsonb, date, bytea)'), null, 'the first send''s link is the server''s: proposal_send takes no hash (EN154)');
select throws_ok($$select pg_temp.send((select p2 from fx), '{"mode": "proposal"}', (select today - 1 from fx), sha256(convert_to('Trifecta_proposal-link_fixture_token_000002', 'UTF8')))$$, 'PR002', null, 'a valid-until day in the past is refused');
select throws_ok($$select pg_temp.send((select p1 from fx), '{"mode": "proposal"}', null, null)$$, 'PR002', null, 'a missing valid-until day is refused');
select throws_ok($$select pg_temp.send((select p1 from fx), '{"mode": "proposal"}', 'infinity', null)$$, 'PR002', null, 'an endless valid-until day is refused');
select lives_ok($$select pg_temp.send((select p2 from fx), '{"mode": "breakdown"}', (select today + 30 from fx), sha256(convert_to('Trifecta_proposal-link_fixture_token_000002', 'UTF8')))$$, 'a breakdown sends');
select is((select s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select d2 from fx)), 'breakdown_delivered', 'a breakdown moves the deal to Breakdown delivered');
select is(pg_temp.send((select p2 from fx), '{"mode": "breakdown"}', (select today + 30 from fx), sha256(convert_to('Trifecta_proposal-link_fixture_token_000007', 'UTF8'))), '{"version": 2, "new_link": false}'::jsonb, 'an overlapping first send reports no new link (F14)');
select ok((select link_token_hash = sha256(convert_to('Trifecta_proposal-link_fixture_token_000002', 'UTF8')) from proposals where id = (select p2 from fx)), 'an overlapping first send keeps the first link');
-- p3 sends a breakdown (target position 2 < contract_out's 4) with T3, and p4 a proposal (won deal) with T4
do $$ begin
  perform pg_temp.send((select p3 from fx), '{"mode": "breakdown"}', (select today + 30 from fx), sha256(convert_to('Trifecta_proposal-link_fixture_token_000003', 'UTF8')));
  perform pg_temp.send((select p4 from fx), '{"mode": "proposal"}', (select today + 30 from fx), sha256(convert_to('Trifecta_proposal-link_fixture_token_000004', 'UTF8')));
end $$;
select is((select s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select d3 from fx)), 'contract_out', 'a send never moves a deal backward');
select is((select status from opportunities where id = (select d4 from fx)), 'won', 'a closed deal does not move');
select throws_ok($$delete from opportunities where id = (select d1 from fx)$$, 'PR004', null, 'a deal with a sent proposal cannot be deleted (ruling PG10)');
select throws_ok($$select proposal_view('Trifecta_proposal-link_fixture_token_000001', false)$$, '42501', null, 'a signed-in user cannot call proposal_view');

-- ---------------------------------------------------------------- staff S (MFA done)
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select throws_ok($$select pg_temp.send((select p1 from fx), '{"mode": "proposal"}', (select today + 30 from fx), null)$$, 'PR001', null, 'staff cannot send a proposal');

-- ---------------------------------------------------------------- anon (the public page); superuser checks follow each call
reset role;
set local request.jwt.claims = '{"role":"anon"}';
set local role anon;
select ok((select proposal_view('Trifecta_proposal-link_fixture_token_000001', false) -> 'content' ->> 'note') = 'second', 'a valid token returns the latest version');
select is((select array_agg(k order by k) from jsonb_object_keys(proposal_view('Trifecta_proposal-link_fixture_token_000001', false)) k), array['content', 'valid_until'], 'anon gets only the content and the valid-until day');
reset role;
select is((select array[visit_count, (select count(*)::int from activities where body ->> 'text' like 'Proposal v2 opened%')] from proposals where id = (select p1 from fx)), array[0, 0], 'reading the page (p_record false) writes nothing');

set local role anon;
do $$ begin perform proposal_view('Trifecta_proposal-link_fixture_token_000001', true); end $$;
reset role;
select is((select array[visit_count::text, (select body ->> 'text' from activities where body ->> 'text' like 'Proposal v2 opened%')] from proposals where id = (select p1 from fx)), array['1', 'Proposal v2 opened (visit 1)'], 'the first visit is counted on the timeline');
select is((select row(title, assignee_user_id, due_at)::text from tasks where opportunity_id = (select d1 from fx)), (select row('Proposal opened: follow up', '11111111-1111-1111-1111-111111111111'::uuid, ((today + time '23:59') at time zone 'America/Chicago'))::text from fx), 'the first visit makes one follow-up task for the deal owner, due today');

set local role anon;
do $$ begin perform proposal_view('Trifecta_proposal-link_fixture_token_000001', true); end $$;
reset role;
select is((select array[visit_count, (select count(*)::int from tasks where opportunity_id = (select d1 from fx))] from proposals where id = (select p1 from fx)), array[1, 1], 'a repeat within 30 minutes writes nothing');

update proposals set last_viewed_at = now() - interval '31 minutes' where id = (select p1 from fx);
set local role anon;
do $$ begin perform proposal_view('Trifecta_proposal-link_fixture_token_000001', true); end $$;
reset role;
select is((select array[visit_count, (select count(*)::int from tasks where opportunity_id = (select d1 from fx))] from proposals where id = (select p1 from fx)), array[2, 1], 'a later visit is counted, and no second task while the first is open');

update tasks set done_at = now() where opportunity_id = (select d1 from fx);
update proposals set last_viewed_at = now() - interval '31 minutes' where id = (select p1 from fx);
set local role anon;
do $$ begin perform proposal_view('Trifecta_proposal-link_fixture_token_000001', true); end $$;
reset role;
select is((select count(*) from tasks where opportunity_id = (select d1 from fx)), 2::bigint, 'a visit after the task is done makes a new one');

set local role anon;
do $$ begin perform proposal_view('Trifecta_proposal-link_fixture_token_000002', true); end $$;
reset role;
select is((select assignee_user_id from tasks where opportunity_id = (select d2 from fx)), '11111111-1111-1111-1111-111111111111'::uuid, 'without a deal owner the sender gets the task');

-- dead links: every kind returns null, the same as the others
set local role anon;
select ok((select bool_and(proposal_view(t, true) is null) from unnest(array['Trifecta_proposal-link_fixture_token_00000', 'Trifecta_proposal-link_fixture_token_0000011', 'Trifecta_proposal-link_fixture_token_00000=', 'Trifecta_proposal-link_fixture_token_00000 ', 'Trifecta_proposal-link_fixture_token_00000/', null]) t), 'a malformed token returns null');
select is(proposal_view('Trifecta_proposal-link_fixture_token_000009', true), null, 'a well-formed wrong token returns null');
reset role;
update proposals set link_expires_at = now() - interval '1 second' where id = (select p2 from fx);
set local role anon;
select is(proposal_view('Trifecta_proposal-link_fixture_token_000002', false), null, 'an expired link returns null');
reset role;
update proposals set link_revoked_at = now() where id = (select p3 from fx);
set local role anon;
select is(proposal_view('Trifecta_proposal-link_fixture_token_000003', false), null, 'a turned-off link returns null');
reset role;
do $$ begin -- New link: the server issues the new token (EN154)
  perform proposal_issue_token(p.client_id, p.id, sha256(convert_to('Trifecta_proposal-link_fixture_token_000005', 'UTF8'))) from proposals p where p.id = (select p1 from fx);
end $$;
set local role anon;
select is(proposal_view('Trifecta_proposal-link_fixture_token_000001', false), null, 'the old token stops working after a new link');
select isnt(proposal_view('Trifecta_proposal-link_fixture_token_000005', false), null, 'the new token works');
select throws_ok($$select count(*) from proposals$$, '42501', null, 'anon cannot read proposals');
select throws_ok($$select count(*) from proposal_versions$$, '42501', null, 'anon cannot read proposal versions');
select throws_ok($$select count(*) from agency_offer$$, '42501', null, 'anon cannot read plans and prices');
-- the dead links again, now asking to record a visit
do $$ begin
  perform proposal_view(t, true)
  from unnest(array['Trifecta_proposal-link_fixture_token_000001', 'Trifecta_proposal-link_fixture_token_000002',
                    'Trifecta_proposal-link_fixture_token_000003', 'Trifecta_proposal-link_fixture_token_000009']) t;
end $$;
reset role;
select is((select array[sum(visit_count)::int, (select count(*)::int from activities where body ->> 'text' like 'Proposal v% opened%'), (select count(*)::int from tasks)] from proposals), array[4, 4, 3], 'a dead link records no visit, activity or task');

-- ---------------------------------------------------------------- catalog
select is((select array[has_function_privilege('anon', 'public.proposal_view(text, boolean)', 'execute'), has_function_privilege('authenticated', 'public.proposal_view(text, boolean)', 'execute')]), array[true, false], 'only anon executes proposal_view');
select is((select array[has_function_privilege('anon', 'public.proposal_send(bigint, jsonb, date)', 'execute'), has_function_privilege('authenticated', 'public.proposal_send(bigint, jsonb, date)', 'execute')]), array[false, true], 'only authenticated executes proposal_send');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.proposal_view(text, boolean)'::regprocedure), 'proposal_view is security definer with an empty search_path');
select ok((select not prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.proposal_send(bigint, jsonb, date)'::regprocedure), 'proposal_send is security invoker with an empty search_path');
select is(encode(sha256(convert_to('Trifecta_proposal-link_fixture_token_000001', 'UTF8')), 'hex'), '6e2229f353728e0c9d5c4a26c3cced2b25e204fa7c1c726c84dea63a5ba642e5', 'Postgres sha256 matches the Node fixture hash (Task 9)');

select * from finish();
rollback;
