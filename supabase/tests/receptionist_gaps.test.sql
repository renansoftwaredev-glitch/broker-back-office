begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(107);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration runs, manual use).
-- Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back. The delete sits in a guard
-- block that refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task RXc-2 (spec rx-receptionist-spec.md revision 2.2, §8.4 note_gap, §8.6, §8.7, §15.1 to §15.4, §15.6): the receptionist's knowledge
-- gaps. Its table (members read their clients' rows, only definers write it, the service role included), the grouping key, the service
-- role's gap_add (a live claimed session with its socket's generation, or a text the client received; never RC001's clients; the same
-- source counted once; answered opens again, dismissed stays), the people's answer (through RXc-1's knowledge save, in one transaction) and
-- dismiss (owners and admins), and a gap following its words' erase.
-- Fixtures (superuser, C296; rolled back):
-- M = owner of agency 1   S = staff of agency 1, assigned to A   U = staff of agency 1, assigned to nothing   O = owner of agency 2
-- Agency 1: A (no pack), F (funding pack), H (a pack flagged hipaa), Z (put in Deleted later). Agency 2: C.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('33333333-3333-3333-3333-333333333333');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values ('rxg-test-health', 1, 'a', 'Health', '{}');
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select a.id, v.c, v.p, v.pv, 'America/Chicago' from agencies a
  join (values ('agency-1', 'A', null, null), ('agency-1', 'F', 'funding', null), ('agency-1', 'H', 'rxg-test-health', 1), ('agency-1', 'Z', null, null),
               ('agency-2', 'C', null, null)) v (n, c, p, pv) on v.n = a.name;
update packs set definition = '{"compliance_flags": ["hipaa"]}' where key = 'rxg-test-health'; -- flagged after the client was made
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
-- Ana on A and Cy on C, Z and F, each with a text in and one out; on A and C, calls with sessions: live and claimed (s1 at generation 2, s2, s3, s4 at
-- 0), live and never claimed (unclaimed), a test call (test); one live claimed session on C (c1); a live session on Z (z1)
insert into contacts (client_id, first_name, phone) select id, 'Ana', '+13125550111' from clients where name = 'A';
insert into contacts (client_id, first_name, phone) select id, 'Cy', '+13125550122' from clients where name in ('C', 'Z', 'F');
insert into messages (client_id, contact_id, channel, direction, status, body)
  select client_id, id, 'sms', d, case d when 'in' then 'received' else 'sent' end, 'Do you clean gutters?' from contacts, unnest(array['in', 'out']) d;
insert into calls (client_id, provider, provider_call_id, direction)
  select c.id, 'twilio', 'CA' || c.name || n, 'in' from clients c, generate_series(1, 6) n where c.name in ('A', 'C', 'Z');
insert into receptionist_sessions (client_id, call_id, kind, key_sha256, key_used_at, socket_gen)
  select k.client_id, k.id, case when k.provider_call_id like '%6' then 'test_call' else 'live' end, sha256(k.provider_call_id::bytea),
         case when k.provider_call_id like '%5' then null else now() end, case when k.provider_call_id like '%1' then 2 else 0 end
  from calls k;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'F') as f, (select id from clients where name = 'H') as h,
       (select id from clients where name = 'Z') as z, (select id from clients where name = 'C') as c,
       (select s.id from receptionist_sessions s join calls k on k.id = s.call_id where k.provider_call_id = 'CAA1') as s1,
       (select s.id from receptionist_sessions s join calls k on k.id = s.call_id where k.provider_call_id = 'CAA2') as s2,
       (select s.id from receptionist_sessions s join calls k on k.id = s.call_id where k.provider_call_id = 'CAA3') as s3,
       (select s.id from receptionist_sessions s join calls k on k.id = s.call_id where k.provider_call_id = 'CAA4') as s4,
       (select s.id from receptionist_sessions s join calls k on k.id = s.call_id where k.provider_call_id = 'CAA5') as unclaimed,
       (select s.id from receptionist_sessions s join calls k on k.id = s.call_id where k.provider_call_id = 'CAA6') as test,
       (select s.id from receptionist_sessions s join calls k on k.id = s.call_id where k.provider_call_id = 'CAC2') as c1,
       (select s.id from receptionist_sessions s join calls k on k.id = s.call_id where k.provider_call_id = 'CAZ2') as z1,
       (select m.id from messages m join clients c on c.id = m.client_id where c.name = 'A' and m.direction = 'in') as text_in,
       (select m.id from messages m join clients c on c.id = m.client_id where c.name = 'A' and m.direction = 'out') as text_out,
       (select m.id from messages m join clients c on c.id = m.client_id where c.name = 'C' and m.direction = 'in') as c_text,
       (select m.id from messages m join clients c on c.id = m.client_id where c.name = 'F' and m.direction = 'in') as f_text,
       null::bigint as hours, null::bigint as gutters, null::bigint as roofs, null::bigint as entry;
