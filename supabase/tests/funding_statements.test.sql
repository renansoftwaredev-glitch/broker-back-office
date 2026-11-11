begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(110);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-3b (funding spec revision 1.7 §16, §18.3, §18.4, §18.5; I5, I6, M10, M12, G1, G2): the bank-statement reader's data. The four
-- tables under G1 (vault holders read, nobody writes but the definers); Read statements (statement_read_request: the vault grant, a fresh
-- MFA and the lender hub, each file a stored bank statement of the deal, logged as machine_read before anything is queued); the worker's
-- claim (one at a time, a 6-minute lease, a lost run back once then failed), key, save and fail (the retry rule); Read again's discard;
-- the confirm (FN008, the funded lock, the deal's field); retention on disposal; machine_read outside the hourly alert; the cron job.
-- Fixtures (superuser; rolled back at the end). Agency 1: clients A (funding, an internal plan: the lender hub) and N (funding, no plan:
-- no lender hub). Agency 2: client C. A's deals: Ask (statements s1, s2, s3 stored, tx a tax return, pend a statement still uploading) and
-- Other (statement so). N's deal Nfile (statement ns). C's deal Cfile (statement cs).
-- M = owner of agency 1   S = staff on A and N, no vault grant   G = staff on A and N with the vault grant on both   X = owner of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone)
  select a.id, v.n, 'funding', 'America/Chicago' from agencies a
  join (values ('agency-1', 'A'), ('agency-1', 'N'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into client_plans (client_id, internal) select id, true from clients where name in ('A', 'C');
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('A', '44444444-4444-4444-4444-444444444444'), ('N', '44444444-4444-4444-4444-444444444444'),
               ('A', '66666666-6666-6666-6666-666666666666'), ('N', '66666666-6666-6666-6666-666666666666')) v (n, u) on v.n = c.name;
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'vault' from clients where name in ('A', 'N');
insert into contacts (client_id, first_name)
  select c.id, v.f from clients c join (values ('A', 'Dana'), ('A', 'Eli'), ('N', 'Nia'), ('C', 'Cy')) v (n, f) on v.n = c.name;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select client_id, id, 'new_application', 'New Application', 10, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, v.d
  from pipeline_stages s
  join contacts k on k.client_id = s.client_id
  join (values ('Dana', 'Ask'), ('Eli', 'Other'), ('Nia', 'Nfile'), ('Cy', 'Cfile')) v (f, d) on v.f = k.first_name;
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.contact_id, o.id, v.class, v.f, 'application/pdf', 1000, v.st, 'staff', '2026-10-01', o.client_id || '/' || gen_random_uuid()
  from opportunities o
  join (values ('Ask', 'bank-statement-1.pdf', 'bank_statement', 'stored'), ('Ask', 'bank-statement-2.pdf', 'bank_statement', 'stored'), ('Ask', 'bank-statement-3.pdf', 'bank_statement', 'stored'),
               ('Ask', 'tax-return-1.pdf', 'tax_return', 'stored'), ('Ask', 'bank-statement-4.pdf', 'bank_statement', 'pending'), ('Other', 'bank-statement-5.pdf', 'bank_statement', 'stored'),
               ('Nfile', 'bank-statement-6.pdf', 'bank_statement', 'stored'), ('Cfile', 'bank-statement-7.pdf', 'bank_statement', 'stored')) v (d, f, class, st) on v.d = o.name
  order by v.f; -- ids in file order: s1 < s2 < s3
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01aa', 'v1' from vault_documents;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'N') as n, (select id from clients where name = 'C') as c,
       (select id from opportunities where name = 'Ask') as ask, (select id from opportunities where name = 'Other') as other,
       (select id from opportunities where name = 'Nfile') as nfile, (select id from opportunities where name = 'Cfile') as cfile,
       (select id from vault_documents where file_name = 'bank-statement-1.pdf') as s1, (select id from vault_documents where file_name = 'bank-statement-2.pdf') as s2,
       (select id from vault_documents where file_name = 'bank-statement-3.pdf') as s3, (select id from vault_documents where file_name = 'tax-return-1.pdf') as tx,
       (select id from vault_documents where file_name = 'bank-statement-4.pdf') as pend, (select id from vault_documents where file_name = 'bank-statement-5.pdf') as so,
       (select id from vault_documents where file_name = 'bank-statement-6.pdf') as ns, (select id from vault_documents where file_name = 'bank-statement-7.pdf') as cs,
       (select storage_path from vault_documents where file_name = 'bank-statement-1.pdf') as s1_path;
grant select on fx to authenticated, service_role;
create temp table claimed (id bigint, client_id bigint, opportunity_id bigint, vault_document_id bigint, attempts int, lender_hub boolean);
create temp table ids (name text primary key, id bigint);
grant select, insert, delete on claimed, ids to authenticated, service_role;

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
create function pg_temp.svc() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  perform set_config('role', 'service_role', true);
end $$;
-- claim(): the worker's claim, kept in `claimed`; the read it took (null when none)
create function pg_temp.claim() returns bigint language plpgsql as $$
declare v_id bigint;
begin
  delete from claimed;
  insert into claimed select * from public.statement_read_claim();
  select id into v_id from claimed;
  return v_id;
end $$;
-- whether a definer takes the deal's row lock before it writes (one session cannot wait on itself: the integration test races a confirm
-- against a save in flight, tests/integration/funding-statements.test.ts)
create function pg_temp.locks_deal(p_fn regprocedure) returns boolean language sql as $$
  select pg_get_functiondef(p_fn) ~ 'from public\.opportunities o where [^;]* for update;'
