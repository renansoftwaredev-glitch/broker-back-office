begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(122);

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
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'), ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff')) v (n, u, r)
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
-- fix round 1 (C1): G holds the money grant on A, V the vault grant
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u.u::uuid from clients c, (values ('66666666-6666-6666-6666-666666666666'), ('77777777-7777-7777-7777-777777777777')) u (u)
  where c.name = 'Acme Plumbing';
insert into client_grants (client_id, user_id, kind)
  select c.id, g.u::uuid, g.k from clients c, (values ('66666666-6666-6666-6666-666666666666', 'money'), ('77777777-7777-7777-7777-777777777777', 'vault')) g (u, k)
  where c.name = 'Acme Plumbing';

-- A's records: a contact, a deal, a proposal with a live link, a due run of an enabled workflow, a due daily schedule, a queued event,
-- a Google connection whose poll is due, a GHL connection with a queued sync job, and an inbound webhook.
set local engine.bulk = on;
insert into contacts (client_id, first_name) select id, n from clients, (values ('Ana'), ('Bea')) v (n) where name = 'Acme Plumbing';
set local engine.bulk = off;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'Acme Plumbing';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'new', 'New', 0, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, name, contact_id)
  select s.client_id, s.pipeline_id, s.id, 'Ana deal', (select id from contacts where first_name = 'Ana') from pipeline_stages s;
insert into proposals (client_id, opportunity_id, link_token_hash, link_expires_at)
  select client_id, id, sha256(convert_to('Tok' || repeat('x', 40), 'UTF8')), now() + interval '7 days' from opportunities;
insert into proposal_versions (proposal_id, client_id, version, content, valid_until)
  select id, client_id, 1, '{"v": 1}', current_date + 7 from proposals;
-- fix round 1: a second deal (I1), a fee line on Ana's deal (C1), a stored value with its secret and a stored document (C1, M2)
insert into opportunities (client_id, pipeline_id, stage_id, name, contact_id)
  select s.client_id, s.pipeline_id, s.id, 'Bea deal', (select id from contacts where first_name = 'Bea') from pipeline_stages s;
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp) select client_id, id, 100000, 1000 from opportunities where name = 'Ana deal';
insert into vault_values (client_id, contact_id, kind, last4, received_on) select client_id, id, 'ssn', '6789', '2026-10-01' from contacts where first_name = 'Ana';
insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version) select client_id, id, '\x00', '\x01', 'v1' from vault_values;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select client_id, 'tax_return', 'tax-return-1.pdf', 'application/pdf', 10, 'stored', 'staff', client_id || '/' || gen_random_uuid()
  from contacts where first_name = 'Ana';
-- fix round 1 (C1): the rest of A's money: the lender hub in its plan, a lender with an agreement and a commission rule, a commission on
-- Ana's deal with one clawback line, and A's fee default
insert into client_plans (client_id, internal) select id, true from clients where name = 'Acme Plumbing'
  on conflict (client_id) do update set internal = true;
insert into lenders (client_id, name, class, status) select id, 'Example Capital (Demo)', 'term', 'active' from clients where name = 'Acme Plumbing';
insert into lender_agreements (client_id, lender_id) select client_id, id from lenders;
insert into lender_commission_rules (client_id, agreement_id, rate_bp, basis) select client_id, id, 300, 'funded_amount' from lender_agreements;
insert into commissions (client_id, opportunity_id, lender_id)
  select o.client_id, o.id, l.id from opportunities o join lenders l on l.client_id = o.client_id where o.name = 'Ana deal';
insert into commission_events (client_id, commission_id, kind, cents, on_date, reason)
  select client_id, id, 'clawback', 100, '2026-10-01', 'Early payoff' from commissions;
