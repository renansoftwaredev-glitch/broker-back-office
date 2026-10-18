begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task 101 item 1 (C101, EN248). Fixtures (superuser; rolled back at the end): client A (Chicago) with Ana and five invoices: "open" sent
-- yesterday and due in 5 days, "past" sent yesterday and due yesterday, "paid", "later" sent after the switch-on, "draft".
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, created_at, timezone) select id, 'A', now() - interval '1 day', 'America/Chicago' from agencies;
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select id, 'Ana', 'ana@example.test' from clients;
insert into invoices (client_id, contact_id, provider, kind, status, total_cents, description, sent_at, due_on)
  select c.id, k.id, 'manual', 'invoice', v.status, 1000, v.what, now() - v.sent, (now() at time zone 'America/Chicago')::date + v.due
  from clients c join contacts k on k.client_id = c.id
  cross join (values ('open', 'open', interval '1 day', 5), ('past', 'open', interval '1 day', -1), ('paid', 'paid', interval '1 day', 5),
                     ('later', 'open', interval '0 seconds', 5), ('draft', 'draft', null, 5)) v (what, status, sent, due);
set local engine.bulk = off;

-- a workflow for invoices on "Invoice sent" (params given), switched on a minute ago unless `p_on_at` says otherwise
create function pg_temp.wf(p_name text, p_params jsonb, p_on_at timestamptz default now() - interval '1 minute') returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = 'A');
  v_def jsonb := jsonb_build_object('schema', 1, 'triggers', jsonb_build_array(jsonb_build_object('id', 't_isent001', 'kind', 'invoice.sent', 'params', p_params)),
                                    'settings', '{"subject": "invoice"}'::jsonb, 'goals', '[]'::jsonb,
                                    'nodes', '[{"id": "n_wait01", "type": "wait", "wait": {"kind": "duration", "minutes": 60}, "max_days": 1}]'::jsonb);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = true, enabled_at = p_on_at, trigger_kinds = array['invoice.sent'] where id = v_w;
  return v_w;
end $$;

create temp table fx as
select (select id from clients) as a, (select id from contacts) as ana,
       (select id from invoices where description = 'open') as inv_open, (select id from invoices where description = 'later') as inv_later;

-- ---------------------------------------------------------------- the sweep

select is(private.invoice_catch_up_sweep(), 0, 'no workflow takes open invoices: nothing');
select pg_temp.wf('plain', '{}');
select is(private.invoice_catch_up_sweep(), 0, 'a workflow on "Invoice sent" without include_open: nothing');
create temp table w as select pg_temp.wf('reminders', '{"include_open": true}') as id;
select is(private.invoice_catch_up_sweep(), 1, 'switched on with include_open: one event, for the open invoice sent before and due ahead');
select is((select subject_type || ' ' || subject_id from private.automation_events where kind = 'invoice.catch_up'),
          'invoice ' || (select inv_open from fx), 'its subject is that invoice');
select is((select payload -> 'match' from private.automation_events where kind = 'invoice.catch_up'),
          jsonb_build_object('provider', 'manual', 'kind', 'invoice', 'workflow_id', (select id from w)), 'it names its workflow');
select is(private.invoice_catch_up_sweep(), 0, 'once per invoice and switch-on');

-- ---------------------------------------------------------------- the matcher

-- another run of the invoice's contact waits for invoice.sent (an event wait): the catch-up must not end its wait
create temp table other as select pg_temp.wf('other', '{}') as id;
update workflows set enabled = false where id = (select id from other);
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, wait, next_run_at)
  select fx.a, o.id, wf.current_version_id, fx.ana, 'contact', fx.ana, 'n_wait01', '{"event": "invoice.sent"}'::jsonb, now() + interval '1 day'
  from fx, other o join workflows wf on wf.id = o.id;
select ok((select count(*) from public.engine_match_events(50)) = 1, 'matching starts one run');
select is((select array_agg(r.subject_id) from enrollments r where r.workflow_id = (select id from w)), array[(select inv_open from fx)],
          'the named workflow runs for the open invoice');
select is((select count(*)::int from enrollments r join workflows wf on wf.id = r.workflow_id where wf.name = 'plain'), 0,
          'the workflow without include_open does not start on it');