$$;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
-- one saved period (a summary as the worker sends it) and one flag
create function pg_temp.periods() returns jsonb language sql as $$
  select '[{"account_last4": "1234", "period_start": "2026-08-01", "period_end": "2026-08-31", "beginning_cents": 1250000, "beginning_page": 1,
            "ending_cents": 3059287, "ending_page": 1, "deposits_cents": 2859738, "deposits_page": 1, "withdrawals_cents": 1050451,
            "withdrawals_page": 1, "non_sales_cents": 500000, "non_sales_pages": [2], "balance_sum_cents": 30000000, "balance_days": 20,
            "balance_pages": [1, 2], "lowest_balance_cents": 1054791, "nsf_dates": ["2026-08-12"], "nsf_pages": [2], "negative_dates": [],
            "negative_pages": [], "positions": [], "unread_pages": []}]'::jsonb
$$;
create function pg_temp.usage(p_cost bigint default 6200000, p_estimated boolean default false) returns jsonb language sql as $$
  select jsonb_build_object('model', 'claude-sonnet-5-5', 'input_tokens', 16000, 'output_tokens', 3000, 'cost_microcents', p_cost, 'estimated', p_estimated,
                            'file_sha256', repeat('ab', 32), 'page_count', 2, 'pages_scanned', '[1, 2]'::jsonb)
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- 1. grants: members request, confirm and discard; the worker the rest

