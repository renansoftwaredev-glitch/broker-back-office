begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(66);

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

-- Authorization texts, authorization records and the attestation lock (Funding Task 10, spec §7). Owners publish texts; a published
-- version never changes; authorizations are append-only (a revocation is a new row); figures the client attested are locked on the deal.
-- Fixtures (superuser; rolled back at the end). Agency 1 has client A on the funding pack (contacts ca and cb; deals deal and deal2,
-- both of ca), client R on the credit-repair pack and client P on no pack; agency 2 has client C on the funding pack. The clients are back-dated a day, as the audit checks
-- below read audit rows.
-- M = owner of agency 1   D = admin of agency 1   S = staff (assigned to A)   S0 = staff (no assignment)   M2 = owner of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.n, v.pack, now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A', 'funding'), ('agency-1', 'R', 'credit-repair'), ('agency-1', 'P', null), ('agency-2', 'C', 'funding')) v (an, n, pack) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, v.n from clients, (values ('ca'), ('cb')) v (n) where name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select p.client_id, p.id, s.id, c.id, v.n, '{"monthly_revenue_stated": 4000000, "annual_income_stated": 9000000}'
  from pipelines p
  join pipeline_stages s on s.pipeline_id = p.id
  join contacts c on c.client_id = p.client_id and c.first_name = 'ca',
  (values ('deal'), ('deal2')) v (n);
-- the credit-pull and application texts (published by M; the data-sharing text is M's own test below)
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select id, k, 'Text', 'Text of ' || k, sha256(convert_to('Text of ' || k, 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients, unnest(array['credit_pull', 'application']) k where name = 'A';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from clients where name = 'P') as p,
  (select id from clients where name = 'R') as r,
  (select id from contacts where first_name = 'ca') as ca,
  (select id from contacts where first_name = 'cb') as cb,
  (select id from opportunities where name = 'deal') as deal,
  (select id from opportunities where name = 'deal2') as deal2;
grant select on fx to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- owner M (MFA done): publishing
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;

select lives_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select a, 'data_sharing', 'Sharing', 'Text v1', sha256('Text v1'::bytea), '11111111-1111-1111-1111-111111111111' from fx$$, 'an owner publishes a text');
select is((select version from authorization_texts where kind = 'data_sharing'), 1, 'versions start at 1');
select lives_ok($$insert into authorization_texts (client_id, kind, version, title, body, body_sha256, counsel_reviewed_on, published_by)
  select a, 'data_sharing', 99, 'Sharing', 'Text v2', sha256('Text v2'::bytea), '2026-10-01', '11111111-1111-1111-1111-111111111111' from fx$$,
  'an owner publishes the next version');
select is((select string_agg(version || ':' || body, ',' order by version) from authorization_texts where kind = 'data_sharing'), '1:Text v1,2:Text v2',
  'the next version is the next number, whatever the caller sends, and version 1 stays as it was');
select throws_ok($$update authorization_texts set body = 'changed'$$, '42501', null, 'published versions are immutable');
select throws_ok($$delete from authorization_texts$$, '42501', null, 'published versions cannot be deleted');
select throws_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select a, 'fee_terms', 'Fees', 'Text', sha256('other'::bytea), '11111111-1111-1111-1111-111111111111' from fx$$, '42501', null, 'the stored hash must match the text');
select throws_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select a, 'fee_terms', 'Fees', 'Text', sha256('Text'::bytea), '55555555-5555-5555-5555-555555555555' from fx$$, '42501', null, 'a text is published in the publisher''s own name');
select throws_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select c, 'fee_terms', 'Fees', 'Text', sha256('Text'::bytea), '11111111-1111-1111-1111-111111111111' from fx$$, '42501', null, 'an owner cannot publish for another agency''s client');
select throws_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select p, 'fee_terms', 'Fees', 'Text', sha256('Text'::bytea), '11111111-1111-1111-1111-111111111111' from fx$$, '42501', null,
  'an owner cannot publish for a client on no funding or credit-repair pack (FR7)');
select lives_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select r, 'report_import', 'Import', 'Text', sha256('Text'::bytea), '11111111-1111-1111-1111-111111111111' from fx$$,
  'an owner publishes for a credit-repair client too (FR7)');
select throws_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select a, 'payday', 'P', 'Text', sha256('Text'::bytea), '11111111-1111-1111-1111-111111111111' from fx$$, '23514', null, 'a text is one of the authorization kinds');
select is((select action || ':' || object_type || ':' || (after ->> 'kind') || ':' || (after ->> 'version') || ':' || actor_user_id
           from audit_log where client_id = (select a from fx) order by id desc limit 1),
  'authorization_text.published:authorization_text:data_sharing:2:11111111-1111-1111-1111-111111111111', 'a publish is audited with the kind and version, and the owner as actor');