grant select, update on fx to authenticated, service_role;

create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"%s","role":"authenticated"}', p_user, p_user, p_aal), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_m() returns void language sql as $$ select pg_temp.as_user('11111111-1111-1111-1111-111111111111') $$;
create function pg_temp.as_s() returns void language sql as $$ select pg_temp.as_user('44444444-4444-4444-4444-444444444444') $$;
create function pg_temp.as_u() returns void language sql as $$ select pg_temp.as_user('55555555-5555-5555-5555-555555555555') $$;
create function pg_temp.as_o() returns void language sql as $$ select pg_temp.as_user('33333333-3333-3333-3333-333333333333') $$;
create function pg_temp.gap(p_id bigint) returns text language sql as $$
  select format('%s|%s|%s|%s|%s|%s', question, source, times_asked, status, coalesce(session_id::text, '-'), coalesce(message_id::text, '-'))
  from public.receptionist_gaps where id = p_id
$$;

-- ---------------------------------------------------------------- the table, its grants and its functions

select is(array[has_table_privilege('anon', 'public.receptionist_gaps', 'select'), has_table_privilege('authenticated', 'public.receptionist_gaps', 'select'),
                has_table_privilege('service_role', 'public.receptionist_gaps', 'select')],
          array[false, true, true], 'members and the service role read the gaps; anon nothing');
select is(array[has_table_privilege('authenticated', 'public.receptionist_gaps', 'insert'), has_table_privilege('authenticated', 'public.receptionist_gaps', 'update'),
                has_table_privilege('authenticated', 'public.receptionist_gaps', 'delete'), has_table_privilege('service_role', 'public.receptionist_gaps', 'insert'),
                has_table_privilege('service_role', 'public.receptionist_gaps', 'update'), has_table_privilege('service_role', 'public.receptionist_gaps', 'delete')],
          array[false, false, false, false, false, false], 'only definers write it, the service role included');
select ok((select relrowsecurity from pg_class where oid = 'public.receptionist_gaps'::regclass), 'row-level security is on');
select is((select array_agg(cmd::text) from pg_policies where tablename = 'receptionist_gaps'), array['SELECT'], 'its only policy reads');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.receptionist_gap_add(bigint, text, text, uuid, integer, bigint)', 'public.receptionist_gap_answer(bigint, bigint, text, text)',
                             'public.receptionist_gap_dismiss(bigint, bigint)', 'private.receptionist_gap_key(text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
          array[false, false, false, false, false, true, false, true, false, false, true, false],
          'the key is no API role''s; gap_add the service role''s only; answer and dismiss members'' only (each checks who they are)');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'receptionist_gap%'
             and (proowner <> 'postgres'::regrole or not coalesce(proconfig @> array['search_path=""'], false)
                  or (prosecdef <> (p.proname <> 'receptionist_gap_key')))),
          0::bigint, 'postgres-owned, an empty search_path; definers but the key');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'receptionist_gap%'),
          4::bigint, 'four functions, no overloads');

-- ---------------------------------------------------------------- the grouping key

