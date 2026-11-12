begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(40);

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

-- Ruling 48: the contacts search runs in search_contacts, called with rpc (POST), so the search text is never in a URL.
-- Fixtures (superuser; rolled back at the end): M = staff of agency 1 (assigned to client A), M2 = owner of agency 2 (client C).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name)
  select a.id, v.cn from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, cn) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '11111111-1111-1111-1111-111111111111' from clients where name = 'A';
insert into contacts (client_id, first_name, last_name, email, phone, tags)
  select c.id, v.f, v.l, v.e, v.p, v.t from clients c,
  (values
    ('Pat', 'Rivera', 'pat.rivera@example.com', '+12124567890', array['vip']),
    ('Patty', 'Lane', 'patty@example.com', null, array[]::text[]),
    ('Sam', 'O''Brien', 'sam_obrien@example.com', null, array['vip', 'lead']),
    ('Fifty', '100% Pure', null, null, array[]::text[]),
    ('Back', 'Sla\sh', null, null, array[]::text[])
  ) v (f, l, e, p, t)
  where c.name = 'A';
insert into contacts (client_id, first_name, email) select id, 'Pat', 'pat@other.example' from clients where name = 'C';
-- 60 more contacts in A, for paging
insert into contacts (client_id, first_name) select c.id, 'Bulk' || g from clients c, generate_series(1, 60) g where c.name = 'A';

create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
  (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'C') as kc;
grant select on fx to authenticated, anon;

-- names(q, tag): first names found, in id order
create function pg_temp.names(p_q text, p_tag text default '') returns text language sql as $$
  select coalesce(string_agg(first_name, ',' order by id), '') from public.search_contacts((select a from fx), p_q, p_tag)
  where first_name not like 'Bulk%'
$$;

-- ---------------------------------------------------------------- member M (agency 1, MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.names('rivera'), 'Pat', 'last name, ignoring case');
select is(pg_temp.names('PAT'), 'Pat,Patty', 'first name, ignoring case');
select is(pg_temp.names('PAT.RIVERA@EXAMPLE'), 'Pat', 'email');
select is(pg_temp.names('pat riv'), 'Pat', '"first rest" is first name and last name');
select is(pg_temp.names('  pat    riv  '), 'Pat', 'spaces are squeezed and trimmed');
select is(pg_temp.names('212456'), 'Pat', 'phone digits');
select is(pg_temp.names('(212) 456'), 'Pat', 'the digits of a formatted phone number');
select is(pg_temp.names('o''brien'), 'Sam', 'a quote is matched as itself');

-- LIKE wildcards in the text are matched as themselves
select is(pg_temp.names('%'), 'Fifty', '% matches only a real percent sign');
select is(pg_temp.names('_'), 'Sam', '_ matches only a real underscore');
select is(pg_temp.names('la\s'), 'Back', 'a backslash matches only a real backslash');
select is(pg_temp.names('p%t'), '', 'p%t is not a pattern');
select is(pg_temp.names('zzz, (nobody)'), '', 'commas and parentheses are plain text');

-- tag, blank text, paging
select is(pg_temp.names('', 'vip'), 'Pat,Sam', 'blank text with a tag lists the tagged contacts');
select is(pg_temp.names('sam', 'vip'), 'Sam', 'text and tag together');
select is(pg_temp.names('pat', 'lead'), '', 'the tag must be among the contact''s tags');
select is((select count(*) from search_contacts((select a from fx), '', '')), 51::bigint,
  'a full page is 50 rows plus one that says another page follows');
-- Task QF-4 (QA-2 SC4): newest first (created_at, then id), and pages by keyset: the next page starts after the last row shown (p_after),
-- the one before ends before the first row shown (p_before), so a deep page reads no offset of thousands
select is((select array_agg(id) from search_contacts((select a from fx), '', '')), (select (array_agg(id order by created_at desc, id desc))[1:51] from contacts where client_id = (select a from fx)), 'rows come newest first');
select is((select array_agg(id) from search_contacts((select a from fx), '', '', p_after => (select (array_agg(id order by created_at desc, id desc))[50] from contacts where client_id = (select a from fx)))), (select (array_agg(id order by created_at desc, id desc))[51:65] from contacts where client_id = (select a from fx)),
  'the next page holds the rest, after the last row shown');
select is((select array_agg(id) from search_contacts((select a from fx), '', '', p_before => (select (array_agg(id order by created_at desc, id desc))[51] from contacts where client_id = (select a from fx)))), (select (array_agg(id order by created_at desc, id desc))[1:50] from contacts where client_id = (select a from fx)),
  'the page before: the 50 rows just newer than its first row, newest first');
select is((select array_agg(id) from search_contacts((select a from fx), '', '', p_before => (select (array_agg(id order by created_at desc, id desc))[52] from contacts where client_id = (select a from fx)))), (select (array_agg(id order by created_at desc, id desc))[1:51] from contacts where client_id = (select a from fx)),
  'with one more newer row, one more is read: a page before that one follows');
select is((select count(*) from search_contacts((select a from fx), '', '', p_after => (select kc from fx))), 0::bigint,
  'a cursor of another client''s contact reads nothing');

