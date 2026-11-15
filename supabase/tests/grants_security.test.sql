begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(38);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence fix wave C (security review M1, L1, L5, L6). Fixtures (superuser; rolled back): agency 1 with O owner and S staff,
-- S assigned to client F (funding pack, an own account so the grant desk is on); company X of F with contact cX; workspace Wx (S); a
-- grant upload U1 into Wx, stored.
--  * F-C1 (M1): grant_facts refuses a spaced or dashed card number or SSN in claim, quote, value, confirm_note and reject_note (CR020,
--    private.reject_sensitive); grant_facts_save_extracted skips such a fact, counts it in the run's withheld, and saves the rest.
--  * L1: grant_ai_runs (its cost and token columns) is read by owners and admins only.
--  * L5: staff get 3 Try again per document per UTC day (GR028 after); owners and admins go on; every one is audited.
--  * L6: private.call_grants_worker sends the worker secret only to https, or to http on localhost or 127.0.0.1.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
    (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies where name = 'agency-1';
insert into client_plans (client_id, internal) select id, true from clients where name = 'F';
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'F';
insert into companies (client_id, name) select id, 'X' from clients where name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies where name = 'X';

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from companies where name = 'X') as x, (select id from contacts where first_name = 'cX') as cx;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2', 'amr',
    jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select v.n, v.i from grant_document_begin(pg_temp.id('Wx'), 'financial_statement', 'application/pdf', 2048, '\x01dd', 'v1') b,
  lateral (values ('U1', b.id), ('gU1', b.grant_document_id)) v (n, i);
select vault_document_complete(pg_temp.id('U1'));
reset role;

-- ---------------------------------------------------------------- F-C1: the table refuses a sensitive number

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), null, 'Card 4111 1111 1111 1111 is on file', null, 'staff_entry', false, null)$$,
  'CR020', null, 'a spaced card number in a claim is refused');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), null, 'Card 4111-1111-1111-1111 is on file', null, 'staff_entry', false, null)$$,
  'CR020', null, 'a dashed card number in a claim is refused');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), 'activities', 'Bakes bread', '"Bakes bread; owner SSN 123 45 6789"', 'staff_entry', false, null)$$,
  'CR020', null, 'a spaced SSN in a value is refused');
select lives_ok($$insert into ids select 'f1', grant_fact_add(pg_temp.id('Wx'), 'state', 'Based in Texas', '"TX"', 'staff_entry', false, null)$$,
  'a fact with no such number is added');
select throws_ok($$select grant_fact_confirm(pg_temp.id('f1'), 'Checked card 4111 1111 1111 1111')$$, 'CR020', null, 'nor in a confirm note');
select throws_ok($$select grant_fact_reject(pg_temp.id('f1'), 'Wrong: SSN 123-45-6789')$$, 'CR020', null, 'nor in a reject note');
reset role;
select throws_ok($$insert into grant_facts (client_id, workspace_id, claim, source, document_id, location, quote)
                   select f, pg_temp.id('Wx'), 'A number on the statement', 'document', pg_temp.id('U1'), 'page 1', 'Card 4111 1111 1111 1111 ends 1111' from fx$$,
  'CR020', null, 'a card number in a quote is refused, whoever writes it');
select lives_ok($$update grant_facts set claim = 'Based in Texas, USA' where id = pg_temp.id('f1')$$, 'an update with no such number goes through');
select is((select count(*) from pg_trigger t where t.tgrelid = 'public.grant_facts'::regclass and t.tgname like 'reject_sensitive%' and not t.tgisinternal),
  5::bigint, 'five guards: claim, quote, value, confirm_note, reject_note');

-- ---------------------------------------------------------------- F-C1: the extraction save skips such a fact and counts it

with r as (insert into grant_ai_runs (client_id, workspace_id, document_id, outcome, withheld, cost_microcents)
            select f, pg_temp.id('Wx'), pg_temp.id('U1'), 'ok', 1, 5000 from fx returning id)
insert into ids select 'run', id from r;
set local role service_role;
select is(grant_facts_save_extracted(pg_temp.id('run'), $j$[
    {"field_key": null, "claim": "The bakery has 12 staff.", "value": null, "location": "page 1", "quote": "We employ 12 people", "extraction_confidence": 0.9},
    {"field_key": null, "claim": "The card is 4111 1111 1111 1111.", "value": null, "location": "page 1", "quote": "Our card on file", "extraction_confidence": 0.9},
    {"field_key": null, "claim": "The owner is named.", "value": null, "location": "page 2", "quote": "Owner SSN 123-45-6789", "extraction_confidence": 0.9},
    {"field_key": "activities", "claim": "It bakes bread.", "value": "Bakes bread, 4111-1111-1111-1111", "location": "page 2", "quote": "We bake bread daily", "extraction_confidence": 0.9}
  ]$j$::jsonb), 1, 'one fact is saved; the three holding a card number or SSN are skipped, and the run does not fail');
reset role;
select is((select withheld from grant_ai_runs where id = pg_temp.id('run')), 4, 'the run counts them as withheld, beside the 1 the worker withheld');
select is((select facts from grant_ai_runs where id = pg_temp.id('run')), 1, 'and saved 1');
select is((select count(*) from grant_facts where ai_run_id = pg_temp.id('run')
           and (private.sensitive_kind(claim) is not null or private.sensitive_kind(quote) is not null)), 0::bigint, 'no saved fact holds the number');
