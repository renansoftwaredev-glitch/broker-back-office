begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(37);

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

-- Documents & Contracts, Task 85b: fields on any PDF, templates and the engine's Send for signature step.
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

create temp table r as select
  '[{"position": 1, "role": "Client", "signer": "contact"},
    {"position": 2, "role": "Countersigner", "signer": {"user_id": "11111111-1111-1111-1111-111111111111"}}]'::jsonb as two,
  '[{"position": 1, "role": "Client", "signer": "contact"}]'::jsonb as one;
grant select on r to authenticated, service_role;
-- the template's fields: the client signs, fills a company name (required), ticks a box (required), and has their first name filled in
-- from the record; the countersigner signs and dates
create temp table tf as select jsonb_build_array(
  pg_temp.f(1, 'signature', 1, 0.8), pg_temp.f(1, 'text', 1, 0.2, '{"label": "Company"}'), pg_temp.f(1, 'checkbox', 2, 0.1, '{"w": 0.03, "h": 0.03}'),
  pg_temp.f(1, 'text', 1, 0.1, '{"prefill": "contact.first_name"}'), pg_temp.f(1, 'initials', 2, 0.5),
  pg_temp.f(2, 'signature', 2, 0.8), pg_temp.f(2, 'date_signed', 2, 0.9)) as fields;
grant select on tf to authenticated, service_role;

-- ---------------------------------------------------------------- the functions

select is((select count(*) from pg_proc where proname = 'signing_create' and pronamespace = 'public'::regnamespace), 1::bigint, 'only one signing_create exists');
select is((select pg_get_function_identity_arguments('public.signing_create'::regproc) like '%p_signers jsonb, p_fields jsonb'), true, -- fix round 1 (I4): no p_prefill
  '... and it takes one-off fields and their prefilled values');
select is(
  (select array_agg(has_function_privilege(rl, f, 'execute') order by f, rl)
   from unnest(array['public.signing_send_from_template(bigint, bigint, bigint, bigint, bytea, timestamp with time zone, bigint, text)',
                     'public.signing_field_fill(bigint, bigint, bytea, jsonb)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) rl),
  array[false, false, true, false, false, true], 'signing_send_from_template is refused to anon and authenticated (and so is signing_field_fill)');
select is(
  (select array_agg(has_function_privilege(rl, f, 'execute') order by f, rl)
   from unnest(array['public.signing_create_from_template(bigint, bigint, bigint, bigint, timestamp with time zone, integer, boolean)',
                     'public.signing_template_save(bigint, bigint, text, text, bigint, bytea, integer, jsonb, integer, integer, jsonb, boolean, jsonb, bytea, integer)']) f, -- ES-2b: and the revision (20261123170100)
        unnest(array['anon', 'authenticated']) rl),
  array[false, true, false, true], 'members send from a template and save one through their own functions');

-- ---------------------------------------------------------------- templates: who writes them

select pg_temp.as((select s from fx));
select throws_ok($$select pg_temp.save(null, (select two from r), (select fields from tf))$$, '42501', null, 'staff cannot save a template');
select pg_temp.as((select m from fx));
create temp table t1 as select pg_temp.save(null, (select two from r), (select fields from tf)) as id;
grant select on t1 to authenticated, service_role;
select pg_temp.as((select s from fx));
select is((select count(*) from signing_templates where id = (select id from t1))::int || '|' || (select count(*) from signing_fields where template_id = (select id from t1)),
  '1|7', 'owners and admins write templates; staff read them');
update signing_templates set name = 'Changed' where id = (select id from t1);
select is((select name from signing_templates where id = (select id from t1)), 'Service agreement', '... and staff change none');
select throws_ok($$insert into signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h) values ((select a from fx), (select id from t1), 1, 'text', 1, 0.1, 0.1, 0.1, 0.1)$$,
  '42501', null, '... nor add a field');
select pg_temp.as((select m from fx));

-- a template's document is a stored contract PDF of the client (I26)
select throws_ok($$select pg_temp.save(null, (select one from r), jsonb_build_array(pg_temp.f(1, 'signature', 1, 0.8)), (select ida from fx))$$, 'SG002', null,
  'a template cannot use a non-contract document');
select throws_ok($$select pg_temp.save(null, (select one from r), jsonb_build_array(pg_temp.f(1, 'signature', 1, 0.8)), (select cp from fx))$$, 'SG002', null,
  '... nor a contract that has not finished saving');
select throws_ok($$update signing_templates set document_id = (select ida from fx) where id = (select id from t1)$$, 'SG002', null,
  '... not even by a direct change');
select throws_ok($$select pg_temp.save(null, (select two from r), jsonb_build_array(pg_temp.f(1, 'signature', 1, 0.8)))$$, 'SG010', null,
  'a template needs a signature field per signer (SG010)');

-- boxes and counts
select throws_ok($$insert into signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h) values ((select a from fx), (select id from t1), 1, 'text', 1, 0.8, 0.1, 0.3, 0.1)$$,
  '23514', null, 'field boxes stay inside the page');
select throws_ok($$insert into signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h) values ((select a from fx), (select id from t1), 1, 'text', 3, 0.1, 0.1, 0.1, 0.1)$$,
  '22023', null, '... and on a page of the document');
