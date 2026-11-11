begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(90);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6c-2 (lead engine spec rev 8 "Sending setup", the tenancy decision; EN426; EN428 C9, C32; carry C218): the outreach domains and
-- mailboxes. Owners and admins of Trifecta's own account add a domain (its records are checked live by the server and saved by the service
-- role) and a mailbox for a person on the team (only on a domain whose records pass); the mailbox connects through the outreach workspace's
-- own app, its token in Vault as mbx_<client>_<id>, read by the service role only. A mailbox sends only while connected and readable;
-- paused_reason and cap_today are its own columns (R6c-3's gate reads them, R6c-4's health job writes them). messages.mailbox_id and
-- outbound_leads.mailbox_id point at a mailbox of the same client.
-- Fixtures (superuser; rolled back). Agency 1 is Trifecta's (the platform setting names it): client A, its own ai-agency account, and
-- client B, a client account. Agency 2: client C, its own ai-agency account (not Trifecta's). M owner, D admin, S staff assigned to A,
-- U staff with no assignment (agency 1); M2 owner of agency 2.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666');
-- fix round 1 (EN456 M6): the owner signs in with an address on Trifecta's main domain, which never sends prospecting email either
update auth.users set email = 'renan@trifectahq.example' where id = '11111111-1111-1111-1111-111111111111';
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version)
  select a.id, v.n, v.p, case when v.p is null then null else 1 end from agencies a
  join (values ('agency-1', 'A', 'ai-agency'), ('agency-1', 'B', null), ('agency-2', 'C', 'ai-agency')) v (an, n, p) on v.an = a.name;
insert into client_plans (client_id, internal) select id, name in ('A', 'C') from clients
  on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
-- A's main Google account (the main workspace): its domain never becomes an outreach domain
insert into connections (client_id, provider, status, account_ref) select id, 'google', 'connected', 'renan@trifecta.example' from clients where name = 'A';
insert into contacts (client_id, first_name, email) select id, 'Maria', 'maria@harborair.example' from clients where name in ('A', 'B');
insert into outbound_runs (client_id, kind, name) select id, 'prospecting', 'Run' from clients where name in ('A', 'B');
insert into outbound_leads (client_id, run_id, state) select client_id, id, 'approved' from outbound_runs;

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from clients where name = 'B') as b,
       (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as maria,
       (select l.id from outbound_leads l join clients c on c.id = l.client_id where c.name = 'A') as lead_a;
grant select on fx to authenticated, service_role;
create temp table ids (k text primary key, id bigint);
grant all on ids to authenticated, service_role;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
-- what the live check found: every record passing, or these ones missing
create function pg_temp.records(p_missing text[] default '{}') returns jsonb language sql as $$
  select jsonb_build_object('mx', not 'mx' = any (p_missing), 'spf', not 'spf' = any (p_missing), 'dkim', not 'dkim' = any (p_missing),
                            'dmarc', case when 'dmarc' = any (p_missing) then null else 'none' end)
$$;
grant execute on function pg_temp.records(text[]) to service_role;

-- ---------------------------------------------------------------- catalog
select is(
  (select array_agg(t || ':' || r || ':' || has_table_privilege(r, t, 'select') || ',' || has_table_privilege(r, t, 'insert,update,delete') order by t, r)
   from unnest(array['public.sender_domains', 'public.sender_mailboxes']) t, unnest(array['anon', 'authenticated', 'service_role']) r),
  array['public.sender_domains:anon:false,false', 'public.sender_domains:authenticated:true,false', 'public.sender_domains:service_role:true,true',
        'public.sender_mailboxes:anon:false,false', 'public.sender_mailboxes:authenticated:true,false', 'public.sender_mailboxes:service_role:true,true'],
  'members read the domains and mailboxes and never write them; the service role does');
select is((select bool_and(relrowsecurity) from pg_class where oid in ('public.sender_domains'::regclass, 'public.sender_mailboxes'::regclass)), true,
  'row-level security is on for both');
select is(
  (select array_agg(p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ',' || has_function_privilege('authenticated', p.oid, 'execute')
                    || ',' || has_function_privilege('service_role', p.oid, 'execute') || ',' || p.prosecdef || ',' || coalesce(p.proconfig @> array['search_path=""'], false)
                    order by p.proname)
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'sender\_%'),
  -- Task R6c-3 adds the link address check and the caps' take, both the service role's; Task R6c-4 the health job's write (the service role's)
  -- and Resume (owners and admins)
  array['sender_domain_add:false,true,false,true,true', 'sender_domain_checked:false,false,true,true,true', 'sender_domain_links_checked:false,false,true,true,true',
        'sender_domain_remove:false,true,false,true,true', 'sender_health_apply:false,false,true,true,true', 'sender_mailbox_add:false,true,false,true,true',
        'sender_mailbox_connected:false,false,true,true,true', 'sender_mailbox_remove:false,true,false,true,true', 'sender_mailbox_resume:false,true,false,true,true',
        'sender_mailbox_secret_read:false,false,true,true,true', 'sender_mailbox_take:false,false,true,true,true'],
  'the people''s functions are members'' only, the token and check writers the service role''s only; one each, definers with an empty search_path (fix round 1, EN456 M1: the token is stored by sender_mailbox_connected, in the same transaction)');