select is(array[private.receptionist_gap_key('What''s your hours?') = private.receptionist_gap_key('whats your HOURS'),
                private.receptionist_gap_key('Um, what’s your hours, please?') = private.receptionist_gap_key('what''s your hours'),
                private.receptionist_gap_key('Hi! Thank you. Do you work Sundays??') = private.receptionist_gap_key('do you work sundays'),
                private.receptionist_gap_key('Do you work Saturdays?') = private.receptionist_gap_key('do you work sundays'),
                private.receptionist_gap_key('Do you fix okra?') = private.receptionist_gap_key('do you fix ra'),
                private.receptionist_gap_key('Do you fix [number]?') = private.receptionist_gap_key('do you fix number')],
          array[true, true, true, false, false, true],
          'case, punctuation, apostrophes and filler words set aside; other words kept, and fillers only as whole words');
select is(array[private.receptionist_gap_key('Um... uh, hi?') is null, private.receptionist_gap_key('') is null, private.receptionist_gap_key(null) is null,
                octet_length(private.receptionist_gap_key('Do you work Sundays?')) = 32],
          array[true, true, true, true], 'nothing left is no key; a key is a sha256');

-- ---------------------------------------------------------------- gap_add: the sources

set local role service_role;
update fx set hours = receptionist_gap_add((select a from fx), 'voice', 'What are your hours on Sunday?', (select s1 from fx), 2, null);
reset role;
select is(pg_temp.gap((select hours from fx)), format('What are your hours on Sunday?|voice|1|open|%s|-', (select s1 from fx)),
          'a live claimed session at its socket''s generation notes a gap, with its words and its session');
set local role service_role;
select is(receptionist_gap_add((select a from fx), 'voice', 'what are your hours on sunday', (select s1 from fx), 2, null), (select hours from fx),
          'the same call asking again is the same gap');
reset role;
select is((select times_asked from receptionist_gaps where id = (select hours from fx)), 1, '... counted once');
set local role service_role;
select is(receptionist_gap_add((select a from fx), 'voice', 'Um, what are your hours on Sunday', (select s2 from fx), 0, null), (select hours from fx),
          'another call with the same question, as said another way, is the same gap');
reset role;
select is(pg_temp.gap((select hours from fx)), format('Um, what are your hours on Sunday|voice|2|open|%s|-', (select s2 from fx)),
          '... counted, holding the newest words and where they came from');
set local role service_role;
select is(receptionist_gap_add((select a from fx), 'autopilot', 'Hi, what are your hours on Sunday?', null, null, (select text_in from fx)), (select hours from fx),
          'a text Auto-pilot could not answer with the same question is the same gap');
reset role;
select is(pg_temp.gap((select hours from fx)), format('Hi, what are your hours on Sunday?|autopilot|3|open|-|%s', (select text_in from fx)),
          '... its words and its text now');
set local role service_role;
select is(receptionist_gap_add((select a from fx), 'autopilot', 'Hi, what are your hours on Sunday?', null, null, (select text_in from fx)), (select hours from fx),
          'the same text again (a retried write) ...');
reset role;
select is((select times_asked from receptionist_gaps where id = (select hours from fx)), 3, '... counts nothing');
set local role service_role;
update fx set gutters = receptionist_gap_add((select a from fx), 'chat', 'Do you clean gutters?', null, null, (select text_in from fx));
reset role;
select is(pg_temp.gap((select gutters from fx)), format('Do you clean gutters?|chat|1|open|-|%s', (select text_in from fx)),
          'the store takes the chat source; another question is another gap');
select is((select count(*) from receptionist_gaps), 2::bigint, 'two gaps in all');

-- ---------------------------------------------------------------- gap_add: the guards

set local role service_role;
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', 'Do you fix boilers?', (select s1 from fx), 1, null)$$, 'RC023', null,
                 'an older socket''s generation is refused');
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', 'Do you fix boilers?', (select test from fx), 0, null)$$, 'RC023', null,
                 'a test call''s session never notes a gap');
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', 'Do you fix boilers?', (select unclaimed from fx), 0, null)$$, 'RC023', null,
                 'nor a session no socket claimed');
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', 'Do you fix boilers?', (select c1 from fx), 0, null)$$, 'RC023', null,
                 'nor another client''s session');
select throws_ok($$select receptionist_gap_add((select a from fx), 'autopilot', 'Do you fix boilers?', null, null, (select text_out from fx))$$, '22023', null,
                 'a text the business sent is no source');
