begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(22);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-3b fix round 1 (ruling EN716; task-f1-3b-review.md I1, M2).
--  * I1: Read again asks for the new read first and discards the earlier one only when the answer is "already read": so every other
--    refusal (a stale code, FN005, FN007, PL001) comes before the live-read refusal, and a refused request never touches the earlier read.
--  * M2: a read of a client in Deleted is never claimed and never keeps the cron busy (private.statement_reads_due, the claim's own rule).
-- Fixtures (superuser; rolled back at the end). Agency 1: clients A and D (funding, an internal plan: the lender hub). A's deal Ask holds
-- statements s1 (read and saved: a period and a flag) and s2 (its read failed); D's deal Dfile holds ds, queued.
-- M = owner of agency 1   G = staff on A with the vault grant
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r) on true;
insert into clients (agency_id, name, pack_key, timezone) select a.id, v.n, 'funding', 'America/Chicago' from agencies a, (values ('A'), ('D')) v (n);
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '66666666-6666-6666-6666-666666666666' from clients where name = 'A';
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'vault' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'underwriting', 'Underwriting', 10, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, case c.name when 'A' then 'Ask' else 'Dfile' end
  from pipeline_stages s join contacts k on k.client_id = s.client_id join clients c on c.id = s.client_id;
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.contact_id, o.id, 'bank_statement', v.f, 'application/pdf', 1000, 'stored', 'staff', '2026-10-01', o.client_id || '/' || gen_random_uuid()
  from opportunities o
  join (values ('Ask', 'bank-statement-1.pdf'), ('Ask', 'bank-statement-2.pdf'), ('Dfile', 'bank-statement-3.pdf')) v (d, f) on v.d = o.name
  order by v.f;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01aa', 'v1' from vault_documents;
insert into statement_reads (client_id, opportunity_id, vault_document_id, status, read_at, attempts, error_code)
  select d.client_id, d.opportunity_id, d.id, v.st, case when v.st = 'read' then now() - interval '1 day' end, 1, case when v.st = 'failed' then 'AI_REFUSED' end
  from vault_documents d join (values ('bank-statement-1.pdf', 'read'), ('bank-statement-2.pdf', 'failed'), ('bank-statement-3.pdf', 'queued')) v (f, st) on v.f = d.file_name
  order by d.id;
insert into statement_periods (client_id, read_id, opportunity_id, period_start, period_end, deposits_cents, deposits_page)
  select client_id, id, opportunity_id, '2026-08-01', '2026-08-31', 2859738, 1 from statement_reads where status = 'read';
insert into statement_flags (client_id, read_id, kind, page, detail)
  select client_id, id, 'tiny_text', 1, 'Very small text on page 1.' from statement_reads where status = 'read';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'D') as d,
       (select id from opportunities where name = 'Ask') as ask,
       (select id from vault_documents where file_name = 'bank-statement-1.pdf') as s1, (select id from vault_documents where file_name = 'bank-statement-2.pdf') as s2,
       (select r.id from statement_reads r join vault_documents d on d.id = r.vault_document_id where d.file_name = 'bank-statement-1.pdf') as r1,
       (select r.id from statement_reads r join vault_documents d on d.id = r.vault_document_id where d.file_name = 'bank-statement-3.pdf') as rd;
grant select on fx to authenticated, service_role;

-- as(user, mfa_age): aal2 claims whose amr says TOTP was verified mfa_age seconds ago, and role authenticated
create function pg_temp.as(p_user uuid, p_mfa_age int default 60) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2', 'amr', json_build_array(
    json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - p_mfa_age),
    json_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint - 3600)))::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- C490 (EN779): the code is asked once per sign-in, so STEP_UP now means an aal2 session with no TOTP entry at all
create function pg_temp.as_no_code(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2', 'amr', json_build_array(
    json_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint - 3600)))::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- the earlier read of s1, as superuser: its status, its periods and its flags
create function pg_temp.earlier() returns text language sql as $$
  select concat(r.status, ':', (select count(*) from public.statement_periods p where p.read_id = r.id), ':',
                (select count(*) from public.statement_flags f where f.read_id = r.id))
  from public.statement_reads r where r.id = (select r1 from fx)
$$;
create function pg_temp.request(p_doc bigint) returns jsonb language sql as $$ select public.statement_read_request((select ask from fx), array[p_doc]) $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