select throws_ok($$insert into signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h) values ((select a from fx), (select id from t1), 3, 'text', 1, 0.1, 0.1, 0.1, 0.1)$$,
  '22023', null, '... and belong to one of its signers');
select throws_ok($$insert into signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h, prefill) values ((select a from fx), (select id from t1), 1, 'signature', 1, 0.1, 0.1, 0.1, 0.1, 'contact.email')$$,
  '23514', null, 'only a text field is filled in from the record');
select throws_ok($$insert into signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h)
                   select (select a from fx), (select id from t1), 1, 'text', 1, 0.1, 0.01 * g, 0.1, 0.005 from generate_series(1, 94) g$$,
  '22023', null, 'at most 100 fields per request or template');

-- every change is audited, the fields too (M18)
reset role;
select is((select string_agg(distinct action, ',' order by action) from audit_log where object_type in ('signing_templates', 'signing_fields') and actor_user_id = (select m from fx)),
  'settings.signing_fields.insert,settings.signing_templates.insert', 'template changes are audited (template rows and template field edits)');
select pg_temp.as((select m from fx));
select pg_temp.save((select id from t1), (select two from r), (select fields from tf));
update signing_templates set remind_every_days = 3 where id = (select id from t1); -- unchanged: no audit row
update signing_templates set name = 'Service agreement (2026)' where id = (select id from t1);
reset role;
select is((select string_agg(distinct action, ',' order by action) from audit_log where object_type in ('signing_templates', 'signing_fields') and actor_user_id = (select m from fx)),
  'settings.signing_fields.delete,settings.signing_fields.insert,settings.signing_templates.insert,settings.signing_templates.update',
  '... and saving again replaces the fields, each change audited');

-- ---------------------------------------------------------------- sending from a template

update contacts set first_name = 'Ann 123-45-6789' where id = (select ann from fx); -- fix round 1 (I4): the value comes from the record
select pg_temp.as((select s from fx));
create temp table q1 as select public.signing_create_from_template((select a from fx), (select id from t1), (select ann from fx), (select ds from fx),
  now() + interval '30 days 1 minute', null, true) as id;
grant select on q1 to authenticated, service_role;
reset role;
update contacts set first_name = 'Ann' where id = (select ann from fx);
select is((select string_agg(signer_position || ':' || kind || ':' || coalesce(value, '-'), ',' order by signer_position, page, y) from signing_fields where request_id = (select id from q1)),
  '1:text:Ann [number removed],1:text:-,1:signature:-,1:checkbox:-,1:initials:-,2:signature:-,2:date_signed:-',
  'sending copies the template''s fields; prefill values are stored masked');