select is(
  (select array[has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute'),
                p.prosecdef, coalesce(p.proconfig @> array['search_path=""'], false)]
   from pg_proc p where p.oid = to_regprocedure('public.is_trifecta_account(bigint)')),
  array[false, true, false, true, true], 'is_trifecta_account: the database''s own test, read-only for members (the menu and the page, EN456 I1)');
select is(array[private.organizational_domain(' a.b.Example.com. '), private.organizational_domain('x.shop.co.uk'), private.organizational_domain('example.com')],
  array['example.com', 'shop.co.uk', 'example.com'], 'the organizational domain, read as src/lib/connectors/dmarc.ts reads it (EN456 M6)');
select is(
  (select array_agg(column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') order by column_name)
   from information_schema.columns where table_schema = 'public' and table_name = 'sender_mailboxes' and column_name in ('paused_reason', 'cap_today', 'readable')),
  array['cap_today:smallint:NO:0', 'paused_reason:text:YES:', 'readable:boolean:NO:false'],
  'a mailbox has paused_reason (none) and cap_today (0 until the health job writes it), and is not readable until it connects (EN428 C9, C32)');
select is((select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'sender_mailboxes' and column_name ~ 'secret|token'), 0::bigint,
  'no mailbox column holds a token: the token is in Vault under mbx_<client>_<id>');

-- ---------------------------------------------------------------- domains
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$ insert into ids select 'green', public.sender_domain_add((select a from fx), ' www.TrifectaTeam.EXAMPLE. ') $$,
  'the owner adds an outreach domain to Trifecta''s own account');
select is((select array[domain, status, coalesce(records::text, '-')] from sender_domains where id = pg_temp.id('green')), array['trifectateam.example', 'waiting', '-'],
  'kept in one form (lower case, no www., no trailing dot), waiting for its first check');
select throws_ok($$ select public.sender_domain_add((select a from fx), 'trifectateam.example') $$, '23505', null, 'a domain is added once');
select throws_ok($$ select public.sender_domain_add((select a from fx), 'not a domain') $$, '22023', null, 'a malformed domain is refused');
select throws_ok($$ select public.sender_domain_add((select a from fx), 'gmail.com') $$, '22023', null, 'a free-mail domain is refused');
select throws_ok($$ select public.sender_domain_add((select a from fx), 'Trifecta.example') $$, 'OB027', null,
  'the domain of the account''s main email never sends prospecting email (the tenancy decision)');
select throws_ok($$ select public.sender_domain_add((select a from fx), 'outreach.trifecta.example') $$, 'OB027', null,
  'nor a subdomain of it: the organizational domains are compared (EN456 M6)');
