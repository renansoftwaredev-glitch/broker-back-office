begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(31);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- and nothing listed by an earlier run or by that delete, and no object an earlier run (an e2e upload) left in the bucket
delete from private.audit_evidence_removals;
do $$ begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects where bucket_id = 'audit-evidence';
  perform set_config('storage.allow_delete_query', 'false', true);
end $$;

-- Audit Task 15 (audit spec §9, §11; plan refresh §T15): the finding contract outbound reads, and the evidence files' retention.
-- Fixtures (superuser; rolled back). Agency 1: client A (Trifecta's own account) with companies Lumen and Old Co; client B (purged below)
-- and client D (in Deleted, the trash). Agency 2: client C. M owner, T staff assigned to A, S staff assigned to nothing, M2 owner of agency 2.
-- On A, Lumen: au_old (reviewed 10 days ago), au1 (reviewed 2 days ago: two open gaps, a dismissed one and an ok), au_run (running, newest).
-- Old Co: au_stale (reviewed, its gap measured 40 days ago). Storage: old (a screenshot of evidence captured 14 months ago, with a quote),
-- new (this week's screenshot), gone (a deleted audit's folder), abandoned (no evidence row, 2 days old), fresh (no evidence row yet,
-- just uploaded), a name not in the bucket's shape, B's file and D's orphan.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.n, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-1', 'D'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '77777777-7777-7777-7777-777777777777' from clients where name = 'A';
insert into companies (client_id, name) select id, 'Lumen' from clients;
insert into companies (client_id, name) select id, 'Old Co' from clients where name = 'A';
insert into business_audits (client_id, company_id, url, status, report, started_at, reviewed_at)
  select c.id, co.id, 'https://lumen.example/', v.s, case when v.s = 'done' then '{"v": 1}'::jsonb end, now() - v.ago, case when v.s = 'done' then now() - v.ago end
  from clients c join companies co on co.client_id = c.id and co.name = 'Lumen'
  join (values ('au_old', 'done', interval '10 days'), ('au1', 'done', interval '2 days'), ('au_run', 'running', interval '1 hour')) v (k, s, ago) on true
  where c.name = 'A';
insert into business_audits (client_id, company_id, url, status, report, started_at, reviewed_at)
  select c.id, co.id, 'https://old.example/', 'done', '{"v": 1}', now() - interval '41 days', now() - interval '40 days'
  from clients c join companies co on co.client_id = c.id and co.name = 'Old Co';
insert into business_audits (client_id, company_id, url, status)
  select c.id, co.id, 'https://lumen.example/', 'review' from clients c join companies co on co.client_id = c.id where c.name in ('B', 'D', 'C');

create temp table fx as
select
  (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b, (select id from clients where name = 'C') as c,
  (select id from clients where name = 'D') as d,
  (select id from companies where name = 'Lumen' and client_id = (select id from clients where name = 'A')) as co,
  (select id from companies where name = 'Old Co') as co_old,
  (select id from companies where name = 'Lumen' and client_id = (select id from clients where name = 'C')) as co_c,
  (select id from business_audits where status = 'done' and url = 'https://lumen.example/' order by reviewed_at limit 1) as au_old,
  (select id from business_audits where status = 'done' and url = 'https://lumen.example/' order by reviewed_at desc limit 1) as au1,
  (select id from business_audits where status = 'running') as au_run,
  (select id from business_audits where url = 'https://old.example/') as au_stale,
  (select id from business_audits where client_id = (select id from clients where name = 'B')) as au_b,
  (select id from business_audits where client_id = (select id from clients where name = 'D')) as au_d;
alter table fx add column p_old text, add column p_new text, add column p_gone text, add column p_abandoned text, add column p_fresh text, add column p_b text,
  add column p_d text, add column ev_old bigint, add column ev_new bigint, add column ev_d bigint;
update fx set
  p_old = a || '/' || au1 || '/' || gen_random_uuid() || '.png', p_new = a || '/' || au1 || '/' || gen_random_uuid() || '.jpg',
  p_gone = a || '/' || (au1 + 1000) || '/' || gen_random_uuid() || '.png', p_abandoned = a || '/' || au1 || '/' || gen_random_uuid() || '.webp',
  p_fresh = a || '/' || au1 || '/' || gen_random_uuid() || '.png', p_b = b || '/' || au_b || '/' || gen_random_uuid() || '.png',
  p_d = d || '/' || (au_d + 1000) || '/' || gen_random_uuid() || '.png';
grant select on fx to authenticated, service_role;

-- evidence: au1's old screenshot with a quote, its new one, a page; au_old's, au_run's and au_stale's pages; D's 14-month-old screenshot
insert into business_audit_evidence (client_id, audit_id, check_key, kind, url, captured_at, storage_path, quote)
  select a, au1, 'speed', 'screenshot', null, now() - interval '14 months', p_old, 'An old quote' from fx
  union all select a, au1, 'speed', 'screenshot', null, now() - interval '2 days', p_new, null from fx
  union all select a, au1, 'booking', 'page', 'https://lumen.example/', now() - interval '2 days', null, null from fx
  union all select a, au_old, 'booking', 'page', 'https://lumen.example/', now() - interval '10 days', null, null from fx
  union all select a, au_run, 'booking', 'page', 'https://lumen.example/', now(), null, null from fx
  union all select a, au_stale, 'booking', 'page', 'https://old.example/', now() - interval '40 days', null, null from fx
  union all select d, au_d, 'speed', 'screenshot', null, now() - interval '14 months', d || '/' || au_d || '/' || gen_random_uuid() || '.png', null from fx;
update fx set ev_old = (select id from business_audit_evidence where storage_path = fx.p_old),
              ev_new = (select id from business_audit_evidence where storage_path = fx.p_new),
              ev_d = (select id from business_audit_evidence where client_id = fx.d);
update clients set deleted_at = now() where id = (select d from fx);
insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at, status, dismissed_reason)
  select e.client_id, e.audit_id, a.company_id, 'booking', v.k, v.kind, v.sev, v.sentence, array[e.id], v.at, v.st, v.why
  from business_audit_evidence e join business_audits a on a.id = e.audit_id
  join (values
    ('au1', 'no_online_booking', 'lack', 3, 'We did not find a way to book online on the 9 pages we read.', now() - interval '2 days', 'open', null),
    ('au1', 'no_web_form', 'lack', 2, 'We did not find a web form on the 9 pages we read.', now() - interval '2 days', 'open', null),
    ('au1', 'no_faq', 'lack', 2, 'We did not find questions and answers on your home page.', now() - interval '2 days', 'dismissed', 'They answer by phone'),
    ('au1', 'booking_found', 'ok', 1, 'Your site takes bookings.', now() - interval '2 days', 'open', null),
    ('au_old', 'no_title', 'lack', 2, 'Your home page has no title.', now() - interval '10 days', 'open', null),
    ('au_run', 'no_description', 'lack', 2, 'Your home page has no description.', now(), 'open', null),
    ('au_stale', 'no_title', 'lack', 2, 'Your home page has no title.', now() - interval '40 days', 'open', null)) v (au, k, kind, sev, sentence, at, st, why)
  on e.kind = 'page' and e.audit_id = (select case v.au when 'au1' then au1 when 'au_old' then au_old when 'au_run' then au_run else au_stale end from fx);

-- the objects in the bucket, as uploads made them (the worker's and a person's); one name not in the bucket's shape
insert into storage.objects (bucket_id, name, created_at)
  select 'audit-evidence', v.n, now() - v.ago from fx, lateral (values
    (p_old, interval '14 months'), (p_new, interval '2 days'), (p_gone, interval '1 hour'), (p_abandoned, interval '2 days'), (p_fresh, interval '1 hour'),
    (p_b, interval '3 days'), (p_d, interval '3 days'), (a || '/' || au1 || '/notes.txt', interval '3 days'),
    ((select storage_path from business_audit_evidence where id = ev_d), interval '14 months')) v (n, ago);

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
-- what is listed for removal: path:client, by path
create function pg_temp.listed() returns text language sql as $$
  select coalesce(string_agg(r.storage_path || ':' || r.client_id, ',' order by r.storage_path), '') from private.audit_evidence_removals r;
$$;
-- the Storage API's removal of one object (a direct delete is refused unless allowed)
create function pg_temp.storage_removes(p_name text) returns void language plpgsql as $$
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects o where o.bucket_id = 'audit-evidence' and o.name = p_name;
  perform set_config('storage.allow_delete_query', 'false', true);
end $$;

-- ---------------------------------------------------------------- the finding contract (spec §11)

select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select is((select string_agg(key || ':' || severity, ',' order by severity desc, id) from business_audit_findings_for_company((select a from fx), (select co from fx))),
  'no_online_booking:3,no_web_form:2', 'the open gaps of the newest reviewed audit only: not a dismissed gap, an ok, an older audit or a running one');
select is((select array_agg(distinct audit_id) from business_audit_findings_for_company((select a from fx), (select co from fx))), array[(select au1 from fx)],
  'every row names its audit');
select is((select bool_and(v = 1 and kind = 'lack' and check_key = 'booking' and cardinality(evidence_ids) = 1 and not stale and measured_at is not null
                           and sentence like 'We did not find%')
           from business_audit_findings_for_company((select a from fx), (select co from fx))),
  true, 'version 1: id, kind, severity, measured_at, the proof, the plain sentence, its key and check');
select is((select bool_and(stale) from business_audit_findings_for_company((select a from fx), (select co_old from fx))), true,
  'a gap measured more than 30 days ago is marked stale');
select is((select count(*) from business_audit_findings_for_company((select a from fx), (select co_c from fx))), 0::bigint,
  'another client''s company gives nothing');
reset role;

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok($$select * from business_audit_findings_for_company((select a from fx), (select co from fx))$$, '42501', null,
  'staff not assigned to the account read no finding');
reset role;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
set local role authenticated;
select throws_ok($$select * from business_audit_findings_for_company((select a from fx), (select co from fx))$$, '42501', null,
  'another agency''s owner reaches nothing');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is((select count(*) from business_audit_findings_for_company((select a from fx), (select co from fx))), 2::bigint, 'the owner reads the same');
reset role;

select is((select array_agg(has_function_privilege(r, 'public.business_audit_findings_for_company(bigint, bigint)', 'execute') order by r)
           from unnest(array['anon', 'authenticated']) r), array[false, true], 'members read the contract; anon never');
select is((select p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""'] from pg_proc p
           where p.oid = 'public.business_audit_findings_for_company(bigint, bigint)'::regprocedure), true,
  'the contract is a stable definer with an empty search_path');

-- ---------------------------------------------------------------- the removal list: the purge's trigger

delete from clients where id = (select b from fx);
select is(pg_temp.listed(), (select p_b || ':' || b from fx), 'a deleted client''s files are listed in the delete''s own statement');

-- ---------------------------------------------------------------- the nightly pass: the 13-month expiry and the orphans

select is(private.business_audit_retention(), 3, 'the pass lists the expired screenshot, the deleted audit''s file and the abandoned upload');
select is(pg_temp.listed(),
  (select string_agg(x, ',' order by x) from fx, unnest(array[p_old || ':' || a, p_gone || ':' || a, p_abandoned || ':' || a, p_b || ':' || b]) x),
  'listed: those three and the purged client''s file; never the new screenshot, a fresh upload, a name not in the bucket''s shape or a client in Deleted');
select is((select storage_path is null and quote is null and captured_at < now() - interval '13 months' from business_audit_evidence where id = (select ev_old from fx)),
  true, 'an expired screenshot loses its path and its quote, and the dated row stays');
select is((select storage_path from business_audit_evidence where id = (select ev_new from fx)), (select p_new from fx), 'a newer screenshot keeps its path');
select isnt((select storage_path from business_audit_evidence where id = (select ev_d from fx)), null, 'a client in Deleted keeps its files: it may be restored');
select is(private.business_audit_retention(), 0, 'a second pass lists nothing new');

-- ---------------------------------------------------------------- the worker's two calls (service role)

create temp table want as select pg_temp.listed() as listed;
grant select on want to service_role;
set local role service_role;
select is((select string_agg(storage_path || ':' || client_id, ',' order by storage_path) from business_audit_removals_due(1000)), (select listed from want),
  'due: everything listed');
select is((select count(*) from business_audit_removals_due(1)), 1::bigint, 'in batches of p_limit');
-- at most 1000 a call, with more than 1000 listed (review M-4: four listed rows could not show the cap); the extra rows go again after
reset role;
create temp table bulk as select a || '/' || au1 || '/' || gen_random_uuid() || '.png' as storage_path, a as client_id from fx, generate_series(1, 1001);
insert into private.audit_evidence_removals (storage_path, client_id) select storage_path, client_id from bulk;
set local role service_role;
select is((select count(*) from business_audit_removals_due(100000)), 1000::bigint, 'and at most 1000 a call, with 1,005 listed');
reset role;
delete from private.audit_evidence_removals where storage_path in (select storage_path from bulk);
set local role service_role;
select is(business_audit_removals_done((select a from fx), array[(select p_old from fx), (select p_gone from fx)]), 0,
  'a file still in Storage stays listed (a Storage error leaves its row)');
reset role;
select pg_temp.storage_removes((select p_old from fx));
set local role service_role;
select is(business_audit_removals_done((select c from fx), array[(select p_old from fx)]), 0, 'another client''s call never drops A''s paths');
select is(business_audit_removals_done((select a from fx), array[(select p_old from fx), (select p_gone from fx)]), 1, 'the removed one is dropped, the other stays');
select is(business_audit_removals_done((select a from fx), array[(select p_old from fx)]), 0, 'done again drops nothing twice');
reset role;
-- a listed path an evidence row names again, and a listed file of a client in Deleted, are never due
insert into private.audit_evidence_removals (storage_path, client_id) select p_new, a from fx union all select p_d, d from fx;
set local role service_role;
select is((select count(*) from business_audit_removals_due(1000) where storage_path in ((select p_new from fx), (select p_d from fx))), 0::bigint,
  'a file in use is never due, nor one of a client in Deleted');
reset role;

-- ---------------------------------------------------------------- grants and the schedule

select is((select relrowsecurity from pg_class where oid = 'private.audit_evidence_removals'::regclass), true, 'the removal list has row-level security');
select is((select array_agg(has_table_privilege(r, 'private.audit_evidence_removals', 'select') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'no API role reads the list');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.business_audit_removals_done(bigint, text[])', 'public.business_audit_removals_due(int)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true], 'the removal calls are the service role''s only');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.business_audit_clients_list_files()', 'private.business_audit_retention()']) f, unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, false], 'the pass and the trigger are executable by no API role');
select is((select string_agg(p.proname || ':' || p.prosecdef, ',' order by p.proname) from pg_proc p
           where p.proname in ('business_audit_removals_due', 'business_audit_removals_done', 'business_audit_retention', 'business_audit_clients_list_files')
             and p.proconfig @> array['search_path=""']),
  'business_audit_clients_list_files:true,business_audit_removals_done:true,business_audit_removals_due:true,business_audit_retention:true',
  'all four are definers with an empty search_path');
select is((select schedule || ' ' || command from cron.job where jobname = 'audit-evidence-retention'), '5 3 * * * select private.business_audit_retention()',
  'the pass runs nightly at 03:05 UTC');

select * from finish();
rollback;
