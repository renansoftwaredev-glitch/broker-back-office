begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- ES-2a fix round 4b (EN1003): a client of the demo agency (agencies.is_demo) gets the portal's code on screen, as a typed demo client
-- does; our own agency's client and an outside client are emailed theirs. Fixtures (superuser; rolled back): agency 'outside' with client
-- F, our own agency 'own' (platform_settings.own_agency_id) with client O and the typed demo client D (C608: a typed demo client counts in
-- our own agency only; c608_demo_own_agency.test.sql has an outside one), the demo agency 'demo' with client X; each a funding client with
-- Dee, a deal and a live portal link (hash 'own-<client>').
insert into agencies (name, is_demo) values ('outside', false), ('own', false), ('demo', true);
update private.platform_settings set own_agency_id = (select id from agencies where name = 'own');
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/New_York', 'funding', now() - interval '400 days'
  from (values ('F', 'outside'), ('D', 'own'), ('O', 'own'), ('X', 'demo')) v (n, agency) join agencies a on a.name = v.agency;
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Plumbing', 'plumbing' from clients where name = 'D';
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select p.client_id, p.id, 'new_application', 'New', 1, 'open' from pipelines p;
insert into contacts (client_id, first_name, last_name, email) select c.id, 'Dee', c.name, 'dee-' || lower(c.name) || '@example.test' from clients c;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, 'Dee-file' from contacts k join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || c.name, 'UTF8')), now() + interval '14 days', now() - interval '1 hour', 'online_application'
  from opportunities o join clients c on c.id = o.client_id;
insert into document_requests (client_id, link_id, kind, position, title) select client_id, id, 'application', 1, 'Review and sign your application' from document_links;

create function pg_temp.c(p_name text) returns bigint language sql stable security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create function pg_temp.code(p_name text, p_code text) returns jsonb language sql as $$
  select public.link_code_message_begin(pg_temp.c(p_name), pg_temp.h('own-' || p_name), '\x00112233445566778899aabbccddeeff', pg_temp.h(p_code), 'Your code', 'Your code is [code]')
$$;
create function pg_temp.state(p_name text) returns jsonb language sql as $$
  select public.link_identity_state(pg_temp.c(p_name), pg_temp.h('own-' || p_name), pg_temp.h('browser-1'))
$$;
create function pg_temp.try(p_name text, p_code text) returns text language sql as $$
  select public.link_identity_try(pg_temp.c(p_name), pg_temp.h('own-' || p_name), pg_temp.h(p_code), pg_temp.h('browser-1'), '203.0.113.9', 'Browser')
$$;
grant execute on all functions in schema pg_temp to service_role;

-- ---------------------------------------------------------------- the one test, and who can set its input

select is((select string_agg(name || ':' || public.client_code_shown(id), ',' order by name) from clients), 'D:true,F:false,O:false,X:true',
  'the code is shown for a typed demo client and the demo agency''s, never for our own agency''s or an outside client');
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.client_code_shown(bigint)', 'execute'), ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  'anon:false,authenticated:false,service_role:true', 'client_code_shown is the server''s (service role) only');
select is((select string_agg(r || ':' || p, ',') from unnest(array['anon', 'authenticated']) r, unnest(array['INSERT', 'UPDATE']) p
           where has_column_privilege(r, 'public.agencies', 'is_demo', p)),
  null, 'no API member role can insert or update agencies.is_demo');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'agencies' and cmd <> 'SELECT'), 0,
  'agencies has no write policy');
select is((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p
           where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosrc ~* '(update\s+(public\.)?agencies|insert\s+into\s+(public\.)?agencies)[^;]*is_demo'),
  null, 'no function writes agencies.is_demo');
select is((select string_agg(proname, ',' order by proname) from pg_proc
           where proname in ('link_code_message_begin', 'signing_code_message_begin') and prosrc ~ 'public\.client_code_shown\(p_client_id\)' and prosrc !~ 'demo_prospects'),
  'link_code_message_begin,signing_code_message_begin', 'both code-begin definers decide with client_code_shown');

-- ---------------------------------------------------------------- the demo agency's client: the code on screen

set local role service_role;
create temp table x1 as select pg_temp.code('X', '777777') as out;
reset role;
select is((select out from x1), '{"go": false, "demo": true, "reason": "DEMO_CLIENT"}'::jsonb, 'the demo agency''s client: no email, the code is shown');
select is((select count(*)::int from messages where client_id = pg_temp.c('X')), 0, '... and no message is made');
select is((select string_agg(action, ',') from audit_log where client_id = pg_temp.c('X') and action like 'link.%'), 'link.code_shown', '... audited as shown');
set local role service_role;
select is((pg_temp.state('X') - 'email' - 'salt'),
  '{"passed": false, "locked": false, "code_live": true, "demo": true, "tries_left": 5}'::jsonb, 'the page reads a live demo code');
select is(pg_temp.try('X', '777777'), 'passed', 'the shown code passes');
reset role;
select is((select passed_demo from private.link_identities where client_id = pg_temp.c('X')), true, '... and the pass keeps that it was a demo code (the certificate''s line)');

-- ---------------------------------------------------------------- a typed demo client: unchanged

set local role service_role;
create temp table d1 as select pg_temp.code('D', '888888') as out;
reset role;
select is((select out from d1), '{"go": false, "demo": true, "reason": "DEMO_CLIENT"}'::jsonb, 'a typed demo client: shown, as before');

-- ---------------------------------------------------------------- our own agency's client and an outside client: emailed, never shown

set local role service_role;
create temp table o1 as select pg_temp.code('O', '111111') as out;
create temp table f1 as select pg_temp.code('F', '222222') as out;
create temp table st as select n, pg_temp.state(n) as st from unnest(array['O', 'F']) n; -- after the codes (a statement of its own)
reset role;
select is((select (out ->> 'go')::boolean and out ? 'message_id' and out ->> 'to' = 'dee-o@example.test' and not out ? 'demo' from o1), true,
  'our own agency''s client: the code is emailed');
select is((select (st - 'email' - 'salt') ->> 'demo' || ':' || (st ->> 'code_live') from st where n = 'O'), 'false:true', '... and its live code is never a demo one');
select is((select (out ->> 'go')::boolean and out ? 'message_id' and out ->> 'to' = 'dee-f@example.test' and not out ? 'demo' from f1), true,
  'an outside client: the code is emailed');
select is((select (st - 'email' - 'salt') ->> 'demo' || ':' || (st ->> 'code_live') from st where n = 'F'), 'false:true', '... and its live code is never a demo one');

-- ---------------------------------------------------------------- C607: the page reads which kind of code passed

set local role service_role;
select is((pg_temp.state('X') ->> 'passed') || ':' || (pg_temp.state('X') ->> 'passed_demo'), 'true:true', 'after a demo pass, the page reads that the code was a demo one');
create temp table o2 as select pg_temp.try('O', '111111') as t; -- a statement of its own, before the state is read
select is((select t from o2) || ':' || (pg_temp.state('O') ->> 'passed') || ':' || (pg_temp.state('O') ? 'passed_demo')::text, 'passed:true:false',
  'after an emailed code passes, it reads no such thing');
reset role;

select * from finish();
rollback;
