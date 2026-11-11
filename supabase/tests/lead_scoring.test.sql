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

-- Lead scoring (engine Task 71). Fixtures (superuser; rolled back at the end): M = owner of agency 1, D = admin of agency 1, S = staff of
-- agency 1 assigned to A, S0 = staff of agency 1 with no client; M2 = owner of agency 2 (client B). Clients back-dated one day.
-- Client A's rules: appointment.booked +10, payment.received +20, message.replied -50 (off). Contacts k and j of A, x of B.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'),
  ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'), ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (ag, u, r)
    on v.ag = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select id, case name when 'agency-1' then 'A' else 'B' end, 'America/Chicago', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'k' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'j' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'x' from clients where name = 'B';
create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
  (select id from contacts where first_name = 'k') as k, (select id from contacts where first_name = 'j') as j,
  (select id from contacts where first_name = 'x') as x;
grant select on fx to authenticated;
insert into scoring_rules (client_id, event_kind, points, enabled)
  select a, v.kind, v.points, v.enabled from fx, (values ('appointment.booked', 10, true), ('payment.received', 20, true), ('message.replied', -50, false)) v (kind, points, enabled);

-- an automation event of that kind for a contact, processed as the matcher does (processed_at set); returns the contact's score
create function pg_temp.score_after(p_kind text, p_contact bigint default null) returns int language plpgsql as $$
declare v_id bigint; v_contact bigint := coalesce(p_contact, (select k from fx));
begin
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id)
  select c.client_id, p_kind, 'test', gen_random_uuid()::text, 'contact', c.id, c.id from contacts c where c.id = v_contact
  returning id into v_id;
  update private.automation_events set processed_at = now() where id = v_id;
  return coalesce((select s.score from contact_scores s where s.contact_id = v_contact), 0);
end $$;
-- the last event processed again (processed_at back to null, then set): returns k's score
create function pg_temp.score_after_reprocess() returns int language plpgsql as $$
declare v_id bigint := (select max(id) from private.automation_events where source = 'test');
begin
  update private.automation_events set processed_at = null where id = v_id;
  update private.automation_events set processed_at = now() where id = v_id;
  return (select s.score from contact_scores s where s.contact_id = (select k from fx));
end $$;
create function pg_temp.changed_events() returns bigint language sql as $$
  select count(*) from private.automation_events where kind = 'contact.score_changed' and contact_id = (select k from fx)
$$;

-- ---------------------------------------------------------------- points from events
select is(pg_temp.score_after('appointment.booked'), 10, 'a booked appointment adds the rule''s points once');
select is(pg_temp.score_after_reprocess(), 10, 'the same event processed twice adds nothing twice');
select is((select count(*) from score_events where contact_id = (select k from fx)), 1::bigint, 'one score event for the one automation event');
select is(pg_temp.changed_events(), 1::bigint, 'a change of score adds one "Score changed" event for the contact');
select is((select string_agg(source || ':' || subject_type || ':' || (payload -> 'match')::text, ',') from private.automation_events where kind = 'contact.score_changed'),
  'scoring:contact:{}', 'the "Score changed" event is the contact''s, with nothing to match on');
select is(pg_temp.score_after('message.replied'), 10, 'a disabled rule adds nothing');
select is(pg_temp.score_after('link.clicked'), 10, 'an event with no rule adds nothing');
select is(pg_temp.score_after('payment.received'), 30, 'a payment adds 20');
update scoring_rules set enabled = true where event_kind = 'message.replied';
select is(pg_temp.score_after('message.replied'), 0, 'the score never goes below 0');
select is(pg_temp.score_after('message.replied'), 0, 'taking points from 0 leaves 0');
select is(pg_temp.changed_events(), 3::bigint, 'no "Score changed" event when the score stays the same');
select is((select string_agg(event_kind || ':' || points, ',' order by id) from score_events where contact_id = (select k from fx)),
  'appointment.booked:10,payment.received:20,message.replied:-50,message.replied:-50', 'each scoring event keeps its kind and the rule''s points');
select is(pg_temp.score_after('payment.received', (select x from fx)), 0, 'another client''s rules never score its contacts');
create temp table j_row as select xmin::text as v from contacts where id = (select j from fx);
select is(pg_temp.score_after('appointment.booked', (select j from fx)), 10, 'each contact has its own score');

-- an event set aside, or one of a contact since deleted, scores nothing; a score change never touches the contact row
insert into private.automation_events (client_id, kind, source, external_id, contact_id) select a, 'payment.received', 'test', 'aside', j from fx;
update private.automation_events set processed_at = now(), error_code = '22023' where external_id = 'aside';
select is((select score from contact_scores where contact_id = (select j from fx)), 10, 'an event set aside with an error scores nothing');
select is((select xmin::text from contacts where id = (select j from fx)), (select v from j_row),
  'a score change never writes the contact row (its updated_at, which the GoHighLevel export reads, stays)');
