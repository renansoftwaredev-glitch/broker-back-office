begin;
create extension if not exists pgtap with schema extensions;
select plan(39);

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

-- Task F1-2f (portal reads 2; funding spec §12, §13.2, §13.4, §13.5; EN702, C441): the exact text the applicant signs on the portal's
-- step 5 is kept at sign time (link_application_text, before any signature) and given back by link_portal_view under `applications`, so
-- What you signed can offer View on the application's card. Fixtures (superuser; rolled back at the end): agency 1 with owner M. Client F
-- (funding) has the business funding pipeline and these contacts, each with an open deal and a live portal link asking the application
-- (own hash 'own-<file>'):
--   dee: signs in this file through the portal's own steps (link_application_sign, then the text kept, then signed); she has a second
--        file (Dee2) with its own link and request;
--   ann: another applicant who signed with her own text (none of it is Dee's to read);
--   kim: an application signed before this task (no text kept), and a second one whose signer is not her (never listed).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, 'F', 'America/New_York', 'funding', now() - interval '400 days' from agencies a;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, 'new_application', 'New Application', 1, 'open' from pipelines p;
insert into contacts (client_id, first_name, last_name, email)
  select c.id, v.f, 'Test', lower(v.f) || '@example.test' from clients c, (values ('Dee'), ('Ann'), ('Kim')) v (f);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, k.first_name || '-file' from contacts k
  join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name) -- Dee's second funding file, with its own link
  select k.client_id, p.id, s.id, k.id, 'Dee2-file' from contacts k
  join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id where k.first_name = 'Dee';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || o.name, 'UTF8')), now() + interval '14 days', now(), 'online_application'
  from opportunities o;
insert into document_requests (client_id, link_id, kind, position, title)
  select l.client_id, l.id, 'application', 1, 'Review and sign your application' from document_links l;

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from contacts where first_name = 'Ann') as ann;
grant select on fx to service_role;

create function pg_temp.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
-- an application request made through the portal's own steps (the document begun, then the request), as the sign route makes it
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
create function pg_temp.request(p_file text, p_answers text) returns bigint language sql as $$
  select (public.link_application_sign((select f from fx), pg_temp.h('own-' || p_file),
            (select id from public.link_application_document_begin((select f from fx), pg_temp.h('own-' || p_file), 1000, '\x01', 'v1')),
            sha256(convert_to(p_answers, 'UTF8')), 2, null, pg_temp.passed((select f from fx), pg_temp.h('own-' || p_file))) ->> 'request_id')::bigint
$$;
create function pg_temp.keep(p_file text, p_request bigint, p_lines text[], p_client bigint default null) returns void language sql as $$
  -- ES-2a fix round 3 (P1): with the browser's pass, which the definer reads before any lock
  select public.link_application_text(coalesce(p_client, (select f from fx)), pg_temp.h('own-' || p_file), p_request, p_lines,
                                      pg_temp.passed(coalesce(p_client, (select f from fx)), pg_temp.h('own-' || p_file)))
$$;
create function pg_temp.view(p_file text) returns jsonb language sql as $$
  select public.link_portal_view((select f from fx), pg_temp.h('own-' || p_file))
$$;
grant execute on all functions in schema pg_temp to service_role;
-- the signature as signing_complete leaves it (superuser): the signer and the request signed
create function pg_temp.signed(p_request bigint, p_at timestamptz) returns void language sql as $$
  update public.signing_signers set status = 'signed', signed_name = 'Test', method = 'typed', signed_at = p_at where request_id = p_request;
  update public.signing_requests set status = 'signed', signed_at = p_at, signed_document_id = original_document_id, signed_sha256 = sha256('s'::bytea)
  where id = p_request;
$$;

set local role service_role;
create temp table rq as
select pg_temp.request('Dee-file', 'dee answers') as dee, pg_temp.request('Ann-file', 'ann answers') as ann,
       pg_temp.request('Kim-file', 'kim answers') as kim, pg_temp.request('Kim-file', 'kim answers 2') as kim2,
       pg_temp.request('Dee2-file', 'dee second file') as dee_other;
reset role;
grant select on rq to service_role;

-- ---------------------------------------------------------------- the table and the definer: no API role writes or reads the text

select is((select string_agg(r || ':' || p, ',') from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p
           where has_table_privilege(r, 'private.funding_application_texts', p)),
  null, 'the kept text is no API role''s, the service role included: only its definer writes it and link_portal_view reads it');
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.link_application_text(bigint, bytea, bigint, text[], bytea)', 'execute'), ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  'anon:false,authenticated:false,service_role:true', 'the definer is the service role''s only');
select is((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p
           where p.proname = 'link_application_text' and not (p.prosecdef and p.proconfig = array['search_path=""'])),
  null, 'a definer with an empty search_path');
select is((select string_agg(p.oid::regprocedure::text || ':' || r, ', ') from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and p.proname = 'funding_application_text_frozen' and has_function_privilege(r, p.oid, 'execute')),
  null, 'the trigger that freezes a signed text is no API role''s');

