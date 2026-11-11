begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(103);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task AU-1 (audit upgrade spec revision 4, §8, §13, §16): three states per item (ok, lack, unsure) with their proof (BA014), the audit's
-- reader (1 keeps today's page; 2 is the walk-through), a twin's basis (met_by), check_save's origin-only delete and its p_unsure list,
-- the confirm task, the speed check's claim gate, the start's Found for a chosen listing, and the person's answer
-- (business_audit_finding_confirm). Fixtures (superuser; rolled back): agency 1 with client A (Trifecta's own ai-agency account, Chicago)
-- and a deal; M owner, T staff assigned to A, U staff assigned to nothing. Each audit has its own company (one running audit a company).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('77777777-7777-7777-7777-777777777777'), ('88888888-8888-8888-8888-888888888888');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a, (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('77777777-7777-7777-7777-777777777777', 'staff'),
                                                       ('88888888-8888-8888-8888-888888888888', 'staff')) v (u, r);
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone) select id, 'A', 'ai-agency', 1, 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '77777777-7777-7777-7777-777777777777' from clients;
insert into contacts (client_id, first_name) select id, 'Lena' from clients;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'Lumen deal' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id;

create temp table fx as select (select id from clients) as a, (select id from opportunities) as deal;
create temp table started (k text primary key, id bigint);
grant select on fx to authenticated, service_role;
grant all on started to authenticated, service_role;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.au(p_k text) returns bigint language sql as $$ select id from started where k = p_k $$;
-- an audit of its own company, on the deal, started by M, with five checks done (the claim tests set their own)
create function pg_temp.mk(p_k text, p_reader int default 2, p_status text default 'running', p_mode text default 'full') returns bigint language plpgsql as $$
declare v_co bigint; v_id bigint;
begin
  insert into public.companies (client_id, name, domain) values ((select a from fx), 'Co ' || p_k, p_k || '.example') returning id into v_co;
  insert into public.business_audits (client_id, company_id, opportunity_id, url, status, mode, reader, requested_by, report, reviewed_at)
  values ((select a from fx), v_co, case when p_mode = 'full' then (select deal from fx) end, 'https://' || p_k || '.example/', p_status, p_mode, p_reader,
          '11111111-1111-1111-1111-111111111111', case when p_status = 'done' then '{"v": 1}'::jsonb end, case when p_status = 'done' then now() end)
  returning id into v_id;
  insert into public.business_audit_checks (client_id, audit_id, check_key, status)
  select (select a from fx), v_id, k, 'done' from unnest(array['speed', 'search', 'booking', 'offers', 'industry']) k;
  insert into started values (p_k, v_id);
  return v_id;
end $$;
-- a finding with an evidence row of its own audit
create function pg_temp.f(p_k text, p_check text, p_key text, p_kind text, p_origin text default 'automatic', p_met_by text default null,
                          p_status text default 'open', p_severity int default 2) returns bigint language plpgsql as $$
declare v_ev bigint; v_id bigint; v_audit bigint := pg_temp.au(p_k);
begin
  insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, pages, captured_at)
  values ((select a from fx), v_audit, p_check, 'pages_read', array['https://' || p_k || '.example/'], now() - interval '1 hour') returning id into v_ev;
  insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at, origin, met_by, status,
                                              dismissed_reason)
  select (select a from fx), v_audit, b.company_id, p_check, p_key, p_kind, p_severity, 'Sentence for ' || p_key || '.', array[v_ev], now() - interval '1 hour', p_origin,
         p_met_by, p_status, case when p_status = 'dismissed' then 'Not true' end
  from public.business_audits b where b.id = v_audit returning id into v_id;
  return v_id;
end $$;
create function pg_temp.fid(p_k text, p_key text) returns bigint language sql as $$
  select id from public.business_audit_findings where audit_id = pg_temp.au(p_k) and key = p_key order by id limit 1;
$$;
-- a finding's state: kind, origin, basis and status
create function pg_temp.st(p_k text, p_key text) returns text language sql as $$
  select kind || ':' || origin || ':' || coalesce(met_by, '-') || ':' || status from public.business_audit_findings where id = pg_temp.fid(p_k, p_key);
$$;
-- the worker's save of one check under a fresh lease, with one api evidence row (index 0) and the p_unsure list
create function pg_temp.save(p_k text, p_check text, p_status text, p_unsure jsonb, p_findings jsonb default '[]') returns void language plpgsql as $$
declare v_id bigint; v_lock timestamptz := now() + interval '150 seconds';
begin
  update public.business_audit_checks k set status = 'running', locked_until = v_lock where k.audit_id = pg_temp.au(p_k) and k.check_key = p_check returning k.id into v_id;
  perform public.business_audit_check_save((select a from fx), v_id, v_lock, p_status, null, '{}'::jsonb, 0,
    jsonb_build_array(jsonb_build_object('kind', 'api', 'url', 'https://' || p_k || '.example/contact', 'note', 'Google''s mobile speed test',
                                         'fields', jsonb_build_array('lighthouseResult.audits.network-requests'), 'captured_at', '2026-11-04T16:00:00Z')),
    p_findings, p_unsure);
