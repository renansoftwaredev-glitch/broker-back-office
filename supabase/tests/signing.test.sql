begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(74);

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

-- Documents & Contracts, the signing core (engine Task 84a, Rulings EN122, EN148-EN151): the request, signer and event tables, who sends
-- (signing_create), the service-role steps of the signer link (view, consent, sign, paper), the key read for a contract, the request and
-- reminder emails through the send gate, reminders, the expiry job, Delete client and the masking of a signing link.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10). Agency 1 has clients A and B.
-- M = owner   D = admin   S = staff assigned to A   S0 = staff with no assignment   O = outsider
-- A: Ann (email) with deal dA; Nob (no email) with deal dN. B: Bea (email).
-- Vault rows: cA, cA3 contracts of A uploaded by M just now; cA2 a contract of A uploaded by S; oldA a contract of A uploaded by M two days
-- ago; bA a bank statement of A; cB a contract of B.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('55555555-5555-5555-5555-555555555555', 'admin'), ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at) select id, v.n, now() - interval '1 day' from agencies cross join (values ('A'), ('B')) v (n);
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name, last_name, email)
  select c.id, v.f, v.l, v.e from clients c
  join (values ('A', 'Ann', 'Lee', 'ann@example.com'), ('A', 'Nob', null, null), ('B', 'Bea', null, 'bea@example.com')) v (c, f, l, e) on v.c = c.name;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'd' || left(k.first_name, 1)
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path, created_at)
  select c.id, v.cls, v.f, 'application/pdf', 100, 'stored', 'staff', v.u::uuid, c.id || '/' || gen_random_uuid(), now() - v.age::interval
  from clients c
  join (values ('A', 'contract', 'contract-1.pdf', '11111111-1111-1111-1111-111111111111', '0 days'),
               ('A', 'contract', 'contract-2.pdf', '44444444-4444-4444-4444-444444444444', '0 days'),
               ('A', 'contract', 'contract-3.pdf', '11111111-1111-1111-1111-111111111111', '0 days'),
               ('A', 'contract', 'contract-4.pdf', '11111111-1111-1111-1111-111111111111', '2 days'),
               ('A', 'contract', 'contract-5.pdf', '44444444-4444-4444-4444-444444444444', '0 days'),
               ('A', 'bank_statement', 'bank-statement-1.pdf', '11111111-1111-1111-1111-111111111111', '0 days'),
               ('B', 'contract', 'contract-1.pdf', '11111111-1111-1111-1111-111111111111', '0 days')) v (c, cls, f, u, age) on v.c = c.name;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select id from contacts where first_name = 'Ann') as ann, (select id from contacts where first_name = 'Nob') as nob,
       (select id from contacts where first_name = 'Bea') as bea,
       (select id from opportunities where name = 'dA') as da, (select id from opportunities where name = 'dN') as dn,
       (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'A' and d.file_name = 'contract-1.pdf') as ca,
       (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'A' and d.file_name = 'contract-2.pdf') as ca2,
       (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'A' and d.file_name = 'contract-3.pdf') as ca3,
       (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'A' and d.file_name = 'contract-4.pdf') as olda,
       (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'A' and d.file_name = 'contract-5.pdf') as ca5,
       (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'A' and d.class = 'bank_statement') as ba,
       (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'B') as cb,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '55555555-5555-5555-5555-555555555555'::uuid as d, '66666666-6666-6666-6666-666666666666'::uuid as s0,
       '33333333-3333-3333-3333-333333333333'::uuid as o;
