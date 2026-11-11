begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(104);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration runs, manual use).
-- Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back. The delete sits in a guard
-- block that refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task RXc-1 (spec rx-receptionist-spec.md revision 2.2, §8.6, §15.1 to §15.4, §15.6): the receptionist's knowledge base. Its table (members
-- read their clients' rows, only definers write it), the people's save, set and remove (owners and admins; staff add questions and notes,
-- off; never for a funding, credit-repair or hipaa client; pages on one own site, never a shared host, at most 20; the 60,000-character
-- budget), and the service role's refresh claim and save (due pages only, a lease each, the second failure in a row takes a page out).
-- Fixtures (superuser, C296; rolled back):
-- M = owner of agency 1   S = staff of agency 1, assigned to A   U = staff of agency 1, assigned to nothing   O = owner of agency 2
-- Agency 1: A (no pack), F (funding pack), H (a pack flagged hipaa), Z (put in Deleted later). Agency 2: C. Agency 3 (demo): D.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('33333333-3333-3333-3333-333333333333');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', false), ('agency-3', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values ('rxk-test-health', 1, 'a', 'Health', '{}');
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select a.id, v.c, v.p, v.pv, 'America/Chicago' from agencies a
  join (values ('agency-1', 'A', null, null), ('agency-1', 'F', 'funding', null), ('agency-1', 'H', 'rxk-test-health', 1), ('agency-1', 'Z', null, null),
               ('agency-2', 'C', null, null), ('agency-3', 'D', null, null)) v (n, c, p, pv) on v.n = a.name;
update packs set definition = '{"compliance_flags": ["hipaa"]}' where key = 'rxk-test-health'; -- flagged after the client was made
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'F') as f, (select id from clients where name = 'H') as h,
       (select id from clients where name = 'Z') as z, (select id from clients where name = 'C') as c, (select id from clients where name = 'D') as d,
       null::bigint as faq, null::bigint as staff_faq, null::bigint as note, null::bigint as page, null::bigint as page2, null::bigint as wix;
grant select, update on fx to authenticated, service_role;

create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"%s","role":"authenticated"}', p_user, p_user, p_aal), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_m() returns void language sql as $$ select pg_temp.as_user('11111111-1111-1111-1111-111111111111') $$;
create function pg_temp.as_s() returns void language sql as $$ select pg_temp.as_user('44444444-4444-4444-4444-444444444444') $$;
create function pg_temp.as_u() returns void language sql as $$ select pg_temp.as_user('55555555-5555-5555-5555-555555555555') $$;
create function pg_temp.as_o() returns void language sql as $$ select pg_temp.as_user('33333333-3333-3333-3333-333333333333') $$;
-- a page or a note written as the superuser (the refresh's and the budget's fixtures)
create function pg_temp.page(p_client bigint, p_url text, p_refresh text, p_tried interval, p_status text default 'active', p_failure text default null)
returns bigint language sql as $$
  insert into public.receptionist_knowledge (client_id, kind, title, body, source_url, refresh, status, fetched_at, checked_at, failure, failures)
  values (p_client, 'page', 'Old title', 'Old text.', p_url, p_refresh, p_status, now() - p_tried, now() - p_tried, p_failure, case when p_failure is null then 0 else 1 end)
  returning id
$$;

-- ---------------------------------------------------------------- the table and its grants

select is(array[has_table_privilege('anon', 'public.receptionist_knowledge', 'select'), has_table_privilege('authenticated', 'public.receptionist_knowledge', 'select'),
                has_table_privilege('service_role', 'public.receptionist_knowledge', 'select')],
          array[false, true, true], 'members and the service role read the knowledge; anon nothing');
select is(array[has_table_privilege('authenticated', 'public.receptionist_knowledge', 'insert'), has_table_privilege('authenticated', 'public.receptionist_knowledge', 'update'),
                has_table_privilege('authenticated', 'public.receptionist_knowledge', 'delete'), has_table_privilege('service_role', 'public.receptionist_knowledge', 'insert'),
                has_table_privilege('service_role', 'public.receptionist_knowledge', 'update'), has_table_privilege('service_role', 'public.receptionist_knowledge', 'delete')],
          array[false, false, false, false, false, false], 'only definers write it, the service role included');