select is((select string_agg(f || ':' || r, ', ' order by f, r)
           from unnest(array['public.statement_read_request(bigint, bigint[])', 'public.statement_figure_confirm(bigint, text, bigint, bigint, boolean, text, timestamptz)',
                             'public.statement_read_discard(bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute') <> (r = 'authenticated')), null,
  'request, confirm and discard: members only (no anon, no service role)');
select is((select string_agg(f || ':' || r, ', ' order by f, r)
           from unnest(array['public.statement_read_claim()', 'public.statement_read_key(bigint)', 'public.statement_read_save(bigint, jsonb, jsonb, jsonb)',
                             'public.statement_read_fail(bigint, text, jsonb, timestamptz)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute') <> (r = 'service_role')), null,
  'claim, key, save and fail: the service role only, never a member');
select is((select string_agg(p.proname || ':' || r, ', ' order by p.proname, r)
           from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and p.proname like '%statement%' and has_function_privilege(r, p.oid, 'execute')), null,
  'the private helpers: no API role');
select is((select count(*)::int from pg_proc p
           where p.proname like 'statement%' and p.pronamespace = 'public'::regnamespace
             and (not p.prosecdef or not coalesce(p.proconfig, '{}') @> array['search_path=""'])), 0,
  'every public statement definer: security definer with search_path ''''');
select is((select string_agg(t || ':' || r || ':' || pv, ', ' order by t, r, pv)
           from unnest(array['statement_reads', 'statement_periods', 'statement_flags', 'statement_figures']) t,
                unnest(array['anon', 'authenticated', 'service_role']) r,
                unnest(array['insert', 'update', 'delete']) pv
           where has_table_privilege(r, 'public.' || t, pv)), null,
  'no API role writes the four tables (definers only)');
select ok((select bool_and(c.relrowsecurity) from pg_class c where c.oid in ('public.statement_reads'::regclass, 'public.statement_periods'::regclass,
                                                                             'public.statement_flags'::regclass, 'public.statement_figures'::regclass)),
  'row-level security on all four');

-- ---------------------------------------------------------------- 2. Read statements (statement_read_request, §16.1)

-- S: no vault grant. Refused, and the attempt logged for each file
select pg_temp.as('44444444-4444-4444-4444-444444444444');
select is(public.statement_read_request((select ask from fx), array[(select s1 from fx), (select s2 from fx)]), '{"ok": false, "code": "NO_ACCESS"}'::jsonb,
  'no vault grant: NO_ACCESS');
reset role;
select is((select string_agg(l.user_id || ':' || l.action || ':' || coalesce(l.reason, '-') || ':' || l.refusal, ',' order by l.item_id)
           from vault_access_log l where l.client_id = (select a from fx) and l.item_id in ((select s1 from fx), (select s2 from fx))),
  '44444444-4444-4444-4444-444444444444:failed_attempt:-:NO_ACCESS,44444444-4444-4444-4444-444444444444:failed_attempt:-:NO_ACCESS',
  'and each file''s attempt is logged (G2)');
select is((select count(*)::int from statement_reads), 0, 'nothing queued');

-- G with a session that has no authenticator code (C490: asked once per sign-in): asked for one, logged with the reason
select pg_temp.as_no_code('66666666-6666-6666-6666-666666666666');
select is(public.statement_read_request((select ask from fx), array[(select s1 from fx)]), '{"ok": false, "code": "STEP_UP"}'::jsonb,
  'no authenticator code in this sign-in: STEP_UP');
reset role;
select is((select concat(l.action, ':', l.reason, ':', l.refusal) from vault_access_log l order by l.id desc limit 1), 'failed_attempt:review:STEP_UP',
  'logged with the reason review');

select pg_temp.as('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select public.statement_read_request(%s, array[%s])', (select nfile from fx), (select ns from fx)), 'PL001', null,
  'a client without the lender hub: PL001');
select throws_ok(format('select public.statement_read_request(%s, array[%s])', (select ask from fx), (select so from fx)), 'FN004', null,
  'a statement of another deal: FN004');
select throws_ok(format('select public.statement_read_request(%s, array[%s])', (select ask from fx), (select tx from fx)), 'FN004', null,
  'a file that is no bank statement: FN004');
select throws_ok(format('select public.statement_read_request(%s, array[%s])', (select ask from fx), (select pend from fx)), 'FN004', null,
  'a statement still uploading: FN004');
select throws_ok(format('select public.statement_read_request(%s, array[%s])', (select ask from fx), (select cs from fx)), 'FN004', null,
  'another client''s statement: FN004');
select throws_ok(format('select public.statement_read_request(%s, ''{}'')', (select ask from fx)), 'FN004', null, 'no file: FN004');
select throws_ok(format('select public.statement_read_request(%s, null)', (select ask from fx)), 'FN004', null, 'null: FN004');
select throws_ok(format('select public.statement_read_request(%s, array[%s])', (select cfile from fx), (select cs from fx)), '42501', null,
  'another agency''s deal: out of reach');

-- FN005: the month's AI use at the limit ($20.00 by default)
reset role;
insert into ai_usage (client_id, month, cost_microcents, calls) values ((select a from fx), private.usage_month((select a from fx)), 2000000000, 1);
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select public.statement_read_request(%s, array[%s])', (select ask from fx), (select s1 from fx)), 'FN005', null,
  'the monthly AI limit reached: FN005');
reset role;
update ai_usage set cost_microcents = 1999999999 where client_id = (select a from fx);

-- G, fresh: two reads queued, each file's machine_read logged first, one audit row for the press
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select is(jsonb_array_length(public.statement_read_request((select ask from fx), array[(select s2 from fx), (select s1 from fx), (select s1 from fx)]) -> 'read_ids'), 2,
  'G queues one read per file (a file named twice counts once)');
reset role;
insert into ids select 's1', id from statement_reads where vault_document_id = (select s1 from fx);
insert into ids select 's2', id from statement_reads where vault_document_id = (select s2 from fx);
select is((select string_agg(concat(r.status, ':', r.reader, ':', r.requested_by, ':', r.attempts, ':', r.opportunity_id = (select ask from fx)), ',' order by r.id)
           from statement_reads r),
  'queued:claude_v1:66666666-6666-6666-6666-666666666666:0:t,queued:claude_v1:66666666-6666-6666-6666-666666666666:0:t', 'both queued for G''s deal');
select is((select string_agg(concat(l.user_id, ':', l.action, ':', l.reason, ':', l.refusal is null), ',' order by l.item_id)
           from vault_access_log l where l.action = 'machine_read' and l.client_id = (select a from fx)), -- the log outlives deleted clients
  '66666666-6666-6666-6666-666666666666:machine_read:review:t,66666666-6666-6666-6666-666666666666:machine_read:review:t',
  'one machine_read per file, reason review, G as the actor');
select is((select count(*)::int from audit_log where action = 'statement.read_requested' and object_id = (select ask from fx)::text), 1, 'one audit row for the press');
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select public.statement_read_request(%s, array[%s])', (select ask from fx), (select s1 from fx)), '22023',
  'This statement is already read or waiting to be read. Use Read again.', 'a file with a live read is refused: Read again discards it first');

-- FN007: twelve reads of one file in 30 days
reset role;
insert into statement_reads (client_id, opportunity_id, vault_document_id, status, discarded_at, requested_at)
  select (select a from fx), (select ask from fx), (select s3 from fx), 'discarded', now(), now() - interval '29 days' from generate_series(1, 12);
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select public.statement_read_request(%s, array[%s])', (select ask from fx), (select s3 from fx)), 'FN007', null,
  'the thirteenth read of a file in 30 days: FN007');
reset role;
update statement_reads set requested_at = now() - interval '31 days' where vault_document_id = (select s3 from fx);
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select is(public.statement_read_request((select ask from fx), array[(select s3 from fx)]) ->> 'ok', 'true', 'reads older than 30 days do not count');
reset role;
insert into ids select 's3', id from statement_reads where vault_document_id = (select s3 from fx) and status = 'queued';

-- ---------------------------------------------------------------- 3. G1: vault holders read, nobody else

reset role;
insert into statement_periods (client_id, read_id, opportunity_id, period_start, period_end)
  values ((select a from fx), pg_temp.id('s3'), (select ask from fx), '2026-07-01', '2026-07-31');
insert into statement_flags (client_id, read_id, kind, detail) values ((select a from fx), pg_temp.id('s3'), 'tiny_text', 'Very small text on page 1.');
insert into statement_figures (client_id, opportunity_id, key, value, corrected) values ((select a from fx), (select other from fx), 'positions', 1, false);
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select is((select concat((select count(*) from statement_reads), ':', (select count(*) from statement_periods), ':', (select count(*) from statement_flags), ':',
                         (select count(*) from statement_figures))), '15:1:1:1', 'G (the vault grant) reads all four');
select pg_temp.as('11111111-1111-1111-1111-111111111111');
select is((select count(*)::int from statement_figures), 1, 'the owner too');
select pg_temp.as('44444444-4444-4444-4444-444444444444');
select is((select concat((select count(*) from statement_reads), ':', (select count(*) from statement_periods), ':', (select count(*) from statement_flags), ':',
                         (select count(*) from statement_figures))), '0:0:0:0', 'S (no vault grant) reads none');
select pg_temp.as('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from statement_reads), 0, 'another agency reads none');
select pg_temp.as('11111111-1111-1111-1111-111111111111');
select throws_ok(format('insert into statement_figures (client_id, opportunity_id, key, value, corrected) values (%s, %s, ''nsfs_90d'', 1, false)',
                        (select a from fx), (select ask from fx)), '42501', null, 'no member writes a figure');
select throws_ok('update statement_reads set status = ''read''', '42501', null, 'or changes a read');
select throws_ok('delete from statement_periods', '42501', null, 'or deletes a period');
reset role;
delete from statement_periods where read_id = pg_temp.id('s3');
delete from statement_flags where read_id = pg_temp.id('s3');
delete from statement_figures;

-- ---------------------------------------------------------------- 4. the worker: claim, key, save, fail

select pg_temp.as('11111111-1111-1111-1111-111111111111');
select throws_ok('select * from public.statement_read_claim()', '42501', null, 'a member cannot claim');
select throws_ok(format('select * from public.statement_read_key(%s)', pg_temp.id('s1')), '42501', null, 'or take a key');
select throws_ok(format('select public.statement_read_save(%s, ''[]'', ''[]'', ''{}'')', pg_temp.id('s1')), '42501', null, 'or save');
select throws_ok(format('select public.statement_read_fail(%s, ''X'', null, null)', pg_temp.id('s1')), '42501', null, 'or fail a read');

select pg_temp.svc();
select is((select count(*)::int from public.statement_read_key(pg_temp.id('s1'))), 0, 'no key for a read not claimed');
select is(pg_temp.claim(), pg_temp.id('s1'), 'the claim takes the oldest queued read');
select is((select concat(c.client_id = (select a from fx), ':', c.opportunity_id = (select ask from fx), ':', c.vault_document_id = (select s1 from fx), ':', c.attempts, ':', c.lender_hub)
           from claimed c), 't:t:t:1:t', 'with its client, deal, file, tries and the lender hub');
select is((select concat(r.status, ':', r.locked_until between now() + interval '359 seconds' and now() + interval '361 seconds') from statement_reads r where r.id = pg_temp.id('s1')),
  'reading:t', 'a 6-minute lease');
select is((select concat(k.storage_path = (select s1_path from fx), ':', k.wrapped_key, ':', k.kek_version, ':', k.class) from public.statement_read_key(pg_temp.id('s1')) k),
  't:Aao=:v1:bank_statement', 'the key, for the read it holds');
select is(pg_temp.claim(), pg_temp.id('s2'), 'one at a time: the next claim takes the next read');
select is(pg_temp.claim(), pg_temp.id('s3'), 'and the next');
select is(pg_temp.claim(), null, 'then none');
select ok(pg_get_functiondef('public.statement_read_claim()'::regprocedure) ~* 'for update of r skip locked', 'claims skip a read another run is taking');

-- fail: a retryable error goes back to the queue at the time given; a read not held is not touched
select is(public.statement_read_fail(pg_temp.id('s2'), 'AI_HTTP_529', pg_temp.usage(0), now() + interval '1 minute'), true, 'a retryable failure');
select is((select concat(r.status, ':', r.error_code, ':', r.locked_until = now() + interval '1 minute', ':', r.model, ':', r.input_tokens) from statement_reads r
           where r.id = pg_temp.id('s2')), 'queued:AI_HTTP_529:t:claude-sonnet-5-5:16000', 'is queued again for its time, the usage kept');
select is(pg_temp.claim(), null, 'and not claimed before that time');
select is(public.statement_read_fail(pg_temp.id('s2'), 'AI_HTTP_529', null, null), false, 'a read not held cannot be failed');
reset role;
update statement_reads set locked_until = now() - interval '1 second' where id = pg_temp.id('s2');
select pg_temp.svc();
select is(pg_temp.claim(), pg_temp.id('s2'), 'once its time comes, the read is claimed again');
select is(public.statement_read_fail(pg_temp.id('s2'), 'AI_NO_ANSWER', pg_temp.usage(125700000, true), now() + interval '5 minutes'), true, 'a timed-out call');
select is((select concat(r.status, ':', r.attempts, ':', r.cost_microcents, ':', r.cost_estimated) from statement_reads r where r.id = pg_temp.id('s2')),
  'queued:2:125700000:t', 'its billed estimate kept and marked estimated (M8)');
reset role;
update statement_reads set locked_until = null, attempts = 3 where id = pg_temp.id('s2');
select pg_temp.svc();
select is(pg_temp.claim(), pg_temp.id('s2'), 'the fourth try');
select is(public.statement_read_fail(pg_temp.id('s2'), 'AI_HTTP_529', null, now() + interval '15 minutes'), true, 'fails retryably');
select is((select concat(r.status, ':', r.locked_until is null) from statement_reads r where r.id = pg_temp.id('s2')), 'failed:t',
  'and fails for good: 3 tries after the first, no more');
select throws_ok(format('select public.statement_read_fail(%s, ''not a code!'', null, null)', pg_temp.id('s3')), '22023', null, 'a code is a plain word');
select is(public.statement_read_fail(pg_temp.id('s3'), 'photo', null, null), true, 'a refusal');
select is((select concat(r.status, ':', r.error_code) from statement_reads r where r.id = pg_temp.id('s3')), 'failed:photo', 'fails at once, with no retry time');

-- save: only the read held, its own rows, under the deal's lock
select is(public.statement_read_save(pg_temp.id('s1'), pg_temp.periods(), '[{"kind": "tiny_text", "page": 2, "detail": "Very small text on page 2."}]', pg_temp.usage()), true,
  'the held read is saved');
select ok(pg_temp.locks_deal('public.statement_read_save(bigint, jsonb, jsonb, jsonb)'), 'under the deal''s lock (I5: saves and confirms of one deal take turns)');
select is((select concat(r.status, ':', r.read_at is not null, ':', r.locked_until is null, ':', r.page_count, ':', r.pages_scanned, ':', r.cost_microcents, ':',
                         r.file_sha256 = decode(repeat('ab', 32), 'hex'))
           from statement_reads r where r.id = pg_temp.id('s1')), 'read:t:t:2:{1,2}:6200000:t', 'read, with the file''s facts and the cost');
select is((select concat(p.opportunity_id = (select ask from fx), ':', p.account_last4, ':', p.deposits_cents, ':', p.non_sales_pages, ':', p.balance_pages, ':', p.nsf_dates)
           from statement_periods p where p.read_id = pg_temp.id('s1')), 't:1234:2859738:{2}:{1,2}:{2026-08-12}', 'its period, as sent');
select is((select concat(f.kind, ':', f.page, ':', f.detail) from statement_flags f where f.read_id = pg_temp.id('s1')), 'tiny_text:2:Very small text on page 2.',
  'its flag');
select is(public.statement_read_save(pg_temp.id('s1'), pg_temp.periods(), '[]', pg_temp.usage()), false, 'a read already saved is not saved again');
select is(public.statement_read_save(pg_temp.id('s3'), pg_temp.periods(), '[]', pg_temp.usage()), false, 'nor a failed one');
select is((select count(*)::int from statement_periods), 1, 'nothing more written');
select throws_ok(format('select public.statement_read_save(%s, %L, ''[]'', %L)', pg_temp.id('s1'), '{}', pg_temp.usage()), '22023', null,
  'periods are a list');

-- a run that ends with no result: its lease runs out, the read goes back once, then fails with the plain words (C404)
reset role;
insert into statement_reads (client_id, opportunity_id, vault_document_id, status, attempts, locked_until)
  values ((select a from fx), (select other from fx), (select so from fx), 'reading', 1, now() - interval '1 second');
insert into ids select 'so', id from statement_reads where vault_document_id = (select so from fx);
select pg_temp.svc();
select is(pg_temp.claim(), pg_temp.id('so'), 'a read whose run was lost is claimed again');
reset role;
update statement_reads set locked_until = now() - interval '1 second' where id = pg_temp.id('so');
select pg_temp.svc();
select is(pg_temp.claim(), null, 'lost a second time, it is not claimed again');
select is((select concat(r.status, ':', r.error_code, ':', r.lost) from statement_reads r where r.id = pg_temp.id('so')), 'failed:unreadable:2',
  'it fails with the "could not be read" words');
select is((select count(*)::int from public.statement_read_key(pg_temp.id('so'))), 0, 'and no key is given for it');

-- a deleted client's read is never claimed
reset role;
insert into statement_reads (client_id, opportunity_id, vault_document_id) values ((select n from fx), (select nfile from fx), (select ns from fx));
update clients set deleted_at = now() where id = (select n from fx);
select pg_temp.svc();
select is(pg_temp.claim(), null, 'a client in Deleted: never claimed');
reset role;
update clients set deleted_at = null where id = (select n from fx);
delete from statement_reads where client_id = (select n from fx);

-- ---------------------------------------------------------------- 5. confirm (statement_figure_confirm, §16.4)

select pg_temp.as('44444444-4444-4444-4444-444444444444');
select throws_ok(format('select public.statement_figure_confirm(%s, ''nsfs_90d'', 1, 1, false, null, now())', (select ask from fx)), 'CR007', null,
  'no vault grant: refused');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 600);
select throws_ok(format('select public.statement_figure_confirm(%s, ''nsfs_90d'', 1, 1, false, null, ''%s'')', (select ask from fx), now() - interval '1 hour'), 'FN008',
  'This number changed since the page loaded. Check it again.', 'a read saved after the page loaded: FN008 (I5)');
select throws_ok(format('select public.statement_figure_confirm(%s, ''fraud_score'', 1, 1, false, null, clock_timestamp())', (select ask from fx)), '22023', null,
  'not one of the six numbers');
select throws_ok(format('select public.statement_figure_confirm(%s, ''nsfs_90d'', -1, 1, true, null, clock_timestamp())', (select ask from fx)), '22023', null,
  'a count below zero');
select throws_ok(format('select public.statement_figure_confirm(%s, ''avg_monthly_deposits'', 100000000001, 1, true, null, clock_timestamp())', (select ask from fx)), '22023', null,
  'an amount past $1,000,000,000');
select throws_ok(format('select public.statement_figure_confirm(%s, ''nsfs_90d'', 1, 1, false, ''SSN 123-45-6789'', clock_timestamp())', (select ask from fx)), 'CR020', null,
  'a note with an identity number');
select throws_ok(format('select public.statement_figure_confirm(%s, ''nsfs_90d'', 1, 1, false, null, clock_timestamp())', (select nfile from fx)), 'PL001', null,
  'a client without the lender hub');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 600);
