begin;
create extension if not exists pgtap with schema extensions;
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(45);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- ES-2a fix round 2 (EN996): N1 the portal's lockout survives a token switch; N2 the certificate's address is the code's; I1 the code goes on
-- a closed day, and a typed demo client's is shown on screen; N4, client_restore and the portal's link lock (by their bodies). Fixtures
-- (superuser; rolled back): owner M (aal2) of agency 1; client F (funding): Dee (dee@example.test), an open deal and a live portal link
-- (own hash 'own-Dee', a second token 'own-Dee-2' staff issued an hour ago); client D, a typed demo client with the same.
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'mia@example.com');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/New_York', 'funding', now() - interval '400 days' from agencies a, (values ('F'), ('D')) v (n);
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Plumbing', 'plumbing' from clients where name = 'D';
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select p.client_id, p.id, 'new_application', 'New', 1, 'open' from pipelines p;
insert into contacts (client_id, first_name, last_name, email) select c.id, 'Dee', c.name, 'dee-' || lower(c.name) || '@example.test' from clients c;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, 'Dee-file' from contacts k join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || c.name, 'UTF8')), now() + interval '14 days', now() - interval '1 hour', 'online_application'
  from opportunities o join clients c on c.id = o.client_id;
insert into private.document_link_tokens (client_id, link_id, token_hash, expires_at, reason, created_at)
  select l.client_id, l.id, sha256(convert_to('own-' || c.name || '-2', 'UTF8')), now() + interval '14 days', 'staff', now() - interval '1 hour'
  from document_links l join clients c on c.id = l.client_id;
insert into document_requests (client_id, link_id, kind, position, title) select client_id, id, 'application', 1, 'Review and sign your application' from document_links;

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'D') as d,
       (select id from document_links where client_id = (select id from clients where name = 'F')) as link,
       (select id from document_links where client_id = (select id from clients where name = 'D')) as dlink,
       '11111111-1111-1111-1111-111111111111'::uuid as m;
grant select on fx to authenticated, service_role;

create function pg_temp.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.state(p_client bigint, p_token text, p_session text default 'browser-1') returns jsonb language sql as $$
  select public.link_identity_state(p_client, pg_temp.h(p_token), pg_temp.h(p_session))
$$;
create function pg_temp.code(p_client bigint, p_token text, p_code text) returns jsonb language sql as $$
  select public.link_code_message_begin(p_client, pg_temp.h(p_token), '\x00112233445566778899aabbccddeeff', pg_temp.h(p_code), 'Your code', 'Your code is [code]')
$$;
create function pg_temp.try(p_client bigint, p_token text, p_code text, p_session text default 'browser-1') returns text language sql as $$
  select public.link_identity_try(p_client, pg_temp.h(p_token), pg_temp.h(p_code), pg_temp.h(p_session), '203.0.113.9', 'Browser')
$$;
create function pg_temp.sign(p_client bigint, p_token text, p_doc bigint, p_answers text, p_session text default 'browser-1') returns jsonb language sql as $$
  select public.link_application_sign(p_client, pg_temp.h(p_token), p_doc, pg_temp.h(p_answers), 2, null, pg_temp.h(p_session))
$$;
-- the staff's own upload of the composed PDF, as vault_document_begin and _complete leave it
create function pg_temp.upload() returns bigint language sql security definer as $$
  insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select fx.f, o.contact_id, o.id, 'contract', 'contract-9.pdf', 'application/pdf', 1000, 'stored', 'staff', fx.m, fx.f || '/' || gen_random_uuid()
  from fx join public.opportunities o on o.client_id = fx.f
  returning id
$$;
create function pg_temp.fresh_minute() returns void language sql security definer as $$
  update private.link_identities set code_sent_at = now() - interval '2 minutes'
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- N1: tries, the lock and the codes count are the link's

set local role service_role;
select is((pg_temp.code((select f from fx), 'own-F', '123456') ->> 'go')::boolean, true, 'a code on token 1');
select is(pg_temp.code((select f from fx), 'own-F-2', '123457'), '{"go": false, "reason": "TOO_SOON"}'::jsonb,
  'token 2 a moment later: still one a minute for the link');
