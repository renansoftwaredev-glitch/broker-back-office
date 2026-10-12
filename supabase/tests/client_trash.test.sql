begin;
create extension if not exists pgtap with schema extensions;
select plan(86);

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

-- Ruling EN100: an owner deletes a client by typing its name; it waits 30 days in Deleted (Restore puts it back as it was), then a nightly
-- purge removes it for good, except a client whose delete is refused (kept, with the reason in words). Fixtures (superuser; rolled back
-- at the end): O = owner of agency 1, D = admin of agency 1, S = staff of agency 1 assigned to A and B, O2 = owner of agency 2.
-- Agency 1: A "Acme Plumbing" (hvac, active) with one of everything a service-role path reads, B "Bayside" (archived), P1 (in Deleted 31
-- days, with a GHL token in Vault), P2 (in Deleted 29 days), K (31 days, a signed authorization), H (31 days, a document under legal
-- hold), F1 and F2 (deleted at fixed times, for the purge day). Agency 2: Z. Every client is back-dated one day.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key, pack_version, status, timezone, created_at)
  select a.id, v.c, v.pack, case when v.pack is not null then 1 end, v.status, 'America/Chicago', now() - interval '1 day'
  from agencies a
  join (values ('agency-1', 'Acme Plumbing', 'hvac', 'active'), ('agency-1', 'Bayside', null, 'archived'), ('agency-1', 'P1', null, 'active'),
               ('agency-1', 'P2', null, 'active'), ('agency-1', 'K', null, 'active'), ('agency-1', 'H', null, 'active'),
               ('agency-1', 'F1', null, 'active'), ('agency-1', 'F2', null, 'active'), ('agency-2', 'Zeta', null, 'active')) v (n, c, pack, status)
    on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name in ('Acme Plumbing', 'Bayside');

-- A's records: a contact, a deal, a proposal with a live link, a due run of an enabled workflow, a due daily schedule, a queued event,
-- a Google connection whose poll is due, a GHL connection with a queued sync job, and an inbound webhook.
set local engine.bulk = on;
insert into contacts (client_id, first_name) select id, 'Ana' from clients where name = 'Acme Plumbing';
set local engine.bulk = off;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'Acme Plumbing';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'new', 'New', 0, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, name, contact_id)
  select s.client_id, s.pipeline_id, s.id, 'Ana deal', (select id from contacts where first_name = 'Ana') from pipeline_stages s;
insert into proposals (client_id, opportunity_id, link_token_hash, link_expires_at)
  select client_id, id, sha256(convert_to('Tok' || repeat('x', 40), 'UTF8')), now() + interval '7 days' from opportunities;
insert into proposal_versions (proposal_id, client_id, version, content, valid_until)
  select id, client_id, 1, '{"v": 1}', current_date + 7 from proposals;

create function pg_temp.wf(p_name text, p_triggers jsonb, p_subject text default 'contact') returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = 'Acme Plumbing');
  v_def jsonb := jsonb_build_object('schema', 1, 'triggers', p_triggers, 'settings', jsonb_build_object('subject', p_subject), 'goals', '[]'::jsonb,
                                    'nodes', '[{"id": "n_first1", "type": "exit"}]'::jsonb);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = true, trigger_kinds = array(select t ->> 'kind' from jsonb_array_elements(p_triggers) t)
  where id = v_w;
  return v_w;
end $$;
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create temp table fx as
select
  (select id from clients where name = 'Acme Plumbing') as a,
  (select id from clients where name = 'Bayside') as b,
  (select id from clients where name = 'P1') as p1,
  (select id from clients where name = 'P2') as p2,
  (select id from clients where name = 'K') as k,
  (select id from clients where name = 'H') as h,
  (select id from clients where name = 'F1') as f1,
  (select id from clients where name = 'F2') as f2,
  (select id from clients where name = 'Zeta') as z,
  (select id from contacts where first_name = 'Ana') as ana,
  pg_temp.wf('Manual', '[{"id": "t_manual01", "kind": "manual", "params": {}}]') as wm,
  pg_temp.wf('Daily', '[{"id": "t_daily01", "kind": "schedule", "params": {"daily_at": "07:00"}}]', 'client') as wd,
  'Tok' || repeat('x', 40) as token,
  'AcmeHook0123456789abcdef'::text as hook;