-- ---------------------------------------------------------------- refusals: nothing is written

set local role service_role;
select throws_ok($$select pg_temp.keep('Dee-file', (select dee from rq), array['x'], (select f from fx) + 1000)$$, '22023', 'link not found',
  'another client''s id with this token is not found');
select throws_ok($$select pg_temp.keep('Never-file', (select dee from rq), array['x'])$$, '22023', 'link not found', 'a hash never issued is not found');
select throws_ok($$select pg_temp.keep('Dee-file', (select ann from rq), array['x'])$$, '22023', 'not this link''s application to sign',
  'another applicant''s request is not this link''s');
select throws_ok($$select pg_temp.keep('Dee-file', (select dee_other from rq), array['x'])$$, '22023', 'not this link''s application to sign',
  'nor is the same applicant''s request on another file');
select throws_ok($$select pg_temp.keep('Dee-file', null, array['x'])$$, '22023', 'not this link''s application to sign', 'nor is no request');
select throws_ok($$select pg_temp.keep('Dee-file', (select dee from rq), array[]::text[])$$, '22023', 'not a text', 'an empty text is refused');
select throws_ok($$select pg_temp.keep('Dee-file', (select dee from rq), array['Legal name: Dee LLC', null])$$, '22023', 'not a text', 'so is a missing line');
select throws_ok($$select pg_temp.keep('Dee-file', (select dee from rq), array['Legal name: Dee' || chr(7) || ' LLC'])$$, '22023', 'not a text',
  'and a control character');
select throws_ok($$select pg_temp.keep('Dee-file', (select dee from rq), array['SSN: 123-45-6789'])$$, 'CR020', null,
  '§13.4: an identity number is never kept (only the last 4 the document prints)');
select throws_ok($$select pg_temp.keep('Dee-file', (select dee from rq), array['Card 4111 1111 1111 1111'])$$, 'CR020', null, 'nor a card number');
create temp table rq2 as select pg_temp.request('Dee-file', 'dee answers, an older try') as old;
reset role;
update signing_signers set status = 'expired' where request_id = (select old from rq2);
update signing_requests set status = 'expired' where id = (select old from rq2);
set local role service_role;
select throws_ok($$select pg_temp.keep('Dee-file', (select old from rq2), array['x'])$$, '22023', 'not this link''s application to sign',
  'nor is a request of this link no longer open (expired)');
reset role;
select is((select count(*)::int from private.funding_application_texts), 0, 'the refusals kept nothing');

-- ---------------------------------------------------------------- kept before the signature, replaced while unsigned, frozen once signed

set local role service_role;
select lives_ok($$select pg_temp.keep('Dee-file', (select dee from rq), array['Business funding application', 'EIN: on file, ending 1234', 'first try'])$$,
  'the route keeps the text of the request it is about to sign');
select lives_ok($$select pg_temp.keep('Dee-file', (select dee from rq), array['Business funding application', 'EIN: on file, ending 1234', 'What this means'])$$,
  'a later try of the same unsigned request (reused) keeps that try''s text');
select lives_ok($$select pg_temp.keep('Ann-file', (select ann from rq), array['Ann''s application'])$$, 'Ann keeps hers on her own link');
reset role;
select is((select array_agg(request_id || ':' || array_to_string(lines, '|') order by request_id) from private.funding_application_texts),
  (select array[dee || ':Business funding application|EIN: on file, ending 1234|What this means', ann || ':Ann''s application'] from rq),
  'one text per request, the newest try''s');
select is((select t.original_sha256 = r.original_sha256 and t.client_id = r.client_id from private.funding_application_texts t
           join signing_requests r on r.id = t.request_id where t.request_id = (select dee from rq)),
  true, 'tied to its request and the SHA-256 of the PDF signed');

select pg_temp.signed((select dee from rq), now() - interval '2 hours');
select pg_temp.signed((select ann from rq), now() - interval '3 hours');
select pg_temp.signed((select kim from rq), now() - interval '5 days'); -- signed before this task: nothing kept
update signing_signers set contact_id = null where request_id = (select kim2 from rq); -- its signer is not Kim (as a deleted contact leaves it)
select pg_temp.signed((select kim2 from rq), now() - interval '1 day');

set local role service_role;
select throws_ok($$select pg_temp.keep('Dee-file', (select dee from rq), array['changed after'])$$, '22023', 'already signed',
  'once signed the definer keeps nothing more');
reset role;
select throws_ok($$update private.funding_application_texts set lines = array['changed after'] where request_id = (select dee from rq)$$,
  '22023', 'a signed application''s text never changes', 'and no writer changes it after, whoever it is');
select throws_ok($$update private.funding_application_texts set request_id = (select kim from rq) where request_id = (select ann from rq)$$,
  '22023', 'a signed application''s text never changes', 'nor moves it to another request');

-- ---------------------------------------------------------------- link_portal_view: each signed application with its text, or null

