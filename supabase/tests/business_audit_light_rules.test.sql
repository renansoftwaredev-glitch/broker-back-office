begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(16);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6a-3 fix round 1 (EN440; review I1, m1 to m5): how light audits live beside a person's full ones.
-- Fixtures (superuser; rolled back). Agency 1: client A (Trifecta's own ai-agency account) with companies L1, L2, Full, Down, Dup and Dis.
-- M owner and T staff assigned to A.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a, (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r);
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone) select id, 'A', 'ai-agency', 1, 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '77777777-7777-7777-7777-777777777777' from clients;
insert into companies (client_id, name, domain)
  select c.id, v.n, lower(v.n) || '.example' from clients c, unnest(array['L1', 'L2', 'Full', 'Down', 'Dup', 'Dis']) v (n);

create temp table fx as
select (select id from agencies) as a1, (select id from clients) as a,
       (select id from companies where name = 'L1') as co_l1, (select id from companies where name = 'L2') as co_l2,
       (select id from companies where name = 'Full') as co_full, (select id from companies where name = 'Down') as co_down,
       (select id from companies where name = 'Dup') as co_dup, (select id from companies where name = 'Dis') as co_dis;
create temp table started (k text, id bigint);
grant select on fx to authenticated, service_role;
grant all on started to authenticated, service_role;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.audit(p_k text) returns bigint language sql as $$ select id from started where k = p_k $$;
create function pg_temp.checks(p_audit bigint) returns text language sql as $$
  select string_agg(check_key || ':' || status || coalesce(':' || reason_code, ''), ',' order by check_key) from public.business_audit_checks where audit_id = p_audit;
$$;
-- the worker's last try of every check of an audit: each leased, on its second try, then saved with this status and reason
create function pg_temp.finish(p_audit bigint, p_status text, p_reason text) returns void language plpgsql as $$
declare c record;
begin
  update public.business_audit_checks set status = 'running', locked_until = now() + interval '150 seconds', attempts = 2 where audit_id = p_audit;
  for c in select * from public.business_audit_checks where audit_id = p_audit order by id loop
    perform public.business_audit_check_save(c.client_id, c.id, c.locked_until, p_status, p_reason, '{}', 0, '[]', '[]');
  end loop;
end $$;
-- an audit made directly, with one open (or dismissed) gap and its evidence
create function pg_temp.audit_with(p_k text, p_company bigint, p_mode text, p_status text, p_ago interval, p_keys text[], p_dismissed text[] default '{}')
returns void language plpgsql as $$
declare v_id bigint; v_ev bigint; v_key text;
begin
  insert into public.business_audits (client_id, company_id, url, mode, status, report, started_at, reviewed_at)
  values ((select a from fx), p_company, 'https://site.example/', p_mode, p_status, case when p_status = 'done' then '{"v": 1}'::jsonb end, now() - p_ago,
          case when p_status = 'done' then now() - p_ago end)
  returning id into v_id;
  insert into started values (p_k, v_id);
  insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, url, captured_at)
  values ((select a from fx), v_id, 'booking', 'page', 'https://site.example/', now() - p_ago) returning id into v_ev;
  foreach v_key in array p_keys || p_dismissed loop
    insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at, status, dismissed_reason)
    values ((select a from fx), v_id, p_company, 'booking', v_key, 'lack', 2, 'We did not find it.', array[v_ev], now() - p_ago,
            case when v_key = any (p_dismissed) then 'dismissed' else 'open' end, case when v_key = any (p_dismissed) then 'Not true' end);
  end loop;
end $$;

-- ---------------------------------------------------------------- review I1: a person's audit is claimed before the engine's light ones
set local role service_role;
insert into started select 'l1', business_audit_light_start((select a from fx), (select co_l1 from fx), 'https://l1.example/', null);
insert into started select 'l2', business_audit_light_start((select a from fx), (select co_l2 from fx), 'https://l2.example/', null);
reset role;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
insert into started select 'full', business_audit_start((select a from fx), 'https://full.example/', (select co_full from fx), null, null, null, null, null, false);
reset role;
select is((select array_agg(distinct audit_id) from business_audit_claim(array['search', 'booking', 'tools', 'offers', 'basics', 'industry', 'social'], 1)),
  array[pg_temp.audit('full')], 'a person''s audit started after two light ones is claimed first (the site checks)');
select is((select array_agg(distinct audit_id) from business_audit_claim(array['speed', 'answers'], 1)), array[pg_temp.audit('full')],
  'and so are its slow checks');
select is((select array_agg(distinct audit_id order by audit_id) from business_audit_claim(array['search', 'booking', 'tools', 'offers', 'basics', 'industry'], 5)),
  array[pg_temp.audit('l1'), pg_temp.audit('l2')], 'the light ones come next, oldest first');

-- ---------------------------------------------------------------- review m1: people add nothing to a running light audit
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select throws_ok($$select business_audit_observe((select a from fx), pg_temp.audit('l1'), 'reviews', 'reply_count', '3', now(), null, null)$$, '22023',
  'A light check takes no additions; run a full check.', 'a running light audit takes no observation from a person');
