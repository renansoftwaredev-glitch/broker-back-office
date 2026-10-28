begin;
create extension if not exists pgtap with schema extensions;
select plan(77);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6b-4 (lead engine spec rev 8 "The structured editor", "Voice, LinkedIn"; Screen decisions 2, 4, 6; EN428 C5, C17, C23; carries
-- C215, C222, C228, C230): what the review and writing screens add to the database. Who edited a draft's revision (To review holds a first
-- email a person edited); the writing voice (3 to 5 samples, do and don't lines, Reset; owners and admins of Trifecta's own account);
-- "Add a fact" (a person's fact with its day and how they know it, source person); LinkedIn note tasks (one note per lead, checked, Mark sent
-- only once both checks passed, Log reply only after it was sent); a run's email mode capped at the account's (C228); won_after_lost, so
-- "Lost more than 90 days ago" leaves out a customer who won a deal after the loss (C230); and Start win-back's 10,000 limit (C222).
-- Fixtures (superuser; rolled back). Agency 1 is Trifecta's (the platform setting names it): client A, its own ai-agency account; client B,
-- a client account. M owner, D admin, S staff assigned to A, U staff with no assignment; agency 2's owner O. Clients C and K (agency 1,
-- every module) hold the win-back contacts.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version)
  select a.id, v.n, v.p, case when v.p is null then null else 1 end from agencies a cross join (values ('A', 'ai-agency'), ('B', null), ('C', null), ('K', null)) v (n, p)
  where a.name = 'agency-1';
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name in ('A', 'B');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');

create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c, (select id from clients where name = 'K') as k;
grant select on fx to authenticated, service_role;
create temp table ids (k text primary key, id bigint);
grant all on ids to authenticated, service_role;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;

insert into public.outbound_runs (client_id, kind, name, trades, coverage_plan, created_by)
  select v.c, 'prospecting', v.n, '{hvac}', '{"areas":[{"key":"tampa-bay","name":"Tampa Bay","state":"FL"}],"current":0}', '11111111-1111-1111-1111-111111111111'
  from fx cross join lateral (values (fx.a, 'run-a'), (fx.b, 'run-b')) v (c, n);
insert into ids select name, id from public.outbound_runs;
with c as (insert into public.companies (client_id, name, domain) select v.c, v.n, replace(lower(v.n), ' ', '-') || '.example' from fx cross join lateral (values (fx.a, 'Kestrel Air'), (fx.b, 'Bluegill Air')) v (c, n) returning id, client_id, name)
insert into public.outbound_leads (client_id, run_id, company_id, state, email)
  select c.client_id, case when c.client_id = (select a from fx) then pg_temp.id('run-a') else pg_temp.id('run-b') end, c.id, 'ready', 'office@' || replace(lower(c.name), ' ', '-') || '.example' from c;
insert into ids select case when l.client_id = (select a from fx) then 'LA' else 'LB' end, l.id from public.outbound_leads l;

-- ---------------------------------------------------------------- who edited a revision (Screen decision 2)

select has_column('public', 'outreach_checks', 'edited_by', 'outreach_checks.edited_by: the person whose save wrote this revision');
select ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'outreach_checks' and indexdef like '%(edited_by)%'), 'its foreign key has an index');
select ok(not has_column_privilege('authenticated', 'public.outreach_checks', 'edited_by', 'update')
          and has_column_privilege('service_role', 'public.outreach_checks', 'edited_by', 'update'), 'only the service role writes it');

-- ---------------------------------------------------------------- the writing voice (EN428 C23)

select has_column('public', 'messaging_settings', 'outreach_voice', 'messaging_settings.outreach_voice');
select ok(not has_column_privilege('authenticated', 'public.messaging_settings', 'outreach_voice', 'update')
          and not has_column_privilege('authenticated', 'public.messaging_settings', 'outreach_voice', 'insert'), 'people write it only through outreach_voice_save');