select throws_ok($$ select public.sender_domain_add((select a from fx), 'mail.trifectahq.example') $$, 'OB027', null,
  'nor the domain an owner of the account signs in with');
select is(array[public.is_trifecta_account((select a from fx)), public.is_trifecta_account((select b from fx))], array[true, false],
  'the owner learns which account is Trifecta''s own (A) and which is not (B)');
select throws_ok($$ select public.sender_domain_add((select b from fx), 'clientteam.example') $$, 'OB001', null, 'a client account is refused (OB001)');
select lives_ok($$ insert into ids select 'red', public.sender_domain_add((select a from fx), 'hellotrifecta.example') $$, 'the owner adds a second domain');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$ insert into ids select 'spare', public.sender_domain_add((select a from fx), 'spare-outreach.example') $$, 'an admin adds one too');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$ select public.sender_domain_add((select a from fx), 'staff.example') $$, 'CR007', null, 'assigned staff cannot');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.sender_domain_add((select a from fx), 'other.example') $$, '42501', null, 'another agency''s owner cannot reach the account');
select is(public.is_trifecta_account((select c from fx)), false, 'another agency''s own ai-agency account is not Trifecta''s own');
select throws_ok($$ select public.is_trifecta_account((select a from fx)) $$, '42501', null, 'and nobody learns it of an account they do not reach');
select throws_ok($$ select public.sender_domain_add((select c from fx), 'other.example') $$, 'OB001', null,
  'another agency''s own ai-agency account is not Trifecta''s (OB001)');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.sender_domain_checked((select a from fx), pg_temp.id('green'), pg_temp.records()) $$, '42501', null,
  'a member cannot record a check: only the server''s live check does');
select throws_ok($$ update sender_domains set records = '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' $$, '42501', null,
  'nor write the table');

reset role;
set local role service_role;
select is(public.sender_domain_checked((select a from fx), pg_temp.id('green'), pg_temp.records()), 'passing', 'every record passes: the domain passes');
select is(public.sender_domain_checked((select a from fx), pg_temp.id('red'), pg_temp.records(array['dkim', 'dmarc'])), 'failing',
  'DKIM and DMARC not found: it fails');
select throws_ok($$ select public.sender_domain_checked((select a from fx), pg_temp.id('red'), '{"mx": true}') $$, '23514', null,
  'a check is the four records, nothing else');
select throws_ok($$ select public.sender_domain_checked((select a from fx), pg_temp.id('red'), '{"mx": true, "spf": true, "dkim": true, "dmarc": "p=none"}') $$, '23514', null,
  'DMARC is none, quarantine, reject or not found');
select throws_ok($$ select public.sender_domain_checked((select b from fx), pg_temp.id('green'), pg_temp.records()) $$, '42501', null,
  'a check is saved for the domain''s own client only');
select is((select array[(passed_at is not null)::text, (checked_at is not null)::text] from sender_domains where id = pg_temp.id('green')), array['true', 'true'],
  'the first passing check is kept (the ramp counts from it)');
select lives_ok($$ select public.sender_domain_checked((select a from fx), pg_temp.id('green'), pg_temp.records(array['mx'])) $$, 'a later check fails');
select is((select array[status, (passed_at is not null)::text] from sender_domains where id = pg_temp.id('green')), array['failing', 'true'],
  'the domain fails now and keeps when it first passed');
select is(public.sender_domain_checked((select a from fx), pg_temp.id('green'), pg_temp.records(array['dmarc'])), 'failing', 'DMARC not found, alone, fails it');
select is(public.sender_domain_checked((select a from fx), pg_temp.id('green'), pg_temp.records(array['spf'])), 'failing', 'and SPF');
select lives_ok($$ select public.sender_domain_checked((select a from fx), pg_temp.id('green'), pg_temp.records()) $$, 'and passes again');

-- ---------------------------------------------------------------- mailboxes
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select public.sender_mailbox_add((select a from fx), pg_temp.id('red'), '11111111-1111-1111-1111-111111111111', 'Jordan', 'Hale') $$, 'OB026', null,
  'no mailbox on a domain whose records do not pass (OB026)');