insert into client_fee_defaults (client_id, fee_bp) select id, 1000 from clients where name = 'Acme Plumbing';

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
create function pg_temp.state(p_run bigint) returns text language sql as $$ select status || ':' || coalesce(error_code, '') from enrollments where id = p_run $$;
-- a member just past MFA (the vault opens only within 5 minutes of a TOTP check)
create function pg_temp.as_fresh(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2',
    'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- a deal's stage clock moved back (the keep-trigger holds it; off for this one statement, as Fixture.ageDeal does), starting nothing
create function pg_temp.age(p_deal bigint, p_days int) returns void language plpgsql as $$
begin
  perform set_config('engine.bulk', 'on', true);
  alter table public.opportunities disable trigger stage_entered_at;
  update public.opportunities set stage_entered_at = now() - make_interval(days => p_days) where id = p_deal;
  alter table public.opportunities enable trigger stage_entered_at;
  perform set_config('engine.bulk', 'off', true);
end $$;
-- the caller's view of a client's money (fix round 1, C1): fee lines, commissions, commission lines, fee default, commission rules
create function pg_temp.money(p_client bigint) returns text language sql as $$
  select format('%s %s %s %s %s', (select count(*) from public.deal_fees where client_id = p_client),
    (select count(*) from public.commissions where client_id = p_client), (select count(*) from public.commission_events where client_id = p_client),
    (select count(*) from public.client_fee_defaults where client_id = p_client),
    (select count(*) from public.lender_commission_rules where client_id = p_client))
$$;
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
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
  (select id from contacts where first_name = 'Bea') as bea,
  pg_temp.wf('Manual', '[{"id": "t_manual01", "kind": "manual", "params": {}}]') as wm,
  pg_temp.wf('Daily', '[{"id": "t_daily01", "kind": "schedule", "params": {"daily_at": "07:00"}}]', 'client') as wd,
  pg_temp.wf('Stale', '[{"id": "t_stale001", "kind": "opportunity.stale", "params": {"days": 7}}]', 'opportunity') as ws,
  (select id from opportunities where name = 'Ana deal') as ana_deal,
  (select id from opportunities where name = 'Bea deal') as bea_deal,
  (select id from deal_fees) as fee,
  (select id from commissions) as com,
  (select id from lender_agreements) as agr,
  (select id from vault_values) as val,
  (select id from vault_documents where client_id = (select id from clients where name = 'Acme Plumbing')) as doc,
  'Tok' || repeat('x', 40) as token,
  'AcmeHook0123456789abcdef'::text as hook;
alter table fx add column run bigint, add column event bigint, add column job bigint, add column conn bigint, add column s_member bigint,
  add column late bigint, add column late_event bigint;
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
                             'private.require_client_owner(bigint, text)']) f,
                unnest(array['anon', 'authenticated']) r),
  array[false, false, false, false, false, false, false, false], 'the helpers are executable by neither anon nor authenticated');
select is((select array_agg(has_function_privilege(r, 'private.admin_client_ids()', 'execute') order by r) from unnest(array['anon', 'authenticated']) r),
  array[false, true], 'admin_client_ids keeps its grants (policies run as the caller)');
select is((select schedule || ' ' || command from cron.job where jobname = 'client-purge'), '41 3 * * * select private.purge_deleted_clients()',
  'the purge runs nightly at 03:41 UTC');
select is((select count(*) from cron.job where jobname = 'client-purge'), 1::bigint, 'and is scheduled once');

-- ---------------------------------------------------------------- grant holders before the delete (fix round 1, C1)

do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2'); end $$;
select is(pg_temp.money((select a from fx)), '1 1 1 1 1', 'G, with the money grant, reads A''s fee line, commission, its line, fee default and rule');
do $$ begin perform pg_temp.as_fresh('77777777-7777-7777-7777-777777777777'); end $$;
select is((select vault_open('value', (select val from fx), 'review', null) ->> 'ok'), 'true', 'V, with the vault grant, opens A''s stored value');
reset role;

