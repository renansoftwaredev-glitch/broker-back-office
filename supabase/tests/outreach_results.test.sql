begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(113);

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
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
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

-- ---------------------------------------------------------------- weekly grading

-- p_k's lead (strength 3) and its emails: each p_steps element one sent email (its phrases), a minute apart from T + p_at minutes, each with
-- its own approved check of that step
create function pg_temp.emails(p_k text, p_at int, p_steps text[][]) returns void language plpgsql as $$
declare
  v_lead bigint := pg_temp.lead(p_k, 3, 'only_phone', 'site', 'contacted', 0);
  v_check bigint;
  i int;
begin
  for i in 1 .. array_length(p_steps, 1) loop
    insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result,
                                        approved_by, approved_at, subject, body)
    select a, v_lead, 'draft', i, 1, encode(sha256(convert_to('S' || E'\n\n' || 'Body ' || p_k || i, 'UTF8')), 'hex'),
           jsonb_build_object('subject', jsonb_build_object('text', 'S', 'facts', '[]'::jsonb),
                              'sentences', (select jsonb_agg(jsonb_build_object('phrase', p, 'slots', '[]'::jsonb)) from unnest(p_steps[i:i][1:2]) p where p <> '')),
           'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed', 'supported', '11111111-1111-1111-1111-111111111111', t, 'S', 'Body ' || p_k || i
    from fx returning id into v_check;
    insert into public.messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, check_id, created_at)
    select a, pg_temp.id(p_k || '.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_' || p_k || i, 'S', 'Body ' || p_k || i, dana,
           encode(sha256(convert_to(p_k || 'm' || i, 'UTF8')), 'hex'), v_check, t + (p_at + i) * interval '1 minute' from fx;
  end loop;
end $$;
create function pg_temp.reply_at(p_k text, p_label text, p_at int) returns void language sql as $$
  insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
  select a, pg_temp.id(p_k || '.contact'), 'email', 'in', 'received', 'gmail', 'r_' || p_k || p_at, 'Re: S', 'Hi', dana, p_label, 'model', t + p_at * interval '1 minute' from fx;
$$;
-- g1: email 1 (greeting, booking offer) then email 2 (follow-up), replied after email 2: email 2's reply; g2: email 1 (greeting), an
-- out-of-office then a question: replied; g3: email 1 (greeting, booking offer), an out-of-office and its answer: no reply, no step
select pg_temp.emails('g1', 10, array[array['greet_team', 'offer_booking'], array['followup', '']]);
select pg_temp.reply_at('g1', 'interested', 14);
select pg_temp.emails('g2', 20, array[array['greet_team', '']]);
update outbound_leads set tier = 'no_booking' where id = pg_temp.id('g2'); -- EN488 M4: another hook
select pg_temp.reply_at('g2', 'out_of_office', 22);
select pg_temp.reply_at('g2', 'question', 23);
select pg_temp.emails('g3', 30, array[array['greet_team', 'offer_booking']]);
select pg_temp.reply_at('g3', 'question', 29); -- before its email: no reply to it
select pg_temp.reply_at('g3', 'out_of_office', 33);
insert into outreach_checks (client_id, lead_id, kind, reply_message_id, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result,
                             approved_by, approved_at, sent_by, subject, body)
  select a, pg_temp.id('g3'), 'answer', (select id from messages where provider_id = 'r_g333'), 1, encode(sha256(convert_to('S' || E'\n\n' || 'Answer', 'UTF8')), 'hex'),
         '{"sentences": [{"phrase": "close_reply", "slots": []}]}', 'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed', 'supported',
         '11111111-1111-1111-1111-111111111111', t, '11111111-1111-1111-1111-111111111111', 'S', 'Answer' from fx;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, check_id, created_at)
  select a, pg_temp.id('g3.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_g3a', 'S', 'Answer', dana, encode(sha256(convert_to('g3a', 'UTF8')), 'hex'),
         (select id from outreach_checks where kind = 'answer'), t + interval '34 minutes' from fx;
-- X, an ai-agency account of the same agency that is not Trifecta's own: its run's email is never graded
with d as (insert into sender_domains (client_id, domain) select x, 'x1.example' from fx returning client_id, id),
     b as (insert into sender_mailboxes (client_id, domain_id, first_name, last_name, address, status, readable)
           select client_id, id, 'Dana', 'Reyes', 'dana@x1.example', 'connected', true from d returning client_id, id),
     r as (insert into outbound_runs (client_id, kind, name, status, email_mode) select x, 'prospecting', 'x run', 'running', 'automatic' from fx returning client_id, id),
     k as (insert into contacts (client_id, first_name, email) select x, 'xia', 'xia@x1.example' from fx returning client_id, id),
     l as (insert into outbound_leads (client_id, run_id, contact_id, state) select r.client_id, r.id, k.id, 'contacted' from r, k returning client_id, id, contact_id),
     c as (insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, subject, body)
           select client_id, id, 'draft', 1, 1, encode(sha256(convert_to('S' || E'\n\n' || 'X', 'UTF8')), 'hex'), '{"sentences": [{"phrase": "greet_team", "slots": []}]}',
                  'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed', 'supported', 'S', 'X' from l returning client_id, id, lead_id)
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, check_id, created_at)
  select c.client_id, l.contact_id, 'email', 'out', 'outreach', 'sent', 'gmail', 'g_xia', 'S', 'X', b.id, encode(sha256(convert_to('xia', 'UTF8')), 'hex'), c.id, now()
  from c join l on l.id = c.lead_id, b;
