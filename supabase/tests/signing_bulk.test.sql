begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(44);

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

-- Bulk send (Task 87, EN175): one template to many contacts, each its own request. A snapshot at send (at most 500 [A]; no email and an
-- open request of the same template skipped), then the engine tick claims items (CTE claim, EN190) and signing_bulk_send makes each
-- request through the bulk's sending hours and the send gate.
-- Fixtures (superuser; rolled back at the end), client A (America/Chicago) back-dated one day (EF10).
-- M = owner   S = staff assigned to A   X = staff not assigned to A
-- Contacts: Ann, Bob, Out (email consent revoked), Nob (no email), Dup (has an open request of T), Cal, Zed
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'mia@example.com', '{"full_name": "Mia Owner"}'),
  ('44444444-4444-4444-4444-444444444444', 'sam@example.com', '{}'),
  ('77777777-7777-7777-7777-777777777777', 'xen@example.com', '{}');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r);
insert into clients (agency_id, name, timezone, created_at) select id, 'A', 'America/Chicago', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c;
insert into contacts (client_id, first_name, last_name, email)
  select c.id, v.f, 'Test', v.e from clients c
  cross join (values ('Ann', 'ann@example.com'), ('Bob', 'bob@example.com'), ('Out', 'out@example.com'), ('Nob', null), ('Dup', 'dup@example.com'),
                     ('Cal', 'cal@example.com'), ('Zed', 'zed@example.com')) v (f, e);
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select client_id, id, 'email', 'transactional', 'revoked', now() - interval '1 day' from contacts where first_name = 'Out';
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid() from clients c;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;
insert into signing_templates (client_id, name, title, document_id, original_sha256, page_count, roles, expires_in_days, remind_every_days)
  select c.id, v.n, 'Service agreement', d.id, sha256('orig'::bytea), 2, v.r::jsonb, 14, 3 from clients c join vault_documents d on d.client_id = c.id
  cross join (values ('T', '[{"position": 1, "role": "Client", "signer": "contact"}]'),
                     ('T2', '[{"position": 1, "role": "Boss", "signer": {"name": "Bo Boss", "email": "bo@example.com"}}]')) v (n, r);

create temp table fx as
select (select id from clients) as a, (select id from signing_templates where name = 'T') as t, (select id from signing_templates where name = 'T2') as t2,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s, '77777777-7777-7777-7777-777777777777'::uuid as x;
create temp table k as select first_name as f, id from contacts;
grant select on fx, k to authenticated, service_role;

create function pg_temp.as(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.c(p text) returns bigint language sql stable as $$ select id from k where f = p $$;
create function pg_temp.ids(variadic p text[]) returns jsonb language sql stable as $$
  select jsonb_build_object('ids', jsonb_agg(pg_temp.c(x))) from unnest(p) x;
$$;
create function pg_temp.item(p_bulk bigint, p_name text) returns bigint language sql stable as $$
  select id from public.signing_bulk_items where bulk_id = p_bulk and contact_id = pg_temp.c(p_name);
$$;
-- send(item): the tick's call with the item's current lease and a hash made from its id
create function pg_temp.send(p_item bigint) returns jsonb language sql as $$
  select public.signing_bulk_send((select a from fx), p_item, (select locked_until from public.signing_bulk_items where id = p_item),
                                  sha256(convert_to('bulk-' || p_item, 'UTF8')));
$$;
grant execute on function pg_temp.c(text), pg_temp.ids(text[]), pg_temp.item(bigint, text), pg_temp.send(bigint) to authenticated, service_role;

-- Dup already has an open request of T
select pg_temp.as((select m from fx));
select public.signing_create_from_template((select a from fx), (select t from fx), pg_temp.c('Dup'), null, now() + interval '10 days', null, true);
reset role;

-- ---------------------------------------------------------------- grants and reading

select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.signing_bulk_preview(bigint, bigint, jsonb)', 'public.signing_bulk_create(bigint, bigint, jsonb, text, jsonb)',
                     'public.signing_bulk_pause(bigint, bigint, boolean)', 'public.signing_bulk_claim(integer)',
                     'public.signing_bulk_send(bigint, bigint, timestamptz, bytea)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, true, false, false, true, false, false, true, false, false, false, true],
  'members preview, create and pause; only the service role claims and sends');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'signing\_bulk\_%'), 6, 'one of each, no overloads (fix round 1 adds signing_bulk_release)');

