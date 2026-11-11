begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(41);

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

-- Signing hand-off (Task 87, EN175): the signer whose turn it is hands the document to someone else (signing_hand_off, the service role,
-- with the server's own new link), and the sender, owners and admins replace a signer who has not signed (signing_replace_signer, the
-- member's session, no token). Old link dead at once, place kept, audited, an event for the certificate; partner documents refused.
-- Fixtures (superuser; rolled back at the end), client A back-dated one day (EF10).
-- M = owner (Mia Owner)   S = staff assigned to A (sends with their own upload)   S2 = staff assigned to A (did not send)
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'mia@example.com', '{"full_name": "Mia Owner"}'),
  ('44444444-4444-4444-4444-444444444444', 'sam@example.com', '{"full_name": "Sam Staff"}'),
  ('66666666-6666-6666-6666-666666666666', 'sue@example.com', '{}');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  cross join (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u);
insert into contacts (client_id, first_name, last_name, email) select id, 'Ann', 'Lee', 'ann@example.com' from clients;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', v.f, 'application/pdf', 100, 'stored', 'staff', v.u::uuid, c.id || '/' || gen_random_uuid() from clients c
  cross join (values ('contract-1.pdf', '11111111-1111-1111-1111-111111111111'), ('contract-2.pdf', '44444444-4444-4444-4444-444444444444')) v (f, u);
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients) as a, (select id from contacts) as ann,
       (select id from vault_documents where file_name = 'contract-1.pdf') as ca, (select id from vault_documents where file_name = 'contract-2.pdf') as cs,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '66666666-6666-6666-6666-666666666666'::uuid as s2;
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
-- send(n, doc, signers): signing_create for Ann, then the first link issued as 'tok-<n>' (a definer, as the server's step)
create function pg_temp.issue(p_request bigint, p_n int) returns bigint language sql security definer as $$
  select public.signing_issue_token(s.client_id, s.id, (select x.email from public.signing_signers x where x.id = (s.id)), sha256(convert_to('tok-' || p_n, 'UTF8')), now() + interval '30 days')
  from public.signing_signers s where s.request_id = p_request and s.position = 1;
  select p_request;
$$;
create function pg_temp.send(p_n int, p_doc bigint, p_signers jsonb default null) returns bigint language sql as $$
  select pg_temp.issue(public.signing_create((select a from fx), (select ann from fx), null, 'Service agreement', 'upload', p_doc, sha256('orig'::bytea), 2,
                                             now() + interval '30 days 1 minute', 3, true, p_signers), p_n);
$$;
-- hand(signer, name, email, reason, token): the signer route's call (service role)
create function pg_temp.hand(p_signer bigint, p_name text, p_email text, p_reason text, p_token text) returns timestamptz language sql as $$
  select public.signing_hand_off((select a from fx), p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), p_name, p_email, p_reason, sha256(convert_to(p_token, 'UTF8')), '203.0.113.9', 'Browser');
$$;
grant execute on function pg_temp.tok(text), pg_temp.signer(bigint, int), pg_temp.issue(bigint, int), pg_temp.send(int, bigint, jsonb),
  pg_temp.hand(bigint, text, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------- grants (EN153: no member-callable function takes a token hash)

select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.signing_hand_off(bigint, bigint, bytea, text, text, text, bytea, text, text)',
                     'public.signing_replace_signer(bigint, bigint, text, text, text)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, true, false], 'the hand-off is the service role''s only; Replace signer is for members');
select is((select count(*)::int from pg_proc p where p.proname in ('signing_hand_off', 'signing_replace_signer') and p.pronamespace = 'public'::regnamespace),
  2, 'one of each, no overloads');
select ok(not exists (select 1 from pg_proc p where p.proname = 'signing_replace_signer' and 'bytea'::regtype = any (p.proargtypes::oid[])),
  'Replace signer takes no token hash: the server issues the new link');

-- ---------------------------------------------------------------- the signer hands it on

select pg_temp.as((select m from fx));
create temp table r1 as select pg_temp.send(1, (select ca from fx)) as id;
grant select on r1 to authenticated, service_role;
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r1), 1), 'Jo Lane', 'jo@example.com', 'Jo signs for us', 'tok-h1')$$, '42501', null,
  'a member cannot call the signer''s hand-off');