-- ---------------------------------------------------------------- M without MFA, admin D, staff S: no publishing
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select throws_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select a, 'fee_terms', 'Fees', 'Text', sha256('Text'::bytea), '11111111-1111-1111-1111-111111111111' from fx$$, '42501', null, 'an owner without MFA cannot publish');

do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select throws_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select a, 'fee_terms', 'Fees', 'Text', sha256('Text'::bytea), '55555555-5555-5555-5555-555555555555' from fx$$, '42501', null, 'admins do not publish');
select is((select count(*) from authorization_texts), 5::bigint, 'an admin reads the published texts of the agency''s clients');

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select a, 'fee_terms', 'Fees', 'Text', sha256('Text'::bytea), '44444444-4444-4444-4444-444444444444' from fx$$, '42501', null, 'staff do not publish');
select is((select count(*) from authorization_texts), 4::bigint, 'staff on the client read the published texts');

-- ---------------------------------------------------------------- authorizations (superuser: rows come from the link, Task 11)
-- G1 data sharing with lender 7 (ca), G2 a hard pull (ca), G3 data sharing with lender 7 (cb, revoked below), G4 the application on
-- deal with the attested revenue (ca), each under the newest text of its kind. No claims: the link has no member (actor null).
reset role;
set local request.jwt.claims = '{}';
insert into authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, ip, user_agent, captured_at)
  select fx.a, v.contact, v.deal, v.kind, t.id, t.body_sha256, 'granted', v.scope::jsonb, '203.0.113.7', 'Mozilla/5.0', now() - v.age
  from fx
  cross join lateral (values
    (1, fx.ca, null::bigint, 'data_sharing', '{"lender_ids": [7]}', interval '3 days'),
    (2, fx.ca, null::bigint, 'credit_pull', '{"pull_type": "hard"}', interval '3 days'),
    (3, fx.cb, null::bigint, 'data_sharing', '{"lender_ids": [7]}', interval '3 days'),
    (4, fx.ca, fx.deal, 'application', '{"attested": {"monthly_revenue_stated": 4000000}}', interval '2 days')) v (n, contact, deal, kind, scope, age)
  join lateral (select * from authorization_texts t where t.client_id = fx.a and t.kind = v.kind order by t.version desc limit 1) t on true
  order by v.n;
-- (opportunities' custom already holds the attested revenue: the link writes it with the attestation, Task 11)
create temp table ax as
select
  (select id from authorizations where kind = 'data_sharing' and contact_id = (select ca from fx)) as g1,
  (select id from authorizations where kind = 'credit_pull') as g2,
  (select id from authorizations where kind = 'data_sharing' and contact_id = (select cb from fx)) as g3,
  (select id from authorizations where kind = 'application') as g4;
grant select on ax to authenticated;

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status)
  select client_id, contact_id, kind, text_id, text_sha256, status from authorizations where id = (select g1 from ax)$$, '42501', null, 'members do not write authorizations');
select throws_ok($$update authorizations set status = 'revoked'$$, '42501', null, 'authorizations are append-only');
select throws_ok($$delete from authorizations$$, '42501', null, 'authorizations cannot be deleted');
reset role;
set local role service_role;
select throws_ok($$update authorizations set scope = '{}'$$, '42501', null, 'not even the service role updates an authorization');
select throws_ok($$delete from authorizations$$, '42501', null, 'not even the service role deletes an authorization');
select throws_ok($$update authorization_texts set body = 'changed'$$, '42501', null, 'not even the service role changes a published text');
select throws_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select a, 'fee_terms', 'Fees', 'Text', sha256('other'::bytea), null from fx$$, '23514', null, 'not even the service role stores a hash that does not match the text');
reset role;

-- ---------------------------------------------------------------- authorization_revoke (staff S records the client's revocation)
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select isnt((select authorization_revoke((select g3 from ax), 'Client asked by phone')), null, 'staff record a revocation');
select is((select row(status, revokes_id = (select g3 from ax), kind, contact_id = (select cb from fx), note, recorded_by)::text
           from authorizations where revokes_id is not null),
  '(revoked,t,data_sharing,t,"Client asked by phone",44444444-4444-4444-4444-444444444444)', 'the revocation is a new row pointing at the authorization');
select is((select status from authorizations where id = (select g3 from ax)), 'granted', 'the revoked authorization itself is unchanged');
select throws_ok($$select authorization_revoke((select g3 from ax), null)$$, '22023', null, 'an authorization is revoked once');
select throws_ok($$select authorization_revoke((select id from authorizations where revokes_id is not null), null)$$, '22023', null, 'a revocation cannot be revoked');
select throws_ok($$select authorization_revoke((select g1 from ax), 'SSN 123-45-6789')$$, 'CR020', null, 'a revocation note holds no sensitive number');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select authorization_revoke((select g1 from ax), null)$$, '42501', null, 'another agency''s owner cannot revoke');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select throws_ok($$select authorization_revoke((select g1 from ax), null)$$, '42501', null, 'revoking needs MFA');
do $$ begin perform pg_temp.as('77777777-7777-7777-7777-777777777777', 'aal2'); end $$;
select throws_ok($$select authorization_revoke((select g1 from ax), null)$$, '42501', null, 'staff not assigned to the client cannot revoke');
reset role;
select is((select string_agg(action || ':' || coalesce(actor_user_id::text, 'link'), ',' order by id) from audit_log where object_type = 'authorization'),
  'authorization.granted:link,authorization.granted:link,authorization.granted:link,authorization.granted:link,authorization.revoked:44444444-4444-4444-4444-444444444444',
  'every authorization and revocation is audited, with the member who recorded it (none: the link)');