select is((select template_id = (select id from t1) and sent_by = (select s from fx) and remind_every_days = 3 from signing_requests where id = (select id from q1)), true,
  '... with the template, the sender and the template''s reminders');
select pg_temp.as((select s from fx));
select throws_ok($$insert into signing_fields (client_id, request_id, signer_position, kind, page, x, y, w, h) values ((select a from fx), (select id from q1), 1, 'text', 1, 0.5, 0.5, 0.1, 0.1)$$,
  '42501', null, 'request fields are written only by the functions');
select pg_temp.as((select m from fx));
update signing_fields set required = false where request_id = (select id from q1);
select is((select bool_and(required) from signing_fields where request_id = (select id from q1)), true, '... not even by an owner');

-- the client fills their own fields only; required ones first (SG008); a card number is never kept
reset role;
set local role service_role;
select public.signing_issue_token((select a from fx), pg_temp.signer((select id from q1), 1), (select x.email from public.signing_signers x where x.id = (pg_temp.signer((select id from q1), 1))), pg_temp.tok('q1'), now() + interval '30 days');
select throws_ok($$select public.signing_field_fill((select a from fx), pg_temp.signer((select id from q1), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from q1), 1))),
                   jsonb_build_object((select id from signing_fields where request_id = (select id from q1) and kind = 'date_signed')::text, 'today'))$$,
  '22023', null, 'a signer fills only their own fields');
select throws_ok($$select public.signing_field_fill((select a from fx), pg_temp.signer((select id from q1), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from q1), 1))),
                   jsonb_build_object((select id from signing_fields where request_id = (select id from q1) and kind = 'text' and prefill is null)::text, 'Acme'))$$,
  'SG008', null, 'a required empty field is refused (SG008)');
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from q1), 1), 'Ann Lee', 'q1-next')$$, 'SG008', null,
  '... and signing refuses while one is empty');
select lives_ok($$select public.signing_field_fill((select a from fx), pg_temp.signer((select id from q1), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from q1), 1))),
                  jsonb_build_object((select id from signing_fields where request_id = (select id from q1) and kind = 'text' and prefill is null)::text, 'Acme 4111 1111 1111 1111',
                                     (select id from signing_fields where request_id = (select id from q1) and kind = 'checkbox')::text, 'yes'))$$,
  'the signer fills their text and checkbox fields');
reset role;
select is((select value from signing_fields where request_id = (select id from q1) and kind = 'text' and prefill is null), 'Acme [number removed]',
  'a field value with a card number is masked');
select is((select count(*) from signing_events where signer_id = pg_temp.signer((select id from q1), 1) and kind = 'fields_filled'), 1::bigint,
  '... and the fill is an event of the signer''s');
set local role service_role;
select pg_temp.sign(pg_temp.signer((select id from q1), 1), 'Ann Marie Lee', 'q1-next');
reset role;
select is((select string_agg(kind || ':' || value, ',' order by kind) from signing_fields where request_id = (select id from q1) and signer_position = 1 and kind in ('signature', 'initials')),
  'initials:AML,signature:Ann Marie Lee', 'signing fills the signer''s signature and initials from the signing itself');
set local role service_role;
select pg_temp.sign(pg_temp.signer((select id from q1), 2), 'Mia Owner', null, pg_temp.copy(pg_temp.signer((select id from q1), 2)));
reset role;
select is((select value = to_char((now() at time zone 'America/Chicago')::date, 'FMMonth FMDD, YYYY') and filled_at is not null
           from signing_fields where request_id = (select id from q1) and kind = 'date_signed'), true, '... and the date signed in the client''s time zone');

-- a member signer who no longer reaches the client (SG012); a signer with no email (SG001); a template with a signer missing a signature (SG010)
delete from client_assignments where user_id = (select x from fx);
select pg_temp.as((select m from fx));
create temp table t2 as select pg_temp.save(null, '[{"position": 1, "role": "Client", "signer": "contact"}, {"position": 2, "role": "Witness", "signer": {"user_id": "77777777-7777-7777-7777-777777777777"}}]',
  jsonb_build_array(pg_temp.f(1, 'signature', 1, 0.8), pg_temp.f(2, 'signature', 2, 0.8))) as id;