select ok(not has_function_privilege('authenticated', 'public.outreach_grading_read(jsonb)', 'execute'), 'members do not read the grading counts');
select ok(not has_function_privilege('authenticated', 'public.outreach_grading_week_take(date)', 'execute'), 'members do not mark a week graded');
set local role service_role;
select results_eq($$ select step, hook, sends, replies, phrase, with_sends, with_replies, sample_body from public.outreach_grading_read('{}') order by step, hook, phrase $$,
                  $$ values (1, 'no_booking', 1, 1, 'greet_team', 1, 1, 'Body g21'), (1, 'only_phone', 2, 0, 'greet_team', 2, 0, 'Body g31'),
                            (1, 'only_phone', 2, 0, 'offer_booking', 2, 0, 'Body g31'), (2, 'only_phone', 1, 1, 'followup', 1, 1, 'Body g12') $$,
                  'each step''s sends and replies before the next email, per hook (EN488 M4) and phrase, with the newest email; an answer is no step, an out-of-office no reply');
reset role;
-- Task R6f-2 (carry C263): an offer is compared only within emails that state one of the findings it answers (p_answers, from phrases.ts),
-- on both sides; any other phrase within the step's emails to the hook, as before. Hook "reviews": k1 states no online booking and offers
-- booking; k2 states it in its subject, no offer, and was replied to; k3 offers booking but states no finding; k4 states only no chat or
-- text and was replied to; k5 states another client's no-online-booking finding (never this client's). Removed again after.
insert into companies (client_id, name, domain) select x, 'X Co', 'xco.example' from fx;
insert into business_audits (client_id, company_id, url, mode, status)
  select a, company, 'https://harborair.example/', 'light', 'auto_done' from fx
  union all select x, (select id from companies where name = 'X Co'), 'https://xco.example/', 'light', 'auto_done' from fx;
insert into business_audit_evidence (client_id, audit_id, check_key, kind, pages, captured_at)
  select b.client_id, b.id, 'booking', 'pages_read', array[b.url], now() from business_audits b where b.url in ('https://harborair.example/', 'https://xco.example/');
insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select b.client_id, b.id, b.company_id, v.c, v.k, 'lack', 3, v.s, array[e.id], now()
  from business_audits b join business_audit_evidence e on e.audit_id = b.id,
       (values ('booking', 'no_online_booking', 'We did not find a way to book online.'), ('tools', 'no_chat_or_text', 'We did not find a chat or text option.')) v (c, k, s)
  where b.url = 'https://harborair.example/' or (b.url = 'https://xco.example/' and v.k = 'no_online_booking');
create function pg_temp.stated(p_k text, p_phrases text[], p_subject_fact text, p_fact text) returns void language plpgsql as $$
declare
  v_lead bigint := pg_temp.lead(p_k, 3, 'reviews', 'site', 'contacted', 0);
  v_check bigint;
begin
  insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, subject, body)
  select a, v_lead, 'draft', 1, 1, encode(sha256(convert_to('S' || E'\n\n' || 'Body ' || p_k, 'UTF8')), 'hex'),
         jsonb_build_object('subject', jsonb_build_object('text', 'S', 'facts', case when p_subject_fact is null then '[]'::jsonb else jsonb_build_array(p_subject_fact) end),
                            'sentences', coalesce((select jsonb_agg(jsonb_build_object('phrase', p, 'slots', '[]'::jsonb)) from unnest(p_phrases) p), '[]'::jsonb)
                                         || case when p_fact is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('text', 'A finding.', 'facts', jsonb_build_array(p_fact))) end),
         'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed', 'supported', 'S', 'Body ' || p_k
  from fx returning id into v_check;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, check_id, created_at)
  select a, pg_temp.id(p_k || '.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_' || p_k, 'S', 'Body ' || p_k, dana,
         encode(sha256(convert_to(p_k || 'm', 'UTF8')), 'hex'), v_check, t + interval '40 minutes' from fx;
end $$;
select pg_temp.stated('k1', array['greet_team', 'offer_booking'], null,
                      'finding:' || (select id from business_audit_findings where key = 'no_online_booking' and client_id = (select a from fx)));
select pg_temp.stated('k2', array['greet_team'], 'finding:' || (select id from business_audit_findings where key = 'no_online_booking' and client_id = (select a from fx)), null);
select pg_temp.reply_at('k2', 'question', 45);
select pg_temp.stated('k3', array['greet_team', 'offer_booking'], null, null);
select pg_temp.stated('k4', array['greet_team'], null, 'finding:' || (select id from business_audit_findings where key = 'no_chat_or_text' and client_id = (select a from fx)));
select pg_temp.reply_at('k4', 'question', 46);
select pg_temp.stated('k5', array['greet_team', 'offer_booking'], null, 'finding:' || (select id from business_audit_findings where client_id = (select x from fx)));
set local role service_role;
select results_eq($$ select step, hook, sends, replies, phrase, with_sends, with_replies from public.outreach_grading_read('{"offer_booking": ["no_online_booking"]}')
                     where hook = 'reviews' order by phrase $$,
                  $$ values (1, 'reviews', 5, 2, 'greet_team', 5, 2), (1, 'reviews', 2, 1, 'offer_booking', 1, 0) $$,
                  'C263: an offer within the emails that state a finding it answers (a subject''s too, never another client''s), both sides; a greeting within the hook');
select is((select string_agg(phrase || ':' || sends || ':' || with_sends, ',' order by phrase) from public.outreach_grading_read('{"offer_booking": ["no_online_booking"]}')
           where hook = 'only_phone' and step = 1), 'greet_team:2:2',
          'C263: g1''s and g3''s booking offers state no finding, so the offer is not compared there');
select is((select string_agg(phrase || ':' || sends || ':' || with_sends, ',' order by phrase) from public.outreach_grading_read('{"offer_booking": ["no_chat_or_text"]}')
           where hook = 'reviews'), 'greet_team:5:5', 'C263: the findings named for the offer are the ones read');
reset role;
delete from messages where provider_id in ('g_k1', 'g_k2', 'g_k3', 'g_k4', 'g_k5', 'r_k245', 'r_k446');
delete from outreach_checks where lead_id in (select id from ids where k in ('k1', 'k2', 'k3', 'k4', 'k5'));
delete from outbound_leads where id in (select id from ids where k in ('k1', 'k2', 'k3', 'k4', 'k5'));
delete from contacts where id in (select id from ids where k in ('k1.contact', 'k2.contact', 'k3.contact', 'k4.contact', 'k5.contact'));
delete from business_audits where url in ('https://harborair.example/', 'https://xco.example/');
delete from companies where name = 'X Co';
set local role service_role;
-- EN488 M10: the job reads once a week
select is(public.outreach_grading_week_take('2026-10-26') || ':' || public.outreach_grading_week_take('2026-10-26') || ':' || public.outreach_grading_week_take('2026-11-02'),
          'true:false:true', 'each week is graded once');
select public.outreach_grading_week_release('2026-10-26');
select is(public.outreach_grading_week_take('2026-10-26'), true, 'EN489 M10: a week let go of is read again');
select ok(not has_function_privilege('authenticated', 'public.outreach_grading_week_release(date)', 'execute'), 'members do not let go of a week');
select is(public.outreach_suggestion_add((select a from fx), (select run from fx), 2, 'followup', '{"with_sends": 100}', 'Now', 'Suggested', current_date), true,
          'a suggestion is proposed');
select is(public.outreach_suggestion_add((select a from fx), (select run from fx), 2, 'followup', '{}', 'Now', 'Suggested', current_date + 7), false,
          'never twice for the same run, step and phrase');
select is(public.outreach_suggestion_add((select a from fx), (select run from fx), 1, 'greet_team', '{}', 'Now 2', 'Suggested 2', current_date), true,
          'another phrase is its own');
reset role;
insert into ids select 's_followup', id from outreach_suggestions where phrase = 'followup';
insert into ids select 's_greet', id from outreach_suggestions where phrase = 'greet_team';
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select count(*)::int from outreach_suggestions), 2, 'members read the suggestions');
select throws_ok($$ select public.outreach_suggestion_decide((select a from fx), pg_temp.id('s_followup'), true) $$, 'CR007', null, 'staff neither use nor ignore');
reset role;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select lives_ok($$ select public.outreach_suggestion_decide((select a from fx), pg_temp.id('s_followup'), true) $$, 'an admin uses a suggestion');
select is((select avoid_phrases from outbound_runs where id = (select run from fx)), '{"2": ["followup"]}'::jsonb, 'the run''s email 2 leaves the phrase out from now on');
select throws_ok($$ select public.outreach_suggestion_decide((select a from fx), pg_temp.id('s_followup'), false) $$, 'OB058', null, 'a suggestion is decided once');
select lives_ok($$ select public.outreach_suggestion_decide((select a from fx), pg_temp.id('s_greet'), false) $$, 'an admin ignores one');
select is((select status || ':' || (decided_by is not null) from outreach_suggestions where id = pg_temp.id('s_greet')), 'ignored:true', 'ignored, by whom');
select is((select avoid_phrases from outbound_runs where id = (select run from fx)), '{"2": ["followup"]}'::jsonb, 'an ignored one changes nothing');
select throws_ok($$ update outbound_runs set avoid_phrases = '{}' where id = (select run from fx) $$, '42501', null, 'no member writes the list directly');
reset role;
set local role service_role;
select is(public.outreach_suggestion_add((select a from fx), (select run from fx), 2, 'followup', '{}', 'Now', 'Suggested', current_date), false,
          'a phrase the run leaves out already is not proposed');
