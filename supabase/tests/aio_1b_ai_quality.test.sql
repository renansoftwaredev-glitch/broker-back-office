begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(68);

-- Self-contained: every agency deleted inside this file's transaction (own_agency_id goes null with it), put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- AIO-1 Part B (EN1000, EN1013): B2 standing rules (members propose, owners and admins confirm; at most 30; one line of 200; audited), B5
-- the doubted Auto-pilot reply (the 'doubt' handover, the held suggestion under the Auto-pilot switch), B1 the approvals' Needs changes and
-- Escalate (an escalated approval is an owner's; a missing draft is never approved; the AI never approves), B11 the after-call fields and
-- the month's calls by reason, C610 Send later masked like a sent message.
-- Fixtures (superuser; rolled back): agency O (ours: owner W, admin M, staff S assigned to A and F without the money grant), agency X (owner
-- U). A hvac, F funding (both O); B hvac (X). Ana on A, Fay on F.
insert into auth.users (id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc'), ('dddddddd-dddd-dddd-dddd-dddddddddddd');
insert into agencies (name, is_demo) values ('O', false), ('X', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('O', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'owner'), ('O', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'admin'),
               ('O', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'staff'), ('X', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'owner')) v (n, u, r) on v.n = a.name;
update private.platform_settings set own_agency_id = (select id from agencies where name = 'O') where id;
insert into clients (agency_id, name, timezone, pack_key)
  select a.id, v.n, 'America/New_York', v.p from (values ('A', 'O', 'hvac'), ('F', 'O', 'funding'), ('B', 'X', 'hvac')) v (n, agency, p) join agencies a on a.name = v.agency;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, 'cccccccc-cccc-cccc-cccc-cccccccccccc' from clients c where c.name in ('A', 'F');
insert into contacts (client_id, first_name, phone, email)
  select c.id, case c.name when 'A' then 'Ana' when 'F' then 'Fay' else 'Bo' end, '+1212555' || lpad(c.id::text, 4, '0'), lower(c.name) || '@example.test' from clients c;

create function pg_temp.c(p_name text) returns bigint language sql stable security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.k(p_client text) returns bigint language sql stable security definer as $$
  select k.id from public.contacts k join public.clients c on c.id = k.client_id where c.name = p_client and k.first_name in ('Ana', 'Fay', 'Bo')
$$;
create function pg_temp.as_member(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"aal2","role":"authenticated"}', p_user, p_user), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.owner() returns void language sql as $$ select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') $$;
create function pg_temp.admin() returns void language sql as $$ select pg_temp.as_member('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') $$;
create function pg_temp.staff() returns void language sql as $$ select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc') $$;
grant execute on function pg_temp.c(text), pg_temp.k(text) to authenticated, service_role;

-- ---------------------------------------------------------------- B2 standing rules

select pg_temp.staff();
select is(public.ai_rule_add(pg_temp.c('A'), '  Call it a visit, never an appointment.  ', true) ->> 'status', 'proposed', 'a staff member''s rule waits for an owner or admin');
select is((select count(*)::int from ai_rules), 0, 'staff read no rule (Settings, AI is owners'' and admins'')');
select throws_ok($$ select public.ai_rule_change(pg_temp.c('A'), 1, 'confirm') $$, 'CR007', null, 'staff cannot confirm a rule');
select pg_temp.as_member('dddddddd-dddd-dddd-dddd-dddddddddddd');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), 'Say hello.') $$, '42501', null, 'another agency''s owner cannot reach the client');
select pg_temp.owner();
select is((select body || ' | ' || status || ' | ' || from_edit::text from ai_rules), 'Call it a visit, never an appointment. | proposed | true', 'the owner sees it, trimmed, waiting');
select is(public.ai_rule_add(pg_temp.c('A'), 'Sign off with the team''s name only.') ->> 'status', 'confirmed', 'an owner''s own rule is confirmed at once');
select pg_temp.admin();
select is(public.ai_rule_add(pg_temp.c('A'), 'Ask for the address before offering a time.') ->> 'status', 'confirmed', '... and an admin''s');
select lives_ok($$ select public.ai_rule_change(pg_temp.c('A'), (select id from ai_rules where status = 'proposed'), 'confirm') $$, 'an admin confirms the proposed rule');
select is((select count(*)::int from ai_rules where status = 'confirmed' and confirmed_by = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and confirmed_at is not null), 2,
  'who confirmed each, and when');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), repeat('a', 201)) $$, 'AI005', null, 'a rule is at most 200 characters');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), E'Two\nlines') $$, 'AI005', null, '... on one line');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), '   ') $$, 'AI005', null, '... and not blank');