select ok((select relrowsecurity from pg_class where oid = 'public.receptionist_knowledge'::regclass), 'row-level security is on');
select is((select array_agg(cmd::text) from pg_policies where tablename = 'receptionist_knowledge'), array['SELECT'], 'its only policy reads');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.receptionist_knowledge_save(bigint, bigint, text, text, text, text, text, text, boolean)',
                             'public.receptionist_knowledge_set(bigint, bigint, boolean, text)', 'public.receptionist_knowledge_remove(bigint, bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
          array[false, true, false, false, true, false, false, true, false], 'members run save, set and remove (each checks who they are); anon and the service role none');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.receptionist_knowledge_refresh_claim(integer)', 'public.receptionist_knowledge_refresh_save(bigint, bigint, text, text, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
          array[false, false, true, false, false, true], 'the refresh is the service role''s only');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.receptionist_knowledge_site(text)', 'private.receptionist_knowledge_fits(bigint, bigint, integer)',
                             'private.receptionist_knowledge_opted_out(bigint, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
          array[false, false, false, false, false, false, false, false, false], 'its helpers are no API role''s');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'receptionist_knowledge%'
             and not coalesce(p.proconfig @> array['search_path=""'], false)), 0::bigint, 'each with search_path ''''');
select is((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'receptionist_knowledge%' and p.prosecdef), 5::bigint,
          'the five public ones are security definers');
select is((select count(*) from pg_proc p where p.proname like 'receptionist_knowledge%'), 8::bigint, 'one signature each (no overload)');

-- ---------------------------------------------------------------- questions and answers, notes: who may write what

select pg_temp.as_m();
update fx set faq = receptionist_knowledge_save((select a from fx), null, 'faq', null, 'Do you serve Brandon?', 'Yes, all of Hillsborough County.', null, null, true);
update fx set note = receptionist_knowledge_save((select a from fx), null, 'note', 'Parking', null, 'Park behind the shop.', null, null, false);
reset role;
select is((select array_agg(format('%s %s %s %s', kind, status, chars, created_by) order by id) from receptionist_knowledge),
          array['faq active 53 11111111-1111-1111-1111-111111111111', 'note off 28 11111111-1111-1111-1111-111111111111'],
          'an owner adds a question (on) and a note (off as chosen); its size is its title, question and text');
select pg_temp.as_s();
update fx set staff_faq = receptionist_knowledge_save((select a from fx), null, 'faq', null, 'Do you sell filters?', 'Yes.', null, null, true);
reset role;
select is((select status from receptionist_knowledge where id = (select staff_faq from fx)), 'off', 'staff add a question, off until an owner or admin turns it on (§15.2)');
select pg_temp.as_s();
select throws_ok($$select receptionist_knowledge_save((select a from fx), (select faq from fx), 'faq', null, 'Do you serve Brandon?', 'No.', null, null, true)$$,
                 'RC014', null, 'staff change nothing already there');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'page', 'P', null, 'Text.', 'https://joes.example/', 'weekly', true)$$,
                 'RC014', null, 'nor add a page');
select throws_ok($$select receptionist_knowledge_set((select a from fx), (select staff_faq from fx), true, null)$$, 'RC014', null, 'nor turn one on');
select throws_ok($$select receptionist_knowledge_remove((select a from fx), (select faq from fx))$$, 'RC014', null, 'nor remove one');
select is((select count(*) from receptionist_knowledge), 3::bigint, 'staff read their client''s entries');
select pg_temp.as_u();
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'faq', null, 'Q?', 'A.', null, null, true)$$, '42501', null,
                 'staff not assigned to the client reach nothing');
select is((select count(*) from receptionist_knowledge), 0::bigint, '... and read nothing');
select pg_temp.as_o();
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'faq', null, 'Q?', 'A.', null, null, true)$$, '42501', null,
                 'another agency''s owner reaches nothing');
select throws_ok($$select receptionist_knowledge_set((select a from fx), (select faq from fx), false, null)$$, '42501', null, 'nor turns anything off');
select throws_ok($$select receptionist_knowledge_remove((select a from fx), (select faq from fx))$$, '42501', null, 'nor removes anything');
select throws_ok($$select receptionist_knowledge_set((select c from fx), (select faq from fx), false, null)$$, 'P0002', null,
                 'nor through their own client');
select is((select count(*) from receptionist_knowledge), 0::bigint, '... and reads nothing of agency 1');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'faq', null, 'Q?', 'A.', null, null, true)$$, '42501', null, 'without MFA, nothing');
select is((select count(*) from receptionist_knowledge), 0::bigint, '... not even a read');
reset role;
set local role anon;
select throws_ok($$select count(*) from public.receptionist_knowledge$$, '42501', null, 'anon reads nothing');
reset role;

select pg_temp.as_m();
select throws_ok($$select receptionist_knowledge_save((select f from fx), null, 'faq', null, 'Q?', 'A.', null, null, true)$$, 'RC001', null,
                 'never for a funding client (the receptionist is never theirs)');
select throws_ok($$select receptionist_knowledge_save((select h from fx), null, 'note', null, null, 'A note.', null, null, true)$$, 'RC001', null,
                 'nor a client whose pack handles health information');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'link', null, null, 'A.', null, null, true)$$, '22023', null, 'three kinds only');
select throws_ok($$insert into receptionist_knowledge (client_id, kind, body) values ((select a from fx), 'note', 'Mine.')$$, '42501', null,
                 'a member never writes the table itself');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'faq', null, 'Q?', repeat('a', 601), null, null, true)$$, '23514', null,
                 'an answer holds at most 600 characters [A]');
select lives_ok($$select receptionist_knowledge_save((select a from fx), null, 'faq', null, 'Q600?', repeat('a', 600), null, null, true)$$, '... 600 is fine');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'note', null, null, repeat('a', 2001), null, null, true)$$, '23514', null,
                 'a note at most 2,000 [A]');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'faq', null, repeat('q', 301), 'A.', null, null, true)$$, '23514', null,
                 'a question at most 300 [A]');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'faq', 'A title', 'Q?', 'A.', null, null, true)$$, '23514', null,
                 'a question has no title');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'note', 'Tab' || chr(9) || 'here', null, 'A.', null, null, true)$$, '23514', null,
                 'a title is one line of plain text');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'note', null, null, 'Bell' || chr(7), null, null, true)$$, '23514', null,
                 'a text holds no control character');
select lives_ok($$select receptionist_knowledge_save((select a from fx), null, 'note', null, null, 'Line one.' || chr(10) || 'Line two.', null, null, true)$$,
                '... but line breaks');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'note', null, null, ' Padded.', null, null, true)$$, '23514', null, 'a text is trimmed');
select lives_ok($$select receptionist_knowledge_save((select a from fx), (select faq from fx), 'faq', null, 'Do you serve Brandon?', 'Yes, and Riverview.', null, null, true)$$,
                'an owner changes a question');
select throws_ok($$select receptionist_knowledge_save((select a from fx), (select faq from fx), 'note', null, null, 'Now a note.', null, null, true)$$, 'P0002', null,
                 'an entry keeps its kind');
reset role;
select is((select format('%s %s %s', body, updated_by, status) from receptionist_knowledge where id = (select faq from fx)),
          'Yes, and Riverview. 11111111-1111-1111-1111-111111111111 active', '... saved, with who did it');

-- set and remove
select pg_temp.as_m();
select lives_ok($$select receptionist_knowledge_set((select a from fx), (select staff_faq from fx), true, null)$$, 'an owner turns staff''s question on');
select lives_ok($$select receptionist_knowledge_set((select a from fx), (select faq from fx), false, 'monthly')$$, 'and another off');
select throws_ok($$select receptionist_knowledge_set((select a from fx), (select faq from fx), null, 'daily')$$, '22023', null, 'weekly, monthly or never only');
select throws_ok($$select receptionist_knowledge_set((select a from fx), -1, true, null)$$, 'P0002', null, 'an entry that is not there');
reset role;
select is((select array_agg(format('%s %s', status, coalesce(refresh, '-')) order by id) from receptionist_knowledge where id in ((select faq from fx), (select staff_faq from fx))),
          array['off -', 'active -'], 'on and off as set; a question has no reading schedule');
select pg_temp.as_m();
select lives_ok($$select receptionist_knowledge_remove((select a from fx), (select staff_faq from fx))$$, 'an owner removes an entry');
select throws_ok($$select receptionist_knowledge_remove((select a from fx), (select staff_faq from fx))$$, 'P0002', null, '... once');
reset role;
select is((select count(*) from receptionist_knowledge where id = (select staff_faq from fx)), 0::bigint, '... and it is gone');

-- ---------------------------------------------------------------- pages: one own site, never a shared host, at most 20

select pg_temp.as_m();
update fx set page = receptionist_knowledge_save((select a from fx), null, 'page', 'About us', null, 'We fix pipes.', 'https://www.joes.example/about', 'weekly', true);
update fx set page2 = receptionist_knowledge_save((select a from fx), null, 'page', null, null, 'Drains and water heaters.', 'http://joes.example/services', 'monthly', true);
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'page', null, null, 'Text.', 'https://other.example/', 'weekly', true)$$, 'RC011', null,
                 'every page on the first page''s site');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'page', null, null, 'Text.', 'https://blog.joes.example/', 'weekly', true)$$, 'RC011', null,
                 '... its host exactly (www. or not)');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'page', null, null, 'Text.', 'https://www.joes.example/about', 'weekly', true)$$, '23505', null,
                 'a page once');
select throws_ok($$select receptionist_knowledge_save((select a from fx), (select page from fx), 'page', 'About', null, 'New.', 'https://www.joes.example/team', 'weekly', true)$$,
                 '22023', null, 'a page keeps its address');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'page', null, null, 'Text.', 'https://joes.example:8443/x', 'weekly', true)$$, '23514', null,
                 'no port');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'page', null, null, 'Text.', 'https://joes.example/x?y=1', 'weekly', true)$$, '23514', null,
                 'no query');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'page', null, null, 'Text.', 'https://joes.example/x', null, true)$$, '23514', null,
                 'a page has a reading schedule');
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'page', null, null, repeat('a', 3001), 'https://joes.example/x', 'weekly', true)$$, '23514', null,
                 'a page keeps at most 3,000 characters [A]');
reset role;
select is((select array_agg(format('%s %s %s %s', status, refresh, fetched_at = now(), checked_at = now()) order by id) from receptionist_knowledge where kind = 'page'),
          array['active weekly t t', 'active monthly t t'], 'an owner adds pages of the client''s own site, read now');
select pg_temp.as_o();
select throws_ok($$select receptionist_knowledge_save((select c from fx), null, 'page', null, null, 'Text.', 'https://facebook.com/joes', 'weekly', true)$$, 'RC011', null,
                 'never a platform, even as the first page');
select throws_ok($$select receptionist_knowledge_save((select c from fx), null, 'page', null, null, 'Text.', 'https://m.yelp.com/biz/joes', 'weekly', true)$$, 'RC011', null,
                 'nor a directory');
select throws_ok($$select receptionist_knowledge_save((select c from fx), null, 'page', null, null, 'Text.', 'https://wixsite.com/', 'weekly', true)$$, 'RC011', null,
                 'nor a site builder''s own domain');
update fx set wix = receptionist_knowledge_save((select c from fx), null, 'page', null, null, 'Text.', 'https://joes.wixsite.com/home', 'weekly', true);
reset role;
select isnt((select wix from fx), null, '... but a business''s own site on a builder''s subdomain');
-- fix round 1 (m2): a site on the agency's opt-out list (the audit's, the same bot), or a host under it, is never saved
insert into business_audit_optouts (agency_id, domain) select agency_id, 'joes.wixsite.com' from clients where name = 'C';
select pg_temp.as_o();
select throws_ok($$select receptionist_knowledge_save((select c from fx), (select wix from fx), 'page', null, null, 'New.', 'https://joes.wixsite.com/home', 'weekly', true)$$, 'BA002', null,
                 'a site that asked not to be read is never saved again (fix round 1, m2)');
select throws_ok($$select receptionist_knowledge_save((select c from fx), null, 'page', null, null, 'New.', 'https://shop.joes.wixsite.com/x', 'weekly', true)$$, 'BA002', null,
                 '... nor a host under it');
reset role;
delete from business_audit_optouts;
insert into receptionist_knowledge (client_id, kind, body, source_url, refresh, fetched_at)
  select (select a from fx), 'page', 'P.', 'https://joes.example/p' || n, 'never', now() from generate_series(1, 18) n;
select pg_temp.as_m();
select throws_ok($$select receptionist_knowledge_save((select a from fx), null, 'page', null, null, 'Text.', 'https://joes.example/p21', 'weekly', true)$$, 'RC010', null,
                 'a 21st page is refused [A]');
select lives_ok($$select receptionist_knowledge_save((select a from fx), (select page from fx), 'page', 'About us', null, 'We fix pipes fast.', 'https://www.joes.example/about', 'weekly', true)$$,
                '... while a page read again at 20 is saved');
reset role;

-- ---------------------------------------------------------------- the budget: 60,000 characters of everything stored [A]

insert into receptionist_knowledge (client_id, kind, body) select (select c from fx), 'note', repeat('n', 2000) from generate_series(1, 29) n;
-- C holds the wix page (5 characters) and 29 notes (58,000): 1,995 left
select pg_temp.as_o();
select throws_ok($$select receptionist_knowledge_save((select c from fx), null, 'note', null, null, repeat('a', 2000), null, null, true)$$, 'RC010', null,
                 'an entry that passes 60,000 is refused');
select lives_ok($$select receptionist_knowledge_save((select c from fx), null, 'note', 'T', null, repeat('a', 1994), null, null, true)$$, '... one that reaches it exactly is not');
select throws_ok($$select receptionist_knowledge_save((select c from fx), null, 'faq', null, 'Q', 'A', null, null, false)$$, 'RC010', null,
                 'an entry that is off counts too');
select lives_ok($$select receptionist_knowledge_save((select c from fx), (select id from receptionist_knowledge where client_id = (select c from fx) and title = 'T'),
                  'note', 'T', null, repeat('b', 1994), null, null, true)$$, 'changing an entry counts the others, not its old self');
select throws_ok($$select receptionist_knowledge_save((select c from fx), (select id from receptionist_knowledge where client_id = (select c from fx) and title = 'T'),
                   'note', 'T', null, repeat('b', 1995), null, null, true)$$, 'RC010', null, '... and it cannot grow past the budget');
reset role;
select is((select sum(chars) from receptionist_knowledge where client_id = (select c from fx)), 60000::bigint, 'C holds exactly 60,000');
select is(array[private.receptionist_knowledge_fits((select c from fx), null, 0), private.receptionist_knowledge_fits((select c from fx), null, 1)],
          array[true, false], 'the budget at 60,000 exactly');

-- ---------------------------------------------------------------- the refresh: what is due, a lease each

delete from receptionist_knowledge where kind = 'page';
create temp table due as
select pg_temp.page((select a from fx), 'https://joes.example/week-8', 'weekly', interval '8 days') as week8,
       pg_temp.page((select a from fx), 'https://joes.example/week-6', 'weekly', interval '6 days') as week6,
       pg_temp.page((select a from fx), 'https://joes.example/month-32', 'monthly', interval '32 days') as month32,
       pg_temp.page((select a from fx), 'https://joes.example/month-20', 'monthly', interval '20 days') as month20,
       pg_temp.page((select a from fx), 'https://joes.example/never', 'never', interval '400 days') as never,
       pg_temp.page((select a from fx), 'https://joes.example/off', 'weekly', interval '30 days', 'off') as off,
       pg_temp.page((select a from fx), 'https://joes.example/failed-25h', 'monthly', interval '25 hours', 'active', 'READER_TIMEOUT') as failed25,
       pg_temp.page((select a from fx), 'https://joes.example/failed-23h', 'monthly', interval '23 hours', 'active', 'READER_TIMEOUT') as failed23,
       pg_temp.page((select a from fx), 'https://joes.example/gone', 'weekly', interval '9 days', 'failed', 'READER_HTTP_404') as gone,
       pg_temp.page((select a from fx), 'https://joes.example/leased', 'weekly', interval '9 days') as leased,
       pg_temp.page((select z from fx), 'https://zed.example/', 'weekly', interval '9 days') as deleted,
       pg_temp.page((select d from fx), 'https://demo.example/', 'weekly', interval '9 days') as demo,
       pg_temp.page((select f from fx), 'https://fund.example/', 'weekly', interval '9 days') as funding,
       pg_temp.page((select h from fx), 'https://health.example/', 'weekly', interval '9 days') as health,
       pg_temp.page((select a from fx), 'https://joes.example/deferred', 'weekly', interval '10 days') as deferred,
       pg_temp.page((select c from fx), 'https://shop.optout.example/', 'weekly', interval '9 days') as optedout;
insert into business_audit_optouts (agency_id, domain) select agency_id, 'optout.example' from clients where name = 'C'; -- fix round 1 (m2)
grant select on due to service_role;
update receptionist_knowledge set locked_until = now() + interval '1 minute' where id = (select leased from due);
update clients set deleted_at = now() where id = (select z from fx);

set local role service_role;
select is((select count(*) from receptionist_knowledge_refresh_claim(0)), 0::bigint, 'a claim of none takes none');
create temp table claimed1 as select * from receptionist_knowledge_refresh_claim(1);
select is((select array_agg(id) from claimed1), array[(select month32 from due)], 'one at a time, the oldest try first');
create temp table claimed2 as select * from receptionist_knowledge_refresh_claim(1000);
reset role;
select is((select array_agg(id order by id) from claimed2),
          (select array_agg(x order by x) from due, unnest(array[week8, failed25, gone, deferred]) x),
          'due: weekly after 7 days, monthly after a month, a failed try a day later, a page out after its failures; never "never", off, leased, a client in Deleted, a demo agency''s, funding, hipaa or a site that asked not to be read');
select is((select array_agg(distinct format('%s %s', client_id = (select a from fx), business)) from claimed2), array['t A'], 'each with its client and the business''s name');
select is((select count(*) from receptionist_knowledge where id in (select id from claimed2) and locked_until between now() + interval '2 minutes 59 seconds' and now() + interval '3 minutes'),
          4::bigint, 'each leased for 3 minutes [A]');
set local role service_role;
select is((select count(*) from receptionist_knowledge_refresh_claim(50)), 0::bigint, 'a second claim takes none of them');
-- fix round 1 (I2): a read not made (its turn came after the run's end, a long Crawl-delay) backs off an hour [A], counting nothing
select is(receptionist_knowledge_refresh_save((select a from fx), (select deferred from due), null, null, 'READER_DEFERRED'), 'active',
          'a read not made is not a failure');
reset role;
select is((select format('%s|%s|%s|%s', failures, coalesce(failure, '-'), checked_at = now() - interval '10 days', locked_until = now() + interval '1 hour')
           from receptionist_knowledge where id = (select deferred from due)), '0|-|t|t', '... it backs off an hour [A], its last try and count unchanged');
do $$ begin perform pg_temp.page((select a from fx), 'https://joes.example/bulk-' || n, 'weekly', interval '8 days') from generate_series(1, 55) n; end $$;
set local role service_role;
select is((select count(*) from receptionist_knowledge_refresh_claim(1000)), 50::bigint, 'at most 50 a claim');
reset role;

-- ---------------------------------------------------------------- the refresh: what a read does

set local role service_role;
select is(receptionist_knowledge_refresh_save((select a from fx), (select week8 from due), 'New title', 'New text.', null), 'active', 'a good read');
select is(receptionist_knowledge_refresh_save((select a from fx), (select week6 from due), 'New title', 'New text.', null), null::text, 'a page not claimed is left alone');
select is(receptionist_knowledge_refresh_save((select c from fx), (select failed25 from due), 'X', 'X.', null), null::text, '... and another client''s');
select throws_ok($$select receptionist_knowledge_refresh_save((select a from fx), (select week8 from due), null, null, null)$$, '22023', null, 'a text or a code');
select throws_ok($$select receptionist_knowledge_refresh_save((select a from fx), (select week8 from due), 'T', 'Text.', 'READER_TIMEOUT')$$, '22023', null, '... not both');
reset role;
select is((select format('%s|%s|%s|%s|%s|%s', title, body, failures, coalesce(failure, '-'), fetched_at = now(), locked_until is null) from receptionist_knowledge where id = (select week8 from due)),
          'New title|New text.|0|-|t|t', 'the new title and text, read now, the lease let go');
select is((select format('%s|%s', title, body) from receptionist_knowledge where id = (select week6 from due)), 'Old title|Old text.', 'the page not claimed is unchanged');
set local role service_role;
select is(receptionist_knowledge_refresh_save((select a from fx), (select failed25 from due), null, null, 'READER_HTTP_500'), 'failed',
          'a second failure in a row takes the page out');
select is(receptionist_knowledge_refresh_save((select a from fx), (select gone from due), 'Back', 'Back again.', null), 'active', 'a page out comes back with a good read');
reset role;
select is((select format('%s|%s|%s|%s', status, body, failures, failure) from receptionist_knowledge where id = (select failed25 from due)),
          'failed|Old text.|2|READER_HTTP_500', 'its last good text is kept, with the count and the code');
select is((select format('%s|%s|%s', status, failures, coalesce(failure, '-')) from receptionist_knowledge where id = (select gone from due)), 'active|0|-', '... and its count clears');
-- a first failure keeps the page on; the owner turning it off during the read keeps it off
update receptionist_knowledge set locked_until = now() + interval '3 minutes' where id in ((select week6 from due), (select month20 from due));
update receptionist_knowledge set status = 'off' where id = (select month20 from due);
set local role service_role;
select is(receptionist_knowledge_refresh_save((select a from fx), (select week6 from due), null, null, 'ROBOTS_DISALLOWED'), 'active', 'a first failure keeps it on');
select is(receptionist_knowledge_refresh_save((select a from fx), (select month20 from due), 'T', 'Text.', null), 'off', 'a page turned off stays off');
reset role;
select is((select format('%s|%s|%s|%s', body, failures, failure, checked_at = now()) from receptionist_knowledge where id = (select week6 from due)),
          'Old text.|1|ROBOTS_DISALLOWED|t', '... with its old text, the code, and the try''s time');
update receptionist_knowledge set locked_until = now() + interval '3 minutes', status = 'off', failures = 1 where id = (select month20 from due);
set local role service_role;
select is(receptionist_knowledge_refresh_save((select a from fx), (select month20 from due), null, null, 'READER_TIMEOUT'), 'off',
          'a page turned off stays off through a second failure');
reset role;
-- a read that would pass the budget fails with RC010 and keeps the old text
insert into receptionist_knowledge (client_id, kind, body) select (select a from fx), 'note', repeat('n', 2000) from generate_series(1, 29) n;
update receptionist_knowledge set locked_until = now() + interval '3 minutes' where id = (select week8 from due);
set local role service_role;
select is(receptionist_knowledge_refresh_save((select a from fx), (select week8 from due), 'New title', repeat('w', 3000), null), 'active',
          'a read that would pass the budget counts as a failure');
reset role;
select is((select format('%s|%s|%s', body, failures, failure) from receptionist_knowledge where id = (select week8 from due)), 'New text.|1|RC010', '... and keeps the old text');
set local role service_role;
select throws_ok($$insert into receptionist_knowledge (client_id, kind, body) values ((select a from fx), 'note', 'Mine.')$$, '42501', null,
                 'the service role never writes the table itself');
select throws_ok($$update receptionist_knowledge set status = 'active'$$, '42501', null, '... nor changes it');
reset role;

-- ---------------------------------------------------------------- helpers

select is(array[private.receptionist_knowledge_site('https://WWW.Joes.Example/a'), private.receptionist_knowledge_site('http://joes.example'),
                private.receptionist_knowledge_site('ftp://joes.example/'), private.receptionist_knowledge_site('https://shop.joes.example/x')],
          array['joes.example', 'joes.example', null, 'shop.joes.example'], 'a site is the host in lower case, without www.');

select * from finish();
rollback;