select throws_ok($$ select public.sender_mailbox_add((select a from fx), pg_temp.id('spare'), '11111111-1111-1111-1111-111111111111', 'Jordan', 'Hale') $$, 'OB026', null,
  'nor on one never checked');
select lives_ok($$ insert into ids select 'jordan', public.sender_mailbox_add((select a from fx), pg_temp.id('green'), '11111111-1111-1111-1111-111111111111', ' Jordan ', 'Hale') $$,
  'the owner adds a mailbox for a person on the team, on a domain that passes');
select is((select array[status, readable::text, cap_today::text, coalesce(paused_reason, '-'), coalesce(address, '-'), first_name, last_name] from sender_mailboxes where id = pg_temp.id('jordan')),
  array['connecting', 'false', '0', '-', '-', 'Jordan', 'Hale'], 'it waits to connect: not readable, nothing to send today, not paused, no address yet');
select lives_ok($$ insert into ids select 'priya', public.sender_mailbox_add((select a from fx), pg_temp.id('green'), '44444444-4444-4444-4444-444444444444', 'Priya', 'Nand') $$,
  'assigned staff can be the person a mailbox writes as');
select throws_ok($$ select public.sender_mailbox_add((select a from fx), pg_temp.id('green'), '66666666-6666-6666-6666-666666666666', 'Uma', 'Lee') $$, '22023', null,
  'staff who do not reach the account cannot');
select throws_ok($$ select public.sender_mailbox_add((select a from fx), pg_temp.id('green'), '22222222-2222-2222-2222-222222222222', 'Max', 'Two') $$, '22023', null,
  'nor someone of another agency');
select throws_ok($$ select public.sender_mailbox_add((select a from fx), pg_temp.id('green'), '11111111-1111-1111-1111-111111111111', E'Jor\ndan', 'Hale') $$, '22023', null,
  'a name is one line');
select throws_ok($$ select public.sender_mailbox_add((select a from fx), pg_temp.id('green'), '11111111-1111-1111-1111-111111111111', 'Jordan', '  ') $$, '22023', null,
  'and not blank');
select throws_ok($$ select public.sender_mailbox_add((select a from fx), pg_temp.id('green'), '11111111-1111-1111-1111-111111111111', repeat('J', 35), repeat('H', 30)) $$,
  '22023', null, 'first and last name together are 59 characters or fewer: the From name holds 60 with its space (EN456 M2)');
select throws_ok($$ select public.sender_mailbox_add((select a from fx), pg_temp.id('green'), '11111111-1111-1111-1111-111111111111', E'Jor\u202Edan', 'Hale') $$, '22023', null,
  'a format character (a right-to-left override) is refused (EN456 M7)');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$ select public.sender_mailbox_add((select a from fx), pg_temp.id('green'), '44444444-4444-4444-4444-444444444444', 'Priya', 'Nand') $$, 'CR007', null,
  'assigned staff cannot add one');
select is((select count(*) from sender_mailboxes), 2::bigint, 'assigned staff read the account''s mailboxes');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from sender_domains) + (select count(*) from sender_mailboxes), 0::bigint, 'staff with no assignment read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from sender_domains) + (select count(*) from sender_mailboxes), 0::bigint, 'nor does another agency');

-- ---------------------------------------------------------------- the token and the connection (service role)
-- fix round 1 (EN456 M1): sender_mailbox_connected stores the token after the row's checks and update, in one transaction, so a refused
-- connect (another domain, another address, an address already a mailbox) leaves no token behind
reset role;
set local role service_role;
select throws_ok($$ select public.sender_mailbox_connected((select b from fx), pg_temp.id('jordan'), 'jordan@trifectateam.example', '1001', null, '1//refresh-jordan') $$, '42501', null,
  'a mailbox connects for its own client only (EN456 M10)');
select throws_ok($$ select public.sender_mailbox_connected((select a from fx), pg_temp.id('jordan'), 'jordan@trifectateam.example', '1001', null, '  ') $$, '22023', null,
  'never with a blank token');
