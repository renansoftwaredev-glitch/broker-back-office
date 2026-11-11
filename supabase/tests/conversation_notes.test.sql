begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(118);

-- Self-contained (as conversations.test.sql): every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R4a-3: notes and @mentions, message search, bulk actions, the export's audit line, live updates. Fixtures (superuser; rolled back):
-- agency-1's owner (m), admin (d), staff assigned to client A (s) and staff assigned to nothing (s2); agency-2's owner (m2) with client C.
-- A has Ann (asked about her furnace, then sent an SSN), Bo (said hello) and Cal (emailed a quote about the boiler); C has Dee (her furnace
-- too). Each has a conversation, made by the messages trigger.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('22222222-2222-2222-2222-222222222222', 'owner@c.example'),
  ('33333333-3333-3333-3333-333333333333', 'admin@a.example'), ('44444444-4444-4444-4444-444444444444', 'staff@a.example'),
  ('55555555-5555-5555-5555-555555555555', 'other@a.example');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name, last_name, phone, email)
  select c.id, v.f, v.l, v.p, v.e from clients c
  join (values ('A', 'Ann', 'Ames', '+13125550111', null), ('A', 'Bo', 'Bell', '+13125550112', null), ('A', 'Cal', 'Cole', null, 'cal@example.com'),
               ('C', 'Dee', 'Dunn', '+13125550113', null)) v (c, f, l, p, e)
    on v.c = c.name;
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, status, provider, body, created_at)
  select k.client_id, k.id, v.ch, v.dir, v.st, v.pr, v.b, now() - v.ago from contacts k
  join (values ('Ann', 'sms', 'in', 'received', 'twilio', 'My furnace is making a noise', interval '3 hours'),
               ('Ann', 'sms', 'in', 'received', 'twilio', 'My SSN is 123-45-6789 for the form', interval '2 hours'),
               ('Bo', 'sms', 'in', 'received', 'twilio', 'Hello there', interval '90 minutes'),
               ('Cal', 'email', 'out', 'sent', 'resend', 'Your quote for the boiler is attached', interval '1 hour'),
               ('Dee', 'sms', 'in', 'received', 'twilio', 'My furnace broke too', interval '30 minutes')) v (f, ch, dir, st, pr, b, ago)
    on v.f = k.first_name;
-- a staff notice that names a furnace: never a conversation, never found
insert into messages (client_id, channel, direction, purpose, status, provider, body)
  select id, 'sms', 'out', 'internal', 'sent', 'twilio', 'Furnace parts arrive Monday' from clients where name = 'A';
reset role;
create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select v.id from conversations v join contacts k on k.id = v.contact_id where k.first_name = 'Ann') as ann,
       (select v.id from conversations v join contacts k on k.id = v.contact_id where k.first_name = 'Bo') as bo,
       (select v.id from conversations v join contacts k on k.id = v.contact_id where k.first_name = 'Cal') as cal,
       (select v.id from conversations v join contacts k on k.id = v.contact_id where k.first_name = 'Dee') as dee,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '33333333-3333-3333-3333-333333333333'::uuid as d,
       '44444444-4444-4444-4444-444444444444'::uuid as s, '55555555-5555-5555-5555-555555555555'::uuid as s2,
       '22222222-2222-2222-2222-222222222222'::uuid as m2;
grant select on fx to authenticated, service_role;

