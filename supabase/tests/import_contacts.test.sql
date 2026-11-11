begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(84);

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
-- M  = staff of agency 1 (assigned to clients A and B)   M2 = owner of agency 2 (client C)
-- Client A has four contacts: PhoneOnly (phone), Existing (email, tags, custom, no last name), Priority X (email only),
-- Priority Y (phone only). Client C has one contact whose email and phone are also used in A.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name)
  select a.id, v.cn from agencies a
  join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (an, cn) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '11111111-1111-1111-1111-111111111111' from clients where name in ('A', 'B');
insert into contacts (client_id, first_name, phone)
  select id, 'PhoneOnly', '+15551234567' from clients where name = 'A';
insert into contacts (client_id, first_name, email, tags, custom)
  select id, 'Existing', 'fill@x.com', '{a,b}', '{"k1":1,"k2":2}' from clients where name = 'A';
insert into contacts (client_id, first_name, email)
  select id, 'Priority X', 'x@x.com' from clients where name = 'A';
insert into contacts (client_id, first_name, phone)
  select id, 'Priority Y', '+12125551234' from clients where name = 'A';
insert into contacts (client_id, first_name, email, phone)
  select id, 'Other agency', 'john@x.com', '+15551234567' from clients where name = 'C';

-- Tag cap (P5): Tagful has 49 tags, Overfull has 52 (stored before the cap existed).
insert into contacts (client_id, first_name, email, tags)
  select id, 'Tagful', 'tagful@x.com', array(select 'tag' || lpad(i::text, 2, '0') from generate_series(1, 49) i) from clients where name = 'A';
insert into contacts (client_id, first_name, email, tags)
  select id, 'Overfull', 'overfull@x.com', array(select 'tag' || lpad(i::text, 2, '0') from generate_series(1, 52) i) from clients where name = 'A';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c;
grant select on fx to authenticated, anon, service_role;

-- ---------------------------------------------------------------- member M (staff, MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from import_contacts((select a from fx), '[]'::jsonb)), 0::bigint,
  'an empty array imports nothing and returns no rows');

-- same email (any case) in one batch
create temp table r1 as
  select * from import_contacts((select a from fx), '[{"email":"John@X.com"},{"email":"john@x.com","first_name":"John"}]'::jsonb);
select is((select count(*) from r1 where created), 1::bigint, 'same email in one batch -> one contact');
select is((select array_agg(idx || ':' || created order by idx) from r1), array['1:true', '2:false'],
  'rows are numbered from 1 in input order; the second only updated');
select is((select count(distinct contact_id) from r1), 1::bigint, 'both rows report the same contact');
select is((select first_name from contacts where client_id = (select a from fx) and lower(email) = 'john@x.com'), 'John',
  'second row fills empty name');
select is((select email from contacts where client_id = (select a from fx) and lower(email) = 'john@x.com'), 'John@X.com',
  'the email is stored as first given');

-- phone match, and the contact keeps its id
create temp table r2 as
  select * from import_contacts((select a from fx), '[{"phone":"+15551234567"}]'::jsonb);
select is((select count(*) from r2 where created), 0::bigint, 'phone match updates existing');
select is((select contact_id from r2), (select id from contacts where first_name = 'PhoneOnly'), 'and reports the existing contact');
select is((select count(*) from contacts where client_id = (select a from fx) and phone = '+15551234567'), 1::bigint,
  'no second contact with that phone in the client');

-- other clients get their own contacts
select is((select count(*) from import_contacts((select b from fx), '[{"email":"john@x.com"}]'::jsonb) where created), 1::bigint,
  'other client gets its own contact');
select is((select count(*) from contacts where client_id = (select a from fx) and lower(email) = 'john@x.com'), 1::bigint,
  'and the first client still has just its own');
select is((select count(*) from import_contacts((select b from fx), '[{"phone":"+15551234567"}]'::jsonb) where created), 1::bigint,
  'a phone used in another client does not match');

-- matched rows only fill gaps
select lives_ok($$select * from import_contacts((select a from fx), '[{"email":"FILL@x.com","first_name":"Changed","last_name":"Filled"}]'::jsonb)$$,
  'a row matching by email in another case is accepted');