alter table fx add column run bigint, add column event bigint, add column job bigint, add column conn bigint, add column s_member bigint;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, status, next_run_at)
  select f.a, f.wm, w.current_version_id, f.ana, 'contact', f.ana, 'n_first1', 'active', now() - interval '1 minute'
  from fx f join workflows w on w.id = f.wm;
update fx set run = (select id from enrollments where workflow_id = fx.wm);
update workflows set next_fire_at = now() - interval '1 minute' where id = (select wd from fx);
insert into private.automation_events (client_id, kind, source, external_id, payload)
  select a, 'contact.tag_added', 'test', 'tag-1', '{"match": {"tag": "vip"}}' from fx;
update fx set event = (select id from private.automation_events where external_id = 'tag-1');
insert into connections (client_id, provider, status, next_poll_at) select a, 'google', 'connected', now() - interval '1 minute' from fx;
update fx set conn = (select id from connections where client_id = fx.a);
insert into ghl_connections (client_id, ghl_location_id, status) select a, 'loc-acme', 'connected' from fx;
insert into sync_jobs (client_id, direction, mode) select a, 'export', 'contacts_only' from fx;
update fx set job = (select id from sync_jobs where client_id = fx.a);
insert into webhook_endpoints (client_id, direction, name, public_id) select a, 'in', 'Site form', hook from fx;
update fx set s_member = (select id from agency_members where user_id = '44444444-4444-4444-4444-444444444444');

-- the purge's clients: P1 has a GHL token in Vault; K a signed authorization (kept 5 years, FR26); H a document under legal hold
select public.ghl_connection_save(p1, 'loc-p1', 'not-a-real-token') from fx;
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select k, 'texts', 'Texts', 'I agree to texts.', sha256(convert_to('I agree to texts.', 'UTF8')), '11111111-1111-1111-1111-111111111111' from fx;
insert into authorizations (client_id, kind, text_id, text_sha256, status, scope)
  select t.client_id, 'texts', t.id, t.body_sha256, 'granted', '{}' from authorization_texts t;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path, legal_hold)
  select h, 'tax_return', 'tax-return-1.pdf', 'application/pdf', 10, 'stored', 'staff', h || '/' || gen_random_uuid(), true from fx;
update clients set deleted_at = now() - interval '31 days', deleted_from_status = 'active', status = 'archived' where name in ('P1', 'K', 'H');
update clients set deleted_at = now() - interval '29 days', deleted_from_status = 'active', status = 'archived' where name = 'P2';
update clients set deleted_at = '2099-03-01 03:40:00+00', deleted_from_status = 'active', status = 'archived' where name = 'F1';
update clients set deleted_at = '2099-03-01 03:42:00+00', deleted_from_status = 'active', status = 'archived' where name = 'F2';
grant select on fx to authenticated, anon, service_role;

-- ---------------------------------------------------------------- the objects

select has_column('public', 'clients', 'deleted_at', 'clients.deleted_at');
select has_column('public', 'clients', 'deleted_from_status', 'clients.deleted_from_status');
select has_column('public', 'clients', 'kept_reason', 'clients.kept_reason');
select is((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('client_delete', 'client_restore', 'deleted_clients')
             and p.prosecdef and p.proconfig @> array['search_path=""']
             and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')),
  3::bigint, 'delete, restore and the Deleted list are definers with an empty search_path that members call and anon does not');
select is((select count(*) from pg_proc p where p.oid = 'private.purge_deleted_clients()'::regprocedure
             and p.prosecdef and p.proconfig @> array['search_path=""']
             and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
             and not has_function_privilege('service_role', p.oid, 'execute')),
  1::bigint, 'the purge is a definer with an empty search_path that no API role runs');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.client_ids_of(uuid)', 'private.clients_trash_guard()', 'private.replace_assignments(bigint, uuid, bigint[])',
                             'private.require_client_owner(bigint)']) f,
                unnest(array['anon', 'authenticated']) r),
  array[false, false, false, false, false, false, false, false], 'the helpers are executable by neither anon nor authenticated');