reset role;
select is((select count(*)::int from audit_log where action in ('outreach.suggestion_used', 'outreach.suggestion_ignored')), 2, 'each decision is audited');
-- EN488 M6: g3's answer went (counted once, as an answer, never as an approval); g2's answer was pressed but held (no message): not counted
insert into outreach_checks (client_id, lead_id, kind, reply_message_id, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result,
                             approved_by, approved_at, sent_by, subject, body)
  select a, pg_temp.id('g2'), 'answer', (select id from messages where provider_id = 'r_g223'), 1, encode(sha256(convert_to('S' || E'\n\n' || 'Held', 'UTF8')), 'hex'),
         '{"sentences": []}', 'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed', 'supported', '11111111-1111-1111-1111-111111111111', t,
         '11111111-1111-1111-1111-111111111111', 'S', 'Held' from fx;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select (v #>> '{month,approvals}') || ':' || (v #>> '{month,answers}') from (select public.outreach_results((select a from fx)) as v) x), '7:1',
          'approvals are the 7 approved drafts; answers the 1 that went');
reset role;

-- ---------------------------------------------------------------- gate 2's owner choice and its rounds (C233)

insert into sender_domains (client_id, domain, records)
  select a, 't2.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from fx;
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today, ramp_cap, connected_at)
  select client_id, id, '55555555-5555-5555-5555-555555555555', 'Priya', 'Nand', 'priya@t2.example', 'connected', true, 25, 25, now() - interval '60 days'
  from sender_domains where domain = 't2.example';
insert into ids select 't2', id from sender_domains where domain = 't2.example';
insert into outreach_gates (client_id, domain_id, gate, round, result, counts, decided_at)
  select a, t1, 2, 1, 'fail', '{"positive": 1, "booked": 0}'::jsonb, now() from fx
  union all select a, pg_temp.id('t2'), 2, 1, 'pending', '{}', null from fx;
select is((select gate_failed from outreach_health_read(now()) where mailbox_id = (select dana from fx)), true, 'a failed gate 2 holds the ramp');
select is((select count(*)::int from health_problems where key like 'outreach_gate_choice:%' and resolved_at is null), 0, 'no Health problem before the check');
select private.health_check();
select is((select words from health_problems where key = 'outreach_gate_choice:' || (select t1 from fx) and resolved_at is null),
          'Gate 2 failed for t1.example: its runs hold at their cap until an owner chooses what happens next.', 'Health asks an owner to choose');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select throws_ok($$ select public.outreach_gate2_choose((select a from fx), (select t1 from fx), 'new_offer') $$, 'CR007', null, 'an admin does not choose: owners do');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select public.outreach_gate2_choose((select a from fx), (select t1 from fx), 'retry') $$, '22023', null, 'one of the three choices');