set local role service_role;
select is(pg_temp.view('Dee-file') -> 'applications',
  (select jsonb_build_array(jsonb_build_object('request_id', dee, 'signed_at', now() - interval '2 hours',
                                               'text', jsonb_build_array('Business funding application', 'EIN: on file, ending 1234', 'What this means')))
   from rq),
  '(b) the signed application with the exact text kept at sign');
select is(pg_temp.view('Kim-file') -> 'applications',
  (select jsonb_build_array(jsonb_build_object('request_id', kim, 'signed_at', now() - interval '5 days', 'text', null)) from rq),
  '(b) a signature from before this task has no text (no View); a request someone else signed is not listed');
select is(pg_temp.view('Ann-file') -> 'applications' -> 0 -> 'text', '["Ann''s application"]'::jsonb, 'Ann reads her own text');
select is((select count(*)::int from jsonb_array_elements(pg_temp.view('Dee-file') -> 'applications') a where a::text ~ 'Ann'), 0,
  'and none of it reaches Dee''s link');
select is(pg_temp.view('Dee-file') -> 'file' ->> 'signed_at', (pg_temp.view('Dee-file') -> 'applications' -> 0 ->> 'signed_at'),
  'the card''s date is the file''s signed date');
reset role;
-- a deal staff gave to another contact shows that contact's link nothing of it
update opportunities set contact_id = (select ann from fx) where name = 'Kim-file';
set local role service_role;
select is(pg_temp.view('Kim-file') -> 'applications', '[]'::jsonb, 'only while the deal is still the link contact''s');
select is(public.link_portal_view((select f from fx), pg_temp.h('own-Never')), null, 'a dead link reads nothing');
reset role;

-- ---------------------------------------------------------------- C452: null leaves a choice as it is
-- Ann agreed to marketing email (staff, a day ago) and holds the texts and calls boxes from step 1 on her link. Her step 2 is open; then she
-- opts out of marketing email elsewhere (the unsubscribe link writes a revoked row, a minute ago); then step 2 saves its preferences with
-- the email question it never asked left as null, and unticks texts. The opt-out stands: nothing grants marketing email again.
insert into consents (client_id, contact_id, channel, purpose, status, source, evidence, captured_at)
  select f, ann, 'email', 'marketing', 'granted', 'staff', 'staff note', now() - interval '1 day' from fx;
insert into private.funding_intake_held_consents (client_id, contact_id, link_id, channel, purpose, evidence, created_at)
  select l.client_id, l.contact_id, l.id, v.ch, v.pu, 'online application form v1', now() - interval '2 hours'
  from document_links l, (values ('sms', 'transactional'), ('voice', 'marketing')) v (ch, pu) where l.token_hash = pg_temp.h('own-Ann-file');
insert into consents (client_id, contact_id, channel, purpose, status, source, evidence, captured_at)
  select f, ann, 'email', 'marketing', 'revoked', 'unsubscribe', 'unsubscribe link', now() - interval '1 minute' from fx;
create function pg_temp.newest(p_channel text, p_purpose text) returns text language sql as $$
  select string_agg(status || ':' || source, ',' order by captured_at desc, id desc) from consents
  where contact_id = (select ann from fx) and channel = p_channel and purpose = p_purpose
$$;

set local role service_role;
select lives_ok($$select public.link_preferences_set((select f from fx), pg_temp.h('own-Ann-file'), null, false)$$,
  'C452: the save takes null for a question left as it is');
reset role;
select is(pg_temp.newest('email', 'marketing'), 'revoked:unsubscribe,granted:staff', 'the opt-out made after the page loaded stands: no new marketing grant');
select is(pg_temp.newest('sms', 'transactional') || '|' || coalesce(pg_temp.newest('voice', 'marketing'), 'none'), 'revoked:portal|none',
  'the answered question is written; the calls box goes with the email answer, so it is left as it is too');
set local role service_role;
select lives_ok($$select public.link_preferences_set((select f from fx), pg_temp.h('own-Ann-file'), null, null)$$, 'both null: nothing to change');
select lives_ok($$select public.link_preferences_set((select f from fx), pg_temp.h('own-Ann-file'), true, null)$$, 'a yes asked for is still written');
reset role;
select is(pg_temp.newest('email', 'marketing') || '|' || pg_temp.newest('sms', 'transactional'), 'granted:portal,revoked:unsubscribe,granted:staff|revoked:portal',
  'only the answered question moves; both null wrote nothing');
-- and a null never reads as a no: the marketing email just agreed stays agreed when only texts are answered
set local role service_role;
select lives_ok($$select public.link_preferences_set((select f from fx), pg_temp.h('own-Ann-file'), null, true)$$, 'texts answered, email left as it is');
reset role;
select is(split_part(pg_temp.newest('email', 'marketing'), ',', 1) || '|' || split_part(pg_temp.newest('sms', 'transactional'), ',', 1), 'granted:portal|granted:portal',
  'a question left null is never written as a no');

select * from finish();
rollback;
