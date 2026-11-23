begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(60);

-- Self-contained: every agency deleted inside this file's transaction (own_agency_id goes null with it), put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-P (Ruling EN970): the outside-business limits lift for clients of Trifecta's own agency only (private.is_own_agency_client: the
-- agency private.platform_settings.own_agency_id names, never a demo agency, nobody while it is unset). On such a funding client: AI help
-- (AR001, the receptionist's RC001), Auto-pilot texts and a workflow's own texts through the offer check, no AI add-on or monthly cap, and
-- the money lines of the month's results. Every other client is exactly as before.
-- Fixtures (superuser; rolled back): agency O (ours, owner M), agency X (another, owner N), agency D (a demo agency).
--   OF funding, OC credit repair, OH hvac (all O); XF funding (X); DF funding (D). Each texts through Twilio with A2P approved.
--   OF: of1 (a deal, text consent), of2 (text consent, no deal), ofn (a deal, no consent), ofs (a deal, texted STOP), ofq (text consent, night);
--   XF: xf1 (a deal, text consent); DF: df1 (a deal, text consent).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name, is_demo) values ('O', false), ('X', false), ('D', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a join (values ('O', '11111111-1111-1111-1111-111111111111'), ('X', '22222222-2222-2222-2222-222222222222')) v (a, u) on v.a = a.name;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/Chicago', v.p, now() - interval '1 day' from agencies a join (values
    ('O', 'OF', 'funding'), ('O', 'OC', 'credit-repair'), ('O', 'OH', 'hvac'), ('X', 'XF', 'funding'), ('D', 'DF', 'funding')) v (a, n, p) on v.a = a.name;
create function pg_temp.zone_at(p_from int, p_to int) returns text language sql as $$
  select z.name from pg_timezone_names z
  where z.name ~ '^(America|Europe|Asia|Africa|Australia|Pacific|Atlantic)/[A-Za-z_]+$' and extract(hour from now() at time zone z.name) between p_from and p_to
  order by z.name limit 1
$$;
set local engine.bulk = on;
insert into contacts (client_id, first_name, phone, email, timezone)
  select c.id, v.f, v.p, v.f || '@example.test', case when v.f = 'ofq' then pg_temp.zone_at(1, 5) else pg_temp.zone_at(13, 18) end from clients c join (values
    ('OF', 'of1', '+12125550811'), ('OF', 'of2', '+12125550812'), ('OF', 'ofn', '+12125550813'), ('OF', 'ofs', '+12125550814'), ('OF', 'ofq', '+12125550815'),
    ('XF', 'xf1', '+12125550911'), ('DF', 'df1', '+12125551011')) v (cn, f, p) on v.cn = c.name;
set local engine.bulk = off;
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select client_id, id, 'sms', 'transactional', 'granted', now() - interval '2 days' from contacts where first_name <> 'ofn';
insert into messaging_settings (client_id, sms_provider, email_provider, a2p_status, a2p_provider) select id, 'twilio', 'gmail', 'approved', 'twilio' from clients;
insert into pipelines (client_id, key, name) select id, 'files', 'Files' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'file' from pipelines p join pipeline_stages s on s.pipeline_id = p.id
  join contacts k on k.client_id = p.client_id and k.first_name in ('of1', 'ofn', 'ofs', 'ofq', 'xf1', 'df1');
insert into private.sms_suppressions (client_id, phone_sha256, source) select client_id, private.phone_hash(phone), 'stop' from contacts where first_name = 'ofs';
insert into workflows (client_id, name, draft, trigger_kinds) select id, 'W', '{}', '{contact.created}' from clients;
-- each contact's own text in, for Auto-pilot's reply_to
insert into messages (client_id, contact_id, channel, direction, status, body) select client_id, id, 'sms', 'in', 'received', 'Any news on my file?' from contacts;

create temp table fx as
select (select id from agencies where name = 'O') as o, (select id from agencies where name = 'X') as x, (select id from agencies where name = 'D') as d,
       (select id from clients where name = 'OF') as of_, (select id from clients where name = 'OC') as oc, (select id from clients where name = 'OH') as oh,
       (select id from clients where name = 'XF') as xf, (select id from clients where name = 'DF') as df,
       (select id from contacts where first_name = 'of1') as of1, (select id from contacts where first_name = 'of2') as of2,
       (select id from contacts where first_name = 'ofn') as ofn, (select id from contacts where first_name = 'ofs') as ofs,
       (select id from contacts where first_name = 'ofq') as ofq, (select id from contacts where first_name = 'xf1') as xf1,
       (select id from contacts where first_name = 'df1') as df1,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as n;