select throws_ok($$ select public.outreach_gate2_choose((select a from fx), pg_temp.id('t2'), 'new_offer') $$, 'OB056', null, 'a pending gate 2 takes no choice');
reset role;
-- EN488 I1: pre (approved, not released) and rel (released, its first email not gone) wrote the booking offer before the choice; keep did not.
-- EN489: kpt (Kept, its draft not approved: R2) and rel2 (released, its sequence began a message: it keeps going) wrote it too
select pg_temp.lead('pre', 3, 'no_booking', 'site', 'approved', 0);
select pg_temp.lead('rel', 3, 'no_booking', 'site', 'approved', 0);
select pg_temp.lead('keep', 3, 'no_booking', 'site', 'approved', 0);
select pg_temp.lead('kpt', 3, 'no_booking', 'site', 'kept', 0);
select pg_temp.lead('rel2', 3, 'no_booking', 'site', 'approved', 0);
-- EN490 M-a: rel3 was released and its first send failed (never begun): it goes back to Ready too
select pg_temp.lead('rel3', 3, 'no_booking', 'site', 'approved', 0);
-- R6f-1 (carry C265): rel4's only send is a demo agency's and rel5's went undelivered: both began, as the gate counts sends, so they go on
select pg_temp.lead('rel4', 3, 'no_booking', 'site', 'approved', 0);
select pg_temp.lead('rel5', 3, 'no_booking', 'site', 'approved', 0);
update outbound_leads set released_at = now() where id in (pg_temp.id('rel'), pg_temp.id('rel2'), pg_temp.id('rel3'), pg_temp.id('rel4'), pg_temp.id('rel5'));
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Hold sequence', '{}', true, '{manual}' from fx;
update outbound_runs set workflow_id = (select id from workflows where name = 'Hold sequence') where id = (select run from fx);
insert into workflow_versions (client_id, workflow_id, version, definition) select a, (select id from workflows where name = 'Hold sequence'), 1, '{"nodes": []}' from fx;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status)
  select a, v.workflow_id, v.id, pg_temp.id(k || '.contact'), 'contact', pg_temp.id(k || '.contact'), 'active'
  from fx, workflow_versions v, unnest(array['rel', 'rel2', 'rel3', 'rel4', 'rel5']) k where v.workflow_id = (select id from workflows where name = 'Hold sequence');
insert into ids select k || '.enrollment', e.id from enrollments e, unnest(array['rel', 'rel2', 'rel3', 'rel4', 'rel5']) k where e.contact_id = pg_temp.id(k || '.contact');
-- R6f-1 (carry C264): rel's run (begun nothing) and rel2's (it goes on) each wait at an approval with its person's open task
insert into tasks (client_id, title, engine_key) select a, 'Approve: ' || k, 'approval:' || pg_temp.id(k || '.enrollment') || ':n_approve' from fx, unnest(array['rel', 'rel2']) k;
select private.engine_history(pg_temp.id('rel.enrollment'), 'started', null, null, '{}'); -- its history, removed with it (EN490 R3)
insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  select a, 'manual', 'outreach', 'release:' || pg_temp.id('rel'), 'contact', pg_temp.id('rel.contact'), pg_temp.id('rel.contact'), '{}' from fx;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, enrollment_id, created_at)
  select a, pg_temp.id('rel2.contact'), 'email', 'out', 'outreach', 'sending', 'gmail', 'g_rel2', 'S', 'B', dana, encode(sha256(convert_to('rel2', 'UTF8')), 'hex'),
         pg_temp.id('rel2.enrollment'), now() from fx
  union all
  select a, pg_temp.id('rel3.contact'), 'email', 'out', 'outreach', 'failed', 'gmail', 'g_rel3', 'S', 'B', dana, encode(sha256(convert_to('rel3', 'UTF8')), 'hex'),
         pg_temp.id('rel3.enrollment'), now() from fx
  union all
  select a, pg_temp.id(k || '.contact'), 'email', 'out', 'outreach', st, 'gmail', 'g_' || k, 'S', 'B', dana, encode(sha256(convert_to(k, 'UTF8')), 'hex'),
         pg_temp.id(k || '.enrollment'), now() from fx, (values ('rel4', 'demo'), ('rel5', 'undelivered')) v (k, st);
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result,
                             approved_by, approved_at, subject, body)
  select a, l.id, 'draft', 1, 1, encode(sha256(convert_to('S' || E'\n\n' || 'B' || l.id, 'UTF8')), 'hex'),
         case when l.id = pg_temp.id('keep') then '{"sentences": [{"phrase": "greet_team", "slots": []}]}'::jsonb
              else '{"sentences": [{"phrase": "greet_team", "slots": []}, {"phrase": "offer_booking", "slots": []}]}'::jsonb end,
         'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed', 'supported', '11111111-1111-1111-1111-111111111111', now(), 'S', 'B' || l.id
  from fx, outbound_leads l where l.id in (pg_temp.id('pre'), pg_temp.id('rel'), pg_temp.id('keep'), pg_temp.id('rel2'), pg_temp.id('rel3'), pg_temp.id('rel4'), pg_temp.id('rel5'));
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, subject, body)
  select a, pg_temp.id('kpt'), 'draft', 1, 1, encode(sha256(convert_to('S' || E'\n\n' || 'Kept', 'UTF8')), 'hex'),
         '{"sentences": [{"phrase": "greet_team", "slots": []}, {"phrase": "offer_booking", "slots": []}]}', 'Trifecta', '11111111-1111-1111-1111-111111111111',
         'passed', 'supported', 'S', 'Kept' from fx;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$ select public.outreach_gate2_choose((select a from fx), (select t1 from fx), 'new_offer') $$, 'the owner changes the offer');