select is(pg_temp.try((select f from fx), 'own-F-2', '123456'), 'no_code', 'token 1''s live code is not token 2''s');
select is((pg_temp.state((select f from fx), 'own-F') ->> 'code_live')::boolean, false, '... and the switch took it from token 1 (one live code)');
select pg_temp.fresh_minute();
select is((pg_temp.code((select f from fx), 'own-F', '222222') ->> 'go')::boolean, true, 'a new code on token 1 a minute later');
select pg_temp.try((select f from fx), 'own-F', '999999') from generate_series(1, 4);
select is(pg_temp.try((select f from fx), 'own-F', '999999'), 'locked', 'the 5th wrong code locks the code step');
select is(pg_temp.state((select f from fx), 'own-F-2') - 'email',
  '{"passed": false, "locked": true, "code_live": false, "demo": false, "salt": null, "tries_left": 0}'::jsonb,
  'another live token of the link reads locked, with no tries left');
select is(pg_temp.try((select f from fx), 'own-F-2', '222222'), 'locked', 'the probe: lock token 1, try token 2, still locked');
select pg_temp.fresh_minute();
select is(pg_temp.code((select f from fx), 'own-F-2', '333333'), '{"go": false, "reason": "LOCKED"}'::jsonb, '... and no code goes on token 2');
reset role;
-- fix round 3 (G1): the lock time is the link's floor; the tries and the codes count start again only for a token issued after it
select is((select tries::int || ':' || codes_sent::int || ':' || (locked_at is not null)::text from private.link_identities where link_id = (select link from fx)),
  '0:0:true', 'the lock is kept as the link''s floor; tries and codes start again only for a token issued after it');

-- ---------------------------------------------------------------- G1: the lock is never cleared; only a token issued after the floor starts fresh

