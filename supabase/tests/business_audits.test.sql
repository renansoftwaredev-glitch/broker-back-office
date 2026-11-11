begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(27);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Audit Task 2 (audit spec §9, §13; refresh §T2): the audit tables behind row-level security, written by functions only, and the private
-- evidence bucket with no storage policy (the vault's signed-URL pattern).
-- Fixtures (superuser; rolled back). Agency 1: client A (Trifecta's own ai-agency account) with a company and a deal, client B (hvac).
-- Agency 2: client C. M owner, D admin, T staff assigned to A, S staff assigned to B only, M2 owner of agency 2, O outsider.
-- On A: audit au1 with evidence ev1, audit au2 (another company) with evidence ev2, and au_done with a frozen report.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name)
  select a.id, v.n from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('A', '77777777-7777-7777-7777-777777777777'), ('B', '44444444-4444-4444-4444-444444444444')) v (n, u) on v.n = c.name;
insert into companies (client_id, name, domain) select id, 'Lumen ' || name, 'lumen.example' from clients;
insert into companies (client_id, name, domain) select id, 'Harbor', 'harbor.example' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'deal' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id;
insert into business_audits (client_id, company_id, opportunity_id, url, requested_by)
  select c.id, co.id, o.id, 'https://lumen.example/', '11111111-1111-1111-1111-111111111111'
  from clients c join companies co on co.client_id = c.id and co.name like 'Lumen%' join opportunities o on o.client_id = c.id where c.name = 'A';
insert into business_audits (client_id, company_id, url, status)
  select c.id, co.id, 'https://harbor.example/', 'review' from clients c join companies co on co.client_id = c.id and co.name = 'Harbor';
insert into business_audits (client_id, company_id, url, status, report)
  select c.id, co.id, 'https://harbor.example/', 'done', '{"v": 1}' from clients c join companies co on co.client_id = c.id and co.name = 'Harbor';
insert into business_audit_checks (client_id, audit_id, check_key, status) select client_id, id, 'booking', 'queued' from business_audits;
insert into business_audit_evidence (client_id, audit_id, check_key, kind, url, captured_at)
  select client_id, id, 'booking', 'page', 'https://lumen.example/', now() from business_audits;
insert into business_audit_optouts (agency_id, domain, reason) select id, 'optedout.example', 'asked' from agencies where name = 'agency-1';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from companies where name = 'Lumen A') as co,
  (select id from business_audits where url = 'https://lumen.example/' and client_id = (select id from clients where name = 'A')) as au1,
  (select id from business_audits where status = 'review') as au2,
  (select id from business_audits where status = 'done') as au_done;
alter table fx add column ev1 bigint, add column ev2 bigint;
update fx set ev1 = (select id from business_audit_evidence where audit_id = fx.au1), ev2 = (select id from business_audit_evidence where audit_id = fx.au2);
grant select on fx to authenticated;

-- as superuser, so the trigger refuses, not row-level security
select throws_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, measured_at)
  select a, au1, co, 'booking', 'no_online_booking', 'lack', 3, 'x', now() from fx$$,
  'BA005', 'Every gap needs its evidence.', 'a lack without evidence is refused with BA005');
select throws_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select a, au1, co, 'booking', 'no_online_booking', 'lack', 3, 'x', array[ev2], now() from fx$$,
  'BA005', null, 'evidence from another audit does not count');
select throws_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select a, au1, co, 'booking', 'no_online_booking', 'lack', 3, 'x', array[ev1, null], now() from fx$$,
  'BA005', null, 'a null among the evidence ids does not count');
select lives_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select a, au1, co, 'booking', 'no_online_booking', 'lack', 3, 'We did not find a way to book online.', array[ev1], now() from fx$$,
  'a lack with its own audit''s evidence is kept');
select throws_ok($$update business_audit_findings set evidence_ids = '{}' where audit_id = (select au1 from fx)$$,
  'BA005', null, 'nor can a kept lack lose its evidence');
select lives_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, measured_at)
  select a, au1, co, 'tools', 'tool_seen', 'info', 1, 'We saw a chat tool.', now() from fx$$, 'information needs no evidence');
