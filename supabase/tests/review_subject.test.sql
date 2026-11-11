begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(16);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task 31b (EN183): each review gets its own run. "Review received" names the review as its subject (subject_type review, subject_id
-- reviews.id), the matcher starts one run per review, a workflow publishes for reviews, a Google disconnect removes the client's locations
-- (their reviews go with them, M1), and the daily purge clears a location snapshot not refreshed in 30 days; a run whose review was purged
-- stays as it was (the step and the run log say the review is no longer kept).
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10): M = owner, D = admin of agency 1; clients A and B.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('55555555-5555-5555-5555-555555555555', 'admin')) v (u, r) on true;
insert into clients (agency_id, name, created_at) select a.id, v.c, now() - interval '1 day' from agencies a join (values ('A'), ('B')) v (c) on true;
insert into review_locations (client_id, location_ref, title) select id, 'accounts/1/locations/' || id, 'Main St' from clients;
insert into connections (client_id, provider, status, account_ref) select id, 'google', 'connected', 'owner@example.test' from clients;
insert into connections (client_id, provider, status) select id, 'resend', 'pending' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select 'accounts/1/locations/' || id from clients where name = 'A') as loc;
grant select on fx to authenticated, service_role;

create function pg_temp.def(p_subject text) returns jsonb language sql as $$
  select jsonb_build_object('schema', 1, 'triggers', '[{"id": "t_review01", "kind": "review.received", "params": {}}]'::jsonb,
                            'settings', jsonb_build_object('subject', p_subject, 'reentry', 'after_end'), 'goals', '[]'::jsonb,
                            'nodes', '[{"id": "n_wait0001", "type": "wait", "wait": {"kind": "duration", "minutes": 1440}, "max_days": 2}]'::jsonb);
$$;
create function pg_temp.rev(p_id text, p_at timestamptz) returns jsonb language sql as $$
  select jsonb_build_object('ref', (select loc from fx) || '/reviews/' || p_id, 'rating', 4, 'reviewer_name', 'Zoe Park', 'anonymous', false,
                            'comment', 'Great work', 'reviewed_at', p_at, 'updated_at', p_at);
$$;

-- ---------------------------------------------------------------- the subject type

insert into workflows (client_id, name, draft) select a, 'Each review', pg_temp.def('review') from fx;
insert into workflows (client_id, name, draft) select a, 'Odd subject', pg_temp.def('thing') from fx;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select is(workflow_publish((select id from workflows where name = 'Each review'), (select updated_at from workflows where name = 'Each review'), '{}'), 1,
  'a workflow for reviews publishes');
select throws_ok($$select workflow_publish((select id from workflows where name = 'Odd subject'), (select updated_at from workflows where name = 'Odd subject'), '{}')$$,
  'WF002', null, 'a subject the engine does not know is still refused');
select lives_ok($$select workflow_set_enabled((select id from workflows where name = 'Each review'), true)$$, 'and is switched on');
reset role;
select throws_ok($$insert into enrollments (client_id, workflow_id, subject_type, subject_id, test) select a, (select id from workflows where name = 'Each review'), 'thing', 1, true from fx$$,
  '23514', null, 'a run''s subject is still one of the known kinds');

-- ---------------------------------------------------------------- one run per review

select is(public.reviews_record((select a from fx), (select loc from fx), jsonb_build_array(pg_temp.rev('r1', now() - interval '2 hours'), pg_temp.rev('r2', now() - interval '1 hour')),
                                now() - interval '1 day'), 2, 'two new reviews in one poll emit two events');
select is((select array_agg(e.subject_type || ':' || (e.subject_id = r.id) order by e.id) from private.automation_events e join reviews r on 'review:' || r.review_ref = e.external_id
           where e.kind = 'review.received'),
  array['review:true', 'review:true'], 'each event names its own review as the subject');
select is((select count(*)::int from public.engine_match_events(50)), 2, 'the matcher starts two runs');
select is((select array_agg(e.subject_type || ':' || (e.subject_id = r.id)::text || ':' || coalesce(e.contact_id::text, 'none') order by e.id)
           from enrollments e join reviews r on r.id = e.subject_id
           where e.workflow_id = (select id from workflows where name = 'Each review') and e.status = 'active'),
  array['review:true:none', 'review:true:none'], 'one live run for each review, with no contact');
select is((select count(*)::int from enrollment_events where kind = 'blocked' and reason_code = 'REENTRY_LIVE'), 0, 'neither review is refused');

-- a run that failed holds only its own review
update enrollments set status = 'failed', error_code = 'GBP_FORBIDDEN' where subject_id = (select id from reviews where review_ref like '%/r1');
select is(public.reviews_record((select a from fx), (select loc from fx), jsonb_build_array(pg_temp.rev('r3', now() - interval '1 minute')), now() - interval '1 day'), 1, 'a third review');
select is((select count(*)::int from public.engine_match_events(50)), 1, 'starts its own run while another review''s run has failed');

-- an event that names a review of another client, or none, starts nothing
select public.engine_event_add((select a from fx), 'review.received', 'google', 'review:elsewhere', 'review',
                               (select max(id) + 1000 from reviews), null, '{"match": {}}');
select is((select count(*)::int from public.engine_match_events(50)), 0, 'a review that is not the client''s is no subject');

-- ---------------------------------------------------------------- the purge (EN172, M1)

update review_locations set average_rating = 4.5, total_reviews = 12, polled_at = now() - interval '31 days' where client_id = (select a from fx);
update review_locations set average_rating = 4.0, total_reviews = 3, polled_at = now() - interval '1 day' where client_id = (select b from fx);
update reviews set fetched_at = now() - interval '31 days' where review_ref like '%/r2';
select private.reviews_purge();
select is((select array_agg(coalesce(average_rating::text, 'none') || '/' || coalesce(total_reviews::text, 'none') order by client_id) from review_locations),
  array['none/none', '4.0/3'], 'a snapshot Google has not refreshed in 30 days is cleared; a recent one stays');
select is((select array_agg(e.status order by e.id) from enrollments e where e.workflow_id = (select id from workflows where name = 'Each review') and e.subject_id not in (select id from reviews)),
  array['active'], 'the run of a purged review is left as it was (its step and the run log say the review is no longer kept)');

-- ---------------------------------------------------------------- a Google disconnect (M1)

set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select connection_disconnect((select a from fx), 'resend');
reset role;
select is((select count(*)::int from review_locations where client_id = (select a from fx)), 1, 'another provider''s disconnect keeps the locations');
set local role authenticated;
select connection_disconnect((select a from fx), 'google');
reset role;
select is((select array_agg(client_id order by client_id) from (select client_id from review_locations union all select client_id from reviews) x),
  array[(select b from fx)], 'a Google disconnect removes that client''s locations and their reviews, and no other client''s');

select * from finish();
rollback;