select lives_ok($$ select public.ai_rule_change(pg_temp.c('A'), (select min(id) from ai_rules), 'edit', 'Call it a visit.') $$, 'an admin edits a rule''s words');
select lives_ok($$ select public.ai_rule_change(pg_temp.c('A'), (select min(id) from ai_rules), 'off') $$, '... turns it off');
select is((select body || ' | ' || active::text from ai_rules where id = (select min(id) from ai_rules)), 'Call it a visit. | false', 'the rule reads as changed, and off');
select throws_ok($$ select public.ai_rule_change(pg_temp.c('A'), 999999, 'on') $$, 'AI004', null, 'a rule that is not there');
select throws_ok($$ select public.ai_rule_change(pg_temp.c('A'), (select min(id) from ai_rules), 'shout') $$, '22023', null, 'only the five changes');
select throws_ok($$ insert into public.ai_rules (client_id, body) values (pg_temp.c('A'), 'Sneaky.') $$, '42501', null, 'no member writes a rule directly');
select lives_ok($$ select public.ai_rule_change(pg_temp.c('A'), (select max(id) from ai_rules), 'delete') $$, 'an admin deletes a rule');
reset role;
select is((select array_agg(action order by id)::text from audit_log where object_type = 'ai_rules'),
  '{ai.rule_proposed,ai.rule_added,ai.rule_added,ai.rule_confirmed,ai.rule_changed,ai.rule_turned_off,ai.rule_deleted}', 'every change is audited, in order');
select is((select count(*)::int from audit_log where object_type = 'ai_rules' and actor_user_id is null), 0, '... each with who did it');
-- at most 30 confirmed (and 30 waiting) a client
insert into ai_rules (client_id, body, status, confirmed_at) select pg_temp.c('A'), 'Rule ' || g, 'confirmed', now() from generate_series(1, 28) g;
select pg_temp.owner();
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), 'One more.') $$, 'AI003', null, 'a client keeps at most 30 confirmed rules');
select pg_temp.staff();
select is(public.ai_rule_add(pg_temp.c('A'), 'Still proposed.') ->> 'status', 'proposed', 'a proposal still waits while 30 are confirmed');
select pg_temp.owner();
select throws_ok($$ select public.ai_rule_change(pg_temp.c('A'), (select max(id) from ai_rules), 'confirm') $$, 'AI003', null, '... but cannot be confirmed past 30');
reset role;
select is((has_table_privilege('authenticated', 'public.ai_rules', 'SELECT'), has_table_privilege('authenticated', 'public.ai_rules', 'INSERT'),
           has_table_privilege('authenticated', 'public.ai_rules', 'UPDATE'), has_table_privilege('authenticated', 'public.ai_rules', 'DELETE'),
           has_table_privilege('anon', 'public.ai_rules', 'SELECT'), has_table_privilege('service_role', 'public.ai_rules', 'INSERT'))::text,
  '(t,f,f,f,f,f)', 'members and the service role read rules; only the definers write them');

-- ---------------------------------------------------------------- B5 a doubted Auto-pilot reply

insert into messages (client_id, contact_id, channel, direction, status, body) values (pg_temp.c('A'), pg_temp.k('A'), 'sms', 'in', 'received', 'Can you come Thursday?');
insert into client_ai_replies (client_id, auto_pilot, auto_suggest) values (pg_temp.c('A'), true, false);
set local role service_role;
select lives_ok($$ select public.ai_reply_handover(pg_temp.c('A'), (select id from public.conversations where client_id = pg_temp.c('A')), 'doubt', 'Reply to Ana: a second check doubted it', '1') $$,
  'Auto-pilot hands a doubted reply over as ''doubt''');
select lives_ok($$ select public.ai_suggestion_store(pg_temp.c('A'), (select id from public.conversations where client_id = pg_temp.c('A')), 'Yes, Thursday works.', gen_random_uuid(),
                                                      'The second check was not sure it answers the question.') $$, '... and offers the reply as a suggestion with why it was held');
reset role;
select is((select v.ai_pause || ' | ' || s.held_reason from conversations v join conversation_suggestions s on s.conversation_id = v.id where v.client_id = pg_temp.c('A')),
  'doubt | The second check was not sure it answers the question.', 'the conversation is handed over and the held reply waits with its reason');
update client_ai_replies set auto_pilot = false where client_id = pg_temp.c('A');
set local role service_role;
select throws_ok($$ select public.ai_suggestion_store(pg_temp.c('A'), (select id from public.conversations where client_id = pg_temp.c('A')), 'Yes.', gen_random_uuid(), 'Held.') $$,
  'AI002', null, 'a held reply is Auto-pilot''s job: refused once Auto-pilot is off');
