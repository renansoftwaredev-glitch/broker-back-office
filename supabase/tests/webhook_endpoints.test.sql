begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(46);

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

-- Webhook endpoints (Task 11). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S = staff of agency 1, assigned to A   D = admin of agency 1   M2 = owner of agency 2
-- Clients A (agency 1) and C (agency 2), back-dated one day (EF10). An endpoint secret left in Vault by manual use would skew the counts,
-- so the file starts with none (rolled back too).
delete from vault.secrets where name like 'conn_hook_%';
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select id, case name when 'agency-1' then 'A' else 'C' end, now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       null::bigint as e, null::text as public_id, null::text as old_secret, null::text as rotated, null::bigint as ec,
       null::bigint as made_id, null::text as made_secret;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- create (owners and admins, after MFA)

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'in', 'Site form', null, 'generic')$$, 'CR007', null, 'staff cannot create an endpoint');

set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal1"}';
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'in', 'Site form', null, 'generic')$$, '42501', null,
  'an admin without MFA cannot create one');

set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select ok((select secret like 'whsec_%' from webhook_endpoint_create((select a from fx), 'in', 'Site form', null, 'generic')), 'an admin creates one and sees the secret once');

reset role;
select is((select count(*) from vault.secrets where name like 'conn_hook_%'), 1::bigint, 'the secret is in Vault');
select is((select action from audit_log order by id desc limit 1), 'webhook.created', 'creating an endpoint is audited without its URL or secret');
update fx set e = (select id from webhook_endpoints where client_id = fx.a), public_id = (select public_id from webhook_endpoints where client_id = fx.a);
select is((select array[object_type, object_id, coalesce(before::text, 'none'), after::text, actor_user_id::text] from audit_log order by id desc limit 1),
  array['webhook_endpoint', (select e from fx)::text, 'none', '{"direction": "in"}', '55555555-5555-5555-5555-555555555555'],
  'the audit row holds the endpoint id, its direction and the admin, nothing more');
select ok((select public_id ~ '^[A-Za-z0-9_-]{24}$' and vault_secret_name = 'conn_hook_' || id and url is null and preset = 'generic'
                  and auth_mode = 'standard' and enabled and lead_source and mapping = '{}' and last_status is null
           from webhook_endpoints where id = (select e from fx)),
  'an inbound endpoint gets a 24-character public id, its own secret name and safe defaults');
select ok(not exists (select 1 from information_schema.columns where table_name = 'webhook_endpoints' and column_name like '%secret' and column_name <> 'vault_secret_name'), 'the table holds no secret');
select is((select length(decode(substr(decrypted_secret, 7), 'base64')) from vault.decrypted_secrets where name = 'conn_hook_' || (select e from fx)), 32,
  'the secret is whsec_ and 32 random bytes in base64 (Standard Webhooks)');

-- the value the function returns is the one Vault keeps (made as the superuser with D's claims, so Vault can be read next)
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
update fx set (made_id, made_secret) = (select m.id, m.secret from webhook_endpoint_create(fx.a, 'in', 'Form 2', null, null) m);
select is((select made_secret from fx), (select d.decrypted_secret from vault.decrypted_secrets d where d.name = 'conn_hook_' || (select made_id from fx)),
  'the secret shown once is the one kept in Vault');

set local role authenticated;
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'out', 'Zap', 'http://hooks.example.com', null)$$, '23514', null, 'an outbound URL must be https');
select lives_ok($$select * from webhook_endpoint_create((select a from fx), 'out', 'Zap', 'https://hooks.example.com/abc', null)$$, 'an https outbound URL is taken');
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'in', 'Form 3', 'https://hooks.example.com/abc', null)$$, '23514', null,
  'an inbound endpoint takes no URL');
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'in', '', null, null)$$, '23514', null, 'an endpoint needs a name');
reset role;
select is((select array_agg(direction || ':' || (public_id is null) || ':' || (vault_secret_name = 'conn_hook_' || id) order by id) from webhook_endpoints),
  array['in:false:true', 'in:false:true', 'out:true:true'], 'an outbound endpoint has no public id; every endpoint has its own secret name');

