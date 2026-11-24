begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(36);

-- Self-contained: every agency deleted inside this file's transaction (own_agency_id goes null with it), put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- AIO-1 Part B fix round 1 (EN1015): security M1 (Send later's cc and bcc over a figure the caller cannot see), M2 (hidden characters in a
-- rule), L2 (an approval note with an amount on our funding client), correctness M1 (a task for the owner when a rule is proposed), M2 and
-- M3 (the results' calls are inbound only; the "apply" reason).
-- Fixtures (superuser; rolled back): agency O (ours: owner W, admin M, staff S assigned to A and F without the money grant). A hvac,
-- F funding. Ana on A, Fay on F.
insert into auth.users (id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), ('cccccccc-cccc-cccc-cccc-cccccccccccc');
insert into agencies (name, is_demo) values ('O', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'owner'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'admin'), ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'staff')) v (u, r) on true;
update private.platform_settings set own_agency_id = (select id from agencies where name = 'O') where id;
insert into clients (agency_id, name, timezone, pack_key)
  select a.id, v.n, 'America/New_York', v.p from (values ('A', 'hvac'), ('F', 'funding')) v (n, p) cross join agencies a;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, 'cccccccc-cccc-cccc-cccc-cccccccccccc' from clients c;
insert into contacts (client_id, first_name, phone, email)
  select c.id, case c.name when 'A' then 'Ana' else 'Fay' end, '+1212555' || lpad(c.id::text, 4, '0'), lower(c.name) || '@example.test' from clients c;

create function pg_temp.c(p_name text) returns bigint language sql stable security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.as_member(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"aal2","role":"authenticated"}', p_user, p_user), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.owner() returns void language sql as $$ select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') $$;
create function pg_temp.admin() returns void language sql as $$ select pg_temp.as_member('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') $$;
create function pg_temp.staff() returns void language sql as $$ select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc') $$;
grant execute on function pg_temp.c(text) to authenticated, service_role;

-- ---------------------------------------------------------------- 1. Send later: cc and bcc stay as they are over a figure the caller cannot see

-- F1 holds a figure, F2 none (both on our funding client F); A1 holds a figure on hvac A
insert into messages (client_id, contact_id, channel, direction, status, body) select k.client_id, k.id, 'sms', 'in', 'received', 'Hi' from contacts k;
insert into scheduled_messages (client_id, conversation_id, contact_id, channel, subject, body, cc, send_at, created_by)
  select k.client_id, (select id from conversations v where v.contact_id = k.id), k.id, 'email', v.s, v.b, v.cc::text[], now() + interval '1 day', 'cccccccc-cccc-cccc-cccc-cccccccccccc'
  from contacts k join (values ('Fay', 'Invoice for $1,200.00', 'Your invoice for $1,200.00 is due.', '{team@example.test}'), ('Fay', 'Hello', 'Your file is with us.', '{}'),
                               ('Ana', 'Invoice for $1,200.00', 'Your invoice for $1,200.00 is due.', '{}')) v (n, s, b, cc) on v.n = k.first_name;
create function pg_temp.sm(p_client text, p_body_like text) returns bigint language sql stable security definer as $$
  select s.id from public.scheduled_messages s where s.client_id = pg_temp.c(p_client) and s.body like p_body_like
$$;
grant execute on function pg_temp.sm(text, text) to authenticated;
select pg_temp.staff();
select throws_ok($$ select public.scheduled_message_edit(pg_temp.sm('F', '%$1,200%'), 'Invoice for [amount]', 'Your invoice for [amount] is due.', '{team@example.test}',
                                                         '{staff@example.test}', now() + interval '2 days') $$, 'CV010', null,
  'a member who cannot see the figure cannot add a bcc (the real words would reach it)');
select throws_ok($$ select public.scheduled_message_edit(pg_temp.sm('F', '%$1,200%'), 'Invoice for [amount]', 'Your invoice for [amount] is due.', '{staff@example.test}',
                                                         '{}', now() + interval '2 days') $$, 'CV010', null, '... nor change the cc');
select throws_ok($$ select public.scheduled_message_edit(pg_temp.sm('F', '%$1,200%'), 'Invoice for [amount]', 'Your invoice for [amount] is due.', '{}',
                                                         '{}', now() + interval '2 days') $$, 'CV010', null, '... nor take the cc away');
select lives_ok($$ select public.scheduled_message_edit(pg_temp.sm('F', '%$1,200%'), 'Invoice for [amount]', 'Your invoice for [amount] is due.', '{team@example.test}',
                                                        '{}', now() + interval '2 days') $$, 'the time alone still changes');