grant select on fx to authenticated, service_role;
create function pg_temp.own(p_agency bigint) returns void language sql as $$ update private.platform_settings set own_agency_id = p_agency where id $$;
create function pg_temp.w(p_client bigint) returns bigint language sql as $$ select id from public.workflows where client_id = p_client $$;
create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(uuid) to authenticated;
-- Auto-pilot's own text as sendOneOff builds it (no member, marked auto, what it used, the text it answers)
create function pg_temp.auto(p_client bigint, p_contact bigint, p_body text) returns jsonb language sql as $$
  select public.message_begin(p_client, p_contact, jsonb_build_object('channel', 'sms', 'purpose', 'transactional', 'subject', null, 'body', p_body,
           'provider', 'twilio', 'request_id', gen_random_uuid(), 'content_class', 'status', 'send_anyway', false, 'ai_assist', 'auto',
           'ai_sources', '{"keys": [], "messages": []}'::jsonb,
           'reply_to', (select m.id::text from public.messages m where m.contact_id = p_contact and m.direction = 'in' order by m.id desc limit 1)))
         - 'first_sms' - 'message_id' - 'to'
$$;
-- a workflow's own text as engine_begin hands it to the gate (the workflow, the step's content class, the body)
create function pg_temp.flow(p_client bigint, p_contact bigint, p_body text, p_purpose text default 'transactional', p_class text default 'status',
                             p_workflow bigint default -1) returns jsonb language sql as $$
  select private.send_gate(p_client, p_contact, 'sms', p_purpose, case when p_workflow = -1 then pg_temp.w(p_client) else p_workflow end, null, p_class, false, now(),
                           jsonb_build_object('workflow_text', p_body)) - 'first_sms'
$$;
grant execute on function pg_temp.auto(bigint, bigint, text) to service_role;
grant execute on function pg_temp.w(bigint) to authenticated;

-- ---------------------------------------------------------------- the switch: fail closed while own_agency_id is unset
select is((select own_agency_id from private.platform_settings), null, 'own_agency_id is unset here');
select is(array[private.is_own_agency_client((select of_ from fx)), private.is_own_agency_client((select xf from fx)), private.is_own_agency_client((select df from fx))],
  array[false, false, false], 'while it is unset no client is our own agency''s');
