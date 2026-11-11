begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(14);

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

-- Task QF-2 (QA-1 C1): tags typed as words become the client's keys (20261111061500_contact_tag_keys.sql). Fixtures (superuser; rolled back
-- at the end): M = owner of agency 1 with clients A (tag options new_lead, do_not_contact, vip) and B (one option, written VIP); agency 2's
-- owner M2 with client C. Contacts on A: a1 [Do not contact, VIP, Hot buyer], a2 [New lead, new_lead], a3 [new_lead, vip]; on B: b1 [vip,
-- do_not_contact]; on C: c1 [secret]. Their updated_at is set back a day.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111'), ('agency-2', '22222222-2222-2222-2222-222222222222')) v (n, u) on v.n = a.name;
insert into clients (agency_id, name, tag_options)
  select a.id, v.n, v.t::text[] from agencies a
  join (values ('agency-1', 'A', '{new_lead,do_not_contact,vip}'), ('agency-1', 'B', '{VIP}'), ('agency-2', 'C', '{}')) v (an, n, t) on v.an = a.name;
set local engine.bulk = on;
insert into contacts (client_id, first_name, tags, updated_at)
  select c.id, v.k, v.t::text[], now() - interval '1 day' from clients c
  join (values ('A', 'a1', '{Do not contact,VIP,Hot buyer}'), ('A', 'a2', '{New lead,new_lead}'), ('A', 'a3', '{new_lead,vip}'),
               ('B', 'b1', '{vip,do_not_contact}'), ('C', 'c1', '{secret}')) v (c, k, t) on v.c = c.name;
set local engine.bulk = off;
create temp table before as select (select count(*) from private.automation_events) as events;
create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c;
grant select on fx to authenticated;

select is(private.tag_words('Do_not--contact '), 'do not contact', 'a tag''s words: separators as one space, trimmed, lower case');
select is(private.contact_tag_keys_map(), 3, 'three contacts carry a tag typed as the words of their client''s tag');
select is((select tags from contacts where first_name = 'a1'), '{do_not_contact,vip,"Hot buyer"}'::text[], 'words become the key; a tag no option matches stays');
select is((select tags from contacts where first_name = 'a2'), '{new_lead}'::text[], 'the repeat goes');
select is((select tags from contacts where first_name = 'a3'), '{new_lead,vip}'::text[], 'keys stay as they are');
select is((select tags from contacts where first_name = 'b1'), '{VIP,do_not_contact}'::text[], 'each client''s own options: B''s VIP, and no do_not_contact option on B');
select ok((select bool_and(updated_at < now() - interval '23 hours') from contacts), 'no updated_at moves');
select is((select count(*) from private.automation_events), (select events from before), 'no tag event: no workflow starts');
select ok((select bool_and(tgenabled = 'O') from pg_trigger where tgrelid = 'public.contacts'::regclass and tgname in ('engine_contact_tags', 'set_updated_at')),
  'the triggers are on again');
select is(private.contact_tag_keys_map(), 0, 'a second run finds nothing');

-- ---------------------------------------------------------------- the Tag filter's tags in use

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "session_id": "11111111-1111-1111-1111-111111111111", "aal": "aal2", "amr": [{"method": "password", "timestamp": 1}]}';
set local role authenticated;
select is(client_tags_in_use((select a from fx)), '{do_not_contact,"Hot buyer",new_lead,vip}'::text[], 'the tags A''s contacts carry, A to Z (the database''s collation), once each');
select is(client_tags_in_use((select c from fx)), '{}'::text[], 'nothing of a client the member does not reach');
reset role;
select ok(not has_function_privilege('anon', 'public.client_tags_in_use(bigint)', 'execute'), 'anon may not ask');
select ok(not has_function_privilege('authenticated', 'private.contact_tag_keys_map()', 'execute'), 'members never run the mapping');

select * from finish();
rollback;