select is((select avoid_phrases from outbound_runs where id = (select run from fx)), '{"1": ["offer_booking"], "2": ["followup"]}'::jsonb,
          'the runs'' first emails leave out the offer the round''s first emails used most');
select is((select choice || ':' || choice_phrase || ':' || (chosen_by is not null) from outreach_gates where domain_id = (select t1 from fx) and gate = 2),
          'new_offer:offer_booking:true', 'the choice, its phrase and who chose');
select throws_ok($$ select public.outreach_gate2_choose((select a from fx), (select t1 from fx), 'strength_4') $$, 'OB056', null, 'a round takes one choice');
reset role;
-- each lead: its state, released, its first draft approved and superseded, its newest revision's Rules result and approval
select is((select string_agg(k.k || ':' || l.state || ':' || (l.released_at is not null) || ':' || (o.approved_at is not null) || ':' || (o.superseded_by is not null)
                             || ':' || n.rules_result || ':' || (n.approved_at is not null), ' ' order by k.k)
           from ids k join outbound_leads l on l.id = k.id
           join outreach_checks o on o.lead_id = l.id and o.step = 1 and o.revision = 1
           join outreach_checks n on n.lead_id = l.id and n.step = 1 and n.superseded_by is null
           where k.k in ('pre', 'rel', 'keep', 'kpt', 'rel2', 'rel3')),
          'keep:approved:false:true:false:passed:true kpt:kept:false:false:true:refused:false pre:ready:false:true:true:refused:false '
          || 'rel:ready:false:true:true:refused:false rel2:approved:true:true:true:refused:false rel3:ready:false:true:true:refused:false',
          'EN489: a first email with the old offer, not gone, is held by a new refused revision (the first kept as it was); Kept ones too; approved and released ones Ready again, but one whose sequence began a message');
select is((select n.content_sha256 = o.content_sha256 and n.subject = o.subject and n.body = o.body and n.structure = o.structure and n.revision = 2 and o.superseded_by = n.id
                  and n.rules_problems -> 0 ->> 'code' = 'PHRASE_UNAVAILABLE' and n.approved_by is null and n.sent_by is null
           from outreach_checks o join outreach_checks n on n.lead_id = o.lead_id and n.step = 1 and n.revision = 2
           where o.lead_id = pg_temp.id('pre') and o.revision = 1), true, 'EN489: the new revision has the same text and hash, the reason, and no approval');
select is((select string_agg(k.k || ':' || coalesce(e.status, 'gone') || ':' || (select count(*) from enrollment_events h where h.enrollment_id = k.id), ' ' order by k.k)
           from ids k left join enrollments e on e.id = k.id where k.k in ('rel.enrollment', 'rel2.enrollment', 'rel3.enrollment')),
          'rel.enrollment:gone:0 rel2.enrollment:active:0 rel3.enrollment:gone:0',
          'EN490 R3: a released lead''s sequence that began nothing is removed with its history (a failed send began nothing); one that began a message goes on');
select is((select (mailbox_id is null) || ':' || (select count(*) from private.automation_events ev where ev.external_id = 'release:' || pg_temp.id('rel'))
           from outbound_leads where id = pg_temp.id('rel')), 'true:0', 'EN489 R1: its mailbox and its release event go, so its next release starts its sequence');
select is((select jsonb_array_length(after -> 'held_checks') || ':' || jsonb_array_length(after -> 'reset_leads') from audit_log
           where action = 'outreach.gate2_chosen' order by id desc limit 1), '7:3',
          'EN489, EN490: the choice audits the held first emails and the leads it made Ready again');
-- R6f-1 (carries C264, C265)
select is((select after -> 'removed_enrollments' from audit_log where action = 'outreach.gate2_chosen' order by id desc limit 1),
          jsonb_build_array(pg_temp.id('rel.enrollment'), pg_temp.id('rel3.enrollment')), 'C265: and the sequences it removed');
select is((select string_agg(k || ':' || l.state || ':' || e.status, ' ' order by k) from unnest(array['rel4', 'rel5']) k
           join outbound_leads l on l.id = pg_temp.id(k) join enrollments e on e.id = pg_temp.id(k || '.enrollment')),
          'rel4:approved:active rel5:approved:active', 'C265: a demo agency''s send and one that went undelivered began their sequence, which goes on');
select is((select done_at is not null from tasks where engine_key = 'approval:' || pg_temp.id('rel.enrollment') || ':n_approve'), true,
          'C264: a removed sequence''s open approval task is closed');
select is((select done_at is null from tasks where engine_key = 'approval:' || pg_temp.id('rel2.enrollment') || ':n_approve'), true,
          'C264: one whose sequence goes on stays open');
-- EN488 M3: a run made after the choice leaves the offer out too; another account's run takes only its own account's choices
insert into outreach_gates (client_id, domain_id, gate, round, result, counts, decided_at, choice, choice_phrase, chosen_at)
  select x, (select id from sender_domains where domain = 'x1.example'), 2, 1, 'fail', '{}', now(), 'new_offer', 'offer_reviews', now() from fx;
insert into outbound_runs (client_id, kind, name, status, email_mode) select a, 'prospecting', 'later', 'draft', 'automatic' from fx
  union all select x, 'prospecting', 'x later', 'draft', 'automatic' from fx;
select is((select string_agg(name || '=' || avoid_phrases::text, ' ' order by name) from outbound_runs where name in ('later', 'x later')),
          'later={"1": ["offer_booking"]} x later={"1": ["offer_reviews"]}', 'EN488 M3: every prospecting run of the account leaves the new offer out, a run made later too');
-- EN488 M8: the ramp holds at its cap through the round the choice opened
select is((select gate_failed from outreach_health_read(now()) where mailbox_id = (select dana from fx)), true, 'the ramp holds at its cap through the new round (EN488 M8)');
select is(private.outreach_strength4_round((select a from fx), (select t1 from fx)), false, 'a new offer is no strength 4 round');
set local role service_role;
select is(public.outreach_suggestion_add((select a from fx), (select run from fx), 1, 'offer_booking', '{}', 'Now', 'Suggested', current_date), false,
          'grading never proposes leaving out an offer the run leaves out already');
