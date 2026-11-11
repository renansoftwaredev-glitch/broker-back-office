begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(15);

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

-- Documents & Contracts, Task 85b fix round 1: values from the record, one send per step, the signing's own initials and date, a template's file read again.
-- Fixtures (superuser; rolled back at the end), client A back-dated one day (EF10).
-- M = owner (Mia Owner)   S = staff assigned to A   X = staff assigned to A, removed later (SG012)
-- A: Ann (email) with deal dS (owned by S) and deal dN (no owner). cA a stored contract PDF, idA an identity document, cP a pending contract.
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'mia@example.com', '{"full_name": "Mia Owner"}'),
  ('44444444-4444-4444-4444-444444444444', 'sam@example.com', '{}'),
  ('77777777-7777-7777-7777-777777777777', 'xen@example.com', '{}');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at, timezone) select id, 'A', now() - interval '1 day', 'America/Chicago' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  cross join (values ('44444444-4444-4444-4444-444444444444'), ('77777777-7777-7777-7777-777777777777')) v (u);
insert into contacts (client_id, first_name, last_name, email) select id, 'Ann', 'Lee', 'ann@example.com' from clients;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, owner_user_id)
  select p.client_id, p.id, s.id, k.id, v.n, v.o::uuid from pipelines p join pipeline_stages s on s.pipeline_id = p.id cross join contacts k
  cross join (values ('dS', '44444444-4444-4444-4444-444444444444'), ('dN', null)) v (n, o);
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, v.k, v.f, 'application/pdf', 100, v.s, 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid() from clients c
  cross join (values ('contract', 'contract-1.pdf', 'stored'), ('identity', 'identity-1.pdf', 'stored'), ('contract', 'contract-2.pdf', 'pending')) v (k, f, s);
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients) as a, (select id from contacts) as ann,
       (select id from opportunities where name = 'dS') as ds, (select id from opportunities where name = 'dN') as dn,
       (select id from vault_documents where file_name = 'contract-1.pdf') as ca, (select id from vault_documents where file_name = 'identity-1.pdf') as ida,
       (select id from vault_documents where file_name = 'contract-2.pdf') as cp,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '77777777-7777-7777-7777-777777777777'::uuid as x;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.tok(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create function pg_temp.signer(p_request bigint, p_position int) returns bigint language sql as $$
  select id from public.signing_signers where request_id = p_request and position = p_position;
$$;
-- a field as the editor sends it (fractions of the displayed page, top-left origin)
create function pg_temp.f(p_position int, p_kind text, p_page int, p_y numeric, p_extra jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('signer_position', p_position, 'kind', p_kind, 'page', p_page, 'x', 0.1, 'y', p_y, 'w', 0.3, 'h', 0.05, 'required', true) || p_extra;
$$;
-- save(id, roles, fields, doc): the editor's save as the caller (null id: a new template), 2 pages, links of 30 days, reminders every 3 days
create function pg_temp.save(p_id bigint, p_roles jsonb, p_fields jsonb, p_doc bigint default null) returns bigint language sql as $$
  select public.signing_template_save((select a from fx), p_id, 'Service agreement', 'Service agreement', coalesce(p_doc, (select ca from fx)),
                                      sha256('orig'::bytea), 2, p_roles, 30, 3, p_fields, true);
$$;
-- consent then sign as the signer link does (service role)
create function pg_temp.sign(p_signer bigint, p_name text, p_next text default null, p_copy bigint default null) returns void language sql as $$
  select public.signing_consent((select a from fx), p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), 2, sha256('disclosure'::bytea), '203.0.113.9', 'Browser');
  select public.signing_complete((select a from fx), p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), 'typed', p_name, p_copy, case when p_copy is null then null else sha256('signed'::bytea) end,
                                 '203.0.113.9', 'Browser', date_trunc('second', now()), null, case when p_next is null then null else pg_temp.tok(p_next) end);
$$;
create function pg_temp.copy(p_signer bigint) returns bigint language sql as $$
  select id from public.signing_document_begin((select a from fx), p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), 1000, '\x01', 'v1', 'application/pdf');
