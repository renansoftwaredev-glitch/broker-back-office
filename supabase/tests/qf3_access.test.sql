begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(39);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- QF-3 (QA-2 findings-access.md) SA1: one agency per account, so adding someone who belongs to another agency is refused, and the
-- person keeps full use of their own. SA4: the owner check asks for MFA first, so a password-only session learns nothing; the DNC
-- upload and the state settings say their own words. SA5: members update only the client columns the app edits; the pack and the
-- agency are not among them (a pack is set once, through apply_pack).
-- Fixtures (superuser; rolled back at the end):
-- U = owner of agency 1   D = admin of agency 1   O = owner of agency 2   T = staff of agency 2 (assigned to C)   N = in no agency
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('55555555-5555-5555-5555-555555555555'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('33333333-3333-3333-3333-333333333333');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner'), ('agency-2', '44444444-4444-4444-4444-444444444444', 'staff')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key) select a.id, v.n, v.p from agencies a join (values ('agency-1', 'A', 'hvac'), ('agency-2', 'C', null)) v (an, n, p) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'C';
insert into packs (key, version, archetype, name, definition) values
  ('qf3pack', 1, 'job-estimate', 'QF3 pack', '{"pipelines": [{"key": "sales", "name": "Sales", "stages": [{"key": "new_lead", "name": "New Lead", "kind": "open"}]}]}');

create temp table fx as
select (select id from agencies where name = 'agency-1') as ag1, (select id from agencies where name = 'agency-2') as ag2,
       (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c;
grant select on fx to authenticated;

-- ---------------------------------------------------------------- SA1: one agency per account
select throws_ok($$select add_agency_member((select ag1 from fx), '22222222-2222-2222-2222-222222222222', 'staff', '{}', '11111111-1111-1111-1111-111111111111')$$,
  'CR041', null, 'add_agency_member refuses the owner of another agency');
select throws_ok($$select add_agency_member((select ag1 from fx), '44444444-4444-4444-4444-444444444444', 'admin', '{}', '55555555-5555-5555-5555-555555555555')$$,
  'CR041', null, '... and another agency''s staff, whoever invites (an admin here)');
select throws_ok($$select add_agency_member((select ag1 from fx), '44444444-4444-4444-4444-444444444444', 'staff', '{}', null)$$,
  'CR041', null, '... and the add-member script (no actor) too');
select is((select string_agg(agency_id::text, ',') from agency_members where user_id in ('22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444')),
  (select ag2 || ',' || ag2 from fx), 'the people invited stay in their own agency only');
select is((select count(*) from audit_log where action = 'member.invited'), 0::bigint, '... and no invite is recorded');
select ok((select add_agency_member((select ag1 from fx), '33333333-3333-3333-3333-333333333333', 'staff', '{}', '11111111-1111-1111-1111-111111111111')) > 0,
  'someone in no agency is added as before');
select throws_ok($$select add_agency_member((select ag1 from fx), '33333333-3333-3333-3333-333333333333', 'staff', '{}', '11111111-1111-1111-1111-111111111111')$$,
  '23505', null, '... and adding them again is still "already a member" (23505), not the other-agency refusal');
-- the person invited keeps full use of their own agency: their reach, their roles and their own Team page's one-agency rule
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select is((select array_agg(x) from private.agency_ids_with_role(array['owner', 'admin']) x), array[(select ag2 from fx)], 'O still owns agency 2 and administers nothing else');
select is((select array_agg(x) from private.accessible_client_ids() x), array[(select c from fx)], '... and reaches only client C');
set local role authenticated;
select is((select count(*) from agency_members where user_id = '22222222-2222-2222-2222-222222222222'), 1::bigint, '... and sees one membership of their own');
reset role;

-- ---------------------------------------------------------------- SA4: MFA before anything about the client
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select throws_ok($$select private.require_client_owner((select a from fx))$$, '42501', 'MFA required', 'a password-only owner: MFA required on their own client');
select throws_ok($$select private.require_client_owner((select c from fx))$$, '42501', 'MFA required', '... and the same words on another agency''s client');
select throws_ok($$select private.require_client_owner(-1)$$, '42501', 'MFA required', '... and on an id that does not exist');
set local role authenticated;
select throws_ok($$select client_delete((select a from fx), 'A')$$, '42501', 'MFA required', 'client_delete answers a password-only owner the same for their own client');
select throws_ok($$select client_delete((select c from fx), 'C')$$, '42501', 'MFA required', '... and for another agency''s');
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select throws_ok($$select private.require_client_owner((select c from fx))$$, '42501', 'client not found', 'with MFA, another agency''s client is not found');
select throws_ok($$select private.require_client_owner((select a from fx))$$, 'CR007', 'Only an owner can do this.', 'an admin with MFA: owners only, in general words');
set local role authenticated;
select throws_ok($$select dnc_import_start((select a from fx), current_date)$$, 'CR007', 'Only an owner can upload the do-not-call lists.', 'the DNC upload says its own words');
select throws_ok($$select state_setting_save((select a from fx), 'texas_prospecting', false, null)$$, 'CR007', 'Only an owner can change the state settings.',
  'the state settings say their own words');
reset role;

-- ---------------------------------------------------------------- SA5: the client columns members may update
select is(
  (select string_agg(column_name, ',' order by column_name) from information_schema.column_privileges
   where table_schema = 'public' and table_name = 'clients' and grantee = 'authenticated' and privilege_type = 'UPDATE'),
  'booking_url,calendar_default_id,calendar_google_busy,calendar_google_invite,calendar_slot_interval_min,calendar_timezone,calendar_week_start,review_url,tag_options',
  'authenticated updates only the columns the app edits (Settings tags, Connections links, Calendar preferences)');
set local role authenticated;
select throws_ok($$update clients set pack_key = 'qf3pack' where id = (select a from fx)$$, '42501', null, 'an admin cannot change a client''s pack through the API');
select throws_ok($$update clients set pack_version = 9 where id = (select a from fx)$$, '42501', null, '... nor its pack version');
select throws_ok($$update clients set agency_id = (select ag2 from fx) where id = (select a from fx)$$, '42501', null, '... nor its agency');
select throws_ok($$update clients set name = 'renamed' where id = (select a from fx)$$, '42501', null, '... nor columns no screen edits (its name)');
with u as (update clients set tag_options = '{vip}', booking_url = 'https://book.example/a', review_url = 'https://review.example/a',
                          calendar_timezone = 'America/Chicago', calendar_week_start = 1, calendar_slot_interval_min = 30,
                          calendar_google_busy = true, calendar_google_invite = true, calendar_default_id = null
            where id = (select a from fx) returning id)
select is((select count(*) from u), 1::bigint, 'the columns the screens edit still save');
reset role;
-- fix round 1, I2: the insert side of SA5. Members insert only the columns create_client_with_pack writes; defaults and triggers fill the rest
select is(
  (select string_agg(column_name, ',' order by column_name) from information_schema.column_privileges
   where table_schema = 'public' and table_name = 'clients' and grantee = 'authenticated' and privilege_type = 'INSERT'),
  'agency_id,name,timezone', 'authenticated inserts only agency_id, name and timezone');
set local role authenticated;
select throws_ok($$insert into clients (agency_id, name, timezone, pack_key, pack_version) select ag1, 'probe', 'UTC', 'qf3pack', 1 from fx$$, '42501', null,
  'an admin cannot create a client on a pack through the API (none of its content would come with it)');
select throws_ok($$insert into clients (agency_id, name, booking_slug) select ag1, 'probe', 'chosen' from fx$$, '42501', null, '... nor choose any other column');
select lives_ok($$insert into clients (agency_id, name, timezone) select ag1, 'Plain', 'UTC' from fx$$, '... while agency, name and time zone still insert');
reset role;
-- a new client still gets its pack (create_client_with_pack, then apply_pack, as the New client form calls them)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
create temp table made as select create_client_with_pack((select ag1 from fx), 'New one', 'UTC', '{"name":"L"}', 'qf3pack', 1) as id;
reset role;
select is((select pack_key || ':' || pack_version from clients where id = (select id from made)), 'qf3pack:1', 'a new client gets its pack, as before');
select is((select count(*) from pipelines where client_id = (select id from made)), 1::bigint, '... and the pack''s pipeline');
set local role authenticated;
select throws_ok($$select apply_pack((select a from fx), 'qf3pack', 1)$$, 'P0001', 'client already uses pack hvac', 'apply_pack still refuses another pack on a client that has one');
select throws_ok($$select client_pack_mark((select a from fx), 'qf3pack', 1)$$, 'CR035', null, '... and so does the pack mark it calls, called directly');
select throws_ok($$select client_pack_mark((select c from fx), 'qf3pack', 1)$$, '42501', null, '... which also checks the caller (another agency''s client)');
-- fix round 1, Minor 7: called directly, client_pack_mark changes nothing; only apply_pack, installing that very pack and version, may
reset role;
insert into packs (key, version, archetype, name, definition) values ('qf3pack', 2, 'job-estimate', 'QF3 pack', '{}');
set local role authenticated;
select throws_ok($$select client_pack_mark((select id from made), 'qf3pack', 2)$$, 'CR035', 'A pack is set only by applying it.',
  'a direct call cannot raise the version of a client''s own pack without installing it');
select lives_ok($$select apply_pack((select id from made), 'qf3pack', 2)$$, 'apply_pack still raises it, installing that version');
reset role;
select is((select pack_version from clients where id = (select id from made)), 2, '... to 2');
select is(current_setting('trifecta.applying_pack', true), '', '... and leaves no mark behind for a later statement');

-- fix round 1, Minor 2: two invites of one new person at the same instant run in turn (a lock on the person), so one agency each
select ok(pg_get_functiondef('public.add_agency_member(bigint,uuid,text,bigint[],uuid)'::regprocedure) ~ 'pg_advisory_xact_lock\(hashtextextended\(''agency_member:''',
  'add_agency_member locks the invited person before its one-agency check');

select * from finish();
rollback;
