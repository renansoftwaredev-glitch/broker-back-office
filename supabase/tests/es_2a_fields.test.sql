begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(52);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (see signing_expire_batch).
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task ES-2a (item 10): number, dropdown and radio fields; copy-only recipients; deadlines changed while a request is out.
-- Fixtures (superuser; rolled back at the end): M owner, S and T staff of client A; Ann a contact with an email; cA a stored contract PDF.
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'mia@example.com', '{"full_name": "Mia Owner"}'),
  ('44444444-4444-4444-4444-444444444444', 'sam@example.com', '{}'),
  ('55555555-5555-5555-5555-555555555555', 'tia@example.com', '{}');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('55555555-5555-5555-5555-555555555555', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at, timezone) select id, 'A', now() - interval '1 day', 'America/Chicago' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  cross join (values ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555')) v (u);
insert into contacts (client_id, first_name, last_name, email) select id, 'Ann', 'Lee', 'ann@example.com' from clients;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid() from clients c;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients) as a, (select id from contacts) as ann, (select id from vault_documents) as ca,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '55555555-5555-5555-5555-555555555555'::uuid as t;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.f(p_kind text, p_y numeric, p_extra jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('signer_position', 1, 'kind', p_kind, 'page', 1, 'x', 0.1, 'y', p_y, 'w', 0.3, 'h', 0.05, 'required', true) || p_extra;
$$;
create function pg_temp.save(p_fields jsonb) returns bigint language sql as $$
  select public.signing_template_save((select a from fx), null, 'Order form', 'Order form', (select ca from fx), sha256('orig'::bytea), 1,
                                      '[{"position": 1, "role": "Client", "signer": "contact"}]', 30, 3, p_fields, true);
$$;
create function pg_temp.send(p_template bigint) returns bigint language sql as $$
  select public.signing_create_from_template((select a from fx), p_template, (select ann from fx), null, now() + interval '30 days 1 minute', null, true);
$$;
create function pg_temp.signer(p_request bigint) returns bigint language sql as $$ select id from public.signing_signers where request_id = p_request and position = 1 $$;
create function pg_temp.hash(p_request bigint) returns bytea language sql as $$ select token_hash from public.signing_signers where request_id = p_request and position = 1 $$;
create function pg_temp.field(p_request bigint, p_kind text) returns text language sql as $$
  select id::text from public.signing_fields where request_id = p_request and kind = p_kind order by id limit 1;
$$;
create function pg_temp.fill(p_request bigint, p_values jsonb) returns void language sql as $$
  select public.signing_field_fill((select a from fx), pg_temp.signer(p_request), pg_temp.hash(p_request), p_values);
$$;
grant execute on function pg_temp.f(text, numeric, jsonb), pg_temp.save(jsonb), pg_temp.send(bigint), pg_temp.signer(bigint), pg_temp.hash(bigint),
  pg_temp.field(bigint, text), pg_temp.fill(bigint, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------- fields: the options and their checks

select pg_temp.as((select m from fx));
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.f('signature', 0.8), pg_temp.f('dropdown', 0.1)))$$, '23514', null,
  'a dropdown needs its options');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.f('signature', 0.8), pg_temp.f('radio', 0.1, '{"options": ["Yes", "yes"]}')))$$, '23514', null,
  '... no two the same, whatever the case');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.f('signature', 0.8),
                     pg_temp.f('dropdown', 0.1, jsonb_build_object('options', (select jsonb_agg('Option ' || g) from generate_series(1, 21) g)))))$$, '23514', null,
  '... at most 20');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.f('signature', 0.8), pg_temp.f('dropdown', 0.1, jsonb_build_object('options', jsonb_build_array(repeat('x', 81))))))$$,
  '23514', null, '... each 80 characters or fewer');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.f('signature', 0.8), pg_temp.f('dropdown', 0.1, '{"options": ["Tab\there"]}')))$$, '23514', null,
  '... with no control character');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.f('signature', 0.8), pg_temp.f('dropdown', 0.1, '{"options": [" Padded"]}')))$$, '23514', null,
  '... and no space at either end');
create temp table t1 as select pg_temp.save(jsonb_build_array(
  pg_temp.f('signature', 0.8), pg_temp.f('number', 0.1, '{"label": "Seats"}'), pg_temp.f('dropdown', 0.2, '{"options": ["Small", "Medium", "Large"]}'),
  pg_temp.f('radio', 0.3, '{"options": ["Card", "Bank transfer"], "required": false}'), pg_temp.f('text', 0.4, '{"options": ["ignored"], "required": false}'))) as id;
