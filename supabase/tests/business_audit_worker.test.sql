begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Audit Task 7 (audit spec §4.2, §14; plan refresh §T7): the worker's claim and save (service role), its cron call and the Health problem
-- audit_behind. Fixtures (superuser; rolled back): agency 1 with client A (two companies, an audit on each, with a deal on the first) and
-- client Z (in Deleted, an audit); a demo agency with client D (an audit). Every audit has its automated checks queued.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name, is_demo) values ('agency-1', false), ('demo', true);
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies where name = 'agency-1';
insert into clients (agency_id, name, deleted_at)
  select a.id, v.n, v.d from agencies a join (values ('agency-1', 'A', null::timestamptz), ('agency-1', 'Z', now()), ('demo', 'D', null)) v (an, n, d) on v.an = a.name;
insert into companies (client_id, name, domain) select id, 'Lumen', 'lumen.example' from clients;
insert into companies (client_id, name, domain) select id, 'Harbor', 'harbor.example' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'Lena' from clients where name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'Lumen deal' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id;
insert into business_audits (client_id, company_id, opportunity_id, url, requested_by)
  select co.client_id, co.id, (select o.id from opportunities o where o.client_id = co.client_id), 'https://' || co.domain || '/', '11111111-1111-1111-1111-111111111111'
  from companies co;
insert into business_audit_checks (client_id, audit_id, check_key, status)
  select a.client_id, a.id, k, 'queued' from business_audits a, unnest(array['speed', 'search', 'answers', 'booking', 'tools', 'offers', 'basics', 'industry', 'social']) k;
insert into business_audit_checks (client_id, audit_id, check_key, status) select a.client_id, a.id, 'response', 'person' from business_audits a;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select a.id from business_audits a join companies c on c.id = a.company_id join clients k on k.id = a.client_id where k.name = 'A' and c.name = 'Lumen') as au1,
  (select a.id from business_audits a join companies c on c.id = a.company_id where c.name = 'Harbor') as au2;
create temp table claimed as select * from business_audit_claim(array['search', 'booking', 'tools', 'offers', 'basics', 'industry', 'social'], 1);

select is((select count(*) from claimed), 7::bigint, 'the claim takes the queued site checks of one audit');
select is((select array[min(audit_id), max(audit_id)] from claimed), (select array[au1, au1] from fx), 'the oldest audit''s, never a deleted client''s or a demo agency''s');
select is((select string_agg(distinct status || ':' || attempts, ',') from business_audit_checks where id in (select id from claimed)), 'running:1',
  'each claimed check is running, on its first try');
select ok((select bool_and(locked_until between now() + interval '149 seconds' and now() + interval '151 seconds') from claimed), 'under a 150-second lease');
select is((select string_agg(distinct url, ',') from claimed), 'https://lumen.example/', 'the claim hands the worker the audit''s address');
select is((select count(*) from business_audit_claim(array['search', 'booking', 'tools', 'offers', 'basics', 'industry', 'social'], 5)), 7::bigint,
  'a leased check is not claimed again: the next claim takes the other audit''s');
select is((select count(*) from business_audit_claim(array['search'], 5)), 0::bigint, 'and then nothing is left of those keys');

-- fix round 1, M1: a site opted out after its audit started is not read: its due checks of the claimed keys are skipped at claim time (AU-1:
-- the answer check here, since the speed check waits for the booking check the claims above hold)
insert into business_audit_optouts (agency_id, domain) select id, 'harbor.example' from agencies where name = 'agency-1';
select is((select array_agg(audit_id) from business_audit_claim(array['answers'], 5)), (select array[au1] from fx),
  'the claim never hands the worker a site opted out after its audit started');
select is((select array_agg(check_key || ':' || status || ':' || coalesce(reason_code, '') order by check_key) from business_audit_checks
           where audit_id = (select au2 from fx) and check_key in ('speed', 'answers')),
  array['answers:skipped:OPTED_OUT', 'speed:queued:'], 'its due checks of the claimed keys are skipped as opted out');
delete from business_audit_optouts where domain = 'harbor.example';

-- a stale lease writes nothing (R44)
select lives_ok($$select business_audit_check_save((select a from fx), (select id from claimed where check_key = 'booking'), '2000-01-01', 'done', null, '{}', 0, '[]', '[]')$$,
  'a save with a stale lease does nothing');
select is((select status from business_audit_checks where id = (select id from claimed where check_key = 'booking')), 'running', 'and leaves the check as it was');

-- a save with its evidence and findings
select lives_ok($$select business_audit_check_save((select a from fx), (select id from claimed where check_key = 'booking'), (select locked_until from claimed where check_key = 'booking'),
  'done', null, '{"texting": true}', 125,
  '[{"kind": "pages_read", "pages": ["https://lumen.example/", "https://lumen.example/about"], "captured_at": "2026-10-22T15:00:00Z"},
    {"kind": "page", "url": "https://lumen.example/", "quote": "Text us any time", "sha256": "0000000000000000000000000000000000000000000000000000000000000001", "captured_at": "2026-10-22T15:00:00Z"}]',
  '[{"key": "no_online_booking", "kind": "lack", "severity": 3, "sentence": "We did not find a way to book online on the 2 pages we read on Oct 22, 2026.", "values": [], "evidence": [0], "measured_at": "2026-10-22T15:00:00Z"},
    {"key": "no_web_form", "kind": "lack", "severity": 2, "sentence": "We did not find a contact form on the 2 pages we read on Oct 22, 2026.", "values": [], "evidence": [0, 1], "measured_at": "2026-10-22T15:00:00Z"}]')$$,
  'a save with its lease keeps the result');