select is((select first_name from contacts where email = 'fill@x.com'), 'Existing', 'a filled column is never overwritten');
select is((select last_name from contacts where email = 'fill@x.com'), 'Filled', 'an empty column is filled');

create temp table r_tags as select * from import_contacts((select a from fx), '[{"email":"fill@x.com","tags":["b"," c ","c","","d"]}]'::jsonb);
select is((select tags from contacts where email = 'fill@x.com'), array['a', 'b', 'c', 'd'], 'tags are unioned without duplicates, trimmed, blanks dropped');

create temp table r_custom as select * from import_contacts((select a from fx), '[{"email":"fill@x.com","custom":{"k2":9,"k3":"x"}}]'::jsonb);
select is((select custom from contacts where email = 'fill@x.com'), '{"k1":1,"k2":9,"k3":"x"}'::jsonb,
  'custom is merged and incoming keys win');

-- match order: email first, then phone
create temp table r3 as
  select * from import_contacts((select a from fx), '[{"email":"x@x.com","phone":"+12125551234","first_name":"Ignored"}]'::jsonb);
select is((select contact_id from r3), (select id from contacts where first_name = 'Priority X'), 'email is matched before phone');
select is((select phone from contacts where first_name = 'Priority X'), '+12125551234', 'the email match gets the missing phone');
select is((select email from contacts where first_name = 'Priority Y'), null, 'the phone-only contact is left alone');

create temp table r4 as
  select * from import_contacts((select a from fx), '[{"email":"new@x.com","phone":"+15551234567"}]'::jsonb);
select is((select array[contact_id::text, created::text] from r4),
  array[(select id::text from contacts where first_name = 'PhoneOnly'), 'false'], 'phone is matched when the email matches nothing');
select is((select email from contacts where first_name = 'PhoneOnly'), 'new@x.com', 'and the phone match gets the new email');

-- rows created earlier in the same call are matched
create temp table r5 as
  select * from import_contacts((select a from fx), '[{"phone":"+14155550123"},{"phone":"+14155550123","last_name":"Ng"}]'::jsonb);
select is((select count(*) from r5 where created), 1::bigint, 'same phone twice in one batch -> one contact');
select is((select last_name from contacts where phone = '+14155550123' and client_id = (select a from fx)), 'Ng', 'second row fills the empty last name');

-- no dedupe key
select is((select count(*) from import_contacts((select a from fx), '[{"first_name":"Anon"},{"first_name":"Anon"}]'::jsonb) where created), 2::bigint,
  'rows with neither email nor phone are always new contacts');
select is((select count(*) from contacts where first_name = 'Anon' and client_id = (select a from fx)), 2::bigint, 'and both are stored');
create temp table r_blank as select * from import_contacts((select a from fx), '[{"email":"  ","phone":"","first_name":" Blank "}]'::jsonb);
select is((select array[first_name, coalesce(email, 'null'), coalesce(phone, 'null')] from contacts where first_name = 'Blank'),
  array['Blank', 'null', 'null'], 'blank text is stored as null and trimmed');

-- missing_required: a required custom field matters only when a row would create a contact (ruling 25)
create temp table r6 as
  select * from import_contacts((select a from fx), jsonb_build_array(
    jsonb_build_object('email', 'req@x.com', 'missing_required', jsonb_build_array('system_type')),
    jsonb_build_object('email', 'req@x.com', 'first_name', 'Later'),
    jsonb_build_object('email', 'fill@x.com', 'source', 'csv', 'missing_required', jsonb_build_array('zone')),
    jsonb_build_object('first_name', 'EmptyList', 'missing_required', jsonb_build_array())));
select is((select array[(contact_id is null)::text, created::text] from r6 where idx = 1), array['true', 'false'],
  'a new contact missing a required field is not created and comes back as (idx, null, false)');
select is((select array_agg(first_name) from contacts where email = 'req@x.com'), array['Later'],
  'nothing was stored for it, so a later row with that email creates the contact');
select is((select created from r6 where idx = 2), true, 'and that later row is reported as created');
select is((select array[created::text, (contact_id = (select id from contacts where email = 'fill@x.com'))::text] from r6 where idx = 3),
  array['false', 'true'], 'a row that matches a contact updates it even when a required field is missing');