grant select on t1 to authenticated, service_role;
select is((select string_agg(kind || ':' || coalesce(options::text, '-'), ',' order by y) from signing_fields where template_id = (select id from t1)),
  'number:-,dropdown:["Small", "Medium", "Large"],radio:["Card", "Bank transfer"],text:-,signature:-',
  'a template keeps a dropdown''s and a radio group''s options, in order; other kinds keep none');
reset role;
select is((select count(*) from jsonb_array_elements(private.signing_template((select a from fx), (select id from t1)) -> 'fields') e where e ? 'options' and e -> 'options' <> 'null'),
  2::bigint, 'the template as a send reads it carries the options');

select pg_temp.as((select s from fx));
create temp table q1 as select pg_temp.send((select id from t1)) as id;
grant select on q1 to authenticated, service_role;
select is((select string_agg(kind || ':' || coalesce(options::text, '-'), ',' order by y) from signing_fields where request_id = (select id from q1)),
  'number:-,dropdown:["Small", "Medium", "Large"],radio:["Card", "Bank transfer"],text:-,signature:-', 'sending from the template copies the options');
reset role;
select throws_ok($$update signing_fields set value = 'Huge' where request_id = (select id from q1) and kind = 'dropdown'$$, '23514', null,
  'a dropdown holds only one of its options');
select throws_ok($$update signing_fields set value = '1,250' where request_id = (select id from q1) and kind = 'number'$$, '23514', null,
  '... and a number field only a number');

-- ---------------------------------------------------------------- the signer fills them (service role)

set local role service_role;
select public.signing_consent((select a from fx), pg_temp.signer((select id from q1)), pg_temp.hash((select id from q1)), 2, sha256('disclosure'::bytea), '203.0.113.9', 'Browser');
select throws_ok($$select pg_temp.fill((select id from q1), jsonb_build_object(pg_temp.field((select id from q1), 'dropdown'), 'Huge', pg_temp.field((select id from q1), 'number'), '3'))$$,
  '22023', null, 'a value that is not one of the options is refused');
select throws_ok($$select pg_temp.fill((select id from q1), jsonb_build_object(pg_temp.field((select id from q1), 'dropdown'), 'Small', pg_temp.field((select id from q1), 'number'), '1,250'))$$,
  '22023', null, 'a number with a thousands separator is refused');
select throws_ok($$select pg_temp.fill((select id from q1), jsonb_build_object(pg_temp.field((select id from q1), 'dropdown'), 'Small', pg_temp.field((select id from q1), 'number'), '1e5'))$$,
  '22023', null, '... and one with an exponent');
select throws_ok($$select pg_temp.fill((select id from q1), jsonb_build_object(pg_temp.field((select id from q1), 'dropdown'), 'Small', pg_temp.field((select id from q1), 'number'), '1234567890123456'))$$,
  '22023', null, '... and one of more than 15 digits');
select throws_ok($$select pg_temp.fill((select id from q1), jsonb_build_object(pg_temp.field((select id from q1), 'dropdown'), 'Small', pg_temp.field((select id from q1), 'number'), '378282246310005'))$$,
  '22023', null, '... and a card number, which the masking would change');
select throws_ok($$select pg_temp.fill((select id from q1), jsonb_build_object(pg_temp.field((select id from q1), 'number'), '3'))$$, 'SG008', null,
  'a required dropdown left empty refuses the fill (SG008)');
select throws_ok($$select pg_temp.fill((select id from q1), jsonb_build_object(pg_temp.field((select id from q1), 'number'), '3', pg_temp.field((select id from q1), 'dropdown'), ''))$$, 'SG008', null,
  '... and so does one chosen empty');
select lives_ok($$select pg_temp.fill((select id from q1), jsonb_build_object(pg_temp.field((select id from q1), 'number'), ' -12.50 ', pg_temp.field((select id from q1), 'dropdown'), 'Medium',
                                     pg_temp.field((select id from q1), 'radio'), 'Bank transfer'))$$, 'a number, an option and a radio choice are filled');
select is((select string_agg(kind || ':' || coalesce(value, '-'), ',' order by y) from signing_fields where request_id = (select id from q1) and kind in ('number', 'dropdown', 'radio')),
  'number:-12.50,dropdown:Medium,radio:Bank transfer', '... as typed or chosen, the number trimmed');
