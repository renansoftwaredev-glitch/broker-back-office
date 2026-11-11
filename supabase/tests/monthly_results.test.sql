begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(75);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task 91 (EN224): the Results page's numbers (results_month) and the monthly email's queue (sweep, claim, gate, done) and setting.
-- Fixtures (superuser; rolled back at the end). Every client is in America/Chicago (June 2025 is UTC-5) unless named, made 2025-01-01.
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1 on A and FD, no money grant   G = staff on A with A's money grant
-- M2 = owner of agency 2   Z = owner of agency 3 (a demo agency)
-- Agency 1: A (HVAC-like, no pack), FD (funding). Agency 2: C, T (Asia/Tokyo). Agency 3 (demo): Y. N (agency 2) is made in November 2026.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', false), ('agency-3', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner'), ('agency-3', '77777777-7777-7777-7777-777777777777', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.c, v.p, v.tz, v.made from agencies a
  join (values ('agency-1', 'A', null, 'America/Chicago', timestamptz '2025-01-01'), ('agency-1', 'FD', 'funding', 'America/Chicago', '2025-01-01'),
               ('agency-2', 'C', null, 'America/Chicago', '2025-01-01'), ('agency-2', 'T', null, 'Asia/Tokyo', '2025-01-01'),
               ('agency-3', 'Y', null, 'America/Chicago', '2025-01-01'), ('agency-2', 'N', null, 'America/Chicago', '2026-11-01 15:00Z')) v (n, c, p, tz, made)
    on v.n = a.name
  order by v.c = 'N', v.c = 'Y', v.c = 'T', v.c = 'C', v.c = 'FD'; -- ids in the order A, FD, C, T, Y, N
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('A', '44444444-4444-4444-4444-444444444444'), ('FD', '44444444-4444-4444-4444-444444444444'), ('A', '66666666-6666-6666-6666-666666666666')) v (n, u)
    on v.n = c.name;
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients where name = 'A';

-- A's contacts: k5 came in just before June in Chicago, k6 by import, k7 is a lead tool's test lead, k8 in May
set local engine.bulk = on;
insert into contacts (client_id, first_name, source, tags, imported_at, created_at)
  select c.id, v.n, v.s, v.t, v.imp, v.at from clients c
  join (values ('k1', 'Google Ads', '{}'::text[], null::timestamptz, timestamptz '2025-06-03 15:00Z'), ('k2', 'Google Ads ', '{}', null, '2025-06-10 15:00Z'),
               ('k3', 'Website form', '{}', null, '2025-07-01 04:00Z'), ('k4', null, '{}', null, '2025-06-15 15:00Z'),
               ('k5', 'Google Ads', '{}', null, '2025-06-01 04:30Z'), ('k6', 'Import', '{}', '2025-06-05 15:00Z', '2025-06-05 15:00Z'),
               ('k7', 'Zapier', '{test_lead}', null, '2025-06-06 15:00Z'), ('k8', 'Facebook ad', '{}', null, '2025-05-20 15:00Z')) v (n, s, t, imp, at)
    on c.name = 'A';
insert into contacts (client_id, first_name, created_at) select id, 'f1', '2025-06-02 15:00Z' from clients where name = 'FD';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name = 'FD';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.k, v.n, v.kind, v.pos from pipelines p cross join (values ('new', 'New', 'open', 1), ('won', 'Won', 'won', 2)) v (k, n, kind, pos);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, value_cents)
  select k.client_id, p.id, s.id, k.id, 'Deal ' || k.first_name, 1000
  from contacts k join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id and s.key = 'new'
  where k.first_name in ('k1', 'k8');
-- FD: two files made in June, one funded on June 20; one made in May and funded on May 30
select set_config('trifecta.marking_funded', 'on', true);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, closed_at, custom, created_at)
  select p.client_id, p.id, s.id, k.id, v.n, v.st, v.closed, v.custom, v.made
  from (values ('fd1', 'new', 'open', null::timestamptz, '{}'::jsonb, timestamptz '2025-06-03 15:00Z'),
               ('fd2', 'won', 'won', '2025-06-20 15:00Z', '{"funded_on": "2025-06-20", "funded_amount": 5000000}', '2025-06-04 15:00Z'),
               ('fd3', 'won', 'won', '2025-05-30 15:00Z', '{"funded_on": "2025-05-30", "funded_amount": 2000000}', '2025-05-01 15:00Z')) v (n, sk, st, closed, custom, made)
  join pipelines p on p.key = 'business_funding'
  join pipeline_stages s on s.pipeline_id = p.id and s.key = v.sk
  join contacts k on k.first_name = 'f1';