-- ---------------------------------------------------------------- who may delete

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select client_delete((select a from fx), 'Acme Plumbing')$$, 'CR007', null, 'staff cannot delete a client');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select throws_ok($$select client_delete((select a from fx), 'Acme Plumbing')$$, 'CR007', null, 'nor can an admin');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
-- fix round 1 (M1): someone outside the client's agency, or a client that does not exist, gets the not-found refusal (42501)
select throws_ok($$select client_delete((select a from fx), 'Acme Plumbing')$$, '42501', null, 'the owner of another agency is refused as for a client out of reach');
select throws_ok($$select client_delete(999999999, 'Acme Plumbing')$$, '42501', null, 'a client that does not exist is refused alike');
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
-- EN101: no member deletes a client row through the API, not even an owner: Delete client puts it in Deleted, the purge removes it
select throws_ok($$delete from clients where id = (select b from fx)$$, '42501', null, 'an owner cannot hard-delete a client through the API');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select throws_ok($$delete from clients where id = (select b from fx)$$, '42501', null, 'nor can an admin');
reset role;
select is((select count(*) from pg_policies where schemaname = 'public' and tablename = 'clients' and cmd = 'DELETE'), 0::bigint, 'clients has no delete policy');
select is((select array_agg(has_table_privilege(r, 'public.clients', 'delete') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'members hold no delete on clients (server code keeps it; the purge runs as the owner)');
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
select is_empty($$update clients set tag_options = '{renamed}' where id = (select a from fx) returning id$$, 'nor can the owner edit A''s row');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is((select array_agg(id order by id) from clients), (select array[b] from fx), 'staff see only B now');
select is((select count(*) from contacts), 0::bigint, 'and none of A''s contacts');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is((select count(*) from clients where id = (select a from fx)), 0::bigint, 'the admin does not see A either');
-- fix round 1 (C1): nor do the grant holders reach A's money or its vault
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2'); end $$;
select is(pg_temp.money((select a from fx)), '0 0 0 0 0', 'G no longer reads any of A''s money rows');
select throws_ok($$insert into lender_commission_rules (client_id, agreement_id, rate_bp, basis) select a, agr, 200, 'funded_amount' from fx$$,
  '42501', null, 'nor adds a commission rule');
select throws_ok($$select fee_update((select fee from fx), 1000, 'to_invoice', null, null, null, null)$$, '42501', null, 'nor changes the fee line');
select throws_ok($$select commission_record((select com from fx), 150000, '2026-11-20')$$, '42501', null, 'nor records a commission received');
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,f,f)', 'and holds no power on A');
do $$ begin perform pg_temp.as_fresh('77777777-7777-7777-7777-777777777777'); end $$;
select is((select vault_open('value', (select val from fx), 'review', null) ->> 'code'), 'NO_ACCESS', 'V cannot open A''s stored value');
-- fix round 1 (M2): nor can the owner change a legal hold on an item of a client in Deleted
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select vault_legal_hold_set('document', (select doc from fx), true)$$, '42501', null,
  'the owner cannot set a legal hold on A''s document while A is in Deleted');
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

-- ---------------------------------------------------------------- at the delete (EN102): its runs pause, its queued events are set aside
reset role;
select is((select pg_temp.state(run) from fx), 'paused:CLIENT_DELETED', 'the delete pauses A''s waiting run, as switching a workflow off does');
select is((select kind || ':' || reason_code || ':' || actor_user_id from enrollment_events where enrollment_id = (select run from fx) order by id desc limit 1),
  'paused:CLIENT_DELETED:11111111-1111-1111-1111-111111111111', 'its history says it paused because the client was deleted, and by whom');
select is((select processed_at is not null and error_code = 'CLIENT_DELETED' from private.automation_events where id = (select event from fx)), true,
  'the event queued before the delete is set aside');

-- ---------------------------------------------------------------- service-role paths skip a client in Deleted
-- fix round 1 (I1): Ana's deal goes stale while A is in Deleted (no event: the stage clock is moved by hand)
select pg_temp.age((select ana_deal from fx), 10);
-- stragglers: a run and an event that reach A after its delete (written by something that committed as the delete did)
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, status, next_run_at)
  select f.a, f.wm, w.current_version_id, f.bea, 'contact', f.bea, 'n_first1', 'active', now() - interval '1 minute'
  from fx f join workflows w on w.id = f.wm;