select is((select array_agg(has_function_privilege(r, 'public.outreach_voice_save(bigint, jsonb)', 'execute') order by r) from unnest(array['anon', 'authenticated']) r),
          array[false, true], 'outreach_voice_save: people''s, never anon''s');
select ok((select prosecdef and 'search_path=""' = any (proconfig) from pg_proc where proname = 'outreach_voice_save'), 'a definer with an empty search path');

create temp table voice as select
  '{"samples": ["Hi Pat, I saw your new site and wanted to ask one thing.", "Thanks for writing back so quickly, that helps a lot.", "Short note: we read your booking page today."], "do": ["Short sentences"], "dont": ["No exclamation marks"]}'::jsonb as good;
grant select on voice to authenticated;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.outreach_voice_save((select a from fx), (select good from voice)) $$, 'an owner saves 3 samples with do and don''t lines');
reset role;
select is((select outreach_voice from messaging_settings where client_id = (select a from fx)), (select good from voice), 'the voice is stored as given');
select is((select after from audit_log where action = 'outreach.voice_set' and client_id = (select a from fx) order by id limit 1), '{"reset": false, "samples": 3}'::jsonb,
          'audited with the count only, never the samples'' or the lines'' words');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$ select public.outreach_voice_save((select a from fx), (select good from voice) || '{"do": []}') $$, 'an admin saves it too, with no do lines');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$ select public.outreach_voice_save((select a from fx), (select good from voice)) $$, 'CR007', null, 'staff cannot change it');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.outreach_voice_save((select b from fx), (select good from voice)) $$, 'OB001', null, 'only Trifecta''s own account has a voice');
select throws_ok($$ select public.outreach_voice_save((select a from fx), jsonb_set((select good from voice), '{samples}', '["one sample is not enough for a voice", "a second sample is not enough either"]')) $$,
                 '22023', null, 'fewer than 3 samples are refused');
select throws_ok($$ select public.outreach_voice_save((select a from fx), jsonb_set((select good from voice), '{samples}', (select (good -> 'samples') || (good -> 'samples') from voice))) $$,
                 '22023', null, 'more than 5 samples are refused');
select throws_ok($$ select public.outreach_voice_save((select a from fx), jsonb_set((select good from voice), '{samples,0}', '"Too short"')) $$, '22023', null, 'a sample under 20 characters is refused');
select throws_ok($$ select public.outreach_voice_save((select a from fx), jsonb_set((select good from voice), '{dont}', '["two\nlines"]')) $$, '22023', null, 'a do or don''t line is one line');
select throws_ok($$ select public.outreach_voice_save((select a from fx), jsonb_set((select good from voice), '{do}', (select jsonb_agg('Line ' || g) from generate_series(1, 11) g))) $$,
                 '22023', null, 'at most 10 do lines');
select throws_ok($$ select public.outreach_voice_save((select a from fx), (select good from voice) || '{"facts": ["We have 40 clients"]}') $$, '22023', null, 'tone only: no other key');
select lives_ok($$ select public.outreach_voice_save((select a from fx), null) $$, 'Reset');
reset role;
select is((select outreach_voice from messaging_settings where client_id = (select a from fx)), null, 'Reset clears the voice');

-- ---------------------------------------------------------------- Add a fact

select is((select array_agg(has_function_privilege(r, 'public.lead_fact_add(bigint, bigint, text, date, text)', 'execute') order by r) from unnest(array['anon', 'authenticated']) r),
          array[false, true], 'lead_fact_add: people''s, never anon''s');
select ok((select prosecdef and 'search_path=""' = any (proconfig) from pg_proc where proname = 'lead_fact_add'), 'a definer with an empty search path');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'f1', public.lead_fact_add((select a from fx), pg_temp.id('LA'), '  Checked the site again at 8:30 am: still no way to book online. ',
  (now() at time zone 'America/New_York')::date - 2, 'Opened it on a phone and a laptop.');