select set_config('trifecta.marking_funded', '', true);
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp, status, paid_on, paid_cents)
  select client_id, id, 1500000, 1000, 'paid', '2025-06-21', 150000 from opportunities where name = 'fd2';
set local engine.bulk = off;

-- workflows: one only a missed call starts (text-back), one a new contact starts
insert into workflows (client_id, name, draft, trigger_kinds)
  select c.id, v.n, '{}', v.k from clients c join (values ('Text back', array['call.missed']), ('Follow up', array['contact.created'])) v (n, k) on c.name = 'A';
insert into workflow_versions (client_id, workflow_id, version, definition)
  select w.client_id, w.id, 1, jsonb_build_object('schema', 1, 'triggers', '[{"id": "t_manual01", "kind": "manual", "params": {}}]'::jsonb,
                                                  'settings', '{"subject": "contact"}'::jsonb, 'goals', '[]'::jsonb, 'nodes', '[]'::jsonb)
  from workflows w;
create function pg_temp.run(p_workflow text, p_contact text, p_subject text default 'contact', p_test boolean default false) returns bigint language sql as $$
  insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, test)
  select w.client_id, w.id, (select v.id from workflow_versions v where v.workflow_id = w.id), k.id, p_subject, case when p_subject = 'invoice' then (select i.id from invoices i where i.contact_id = k.id order by i.id limit 1) else k.id end, p_test
  from workflows w join contacts k on k.client_id = w.client_id and k.first_name = p_contact
  where w.name = p_workflow
  returning id;
$$;

-- A's invoices: i1 on k1's deal, i8 on k8's deal (a workflow runs for it before it is paid), i9 for k3 (paid in July), ip for k4 split
-- into ia (paid in June) and ib (open)
insert into payment_settings (client_id) select id from clients where name = 'A';
insert into invoices (client_id, contact_id, opportunity_id, provider, status, total_cents, description)
  select k.client_id, k.id, o.id, 'manual', 'open', v.cents, 'Job ' || k.first_name
  from (values ('k1', 30000), ('k8', 20000), ('k3', 5000), ('k4', 10000)) v (n, cents)
  join contacts k on k.first_name = v.n left join opportunities o on o.contact_id = k.id
  order by v.n;
insert into invoices (client_id, contact_id, provider, status, total_cents, description, installment_of, installment_seq)
  select i.client_id, i.contact_id, 'manual', 'open', v.cents, 'Payment ' || v.seq, i.id, v.seq
  from invoices i join contacts k on k.id = i.contact_id and k.first_name = 'k4' cross join (values (1, 4000), (2, 6000)) v (seq, cents);
create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'FD') as fd, (select id from clients where name = 'C') as c,
       (select id from clients where name = 'T') as t, (select id from clients where name = 'Y') as y, (select id from clients where name = 'N') as n,
       pg_temp.run('Follow up', 'k8', 'invoice') as e_inv, pg_temp.run('Text back', 'k1') as e_tb, pg_temp.run('Follow up', 'k2') as e_gen,
       pg_temp.run('Follow up', 'k4', 'contact', true) as e_test, pg_temp.run('Follow up', 'k1', 'invoice') as e_on, pg_temp.run('Follow up', 'k3', 'invoice') as e_k3;
update invoices set created_at = '2025-05-01 15:00Z' where client_id = (select a from fx);
update invoices set sent_at = '2025-06-11 15:00Z' where description = 'Job k1';
update invoices set sent_at = '2025-06-25 14:50Z' where description = 'Job k3';
grant select on fx to authenticated, service_role;
insert into payments (client_id, invoice_id, provider, provider_payment_id, amount_cents, status, paid_at)
  select i.client_id, i.id, 'manual', 'm' || i.id, i.total_cents, 'succeeded', v.at
  from (values ('Job k1', timestamptz '2025-06-12 15:00Z'), ('Job k8', '2025-06-20 15:00Z'), ('Job k3', '2025-07-02 15:00Z'), ('Payment 1', '2025-06-10 15:00Z')) v (d, at)
  join invoices i on i.description = v.d;
