begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(127);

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
-- M  = staff of agency 1 (assigned to client A)   M2 = owner of agency 2 (client C)   M3 = staff of both agencies (assigned to A and C)
-- Client A has seven contacts; the first three carry values, the rest test missing and unusable values:
--   age9 / age10 / age15  full values (system_age 9 / 10 / 15), created 10 / 8 / 3 days ago
--   nulls                 every custom key is JSON null; email, phone and source are null
--   empty                 custom is {}; email and source are ''
--   blank                 custom has '' in every field kind and an empty array (ruling 26: '' is missing everywhere)
--   junk                  custom has values the field types cannot read ("abc" in a number field, ...)
-- Client C has one contact (tag vip) and its own field definitions.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner'),
    ('agency-1', '33333333-3333-3333-3333-333333333333', 'staff'),
    ('agency-2', '33333333-3333-3333-3333-333333333333', 'staff')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name)
  select a.id, v.cn from agencies a
  join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, cn) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid
  from clients c
  join (values
    ('A', '11111111-1111-1111-1111-111111111111'),
    ('A', '33333333-3333-3333-3333-333333333333'),
    ('C', '33333333-3333-3333-3333-333333333333')) v (cn, u) on v.cn = c.name;

insert into field_definitions (client_id, object, key, label, type, options)
  select c.id, 'contact', v.k, v.k, v.t, v.o::jsonb
  from clients c
  join (values
    ('A', 'system_age', 'number', null),
    ('A', 'budget', 'money', null),
    ('A', 'last_visit', 'date', null),
    ('A', 'vip_member', 'boolean', null),
    ('A', 'plan', 'dropdown', '["Silver","Gold"]'),
    ('A', 'interests', 'multi-select', '["a","b","c"]'),
    ('A', 'notes', 'text', null),
    ('A', 'site', 'url', null),
    ('C', 'system_age', 'text', null),
    ('C', 'csecret', 'text', null)) v (cn, k, t, o) on v.cn = c.name;

insert into contacts (client_id, first_name, email, phone, source, tags, created_at, custom)
  select a.id, v.n, v.e, v.p, v.s, v.t, now() - make_interval(days => v.d), v.c
  from clients a,
  (values
    ('age9', 'age9@x.com', '+12125550109', 'web', array[]::text[], 10,
      jsonb_build_object('system_age', 9, 'budget', 5, 'last_visit', to_char(current_date - 200, 'YYYY-MM-DD'),
        'vip_member', false, 'plan', 'Silver', 'interests', jsonb_build_array('a'), 'notes', 'x')),
    ('age10', 'age10@x.com', '+12125550110', 'ads', array['vip'], 8,
      jsonb_build_object('system_age', 10, 'budget', 10, 'last_visit', to_char(current_date - 8, 'YYYY-MM-DD'),
        'vip_member', true, 'plan', 'Gold', 'interests', jsonb_build_array('a', 'b'), 'notes', 'hello',
        'site', 'https://a.example')),
    ('age15', 'age15@x.com', '+12125550115', 'web', array['vip', 'lead'], 3,
      jsonb_build_object('system_age', 15, 'budget', 100.5, 'last_visit', to_char(current_date - 7, 'YYYY-MM-DD'),
        'vip_member', true, 'plan', 'Gold', 'interests', jsonb_build_array('b', 'c'), 'notes', 'Hello')),
    ('nulls', null, null, null, array[]::text[], 1,
      jsonb_build_object('system_age', null, 'budget', null, 'last_visit', null, 'vip_member', null, 'plan', null,
        'interests', null, 'notes', null)),
    ('empty', '', null, '', array[]::text[], 0, '{}'::jsonb),
    ('blank', 'blank@x.com', null, 'web', array[]::text[], 5,
      jsonb_build_object('plan', '', 'interests', jsonb_build_array(), 'notes', '', 'system_age', '', 'budget', '', 'last_visit', '',
        'vip_member', '')),
    ('junk', 'junk@x.com', null, 'ads', array['lead', 'o''hara'], 2,
      jsonb_build_object('system_age', 'abc', 'budget', 'n/a', 'last_visit', '2026-02-31', 'vip_member', 'maybe'))
  ) v (n, e, p, s, t, d, c)
  where a.name = 'A';