create function pg_temp.as_user(p_user uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(uuid, text) to authenticated, service_role;
create temp table before_note as select id, preview, unread, last_at, last_direction, last_inbound_at, inbound_seq, archived_at, updated_at from conversations;

-- ---------------------------------------------------------------- notes: add, mentions, alerts

select pg_temp.as_user((select m from fx));
set local role authenticated;
create temp table added on commit drop as
select public.conversation_note_add((select ann from fx), 'Call her back after 3 @staff@a.example, she asked about the furnace',
                                    array[(select s from fx), (select m from fx), (select s2 from fx), (select m2 from fx), (select s from fx)]) as id;
reset role;
select is((select count(*) from added), 1::bigint, 'the owner adds a note');
select results_eq($$select client_id, conversation_id, author_user_id, body, edited_at is null, deleted_at is null from conversation_notes where id = (select id from added)$$,
  $$select a, ann, m, 'Call her back after 3 @staff@a.example, she asked about the furnace', true, true from fx$$, 'stored on the conversation, by the caller');
select is((select mentions from conversation_notes where id = (select id from added)), array['44444444-4444-4444-4444-444444444444'::uuid],
  'mentions keep only those who reach the client, once, never the author (unassigned staff and another agency dropped)');
select results_eq($$select text, link from notifications where user_id = (select s from fx)$$,
  $$select 'owner@a.example mentioned you in a note about Ann Ames: Call her back after 3 @staff@a.example, she asked about the furnace',
           '/clients/' || a || '/conversations?c=' || ann from fx$$,
  'the person mentioned gets one alert that links to the conversation');
select is((select count(*) from notifications where user_id in (select m from fx union all select s2 from fx union all select m2 from fx)), 0::bigint,
  'the author, staff without access and another agency get none');
select results_eq($$select v.id, v.preview, v.unread, v.last_at, v.last_direction, v.last_inbound_at, v.inbound_seq, v.archived_at, v.updated_at
                    from conversations v order by v.id$$,
  $$select id, preview, unread, last_at, last_direction, last_inbound_at, inbound_seq, archived_at, updated_at from before_note order by id$$,
  'a note leaves every conversation as it was: preview, unread, last_at, Awaiting reply (EN264)');

-- masking, as a message's body
select pg_temp.as_user((select s from fx));
set local role authenticated;
create temp table masked on commit drop as
select public.conversation_note_add((select bo from fx), 'Card 4111 1111 1111 1111, SSN 123-45-6789', '{}') as id;
reset role;
select is((select body from conversation_notes where id = (select id from masked)), 'Card [number removed], SSN [number removed]',
  'assigned staff add one too, and an SSN or a card number is masked before it is stored');
select is((select count(*) from notifications where user_id <> (select s from fx)), 0::bigint, 'a note without mentions alerts nobody');

-- the body's bounds
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.conversation_note_add((select ann from fx), '   ', '{}')$$, '22023', null, 'an empty note is refused');
select throws_ok($$select public.conversation_note_add((select ann from fx), repeat('word ', 1000) || 'x', '{}')$$, '22023', null, 'and one over 5,000 characters');
select lives_ok($$select public.conversation_note_add((select ann from fx), repeat('word ', 1000), '{}')$$, '5,000 characters is fine');
select throws_ok($$select public.conversation_note_add((select ann from fx), 'hi', array_fill('44444444-4444-4444-4444-444444444444'::uuid, array[51]))$$,
  '22023', null, 'more than 50 mentions is refused');
-- fix round 1, M-2: the stored (masked) words are what must fit: 4,992 characters with 312 SSNs grow to 6,552 once masked
select throws_ok($$select public.conversation_note_add((select ann from fx), repeat('SSN 123-45-6789 ', 312), '{}')$$,
  'CV009', 'note too long once masked', 'a note that masking would push over 5,000 characters is refused with its own code, never 23514');

-- not yours = unknown, membership first, aal2
select throws_ok($$select public.conversation_note_add((select dee from fx), 'hi', '{}')$$, 'CV001', 'conversation not found', 'another client''s conversation: CV001');
select throws_ok($$select public.conversation_note_add(9223372036854775807, 'hi', '{}')$$, 'CV001', 'conversation not found', 'an unknown id: the same CV001');
select throws_ok($$select public.conversation_note_add((select ann from fx), '', '{}')$$, '22023', null, 'the body is checked only after the conversation is found');
select throws_ok($$select public.conversation_note_add((select dee from fx), '', '{}')$$, 'CV001', 'conversation not found', 'membership first: a bad body on another client''s conversation is still CV001');
reset role;
select pg_temp.as_user((select s2 from fx));
set local role authenticated;
select throws_ok($$select public.conversation_note_add((select ann from fx), 'hi', '{}')$$, 'CV001', 'conversation not found', 'staff not assigned to the client: CV001');
reset role;
select pg_temp.as_user((select m from fx), 'aal1');
set local role authenticated;
select throws_ok($$select public.conversation_note_add((select ann from fx), 'hi', '{}')$$, 'CV001', 'conversation not found', 'without MFA: CV001');
reset role;

-- ---------------------------------------------------------------- notes: RLS