select is((select array_agg(has_function_privilege(r, 'private.admin_client_ids()', 'execute') order by r) from unnest(array['anon', 'authenticated']) r),
  array[false, true], 'admin_client_ids keeps its grants (policies run as the caller)');
select is((select schedule || ' ' || command from cron.job where jobname = 'client-purge'), '41 3 * * * select private.purge_deleted_clients()',
  'the purge runs nightly at 03:41 UTC');
select is((select count(*) from cron.job where jobname = 'client-purge'), 1::bigint, 'and is scheduled once');

-- ---------------------------------------------------------------- who may delete

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select client_delete((select a from fx), 'Acme Plumbing')$$, 'CR007', null, 'staff cannot delete a client');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select throws_ok($$select client_delete((select a from fx), 'Acme Plumbing')$$, 'CR007', null, 'nor can an admin');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select client_delete((select a from fx), 'Acme Plumbing')$$, 'CR007', null, 'nor the owner of another agency');
select throws_ok($$select client_delete(999999999, 'Acme Plumbing')$$, 'CR007', null, 'a client that does not exist is refused alike');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select throws_ok($$select client_delete((select a from fx), 'Acme Plumbing')$$, '42501', null, 'an owner without MFA cannot delete');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select client_delete((select a from fx), 'Acme')$$, 'CR036', null, 'the name must be typed in full');
select throws_ok($$select client_delete((select a from fx), 'acme plumbing')$$, 'CR036', null, 'with its capitals');
select throws_ok($$select client_delete((select a from fx), null)$$, 'CR036', null, 'and not left out');
-- a member never writes the trash columns directly: not an admin on an active client, not an owner on their own
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select throws_ok($$update clients set deleted_at = now(), deleted_from_status = 'active' where id = (select b from fx)$$, '42501', null,
  'an admin cannot put a client in Deleted by writing the row');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$update clients set kept_reason = 'x' where id = (select b from fx)$$, '42501', null, 'nor an owner write a kept reason');
reset role;
select is((select deleted_at from clients where id = (select a from fx)), null, 'A is still where it was');

-- ---------------------------------------------------------------- an owner deletes A

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select client_delete((select a from fx), '  Acme Plumbing ')$$, 'the owner deletes A by typing its name');
reset role;
select is((select row(deleted_at = now(), status, deleted_from_status, kept_reason)::text from clients where id = (select a from fx)),
  '(t,archived,active,)', 'A is in Deleted, archived, and remembers it was active');
select is((select row(action, object_type, object_id, client_id, before, after, actor_user_id)::text from audit_log where action = 'client.delete'),
  (select row('client.delete', 'client', a::text, a, null::jsonb, null::jsonb, '11111111-1111-1111-1111-111111111111'::uuid)::text from fx),
  'the delete is audited with ids only');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select client_delete((select a from fx), 'anything')$$, 'deleting it again changes nothing');
reset role;
select is((select count(*) from audit_log where action = 'client.delete'), 1::bigint, 'and is not audited twice');

-- hidden everywhere for members: lists, the switcher, search, every policy and every member definer
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select count(*) from clients where id = (select a from fx)), 0::bigint, 'the owner no longer sees A in the client list');
select is((select count(*) from contacts where client_id = (select a from fx)), 0::bigint, 'nor its contacts');
select is((select count(*) from opportunities where client_id = (select a from fx)), 0::bigint, 'nor its deals');
reset role; -- the private helpers, with the owner's claims (as a policy runs them)
select is((select private.has_client_access((select a from fx))), false, 'the access check refuses A');
select is((select (select a from fx) in (select private.admin_client_ids())), false, 'A is not among the clients the owner administers');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select client_closed_until((select a from fx), now())$$, '42501', null, 'a member definer refuses A as out of reach');
select is_empty($$update clients set name = 'renamed' where id = (select a from fx) returning id$$, 'nor can the owner edit A''s row');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is((select array_agg(id order by id) from clients), (select array[b] from fx), 'staff see only B now');
select is((select count(*) from contacts), 0::bigint, 'and none of A''s contacts');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is((select count(*) from clients where id = (select a from fx)), 0::bigint, 'the admin does not see A either');
reset role;
select is((select count(*) from private.client_ids_of('44444444-4444-4444-4444-444444444444') x where x = (select a from fx)), 0::bigint,
  'client_ids_of leaves A out for its assigned staff');

