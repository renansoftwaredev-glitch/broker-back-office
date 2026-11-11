begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(7);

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

-- Task 92-5: the estimate sweep's partial index (C98) and the coupon use counts Settings shows (C92). Fixtures (superuser; rolled back):
-- M = owner of agency 1 (client A), O = owner of agency 2. Coupon SAVE5 used on an open and a draft invoice (count), a void invoice, a
-- declined and an expired estimate (do not count); coupon OFF used only on a void invoice.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111'), ('agency-2', '22222222-2222-2222-2222-222222222222')) v (n, u) on v.n = a.name;
insert into clients (agency_id, name, created_at, timezone) select id, 'A', now() - interval '1 day', 'America/Chicago' from agencies where name = 'agency-1';
insert into payment_settings (client_id) select id from clients;
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select id, 'Ana', 'ana@example.test' from clients;
set local engine.bulk = off;
insert into coupons (client_id, code, kind, value) select c.id, v.code, 'fixed', 500 from clients c cross join (values ('SAVE5'), ('OFF')) v (code);
insert into invoices (client_id, contact_id, provider, kind, status, total_cents, description)
  select c.id, k.id, 'manual', v.kind, v.status, 1000, v.what from clients c join contacts k on k.client_id = c.id
  cross join (values ('invoice', 'open', 'open'), ('invoice', 'draft', 'draft'), ('invoice', 'void', 'void'), ('estimate', 'declined', 'declined'),
                     ('estimate', 'expired', 'expired'), ('invoice', 'void', 'void 2')) v (kind, status, what);
insert into coupon_redemptions (client_id, coupon_id, contact_id, invoice_id)
  select i.client_id, k.id, i.contact_id, i.id from invoices i join coupons k on k.client_id = i.client_id
  where (k.code = 'SAVE5' and i.description <> 'void 2') or (k.code = 'OFF' and i.description = 'void 2');
create temp table fx as select (select id from clients where name = 'A') as a;
grant select on fx to authenticated;

-- ---------------------------------------------------------------- C98: the hourly estimate sweep reads a partial index

select ok(exists(select 1 from pg_indexes where schemaname = 'public' and tablename = 'invoices' and indexname = 'invoices_estimate_open_idx'
                 and indexdef like '%(client_id, expires_on) WHERE ((kind = ''estimate''%AND (status = ''open''%'),
  'open estimates by client and valid-until day have their own partial index');

-- ---------------------------------------------------------------- C92: uses counted in the database, as the limit counts them

select ok(not (select prosecdef from pg_proc where oid = 'public.coupon_uses(bigint)'::regprocedure), 'coupon_uses runs as the caller (row-level security applies)');
select ok(not has_function_privilege('anon', 'public.coupon_uses(bigint)', 'execute'), 'anon cannot call coupon_uses');
select ok(has_function_privilege('authenticated', 'public.coupon_uses(bigint)', 'execute'), 'members call coupon_uses');

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select results_eq($$select k.code, u.used from coupon_uses((select a from fx)) u join coupons k on k.id = u.coupon_id$$,
  $$values ('SAVE5', 2)$$, 'uses on an open or draft invoice count; on a void invoice or a declined or expired estimate they do not');
reset role;

set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from coupon_uses((select a from fx))), 0::bigint, 'another agency''s owner counts nothing');
reset role;

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select is((select count(*) from coupon_uses((select a from fx))), 0::bigint, 'a session without MFA counts nothing');
reset role;

select * from finish();
rollback;