select pg_temp.as_user((select s from fx));
set local role authenticated;
select is((select count(*) from conversation_notes), 3::bigint, 'assigned staff read the client''s notes');
select throws_ok($$insert into conversation_notes (client_id, conversation_id, author_user_id, body) select a, ann, s, 'x' from fx$$, '42501', null, 'members never insert a note directly');
select throws_ok($$update conversation_notes set body = 'changed'$$, '42501', null, 'nor update one');
select throws_ok($$delete from conversation_notes$$, '42501', null, 'nor delete one');
reset role;
select pg_temp.as_user((select s2 from fx));
set local role authenticated;
select is((select count(*) from conversation_notes), 0::bigint, 'staff not assigned to the client read none');
reset role;
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
select is((select count(*) from conversation_notes), 0::bigint, 'another agency reads none');
reset role;
select pg_temp.as_user((select m from fx), 'aal1');
set local role authenticated;
select is((select count(*) from conversation_notes), 0::bigint, 'without MFA, none');
reset role;

-- ---------------------------------------------------------------- notes: edit and delete (the author, for 15 minutes)

select pg_temp.as_user((select s from fx));
set local role authenticated;
select throws_ok($$select public.conversation_note_edit((select id from added), 'mine now', '{}')$$, 'CV006', 'note not found', 'another member''s note: CV006');
select throws_ok($$select public.conversation_note_delete((select id from added))$$, 'CV006', 'note not found', 'and it cannot be deleted by them');
reset role;
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
select throws_ok($$select public.conversation_note_edit((select id from added), 'x', '{}')$$, 'CV006', 'note not found', 'another agency: CV006');
select throws_ok($$select public.conversation_note_edit(9223372036854775807, 'x', '{}')$$, 'CV006', 'note not found', 'an unknown id: the same CV006');
reset role;
select pg_temp.as_user((select m from fx));
set local role authenticated;
select lives_ok($$select public.conversation_note_edit((select id from added), 'Call her back after 4 @staff@a.example @admin@a.example',
                                                       array[(select s from fx), (select d from fx)])$$, 'the author edits it within 15 minutes');
reset role;
select results_eq($$select body, edited_at is not null, mentions from conversation_notes where id = (select id from added)$$,
  $$values ('Call her back after 4 @staff@a.example @admin@a.example', true, array['33333333-3333-3333-3333-333333333333'::uuid, '44444444-4444-4444-4444-444444444444'::uuid])$$,
  'the words change, edited_at is set, the mentions follow');
select is((select count(*) from notifications where user_id = (select s from fx)), 1::bigint, 'someone already mentioned is not alerted again');
select is((select count(*) from notifications where user_id = (select d from fx) and link like '%/conversations?c=%'), 1::bigint, 'the newly mentioned is alerted');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.conversation_note_edit((select id from added), '', '{}')$$, '22023', null, 'an edit to nothing is refused');
select throws_ok($$select public.conversation_note_edit((select id from added), repeat('SSN 123-45-6789 ', 312), '{}')$$,
  'CV009', 'note too long once masked', 'and so is an edit that masking would push over 5,000');
reset role;
-- 16 minutes later
update conversation_notes set created_at = now() - interval '16 minutes' where id = (select id from added);
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.conversation_note_edit((select id from added), 'late', '{}')$$, 'CV007', 'note can no longer change', 'after 15 minutes the note is locked');
select throws_ok($$select public.conversation_note_delete((select id from added))$$, 'CV007', 'note can no longer change', 'and cannot be deleted');
create temp table fresh on commit drop as select public.conversation_note_add((select bo from fx), 'Wrong thread, sorry', '{}') as id;
select lives_ok($$select public.conversation_note_delete((select id from fresh))$$, 'the author deletes a fresh note');
reset role;
select results_eq($$select body, mentions, deleted_at is not null from conversation_notes where id = (select id from fresh)$$,
  $$values ('', '{}'::uuid[], true)$$, 'a deleted note stays in place without its words');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.conversation_note_delete((select id from fresh))$$, 'CV007', 'note can no longer change', 'deleting it again is refused');
select throws_ok($$select public.conversation_note_edit((select id from fresh), 'back', '{}')$$, 'CV007', 'note can no longer change', 'so is editing it');
reset role;
select results_eq($$select v.id, v.preview, v.unread, v.last_at, v.inbound_seq, v.updated_at from conversations v order by v.id$$,
  $$select id, preview, unread, last_at, inbound_seq, updated_at from before_note order by id$$, 'edits and deletes leave the conversations as they were too');

-- ---------------------------------------------------------------- message search (EN265)