insert into ids select 'f2', public.lead_fact_add((select a from fx), pg_temp.id('LA'), 'The site still lists no form.', (now() at time zone 'America/New_York')::date, null);
reset role;
select is((select row(f.lead_id, f.kind, f.source_kind, f.value, f.recorded_by, (f.fetched_at at time zone 'America/New_York')::date)::text from lead_facts f where f.id = pg_temp.id('f1')),
          row(pg_temp.id('LA'), 'person_note', 'person', '{"text": "Checked the site again at 8:30 am: still no way to book online.", "note": "Opened it on a phone and a laptop."}'::jsonb,
              '44444444-4444-4444-4444-444444444444'::uuid, (now() at time zone 'America/New_York')::date - 2)::text,
          'assigned staff add a fact: source person, its words trimmed, how they know, who, and the day they saw it');
select is((select row(f.value, f.fetched_at <= now() and f.fetched_at > now() - interval '1 minute')::text from lead_facts f where f.id = pg_temp.id('f2')),
          row('{"text": "The site still lists no form."}'::jsonb, true)::text, 'seen today: now, and no note when none is given');
set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.lead_fact_add((select a from fx), pg_temp.id('LA'), 'A fact', current_date, null) $$, '42501', null, 'staff not assigned to the account cannot');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.lead_fact_add((select b from fx), pg_temp.id('LB'), 'A fact I saw', current_date, null) $$, 'OB001', null, 'only Trifecta''s own account');
select throws_ok($$ select public.lead_fact_add((select a from fx), pg_temp.id('LB'), 'A fact I saw', current_date, null) $$, '42501', null, 'a lead of another account is not found');
select throws_ok($$ select public.lead_fact_add((select a from fx), pg_temp.id('LA'), e'Two\nlines', current_date, null) $$, '22023', null, 'one line');
select throws_ok($$ select public.lead_fact_add((select a from fx), pg_temp.id('LA'), '  ', current_date, null) $$, '22023', null, 'not blank');
select throws_ok($$ select public.lead_fact_add((select a from fx), pg_temp.id('LA'), repeat('x', 301), current_date, null) $$, '22023', null, 'at most 300 characters');
select throws_ok($$ select public.lead_fact_add((select a from fx), pg_temp.id('LA'), 'A fact I saw', (now() at time zone 'America/New_York')::date + 1, null) $$, '22023', null, 'not a day still to come');
select throws_ok($$ select public.lead_fact_add((select a from fx), pg_temp.id('LA'), 'A fact I saw', (now() at time zone 'America/New_York')::date - 366, null) $$, '22023', null, 'within the last year');
select throws_ok($$ select public.lead_fact_add((select a from fx), pg_temp.id('LA'), 'A fact I saw', null, null) $$, '22023', null, 'the day is needed');
select throws_ok($$ select public.lead_fact_add((select a from fx), pg_temp.id('LA'), 'A fact I saw', current_date, repeat('x', 1001)) $$, '22023', null, 'how you know: at most 1,000 characters');
reset role;

-- ---------------------------------------------------------------- LinkedIn note tasks (spec "Voice, LinkedIn")

select has_table('public', 'linkedin_notes', 'linkedin_notes');
select ok((select relrowsecurity from pg_class where oid = 'public.linkedin_notes'::regclass), 'row-level security on');
select ok(has_table_privilege('authenticated', 'public.linkedin_notes', 'select') and not has_table_privilege('authenticated', 'public.linkedin_notes', 'insert')
          and not has_table_privilege('authenticated', 'public.linkedin_notes', 'update') and not has_table_privilege('anon', 'public.linkedin_notes', 'select'),
          'people read it; only definers write it');
