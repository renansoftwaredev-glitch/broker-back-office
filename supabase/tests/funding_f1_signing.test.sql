begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(81);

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

-- Task F1-2d (funding spec §12, §14.4, §18.2's F1-2d part, §21; I12, M8, M11, M13, R2): application signing. Fixtures (superuser; rolled
-- back at the end): agency 1 with owner M (aal2). Client F (funding) has the business funding pipeline and these contacts, each with an
-- open deal and a live portal link (own hash 'own-<name>', issued now):
--   dee (dee@example.test): the link asks for the application (the signature step);
--   ann (ann@example.test): the link asks for the secure details only;
--   ida: the link asks for the application but was turned off; eve: the application asked, the link's own hash 14 days old (expired);
--   cal: the application asked on a live link, the deal closed (Did not finish);
--   gus, zed and hoa: as dee (fix round 1: a signer who is not the contact, a signed copy after the close, a deleted contact, a portal
--   request staff never sent).
-- Client H (hvac) has hal with a deal and a link that asks for an application (a funding-only step on another pack).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/New_York', v.p, now() - interval '400 days' from agencies a, (values ('F', 'funding'), ('H', 'hvac')) v (n, p);
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind from pipelines p, (values ('new_application', 1, 'open'), ('did_not_finish', 15, 'lost')) v (k, pos, kind);
insert into contacts (client_id, first_name, last_name, email)
  select c.id, v.f, 'Test', lower(v.f) || '@example.test' from clients c
  join (values ('F', 'Dee'), ('F', 'Ann'), ('F', 'Ida'), ('F', 'Eve'), ('F', 'Cal'), ('F', 'Gus'), ('F', 'Zed'), ('F', 'Hoa'), ('H', 'Hal')) v (c, f) on v.c = c.name;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, k.first_name || '-file' from contacts k
  join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id and s.key = 'new_application';
update opportunities set stage_id = (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where s.key = 'did_not_finish' and p.client_id = opportunities.client_id),
  status = 'lost', closed_at = now() where name = 'Cal-file';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source, revoked_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || o.name, 'UTF8')), now() + interval '14 days',
         now() - case o.name when 'Eve-file' then interval '15 days' else interval '0' end, 'online_application',
         case o.name when 'Ida-file' then now() end
  from opportunities o;
insert into document_requests (client_id, link_id, kind, position, title)
  select l.client_id, l.id, case when o.name = 'Ann-file' then 'details' else 'application' end, 1, 'Review and sign your application'
  from document_links l join opportunities o on o.id = l.opportunity_id;

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'H') as hc,
       (select id from contacts where first_name = 'Dee') as dee, (select id from opportunities where name = 'Dee-file') as dee_deal,
       (select id from document_links where token_hash = sha256('own-Dee-file'::bytea)) as dee_link,
       '11111111-1111-1111-1111-111111111111'::uuid as m;
grant select on fx to authenticated, service_role;

create function pg_temp.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
-- a member's session (aal2, as signing_create needs)
create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- the portal's steps as the sign route takes them, for the link with own hash 'own-<file>'
create function pg_temp.begin(p_file text, p_client bigint default null) returns bigint language sql as $$
  select id from public.link_application_document_begin(coalesce(p_client, (select f from fx)), pg_temp.h('own-' || p_file), 1000, '\x01', 'v1')
$$;
-- ES-2a fix round 1 (item 1): the portal signs only for a browser that passed the emailed code on that link token; this marks the token's
-- link passed for the browser 'browser' and gives that browser's session hash
create function pg_temp.passed(p_client bigint, p_token bytea) returns bytea language sql security definer as $$
  insert into private.link_identities (link_id, client_id, link_hash, session_hash, session_expires_at, passed_at)
  select l.id, l.client_id, p_token, sha256('browser'::bytea), now() + interval '1 hour', now() from private.document_link_by_token(p_client, p_token) l where l.id is not null
  on conflict (link_id) do update set link_hash = excluded.link_hash, session_hash = excluded.session_hash, session_expires_at = excluded.session_expires_at,
    passed_at = excluded.passed_at;
  select sha256('browser'::bytea)
