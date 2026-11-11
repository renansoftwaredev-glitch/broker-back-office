begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(41);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6a-3 (Ruling EN414; EN428 C2, C22, C28): the light audit and the finding contract v2.
-- Fixtures (superuser; rolled back). Agency 1: client A (Trifecta's own ai-agency account) with companies Lumen, Other, Other2, Opted (its
-- site opted out), Fresh and Fresh2; client N (not an own account) with N Co. A demo agency's own account Dm with Demo Co. Agency 2: its
-- owner M2. M owner and T staff assigned to A in agency 1.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', false), ('agency-demo', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select a.id, v.n, v.p, case when v.p is not null then 1 end, 'America/Chicago'
  from agencies a join (values ('agency-1', 'A', 'ai-agency'), ('agency-1', 'N', null), ('agency-demo', 'Dm', 'ai-agency')) v (an, n, p) on v.an = a.name;
insert into client_plans (client_id, internal) select id, true from clients where name in ('A', 'Dm')
  on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '77777777-7777-7777-7777-777777777777' from clients where name = 'A';
insert into companies (client_id, name, domain)
  select c.id, v.n, v.d from clients c join (values
    ('A', 'Lumen', 'lumen.example'), ('A', 'Other', 'other.example'), ('A', 'Other2', 'other2.example'), ('A', 'Opted', 'opted.example'),
    ('A', 'Fresh', 'fresh.example'), ('A', 'Fresh2', 'fresh2.example'), ('N', 'N Co', 'nco.example'), ('Dm', 'Demo Co', 'demo.example')) v (cn, n, d) on v.cn = c.name;
insert into business_audit_optouts (agency_id, domain) select id, 'opted.example' from agencies where name = 'agency-1';

create temp table fx as
select (select id from agencies where name = 'agency-1') as a1, (select id from clients where name = 'A') as a, (select id from clients where name = 'N') as n,
       (select id from clients where name = 'Dm') as dm,
       (select id from companies where name = 'Lumen') as co, (select id from companies where name = 'Other') as co_other,
       (select id from companies where name = 'Other2') as co_other2, (select id from companies where name = 'Opted') as co_opted,
       (select id from companies where name = 'Fresh') as co_fresh, (select id from companies where name = 'N Co') as co_n,
       (select id from companies where name = 'Demo Co') as co_demo;
-- Task R6f-2 (carry C246): Lumen's deal (its contact), and Other's deal, in A's Sales
insert into pipelines (client_id, key, name) select a, 'sales', 'Sales' from fx;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'replied', 'Replied / Interested' from pipelines;
insert into contacts (client_id, first_name, company_id) select a, v.n, v.co from fx, (values ('Lu', (select co from fx)), ('Ot', (select co_other from fx))) v (n, co);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name)
  select p.client_id, p.id, s.id, k.id, k.company_id, k.first_name || ' deal'
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id;
create temp table deals as select (select id from opportunities where name = 'Lu deal') as lumen, (select id from opportunities where name = 'Ot deal') as other;
grant select on deals to authenticated, service_role;
create temp table started (k text, id bigint);
grant select on fx to authenticated, service_role;
grant all on started to authenticated, service_role;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
-- an audit's checks as key:status[:reason], by key
create function pg_temp.checks(p_audit bigint) returns text language sql as $$
  select string_agg(check_key || ':' || status || coalesce(':' || reason_code, ''), ',' order by check_key) from public.business_audit_checks where audit_id = p_audit;
$$;
create function pg_temp.audit(p_k text) returns bigint language sql as $$ select id from started where k = p_k $$;

