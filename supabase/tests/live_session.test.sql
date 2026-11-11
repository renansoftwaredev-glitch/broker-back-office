begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- QF-3 SA2 (QA-2 findings-access.md): a signed-out access token loses database access at once. Every access helper the policies and
-- definers use requires a live session (auth.sessions holds the token's session_id, for the token's user, not past not_after), through
-- one shared private function, private.session_live(). Service-role paths never had a session and keep working.
-- Fixtures (superuser; rolled back at the end): agency 1 with client A; agency 2 with client C.
-- U = owner of agency 1   S = staff of agency 1, assigned to A, with the money and vault grants on A   O = owner of agency 2
-- Sessions: su (U's), ss (S's), so (O's), sx (U's, ended: not_after in the past).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('22222222-2222-2222-2222-222222222222');
insert into auth.sessions (id, user_id, not_after) values
  ('a0000000-0000-4000-8000-000000000001', '11111111-1111-1111-1111-111111111111', null),
  ('a0000000-0000-4000-8000-000000000004', '44444444-4444-4444-4444-444444444444', now() + interval '1 day'),
  ('a0000000-0000-4000-8000-000000000002', '22222222-2222-2222-2222-222222222222', null),
  ('a0000000-0000-4000-8000-0000000000ee', '11111111-1111-1111-1111-111111111111', now() - interval '1 minute');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name) select a.id, v.n from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into client_grants (client_id, user_id, kind) select id, '44444444-4444-4444-4444-444444444444', k from clients, unnest(array['money', 'vault']) k where name = 'A';
insert into user_call_settings (user_id, mode, cell_e164) values ('44444444-4444-4444-4444-444444444444', 'phone', '+13125550190');

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c, (select id from agencies where name = 'agency-1') as ag1;
grant select on fx to authenticated;

-- as(user, session): aal2 claims with TOTP verified a minute ago, carrying the session id (null: a token with no session_id). The role
-- stays the superuser's, to call the private helpers with these claims; rls() runs a statement as authenticated.
create function pg_temp.as(p_user uuid, p_session text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', (jsonb_build_object('sub', p_user, 'aal', 'aal2', 'role', 'authenticated',
    'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 60)))
    || case when p_session is null then '{}'::jsonb else jsonb_build_object('session_id', p_session) end)::text, true);
end $$;
-- what each access helper answers for the current claims: one line per helper
create function pg_temp.reach() returns text language sql as $$
  select concat_ws(' ',
    'acc=' || (select count(*) from private.accessible_client_ids()),
    'own=' || (select count(*) from private.agency_ids_with_role(array['owner'])),
    'adm=' || (select count(*) from private.admin_agency_ids()),
    'adc=' || (select count(*) from private.admin_client_ids()),
    'mod=' || (select count(*) from private.module_client_ids('crm')),
    'mem=' || private.is_agency_member((select ag1 from fx)),
    'any=' || private.is_any_agency_member(),
    'mon=' || (select count(*) from private.money_client_ids()),
    'vlt=' || (select count(*) from private.vault_client_ids()),
    'mfa=' || private.mfa_fresh());
$$;
create function pg_temp.rls_clients() returns bigint language plpgsql as $$
declare n bigint;
begin
  set local role authenticated;
  select count(*) into n from public.clients;
  reset role;
  return n;
end $$;

-- ---------------------------------------------------------------- a live session reaches what the member may reach
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'a0000000-0000-4000-8000-000000000001');
select is(pg_temp.reach(), 'acc=1 own=1 adm=1 adc=1 mod=1 mem=true any=true mon=1 vlt=1 mfa=true', 'the owner with a live session reaches agency 1 and client A through every helper');
select is(pg_temp.rls_clients(), 1::bigint, '... and reads client A under row-level security');
select lives_ok($$select private.require_client_owner((select a from fx))$$, '... and passes the owner check');
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'a0000000-0000-4000-8000-000000000004');
select is(pg_temp.reach(), 'acc=1 own=0 adm=0 adc=0 mod=1 mem=true any=true mon=1 vlt=1 mfa=true', 'staff with a live session (not past its time-box) reach A, with the money and vault grants');
set local role authenticated;
select is((select count(*) from user_call_settings), 1::bigint, '... and read their own call settings');
reset role;

