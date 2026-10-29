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

-- Task R6e-1 (lead engine spec rev 8 "R6e — Results and costs", Screen decision 15, Rulings EN417, EN420; carry C233): the entered costs,
-- the Results page's counts, the grading job's reads and writes and a person's Use or Ignore, gate 2's owner choice and its rounds, the HQ
-- tile's read and the new Health problems.
-- Fixtures (superuser; rolled back): agency 1 is Trifecta's: client A, its own ai-agency account (New York), and client X, an ai-agency account
-- that is not an own account. M owner, D admin, S staff assigned to A, N a member of nothing. A's run R and its leads (below); A's outreach
-- domain t1 with dana@t1 (M's).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a, (values
    ('11111111-1111-1111-1111-111111111111', 'owner'), ('55555555-5555-5555-5555-555555555555', 'admin'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select id, v.n, 'ai-agency', 1, 'America/New_York' from agencies, (values ('A'), ('X')) v (n);
insert into client_plans (client_id, internal) select id, name = 'A' from clients on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
update private.platform_settings set own_agency_id = (select id from agencies);
insert into messaging_settings (client_id, email_provider, postal_address, outreach_email_mode, ai_monthly_cap_cents)
  select id, 'gmail', '100 Main St, Tampa, FL 33602', 'automatic', 2000 from clients where name = 'A';
insert into companies (client_id, name, domain) select id, 'Harbor Air', 'harborair.example' from clients where name = 'A';
insert into sender_domains (client_id, domain, records)
  select id, 't1.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from clients where name = 'A';
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today, ramp_cap, connected_at)
  select client_id, id, '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana@t1.example', 'connected', true, 25, 25, now() - interval '60 days' from sender_domains;
insert into outbound_runs (client_id, kind, name, status, email_mode, find_counts)
  select id, 'prospecting', 'run', 'running', 'automatic',
         '{"total": {"candidates": 40, "qualified": 12, "addressed": 10, "finished": 9, "didnt": {"no_site": 20, "below_tier": 3}}, "by_person": 2}'
  from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'X') as x, (select id from outbound_runs) as run,
       (select id from companies) as company, (select id from sender_domains) as t1, (select id from sender_mailboxes) as dana,
       -- the events' base time: 6 hours ago, or the month's start (UTC) when that is later, so "this month" holds at any hour (C184 kind)
       greatest(now() - interval '6 hours', date_trunc('month', now(), 'UTC')) as t;
grant select on fx to authenticated, service_role;
create temp table ids (k text primary key, id bigint);
grant all on ids to authenticated, service_role;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', 'aal2')::text, true);
$$;
-- a lead p_k of run R (strength, hook, address source, state), its contact, and with p_sends > 0 its approved first email and p_sends
-- prospecting sends from dana@t1 (T, then a minute apart)
create function pg_temp.lead(p_k text, p_strength int, p_tier text, p_source text, p_state text, p_sends int) returns bigint language plpgsql as $$
declare
  v_contact bigint;
  v_lead bigint;
begin
  insert into public.contacts (client_id, first_name, email, timezone, company_id)
  select a, p_k, p_k || '@harborair.example', 'America/New_York', company from fx returning id into v_contact;
  insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, strength, tier, email, address_source, mailbox_id)
  select a, run, company, v_contact, p_state, p_strength, p_tier, p_k || '@harborair.example', p_source, dana from fx returning id into v_lead;
  insert into ids values (p_k, v_lead), (p_k || '.contact', v_contact);
  if p_sends > 0 then
    insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result,
                                        approved_by, approved_at, subject, body)
    select a, v_lead, 'draft', 1, 1, encode(sha256(convert_to('About the Harbor Air website' || E'\n\n' || 'x', 'UTF8')), 'hex'),
           '{"subject": {"text": "S", "facts": []}, "sentences": []}', 'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed', 'supported',
           '11111111-1111-1111-1111-111111111111', t, 'About the Harbor Air website', 'x' from fx;
    insert into public.messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, created_at)
    select a, v_contact, 'email', 'out', 'outreach', case when p_k = 'cleo' then 'undelivered' else 'sent' end, 'gmail', 'g_' || p_k || g, 'S', 'B', dana,
           encode(sha256(convert_to(p_k || g, 'UTF8')), 'hex'), t + g * interval '1 minute'
    from fx, generate_series(1, p_sends) g;
  end if;
  return v_lead;
end $$;
-- a reply from p_k's contact at T + 5 minutes, labelled p_label
create function pg_temp.reply(p_k text, p_label text) returns void language sql as $$
  insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
  select a, pg_temp.id(p_k || '.contact'), 'email', 'in', 'received', 'gmail', 'r_' || p_k, 'Re: S', 'Hi', dana, p_label, 'model', t + interval '5 minutes' from fx;
$$;
-- an appointment for p_k's contact made at T + p_after, with status p_status
create function pg_temp.appointment(p_k text, p_status text, p_after interval) returns void language sql as $$
  insert into public.appointments (client_id, contact_id, title, starts_at, ends_at, status, source, booked_via, timezone, created_at)
  select a, pg_temp.id(p_k || '.contact'), 'Discovery call', now() + interval '1 day', now() + interval '1 day 30 minutes', p_status, 'manual', 'booking_page',
         'America/New_York', t + p_after from fx;