select throws_ok($$select receptionist_gap_add((select a from fx), 'autopilot', 'Do you fix boilers?', null, null, (select c_text from fx))$$, '22023', null,
                 'nor another client''s text');
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', 'Do you fix boilers?', (select s1 from fx), 2, (select text_in from fx))$$, '22023', null,
                 'a call''s gap names no text');
select throws_ok($$select receptionist_gap_add((select a from fx), 'autopilot', 'Do you fix boilers?', (select s1 from fx), null, (select text_in from fx))$$, '22023', null,
                 'a text''s gap names no session');
select throws_ok($$select receptionist_gap_add((select a from fx), 'email', 'Do you fix boilers?', null, null, (select text_in from fx))$$, '22023', null,
                 'and the sources are voice, autopilot and chat');
select throws_ok($$select receptionist_gap_add((select f from fx), 'autopilot', 'Do you fix boilers?', null, null, (select text_in from fx))$$, 'RC001', null,
                 'never for a funding client');
select throws_ok($$select receptionist_gap_add((select h from fx), 'autopilot', 'Do you fix boilers?', null, null, (select text_in from fx))$$, 'RC001', null,
                 'nor a hipaa one');
select is(receptionist_gap_add((select a from fx), 'voice', 'Um, uh... hi?', (select s3 from fx), 0, null), null, 'nothing is noted for filler words only');
-- the app masks before it writes (gaps.ts); this is the backstop
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', 'Can you call me at 415 555 1234?', (select s3 from fx), 0, null)$$, '23514', null,
                 'words holding a run of 3 or more digits are refused');
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', 'My card is 4242-4242-4242-4242', (select s3 from fx), 0, null)$$, '23514', null,
                 '... dashes between them or not');
-- fix round 1 (EN542 I1): every script's digits are digits (C119, private.ascii_digits)
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', U&'Call me at \FF14\FF11\FF15 \FF15\FF15\FF15 \FF11\FF12\FF13\FF14', (select s3 from fx), 0, null)$$,
                 '23514', null, '... in full-width digits');
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', U&'My card is \0664\0662\0664\0662-\0664\0662\0664\0662', (select s3 from fx), 0, null)$$,
                 '23514', null, '... or Arabic-Indic ones');
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', E'Two\nlines', (select s3 from fx), 0, null)$$, '23514', null, 'one line only');
select throws_ok($$select receptionist_gap_add((select a from fx), 'voice', repeat('x', 301), (select s3 from fx), 0, null)$$, '23514', null, 'at most 300 characters');
select isnt(receptionist_gap_add((select a from fx), 'voice', 'Is 2:30 or 10:30 ok for 15 of us?', (select s3 from fx), 0, null), null, 'a time and a short number stay');
select throws_ok($$insert into receptionist_gaps (client_id, question, key_sha256, source, message_id) values ((select a from fx), 'Q?', sha256('q'), 'chat', (select text_in from fx))$$,
                 '42501', null, 'the service role never writes the table itself');
select throws_ok($$update receptionist_gaps set status = 'dismissed'$$, '42501', null, '... nor changes it');
reset role;
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where id = (select z from fx);
set local role service_role;
select is(receptionist_gap_add((select z from fx), 'voice', 'Do you fix boilers?', (select z1 from fx), 0, null), null, 'a client in Deleted: nothing is written');
reset role;
select is((select count(*) from receptionist_gaps where client_id = (select z from fx)), 0::bigint, '... no gap');
select is((select count(*) from receptionist_gaps where question like 'Do you fix boilers%'), 0::bigint, 'no refused write left a gap');

-- ---------------------------------------------------------------- reading them

select pg_temp.as_m();
select is((select count(*) from receptionist_gaps), 3::bigint, 'the owner reads the client''s gaps');
select pg_temp.as_s();
select is((select count(*) from receptionist_gaps), 3::bigint, 'staff assigned to the client too');
select pg_temp.as_u();
select is((select count(*) from receptionist_gaps), 0::bigint, 'staff assigned to nothing read none');
select pg_temp.as_o();
select is((select count(*) from receptionist_gaps), 0::bigint, 'another agency''s owner reads none');
reset role;