select is((select after -> 'fact_ids' from audit_log where action = 'grant_fact.extract' and object_id = pg_temp.id('Wx')::text),
  (select jsonb_agg(id) from grant_facts where ai_run_id = pg_temp.id('run')), 'the audit names the saved fact only');

-- ---------------------------------------------------------------- L1: the runs and their cost are the owners' and admins'

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*) from grant_ai_runs), 0::bigint, 'staff on the workspace read no run, so no cost or tokens');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select sum(cost_microcents) from grant_ai_runs), 5000::numeric, 'an owner reads the runs and their cost');
reset role;
select is((select qual from pg_policies where tablename = 'grant_ai_runs' and policyname = 'grant_ai_runs_select') like '%admin_client_ids%', true,
  'the policy names the owners'' and admins'' clients');

-- ---------------------------------------------------------------- L5: Try again, 3 a UTC day for staff

-- the document read and failed, its job finished, the unscanned file chosen to be read
create function pg_temp.fail_doc() returns void language sql as $$
  update grant_documents set text_status = 'failed', unscanned_ack_at = now(), unscanned_ack_by = '44444444-4444-4444-4444-444444444444' where id = pg_temp.id('gU1');
  update grant_jobs set status = 'done' where dedupe_key = 'extract_document:' || pg_temp.id('gU1');
$$;
create function pg_temp.retries() returns bigint language sql as $$
  select count(*) from audit_log where action = 'grant_document.retry' and object_type = 'grant_document' and object_id = pg_temp.id('gU1')::text
$$;
select pg_temp.fail_doc();
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'staff: Try again 1 of 3 today');
reset role;
select pg_temp.fail_doc();
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'staff: 2 of 3');
reset role;
select pg_temp.fail_doc();
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'staff: 3 of 3');
reset role;
select pg_temp.fail_doc();
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'GR028', null, 'staff: a fourth the same UTC day is refused');
reset role;
select is((select text_status from grant_documents where id = pg_temp.id('gU1')), 'failed', 'and changes nothing');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'an owner may try again beyond 3');
reset role;
select is(pg_temp.retries(), 4::bigint, 'every Try again, staff''s and the owner''s, is audited');
select is((select array_agg(after ->> 'retry_of_day' order by id) from audit_log where action = 'grant_document.retry' and object_id = pg_temp.id('gU1')::text),
  array['1', '2', '3', '4'], 'each audit row says which Try again of the UTC day it was');
-- the count is per UTC day: yesterday's do not count
update audit_log set created_at = date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' - interval '1 second'
where action = 'grant_document.retry' and object_id = pg_temp.id('gU1')::text;
select pg_temp.fail_doc();
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'a new UTC day starts the count again');
reset role;
select is((select after ->> 'retry_of_day' from audit_log where action = 'grant_document.retry' and object_id = pg_temp.id('gU1')::text order by id desc limit 1),
  '1', 'as 1 of the day');

-- ---------------------------------------------------------------- L6: the worker secret goes to https, or http on this machine

delete from vault.secrets where name in ('grants_worker_url', 'worker_secret');
select vault.create_secret('a-test-worker-secret', 'worker_secret');
insert into grant_jobs (kind, payload) values ('expire_facts', '{}');
create function pg_temp.worker_to(p_url text) returns bigint language plpgsql as $$
begin
  delete from vault.secrets where name = 'grants_worker_url';
  perform vault.create_secret(p_url, 'grants_worker_url');
  return private.call_grants_worker();
end $$;
select is(pg_temp.worker_to('http://worker.example.com/api/grants/worker'), null::bigint, 'http to another host: no call');
select is(pg_temp.worker_to('http://localhost.example.com/api/grants/worker'), null::bigint, 'nor to a host that starts with localhost');
select is(pg_temp.worker_to('http://localhost@example.com/api/grants/worker'), null::bigint, 'nor through a user part');
select is(pg_temp.worker_to('http://127.0.0.1.example.com/api/grants/worker'), null::bigint, 'nor to a host that starts with 127.0.0.1');
select is(pg_temp.worker_to('ftp://example.com/worker'), null::bigint, 'nor another scheme');
select is(pg_temp.worker_to('https://app.example.com/api/grants/worker') is not null, true, 'https: called');
select is(pg_temp.worker_to('http://localhost:3580/api/grants/worker') is not null, true, 'http on localhost: called');
select is(pg_temp.worker_to('http://127.0.0.1:3580/api/grants/worker') is not null, true, 'http on 127.0.0.1: called');
select is(pg_temp.worker_to('HTTPS://APP.EXAMPLE.COM/api/grants/worker') is not null, true, 'the scheme in capitals is still https');

-- ---------------------------------------------------------------- addition 1: a retention document not found has its own code

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_retention_assign(pg_temp.id('Wx'), (select min(id) from grant_retention_policies), 999999999, null, true)$$,
  'GR026', null, 'a document not in the workspace is GR026, apart from the workspace''s 42501');
reset role;

-- ---------------------------------------------------------------- the re-created functions keep their grants

select is(array(select r || ' ' || has_function_privilege(r, f, 'execute')
                from unnest(array['anon', 'authenticated', 'service_role']) r,
                     unnest(array['public.grant_facts_save_extracted(bigint, jsonb)', 'public.grant_document_retry(bigint)']) f
                order by f, r),
  array['anon false', 'authenticated true', 'service_role false', 'anon false', 'authenticated false', 'service_role true'],
  'grant_document_retry is the members'', grant_facts_save_extracted the service role''s');

select * from finish();
rollback;