-- messages of the runs: counted are the text-back text, the follow-up email (delivered) and the demo text; not the failed text, May's email,
-- a staff notice (no contact, internal), or the test run's text
insert into messages (client_id, contact_id, enrollment_id, channel, direction, purpose, status, created_at)
  select a, k.id, v.run, v.ch, 'out', v.p, v.st, v.at
  from fx, (values ('k1', (select e_tb from fx), 'sms', 'transactional', 'sent', timestamptz '2025-06-05 15:00Z'),
                   ('k2', (select e_gen from fx), 'email', 'marketing', 'delivered', '2025-06-06 15:00Z'),
                   ('k2', (select e_gen from fx), 'sms', 'marketing', 'failed', '2025-06-06 16:00Z'),
                   ('k2', (select e_gen from fx), 'sms', 'transactional', 'demo', '2025-06-07 15:00Z'),
                   ('k2', (select e_gen from fx), 'email', 'transactional', 'sent', '2025-06-01 04:00Z'),
                   ('k4', (select e_test from fx), 'sms', 'transactional', 'sent', '2025-06-08 15:00Z')) v (n, run, ch, p, st, at)
  join contacts k on k.first_name = v.n;
insert into messages (client_id, enrollment_id, channel, direction, purpose, status, created_at)
  select a, e_gen, 'email', 'out', 'internal', 'sent', '2025-06-09 15:00Z' from fx;
-- EN227: the invoices' own runs. i8's run sent a reminder (June 15) before it was paid (June 20): recovered. i1's run sent one email before
-- the invoice itself went (June 11 14:00, sent_at 15:00) and a text after it was paid (June 13): paid on time, not recovered. i9's run sent
-- the pay-link text at once (10 minutes after the invoice went, June 25) and it was paid in July: EN228, a message within the first hour
-- after the invoice went (or was made, when it was never sent) is the invoice, not a reminder.
insert into messages (client_id, contact_id, enrollment_id, channel, direction, purpose, kind, status, created_at)
  select a, k.id, v.run, v.ch, 'out', 'transactional', v.kind, 'sent', v.at
  from fx, (values ('k8', (select e_inv from fx), 'email', null::text, timestamptz '2025-06-15 15:00Z'), ('k1', (select e_on from fx), 'email', null, '2025-06-11 14:00Z'),
                   ('k1', (select e_on from fx), 'sms', null, '2025-06-13 15:00Z'), ('k3', (select e_k3 from fx), 'sms', null, '2025-06-25 15:00Z')) v (n, run, ch, kind, at)
  join contacts k on k.first_name = v.n;
select private.payment_effects(id, null, 0, null) from payments order by id; -- as payment_record does: the invoice paid, recovered_by set
-- review replies (one by a workflow, one by M, one in July), approvals (one in a test run), appointments booked online and otherwise
insert into audit_log (agency_id, client_id, action, actor_user_id, created_at)
  select c.agency_id, c.id, 'review.replied', v.who::uuid, v.at from clients c
  cross join (values (null, timestamptz '2025-06-09 15:00Z'), ('11111111-1111-1111-1111-111111111111', '2025-06-10 15:00Z'), (null, '2025-07-03 15:00Z')) v (who, at)
  where c.name = 'A';
insert into enrollment_events (client_id, enrollment_id, workflow_id, kind, test, created_at)
  select e.client_id, e.id, e.workflow_id, 'approved', e.test, '2025-06-11 15:00Z' from enrollments e where e.id in ((select e_gen from fx), (select e_test from fx));
insert into appointments (client_id, contact_id, title, starts_at, ends_at, source, status, created_at)
  select k.client_id, k.id, 'Visit', '2025-06-20 15:00Z', '2025-06-20 16:00Z', v.src, v.st, '2025-06-12 15:00Z'
  from contacts k cross join (values ('calendly', 'booked'), ('calcom', 'cancelled'), ('google', 'booked'), ('manual', 'booked')) v (src, st)
  where k.first_name = 'k1';

create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
create function pg_temp.r(p_client bigint) returns jsonb language sql as $$ select public.results_month(p_client, '2025-06-01'); $$;
grant execute on function pg_temp.r(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- EN227: recovered means a reminder went first

select is((select p.recovered_by_enrollment_id from payments p join invoices i on i.id = p.invoice_id where i.description = 'Job k8'), (select e_inv from fx),
  'paid after a reminder from the invoice''s run went: recovered by that run');
select is((select p.recovered_by_enrollment_id from payments p join invoices i on i.id = p.invoice_id where i.description = 'Job k1'), null,
  'paid on time: a message before the invoice went and one after the payment are no reminder');
select is((select p.recovered_by_enrollment_id from payments p join invoices i on i.id = p.invoice_id where i.description = 'Job k3'), null,
  'a pay-link text sent at once (within the hour after the invoice went), then paid, is no reminder (EN228)');

-- ---------------------------------------------------------------- the numbers, as an owner

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.r((select a from fx)) -> 'leads',
  '{"total": 4, "sources": [{"leads": 2, "source": "Google Ads"}, {"leads": 1, "source": "Website form"}, {"leads": 1, "source": null}]}'::jsonb,
  'leads in: made in the Chicago month, by trimmed source; not an import, a test lead or one from May 31 in Chicago');