$$;

-- ---------------------------------------------------------------- entered costs

select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$ select public.outreach_costs_set((select a from fx), 2800, null, 900) $$, 'an admin enters the month''s costs');
reset role;
select results_eq($$ select cost_seats_cents, cost_domains_cents, cost_seeds_cents from messaging_settings where client_id = (select a from fx) $$,
                  $$ values (2800, null::int, 900) $$, 'seats and seed inboxes entered, domains not entered (null)');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok($$ select public.outreach_costs_set((select a from fx), 1, 1, 1) $$, 'CR007', null, 'staff do not enter costs');
select is((select cost_seats_cents from messaging_settings where client_id = (select a from fx)), 2800, 'a member reads the entered costs');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select public.outreach_costs_set((select x from fx), 1, 1, 1) $$, 'OB001', null, 'costs are entered only in Trifecta''s own account');
select throws_ok($$ select public.outreach_costs_set((select a from fx), 1000001, 1, 1) $$, '22023', null, 'an amount over $10,000 a month is refused');
select throws_ok($$ select public.outreach_costs_set((select a from fx), -1, 1, 1) $$, '22023', null, 'a negative amount is refused');
select throws_ok($$ update messaging_settings set cost_seats_cents = 5 where client_id = (select a from fx) $$, '42501', null,
                 'no member writes the column directly');
reset role;
select is((select count(*)::int from audit_log where action = 'outreach.costs_set'), 1, 'entering costs is audited');

-- ---------------------------------------------------------------- the Results page's counts

-- ana: open map data, licensed, 2 sends, interested, booked and held, a proposal sent, won $4,800; ben: paid, 1 send, out of office (not a
-- reply), booked and missed; cleo: upload, 1 send undelivered, not interested; dot: a person found her site, ready, never sent, booked
-- before any send (not counted); eve: skipped
select pg_temp.lead('ana', 3, 'only_phone', 'site', 'contacted', 2);
select pg_temp.lead('ben', 4, 'called', 'paid', 'contacted', 1);
select pg_temp.lead('cleo', 3, 'no_booking', 'upload', 'contacted', 1);
select pg_temp.lead('dot', 3, 'reviews', 'site', 'ready', 0);
select pg_temp.lead('eve', 1, 'fits', 'site', 'skipped', 0);
insert into lead_facts (client_id, lead_id, kind, value, source_kind)
  select a, pg_temp.id('ana'), 'licence', '{"label": "Licensed"}'::jsonb, 'state_record' from fx
  union all select a, pg_temp.id('dot'), 'website', '{"label": "Website", "url": "https://dot.example/"}', 'person' from fx
  union all select a, pg_temp.id('ben'), 'test_call', '{"outcome": "no_answer"}', 'person' from fx;
select pg_temp.reply('ana', 'interested');
select pg_temp.reply('ben', 'out_of_office');
select pg_temp.reply('cleo', 'not_interested');
select pg_temp.appointment('ana', 'completed', interval '6 minutes');
select pg_temp.appointment('ben', 'no_show', interval '6 minutes');
select pg_temp.appointment('dot', 'booked', interval '6 minutes');
insert into pipelines (client_id, key, name) select a, 'sales', 'Sales' from fx;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'won', 'Won' from pipelines;
insert into opportunities (client_id, contact_id, name, status, value_cents, pipeline_id, stage_id)
  select (select a from fx), pg_temp.id('ana.contact'), 'Harbor Air', 'won', 480000, s.pipeline_id, s.id from pipeline_stages s;
insert into proposals (client_id, opportunity_id, draft, link_token_hash, created_by)
  select client_id, id, '{}', sha256('ana'), '11111111-1111-1111-1111-111111111111' from opportunities;
-- none of these count: wade is a win-back run's lead; ben's question came before his first send; ben's open deal is not won; gus's first
-- email was never approved (gus skipped); ana's own website is open map data's lead, not a person's find
select pg_temp.lead('gus', 1, 'fits', 'site', 'skipped', 0);
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, subject, body)
  select a, pg_temp.id('gus'), 'draft', 1, 1, encode(sha256(convert_to('About the Harbor Air website' || E'\n\n' || 'x', 'UTF8')), 'hex'),
         '{"subject": {"text": "S", "facts": []}, "sentences": []}', 'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed', 'supported',
         'About the Harbor Air website', 'x' from fx;
insert into outbound_runs (client_id, kind, name, status, email_mode) select a, 'winback', 'wb', 'running', 'automatic' from fx;
update fx set run = (select id from outbound_runs where name = 'wb');
select pg_temp.lead('wade', 3, 'only_phone', 'site', 'contacted', 1);
update fx set run = (select id from outbound_runs where name = 'run');
select pg_temp.reply('wade', 'interested');
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
  select a, pg_temp.id('ben.contact'), 'email', 'in', 'received', 'gmail', 'r_ben_early', 'Hi', 'A question', dana, 'question', 'model', t - interval '1 hour' from fx;