select is((select source from contacts where email = 'fill@x.com'), 'csv', 'and the update is applied');
select is((select created from r6 where idx = 4), true, 'an empty missing_required list does not stop a create');

-- bad input leaves nothing behind
select throws_ok(
  $$select * from import_contacts((select a from fx), '[{"email":"atomic@x.com"},{"phone":"bad"}]'::jsonb)$$, '23514', null,
  'a row the table refuses fails the whole call');
select is((select count(*) from contacts where email = 'atomic@x.com'), 0::bigint, 'and the rows before it are not kept');
select throws_ok($$select * from import_contacts((select a from fx), '{"a":1}'::jsonb)$$, '22023', 'rows must be a JSON array', 'rows must be an array');
select throws_ok($$select * from import_contacts((select a from fx), null)$$, '22023', 'rows must be a JSON array', 'rows must not be null');

-- another agency's client: row-level security refuses, and its contact is untouched
select throws_ok(
  $$select * from import_contacts((select c from fx), '[{"email":"john@x.com","first_name":"Hacked"}]'::jsonb)$$, '42501', null,
  'a member cannot import into another agency''s client');
-- a client the caller cannot see is refused before any work (and before the lock), even with no rows to import
select throws_ok($$select * from import_contacts((select c from fx), '[]'::jsonb)$$, '42501', 'client not found',
  'a client the caller cannot see raises before doing any work');
select throws_ok($$select * from import_contacts(0, '[]'::jsonb)$$, '42501', 'client not found', 'so does a client that does not exist');

-- a contact has at most 50 tags (P5): the stored tags stay first, the new ones fill the room that is left, and the rest is reported
create temp table r_cap as
  select * from import_contacts((select a from fx), '[{"email":"tagful@x.com","tags":["tag01","new1","new2","new3"]}]'::jsonb);
select is((select array[tags_dropped::text, created::text] from r_cap), array['2', 'false'],
  '49 stored tags and 3 new ones: 1 fits, 2 are reported as dropped');
select is((select array[cardinality(tags)::text, tags[1], tags[49], tags[50]] from contacts where email = 'tagful@x.com'),
  array['50', 'tag01', 'tag49', 'new1'], 'the contact has 50 tags, the stored ones first and the first new tag after them');
create temp table r_full as
  select * from import_contacts((select a from fx), '[{"email":"tagful@x.com","tags":["new1","tag02","late"]}]'::jsonb);
select is((select tags_dropped from r_full), 1, 'a full contact drops a new tag, and a tag it already has counts as nothing new');
select is((select cardinality(tags) from contacts where email = 'tagful@x.com'), 50, 'and stays at 50');
create temp table r_over as
  select * from import_contacts((select a from fx), '[{"email":"overfull@x.com","tags":["tag01","zzz"]}]'::jsonb);
select is((select array[tags_dropped::text, created::text] from r_over), array['1', 'false'], 'a contact stored with more than 50 tags takes no new tag');
select is((select cardinality(tags) from contacts where email = 'overfull@x.com'), 52, 'and keeps every tag it had');
create temp table r_many as
  select * from import_contacts((select a from fx), jsonb_build_array(jsonb_build_object('email', 'many@x.com', 'tags', (select jsonb_agg('t' || i) from generate_series(1, 55) i))));
select is((select array[tags_dropped::text, created::text] from r_many), array['5', 'true'], 'a new contact is created with 50 tags and the other 5 are reported');
select is((select array[cardinality(tags)::text, tags[50]] from contacts where email = 'many@x.com'), array['50', 't50'], 'the first 50 are kept in order');
select is((select array_agg(tags_dropped order by idx) from import_contacts((select a from fx),
  '[{"email":"fill@x.com","tags":["a","c"]},{"first_name":"Req","missing_required":["k"]},{"email":"plain@x.com","tags":["p"]}]'::jsonb)),
  array[0, 0, 0], 'a row that drops nothing, and a row that is not created, report 0');