grant select on fx to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated
create function pg_temp.as(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- issue(request, n): the server's step after a send (signing_issue_token, the service role): the signer's link becomes 'tok-<n>'. A definer
-- here, so a send made as a member can be followed by it in one call.
create function pg_temp.issue(p_request bigint, p_n int) returns bigint language sql security definer as $$
  select public.signing_issue_token(s.client_id, s.id, (select x.email from public.signing_signers x where x.id = (s.id)), sha256(convert_to('tok-' || p_n, 'UTF8')), now() + interval '30 days')
  from public.signing_signers s where s.request_id = p_request;
  select p_request;
$$;
grant execute on function pg_temp.issue(bigint, int) to authenticated;
-- send(...): signing_create for client p_client with a 30-day link and reminders every 3 days, then its link issued as 'tok-<n>'
create function pg_temp.send(p_client bigint, p_contact bigint, p_deal bigint, p_doc bigint, p_n int, p_days int default 30, p_not_excluded boolean default true)
returns bigint language sql as $$
  select pg_temp.issue(public.signing_create(p_client, p_contact, p_deal, 'Service agreement', 'upload', p_doc, sha256('orig'::bytea), 2,
                                             now() + make_interval(days => p_days), 3, p_not_excluded), p_n);
$$;
grant execute on function pg_temp.send(bigint, bigint, bigint, bigint, int, int, boolean) to authenticated;
-- the signer of the request whose token is 'tok-<n>'
create function pg_temp.signer(p_n int) returns bigint language sql as $$
  select id from public.signing_signers where token_hash = sha256(convert_to('tok-' || p_n, 'UTF8'));
$$;
create function pg_temp.request(p_n int) returns bigint language sql as $$
  select request_id from public.signing_signers where token_hash = sha256(convert_to('tok-' || p_n, 'UTF8'));
$$;
grant execute on function pg_temp.signer(int), pg_temp.request(int) to authenticated, service_role;
-- a pending signed copy for the signer (as the sign route starts one)
create function pg_temp.begin_copy(p_client bigint, p_signer bigint) returns bigint language sql as $$
  select id from public.signing_document_begin(p_client, p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), 1000, '\x01', 'v1');