select is(public.statement_figure_confirm((select other from fx), 'positions', 2, 1, true, 'Two lenders on the statement', clock_timestamp())::text, '',
  'G confirms a number with a stale MFA (the vault grant is enough)');
select ok(pg_temp.locks_deal('public.statement_figure_confirm(bigint, text, bigint, bigint, boolean, text, timestamptz)'), 'under the deal''s lock, as the save');
select lives_ok(format('select public.statement_figure_confirm(%s, ''avg_monthly_deposits'', 2359738, 2359738, false, null, clock_timestamp())', (select ask from fx)),
  'a confirm after the page loaded the newest read');
select lives_ok(format('select public.statement_figure_confirm(%s, ''avg_monthly_deposits'', 2400000, 2359738, true, ''Bank PDF shows more'', clock_timestamp())', (select ask from fx)),
  'and a correction of it');
reset role;
select is((select concat(f.value, ':', f.corrected, ':', f.note, ':', f.read_ids = array[pg_temp.id('s1')], ':', f.confirmed_by) from statement_figures f
           where f.opportunity_id = (select ask from fx) and f.key = 'avg_monthly_deposits'),
  '2400000:t:Bank PDF shows more:t:66666666-6666-6666-6666-666666666666', 'one row per deal and number, with the reads it rests on');