select lives_ok($$select pg_temp.fill((select id from q1), jsonb_build_object(pg_temp.field((select id from q1), 'radio'), null))$$, 'an optional radio group may be left empty');
reset role;
update signing_fields set value = null where request_id = (select id from q1) and kind = 'number';
set local role service_role;
select throws_ok($$select public.signing_complete((select a from fx), pg_temp.signer((select id from q1)), pg_temp.hash((select id from q1)), 'typed', 'Ann Lee',
                   null, null, '203.0.113.9', 'Browser', date_trunc('second', now()))$$, 'SG008', null,
  'signing with a required number field empty is refused (SG008)');
reset role;

-- ---------------------------------------------------------------- copy-only recipients

select pg_temp.as((select s from fx));
create temp table q2 as select pg_temp.send((select id from t1)) as id;
grant select on q2 to authenticated, service_role;
select pg_temp.as((select s from fx), 'aal1');
select throws_ok($$select public.signing_copies_add((select a from fx), (select id from q2), '[{"email": "cc@example.com"}]')$$, '42501', null, 'adding copies needs MFA');
select pg_temp.as((select t from fx));
select throws_ok($$select public.signing_copies_add((select a from fx), (select id from q2), '[{"email": "cc@example.com"}]')$$, 'SG005', null, '... and only the sender adds them');
select pg_temp.as((select s from fx));
select throws_ok($$select public.signing_copies_add((select a from fx), (select id from q2), '[{"email": "ANN@example.com"}]')$$, '22023', null, 'a signer is never a copy recipient');
select throws_ok($$select public.signing_copies_add((select a from fx), (select id from q2), (select jsonb_agg(jsonb_build_object('email', 'cc' || g || '@example.com')) from generate_series(1, 6) g))$$,
  '22023', null, 'at most 5 copy recipients');
select throws_ok($$select public.signing_copies_add((select a from fx), (select id from q2), '[{"email": "not an address"}]')$$, '23514', null, '... each a plain email address');
select throws_ok($$select public.signing_copies_add((select a from fx), (select id from q2), '[{"email": "cc@example.com"}, {"email": "CC@example.com"}]')$$, '23505', null, '... no two the same');
select is(public.signing_copies_add((select a from fx), (select id from q2), '[{"email": " Lawyer@Example.com ", "name": "Lee Counsel"}, {"email": "boss@example.com"}]'), 2,
  'the sender adds two copy recipients');
select throws_ok($$select public.signing_copies_add((select a from fx), (select id from q2), '[{"email": "more@example.com"}]')$$, 'SG005', null, '... once');
select is((select string_agg(position || ':' || email || ':' || coalesce(name, '-'), ',' order by position) from signing_copies where request_id = (select id from q2)),
  '1:lawyer@example.com:Lee Counsel,2:boss@example.com:-', 'members read who gets a copy, the address in lower case');
select ok(not has_column_privilege('authenticated', 'public.signing_copies', 'token_hash', 'select'), '... never the link''s hash');
select ok(not has_function_privilege('authenticated', 'public.signing_copy_message_begin(bigint, bigint, bytea, text, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.signing_copy_message_finish(bigint, bigint, text, text, boolean)', 'execute'),
  'only the server sends a copy');
reset role;
select is((select string_agg(e.email, ',' order by e.id) from signing_events e where e.signer_id = pg_temp.signer((select id from q2)) and e.kind = 'copy_added'),
  'lawyer@example.com,boss@example.com', 'each copy recipient added is an event');
select is((select count(*) from audit_log where action = 'signing.copies_added' and object_id = (select id from q2)::text), 1::bigint, '... and the addition is audited');

set local role service_role;
create temp table c1 as select id from signing_copies where request_id = (select id from q2) and position = 1;
create temp table c2 as select id from signing_copies where request_id = (select id from q2) and position = 2;
select throws_ok($$select public.signing_copy_message_begin((select a from fx), (select id from c1), sha256('cc1'::bytea), 'Signed', 'Body')$$, 'SG005', null,
  'no copy goes before everyone signed');