$$;
grant execute on function pg_temp.begin_copy(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- sending (a member who reaches the client)

select pg_temp.as((select s from fx));
select ok(pg_temp.send((select a from fx), (select ann from fx), (select da from fx), (select ca2 from fx), 1) > 0,
  'a member who reaches the client sends their own fresh upload');
select throws_ok($$select pg_temp.send((select a from fx), (select ann from fx), null, (select ca3 from fx), 89)$$, 'SG002', null,
  'S without a vault grant cannot send M''s contract (SG002, review C2)');
-- review C1: a member never chooses the link's hash: the send stores one nobody holds, and only the service role issues a link
select ok(to_regprocedure('public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, bytea, timestamptz, int, boolean)') is null
          and to_regprocedure('public.signing_renew(bigint, bigint, bytea, timestamptz)') is null,
  'no member function takes a token hash any more');
select throws_ok($$select public.signing_issue_token((select a from fx), pg_temp.signer(1), (select x.email from public.signing_signers x where x.id = (pg_temp.signer(1))), sha256('mine'::bytea), now() + interval '30 days')$$, '42501', null,
  'authenticated cannot set a token hash');
select throws_ok($$update signing_signers set token_hash = sha256('mine'::bytea)$$, '42501', null, '... nor write it on the signer');
select pg_temp.as((select s0 from fx));
select throws_ok($$select pg_temp.send((select a from fx), (select ann from fx), null, (select ca from fx), 90)$$, '42501', null,
  'unassigned staff cannot send (42501)');
select pg_temp.as((select m from fx), 'aal1');
select throws_ok($$select pg_temp.send((select a from fx), (select ann from fx), null, (select ca from fx), 91)$$, '42501', null,
  'without MFA nothing is sent (42501)');
select pg_temp.as((select m from fx));
select throws_ok($$select pg_temp.send((select a from fx), (select nob from fx), null, (select ca from fx), 92)$$, 'SG001', null,
  'a contact without an email is refused (SG001)');
select throws_ok($$select pg_temp.send((select a from fx), (select ann from fx), null, (select cb from fx), 93)$$, 'SG002', null,
  'another client''s document is refused (SG002)');
select throws_ok($$select pg_temp.send((select a from fx), (select ann from fx), null, (select ba from fx), 94)$$, 'SG002', null,
  'a document that is not a contract is refused (SG002)');
select throws_ok($$select pg_temp.send((select a from fx), (select ann from fx), (select dn from fx), (select ca from fx), 95)$$, '22023', null,
  'a deal of another contact is refused (22023)');
select throws_ok($$select pg_temp.send((select a from fx), (select ann from fx), null, (select ca from fx), 96, 30, false)$$, 'SG006', null,
  'sending needs the exclusions tick (SG006)');
select throws_ok($$select pg_temp.send((select a from fx), (select ann from fx), null, (select ca from fx), 97, 61)$$, '22023', null,
  'a link longer than 60 days is refused');
-- more requests: 2 (expires), 3 (emails), 4 (held), 5 (expiry job), 6 (paper), 7 (renewed), and one of B
select pg_temp.send((select a from fx), (select ann from fx), null, (select ca from fx), n) from generate_series(2, 7) n;
select pg_temp.send((select b from fx), (select bea from fx), null, (select cb from fx), 20);
create temp table bare as select public.signing_create((select a from fx), (select ann from fx), null, 'Service agreement', 'upload', (select ca from fx),
  sha256('orig'::bytea), 2, now() + interval '30 days', 3, true) as id;
reset role;
select ok((select s.token_hash not in (select sha256(convert_to('tok-' || n, 'UTF8')) from generate_series(1, 100) n) and octet_length(s.token_hash) = 32
           from signing_signers s where s.request_id = (select id from bare)),
  'a link made by a member alone has a hash nobody holds, so it does not resolve');
delete from signing_requests where id = (select id from bare);

select is((select r.status || '|' || r.sent_by || '|' || s.name || '|' || s.email || '|' || s.status || '|' || r.page_count
           from signing_requests r join signing_signers s on s.request_id = r.id where s.id = pg_temp.signer(1)),
  'sent|44444444-4444-4444-4444-444444444444|Ann Lee|ann@example.com|sent|2', 'the signer''s name and email are read from the contact');
select is((select string_agg(kind || ':' || email, ',') from signing_events where signer_id = pg_temp.signer(1)), 'sent:ann@example.com',
  'the send is recorded with the address the link went to');
select is((select body from activities where type = 'system' and contact_id = (select ann from fx) and body ->> 'event' = 'sent' order by id limit 1),
  jsonb_build_object('signing_id', pg_temp.request(1), 'event', 'sent'), 'the send is on the contact''s timeline');
select is((select count(*) from private.automation_events where kind = 'document.sent'), 0::bigint, 'document.sent is not emitted at create');

-- ---------------------------------------------------------------- reading

select pg_temp.as((select s from fx));
select is(array[(select count(*) from signing_requests), (select count(*) from signing_signers), (select count(*) from signing_events)],
  array[7::bigint, 7, 7], 'assigned staff read their client''s requests, signers and events, and not B''s');
select pg_temp.as((select s0 from fx));
select is((select count(*) from signing_requests), 0::bigint, 'members read only their clients'' requests');
reset role;
select is(
  (select array_agg(has_table_privilege(r, t, p) order by r, t, p)
   from unnest(array['authenticated', 'service_role']) r, unnest(array['public.signing_events']) t, unnest(array['INSERT', 'UPDATE', 'DELETE']) p),
  array[false, false, false, false, false, false], 'signing_events is append-only for every role');
select is(
  (select array_agg(has_table_privilege('authenticated', t, p) order by t, p)
   from unnest(array['public.signing_requests', 'public.signing_signers']) t, unnest(array['INSERT', 'UPDATE', 'DELETE']) p),
  array[false, false, false, false, false, false], 'no member writes a request or a signer');
select is((select array_agg(has_table_privilege('service_role', t, 'DELETE') order by t) from unnest(array['public.signing_requests', 'public.signing_signers']) t),
  array[false, false], 'the service role deletes no request or signer either (review M6)');
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.signing_viewed(bigint, bigint, bytea, text, text)', 'public.signing_consent(bigint, bigint, bytea, int, bytea, text, text)',
                     'public.signing_document_begin(bigint, bigint, bytea, int, bytea, text, text)',
                     'public.signing_complete(bigint, bigint, bytea, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea, text, text)',
                     'public.signing_paper_requested(bigint, bigint, bytea, text, text)', 'public.signing_document_key(bigint, bigint, uuid)',
                     'public.signing_message_begin(bigint, bigint, text, text, text)', 'public.signing_message_finish(bigint, bigint, text, text, boolean)',
                     'public.signing_due_reminders(int)', 'public.signing_event_note(bigint, bigint, bytea, text, text, text, text, uuid)',
                     'public.signing_issue_token(bigint, bigint, text, bytea, timestamptz)']) f,
        unnest(array['anon', 'authenticated']) r),
  array_fill(false, array[22]), 'service functions are refused to anon and authenticated');