-- ---------------------------------------------------------------- the light start (the service role's entry point)
set local role service_role;
insert into started select 'light', business_audit_light_start((select a from fx), (select co from fx), 'https://lumen.example/', 'med-spa');
insert into started select 'demo', business_audit_light_start((select dm from fx), (select co_demo from fx), 'https://demo.example/', 'med-spa');
reset role;

select is(pg_temp.checks(pg_temp.audit('light')), 'basics:queued,booking:queued,industry:queued,offers:queued,search:queued,speed:queued,tools:queued',
  'a light audit has exactly the 7 automated checks, queued for the worker');
select is((select mode || ':' || status || ':' || coalesce(requested_by::text, '-') || ':' || coalesce(pack_key, '-') || ':' || tasks_optional
           from business_audits where id = pg_temp.audit('light')),
  'light:running:-:med-spa:false', 'it is a light audit, running, requested by no person');
select is_empty($$select 1 from tasks where client_id = (select a from fx)$$, 'a light start makes no person task');
select is((select status || ':' || pg_temp.checks(id) from business_audits where id = pg_temp.audit('demo')),
  'auto_done:basics:skipped:DEMO,booking:skipped:DEMO,industry:skipped:DEMO,offers:skipped:DEMO,search:skipped:DEMO,speed:skipped:DEMO,tools:skipped:DEMO',
  'a demo agency''s light audit calls nothing and ends auto_done at once');

set local role service_role;
select throws_ok($$select business_audit_light_start((select a from fx), (select co from fx), 'https://lumen.example/', null)$$, 'BA004', null,
  'BA004: one running audit per company, a light one too');
select throws_ok($$select business_audit_light_start((select a from fx), (select co_opted from fx), 'https://opted.example/', null)$$, 'BA002', null,
  'BA002: a site that asked not to be read is never checked');
select throws_ok($$select business_audit_light_start((select n from fx), (select co_n from fx), 'https://nco.example/', null)$$, 'BA001', null,
  'BA001: only the agency''s own account');
reset role;

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$select business_audit_light_start((select a from fx), (select co_fresh from fx), 'https://fresh.example/', null)$$, '42501', null,
  'members cannot start a light audit');
reset role;

-- ---------------------------------------------------------------- the worker finishes it
create temp table claimed as select * from business_audit_claim(array['speed', 'search', 'answers', 'booking', 'tools', 'offers', 'basics', 'industry', 'social'], 5);
-- AU-1 (spec §7.1): the speed check waits for the booking check, so the worker takes it on its next claim (a save of a check no longer
-- running does nothing, so the loop saves each claimed check once)
select is((select count(*) from claimed where audit_id = pg_temp.audit('light')), 6::bigint, 'the worker claims its 6 site checks; its speed check waits for the booking check');
do $$
declare c record;
begin
  for c in select * from claimed order by id loop
    perform public.business_audit_check_save(c.client_id, c.id, c.locked_until, 'done', null,
      case when c.check_key = 'booking' then '{"texting": true}' else '{}' end::jsonb, 0,
      case when c.check_key = 'search' then jsonb_build_array(jsonb_build_object('kind', 'page', 'url', 'https://lumen.example/', 'captured_at', now())) else '[]' end,
      case when c.check_key = 'search' then jsonb_build_array(jsonb_build_object('key', 'no_title', 'kind', 'lack', 'severity', 2, 'sentence', 'Your home page has no title.',
                                                                                   'evidence', jsonb_build_array(0), 'measured_at', now())) else '[]' end);
  end loop;
end $$;
insert into claimed select * from business_audit_claim(array['speed'], 5);
select is((select count(*) from claimed where audit_id = pg_temp.audit('light')), 7::bigint, 'then its speed check: the worker claims its 7 checks');
do $$
declare c record;
begin
  for c in select * from claimed order by id loop
    perform public.business_audit_check_save(c.client_id, c.id, c.locked_until, 'done', null,
      case when c.check_key = 'booking' then '{"texting": true}' else '{}' end::jsonb, 0,
      case when c.check_key = 'search' then jsonb_build_array(jsonb_build_object('kind', 'page', 'url', 'https://lumen.example/', 'captured_at', now())) else '[]' end,
      case when c.check_key = 'search' then jsonb_build_array(jsonb_build_object('key', 'no_title', 'kind', 'lack', 'severity', 2, 'sentence', 'Your home page has no title.',
                                                                                   'evidence', jsonb_build_array(0), 'measured_at', now())) else '[]' end);
  end loop;