$$;
grant execute on function pg_temp.passed(bigint, bytea) to authenticated, service_role;
create function pg_temp.sign(p_file text, p_doc bigint, p_answers text, p_client bigint default null) returns jsonb language sql as $$
  select public.link_application_sign(coalesce(p_client, (select f from fx)), pg_temp.h('own-' || p_file), p_doc, sha256(convert_to(p_answers, 'UTF8')), 2, null,
                                    pg_temp.passed(coalesce(p_client, (select f from fx)), pg_temp.h('own-' || p_file)))
$$;
-- the staff's own fresh upload of the composed PDF, as vault_document_begin and _complete leave it
create function pg_temp.upload() returns bigint language sql security definer as $$
  insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select f, dee, dee_deal, 'contract', 'contract-9.pdf', 'application/pdf', 1000, 'stored', 'staff', m, f || '/' || gen_random_uuid() from fx
  returning id
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- the column, grants and definers

select throws_ok($$insert into signing_requests (client_id, title, source, original_document_id, original_sha256, page_count, purpose)
                   select f, 'X', 'text', pg_temp.upload(), sha256('x'::bytea), 1, 'contract' from fx$$,
  '23514', null, 'purpose is null or funding_application');
select is((select string_agg(f || ':' || r || ':' || has_function_privilege(r, f, 'execute'), ',' order by f, r)
           from unnest(array['public.link_application_sign(bigint, bytea, bigint, bytea, integer, bytea, bytea)',
                             'public.link_application_document_begin(bigint, bytea, integer, bytea, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute') <> (r = 'service_role')),
  null, 'the portal''s two signing definers are the service role''s only');
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.funding_application_send(bigint, bigint, bigint, bytea, integer, timestamptz, bytea)', 'execute'), ',' order by r)
           from unnest(array['anon', 'authenticated']) r),
  'anon:false,authenticated:true', 'the staff send is members'' (never anon)');
select is((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p
           where p.proname in ('link_application_sign', 'link_application_document_begin', 'funding_application_send')
             and not (p.prosecdef and p.proconfig = array['search_path=""'])),
  null, 'each is a definer with an empty search_path');
select is((select string_agg(p.oid::regprocedure::text || ':' || r, ', ') from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
             and p.proname in ('funding_application_request', 'link_application_check', 'vault_application_document', 'signing_application_done',
                               'document_requests_one_record', 'vault_documents_retain', 'vault_deal_retain')),
  null, 'the private helpers and triggers are no API role''s');

-- ---------------------------------------------------------------- refusals: nothing is written

set local role service_role;
select throws_ok($$select pg_temp.sign('Dee-file', null, 'v1', (select hc from fx))$$, '22023', 'link not found', 'another client''s link is not found');
select throws_ok($$select pg_temp.sign('Hal-file', null, 'v1', (select hc from fx))$$, '22023', 'not a funding file', 'a link of a client on another pack is refused');
select throws_ok($$select pg_temp.sign('Ida-file', null, 'v1')$$, '22023', 'link not found', 'a turned-off link is refused');
select throws_ok($$select pg_temp.sign('Eve-file', null, 'v1')$$, '22023', 'link not found', 'an expired link is refused');
select throws_ok($$select pg_temp.sign('Ann-file', null, 'v1')$$, '22023', 'no application to sign', 'a link that asks for no application is refused');
select throws_ok($$select pg_temp.sign('Cal-file', null, 'v1')$$, '22023', 'no open file', 'a closed file is refused');
select throws_ok($$select pg_temp.begin('Ann-file')$$, '22023', 'no application to sign', 'and no document is begun for it');
select throws_ok($$select pg_temp.begin('Ida-file')$$, '22023', 'link not found', 'nor for a turned-off link');
select throws_ok($$select public.link_application_sign((select f from fx), pg_temp.h('own-Dee-file'), null, '\x01', 2)$$,
  '22023', null, 'a SHA-256 is 32 bytes');