-- ---------------------------------------------------------------- authorization_in_force (superuser, FC2)
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'data_sharing', '{"lender_ids": [7]}'), (select g1 from ax),
  'a granted authorization naming the lender is in force');
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'data_sharing', '{"lender_ids": [8]}'), null, 'one for another lender does not count');
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'credit_pull', '{"pull_type": "soft"}'), null,
  'a hard-pull authorization does not stand in for a soft one');
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'credit_pull', '{"pull_type": "hard"}'), (select g2 from ax),
  'a hard-pull authorization covers a hard pull');
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'credit_pull', '{}'), null, 'a credit pull must name its pull type');
select is(private.authorization_in_force((select a from fx), (select cb from fx), 'data_sharing', '{"lender_ids": [7]}'), null, 'a revoked authorization does not count');
-- ruling FR25: a revocation withdraws every earlier grant of its kind. G0 is older than G1 and names lenders 7 and 8.
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select client_id, contact_id, kind, text_id, text_sha256, 'granted', '{"lender_ids": [7, 8]}', now() - interval '5 days'
  from authorizations where id = (select g1 from ax);
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'data_sharing', '{"lender_ids": [8]}'),
  (select max(id) from authorizations where scope = '{"lender_ids": [7, 8]}'), 'an older grant naming more lenders counts while nothing is revoked');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
do $$ begin perform authorization_revoke((select g1 from ax), 'Client withdrew consent'); end $$;
reset role;
select is(
  array[private.authorization_in_force((select a from fx), (select ca from fx), 'data_sharing', '{"lender_ids": [8]}'),
        private.authorization_in_force((select a from fx), (select ca from fx), 'data_sharing', '{"lender_ids": [7]}')],
  array[null, null]::bigint[], 'revoking the newest grant withdraws the older one too: its broader lender list does not come back (FR25)');
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select client_id, contact_id, kind, text_id, text_sha256, 'granted', '{"lender_ids": [7]}', now() + interval '1 minute'
  from authorizations where id = (select g1 from ax);
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'data_sharing', '{"lender_ids": [7]}'),
  (select max(id) from authorizations where kind = 'data_sharing'), 'a grant given after the revocation is in force');
-- Task 13: the older grant was withdrawn by that revocation, so it cannot be revoked again; a new revocation dated after the newest grant
-- would withdraw that grant too (FR25)
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select authorization_revoke((select max(id) from authorizations where scope = '{"lender_ids": [7, 8]}'), null)$$, '22023', null,
  'a grant a later revocation already withdrew cannot be revoked again (FR25)');
reset role;
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'data_sharing', '{"lender_ids": [7]}'),
  (select max(id) from authorizations where kind = 'data_sharing' and status = 'granted'), 'and the newest grant stays in force');

-- ---------------------------------------------------------------- attestation lock (owner M: a member fires the definer trigger)
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$update opportunities set custom = custom || '{"monthly_revenue_stated": 5000000}' where id = (select deal from fx)$$, 'CR021', null,
  'attested revenue cannot change without a new attestation');
select throws_ok($$update opportunities set custom = custom - 'monthly_revenue_stated' where id = (select deal from fx)$$, 'CR021', null,
  'removing an attested figure is a change too');
select lives_ok($$update opportunities set custom = custom || '{"industry": "Retail"}' where id = (select deal from fx)$$, 'other fields still change');
select lives_ok($$update opportunities set custom = custom || '{"annual_income_stated": 9500000}' where id = (select deal from fx)$$,
  'a figure the client did not attest still changes');
select lives_ok($$update opportunities set custom = custom || '{"monthly_revenue_stated": 5000000}' where id = (select deal2 from fx)$$,
  'the lock is per deal: another deal of the same contact has its own attestation');
