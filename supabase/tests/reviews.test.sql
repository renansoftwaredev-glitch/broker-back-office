begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(47);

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

-- Google Business Profile reviews (engine Task 31; EN171-EN173): the locations an owner chose, the reviews the poll stores (reviews_record:
-- review.received once for a review written after the cursor, the goal's contact by full name, a "Who left this review?" task when the name
-- fits two), a reply posted (review_replied), the owner-only switch for workflow replies, the 30-day purge, and who reads and runs what.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10):
-- M = owner of agency 1 (client A)   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2 (client C)
-- A has contacts Ann Lee (k1), ann  lee (k2, the same name written otherwise) and Bob Ray (k3); review-request runs wait for a review.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a
  join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name, last_name)
  select c.id, v.f, v.l from clients c join (values ('Ann', 'Lee'), ('Bob', 'Ray')) v (f, l) on true where c.name = 'A';
insert into review_locations (client_id, location_ref, title) select id, 'accounts/1/locations/' || id, 'Main St' from clients;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select k.id from contacts k where k.first_name = 'Ann') as k1, (select k.id from contacts k where k.first_name = 'Bob') as k3,
       (select 'accounts/1/locations/' || id from clients where name = 'A') as loc,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '55555555-5555-5555-5555-555555555555'::uuid as d,
       '44444444-4444-4444-4444-444444444444'::uuid as s, '22222222-2222-2222-2222-222222222222'::uuid as m2;
grant select on fx to authenticated, service_role;

-- a review-request workflow (goal review.received) with one live run per contact of A
insert into workflows (client_id, name, draft, trigger_kinds) select a, 'Review request', '{}', '{opportunity.stage_entered}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select client_id, id, 1, '{"goals": [{"on": "review.received", "then": {"exit": true}}]}' from workflows;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id)
  select v.client_id, v.workflow_id, v.id, k.id, 'contact', k.id from workflow_versions v join contacts k on k.client_id = v.client_id;

-- rev(ref id, name, written at, anonymous): one review of A's location as the poll maps it
create function pg_temp.rev(p_id text, p_name text, p_at timestamptz, p_anonymous boolean default false) returns jsonb language sql as $$
  select jsonb_build_object('ref', (select loc from fx) || '/reviews/' || p_id, 'rating', 5, 'reviewer_name', p_name, 'anonymous', p_anonymous,
                            'comment', 'Great work', 'reviewed_at', p_at, 'updated_at', p_at);
$$;
create function pg_temp.rec(p_reviews jsonb, p_after timestamptz) returns integer language sql as $$
  select public.reviews_record((select a from fx), (select loc from fx), p_reviews, p_after);
$$;
grant execute on function pg_temp.rev(text, text, timestamptz, boolean), pg_temp.rec(jsonb, timestamptz) to service_role;
create function pg_temp.events() returns setof private.automation_events language sql as $$
  select * from private.automation_events where kind = 'review.received' order by id;
$$;

-- ---------------------------------------------------------------- reviews_record

set local role service_role;
select is(pg_temp.rec(jsonb_build_array(pg_temp.rev('r1', 'Ann Lee', now() - interval '2 days')), null), 0, 'the first read stores what Google has and starts nothing');
select is(pg_temp.rec(jsonb_build_array(pg_temp.rev('r2', 'Zoe Park', now() - interval '1 hour')), now() - interval '1 day'), 1,
  'a review written after the cursor emits once');
select is(pg_temp.rec(jsonb_build_array(pg_temp.rev('r2', 'Zoe Park', now() - interval '1 hour')), now() - interval '1 day'), 0,
  'the same review again emits nothing');
reset role;
select is((select count(*) from reviews), 2::bigint, 'each review is stored once');
select is((select array[e.source, e.subject_type, (e.subject_id = (select id from reviews where review_ref like '%/r2'))::text, coalesce(e.contact_id::text, 'none'), e.payload::text]
           from pg_temp.events() e),
  array['google', 'review', 'true', 'none', jsonb_build_object('vars', jsonb_build_object('review_id', (select id from reviews where review_ref like '%/r2')), 'match', '{}'::jsonb)::text],
  'review.received is the review''s own (Task 31b: one run per review), keyed on the review, with the review''s id for {{event.review_id}}; a name that fits nobody has no contact');
select is((select array[rating::text, reviewer_name, comment] from reviews where review_ref like '%/r2'), array['5', 'Zoe Park', 'Great work'], 'its rating, name and words');
update reviews set fetched_at = now() - interval '3 days', comment = 'old' where review_ref like '%/r1';
set local role service_role;
select is(pg_temp.rec(jsonb_build_array(pg_temp.rev('r1', 'Ann Lee', now() - interval '2 days') || '{"comment": "Edited", "reply_text": "Thanks", "reply_state": "APPROVED"}'),
                      now() - interval '1 day'), 0, 'an edited review that was written before the cursor emits nothing');