reset role;
set local role service_role;
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r1), 1), 'Ann again', 'ANN@example.com ', 'same', 'tok-h1')$$, 'SG015', null,
  'an email already on the request is refused');
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r1), 1), 'Mia', 'Mia@Example.com', 'boss', 'tok-h1')$$, 'SG011', null,
  'a team member''s address is refused, as at send');
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r1), 1), 'Jo Lane', 'jo at example', 'Jo signs', 'tok-h1')$$, '22023', null,
  'a malformed email is refused');
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r1), 1), 'Jo Lane', 'jo@example.com', '  ', 'tok-h1')$$, '22023', null,
  'a reason is needed');
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r1), 1), E'Jo\u0007', 'jo@example.com', 'Jo signs', 'tok-h1')$$, '22023', null,
  'a name with a control character is refused');
select throws_ok($$select public.signing_hand_off((select a from fx), pg_temp.signer((select id from r1), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from r1), 1))), 'Jo Lane', 'jo@example.com', 'Jo signs', '\x01', null, null)$$,
  '22023', null, 'the new link is a 32-byte hash');
select ok(pg_temp.hand(pg_temp.signer((select id from r1), 1), ' Jo Lane ', 'Jo@Example.com', 'Jo signs contracts 123-45-6789', 'tok-h1') >= now() + interval '29 days',
  'the hand-off keeps the link''s time (here 30 days)');
reset role;
select is((select concat_ws('|', name, email, contact_id, user_id, status, token_hash = pg_temp.tok('tok-h1'), position) from signing_signers where id = pg_temp.signer((select id from r1), 1)),
  'Jo Lane|Jo@Example.com|sent|t|1', 'the place is Jo''s now: name, email, no contact, a fresh link, same position');
select is((select count(*)::int from signing_signers where token_hash = pg_temp.tok('tok-1')), 0, 'the old link died at once');
select is((select string_agg(kind, ',' order by id) from signing_events where signer_id = pg_temp.signer((select id from r1), 1)),
  'sent,handed_off,sent', 'a handed_off event, then the new link''s sent event (reminders start again from it)');
select is((select concat_ws('|', email, detail ->> 'from_name', detail ->> 'from_email', detail ->> 'to_name', detail ->> 'to_email', detail ->> 'by', detail ->> 'by_name', ip)
           from signing_events where signer_id = pg_temp.signer((select id from r1), 1) and kind = 'handed_off'),
  'ann@example.com|Ann Lee|ann@example.com|Jo Lane|Jo@Example.com|signer|Ann Lee|203.0.113.9', 'the event says who handed it to whom, from where');
select ok((select detail ->> 'reason' from signing_events where signer_id = pg_temp.signer((select id from r1), 1) and kind = 'handed_off') !~ '123-45-6789'
          and (select detail ->> 'reason' from signing_events where signer_id = pg_temp.signer((select id from r1), 1) and kind = 'handed_off') ~ '^Jo signs contracts',
  'the reason is kept with an SSN masked');
select is((select concat_ws('|', actor_user_id, after ->> 'signer_id' = pg_temp.signer((select id from r1), 1)::text, after ? 'to_email', after ->> 'by')
           from audit_log where action = 'signing.handed_off'),
  't|f|signer', 'audited with ids only, no actor (the signer has no account)');
select is((select count(*)::int from notifications n where n.user_id = (select m from fx) and n.text ~ 'handed' and n.text ~ 'Jo Lane'), 1,
  'the sender is told in the app');
set local role service_role;
select throws_ok($$select public.signing_complete((select a from fx), pg_temp.signer((select id from r1), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from r1), 1))), 'typed', 'Jo Lane', null, null, null, null,
                                                  date_trunc('second', now()), null, null)$$,
  'SG003', null, 'the new person must agree to electronic records themselves');