reset role;
select is((select count(*)::int from signing_requests) + (select count(*)::int from vault_documents where class = 'contract' and source = 'signing'), 0,
  'the refusals left no request and no document');

-- ---------------------------------------------------------------- hash first, then the document, then the request (bar a)

set local role service_role;
select is(pg_temp.sign('Dee-file', null, 'answers v1') -> 'request_id', 'null'::jsonb, 'hash first: with nothing to reuse the definer asks for the document');
reset role;
select is((select count(*)::int from signing_requests), 0, '... and writes nothing');
set local role service_role;
create temp table d1 as select pg_temp.begin('Dee-file') as doc;
grant select on d1 to authenticated, service_role;
reset role;
select is((select status || ':' || class || ':' || source || ':' || (opportunity_id = (select dee_deal from fx)) || ':' || (contact_id = (select dee from fx))
           from vault_documents where id = (select doc from d1)),
  'pending:contract:signing:true:true', 'the document begun is a pending contract on the deal and its contact');
select is((select count(*)::int from private.vault_secrets s where s.document_id = (select doc from d1)), 1, '... with its key');
set local role service_role;
create temp table s1 as select pg_temp.sign('Dee-file', (select doc from d1), 'answers v1') as out;
grant select on s1 to authenticated, service_role;
reset role;
select is((select (out ->> 'reused')::boolean from s1), false, 'a new request is made');
select is((select r.purpose || ':' || r.title || ':' || r.contact_id || ':' || r.opportunity_id || ':' || r.original_document_id || ':' || r.remind_every_days
           from signing_requests r where r.id = (select (out ->> 'request_id')::bigint from s1)),
  (select 'funding_application:Business funding application:' || dee || ':' || dee_deal || ':' || (select doc from d1) || ':0' from fx),
  'on the deal, the contact signs, purpose set in the insert (M13), no reminders');
select is((select s.contact_id || ':' || s.email || ':' || s.position from signing_signers s where s.id = (select (out ->> 'signer_id')::bigint from s1)),
  (select dee || ':dee@example.test:1' from fx), 'the signer is always the link''s contact (EN662)');
select is((select out ->> 'email' from s1), 'dee@example.test', 'the route is told the address signing_issue_token checks');
select is((select status from vault_documents where id = (select doc from d1)), 'stored', 'the document is stored with the request');
select is((select string_agg(e.kind || ':' || coalesce(e.email, '-'), ',' order by e.id) from signing_events e where e.signer_id = (select (out ->> 'signer_id')::bigint from s1)),
  'portal:-,identity_passed:dee@example.test', 'the first event is the portal''s, naming no email (m8); then the code the browser passed (ES-2a fix 1)');
select is((select count(*)::int from messages) + (select count(*)::int from client_messages), 0, 'no invite email is queued');
select is((select count(*)::int from audit_log where action = 'signing.sent' and object_id = (select out ->> 'request_id' from s1)), 1, 'one audit row');

-- the same answers again: the unsigned request is reused, and no document is begun
set local role service_role;
create temp table s2 as select pg_temp.sign('Dee-file', null, 'answers v1') as out;
grant select on s2 to authenticated, service_role;
reset role;
select is((select (out ->> 'request_id') || ':' || (out ->> 'signer_id') || ':' || (out ->> 'reused') from s2),
  (select (out ->> 'request_id') || ':' || (out ->> 'signer_id') || ':true' from s1), 'the same SHA-256 reuses the unsigned request');
-- a document begun before the reuse was found is left pending, on no request, for the route to remove
set local role service_role;
create temp table d2 as select pg_temp.begin('Dee-file') as doc;
grant select on d2 to authenticated, service_role;
select is((pg_temp.sign('Dee-file', (select doc from d2), 'answers v1') ->> 'reused')::boolean, true, 'a reuse found after the document was begun still reuses');
reset role;
select is((select status from vault_documents where id = (select doc from d2)) || ':' || (select count(*) from signing_requests where (select doc from d2) in (original_document_id, signed_document_id)),
  'pending:0', '... and leaves the duplicate pending and unused');