select pg_temp.as_user((select m from fx));
set local role authenticated;
select results_eq($$select id, match from public.conversation_list((select a from fx), p_q => 'furnace')$$,
  $$select ann, 'My furnace is making a noise' from fx$$, 'a word only in a message finds the conversation, with the matching text');
select results_eq($$select id from public.conversation_list((select a from fx), p_q => 'furn')$$, $$select ann from fx$$, 'the last word is a prefix');
select results_eq($$select id from public.conversation_list((select a from fx), p_q => 'BOILER')$$, $$select cal from fx$$, 'an email''s text, any case');
select results_eq($$select id, match from public.conversation_list((select a from fx), p_q => 'wrong thread')$$, $$select bo, null::text from fx where false$$,
  'a deleted note is never found');
select results_eq($$select id, match from public.conversation_list((select a from fx), p_q => 'card')$$,
  $$select bo, 'Card [number removed], SSN [number removed]' from fx$$, 'a note''s text finds its conversation, with the note as the match');
select is((select count(*) from public.conversation_list((select a from fx), p_q => '123-45-6789')), 0::bigint, 'a masked SSN is never found');
select is((select count(*) from public.conversation_list((select a from fx), p_q => '4111 1111 1111 1111')), 0::bigint, 'nor a masked card number');
select is((select count(*) from public.conversation_list((select a from fx), p_q => 'parts arrive')), 0::bigint, 'a staff notice is never found');
select results_eq($$select id, match from public.conversation_list((select a from fx), p_q => 'Ann')$$, $$select ann, null::text from fx$$,
  'a name still matches, with no text to show');
select is((select count(*) from public.conversation_list((select c from fx), p_q => 'furnace')), 0::bigint, 'another client''s messages are never searched');
select results_eq($$select id from public.conversation_list((select a from fx), p_q => 'furnace noise')$$, $$select ann from fx$$, 'every word must match');
select is((select count(*) from public.conversation_list((select a from fx), p_q => 'furnace -noise')), 0::bigint, 'a "-word" leaves out what has it');
select results_eq($$select id from public.conversation_list((select a from fx), p_q => '"making a noise"')$$, $$select ann from fx$$, 'a quoted phrase');
select is((select count(*) from public.conversation_list((select a from fx), p_q => 'fu')), 0::bigint, 'a last word under 3 characters is no prefix');
select results_eq($$select id, inbound_seq from public.conversation_list((select a from fx)) order by id$$,
  $$select v.id, v.inbound_seq from conversations v where v.client_id = (select a from fx) order by v.id$$, 'each row says the inbound_seq it shows');
reset role;
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
select is((select count(*) from public.conversation_list((select a from fx), p_q => 'furnace')), 0::bigint,
  'another agency''s search of A finds nothing (its list of A is empty under RLS; the helper, called directly, refuses: below)');
select is((select count(*) from public.conversation_list((select a from fx))), 0::bigint, 'its list of A without a search is empty (RLS)');
select results_eq($$select id from public.conversation_list((select c from fx), p_q => 'furnace')$$, $$select dee from fx$$, 'and it finds only its own in C');
reset role;

-- Fix round 1, I-1 and I-2: the member's search reads the two GIN indexes (a definer helper: under RLS, @@ and to_tsvector are not
-- leakproof, so a member's own query could only filter every message of the client), and a list without a search reads no message or
-- note at all. Seed: 4,000 texts on A (Ann and Bo), one "zeppelin" text on A (Cal), 1,000 "zeppelin" texts on C (Dee) and 1,000 notes on
-- A; user triggers off for the seed only (masking 6,000 bodies is slow and nothing here needs it), then the planner's statistics.
alter table public.messages disable trigger user;
alter table public.conversation_notes disable trigger user;
insert into messages (client_id, contact_id, channel, direction, status, provider, body, created_at)
  select k.client_id, k.id, 'sms', 'in', 'received', 'twilio', 'Routine question number ' || g, now() - interval '6 hours' - g * interval '1 second'
  from contacts k, generate_series(1, 2000) g where k.first_name in ('Ann', 'Bo');
insert into messages (client_id, contact_id, channel, direction, status, provider, body, created_at)
  select k.client_id, k.id, 'sms', 'in', 'received', 'twilio', 'A zeppelin is overhead ' || g, now() - interval '6 hours' - g * interval '1 second'
  from contacts k, generate_series(1, 1000) g where k.first_name = 'Dee';