reset role;
select is((select array[comment, reply_text, reply_state, (fetched_at > now() - interval '1 minute')::text] from reviews where review_ref like '%/r1'),
  array['Edited', 'Thanks', 'APPROVED', 'true'], 'it is refreshed from Google, its reply included, and counts as fetched now');

set local role service_role;
select is(pg_temp.rec(jsonb_build_array(pg_temp.rev('r3', '  bob   RAY ', now())), now() - interval '1 day'), 1, 'a review by a customer');
reset role;
select is((select contact_id from pg_temp.events() order by id desc limit 1), (select k3 from fx),
  'a reviewer whose full name is one waiting contact''s (case and spaces aside) names that contact, so the matcher ends the run on its goal');
set local role service_role;
select pg_temp.rec(jsonb_build_array(pg_temp.rev('r4', 'Bob Ray', now(), true)), now() - interval '1 day');
reset role;
select is((select contact_id from pg_temp.events() order by id desc limit 1), null, 'an anonymous reviewer is never matched');

-- a second Ann Lee waiting for a review: the name fits two customers
insert into contacts (client_id, first_name, last_name) select a, 'ann ', ' lee' from fx;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id)
  select v.client_id, v.workflow_id, v.id, k.id, 'contact', k.id from workflow_versions v join contacts k on k.client_id = v.client_id and k.first_name = 'ann ';
set local role service_role;
select pg_temp.rec(jsonb_build_array(pg_temp.rev('r5', 'Ann Lee', now())), now() - interval '1 day');
select pg_temp.rec(jsonb_build_array(pg_temp.rev('r5', 'Ann Lee', now())), now() - interval '1 day');
reset role;
select is((select contact_id from pg_temp.events() order by id desc limit 1), null, 'a name that fits two waiting customers names no contact, so no run ends');
select is((select array_agg(array[title, assignee_user_id::text, engine_key]) from tasks),
  array[array['Who left this review? The reviewer''s name matches 2 customers', (select m from fx)::text, 'review_match:' || (select id from reviews where review_ref like '%/r5')]],
  'and the owner gets one task, once, without the reviewer''s name (fix round 1, I2: it would outlive the 30-day purge)');
select is((select count(*) from notifications where text ilike '%ann%'), 0::bigint, 'nor is the name in any alert');
select is((select array_agg(user_id::text order by user_id) from notifications), array[(select m from fx)::text, (select d from fx)::text],
  'each owner and admin gets an alert');
select is((select link from notifications limit 1), '/clients/' || (select a from fx) || '/reviews', 'the alert opens the reviews');
-- a run that no longer waits (ended) does not count
update enrollments set status = 'completed' where contact_id = (select k1 from fx);
set local role service_role;
select pg_temp.rec(jsonb_build_array(pg_temp.rev('r6', 'Ann Lee', now())), now() - interval '1 day');
reset role;
select isnt((select contact_id from pg_temp.events() order by id desc limit 1), null, 'only live runs count: the other Ann Lee is named');
-- M7: a review stored again after a purge whose event was already added counts nothing
delete from reviews where review_ref like '%/r6';
set local role service_role;
select is(pg_temp.rec(jsonb_build_array(pg_temp.rev('r6', 'Ann Lee', now())), now() - interval '1 day'), 0, 'the count is of events added, not of inserts tried (fix round 1, M7)');
reset role;

set local role service_role;
select throws_ok($$select public.reviews_record((select c from fx), (select loc from fx), '[]', null)$$, 'P0002', null, 'another client''s location is refused');
select throws_ok($$select pg_temp.rec(jsonb_build_array(jsonb_build_object('ref', 'accounts/9/locations/9/reviews/x y')), null)$$, '23514', null, 'a review name that is not Google''s is refused');
reset role;

-- ---------------------------------------------------------------- review_locations_set

set local role service_role;
select lives_ok($$select public.review_locations_set((select a from fx), jsonb_build_array(
  jsonb_build_object('ref', (select loc from fx), 'title', 'Main Street', 'new_review_uri', 'https://g.page/r/x/review'),
  jsonb_build_object('ref', 'accounts/1/locations/77', 'title', 'Second St')), (select m from fx))$$, 'an owner''s choice is saved');
reset role;
select is((select array_agg(location_ref || ' ' || title order by title) from review_locations where client_id = (select a from fx)),
  array[(select loc from fx) || ' Main Street', 'accounts/1/locations/77 Second St'], 'the chosen locations, with Google''s names');
select is((select count(*) from reviews), 6::bigint, 'a kept location keeps its reviews');
select is((select array[action, actor_user_id::text, after::text] from audit_log order by id desc limit 1),
  array['review.locations_chosen', (select m from fx)::text, '{"locations": 2}'], 'the choice is audited with the member and the count');
set local role service_role;
select public.review_locations_set((select a from fx), jsonb_build_array(jsonb_build_object('ref', 'accounts/1/locations/77', 'title', 'Second St')), (select m from fx));
reset role;
select is((select count(*) from reviews where client_id = (select a from fx)), 0::bigint, 'a location no longer chosen goes with its reviews');
select is((select count(*) from review_locations where client_id = (select c from fx)), 1::bigint, 'another client''s locations stay');
set local role service_role;
select throws_ok($$select public.review_locations_set((select a from fx), '{}', (select m from fx))$$, '22023', null, 'a list is needed');
reset role;

