begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(11);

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

-- EN70 in SQL (Task 73 re-review, carried to Task 74): contacts_in_segment counts days in the CLIENT's zone, for the whole client and for
-- one contact (p_contact_id, the engine's filter check) alike. Client Z's zone is one whose date differs from UTC's right now (Kiritimati
-- is UTC+14, Pago Pago UTC-11: one of them always does), and each value sits on the client's own day boundary 30 days back, so counting
-- in UTC would put some contacts on the other side. Fixtures (superuser; rolled back at the end): M = owner of agency 1, client Z with a
-- date field "renewal"; contacts Renews30 / Renews31 (renewal 30 and 31 days before the client's today, made now), MadeBefore / MadeAfter
-- (made one minute before / after the client's midnight 30 days back).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, timezone, created_at)
  select id, 'Z', case when (now() at time zone 'Pacific/Kiritimati')::date <> (now() at time zone 'UTC')::date then 'Pacific/Kiritimati' else 'Pacific/Pago_Pago' end,
         now() - interval '1 day'
  from agencies;
insert into field_definitions (client_id, object, key, label, type) select id, 'contact', 'renewal', 'Renewal', 'date' from clients;

create temp table fx as
select c.id as z, c.timezone as zone, (now() at time zone c.timezone)::date as today from clients c;
grant select on fx to authenticated;

set local engine.bulk = on;
insert into contacts (client_id, first_name, custom, created_at)
  select z, v.n, v.custom, v.made
  from fx cross join lateral (values
    ('Renews30', jsonb_build_object('renewal', today - 30), now()),
    ('Renews31', jsonb_build_object('renewal', today - 31), now()),
    ('MadeBefore', '{}'::jsonb, ((today - 30)::timestamp at time zone zone) - interval '1 minute'),
    ('MadeAfter', '{}'::jsonb, ((today - 30)::timestamp at time zone zone) + interval '1 minute')) v (n, custom, made);
set local engine.bulk = off;

-- the contacts in the segment, whole client and asked one contact at a time
create function pg_temp.whole(p_filter jsonb) returns text language sql as $$
  select coalesce(string_agg(first_name, ',' order by first_name), '') from public.contacts_in_segment((select z from fx), p_filter);
$$;
create function pg_temp.each(p_filter jsonb) returns text language sql as $$
  select coalesce(string_agg(k.first_name, ',' order by k.first_name), '')
  from public.contacts k
  where k.client_id = (select z from fx) and exists (select 1 from public.contacts_in_segment((select z from fx), p_filter, k.id));
$$;

select ok((select today <> (now() at time zone 'UTC')::date from fx), 'the client''s date is not UTC''s right now');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';

select is(pg_temp.whole('{"all": [{"field": "custom.renewal", "op": "older_than_days", "value": 30}]}'), 'Renews31', 'a date more than 30 days ago, by the client''s today');
select is(pg_temp.each('{"all": [{"field": "custom.renewal", "op": "older_than_days", "value": 30}]}'), 'Renews31', '... the same one contact at a time');
select is(pg_temp.whole('{"all": [{"field": "custom.renewal", "op": "newer_than_days", "value": 30}]}'), 'Renews30', 'a date within the last 30 days');
select is(pg_temp.each('{"all": [{"field": "custom.renewal", "op": "newer_than_days", "value": 30}]}'), 'Renews30', '... the same one contact at a time');
select is(pg_temp.whole('{"all": [{"field": "created_at", "op": "older_than_days", "value": 30}]}'), 'MadeBefore', 'made more than 30 days ago: the minute before the client''s midnight');
select is(pg_temp.each('{"all": [{"field": "created_at", "op": "older_than_days", "value": 30}]}'), 'MadeBefore', '... the same one contact at a time');
select is(pg_temp.whole('{"all": [{"field": "created_at", "op": "newer_than_days", "value": 30}]}'), 'MadeAfter,Renews30,Renews31', 'made within the last 30 days: the minute after it, and today''s');
select is(pg_temp.each('{"all": [{"field": "created_at", "op": "newer_than_days", "value": 30}]}'), 'MadeAfter,Renews30,Renews31', '... the same one contact at a time');
select is(pg_temp.whole(jsonb_build_object('all', jsonb_build_array(jsonb_build_object('field', 'created_at', 'op', 'gte', 'value', ((select today from fx) - 30)::text)))),
  'MadeAfter,Renews30,Renews31', 'made on or after a date alone: from that day''s midnight in the client''s zone');
select is(pg_temp.each(jsonb_build_object('all', jsonb_build_array(jsonb_build_object('field', 'created_at', 'op', 'gte', 'value', ((select today from fx) - 30)::text)))),
  'MadeAfter,Renews30,Renews31', '... the same one contact at a time');

reset role;
select * from finish();
rollback;