insert into messages (client_id, contact_id, channel, direction, status, provider, body, created_at)
  select k.client_id, k.id, 'email', 'out', 'sent', 'resend', 'Is that a zeppelin on your roof?', now() - interval '6 hours'
  from contacts k where k.first_name = 'Cal';
insert into conversation_notes (client_id, conversation_id, author_user_id, body)
  select a, ann, m, 'Routine note ' || g from fx, generate_series(1, 1000) g;
alter table public.messages enable trigger user;
alter table public.conversation_notes enable trigger user;
analyze public.messages;
analyze public.conversation_notes;
-- reads of a table in this transaction: its sequential scans and every one of its index scans
create function pg_temp.reads(p_table regclass) returns bigint language sql as $$
  select pg_stat_get_xact_numscans(p_table) + coalesce((select sum(pg_stat_get_xact_numscans(i.indexrelid)) from pg_index i where i.indrelid = p_table), 0)::bigint;
$$;
-- a statement's execution time (EXPLAIN ANALYZE), run as whoever calls it
create function pg_temp.ms(p_sql text) returns numeric language plpgsql as $$
declare
  v json;
begin
  execute 'explain (analyze, format json) ' || p_sql into v;
  return (v -> 0 ->> 'Execution Time')::numeric;
end;
$$;
-- a statement's plan as text, run as whoever calls it
create function pg_temp.plan_as(p_sql text) returns text language plpgsql as $$
declare
  v_line text;
  v_plan text := '';
begin
  for v_line in execute 'explain (analyze, costs off, timing off) ' || p_sql loop
    v_plan := v_plan || v_line || E'\n';
  end loop;
  return v_plan;
end;
$$;
grant execute on function pg_temp.ms(text), pg_temp.plan_as(text) to authenticated;
create temp table gin_before as
select pg_stat_get_xact_numscans('public.messages_body_search_idx'::regclass) as messages,
       pg_stat_get_xact_numscans('public.conversation_notes_body_search_idx'::regclass) as notes;
select pg_temp.as_user((select m from fx));
set local role authenticated;
select results_eq($$select id, match from public.conversation_list((select a from fx), p_q => 'zeppelin')$$,
  $$select cal, 'Is that a zeppelin on your roof?' from fx$$, 'the member finds the one text among 4,000 on A, never C''s 1,000');
select cmp_ok(pg_temp.ms(format($$select * from public.conversation_list(%s, p_q => 'zeppelin')$$, (select a from fx))), '<', 1000::numeric,
  'EXPLAIN ANALYZE as the member: the search is bounded (under a second; about 3 ms on an idle machine)');
reset role;
select ok((select pg_stat_get_xact_numscans('public.messages_body_search_idx'::regclass) > b.messages
                  and pg_stat_get_xact_numscans('public.conversation_notes_body_search_idx'::regclass) > b.notes from gin_before b),
  'the member''s search read messages_body_search_idx and conversation_notes_body_search_idx (index scans counted in this transaction)');
-- the helper itself: the caller's reach first, then only that client's rows
select pg_temp.as_user((select m from fx));
set local role authenticated;
select results_eq($$select contact_id from public.conversation_search_hits((select a from fx), 'zeppelin')$$,
  $$select id from contacts where first_name = 'Cal'$$, 'the helper returns A''s matches only');
select throws_ok($$select * from public.conversation_search_hits((select c from fx), 'zeppelin')$$, '42501', null, 'never another client''s: C is refused');
select is((select count(*) from public.conversation_search_hits((select a from fx), '')), 0::bigint, 'no search: no rows');
reset role;
select pg_temp.as_user((select m from fx), 'aal1');
set local role authenticated;
select throws_ok($$select * from public.conversation_search_hits((select a from fx), 'zeppelin')$$, '42501', null, 'without MFA: refused');
reset role;
select pg_temp.as_user((select s2 from fx));
set local role authenticated;
select throws_ok($$select * from public.conversation_search_hits((select a from fx), 'zeppelin')$$, '42501', null, 'staff not assigned to A: refused');
reset role;
-- I-2: with no search, the list reads no message and no note, and its search part never runs
create temp table reads_before as select pg_temp.reads('public.messages') as messages, pg_temp.reads('public.conversation_notes') as notes;
select pg_temp.as_user((select m from fx));
set local role authenticated;
select is((select count(*) from public.conversation_list((select a from fx))), 3::bigint, 'the list without a search');
select ok(pg_temp.plan_as(format($$select h.* from public.conversation_search_hits(%s, '') h where (select length('') >= 2)$$, (select a from fx)))
            ~ 'Function Scan on conversation_search_hits h \(never executed\)', 'EXPLAIN as the member: the list''s search part, gated, never runs without a term');