select is((select array[status, coalesce(reason_code, '-'), cost_microcents::text] from business_audit_checks where id = (select id from claimed where check_key = 'booking')),
  array['done', '-', '125'], 'the check is done, with its cost');
select is((select count(*) from business_audit_findings f join business_audit_evidence e on e.id = any (f.evidence_ids) where f.audit_id = (select au1 from fx)), 3::bigint,
  'each finding names the evidence rows saved with it');
select is((select array[cardinality(pages)::text, encode(content_sha256, 'hex')] from business_audit_evidence where audit_id = (select au1 from fx) and kind = 'page' limit 1),
  array[null, '0000000000000000000000000000000000000000000000000000000000000001'], 'a page''s hash is kept, never its HTML');
select is((select cost_microcents from business_audits where id = (select au1 from fx)), 125::bigint, 'the audit adds the check''s cost');
select is((select status from business_audits where id = (select au1 from fx)), 'running', 'an audit with checks still queued or running stays running');
select is((select count(*) from tasks where title = 'Audit: send a test text (Lumen)' and assignee_user_id = '11111111-1111-1111-1111-111111111111'
           and opportunity_id is not null), 1::bigint, 'pages that show texting make the test-text task for the person who started the audit');
select throws_ok($$select business_audit_check_save((select a from fx), (select id from claimed where check_key = 'tools'), (select locked_until from claimed where check_key = 'tools'),
  'done', null, '{}', 0, '[]', '[{"key": "no_web_form", "kind": "lack", "severity": 2, "sentence": "x", "values": [], "evidence": [3], "measured_at": "2026-10-22T15:00:00Z"}]')$$,
  'BA005', null, 'a lack whose evidence was not saved with it is refused');

-- failures: tried once more, then failed
select lives_ok($$select business_audit_check_save((select a from fx), (select id from claimed where check_key = 'tools'), (select locked_until from claimed where check_key = 'tools'),
  'failed', 'READER_TIMEOUT', '{}', 0, '[]', '[]')$$, 'a failure on the first try is saved');
select is((select array[status, reason_code, coalesce(locked_until::text, '-')] from business_audit_checks where id = (select id from claimed where check_key = 'tools')),
  array['queued', 'READER_TIMEOUT', '-'], 'and goes back to the queue');
update business_audit_checks set status = 'running', attempts = 2, locked_until = now() - interval '1 second' where id = (select id from claimed where check_key = 'tools');
select is((select count(*) from business_audit_claim(array['tools'], 5)), 0::bigint, 'a check whose run was lost after its second try is not claimed again');
select is((select array[status, reason_code] from business_audit_checks where id = (select id from claimed where check_key = 'tools')), array['failed', 'CHECK_LOST'],
  'it fails as lost');

-- re-review 1 R2: the kick and the cron may claim at once. Every check the claim changes (lost, opted out, claimed) is first picked with
-- skip locked, in id order, so one claim never waits on rows another holds (no deadlock), and the audits then settle in id order.
select is((select array[(select count(*) from regexp_matches(d, 'update public\.business_audit_checks k', 'g')),
                        (select count(*) from regexp_matches(d, 'order by k\.id\s+for update of k skip locked', 'g')),
                        (select count(*) from regexp_matches(d, 'from public\.business_audits a where a\.id = any \(v_audits\) order by a\.id', 'g'))]
           from pg_get_functiondef('public.business_audit_claim(text[], integer)'::regprocedure) d),
  array[3, 3, 1]::bigint[], 'each of the claim''s three check updates takes its rows with skip locked first, and the audits settle in id order');

-- the audit moves to review when its last automated check is saved
update business_audit_checks set status = 'done', locked_until = null where audit_id = (select au1 from fx) and check_key not in ('social', 'response', 'tools');
select lives_ok($$select business_audit_check_save((select a from fx), (select id from claimed where check_key = 'social'), (select locked_until from claimed where check_key = 'social'),
  'person', null, '{}', 0, '[]', '[]')$$, 'the last automated check waits on a person');
select is((select status from business_audits where id = (select au1 from fx)), 'review', 'the audit moves to review when its last automated check is saved');

-- privileges, the cron call and Health
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.business_audit_claim(text[], integer)', 'public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb, jsonb)',
                             'private.call_audit_worker()']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, true, false, false, true], 'only the service role claims and saves; no API role calls the worker''s cron function');

select is((select schedule from cron.job where jobname = 'audit-worker'), '* * * * *', 'pg_cron calls the audit worker every minute');
select is(private.call_audit_worker(), null::bigint, 'with no Vault address it calls nothing');

-- audit_behind: queued checks untouched for more than 10 minutes, once the worker's address is in Vault; never a demo agency's or a client in
-- Deleted (their checks are never claimed)
select vault.create_secret('https://app.example/api/audit-worker', 'audit_worker_url');
alter table public.business_audit_checks disable trigger set_updated_at;
update business_audit_checks set updated_at = now() - interval '11 minutes' where status = 'queued' and client_id <> (select a from fx);
select private.health_check();
select is((select count(*) from health_problems where key = 'audit_behind' and resolved_at is null), 0::bigint, 'a demo agency''s or a deleted client''s queued checks are not behind');
update business_audit_checks set updated_at = now() - interval '11 minutes' where status = 'queued' and client_id = (select a from fx);
alter table public.business_audit_checks enable trigger set_updated_at;
select private.health_check();
select is((select words from health_problems where key = 'audit_behind' and resolved_at is null),
  'The audit worker is behind: audit checks queued more than 10 minutes ago have not run.', 'checks queued more than 10 minutes ago open audit_behind on Health');

select * from finish();
rollback;
