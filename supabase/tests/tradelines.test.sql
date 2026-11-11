begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(52);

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

-- Tradelines for business credit building (Funding Task 14, spec §4.3, rule 16). What a vendor says it reports (the claim) and what was
-- seen on a bureau file (tradeline_reports) are kept apart; an approval asks for a file check 90 days on (TRADELINE_EXPECTED_DAYS), and
-- the first verified report closes that task. A verified report names its source (FR34); only owners and admins remove, audited (FR35).
-- Fixtures (superuser; rolled back at the end). Agency 1 has client A (UTC) and client B (America/New_York), both on the funding pack;
-- agency 2 has client C. Each has a contact and a deal; A and C have a stored credit report in the vault. Uline is A's tradeline, not yet
-- approved. The clients are back-dated a day, as the other F files do.
-- M = owner of agency 1   S = staff of agency 1 (assigned to A)   M2 = owner of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.n, 'funding', v.tz, now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A', 'UTC'), ('agency-1', 'B', 'America/New_York'), ('agency-2', 'C', 'UTC')) v (an, n, tz) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
insert into pipelines (client_id, key, name) select id, 'business_credit', 'Business credit building' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'starter_tradelines', 'Starter Tradelines' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, c.id, 'deal ' || cl.name
  from pipelines p
  join pipeline_stages s on s.pipeline_id = p.id
  join contacts c on c.client_id = p.client_id
  join clients cl on cl.id = p.client_id;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name) select client_id, pipeline_id, stage_id, contact_id, 'deal A2' from opportunities where name = 'deal A';
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'credit_report', 'credit-report-1.pdf', 'application/pdf', 1, 'stored', 'staff', id || '/' || gen_random_uuid() from clients where name in ('A', 'C');
insert into tradelines (client_id, opportunity_id, vendor, type, claimed_bureaus, claim_source)
  select client_id, id, 'Uline', 'net_terms', '{dnb,experian}', 'Vendor''s website' from opportunities where name = 'deal A';
insert into tasks (client_id, opportunity_id, title) select client_id, id, 'Call the vendor' from opportunities where name = 'deal A';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c,
  (select id from opportunities where name = 'deal A') as deal,
  (select id from opportunities where name = 'deal B') as deal_b,
  (select id from opportunities where name = 'deal A2') as deal_a2,
  (select d.id from vault_documents d join clients cl on cl.id = d.client_id where cl.name = 'A') as doc_a,
  (select d.id from vault_documents d join clients cl on cl.id = d.client_id where cl.name = 'C') as doc_c,
  (select id from tradelines where vendor = 'Uline') as t,
  (select id from tasks where title = 'Call the vendor') as other_task;
grant select on fx to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- owner M (MFA done)
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;

-- rule 16: no authorized-user tradeline (CD §5.4; BC §4.3), and the claim names the three business bureaus only
select throws_ok($$insert into tradelines (client_id, opportunity_id, vendor, type) select a, deal, 'V', 'authorized_user' from fx$$, '23514', null, 'there is no authorized-user tradeline');
select throws_ok($$insert into tradelines (client_id, opportunity_id, vendor, type, claimed_bureaus) select a, deal, 'V', 'net_terms', '{dnb,transunion}' from fx$$,
  '23514', null, 'a vendor''s claim names D&B, Experian or Equifax only');
select throws_ok($$insert into tradelines (client_id, opportunity_id, vendor, type) select a, deal_b, 'V', 'net_terms' from fx$$,
  '23503', null, 'a tradeline belongs to a deal of its own client');
select throws_ok($$insert into tradelines (client_id, opportunity_id, vendor, type, terms) select a, deal, 'V', 'net_terms', 'Net 30, SSN 123-45-6789' from fx$$,
  'CR020', null, 'an SSN typed into the terms is refused');
select throws_ok($$insert into tradelines (client_id, opportunity_id, vendor, type) select a, deal, 'V 123-45-6789', 'net_terms' from fx$$,
  'CR020', null, 'an SSN typed into the vendor''s name is refused');
