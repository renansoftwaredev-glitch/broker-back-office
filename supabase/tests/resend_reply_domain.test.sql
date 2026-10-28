begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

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

-- Task R6d-3 fix round (EN477 I1): Resend's webhooks cover the whole account, and two clients may connect one Resend account and sending
-- domain, so only one client may hold `receiving` for a reply domain (reply.<the From address's domain>); the database refuses a second.
-- Fixtures (superuser; rolled back at the end): one agency, clients A, B and C, each connected to Resend; A and B send from the same
-- domain (B's From in other case), C from another. Back-dated one day (audit_settings).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, created_at) select id, v.n, now() - interval '1 day' from agencies, (values ('A'), ('B'), ('C')) v (n);
insert into connections (client_id, provider, status, account_ref, vault_secret_name)
  select c.id, 'resend', 'connected', v.f, 'conn_resend_' || c.id
  from clients c join (values ('A', 'hello@mail.shared.example'), ('B', 'Book@Mail.Shared.Example'), ('C', 'hi@mail.other.example')) v (n, f) on v.n = c.name;
create temporary table ids on commit drop as select (select id from clients where name = 'A') a, (select id from clients where name = 'B') b,
  (select id from clients where name = 'C') c;

select is((select count(*)::int from pg_indexes where schemaname = 'public' and tablename = 'connections' and indexname = 'connections_resend_reply_domain_key'), 1,
  'the reply domain has its own unique index');
select lives_ok($$update connections set scopes = '{receiving}' where client_id = (select a from ids) and provider = 'resend'$$,
  'the first client on a sending domain may read its replies');
select throws_ok($$update connections set scopes = '{receiving}' where client_id = (select b from ids) and provider = 'resend'$$, '23505', null,
  'a second client on the same domain (in any case) may not');
select lives_ok($$update connections set scopes = '{receiving}' where client_id = (select c from ids) and provider = 'resend'$$,
  'a client on another domain may');
select lives_ok($$update connections set scopes = '{}', last_error_code = 'RESEND_REPLIES_ELSEWHERE' where client_id = (select b from ids) and provider = 'resend'$$,
  'the second client keeps its connection without receiving');
select lives_ok($$update connections set scopes = '{}' where client_id = (select a from ids) and provider = 'resend';
                  update connections set scopes = '{receiving}' where client_id = (select b from ids) and provider = 'resend'$$,
  'once the first lets go, the second may take it');
select lives_ok($$insert into connections (client_id, provider, status, account_ref, vault_secret_name, scopes)
                  select (select a from ids), 'google', 'connected', 'hello@mail.shared.example', null, '{receiving}'$$,
  'the rule is for Resend only');

-- only the server (service role) writes a connection's scopes: a member cannot make a client hold receiving
select ok(not has_column_privilege('authenticated', 'public.connections', 'scopes', 'update')
          and not has_table_privilege('authenticated', 'public.connections', 'insert') and not has_table_privilege('anon', 'public.connections', 'update'),
  'members and anon cannot write a connection''s scopes');
select ok(has_table_privilege('service_role', 'public.connections', 'update'), 'the service role (the connect actions) can');

select * from finish();
rollback;