-- imported_at (design pass ruling D-R2): set when an import CREATES a contact and by nothing else, so the dashboard's "New leads this week" can leave imports out
select col_type_is('public', 'contacts', 'imported_at', 'timestamp with time zone', 'imported_at is a timestamptz');
select col_is_null('public', 'contacts', 'imported_at', 'imported_at may be null (a contact made by hand has none)');
select is((select count(*) from contacts where client_id = (select a from fx) and lower(email) in ('john@x.com', 'many@x.com', 'plain@x.com') and imported_at = now()),
  3::bigint, 'contacts an import created have imported_at set');
select is((select count(*) from contacts where client_id = (select a from fx) and first_name = 'Anon' and imported_at is not null),
  2::bigint, 'including rows with neither email nor phone');
select is((select count(*) from contacts where client_id = (select a from fx) and first_name in ('PhoneOnly', 'Existing', 'Priority X', 'Priority Y', 'Tagful', 'Overfull') and imported_at is not null),
  0::bigint, 'contacts an import only updated (their email, phone, tags and custom filled) keep imported_at null');
select is((select count(*) from contacts where email = 'req@x.com' and imported_at is null), 0::bigint, 'a contact created by a later row has it too');
create temp table r_ghl as select * from import_contacts((select a from fx), '[{"email":"ghl@x.com"}]'::jsonb, true);
select is((select imported_at from contacts where email = 'ghl@x.com'), now(), 'a fill-only import (the GHL import) sets imported_at on the contacts it creates');
select lives_ok($$insert into contacts (client_id, first_name) select a, 'Manual' from fx$$, 'a contact can be made by hand');
select is((select imported_at from contacts where first_name = 'Manual' and client_id = (select a from fx)), null::timestamptz, 'and it has no imported_at');
update contacts set imported_at = '2020-01-01T00:00:00Z' where email = 'many@x.com';
create temp table r_again as select * from import_contacts((select a from fx), '[{"email":"many@x.com","last_name":"Again"}]'::jsonb);
select is((select imported_at from contacts where email = 'many@x.com'), '2020-01-01T00:00:00Z'::timestamptz, 'a later import that matches the contact does not touch imported_at');
-- Task R6d-3c (C241): a row's "lead": true makes the contact it creates a lead (no imported_at) in that same insert, so a webhook's new
-- contact (an email or a text from someone new) is never left an import when a second write fails; a contact it matches is unchanged
create temp table r_lead as select * from import_contacts((select a from fx),
  '[{"email":"lead@x.com","lead":true},{"email":"notlead@x.com","lead":"true"},{"email":"many@x.com","lead":true}]'::jsonb, true);
select is((select array_agg(created order by idx) from r_lead), array[true, true, false], 'lead rows create, or match, as any row does');
select is((select imported_at from contacts where email = 'lead@x.com'), null::timestamptz, 'a row with lead true creates a lead: no imported_at');
select is((select imported_at from contacts where email = 'notlead@x.com'), now(), 'only the JSON true counts: the text "true" still makes an import');
select is((select imported_at from contacts where email = 'many@x.com'), '2020-01-01T00:00:00Z'::timestamptz, 'a lead row that matches a contact leaves its imported_at');

-- overlapping imports into one client wait for each other: the transaction holds an advisory lock on the client
select is(
  (select count(*) from pg_locks l cross join (select hashtextextended('import_contacts:' || a, 0) as k from fx) f
   where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1
     and l.classid::bigint = ((f.k >> 32) & 4294967295) and l.objid::bigint = (f.k & 4294967295)),
  1::bigint, 'an import holds the client''s advisory lock until its transaction ends');
select is(
  (select count(*) from pg_locks l cross join (select hashtextextended('import_contacts:' || c, 0) as k from fx) f
   where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1
     and l.classid::bigint = ((f.k >> 32) & 4294967295) and l.objid::bigint = (f.k & 4294967295)),
  0::bigint, 'and a client the caller cannot see is refused before that lock is taken');

reset role;
select is((select first_name from contacts where client_id = (select c from fx)), 'Other agency', 'and that client''s contact is unchanged');

-- ---------------------------------------------------------------- no MFA, no login
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select * from import_contacts((select a from fx), '[{"email":"mfa@x.com"}]'::jsonb)$$, '42501', null, 'importing needs MFA');

reset role;
set local role anon;
select throws_ok($$select * from import_contacts(1, '[]'::jsonb)$$, '42501', null, 'anon cannot call it');