select throws_ok($$update business_audit_findings set status = 'dismissed' where key = 'tool_seen'$$, '23514', null, 'a dismissal needs its reason');
select throws_ok($$insert into business_audit_evidence (client_id, audit_id, check_key, kind, captured_at, storage_path)
  select a, au1, 'speed', 'screenshot', now(), a || '/' || au2 || '/' || gen_random_uuid() || '.jpg' from fx$$,
  '23514', null, 'an evidence file lies in its own audit''s folder');
select lives_ok($$insert into business_audit_evidence (client_id, audit_id, check_key, kind, captured_at, storage_path)
  select a, au1, 'speed', 'screenshot', now(), a || '/' || au1 || '/' || gen_random_uuid() || '.jpg' from fx$$, 'a screenshot in its own folder is kept');

-- freeze and the one running audit
select throws_ok($$update business_audits set report = '{"v": 2}' where id = (select au_done from fx)$$, '22023', null, 'a frozen report cannot change');
select throws_ok($$update business_audits set status = 'review' where id = (select au_done from fx)$$, '22023', null, 'nor can its status');
select throws_ok($$insert into business_audits (client_id, company_id, url) select a, co, 'https://lumen.example/again' from fx$$,
  '23505', null, 'one running audit per company');

-- staff T, assigned to Trifecta's account A
select set_config('request.jwt.claims', '{"sub":"77777777-7777-7777-7777-777777777777","session_id":"77777777-7777-7777-7777-777777777777","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from business_audits), 3::bigint, 'staff assigned to the Trifecta account read its audits');
select is((select array[(select count(*) from business_audit_checks), (select count(*) from business_audit_evidence), (select count(*) from business_audit_findings)]),
  array[3, 4, 2]::bigint[], 'and their checks, evidence and findings');
select is((select count(*) from business_audit_optouts), 0::bigint, 'staff do not read the opt-out list');
select throws_ok($$insert into business_audits (client_id, company_id, url) select a, co, 'https://x.example' from fx$$, '42501', null, 'no one writes audit tables directly');
reset role;

-- owner M: reads everything of the agency, still writes nothing directly
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from business_audit_optouts), 1::bigint, 'an owner reads the agency''s opt-out list');
select throws_ok($$update business_audit_findings set sentence = 'x'$$, '42501', null, 'not even an owner updates a finding directly');
select throws_ok($$delete from business_audits$$, '42501', null, 'nor deletes an audit directly');
select throws_ok($$insert into business_audit_optouts (agency_id, domain) select agency_id, 'x.example' from clients where id = (select a from fx)$$,
  '42501', null, 'nor writes the opt-out list directly');
reset role;

-- staff S (assigned to B only), the other agency's owner, an outsider
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from business_audits) + (select count(*) from business_audit_checks), 0::bigint, 'staff not assigned to the Trifecta account read no audit row');
reset role;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from business_audit_evidence) + (select count(*) from business_audit_findings) + (select count(*) from business_audit_optouts), 0::bigint,
  'another agency reads nothing');
reset role;

-- the evidence bucket: private, 5 MB, images only, and no storage policy (the service role signs upload and download addresses)
select is((select array[public::text, file_size_limit::text, array_to_string(allowed_mime_types, ',')] from storage.buckets where id = 'audit-evidence'),
  array['false', '5242880', 'image/png,image/jpeg,image/webp'], 'the audit-evidence bucket is private, 5 MB, png, jpeg and webp');
select is((select count(*) from pg_policies where schemaname = 'storage' and coalesce(qual, '') || coalesce(with_check, '') like '%audit-evidence%'), 0::bigint,
  'no storage policy opens the audit-evidence bucket');
select is((select count(*) from information_schema.role_table_grants where grantee = 'anon' and table_name like 'business_audit%'), 0::bigint, 'anon holds nothing on the audit tables');

-- deleting an audit removes its rows
delete from business_audits where id = (select au1 from fx);
select is((select count(*) from business_audit_checks where audit_id = (select au1 from fx)) + (select count(*) from business_audit_evidence where audit_id = (select au1 from fx))
  + (select count(*) from business_audit_findings where audit_id = (select au1 from fx)), 0::bigint, 'deleting an audit removes its rows');
-- and deleting the company removes its audits
delete from companies where name = 'Harbor';
select is((select count(*) from business_audits where id in ((select au2 from fx), (select au_done from fx))), 0::bigint, 'deleting the company removes its audits');

select * from finish();
rollback;