select is((pg_temp.r((select a from fx)) -> 'revenue' ->> 'cents')::bigint, 54000::bigint, 'revenue: the invoices paid in June');
select is(pg_temp.r((select a from fx)) -> 'revenue' -> 'sources',
  '[{"cents": 30000, "source": "Google Ads", "invoices": 1}, {"cents": 20000, "source": "Facebook ad", "invoices": 1}, {"cents": 4000, "source": null, "invoices": 1}]'::jsonb,
  'by the source of the deal''s contact (an earlier lead earns in June); an installment counted, its parent not, July''s invoice not');
select is(pg_temp.r((select a from fx)) -> 'recovered', '{"cents": 20000, "payments": 1}'::jsonb,
  'money recovered: only the payment that came in after a reminder went (EN227)');
select is(pg_temp.r((select a from fx)) -> 'installments', '{"cents": 4000, "payments": 1}'::jsonb,
  'deposits and installments collected are their own line, never summed into recovered');
select is((pg_temp.r((select a from fx)) -> 'recovered' ->> 'cents')::bigint,
  (select recovered_cents from payment_summary((select a from fx), '2025-06-01', '2025-06-30')), 'the recovered part is payment_summary''s');
select is(pg_temp.r((select a from fx)) -> 'done',
  '{"texts": 4, "messages": 7, "approvals": 1, "text_back": 1, "appointments": 1, "review_replies": 2, "review_replies_auto": 1, "messages_one_to_one": 6}'::jsonb,
  'done for you: workflow messages sent (no failed, internal, test or May one), the one-to-one (transactional) ones, the text-back run, approvals, replies, bookings');
select is(pg_temp.r((select a from fx)) -> 'funding', 'null'::jsonb, 'no funding results for a client off the funding pack');
select is((pg_temp.r((select a from fx)) ->> 'money')::boolean, true, 'an owner holds the money power');
select is(results_month((select a from fx), '2025-07-01') -> 'leads' ->> 'total', '0', 'July 1 04:00Z is June 30 in Chicago: July has no lead');
select is((results_month((select a from fx), '2025-07-01') -> 'revenue' ->> 'cents')::bigint, 5000::bigint, 'July''s revenue is July''s invoice');
select throws_ok($$select results_month((select a from fx), '2025-06-02')$$, '22023', null, 'a month is given by its first day');

-- ---------------------------------------------------------------- who reads what

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.r((select a from fx)) -> 'leads' ->> 'total', '4', 'staff read the leads');
select is(pg_temp.r((select a from fx)) -> 'revenue', 'null'::jsonb, 'staff without the money grant read no revenue');
select is(pg_temp.r((select a from fx)) -> 'recovered', 'null'::jsonb, 'nor money recovered');
select is(pg_temp.r((select a from fx)) -> 'installments', 'null'::jsonb, 'nor installments');
select is(pg_temp.r((select a from fx)) -> 'done' ->> 'messages', '7', 'but what was done for the client');
select is((pg_temp.r((select a from fx)) ->> 'money')::boolean, false, 'and are told they have no money power');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((pg_temp.r((select a from fx)) -> 'revenue' ->> 'cents')::bigint, 54000::bigint, 'staff with the money grant read the revenue');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select pg_temp.r((select a from fx))$$, '42501', null, 'another agency cannot read them');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select pg_temp.r((select a from fx))$$, '42501', null, 'nor a session without MFA');
reset role;
set local role anon;
select throws_ok($$select results_month(1, '2025-06-01')$$, '42501', null, 'anon cannot call it');
reset role;

-- ---------------------------------------------------------------- a funding client, in its own words

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.r((select fd from fx)) -> 'funding', '{"funded": 1, "fees_cents": 150000, "applications": 2}'::jsonb,
  'applications in (files made in June), funded deals (by funding date), fees collected (by last payment date)');