reset role;
select ok((select pg_temp.reads('public.messages') = r.messages and pg_temp.reads('public.conversation_notes') = r.notes from reads_before r),
  'and no message or note was read (no to_tsvector)');
select ok((select prosrc ~ $re$(select length\(t\.q\) >= 2 from terms t)$re$ from pg_proc where proname = 'conversation_list'),
  'conversation_list calls the helper only under that gate');
select ok((select prosrc ~ $re$to_tsvector\('simple'::regconfig, m\.body\) @@ v_tsq$re$ and prosrc ~ $re$to_tsvector\('simple'::regconfig, n\.body\) @@ v_tsq$re$
           from pg_proc where proname = 'conversation_search_hits'), 'the helper searches with the indexes'' own expressions');

-- ---------------------------------------------------------------- bulk actions

-- Ann and Bo are unread (2 and 1). The list showed them at their inbound_seq; then Ann texts again.
create temp table shown as select id, inbound_seq from conversations;
grant select on shown to authenticated;
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, status, provider, body)
  select client_id, contact_id, 'sms', 'in', 'received', 'twilio', 'Are you there?' from conversations where id = (select ann from fx);
reset role;
select pg_temp.as_user((select m from fx));
set local role authenticated;
select is(public.conversations_bulk((select a from fx), 'read', array[(select ann from fx), (select bo from fx), (select dee from fx), 9223372036854775807],
                                    array[(select inbound_seq from shown where id = (select ann from fx)), (select inbound_seq from shown where id = (select bo from fx)), 0, 0]),
  2, 'Mark read acts on the caller''s two and skips another client''s and an unknown id alike');
reset role;
select results_eq($$select id, unread from conversations order by id$$,
  $$select v.id, case when v.id = (select ann from fx) then 1 when v.id = (select dee from fx) then 1 else 0 end from conversations v order by v.id$$,
  'Bo is read; Ann keeps the text that came after the list (EN261); Dee is untouched');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.conversations_bulk((select a from fx), 'read', array[(select ann from fx)])$$, '22023', null, 'Mark read needs what each row showed');
select throws_ok($$select public.conversations_bulk((select a from fx), 'read', array[(select ann from fx)], array[1, 2])$$, '22023', null, 'one per id');
select throws_ok($$select public.conversations_bulk((select a from fx), 'read', (select array_agg(-g::bigint) from generate_series(1, 101) g),
                                                    (select array_agg(0::bigint) from generate_series(1, 101)))$$,
  'CV008', 'at most 100 conversations at a time', 'more than 100 at once is refused');
select is(public.conversations_bulk((select a from fx), 'unread', (select array_agg(-g::bigint) from generate_series(1, 99) g) || array[(select bo from fx)]), 1,
  '100 is fine; Mark unread counts only the caller''s');
reset role;
select is((select unread from conversations where id = (select bo from fx)), 1, 'Bo is unread again');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.conversations_bulk((select a from fx), 'delete', array[(select ann from fx)])$$, '22023', null, 'an unknown action is refused');
select is(public.conversations_bulk((select c from fx), 'archive', array[(select dee from fx)]), 0, 'a client the caller does not reach: nothing, as unknown');
select is(public.conversations_bulk((select a from fx), 'star', array[(select ann from fx), (select bo from fx), (select dee from fx)]), 2, 'Star the caller''s two');
select is(public.conversations_bulk((select a from fx), 'star', array[(select ann from fx)]), 1, 'starring again is fine');
reset role;
select results_eq($$select user_id, conversation_id from conversation_stars order by conversation_id$$,
  $$select m, x from fx, unnest(array[ann, bo]) x order by x$$, 'stars are the caller''s own, never on another client');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select is(public.conversations_bulk((select a from fx), 'unstar', array[(select bo from fx)]), 1, 'Unstar');
select is(public.conversations_bulk((select a from fx), 'archive', array[(select ann from fx), (select cal from fx)]), 2, 'Archive');
reset role;
select results_eq($$select (select count(*) from conversation_stars), (select count(*) from conversations where archived_at is not null)$$,
  $$values (1::bigint, 2::bigint)$$, 'one star left; Ann and Cal archived');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select is(public.conversations_bulk((select a from fx), 'unarchive', array[(select ann from fx), (select cal from fx)]), 2, 'Bring back');