-- ---------------------------------------------------------------- dismiss and answer

select pg_temp.as_s();
select throws_ok($$select receptionist_gap_dismiss((select a from fx), (select gutters from fx))$$, 'RC014', null, 'staff do not dismiss');
select pg_temp.as_u();
select throws_ok($$select receptionist_gap_dismiss((select a from fx), (select gutters from fx))$$, '42501', null, 'unassigned staff do nothing');
select throws_ok($$select receptionist_gap_answer((select a from fx), (select gutters from fx), 'Do you clean gutters?', 'Yes, we do.')$$, '42501', null, '... nor answer');
select pg_temp.as_o();
select throws_ok($$select receptionist_gap_answer((select a from fx), (select gutters from fx), 'Do you clean gutters?', 'Yes, we do.')$$, '42501', null,
                 'another agency''s owner answers nothing');
select throws_ok($$select receptionist_gap_answer((select c from fx), (select gutters from fx), 'Do you clean gutters?', 'Yes, we do.')$$, 'P0002', null,
                 '... nor through their own client');
select throws_ok($$select receptionist_gap_answer((select a from fx), -1, 'Q?', 'A.')$$, '42501', null,
                 '... and cannot tell whether a gap is there (the access guard comes first)');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select receptionist_gap_dismiss((select a from fx), (select gutters from fx))$$, '42501', null, 'without MFA, nothing');
select pg_temp.as_m();
select lives_ok($$select receptionist_gap_dismiss((select a from fx), (select gutters from fx))$$, 'the owner dismisses a gap');
reset role;
select is((select format('%s|%s|%s', status, closed_by, closed_at is not null) from receptionist_gaps where id = (select gutters from fx)),
          'dismissed|11111111-1111-1111-1111-111111111111|t', '... with who and when');
select pg_temp.as_m();
select throws_ok($$select receptionist_gap_dismiss((select a from fx), (select gutters from fx))$$, 'P0002', null, 'a dismissed gap is not dismissed again');
select throws_ok($$select receptionist_gap_answer((select a from fx), (select gutters from fx), 'Do you clean gutters?', 'Yes, we do.')$$, 'P0002', null, '... nor answered');
reset role;
set local role service_role;
select is(receptionist_gap_add((select a from fx), 'voice', 'Do you clean gutters?', (select s3 from fx), 0, null), (select gutters from fx),
          'a dismissed question asked again ...');
reset role;
select is(pg_temp.gap((select gutters from fx)), format('Do you clean gutters?|voice|2|dismissed|%s|-', (select s3 from fx)), '... is counted and stays dismissed');

-- the budget is full: "Add this answer" fails whole and the gap stays open
insert into receptionist_knowledge (client_id, kind, body) select (select a from fx), 'note', repeat('n', 2000) from generate_series(1, 30);
select pg_temp.as_m();
select throws_ok($$select receptionist_gap_answer((select a from fx), (select hours from fx), 'What are your hours on Sunday?', 'We are closed on Sundays.')$$, 'RC010', null,
                 'an answer that does not fit the knowledge base is refused');
reset role;
select is((select status from receptionist_gaps where id = (select hours from fx)), 'open', '... and the gap stays open');
delete from receptionist_knowledge where client_id = (select a from fx);
select pg_temp.as_m();
select throws_ok($$select receptionist_gap_answer((select a from fx), (select hours from fx), repeat('q', 301), 'We are closed on Sundays.')$$, '23514', null,
                 'the knowledge save''s shape holds (a question of at most 300 characters)');
update fx set entry = receptionist_gap_answer((select a from fx), (select hours from fx), 'Are you open on Sundays?', 'We are closed on Sundays.');
reset role;
select is((select format('%s|%s|%s|%s', kind, question, body, status) from receptionist_knowledge where id = (select entry from fx)),
          'faq|Are you open on Sundays?|We are closed on Sundays.|active', '"Add this answer" saves the owner''s question and answer, on');
