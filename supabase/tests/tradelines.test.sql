begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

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
-- the first verified report closes that task.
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
  (select d.id from vault_documents d join clients cl on cl.id = d.client_id where cl.name = 'A') as doc_a,
  (select d.id from vault_documents d join clients cl on cl.id = d.client_id where cl.name = 'C') as doc_c,
  (select id from tradelines where vendor = 'Uline') as t,
  (select id from tasks where title = 'Call the vendor') as other_task;
grant select on fx to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', p_aal)::text, true);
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

-- verified on file: one row per bureau, from this client's own vault; the first closes the file check
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on) select a, t, 'dnb', current_date from fx union all select a, t, 'dnb', current_date from fx$$, '23505', null, 'one verified row per bureau');
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on) select a, t, 'transunion', current_date from fx$$,
  '23514', null, 'a verified report is from D&B, Experian or Equifax');
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on) select a, t, 'dnb', null from fx$$,
  '23502', null, 'a verified report has the date it was seen');
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, vault_document_id) select a, t, 'dnb', current_date, doc_c from fx$$,
  '23503', null, 'the report it was seen on is from this client''s own vault');
select lives_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, vault_document_id) select a, t, 'dnb', '2026-12-01', doc_a from fx$$,
  'a member records a verified report with the credit report it was seen on');
select is((select done_at is not null from tasks where id = (select check_task_id from tradelines where vendor = 'Uline')), true, 'the first verified report closes the check task');
select is(
  (select row(l.claimed_bureaus, (select array_agg(r.bureau) from tradeline_reports r where r.tradeline_id = l.id))::text from tradelines l where l.vendor = 'Uline'),
  row('{dnb,experian}'::text[], '{dnb}'::text[])::text, 'a verified report leaves the vendor''s claim as it was: the two lists never merge');

-- an approval recorded after the tradeline was already seen on a file asks for no check
select lives_ok($$
  insert into tradelines (client_id, opportunity_id, vendor, type) select a, deal, 'Grainger', 'net_terms' from fx;
  insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on) select a, (select id from tradelines where vendor = 'Grainger'), 'experian', '2026-10-01' from fx;
  update tradelines set approved_on = '2026-09-01' where vendor = 'Grainger'$$, 'a tradeline already seen on a file is approved');
select is((select check_task_id from tradelines where vendor = 'Grainger'), null, 'an approval after a verified report asks for no file check');

-- a member deletes the file-check task: the tradeline then points at no task
delete from tasks where id = (select check_task_id from tradelines where vendor = 'Quill Corp');
select is((select check_task_id from tradelines where vendor = 'Quill Corp'), null, 'deleting the file-check task leaves the tradeline with none');

-- ---------------------------------------------------------------- staff S (assigned to A), owner M2 of agency 2
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;

select is((select array_agg(distinct client_id) from tradelines), (select array[a] from fx), 'staff see the tradelines of their assigned clients only');

do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;

select is((select count(*) from tradeline_reports where client_id = (select a from fx)) + (select count(*) from tradelines where client_id = (select a from fx)), 0::bigint,
  'another agency sees none of A''s tradelines or reports');

-- ---------------------------------------------------------------- catalog
reset role;

select is(
  (select array_agg(p.proname::text || ':' || (p.prosecdef and p.proconfig @> array['search_path=""'] and p.proowner = 'postgres'::regrole
                                     and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
                                     and not has_function_privilege('service_role', p.oid, 'execute'))::text order by p.proname)
   from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname in ('tradeline_check_task', 'tradeline_report_closes_check')),
  array['tradeline_check_task:true', 'tradeline_report_closes_check:true'],
  'the tradeline triggers are postgres-owned definers with an empty search_path that no API role may call');

select * from finish();
rollback;