-- ---------------------------------------------------------------- the sync worker (service_role)
reset role;
set local role service_role;
select results_eq(
  $$select created from import_contacts((select a from fx), '[{"email":"worker-new@x.com","first_name":"Worker"}]'::jsonb)$$,
  $$values (true)$$, 'service_role (the GHL import) can create a contact');
select results_eq(
  $$select created from import_contacts((select a from fx), '[{"email":"WORKER-NEW@x.com"}]'::jsonb)$$,
  $$values (false)$$, 'and a second call finds it by email instead of creating another');
select is(
  (select count(*) from contacts where client_id = (select a from fx) and lower(email) = 'worker-new@x.com'),
  1::bigint, 'one contact exists for it');
select throws_ok($$select * from import_contacts(0, '[{"email":"nobody@x.com"}]'::jsonb)$$, '42501', null, 'a client that does not exist is refused');

-- p_fill_only (ruling 42, the GHL import): a stored custom key is never overwritten; an empty one is filled; a new one is added
update contacts set custom = '{"k1":null,"k2":"keep"}'::jsonb where email = 'fill@x.com';
select lives_ok(
  $$select * from import_contacts((select a from fx), '[{"email":"fill@x.com","custom":{"k1":5,"k2":"new","k3":"added"}}]'::jsonb, true)$$,
  'a fill-only import is accepted');
select is((select custom from contacts where email = 'fill@x.com'), '{"k1":5,"k2":"keep","k3":"added"}'::jsonb,
  'with p_fill_only a stored key stays, a stored null is filled and a new key is added');
-- without it (the CSV import) the incoming keys still win
select lives_ok(
  $$select * from import_contacts((select a from fx), '[{"email":"fill@x.com","custom":{"k2":"csv"}}]'::jsonb)$$,
  'an import without p_fill_only is accepted');
select is((select custom from contacts where email = 'fill@x.com'), '{"k1":5,"k2":"csv","k3":"added"}'::jsonb,
  'and without it the incoming key wins');

-- the cap holds in fill-only mode too, and does not touch the custom keys it fills
select is((select array[tags_dropped::text, created::text] from import_contacts((select a from fx),
  '[{"email":"tagful@x.com","tags":["one-more"],"custom":{"k9":1}}]'::jsonb, true)),
  array['1', 'false'], 'with p_fill_only a full contact also drops the new tag');
select is((select array[cardinality(tags)::text, custom::text] from contacts where email = 'tagful@x.com'),
  array['50', '{"k9": 1}'], 'and its custom key is still filled');

-- the tenant boundary: client C has a contact with the same email and phone as one in A; an import into A never touches it
select lives_ok(
  $$select * from import_contacts((select a from fx), '[{"email":"john@x.com","phone":"+15551234567","first_name":"Hacked","custom":{"k":1}}]'::jsonb, true)$$,
  'the worker imports a contact whose email and phone another client also has');
select is(
  (select array[first_name, email, phone, tags::text, custom::text, count(*) over ()::text] from contacts where client_id = (select c from fx)),
  array['Other agency', 'john@x.com', '+15551234567', '{}', '{}', '1'], 'and that other client''s contact is untouched');

-- ---------------------------------------------------------------- catalog guards
reset role;

select is(
  (select array_agg(has_function_privilege(r.role, 'public.import_contacts(bigint, jsonb, boolean)', 'execute') order by r.role)
   from (values ('anon'), ('authenticated'), ('service_role')) r (role)),
  array[false, true, true], 'import_contacts is executable by authenticated and service_role, not anon');
select is(
  (select count(*) from pg_proc
   where oid = 'public.import_contacts(bigint, jsonb, boolean)'::regprocedure
     and (prosecdef or proconfig is null or not proconfig @> array['search_path=""'])),
  0::bigint, 'import_contacts is security invoker with an empty search_path');
select is(
  (select pg_get_function_result('public.import_contacts(bigint, jsonb, boolean)'::regprocedure)),
  'TABLE(idx integer, contact_id bigint, created boolean, tags_dropped integer)', 'import_contacts returns idx, contact_id, created and tags_dropped');
select is(
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'import_contacts'),
  1::bigint, 'there is one import_contacts (the two-argument version was replaced, not overloaded)');

select * from finish();
rollback;