end $$;
create function pg_temp.unsure(p_keys text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('key', k, 'sentence', 'While Google''s speed test opened your page /contact, it loaded a tool for ' || k || '.', 'evidence', jsonb_build_array(0)))
  from unnest(p_keys) k;
$$;
create function pg_temp.confirm(p_k text, p_key text, p_found boolean, p_twins jsonb default '[]', p_user text default '77777777-7777-7777-7777-777777777777',
                                p_note text default null, p_sentence text default 'The person''s sentence.', p_path text default null) returns void language sql as $$
  select public.business_audit_finding_confirm((select a from fx), pg_temp.au(p_k), pg_temp.fid(p_k, p_key), p_found, p_sentence, p_twins, p_user::uuid, p_note, p_path);
$$;

-- ---------------------------------------------------------------- the data shape
select pg_temp.mk('shape');
select lives_ok($$select pg_temp.f('shape', 'booking', 'no_web_form', 'unsure')$$, 'a finding may be still to check (unsure), with its proof');
select throws_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, measured_at)
  select a, pg_temp.au('shape'), (select company_id from business_audits where id = pg_temp.au('shape')), 'booking', 'no_web_form', 'ok', 1, 'Found.', now() from fx$$,
  'BA014', 'Every check needs its proof.', 'BA014: a Found (ok) without evidence is refused');
select throws_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, measured_at)
  select a, pg_temp.au('shape'), (select company_id from business_audits where id = pg_temp.au('shape')), 'booking', 'no_web_form', 'unsure', 2, 'Unsure.', now() from fx$$,
  'BA014', null, 'BA014: a still-to-check (unsure) without evidence is refused');
select throws_ok($$update business_audit_findings set evidence_ids = '{}' where id = pg_temp.fid('shape', 'no_web_form')$$, 'BA014', null,
  'nor can a kept still-to-check lose its proof');
select throws_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, measured_at)
  select a, pg_temp.au('shape'), (select company_id from business_audits where id = pg_temp.au('shape')), 'booking', 'no_web_form', 'lack', 2, 'Gap.', now() from fx$$,
  'BA005', 'Every gap needs its evidence.', 'a gap without evidence keeps BA005');
select throws_ok($$select pg_temp.f('shape', 'booking', 'no_chat_or_text', 'maybe')$$, '23514', null, 'only lack, ok, info and unsure are kinds');
insert into business_audits (client_id, company_id, url, status) select a, (select id from companies where name = 'Co shape'), 'https://shape.example/', 'review' from fx;
select is((select reader from business_audits where company_id = (select id from companies where name = 'Co shape') order by id desc limit 1), 1::smallint,
  'reader defaults to 1: every audit keeps today''s page until the switch');
select throws_ok($$update business_audits set reader = 3 where id = pg_temp.au('shape')$$, '23514', null, 'reader is 1 or 2 only');
select throws_ok($$select pg_temp.f('shape', 'industry', 'no_consult_booking', 'lack', 'automatic', 'words')$$, '23514', null, 'met_by is null or booking only');
select lives_ok($$select pg_temp.f('shape', 'industry', 'no_free_consultation_path', 'lack', 'automatic', 'booking')$$, 'met_by booking is kept');
-- tests/unit/business-audit/booking-twins.test.ts reads the JSON literal below and compares it with tests/fixtures/business-audit/booking-twins.json
select is(private.business_audit_booking_twins(),
  (select array_agg(t order by n) from jsonb_array_elements_text($booking_twins$["no_consult_booking", "no_free_consultation_path"]$booking_twins$::jsonb) with ordinality x (t, n)),
  'private.business_audit_booking_twins() is booking-twins.json''s list, in order');