$$;
grant execute on function pg_temp.tok(text), pg_temp.signer(bigint, int), pg_temp.f(int, text, int, numeric, jsonb),
  pg_temp.save(bigint, jsonb, jsonb, bigint), pg_temp.sign(bigint, text, text, bigint), pg_temp.copy(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- Task 85b fix round 1 (task-85b-review.md I4, M1, M3, M8)
-- On the fixtures above, with a first location and a deal value for dS.
insert into locations (client_id, name, address, phone) select id, 'Main', '1 Main St', '+15125550100' from clients;
update opportunities set value_cents = 466000 where name = 'dS';
create temp table r as select '[{"position": 1, "role": "Client", "signer": "contact"}]'::jsonb as one;
grant select on r to authenticated, service_role;
-- a signature, then every key filled in from the record, each required
create temp table tf as select jsonb_build_array(pg_temp.f(1, 'signature', 1, 0.8)) || (
  select jsonb_agg(pg_temp.f(1, 'text', 1, 0.05 * x.n, jsonb_build_object('prefill', x.k)) order by x.n)
  from unnest(array['contact.first_name', 'contact.last_name', 'contact.email', 'opportunity.name', 'opportunity.value', 'business.name', 'business.address',
                    'business.phone']) with ordinality as x (k, n)) as fields;
grant select on tf to authenticated, service_role;
select pg_temp.as((select m from fx));
create temp table t1 as select pg_temp.save(null, (select one from r), (select fields from tf)) as id;
grant select on t1 to authenticated, service_role;
reset role;
create function pg_temp.values_of(p_request bigint) returns text language sql as $$
  select string_agg(prefill || '=' || coalesce(value, '-'), ',' order by y) from public.signing_fields where request_id = p_request and prefill is not null;
$$;
grant execute on function pg_temp.values_of(bigint) to authenticated, service_role;

-- I4: values filled in from the record come from the record
select is(
  (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'signing%' and 'p_prefill' = any(p.proargnames)),
  0::bigint, 'no signing function takes values to fill in from its caller');
select pg_temp.as((select s from fx));
create temp table q1 as select public.signing_create_from_template((select a from fx), (select id from t1), (select ann from fx), (select ds from fx),
  now() + interval '30 days 1 minute', null, true) as id;
grant select on q1 to authenticated, service_role;
reset role;
select is(pg_temp.values_of((select id from q1)),
  'contact.first_name=Ann,contact.last_name=Lee,contact.email=ann@example.com,opportunity.name=dS,opportunity.value=$4,660.00,business.name=A,business.address=1 Main St,business.phone=+15125550100',
  'a member''s own prefill values are not used: each is read from the contact, the deal, the client and its first location');
select pg_temp.as((select s from fx));
select throws_ok($q$select public.signing_create_from_template((select a from fx), (select id from t1), (select ann from fx), null, now() + interval '30 days 1 minute', null, true)$q$,
  '22023', 'a prefilled field has no value', 'a required value with nothing on the record (no deal) refuses the send');
reset role;
update contacts set first_name = 'Ann 123-45-6789' where id = (select ann from fx);
set local role service_role;
create temp table e1 as select public.signing_send_from_template((select a from fx), (select id from t1), (select ann from fx), (select ds from fx), pg_temp.tok('e1'),
  now() + interval '30 days 1 minute', null, 'run:1:n_sign0001:1') as id;
reset role;
select is((select value from signing_fields where request_id = (select id from e1) and prefill = 'contact.first_name'), 'Ann [number removed]',
  'the engine''s values come from the record too, masked');
update contacts set first_name = 'Ann' where id = (select ann from fx);

-- M3: the engine's step sends once
set local role service_role;
select throws_ok($q$select public.signing_send_from_template((select a from fx), (select id from t1), (select ann from fx), (select ds from fx), pg_temp.tok('e1-again'),
  now() + interval '30 days 1 minute', null, 'run:1:n_sign0001:1')$q$, 'SG013', 'This step already sent the document.',
  'a repeat of the same step is told apart (EN155 N1): the executor ends it SIGNING_ALREADY_SENT and emails nothing');
reset role;
select is((select count(*) from signing_requests where engine_key = 'run:1:n_sign0001:1'), 1::bigint, '... and makes no second one');
select is((select token_hash from signing_signers where request_id = (select id from e1)), pg_temp.tok('e1'), '... nor changes its link');
select is((select count(*) from pg_constraint where conname = 'signing_requests_client_id_engine_key_key'), 1::bigint, 'one request per client and step key');
set local role service_role;
select throws_ok($q$select public.signing_send_from_template((select a from fx), (select id from t1), (select ann from fx), null, pg_temp.tok('e2'),
  now() + interval '30 days 1 minute', null, 'run:2:n_sign0001:1')$q$, '22023', 'a prefilled field has no value', 'the engine is refused in words too');
reset role;

-- M1: one source for the initials and the date signed (the signed copy's)
select pg_temp.as((select m from fx));
create temp table t2 as select pg_temp.save(null, (select one from r), jsonb_build_array(pg_temp.f(1, 'signature', 1, 0.8), pg_temp.f(1, 'initials', 1, 0.6),
  pg_temp.f(1, 'date_signed', 1, 0.4))) as id;
grant select on t2 to authenticated, service_role;
create temp table q2 as select public.signing_create_from_template((select a from fx), (select id from t2), (select ann from fx), null, now() + interval '30 days 1 minute', null, true) as id;
grant select on q2 to authenticated, service_role;
reset role;
set local role service_role;
select public.signing_issue_token((select a from fx), pg_temp.signer((select id from q2), 1), (select x.email from public.signing_signers x where x.id = (pg_temp.signer((select id from q2), 1))), pg_temp.tok('q2'), now() + interval '30 days');
select public.signing_consent((select a from fx), pg_temp.signer((select id from q2), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from q2), 1))), 2, sha256('disclosure'::bytea), '203.0.113.9', 'Browser');
select throws_ok($q$select public.signing_complete((select a from fx), pg_temp.signer((select id from q2), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from q2), 1))), 'typed', 'Ann Lee', pg_temp.copy(pg_temp.signer((select id from q2), 1)),
                   sha256('signed'::bytea), '203.0.113.9', 'Browser', date_trunc('second', now()), null, null, E'A\nL', 'October 13, 2026')$q$,
  '22023', null, 'initials with a control character are refused');