select is(
  (select array_agg(has_function_privilege('service_role', f, 'execute') order by f)
   from unnest(array['public.signing_viewed(bigint, bigint, bytea, text, text)', 'public.signing_complete(bigint, bigint, bytea, text, text, bigint, bytea, text, text, timestamptz, bigint, bytea, text, text)',
                     'public.signing_due_reminders(int)', 'public.signing_event_note(bigint, bigint, bytea, text, text, text, text, uuid)',
                     'public.signing_issue_token(bigint, bigint, text, bytea, timestamptz)']) f),
  array[true, true, true, true, true], '... and granted to the service role');
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.signing_create(bigint, bigint, bigint, text, text, bigint, bytea, int, timestamptz, int, boolean, jsonb, jsonb)', -- Task 85b: one-off fields (fix round 1: no p_prefill)
                     'public.signing_renew(bigint, bigint, timestamptz)']) f,
        unnest(array['anon', 'authenticated']) r),
  array[false, true, false, true], 'members send and renew; anon does not');

-- ---------------------------------------------------------------- the signer: view, consent, sign (the service role)

set local role service_role;
select public.signing_viewed((select a from fx), pg_temp.signer(1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(1))), '203.0.113.9', 'Browser');
select public.signing_viewed((select a from fx), pg_temp.signer(1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(1))), '203.0.113.9', 'Browser');
reset role;
select is(
  (select count(*) from private.automation_events where kind = 'document.viewed')::text || '|'
   || (select count(*) from signing_events where signer_id = pg_temp.signer(1) and kind = 'viewed') || '|'
   || (select s.status || '|' || r.status from signing_signers s join signing_requests r on r.id = s.request_id where s.id = pg_temp.signer(1)),
  '1|1|viewed|viewed', 'the first view emits document.viewed once');

create temp table copy1 as select pg_temp.begin_copy((select a from fx), pg_temp.signer(1)) as id;
grant select on copy1 to service_role;
select is((select class || '|' || source || '|' || status || '|' || coalesce(uploaded_by::text, '-') from vault_documents where id = (select id from copy1)),
  'contract|signing|pending|-', 'the signed copy starts as a pending contract from signing');
set local role service_role;
select throws_ok($$select public.signing_complete((select a from fx), pg_temp.signer(1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(1))), 'drawn', 'Ann Lee', (select id from copy1), sha256('signed'::bytea), '203.0.113.9', 'Browser', date_trunc('second', now()))$$,
  'SG003', null, 'signing without consent is refused (SG003)');
select public.signing_consent((select a from fx), pg_temp.signer(1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(1))), 1, sha256('disclosure'::bytea), '203.0.113.9', 'Browser');
reset role;
select is((select s.status || '|' || r.status from signing_signers s join signing_requests r on r.id = s.request_id where s.id = pg_temp.signer(1)),
  'consented|viewed', 'a consented signer shows the request as viewed');
set local role service_role;
select lives_ok($$select public.signing_complete((select a from fx), pg_temp.signer(1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(1))), 'typed', 'Ann Lee', (select id from copy1), sha256('signed'::bytea), '203.0.113.9', 'Browser', date_trunc('second', now()))$$,
  'a consented signer signs');
select throws_ok($$select public.signing_complete((select a from fx), pg_temp.signer(1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(1))), 'typed', 'Ann Lee', (select id from copy1), sha256('signed'::bytea), '203.0.113.9', 'Browser', date_trunc('second', now()))$$,
  'SG005', null, 'two signing_complete calls for one signer: the second gets SG005');
reset role;
select is((select s.signed_name || '|' || s.method || '|' || (s.signed_at is not null) || '|' || r.status || '|' || (r.signed_document_id = (select id from copy1))
                  || '|' || d.status || '|' || (r.signed_sha256 = sha256('signed'::bytea))
           from signing_signers s join signing_requests r on r.id = s.request_id join vault_documents d on d.id = r.signed_document_id
           where s.id = pg_temp.signer(1)),
  'Ann Lee|typed|true|signed|true|stored|true', 'signing keeps the signer''s name, method and time, and stores the signed copy');