reset role;
select is((select count(*) from conversations where archived_at is not null), 0::bigint, 'both back in the inbox');
-- every action, by another agency on A's conversations and on an id that does not exist: 0 each, the same answer, and nothing changes
create temp table before_bulk as
select v.id, v.unread, v.archived_at, k.owner_user_id, (select count(*) from conversation_stars s where s.conversation_id = v.id) as stars
from conversations v join contacts k on k.id = v.contact_id;
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
select results_eq($$select x, public.conversations_bulk((select a from fx), x, array[(select ann from fx), (select bo from fx)], array[0, 0]::bigint[], (select m2 from fx))
                    from unnest(array['read', 'unread', 'star', 'unstar', 'archive', 'unarchive', 'assign']) x$$,
  $$select x, 0 from unnest(array['read', 'unread', 'star', 'unstar', 'archive', 'unarchive', 'assign']) x$$,
  'another agency acts on nothing in A, whatever the action');
select results_eq($$select x, public.conversations_bulk((select c from fx), x, array[9223372036854775807], array[0]::bigint[], null)
                    from unnest(array['read', 'unread', 'star', 'unstar', 'archive', 'unarchive', 'assign']) x$$,
  $$select x, 0 from unnest(array['read', 'unread', 'star', 'unstar', 'archive', 'unarchive', 'assign']) x$$,
  'and an unknown id in its own client gets the same 0');
reset role;
select results_eq($$select v.id, v.unread, v.archived_at, k.owner_user_id, (select count(*) from conversation_stars s where s.conversation_id = v.id)
                    from conversations v join contacts k on k.id = v.contact_id order by v.id$$,
  $$select id, unread, archived_at, owner_user_id, stars from before_bulk order by id$$, 'nothing changed');
select pg_temp.as_user((select s from fx), 'aal1');
set local role authenticated;
select is(public.conversations_bulk((select a from fx), 'archive', array[(select ann from fx)]), 0, 'without MFA, nothing');
reset role;
select is((select count(*) from conversations where archived_at is not null), 0::bigint, 'and nothing was archived');

-- bulk assign: the contact's owner, by the contact page's rule (any member who reaches the client, to someone who reaches it)
select pg_temp.as_user((select s from fx));
set local role authenticated;
select is(public.conversations_bulk((select a from fx), 'assign', array[(select ann from fx), (select bo from fx), (select dee from fx)], null, (select s from fx)), 2,
  'assigned staff assign two conversations to themselves');
reset role;
select results_eq($$select k.first_name, k.owner_user_id from contacts k order by k.first_name$$,
  $$values ('Ann', '44444444-4444-4444-4444-444444444444'::uuid), ('Bo', '44444444-4444-4444-4444-444444444444'::uuid), ('Cal', null), ('Dee', null)$$,
  'the contacts'' owner is set; another client''s contact is untouched');
select is((select count(*) from activities where body ->> 'text' = 'Owner changed to staff@a.example'), 2::bigint, 'each gets its timeline line');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.conversations_bulk((select a from fx), 'assign', array[(select cal from fx)], null, (select s2 from fx))$$,
  'CR038', 'That person does not work on this client.', 'someone who does not reach the client cannot be the owner');
select throws_ok($$select public.conversations_bulk((select a from fx), 'assign', array[(select cal from fx)], null, (select m2 from fx))$$,
  'CR038', 'That person does not work on this client.', 'nor someone of another agency');
reset role;
-- an owner kept after leaving the client (a record may keep one, Task 86) is not someone to assign to, even where nothing would change
update contacts set owner_user_id = (select s2 from fx) where first_name = 'Cal';
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.conversations_bulk((select a from fx), 'assign', array[(select cal from fx)], null, (select s2 from fx))$$,
  'CR038', 'That person does not work on this client.', 'nor someone who left the client, though Cal still has them as owner');
select is(public.conversations_bulk((select a from fx), 'assign', array[(select ann from fx), (select cal from fx)], null, null), 2, 'Assign to nobody');
reset role;
select results_eq($$select k.first_name, k.owner_user_id from contacts k where k.first_name in ('Ann', 'Bo', 'Cal') order by k.first_name$$,
  $$values ('Ann', null::uuid), ('Bo', '44444444-4444-4444-4444-444444444444'::uuid), ('Cal', null)$$, 'Ann and Cal have no owner now');