grant select on t2 to authenticated, service_role;
select throws_ok($$select public.signing_create_from_template((select a from fx), (select id from t2), (select ann from fx), null, now() + interval '30 days 1 minute', null, true)$$,
  'SG012', null, 'a team member who left the client cannot be a template''s signer');
reset role;
delete from signing_fields where template_id = (select id from t1) and signer_position = 2 and kind = 'signature';
select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_create_from_template((select a from fx), (select id from t1), (select ann from fx), null, now() + interval '30 days 1 minute',
                   null, true)$$,
  'SG010', null, '... and a template without a signature field per signer is not sent');
reset role;

-- ---------------------------------------------------------------- the engine's send (C2)

select pg_temp.as((select m from fx));
create temp table t3 as select pg_temp.save(null, (select one from r), jsonb_build_array(pg_temp.f(1, 'signature', 1, 0.8))) as id;
grant select on t3 to authenticated, service_role;
reset role;
set local role service_role;
create temp table e1 as select public.signing_send_from_template((select a from fx), (select id from t3), (select ann from fx), (select ds from fx), pg_temp.tok('e1'),
  now() + interval '30 days 1 minute', null, 'step-e1') as id;
create temp table e2 as select public.signing_send_from_template((select a from fx), (select id from t3), (select ann from fx), (select dn from fx), pg_temp.tok('e2'),
  now() + interval '30 days 1 minute', null, 'step-e2') as id;
select pg_temp.sign(pg_temp.signer((select id from e1), 1), 'Ann Lee', null, pg_temp.copy(pg_temp.signer((select id from e1), 1)));
select pg_temp.sign(pg_temp.signer((select id from e2), 1), 'Ann Lee', null, pg_temp.copy(pg_temp.signer((select id from e2), 1)));
reset role;
select is((select bool_and(sent_by is null) and bool_and(token_hash in (pg_temp.tok('e1'), pg_temp.tok('e2')) or s.status = 'signed')
           from signing_requests q join signing_signers s on s.request_id = q.id where q.id in ((select id from e1), (select id from e2))), true,
  'the engine send has no sender');
select is((select string_agg(n.user_id::text, ',' order by n.link) from notifications n
           where n.link in ('/clients/' || (select a from fx) || '/documents/' || (select id from e1), '/clients/' || (select a from fx) || '/documents/' || (select id from e2))),
  (select s from fx) || ',' || (select m from fx), '... and alerts the deal''s assigned person, else the owners');

-- ---------------------------------------------------------------- carries from Task 85a

-- the database's signer address is ASCII only, so a direct call cannot store one that looks like another
select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_create((select a from fx), (select ann from fx), null, 'Agreement', 'upload', (select ca from fx), sha256('orig'::bytea), 2,
                   now() + interval '30 days 1 minute', 3, true, '[{"position": 1, "role": "Partner", "signer": {"name": "Bo", "email": "bо@example.com"}}]')$$,
  '22023', null, 'a signer address with a letter outside ASCII is refused');
-- an in-person session is cleared only by the member who started it
create temp table p1 as select public.signing_create((select a from fx), (select ann from fx), null, 'Agreement', 'upload', (select ca from fx), sha256('orig'::bytea), 2,
                                                     now() + interval '30 days 1 minute', 3, true, null) as id;
grant select on p1 to authenticated, service_role;
select public.signing_in_person_start((select a from fx), pg_temp.signer((select id from p1), 1));
reset role;
set local role service_role;
select public.signing_in_person_cancel((select a from fx), pg_temp.signer((select id from p1), 1), (select s from fx));
reset role;
select is((select in_person_host from signing_signers where id = pg_temp.signer((select id from p1), 1)), (select m from fx),
  'cancel with a different actor leaves the session alone');

select * from finish();
rollback;