select is((select signed_at from signing_signers where id = pg_temp.signer(1)), date_trunc('second', now()),
  'the signer keeps the time the signed copy prints (review M4)');
select ok((select expires_at between now() + interval '89 days 23 hours' and now() + interval '90 days 1 hour' from signing_signers where id = pg_temp.signer(1)),
  'signing moves the link to copy mode for 90 days');
select is((select count(*)::text || '|' || min(subject_type) || '|' || (min(subject_id) = (select da from fx)) from private.automation_events where kind = 'document.signed'),
  '1|opportunity|true', 'signing emits document.signed once with the deal as subject');
select is((select count(*) from notifications where user_id = (select s from fx) and engine_key = 'signing:' || pg_temp.request(1) || ':signed'), 1::bigint,
  'the sender gets an alert in the app');
select is((select string_agg(kind, ',' order by id) from signing_events where signer_id = pg_temp.signer(1)), 'sent,viewed,consented,signed',
  'the events tell the story in order');

-- request 2: expired before signing
update signing_signers set expires_at = now() - interval '1 minute' where id = pg_temp.signer(2);
create temp table copy2 as select pg_temp.begin_copy((select a from fx), pg_temp.signer(3)) as id;
grant select on copy2 to service_role;
set local role service_role;
select throws_ok($$select public.signing_complete((select a from fx), pg_temp.signer(2), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(2))), 'typed', 'Ann Lee', (select id from copy2), sha256('signed'::bytea), null, null, now())$$,
  'SG005', null, 'a signed or expired signer cannot sign (SG005)');
select throws_ok($$select public.signing_consent((select a from fx), pg_temp.signer(2), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(2))), 1, sha256('disclosure'::bytea), null, null)$$,
  'SG005', null, '... nor consent');
reset role;

-- ---------------------------------------------------------------- the key read of a contract

select is((select count(*) from public.signing_document_key((select a from fx), (select ca from fx), null)), 1::bigint,
  'a document of a signing request is read for the link');
select is((select count(*) from vault_access_log where item_id = (select ca from fx) and user_id is null and action = 'download'), 1::bigint,
  'each key read writes a vault access row');
select throws_ok($$select * from public.signing_document_key((select a from fx), (select ca3 from fx), (select s from fx))$$, 'SG002', null,
  'the key read refuses another member''s upload to staff without the vault power (Task 84b, N3: the vault power reads any stored contract)');
select throws_ok($$select * from public.signing_document_key((select a from fx), (select ba from fx), (select m from fx))$$, 'SG002', null,
  '... and a document that is not a contract');
select throws_ok($$select * from public.signing_document_key((select a from fx), (select olda from fx), (select s from fx))$$, 'SG002', null,
  'the key read refuses a document of no signing request (an upload older than a day) without the vault power');
select is((select count(*) from public.signing_document_key((select a from fx), (select ca3 from fx), (select m from fx))), 1::bigint,
  'the member''s own fresh upload is read before it is sent');
select throws_ok($$select * from public.signing_document_key((select a from fx), (select ca3 from fx), (select o from fx))$$, 'SG002', null,
  'someone who does not reach the client reads nothing');

-- ---------------------------------------------------------------- emails through the gate

create temp table m3 as
select public.signing_message_begin((select a from fx), pg_temp.signer(3), 'signing_request', 'Please sign: Service agreement',
  'Open https://app.example/s/' || repeat('A', 43) || ' to sign.') as r;
select is((select (r ->> 'go') || '|' || (r ->> 'to') from m3), 'true|ann@example.com', 'the gate lets the request email go to the signer''s address');
select is((select status || '|' || kind || '|' || purpose || '|' || (body like '%[signing link]%') || '|' || (body like '%AAAAAAAAAA%')
           from messages where id = (select (r ->> 'message_id')::bigint from m3)),
  'sending|signing_request|transactional|true|false', 'the stored message holds no link token');