select is((select array_agg(has_function_privilege(r, 'public.linkedin_note_save(bigint, bigint, text, jsonb, text, jsonb, text, jsonb, uuid)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, false, true], 'linkedin_note_save: the service role''s only');
select is((select array_agg(has_function_privilege(r, 'public.linkedin_note_mark(bigint, bigint, text, text)', 'execute') order by r) from unnest(array['anon', 'authenticated']) r),
          array[false, true], 'linkedin_note_mark: people''s');
select ok((select bool_and(prosecdef and 'search_path=""' = any (proconfig)) from pg_proc where proname in ('linkedin_note_save', 'linkedin_note_mark')), 'definers with an empty search path');

create function pg_temp.note_save(p_client bigint, p_lead bigint, p_url text, p_note text, p_problems jsonb, p_fact text, p_by text) returns bigint language sql as $$
  select public.linkedin_note_save(p_client, p_lead, p_url, '{"sentences": [{"phrase": "greet_team", "slots": []}]}', p_note, p_problems, p_fact, '[]', p_by::uuid);
$$;
set local role service_role;
insert into ids select 'n1', pg_temp.note_save((select a from fx), pg_temp.id('LA'), 'https://www.linkedin.com/in/rafael-kestrel', 'Hi Kestrel Air team, we read your site.', '[]', null,
  '44444444-4444-4444-4444-444444444444');
reset role;
select is((select row(lead_id, profile_url, note, passed, saved_by, sent_at)::text from linkedin_notes where id = pg_temp.id('n1')),
          row(pg_temp.id('LA'), 'https://www.linkedin.com/in/rafael-kestrel', 'Hi Kestrel Air team, we read your site.', false, '44444444-4444-4444-4444-444444444444'::uuid, null::timestamptz)::text,
          'a note is saved for the lead, not passed while its Fact check has not run');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$ select public.linkedin_note_mark((select a from fx), pg_temp.id('n1'), 'sent', null) $$, 'OB032', null, 'Mark sent waits until both checks pass');
reset role;
set local role service_role;
select is(pg_temp.note_save((select a from fx), pg_temp.id('LA'), 'https://linkedin.com/in/rafael-kestrel/', 'Hi Kestrel Air team, we read your site on Monday.', '[]', 'supported', null),
          pg_temp.id('n1'), 'saved again: the same note (one per lead), now passed');
select throws_ok($$ select pg_temp.note_save((select a from fx), pg_temp.id('LA'), 'https://example.com/in/rafael', 'Hi', '[]', null, null) $$, '22023', null, 'the profile link is a LinkedIn profile or company page');
select throws_ok($$ select pg_temp.note_save((select a from fx), pg_temp.id('LA'), 'https://www.linkedin.com/in/rafael', repeat('x', 301), '[]', null, null) $$, '22023', null, 'a note of at most 300 characters');
select throws_ok($$ select pg_temp.note_save((select b from fx), pg_temp.id('LB'), 'https://www.linkedin.com/in/rafael', 'Hi', '[]', null, null) $$, 'OB001', null, 'only Trifecta''s own account');
select throws_ok($$ select pg_temp.note_save((select a from fx), pg_temp.id('LA'), 'https://www.linkedin.com/in/rafael', 'Hi', '[]', null, '22222222-2222-2222-2222-222222222222') $$,
                 '22023', null, 'saved by someone who works on the account');
reset role;
select is((select passed from linkedin_notes where id = pg_temp.id('n1')), true, 'passed: no Rules-check problem and the Fact check supports it');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from linkedin_notes), 0, 'another agency''s owner reads no note');
select throws_ok($$ select public.linkedin_note_mark((select a from fx), pg_temp.id('n1'), 'sent', null) $$, '42501', null, 'and cannot mark one');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.linkedin_note_mark((select a from fx), pg_temp.id('n1'), 'sent', null) $$, '42501', null, 'nor can staff not assigned to the account');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from linkedin_notes), 1, 'assigned staff read it');
select throws_ok($$ select public.linkedin_note_mark((select a from fx), pg_temp.id('n1'), 'reply', 'Thanks, call me') $$, '55000', null, 'Log reply only after it was sent');
select lives_ok($$ select public.linkedin_note_mark((select a from fx), pg_temp.id('n1'), 'sent', null) $$, 'Mark sent');
select throws_ok($$ select public.linkedin_note_mark((select a from fx), pg_temp.id('n1'), 'sent', null) $$, '55000', null, 'marked sent once');
select throws_ok($$ select public.linkedin_note_mark((select a from fx), pg_temp.id('n1'), 'reply', '  ') $$, '22023', null, 'a reply is logged with what they said');
select lives_ok($$ select public.linkedin_note_mark((select a from fx), pg_temp.id('n1'), 'reply', ' Thanks, call me Tuesday. ') $$, 'Log reply');
select throws_ok($$ select public.linkedin_note_mark((select a from fx), pg_temp.id('n1'), 'reply', 'Again') $$, '55000', null, 'a reply is logged once');
select throws_ok($$ select public.linkedin_note_mark((select a from fx), pg_temp.id('n1'), 'liked', null) $$, '22023', null, 'sent or reply only');
reset role;
select is((select row(sent_by, sent_at is not null, reply_by, replied_at is not null, reply_note)::text from linkedin_notes where id = pg_temp.id('n1')),
          row('44444444-4444-4444-4444-444444444444'::uuid, true, '44444444-4444-4444-4444-444444444444'::uuid, true, 'Thanks, call me Tuesday.')::text, 'who sent it and who logged the reply, with when');