select is((select concat(o.custom -> 'avg_monthly_deposits', ':', (select o2.custom -> 'positions' from opportunities o2 where o2.id = (select other from fx)))
           from opportunities o where o.id = (select ask from fx)), '2400000:2', 'the deal''s fields hold the confirmed numbers');
select is((select string_agg(concat(a.before, ' > ', a.after), ' | ' order by a.id) from audit_log a
           where a.action = 'statement.figure_confirmed' and a.object_id = (select ask from fx)::text),
  '{"avg_monthly_deposits": null} > {"note": null, "proposed": 2359738, "corrected": false, "avg_monthly_deposits": 2359738} | '
  '{"avg_monthly_deposits": 2359738} > {"note": "Bank PDF shows more", "proposed": 2359738, "corrected": true, "avg_monthly_deposits": 2400000}',
  'each confirm audited with the proposal the server worked out');
insert into lenders (client_id, name, class, status) values ((select a from fx), 'Bayview', 'term', 'active');
insert into commissions (client_id, opportunity_id, lender_id) select (select a from fx), (select ask from fx), id from lenders;
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select public.statement_figure_confirm(%s, ''nsfs_90d'', 1, 1, false, null, clock_timestamp())', (select ask from fx)), 'CR033', null,
  'a funded deal: CR033''s lock');