end $$;
select is((select status from business_audits where id = pg_temp.audit('light')), 'auto_done', 'once its checks are done, a light audit ends auto_done, never review');
select is_empty($$select 1 from tasks where client_id = (select a from fx)$$, 'a light audit creates no task, even when its site shows texting');
select is((select string_agg(key || ':' || origin, ',') from business_audit_findings where audit_id = pg_temp.audit('light')), 'no_title:automatic',
  'the worker''s findings are automatic');

-- no review, no freeze, nothing added by a person
set local role service_role;
select throws_ok($$select business_audit_review((select a from fx), pg_temp.audit('light'), '{"v": 1}', '11111111-1111-1111-1111-111111111111', null)$$, '22023', null,
  'business_audit_review refuses a light audit');
reset role;
select throws_ok($$update business_audits set status = 'done', report = '{"v": 1}', reviewed_at = now() where id = pg_temp.audit('light')$$, '23514', null,
  'a light audit can never be done, reviewed or frozen');
select throws_ok($$insert into business_audits (client_id, company_id, url, status) select a, co_fresh, 'https://fresh.example/', 'auto_done' from fx$$, '23514', null,
  'only a light audit ends auto_done');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$select business_audit_finding_dismiss((select a from fx), (select id from business_audit_findings where audit_id = pg_temp.audit('light')), 'Not true', true)$$,
  '22023', null, 'people add nothing to a light audit (business_audit_open)');
reset role;

-- ---------------------------------------------------------------- the contract: v1 unchanged, v2 for the worker
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select is((select count(*) from business_audit_findings_for_company((select a from fx), (select co from fx))), 0::bigint,
  'v1 returns nothing for a company with only a light audit');
select throws_ok($$select * from business_audit_findings_v2_for_worker((select a from fx), (select co from fx))$$, '42501', null,
  'v2 for the worker is refused to members');
reset role;
set local role service_role;
select is((select string_agg(key || ':' || mode || ':' || origin || ':' || status || ':' || v, ',') from business_audit_findings_v2_for_worker((select a from fx), (select co from fx))),
  'no_title:light:automatic:auto_done:2', 'v2 returns the light audit''s open findings, automatic, for the service role');
reset role;

-- a newer reviewed audit hides the light one; a light audit newer than the reviewed one is returned beside it
insert into business_audits (client_id, company_id, url, status, report, started_at, reviewed_at)
  select a, co, 'https://lumen.example/', 'done', '{"v": 1}', now(), now() from fx;
insert into started select 'full', max(id) from business_audits where mode = 'full';
insert into business_audits (client_id, company_id, url, status, report, started_at, reviewed_at)
  select a, co_other, 'https://other.example/', 'done', '{"v": 1}', now() - interval '10 days', now() - interval '9 days' from fx;
insert into started select 'other_full', max(id) from business_audits where mode = 'full';
insert into business_audits (client_id, company_id, url, mode, status, started_at) select a, co_other, 'https://other.example/', 'light', 'auto_done', now() from fx;
insert into started select 'other_light', max(id) from business_audits where mode = 'light';
insert into business_audit_evidence (client_id, audit_id, check_key, kind, url, captured_at)
  select (select a from fx), pg_temp.audit(k), 'booking', 'page', 'https://lumen.example/', now() from unnest(array['full', 'other_full', 'other_light']) k;
insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select e.client_id, e.audit_id, a.company_id, 'booking', v.key, 'lack', 2, v.sentence, array[e.id], now()
  from business_audit_evidence e join business_audits a on a.id = e.audit_id
  join (values ('full', 'no_web_form', 'We did not find a web form.'), ('other_full', 'no_web_form', 'We did not find a web form.'),
               ('other_light', 'no_online_booking', 'We did not find a way to book online.')) v (k, key, sentence) on e.audit_id = pg_temp.audit(v.k);