reset role;
update signing_signers set status = 'signed', signed_name = 'Ann Lee', method = 'typed', signed_at = now() where request_id = (select id from q2);
update signing_requests set status = 'signed', signed_document_id = (select ca from fx), signed_sha256 = sha256('signed'::bytea), signed_at = now() where id = (select id from q2);
set local role service_role;
select is((select (m ->> 'go') || ':' || (m ->> 'to') from public.signing_copy_message_begin((select a from fx), (select id from c1), sha256('cc1'::bytea), 'Signed', 'Body') m),
  'true:lawyer@example.com', 'once signed, the copy email may go');
select is((select token_hash = sha256('cc1'::bytea) and expires_at between now() + interval '89 days' and now() + interval '91 days' from signing_copies where id = (select id from c1)), true,
  '... and its link works for 90 days');
select throws_ok($$select public.signing_copy_message_begin((select a from fx), (select id from c1), sha256('cc1b'::bytea), 'Signed', 'Body')$$, 'SG005', null, '... once');
select lives_ok($$select public.signing_copy_message_finish((select a from fx), (select id from c1), 'prov-1', null)$$, 'the email went');
select is((select sent_at is not null from signing_copies where id = (select id from c1)), true, '... so the copy is marked sent');
select public.signing_copy_message_begin((select a from fx), (select id from c2), sha256('cc2'::bytea), 'Signed', 'Body');
select public.signing_copy_message_finish((select a from fx), (select id from c2), null, 'SEND_FAILED', true);
select is((select token_hash is null and sent_at is null from signing_copies where id = (select id from c2)), true, 'a refused email takes its link back');
reset role;
select is((select string_agg(e.kind || ':' || e.email, ',' order by e.id) from signing_events e where e.signer_id = pg_temp.signer((select id from q2)) and e.kind in ('copy_sent', 'copy_not_sent')),
  'copy_sent:lawyer@example.com,copy_not_sent:boss@example.com', 'each outcome is an event');
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo', 'hvac' from clients;
update signing_copies set message_id = null where id = (select id from c2);
set local role service_role;
select is((select m ->> 'reason' from public.signing_copy_message_begin((select a from fx), (select id from c2), sha256('cc2'::bytea), 'Signed', 'Body') m), 'DEMO_CLIENT',
  'a demo client sends no copy');
reset role;
delete from demo_prospects;

-- ---------------------------------------------------------------- deadlines

select pg_temp.as((select t from fx));
create temp table q3 as select pg_temp.send((select id from t1)) as id;
grant select on q3 to authenticated, service_role;
select pg_temp.as((select s from fx), 'aal1');
select throws_ok($$select public.signing_deadline((select a from fx), (select id from q3), now() + interval '10 days')$$, '42501', null, 'a new deadline needs MFA');
select pg_temp.as((select s from fx));
select throws_ok($$select public.signing_deadline((select a from fx), (select id from q3), now() + interval '61 days 2 hours')$$, '22023', null, '... and is 60 days or fewer away');
select is(public.signing_deadline((select a from fx), (select id from q3), date_trunc('second', now()) + interval '10 days'), pg_temp.signer((select id from q3)),
  'any member who may send it sets a new deadline (not only the sender)');
select is((select expires_at = date_trunc('second', now()) + interval '10 days' and token_hash = pg_temp.hash((select id from q3)) from signing_signers where id = pg_temp.signer((select id from q3))), true,
  '... on the same link');
reset role;
update signing_signers set expires_at = now() - interval '1 minute' where id = pg_temp.signer((select id from q3));
select private.signing_expire();
select pg_temp.as((select s from fx));
select public.signing_deadline((select a from fx), (select id from q3), now() + interval '5 days');
select is((select r.status || ':' || s.status from signing_requests r join signing_signers s on s.request_id = r.id where r.id = (select id from q3)), 'sent:sent',
  'a later deadline brings an expired request back, its link working again');
reset role;
select is((select string_agg((e.detail ->> 'revived'), ',' order by e.id) from signing_events e where e.signer_id = pg_temp.signer((select id from q3)) and e.kind = 'deadline_changed'),
  'false,true', 'each change is an event, saying whether it brought the link back');
select is((select count(*) from audit_log where action = 'signing.deadline_changed' and object_id = (select id from q3)::text), 2::bigint, '... and audited');
select pg_temp.as((select s from fx));
select throws_ok($$select public.signing_deadline((select a from fx), (select id from q2), now() + interval '5 days')$$, 'SG005', null, 'a signed request has no deadline to change');

select * from finish();
rollback;