-- other answers make another request: nothing to reuse, so the document is asked for
set local role service_role;
select is(pg_temp.sign('Dee-file', null, 'answers v2') -> 'request_id', 'null'::jsonb, 'other answers reuse nothing: the document is asked for');
reset role;
-- other answers make another request; a document of another deal or already used is refused
set local role service_role;
select throws_ok($$select pg_temp.sign('Dee-file', (select doc from d1), 'answers v2')$$, '22023', 'not a document begun for this link', 'a document already on a request is refused');
reset role;
update vault_documents set opportunity_id = (select id from opportunities where name = 'Ann-file') where id = (select doc from d2);
set local role service_role;
select throws_ok($$select pg_temp.sign('Dee-file', (select doc from d2), 'answers v2')$$, '22023', 'not a document begun for this link', 'so is one on another deal');
reset role;
update vault_documents set opportunity_id = (select dee_deal from fx), contact_id = (select id from contacts where first_name = 'Ann') where id = (select doc from d2);
set local role service_role;
select throws_ok($$select pg_temp.sign('Dee-file', (select doc from d2), 'answers v2')$$, '22023', 'not a document begun for this link', 'and one on another contact');
reset role;

-- ---------------------------------------------------------------- the signer token (R2) and signing's own steps (I12)

set local role service_role;
select throws_ok($$select public.signing_issue_token((select f from fx), (select (out ->> 'signer_id')::bigint from s1), 'dee@example.test', pg_temp.h('tok-15m'), now() + interval '15 minutes')$$,
  '22023', null, 'R2: a 15-minute signer token is refused by the real signing_issue_token');
select lives_ok($$select public.signing_issue_token((select f from fx), (select (out ->> 'signer_id')::bigint from s1), 'dee@example.test', pg_temp.h('tok-portal'), now() + interval '1 day 1 minute')$$,
  'R2: the 1-day token is accepted');
select throws_ok($$select public.signing_complete((select f from fx), (select (out ->> 'signer_id')::bigint from s1), pg_temp.h('tok-portal'), 'typed', 'Dee Test',
                                                  null, null, '203.0.113.9', 'pgTAP', now())$$,
  'SG003', null, 'no signature without the e-records box (signing''s consent)');
select lives_ok($$select public.signing_consent((select f from fx), (select (out ->> 'signer_id')::bigint from s1), pg_temp.h('tok-portal'), 2, sha256('disclosure'::bytea), '203.0.113.9', 'pgTAP')$$,
  'the e-records box is signing''s consent');
create temp table signed_copy as
  select id from public.signing_document_begin((select f from fx), (select (out ->> 'signer_id')::bigint from s1), pg_temp.h('tok-portal'), 2000, '\x01', 'v1', 'application/pdf');
grant select on signed_copy to authenticated, service_role;
select lives_ok($$select public.signing_complete((select f from fx), (select (out ->> 'signer_id')::bigint from s1), pg_temp.h('tok-portal'), 'typed', 'Dee Test',
                                                 (select id from signed_copy), sha256('signed'::bytea), '203.0.113.9', 'pgTAP', now())$$,
  'and the signature through the server''s signer token');
reset role;
select is((select string_agg(e.kind || coalesce(':' || (e.detail ->> 'disclosure_version'), ''), ',' order by e.id) from signing_events e where e.signer_id = (select (out ->> 'signer_id')::bigint from s1)),
  'portal,identity_passed,viewed,consented:2,signed', 'the events: the portal, viewed, consent with the disclosure version, signed');
select is((select status from signing_requests where id = (select (out ->> 'request_id')::bigint from s1)), 'signed', 'the request is signed');
select is((select string_agg(status, ',') from document_requests where link_id = (select dee_link from fx) and kind = 'application'), 'done',
  'the link''s application request ends done');