-- ---------------------------------------------------------------- signed out: the session row is gone
delete from auth.sessions where id = 'a0000000-0000-4000-8000-000000000001';
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'a0000000-0000-4000-8000-000000000001');
select is(pg_temp.reach(), 'acc=0 own=0 adm=0 adc=0 mod=0 mem=false any=false mon=0 vlt=0 mfa=false', 'after sign-out the same token reaches nothing through any helper');
select is(pg_temp.rls_clients(), 0::bigint, '... reads no client under row-level security');
select throws_ok($$select private.require_client_owner((select a from fx))$$, '42501', 'MFA required', '... and the owner check refuses it, saying nothing about the client');
select throws_ok($$select private.require_client_access((select a from fx))$$, '42501', null, '... as does the access check every definer uses');

delete from auth.sessions where id = 'a0000000-0000-4000-8000-000000000004';
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'a0000000-0000-4000-8000-000000000004');
select is(pg_temp.reach(), 'acc=0 own=0 adm=0 adc=0 mod=0 mem=false any=false mon=0 vlt=0 mfa=false', 'staff signed out: no client, no grant, no vault code');
set local role authenticated;
select is((select count(*) from user_call_settings), 0::bigint, '... not even their own call settings (the policies'' own check)');
select is((select count(*) from user_alert_settings), 0::bigint, '... nor their alert settings');
select throws_ok($$select staff_cell_verify('123456')$$, '42501', 'MFA required', '... and the cell check refuses them');
reset role;

-- ---------------------------------------------------------------- tokens that never had a live session of their own
select pg_temp.as('22222222-2222-2222-2222-222222222222', null);
select is(pg_temp.reach(), 'acc=0 own=0 adm=0 adc=0 mod=0 mem=false any=false mon=0 vlt=0 mfa=false', 'a token with no session_id reaches nothing');
select pg_temp.as('22222222-2222-2222-2222-222222222222', 'a0000000-0000-4000-8000-000000000004');
select is(pg_temp.reach(), 'acc=0 own=0 adm=0 adc=0 mod=0 mem=false any=false mon=0 vlt=0 mfa=false', 'another user''s session id reaches nothing');
insert into auth.sessions (id, user_id) values ('a0000000-0000-4000-8000-000000000044', '44444444-4444-4444-4444-444444444444');
select pg_temp.as('22222222-2222-2222-2222-222222222222', 'a0000000-0000-4000-8000-000000000044');
select is(pg_temp.reach(), 'acc=0 own=0 adm=0 adc=0 mod=0 mem=false any=false mon=0 vlt=0 mfa=false', '... even while that session is live');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'a0000000-0000-4000-8000-0000000000ee');
select is(pg_temp.reach(), 'acc=0 own=0 adm=0 adc=0 mod=0 mem=false any=false mon=0 vlt=0 mfa=false', 'a session past its time-box (not_after) reaches nothing');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'not-a-uuid');
select is(pg_temp.reach(), 'acc=0 own=0 adm=0 adc=0 mod=0 mem=false any=false mon=0 vlt=0 mfa=false', 'a session id that is not a uuid reaches nothing, without an error');
select pg_temp.as('11111111-1111-1111-1111-111111111111', '');
select is(pg_temp.reach(), 'acc=0 own=0 adm=0 adc=0 mod=0 mem=false any=false mon=0 vlt=0 mfa=false', '... nor an empty one');
select is(private.session_live(), false, 'session_live itself answers false, never null');