select throws_ok($$ select public.sender_mailbox_connected((select a from fx), pg_temp.id('jordan'), 'jordan@hellotrifecta.example', '1001', '11111111-1111-1111-1111-111111111111', '1//refresh-jordan') $$,
  '22023', null, 'the signed-in address is on the mailbox''s own domain');
select lives_ok($$ select public.sender_mailbox_connected((select a from fx), pg_temp.id('jordan'), ' Jordan@TrifectaTeam.example ', '1001', '11111111-1111-1111-1111-111111111111', '1//refresh-jordan') $$,
  'connected and read once, with its token');
select is((select array[status, readable::text, address, history_id, (connected_at is not null)::text, connected_by::text] from sender_mailboxes where id = pg_temp.id('jordan')),
  array['connected', 'true', 'jordan@trifectateam.example', '1001', 'true', '11111111-1111-1111-1111-111111111111'], 'it is connected and readable, with its address and history cursor');
select throws_ok($$ select public.sender_mailbox_connected((select a from fx), pg_temp.id('priya'), 'jordan@trifectateam.example', '1002', null, '1//refresh-jordan-again') $$, '23505', null,
  'one address is one mailbox');
select is(public.sender_mailbox_secret_read((select a from fx), pg_temp.id('priya')), null, 'and the refused connect left no token (EN456 M1)');
select lives_ok($$ select public.sender_mailbox_connected((select a from fx), pg_temp.id('priya'), 'priya@trifectateam.example', '2001', '11111111-1111-1111-1111-111111111111', '1//refresh-priya') $$,
  'the second mailbox connects');
select is(public.sender_mailbox_secret_read((select a from fx), pg_temp.id('priya')), '1//refresh-priya', 'each mailbox reads its own token');
select is(public.sender_mailbox_secret_read((select a from fx), pg_temp.id('jordan')), '1//refresh-jordan', 'and Jordan''s is Jordan''s');
select throws_ok($$ select public.sender_mailbox_secret_read((select b from fx), pg_temp.id('priya')) $$, '42501', null, 'never through another client');
select throws_ok($$ select public.sender_mailbox_connected((select a from fx), pg_temp.id('jordan'), 'priya@trifectateam.example', '1002', null, '1//refresh-other') $$, '22023', null,
  'a connected mailbox reconnects as its own address only');
select is(public.sender_mailbox_secret_read((select a from fx), pg_temp.id('jordan')), '1//refresh-jordan', 'and its token stays as it was');
reset role;
select is((select count(*) from vault.secrets where name in ('mbx_' || (select a from fx) || '_' || pg_temp.id('jordan'), 'mbx_' || (select a from fx) || '_' || pg_temp.id('priya'))),
  2::bigint, 'each token is a Vault secret named mbx_<client>_<id>');
set local role service_role;
select throws_ok($$ update sender_mailboxes set cap_today = 26 where id = pg_temp.id('priya') $$, '23514', null, 'cap_today is 0 to 25 (the per-mailbox cap)');
select lives_ok($$ update sender_mailboxes set cap_today = 25, paused_reason = 'A reply called our email spam.' where id = pg_temp.id('priya') $$,
  'the health job writes the cap and a pause reason');
select throws_ok($$ insert into sender_mailboxes (client_id, domain_id, first_name, last_name, readable) select a, pg_temp.id('green'), 'Ana', 'Ruiz', true from fx $$,
  '23514', null, 'a mailbox that is not connected is never readable');
select throws_ok($$ insert into sender_mailboxes (client_id, domain_id, first_name, last_name) select a, pg_temp.id('green'), repeat('A', 35), repeat('R', 30) from fx $$,
  '23514', null, 'the table keeps first and last name to 59 characters together, whatever writes it (EN456 M2)');
select throws_ok($$ insert into sender_mailboxes (client_id, domain_id, first_name, last_name) select a, pg_temp.id('green'), E'An\u200Ba', 'Ruiz' from fx $$,
  '23514', null, 'and never a format character (a zero-width space, EN456 M7)');