-- the 4th hand-off of one place is refused [A]
select pg_temp.hand(pg_temp.signer((select id from r1), 1), 'Kim Park', 'kim@example.com', 'Kim signs', 'tok-h2');
select pg_temp.hand(pg_temp.signer((select id from r1), 1), 'Lou Diaz', 'lou@example.com', 'Lou signs', 'tok-h3');
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r1), 1), 'Max Roe', 'max@example.com', 'Max signs', 'tok-h4')$$, 'SG016', null,
  'a place is handed on at most 3 times');
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r1), 1), 'Lou Diaz', 'jo@example.com', 'back to Jo', 'tok-h5')$$, 'SG016', null,
  '... whoever it would go to');
reset role;

-- ---------------------------------------------------------------- the sender replaces a signer

select pg_temp.as((select s from fx));
create temp table r2 as select pg_temp.send(2, (select cs from fx),
  '[{"position": 1, "role": "Client", "signer": "contact"}, {"position": 2, "role": "Owner", "signer": {"name": "Bo Boss", "email": "bo@example.com"}}]') as id;
grant select on r2 to authenticated, service_role;
select pg_temp.as((select s2 from fx));
select throws_ok($$select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r2), 2), 'Cy Dale', 'cy@example.com', 'Bo left')$$,
  'CR007', null, 'staff who did not send it cannot replace a signer');
select pg_temp.as((select s from fx), 'aal1');
select throws_ok($$select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r2), 2), 'Cy Dale', 'cy@example.com', 'Bo left')$$,
  '42501', null, 'it needs MFA');
select pg_temp.as((select s from fx));
select throws_ok($$select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r2), 2), 'Ann', 'ann@EXAMPLE.com', 'x')$$,
  'SG015', null, 'not to someone already on the request');
select is((select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r2), 2), 'Cy Dale', 'cy@example.com', 'Bo left the company') ->> 'current'),
  'false', 'the sender replaces signer 2, who waits for their turn');
reset role;
select is((select concat_ws('|', name, email, status, token_hash is null, expires_at is null) from signing_signers where id = pg_temp.signer((select id from r2), 2)),
  'Cy Dale|cy@example.com|waiting|t|t', 'a waiting signer is replaced with no link: theirs comes when their turn does');
select is((select concat_ws('|', detail ->> 'from_name', detail ->> 'to_name', detail ->> 'by', detail ->> 'by_name', detail ->> 'reason')
           from signing_events where signer_id = pg_temp.signer((select id from r2), 2) and kind = 'handed_off'),
  'Bo Boss|Cy Dale|sender|Sam Staff|Bo left the company', 'the event names the member who replaced them');
select is((select actor_user_id::text from audit_log where action = 'signing.signer_replaced'), '44444444-4444-4444-4444-444444444444',
  'audited with the member as actor');
select pg_temp.as((select m from fx));
select is((select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r2), 1), 'Di Fox', 'di@example.com', 'Ann asked us') ->> 'current'),
  'true', 'an owner replaces the signer whose turn it is');
reset role;
select is((select concat_ws('|', name, contact_id, status, token_hash is not null, token_hash = pg_temp.tok('tok-2')) from signing_signers where id = pg_temp.signer((select id from r2), 1)),
  'Di Fox|sent|t|f', 'their old link died; a link nobody holds waits for the server to issue Di''s');
select is((select string_agg(kind, ',' order by id) from signing_events where signer_id = pg_temp.signer((select id from r2), 1)),
  'sent,handed_off,sent', 'a handed_off event and the new link''s sent event');