reset role;
delete from commissions;
select ok(pg_temp.locks_deal('public.statement_read_discard(bigint)'), 'a discard takes the deal''s lock too');

-- ---------------------------------------------------------------- 6. Read again: discard first (statement_read_discard, M10)

select pg_temp.as('44444444-4444-4444-4444-444444444444');
select throws_ok(format('select public.statement_read_discard(%s)', pg_temp.id('s1')), 'CR007', null, 'no vault grant: refused');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 600);
select lives_ok(format('select public.statement_read_discard(%s)', pg_temp.id('s1')), 'G discards the read (the vault grant is enough)');
reset role;
select is((select concat(r.status, ':', r.discarded_at is not null, ':', (select count(*) from statement_periods p where p.read_id = r.id), ':',
                         (select count(*) from statement_flags f where f.read_id = r.id)) from statement_reads r where r.id = pg_temp.id('s1')),
  'discarded:t:0:0', 'its periods and flags deleted');
select is((select count(*)::int from audit_log where action = 'statement.read_discarded'), 1, 'audited');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 600);
select throws_ok(format('select public.statement_figure_confirm(%s, ''nsfs_90d'', 1, 1, false, null, ''%s'')', (select ask from fx), now()), 'FN008', null,
  'a discard after the page loaded: FN008 too');