-- ---------------------------------------------------------------- preview and create

select pg_temp.as((select s from fx));
select is((select concat_ws('|', total, no_email, duplicates, jsonb_array_length(skipped))
           from public.signing_bulk_preview((select a from fx), (select t from fx), pg_temp.ids('Ann', 'Bob', 'Out', 'Nob', 'Dup'))),
  '5|1|1|2', 'the preview counts who has no email and who already has this one open');
select is((select skipped -> 0 ->> 'name' || ':' || (skipped -> 0 ->> 'reason') from public.signing_bulk_preview((select a from fx), (select t from fx), pg_temp.ids('Nob'))),
  'Nob Test:NO_EMAIL', '... and names them');
select throws_ok($$select public.signing_bulk_create((select a from fx), (select t from fx), pg_temp.ids('Ann'), 'Picked', null)$$, 'CR007', null,
  'staff cannot start a bulk send');
select pg_temp.as((select m from fx), 'aal1');
select throws_ok($$select public.signing_bulk_create((select a from fx), (select t from fx), pg_temp.ids('Ann'), 'Picked', null)$$, '42501', null, 'it needs MFA');
select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_bulk_create((select a from fx), (select t2 from fx), pg_temp.ids('Ann'), 'Picked', null)$$, 'SG019', null,
  'a template with no signer who is the contact is refused');
select throws_ok($$select public.signing_bulk_create((select a from fx), (select t from fx), '{"ids": [999999999]}', 'Picked', null)$$, 'SG018', null,
  'a selection with nobody in it is refused');
select throws_ok($$select public.signing_bulk_create((select a from fx), (select t from fx), pg_temp.ids('Ann'), 'Picked', '{"weekdays": [], "start": "09:00", "end": "17:00"}')$$,
  '22023', null, 'sending hours need a day');
create temp table b1 as select public.signing_bulk_create((select a from fx), (select t from fx), pg_temp.ids('Ann', 'Bob', 'Out', 'Nob', 'Dup'), 'Picked', null) as id;
grant select on b1 to authenticated, service_role;
reset role;
select is((select concat_ws('|', total, title, selection_label, created_by = (select m from fx)) from signing_bulk_sends where id = (select id from b1)),
  '5|Service agreement|Picked|t', 'the send keeps the template''s title, the selection''s words and who started it');
select is((select string_agg(f || ':' || status || coalesce(':' || reason, ''), ',' order by f) from signing_bulk_items i join k on k.id = i.contact_id where bulk_id = (select id from b1)),
  'Ann:queued,Bob:queued,Dup:skipped:DUPLICATE,Nob:skipped:NO_EMAIL,Out:queued', 'a snapshot: one item each, no email and duplicates skipped');
select is((select concat_ws('|', actor_user_id = (select m from fx), after ->> 'contacts') from audit_log where action = 'signing.bulk_started'), 't|5', 'audited');
-- the 500 cap [A]
insert into contacts (client_id, first_name, email) select (select a from fx), 'Many ' || n, 'many' || n || '@example.com' from generate_series(1, 501) n;
select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_bulk_create((select a from fx), (select t from fx), '{"filter": {"all": []}}', 'Everyone', null)$$, 'SG017', null,
  'more than 500 contacts in one send is refused');
reset role;
delete from contacts where first_name like 'Many %';

-- members read the send and its items; staff who do not reach the client do not
select pg_temp.as((select s from fx));
select is((select count(*)::int from signing_bulk_items where bulk_id = (select id from b1)), 5, 'staff on the client read the items');
select throws_ok($$insert into signing_bulk_items (client_id, bulk_id, contact_id) values ((select a from fx), (select id from b1), pg_temp.c('Cal'))$$, '42501', null,
  'members never write items directly');