reset role;
select private.health_check();
select is((select count(*)::int from health_problems where key = 'outreach_gate_choice:' || (select t1 from fx) and resolved_at is null), 0, 'the Health problem clears');
set local role service_role;
select is((select gate2_round || ':' || gate2_size || ':' || gate2_sends || ':' || decided::text from outreach_gates_read(now()) where domain_id = (select t1 from fx)),
          '2:1000:0:{}', 'gate 2 is judged again: round 2 on the next 1,000 sends, none yet');
reset role;
select pg_temp.emails('h1', 200, array[array['greet_team', 'offer_messages']]);
update messages set created_at = now() + interval '1 minute' where provider_id = 'g_h11';
-- EN488 I1: left out of round 2: g1's third email (its lead began in round 1), an answer to g2, and h1's positive reply before its first email
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result,
                             approved_by, approved_at, subject, body)
  select a, pg_temp.id('g1'), 'draft', 3, 1, encode(sha256(convert_to('S' || E'\n\n' || 'Third', 'UTF8')), 'hex'), '{"sentences": []}', 'Trifecta',
         '11111111-1111-1111-1111-111111111111', 'passed', 'supported', '11111111-1111-1111-1111-111111111111', now(), 'S', 'Third' from fx;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, check_id, created_at)
  select a, pg_temp.id('g1.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_g1third', 'S', 'Third', dana, encode(sha256(convert_to('g1third', 'UTF8')), 'hex'),
         (select id from outreach_checks where lead_id = pg_temp.id('g1') and step = 3), now() + interval '30 seconds' from fx
  union all
  select a, pg_temp.id('g2.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_g2answer', 'S', 'Held', dana, encode(sha256(convert_to('g2answer', 'UTF8')), 'hex'),
         (select id from outreach_checks where lead_id = pg_temp.id('g2') and kind = 'answer'), now() + interval '40 seconds' from fx;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
  select a, pg_temp.id('h1.contact'), 'email', 'in', 'received', 'gmail', 'r_h1early', 'Hi', 'Interested', dana, 'interested', 'model', now() + interval '30 seconds' from fx;
-- and an email to h1's address before the choice (no check), and an answer to h1 after its first email: neither is a round-2 send
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, check_id, created_at)
  select a, pg_temp.id('h1.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_h1before', 'S', 'Before', dana, encode(sha256(convert_to('h1before', 'UTF8')), 'hex'), null,
         now() - interval '1 hour' from fx
  union all
  select a, pg_temp.id('h1.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_h1answer', 'S', 'Held', dana, encode(sha256(convert_to('h1answer', 'UTF8')), 'hex'),
         (select id from outreach_checks where lead_id = pg_temp.id('g2') and kind = 'answer'), now() + interval '70 seconds' from fx;
set local role service_role;
select is((select gate2_sends || ':' || jsonb_array_length(cohort) || ':' || (cohort -> 0 ->> 'positive') from outreach_gates_read(now() + interval '2 minutes')
           where domain_id = (select t1 from fx)), '1:1:false',
          'round 2 counts only the leads whose first email went after the choice: no follow-up of an earlier lead, no answer, no positive before it');
reset role;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
  select a, pg_temp.id('h1.contact'), 'email', 'in', 'received', 'gmail', 'r_h1late', 'Hi', 'Yes', dana, 'interested', 'model', now() + interval '90 seconds' from fx;
set local role service_role;
select is((select cohort -> 0 ->> 'positive' from outreach_gates_read(now() + interval '2 minutes') where domain_id = (select t1 from fx)), 'true',
          'a positive reply after the lead''s first email in the round counts');
reset role;
-- EN489: round 2 is not written yet; an owner may still stop email on it (tried, then undone)
savepoint before_stop;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$ select public.outreach_gate2_choose((select a from fx), (select t1 from fx), 'stop_email') $$, 'EN489: stop email on a later round its job has not written yet');
rollback to savepoint before_stop;
reset role;
set local role service_role;
-- round 2 fails; the owner tries strength 4: the domain's next 200 sends, first emails only to strength 4 leads
select outreach_gate_apply((select a from fx), (select t1 from fx), 2::smallint, 2::smallint, 'fail', '{"positive": 0, "booked": 0}');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$ select public.outreach_gate2_choose((select a from fx), (select t1 from fx), 'strength_4') $$, 'the owner chooses strength 4 for round 3');
reset role;
select is(private.outreach_strength4_round((select a from fx), (select t1 from fx)), true, 'the strength 4 round runs');
set local role service_role;
select is((select gate2_round || ':' || gate2_size from outreach_gates_read(now() + interval '2 minutes') where domain_id = (select t1 from fx)), '3:200',
          'round 3 is judged on 200 sends');
reset role;
-- EN488 I1: f4, a strength 4 lead, gets its first email after the strength 4 choice; h1 (strength 3) and the follow-up and answer do not count
select pg_temp.emails('f4', 300, array[array['greet_team', '']]);
update outbound_leads set strength = 4 where id = pg_temp.id('f4');
update messages set created_at = now() + interval '3 minutes' where provider_id = 'g_f41';
set local role service_role;
select is((select gate2_sends || ':' || jsonb_array_length(cohort) from outreach_gates_read(now() + interval '5 minutes') where domain_id = (select t1 from fx)), '1:1',
          'the strength 4 round counts only the sends to strength 4 leads whose first email went after the choice');
reset role;
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Prospecting, 3 emails', '{}', true, '{manual}' from fx;
update outbound_runs set workflow_id = (select id from workflows where name = 'Prospecting, 3 emails') where id = (select run from fx);
select pg_temp.lead('s3', 3, 'only_phone', 'site', 'approved', 0);
select pg_temp.lead('s4', 4, 'called', 'site', 'approved', 0);
update outbound_leads set mailbox_id = null where id in (pg_temp.id('s3'), pg_temp.id('s4'));
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, approved_by, approved_at, subject, body)
  select a, l.id, 'draft', 1, 1, encode(sha256(convert_to('S' || E'\n\n' || 'B' || l.id, 'UTF8')), 'hex'), '{"sentences": []}', 'Trifecta',
         '11111111-1111-1111-1111-111111111111', 'passed', 'supported', '11111111-1111-1111-1111-111111111111', now(), 'S', 'B' || l.id
  from fx, outbound_leads l where l.id in (pg_temp.id('s3'), pg_temp.id('s4'));