-- tenant isolation: another agency's client finds nothing, and client A's search never returns client C's Pat
select is((select count(*) from search_contacts((select c from fx), '', '')), 0::bigint, 'another agency''s client finds nothing');
select is((select count(*) from search_contacts((select a from fx), 'pat@other', '')), 0::bigint, 'nor its contacts through client A');

-- Task 91: the Results page's leads filter. Leads made in June 2025 (Chicago: 05:00Z to 05:00Z), by source key (the first 16 hex of the
-- SHA-256 of the trimmed source, the link's only trace of it) or with no source; never an import, a test lead or one from May.
reset role;
insert into contacts (client_id, first_name, source, tags, imported_at, created_at)
  select c.id, v.f, v.s, v.t, v.imp, v.at from clients c,
  (values ('Lead1', 'Google Ads', array[]::text[], null::timestamptz, timestamptz '2025-06-03 15:00Z'),
          ('Lead2', ' Google Ads ', array[]::text[], null, '2025-06-04 15:00Z'), ('Lead3', ' ', array[]::text[], null, '2025-06-05 15:00Z'),
          ('Lead4', 'Google Ads', array[]::text[], '2025-06-05 15:00Z', '2025-06-05 15:00Z'), ('Lead5', 'Google Ads', array['test_lead'], null, '2025-06-06 15:00Z'),
          ('Lead6', 'Google Ads', array[]::text[], null, '2025-06-01 04:00Z')) v (f, s, t, imp, at)
  where c.name = 'A';
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is((select string_agg(first_name, ',' order by id) from search_contacts((select a from fx), '', '', null, false, '2025-06-01 05:00Z', '2025-07-01 05:00Z')),
  'Lead1,Lead2,Lead3', 'the leads of the month: not an import, a test lead or one from May 31 in Chicago');
select is((select string_agg(first_name, ',' order by id) from search_contacts((select a from fx), '', '', null, false, '2025-06-01 05:00Z', '2025-07-01 05:00Z', '746b549f50629a50')),
  'Lead1,Lead2', 'one source by its key, matched on the trimmed source');
select is((select string_agg(first_name, ',' order by id) from search_contacts((select a from fx), '', '', null, false, '2025-06-01 05:00Z', '2025-07-01 05:00Z', null, true)),
  'Lead3', 'or the leads with no source');

-- Task QF-4 (QA-2 SC4): the list's total, with the same filters (no search text), counted exactly up to 10,000 and capped after that
select is(count_contacts((select a from fx), ''), 71::bigint, 'every contact of the client');
select is(count_contacts((select a from fx), 'vip'), 2::bigint, 'the tagged ones');
select is(count_contacts((select a from fx), '', null, false, '2025-06-01 05:00Z', '2025-07-01 05:00Z', '746b549f50629a50'), 2::bigint, 'the leads of one source');
select is(count_contacts((select c from fx), ''), 0::bigint, 'none of another agency''s client');
reset role;
set local engine.bulk = on;
insert into contacts (client_id, first_name, created_at)
  select c.id, 'Old' || g, timestamptz '2020-01-01' + g * interval '1 second' from clients c, generate_series(1, 10000) g where c.name = 'A';
set local engine.bulk = off;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is(count_contacts((select a from fx), ''), 10001::bigint, 'past 10,000 the count stops at 10,001 (the page says "more than 10,000")');
select is((select string_agg(first_name, ',') from search_contacts((select a from fx), '', '', p_after => (select id from contacts where first_name = 'Old2'))), 'Old1',
  'a contact made long ago (an import keeps its date) comes last, by its date, not its id');
-- no MFA
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select is((select count(*) from search_contacts((select a from fx), '', '')), 0::bigint, 'a session without MFA finds nothing');
select is(count_contacts((select a from fx), ''), 0::bigint, 'nor counts any');

-- ---------------------------------------------------------------- catalog
reset role;
select is(
  (select array_agg(has_function_privilege(r.role, 'public.search_contacts(bigint, text, text, uuid, boolean, timestamptz, timestamptz, text, boolean, bigint, bigint)', 'execute') order by r.role)
   from (values ('anon'), ('authenticated')) r (role)),
  array[false, true], 'search_contacts is executable by authenticated, not anon');
select is(
  (select count(*) from pg_proc
   where oid = 'public.search_contacts(bigint, text, text, uuid, boolean, timestamptz, timestamptz, text, boolean, bigint, bigint)'::regprocedure
     and not prosecdef and proconfig @> array['search_path=""']),
  1::bigint, 'search_contacts is security invoker with an empty search_path');
select is(
  (select array_agg(has_function_privilege(r.role, 'public.count_contacts(bigint, text, uuid, boolean, timestamptz, timestamptz, text, boolean)', 'execute') order by r.role)
   from (values ('anon'), ('authenticated')) r (role)),
  array[false, true], 'count_contacts is executable by authenticated, not anon');
select is((select count(*) from pg_proc where proname = 'count_contacts' and not prosecdef and proconfig @> array['search_path=""']), 1::bigint,
  'count_contacts is security invoker with an empty search_path');
select is((select indexdef from pg_indexes where indexname = 'contacts_newest_idx'),
  'CREATE INDEX contacts_newest_idx ON public.contacts USING btree (client_id, created_at DESC, id DESC)', 'the list''s order has its index');

select * from finish();
rollback;