select is((select check_task_id from tradelines where vendor = 'Uline'), null, 'no approval, no file-check task');

-- the approval asks for a file check when the vendor's report is expected (approval + 90 days, 23:59 on the client's own day)
select lives_ok($$update tradelines set approved_on = '2026-10-09', limit_cents = 50000 where vendor = 'Uline'$$, 'a member records the approval');
select is((select due_at::date from tasks where id = (select check_task_id from tradelines where vendor = 'Uline')), '2027-01-07'::date, 'approval on 2026-10-09 asks for a file check by 2027-01-07');
select is(
  (select row(t.title, t.contact_id = c.id, t.opportunity_id, t.assignee_user_id, t.due_at, t.done_at)::text
   from tasks t, fx, contacts c where t.id = (select check_task_id from tradelines where vendor = 'Uline') and c.first_name = 'cA'),
  (select row('Check the business credit files for Uline', true, deal, '11111111-1111-1111-1111-111111111111'::uuid, '2027-01-07 23:59+00'::timestamptz, null::timestamptz)::text from fx),
  'the task names the vendor, sits on the deal and its contact, goes to whoever approved, and is due at 23:59 of that day');
select lives_ok($$insert into tradelines (client_id, opportunity_id, vendor, type, approved_on) select b, deal_b, 'Quill', 'net_terms', '2026-10-09' from fx$$,
  'a tradeline approved when it is added');
select is((select due_at from tasks where id = (select check_task_id from tradelines where vendor = 'Quill')),
  '2027-01-07 23:59'::timestamp at time zone 'America/New_York', 'the due time is 23:59 in the client''s own time zone');

-- a corrected approval date or vendor moves the open task; it is never a second task
select lives_ok($$update tradelines set approved_on = '2026-10-10' where vendor = 'Uline'; update tradelines set vendor = 'Quill Corp' where vendor = 'Quill'$$,
  'a member corrects an approval date and a vendor''s name');
select is(
  (select array_agg(t.title || ' ' || (t.due_at at time zone cl.timezone)::date order by t.id)
   from tasks t join clients cl on cl.id = t.client_id where t.title like 'Check the business credit files%'),
  array['Check the business credit files for Uline 2027-01-08', 'Check the business credit files for Quill Corp 2027-01-07'],
  'the same tasks now carry the new date and the new name');

-- only the approval sets the task (a member never points a tradeline at another task, clears it, or brings one)
select throws_ok($$update tradelines set check_task_id = (select other_task from fx) where vendor = 'Uline'$$,
  '42501', null, 'a member cannot point a tradeline at another task');
select throws_ok($$update tradelines set check_task_id = null where vendor = 'Uline'$$, '42501', null, 'a member cannot clear the file-check task');
select throws_ok($$insert into tradelines (client_id, opportunity_id, vendor, type, check_task_id) select a, deal, 'V', 'net_terms', other_task from fx$$,
  '42501', null, 'a member cannot add a tradeline with a task');
select throws_ok($$update tradelines set opportunity_id = (select deal_a2 from fx) where vendor = 'Uline'$$, '42501', null, 'a tradeline stays on its deal');

-- verified on file: one row per bureau, from this client's own vault; the first closes the file check
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select a, t, 'dnb', current_date, 'D&B file' from fx union all select a, t, 'dnb', current_date, 'D&B file' from fx$$, '23505', null, 'one verified row per bureau');
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select a, t, 'transunion', current_date, 'TransUnion file' from fx$$,
  '23514', null, 'a verified report is from D&B, Experian or Equifax');
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select a, t, 'dnb', null, 'D&B file' from fx$$,
  '23502', null, 'a verified report has the date it was seen');