select lives_ok($$ select public.scheduled_message_edit(pg_temp.sm('F', '%with us%'), 'Hello', 'Your file is with us.', '{}', '{staff@example.test}', now() + interval '2 days') $$,
  'words with no figure: a bcc can be added');
select lives_ok($$ select public.scheduled_message_edit(pg_temp.sm('A', '%$1,200%'), 'Invoice for $1,200.00', 'Your invoice for $1,200.00 is due.', '{}', '{staff@example.test}',
                                                        now() + interval '2 days') $$, 'another client''s message: a bcc can be added');
select pg_temp.owner();
select lives_ok($$ select public.scheduled_message_edit(pg_temp.sm('F', '%$1,200%'), 'Invoice for $1,200.00', 'Your invoice for $1,200.00 is due.', '{team@example.test}',
                                                        '{owner@example.test}', now() + interval '2 days') $$, 'the owner (the money power) adds a bcc');
reset role;
select is((select array_agg(array_to_string(cc, ',') || '|' || array_to_string(bcc, ',') order by client_id, body) from scheduled_messages),
  array['|staff@example.test', '|staff@example.test', 'team@example.test|owner@example.test'], 'the copies as each allowed edit left them');

-- ---------------------------------------------------------------- 2. no hidden characters in a rule

select pg_temp.owner();
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), E'Be kind.\U000E0049\U000E0067\U000E006E\U000E006F\U000E0072\U000E0065') $$, 'AI005', null,
  'tag characters (invisible words) are refused');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), E'Tell them we use Chat\u200bGPT.') $$, 'AI005', null, 'a zero-width space splitting a tool word is refused');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), E'Say thanks \u202eemoc ew\u202c first.') $$, 'AI005', null, 'a bidi override is refused');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), E'Say thanks.\u0085Then more.') $$, 'AI005', null, 'a C1 control (next line) is refused');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), E'Chat\u00adGPT is fine.') $$, 'AI005', null, 'a soft hyphen is refused');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), E'One\u2028two.') $$, 'AI005', null, 'a line separator is refused');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), E'\ufeffSay hello.') $$, 'AI005', null, 'a byte order mark is refused');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), E'Say hello\u2060 first.') $$, 'AI005', null, 'a word joiner is refused');
select lives_ok($$ select public.ai_rule_add(pg_temp.c('A'), 'Say hello first, café and naïve are fine.') $$, 'ordinary letters and accents pass');
select throws_ok($$ select public.ai_rule_change(pg_temp.c('A'), (select max(id) from public.ai_rules), 'edit', E'Say\u200d hello.') $$, 'AI005', null, 'an edit is checked the same way');
reset role;
select throws_ok($$ insert into ai_rules (client_id, body) values (pg_temp.c('A'), E'Hi\u061c there.') $$, '23514', null, 'the table refuses one too (an Arabic letter mark)');
select throws_ok($$ insert into ai_rules (client_id, body) values (pg_temp.c('A'), E'Hi\u180e there.') $$, '23514', null, '... and a Mongolian vowel separator');

-- ---------------------------------------------------------------- 8. a proposed rule: a task for the client's owner, closed on confirm or delete