select is((select count(*)::int from messages) + (select count(*)::int from client_messages), 0, 'still no invite email');
set local role service_role;
select throws_ok($$select pg_temp.sign('Dee-file', null, 'answers v1')$$, '22023', 'already signed', 'a signed application is refused');
select throws_ok($$select pg_temp.begin('Dee-file')$$, '22023', 'already signed', '... and no document is begun for it');
select throws_ok($$select public.link_application_answers((select f from fx), pg_temp.h('own-Dee-file'), 3, '{"business_purpose": true}')$$,
  '22023', null, 'and the answers are refused after it');
reset role;

-- ---------------------------------------------------------------- the staff send (bar e), and M8: the portal's reuse ends its emailed link

update document_requests set status = 'needed' where link_id = (select dee_link from fx) and kind = 'application'; -- a new round of answers
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select f, dee, dee_deal, 'contract', 'contract-7.pdf', 'application/pdf', 1000, 'stored', 'staff', null, f || '/' || gen_random_uuid() from fx;
select pg_temp.as((select m from fx));
create temp table staff as select (public.funding_application_send((select f from fx), (select dee_deal from fx), pg_temp.upload(), sha256('answers v3'::bytea), 2,
                                                                   now() + interval '30 days 1 minute') ->> 'request_id')::bigint as id;
grant select on staff to authenticated, service_role;
reset role;
select is((select purpose || ':' || remind_every_days || ':' || (sent_by = (select m from fx)) from signing_requests where id = (select id from staff)), 'funding_application:3:true',
  'the staff send makes the same kind of request, purpose in the insert');
select is((select string_agg(e.kind || ':' || e.email, ',') from signing_events e join signing_signers s on s.id = e.signer_id where s.request_id = (select id from staff)),
  'sent:dee@example.test', 'its first event is signing''s sent, naming the email the link goes to');
select pg_temp.as((select m from fx));
select is(public.funding_application_send((select f from fx), (select dee_deal from fx), null, sha256('answers v3'::bytea), 2, now() + interval '30 days 1 minute'),
  jsonb_build_object('request_id', (select id from staff), 'reused', true), 'M2: the same answers again reuse the unsigned request (hash first: nothing stored)');
select throws_ok($$select public.funding_application_send((select f from fx), (select id from opportunities where name = 'Hal-file'), pg_temp.upload(), sha256('x'::bytea), 2, now() + interval '30 days 1 minute')$$,
  '22023', null, 'a deal of another client is refused');
select throws_ok($$select public.funding_application_send((select f from fx), (select dee_deal from fx), (select doc from d1), sha256('x'::bytea), 2, now() + interval '30 days 1 minute')$$,
  'SG002', null, 'a document that is not the member''s own fresh upload is refused, as signing_create refuses it');
select throws_ok($$select public.funding_application_send((select f from fx), (select dee_deal from fx), (select id from vault_documents where file_name = 'contract-7.pdf'), sha256('x'::bytea), 2, now() + interval '30 days 1 minute')$$,
  'SG002', null, '... nor another person''s upload that no request uses');
select set_config('request.jwt.claims', json_build_object('sub', (select m from fx), 'session_id', (select m from fx), 'aal', 'aal1')::text, true);
select throws_ok($$select public.funding_application_send((select f from fx), (select dee_deal from fx), pg_temp.upload(), sha256('x'::bytea), 2, now() + interval '30 days 1 minute')$$,
  '42501', null, 'MFA first, as signing_create');
reset role;
set local role service_role;
select lives_ok($$select public.signing_issue_token((select f from fx), (select id from signing_signers where request_id = (select id from staff)), 'dee@example.test', pg_temp.h('tok-emailed'), now() + interval '30 days')$$,
  'staff''s emailed link is issued');