update fx set late = (select id from enrollments where contact_id = fx.bea);
insert into private.automation_events (client_id, kind, source, external_id, payload)
  select a, 'contact.tag_added', 'test', 'tag-2', '{"match": {"tag": "vip"}}' from fx;
update fx set late_event = (select id from private.automation_events where external_id = 'tag-2');
set local role service_role;
select is_empty($$select 1 from engine_claim(25) c where c.client_id = (select a from fx)$$, 'the engine claims no run of a client in Deleted');
reset role;
select is((select pg_temp.state(late) from fx), 'paused:CLIENT_DELETED', 'and pauses one that started as it was deleted');
select is((select kind || ':' || reason_code from enrollment_events where enrollment_id = (select late from fx) order by id desc limit 1),
  'paused:CLIENT_DELETED', 'saying why');
set local role service_role;
select is((select count(*) from engine_fire_schedules(10)), 0::bigint, 'fires none of its schedules (A''s is the only one due)');
reset role;
select is((select count(*)::int from engine_match_events(50)), 0, 'the matcher starts nothing');
select is((select processed_at is not null and error_code = 'CLIENT_DELETED' from private.automation_events where id = (select late_event from fx)), true,
  'and sets aside an event that reached it after the delete');
set local role service_role;
select is_empty($$select 1 from engine_claim_polls(10) c where c.client_id = (select a from fx)$$, 'claims none of its polls');
select is_empty($$select 1 from claim_sync_job() j where j.client_id = (select a from fx)$$, 'the GHL sync claims none of its jobs');
select is_empty($$select 1 from webhook_endpoint_resolve((select hook from fx))$$, 'its inbound webhook resolves to nothing, as an unknown address');
reset role;
set local role anon;
select is(proposal_view((select token from fx), true), null, 'its proposal link opens nothing');
reset role;
select is((select row((select count(*) from enrollments x where x.workflow_id = f.wd), w.next_fire_at < now(), p.visit_count)::text
           from fx f join workflows w on w.id = f.wd join proposals p on p.client_id = f.a),
  '(0,t,0)', 'its schedule did not fire and its proposal was not opened');

-- ---------------------------------------------------------------- who may restore

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select client_restore((select a from fx))$$, 'CR007', null, 'staff cannot restore');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select throws_ok($$select client_restore((select a from fx))$$, 'CR007', null, 'nor an admin');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select client_restore((select a from fx))$$, '42501', null, 'nor another agency''s owner (refused as out of reach, M1)');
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
select is((select count(*) from contacts where client_id = (select a from fx)), 2::bigint, 'its assigned staff see it and its contacts again');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select client_restore((select a from fx))$$, 'restoring a client that is not in Deleted changes nothing');
-- an archived client keeps its status: archived before the delete, archived after the restore
select lives_ok($$select client_delete((select b from fx), 'Bayside')$$, 'the owner deletes B, archived');
select lives_ok($$select client_restore((select b from fx))$$, 'and restores it');
reset role;
select is((select row(status, deleted_at)::text from clients where id = (select b from fx)), '(archived,)', 'B is archived again, as it was before');

-- after the restore (EN102): nothing that waited reaches a customer late; data catches up, and the owner starts again what they want
set local role service_role;
select is_empty($$select 1 from engine_claim(25) c where c.client_id = (select a from fx)$$, 'its paused runs stay paused: the engine claims none');
reset role;
select is((select array_agg(pg_temp.state(x) order by x) from fx, unnest(array[run, late]) x), array['paused:CLIENT_DELETED', 'paused:CLIENT_DELETED'],
  'both runs are still paused because the client was deleted');