-- rewrite the first row so it is no longer first in the table: the function must order by id itself
update contacts set first_name = first_name where first_name = 'age9';
insert into contacts (client_id, first_name, tags, custom)
  select id, 'other', array['vip'], '{"system_age":"50"}' from clients where name = 'C';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c;
grant select on fx to authenticated, anon;

-- Test helpers (callable by the roles the tests switch to).
-- names(filter): first names of client A's contacts in the segment, in id order.
create function pg_temp.names(p_filter jsonb) returns text language plpgsql as $$
begin
  return (select coalesce(string_agg(first_name, ',' order by id), '')
          from public.contacts_in_segment((select a from fx), p_filter));
end $$;
-- err(filter): '<sqlstate> <message>' of the error the call raises, or 'no error'.
create function pg_temp.err(p_filter jsonb) returns text language plpgsql as $$
begin
  perform pg_temp.names(p_filter);
  return 'no error';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end $$;
-- cond / q / qe: the same for a filter with the single condition (field, op, value).
create function pg_temp.cond(p_field text, p_op text, p_value jsonb) returns jsonb language sql as $$
  select jsonb_build_object('all', jsonb_build_array(
    jsonb_strip_nulls(jsonb_build_object('field', p_field, 'op', p_op, 'value', p_value))))
$$;
create function pg_temp.q(p_field text, p_op text, p_value jsonb default null) returns text language sql as $$
  select pg_temp.names(pg_temp.cond(p_field, p_op, p_value))
$$;
create function pg_temp.qe(p_field text, p_op text, p_value jsonb default null) returns text language sql as $$
  select pg_temp.err(pg_temp.cond(p_field, p_op, p_value))
$$;