-- a new attestation (the link writes it, then the deal, in one transaction: Task 11)
reset role;
insert into authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope)
  select client_id, contact_id, opportunity_id, kind, text_id, text_sha256, 'granted', '{"attested": {"monthly_revenue_stated": 5000000}}'
  from authorizations where id = (select g4 from ax);
update authorizations set captured_at = now() - interval '1 day' where id = (select max(id) from authorizations where kind = 'application');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$update opportunities set custom = custom || '{"monthly_revenue_stated": 5000000}' where id = (select deal from fx)$$,
  'the figures of the newest attestation pass');
select throws_ok($$update opportunities set custom = custom || '{"monthly_revenue_stated": 4000000}' where id = (select deal from fx)$$, 'CR021', null,
  'an older attestation''s figures do not');
-- FR25 on the deal: revoking the newest attestation withdraws the older one too, so nothing is locked any more
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
do $$ begin perform authorization_revoke((select max(id) from authorizations where kind = 'application' and status = 'granted'), null); end $$;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$update opportunities set custom = custom || '{"monthly_revenue_stated": 7000000}' where id = (select deal from fx)$$,
  'after the newest attestation is revoked, any revenue passes: the older attestation does not come back (FR25)');
reset role;
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'application', '{}'), null, 'and no application grant of the contact is in force');

-- ---------------------------------------------------------------- each grant names a text of its own kind, with that text's hash
select throws_ok($$insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status)
  select client_id, contact_id, 'fee_terms', text_id, text_sha256, 'granted' from authorizations where id = (select g1 from ax)$$, '23503', null,
  'a grant cannot name a text of another kind');
select throws_ok($$insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status)
  select client_id, contact_id, kind, text_id, sha256('other'::bytea), 'granted' from authorizations where id = (select g1 from ax)$$, '23503', null,
  'a grant cannot carry a hash other than its text''s');

-- ---------------------------------------------------------------- records outlive their contact and deal (owner M deletes them)
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
delete from contacts where id = (select cb from fx);
delete from opportunities where id = (select deal from fx);
select is((select count(*) from authorizations where (id = (select g3 from ax) and contact_id is null) or (id = (select g4 from ax) and opportunity_id is null)),
  2::bigint, 'an authorization survives the delete of its contact and of its deal');

-- ---------------------------------------------------------------- ruling FR26: authorizations are kept 5 years
-- as the client-purge job deletes a client: the database owner (EN101: no member deletes a client row)
reset role;
select throws_ok($$delete from clients where id = (select a from fx)$$, 'CR032', 'This client has authorizations that must be kept for 5 years.',
  'a client with an authorization under 5 years old cannot be deleted');
reset role;
select throws_ok($$delete from agencies where name = 'agency-1'$$, 'CR032', 'This client has authorizations that must be kept for 5 years.', 'nor can its agency');
insert into authorization_texts (client_id, kind, title, body, body_sha256) select c, 'e_records', 'E', 'E', sha256('E'::bytea) from fx;
insert into authorizations (client_id, kind, text_id, text_sha256, status)
  select client_id, kind, id, body_sha256, 'granted' from authorization_texts where client_id = (select c from fx);
select throws_ok($$delete from agencies where name = 'agency-2'$$, 'CR032', null, 'an agency whose client has a recent authorization cannot be deleted');
update agencies set is_demo = true where name = 'agency-2';
select lives_ok($$delete from agencies where name = 'agency-2'$$, 'a demo workspace goes with its authorizations (npm run demo:reset)');
update authorizations set captured_at = now() - interval '5 years 1 day' where client_id = (select a from fx);
select lives_ok($$delete from clients where id = (select a from fx)$$, 'once every authorization is over 5 years old, the client can be deleted');

-- ---------------------------------------------------------------- catalog
reset role;
select is((select array_agg(has_function_privilege(r, 'public.authorization_revoke(bigint, text)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, true, false], 'authorization_revoke is for authenticated only, not anon or the service role');
select is((select array_agg(has_function_privilege(r, f, 'execute'))
           from unnest(array['private.authorization_in_force(bigint, bigint, text, jsonb)', 'private.authorization_texts_version()', 'private.audit_authorizations()',
                             'private.lock_attested_figures()', 'private.authorizations_guard_client_delete()',
                             'private.authorizations_guard_agency_delete()']) f, unnest(array['anon', 'authenticated', 'service_role']) r),
  array_fill(false, array[18]), 'the authorization helpers and trigger functions are executable by no API role');
select is((select count(*) from pg_proc p
           where p.pronamespace = 'private'::regnamespace
             and p.proname in ('authorization_texts_version', 'audit_authorizations', 'lock_attested_figures', 'authorizations_guard_client_delete',
                               'authorizations_guard_agency_delete')
             and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']),
  5::bigint, 'the trigger functions are postgres-owned security definers with an empty search_path');

select * from finish();
rollback;