insert into opportunities (client_id, contact_id, name, status, value_cents, pipeline_id, stage_id)
  select (select a from fx), pg_temp.id('ben.contact'), 'Ben open', 'open', 100000, s.pipeline_id, s.id from pipeline_stages s;
insert into lead_facts (client_id, lead_id, kind, value, source_kind)
  select a, pg_temp.id('ana'), 'website', '{"label": "Website", "url": "https://harborair.example/"}'::jsonb, 'site' from fx;

select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
set local role authenticated;
select throws_ok($$ select public.outreach_results((select a from fx)) $$, '42501', null, 'a non-member reads no results');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select public.outreach_results((select x from fx)) $$, 'OB001', null, 'results are Trifecta''s own account''s only');
reset role;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
create temp table r as select public.outreach_results((select a from fx)) as v;
reset role;
select is((select v -> 'finding' from r), '{"pulled": 40, "qualified": 12, "addressed": 10, "finished": 9, "by_person": 2, "didnt": {"no_site": 20, "below_tier": 3}}'::jsonb,
          'staff of the account read the finding counts the pipeline keeps');
select is((select v -> 'tiers' from r), '{"only_phone": 1, "called": 1, "no_booking": 1, "reviews": 1}'::jsonb, 'finished leads by hook, a skipped lead not among them');
select is((select (v -> 'outreach') - 'first_send_at' from r),
          '{"approved": 3, "contacted": 3, "sends": 4, "replied": 2, "positive": 1, "booked": 2, "held": 1, "no_show": 1, "proposals": 1, "won": 1, "won_cents": 480000}'::jsonb,
          'the outreach counts: an out-of-office is no reply, an undelivered send still contacted, a booking before any send not counted');
select is((select (v #>> '{outreach,first_send_at}')::timestamptz from r), (select t + interval '1 minute' from fx), 'the first send''s time');
select is((select v -> 'by_source' from r),
          '[{"key": "open_map", "contacted": 1, "replied": 1, "positive": 1, "booked": 1, "licensed": 1},
            {"key": "paid", "contacted": 1, "replied": 0, "positive": 0, "booked": 1, "licensed": 0},
            {"key": "upload", "contacted": 1, "replied": 1, "positive": 0, "booked": 0, "licensed": 0}]'::jsonb, 'by source: paid, upload, else open map data');
select is((select v -> 'by_strength' from r),
          '[{"key": "3", "contacted": 2, "replied": 2, "positive": 1, "booked": 1, "licensed": 1}, {"key": "4", "contacted": 1, "replied": 0, "positive": 0, "booked": 1, "licensed": 0}]'::jsonb,
          'by evidence strength');
select is((select jsonb_agg(e ->> 'key') from r, jsonb_array_elements(v -> 'by_hook') e), '["called", "no_booking", "only_phone"]'::jsonb, 'by hook');
select is((select v #> '{month,approvals}' from r), '3'::jsonb, 'this month''s approvals');
select is((select v #> '{month,test_calls}' from r), '1'::jsonb, 'this month''s test calls');
select is((select v #> '{month,booked}' from r), '2'::jsonb, 'this month''s booked calls');
select is((select v #> '{month,rate_cents_per_hour}' from r), '2500'::jsonb, 'the person-time rate (the default)');
select is((select v #> '{month,ai_cap_cents}' from r), '2000'::jsonb, 'the AI cap');
select is((select (v #> '{month}') ->> 'seats_cents' from r), '2800', 'the entered seats');
select is((select (v #> '{month}') -> 'domains_cents' from r), 'null'::jsonb, 'domains not entered');
-- a person found dot's site: her row is "Site found by a person" once she is contacted
reset role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, created_at)
  select a, pg_temp.id('dot.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_dot', 'S', 'B', dana, encode(sha256(convert_to('dot', 'UTF8')), 'hex'), t + interval '7 minutes' from fx;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select e from jsonb_array_elements(public.outreach_results((select a from fx)) -> 'by_source') e where e ->> 'key' = 'person_site'),
          '{"key": "person_site", "contacted": 1, "replied": 0, "positive": 0, "booked": 0, "licensed": 0}'::jsonb,
          'a website a person found is its own source; a booking before her first send is not counted');
select is((public.outreach_results((select a from fx), (select run from fx)) #>> '{outreach,contacted}')::int, 4, 'one run''s results');
select is((public.outreach_results((select a from fx), -1) #>> '{outreach,contacted}')::int, 0, 'another run''s: none');
reset role;
select ok(not has_function_privilege('anon', 'public.outreach_results(bigint, bigint)', 'execute'), 'anon cannot read results');
select ok(not has_function_privilege('service_role', 'public.outreach_costs_set(bigint, int, int, int)', 'execute'), 'the service role does not enter costs');
select ok(not has_function_privilege('authenticated', 'private.outreach_lead_source(public.outbound_leads)', 'execute'), 'the source helper is no role''s');

select * from finish();
rollback;