-- ---------------------------------------------------------------- the export's audit line

select pg_temp.as_user((select s from fx));
set local role authenticated;
select lives_ok($$select public.conversation_export_audit((select ann from fx), 12)$$, 'a member records an export');
select throws_ok($$select public.conversation_export_audit((select dee from fx), 1)$$, 'CV001', 'conversation not found', 'another client''s conversation: CV001');
select throws_ok($$select public.conversation_export_audit(9223372036854775807, 1)$$, 'CV001', 'conversation not found', 'an unknown id: the same');
select throws_ok($$select public.conversation_export_audit((select ann from fx), 10001)$$, '22023', null, 'a count above the cap is refused');
reset role;
select results_eq($$select agency_id = (select agency_id from clients where id = client_id), client_id, action, object_type, object_id, before, after, actor_user_id
                    from audit_log where action = 'conversation.exported'$$,
  $$select true, a, 'conversation.exported', 'conversation', ann::text, null::jsonb, '{"rows": 12}'::jsonb, s from fx$$,
  'conversation.exported with the conversation id and the row count only');

-- ---------------------------------------------------------------- live updates (EN266)

select is((select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversations'), 1::bigint,
  'conversations is in the supabase_realtime publication');
select is((select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('messages', 'conversation_notes')),
  0::bigint, 'messages and notes are not (EN266)');
-- Realtime sends a change to a subscriber only when the subscriber's own select sees the row (its role and claims, under this policy)
select pg_temp.as_user((select s from fx));
set local role authenticated;
select results_eq($$select client_id, count(*) from conversations group by client_id$$, $$select a, 3::bigint from fx$$,
  'a subscriber assigned to A sees A''s conversations and no other client''s');
select is((select count(*) from conversations where client_id = (select c from fx)), 0::bigint, 'a filter on C gives them nothing');
reset role;
select pg_temp.as_user((select s2 from fx));
set local role authenticated;
select is((select count(*) from conversations), 0::bigint, 'staff not assigned to A get none of its changes');
reset role;
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
select results_eq($$select client_id, count(*) from conversations group by client_id$$, $$select c, 1::bigint from fx$$, 'another agency gets only its own');
reset role;
select pg_temp.as_user((select m from fx), 'aal1');
set local role authenticated;
select is((select count(*) from conversations), 0::bigint, 'without MFA, none');
reset role;

-- ---------------------------------------------------------------- security

select results_eq($$
  select p.proname::text collate "default", p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '') collate "default", pg_get_userbyid(p.proowner)::text collate "default",
         has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname, p.proname) in (('public', 'conversation_note_add'), ('public', 'conversation_note_edit'), ('public', 'conversation_note_delete'),
                                   ('public', 'conversations_bulk'), ('public', 'conversation_export_audit'), ('public', 'conversation_list'),
                                   ('private', 'redact_note'), ('private', 'note_mentions'), ('private', 'note_alerts'), ('private', 'note_body'),
                                   ('private', 'note_mine'), ('public', 'conversation_search_hits'), ('private', 'search_query'))
  order by 1$$,
  $$values ('conversation_export_audit', true, 'search_path=""', 'postgres', false, true, false),
           ('conversation_list', false, 'search_path=""', 'postgres', false, true, false),
           ('conversation_note_add', true, 'search_path=""', 'postgres', false, true, false),
           ('conversation_note_delete', true, 'search_path=""', 'postgres', false, true, false),
           ('conversation_note_edit', true, 'search_path=""', 'postgres', false, true, false),
           ('conversation_search_hits', true, 'search_path=""', 'postgres', false, true, false),
           ('conversations_bulk', true, 'search_path=""', 'postgres', false, true, false),
           ('note_alerts', true, 'search_path=""', 'postgres', false, false, false),
           ('note_body', false, 'search_path=""', 'postgres', false, false, false),
           ('note_mentions', true, 'search_path=""', 'postgres', false, false, false),
           ('note_mine', true, 'search_path=""', 'postgres', false, false, false),
           ('redact_note', true, 'search_path=""', 'postgres', false, false, false),
           ('search_query', false, 'search_path=""', 'postgres', false, false, false)$$,
  'members call the six definers and the invoker list; the private helpers are nobody''s; every one with an empty search_path');
select is((select count(*) from pg_proc where proname = 'conversation_list'), 1::bigint, 'conversation_list has one signature (no overload)');

select * from finish();
rollback;