set local role service_role;
select is((select string_agg(key || ':' || mode || ':' || status, ',' order by id) from business_audit_findings_v2_for_worker((select a from fx), (select co from fx))),
  'no_web_form:full:done', 'a newer reviewed audit hides the light one in v2');
select is((select string_agg(key || ':' || mode || ':' || status, ',' order by key) from business_audit_findings_v2_for_worker((select a from fx), (select co_other from fx))),
  'no_online_booking:light:auto_done,no_web_form:full:done', 'v2 also returns the open findings of a light audit newer than the reviewed one');
reset role;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select is((select string_agg(key || ':' || v || ':' || audit_id, ',') from business_audit_findings_for_company((select a from fx), (select co_other from fx))),
  'no_web_form:1:' || pg_temp.audit('other_full'), 'v1 still returns only the reviewed audit''s findings');
reset role;

-- ---------------------------------------------------------------- a person's findings are person findings
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
insert into started select 'people', business_audit_start((select a from fx), 'https://other2.example/', (select co_other2 from fx), null, null, 'med-spa', null, 'Austin, TX', true);
reset role;
select is((select mode || ':' || requested_by from business_audits where id = pg_temp.audit('people')), 'full:77777777-7777-7777-7777-777777777777',
  'a person''s start is a full audit, as before');
do $$ begin
  perform public.business_audit_findings_replace((select a from fx), pg_temp.audit('people'), 'ads',
    jsonb_build_array(jsonb_build_object('key', 'ads_running', 'kind', 'info', 'severity', 1, 'sentence', 'We saw ads running.', 'measured_at', now())));
end $$;
select is((select string_agg(key || ':' || origin, ',' order by key) from business_audit_findings where audit_id = pg_temp.audit('people')),
  'ads_running:person,profile_not_found:person', 'a person''s findings (Not on Google, the person checks) are person findings');

-- ---------------------------------------------------------------- the monthly light cap (BA008)
insert into business_audits (client_id, company_id, url, pack_key, mode, status)
  select a, co, 'https://lumen.example/', 'med-spa', 'light', 'auto_done' from fx, generate_series(1, 998);
select is((select count(*) from business_audits a join clients c on c.id = a.client_id where c.agency_id = (select a1 from fx) and a.mode = 'light'), 1000::bigint,
  'the agency has 1,000 light audits this month (the demo agency''s is not its)');
set local role service_role;
select throws_ok($$select business_audit_light_start((select a from fx), (select co_fresh from fx), 'https://fresh.example/', null)$$, 'BA008',
  'This month''s light check limit is reached.', 'the 1,001st light audit in a month raises BA008');
reset role;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select lives_ok($$select business_audit_start((select a from fx), 'https://fresh2.example/', null, 'Fresh2', null, null, null, null, false)$$,
  'light audits never count against the 200 full audits');
reset role;

-- ---------------------------------------------------------------- a full audit for a positive reply (EN428 C28)
set local role service_role;
select throws_ok($$select business_audit_reply_start((select a from fx), (select co from fx), '22222222-2222-2222-2222-222222222222', (select lumen from deals))$$,
  '42501', null, 'the run owner must reach the client');
-- C246: the deal must be the company's own, so one prospect's audit never lands on another prospect's deal. R6f-3 (M1): with a deal of
-- another company the audit still starts, without the deal (as before C246)
insert into started select 'mismatch', business_audit_reply_start((select a from fx), (select co_fresh from fx), '11111111-1111-1111-1111-111111111111',
                                                                  (select lumen from deals));
insert into started select 'reply', business_audit_reply_start((select a from fx), (select co from fx), '11111111-1111-1111-1111-111111111111', (select lumen from deals));
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$select business_audit_reply_start((select a from fx), (select co from fx), '11111111-1111-1111-1111-111111111111', null)$$, '42501', null,
  'members cannot call the reply start');