select pg_temp.as((select x from fx));
select is((select count(*)::int from signing_bulk_sends), 0, 'staff not on the client read nothing');
reset role;

-- ---------------------------------------------------------------- the claim (EN190) and the send

set local role service_role;
select is((select count(*)::int from public.signing_bulk_claim(2)), 2, 'a claim takes no more than its batch');
select is((select string_agg(f, ',' order by f) from signing_bulk_items i join k on k.id = i.contact_id where bulk_id = (select id from b1) and locked_until > now()),
  'Ann,Bob', 'the oldest queued items first, each with a lease');
select is((select count(*)::int from public.signing_bulk_claim(5)), 1, 'the next claim takes the rest (Out), never a leased or skipped one');
select is((select count(*)::int from public.signing_bulk_claim(5)), 0, 'nothing is claimed twice while its lease lasts');
select is((select public.signing_bulk_send((select a from fx), pg_temp.item((select id from b1), 'Ann'), now(), sha256('x'::bytea)) ->> 'outcome'),
  'stale', 'a send with a lease that is not the item''s does nothing');
select is((select pg_temp.send(pg_temp.item((select id from b1), 'Ann')) ->> 'outcome'), 'made', 'Ann''s request is made');
reset role;
select is((select concat_ws('|', q.template_id = (select t from fx), q.sent_by = (select m from fx), q.engine_key = 'bulk:' || i.id, q.contact_id = pg_temp.c('Ann'), q.expires_in_days,
                            s.token_hash = sha256(convert_to('bulk-' || i.id, 'UTF8')), i.status, i.locked_until is null)
           from signing_bulk_items i join signing_requests q on q.id = i.request_id join signing_signers s on s.request_id = q.id and s.position = 1
           where i.id = pg_temp.item((select id from b1), 'Ann')),
  't|t|t|t|14|t|made|t', 'from the template, sent by the member who started it, with the server''s first link');
select is((select after ->> 'bulk_id' from audit_log where action = 'signing.sent' and object_id = (select request_id::text from signing_bulk_items where id = pg_temp.item((select id from b1), 'Ann'))),
  (select id::text from b1), 'the request''s audit row names the bulk send');
set local role service_role;
select is((select pg_temp.send(pg_temp.item((select id from b1), 'Ann')) ->> 'outcome'), 'stale', 'a made item is never sent again');
select is((select pg_temp.send(pg_temp.item((select id from b1), 'Out')) ->> 'outcome'), 'failed', 'Out opted out of email: not sent');
reset role;
select is((select concat_ws('|', status, reason, request_id is null) from signing_bulk_items where id = pg_temp.item((select id from b1), 'Out')), 'failed|OPTED_OUT|t',
  'the gate''s reason is kept, and no request was made');
-- a lease that ran out 3 times [A] with no outcome is given up
update signing_bulk_items set locked_until = now() - interval '1 second', attempts = 3 where id = pg_temp.item((select id from b1), 'Bob');
set local role service_role;
select is((select count(*)::int from public.signing_bulk_claim(5)), 0, 'an item claimed 3 times is not claimed again');
reset role;
select is((select status || ':' || reason from signing_bulk_items where id = pg_temp.item((select id from b1), 'Bob')), 'failed:INTERRUPTED', '... it reads interrupted');

-- ---------------------------------------------------------------- sending hours, closed days, pause

select pg_temp.as((select m from fx));
-- the only sending day is the day after today in Chicago, so the window is shut now
create temp table b2 as select public.signing_bulk_create((select a from fx), (select t from fx), pg_temp.ids('Zed'), 'Picked',
  jsonb_build_object('weekdays', jsonb_build_array((extract(dow from (now() at time zone 'America/Chicago'))::int + 1) % 7), 'start', '09:00', 'end', '17:00')) as id;