select lives_ok(format('select public.statement_read_discard(%s)', pg_temp.id('s1')), 'discarding again changes nothing');
select pg_temp.as('66666666-6666-6666-6666-666666666666');
select is(public.statement_read_request((select ask from fx), array[(select s1 from fx)]) ->> 'ok', 'true', 'then the file is read again');
reset role;
select is((select string_agg(r.status, ',' order by r.id) from statement_reads r where r.vault_document_id = (select s1 from fx)), 'discarded,queued',
  'the earlier read stays, discarded');

-- ---------------------------------------------------------------- 7. retention: a disposed statement takes its summaries (§18.5)

insert into ids select 's1b', id from statement_reads where vault_document_id = (select s1 from fx) and status = 'queued';
select pg_temp.svc();
select is(pg_temp.claim(), pg_temp.id('s1b'), 'the new read claimed');
select is(public.statement_read_save((select id from claimed), pg_temp.periods(), '[{"kind": "tiny_text", "page": 1, "detail": "Very small text on page 1."}]', pg_temp.usage()),
  true, 'and saved');
reset role;
update vault_documents set status = 'disposed', disposed_at = now() where id = (select s1 from fx);
select is((select concat(count(*) filter (where r.status = 'discarded'), ':', count(*)) from statement_reads r where r.vault_document_id = (select s1 from fx)), '2:2',
  'the disposed statement''s reads are discarded');