-- an owner's edit of staff assignments while A is in Deleted keeps A's assignment for the restore
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select set_client_assignments((select s_member from fx), array[(select b from fx)])$$, 'the owner saves staff S''s clients (B only shows)');
select lives_ok($$select set_client_assignments((select s_member from fx), array[(select b from fx), (select p2 from fx)])$$,
  'a client in Deleted named in the list is not assigned');
reset role;
select is((select array_agg(client_id order by client_id) from client_assignments where user_id = '44444444-4444-4444-4444-444444444444'),
  (select array_agg(x order by x) from fx, unnest(array[a, b]) x), 'S keeps A''s assignment and gets none to P2');

-- ---------------------------------------------------------------- the Deleted list (owners of the agency)

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select row(name, pack, deleted_at = now(), kept_reason)::text from deleted_clients() where id = (select a from fx)),
  '("Acme Plumbing",hvac,t,)', 'the owner sees A in Deleted with its pack and when it was deleted');
select is((select purge_on from deleted_clients() where id = (select a from fx)),
  (select case when ((now() at time zone 'UTC') + interval '30 days')::time <= time '03:41' then ((now() at time zone 'UTC') + interval '30 days')::date
               else ((now() at time zone 'UTC') + interval '30 days')::date + 1 end),
  'and the day the nightly purge removes it');
select is((select array_agg(purge_on::text order by name) from deleted_clients() where id in ((select f1 from fx), (select f2 from fx))),
  array['2099-03-31', '2099-04-01'], 'the purge day is the first 03:41 UTC run after 30 days');
select is((select array_agg(name order by name) from deleted_clients()), array['Acme Plumbing', 'F1', 'F2', 'H', 'K', 'P1', 'P2'],
  'the owner''s Deleted list holds the agency''s deleted clients only');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select is_empty($$select * from deleted_clients()$$, 'nothing without MFA');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is_empty($$select * from deleted_clients()$$, 'admins see no Deleted list');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is_empty($$select * from deleted_clients()$$, 'nor staff');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select is_empty($$select * from deleted_clients()$$, 'nor another agency''s owner');

-- ---------------------------------------------------------------- service-role paths skip a client in Deleted
reset role;
set local role service_role;
select is_empty($$select 1 from engine_claim(25) c where c.client_id = (select a from fx)$$, 'the engine claims no run of a client in Deleted');
select is((select count(*) from engine_fire_schedules(10)), 0::bigint, 'fires none of its schedules (A''s is the only one due)');
reset role;
select is((select count(*)::int from engine_match_events(50)), 0, 'the matcher starts nothing');
select is((select processed_at from private.automation_events where id = (select event from fx)), null, 'and leaves its event waiting, unmatched');
set local role service_role;
select is_empty($$select 1 from engine_claim_polls(10) c where c.client_id = (select a from fx)$$, 'claims none of its polls');
select is_empty($$select 1 from claim_sync_job() j where j.client_id = (select a from fx)$$, 'the GHL sync claims none of its jobs');
select is_empty($$select 1 from webhook_endpoint_resolve((select hook from fx))$$, 'its inbound webhook resolves to nothing, as an unknown address');
reset role;
set local role anon;
select is(proposal_view((select token from fx), true), null, 'its proposal link opens nothing');
reset role;
select is((select row(e.status, e.locked_until is null, (select count(*) from enrollments x where x.workflow_id = f.wd), w.next_fire_at < now(), p.visit_count)::text
           from fx f join enrollments e on e.id = f.run join workflows w on w.id = f.wd join proposals p on p.client_id = f.a),
  '(active,t,0,t,0)', 'its run, its schedule and its proposal are as they were');