-- ---------------------------------------------------------------- another agency, staff

set local role authenticated;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select is((select count(*) from webhook_endpoints), 0::bigint, 'another agency''s admin sees none');
select throws_ok($$select webhook_endpoint_rotate((select e from fx))$$, '42501', null, 'and cannot rotate it');
update webhook_endpoints set enabled = false;
delete from webhook_endpoints;

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select is((select count(*) from webhook_endpoints where client_id = (select a from fx)), 3::bigint, 'assigned staff see the client''s endpoints');
select throws_ok($$select webhook_endpoint_rotate((select e from fx))$$, 'CR007', null, 'staff cannot rotate a secret');
update webhook_endpoints set enabled = false;
delete from webhook_endpoints;
reset role;
select is((select count(*) || ' ' || count(*) filter (where enabled) from webhook_endpoints), '3 3', 'neither another agency''s admin nor staff change or delete one');

-- ---------------------------------------------------------------- rotate, edit

reset role;
update fx set old_secret = (select decrypted_secret from vault.decrypted_secrets where name = 'conn_hook_' || fx.e);
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
update fx set rotated = webhook_endpoint_rotate(fx.e);
select ok((select rotated like 'whsec_%' and rotated <> old_secret
                  and rotated = (select decrypted_secret from vault.decrypted_secrets where name = 'conn_hook_' || fx.e) from fx),
  'rotating gives a new secret, shown once, and Vault keeps only the new one');
select is((select action || ' ' || object_id || ' ' || coalesce(after::text, 'none') from audit_log order by id desc limit 1),
  'webhook.rotated ' || (select e from fx) || ' none', 'rotating is audited with the id only');

set local role authenticated;
select lives_ok($$update webhook_endpoints set name = 'Site form (new)', enabled = false, mapping = '{"fields": {"email": "email"}}', header_name = 'x-trifecta-key',
                  payload_key_path = 'google_key', id_path = 'lead_id' where id = (select e from fx)$$, 'an admin edits the name, switch, mapping and paths');
select throws_ok($$update webhook_endpoints set header_name = 'x key' where id = (select e from fx)$$, '23514', null, 'a header name with a space is refused');
select throws_ok($$update webhook_endpoints set mapping = '[]' where id = (select e from fx)$$, '23514', null, 'a mapping is an object');
reset role;
select is((select array_agg(c order by c) from unnest(array['public_id', 'vault_secret_name', 'last_status', 'last_delivery_at',
                                                            'client_id', 'direction', 'preset']) c
           where has_column_privilege('authenticated', 'public.webhook_endpoints', c, 'UPDATE')), null,
  'members never write the public id, secret name, delivery status, client, direction or preset (the auth mode and lead flag: Task 15)');
set local role service_role;
select throws_ok($$update webhook_endpoints set vault_secret_name = 'conn_google_1' where id = (select e from fx)$$, '23514', null,
  'an endpoint''s secret name is its own, even for the service role');
select lives_ok($$update webhook_endpoints set last_status = 0, last_delivery_at = now() where id = (select e from fx)$$,
  'an outbound delivery that got no answer records status 0 (Task 12)');
select throws_ok($$update webhook_endpoints set last_status = 42 where id = (select e from fx)$$, '23514', null,
  'a delivery status is 0 or a three-digit HTTP status');

-- ---------------------------------------------------------------- resolve and read (service role)

select is((select array[client_id::text, enabled::text, auth_mode, name, lead_source::text] from webhook_endpoint_resolve((select public_id from fx))),
  array[(select a from fx)::text, 'false', 'standard', 'Site form (new)', 'true'], 'the service role resolves a public id to its endpoint and client');
select is((select count(*) from webhook_endpoint_resolve('AAAAAAAAAAAAAAAAAAAAAAAA')), 0::bigint, 'an unknown public id resolves to nothing');
select is((select connection_secret_read((select a from fx), 'conn_hook_' || (select e from fx))), (select rotated from fx),
  'the service role reads the endpoint''s secret for its client');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select lives_ok($$select * from webhook_endpoint_create((select c from fx), 'in', 'C form', null, null)$$, 'another agency makes its own endpoint');