reset role;
select is((select mode || ':' || status || ':' || requested_by || ':' || url || ':' || pack_key || ':' || tasks_optional from business_audits where id = pg_temp.audit('reply')),
  'full:running:11111111-1111-1111-1111-111111111111:https://lumen.example/:med-spa:true',
  'a reply starts a full audit of the company''s site, requested by the run owner');
select is((select count(*) from business_audit_checks where audit_id = pg_temp.audit('reply')), 14::bigint, 'with all 14 checks');
select is((select company_id || ':' || coalesce(opportunity_id::text, 'none') || ':' || mode from business_audits where id = pg_temp.audit('mismatch')),
  (select co_fresh from fx) || ':none:full', 'M1: with another company''s deal, the full audit starts without the deal');
select is((select opportunity_id from business_audits where id = pg_temp.audit('reply')), (select lumen from deals),
  'C246: the audit is on the deal the reply made, so "Use audit findings" finds it from the deal');
select is((select string_agg(distinct coalesce(opportunity_id::text, 'none'), ',') from tasks where client_id = (select a from fx) and title like '%(Lumen)'),
  (select lumen::text from deals), 'C246: and so are its person tasks');
select is((select string_agg(body ->> 'text', ',') from activities where opportunity_id = (select lumen from deals)), 'Audit started',
  'C246: the deal''s timeline says the audit started');
select is((select string_agg(title || ':' || assignee_user_id, ',' order by title) from tasks where client_id = (select a from fx) and title like '%(Lumen)'),
  'Audit (optional): check the ad libraries (Lumen):11111111-1111-1111-1111-111111111111,'
  'Audit (optional): check the social profiles (Lumen):11111111-1111-1111-1111-111111111111,'
  'Audit (optional): place a test call after hours (Lumen):11111111-1111-1111-1111-111111111111,'
  'Audit (optional): place a test call in business hours (Lumen):11111111-1111-1111-1111-111111111111',
  'its person tasks go to the run owner, marked optional');
create temp table claimed_reply as select * from business_audit_claim(array['booking'], 5);
do $$ begin
  perform public.business_audit_check_save(c.client_id, c.id, c.locked_until, 'done', null, '{"texting": true}', 0, '[]', '[]')
  from claimed_reply c where c.audit_id = pg_temp.audit('reply');
end $$;
select is((select string_agg(title || ':' || assignee_user_id, ',') from tasks where client_id = (select a from fx) and title like '%test text (Lumen)'),
  'Audit (optional): send a test text (Lumen):11111111-1111-1111-1111-111111111111', 'and so is the test text the worker asks for');

-- ---------------------------------------------------------------- grants and definers
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.business_audit_light_start(bigint, bigint, text, text, timestamptz)', 'public.business_audit_findings_v2_for_worker(bigint, bigint)',
                             'public.business_audit_reply_start(bigint, bigint, uuid, bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true, false, false, true], 'the service-role entry points: the service role only');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.business_audit_start_impl(bigint, text, bigint, text, bigint, text, text, text, boolean, text, uuid, boolean)',
                             'private.business_audit_findings_v2(bigint, bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, false], 'the private implementations: nobody calls them directly');
select is((select bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
           from pg_proc p where p.oid in ('public.business_audit_light_start(bigint, bigint, text, text, timestamptz)'::regprocedure,
                                          'public.business_audit_findings_v2_for_worker(bigint, bigint)'::regprocedure,
                                          'public.business_audit_reply_start(bigint, bigint, uuid, bigint)'::regprocedure,
                                          'public.business_audit_start(bigint, text, bigint, text, bigint, text, text, text, boolean)'::regprocedure,
                                          'public.business_audit_findings_for_company(bigint, bigint)'::regprocedure)),
  true, 'every entry point is a definer with an empty search_path');

select * from finish();
rollback;