select is((select wait from enrollments where workflow_id = (select id from other)), '{"event": "invoice.sent"}'::jsonb,
          'a run waiting for invoice.sent is not woken by the catch-up');
select is((select trigger_id from enrollments where workflow_id = (select id from w)), 't_isent001', 'the run names the "Invoice sent" trigger');

-- switched off and on again: the invoice already has a run of it, so no second one
update workflows set enabled_at = now() - interval '30 seconds' where id = (select id from w);
select is(private.invoice_catch_up_sweep(), 0, 'a second switch-on: no event for an invoice that already has a run');

-- a real invoice.sent still starts a trigger with include_open (include_open is not a match key), and the plain one
insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  select a, 'invoice.sent', 'db', 'sent-later', 'invoice', inv_later, ana, '{"match": {"provider": "manual", "kind": "invoice"}}'::jsonb from fx;
select ok((select count(*) from public.engine_match_events(50)) = 2, 'a real "Invoice sent" starts both workflows');
select is((select count(*)::int from enrollments where subject_id = (select inv_later from fx) and subject_type = 'invoice'), 2,
          'each for the invoice just sent');

-- switched on 3 days ago: past the catch-up's window
update workflows set enabled_at = now() - interval '3 days' where id = (select id from w);
delete from enrollments where workflow_id = (select id from w);
select is(private.invoice_catch_up_sweep(), 0, 'a switch-on more than 2 days ago: nothing');
update workflows set enabled_at = now() - interval '1 minute' where id = (select id from w);
select is(private.invoice_catch_up_sweep(), 1, 'switched on again with no run left: the open invoice is caught up again');

-- ---------------------------------------------------------------- fix round 1

-- I-1: 501 invoices whose events exist already (they started no run) take none of the 500 places: the next open invoice still gets its own
set local engine.bulk = on;
insert into invoices (client_id, contact_id, provider, kind, status, total_cents, description, sent_at, due_on)
  select a, ana, 'manual', 'invoice', 'open', 1000, 'stuck ' || g, now() - interval '1 day', (now() at time zone 'America/Chicago')::date + 5
  from fx, generate_series(1, 501) g;
insert into invoices (client_id, contact_id, provider, kind, status, total_cents, description, sent_at, due_on)
  select a, ana, 'manual', 'invoice', 'open', 1000, 'next', now() - interval '1 day', (now() at time zone 'America/Chicago')::date + 5 from fx;
set local engine.bulk = off;
insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload, processed_at)
  select i.client_id, 'invoice.catch_up', 'db', format('invoice_open:%s:w%s:%s', i.id, w.id, extract(epoch from wf.enabled_at)), 'invoice', i.id,
         i.contact_id, '{"match": {}}'::jsonb, now()
  from invoices i, w join workflows wf on wf.id = w.id where i.description like 'stuck %';
select is(private.invoice_catch_up_sweep(), 1, 'I-1: invoices whose events exist already hold no place; the next one gets its event');
select is((select subject_id from private.automation_events a join invoices i on i.id = a.subject_id
           where a.kind = 'invoice.catch_up' and i.description = 'next'), (select id from invoices where description = 'next'), 'it is the next invoice''s');

-- EN332: a contact already at 10 runs of the workflow in 24 hours gets no event now (the matcher would refuse the start); a later hour does
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select a, 'Bo', 'bo@example.test' from fx;
insert into invoices (client_id, contact_id, provider, kind, status, total_cents, description, sent_at, due_on)
  select k.client_id, k.id, 'manual', 'invoice', 'open', 1000, 'bo', now() - interval '1 day', (now() at time zone 'America/Chicago')::date + 5
  from contacts k where k.first_name = 'Bo';
set local engine.bulk = off;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, status, started_at)
  select k.client_id, w.id, wf.current_version_id, k.id, 'contact', k.id, 'n_wait01', 'completed', now() - interval '1 hour'
  from contacts k, w join workflows wf on wf.id = w.id, generate_series(1, 10) g where k.first_name = 'Bo';
select is(private.invoice_catch_up_sweep(), 0, 'EN332: a contact at 10 runs today gets no event yet');
update enrollments set started_at = now() - interval '25 hours' where contact_id = (select id from contacts where first_name = 'Bo');
select is(private.invoice_catch_up_sweep(), 1, 'a later hour, under the cap again, takes it');

select * from finish();
rollback;