reset role;

-- ---------------------------------------------------------------- review m5: a person's start stops a running light audit
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select lives_ok($$insert into started select 'full_l2', business_audit_start((select a from fx), 'https://l2.example/', (select co_l2 from fx), null, null, null, null, null, false)$$,
  'a running light audit never blocks a person''s start');
reset role;
select is((select status || ':' || reason_code || ' ' || pg_temp.checks(id) from business_audits where id = pg_temp.audit('l2')),
  'auto_failed:FULL_AUDIT_STARTED basics:skipped:FULL_AUDIT_STARTED,booking:skipped:FULL_AUDIT_STARTED,industry:skipped:FULL_AUDIT_STARTED,'
  'offers:skipped:FULL_AUDIT_STARTED,search:skipped:FULL_AUDIT_STARTED,speed:skipped:FULL_AUDIT_STARTED,tools:skipped:FULL_AUDIT_STARTED',
  'the light audit stops: its checks, the running ones too, are skipped and the worker never saves them');
set local role service_role;
select throws_ok($$select business_audit_light_start((select a from fx), (select co_full from fx), 'https://full.example/', null)$$, 'BA004', null,
  'a light audit still waits for a running full one (BA004)');
reset role;

-- ---------------------------------------------------------------- review m3: a light audit that read nothing ends auto_failed; v2 skips it
select pg_temp.audit_with('down_old', (select co_down from fx), 'light', 'auto_done', interval '1 day', array['no_title']);
set local role service_role;
insert into started select 'down', business_audit_light_start((select a from fx), (select co_down from fx), 'https://down.example/', null);
reset role;
select pg_temp.finish(pg_temp.audit('down'), 'failed', 'READER_HTTP_503');
select is((select status || ':' || reason_code from business_audits where id = pg_temp.audit('down')), 'auto_failed:READER_HTTP_503',
  'a light audit whose site read failed ends auto_failed, with its reason');
set local role service_role;
select is((select string_agg(key || ':' || audit_id, ',') from business_audit_findings_v2_for_worker((select a from fx), (select co_down from fx))),
  'no_title:' || pg_temp.audit('down_old'), 'v2 skips it: the older light audit''s gaps still show');
reset role;
select throws_ok($$update business_audits set status = 'auto_failed' where id = pg_temp.audit('full')$$, '23514', null, 'only a light audit ends auto_failed');

-- ---------------------------------------------------------------- review m2: one row per key, and a person's dismissal holds
select pg_temp.audit_with('dup_r', (select co_dup from fx), 'full', 'done', interval '2 days', array['no_web_form']);
select pg_temp.audit_with('dup_l', (select co_dup from fx), 'light', 'auto_done', interval '0 days', array['no_web_form', 'no_title']);
select pg_temp.audit_with('dis_r', (select co_dis from fx), 'full', 'done', interval '2 days', '{}', array['no_online_booking']);
select pg_temp.audit_with('dis_l', (select co_dis from fx), 'light', 'auto_done', interval '0 days', array['no_online_booking', 'no_title']);
set local role service_role;
select is((select string_agg(key || ':' || mode || ':' || audit_id, ',' order by key) from business_audit_findings_v2_for_worker((select a from fx), (select co_dup from fx))),
  'no_title:light:' || pg_temp.audit('dup_l') || ',no_web_form:light:' || pg_temp.audit('dup_l'), 'v2 returns one row per key, the newest');
select is((select string_agg(key, ',') from business_audit_findings_v2_for_worker((select a from fx), (select co_dis from fx))), 'no_title',
  'v2 never returns a key a person dismissed on a reviewed audit of the company');
reset role;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select is((select string_agg(key || ':' || audit_id, ',') from business_audit_findings_for_company((select a from fx), (select co_dup from fx))),
  'no_web_form:' || pg_temp.audit('dup_r'), 'v1 is unchanged: the reviewed audit''s gap');
reset role;

-- ---------------------------------------------------------------- review m4: the deletion log names the mode; BA003 counts full audits only
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$select business_audit_delete((select a from fx), pg_temp.audit('l1'))$$, 'an owner deletes a light audit');
reset role;
select is((select l.before ->> 'mode' from audit_log l where l.action = 'business_audit.deleted' and l.object_id = pg_temp.audit('l1')::text), 'light',
  'the deletion log records the mode');
-- 199 full audits this month (standing and deleted), and the deleted light one: the 200th full audit still starts
insert into business_audits (client_id, company_id, url, status)
  select (select a from fx), (select co_dis from fx), 'https://dis.example/', 'review'
  from generate_series(1, 199 - (select count(*) from business_audits where mode = 'full' and started_at >= date_trunc('month', now(), 'UTC'))::int);
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select lives_ok($$select business_audit_start((select a from fx), 'https://dup.example/', (select co_dup from fx), null, null, null, null, null, false)$$,
  'a deleted light audit never counts against the 200 full audits (BA003)');
reset role;

select * from finish();
rollback;