reset role;
update fx set ec = (select id from webhook_endpoints where client_id = fx.c);
set local role service_role;
select throws_ok($$select connection_secret_read((select a from fx), 'conn_hook_' || (select ec from fx))$$, '22023', null,
  'another client''s endpoint secret is not read through this client');
reset role;

-- ---------------------------------------------------------------- delete

delete from clients where id = (select c from fx);
select is((select count(*) from vault.secrets where name = 'conn_hook_' || (select ec from fx)), 0::bigint, 'deleting a client deletes its endpoints'' secrets');
select is((select count(*) from audit_log where action = 'webhook.deleted' and client_id = (select c from fx)), 0::bigint,
  '... with no webhook.deleted row (the client''s own delete covers it)');

create temp table gone as select id from webhook_endpoints;
select is((select count(*) from gone), 3::bigint, 'client A has three endpoints left');
set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
delete from webhook_endpoints;
reset role;
select is((select count(*) from webhook_endpoints), 0::bigint, 'an admin deletes the client''s endpoints');
select is((select count(*) from vault.secrets where name like 'conn_hook_%'), 0::bigint, 'deleting an endpoint deletes its secret');
select is((select array_agg(object_id || ' ' || coalesce(before::text, 'none') || ' ' || coalesce(after::text, 'none') || ' ' || actor_user_id order by object_id::bigint)
           from audit_log where action = 'webhook.deleted'),
  (select array_agg(id || ' none none 55555555-5555-5555-5555-555555555555' order by id) from gone),
  'each delete is audited with the endpoint id and the admin only, never its URL');

-- ---------------------------------------------------------------- functions

select ok(not has_function_privilege('authenticated', 'public.webhook_endpoint_resolve(text)', 'execute'), 'only the service role resolves a public id');
select is((select array_agg(p.proname || ':' || p.prosecdef || ':' || coalesce(p.proconfig @> array['search_path=""'], false) || ':' || has_function_privilege('anon', p.oid, 'execute') || ':'
                            || has_function_privilege('authenticated', p.oid, 'execute') || ':' || has_function_privilege('service_role', p.oid, 'execute') order by p.proname)
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'webhook_endpoint_%'),
  array['webhook_endpoint_create:true:true:false:true:true', 'webhook_endpoint_resolve:false:true:false:false:true',
        'webhook_endpoint_rotate:true:true:false:true:true', 'webhook_endpoint_urls:true:true:false:true:false'],
  'create, rotate and urls (Task 15, EN59) are member definers with an empty search path; resolve is the service role''s');
select is((select array_agg(p.proname || ':' || p.prosecdef || ':' || pg_get_userbyid(p.proowner) || ':' || coalesce(p.proconfig @> array['search_path=""'], false) || ':'
                            || (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                                or has_function_privilege('service_role', p.oid, 'execute')))
           from pg_trigger t join pg_proc p on p.oid = t.tgfoid where t.tgrelid = 'public.webhook_endpoints'::regclass and t.tgname = 'webhook_endpoint_deleted'),
  array['webhook_endpoint_deleted:true:postgres:true:false'], 'the delete trigger is a postgres-owned definer no API role calls');

-- ---------------------------------------------------------------- a preset's sender check at creation (Tasks 45, 47)

set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select lives_ok($$select * from webhook_endpoint_create((select a from fx), 'in', 'Zapier leads', null, 'zapier', true, null, 'header_key', 'x-trifecta-key')$$,
  'a Zapier endpoint is made with its header key');
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'in', 'No header', null, 'zapier', true, null, 'header_key')$$, '23514', null,
  'a header key needs its header name');
reset role;
select is((select auth_mode || ' ' || header_name || ' ' || preset from webhook_endpoints where name = 'Zapier leads'), 'header_key x-trifecta-key zapier',
  '... and keeps how its sender proves it is them');

select * from finish();
rollback;