select public.signing_message_finish((select a from fx), (select (r ->> 'message_id')::bigint from m3), 'prov-1', null);
select public.signing_message_finish((select a from fx), (select (public.signing_message_begin((select a from fx), pg_temp.signer(3), 'signing_reminder', 'Reminder', 'Hi') ->> 'message_id'))::bigint, 'prov-2', null);
select is((select count(*)::text || '|' || (select count(*) from signing_events where signer_id = pg_temp.signer(3) and kind = 'email_sent')
           from private.automation_events where kind = 'document.sent'),
  '1|2', 'document.sent fires on the first email_sent, once');
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Closed', current_date - 1, current_date + 1 from fx;
select is((select public.signing_message_begin((select a from fx), pg_temp.signer(4), 'signing_request', 'Please sign', 'Hi') ->> 'reason'), 'CLOSED_DAY',
  'a held request email is not sent');
select is((select kind || ':' || (detail ->> 'code') from signing_events where signer_id = pg_temp.signer(4) and kind <> 'sent'), 'email_blocked:CLOSED_DAY',
  'a held request email writes email_blocked with its code');
delete from client_closed_days;

-- ---------------------------------------------------------------- reminders

update signing_requests set sent_at = now() - interval '4 days' where id in (pg_temp.request(3), pg_temp.request(5), pg_temp.request(6), pg_temp.request(7));
-- (Task 85a: reminders count from the signer's latest link, its sent event)
update signing_events set at = at - interval '4 days' where kind = 'sent' and signer_id in (pg_temp.signer(3), pg_temp.signer(5), pg_temp.signer(6), pg_temp.signer(7));
update signing_signers set expires_at = now() + interval '1 day' where id = pg_temp.signer(5);
update signing_requests set remind_every_days = 0 where id = pg_temp.request(4);
-- review I4: a request email whose outcome was lost (a timeout after the provider took it) stays unknown and is never due again
select public.signing_message_finish((select a from fx),
  (select (public.signing_message_begin((select a from fx), pg_temp.signer(5), 'signing_request', 'Please sign', 'Hi') ->> 'message_id'))::bigint, null, 'OUTCOME_UNKNOWN');
select is((select m.status || '|' || (select count(*) from signing_events e where e.signer_id = pg_temp.signer(5) and e.kind like 'email%')
           from messages m join private.signing_messages g on g.message_id = m.id where g.signer_id = pg_temp.signer(5)),
  'unknown|1', 'a lost send outcome stays unknown, with only an email_unknown event (Task 84b, N2)');
create temp table due1 as select signer_id from public.signing_due_reminders(100);
select ok((select pg_temp.signer(4) in (select signer_id from due1)), 'a held signer is due on the next sweep, even with reminders off (review M1)');
select ok((select pg_temp.signer(5) not in (select signer_id from due1)), 'a signer with a lost send outcome is not made due again (review I4)');
select ok((select pg_temp.signer(3) in (select signer_id from due1)) and not exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer(3)),
  'a due reminder is claimed once');
update signing_signers set last_reminded_at = now() - interval '4 days', reminders_sent = 3 where id = pg_temp.signer(3);
select ok(not exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer(3)), '... and at most three are sent');
update signing_signers set last_reminded_at = now() - interval '4 days', reminders_sent = 0 where id = pg_temp.signer(3);
update clients set deleted_at = now(), deleted_from_status = status, status = 'archived' where id = (select a from fx);
select ok(not exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer(3)), 'reminders skip a client in Deleted');
select pg_temp.as((select m from fx));
select public.client_restore((select a from fx));
reset role;
select ok((select last_reminded_at > now() - interval '1 minute' from signing_signers where id = pg_temp.signer(3))
          and not exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer(3)),
  '... and count from a Restore');

-- ---------------------------------------------------------------- paper, send again

-- (Task 85a: a paper request kills the link, so signer 6 is kept by id first)
create temp table s6 as select pg_temp.signer(6) as id;
select public.signing_paper_requested((select a from fx), (select id from s6), (select x.token_hash from public.signing_signers x where x.id = ((select id from s6))), null, null);
select is((select s.status || '|' || r.status || '|' || (select count(*) from notifications n where n.engine_key = 'signing:' || r.id || ':paper')
           from signing_signers s join signing_requests r on r.id = s.request_id where s.id = (select id from s6)),
  'paper_requested|paper_requested|1', 'asking for paper stops the link and alerts the sender');