set local role service_role;
select throws_ok($$ select pg_temp.note_save((select a from fx), pg_temp.id('LA'), 'https://www.linkedin.com/in/rafael', 'Hi again', '[]', null, null) $$, '55000', null, 'a sent note does not change');
reset role;

-- ---------------------------------------------------------------- a run's email mode is capped at the account's (C228)

create function pg_temp.save_mode(p_client bigint, p_kind text, p_mode text) returns text language plpgsql as $$
declare
  v_id bigint := public.outbound_run_save(p_client, jsonb_build_object('kind', p_kind, 'name', 'Mode ' || p_mode, 'email_mode', p_mode));
begin
  return (select r.email_mode from public.outbound_runs r where r.id = v_id);
end;
$$;
insert into messaging_settings (client_id, outreach_email_mode) select a, 'by_hand' from fx on conflict (client_id) do update set outreach_email_mode = 'by_hand';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.save_mode((select a from fx), 'prospecting', 'automatic'), 'by_hand', 'the account sends by hand: a run saved as automatic is by hand');
select is(pg_temp.save_mode((select a from fx), 'prospecting', 'off'), 'off', 'a run may be lower than the account');
reset role;
update messaging_settings set outreach_email_mode = 'off' where client_id = (select a from fx);
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.save_mode((select a from fx), 'prospecting', 'by_hand'), 'off', 'the account''s email is off: every run''s is off');
reset role;
update messaging_settings set outreach_email_mode = 'automatic' where client_id = (select a from fx);
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.save_mode((select a from fx), 'prospecting', 'automatic'), 'automatic', 'automatic under an automatic account');
reset role;
delete from messaging_settings where client_id = (select a from fx);
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.save_mode((select a from fx), 'prospecting', 'automatic'), 'by_hand', 'with no settings yet the account''s mode is by hand, its default');
select is(pg_temp.save_mode((select c from fx), 'winback', 'automatic'), 'automatic', 'a win-back run is not prospecting email: no cap');
reset role;

-- ---------------------------------------------------------------- won_after_lost and "Lost more than 90 days ago" (C230)

