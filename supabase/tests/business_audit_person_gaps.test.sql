begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Audit Batch C fix round 2, R-I1 (re-review 1; the reviewer's probe_m6.sql replayed): a person's after-hours gap is stored under the booking
-- check (fix round 1, M6), and the worker's save of that check never removes it. Fixtures as the superuser (rolled back); the two functions run
-- as the service role, as the server calls them.
insert into agencies (name) values ('agency-1');
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone) select id, 'A', 'ai-agency', 1, 'America/Chicago' from agencies;
insert into companies (client_id, name, domain) select id, 'Probe Spa', 'probe.example' from clients;
insert into business_audits (client_id, company_id, url, status) select c.client_id, c.id, 'https://probe.example/', 'running' from companies c;
create temp table fx as
select (select id from clients) as cl, (select id from business_audits) as au, now() + interval '150 seconds' as lock;
insert into business_audit_checks (client_id, audit_id, check_key, status, locked_until) select cl, au, 'booking', 'running', lock from fx;
insert into business_audit_checks (client_id, audit_id, check_key, status) select cl, au, 'response', 'person' from fx;
insert into business_audit_evidence (client_id, audit_id, check_key, kind, captured_at, note) select cl, au, 'response', 'person', now(), 'probe call' from fx;
-- a worker's own booking gap from an earlier run, which its next save replaces
insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select fx.cl, fx.au, a.company_id, 'booking', 'no_web_form', 'lack', 2, 'We did not find a contact form.', array[(select id from business_audit_evidence)], now()
  from fx join business_audits a on a.id = fx.au;
grant select on fx to service_role;

set local role service_role;
-- a person logs an after-hours call while the worker's booking check is still running
select business_audit_findings_replace((select cl from fx), (select au from fx), 'response', jsonb_build_array(jsonb_build_object(
  'key', 'after_hours_not_answered', 'kind', 'lack', 'severity', 4, 'sentence', 'Our call after business hours went to voicemail.', 'values', '[]'::jsonb,
  'check_key', 'booking', 'evidence_ids', jsonb_build_array((select id from business_audit_evidence)), 'measured_at', now())));
select is((select count(*) from business_audit_findings where key = 'after_hours_not_answered' and status = 'open'), 1::bigint, 'the person''s gap is stored');
-- then the worker saves its booking check: done, with no finding of its own this time
select business_audit_check_save((select cl from fx), (select k.id from business_audit_checks k where k.check_key = 'booking'), (select lock from fx),
  'done', null, '{}'::jsonb, 0, '[]'::jsonb, '[]'::jsonb);
select is((select status from business_audit_checks where check_key = 'booking'), 'done', 'the worker''s save went through');
select is((select count(*) from business_audit_findings where key = 'after_hours_not_answered' and status = 'open'), 1::bigint,
  'the worker''s booking save keeps the person''s after-hours gap');
select is((select count(*) from business_audit_findings where key = 'no_web_form'), 0::bigint, 'and still replaces the worker''s own booking gaps');
reset role;

select * from finish();
rollback;