-- a new sign-in (a new session row) works again at once
insert into auth.sessions (id, user_id) values ('a0000000-0000-4000-8000-000000000011', '11111111-1111-1111-1111-111111111111');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'a0000000-0000-4000-8000-000000000011');
select is(pg_temp.reach(), 'acc=1 own=1 adm=1 adc=1 mod=1 mem=true any=true mon=1 vlt=1 mfa=true', 'a new sign-in reaches everything again');
select is(private.session_live(), true, 'session_live answers true for it');
-- other agency's owner, live: still only their own agency (the session check adds no reach)
select pg_temp.as('22222222-2222-2222-2222-222222222222', 'a0000000-0000-4000-8000-000000000002');
select is(pg_temp.rls_clients(), 1::bigint, 'the other agency''s owner with a live session reads only their own client');
select is((select count(*) from private.accessible_client_ids() x where x = (select a from fx)), 0::bigint, '... never client A');

-- ---------------------------------------------------------------- service-role paths need no session
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
select is((select count(*) from public.clients), 2::bigint, 'the service role reads every client (no session, as before)');
reset role;
select is((select count(*) from private.client_ids_of('11111111-1111-1111-1111-111111111111')), 1::bigint,
  'client_ids_of (a user''s reach, as the engine asks it with no token) needs no session');
select is((select count(*) from private.client_ids_of('44444444-4444-4444-4444-444444444444')), 1::bigint, '... for staff too');

-- ---------------------------------------------------------------- the shape: one shared function, in every helper that reads the token
select is((select prosecdef and provolatile = 's' and proconfig = array['search_path=""'] from pg_proc where oid = 'private.session_live()'::regprocedure), true,
  'session_live is security definer, stable, with an empty search path');
select is((select proacl::text from pg_proc where oid = 'private.session_live()'::regprocedure), '{postgres=X/postgres,authenticated=X/postgres}',
  'only authenticated may run it (policies run as the caller); no API role reaches the private schema by name');
select is(
  (select string_agg(p.proname, ',' order by p.proname) from pg_proc p
   where p.pronamespace = 'private'::regnamespace and p.prosrc ~ 'auth\.jwt\(\)' and p.prosrc ~ '''aal''' and p.prosrc !~ 'private\.session_live\(\)'),
  null, 'every private helper that checks the token''s aal also checks its session');
select is(
  (select string_agg(p.proname, ',' order by p.proname) from pg_proc p
   where p.pronamespace = 'private'::regnamespace and p.proname in ('accessible_client_ids', 'agency_ids_with_role', 'is_agency_member', 'is_any_agency_member',
                                                                    'money_client_ids', 'vault_client_ids', 'mfa_fresh', 'require_client_owner')
     and p.prosrc ~ 'private\.session_live\(\)'),
  'accessible_client_ids,agency_ids_with_role,is_agency_member,is_any_agency_member,mfa_fresh,money_client_ids,require_client_owner,vault_client_ids',
  'the eight helpers that read the token call session_live');
select is(
  (select string_agg(p.proname, ',' order by p.proname) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosrc ~ '''aal''' and p.prosrc !~ 'private\.session_live\(\)'
     and p.prosrc !~ 'private\.(require_client_access|require_client_admin|has_client_access|is_client_admin|vault_client_ids|accessible_client_ids|admin_client_ids)'),
  null, 'every public function that checks aal itself either goes through a helper or checks the session too');
select is(
  (select string_agg(tablename || '.' || policyname, ',' order by tablename, policyname) from pg_policies
   where coalesce(qual, '') || coalesce(with_check, '') ~ '''aal''' and coalesce(qual, '') || coalesce(with_check, '') !~ 'session_live'),
  null, 'every policy that checks aal itself checks the session too');
select is(
  (select count(*) from pg_policies where schemaname = 'public' and tablename in ('user_call_settings', 'user_alert_settings')
     and coalesce(qual, '') || coalesce(with_check, '') ~ 'session_live'),
  8::bigint, 'the call and alert settings'' eight policies check the session');
select is((select pg_get_functiondef('public.staff_cell_verify(text)'::regprocedure) ~ 'private\.session_live\(\)'), true, 'staff_cell_verify checks the session');

select * from finish();
rollback;