select is((select count(*)::int from statement_periods p join statement_reads r on r.id = p.read_id where r.vault_document_id = (select s1 from fx)), 0,
  'its periods deleted');
select is((select count(*)::int from statement_flags f join statement_reads r on r.id = f.read_id where r.vault_document_id = (select s1 from fx)), 0,
  'its flags deleted');
select is((select count(*)::int from statement_figures where opportunity_id = (select ask from fx)), 1, 'the confirmed numbers stay with the deal');

-- ---------------------------------------------------------------- 8. machine_read: logged, never in the hourly alert (M12)

select throws_ok(format('insert into vault_access_log (client_id, user_id, item_kind, item_id, action) values (%s, ''66666666-6666-6666-6666-666666666666'', ''document'', %s, ''machine_read'')',
                        (select a from fx), (select s2 from fx)), '23514', null, 'a machine read always has the reason review');
select throws_ok(format('insert into vault_access_log (client_id, item_kind, item_id, action, reason) values (%s, ''document'', %s, ''machine_read'', ''review'')',
                        (select a from fx), (select s2 from fx)), '23514', null, 'and a person');
insert into vault_access_log (client_id, user_id, item_kind, item_id, action, reason)
  select (select a from fx), '66666666-6666-6666-6666-666666666666', 'document', (select s2 from fx), 'machine_read', 'review' from generate_series(1, 30);
select pg_temp.as('11111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.vault_open_bursts((select a from fx)) b where b.user_id = '66666666-6666-6666-6666-666666666666'), 0,
  '30 machine reads in an hour raise no alert');
reset role;
insert into vault_access_log (client_id, user_id, item_kind, item_id, action, reason)
  select (select a from fx), '66666666-6666-6666-6666-666666666666', 'document', (select s2 from fx), 'download', 'review' from generate_series(1, 21);
select pg_temp.as('11111111-1111-1111-1111-111111111111');
select is((select b.opens from public.vault_open_bursts((select a from fx)) b where b.user_id = '66666666-6666-6666-6666-666666666666'), 21,
  'while 21 downloads do, counted without the machine reads');
reset role;

-- ---------------------------------------------------------------- 9. the cron job

select is((select concat(j.schedule, ':', j.command) from cron.job j where j.jobname = 'statement-worker'), '* * * * *:select private.call_statement_worker()',
  'statement-worker runs every minute');
select ok(pg_get_functiondef('private.call_statement_worker()'::regprocedure) ~ 'statement_worker_url' and pg_get_functiondef('private.call_statement_worker()'::regprocedure) ~ 'worker_secret',
  'with the vault secrets statement_worker_url and worker_secret');

select * from finish();
rollback;