update signing_signers set last_reminded_at = null where id = (select id from s6);
select ok(not exists (select 1 from public.signing_due_reminders(100) where signer_id = (select id from s6)), '... and stops reminders');

select public.signing_consent((select a from fx), pg_temp.signer(7), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(7))), 1, sha256('disclosure'::bytea), null, null);
update contacts set email = 'ann.new@example.com' where id = (select ann from fx);
create temp table old7 as select pg_temp.signer(7) as id, pg_temp.request(7) as request;
grant select on old7 to authenticated;
select pg_temp.as((select m from fx));
select public.signing_renew((select a from fx), (select request from old7), now() + interval '30 days');
reset role;
select ok((select token_hash <> sha256('tok-7'::bytea) from signing_signers where id = (select id from old7)), 'Send again kills the old link at once');
select pg_temp.issue((select request from old7), 70);
select is((select email || '|' || status || '|' || (token_hash = sha256('tok-70'::bytea)) || '|'
                  || (select string_agg(e.kind || ':' || coalesce(e.email, ''), ',' order by e.id) from signing_events e where e.signer_id = s.id and e.kind = 'sent')
           from signing_signers s where s.id = (select id from old7)),
  'ann.new@example.com|sent|true|sent:ann@example.com,sent:ann.new@example.com',
  'Send again uses the contact''s current email, records it, asks for consent again (review M3) and takes the issued link');

-- ---------------------------------------------------------------- the expiry job

update signing_signers set expires_at = now() - interval '1 minute' where id in (pg_temp.signer(5), pg_temp.signer(1), pg_temp.signer(20));
update clients set deleted_at = now(), deleted_from_status = status, status = 'archived' where id = (select b from fx);
select is(private.signing_expire(1), 1, 'the expire job takes at most its batch per run (review M7)');
select private.signing_expire();
select is((select string_agg(s.status || '/' || r.status, ',' order by s.id) from signing_signers s join signing_requests r on r.id = s.request_id
           where s.id in (pg_temp.signer(1), pg_temp.signer(5), pg_temp.signer(20))),
  'signed/signed,expired/expired,sent/sent', 'the expire job marks overdue open signers expired, leaves signed ones and skips Deleted clients');
select is((select count(*) from signing_events where signer_id = pg_temp.signer(5) and kind = 'expired'), 1::bigint, '... with an event');
select is((select schedule || ' ' || command from cron.job where jobname = 'signing-expire'), '17 * * * * select private.signing_expire()',
  'the expire job runs hourly');

-- ---------------------------------------------------------------- the rest

select ok(public.signing_event_note((select a from fx), pg_temp.signer(3), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(3))), 'opened', null, null, 'iframe')
          and not public.signing_event_note((select a from fx), pg_temp.signer(3), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(3))), 'opened', null, null, 'iframe')
          and public.signing_event_note((select a from fx), pg_temp.signer(3), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer(3))), 'opened', null, null, 'document'),
  'opened is recorded once per hour for each way it was seen (review I3)');
select is((select string_agg(detail ->> 'dest', ',' order by id) from signing_events where signer_id = pg_temp.signer(3) and kind = 'opened'), 'iframe,document',
  '... with the way kept on the event');
select is(private.redact_text('see https://app.example/s/' || repeat('b', 43) || ' and app.example%2Fs%2F' || repeat('c', 43)), 'see [signing link] and [signing link]',
  'private.redact_text masks a signing link');
select ok(private.vault_retain_until('contract', current_date) is null and (select retain_until is null from vault_documents where id = (select ca from fx)),
  'a contract has no retention date');
select is((select count(*) from audit_log where action like 'signing.%'
           and coalesce(before::text, '') || coalesce(after::text, '') ~* '(ann|lee|example|agreement|203\.0)'), 0::bigint, 'audit rows hold ids only');
select is((select string_agg(distinct action, ',' order by action) from audit_log where action like 'signing.%'), 'signing.link_renewed,signing.sent,signing.signed',
  'sending, renewing and signing are audited');
select lives_ok($$delete from clients where id = (select b from fx)$$, 'the purge removes a client with its requests and contracts');

select * from finish();
rollback;