select is(pg_temp.earlier(), 'read:1:1', 'the earlier read of s1: saved, a period and a flag');

-- ---------------------------------------------------------------- I1: every refusal before "already read", the earlier read untouched

-- a sign-in with no authenticator code (C490: the code is asked once per sign-in)
select pg_temp.as_no_code('66666666-6666-6666-6666-666666666666');
select is(pg_temp.request((select s1 from fx)), '{"ok": false, "code": "STEP_UP"}'::jsonb, 'no code in this sign-in: STEP_UP, not "already read"');
reset role;
select is(pg_temp.earlier(), 'read:1:1', 'the earlier read keeps its period and flag');

-- the monthly AI limit (FN005)
insert into ai_usage (client_id, month, cost_microcents, calls) values ((select a from fx), private.usage_month((select a from fx)), 2000000000, 1);
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select pg_temp.request(%s)', (select s1 from fx)), 'FN005', null, 'at the monthly limit: FN005, not "already read"');
reset role;
select is(pg_temp.earlier(), 'read:1:1', 'the earlier read keeps its period and flag');
delete from ai_usage;

-- 12 reads of the file in 30 days, the live one among them (FN007)
insert into statement_reads (client_id, opportunity_id, vault_document_id, status, discarded_at, requested_at)
  select (select a from fx), (select ask from fx), (select s1 from fx), 'discarded', now() - interval '2 days', now() - interval '3 days' from generate_series(1, 11);
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select pg_temp.request(%s)', (select s1 from fx)), 'FN007', null, 'the 13th read of a file in 30 days: FN007, not "already read"');
reset role;
select is(pg_temp.earlier(), 'read:1:1', 'the earlier read keeps its period and flag');
delete from statement_reads where vault_document_id = (select s1 from fx) and status = 'discarded';

-- the lender hub turned off (PL001)
update client_plans set internal = false where client_id = (select a from fx);
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select pg_temp.request(%s)', (select s1 from fx)), 'PL001', null, 'no lender hub: PL001');
reset role;
select is(pg_temp.earlier(), 'read:1:1', 'the earlier read keeps its period and flag');
update client_plans set internal = true where client_id = (select a from fx);

-- nothing else refuses: "already read", and still nothing discarded; Read again's discard then lets the request through
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select pg_temp.request(%s)', (select s1 from fx)), '22023', 'This statement is already read or waiting to be read. Use Read again.',
  'with nothing else in the way: "already read"');
reset role;
select is(pg_temp.earlier(), 'read:1:1', 'the request itself never discards');
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select lives_ok(format('select public.statement_read_discard(%s)', (select r1 from fx)), 'Read again: the discard');
select is(pg_temp.request((select s1 from fx)) ->> 'ok', 'true', 'then the request');
reset role;
select is(pg_temp.earlier(), 'discarded:0:0', 'only then the earlier read is discarded, its period and flag gone');
select is((select count(*)::int from statement_reads where vault_document_id = (select s1 from fx) and status = 'queued'), 1, 'and the file is queued again');

-- a file whose earlier read failed is queued at once, with no discard
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select is(pg_temp.request((select s2 from fx)) ->> 'ok', 'true', 'a failed earlier read: the file is queued at once');
reset role;
select is((select string_agg(r.status, ',' order by r.id) from statement_reads r where r.vault_document_id = (select s2 from fx)), 'failed,queued',
  'the failed read stays as it was');

-- ---------------------------------------------------------------- M2: a client in Deleted keeps neither the claim nor the cron busy

delete from statement_reads where status = 'queued' and client_id = (select a from fx);
select ok(private.statement_reads_due(), 'D''s queued read is due while D is in use');
update clients set deleted_at = now() where id = (select d from fx);
select ok(not private.statement_reads_due(), 'once D is in Deleted, nothing is due: the cron calls no worker');
set local role service_role;
select is((select count(*)::int from public.statement_read_claim()), 0, 'and the claim takes nothing');
reset role;
select is((select string_agg(r || ':' || has_function_privilege(r, 'private.statement_reads_due()', 'execute'), ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r), 'anon:false,authenticated:false,service_role:false',
  'statement_reads_due: no API role');
select ok(pg_get_functiondef('private.call_statement_worker()'::regprocedure) ~ 'private\.statement_reads_due\(\)', 'the cron asks statement_reads_due');

select * from finish();
rollback;