select is((select array_agg(has_function_privilege(r, 'private.business_audit_booking_twins()', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'the twin list is private');
select pg_temp.mk('shape2');
select pg_temp.f('shape2', 'booking', 'no_web_form', 'lack');
select throws_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select a, pg_temp.au('shape'), (select company_id from business_audits where id = pg_temp.au('shape')), 'booking', 'no_web_form', 'ok', 2, 'Found.',
         (select evidence_ids from business_audit_findings where id = pg_temp.fid('shape2', 'no_web_form')), now() from fx$$,
  'BA014', 'Every check needs its proof.', 'fix round 1, m11: a Found naming another audit''s evidence is refused with BA014''s words');

-- ---------------------------------------------------------------- check_save: the origin-only delete and met_by
select pg_temp.mk('keep');
select pg_temp.f('keep', 'booking', 'no_web_form', 'ok', 'person');
select pg_temp.f('keep', 'booking', 'no_chat_or_text', 'lack');
select lives_ok($$select pg_temp.save('keep', 'booking', 'done', '[]',
  '[{"key": "no_online_booking", "kind": "lack", "severity": 3, "sentence": "We did not find a way to book online.", "values": [], "evidence": [0], "measured_at": "2026-11-04T16:00:00Z"}]')$$,
  'the booking check saves again');
select is(pg_temp.st('keep', 'no_web_form'), 'ok:person:-:open', 'check_save keeps a person''s answer under its check');
select is((select count(*) from business_audit_findings where audit_id = pg_temp.au('keep') and key = 'no_chat_or_text'), 0::bigint, 'and replaces the worker''s own rows');
select lives_ok($$select pg_temp.save('keep', 'industry', 'done', '[]',
  '[{"key": "no_consult_booking", "kind": "lack", "severity": 3, "sentence": "We did not find a way to book a consultation online.", "values": [], "evidence": [0], "met_by": "booking", "measured_at": "2026-11-04T16:00:00Z"},
    {"key": "no_provider_credentials", "kind": "ok", "severity": 1, "sentence": "Your page names its providers.", "values": [], "evidence": [0], "measured_at": "2026-11-04T16:00:00Z"}]')$$,
  'the industry check saves a twin and a Found');
select is(array[pg_temp.st('keep', 'no_consult_booking'), pg_temp.st('keep', 'no_provider_credentials')], array['lack:automatic:booking:open', 'ok:automatic:-:open'],
  'each saved finding carries its basis (met_by), null when it has none');
select is((select count(*) from tasks where title like '%(Co keep)'), 0::bigint,
  'fix round 1, m1: a walk-through audit whose saves leave nothing still to check gets no confirm task');
select is((select array_agg(p.oid::regprocedure::text) from pg_proc p where p.proname = 'business_audit_check_save'),
  array['business_audit_check_save(bigint,bigint,timestamp with time zone,text,text,jsonb,bigint,jsonb,jsonb,jsonb)'], 'check_save takes p_unsure, with no overload left');
select is((select array_agg(has_function_privilege(r, 'public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb, jsonb)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, false, true], 'the service role only saves checks');

-- ---------------------------------------------------------------- check_save: p_unsure from the speed check's save
select pg_temp.mk('u');
select pg_temp.f('u', 'booking', 'no_web_form', 'lack');
select pg_temp.f('u', 'booking', 'no_online_booking', 'lack', p_severity => 3);
select pg_temp.f('u', 'booking', 'no_chat_or_text', 'lack', 'person');
select pg_temp.f('u', 'industry', 'no_consult_booking', 'lack', 'automatic', 'booking', p_severity => 3);
select pg_temp.f('u', 'industry', 'no_free_consultation_path', 'lack');
select lives_ok($$select pg_temp.save('u', 'speed', 'done', pg_temp.unsure(array['no_web_form', 'no_online_booking', 'no_chat_or_text', 'no_consult_booking', 'no_free_consultation_path']))$$,
  'a speed save with a still-to-check list');
select is(pg_temp.st('u', 'no_web_form'), 'unsure:automatic:-:open', 'an automatic gap of a listed key becomes still to check');
select is((select array[sentence, cardinality(evidence_ids)::text, measured_at::text] from business_audit_findings where id = pg_temp.fid('u', 'no_web_form')),
  array['While Google''s speed test opened your page /contact, it loaded a tool for no_web_form.', '2', '2026-11-04 16:00:00+00'],
  'with its new sentence and time, and the speed run''s evidence added to its own');
select is(array[pg_temp.st('u', 'no_online_booking'), (select severity::text from business_audit_findings where id = pg_temp.fid('u', 'no_online_booking'))],
  array['unsure:automatic:-:open', '3'], 'book online too, keeping the gap''s severity');
select is(pg_temp.st('u', 'no_chat_or_text'), 'lack:person:-:open', 'a person''s gap is never changed by a save');
select is(pg_temp.st('u', 'no_consult_booking'), 'unsure:automatic:booking:open', 'a twin whose basis is book online moves with it');
select is(pg_temp.st('u', 'no_free_consultation_path'), 'lack:automatic:-:open', 'a twin with no booking basis stays as it is');
select is((select string_agg(t.title || ':' || t.assignee_user_id || ':' || (t.opportunity_id = (select deal from fx)), ',') from tasks t where t.title like '%(Co u)'),
  'Audit: confirm what the site reader could not see (Co u):11111111-1111-1111-1111-111111111111:true',
  'the first still-to-check item of a walk-through audit makes the confirm task, for the person who started it, on the deal');
select lives_ok($$select pg_temp.save('u', 'booking', 'done', '[]',
  '[{"key": "no_web_form", "kind": "unsure", "severity": 2, "sentence": "We could not tell if your form takes messages.", "values": [], "evidence": [0], "measured_at": "2026-11-04T16:00:00Z"}]')$$,
  'a later save that leaves items still to check');
select is((select count(*) from tasks where title like '%(Co u)'), 1::bigint, 'the confirm task is made once');

select pg_temp.mk('gate');
select pg_temp.f('gate', 'booking', 'no_web_form', 'lack');
select pg_temp.f('gate', 'booking', 'no_online_booking', 'lack');
select throws_ok($$select pg_temp.save('gate', 'speed', 'done', pg_temp.unsure(array['no_title']))$$, '22023', null, 'p_unsure takes only the form, booking, chat and twin keys');
select throws_ok($$select pg_temp.save('gate', 'speed', 'done', pg_temp.unsure(array['no_consult_booking']))$$, '22023', null,
  'a twin key only beside book online in the same list');
select throws_ok($$select pg_temp.save('gate', 'speed', 'done', pg_temp.unsure(array['no_web_form', 'no_web_form', 'no_web_form', 'no_web_form', 'no_web_form', 'no_web_form', 'no_web_form']))$$,
  '22023', null, 'at most 6 entries');
select lives_ok($$select pg_temp.save('gate', 'booking', 'done', pg_temp.unsure(array['no_web_form']),
  '[{"key": "no_web_form", "kind": "lack", "severity": 2, "sentence": "We did not find a contact form.", "values": [], "evidence": [0], "measured_at": "2026-11-04T16:00:00Z"},
    {"key": "no_online_booking", "kind": "lack", "severity": 3, "sentence": "We did not find a way to book online.", "values": [], "evidence": [0], "measured_at": "2026-11-04T16:00:00Z"}]')$$,
  'a booking save with a still-to-check list');
select is(pg_temp.st('gate', 'no_web_form'), 'lack:automatic:-:open', 'only a speed save applies p_unsure');
select lives_ok($$select pg_temp.save('gate', 'speed', 'failed', pg_temp.unsure(array['no_web_form', 'no_online_booking']))$$, 'a failed speed save');
select is(array[pg_temp.st('gate', 'no_web_form'), pg_temp.st('gate', 'no_online_booking')], array['lack:automatic:-:open', 'lack:automatic:-:open'],
  'only a done speed save applies p_unsure');
update business_audit_checks set status = 'done', locked_until = null where audit_id = pg_temp.au('gate') and check_key = 'speed'; -- out of the claim test's way

select pg_temp.mk('old', 1);
select pg_temp.f('old', 'booking', 'no_web_form', 'lack');
select lives_ok($$select pg_temp.save('old', 'speed', 'done', pg_temp.unsure(array['no_web_form']))$$, 'a speed save on a reader 1 audit');
select is(pg_temp.st('old', 'no_web_form'), 'lack:automatic:-:open', 'a reader 1 audit keeps today''s gaps: no still-to-check step');
select lives_ok($$select pg_temp.save('old', 'booking', 'done', '[]',
  '[{"key": "no_web_form", "kind": "unsure", "severity": 2, "sentence": "We could not tell if your form takes messages.", "values": [], "evidence": [0], "measured_at": "2026-11-04T16:00:00Z"}]')$$,
  'a site save writes a still-to-check row on a reader 1 audit');
select is((select count(*) from tasks where title like '%(Co old)'), 0::bigint, 'and a reader 1 audit gets no confirm task');

select pg_temp.mk('lite', 2, 'running', 'light');
select lives_ok($$select pg_temp.save('lite', 'booking', 'done', '[]',
  '[{"key": "no_web_form", "kind": "unsure", "severity": 2, "sentence": "We could not tell if your form takes messages.", "values": [], "evidence": [0], "measured_at": "2026-11-04T16:00:00Z"}]')$$,
  'a light audit''s save with a still-to-check row');
select is((select count(*) from tasks where title like '%(Co lite)'), 0::bigint, 'a light audit gets no confirm task');

select pg_temp.mk('kept');
select pg_temp.f('kept', 'booking', 'no_web_form', 'ok');
select pg_temp.f('kept', 'booking', 'no_online_booking', 'lack', 'person');
select pg_temp.f('kept', 'booking', 'no_chat_or_text', 'lack', 'automatic', null, 'dismissed');
select pg_temp.f('kept', 'industry', 'no_consult_booking', 'lack', 'automatic', 'booking');
select lives_ok($$select pg_temp.save('kept', 'speed', 'done', pg_temp.unsure(array['no_web_form', 'no_online_booking', 'no_chat_or_text', 'no_consult_booking']))$$,
  'a speed save over a Found, a person''s gap and a dismissed gap');
select is(array[pg_temp.st('kept', 'no_web_form'), pg_temp.st('kept', 'no_online_booking'), pg_temp.st('kept', 'no_chat_or_text'), pg_temp.st('kept', 'no_consult_booking')],
  array['ok:automatic:-:open', 'lack:person:-:open', 'lack:automatic:-:dismissed', 'lack:automatic:booking:open'],
  'only open automatic gaps change, and a twin moves only when book online does');
select pg_temp.mk('u2');
select pg_temp.f('u2', 'booking', 'no_online_booking', 'lack', p_severity => 3);
select pg_temp.f('u2', 'industry', 'no_consult_booking', 'lack', 'automatic', 'booking', 'dismissed', 3);
select lives_ok($$select pg_temp.save('u2', 'speed', 'done', pg_temp.unsure(array['no_online_booking', 'no_consult_booking']))$$,
  'a speed save that moves book online beside a dismissed twin');
select is(array[pg_temp.st('u2', 'no_online_booking'), pg_temp.st('u2', 'no_consult_booking')], array['unsure:automatic:-:open', 'lack:automatic:booking:dismissed'],
  'fix round 1, m2: a dismissed twin is never moved');

-- ---------------------------------------------------------------- the claim gate: the speed check waits for the booking check
create function pg_temp.gated(p_k text, p_booking text) returns void language plpgsql as $$
begin
  perform pg_temp.mk(p_k, 1);
  update public.business_audit_checks set status = 'queued' where audit_id = pg_temp.au(p_k) and check_key = 'speed';
  update public.business_audit_checks set status = p_booking where audit_id = pg_temp.au(p_k) and check_key = 'booking';
end $$;
select pg_temp.gated(k, k) from unnest(array['queued', 'running', 'done', 'failed', 'skipped', 'person']) k;
insert into companies (client_id, name, domain) select a, 'Co light', 'light.example' from fx;
insert into started select 'light', business_audit_light_start((select a from fx), (select id from companies where name = 'Co light'), 'https://light.example/', null);
select is((select count(*) from business_audit_light_claim((select a from fx), pg_temp.au('light'), array['search', 'booking'], now() + interval '5 minutes')), 2::bigint,
  'the pipeline holds a light audit''s booking check');
update business_audit_checks set locked_until = null where audit_id = pg_temp.au('light') and check_key = 'speed'; -- the gate alone holds it now
select is((select array_agg(audit_id order by audit_id) from business_audit_claim(array['speed'], 50)),
  array[pg_temp.au('done'), pg_temp.au('failed'), pg_temp.au('skipped'), pg_temp.au('person')],
  'the speed check is claimed once the booking check is done, failed, skipped or waiting on a person');
select is((select array_agg(status order by audit_id) from business_audit_checks where check_key = 'speed' and audit_id in (pg_temp.au('queued'), pg_temp.au('running'), pg_temp.au('light'))),
  array['queued', 'queued', 'queued'], 'and held while it is queued or running, the pipeline''s hold of a light audit too');

-- ---------------------------------------------------------------- the start: a chosen listing is Found
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
insert into started select 'listed', business_audit_start((select a from fx), 'https://listed.example/', null, 'Listed', null, null, 'ChIJ_listing', null, false);
insert into started select 'unlisted', business_audit_start((select a from fx), 'https://unlisted.example/', null, 'Unlisted', null, null, null, null, false);
reset role;
select is((select array[kind, origin, severity::text, sentence, values::text] from business_audit_findings where audit_id = pg_temp.au('listed')),
  array['ok', 'person', '2', format('We found your business''s Google listing when we searched on %s.', to_char((now() at time zone 'America/Chicago')::date, 'Mon FMDD, YYYY')), '[]'],
  'a chosen listing gives one Found for the profile, the person''s choice, ranked as its gap (fix round 1, I2)');
select is((select array[e.kind, e.check_key, e.note, e.recorded_by::text, coalesce(e.url, '-'), coalesce(e.quote, '-')]
           from business_audit_evidence e join business_audit_findings f on e.id = any (f.evidence_ids) where f.audit_id = pg_temp.au('listed')),
  array['person', 'profile', 'Chose the business''s listing from Google''s search results', '11111111-1111-1111-1111-111111111111', '-', '-'],
  'its proof is what happened, with no Google value');
select is((select count(*) from business_audit_findings where audit_id = pg_temp.au('unlisted')), 0::bigint, 'with no listing chosen there is no Found');
select is((select reader from business_audits where id = pg_temp.au('listed')), 1::smallint, 'a started audit reads 1 until the switch');

-- ---------------------------------------------------------------- business_audit_finding_confirm: the person's answer
select is((select array_agg(has_function_privilege(r, 'public.business_audit_finding_confirm(bigint, bigint, bigint, boolean, text, jsonb, uuid, text, text)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, false, true], 'the service role only answers a check');
select is((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p
           where p.oid = 'public.business_audit_finding_confirm(bigint, bigint, bigint, boolean, text, jsonb, uuid, text, text)'::regprocedure), true,
  'a definer with an empty search path');

select pg_temp.mk('k');
select pg_temp.f('k', 'booking', 'no_web_form', 'unsure');
select pg_temp.f('k', 'search', 'no_title', 'ok', p_severity => 1);
select pg_temp.f('k', 'search', 'phone_not_on_site', 'ok', p_severity => 1);
select pg_temp.f('k', 'booking', 'no_chat_or_text', 'ok', 'person', p_severity => 1);
select pg_temp.f('k', 'booking', 'no_online_booking', 'ok', p_severity => 3);
select pg_temp.f('k', 'industry', 'no_consult_booking', 'ok', 'automatic', 'booking', p_severity => 3);
select pg_temp.f('k', 'industry', 'no_free_consultation_path', 'ok', p_severity => 1);
select pg_temp.f('k', 'offers', 'no_financing_shown', 'unsure', 'automatic', null, 'dismissed');
select pg_temp.mk('closed', 2, 'done');
select pg_temp.f('closed', 'booking', 'no_web_form', 'unsure');
select pg_temp.mk('light2', 2, 'running', 'light');
select pg_temp.f('light2', 'booking', 'no_web_form', 'unsure');
select pg_temp.mk('r1', 1);
select pg_temp.f('r1', 'booking', 'no_web_form', 'unsure');

set local role service_role;
select throws_ok($$select pg_temp.confirm('k', 'no_web_form', true, p_user => '88888888-8888-8888-8888-888888888888')$$, '42501', null,
  'a user who does not reach the client is refused');
select throws_ok($$select pg_temp.confirm('k', 'no_web_form', true, p_user => null)$$, '42501', null, 'and so is no user');
select throws_ok($$select pg_temp.confirm('closed', 'no_web_form', true)$$, '22023', 'This audit is reviewed; start a new one.', 'a reviewed audit is refused');
select throws_ok($$select pg_temp.confirm('light2', 'no_web_form', true)$$, '22023', 'A light check takes no additions; run a full check.', 'a light audit is refused');
select throws_ok($$select pg_temp.confirm('r1', 'no_web_form', true)$$, '22023', 'Run this audit again to use this check.', 'a reader 1 audit is refused');
select throws_ok($$select pg_temp.confirm('k', 'no_chat_or_text', false)$$, '22023', 'This check is answered already.', 'a person''s answer is not answered again');
select throws_ok($$select pg_temp.confirm('k', 'no_online_booking', true)$$, '22023', 'This check is answered already.', 'a Found takes only "It is not there"');
select throws_ok($$select pg_temp.confirm('k', 'no_title', false)$$, '22023', 'This check is answered already.',
  '"It is not there" is only for a visitor item: never a code item such as the page title');
select throws_ok($$select pg_temp.confirm('k', 'no_financing_shown', true)$$, '22023', 'This check is answered already.', 'a dismissed finding is not answered');
select throws_ok($$select business_audit_finding_confirm((select a from fx), pg_temp.au('k'), pg_temp.fid('r1', 'no_web_form'), true, 'x', '[]', '77777777-7777-7777-7777-777777777777', null, null)$$,
  '22023', null, 'a finding of another audit is refused');
select throws_ok($$select pg_temp.confirm('k', 'no_web_form', true, p_sentence => '')$$, '22023', null, 'the answer needs its sentence');
select throws_ok($$select pg_temp.confirm('k', 'no_web_form', true, p_path => (select a from fx) || '/' || pg_temp.au('r1') || '/0f8e7d6c-5b4a-4321-8fed-cba987654321.png')$$,
  '22023', null, 'a screenshot of another audit''s folder is refused');
select throws_ok($$select pg_temp.confirm('k', 'no_online_booking', false, '[{"key": "no_title", "sentence": "x"}]')$$, '22023', null, 'p_twins takes twin keys only');
select throws_ok($$select pg_temp.confirm('k', 'no_web_form', true, '[{"key": "no_consult_booking", "sentence": "x"}]')$$, '22023', null,
  'and only for an answer on book online');
select throws_ok($$select pg_temp.confirm('k', 'no_online_booking', false, jsonb_build_array(jsonb_build_object('key', 'no_consult_booking', 'sentence', '')))$$,
  '22023', null, 'fix round 1, m3: a twin''s sentence is at least 1 character');
select throws_ok($$select pg_temp.confirm('k', 'no_online_booking', false, jsonb_build_array(jsonb_build_object('key', 'no_consult_booking', 'sentence', repeat('x', 301))))$$,
  '22023', null, 'and at most 300');
select throws_ok($$select pg_temp.confirm('k', 'no_web_form', true, p_note => repeat('x', 269))$$, '22023', 'Keep the note to 268 characters.',
  'fix round 1, m4: the note fits beside the answer words in the proof''s 300 characters');

select lives_ok($$select pg_temp.confirm('k', 'no_web_form', true, p_note => 'Saw it in the footer.', p_sentence => 'We found a contact form on your home page when we looked on Nov 4, 2026.')$$,
  'Yes on a still-to-check item');
select is((select array[kind, origin, coalesce(met_by, '-'), severity::text, sentence, cardinality(evidence_ids)::text, (measured_at = now())::text]
           from business_audit_findings where id = pg_temp.fid('k', 'no_web_form')),
  array['ok', 'person', '-', '2', 'We found a contact form on your home page when we looked on Nov 4, 2026.', '2', 'true'],
  'turns it into the person''s Found, ranked as its gap (fix round 1, I2), with the person''s proof added');
select is((select array[e.kind, e.check_key, e.recorded_by::text, e.note] from business_audit_evidence e
           where e.id = (select evidence_ids[2] from business_audit_findings where id = pg_temp.fid('k', 'no_web_form'))),
  array['person', 'booking', '77777777-7777-7777-7777-777777777777', 'A person checked the page: yes. Saw it in the footer.'], 'the proof names who looked and what they saw');
select lives_ok($$select pg_temp.confirm('k', 'phone_not_on_site', false)$$, '"It is not there" on the phone number, a visitor item');
select is(pg_temp.st('k', 'phone_not_on_site'), 'lack:person:-:open', 'turns an automatic Found into the person''s gap');
select lives_ok($$select pg_temp.confirm('k', 'no_online_booking', false, '[{"key": "no_consult_booking", "sentence": "When we looked at your home page on Nov 4, 2026, we did not find a way to book a consultation online."}]')$$,
  '"It is not there" on book online');
select is(array[pg_temp.st('k', 'no_online_booking'), pg_temp.st('k', 'no_consult_booking')], array['lack:person:-:open', 'lack:person:booking:open'],
  'book online and the twin whose basis is book online become gaps; the twin keeps its basis');
select is((select array[sentence, (evidence_ids[2] = (select evidence_ids[2] from business_audit_findings where id = pg_temp.fid('k', 'no_online_booking')))::text]
           from business_audit_findings where id = pg_temp.fid('k', 'no_consult_booking')),
  array['When we looked at your home page on Nov 4, 2026, we did not find a way to book a consultation online.', 'true'], 'with its own sentence and the same proof');
select is(pg_temp.st('k', 'no_free_consultation_path'), 'ok:automatic:-:open', 'a twin found by its own words stays Found');
select is((select array_agg(severity order by key) from business_audit_findings where id in (pg_temp.fid('k', 'no_online_booking'), pg_temp.fid('k', 'no_consult_booking'))),
  array[3, 3]::smallint[], 'fix round 1, I2: a Found turned into a gap ranks like that gap, its twin too');

-- Review Focus 2: the audit's checks run again after a person answered
select lives_ok($$select pg_temp.save('k', 'speed', 'done', pg_temp.unsure(array['no_web_form', 'no_online_booking', 'no_consult_booking']))$$, 'a retry of the speed check');
select lives_ok($$select pg_temp.save('k', 'booking', 'done', '[]',
  '[{"key": "no_web_form", "kind": "lack", "severity": 2, "sentence": "We did not find a contact form.", "values": [], "evidence": [0], "measured_at": "2026-11-04T16:00:00Z"}]')$$,
  'and of the booking check');
select is(array[pg_temp.st('k', 'no_web_form'), pg_temp.st('k', 'no_online_booking'), pg_temp.st('k', 'no_consult_booking')],
  array['ok:person:-:open', 'lack:person:-:open', 'lack:person:booking:open'], 'a person''s answers are never overwritten or deleted by an automatic save');
select is((select sentence from business_audit_findings where id = pg_temp.fid('k', 'no_web_form')), 'We found a contact form on your home page when we looked on Nov 4, 2026.',
  'and keep their own words');
select is((select count(*) from business_audit_findings where audit_id = pg_temp.au('k') and key = 'no_web_form' and status = 'open'), 1::bigint,
  'and no automatic row of the same key is added beside them');
reset role;

select pg_temp.mk('k2');
select pg_temp.f('k2', 'booking', 'no_online_booking', 'unsure', p_severity => 3);
select pg_temp.f('k2', 'industry', 'no_consult_booking', 'unsure', 'automatic', 'booking', p_severity => 3);
select pg_temp.f('k2', 'industry', 'no_free_consultation_path', 'ok', p_severity => 2);
select pg_temp.f('k2', 'industry', 'no_consult_booking', 'unsure', 'automatic', 'booking', 'dismissed', 3);
set local role service_role;
select lives_ok($$select pg_temp.confirm('k2', 'no_online_booking', false, '[{"key": "no_consult_booking", "sentence": "No consult."}, {"key": "no_free_consultation_path", "sentence": "No path."}]')$$,
  'No on book online still to check');
select is(array[pg_temp.st('k2', 'no_online_booking'), (select severity::text from business_audit_findings where id = pg_temp.fid('k2', 'no_online_booking'))],
  array['lack:person:-:open', '3'], 'becomes the person''s gap, ranked like the gap it is');
select is(array[pg_temp.st('k2', 'no_consult_booking'), pg_temp.st('k2', 'no_free_consultation_path')], array['lack:person:booking:open', 'ok:automatic:-:open'],
  'the twin based on book online moves with it; the one found by its words stays');
select is((select string_agg(kind || ':' || origin || ':' || status, ',') from business_audit_findings
           where audit_id = pg_temp.au('k2') and key = 'no_consult_booking' and status = 'dismissed'), 'unsure:automatic:dismissed',
  'fix round 1, m2: a dismissed twin is never moved');
reset role;

-- fix round 1, I1: Yes on book online still to check moves its twins whose basis is book online, and leaves the one found by its words
select pg_temp.mk('k4');
select pg_temp.f('k4', 'booking', 'no_online_booking', 'unsure', p_severity => 3);
select pg_temp.f('k4', 'industry', 'no_consult_booking', 'unsure', 'automatic', 'booking', p_severity => 3);
select pg_temp.f('k4', 'industry', 'no_free_consultation_path', 'ok', p_severity => 2);
set local role service_role;
select lives_ok($$select pg_temp.confirm('k4', 'no_online_booking', true,
  '[{"key": "no_consult_booking", "sentence": "We found a way to book online on your page /book when we looked on Nov 4, 2026."}, {"key": "no_free_consultation_path", "sentence": "Yes path."}]',
  p_sentence => 'We found a way to book online on your page /book when we looked on Nov 4, 2026.')$$, 'Yes on book online still to check');
select is(array[pg_temp.st('k4', 'no_online_booking'), (select severity::text from business_audit_findings where id = pg_temp.fid('k4', 'no_online_booking'))],
  array['ok:person:-:open', '3'], 'becomes the person''s Found, ranked as its gap');
select is((select array[kind || ':' || origin || ':' || met_by || ':' || status, severity::text, sentence,
                        (evidence_ids[2] = (select evidence_ids[2] from business_audit_findings where id = pg_temp.fid('k4', 'no_online_booking')))::text]
           from business_audit_findings where id = pg_temp.fid('k4', 'no_consult_booking')),
  array['ok:person:booking:open', '3', 'We found a way to book online on your page /book when we looked on Nov 4, 2026.', 'true'],
  'the twin based on book online moves with it to Found, keeping its basis, with the same proof');
select is((select array[pg_temp.st('k4', 'no_free_consultation_path'), sentence] from business_audit_findings where id = pg_temp.fid('k4', 'no_free_consultation_path')),
  array['ok:automatic:-:open', 'Sentence for no_free_consultation_path.'], 'the twin found by its own words stays as it was');
reset role;

-- revision 4, R2-I2: a twin answered on its own is the person's, and book online no longer moves it
select pg_temp.mk('k3');
select pg_temp.f('k3', 'booking', 'no_online_booking', 'unsure', p_severity => 3);
select pg_temp.f('k3', 'industry', 'no_consult_booking', 'unsure', 'automatic', 'booking', p_severity => 3);
set local role service_role;
select lives_ok($$select pg_temp.confirm('k3', 'no_consult_booking', true)$$, 'Yes on the twin itself');
select is(pg_temp.st('k3', 'no_consult_booking'), 'ok:person:-:open', 'a direct answer clears the twin''s basis');
select lives_ok($$select pg_temp.confirm('k3', 'no_online_booking', false, '[{"key": "no_consult_booking", "sentence": "No consult."}]')$$, 'then No on book online');
select is(pg_temp.st('k3', 'no_consult_booking'), 'ok:person:-:open', 'the twin answered directly is not moved by book online');
reset role;

-- ---------------------------------------------------------------- the finding contract still gives gaps only
select pg_temp.mk('sold', 2, 'done');
select pg_temp.f('sold', 'search', 'no_title', 'lack');
select pg_temp.f('sold', 'booking', 'no_web_form', 'ok', p_severity => 1);
select pg_temp.f('sold', 'booking', 'no_online_booking', 'unsure');
insert into business_audits (client_id, company_id, url, mode, status, reader)
  select a, (select company_id from business_audits where id = pg_temp.au('sold')), 'https://sold.example/', 'light', 'auto_done', 2 from fx;
insert into started select 'sold_light', max(id) from business_audits where mode = 'light' and url = 'https://sold.example/';
select pg_temp.f('sold_light', 'booking', 'no_chat_or_text', 'lack');
select pg_temp.f('sold_light', 'booking', 'no_privacy_policy', 'unsure');
select pg_temp.f('sold_light', 'basics', 'no_privacy_policy', 'ok');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select is((select array_agg(kind || ':' || key order by key) from business_audit_findings_for_company((select a from fx), (select company_id from business_audits where id = pg_temp.au('sold')))),
  array['lack:no_title'], 'contract v1 returns the reviewed audit''s gaps only');
reset role;
set local role service_role;
select is((select array_agg(kind || ':' || key order by key) from business_audit_findings_v2_for_worker((select a from fx), (select company_id from business_audits where id = pg_temp.au('sold')))),
  array['lack:no_chat_or_text', 'lack:no_title'], 'contract v2 returns gaps only');
reset role;

select * from finish();
rollback;