reset role;
update signing_signers set expires_at = now() - interval '1 minute' where request_id = (select id from staff); -- past its date, before the hourly expiry ran
set local role service_role;
select is(pg_temp.sign('Dee-file', null, 'answers v3') -> 'request_id', 'null'::jsonb, 'M1: a request whose link has expired is not reused');
reset role;
update signing_signers set expires_at = now() + interval '30 days' where request_id = (select id from staff);
set local role service_role;
create temp table s3 as select pg_temp.sign('Dee-file', null, 'answers v3') as out;
grant select on s3 to authenticated, service_role;
select is((select (out ->> 'request_id')::bigint from s3), (select id from staff), 'the portal reuses the staff''s unsigned request of the same answers');
select lives_ok($$select public.signing_issue_token((select f from fx), (select (out ->> 'signer_id')::bigint from s3), 'dee@example.test', pg_temp.h('tok-portal-2'), now() + interval '1 day 1 minute')$$,
  'the new signer hash replaces it');
select throws_ok($$select public.signing_viewed((select f from fx), (select (out ->> 'signer_id')::bigint from s3), pg_temp.h('tok-emailed'), null, null)$$,
  'SG005', null, 'M8: the emailed link stops working');
select lives_ok($$select public.signing_viewed((select f from fx), (select (out ->> 'signer_id')::bigint from s3), pg_temp.h('tok-portal-2'), null, null)$$,
  'and the portal''s works');
reset role;

-- M2: other answers sent by staff: a new request, and the older unsigned one voided through signing_void (its link stops)
select pg_temp.as((select m from fx));
create temp table staff2 as select public.funding_application_send((select f from fx), (select dee_deal from fx), pg_temp.upload(), sha256('answers v4'::bytea), 2,
                                                                   now() + interval '30 days 1 minute') as out;
grant select on staff2 to authenticated, service_role;
reset role;
select is((select (out -> 'voided') || jsonb_build_array((out ->> 'reused')::boolean) from staff2), jsonb_build_array((select id from staff), false),
  'M2: other answers make a new request and name the older unsigned one voided');
select is((select r.status || ':' || coalesce(encode(s.token_hash, 'hex'), 'no link') from signing_requests r join signing_signers s on s.request_id = r.id where r.id = (select id from staff)),
  'voided:no link', '... voided as signing_void does it: its link stops');

-- R1 (EN678): a staff member who is neither the older request's sender nor an owner or admin: signing_void refuses them (CR007) inside the
-- send, so the whole send is refused: no new request remains and the older one stays live
insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222');
insert into agency_members (agency_id, user_id, role) select id, '22222222-2222-2222-2222-222222222222', 'staff' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '22222222-2222-2222-2222-222222222222' from clients where name = 'F';
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select f, dee, dee_deal, 'contract', 'contract-11.pdf', 'application/pdf', 1000, 'stored', 'staff', '22222222-2222-2222-2222-222222222222', f || '/' || gen_random_uuid() from fx;
select pg_temp.as('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.funding_application_send((select f from fx), (select dee_deal from fx), (select id from vault_documents where file_name = 'contract-11.pdf'),
                                                          sha256('answers v5'::bytea), 2, now() + interval '30 days 1 minute')$$,
  'CR007', null, 'R1: an older request the member may not void refuses the whole send');
reset role;
select is((select count(*) from signing_requests where original_document_id = (select id from vault_documents where file_name = 'contract-11.pdf')) || ':' ||
          (select status from signing_requests where id = (select (out ->> 'request_id')::bigint from staff2)),
  '0:sent', 'R1: ... no new request remains, and the older one is not voided');

-- ---------------------------------------------------------------- I1: the applicant signs their own application

set local role service_role;
select lives_ok($$select public.signing_issue_token((select f from fx), (select id from signing_signers where request_id = (select (out ->> 'request_id')::bigint from staff2)), 'dee@example.test', pg_temp.h('tok-v4'), now() + interval '30 days')$$,
  'the new request''s link is issued');