select lives_ok($$ select public.ai_suggestion_store(pg_temp.c('A'), (select id from public.conversations where client_id = pg_temp.c('A')), 'Yes.', gen_random_uuid()) $$,
  '... while an ordinary suggestion is Suggested replies'' (on)');
reset role;
select is((select held_reason from conversation_suggestions where client_id = pg_temp.c('A')), null, 'an ordinary suggestion carries no held reason');
insert into messages (client_id, contact_id, channel, direction, status, body) values (pg_temp.c('F'), pg_temp.k('F'), 'sms', 'in', 'received', 'Any news?');
insert into client_ai_replies (client_id, auto_pilot, auto_suggest) values (pg_temp.c('F'), true, false);
set local role service_role;
select throws_ok($$ select public.ai_suggestion_store(pg_temp.c('F'), (select id from public.conversations where client_id = pg_temp.c('F')), 'We are on it.', gen_random_uuid(),
                                                       'It names $500.') $$, 'AR005', null, 'on our funding client a held reason with an amount is refused too');
reset role;

-- ---------------------------------------------------------------- B1 approvals: Needs changes and Escalate

-- A's workflow: n_appr0001 (owners and admins, reviews "reply"), n_appr0002 (names S, reviews "reply"), n_appr0003 (reviews nothing)
insert into workflows (client_id, name, draft) select id, 'Replies', '{}' from clients where name = 'A';
insert into workflow_versions (client_id, workflow_id, version, definition)
select w.client_id, w.id, 1, jsonb_build_object(
  'schema', 1, 'triggers', '[{"id": "t_manual01", "kind": "manual", "params": {}}]'::jsonb, 'settings', '{"subject": "contact"}'::jsonb, 'goals', '[]'::jsonb,
  'nodes', '[{"id": "n_appr0001", "type": "approval", "approver": {"role": "owner_or_admin"}, "reviews": ["reply"], "timeout_hours": 72, "on_timeout": []},
             {"id": "n_appr0002", "type": "approval", "approver": {"user_id": "cccccccc-cccc-cccc-cccc-cccccccccccc"}, "reviews": ["reply"], "timeout_hours": 72, "on_timeout": []},
             {"id": "n_appr0003", "type": "approval", "approver": {"role": "owner_or_admin"}, "reviews": [], "timeout_hours": 72, "on_timeout": []}]'::jsonb)
from workflows w where w.name = 'Replies';
-- one contact a run (R1 to R5), each waiting at its approval as the executor leaves it
insert into contacts (client_id, first_name) select pg_temp.c('A'), 'R' || g from generate_series(1, 5) g;
create function pg_temp.waiting(p_node text, p_contact text, p_vars jsonb default '{"draft_reply": "Thanks for the kind words!"}') returns bigint language sql as $$
  insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at, wait, vars)
  select w.client_id, w.id, v.id, k.id, 'contact', k.id, p_node, 2, now() + interval '1 day',
         jsonb_build_object('node', p_node, 'event', 'approval.decided', 'timeout_at', now() + interval '1 day', 'since', now()), p_vars
  from workflows w join workflow_versions v on v.workflow_id = w.id join contacts k on k.client_id = w.client_id and k.first_name = p_contact
  where w.name = 'Replies'
  returning id;
$$;
create temp table fx as
select pg_temp.waiting('n_appr0001', 'R1') as r1, pg_temp.waiting('n_appr0002', 'R2') as r2, pg_temp.waiting('n_appr0003', 'R3') as r3,
       pg_temp.waiting('n_appr0001', 'R4', '{}') as r4, pg_temp.waiting('n_appr0001', 'R5', '{"draft_reply": "  "}') as r5;
grant select on fx to authenticated, service_role;
insert into tasks (client_id, title, engine_key) select pg_temp.c('A'), 'Approve a message for Ana', 'approval:' || r1 || ':2' from fx;

