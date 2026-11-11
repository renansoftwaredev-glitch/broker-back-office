begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(57);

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

-- Funding Task 36 (rulings FR58, FR59, FR60): the default client fee and Mark funded's fee rate, the pack_key freeze, and the vault access
-- log page. Fixtures (superuser; rolled back at the end). Agency 1 has client A (funding, Chicago time, back-dated a day), client B (pack b2b)
-- and client N (no pack yet, with a pipeline keyed business_funding); agency 2 has client C (funding). A's Business funding pipeline has
-- Closing (open) and Funded (won); five Term loan deals of contact cA sit at Closing, each with a submission to L1 "Example Capital (Demo)"
-- accepted and a stored funding confirmation. L1's agreement allows the client fee and states no commission rule.
-- M = owner of agency 1   D = admin of agency 1   S = staff (assigned to A, no grant)   G = staff (assigned to A, money grant)
-- M2 = owner of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.n, v.pack, 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A', 'funding'), ('agency-1', 'B', 'b2b'), ('agency-1', 'N', null), ('agency-2', 'C', 'funding')) v (an, n, pack)
    on v.an = a.name;
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, u.u::uuid from clients, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u)
  where name = 'A';
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
-- FX-0: the fee line is the fee the contact agreed to; cA agreed to 7.5% of the net disbursed (the default below plays no part)
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select id, 'fee_terms', 'Fee terms', 'Fee terms text', sha256(convert_to('Fee terms text', 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients where name = 'A';
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope)
  select t.client_id, k.id, 'fee_terms', t.id, t.body_sha256, 'granted', '{"fee_bp": 750, "fee_basis": "net_disbursed"}'
  from authorization_texts t join contacts k on k.client_id = t.client_id;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name in ('A', 'N');
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind
  from pipelines p, (values ('closing', 1, 'open'), ('funded', 2, 'won')) v (k, pos, kind);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select cl.id, p.id, s.id, c.id, v.n, '{"product": "Term loan"}'
  from (values ('A', 'Default deal'), ('A', 'Staff deal'), ('A', 'Grant deal'), ('A', 'Explicit deal'), ('A', 'Range deal'),
               ('N', 'N deal before'), ('N', 'N deal after')) v (cn, n)
  join clients cl on cl.name = v.cn
  join pipelines p on p.client_id = cl.id
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'closing'
  join contacts c on c.client_id = cl.id;
insert into lenders (client_id, name, class, status) select id, 'Example Capital (Demo)', 'term', 'active' from clients where name = 'A';
insert into lender_agreements (client_id, lender_id, extra_client_fee_allowed) select client_id, id, true from lenders;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'accepted', now() - interval '3 days', '{}'
  from opportunities o join lenders l on l.client_id = o.client_id;
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, 'funding_confirmation', 'funding-confirmation-1.pdf', 'application/pdf', 1, 'stored', 'staff', '2026-10-09',
         o.client_id || '/' || gen_random_uuid()
  from opportunities o join clients c on c.id = o.client_id and c.name = 'A';
-- a pack named funding for N to take (the real one's definition is not needed: N keeps its own Business funding pipeline)
insert into packs (key, version, archetype, name, definition)
  values ('funding', 9999, 'b2b', 'Funding (test)', '{"pipelines": [], "fields": [], "tags": [], "segments": []}');

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'N') as n,
  (select id from lenders where name = 'Example Capital (Demo)') as l1,
  (select id from opportunities where name = 'Default deal') as default_deal,
  (select id from opportunities where name = 'Staff deal') as staff_deal,
  (select id from opportunities where name = 'Grant deal') as grant_deal,
  (select id from opportunities where name = 'Explicit deal') as explicit_deal,
  (select id from opportunities where name = 'Range deal') as range_deal,
  (select id from opportunities where name = 'N deal before') as n_before,
  (select id from opportunities where name = 'N deal after') as n_after,
  (select s.id from pipeline_stages s join clients c on c.id = s.client_id where c.name = 'N' and s.key = 'funded') as n_funded;
grant select on fx to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on function pg_temp.as(uuid, text) to authenticated;

-- the fee rate of a deal's fee line, whoever reads (owned by the superuser, so row-level security does not hide it)
create temp view fee_rates as select opportunity_id, rate_bp from deal_fees;
grant select on fee_rates to authenticated;

-- ---------------------------------------------------------------- catalog

select is(
  (select array_agg(array[has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'), p.prosecdef,
                          p.proconfig @> array['search_path=""']]::text order by p.proname)
   from pg_proc p
   where p.oid in ('public.client_fee_default_set(bigint, int)'::regprocedure, 'public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int)'::regprocedure)),
  array_fill('{f,t,t,t}'::text, array[2]),
  'client_fee_default_set and deal_mark_funded are security definer with an empty search_path, for members only');
select is(to_regprocedure('public.deal_mark_funded(bigint, bigint, date, bigint, bigint)'), null,
  'deal_mark_funded has one signature: the fee rate is an optional last argument');
select is(
  (select array[has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'),
                has_function_privilege('service_role', p.oid, 'execute'), p.prosecdef, p.proconfig @> array['search_path=""']]
   from pg_proc p where p.oid = 'private.pack_key_freeze()'::regprocedure),
  array[false, false, false, true, true], 'the pack_key freeze is a definer no API role may call');
select is(
  (select pg_get_triggerdef(t.oid) from pg_trigger t where t.tgrelid = 'public.clients'::regclass and t.tgname = 'pack_key_freeze'),
  'CREATE TRIGGER pack_key_freeze BEFORE UPDATE OF pack_key ON public.clients FOR EACH ROW EXECUTE FUNCTION private.pack_key_freeze()',
  'the freeze covers every update of pack_key');
select is(
  (select array[has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'), p.prosecdef,
                p.proconfig @> array['search_path=""']]
   from pg_proc p where p.oid = 'public.vault_access_page(bigint, int, int)'::regprocedure),
  array[false, true, false, true], 'vault_access_page is a member invoker with an empty search_path: it reads only what the caller may read');

-- ---------------------------------------------------------------- FR59, FX-0: Mark funded makes the agreed fee, never the default

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is((deal_mark_funded((select default_deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee'), 'created',
  'with no default set, Mark funded makes the fee line ...');
select is((select rate_bp from fee_rates where opportunity_id = (select default_deal from fx)), 750, '... at the agreed 7.5%, never 10% (FX-0)');

select lives_ok($$select client_fee_default_set((select a from fx), 1250)$$, 'an owner sets the client''s default fee to 12.5%');
select is((select fee_bp from client_fee_defaults where client_id = (select a from fx)), 1250, 'the default is stored in basis points');
select is((select array[action, before::text, after::text, client_id::text, object_type, actor_user_id::text] from audit_log order by id desc limit 1),
  array['money.client_fee_defaults.insert', null, '{"fee_bp": 1250}', (select a from fx)::text, 'client_fee_defaults', '11111111-1111-1111-1111-111111111111'],
  'setting the default is audited, with the caller');
select pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2');
select lives_ok($$select client_fee_default_set((select a from fx), 1200)$$, 'an admin changes it to 12%');
select is((select array[action, before::text, after::text, actor_user_id::text] from audit_log order by id desc limit 1),
  array['money.client_fee_defaults.update', '{"fee_bp": 1250}', '{"fee_bp": 1200}', '55555555-5555-5555-5555-555555555555'],
  'the change is audited, before and after');
select lives_ok($$select client_fee_default_set((select a from fx), 1200)$$, 'saving the same rate works ...');
select is((select count(*) from audit_log where action like 'money.client_fee_defaults.%'), 2::bigint, '... and writes no audit row');

-- staff without the money grant: the agreed fee applies; no rate of their own, no default, no row read
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select throws_ok($$select deal_mark_funded((select staff_deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000, 500)$$, '42501', 'client not found',
  'staff without the money grant cannot pass a fee rate');
select is((deal_mark_funded((select staff_deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee'), 'created',
  'staff without the money grant mark a deal funded ...');
select is((select rate_bp from fee_rates where opportunity_id = (select staff_deal from fx)), 750, '... and its fee line is the agreed fee, not the default');
select throws_ok($$select client_fee_default_set((select a from fx), 900)$$, 'CR007', null, 'staff without the money grant cannot set the default');
-- FX-0 fix round 1 (M3): the fee lives in deal_fees (and in the fee consent the client reads); the money rule keeps the lines from them
select is((select count(*) from deal_fees), 0::bigint, 'staff without the money grant read no fee line (money rule)');

-- staff with the money grant: the agreed rate typed at Mark funded, but the default stays the owners' and admins'
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select is((select fee_bp from client_fee_defaults), 1200, 'staff with the money grant read the default');
select throws_ok($$select client_fee_default_set((select a from fx), 900)$$, 'CR007', null, 'staff with the money grant cannot set the default either');
select is((deal_mark_funded((select grant_deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000, 750) ->> 'fee'), 'created',
  'staff with the money grant mark funded at the agreed rate ...');
select is((select rate_bp from fee_rates where opportunity_id = (select grant_deal from fx)), 750, '... and the fee line is made at 7.5%');
-- fix round 1, I1: the rate chosen at Mark funded is audited when the fee line is made, with the caller
reset role;
select is(
  (select array[g.action, g.after ->> 'rate_bp', g.after ->> 'base_cents', g.after ->> 'status', g.actor_user_id::text, (g.before is null)::text]
   from audit_log g join deal_fees f on f.id::text = g.object_id
   where g.action = 'money.deal_fees.insert' and f.opportunity_id = (select grant_deal from fx)),
  array['money.deal_fees.insert', '750', '5000000', 'to_invoice', '66666666-6666-6666-6666-666666666666', 'true'],
  'I1: the fee line Mark funded makes is audited at creation: its rate, base and status, and the caller who chose the rate');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select throws_ok($$insert into client_fee_defaults (client_id, fee_bp) select a, 100 from fx$$, '42501', null, 'no member writes the default directly ...');
select throws_ok($$update client_fee_defaults set fee_bp = 100$$, '42501', null, '... nor changes it');

-- an explicit rate, the range, the pack and the reach
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select throws_ok($$select deal_mark_funded((select explicit_deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000, 0)$$, 'CR039', null,
  'an owner cannot mark a deal funded at a rate the client did not agree to (FX-0) ...');
select is((select count(*) from fee_rates where opportunity_id = (select explicit_deal from fx)), 0::bigint, '... and no fee line is made');
select throws_ok($$select deal_mark_funded((select range_deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000, 5001)$$, '22023',
  'Enter a client fee from 0 to 50 percent.', 'a rate above 50% is refused at Mark funded ...');
select throws_ok($$select deal_mark_funded((select range_deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000, -1)$$, '22023', null,
  '... and so is a negative one');
select is((select status from opportunities where id = (select range_deal from fx)), 'open', 'a refused rate leaves the deal open');
select throws_ok($$select client_fee_default_set((select a from fx), 5001)$$, '22023', 'Enter a client fee from 0 to 50 percent.', 'a default above 50% is refused ...');
select throws_ok($$select client_fee_default_set((select a from fx), null)$$, '22023', null, '... and so is none');
select throws_ok($$select client_fee_default_set((select b from fx), 1000)$$, '22023', 'The default client fee is for funding clients.',
  'a client on another pack gets no default');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select client_fee_default_set((select a from fx), 1000)$$, '42501', 'client not found', 'an owner without MFA is refused');
select pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2');
select throws_ok($$select client_fee_default_set((select a from fx), 1000)$$, '42501', 'client not found', 'another agency''s owner is refused as not found');
select is((select count(*) from client_fee_defaults), 0::bigint, 'another agency reads no default');
reset role;
select is((select fee_bp from client_fee_defaults where client_id = (select a from fx)), 1200, 'every refused call left the default at 12%');

-- ---------------------------------------------------------------- FR60: pack_key is frozen on the funding pack

-- QF-3 SA5: members cannot write a client's pack at all now (no column grant); the freeze still holds for every other writer
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select throws_ok($$update clients set pack_key = 'b2b' where id = (select a from fx)$$, '42501', null, 'an owner cannot move a funding client to another pack ...');
select throws_ok($$update clients set pack_key = null where id = (select a from fx)$$, '42501', null, '... nor take its pack away');
reset role;
select throws_ok($$update clients set pack_key = 'b2b' where id = (select a from fx)$$, 'CR035',
  'This client''s pack cannot change once it is the funding or credit repair pack.', 'the freeze refuses a move away from funding to anyone else');
select lives_ok($$update clients set name = 'A', pack_key = 'funding' where id = (select a from fx)$$, 'saving the client with its own pack passes');
select pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2');
select throws_ok($$update clients set pack_key = 'credit-repair' where id = (select a from fx)$$, '42501', null, 'an admin cannot change it either');
reset role;
set local role service_role;
select throws_ok($$update clients set pack_key = 'b2b' where id = (select a from fx)$$, 'CR035', null, 'nor can the service role');
reset role;
update clients set pack_key = 'credit-repair' where name = 'B';
select throws_ok($$update clients set pack_key = 'b2b' where name = 'B'$$, 'CR035', null, 'a credit repair client keeps its pack too');

-- a client with no pack keys a pipeline business_funding (Settings or the GHL import), then takes the funding pack: the rules hold from then
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$update opportunities set status = 'won', stage_id = (select n_funded from fx) where id = (select n_before from fx)$$,
  'before N is on the funding pack, its Business funding deal is won by a plain move');
select lives_ok($$select apply_pack((select n from fx), 'funding', 9999)$$, 'apply_pack gives N its first pack, the funding pack');
select is((select pack_key from clients where id = (select n from fx)), 'funding', 'N is on the funding pack');
select throws_ok($$update opportunities set status = 'won', stage_id = (select n_funded from fx) where id = (select n_after from fx)$$, 'CR024',
  'Use Mark funded to close a funding deal.', 'from then on its existing Business funding pipeline is under the funding rules (CR024)');
select lives_ok($$select apply_pack((select n from fx), 'funding', 9999)$$, 'applying the same pack again still works');
reset role;
set local role service_role;
select throws_ok($$update clients set pack_key = null where id = (select n from fx)$$, 'CR035', null, 'and N''s pack is now frozen');
reset role;
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');

-- ---------------------------------------------------------------- FR58: the vault access log, a page at a time

-- A's vault: bank statements 1, 4 and 1 again (files are numbered per deal or contact: the default deal's statements and the contact's own),
-- tax return 2, and the contact's SSN; and its log, oldest first: an owner opens bank statement 4, staff is refused the tax return, the link
-- downloads the contact's bank statement 1, an item no longer on file is disposed of, the owner reveals the SSN.
reset role;
insert into vault_documents (client_id, opportunity_id, contact_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select a, v.deal, v.contact, v.class, v.name, 'application/pdf', 1, 'stored', 'staff', '2026-10-09', a || '/' || gen_random_uuid()
  from fx, (values ((select default_deal from fx), null, 'bank_statement', 'bank-statement-1.pdf'),
                   ((select default_deal from fx), null, 'bank_statement', 'bank-statement-4.pdf'),
                   ((select default_deal from fx), null, 'tax_return', 'tax-return-2.pdf'),
                   (null, (select id from contacts where first_name = 'cA'), 'bank_statement', 'bank-statement-1.pdf')) v (deal, contact, class, name);
insert into vault_values (client_id, contact_id, kind, last4) select a, (select id from contacts where first_name = 'cA'), 'ssn', '1234' from fx;
create temp table items as
select
  (select id from vault_documents where file_name = 'bank-statement-4.pdf') as statement4,
  (select id from vault_documents where file_name = 'bank-statement-1.pdf' and opportunity_id is null) as contact_statement,
  (select id from vault_documents where file_name = 'tax-return-2.pdf') as tax,
  (select id from vault_values where kind = 'ssn') as ssn;
grant select on items to authenticated;
insert into vault_access_log (client_id, user_id, item_kind, item_id, action, reason, reason_text, refusal, created_at)
  select a, v.u::uuid, v.kind, v.item, v.action, v.reason, v.reason_text, v.refusal, now() - v.ago * interval '1 minute'
  from fx, items, lateral (values
    ('11111111-1111-1111-1111-111111111111', 'document', items.statement4, 'download', 'review', null, null, 5),
    ('44444444-4444-4444-4444-444444444444', 'document', items.tax, 'failed_attempt', null, null, 'NO_ACCESS', 4),
    (null, 'document', items.contact_statement, 'download', null, null, null, 3),
    (null, 'document', 999999999, 'dispose', null, null, null, 2),
    ('11111111-1111-1111-1111-111111111111', 'value', items.ssn, 'reveal', 'other', 'Client asked by phone', null, 1)) v (u, kind, item, action, reason, reason_text, refusal, ago);

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is(
  (select array_agg(array[action, coalesce(item_class, 'gone'), coalesce(item_number::text, '-'), coalesce(user_id::text, 'no user'),
                          coalesce(reason, '-'), coalesce(reason_text, '-'), coalesce(refusal, '-'), coalesce(deal_name, '-'), coalesce(contact_name, '-')])
   from vault_access_page((select a from fx), 0, 50)),
  array[array['reveal', 'ssn', '1', '11111111-1111-1111-1111-111111111111', 'other', 'Client asked by phone', '-', '-', 'cA'],
        array['dispose', 'gone', '-', 'no user', '-', '-', '-', '-', '-'],
        array['download', 'bank_statement', '1', 'no user', '-', '-', '-', '-', 'cA'],
        array['failed_attempt', 'tax_return', '2', '44444444-4444-4444-4444-444444444444', '-', '-', 'NO_ACCESS', 'Default deal', '-'],
        array['download', 'bank_statement', '4', '11111111-1111-1111-1111-111111111111', 'review', '-', '-', 'Default deal', '-']],
  'an owner reads the log newest first: each document by its class and its file''s number, a value by its kind and its place, never a file name');
select is((select array_agg(action) from vault_access_page((select a from fx), 1, 2)), array['dispose', 'download'], 'a page starts at its offset and holds its limit');
select is((select count(*) from vault_access_page((select a from fx), 0, 1000)), 5::bigint, 'a page never holds more than the log');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select is((select count(*) from vault_access_page((select a from fx), 0, 50)), 0::bigint, 'staff read none of it (the log''s own policy)');
select pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2');
select is((select count(*) from vault_access_page((select a from fx), 0, 50)), 0::bigint, 'nor does another agency');
reset role;

-- fix round 1, I1: every fee line made here has its audit row (four Mark funded calls made one each)
select is((select count(*) from audit_log where action = 'money.deal_fees.insert'), (select count(*) from deal_fees), 'every fee line is audited at creation');

select * from finish();
rollback;