select throws_ok($$select public.signing_hand_off((select f from fx), (select id from signing_signers where request_id = (select (out ->> 'request_id')::bigint from staff2)), pg_temp.h('tok-v4'),
                                                  'Bo Keeper', 'bo@example.test', 'My bookkeeper signs these', pg_temp.h('tok-bo'), null, null)$$,
  'SG020', null, 'I1: the applicant cannot hand the application to someone else');
reset role;
select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_replace_signer((select f from fx), (select id from signing_signers where request_id = (select (out ->> 'request_id')::bigint from staff2)),
                                                        'Bo Keeper', 'bo@example.test', 'The bookkeeper signs')$$,
  'SG020', null, 'I1: nor can the sender replace the applicant');
create temp table zed as select (public.funding_application_send((select f from fx), (select id from opportunities where name = 'Zed-file'), pg_temp.upload(), sha256('zed'::bytea), 2,
                                                                 now() + interval '30 days 1 minute') ->> 'request_id')::bigint as id;
grant select on zed to authenticated, service_role;
reset role;
delete from opportunities where name = 'Zed-file';
select lives_ok($$delete from contacts where first_name = 'Zed'$$, 'I1: a deleted contact still deletes (the signer keeps the address, the contact goes)');

-- the signer who signs is not the request's contact (a place emptied with the address kept): the link's step stays open; and a copy signed
-- after its deal closed gets its date at once (M6)
set local role service_role;
create temp table dg as select pg_temp.begin('Gus-file') as doc;
grant select on dg to authenticated, service_role;
create temp table sg as select pg_temp.sign('Gus-file', (select doc from dg), 'gus answers') as out;
grant select on sg to authenticated, service_role;
select lives_ok($$select public.signing_issue_token((select f from fx), (select (out ->> 'signer_id')::bigint from sg), 'gus@example.test', pg_temp.h('tok-gus'), now() + interval '1 day 1 minute')$$,
  'Gus''s signer token is issued');
reset role;
update signing_signers set contact_id = null where id = (select (out ->> 'signer_id')::bigint from sg);
update opportunities set stage_id = (select id from pipeline_stages where client_id = (select f from fx) and key = 'did_not_finish'), status = 'lost',
  closed_at = '2026-11-05 12:00+00' where name = 'Gus-file';
set local role service_role;
select public.signing_consent((select f from fx), (select (out ->> 'signer_id')::bigint from sg), pg_temp.h('tok-gus'), 2, sha256('disclosure'::bytea), null, null);
create temp table gus_copy as
  select id from public.signing_document_begin((select f from fx), (select (out ->> 'signer_id')::bigint from sg), pg_temp.h('tok-gus'), 2000, '\x01', 'v1', 'application/pdf');
grant select on gus_copy to authenticated, service_role;
select public.signing_complete((select f from fx), (select (out ->> 'signer_id')::bigint from sg), pg_temp.h('tok-gus'), 'typed', 'Gus Test',
                               (select id from gus_copy), sha256('gus signed'::bytea), null, null, now());
reset role;
select is((select r.status from document_requests r join document_links l on l.id = r.link_id join opportunities o on o.id = l.opportunity_id
           where o.name = 'Gus-file' and r.kind = 'application'), 'needed', 'I1: a signature by someone who is not the contact does not end the application');
select is((select retain_until from vault_documents where id = (select id from gus_copy)), (current_date + interval '2 years')::date,
  'M6: a copy signed after its deal closed is kept until the close (or receipt) + 2 years at once');

-- M2: the staff send reuses only what staff sent: a portal request left unsigned (emailed to nobody) is not sent on as staff's
set local role service_role;
create temp table dh as select pg_temp.begin('Hoa-file') as doc;
grant select on dh to authenticated, service_role;
select pg_temp.sign('Hoa-file', (select doc from dh), 'hoa answers');
reset role;
select pg_temp.as((select m from fx));
select is(public.funding_application_send((select f from fx), (select id from opportunities where name = 'Hoa-file'), null, sha256('hoa answers'::bytea), 2,
                                          now() + interval '30 days 1 minute') -> 'request_id', 'null'::jsonb,
  'M2: a portal request staff never sent is not reused by the staff send');