select public.signing_complete((select a from fx), pg_temp.signer((select id from q2), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from q2), 1))), 'typed', 'Ann Lee', pg_temp.copy(pg_temp.signer((select id from q2), 1)),
                               sha256('signed'::bytea), '203.0.113.9', 'Browser', date_trunc('second', now()), null, null, 'ÅL', 'October 13, 2026');
reset role;
select is((select string_agg(kind || '=' || value, ',' order by kind) from signing_fields where request_id = (select id from q2) and kind in ('initials', 'date_signed')),
  'date_signed=October 13, 2026,initials=ÅL', 'signing stores the initials and the date the signed copy shows');
select is((select pg_get_function_identity_arguments('public.signing_complete'::regproc) like '%p_initials text, p_date_signed text'), true,
  'signing_complete takes them (one signature)');

-- M8: a live template's document is read again when it is sent
select is((select count(*) from public.signing_document_key((select a from fx), (select ca from fx), (select s from fx))), 1::bigint,
  'a staff member''s send reads a live template''s document (to check it against the template''s hash)');
update signing_templates set archived_at = now() where client_id = (select a from fx);
delete from signing_fields where client_id = (select a from fx) and request_id is not null;
delete from signing_events where client_id = (select a from fx);
delete from signing_signers where client_id = (select a from fx);
delete from signing_requests where client_id = (select a from fx);
select throws_ok($q$select * from public.signing_document_key((select a from fx), (select ca from fx), (select s from fx))$q$, 'SG002', null,
  '... and not once no live template or request uses it');
select is(has_function_privilege('authenticated', 'public.signing_document_key(bigint, bigint, uuid)', 'execute'), false, '... and only the server reads it');

select * from finish();
rollback;