select pg_temp.staff();
select is(public.ai_rule_add(pg_temp.c('A'), 'Call it a visit.') ->> 'status', 'proposed', 'staff propose a rule');
select is(public.ai_rule_add(pg_temp.c('A'), 'Ask for the gate code.') ->> 'status', 'proposed', '... and another');
reset role;
select is((select array_agg(title || ' | ' || (assignee_user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::text || ' | ' || (done_at is null)::text order by id)
           from tasks where client_id = pg_temp.c('A') and engine_key like 'ai_rule:%'),
  array['A new rule for the AI waits for you to confirm it in Settings, AI | true | true', 'A new rule for the AI waits for you to confirm it in Settings, AI | true | true'],
  'the client''s owner gets a task for each proposed rule (its words stay in Settings, AI)');
select is((select count(*)::int from tasks where engine_key like 'ai_rule:%' and engine_key not in (select 'ai_rule:' || id from ai_rules)), 0, 'each task is keyed by its rule');
select pg_temp.admin();
select lives_ok($$ select public.ai_rule_change(pg_temp.c('A'), (select id from public.ai_rules where body = 'Call it a visit.'), 'confirm') $$, 'an admin confirms one');
select lives_ok($$ select public.ai_rule_change(pg_temp.c('A'), (select id from public.ai_rules where body = 'Ask for the gate code.'), 'delete') $$, '... and deletes the other');
reset role;
select is((select count(*)::int from tasks where client_id = pg_temp.c('A') and engine_key like 'ai_rule:%' and done_at is null), 0, 'both tasks are done');
select is((select count(*)::int from tasks where engine_key = 'ai_rule:' || (select id from ai_rules where body = 'Say hello first, café and naïve are fine.')), 0,
  'an owner''s own rule needs no task');

-- ---------------------------------------------------------------- 7. an approval note with an amount on our funding client

insert into workflows (client_id, name, draft) select id, 'Replies', '{}' from clients;
insert into workflow_versions (client_id, workflow_id, version, definition)
select w.client_id, w.id, 1, jsonb_build_object(
  'schema', 1, 'triggers', '[{"id": "t_manual01", "kind": "manual", "params": {}}]'::jsonb, 'settings', '{"subject": "contact"}'::jsonb, 'goals', '[]'::jsonb,
  'nodes', '[{"id": "n_appr0001", "type": "approval", "approver": {"role": "owner_or_admin"}, "reviews": ["reply"], "timeout_hours": 72, "on_timeout": []}]'::jsonb)
from workflows w;
insert into contacts (client_id, first_name) select c.id, 'R' || g from clients c cross join generate_series(1, 2) g;
create temp table fx as
with made as (
  insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at, wait, vars)
  select w.client_id, w.id, v.id, k.id, 'contact', k.id, 'n_appr0001', 2, now() + interval '1 day',
         jsonb_build_object('node', 'n_appr0001', 'event', 'approval.decided', 'timeout_at', now() + interval '1 day', 'since', now()), '{"draft_reply": "We are on it."}'
  from workflows w join workflow_versions v on v.workflow_id = w.id join contacts k on k.client_id = w.client_id and k.first_name like 'R%'
  returning id, client_id, contact_id
)
select m.id, c.name || (select k.first_name from contacts k where k.id = m.contact_id) as run from made m join clients c on c.id = m.client_id;
grant select on fx to authenticated;
select pg_temp.owner();
select throws_ok($$ select public.enrollment_send_back((select id from fx where run = 'FR1'), 'n_appr0001', now(), 'Offer them $5,000 instead.') $$, 'AR005', null,
  'on our funding client a send-back note with an amount is refused (members read the run''s wait)');
select throws_ok($$ select public.enrollment_escalate((select id from fx where run = 'FR2'), 'n_appr0001', now(), 'Is $5,000 right?') $$, 'AR005', null, '... and an escalation note');
select lives_ok($$ select public.enrollment_escalate((select id from fx where run = 'FR2'), 'n_appr0001', now(), 'Is the wording right?') $$, 'a note with no amount is kept');
select lives_ok($$ select public.enrollment_send_back((select id from fx where run = 'FR1'), 'n_appr0001', now(), 'Shorter, please.') $$, '... for a send-back too');
select lives_ok($$ select public.enrollment_send_back((select id from fx where run = 'AR1'), 'n_appr0001', now(), 'Say the visit is $89.') $$, 'another client''s notes are as before');
reset role;
select is((select array_agg(f.run || ': ' || coalesce(e.wait ->> 'note', e.wait #>> '{escalated,note}') order by f.run) from enrollments e join fx f on f.id = e.id
           where e.wait ? 'note' or e.wait ? 'escalated'),
  array['AR1: Say the visit is $89.', 'FR1: Shorter, please.', 'FR2: Is the wording right?'], 'the notes as kept');

-- ---------------------------------------------------------------- 9. the results' calls are inbound only; the "apply" reason

insert into calls (client_id, contact_id, direction, provider, provider_call_id, created_at)
  select pg_temp.c('F'), k.id, v.d, 'twilio', v.ref, now() - interval '1 hour' from contacts k cross join (values ('in', 'CA1'), ('out', 'CA2')) v (d, ref) where k.first_name = 'Fay';
insert into call_transcripts (call_id, client_id, source_ref, status, body, summary, intent, urgency, follow_up)
  select k.id, k.client_id, 'RE' || md5(k.id::text), 'done', 'Contact: Can I apply?', E'To apply.\nNothing agreed.\nNo next step.', 'apply', 'urgent', true
  from calls k where k.client_id = pg_temp.c('F');
select is((select count(*)::int from call_transcripts where intent = 'apply'), 2, 'a call to apply, or about an application, keeps its reason');
select pg_temp.owner();
select is((select public.results_month(pg_temp.c('F'), date_trunc('month', now() at time zone 'America/New_York')::date) -> 'calls'),
  '{"intents": {"apply": 1}, "urgent": 1}'::jsonb, 'the month''s calls count the ones that came in, never the ones the business made');
reset role;

select * from finish();
rollback;