select pg_temp.staff();
select throws_ok($$ select public.enrollment_send_back((select r1 from fx), 'n_appr0001', now(), 'Shorter, please.') $$, 'CR007', null, 'staff cannot send back an owners-and-admins approval');
select pg_temp.admin();
select throws_ok($$ select public.enrollment_send_back((select r1 from fx), 'n_appr0001', now(), '  ') $$, 'AP005', null, 'Needs changes needs a note');
select throws_ok($$ select public.enrollment_send_back((select r3 from fx), 'n_appr0003', now(), 'Change it.') $$, 'AP006', null, '... and a draft to write again');
select lives_ok($$ select public.enrollment_send_back((select r1 from fx), 'n_appr0001', now(), E'Shorter, please,\r\nand say thanks first.') $$, 'an admin sends the draft back with a note');
select is((select count(*)::int from public.approvals_waiting(pg_temp.c('A')) a where a.enrollment_id = (select r1 from fx)), 0, 'it leaves the queue at once');
reset role;
select is((select array[wait ->> 'fired', wait ->> 'note', (next_run_at <= now())::text, (locked_until is null)::text] from enrollments where id = (select r1 from fx)),
  array['approval.changes', E'Shorter, please,\nand say thanks first.', 'true', 'true'], '... due now, for the executor to write it again with the note');
select is((select done_at is not null from tasks where engine_key = 'approval:' || (select r1 from fx) || ':2'), true, 'the approver''s task is done');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
select throws_ok($$ select public.enrollment_approve((select r3 from fx), 'n_appr0003', now(), true, '{}') $$, '42501', null,
  'the AI never approves: a decision needs a person''s own session (the service role has none)');
reset role;

select pg_temp.staff();
select lives_ok($$ select public.enrollment_escalate((select r2 from fx), 'n_appr0002', now(), 'Not sure about the wording.') $$, 'the person the step names escalates it');
select is((select count(*)::int from public.approvals_waiting(pg_temp.c('A')) a where a.enrollment_id = (select r2 from fx)), 0, '... and no longer decides it');
select throws_ok($$ select public.enrollment_approve((select r2 from fx), 'n_appr0002', now(), true, '{}') $$, 'CR007', null, '... nor approves it');
select pg_temp.admin();
select is((select count(*)::int from public.approvals_waiting(pg_temp.c('A')) a where a.enrollment_id = (select r2 from fx)), 0, 'an admin does not decide an escalated approval');
select throws_ok($$ select public.enrollment_send_back((select r2 from fx), 'n_appr0002', now(), 'Change it.') $$, 'CR007', null, '... nor sends it back');
select pg_temp.owner();
select is((select a.escalated ->> 'note' from public.approvals_waiting(pg_temp.c('A')) a where a.enrollment_id = (select r2 from fx)), 'Not sure about the wording.',
  'an owner sees it, escalated, with the note');