select is(public.ai_step_facts((select of_ from fx)) -> 'addon', 'false'::jsonb, '... no AI add-on (unset)');
select is(public.ai_step_facts((select of_ from fx)) -> 'cap_cents', '2000'::jsonb, '... and the $20 cap (unset)');
select is(pg_temp.flow((select of_ from fx), (select of1 from fx), 'Your statements are in') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED', '... and its workflow texts are refused (unset)');
select ok(private.ai_off((select of_ from fx)), '... and AI is off for it (unset)');

-- ---------------------------------------------------------------- our agency set
select pg_temp.own((select o from fx));
select is(array[private.is_own_agency_client((select of_ from fx)), private.is_own_agency_client((select oc from fx)), private.is_own_agency_client((select oh from fx)),
                private.is_own_agency_client((select xf from fx)), private.is_own_agency_client((select df from fx)), private.is_own_agency_client(null),
                private.is_own_agency_client(-1)],
  array[true, true, true, false, false, false, false], 'our agency''s clients are ours; another agency''s, a demo''s, none and an unknown id are not');
select is(array[private.own_funding_client((select of_ from fx)), private.own_funding_client((select oc from fx)), private.own_funding_client((select oh from fx)),
                private.own_funding_client((select xf from fx))],
  array[true, false, false, false], 'own_funding_client: only our funding client');
select is(array[private.ai_off((select of_ from fx)), private.ai_off((select oc from fx)), private.ai_off((select oh from fx)), private.ai_off((select xf from fx)),
                private.ai_off((select df from fx))],
  array[false, true, false, true, true], 'ai_off: off for credit repair (ours too) and another agency''s funding client; on for our funding client and hvac');
select pg_temp.own((select d from fx));
select is(array[private.is_own_agency_client((select df from fx)), private.ai_off((select df from fx))], array[false, true],
  'a demo agency named as ours is never ours (platform_agency_id)');
select pg_temp.own((select o from fx));

-- ---------------------------------------------------------------- who may ask
select is((select array_agg(has_function_privilege(r, 'public.own_agency_client(bigint)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'own_agency_client is the service role''s only');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.is_own_agency_client(bigint)', 'private.own_funding_client(bigint)', 'private.ai_off(bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, false, false, false, false], 'the private helpers are no API role''s (definers only)');
select is((select count(*)::int from pg_proc p where p.oid in ('private.is_own_agency_client(bigint)'::regprocedure, 'private.own_funding_client(bigint)'::regprocedure,
                                                              'private.ai_off(bigint)'::regprocedure, 'public.own_agency_client(bigint)'::regprocedure)
             and coalesce(p.proconfig @> array['search_path=""'], false)), 4, 'each with search_path ''''');
set local role service_role;
select is(array[public.own_agency_client((select of_ from fx)), public.own_agency_client((select xf from fx))], array[true, false], 'the service role reads it');
reset role;

-- ---------------------------------------------------------------- lift 3: no AI add-on or monthly cap on our accounts
select is(public.ai_step_facts((select of_ from fx)) -> 'addon', 'true'::jsonb, 'our funding client has AI without an add-on');
select is(public.ai_step_facts((select of_ from fx)) -> 'cap_cents', 'null'::jsonb, '... and no monthly cap');
select is(public.ai_step_facts((select oh from fx)) -> 'cap_cents', 'null'::jsonb, '... nor our hvac client');
select is(array[public.ai_step_facts((select xf from fx)) -> 'addon', public.ai_step_facts((select xf from fx)) -> 'cap_cents'], array['false', '2000']::jsonb[],
  'another agency''s funding client: no add-on, the $20 cap, as before');
insert into client_billing (client_id, ai_addon) values ((select oh from fx), 'growth') on conflict (client_id) do update set ai_addon = excluded.ai_addon;
select is(public.ai_step_facts((select oh from fx)) - 'never' - 'jobs' - 'used_microcents' - 'hipaa' - 'ai_off' - 'timezone' - 'jobs_off', -- AIO-1's keys: aio_1a_ai_guardrails.test.sql, aio_1a_fix_1.test.sql
  '{"addon": true, "tier": "growth", "cap_cents": null, "plan_counts": false}'::jsonb, 'an add-on changes nothing else');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select is(public.ai_status((select of_ from fx)) - 'tier' - 'used_microcents', '{"addon": true, "cap_cents": null}'::jsonb, 'ai_status says the same to our owner');
reset role;
select pg_temp.as_user((select n from fx));
set local role authenticated;
select is(public.ai_status((select xf from fx)) - 'tier' - 'used_microcents', '{"addon": false, "cap_cents": 2000}'::jsonb, '... and as before to another agency''s owner');
reset role;
set local role service_role;
select is(public.usage_take((select of_ from fx), 'ai_messages', 3, false), 'ok', 'our client''s AI use is never over a cap');
select is(public.usage_take((select of_ from fx), 'ai_voice_minutes', 2, false), 'ok', '... receptionist minutes too');
select is(public.usage_take((select xf from fx), 'ai_messages', 1, false), 'limit', 'another agency''s client with no AI tier is at its limit, as before');
reset role;
select is((select array_agg(u.metric || ' ' || u.used order by u.metric) from usage_counters u where u.client_id = (select of_ from fx)),
  array['ai_messages 3', 'ai_voice_minutes 2'], 'and the counters still count');

-- ---------------------------------------------------------------- lift 1: AI help on our funding client
select pg_temp.as_user((select m from fx));
set local role authenticated;
select lives_ok($$select public.ai_replies_set((select of_ from fx), false, true)$$, 'our owner turns Auto-suggest on for our funding client (AR001 lifted)');
select throws_ok($$select public.ai_replies_set((select oc from fx), false, true)$$, 'AR001', null, '... never for our credit-repair client');
select lives_ok($$select public.receptionist_knowledge_save((select of_ from fx), null, 'faq', null, 'Do you fund restaurants?', 'Yes, we work with restaurants.', null, null, true)$$,
  'our owner adds receptionist knowledge on our funding client (RC001 lifted)');
select throws_ok($$select public.receptionist_knowledge_save((select oc from fx), null, 'faq', null, 'Q?', 'A.', null, null, true)$$, 'RC001', null, '... never on our credit-repair client');
reset role;
select pg_temp.as_user((select n from fx));
set local role authenticated;
select throws_ok($$select public.ai_replies_set((select xf from fx), false, true)$$, 'AR001', null, 'another agency''s owner: AR001 as before');
select throws_ok($$select public.receptionist_knowledge_save((select xf from fx), null, 'faq', null, 'Q?', 'A.', null, null, true)$$, 'RC001', null, '... RC001 as before');
reset role;
select is(array[private.receptionist_blocked((select of_ from fx)) is distinct from 'RC001', private.receptionist_blocked((select xf from fx)) = 'RC001',
                private.receptionist_blocked((select oc from fx)) = 'RC001'],
  array[true, true, true], 'the receptionist: no pack refusal for our funding client; RC001 for another agency''s and for credit repair');
set local role service_role;
select is(public.receptionist_gap_add((select of_ from fx), 'autopilot', 'Do you fund trucks?', null, null,
                                      (select id from messages where contact_id = (select of2 from fx) and direction = 'in')) is not null, true,
  'a question Auto-pilot could not answer is noted on our funding client');
select throws_ok($$select public.receptionist_gap_add((select xf from fx), 'autopilot', 'Q?', null, null, (select id from messages where contact_id = (select xf1 from fx) and direction = 'in'))$$,
  'RC001', null, '... never on another agency''s');
reset role;
insert into receptionist_knowledge (client_id, kind, title, body, source_url, refresh, status, fetched_at, checked_at)
  select c, 'page', 'Old', 'Old text.', 'https://example.test/' || c, 'weekly', 'active', now() - interval '30 days', now() - interval '30 days'
  from unnest(array[(select of_ from fx), (select xf from fx)]) c;
set local role service_role;
select is((select array_agg(r.client_id) from public.receptionist_knowledge_refresh_claim(50) r), array[(select of_ from fx)],
  'a page is read again for our funding client only');
reset role;

-- ---------------------------------------------------------------- lift 1: Auto-pilot texts through the same gates
-- AIO-1 fix round 1: Auto-pilot on for each client that sends one, as it is for every Auto-pilot answer (message_begin refuses AI002 otherwise)
insert into client_ai_replies (client_id, auto_pilot, auto_suggest) select id, true, false from clients on conflict (client_id) do update set auto_pilot = true;
set local role service_role;
select is(pg_temp.auto((select of_ from fx), (select of2 from fx), 'Thanks, we got your statements.'), '{"go": true}',
  'Auto-pilot''s text goes on our funding client, to a contact who agreed to texts (no deal needed, as a person''s own)');
select is(pg_temp.auto((select of_ from fx), (select of1 from fx), 'Your offer is ready'),
  '{"go": false, "decision": "block", "reason": "FUNDING_TEXT_OFFER", "fallback": "email", "detail": {"match": "offer"}}', '... never one that reads as an offer');
select is(pg_temp.auto((select of_ from fx), (select ofn from fx), 'Thanks') ->> 'reason', 'NO_CONSENT', '... never without text consent');
select is(pg_temp.auto((select of_ from fx), (select ofs from fx), 'Thanks') ->> 'reason', 'OPTED_OUT', '... never after a STOP');
select is(pg_temp.auto((select of_ from fx), (select ofq from fx), 'Thanks') ->> 'reason', 'QUIET_HOURS', '... and it waits for the quiet hours');
select is(pg_temp.auto((select xf from fx), (select xf1 from fx), 'Thanks') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED', 'another agency''s funding client: refused as before');
select is(pg_temp.auto((select df from fx), (select df1 from fx), 'Thanks') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED', '... and a demo agency''s');
select is(public.message_begin((select of_ from fx), (select of1 from fx), jsonb_build_object('channel', 'sms', 'purpose', 'transactional', 'body', 'Hi', 'provider', 'twilio',
            'request_id', gen_random_uuid(), 'content_class', 'status', 'user_id', (select m from fx), 'workflow_text', 'Hi')) ->> 'reason',
  'FUNDING_TEXT_NOT_ALLOWED', 'a person''s untyped send never passes as a workflow text (message_begin builds what the gate reads)');
reset role;

-- ---------------------------------------------------------------- lift 2: a workflow's own texts on our funding client
select is(pg_temp.flow((select of_ from fx), (select of1 from fx), 'Your statements are in. We will call you tomorrow.'), '{"decision": "send"}'::jsonb,
  'our funding client''s workflow sends its own text to a contact with a deal and text consent');
select is(pg_temp.flow((select of_ from fx), (select of1 from fx), 'You are pre-approved for $50,000'),
  '{"decision": "block", "reason": "FUNDING_TEXT_OFFER", "fallback": "email", "detail": {"match": "pre-approved"}}'::jsonb, '... never one that reads as an offer');
select is(pg_temp.flow((select of_ from fx), (select of2 from fx), 'Your statements are in') ->> 'reason', 'SMS_NOT_A_CLIENT', '... never to a contact with no deal');
select is(pg_temp.flow((select of_ from fx), (select ofn from fx), 'Your statements are in') ->> 'reason', 'NO_CONSENT', '... never without text consent');
select is(pg_temp.flow((select of_ from fx), (select ofs from fx), 'Your statements are in') ->> 'reason', 'OPTED_OUT', '... never after a STOP');
select is(pg_temp.flow((select of_ from fx), (select of1 from fx), 'Your statements are in', 'marketing') ->> 'reason', 'SMS_CONTENT_CLASS', '... never marketing');
select is(pg_temp.flow((select of_ from fx), (select of1 from fx), 'Another option for you', 'transactional', 'other_funding') ->> 'reason', 'SMS_CONTENT_CLASS',
  '... never another-funding text');
select is(pg_temp.flow((select of_ from fx), (select of1 from fx), 'Your statements are in', 'transactional', 'status', null) ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED',
  '... and only from a workflow');
select is(pg_temp.flow((select xf from fx), (select xf1 from fx), 'Your statements are in') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED', 'another agency''s funding workflow: refused as before');
select is(pg_temp.flow((select df from fx), (select df1 from fx), 'Your statements are in') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED', '... a demo agency''s too');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select is(array[public.send_gate_preview((select of_ from fx), (select of1 from fx), 'sms', 'transactional', pg_temp.w((select of_ from fx)), 'status', false, null,
                                         'Your statements are in') ->> 'decision',
                public.send_gate_preview((select of_ from fx), (select of1 from fx), 'sms', 'transactional', pg_temp.w((select of_ from fx)), 'status', false, null,
                                         'Your offer is ready') ->> 'reason'],
  array['send', 'FUNDING_TEXT_OFFER'], 'a test run of our funding workflow''s text meets the offer check as its run will (send_gate_preview p_body)');
reset role;
select pg_temp.as_user((select n from fx));
set local role authenticated;
select is(public.send_gate_preview((select xf from fx), (select xf1 from fx), 'sms', 'transactional', pg_temp.w((select xf from fx)), 'status', false, null,
                                   'Your statements are in') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED', '... another agency''s: refused as before');
reset role;

-- ---------------------------------------------------------------- lift 4: the month's money lines
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(array[jsonb_typeof(public.results_month((select of_ from fx), date_trunc('month', now())::date) -> 'revenue') = 'object',
                jsonb_typeof(public.results_month((select of_ from fx), date_trunc('month', now())::date) -> 'recovered') = 'object',
                jsonb_typeof(public.results_month((select of_ from fx), date_trunc('month', now())::date) -> 'installments') = 'object'],
  array[true, true, true], 'our funding client''s month has revenue, recovered money and installments');
select is(array[jsonb_typeof(public.results_month((select xf from fx), date_trunc('month', now())::date) -> 'revenue') = 'null',
                jsonb_typeof(public.results_month((select oc from fx), date_trunc('month', now())::date) -> 'revenue') = 'null'],
  array[true, true], 'another agency''s funding client and our credit-repair client: none, as before');
reset role;
select pg_temp.own(null);
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(jsonb_typeof(public.results_month((select of_ from fx), date_trunc('month', now())::date) -> 'revenue'), 'null', 'with own_agency_id unset, none for our funding client either');
select is(pg_temp.auto((select of_ from fx), (select of1 from fx), 'Thanks') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED', '... and Auto-pilot''s text is refused');
reset role;
select ok(private.ai_off((select of_ from fx)) and public.ai_step_facts((select of_ from fx)) -> 'cap_cents' = '2000'::jsonb, '... and AI is off again, with the cap');

select * from finish();
rollback;