-- FR34: the report it was seen on, or a note saying where
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on) select a, t, 'dnb', current_date from fx$$,
  '23514', null, 'a verified report with no document and no note is refused');
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select a, t, 'dnb', current_date, '  ' from fx$$,
  '23514', null, 'a blank note is no source');
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select a, t, 'dnb', current_date, 'Report for SSN 123-45-6789' from fx$$,
  'CR020', null, 'an SSN typed into the note is refused');
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, vault_document_id) select a, t, 'dnb', current_date, doc_c from fx$$,
  '23503', null, 'the report it was seen on is from this client''s own vault');
select lives_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, vault_document_id) select a, t, 'dnb', '2026-12-01', doc_a from fx$$,
  'a document alone is a source: a member records a verified report with the credit report it was seen on');
select is((select done_at is not null from tasks where id = (select check_task_id from tradelines where vendor = 'Uline')), true, 'the first verified report closes the check task');
select is(
  (select row(l.claimed_bureaus, (select array_agg(r.bureau) from tradeline_reports r where r.tradeline_id = l.id))::text from tradelines l where l.vendor = 'Uline'),
  row('{dnb,experian}'::text[], '{dnb}'::text[])::text, 'a verified report leaves the vendor''s claim as it was: the two lists never merge');
select lives_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select a, t, 'equifax', '2026-10-05', 'Equifax business report, pulled by staff' from fx$$,
  'a note alone is a source');
select throws_ok($$update tradeline_reports set seen_on = '2026-10-06' where bureau = 'equifax'$$, '42501', null, 'a verified report is never edited');

-- an approval recorded after the tradeline was already seen on a file asks for no check
select lives_ok($$
  insert into tradelines (client_id, opportunity_id, vendor, type) select a, deal, 'Grainger', 'net_terms' from fx;
  insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select a, (select id from tradelines where vendor = 'Grainger'), 'experian', '2026-10-01', 'Experian file' from fx;
  update tradelines set approved_on = '2026-09-01' where vendor = 'Grainger'$$, 'a tradeline already seen on a file is approved');
select is((select check_task_id from tradelines where vendor = 'Grainger'), null, 'an approval after a verified report asks for no file check');

-- a member deletes the file-check task: the tradeline then points at no task
delete from tasks where id = (select check_task_id from tradelines where vendor = 'Quill Corp');
select is((select check_task_id from tradelines where vendor = 'Quill Corp'), null, 'deleting the file-check task leaves the tradeline with none');
insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select b, (select id from tradelines where vendor = 'Quill Corp'), 'dnb', '2026-10-02', 'D&B file' from fx;

-- an approval cleared back to empty takes its open file-check task with it
select lives_ok($$
  insert into tradelines (client_id, opportunity_id, vendor, type, approved_on) select a, deal, 'Staples', 'net_terms', '2026-10-01' from fx;
  update tradelines set approved_on = null where vendor = 'Staples'$$, 'a member clears an approval');
select is((select row(l.check_task_id, (select count(*) from tasks t where t.title = 'Check the business credit files for Staples'))::text from tradelines l where l.vendor = 'Staples'),
  row(null::bigint, 0::bigint)::text, 'the open file-check task is gone, and the tradeline points at none');

reset role;
create temp table fx2 as select id as quill from tradelines where vendor = 'Quill Corp';
grant select on fx2 to authenticated;

-- ---------------------------------------------------------------- staff S (assigned to A), owner M2 of agency 2
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;

select is((select array_agg(distinct client_id) from tradelines), (select array[a] from fx), 'staff see the tradelines of their assigned clients only');
select is((select count(*) from tradeline_reports where client_id = (select b from fx)), 0::bigint, 'staff see no verified report of a client not assigned to them');
select throws_ok($$insert into tradelines (client_id, opportunity_id, vendor, type) select b, deal_b, 'V', 'net_terms' from fx$$, '42501', null, 'staff cannot add a tradeline to another client');
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select b, quill, 'equifax', '2026-10-02', 'Equifax file' from fx, fx2$$,
  '42501', null, 'staff cannot add a verified report to another client');