select is(pg_temp.r((select fd from fx)) -> 'revenue', 'null'::jsonb, 'a funding client has no revenue by source, even for an owner (EN159)');
select is(pg_temp.r((select fd from fx)) -> 'recovered', 'null'::jsonb, 'nor money recovered');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.r((select fd from fx)) -> 'funding', '{"funded": 1, "fees_cents": null, "applications": 2}'::jsonb, 'staff without the grant: no fees (EN10)');
reset role;

-- ---------------------------------------------------------------- the service role (the email)

set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is((pg_temp.r((select a from fx)) -> 'revenue' ->> 'cents')::bigint, 54000::bigint, 'the email reads every line');
reset role;

-- ---------------------------------------------------------------- the setting and the page's email card

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select row(sender, demo, owner, emailed, last_sent_at is null)::text from results_email_status((select a from fx))), '(f,f,t,t,t)',
  'no sender yet; an owner who gets it, never sent');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select owner::text || emailed::text from results_email_status((select a from fx))), 'falsetrue', 'staff are not owners');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select * from results_email_status((select a from fx))$$, '42501', null, 'another agency cannot read the card');
select throws_ok($$select results_email_set((select a from fx), false)$$, '42501', null, 'nor turn it off');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select results_email_set((select fd from fx), false)$$, 'an owner turns it off for FD');
select lives_ok($$select results_email_set((select fd from fx), false)$$, 'twice');
select is((select emailed from results_email_status((select fd from fx))), false, 'it is off');
select throws_ok($$select results_email_set((select fd from fx), null)$$, '22023', null, 'on or off');
reset role;
select is((select count(*)::int from audit_log where action = 'results.email_off' and client_id = (select fd from fx) and actor_user_id = '11111111-1111-1111-1111-111111111111'),
  1, 'audited once: the second ask changed nothing');
update agencies set alert_client_id = (select a from fx) where name = 'agency-1';
insert into messaging_settings (client_id, email_provider) select a, 'gmail' from fx
  on conflict (client_id) do update set email_provider = 'gmail';
set local role authenticated;
select is((select sender from results_email_status((select a from fx))), true, 'the agency''s alert client has an email sender');
select is((select alert_client_id from results_email_status((select fd from fx))), (select a from fx), 'the card names the client the agency''s mail goes out from');
select is((select alert_client_name from results_email_status((select a from fx))), 'A', 'an owner reads that client''s name');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select alert_client_name from results_email_status((select a from fx))), null, 'staff do not: another client''s name is outside their assignment (N-2)');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
reset role;

-- ---------------------------------------------------------------- the sweep

select is(private.results_email_sweep(50, '2026-11-02 01:00Z'), 1,
  'at 10 AM on Nov 2 in Tokyo (8 PM Nov 1 in Chicago) only T is due: one email, for its owner');
select is((select string_agg(c.name || ':' || m.month, ',') from private.results_months m join clients c on c.id = m.client_id), 'T:2026-10-01',
  'T''s October is swept');
select is(private.results_email_sweep(50, '2026-11-02 14:30Z'), 0, 'at 8:30 AM on Nov 2 in Chicago nothing more is due');
select is(private.results_email_sweep(1, '2026-11-02 15:30Z'), 1, 'at 9:30 AM: the batch takes one client (A, one owner)');
select is(private.results_email_sweep(1, '2026-11-02 15:30Z'), 0, 'then FD, whose owner turned it off');
select is(private.results_email_sweep(1, '2026-11-02 15:30Z'), 1, 'then C');
select is(private.results_email_sweep(50, '2026-11-02 15:30Z'), 0, 'then none: the demo agency''s Y and N (made in November) are not due');
select is(private.results_email_sweep(50, '2026-11-20 15:30Z'), 0, 'later in the month nothing is queued again');
select is((select string_agg(c.name, ',' order by c.id) from private.results_months m join clients c on c.id = m.client_id), 'A,FD,C,T', 'each client''s month once');
select is((select string_agg(c.name || ':' || e.user_id || ':' || e.month || ':' || e.status, ',' order by c.id) from private.results_emails e join clients c on c.id = e.client_id),
  'A:11111111-1111-1111-1111-111111111111:2026-10-01:queued,C:22222222-2222-2222-2222-222222222222:2026-10-01:queued,T:22222222-2222-2222-2222-222222222222:2026-10-01:queued',
  'one queued email per owner per client per month; none for an admin, for staff, or for an owner who turned it off');
select is((select count(*)::int from cron.job where jobname = 'results-emails' and schedule = '7 * * * *'), 1, 'the sweep runs every hour');