grant select on b2 to authenticated, service_role;
reset role;
set local role service_role;
select is((select count(*)::int from public.signing_bulk_claim(5)), 1, 'Zed is claimed');
select is((select pg_temp.send(pg_temp.item((select id from b2), 'Zed')) ->> 'outcome'), 'waiting', 'outside the sending hours it waits');
reset role;
select is((select concat_ws('|', status, reason, not_before > now(), locked_until is null, attempts) from signing_bulk_items where id = pg_temp.item((select id from b2), 'Zed')),
  'queued|SEND_WINDOW|t|t|0', '... queued until the hours open, the wait not counted as a try');
set local role service_role;
select is((select count(*)::int from public.signing_bulk_claim(5)), 0, 'a waiting item is not claimed before its time');
reset role;
-- paused: nothing is claimed even when due; resumed: it goes on
update signing_bulk_items set not_before = now() - interval '1 minute' where id = pg_temp.item((select id from b2), 'Zed');
select pg_temp.as((select s from fx));
select throws_ok($$select public.signing_bulk_pause((select a from fx), (select id from b2), true)$$, 'CR007', null, 'staff cannot pause it');
select pg_temp.as((select m from fx));
select lives_ok($$select public.signing_bulk_pause((select a from fx), (select id from b2), true)$$, 'an owner pauses it');
set local role service_role;
select is((select count(*)::int from public.signing_bulk_claim(5)), 0, 'a paused send gives nothing to the claim');
reset role;
select pg_temp.as((select m from fx));
select public.signing_bulk_pause((select a from fx), (select id from b2), false);
reset role;
select is((select string_agg(action, ',' order by id) from audit_log where action like 'signing.bulk_%'), 'signing.bulk_started,signing.bulk_started,signing.bulk_paused,signing.bulk_resumed',
  'pause and resume are audited');
update signing_bulk_sends set send_window = null where id = (select id from b2);
-- a closed day holds the contact's email: the item waits for the day after
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Holiday', (now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date from fx;
set local role service_role;
select is((select count(*)::int from public.signing_bulk_claim(5)), 1, 'resumed, Zed is claimed again');
select is((select pg_temp.send(pg_temp.item((select id from b2), 'Zed')) ->> 'outcome'), 'waiting', 'a closed day holds it');
reset role;
select is((select reason from signing_bulk_items where id = pg_temp.item((select id from b2), 'Zed')), 'CLOSED_DAY', '... with the gate''s reason');
delete from client_closed_days;

-- ---------------------------------------------------------------- refusals at send

update signing_bulk_items set not_before = now() - interval '1 minute' where id = pg_temp.item((select id from b2), 'Zed');
update signing_templates set archived_at = now() where id = (select t from fx);
set local role service_role;
select public.signing_bulk_claim(5);
select is((select pg_temp.send(pg_temp.item((select id from b2), 'Zed')) ->> 'outcome'), 'failed', 'an archived template fails the item');
reset role;
select is((select reason from signing_bulk_items where id = pg_temp.item((select id from b2), 'Zed')), 'TEMPLATE_GONE', '... with words');
update signing_templates set archived_at = null where id = (select t from fx);
-- a demo client sends nothing
select pg_temp.as((select m from fx));
create temp table b3 as select public.signing_bulk_create((select a from fx), (select t from fx), pg_temp.ids('Cal'), 'Picked', null) as id;
grant select on b3 to authenticated, service_role;
reset role;
update agencies set is_demo = true;
set local role service_role;
select public.signing_bulk_claim(5);
select is((select pg_temp.send(pg_temp.item((select id from b3), 'Cal')) ->> 'reason'), 'DEMO', 'a demo client makes no request');
reset role;
update agencies set is_demo = false;
-- a client in Deleted gives nothing to the claim
update signing_bulk_items set status = 'queued', reason = null, locked_until = null, attempts = 0 where id = pg_temp.item((select id from b3), 'Cal');
update clients set deleted_at = now();
set local role service_role;
select is((select count(*)::int from public.signing_bulk_claim(5)), 0, 'a client in Deleted sends nothing');
reset role;

select * from finish();
rollback;