-- ---------------------------------------------------------------- member M (staff of agency 1, MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

-- number and money: compared as numbers, not text (text order would put 9 above 10, and 5 above 20)
select is(pg_temp.q('custom.system_age', 'gte', '10'), 'age10,age15', 'number gte 10 is numeric: 10 and 15, not 9');
select is(pg_temp.q('custom.system_age', 'lte', '10'), 'age9,age10', 'number lte 10');
select is(pg_temp.q('custom.system_age', 'eq', '10'), 'age10', 'number eq');
select is(pg_temp.q('custom.system_age', 'eq', '"10"'), 'age10', 'a numeric string works as the value');
select is(pg_temp.q('custom.system_age', 'neq', '10'), 'age9,age15',
  'number neq: missing, null and unreadable values never match');
select is(pg_temp.q('custom.system_age', 'is_empty'), 'nulls,empty,blank', 'number is_empty: JSON null and missing key');
select is(pg_temp.q('custom.system_age', 'not_empty'), 'age9,age10,age15,junk', 'number not_empty is the exact negation');
select is(pg_temp.q('custom.budget', 'gte', '20'), 'age15', 'money gte 20 is numeric (text order would match 5)');
select is(pg_temp.q('custom.budget', 'lte', '10'), 'age9,age10', 'money lte 10');

-- date
select is(pg_temp.q('custom.last_visit', 'older_than_days', '7'), 'age9,age10',
  'date older_than_days 7: before the day 7 days ago, which itself is not older');
select is(pg_temp.q('custom.last_visit', 'newer_than_days', '7'), 'age15', 'date newer_than_days 7 includes the bound');
select is(pg_temp.q('custom.last_visit', 'eq', to_jsonb(to_char(current_date - 7, 'YYYY-MM-DD'))), 'age15', 'date eq');
select is(pg_temp.q('custom.last_visit', 'neq', to_jsonb(to_char(current_date - 7, 'YYYY-MM-DD'))), 'age9,age10',
  'date neq');
select is(pg_temp.q('custom.last_visit', 'gte', to_jsonb(to_char(current_date - 8, 'YYYY-MM-DD'))), 'age10,age15', 'date gte');
select is(pg_temp.q('custom.last_visit', 'lte', to_jsonb(to_char(current_date - 8, 'YYYY-MM-DD'))), 'age9,age10', 'date lte');
select is(pg_temp.q('custom.last_visit', 'is_empty'), 'nulls,empty,blank', 'date is_empty');
select is(pg_temp.q('custom.last_visit', 'not_empty'), 'age9,age10,age15,junk', 'date not_empty');

-- boolean
select is(pg_temp.q('custom.vip_member', 'eq', 'true'), 'age10,age15', 'boolean eq true');
select is(pg_temp.q('custom.vip_member', 'eq', 'false'), 'age9', 'boolean eq false');
select is(pg_temp.q('custom.vip_member', 'neq', 'true'), 'age9', 'boolean neq true: missing, null and unreadable never match');
select is(pg_temp.q('custom.vip_member', 'neq', 'false'), 'age10,age15', 'boolean neq false');
select is(pg_temp.q('custom.vip_member', 'is_empty'), 'nulls,empty,blank', 'boolean is_empty');
select is(pg_temp.q('custom.vip_member', 'not_empty'), 'age9,age10,age15,junk', 'boolean not_empty');

-- text (dropdown, text, url all compare as text)
select is(pg_temp.q('custom.plan', 'eq', '"Gold"'), 'age10,age15', 'text eq');
select is(pg_temp.q('custom.plan', 'neq', '"Gold"'), 'age9',
  'text neq: a missing, null or empty-string value never matches (ruling 26)');
select is(pg_temp.q('custom.plan', 'gte', '"S"'), 'age9', 'text gte');
select is(pg_temp.q('custom.plan', 'lte', '"Gp"'), 'age10,age15', 'text lte: an empty string is not a value below Gp');
select is(pg_temp.q('custom.plan', 'is_empty'), 'nulls,empty,blank,junk', 'text is_empty: null, missing and empty string');
select is(pg_temp.q('custom.plan', 'not_empty'), 'age9,age10,age15', 'text not_empty');
select is(pg_temp.q('custom.notes', 'eq', '"hello"'), 'age10', 'text eq is case sensitive');
select is(pg_temp.q('custom.site', 'eq', '"https://a.example"'), 'age10', 'a url field compares as text');

-- ruling 26: an empty string is missing for every op but is_empty (number, date and boolean fields: the '' values of blank above)
select is(pg_temp.q('custom.notes', 'neq', '"x"'), 'age10,age15', 'text neq: the empty notes of blank never match');
select is(pg_temp.q('custom.plan', 'eq', '""'), '', 'text eq "": an empty string is not a value to match');
select is(pg_temp.q('email', 'eq', '""'), '', 'email eq "" matches nothing; is_empty finds the empty email');
select is(pg_temp.q('source', 'gte', '""'), 'age9,age10,age15,blank,junk', 'source gte "": every real source, never the empty one');

-- multi-select: eq means "the stored array contains it"
select is(pg_temp.q('custom.interests', 'eq', '"a"'), 'age9,age10', 'multi-select eq: the array contains the value');
select is(pg_temp.q('custom.interests', 'eq', '"b"'), 'age10,age15', 'multi-select eq, another value');
select is(pg_temp.q('custom.interests', 'neq', '"a"'), 'age15,blank',
  'multi-select neq: present and does not contain it; null and missing never match');
select is(pg_temp.q('custom.interests', 'neq', '"z"'), 'age9,age10,age15,blank', 'multi-select neq of a value nobody has');
select is(pg_temp.q('custom.interests', 'is_empty'), 'nulls,empty,blank,junk', 'multi-select is_empty: null, missing and empty array');
select is(pg_temp.q('custom.interests', 'not_empty'), 'age9,age10,age15', 'multi-select not_empty');

-- email, phone, source
select is(pg_temp.q('email', 'eq', '"age10@x.com"'), 'age10', 'email eq');
select is(pg_temp.q('email', 'neq', '"age10@x.com"'), 'age9,age15,blank,junk', 'email neq: a null or empty email never matches');
select is(pg_temp.q('email', 'is_empty'), 'nulls,empty', 'email is_empty: null or empty string');
select is(pg_temp.q('email', 'not_empty'), 'age9,age10,age15,blank,junk', 'email not_empty');
select is(pg_temp.q('phone', 'eq', '"+12125550110"'), 'age10', 'phone eq');
select is(pg_temp.q('phone', 'is_empty'), 'nulls,empty,blank,junk', 'phone is_empty');
select is(pg_temp.q('phone', 'not_empty'), 'age9,age10,age15', 'phone not_empty');
select is(pg_temp.q('source', 'eq', '"web"'), 'age9,age15,blank', 'source eq');
select is(pg_temp.q('source', 'neq', '"web"'), 'age10,junk', 'source neq: a null or empty source never matches');
select is(pg_temp.q('source', 'gte', '"w"'), 'age9,age15,blank', 'source gte');
select is(pg_temp.q('source', 'lte', '"b"'), 'age10,junk', 'source lte: an empty source is not a value below b');
select is(pg_temp.q('source', 'is_empty'), 'nulls,empty', 'source is_empty');
select is(pg_temp.q('source', 'not_empty'), 'age9,age10,age15,blank,junk', 'source not_empty');

-- tags
select is(pg_temp.q('tags', 'contains', '"vip"'), 'age10,age15', 'tags contains vip');
select is(pg_temp.q('tags', 'contains', '"lead"'), 'age15,junk', 'tags contains lead');
select is(pg_temp.q('tags', 'contains', '"o''hara"'), 'junk', 'a quote in a tag is matched as plain text');
select is(pg_temp.q('tags', 'contains', '"nope"'), '', 'tags contains a tag nobody has');
select is(pg_temp.q('tags', 'eq', '"vip"'), 'age10,age15', 'tags eq: the tag is among the tags');
select is(pg_temp.q('tags', 'neq', '"vip"'), 'age9,nulls,empty,blank,junk', 'tags neq: the tag is not among the tags');
select is(pg_temp.q('tags', 'is_empty'), 'age9,nulls,empty,blank', 'tags is_empty: no tags');
select is(pg_temp.q('tags', 'not_empty'), 'age10,age15,junk', 'tags not_empty');

-- created_at
select is(pg_temp.q('created_at', 'older_than_days', '7'), 'age9,age10', 'created_at older_than_days 7');
select is(pg_temp.q('created_at', 'older_than_days', '9'), 'age9', 'created_at older_than_days 9');
select is(pg_temp.q('created_at', 'newer_than_days', '7'), 'age15,nulls,empty,blank,junk', 'created_at newer_than_days 7');
select is(pg_temp.q('created_at', 'gte', to_jsonb(to_char(current_date - 4, 'YYYY-MM-DD'))), 'age15,nulls,empty,junk',
  'created_at gte a date');
select is(pg_temp.q('created_at', 'lte', to_jsonb(to_char(current_date - 4, 'YYYY-MM-DD'))), 'age9,age10,blank',
  'created_at lte a date');
select is(pg_temp.q('created_at', 'eq', to_jsonb((select created_at::text from contacts where first_name = 'age10'))), 'age10',
  'created_at eq a timestamp');
select is(pg_temp.q('created_at', 'neq', to_jsonb((select created_at::text from contacts where first_name = 'age10'))),
  'age9,age15,nulls,empty,blank,junk', 'created_at neq a timestamp');
select is(pg_temp.q('created_at', 'is_empty'), '', 'created_at is never empty');
select is(pg_temp.q('created_at', 'not_empty'), 'age9,age10,age15,nulls,empty,blank,junk', 'created_at not_empty');

-- combining conditions, and the empty filter
select is(pg_temp.names('{"all":[{"field":"tags","op":"contains","value":"vip"},{"field":"custom.system_age","op":"gte","value":15}]}'),
  'age15', 'conditions are combined with and');
select is(pg_temp.names('{"all":[]}'), 'age9,age10,age15,nulls,empty,blank,junk', 'no conditions: every contact of the client');
select is((select array_agg(id) from contacts_in_segment((select a from fx), '{"all":[]}')),
  (select array_agg(id order by id) from contacts where client_id = (select a from fx)), 'rows come back ordered by id');

-- values are quoted, never run as SQL
select is(pg_temp.q('custom.plan', 'eq', to_jsonb('x''); drop table contacts;--'::text)), '', 'a quote in a value is just text');
select is(pg_temp.q('email', 'eq', to_jsonb('x'' or ''1''=''1'::text)), '', 'an or-clause in a value matches nothing');
select is(pg_temp.q('source', 'eq', to_jsonb('\'::text)), '', 'a backslash in a value is just text');
select is((select count(*) from contacts where client_id = (select a from fx)), 7::bigint, 'and the contacts are all still there');

-- the filter is checked before anything runs; every refusal is "invalid segment filter" (SQLSTATE 22023)
select is(pg_temp.err('{"all":[{"field":"custom.x''); drop table contacts;--","op":"eq"}]}'), '22023 invalid segment filter',
  'injection through the field name is refused');
select is(pg_temp.err('{"all":[{"field":"custom.x''); drop table contacts;--","op":"eq","value":"a"}]}'),
  '22023 invalid segment filter', 'and with a value');
select is(pg_temp.qe('password', 'eq', '"x"'), '22023 invalid segment filter', 'unknown field');
select is(pg_temp.qe('custom.nodef', 'is_empty'), '22023 invalid segment filter', 'a custom key without a field definition');
select is(pg_temp.qe('custom.csecret', 'is_empty'), '22023 invalid segment filter', 'a field defined only for another client');
select is(pg_temp.qe('custom.Plan', 'eq', '"Gold"'), '22023 invalid segment filter', 'a custom key must be lower case');
select is(pg_temp.qe('email', 'like', '"%"'), '22023 invalid segment filter', 'unknown op');
select is(pg_temp.qe('email', 'contains', '"x"'), '22023 invalid segment filter', 'contains is for tags only');
select is(pg_temp.qe('custom.interests', 'contains', '"a"'), '22023 invalid segment filter', 'contains on a custom field');
select is(pg_temp.qe('tags', 'gte', '"a"'), '22023 invalid segment filter', 'gte on tags');
select is(pg_temp.qe('custom.vip_member', 'gte', 'true'), '22023 invalid segment filter', 'gte on a boolean');
select is(pg_temp.qe('custom.interests', 'lte', '"a"'), '22023 invalid segment filter', 'lte on a multi-select');
select is(pg_temp.qe('custom.system_age', 'older_than_days', '7'), '22023 invalid segment filter', 'older_than_days on a number');
select is(pg_temp.qe('email', 'newer_than_days', '7'), '22023 invalid segment filter', 'newer_than_days on email');
select is(pg_temp.qe('custom.plan', 'eq'), '22023 invalid segment filter', 'eq needs a value');
select is(pg_temp.err('{"all":[{"field":"custom.plan","op":"eq","value":null}]}'), '22023 invalid segment filter',
  'a null value is not a value');
select is(pg_temp.qe('custom.plan', 'eq', '["Gold"]'), '22023 invalid segment filter', 'a value must be a string, number or boolean');
select is(pg_temp.qe('created_at', 'older_than_days', '1.5'), '22023 invalid segment filter', 'days must be whole');
select is(pg_temp.qe('created_at', 'older_than_days', '0'), '22023 invalid segment filter', 'days must be positive');
select is(pg_temp.qe('created_at', 'older_than_days', '-3'), '22023 invalid segment filter', 'days must not be negative');
select is(pg_temp.qe('created_at', 'older_than_days', '"7"'), '22023 invalid segment filter', 'days must be a number');
select is(pg_temp.qe('custom.system_age', 'gte', '"abc"'), '22023 invalid segment filter', 'a number field needs a numeric value');
select is(pg_temp.qe('custom.last_visit', 'eq', '"2026-02-31"'), '22023 invalid segment filter', 'a date field needs a real date');
select is(pg_temp.qe('custom.last_visit', 'eq', '"today"'), '22023 invalid segment filter', 'a date is written YYYY-MM-DD');
select is(pg_temp.qe('custom.vip_member', 'eq', '"yes"'), '22023 invalid segment filter', 'a boolean field needs true or false');
select is(pg_temp.qe('custom.vip_member', 'eq', '1'), '22023 invalid segment filter', 'and not a number');
select is(pg_temp.qe('created_at', 'gte', '"yesterday"'), '22023 invalid segment filter', 'created_at needs a date or timestamp');
select is(pg_temp.err(null), '22023 invalid segment filter', 'a null filter');
select is(pg_temp.err('{}'), '22023 invalid segment filter', 'a filter without all');
select is(pg_temp.err('{"all":"x"}'), '22023 invalid segment filter', 'all must be an array');
select is(pg_temp.err('[]'), '22023 invalid segment filter', 'the filter must be an object');
select is(pg_temp.err('{"all":[],"x":1}'), '22023 invalid segment filter', 'no other keys beside all');
select is(pg_temp.err('{"all":[1]}'), '22023 invalid segment filter', 'a condition must be an object');
select is(pg_temp.err('{"all":[{"field":"email","op":"is_empty","extra":1}]}'), '22023 invalid segment filter',
  'a condition has field, op and value only');
select is(pg_temp.err('{"all":[{"field":"email","op":"is_empty"},{"field":"nope","op":"is_empty"}]}'), '22023 invalid segment filter',
  'one bad condition refuses the whole filter');
select is(pg_temp.q('email', 'is_empty', '"ignored"'), 'nulls,empty', 'is_empty ignores a value');

-- another agency's client, a missing client, no MFA
select throws_ok($$select * from contacts_in_segment((select c from fx), '{"all":[]}')$$, '42501', 'client not found',
  'a client of another agency cannot be queried');
select throws_ok($$select * from contacts_in_segment(0, '{"all":[]}')$$, '42501', 'client not found', 'nor a client that does not exist');
select throws_ok($$select * from contacts_in_segment(null, '{"all":[]}')$$, '42501', 'client not found', 'nor a null client');

-- ---------------------------------------------------------------- M3 sees both agencies: only the asked client's contacts come back
reset role;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;
select is(pg_temp.q('tags', 'contains', '"vip"'), 'age10,age15', 'client A''s segment leaves out client C''s vip contact');
select is((select string_agg(first_name, ',') from contacts_in_segment((select c from fx), '{"all":[]}')), 'other',
  'and client C''s returns only its own contact');
select is((select string_agg(first_name, ',') from contacts_in_segment((select c from fx),
  '{"all":[{"field":"custom.system_age","op":"lte","value":"9"}]}')), 'other', 'client C''s field definitions are its own (system_age is text there: ''50'' <= ''9'')');

-- ---------------------------------------------------------------- M2 (agency 2)
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is((select string_agg(first_name, ',') from contacts_in_segment((select c from fx), '{"all":[{"field":"tags","op":"contains","value":"vip"}]}')),
  'other', 'a member of agency 2 queries client C');
select throws_ok($$select * from contacts_in_segment((select a from fx), '{"all":[]}')$$, '42501', 'client not found',
  'and not client A');

-- ---------------------------------------------------------------- no MFA, no login
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select * from contacts_in_segment((select a from fx), '{"all":[]}')$$, '42501', 'client not found',
  'a session without MFA sees no client');

reset role;
set local role anon;
select throws_ok($$select * from contacts_in_segment(1, '{"all":[]}')$$, '42501', null, 'anon cannot call it');

-- ---------------------------------------------------------------- catalog guards
reset role;

select is(
  (select array_agg(has_function_privilege(r.role, 'public.contacts_in_segment(bigint, jsonb, bigint)', 'execute') order by r.role)
   from (values ('anon'), ('authenticated')) r (role)),
  array[false, true], 'contacts_in_segment is executable by authenticated only');
select is(
  (select count(*) from pg_proc
   where oid = 'public.contacts_in_segment(bigint, jsonb, bigint)'::regprocedure
     and (prosecdef or proconfig is null or not proconfig @> array['search_path=""'])),
  0::bigint, 'contacts_in_segment is security invoker with an empty search_path');
select is(
  (select pg_get_function_result('public.contacts_in_segment(bigint, jsonb, bigint)'::regprocedure)),
  'SETOF contacts', 'contacts_in_segment returns contacts');

select * from finish();
rollback;