insert into private.automation_events (client_id, kind, source, external_id, contact_id) select a, 'payment.received', 'test', 'gone', 999999999 from fx;
select lives_ok($$update private.automation_events set processed_at = now() where external_id = 'gone'$$, 'an event whose contact no longer exists is processed without error');
select is((select count(*) from score_events where automation_event_id = (select id from private.automation_events where external_id = 'gone')), 0::bigint, '…and scores nothing');

-- a rule change applies to later events only
update scoring_rules set points = 15 where event_kind = 'appointment.booked';
select is((select score from contact_scores where contact_id = (select j from fx)), 10, 'changing a rule does not recount');

-- ---------------------------------------------------------------- the rules' checks
select throws_ok($$insert into scoring_rules (client_id, event_kind, points) select a, 'estimate.declined', 5 from fx$$, '23514', null, 'only kinds the engine records can score');
select lives_ok($$insert into scoring_rules (client_id, event_kind, points) select a, 'estimate.accepted', 5 from fx$$, 'an accepted estimate can score (Merge 36)');
delete from scoring_rules where event_kind = 'estimate.accepted';
select throws_ok($$insert into scoring_rules (client_id, event_kind, points) select a, 'link.clicked', 0 from fx$$, '23514', null, 'zero points is not a rule');
select throws_ok($$insert into scoring_rules (client_id, event_kind, points) select a, 'link.clicked', 101 from fx$$, '23514', null, 'points stay within -100 and 100');
select throws_ok($$insert into scoring_rules (client_id, event_kind, points) select a, 'payment.received', 5 from fx$$, '23505', null, 'one rule per kind per client');

-- ---------------------------------------------------------------- the score as a filter
select is((select count(*) from contacts_in_segment((select a from fx), '{"all":[{"field":"score","op":"gte","value":10}]}')), 1::bigint, 'contacts_in_segment filters score >= 10');
select is((select count(*) from contacts_in_segment((select a from fx), '{"all":[{"field":"score","op":"lte","value":0}]}')), 1::bigint, 'a contact at 0 counts as 0');
select throws_ok($$select count(*) from contacts_in_segment((select a from fx), '{"all":[{"field":"score","op":"gte","value":"10"}]}')$$, '22023', null, 'the score takes numbers only');
select throws_ok($$select count(*) from contacts_in_segment((select a from fx), '{"all":[{"field":"score","op":"is_empty"}]}')$$, '22023', null, 'the score takes is, at least and at most only');

-- ---------------------------------------------------------------- who reads and who edits
set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select is((select count(*) from scoring_rules), 3::bigint, 'staff read the rules of a client they reach');
select throws_ok($$insert into scoring_rules (client_id, event_kind, points) select a, 'link.clicked', 5 from fx$$, '42501', null, 'staff cannot change rules');
-- fix round 1 (M6): an update or delete by staff changes no row (row-level security hides the rows from the write, no error)
select is_empty($$update scoring_rules set points = 50 where event_kind = 'payment.received' returning id$$, 'staff cannot change a rule''s points');
select is_empty($$delete from scoring_rules returning id$$, 'staff cannot delete a rule');
select is((select count(*) from contact_scores) + (select count(*) from score_events), 7::bigint, 'staff read the scores and their events');
select throws_ok($$update contact_scores set score = 99$$, '42501', null, 'nobody writes a score through the API');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select lives_ok($$insert into scoring_rules (client_id, event_kind, points) select a, 'link.clicked', 5 from fx$$, 'an admin adds a rule');
select lives_ok($$update scoring_rules set points = 25 where event_kind = 'payment.received'$$, 'an admin changes a rule');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select is((select count(*) from scoring_rules) + (select count(*) from contact_scores) + (select count(*) from score_events), 0::bigint,
  'another agency''s owner sees none of agency 1''s rules or scores');
reset role;
select is((select string_agg(event_kind || ':' || points, ',' order by event_kind) from scoring_rules where client_id = (select a from fx)),
  'appointment.booked:15,link.clicked:5,message.replied:-50,payment.received:25', 'the rules hold the admin''s changes and none of staff''s');
-- fix round 1 (M1): each rule change is in the audit log under the admin's name
select is((select count(*) from audit_log where action = 'settings.scoring_rules.update' and actor_user_id = '55555555-5555-5555-5555-555555555555'
             and after ->> 'points' = '25'), 1::bigint, 'an admin''s rule change writes one audit entry');
-- fix round 1 (M2): the rule is locked while an event scores, so a rule deleted at that moment waits instead of failing the event
select ok(pg_get_functiondef('private.apply_scoring()'::regprocedure) ~ 'r\.enabled\s+for key share', 'apply_scoring locks the rule it applies');

select * from finish();
rollback;