-- ---------------------------------------------------------------- who may restore

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select client_restore((select a from fx))$$, 'CR007', null, 'staff cannot restore');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select throws_ok($$select client_restore((select a from fx))$$, 'CR007', null, 'nor an admin');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select client_restore((select a from fx))$$, 'CR007', null, 'nor another agency''s owner');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select throws_ok($$select client_restore((select a from fx))$$, '42501', null, 'nor an owner without MFA');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select client_restore((select a from fx))$$, 'the owner restores A');
reset role;
select is((select row(deleted_at, status, deleted_from_status, kept_reason)::text from clients where id = (select a from fx)), '(,active,,)',
  'A is back, active');
select is((select row(action, object_id, before, after, actor_user_id)::text from audit_log where action = 'client.restore'),
  (select row('client.restore', a::text, null::jsonb, null::jsonb, '11111111-1111-1111-1111-111111111111'::uuid)::text from fx),
  'the restore is audited with ids only');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is((select count(*) from contacts where client_id = (select a from fx)), 1::bigint, 'its assigned staff see it and its contacts again');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select client_restore((select a from fx))$$, 'restoring a client that is not in Deleted changes nothing');
-- an archived client keeps its status: archived before the delete, archived after the restore
select lives_ok($$select client_delete((select b from fx), 'Bayside')$$, 'the owner deletes B, archived');
select lives_ok($$select client_restore((select b from fx))$$, 'and restores it');
reset role;
select is((select row(status, deleted_at)::text from clients where id = (select b from fx)), '(archived,)', 'B is archived again, as it was before');

-- and everything moves again
set local role service_role;
select is((select array_agg(c.id) from engine_claim(25) c where c.client_id = (select a from fx)), (select array[run] from fx), 'its run is claimed again');
select is((select count(*) from engine_fire_schedules(10)), 1::bigint, 'its schedule fires');
select isnt_empty($$select 1 from engine_claim_polls(10) c where c.client_id = (select a from fx)$$, 'its poll is claimed');
select is((select j.id from claim_sync_job() j), (select job from fx), 'its sync job is claimed');
select is((select client_id from webhook_endpoint_resolve((select hook from fx))), (select a from fx), 'its webhook resolves');
reset role;
select is((select count(*)::int from engine_match_events(50)), 0, 'its waiting event is matched');
select isnt((select processed_at from private.automation_events where id = (select event from fx)), null, 'and processed');
set local role anon;
select isnt(proposal_view((select token from fx), false), null, 'its proposal link opens again');
reset role;

-- ---------------------------------------------------------------- the purge, 30 days after a delete

-- as the cron job runs it: the database owner, no member's claims
set local request.jwt.claims = '';
select is((select jsonb_object_agg(p.client_id, p.code) from private.purge_deleted_clients() p),
  (select jsonb_build_object(p1, 'PURGED', k, 'CR032', h, '55000') from fx), 'the purge reports a code per client: P1 purged, K and H refused');
select is((select array_agg(name order by name) from clients where deleted_at is not null), array['F1', 'F2', 'H', 'K', 'P2'],
  'P1 is gone; P2 (29 days) waits; K and H stay in Deleted');
select is((select count(*) from vault.secrets s join fx on s.name = 'ghl_token_' || fx.p1), 0::bigint, 'P1''s token left Vault with it');
select is((select array_agg(kept_reason order by name) from clients where name in ('H', 'K')),
  array['Kept: it holds vault items under a legal hold', 'Kept: it holds signed authorizations that are kept on purpose'],
  'each kept client says why, in words');
select is((select count(*) from audit_log where action = 'client.deleted' and client_id = (select p1 from fx) and actor_user_id is null), 1::bigint,
  'the purge is audited as the system');
create temp table audit_before as select count(*) as n from audit_log;
select is((select array_agg(p.code order by p.code) from private.purge_deleted_clients() p), array['55000', 'CR032'], 'the next night tries K and H again');
select is((select count(*) from audit_log) - (select n from audit_before), 0::bigint, 'and writes nothing when nothing changed');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select kept_reason from deleted_clients() where id = (select k from fx)), 'Kept: it holds signed authorizations that are kept on purpose',
  'the Deleted list shows why K is kept');
select lives_ok($$select client_restore((select k from fx))$$, 'a kept client can be restored');
reset role;
select is((select row(status, deleted_at, kept_reason)::text from clients where id = (select k from fx)), '(active,,)', 'and comes back without its reason');

select * from finish();
rollback;