select is((select next_fire_at > now() from workflows where id = (select wd from fx)), true, 'the schedule that came due meanwhile moved to its next occurrence');
set local role service_role;
select is((select count(*) from engine_fire_schedules(10)), 0::bigint, 'so it does not fire on the restore');
select isnt_empty($$select 1 from engine_claim_polls(10) c where c.client_id = (select a from fx)$$, 'its poll is claimed');
select is((select j.id from claim_sync_job() j), (select job from fx), 'its sync job is claimed (data only, it may run late)');
select is((select client_id from webhook_endpoint_resolve((select hook from fx))), (select a from fx), 'its webhook resolves');
reset role;
select is((select count(*)::int from engine_match_events(50)), 0, 'its set-aside events stay set aside: the matcher starts nothing');
select is((select count(*) from private.automation_events where client_id = (select a from fx) and processed_at is null), 0::bigint, 'none waits to be matched');
set local role anon;
select isnt(proposal_view((select token from fx), false), null, 'its proposal link opens again');
reset role;
-- the owner resumes a paused run from the run log (Retry)
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is(enrollment_retry(array[(select run from fx)]), 1, 'the owner resumes A''s run from the run log');
reset role;
set local role service_role;
select is((select array_agg(c.id) from engine_claim(25) c where c.client_id = (select a from fx)), (select array[run] from fx), 'and only that run is claimed');
reset role;
-- fix round 1 (C1, M2): the grant holders reach A's money and vault again, and the owner its legal holds
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2'); end $$;
select is(pg_temp.money((select a from fx)), '1 1 1 1 1', 'after the restore G reads all of A''s money rows again');
select lives_ok($$insert into lender_commission_rules (client_id, agreement_id, rate_bp, basis) select a, agr, 200, 'funded_amount' from fx$$,
  'adds a commission rule');
select lives_ok($$select fee_update((select fee from fx), 1000, 'to_invoice', null, null, null, null)$$, 'changes the fee line');
select lives_ok($$select commission_record((select com from fx), 150000, '2026-11-20')$$, 'and records a commission received');
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,t,f)', 'G holds the money power again');
do $$ begin perform pg_temp.as_fresh('77777777-7777-7777-7777-777777777777'); end $$;
select is((select vault_open('value', (select val from fx), 'review', null) ->> 'ok'), 'true', 'V opens A''s stored value again');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select vault_legal_hold_set('document', (select doc from fx), true)$$, 'the owner sets a legal hold on A''s document again');
select lives_ok($$select vault_legal_hold_set('document', (select doc from fx), false)$$, 'and lifts it');
reset role;
-- fix round 1 (I1): a deal that went stale while A was in Deleted starts nothing after the restore; one that goes stale afterwards does
select is(private.stale_deal_sweep(), 0, 'the hourly sweep adds no event for the deal that went stale while A was in Deleted');
select is((select processed_at is not null and error_code = 'CLIENT_DELETED' from private.automation_events
           where client_id = (select a from fx) and external_id like 'stale:' || (select ana_deal from fx) || ':%'), true,
  'the restore recorded its stale event as set aside');
select pg_temp.age((select bea_deal from fx), 10);
select is(private.stale_deal_sweep(), 1, 'a deal that goes stale after the restore fires');
set local role service_role;
select is((select count(*)::int from engine_match_events(50)), 1, 'the matcher starts one run on it');
reset role;
select is((select array_agg(r.subject_id) from enrollments r where r.workflow_id = (select ws from fx)), (select array[bea_deal] from fx),
  'the "deal has not moved" workflow, for that deal only');

-- ---------------------------------------------------------------- signing (Task 84a, M5)

-- an expired signer of P2 (in Deleted): the hourly signing-expire job leaves it alone
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'contract', 'contract-1.pdf', 'application/pdf', 1, 'stored', 'staff', id || '/' || gen_random_uuid() from clients where name = 'P2';
insert into signing_requests (client_id, title, source, original_document_id, original_sha256, page_count)
  select d.client_id, 'Agreement', 'upload', d.id, sha256('x'::bytea), 1 from vault_documents d join clients c on c.id = d.client_id where c.name = 'P2';
insert into signing_signers (client_id, request_id, email, token_hash, expires_at)
  select client_id, id, 'p2@example.com', sha256('trash-sign'::bytea), now() - interval '1 hour' from signing_requests;
select private.signing_expire();
select is((select status from signing_signers where token_hash = sha256('trash-sign'::bytea)), 'sent', 'the signing-expire job skips a Deleted client');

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