-- members see no token: the read function, Vault and the decrypted view are closed to them
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select public.sender_mailbox_secret_read((select a from fx), pg_temp.id('jordan')) $$, '42501', null, 'the owner cannot read a mailbox''s token');
select throws_ok($$ select count(*) from vault.decrypted_secrets $$, '42501', null, 'nor Vault');

-- ---------------------------------------------------------------- removing (owners and admins)
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$ select public.sender_mailbox_remove((select a from fx), pg_temp.id('jordan')) $$, 'CR007', null, 'assigned staff remove no mailbox (EN456 M10)');
select throws_ok($$ select public.sender_domain_remove((select a from fx), pg_temp.id('spare')) $$, 'CR007', null, 'nor a domain');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.sender_mailbox_remove((select a from fx), pg_temp.id('jordan')) $$, '42501', null, 'another agency''s owner reaches neither');
select throws_ok($$ select public.sender_domain_remove((select a from fx), pg_temp.id('spare')) $$, '42501', null, 'of the two');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(public.sender_mailbox_remove((select a from fx), pg_temp.id('jordan')), false, 'a connected mailbox stays (its sends point at it)');
select lives_ok($$ insert into ids select 'later', public.sender_mailbox_add((select a from fx), pg_temp.id('green'), '11111111-1111-1111-1111-111111111111', 'Jordan', 'Later') $$,
  'a mailbox added and never connected');
select is(public.sender_mailbox_remove((select a from fx), pg_temp.id('later')), true, 'can be removed');
select throws_ok($$ select public.sender_domain_remove((select a from fx), pg_temp.id('green')) $$, 'OB028', null, 'a domain with mailboxes stays (OB028)');
select lives_ok($$ select public.sender_domain_remove((select a from fx), pg_temp.id('spare')) $$, 'a domain with none can be removed');
select is((select count(*) from sender_domains where id = pg_temp.id('spare')), 0::bigint, 'and is gone');

-- ---------------------------------------------------------------- carry C218: messages and leads point at a mailbox of their own client
reset role;
select ok(exists (select 1 from pg_index i where i.indrelid = 'public.messages'::regclass and i.indpred is null
                   and (select array_agg(a.attname::text order by k.n) from unnest(i.indkey) with ordinality k (attnum, n)
                        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum) = array['client_id', 'mailbox_id']),
  'messages has a full (client_id, mailbox_id) index for its mailbox key (inbound rows carry mailboxes too)');
select throws_ok($$ insert into messages (client_id, contact_id, channel, direction, status, body, mailbox_id)
                   select a, maria, 'email', 'in', 'received', 'Hi', 999999 from fx $$, '23503', null, 'a message names a mailbox that exists');
select lives_ok($$ insert into messages (client_id, contact_id, channel, direction, status, body, mailbox_id)
                  select a, maria, 'email', 'in', 'received', 'Sounds good.', pg_temp.id('jordan') from fx $$, 'a reply keeps the mailbox it came to');
select throws_ok($$ delete from sender_mailboxes where id = pg_temp.id('jordan') $$, '23503', null, 'a mailbox with messages is never deleted');
select throws_ok($$ update outbound_leads set mailbox_id = pg_temp.id('priya') where client_id = (select b from fx) $$, '23503', null,
  'a lead''s mailbox is one of its own client''s');
update outbound_leads set mailbox_id = pg_temp.id('priya') where id = (select lead_a from fx);
delete from sender_mailboxes where id = pg_temp.id('priya');
select is((select array[coalesce(mailbox_id::text, '-')] from outbound_leads where id = (select lead_a from fx)), array['-'],
  'a mailbox that goes leaves its leads to another one');
select is((select count(*) from vault.secrets where name = 'mbx_' || (select a from fx) || '_' || pg_temp.id('priya')), 0::bigint,
  'and its token goes with it');

select * from finish();
rollback;