set local role service_role;
select is(outbound_release(now()), 1, 'the release sends only the strength 4 lead from a domain in its strength 4 round');
reset role;
select is((select array_agg(l.id order by l.id) from outbound_leads l where l.released_at is not null and l.id in (pg_temp.id('s3'), pg_temp.id('s4'))),
          array[pg_temp.id('s4')], 'the strength 3 lead waits');
set local role service_role;
select outreach_gate_apply((select a from fx), (select t1 from fx), 2::smallint, 3::smallint, 'pass', '{}');
reset role;
select is((select gate_failed from outreach_health_read(now()) where mailbox_id = (select dana from fx)), false, 'a later round that passes lifts the hold (EN488 M8)');
-- EN489: t5's round 1 failed and an owner chose strength 4: its round 2 (written, pending) waits for strength 4 leads (r4 is one, Ready)
insert into sender_domains (client_id, domain, records) select a, 't5.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from fx;
insert into ids select 't5', id from sender_domains where domain = 't5.example';
insert into outreach_gates (client_id, domain_id, gate, round, result, counts, decided_at, choice, chosen_at)
  select a, pg_temp.id('t5'), 2, 1, 'fail', '{}', now(), 'strength_4', now() from fx;
insert into outreach_gates (client_id, domain_id, gate, round, result, counts) select a, pg_temp.id('t5'), 2, 2, 'pending', '{"sends": 0, "size": 200}' from fx;
select pg_temp.lead('r4', 4, 'called', 'site', 'ready', 0);
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is(public.outreach_attention((select a from fx)) -> 'rounds', '[{"domain": "t5.example", "opened_by": "strength_4", "ready": 1}]'::jsonb,
          'EN489: the tile names a later round still pending and the strength 4 leads ready for it');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select public.outreach_gate2_choose((select a from fx), pg_temp.id('t5'), 'new_offer') $$, 'OB056', null, 'a pending later round takes no other choice');
select lives_ok($$ select public.outreach_gate2_choose((select a from fx), pg_temp.id('t5'), 'stop_email') $$, 'EN489: an owner stops email on a pending later round');
select throws_ok($$ select public.outreach_gate2_choose((select a from fx), pg_temp.id('t5'), 'stop_email') $$, 'OB056', null, 'once');
reset role;
select is((select (d.retired_at is not null) || ':' || (select decided::text from outreach_gates_read(now()) where domain_id = d.id)
           || ':' || (select (after ->> 'pending') || ':' || (after ->> 'round') from audit_log where action = 'outreach.gate2_chosen' order by id desc limit 1)
           from sender_domains d where d.id = pg_temp.id('t5')), 'true:{1,2}:true:2', 'EN489: retired, its gates settled, and audited as the pending round 2');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is(public.outreach_attention((select a from fx)) -> 'rounds', '[]'::jsonb, 'a retired domain''s round waits for nothing');
reset role;
-- stop email: t2's gate 2 fails with no first email behind it: no offer to change; the owner stops email on it instead
update outreach_gates set result = 'fail', decided_at = now() where domain_id = pg_temp.id('t2');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select public.outreach_gate2_choose((select a from fx), pg_temp.id('t2'), 'new_offer') $$, 'OB057', null, 'no offer went, so none to change');
select lives_ok($$ select public.outreach_gate2_choose((select a from fx), pg_temp.id('t2'), 'stop_email') $$, 'the owner stops email on the domain');
select throws_ok($$ select public.outreach_gate2_choose((select x from fx), (select t1 from fx), 'stop_email') $$, 'OB001', null, 'Trifecta''s own account only');
reset role;
select is((select (retired_at is not null) || ':' || (select paused_kind || ':' || paused_reason from sender_mailboxes where address = 'priya@t2.example')
           from sender_domains where id = pg_temp.id('t2')),
          'true:gate_stop:An owner retired this domain, so prospecting email from it is off for good.', 'the domain is retired and its mailbox paused');
set local role service_role;
select is((select decided::text from outreach_gates_read(now()) where domain_id = pg_temp.id('t2')), '{1,2}', 'a retired domain''s gates are settled');
reset role;
select is((select count(*)::int from audit_log where action = 'outreach.gate2_chosen'), 4, 'each choice is audited (EN489: t5''s stop too)');

-- ---------------------------------------------------------------- the new Health problems

select vault.create_secret('https://app.example.test/api/outreach-worker', 'outreach_worker_url');
update sender_domains set links_aligned_at = now(); -- links aligned: their problem is R6c-3's
update sender_domains set passed_at = now() - interval '20 days' where domain = 't1.example'; -- passed before and passing now: no problem
update sender_mailboxes set readable = false where id = (select dana from fx);
insert into sender_domains (client_id, domain, records, passed_at, links_aligned_at)
  select a, 't3.example', '{"mx": true, "spf": false, "dkim": true, "dmarc": "none"}', now() - interval '10 days', now() from fx;
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today, ramp_cap, connected_at, last_poll_at)
  select client_id, id, '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', v.a, 'connected', true, 25, 25, now() - interval '60 days', now() - v.ago
  from sender_domains, (values ('quiet@t3.example', interval '61 minutes'), ('fresh@t3.example', interval '4 minutes')) v (a, ago) where domain = 't3.example';