reset role;

-- ---------------------------------------------------------------- retention on close (M11)

-- received a month before the close, so the close is the later basis; an ordinary contract on the same deal keeps signing's rule (no date)
update vault_documents set received_on = '2026-10-01' where id in ((select doc from d1), (select id from signed_copy));
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path, received_on)
  select f, dee, dee_deal, 'contract', 'contract-8.pdf', 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid(), '2026-10-01' from fx;
select is((select string_agg(coalesce(retain_until::text, '-'), ',') from vault_documents where id in ((select doc from d1), (select id from signed_copy))),
  '-,-', 'no date while the deal is open');
update opportunities set stage_id = (select id from pipeline_stages where client_id = (select f from fx) and key = 'did_not_finish'), status = 'lost',
  closed_at = '2026-11-02 12:00+00' where id = (select dee_deal from fx);
select is((select string_agg(retain_until::text, ',') from vault_documents where id in ((select doc from d1), (select id from signed_copy))),
  '2028-11-02,2028-11-02', 'M11: the original and the signed copy are kept until the close + 2 years');
select is((select retain_until from vault_documents where file_name = 'contract-8.pdf'), null, 'another contract on the deal keeps no date');
-- a later date is never shortened: by a close on another day, by a reopen, or by the document's own recompute
update vault_documents set retain_until = '2040-01-01' where id = (select doc from d1);
update opportunities set closed_at = '2026-11-03 12:00+00' where id = (select dee_deal from fx);
select is((select string_agg(retain_until::text, ',' order by id) from vault_documents where id in ((select doc from d1), (select id from signed_copy))),
  '2040-01-01,2028-11-03', 'a later date is never shortened; an earlier one moves to the new close');
update opportunities set stage_id = (select id from pipeline_stages where client_id = (select f from fx) and key = 'new_application'), status = 'open', closed_at = null
  where id = (select dee_deal from fx);
select is((select string_agg(coalesce(retain_until::text, '-'), ',') from vault_documents where id in ((select doc from d1), (select id from signed_copy))),
  '-,-', 'I2: a deal in use again clears the dates, as identity documents');
update vault_documents set retain_until = '2040-01-01' where id = (select doc from d1); -- a date left from before
update vault_documents set received_on = '2026-10-02' where id = (select doc from d1);
select is((select retain_until from vault_documents where id = (select doc from d1)), null, 'I2: and the document''s own recompute keeps none while the deal is open');
update opportunities set stage_id = (select id from pipeline_stages where client_id = (select f from fx) and key = 'did_not_finish'), status = 'lost',
  closed_at = '2026-11-04 12:00+00' where id = (select dee_deal from fx);
select is((select retain_until from vault_documents where id = (select doc from d1)), '2028-11-04'::date, 'the next close sets the date again');

-- ---------------------------------------------------------------- e-records (bar h)

insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select f, 'e_records', 'E-records', 'E-records body', sha256('E-records body'::bytea), m from fx;
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id)
                   select f, dee_link, 'authorization', 9, 'E-records', 'e_records', (select id from authorization_texts where kind = 'e_records') from fx$$,
  '22023', null, 'a link that carries an application asks no separate e-records consent (signing''s consent is the record)');
select lives_ok($$insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id)
                  select l.client_id, l.id, 'authorization', 9, 'E-records', 'e_records', (select id from authorization_texts where kind = 'e_records')
                  from document_links l where l.opportunity_id = (select id from opportunities where name = 'Ann-file')$$,
  'a link with no application still asks it, as today');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title)
                   select l.client_id, l.id, 'application', 10, 'Review and sign your application'
                   from document_links l where l.opportunity_id = (select id from opportunities where name = 'Ann-file')$$,
  '22023', null, 'and no application is added to a link still asking it');

select * from finish();
rollback;