select is_empty($$update tradelines set terms = 'Net 60' where client_id = (select b from fx) returning id$$, 'staff cannot change another client''s tradeline');
select is_empty($$with r as (delete from tradeline_reports returning id), l as (delete from tradelines returning id) select id from r union all select id from l$$,
  'staff remove no tradeline and no verified report, even on their own client (FR35)');

do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;

select is((select count(*) from tradeline_reports where client_id = (select a from fx)) + (select count(*) from tradelines where client_id = (select a from fx)), 0::bigint,
  'another agency sees none of A''s tradelines or reports');
select throws_ok($$insert into tradelines (client_id, opportunity_id, vendor, type, approved_on) select a, deal, 'V', 'net_terms', '2026-10-09' from fx$$,
  '42501', 'client not found', 'another agency cannot add a tradeline to A: refused before anything is written, even a task');

-- ---------------------------------------------------------------- removal (FR35) and the report's source (FR34)
reset role;

select throws_ok($$delete from vault_documents where id = (select doc_a from fx)$$, '23503', null, 'a document a verified report names cannot be deleted');

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;

select isnt_empty($$delete from tradeline_reports where bureau = 'equifax' and tradeline_id = (select t from fx) returning id$$, 'an owner removes a verified report');
select results_eq(
  $$select actor_user_id, object_type, before from audit_log where action = 'tradeline_report.removed'$$,
  $$select '11111111-1111-1111-1111-111111111111'::uuid, 'tradeline_report'::text,
           jsonb_build_object('tradeline_id', t, 'bureau', 'equifax', 'seen_on', '2026-10-05', 'vault_document_id', null) from fx$$,
  'the removal writes one audit row: the owner, ids, the bureau and the date, no free text');
select lives_ok($$delete from tradeline_reports where tradeline_id = (select t from fx)$$, 'an owner removes the tradeline''s last verified report');
select is((select done_at from tasks where id = (select check_task_id from tradelines where vendor = 'Uline')), null, 'with no verified report left, the file check is open again');
select isnt_empty($$delete from tradelines where vendor = 'Grainger' returning id$$, 'an owner removes a tradeline with its report');
select is((select array_agg(action || ':' || actor_user_id order by id) from audit_log where action like 'tradeline%'),
  array['tradeline_report.removed:11111111-1111-1111-1111-111111111111', 'tradeline_report.removed:11111111-1111-1111-1111-111111111111',
        'tradeline.removed:11111111-1111-1111-1111-111111111111'],
  'a tradeline''s removal is one row; its reports go with it, not recorded one by one');

-- ---------------------------------------------------------------- catalog
reset role;

select is(
  (select array_agg(p.proname::text || ':' || (p.prosecdef and p.proconfig @> array['search_path=""'] and p.proowner = 'postgres'::regrole
                                     and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
                                     and not has_function_privilege('service_role', p.oid, 'execute'))::text order by p.proname)
   from pg_proc p where p.pronamespace = 'private'::regnamespace
     and p.proname in ('tradeline_approval_cleared', 'tradeline_check_task', 'tradeline_removed', 'tradeline_report_closes_check')),
  array['tradeline_approval_cleared:true', 'tradeline_check_task:true', 'tradeline_removed:true', 'tradeline_report_closes_check:true'],
  'the tradeline triggers are postgres-owned definers with an empty search_path that no API role may call');

-- a client's delete takes its document-linked reports with it, and writes no tradeline audit row
insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, vault_document_id) select a, t, 'dnb', '2026-10-01', doc_a from fx;
-- as the client-purge job deletes a client: the database owner (EN101: no member deletes a client row)
select lives_ok($$delete from clients where id = (select a from fx)$$, 'deleting a client that has a document-linked report succeeds');
select is((select count(*) from audit_log where action like 'tradeline%'), 3::bigint, 'the client''s cascade writes no tradeline audit row');

select * from finish();
rollback;
