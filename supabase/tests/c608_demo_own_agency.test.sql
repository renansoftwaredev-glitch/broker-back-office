begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions), as in demo_line.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(17);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- C608 (EN1005, EN1006; security check F1 of ES-2a fix round 4b): a typed demo prospect is our own agency's only
-- (private.platform_settings.own_agency_id, as private.is_trifecta_account reads it), and nobody's while it is unset. demo_prospect_save
-- refuses any other agency's owner; public.client_code_shown counts a demo_prospects row only for our own agency; the demo agency's clients
-- are unchanged. And the knowledge re-read's claim names each page's client pack, so the re-read checks a bare figure only on funding.
-- Fixtures (superuser; rolled back): U owns 'outside', W owns 'own' (own_agency_id), 'demo' is the demo agency.
--   outside: F (marked as Trifecta's own, no prospect), D (marked, a demo_prospects row from before C608), H (hvac, a page due)
--   own: O and P (marked, prospects saved below), G (funding, a page due)
--   demo: X
-- F, D, O and X are funding clients with Dee, a deal and a live portal link (hash 'own-<client>'), as in es_2a_fix_4b.test.sql.
insert into auth.users (id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
insert into agencies (name, is_demo) values ('outside', false), ('own', false), ('demo', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a
  join (values ('outside', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), ('own', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')) v (n, u) on v.n = a.name;
update private.platform_settings set own_agency_id = (select id from agencies where name = 'own');
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/New_York', v.pack, now() - interval '400 days'
  from (values ('F', 'outside', 'funding'), ('D', 'outside', 'funding'), ('H', 'outside', 'hvac'), ('O', 'own', 'funding'), ('P', 'own', 'plumbing'),
               ('G', 'own', 'funding'), ('X', 'demo', 'funding')) v (n, agency, pack) join agencies a on a.name = v.agency;
insert into client_plans (client_id, internal) select id, true from clients where name in ('F', 'D', 'O', 'P');
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Plumbing', 'plumbing' from clients where name = 'D';
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name in ('F', 'D', 'O', 'X');
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select p.client_id, p.id, 'new_application', 'New', 1, 'open' from pipelines p;
insert into contacts (client_id, first_name, last_name, email) select c.id, 'Dee', c.name, 'dee-' || lower(c.name) || '@example.test' from clients c where c.name in ('F', 'D', 'O', 'X');
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, 'Dee-file' from contacts k join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || c.name, 'UTF8')), now() + interval '14 days', now() - interval '1 hour', 'online_application'
  from opportunities o join clients c on c.id = o.client_id;
insert into document_requests (client_id, link_id, kind, position, title) select client_id, id, 'application', 1, 'Review and sign your application' from document_links;
insert into receptionist_knowledge (client_id, kind, title, body, source_url, refresh, status, fetched_at, checked_at)
  select id, 'page', 'Old', 'Old text.', 'https://example.test/' || name, 'weekly', 'active', now() - interval '30 days', now() - interval '30 days'
  from clients where name in ('H', 'G');

create function pg_temp.c(p_name text) returns bigint language sql stable security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create function pg_temp.as_owner(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"aal2","role":"authenticated"}', p_user, p_user), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.save(p_name text) returns bigint language sql as $$
  select public.demo_prospect_save(pg_temp.c(p_name), 'Comfort Air', '+16105551234', 'https://comfortair.example.com', 'hvac', 'Allentown, PA', 8900,
                                   'diagnostic', array['no heat'], '+16105559876', 'America/New_York', null);
$$;
create function pg_temp.shown() returns text language sql stable as $$
  select string_agg(name || ':' || public.client_code_shown(id), ',' order by name) from public.clients where name in ('D', 'F', 'O', 'X')
$$;
create function pg_temp.code(p_name text, p_code text) returns jsonb language sql as $$
  select public.link_code_message_begin(pg_temp.c(p_name), pg_temp.h('own-' || p_name), '\x00112233445566778899aabbccddeeff', pg_temp.h(p_code), 'Your code', 'Your code is [code]')
$$;
create function pg_temp.state(p_name text) returns jsonb language sql as $$
  select public.link_identity_state(pg_temp.c(p_name), pg_temp.h('own-' || p_name), pg_temp.h('browser-1'))
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- save: our own agency's owner only

select pg_temp.as_owner('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select throws_ok($$select pg_temp.save('F')$$, '22023', null,
  'an outside agency''s owner cannot save a demo prospect, even on a client marked as Trifecta''s own');
select pg_temp.as_owner('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select lives_ok($$select pg_temp.save('O')$$, 'our own agency''s owner saves one');
reset role;
update private.platform_settings set own_agency_id = null;
select pg_temp.as_owner('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select throws_ok($$select pg_temp.save('P')$$, '22023', null, 'while own_agency_id is unset nobody saves one (fail closed)');
reset role;
select is((select string_agg(c.name, ',' order by c.name) from demo_prospects d join clients c on c.id = d.client_id), 'D,O',
  'the refused saves wrote nothing');

-- ---------------------------------------------------------------- the on-screen code

select is(pg_temp.shown(), 'D:false,F:false,O:false,X:true',
  'while own_agency_id is unset: no typed demo client gets the code on screen; the demo agency''s still does');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'own');
select is(pg_temp.shown(), 'D:false,F:false,O:true,X:true',
  'with it set: our own agency''s typed demo client and the demo agency''s; never an outside agency''s, whatever its demo_prospects row');
set local role service_role;
create temp table b1 as select n, pg_temp.code(n, '123456') as out from unnest(array['D', 'O', 'X']) n;
create temp table s1 as select n, pg_temp.state(n) as st from unnest(array['D', 'O', 'X']) n; -- after the codes (a statement of its own)
reset role;
select is((select out from b1 where n = 'O'), '{"go": false, "demo": true, "reason": "DEMO_CLIENT"}'::jsonb,
  'our own agency''s typed demo client: no email, the code is shown');
select is((select out from b1 where n = 'X'), '{"go": false, "demo": true, "reason": "DEMO_CLIENT"}'::jsonb, 'the demo agency''s client: unchanged');
select is((select out ? 'demo' from b1 where n = 'D'), false, 'the outside typed demo client''s code is never a demo one');
select is((select string_agg(n || ':' || coalesce(st ->> 'demo', 'none'), ',' order by n) from s1), 'D:false,O:true,X:true',
  '... and its page never reads a demo code');
select is((select count(*)::int from audit_log where client_id = pg_temp.c('D') and action = 'link.code_shown'), 0, '... nor audits one as shown');

-- ---------------------------------------------------------------- the knowledge re-read names the client's pack

set local role service_role;
create temp table k1 as select * from public.receptionist_knowledge_refresh_claim(50);
reset role;
select is((select string_agg(c.name || ':' || k.pack_key, ',' order by c.name) from k1 k join clients c on c.id = k.client_id), 'G:funding,H:hvac',
  'the re-read claim names each page''s client pack');
select is(pg_get_function_result('public.receptionist_knowledge_refresh_claim(integer)'::regprocedure),
  'TABLE(id bigint, client_id bigint, source_url text, business text, pack_key text)', 'its columns');

-- ---------------------------------------------------------------- grants and definers as before

select is((select string_agg(f || ':' || r || ':' || has_function_privilege(r, f, 'execute'), ',' order by f, r)
           from unnest(array['public.client_code_shown(bigint)', 'public.receptionist_knowledge_refresh_claim(integer)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  'public.client_code_shown(bigint):anon:false,public.client_code_shown(bigint):authenticated:false,public.client_code_shown(bigint):service_role:true,'
  || 'public.receptionist_knowledge_refresh_claim(integer):anon:false,public.receptionist_knowledge_refresh_claim(integer):authenticated:false,'
  || 'public.receptionist_knowledge_refresh_claim(integer):service_role:true',
  'client_code_shown and the claim stay the service role''s only');
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.demo_prospect_save(bigint, text, text, text, text, text, integer, text, text[], text, text, bigint)', 'execute'), ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  'anon:false,authenticated:true,service_role:false', 'demo_prospect_save stays the members'' (it checks who they are)');
select is((select count(*)::int from pg_proc p where p.oid in ('public.client_code_shown(bigint)'::regprocedure, 'public.receptionist_knowledge_refresh_claim(integer)'::regprocedure,
             'public.demo_prospect_save(bigint, text, text, text, text, text, integer, text, text[], text, text, bigint)'::regprocedure)
             and p.prosecdef and p.proconfig @> array['search_path=""']), 3, 'the three are security definers with search_path ''''');
select is((select count(*)::int from pg_proc where proname in ('client_code_shown', 'receptionist_knowledge_refresh_claim', 'demo_prospect_save')), 3,
  'one signature each (no overload)');

select * from finish();
rollback;