-- staff send a new link: token 3, issued after the lock (clock_timestamp: the lock is stamped with the real time, not the transaction's)
insert into private.document_link_tokens (client_id, link_id, token_hash, expires_at, reason, created_at)
  select f, link, pg_temp.h('own-F-3'), now() + interval '14 days', 'staff', clock_timestamp() from fx;
set local role service_role;
select is((pg_temp.state((select f from fx), 'own-F-3') - 'email'),
  '{"passed": false, "locked": false, "code_live": false, "demo": false, "salt": null, "tries_left": 5}'::jsonb, 'token 3, issued after the lock, starts fresh');
select is((pg_temp.code((select f from fx), 'own-F-3', '444444') ->> 'go')::boolean, true, '... and its code goes');
select is((pg_temp.state((select f from fx), 'own-F') ->> 'locked')::boolean, true, 'token 1 (the link''s own, issued before the lock) is still locked');
select is(pg_temp.try((select f from fx), 'own-F', '444444'), 'locked', '... and even token 3''s code does not pass on it');
select is((pg_temp.state((select f from fx), 'own-F-2') ->> 'locked')::boolean, true, 'token 2 (issued before the lock) is still locked');
-- a routine client message mints a token (client-messages.ts: link_token_add, reason email): it unlocks none of the old ones
select lives_ok($$select public.link_token_add((select f from fx), (select link from fx), pg_temp.h('own-F-4'), 'email')$$, 'a client message mints its token');
select is((select string_agg(t || ':' || (pg_temp.state((select f from fx), t) ->> 'locked'), ',' order by t) from unnest(array['own-F', 'own-F-2']) t),
  'own-F:true,own-F-2:true', '... and tokens 1 and 2 stay locked');
-- then token 3 locks too: the floor rises to the latest lock, so tokens 1 and 3 (and every one issued before) answer locked
select pg_temp.try((select f from fx), 'own-F-3', '999999') from generate_series(1, 4);
select is(pg_temp.try((select f from fx), 'own-F-3', '999999'), 'locked', 'token 3''s 5th wrong code locks it');
select is((select string_agg(t || ':' || (pg_temp.state((select f from fx), t) ->> 'locked'), ',' order by t) from unnest(array['own-F', 'own-F-3', 'own-F-4']) t),
  'own-F:true,own-F-3:true,own-F-4:true', 'tokens 1 and 3 are both locked, and the message''s token issued before this lock too');
reset role;
-- the link's own token issued again after the lock (as link issuing sets it) starts fresh
select set_config('trifecta.link_token', (select link from fx)::text, true); -- document_link_issue_token's marker
update document_links set token_hash = pg_temp.h('own-F-new'), issued_at = clock_timestamp() where id = (select link from fx);
set local role service_role;
select is((pg_temp.state((select f from fx), 'own-F-new') ->> 'locked')::boolean, false, 'the link''s own token issued after the lock starts fresh');
select is((pg_temp.state((select f from fx), 'own-F-3') ->> 'locked')::boolean, true, '... and token 3 stays locked');
reset role;
-- a fresh token for the rest of this file
insert into private.document_link_tokens (client_id, link_id, token_hash, expires_at, reason, created_at)
  select f, link, pg_temp.h('own-F-5'), now() + interval '14 days', 'staff', clock_timestamp() from fx;

-- ---------------------------------------------------------------- I1: a closed day sends the code the client asked for

insert into client_closed_days (client_id, starts_on, ends_on, label)
  select f, (now() at time zone 'America/New_York')::date - 1, (now() at time zone 'America/New_York')::date + 1, 'Holiday' from fx;
select isnt(private.closed_until((select f from fx), now()), null, 'the client is closed today');
select pg_temp.fresh_minute();
set local role service_role;
create temp table c1 as select pg_temp.code((select f from fx), 'own-F-5', '555555') as out;
grant select on c1 to authenticated, service_role;
reset role;
select is((select (out ->> 'go') || ':' || (out ->> 'to') from c1), 'true:dee-f@example.test', 'on a closed day the code still goes (send anyway)');
select is((select code_email || ':' || code_demo::text from private.link_identities where link_id = (select link from fx)), 'dee-f@example.test:false',
  'N2: the identity row keeps the address the code went to');

-- ---------------------------------------------------------------- N2: the pass and the certificate's address are the code's

-- staff emailed the application to Dee's old address; Dee's address changed since; the code went to the new one; the portal reuses the request
select pg_temp.as((select m from fx));
create temp table staff as select (public.funding_application_send((select f from fx), (select id from opportunities where client_id = (select f from fx)),
                                                                   pg_temp.upload(), pg_temp.h('answers v1'), 2, now() + interval '30 days 1 minute') ->> 'request_id')::bigint as id;
grant select on staff to authenticated, service_role;
reset role;
select is((select email from signing_signers where request_id = (select id from staff)), 'dee-f@example.test', 'staff''s send went to the address of then');
update contacts set email = 'dee.new@example.test' where client_id = (select f from fx);
select pg_temp.fresh_minute();
set local role service_role;
create temp table c2 as select pg_temp.code((select f from fx), 'own-F-5', '666666') as out;
grant select on c2 to authenticated, service_role;
select is((select out ->> 'to' from c2), 'dee.new@example.test', 'the code goes to the contact''s address now');
select is(pg_temp.try((select f from fx), 'own-F-5', '666666'), 'passed', 'the code passes');
create temp table s1 as select pg_temp.sign((select f from fx), 'own-F-5', null, 'answers v1') as out;
grant select on s1 to authenticated, service_role;
reset role;
select is((select (out ->> 'reused')::text from s1), 'true', 'the portal reuses staff''s request');
select is((select email || ':' || (detail ? 'demo')::text from signing_events where signer_id = ((select out from s1) ->> 'signer_id')::bigint and kind = 'identity_passed'),
  'dee.new@example.test:false', 'the pass names the address the code went to, not the one staff''s send used');

-- ---------------------------------------------------------------- I1: a typed demo client sees its code on screen

-- C608: a typed demo client counts only in Trifecta's own agency (platform_settings.own_agency_id); agency 1 is ours from here on
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
set local role service_role;
create temp table c3 as select pg_temp.code((select d from fx), 'own-D', '777777') as out;
grant select on c3 to authenticated, service_role;
reset role;
select is((select out from c3), '{"go": false, "demo": true, "reason": "DEMO_CLIENT"}'::jsonb, 'a demo client: no email, the code is shown');
select is((select count(*)::int from messages where client_id = (select d from fx)), 0, '... and no message is made');
select is((select string_agg(action, ',') from audit_log where client_id = (select d from fx) and action like 'link.%'), 'link.code_shown', '... audited as shown');
set local role service_role;
select is((pg_temp.state((select d from fx), 'own-D') - 'email' - 'salt'),
  '{"passed": false, "locked": false, "code_live": true, "demo": true, "tries_left": 5}'::jsonb, 'the page reads a live demo code');
select is((pg_temp.state((select f from fx), 'own-F-5') ->> 'demo')::boolean, false, 'a real client''s live code is never a demo one');
select is(pg_temp.try((select d from fx), 'own-D', '777777'), 'passed', 'the shown code passes');
reset role;
select is((select passed_demo::text || ':' || passed_email from private.link_identities where link_id = (select dlink from fx)), 'true:dee-d@example.test',
  '... and the pass keeps that it was a demo code');

-- ---------------------------------------------------------------- N4, client_restore, the portal's link lock (by their bodies)

select cmp_ok(strpos((select prosrc from pg_proc where proname = 'signing_event_note'), 'interval ''1 hour'''), '<',
  strpos((select prosrc from pg_proc where proname = 'signing_event_note'), 'signing_mutex_signer'), 'N4: the hour check comes before the request lock');
select is((select prosrc ~ 'signing_mutex' or prosrc !~ 'for update skip locked' from pg_proc where proname = 'client_restore'), false,
  'client_restore takes no request lock and skips a signer row a step holds');
select is((select string_agg(proname, ',' order by proname) from pg_proc
           where proname in ('link_application_sign', 'link_fee_agreement_sign', 'link_application_text')
             and strpos(prosrc, 'link_identity_passed') between 1 and strpos(prosrc, 'pg_advisory_xact_lock')),
  'link_application_sign,link_application_text,link_fee_agreement_sign', 'P1: the three portal definers read the pass, without a lock, before any lock');
select is((select strpos(prosrc, 'document_link:') between 1 and strpos(prosrc, 'for update') from pg_proc where proname = 'owner_link_ask'), true,
  'owner_link_ask takes the link''s lock before the deal''s');
select is((select string_agg(proname, ',' order by proname) from pg_proc
           where proname in ('link_application_sign', 'link_fee_agreement_sign', 'link_application_text')
             and strpos(prosrc, 'document_link:') between 1 and strpos(prosrc, 'signing_mutex')),
  'link_application_sign,link_application_text,link_fee_agreement_sign', 'the three portal definers take the link''s lock before the request''s');

-- ---------------------------------------------------------------- grants and helpers kept

select is((select string_agg(f || ':' || r, ',' order by f, r)
           from unnest(array['public.link_identity_state(bigint, bytea, bytea)', 'public.link_identity_try(bigint, bytea, bytea, bytea, text, text)',
                             'public.link_code_message_begin(bigint, bytea, bytea, bytea, text, text)',
                             'public.signing_code_message_begin(bigint, bigint, bytea, bytea, bytea, text, text)',
                             'public.signing_identity_try(bigint, bigint, bytea, bytea, bytea, text, text)',
                             'public.signing_identity_state(bigint, bigint, bytea, bytea)',
                             'public.signing_event_note(bigint, bigint, bytea, text, text, text, text, uuid)',
                             'public.link_application_sign(bigint, bytea, bigint, bytea, integer, bytea, bytea)',
                             'public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, integer, bytea)',
                             'public.link_application_text(bigint, bytea, bigint, text[], bytea)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute') <> (r = 'service_role')),
  null, 'the re-created definers stay the service role''s only');
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.client_restore(bigint)', 'execute'), ',' order by r) from unnest(array['anon', 'authenticated']) r),
  'anon:false,authenticated:true', 'client_restore stays a member''s');
select is((select string_agg(p.oid::regprocedure::text || ':' || r, ', ') from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
             and p.proname in ('link_identity_fresh', 'link_identity_record')),
  null, 'the private helpers are no API role''s');
select is((select count(*)::int from pg_proc where proname = 'link_identity_record'), 1, 'one link_identity_record (the old one dropped)');

select * from finish();
rollback;