-- ---------------------------------------------------------------- claim, gate, done

set local role authenticated;
select throws_ok($$select * from results_email_claim(5)$$, '42501', null, 'a member cannot claim emails');
select throws_ok($$select results_email_gate(1, gen_random_uuid(), 1, 'a@example.com')$$, '42501', null, 'nor read the gate');
select throws_ok($$select results_email_done(1, gen_random_uuid(), '2026-10-01', 'sent')$$, '42501', null, 'nor record an outcome');
reset role;
set local role service_role;
select is((select count(*)::int from results_email_claim(1)), 1, 'the claim takes at most its batch');
select is((select count(*)::int from results_email_claim(10)), 2, 'a second claim skips the leased one');
select is((select count(*)::int from results_email_claim(10)), 0, 'and nothing is claimed twice while leased');
reset role;
select is((select sum(tries)::int from private.results_emails), 0, 'a claim alone uses no try (a row left at a tick''s deadline keeps its tries)');
set local role service_role;
select is(results_email_gate((select a from fx), '11111111-1111-1111-1111-111111111111', (select a from fx), 'Owner@Example.com'), null, 'an owner may be sent it');
select is(results_email_gate((select a from fx), '44444444-4444-4444-4444-444444444444', (select a from fx), 's@example.com'), 'NOT_OWNER', 'staff may not');
select is(results_email_gate((select fd from fx), '11111111-1111-1111-1111-111111111111', (select a from fx), 'owner@example.com'), 'UNSUBSCRIBED', 'nor an owner who turned it off');
reset role;
insert into private.email_suppressions (client_id, email_sha256, source) select a, private.email_hash('owner@example.com'), 'bounce' from fx;
update messaging_settings set holds = '{"all": false, "workflows": []}' where client_id = (select a from fx);
set local role service_role;
select is(results_email_gate((select a from fx), '11111111-1111-1111-1111-111111111111', (select a from fx), ' OWNER@example.com'), 'EMAIL_BOUNCED', 'nor an address that bounced from the sender');
reset role;
update messaging_settings set holds = '{"all": true, "workflows": []}' where client_id = (select a from fx);
set local role service_role;
select is(results_email_gate((select a from fx), '11111111-1111-1111-1111-111111111111', (select a from fx), 'other@example.com'), 'COUNSEL_HOLD', 'nor while the sender holds every message');
select lives_ok($$select results_email_done((select a from fx), '11111111-1111-1111-1111-111111111111', '2026-10-01', 'sent')$$, 'A''s email is sent');
select throws_ok($$select results_email_done((select a from fx), '11111111-1111-1111-1111-111111111111', '2026-10-01', 'lost')$$, '22023', null, 'an outcome is sent, skipped or retry');
select lives_ok($$select results_email_done((select c from fx), '22222222-2222-2222-2222-222222222222', '2026-10-01', 'retry', 'GMAIL_HTTP_500')$$, 'C''s failed once');
reset role;
select is((select status || ':' || code || ':' || (lease_until > now() + interval '14 minutes') from private.results_emails where client_id = (select c from fx)),
  'queued:GMAIL_HTTP_500:true', 'a retry waits 15 minutes');
update private.results_emails set tries = 2 where client_id = (select c from fx);
set local role service_role;
select lives_ok($$select results_email_done((select c from fx), '22222222-2222-2222-2222-222222222222', '2026-10-01', 'retry', 'GMAIL_HTTP_500')$$, 'and again');
select lives_ok($$select results_email_done((select a from fx), '11111111-1111-1111-1111-111111111111', '2026-10-01', 'skipped', 'NO_SENDER')$$, 'a later outcome for a sent email');
reset role;
select is((select string_agg(c.name || ':' || e.status || ':' || coalesce(e.code, '-') || ':' || (e.sent_at is not null), ',' order by c.id)
           from private.results_emails e join clients c on c.id = e.client_id where c.name in ('A', 'C')),
  'A:sent:-:true,C:failed:GMAIL_HTTP_500:false', 'sent is kept (a later outcome changes nothing); the third failed try fails it');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select isnt((select last_sent_at from results_email_status((select a from fx))), null, 'the card says when it was last sent');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select last_month || ':' || last_status || ':' || last_code from results_email_status((select c from fx))), '2026-10-01:failed:GMAIL_HTTP_500',
  'and when the last one could not go, which month and why (M-2)');
reset role;

select * from finish();
rollback;