insert into pipelines (client_id, key, name) select c, 'sales', 'Sales' from fx;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.kind, initcap(v.kind), v.kind, v.pos from pipelines p cross join (values ('open', 0), ('won', 1), ('lost', 2)) v (kind, pos);
insert into contacts (client_id, first_name) select c, n from fx, unnest(array['WonAfter', 'LostOnly', 'WonBefore', 'NoDeals', 'LostRecent']) n;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, created_at, closed_at)
  select s.client_id, s.pipeline_id, s.id, k.id, k.first_name, v.status, now() - v.made, now() - v.closed
  from (values ('WonAfter', 'lost', interval '300 days', interval '200 days'), ('WonAfter', 'won', interval '150 days', interval '120 days'),
               ('LostOnly', 'lost', interval '300 days', interval '200 days'),
               ('WonBefore', 'won', interval '400 days', interval '300 days'), ('WonBefore', 'lost', interval '250 days', interval '200 days'),
               ('LostRecent', 'lost', interval '60 days', interval '30 days')) v (n, status, made, closed)
  join contacts k on k.first_name = v.n and k.client_id = (select c from fx)
  join pipeline_stages s on s.kind = v.status and s.client_id = k.client_id;
select is((select array_agg(k.first_name order by k.first_name) from contacts_in_segment((select c from fx), '{"all": [{"field": "won_after_lost", "op": "eq", "value": true}]}') k),
          array['WonAfter'], 'won_after_lost: a won deal closed after the newest lost one');
select is((select array_agg(k.first_name order by k.first_name) from contacts_in_segment((select c from fx), '{"all": [{"field": "won_after_lost", "op": "eq", "value": false}]}') k),
          array['LostOnly', 'LostRecent', 'NoDeals', 'WonBefore'], 'never missing: false with no deal, a loss only, or a win before the loss');
select is((select array_agg(k.first_name order by k.first_name) from contacts_in_segment((select c from fx),
            '{"all": [{"field": "last_lost_at", "op": "older_than_days", "value": 90}, {"field": "won_after_lost", "op": "eq", "value": false}]}') k),
          array['LostOnly', 'WonBefore'], '"Lost more than 90 days ago" leaves out a customer who won a deal after the loss');
select throws_ok($$ select count(*) from contacts_in_segment((select c from fx), '{"all": [{"field": "won_after_lost", "op": "is_empty"}]}') $$, '22023', null, 'it is never missing');
select throws_ok($$ select count(*) from contacts_in_segment((select c from fx), '{"all": [{"field": "won_after_lost", "op": "eq", "value": "maybe"}]}') $$, '22023', null, 'true or false only');
select throws_ok($$ select count(*) from contacts_in_segment((select c from fx), '{"all": [{"field": "won_after_lost", "op": "gte", "value": true}]}') $$, '22023', null, 'is or is not only');

-- ---------------------------------------------------------------- Start win-back: at most 10,000 (C222)

set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select k, 'W' || g, 'w' || g || '@example.test' from fx, generate_series(1, 10001) g;
insert into consents (client_id, contact_id, channel, purpose, status, source) select client_id, id, 'email', 'marketing', 'granted', 'import' from contacts where client_id = (select k from fx);
set local role service_role;
select throws_ok($$ select public.winback_start((select k from fx), 'winback_2', 'Win-back, 2 emails',
                    '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "settings": {"subject": "contact"}, "goals": [], "nodes": []}',
                    '{}', '{"all": []}', null) $$, 'WF005', null, 'Start win-back refuses more than 10,000 emailable contacts');
reset role;
select is((select count(*)::int from workflows where client_id = (select k from fx)), 0, 'and makes nothing');
insert into contact_dnd (client_id, contact_id, channel, source) select client_id, id, 'email', 'manual' from contacts where client_id = (select k from fx) and first_name = 'W1';
set local role service_role;
select is((public.winback_start((select k from fx), 'winback_2', 'Win-back, 2 emails',
             '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "settings": {"subject": "contact"}, "goals": [], "nodes": []}',
             '{}', '{"all": []}', null) ->> 'enrolled')::int, 10000, 'exactly 10,000 start');
reset role;

select * from finish();
rollback;