select is((select format('%s|%s|%s|%s', status, knowledge_id = (select entry from fx), closed_by, question) from receptionist_gaps where id = (select hours from fx)),
          'answered|t|11111111-1111-1111-1111-111111111111|Hi, what are your hours on Sunday?', '... and the gap is answered with that entry, its own words kept');
select pg_temp.as_m();
select throws_ok($$select receptionist_gap_answer((select a from fx), (select hours from fx), 'Q?', 'A.')$$, 'P0002', null, 'an answered gap is not answered again');
select throws_ok($$select receptionist_gap_dismiss((select a from fx), (select hours from fx))$$, 'P0002', null, '... nor dismissed');
reset role;
set local role service_role;
select is(receptionist_gap_add((select a from fx), 'voice', 'What are your hours on Sunday?', (select s4 from fx), 0, null), (select hours from fx),
          'an answered question asked again ...');
reset role;
select is((select format('%s|%s|%s|%s|%s', status, times_asked, knowledge_id is null, closed_by is null, closed_at is null) from receptionist_gaps where id = (select hours from fx)),
          'open|4|t|t|t', '... opens again: its answer did not cover it');
select is((select status from receptionist_knowledge where id = (select entry from fx)), 'active', '... and the answer stays');

-- staff answer too, saved off until an owner or admin turns it on (RXc-1's save decides)
set local role service_role;
update fx set roofs = receptionist_gap_add((select a from fx), 'voice', 'Do you do roofs?', (select s4 from fx), 0, null);
reset role;
select pg_temp.as_s();
select lives_ok($$select receptionist_gap_answer((select a from fx), (select roofs from fx), 'Do you do roofs?', 'No, only gutters.')$$, 'staff answer a gap');
reset role;
select is((select k.status from receptionist_gaps g join receptionist_knowledge k on k.id = g.knowledge_id where g.id = (select roofs from fx)), 'off',
          '... saved off');
-- a funding client's gap (written around the app) is never answered: RXc-1's save refuses it, and the gap stays open
insert into receptionist_gaps (client_id, question, key_sha256, source, message_id) select f, 'Do you lend?', sha256('f'), 'autopilot', f_text from fx;
select pg_temp.as_m();
select throws_ok($$select receptionist_gap_answer((select f from fx), (select id from receptionist_gaps where question = 'Do you lend?'), 'Do you lend?', 'No.')$$,
                 'RC001', null, 'a funding client''s gap is never answered');
reset role;
select is((select status from receptionist_gaps where question = 'Do you lend?'), 'open', '... and stays open');

-- ---------------------------------------------------------------- a gap follows its words (§15.6)

set local role service_role;
update fx set gutters = receptionist_gap_add((select a from fx), 'voice', 'Do you do pools?', (select s3 from fx), 0, null);
reset role;
delete from receptionist_sessions where id = (select s3 from fx); -- the call erased (RXa-5)
select is((select count(*) from receptionist_gaps where id = (select gutters from fx)), 0::bigint, 'erasing the call''s session deletes the gap holding its words');
select is((select count(*) from receptionist_gaps where id = (select hours from fx)), 1::bigint, '... not a gap whose words came from another call since');
set local role service_role;
update fx set gutters = receptionist_gap_add((select a from fx), 'autopilot', 'Do you do decks?', null, null, (select text_in from fx));
reset role;
delete from contacts where client_id = (select a from fx); -- its texts go with it
select is((select count(*) from receptionist_gaps where id = (select gutters from fx)), 0::bigint, 'deleting the contact deletes its texts and the gap holding their words');
delete from receptionist_knowledge where id = (select knowledge_id from receptionist_gaps where id = (select roofs from fx));
select is((select format('%s|%s', status, knowledge_id is null) from receptionist_gaps where id = (select roofs from fx)), 'answered|t',
          'removing an answer keeps its gap, answered');

-- ---------------------------------------------------------------- the one task a new gap makes (§8.6, §15.1; fix round 1, EN542 decision 1)

-- A's new gaps above (six in all, two left) made one open task, for its agency's owner: words-free, on no contact or deal, by its engine key,
-- with no due date (fix round 2, EN545 a)
select is((select format('%s|%s|%s|%s|%s', count(*), min(t.title), min(t.assignee_user_id::text), min(t.engine_key),
                         bool_and(t.contact_id is null and t.opportunity_id is null and t.done_at is null and t.due_at is null))
           from tasks t where t.client_id = (select a from fx)),
          '1|Add answers to the questions the receptionist couldn''t answer|11111111-1111-1111-1111-111111111111|receptionist_gaps|t',
          'a client''s new gaps make one open task in all, for its agency''s owner, words-free, no due date, deduped by its engine key');
select is((select array_agg(g.task_id = t.id order by g.id) from receptionist_gaps g join tasks t on t.client_id = g.client_id where g.client_id = (select a from fx)),
          array[true, true], '... and each gap names it (§15.1)');
select is((select count(*) from tasks t where t.client_id in ((select f from fx), (select h from fx), (select z from fx))), 0::bigint,
          'a refused client, or one in Deleted, gets none');
-- the owner marks it done while a gap is open: one more ask of that still-open gap makes nothing new
update tasks set done_at = now() where client_id = (select a from fx);
set local role service_role;
select is(receptionist_gap_add((select a from fx), 'voice', 'What are your hours on Sunday?', (select s1 from fx), 2, null), (select hours from fx),
          'an open question asked again is counted ...');
reset role;
select is((select format('%s|%s', count(*), bool_and(done_at is not null)) from tasks where client_id = (select a from fx)), '1|t',
          '... and makes nothing new: the done task stays done');
-- fix round 2 (EN545 b): an answered question asked again opens again, and the task with it, which it names (here the task was deleted:
-- a new one is made)
delete from tasks where client_id = (select a from fx);
set local role service_role;
select is(receptionist_gap_add((select a from fx), 'voice', 'Do you do roofs?', (select s1 from fx), 2, null), (select roofs from fx),
          'an answered question asked again ...');
reset role;
select is((select format('%s|%s|%s|%s', g.status, g.task_id = t.id, t.done_at is null, t.due_at is null)
           from receptionist_gaps g join tasks t on t.client_id = g.client_id and t.engine_key = 'receptionist_gaps' where g.id = (select roofs from fx)),
          'open|t|t|t', '... opens again, and so does the task, which it names, with no due date');
select is((select count(*) from tasks where client_id = (select a from fx)), 1::bigint, '... still one task');
-- a member gave the done task a due date: a new gap opens it again, with none
update tasks set done_at = now(), due_at = now() + interval '1 day' where client_id = (select a from fx);
set local role service_role;
update fx set gutters = receptionist_gap_add((select a from fx), 'voice', 'Do you build fences?', (select s1 from fx), 2, null);
reset role;
select is((select format('%s|%s|%s|%s', count(*), bool_and(t.done_at is null), bool_and(t.due_at is null), min(t.title)) from tasks t where t.client_id = (select a from fx)),
          '1|t|t|Add answers to the questions the receptionist couldn''t answer', 'a new gap opens the one task again, with no due date');
select is((select g.task_id = t.id from receptionist_gaps g join tasks t on t.client_id = g.client_id where g.id = (select gutters from fx)), true, '... and names it');
set local role service_role;
select isnt(receptionist_gap_add((select a from fx), 'voice', 'Do you fix gates?', (select s2 from fx), 0, null), null, 'another new gap while it is open ...');
reset role;
select is((select count(*) from tasks where client_id = (select a from fx)), 1::bigint, '... still the one task');
-- fix round 2 (EN545 b): the task is done when the client's last open gap is answered or dismissed, and not before. A's open gaps: hours,
-- roofs, fences, gates.
select pg_temp.as_m();
select lives_ok($$select receptionist_gap_dismiss((select a from fx), (select hours from fx))$$, 'the owner dismisses one open gap of four ...');
reset role;
select is((select done_at is null from tasks where client_id = (select a from fx)), true, '... the task stays open: others are open');
select pg_temp.as_m();
select lives_ok($$select receptionist_gap_answer((select a from fx), (select roofs from fx), 'Do you do roofs?', 'No, only gutters.')$$, 'answers another ...');
select lives_ok($$select receptionist_gap_dismiss((select a from fx), (select id from receptionist_gaps where client_id = (select a from fx) and question = 'Do you build fences?'))$$,
                '... and dismisses a third');
reset role;
select is((select done_at is null from tasks where client_id = (select a from fx)), true, '... the task stays open: one is still open');
select pg_temp.as_m();
select lives_ok($$select receptionist_gap_answer((select a from fx), (select id from receptionist_gaps where client_id = (select a from fx) and question = 'Do you fix gates?'),
                                                 'Do you fix gates?', 'Yes, every kind.')$$, 'the last open gap answered ...');
reset role;
select is((select done_at is not null from tasks where client_id = (select a from fx)), true, '... marks the task done');
-- one per client; agency 2 gains a staff member who joined before its owner and an owner who joined after: the task is its first owner's
insert into auth.users (id) values ('66666666-6666-6666-6666-666666666666'), ('77777777-7777-7777-7777-777777777777');
insert into agency_members (agency_id, user_id, role, created_at)
  select a.id, v.u::uuid, v.r, now() + v.d from agencies a,
         (values ('66666666-6666-6666-6666-666666666666', 'staff', interval '-1 day'), ('77777777-7777-7777-7777-777777777777', 'owner', interval '1 day')) v (u, r, d)
  where a.name = 'agency-2';
set local role service_role;
select isnt(receptionist_gap_add((select c from fx), 'voice', 'Do you build fences?', (select c1 from fx), 0, null), null, 'another client''s new gap, in the same words ...');
reset role;
select is((select format('%s|%s|%s', count(*), min(assignee_user_id::text), min(title)) from tasks where client_id = (select c from fx)),
          '1|33333333-3333-3333-3333-333333333333|Add answers to the questions the receptionist couldn''t answer',
          '... makes that client''s own task, for its own agency''s first owner');
select is((select count(*) from tasks where client_id = (select a from fx)), 1::bigint, '... and the first client still has one');
select is((select count(*) from tasks where title ~* 'fences|gates|hours|roofs|sunday'), 0::bigint, 'no task holds a caller''s words');
select pg_temp.as_o();
select lives_ok($$select receptionist_gap_dismiss((select c from fx), (select id from receptionist_gaps where client_id = (select c from fx)))$$,
                'that client''s owner dismisses its only open gap ...');
reset role;
select is((select done_at is not null from tasks where client_id = (select c from fx)), true, '... and its task is done (EN545 b)');
delete from tasks where client_id = (select c from fx);
select is((select count(*) from receptionist_gaps where client_id = (select c from fx) and task_id is null), 1::bigint, 'a deleted task leaves its gap, unlinked');
-- an agency with no owner: a new gap makes no task and names none, while another client's task is there (pin for mutant D3: the gap's task
-- is looked up by its own client)
insert into agencies (name, is_demo) values ('agency-3', false);
insert into clients (agency_id, name, timezone) select id, 'D', 'America/Chicago' from agencies where name = 'agency-3';
insert into calls (client_id, provider, provider_call_id, direction) select id, 'twilio', 'CAD1', 'in' from clients where name = 'D';
insert into receptionist_sessions (client_id, call_id, kind, key_sha256, key_used_at)
  select k.client_id, k.id, 'live', sha256('CAD1'::bytea), now() from calls k where k.provider_call_id = 'CAD1';
alter table fx add column d bigint, add column d1 uuid;
update fx set d = (select id from clients where name = 'D'),
              d1 = (select s.id from receptionist_sessions s join calls k on k.id = s.call_id where k.provider_call_id = 'CAD1');
set local role service_role;
select isnt(receptionist_gap_add((select d from fx), 'voice', 'Do you fix gates?', (select d1 from fx), 0, null), null, 'a client whose agency has no owner notes a gap ...');
reset role;
select is((select format('%s|%s', (select count(*) from tasks where client_id = (select d from fx)),
                         (select count(*) from receptionist_gaps where client_id = (select d from fx) and task_id is null))), '0|1',
          '... with no task, and names none (another client''s task is never taken)');

select * from finish();
rollback;
