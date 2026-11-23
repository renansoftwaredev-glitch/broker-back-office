begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- AIO-1 Part A fix round 2 (EN1012, correctness F1): the receptionist's start_workflow tool (receptionist_workflow_start, model-chosen, can
-- send messages) obeys the switches as its other tools do, through the check they now share (private.receptionist_switches_on): AI off is
-- AI001, the call's job off AI002 (the receptionist's, or the Demo line's for a typed demo). Its set_field tool (receptionist_field_set) stays
-- on, as code saves the caller's confirmed address with it, and says so in its comment.
-- Fixtures (superuser; rolled back): client A, its new contact Nia (made by the call, so no verification is asked), a manual workflow on the
-- receptionist's list, a live call (twilio) and a typed demo's (provider demo), each session claimed at generation 1. The switches are
-- written directly (ai_job_set and ai_switch_set have their own tests).
insert into agencies (name, is_demo) values ('agency-1', false);
insert into clients (agency_id, name, timezone) select id, 'A', 'America/Chicago' from agencies;
insert into contacts (client_id, first_name, phone) select id, 'Nia', '+13125550122' from clients;
insert into field_definitions (client_id, object, key, label, type) select id, 'contact', 'gate_note', 'Gate note', 'text' from clients;

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients where name = 'A' $$;
create function pg_temp.wf() returns bigint language plpgsql as $$
declare
  v_def jsonb := '{"schema": 1, "triggers": [{"kind": "manual"}], "settings": {"subject": "contact"}, "goals": [], "nodes": [{"id": "n_first1", "type": "exit"}]}';
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (pg_temp.a(), 'Estimate follow-up', v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (pg_temp.a(), v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = true, trigger_kinds = array['manual'] where id = v_w;
  return v_w;
end $$;
-- a call in from Nia, made by this call, recorded as `in` records it, and its live session claimed at generation 1
create function pg_temp.session(p_provider text, p_sid text) returns uuid language plpgsql as $$
declare
  v_call bigint := public.call_record(pg_temp.a(), jsonb_build_object('provider', p_provider, 'provider_call_id', p_sid, 'direction', 'in',
                                                                     'contact_id', (select id from public.contacts where first_name = 'Nia'), 'contact_new', true));
  v_session uuid;
begin
  insert into receptionist_sessions (client_id, call_id, contact_id, kind, caller_sha256, caller_verified, key_sha256, key_used_at, socket_open_at, socket_gen, notice_sent_at)
  select c.client_id, c.id, c.contact_id, 'live', private.phone_hash('+13125550122'), false, sha256(convert_to(gen_random_uuid()::text, 'UTF8')), now(), now(), 1, now()
  from calls c where c.id = v_call
  returning id into v_session;
  return v_session;
end $$;
create temp table fx as select pg_temp.wf() as w, pg_temp.session('twilio', 'CALIVE') as live, pg_temp.session('demo', 'DEMOCHAT') as demo;
insert into receptionist_settings (client_id, status, record, allowed_fields, allowed_workflows)
  select pg_temp.a(), 'live', false, array['contact.gate_note'], array[w] from fx;
create function pg_temp.start(p_session uuid) returns text language sql as $$ select public.receptionist_workflow_start(pg_temp.a(), p_session, 1, (select w from fx)) $$;
create function pg_temp.set(p_session uuid, p_value text) returns text language sql as $$
  select public.receptionist_field_set(pg_temp.a(), p_session, 1, 'contact.gate_note', to_jsonb(p_value))
$$;

-- ---------------------------------------------------------------- F1: start_workflow stops with the switches; set_field goes on

select is(pg_temp.start((select live from fx)), 'started', 'with every switch on, the receptionist starts the workflow');
insert into client_ai_jobs_off (client_id, job) values (pg_temp.a(), 'receptionist');
select throws_ok(format($$ select pg_temp.start(%L) $$, (select live from fx)), 'AI002', 'This AI job is off for this client.',
                 'the receptionist''s job turned off mid-call: the workflow is not started');
select is(pg_temp.start((select demo from fx)), 'started', 'a typed demo''s call is the Demo line''s job, not the receptionist''s');
select is(pg_temp.set((select live from fx), 'Blue gate'), 'set', 'set_field still saves the caller''s detail with the receptionist off');
insert into client_ai_jobs_off (client_id, job) values (pg_temp.a(), 'demo_line');
select throws_ok(format($$ select pg_temp.start(%L) $$, (select demo from fx)), 'AI002', null, 'with the Demo line off, the typed demo starts nothing');
delete from client_ai_jobs_off;
insert into client_ai_off (client_id) values (pg_temp.a());
select throws_ok(format($$ select pg_temp.start(%L) $$, (select live from fx)), 'AI001', 'AI is off for this client.',
                 'all AI turned off mid-call: the workflow is not started');
select throws_ok(format($$ select private.receptionist_live(%s, %L, 1) $$, pg_temp.a(), (select live from fx)), 'AI001', null,
                 'and the other tools still stop the same way (the shared check)');
select is(pg_temp.set((select live from fx), 'Red gate'), 'set', 'set_field still saves the caller''s detail with AI off');
select is((select custom ->> 'gate_note' from contacts where first_name = 'Nia'), 'Red gate', 'the detail is on the contact');

-- ---------------------------------------------------------------- the shared check and the comment

select is((select string_agg(r || '=' || has_function_privilege(r, 'private.receptionist_switches_on(bigint, bigint)', 'EXECUTE')::text, ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
          'anon=false,authenticated=false,service_role=false', 'the shared check is no API role''s');
select is((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'private.receptionist_switches_on(bigint, bigint)'::regprocedure), true,
          'a definer with an empty search_path');
select matches(obj_description('public.receptionist_field_set(bigint, uuid, int, text, jsonb)'::regprocedure, 'pg_proc'), 'address',
               'receptionist_field_set says why it does not stop with the switches');

select * from finish();
rollback;