-- the server issues Di's link; Di signs; then a signed signer cannot be replaced
set local role service_role;
select public.signing_issue_token((select a from fx), pg_temp.signer((select id from r2), 1), (select x.email from public.signing_signers x where x.id = (pg_temp.signer((select id from r2), 1))), pg_temp.tok('tok-di'), now() + interval '30 days');
select public.signing_consent((select a from fx), pg_temp.signer((select id from r2), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from r2), 1))), 2, sha256('disclosure'::bytea), null, null);
select public.signing_complete((select a from fx), pg_temp.signer((select id from r2), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from r2), 1))), 'typed', 'Di Fox', null, null, null, null, date_trunc('second', now()), null,
                               pg_temp.tok('tok-cy'));
reset role;
select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r2), 1), 'Ed Moe', 'ed@example.com', 'x')$$,
  'SG005', null, 'a signer who signed cannot be replaced');
select is((select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r2), 2), 'Ed Moe', 'ed@example.com', 'Cy is away') ->> 'current'),
  'true', 'signer 2 now has their turn and is replaced with a new link');
reset role;
select is((select count(*)::int from signing_signers where token_hash = pg_temp.tok('tok-cy')), 0, 'Cy''s link died');
select pg_temp.as((select m from fx));
select public.signing_void((select a from fx), (select id from r2), 'done');
select throws_ok($$select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r2), 2), 'Fay Ng', 'fay@example.com', 'x')$$,
  'SG005', null, 'nothing is replaced on a voided request');

-- ---------------------------------------------------------------- partner documents (Task 94c) refuse a hand-off

create temp table r3 as select pg_temp.send(3, (select ca from fx)) as id;
grant select on r3 to authenticated, service_role;
reset role;
insert into partner_programs (client_id, name) select a, 'Program' from fx;
insert into partners (client_id, code, name, kind, agreement_request_id) select a, 'P-0001', 'Lakeshore', 'iso', (select id from r3) from fx;
set local role service_role;
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r3), 1), 'Jo Lane', 'jo@example.com', 'Jo signs', 'tok-p')$$, 'SG014', null,
  'a partner''s own document cannot be handed on');
reset role;
select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r3), 1), 'Jo Lane', 'jo@example.com', 'x')$$,
  'SG014', null, '... nor its signer replaced');
reset role;
-- a superseded partner document is still one: it came from one of the program's templates
update partners set agreement_request_id = null;
insert into signing_templates (client_id, name, title, document_id, original_sha256, page_count, roles)
  select a, 'Partner agreement', 'Partner agreement', ca, sha256('orig'::bytea), 2, '[{"position": 1, "role": "Partner", "signer": "contact"}]' from fx;
update partner_programs set agreement_template_id = (select id from signing_templates);
update signing_requests set template_id = (select id from signing_templates) where id = (select id from r3);
set local role service_role;
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r3), 1), 'Jo Lane', 'jo@example.com', 'Jo signs', 'tok-p')$$, 'SG014', null,
  'a request from the program''s agreement template is a partner document too');
reset role;

-- ---------------------------------------------------------------- not in turn, not open

select pg_temp.as((select m from fx));
create temp table r4 as select pg_temp.send(4, (select ca from fx),
  '[{"position": 1, "role": "Client", "signer": "contact"}, {"position": 2, "role": "Owner", "signer": {"name": "Gil Fry", "email": "gil@example.com"}}]') as id;
grant select on r4 to authenticated, service_role;
reset role;
set local role service_role;
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r4), 2), 'Hal Ito', 'hal@example.com', 'x', 'tok-q')$$, 'SG009', null,
  'a signer whose turn has not come cannot hand it on');
reset role;
update signing_signers set expires_at = now() - interval '1 minute' where id = pg_temp.signer((select id from r4), 1);
set local role service_role;
select throws_ok($$select pg_temp.hand(pg_temp.signer((select id from r4), 1), 'Hal Ito', 'hal@example.com', 'x', 'tok-q')$$, 'SG005', null,
  'an expired link cannot hand it on');
reset role;
select is((select count(*)::int from pg_constraint where conname = 'signing_events_kind_check' and pg_get_constraintdef(oid) ~ 'handed_off'), 1,
  'handed_off is an event kind');

select * from finish();
rollback;