-- ---------------------------------------------------------------- review_replied

insert into reviews (client_id, location_ref, review_ref) select a, 'accounts/1/locations/77', 'accounts/1/locations/77/reviews/q1' from fx;
set local role service_role;
select lives_ok($$select public.review_replied((select a from fx), (select id from reviews where review_ref like '%/q1'), 'Thank you, Ann!', 'PENDING', (select m from fx))$$,
  'a posted reply is saved');
select throws_ok($$select public.review_replied((select c from fx), (select id from reviews where review_ref like '%/q1'), 'x', null, (select m from fx))$$, 'P0002', null,
  'another client''s review is not changed');
reset role;
select is((select array[reply_text, reply_state, (replied_at is not null)::text] from reviews where review_ref like '%/q1'), array['Thank you, Ann!', 'PENDING', 'true'],
  'with its words, Google''s state and when');
select is((select array[action, actor_user_id::text, object_type, object_id, coalesce(after::text, '')] from audit_log order by id desc limit 1),
  array['review.replied', (select m from fx)::text, 'review', (select id from reviews where review_ref like '%/q1')::text, ''], 'audited with ids only and the member');
select throws_ok($$update reviews set reply_text = repeat('é', 2049) where review_ref like '%/q1'$$, '23514', null, 'a reply is at most 4,096 bytes');

-- ---------------------------------------------------------------- the switch (EN171)

select is((select count(*) from review_settings), 0::bigint, 'workflows may not post replies until the owner says so');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select public.review_auto_reply_set((select a from fx), true)$$, 'the owner turns it on');
select is((select array[auto_reply::text, changed_by::text, (changed_at is not null)::text] from review_settings), array['true', (select m from fx)::text, 'true'],
  'members read it, with who changed it and when');
reset role;
select is((select array[action, actor_user_id::text] from audit_log order by id desc limit 1), array['review.auto_reply_on', (select m from fx)::text], 'the change is audited');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.review_auto_reply_set((select a from fx), false)$$, 'CR007', 'Only the owner can change this.', 'an admin cannot');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.review_auto_reply_set((select a from fx), false)$$, 'CR007', null, 'nor staff');
select is((select count(*) from reviews), 1::bigint, 'staff of the client read its reviews');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select public.review_auto_reply_set((select a from fx), false)$$, '42501', null, 'not without MFA');
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.review_auto_reply_set((select a from fx), false)$$, '42501', null, 'another agency''s owner cannot reach it');
select is((select count(*) from reviews) + (select count(*) from review_settings) + (select count(*) from review_locations where client_id = (select a from fx)), 0::bigint,
  'nor read the client''s reviews, locations or switch');
select throws_ok($$select public.reviews_record((select c from fx), 'accounts/1/locations/1', '[]', null)$$, '42501', null, 'members never write reviews');
reset role;

-- ---------------------------------------------------------------- the 30-day purge (EN172)

select is((select schedule || ' ' || command from cron.job where jobname = 'reviews-purge'), '59 3 * * * select private.reviews_purge()', 'reviews are purged daily');
insert into reviews (client_id, location_ref, review_ref, fetched_at)
  select a, 'accounts/1/locations/77', 'accounts/1/locations/77/reviews/old', now() - interval '31 days' from fx;
select private.reviews_purge();
select is((select array_agg(review_ref) from reviews), array['accounts/1/locations/77/reviews/q1'], 'a review Google has not returned for 30 days goes');

-- ---------------------------------------------------------------- grants

select is((select count(*) from pg_proc p
           where p.oid in ('public.reviews_record(bigint, text, jsonb, timestamptz)'::regprocedure, 'public.review_locations_set(bigint, jsonb, uuid)'::regprocedure,
                           'public.review_replied(bigint, bigint, text, text, uuid)'::regprocedure, 'public.review_auto_reply_set(bigint, boolean)'::regprocedure)
             and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']),
  4::bigint, 'the four are postgres-owned definers with an empty search_path');
select is((select array_agg(f || ':' || r order by f, r) from unnest(array['anon', 'authenticated', 'service_role']) r,
             unnest(array['public.reviews_record(bigint, text, jsonb, timestamptz)', 'public.review_locations_set(bigint, jsonb, uuid)',
                          'public.review_replied(bigint, bigint, text, text, uuid)', 'public.review_auto_reply_set(bigint, boolean)', 'private.reviews_purge()']) f
           where has_function_privilege(r, f, 'execute')),
  array['public.review_auto_reply_set(bigint, boolean):authenticated', 'public.review_locations_set(bigint, jsonb, uuid):service_role',
        'public.review_replied(bigint, bigint, text, text, uuid):service_role', 'public.reviews_record(bigint, text, jsonb, timestamptz):service_role'],
  'the switch is the members'' (its own checks); the rest the service role''s; no API role runs the purge');

select * from finish();
rollback;