select throws_ok($$ select public.enrollment_escalate((select r2 from fx), 'n_appr0002', now()) $$, 'AP007', null, 'it is escalated once');
select lives_ok($$ select public.enrollment_approve((select r2 from fx), 'n_appr0002', now(), true, '{}') $$, 'the owner approves it');
reset role;
select is((select title || ' | ' || (assignee_user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::text from tasks where engine_key = 'approval:' || (select r2 from fx) || ':2:escalated'),
  'An approval was escalated to you | true', 'the client''s owner got a task for it');
select pg_temp.owner();
select throws_ok($$ select public.enrollment_approve((select r4 from fx), 'n_appr0001', now(), true, '{}') $$, 'AP008', null, 'a missing draft is never approved');
select throws_ok($$ select public.enrollment_approve((select r5 from fx), 'n_appr0001', now(), true, '{}') $$, 'AP008', null, '... nor a blank one');
select lives_ok($$ select public.enrollment_approve((select r5 from fx), 'n_appr0001', now(), true, '{"reply": "Thanks, Ana!"}') $$, '... unless the person writes it');
select lives_ok($$ select public.enrollment_approve((select r4 from fx), 'n_appr0001', now(), false, '{}') $$, 'a run with a missing draft can still be rejected');
reset role;
select is((select array_agg(reason_code || ':' || (actor_user_id is not null)::text order by id) from enrollment_events where reason_code like 'APPROVAL_%'),
  array['APPROVAL_SENT_BACK:true', 'APPROVAL_ESCALATED:true'], 'history names each, and who (never the note)');
select is((select array_agg(action order by id) from audit_log where action in ('runs.sent_back', 'runs.escalated')), array['runs.sent_back', 'runs.escalated'],
  '... and so does the audit log');

-- ---------------------------------------------------------------- B11 after-call fields

insert into calls (client_id, contact_id, direction, provider, provider_call_id, created_at) values (pg_temp.c('A'), pg_temp.k('A'), 'in', 'twilio', 'CA1', now() - interval '1 hour');
select throws_ok($$ insert into call_transcripts (call_id, client_id, source_ref, status, intent) values ((select max(id) from calls), pg_temp.c('A'), 'RE' || repeat('1', 32), 'done', 'gossip') $$,
  '23514', null, 'a reason off the list is never stored');
select throws_ok($$ insert into call_transcripts (call_id, client_id, source_ref, status, urgency) values ((select max(id) from calls), pg_temp.c('A'), 'RE' || repeat('1', 32), 'done', 'very') $$,
  '23514', null, '... nor an urgency off the list');
insert into call_transcripts (call_id, client_id, source_ref, status, body, summary, intent, urgency, follow_up)
  values ((select max(id) from calls), pg_temp.c('A'), 'RE' || repeat('1', 32), 'done', 'Contact: My AC is out.', E'AC out.\nA visit.\nBook it.', 'book', 'urgent', true);
insert into calls (client_id, contact_id, direction, provider, provider_call_id, created_at) values (pg_temp.c('A'), pg_temp.k('A'), 'in', 'twilio', 'CA2', now() - interval '1 hour');
insert into call_transcripts (call_id, client_id, source_ref, status, body, summary, intent, urgency, follow_up)
  values ((select max(id) from calls), pg_temp.c('A'), 'RE' || repeat('2', 32), 'done', 'Contact: Hours?', E'Hours.\nNothing agreed.\nNo next step.', 'question', 'low', false);
select pg_temp.owner();
select is((select public.results_month(pg_temp.c('A'), date_trunc('month', now() at time zone 'America/New_York')::date) -> 'calls'),
  '{"intents": {"book": 1, "question": 1}, "urgent": 1}'::jsonb, 'the month''s calls by reason, and the urgent ones');

-- ---------------------------------------------------------------- C610 Send later, masked like a sent message

reset role;
insert into scheduled_messages (client_id, conversation_id, contact_id, channel, subject, body, send_at, created_by)
  select k.client_id, (select id from conversations v where v.contact_id = k.id), k.id, 'email', 'Invoice for $1,200.00', 'Your invoice for $1,200.00 is due.', now() + interval '1 day',
         'cccccccc-cccc-cccc-cccc-cccccccccccc'
  from contacts k where k.first_name in ('Fay', 'Ana');
select is((select array_agg(c.name || ':' || s.amounts_kept::text order by c.name) from scheduled_messages s join clients c on c.id = s.client_id),
  array['A:false', 'F:true'], 'a scheduled message on our funding client with a figure is flagged as it is stored');
select pg_temp.staff();
select is((select t.subject || ' | ' || t.body from public.scheduled_message_texts(pg_temp.c('F'), array(select id from public.scheduled_messages where client_id = pg_temp.c('F'))) t),
  'Invoice for [amount] | Your invoice for [amount] is due.', 'a member without the money grant reads it masked, as a sent one');
select is((select t.body from public.scheduled_message_texts(pg_temp.c('A'), array(select id from public.scheduled_messages where client_id = pg_temp.c('A'))) t),
  'Your invoice for $1,200.00 is due.', 'another client''s reads as stored');
select throws_ok($$ select body from public.scheduled_messages $$, '42501', null, 'members do not read the words from the table');
select lives_ok($$ select id, send_at, status from public.scheduled_messages $$, '... but every other column');
select throws_ok($$ select public.scheduled_message_edit((select id from public.scheduled_messages where client_id = pg_temp.c('F')), 'Invoice for [amount]', 'Your invoice for [amount] is overdue.',
                                                         '{}', '{}', now() + interval '2 days') $$, 'CV010', null, 'changed words over a figure they cannot see are refused');
select lives_ok($$ select public.scheduled_message_edit((select id from public.scheduled_messages where client_id = pg_temp.c('F')), 'Invoice for [amount]', 'Your invoice for [amount] is due.',
                                                        '{}', '{}', now() + interval '2 days') $$, 'the words as shown and a new time');
reset role;
select is((select body || ' | ' || (send_at > now() + interval '36 hours')::text from scheduled_messages where client_id = pg_temp.c('F')),
  'Your invoice for $1,200.00 is due. | true', '... keep the stored figure and take the new time');
select pg_temp.owner();
select is((select t.body from public.scheduled_message_texts(pg_temp.c('F'), array(select id from public.scheduled_messages where client_id = pg_temp.c('F'))) t),
  'Your invoice for $1,200.00 is due.', 'the owner (the money power) reads it as stored');
reset role;

-- every new definer: an empty search path
select is((select array_agg(p.proname order by p.proname) from pg_proc p
           where p.proname in ('ai_rule_add', 'ai_rule_change', 'enrollment_send_back', 'enrollment_escalate', 'scheduled_message_texts', 'approval_decides', 'approval_for_decision')
             and not (p.prosecdef and p.proconfig = array['search_path=""'])), null, 'every new definer runs with an empty search path');

select * from finish();
rollback;