insert into private.import_chunks (source, area, trade, release, spec, status, failures, error_code)
  values ('overture', 'fl-tampa', 'hvac', '2026-10-15', '{}', 'failed', 3, 'DB_57014'), ('overture', 'fl-tampa', 'plumbing', '2026-10-15', '{}', 'done', 0, null);
insert into business_audits (client_id, company_id, url, mode, status, started_at) select a, company, 'https://harborair.example/', 'light', 'running', now() - interval '3 hours' from fx;
update outbound_leads set state = 'finding', audit_id = (select max(id) from business_audits) where id = pg_temp.id('dot');
insert into companies (client_id, name, domain) select a, 'Eve Air', 'eveair.example' from fx;
insert into business_audits (client_id, company_id, url, mode, status, started_at)
  select a, (select id from companies where name = 'Eve Air'), 'https://eveair.example/', 'light', 'running', now() - interval '1 hour' from fx;
update outbound_leads set state = 'finding', audit_id = (select max(id) from business_audits) where id = pg_temp.id('eve'); -- an hour: not stuck
select private.health_check();
select is((select words from health_problems where key = 'outreach_broken:' || (select dana from fx) and resolved_at is null),
          'We can''t read dana@t1.example, so prospecting email from it is held: bounces and stop replies arrive there.', 'a mailbox we cannot read');
select is((select words from health_problems where key = 'outreach_dns:' || (select id from sender_domains where domain = 't3.example') and resolved_at is null),
          'The records of t3.example stopped passing, so prospecting email from it is paused.', 'a domain whose records stopped passing');
select is((select count(*)::int from health_problems where key like 'outreach_dns:%' and resolved_at is null), 1, 'a domain whose records pass is none');
select is((select array_agg(words order by words) from health_problems where key like 'outreach_poll_silent:%' and resolved_at is null),
          array['Replies to priya@t2.example have not been checked for more than an hour.', 'Replies to quiet@t3.example have not been checked for more than an hour.'],
          'replies not checked for over an hour (never yet: since it connected); a fresh poll is fine');
select is((select words from health_problems where key = 'outreach_import_failed:overture' and resolved_at is null),
          format('The open map data import has 1 part that failed to load, the last on %s.', to_char(now() at time zone 'UTC', 'Mon FMDD')), 'an import part that failed');
select is((select words from health_problems where key = 'outreach_light_stuck:' || (select a from fx) and resolved_at is null),
          '1 light site check of prospecting leads has been running for more than 2 hours.', 'a light check stuck');
update sender_mailboxes set poll_failing_since = now() - interval '10 minutes' where address = 'quiet@t3.example';
update sender_mailboxes set last_poll_at = now() where address in ('priya@t2.example', 'dana@t1.example');
update private.import_chunks set status = 'queued' where status = 'failed';
update sender_mailboxes set readable = true where id = (select dana from fx);
update agencies set is_demo = true;
select private.health_check();
select is((select count(*)::int from health_problems where resolved_at is null and (key like 'outreach_poll_silent:%' or key like 'outreach_import_failed:%'
           or key like 'outreach_broken:%' or key like 'outreach_light_stuck:%')), 0,
          'each clears: a failing poll is another problem''s, a part queued again, a mailbox read again, and a demo agency''s light checks never count');
update agencies set is_demo = false;

-- ---------------------------------------------------------------- the HQ tile's read

update messaging_settings set outreach_stopped = true where client_id = (select a from fx);
insert into seed_tests (client_id, mailbox_id, sent_at, results)
  select client_id, id, now() - interval '3 days', '{"gmail_1": "inbox", "gmail_2": "inbox", "google_workspace": "inbox", "outlook_1": "inbox", "outlook_2": "inbox", "microsoft_365": "inbox", "godaddy": "inbox", "yahoo": "inbox"}'
  from sender_mailboxes where address = 'fresh@t3.example';
insert into seed_tests (client_id, mailbox_id, sent_at, results) -- passed, but 20 days ago: due again
  select client_id, id, now() - interval '20 days', '{"gmail_1": "inbox", "gmail_2": "inbox", "google_workspace": "inbox", "outlook_1": "inbox", "outlook_2": "inbox", "microsoft_365": "inbox", "godaddy": "inbox", "yahoo": "inbox"}'
  from sender_mailboxes where address = 'quiet@t3.example';
insert into health_problems (key, words, todo) values ('booking_spike:1', 'Not an outreach problem.', 'Nothing.');
-- EN488 M7: X's own domain, mailbox and leads' problems are not A's
insert into health_problems (key, words, todo)
  select 'outreach_dns:' || d.id, 'X records.', 'Nothing.' from sender_domains d where d.domain = 'x1.example'
  union all select 'outreach_poll_silent:' || b.id, 'X replies.', 'Nothing.' from sender_mailboxes b where b.address = 'dana@x1.example'
  union all select 'outreach_light_stuck:' || x, 'X checks.', 'Nothing.' from fx;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is(public.outreach_attention((select a from fx)) - 'problems' - 'rounds',
          '{"stopped": true, "ready": 4, "paused": 1, "broken": 0, "seed_due": 3, "gates": []}'::jsonb,
          'staff read the tile: Stop all on, pre, rel and rel3 Ready again for their new drafts and r4, the paused mailbox, seed tests due but where one passed 3 days ago, no gate waiting');
select is(public.outreach_attention((select a from fx)) -> 'problems', '["The records of t3.example stopped passing, so prospecting email from it is paused."]'::jsonb,
          'the outreach Health problems'' words');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select public.outreach_attention((select x from fx)) $$, 'OB001', null, 'the tile is Trifecta''s own account''s only');
reset role;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
set local role authenticated;
select throws_ok($$ select public.outreach_attention((select a from fx)) $$, '42501', null, 'a non-member reads nothing');
reset role;

select * from finish();
rollback;
