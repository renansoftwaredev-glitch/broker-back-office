begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(169);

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

-- Fees, commissions and deal_mark_funded (Funding Task 26; carries 1-8: FR4 commission-rule audit, FR46b/FR47 accepted before funded).
-- Fixtures (superuser; rolled back at the end). Agency 1 has client A (funding, Chicago time, back-dated a day); agency 2 has client C.
-- A's pipelines: Business funding (closing; funded and funded2, both won), Personal funding (closing, funded) and Sales (new; won). A's
-- deals, all at Closing in Business funding for contact cA:
--   deal          Term loan, submission to L1 accepted            no_rule_deal  Equipment, submission to L2 accepted
--   sba_deal      SBA (sba_deal), submission to L1 accepted        offer_deal    Term loan, submission to L1 at Offer only
--   card_deal     Business credit card, submission to L1 accepted  unsubmitted   Term loan, no submission (a direct deal)
--   greenbox_deal Merchant cash advance, submission to LB accepted sales_deal    in Sales, at New
-- and, for the rules a mutant could drop (fix round 1, m7), each Term loan:
--   direct_sba    sba_deal flag, no submission                     flagged_card  card_product flag, submission to L1 accepted (owned by S)
--   flagged_sba   sba_deal flag, submission to L1 accepted          second_position  1 position on file, submission to L1 accepted
--   split_deal    submission to L3 accepted                        ended_deal    submission to L4 accepted
-- A's lenders: L1 "Example Capital (Demo)" (agreement: clawback 90 days, renewal check 120 days, extra fee allowed; rules: Term loan
-- 3% of the funded amount paid in 31 days, Term loan in the 2nd position 4% of the funded amount paid in 31 days, any product 1% of net
-- disbursed paid in 10 days), LB "Greenbox Capital (Demo)" (agreement bars an extra client fee; rule: Merchant cash advance 10% of net
-- disbursed, payout days not stated), L2 "Sample Funding (Demo)" (agreement stating nothing, no rule), L3 "Two Terms Capital (Demo)" (two
-- active agreements: one bars the extra fee, one allows it), L4 "Ended Terms Capital (Demo)" (one ended agreement that barred it). Every
-- deal but deal has a stored funding confirmation; deal has only an unfinished one.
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
  select a.id, v.n, 'funding', 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, u.u::uuid from clients, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u)
  where name = 'A';
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
-- FX-0: a fee line is the fee the contact agreed to; cA agreed to 10% of the net disbursed (over 5 years ago, so the client delete at the
-- end is not held by FR26)
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select id, 'fee_terms', 'Fee terms', 'Fee terms text', sha256(convert_to('Fee terms text', 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients where name = 'A';
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select t.client_id, k.id, 'fee_terms', t.id, t.body_sha256, 'granted', '{"fee_bp": 1000, "fee_basis": "net_disbursed"}', now() - interval '6 years'
  from authorization_texts t join contacts k on k.client_id = t.client_id;
insert into pipelines (client_id, key, name)
  select cl.id, v.k, v.n from clients cl
  join (values ('A', 'business_funding', 'Business funding'), ('A', 'personal_funding', 'Personal funding'), ('A', 'sales', 'Sales'),
               ('C', 'business_funding', 'Business funding')) v (cn, k, n) on v.cn = cl.name;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind
  from pipelines p
  join (values ('business_funding', 'closing', 1, 'open'), ('business_funding', 'funded', 2, 'won'), ('business_funding', 'funded2', 3, 'won'),
               ('personal_funding', 'closing', 1, 'open'), ('personal_funding', 'funded', 2, 'won'),
               ('sales', 'new', 1, 'open'), ('sales', 'won', 2, 'won')) v (pk, k, pos, kind) on v.pk = p.key;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select cl.id, p.id, s.id, c.id, v.n, v.custom::jsonb
  from (values ('A', 'business_funding', 'closing', 'Bakery term loan', '{"product": "Term loan"}'),
               ('A', 'business_funding', 'closing', 'Bakery SBA loan', '{"product": "SBA", "sba_deal": true}'),
               ('A', 'business_funding', 'closing', 'Bakery card', '{"product": "Business credit card"}'),
               ('A', 'business_funding', 'closing', 'Bakery direct loan', '{"product": "Term loan"}'),
               ('A', 'business_funding', 'closing', 'Bakery advance', '{"product": "Merchant cash advance"}'),
               ('A', 'business_funding', 'closing', 'Bakery equipment', '{"product": "Equipment"}'),
               ('A', 'business_funding', 'closing', 'Bakery offer', '{"product": "Term loan"}'),
               ('A', 'business_funding', 'closing', 'Bakery direct SBA', '{"product": "Term loan", "sba_deal": true}'),
               ('A', 'business_funding', 'closing', 'Bakery flagged card', '{"product": "Term loan", "card_product": true}'),
               ('A', 'business_funding', 'closing', 'Bakery flagged SBA', '{"product": "Term loan", "sba_deal": true}'),
               ('A', 'business_funding', 'closing', 'Bakery second position', '{"product": "Term loan", "positions": 1}'),
               ('A', 'business_funding', 'closing', 'Bakery split', '{"product": "Term loan"}'),
               ('A', 'business_funding', 'closing', 'Bakery ended', '{"product": "Term loan"}'),
               ('A', 'sales', 'new', 'Sales deal', '{}'),
               ('C', 'business_funding', 'closing', 'C deal', '{"product": "Term loan"}')) v (cn, pk, sk, n, custom)
  join clients cl on cl.name = v.cn
  join pipelines p on p.client_id = cl.id and p.key = v.pk
  join pipeline_stages s on s.pipeline_id = p.id and s.key = v.sk
  join contacts c on c.client_id = cl.id;
update opportunities set owner_user_id = '44444444-4444-4444-4444-444444444444' where name = 'Bakery flagged card';
insert into lenders (client_id, name, class, status)
  select cl.id, v.n, v.class, 'active'
  from clients cl
  join (values ('A', 'Example Capital (Demo)', 'term'), ('A', 'Greenbox Capital (Demo)', 'mca'), ('A', 'Sample Funding (Demo)', 'equipment'),
               ('A', 'Two Terms Capital (Demo)', 'term'), ('A', 'Ended Terms Capital (Demo)', 'term'),
               ('C', 'Lender C (Demo)', 'term')) v (cn, n, class) on v.cn = cl.name;
insert into lender_agreements (client_id, lender_id, extra_client_fee_allowed, status)
  select l.client_id, l.id, v.fee, v.status
  from lenders l
  join (values ('Two Terms Capital (Demo)', false, 'active'), ('Two Terms Capital (Demo)', true, 'active'), ('Ended Terms Capital (Demo)', false, 'ended'))
    v (n, fee, status) on v.n = l.name;
insert into lender_agreements (client_id, lender_id, clawback_days, renewal_check_days, extra_client_fee_allowed)
  select l.client_id, l.id, v.cb, v.rc, v.fee
  from lenders l
  join (values ('Example Capital (Demo)', 90, 120, true), ('Greenbox Capital (Demo)', null, null, false), ('Sample Funding (Demo)', null, null, null),
               ('Lender C (Demo)', null, null, null)) v (n, cb, rc, fee) on v.n = l.name;
insert into lender_commission_rules (client_id, agreement_id, product, rate_bp, basis, payout_days)
  select a.client_id, a.id, v.product, v.rate, v.basis, v.days
  from lender_agreements a
  join lenders l on l.id = a.lender_id
  join (values ('Example Capital (Demo)', 'Term loan', 300, 'funded_amount', 31), ('Example Capital (Demo)', null, 100, 'net_disbursed', 10),
               ('Greenbox Capital (Demo)', 'Merchant cash advance', 1000, 'net_disbursed', null)) v (n, product, rate, basis, days) on v.n = l.name;
insert into lender_commission_rules (client_id, agreement_id, product, position, rate_bp, basis, payout_days)
  select a.client_id, a.id, 'Term loan', 2, 400, 'funded_amount', 31
  from lender_agreements a join lenders l on l.id = a.lender_id where l.name = 'Example Capital (Demo)';
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, v.product, v.status, now() - interval '3 days', '{}'
  from (values ('Bakery term loan', 'Example Capital (Demo)', 'Term loan', 'accepted'), ('Bakery SBA loan', 'Example Capital (Demo)', 'SBA', 'accepted'),
               ('Bakery card', 'Example Capital (Demo)', 'Business credit card', 'accepted'),
               ('Bakery advance', 'Greenbox Capital (Demo)', 'Merchant cash advance', 'accepted'),
               ('Bakery equipment', 'Sample Funding (Demo)', 'Equipment', 'accepted'), ('Bakery offer', 'Example Capital (Demo)', 'Term loan', 'offer'),
               ('Bakery flagged card', 'Example Capital (Demo)', 'Term loan', 'accepted'), ('Bakery flagged SBA', 'Example Capital (Demo)', 'Term loan', 'accepted'),
               ('Bakery second position', 'Example Capital (Demo)', 'Term loan', 'accepted'),
               ('Bakery split', 'Two Terms Capital (Demo)', 'Term loan', 'accepted'), ('Bakery ended', 'Ended Terms Capital (Demo)', 'Term loan', 'accepted'))
         v (deal, lender, product, status)
  join opportunities o on o.name = v.deal
  join lenders l on l.client_id = o.client_id and l.name = v.lender;
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, 'funding_confirmation', 'funding-confirmation-1.pdf', 'application/pdf', 1,
         case o.name when 'Bakery term loan' then 'pending' else 'stored' end, 'staff', '2026-10-09', o.client_id || '/' || gen_random_uuid()
  from opportunities o where o.name like 'Bakery %' or o.name = 'C deal';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from contacts where first_name = 'cA') as ca,
  (select id from opportunities where name = 'Bakery term loan') as deal,
  (select id from opportunities where name = 'Bakery SBA loan') as sba_deal,
  (select id from opportunities where name = 'Bakery card') as card_deal,
  (select id from opportunities where name = 'Bakery direct loan') as unsubmitted,
  (select id from opportunities where name = 'Bakery advance') as greenbox_deal,
  (select id from opportunities where name = 'Bakery equipment') as no_rule_deal,
  (select id from opportunities where name = 'Bakery offer') as offer_deal,
  (select id from opportunities where name = 'Sales deal') as sales_deal,
  (select id from opportunities where name = 'C deal') as deal_c,
  (select id from opportunities where name = 'Bakery direct SBA') as direct_sba,
  (select id from opportunities where name = 'Bakery flagged card') as flagged_card,
  (select id from opportunities where name = 'Bakery flagged SBA') as flagged_sba,
  (select id from opportunities where name = 'Bakery second position') as second_position,
  (select id from opportunities where name = 'Bakery split') as split_deal,
  (select id from opportunities where name = 'Bakery ended') as ended_deal,
  (select id from lenders where name = 'Two Terms Capital (Demo)') as l3,
  (select id from lenders where name = 'Ended Terms Capital (Demo)') as l4,
  (select id from lenders where name = 'Example Capital (Demo)') as l1,
  (select id from lenders where name = 'Greenbox Capital (Demo)') as lb,
  (select id from lenders where name = 'Sample Funding (Demo)') as l2,
  (select id from lenders where name = 'Lender C (Demo)') as lc,
  (select a.id from lender_agreements a join lenders l on l.id = a.lender_id where l.name = 'Example Capital (Demo)') as agr1,
  (select a.id from lender_agreements a join lenders l on l.id = a.lender_id where l.name = 'Greenbox Capital (Demo)') as agrb,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients cl on cl.id = p.client_id
   where cl.name = 'A' and p.key = 'business_funding' and s.key = 'funded') as funded,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients cl on cl.id = p.client_id
   where cl.name = 'A' and p.key = 'business_funding' and s.key = 'funded2') as funded2,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients cl on cl.id = p.client_id
   where cl.name = 'A' and p.key = 'business_funding' and s.key = 'closing') as closing,
  (select p.id from pipelines p join clients cl on cl.id = p.client_id where cl.name = 'A' and p.key = 'business_funding') as bf_pipeline,
  (select p.id from pipelines p join clients cl on cl.id = p.client_id where cl.name = 'A' and p.key = 'personal_funding') as pf_pipeline,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients cl on cl.id = p.client_id
   where cl.name = 'A' and p.key = 'personal_funding' and s.key = 'funded') as pf_funded,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients cl on cl.id = p.client_id
   where cl.name = 'A' and p.key = 'sales' and s.key = 'won') as sales_won,
  -- FC2: computed here, as the superuser. Funded 2026-10-09: L1's payout is due 31 days later (2026-11-09) and late 5 business days
  -- after that, skipping Veterans Day (Wednesday, November 11); the clawback window ends 90 days after funding, the renewal check is
  -- 120 days after. Tasks are due at 17:00 in Chicago.
  private.add_business_days('2026-11-09', 5) as late_on,
  ('2026-11-17'::date + time '17:00') at time zone 'America/Chicago' as late_due,
  ('2027-01-07'::date + time '17:00') at time zone 'America/Chicago' as clawback_due,
  ('2027-02-06'::date + time '17:00') at time zone 'America/Chicago' as renewal_due,
  ((now() at time zone 'America/Chicago')::date + time '17:00') at time zone 'America/Chicago' as today_due,
  ((now() at time zone 'America/Chicago')::date + 1) as tomorrow;
grant select on fx to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on function pg_temp.as(uuid, text) to authenticated;

-- every fee and commission, whoever reads (owned by the superuser, so row-level security does not hide the ids the refusals use)
create temp view fees_all as select id, opportunity_id from deal_fees;
create temp view commissions_all as select id, opportunity_id, late_task_id from commissions;
grant select on fees_all, commissions_all to authenticated;

-- ---------------------------------------------------------------- catalog

select is(
  (select array_agg(array[has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'), p.prosecdef,
                          p.proconfig @> array['search_path=""']]::text order by p.proname)
   from pg_proc p
   where p.oid in ('public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int)'::regprocedure, 'public.commission_record(bigint, bigint, date)'::regprocedure,
                   'public.commission_clawback(bigint, bigint, date, text)'::regprocedure, 'public.commission_returned(bigint, bigint, date)'::regprocedure,
                   'public.fee_update(bigint, int, text, text, date, date, bigint)'::regprocedure)),
  array_fill('{f,t,t,t}'::text, array[5]),
  'the five money functions are security definer with an empty search_path, for members only');
select is(
  (select array_agg(array[has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'),
                          has_function_privilege('service_role', p.oid, 'execute'), p.prosecdef, p.proconfig @> array['search_path=""']]::text
                    order by p.proname)
   from pg_proc p
   where p.pronamespace = 'private'::regnamespace and p.proname in ('funding_won_guard', 'audit_money', 'deal_fees_guard', 'require_money', 'funding_pipeline_key_guard')),
  array_fill('{f,f,f,t,t}'::text, array[5]),
  'the guards, the audit trigger, the fee status trigger and the money check are definers no API role may call');
select is(
  (select array[has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'),
                has_function_privilege('service_role', p.oid, 'execute')]
   from pg_proc p where p.oid = 'private.deal_task(bigint, bigint, text, date)'::regprocedure),
  array[false, false, false], 'the task helper deal_mark_funded calls is closed to every API role');
select is(
  (select pg_get_triggerdef(t.oid) from pg_trigger t where t.tgrelid = 'public.opportunities'::regclass and t.tgname = 'funding_won_guard'),
  'CREATE TRIGGER funding_won_guard BEFORE INSERT OR UPDATE OF status, stage_id ON public.opportunities FOR EACH ROW EXECUTE FUNCTION private.funding_won_guard()',
  'the won-stage guard covers inserts and moves');

-- ---------------------------------------------------------------- the won-stage guard (CR024)

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');

select throws_ok($$update opportunities set status = 'won', stage_id = (select funded from fx) where id = (select deal from fx)$$, 'CR024', null,
  'a funding deal cannot be won by a plain move');
select throws_ok($$insert into opportunities (client_id, pipeline_id, stage_id, name, status) select a, bf_pipeline, funded, 'x', 'won' from fx$$, 'CR024', null,
  'a funding deal cannot be inserted already won');
select throws_ok($$insert into opportunities (client_id, pipeline_id, stage_id, name, status) select a, pf_pipeline, pf_funded, 'x', 'won' from fx$$, 'CR024', null,
  'a personal funding deal cannot be inserted already won');
select throws_ok($$select move_opportunity((select deal from fx), (select funded from fx))$$, 'CR024', 'Use Mark funded to close a funding deal.',
  'the board''s move to Funded is refused with CR024');
select lives_ok($$update opportunities set status = 'won', stage_id = (select sales_won from fx) where id = (select sales_deal from fx)$$,
  'a deal in another pipeline is won by a plain move');
-- m3: a won stage counts whatever the status says
select throws_ok($$update opportunities set stage_id = (select funded from fx) where id = (select offer_deal from fx)$$, 'CR024', null,
  'a funding deal cannot be moved to Funded while it stays open either');
select throws_ok($$insert into opportunities (client_id, pipeline_id, stage_id, name) select a, bf_pipeline, funded, 'x' from fx$$, 'CR024', null,
  'nor inserted at Funded as open');
-- m4: the guard finds funding deals by their pipeline's key, so the key is fixed
select throws_ok($$update pipelines set key = 'bf_x' where id = (select bf_pipeline from fx)$$, '42501', 'The key of a funding pipeline cannot change.',
  'a funding pipeline keeps its key');
select throws_ok($$update pipelines set key = 'business_funding' where client_id = (select a from fx) and key = 'sales'$$, '42501', null,
  'no other pipeline takes a funding key');
select lives_ok($$update pipelines set key = 'sales', name = 'Sales pipeline' where client_id = (select a from fx) and key = 'sales'$$,
  'a pipeline saved with its own key passes');
reset role;
set local role service_role;
select throws_ok($$insert into opportunities (client_id, pipeline_id, stage_id, name, status) select a, bf_pipeline, funded, 'x', 'won' from fx$$, 'CR024', null,
  'the service role cannot insert a won funding deal either');
reset role;

-- final review I1: the rules hold for clients on the funding pack only. Any client may key a pipeline business_funding or personal_funding
-- (Settings names a pipeline "Business funding"; the GHL import keys it from its name). Client B (pack b2b, agency 1) has such a pipeline
-- and a deal in it; it is removed again after these tests, so nothing below counts it.
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select agency_id, 'B', 'b2b', 'America/Chicago', now() - interval '1 day' from clients where name = 'A';
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into pipelines (client_id, key, name)
  select id, v.k, v.n from clients, (values ('business_funding', 'Business funding'), ('sales', 'Sales')) v (k, n) where name = 'B';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind
  from pipelines p join clients cl on cl.id = p.client_id and cl.name = 'B', (values ('closing', 1, 'open'), ('funded', 2, 'won')) v (k, pos, kind)
  where p.key = 'business_funding';
insert into opportunities (client_id, pipeline_id, stage_id, name)
  select p.client_id, p.id, s.id, 'B deal'
  from pipelines p join clients cl on cl.id = p.client_id and cl.name = 'B' join pipeline_stages s on s.pipeline_id = p.id and s.key = 'closing';
create temp table fb as
select
  (select id from clients where name = 'B') as b,
  (select id from opportunities where name = 'B deal') as deal,
  (select s.id from pipeline_stages s join clients cl on cl.id = s.client_id where cl.name = 'B' and s.key = 'funded') as funded,
  (select p.id from pipelines p join clients cl on cl.id = p.client_id where cl.name = 'B' and p.key = 'business_funding') as pipeline,
  (select p.id from pipelines p join clients cl on cl.id = p.client_id where cl.name = 'B' and p.key = 'sales') as sales;
grant select on fb to authenticated;

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select throws_ok($$select deal_mark_funded((select deal from fb), (select l1 from fx), '2026-10-09', 5000000, 5000000)$$, '22023',
  'Mark funded is for deals in a funding pipeline.', 'I1: Mark funded refuses a deal of a client on another pack, whatever its pipeline''s key');
select lives_ok($$update opportunities set status = 'won', stage_id = (select funded from fb) where id = (select deal from fb)$$,
  'I1: a b2b client''s Business funding deal is won by a plain move ...');
select lives_ok($$insert into opportunities (client_id, pipeline_id, stage_id, name, status) select b, pipeline, funded, 'B won', 'won' from fb$$,
  '... and inserted already won (a GHL import of a won deal)');
select lives_ok($$update pipelines set key = 'business_funding_old' where id = (select pipeline from fb)$$, 'I1: its pipeline''s key can change ...');
select lives_ok($$update pipelines set key = 'personal_funding' where id = (select sales from fb)$$, '... and another of its pipelines may take a funding key');
select throws_ok($$update pipelines set key = 'bf_x' where id = (select bf_pipeline from fx)$$, '42501', 'The key of a funding pipeline cannot change.',
  'the funding client''s pipeline still keeps its key');
reset role;
delete from clients where id = (select b from fb);

-- ---------------------------------------------------------------- deal_mark_funded: refusals

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');

select throws_ok($$select deal_mark_funded((select offer_deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000)$$, '22023',
  'Record the client''s choice first: Mark funded opens once the client has chosen this lender''s offer.',
  'a submission at Offer with no choice is not enough: the client''s choice comes first (F2-H: the choice alone opens it)');
select throws_ok($$select deal_mark_funded((select deal from fx), (select l2 from fx), '2026-10-09', 5000000, 5000000)$$, '22023',
  'Record the client''s choice first: Mark funded opens once the client has chosen this lender''s offer.',
  'a submitted deal is funded only by the lender that accepted it');
select throws_ok($$select deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 5000000, 4850000)$$, 'CR025', null,
  'Mark funded needs the funding confirmation in the vault');
select throws_ok($$select deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000001)$$, '22023', null,
  'the net disbursed cannot be more than the funded amount');
select throws_ok($$select deal_mark_funded((select deal from fx), (select l1 from fx), (select tomorrow from fx), 5000000, 5000000)$$, '22023', null,
  'the funded date cannot be after today in the client''s time zone');
select throws_ok($$select deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 0, 0)$$, '22023', null,
  'the funded amount must be more than zero');
select throws_ok($$select deal_mark_funded((select sales_deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000)$$, '22023', null,
  'Mark funded is for funding deals only');
select throws_ok($$select deal_mark_funded((select unsubmitted from fx), (select lc from fx), '2026-10-09', 5000000, 5000000)$$, '22023', null,
  'the lender must be the client''s own');
select is((select status from opportunities where id = (select deal from fx)), 'open', 'a refused Mark funded leaves the deal open');

-- no oracle (carry 4): another agency's deal and a deal that does not exist get the same answer; so does a session without MFA
select throws_ok($$select deal_mark_funded((select deal_c from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000)$$, '42501', 'client not found',
  'another agency''s deal is refused as not found');
select throws_ok($$select deal_mark_funded(-1, (select l1 from fx), '2026-10-09', 5000000, 5000000)$$, '42501', 'client not found',
  'a deal that does not exist gets the same answer');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000)$$, '42501', 'client not found',
  'an owner without MFA is refused');

-- the confirmation is saved (superuser, as vault_document_complete would)
reset role;
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select a, deal, 'funding_confirmation', 'funding-confirmation-2.pdf', 'application/pdf', 1, 'stored', 'staff', '2026-10-09', a || '/' || gen_random_uuid() from fx;

-- ---------------------------------------------------------------- deal_mark_funded: the fee, the commission, the renewal

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');

select is((deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee'), 'created', 'Mark funded creates the fee line');
select is((select amount_cents from deal_fees), 500000::bigint, 'the fee is 10% of the disbursed amount, in cents');
select is((select array[status, rate_bp::text, base_cents::text, created_by::text] from deal_fees),
  array['to_invoice', '1000', '5000000', '11111111-1111-1111-1111-111111111111'], 'the fee line is To invoice at 10% of the net disbursed, made by the caller');
select is((deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee'), 'exists', 'a second call says the fee line exists');
select is((select count(*) from deal_fees) + (select count(*) from commissions), 2::bigint, 'deal_mark_funded twice creates one fee line and one commission');
select is(deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000), '{"fee": "exists", "commission": "exists"}'::jsonb,
  'a call on a won deal with its own figures says what exists');
select throws_ok($$select deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-01', 9000000, 9000000)$$, '22023',
  'This deal is already marked funded with other figures.', 'a call on a won deal with other figures is refused');
select throws_ok($$select deal_mark_funded((select deal from fx), (select l2 from fx), '2026-10-09', 5000000, 5000000)$$, '22023',
  'This deal is already marked funded with other figures.', 'a call on a won deal naming another lender is refused');
select is((select custom - 'product' from opportunities where id = (select deal from fx)),
  '{"funded_on": "2026-10-09", "funded_amount": 5000000, "net_disbursed": 5000000, "renewal_check_on": "2027-02-06"}'::jsonb,
  'the funding fields are written once, in cents, with the renewal check date; a later call changes nothing');
select is((select array[status, stage_id::text, (closed_at is not null)::text] from opportunities where id = (select deal from fx)),
  array['won', (select funded from fx)::text, 'true'], 'the deal is won at Funded');
select is((select array_agg(body order by id) from activities where opportunity_id = (select deal from fx) and type = 'stage_change'),
  array[jsonb_build_object('from_stage_id', (select closing from fx), 'to_stage_id', (select funded from fx))],
  'one stage change from Closing to Funded is on the timeline');
select is((select array[status, (funded_at is not null)::text] from submissions where opportunity_id = (select deal from fx)), array['funded', 'true'],
  'the accepted submission is funded, with its clock');
select is((select array[expected_cents::text, rate_bp::text, basis, due_on::text, lender_id::text]
           from commissions where opportunity_id = (select deal from fx)),
  array['150000', '300', 'funded_amount', '2026-11-09', (select l1 from fx)::text], 'the Term loan rule gives 3% of the funded amount, due in 31 days');
select is((select late_on from commissions where opportunity_id = (select deal from fx)), '2026-11-17'::date,
  'funded 2026-10-09, payout_days 31: due 2026-11-09, late after 5 business days skipping Veterans Day');
select is((select late_on from commissions where opportunity_id = (select deal from fx)), (select late_on from fx), 'the late date is add_business_days(due_on, 5)');
select is((select clawback_ends_on from commissions where opportunity_id = (select deal from fx)), '2027-01-07'::date, 'the clawback window ends 90 days after funding');
select is(
  (select array_agg(array[t.title, t.due_at::text, (t.contact_id = (select ca from fx))::text, t.assignee_user_id::text] order by t.title)
   from tasks t where t.opportunity_id = (select deal from fx)),
  array[array['Check renewal for Bakery term loan', (select renewal_due from fx)::text, 'true', '11111111-1111-1111-1111-111111111111'],
        array['Check the commission from Example Capital (Demo) arrived', (select late_due from fx)::text, 'true', '11111111-1111-1111-1111-111111111111'],
        array['Clawback window ends for Bakery term loan', (select clawback_due from fx)::text, 'true', '11111111-1111-1111-1111-111111111111']],
  'three tasks, once, due at 17:00 in Chicago: the late payout check, the clawback window end and the renewal check');
select is(
  (select array[late_task_id, clawback_task_id] from commissions where opportunity_id = (select deal from fx)),
  (select array[(select id from tasks where title like 'Check the commission%'), (select id from tasks where title like 'Clawback window%')]),
  'the commission points at its two tasks');

select is(deal_mark_funded((select sba_deal from fx), (select l1 from fx), '2026-10-09', 5000000, 4000050), '{"fee": "sba", "commission": "created"}'::jsonb,
  'an SBA deal gets no fee line');
select is((select array[expected_cents, rate_bp] from commissions where opportunity_id = (select sba_deal from fx)), array[40001::bigint, 100],
  'a product with no rule of its own takes the any-product rule: 1% of the net disbursed, $400.005 rounded half up to $400.01');
select is(deal_mark_funded((select unsubmitted from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee', 'never_submitted',
  'a deal never submitted gets no fee line, and needs no acceptance');
select is(deal_mark_funded((select greenbox_deal from fx), (select lb from fx), '2026-10-09', 5000000, 4500000), '{"fee": "lender_bars_fee", "commission": "created"}'::jsonb,
  'a lender that bars fees gets no fee line');
select is((select array[expected_cents::text, coalesce(due_on::text, 'not stated'), coalesce(late_task_id::text, 'none')]
           from commissions where opportunity_id = (select greenbox_deal from fx)),
  array['450000', 'not stated', 'none'], 'a rate with no payout days gives the amount, no due date and no late-payout task');
select is(deal_mark_funded((select no_rule_deal from fx), (select l2 from fx), '2026-10-09', 3000000, 3000000), '{"fee": "created", "commission": "not_stated"}'::jsonb,
  'an agreement that states nothing still gets a fee line and a not-stated commission');
select is((select expected_cents from commissions where opportunity_id = (select no_rule_deal from fx)), null, 'an unstated commission stays not stated');
select is((select array_agg(array[title, due_at::text]) from tasks where opportunity_id = (select no_rule_deal from fx)),
  array[array['Set the renewal check date for Bakery equipment', (select today_due from fx)::text]],
  'with no renewal days stated, one task asks for the renewal check date today');
select is((select custom ? 'renewal_check_on' from opportunities where id = (select no_rule_deal from fx)), false, 'no renewal date is guessed');
-- m7: each fee rule, the rounding and the position, on a deal of its own
select is(deal_mark_funded((select direct_sba from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee', 'never_submitted',
  'a deal never submitted is never_submitted even with the SBA flag: the reasons keep their order');
select is(deal_mark_funded((select flagged_sba from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee', 'sba',
  'the SBA flag alone, on a Term loan, means no fee line');
select is(deal_mark_funded((select split_deal from fx), (select l3 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee', 'created',
  'a lender bars the fee only when every active agreement bars it');
select is(deal_mark_funded((select ended_deal from fx), (select l4 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee', 'created',
  'an ended agreement that barred the fee bars nothing');
select is(deal_mark_funded((select second_position from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'commission', 'created',
  'a deal taking its 2nd position is funded');
select is((select array[rate_bp, expected_cents] from commissions where opportunity_id = (select second_position from fx)), array[400, 200000]::bigint[],
  'the 2nd-position rule applies to a deal with 1 position on file (a deal without positions took the 3% rule)');

-- the guard after funding
select throws_ok($$update opportunities set stage_id = (select funded2 from fx) where id = (select deal from fx)$$, 'CR024', null,
  'a deal already won cannot be moved to another won stage either');
select lives_ok($$update opportunities set status = 'won', stage_id = (select funded from fx), name = 'Bakery term loan' where id = (select deal from fx)$$,
  'rewriting a funded deal''s own status and stage is not a move');
select throws_ok($$delete from opportunities where id = (select unsubmitted from fx)$$, 'CR034', null,
  'a deal with a fee or a commission on record cannot be deleted');

-- m2: a deal moved off Funded and marked again keeps what exists
select lives_ok($$select move_opportunity((select deal from fx), (select closing from fx))$$, 'a funded deal is moved back to Closing on the board');
select throws_ok($$select deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 6000000, 6000000)$$, '22023',
  'This deal is already marked funded with other figures.', 'marking it again with other figures is refused');
select is(deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000), '{"fee": "exists", "commission": "exists"}'::jsonb,
  'marking it again with its figures says what exists');
select is(
  (select array[o.status, o.stage_id::text, f.base_cents::text, m.expected_cents::text,
                (select count(*) from tasks t where t.opportunity_id = o.id)::text,
                (select count(*) from activities v where v.opportunity_id = o.id and v.type = 'stage_change')::text]
   from opportunities o join deal_fees f on f.opportunity_id = o.id join commissions m on m.opportunity_id = o.id where o.id = (select deal from fx)),
  array['won', (select funded from fx)::text, '5000000', '150000', '3', '3'],
  'it is back at Funded with the same fee line, commission and tasks; the timeline has each move');

-- fix round 2 (R2): once marked, the facts the money rests on are frozen (CR033, fix round 3)
select throws_ok($$update opportunities set custom = custom || '{"funded_amount": 7000000}' where id = (select deal from fx)$$, 'CR033',
  'The funding figures are locked once the deal is marked funded, so the fee and commission stay true. They cannot be edited.', 'the funded amount is locked after Mark funded');
select throws_ok($$update opportunities set custom = custom || '{"funded_on": "2026-10-08"}' where id = (select deal from fx)$$, 'CR033', null,
  'so is the funded date');
select throws_ok($$update opportunities set custom = custom - 'net_disbursed' where id = (select deal from fx)$$, 'CR033', null,
  'and the net disbursed cannot be removed');
select throws_ok($$update opportunities set custom = custom || '{"product": "Equipment"}' where id = (select deal from fx)$$, 'CR033', null,
  'the product is locked too');
select throws_ok($$update opportunities set custom = custom || '{"sba_deal": false}' where id = (select flagged_sba from fx)$$, 'CR033', null,
  'and the SBA flag');
select lives_ok($$update opportunities set custom = custom || '{"use_of_funds": "Ovens"}', name = 'Bakery term loan' where id = (select deal from fx)$$,
  'every other field of a funded deal stays editable');
select lives_ok($$update opportunities set custom = custom || '{"product": "Equipment"}' where id = (select offer_deal from fx)$$,
  'a deal not marked funded keeps its product editable');

-- fix round 2 (R1): a re-call says the reason stored at marking, whatever the facts say today
reset role;
update lender_agreements set extra_client_fee_allowed = true where id = (select agrb from fx);
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is(deal_mark_funded((select greenbox_deal from fx), (select lb from fx), '2026-10-09', 5000000, 4500000),
  '{"fee": "lender_bars_fee", "commission": "exists"}'::jsonb, 'a re-call says the stored reason though the agreement now allows the fee');
select is(
  (select array_agg(coalesce(m.fee_reason, 'none') order by array_position(d.ids, m.opportunity_id))
   from commissions m, (select array[deal, sba_deal, unsubmitted, greenbox_deal, no_rule_deal] as ids from fx) d
   where m.opportunity_id = any (d.ids)),
  array['none', 'sba', 'never_submitted', 'lender_bars_fee', 'none'],
  'each commission keeps the reason it was marked with (none where a fee line was made)');

-- ---------------------------------------------------------------- staff without the money grant (S)

select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');

select is(deal_mark_funded((select card_deal from fx), (select l1 from fx), '2026-10-09', 1000000, 1000000) ->> 'fee', 'card_product',
  'staff without the money grant mark a card deal funded: no fee line, and the money rows are written by the definer');
select is((select count(*) from deal_fees) + (select count(*) from commissions), 0::bigint, 'staff without the money grant reads no fee or commission');
select is((select array_agg(distinct assignee_user_id::text) from tasks where opportunity_id = (select card_deal from fx)),
  array['11111111-1111-1111-1111-111111111111'], 'its money tasks go to the agency owner, not to the caller without the money grant (m5)');
select throws_ok($$update opportunities set custom = custom || '{"card_product": true}' where id = (select card_deal from fx)$$, 'CR033',
  'The funding figures are locked once the deal is marked funded, so the fee and commission stay true. They cannot be edited.',
  'staff without the money grant cannot change the card flag of a funded deal either (the lock reads the money rows as a definer)');
select throws_ok($$insert into deal_fees (client_id, opportunity_id, base_cents) select a, sales_deal, 100 from fx$$, '42501', null,
  'staff without the money grant cannot add a fee line');
select throws_ok($$select commission_record((select id from commissions_all where opportunity_id = (select deal from fx)), 150000, '2026-11-20')$$, '42501',
  'client not found', 'staff without the money grant cannot record a payout');
select throws_ok($$select commission_record(-1, 150000, '2026-11-20')$$, '42501', 'client not found', '... with the same answer as for no commission');
select throws_ok($$select commission_clawback((select id from commissions_all where opportunity_id = (select deal from fx)), 100, '2026-11-20', 'Client defaulted')$$,
  '42501', 'client not found', 'staff without the money grant cannot record a clawback');
select throws_ok($$select commission_clawback(-1, 100, '2026-11-20', 'Client defaulted')$$, '42501', 'client not found', '... with the same answer as for no commission');
select throws_ok($$select commission_returned((select id from commissions_all where opportunity_id = (select deal from fx)), 100, '2026-11-20')$$,
  '42501', 'client not found', 'staff without the money grant cannot record a return');
select throws_ok($$select commission_returned(-1, 100, '2026-11-20')$$, '42501', 'client not found', '... with the same answer as for no commission');
select throws_ok($$select fee_update((select id from fees_all where opportunity_id = (select deal from fx)), 999, 'to_invoice', null, null, null, null)$$,
  '42501', 'client not found', 'staff without the money grant cannot change a fee');
select throws_ok($$select fee_update(-1, 999, 'to_invoice', null, null, null, null)$$, '42501', 'client not found', '... with the same answer as for no fee');

-- ---------------------------------------------------------------- another agency's owner (M2)

select pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2');

select is((select count(*) from deal_fees) + (select count(*) from commissions), 0::bigint, 'another agency reads no fee or commission');
select throws_ok($$select commission_record((select id from commissions_all where opportunity_id = (select deal from fx)), 150000, '2026-11-20')$$, '42501',
  'client not found', 'another agency''s commission is refused as not found');
select throws_ok($$select commission_clawback((select id from commissions_all where opportunity_id = (select deal from fx)), 100, '2026-11-20', 'x')$$, '42501',
  'client not found', 'another agency''s clawback is refused as not found');
select throws_ok($$select commission_returned((select id from commissions_all where opportunity_id = (select deal from fx)), 100, '2026-11-20')$$, '42501',
  'client not found', 'another agency''s return is refused as not found');
select throws_ok($$select fee_update((select id from fees_all where opportunity_id = (select deal from fx)), 999, 'to_invoice', null, null, null, null)$$, '42501',
  'client not found', 'another agency''s fee is refused as not found');
select throws_ok($$select fee_update(-1, 999, 'to_invoice', null, null, null, null)$$, '42501', 'client not found', '... with the same answer as for no fee');

-- ---------------------------------------------------------------- fee changes, audited (D, then G)

select pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2');

select throws_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), 999, 'to_invoice', null, null, null, null)$$, 'CR039', null,
  'FX-0: the fee line keeps the agreed fee: an admin''s change of the rate to 9.99% is refused ...');
select is((select amount_cents from deal_fees where opportunity_id = (select deal from fx)), 500000::bigint, '... and the fee is still the agreed 10%');
select lives_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), null, 'to_invoice', 'INV-0', null, null, null)$$, 'an admin saves the fee line''s reference');
select is((select action from audit_log order by id desc limit 1), 'money.deal_fees.update', 'the change is audited');
select is((select array[before::text, after::text, client_id::text, object_type, object_id, actor_user_id::text] from audit_log order by id desc limit 1),
  array['{"invoice_ref": null}', '{"invoice_ref": "changed"}', (select a from fx)::text, 'deal_fees', (select id from fees_all where opportunity_id = (select deal from fx))::text,
        '55555555-5555-5555-5555-555555555555'],
  'the audit row holds only the changed key, before and after, with the caller');
select lives_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), null, 'to_invoice', 'INV-0', null, null, null)$$,
  'saving the fee unchanged works');
select is((select count(*) from audit_log where action = 'money.deal_fees.update'), 1::bigint, 'an unchanged save writes no audit row');

select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');

select is(deal_mark_funded((select flagged_card from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee', 'card_product',
  'staff with the money grant mark funded; the card flag alone, on a Term loan, means no fee line');
select is((select array_agg(distinct assignee_user_id::text) from tasks where opportunity_id = (select flagged_card from fx)),
  array['66666666-6666-6666-6666-666666666666'], 'money tasks go to the caller holding the money grant, not to the deal''s owner without it');
select is((select count(*) from tasks t join opportunities o on o.id = t.opportunity_id
           where o.name like 'Bakery %' and t.assignee_user_id = '44444444-4444-4444-4444-444444444444'), 0::bigint,
  'no money task goes to staff without the money grant');
select is((select count(*) from tasks t join opportunities o on o.id = t.opportunity_id where o.name like 'Bakery %' and t.title ~ '[0-9$]'), 0::bigint,
  'no money task title holds an amount or any figure (m6)');
select is((select count(*) from deal_fees) + (select count(*) from commissions), 17::bigint, 'staff with the money grant read every fee and commission of the client');
-- FR49: writes go only through the definers
select throws_ok($$insert into deal_fees (client_id, opportunity_id, base_cents) select a, sales_deal, 100 from fx$$, '42501', null,
  'staff with the money grant cannot add a fee line directly');
select throws_ok($$insert into commissions (client_id, opportunity_id, lender_id) select a, sales_deal, l1 from fx$$, '42501', null,
  '... nor a commission');
select throws_ok($$update deal_fees set rate_bp = 900 where opportunity_id = (select deal from fx)$$, '42501', null,
  '... nor change a fee line directly');
select throws_ok($$update commissions set received_cents = 1, received_on = '2026-11-20' where opportunity_id = (select deal from fx)$$, '42501', null,
  '... nor a commission');
select throws_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), null, 'to_invoice', null, null, null, 500000)$$, '22023', null,
  'a paid amount needs the day it was paid');
select throws_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), null, 'paid', null, null, '2026-10-20', 500000)$$, '22023', null,
  'a fee is paid only after it was invoiced');
select throws_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), 5001, 'to_invoice', null, null, null, null)$$, 'CR039', null,
  'a rate other than the agreed one is refused, over 50% too');
select lives_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), null, 'invoiced', 'INV-1001', '2026-10-12', null, null)$$,
  'staff with the money grant invoice the fee');
select lives_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), null, 'paid', 'INV-1001', '2026-10-12', '2026-10-20', 500000)$$,
  'and record it paid');
select throws_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), null, 'invoiced', 'INV-1001', '2026-10-12', null, null)$$, '22023', null,
  'a fee status never goes back');
reset role;
set local role service_role;
select throws_ok($$update deal_fees set rate_bp = 900 where opportunity_id = (select deal from fx)$$,
  '22023', 'A paid or void fee cannot change. Void it and record a new line if needed.', 'the rate of a paid fee cannot change, whoever writes it (m9)');
select throws_ok($$update deal_fees set status = 'to_invoice' where opportunity_id = (select deal from fx)$$, '22023', null,
  'even the service role cannot move a fee status back');
reset role;
-- F2-A fix round 1 (EN894, I3): a fee is voided only by Void this fee, by an owner or admin with a reason
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select throws_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), null, 'void', 'INV-1001', '2026-10-12', '2026-10-20', 500000)$$,
  '22023', 'Void a fee with Void this fee, by an owner or admin.', 'fee_update never voids a fee');
reset role;
select pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2');
select lives_ok($$select fee_void((select id from deal_fees where opportunity_id = (select deal from fx)), 'Funded elsewhere')$$, 'an admin voids the fee');
reset role;
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select throws_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), null, 'paid', 'INV-1001', '2026-10-12', '2026-10-20', 500000)$$, '22023', null,
  'void is final');
reset role;
set local role service_role;
select throws_ok($$update deal_fees set rate_bp = 900 where opportunity_id = (select deal from fx)$$,
  '22023', 'A paid or void fee cannot change. Void it and record a new line if needed.', 'the rate of a void fee cannot change');
reset role;
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select throws_ok($$select fee_update((select id from deal_fees where opportunity_id = (select deal from fx)), null, 'void', 'SSN 123-45-6789', '2026-10-12', '2026-10-20', 500000)$$,
  'CR020', null, 'an invoice reference refuses a sensitive number');
select throws_ok($$delete from deal_fees$$, '42501', null, 'nobody deletes a fee line');

-- ---------------------------------------------------------------- commissions: payout, clawback, return (G)

select throws_ok($$select commission_clawback((select id from commissions where opportunity_id = (select deal from fx)), 100, '2026-11-20', 'Client defaulted')$$,
  '22023', null, 'nothing can be clawed back before a payout is recorded');
select lives_ok($$select commission_record((select id from commissions where opportunity_id = (select deal from fx)), 150000, '2026-11-20')$$,
  'staff with the money grant record the payout');
select is((select done_at is not null from tasks where id = (select late_task_id from commissions_all where opportunity_id = (select deal from fx))), true,
  'recording the payout closes the late-payout task');
select throws_ok($$select commission_record((select id from commissions where opportunity_id = (select deal from fx)), 0, '2026-11-20')$$, '22023', null,
  'a payout is more than zero');
select throws_ok($$select commission_clawback((select id from commissions where opportunity_id = (select deal from fx)), 150001, '2026-12-01', 'Client defaulted')$$,
  '22023', 'Clawbacks cannot add up to more than the commission received.', 'a clawback cannot be more than was received');
select lives_ok($$select commission_clawback((select id from commissions where opportunity_id = (select deal from fx)), 50000, '2026-12-01', 'Client defaulted')$$,
  'a clawback is recorded');
select throws_ok($$select commission_record((select id from commissions where opportunity_id = (select deal from fx)), 40000, '2026-11-20')$$,
  '22023', 'The amount received cannot be less than the clawback.', 'a payout below the clawback is refused in words (m10)');
select throws_ok($$select commission_returned((select id from commissions where opportunity_id = (select deal from fx)), 50001, '2027-02-01')$$,
  '22023', 'Returns cannot add up to more than the clawbacks.', 'a return cannot be more than was clawed back');
select lives_ok($$select commission_returned((select id from commissions where opportunity_id = (select deal from fx)), 50000, '2027-02-01')$$,
  'a return after repayment is recorded');
select is((select array[received_cents, clawed_back_cents, returned_cents] from commissions where opportunity_id = (select deal from fx)),
  array[150000, 50000, 50000]::bigint[], 'the payout, the clawback and the return are in cents');
-- FR53 (Task 27 fix round 1): every clawback and return is its own event; the commission keeps the totals, the newest date and reason
select lives_ok($$select commission_clawback((select id from commissions where opportunity_id = (select deal from fx)), 30000, '2026-12-15', 'Second default')$$,
  'a second clawback is recorded');
select is((select array_agg(array[kind, cents::text, on_date::text, coalesce(reason, 'null')] order by id) from commission_events
           where commission_id = (select id from commissions where opportunity_id = (select deal from fx))),
  array[array['clawback', '50000', '2026-12-01', 'Client defaulted'], array['returned', '50000', '2027-02-01', 'null'],
        array['clawback', '30000', '2026-12-15', 'Second default']],
  'two clawbacks keep both events, with their amounts, dates and reasons');
select is((select array[clawed_back_cents::text, clawed_back_on::text, clawback_reason, returned_cents::text] from commissions where opportunity_id = (select deal from fx)),
  array['80000', '2026-12-15', 'Second default', '50000'], 'the commission holds the clawed-back total and the newest clawback');
select throws_ok($$select commission_clawback((select id from commissions where opportunity_id = (select deal from fx)), 70001, '2026-12-20', 'Third default')$$,
  '22023', 'Clawbacks cannot add up to more than the commission received.', 'clawbacks cannot add up to more than was received');
select throws_ok($$select commission_returned((select id from commissions where opportunity_id = (select deal from fx)), 30001, '2027-03-01')$$,
  '22023', 'Returns cannot add up to more than the clawbacks.', 'a return over the clawed-back total is refused');
-- dated before the newest clawback, so the commission keeps its reason: only the events table's own trigger can refuse this one
select throws_ok($$select commission_clawback((select id from commissions where opportunity_id = (select deal from fx)), 1, '2026-11-01', 'SSN 123-45-6789')$$,
  'CR020', null, 'a clawback reason refuses a sensitive number');
select throws_ok($$insert into commission_events (client_id, commission_id, kind, cents, on_date, reason)
                   select client_id, id, 'clawback', 1, '2026-12-20', 'Direct' from commissions where opportunity_id = (select deal from fx)$$,
  '42501', null, 'staff with the money grant cannot insert an event directly (FR49)');
select throws_ok($$update commission_events set cents = 1$$, '42501', null, '... nor change one');
select throws_ok($$delete from commissions$$, '42501', null, 'nobody deletes a commission');

-- ---------------------------------------------------------------- commission rules, audited (FR4)

select lives_ok($$insert into lender_commission_rules (client_id, agreement_id, product, rate_bp, basis, payout_timing)
                   select a, agr1, 'Equipment', 250, 'funded_amount', 'Within 30 days of funding' from fx$$,
  'staff with the money grant add a commission rule');
select lives_ok($$update lender_commission_rules set rate_bp = 275 where product = 'Equipment'$$, 'and change its rate');
select lives_ok($$update lender_commission_rules set payout_timing = 'Within 45 days of funding' where product = 'Equipment'$$, 'and its payout timing');
select lives_ok($$update lender_commission_rules set section_ref = '4.2' where product = 'Equipment'$$, 'and its section reference');
select lives_ok($$delete from lender_commission_rules where product = 'Equipment'$$, 'and remove it');

reset role;
select is(
  (select array_agg(array[action, coalesce(before::text, 'null'), coalesce(after::text, 'null'), actor_user_id::text] order by id)
   from audit_log where action like 'money.%' and object_type in ('commissions', 'lender_commission_rules') and actor_user_id is not null),
  array[array['money.commissions.update', '{"received_cents": null}', '{"received_cents": 150000}', '66666666-6666-6666-6666-666666666666'],
        array['money.commissions.update', '{"clawed_back_cents": null}', '{"clawed_back_cents": 50000}', '66666666-6666-6666-6666-666666666666'],
        array['money.commissions.update', '{"returned_cents": null}', '{"returned_cents": 50000}', '66666666-6666-6666-6666-666666666666'],
        array['money.commissions.update', '{"clawed_back_cents": 50000}', '{"clawed_back_cents": 80000}', '66666666-6666-6666-6666-666666666666'],
        array['money.lender_commission_rules.insert', 'null',
              '{"basis": "funded_amount", "rate_bp": 250, "payout_days": null, "payout_timing": "changed", "renewal_rate_bp": null}',
              '66666666-6666-6666-6666-666666666666'],
        array['money.lender_commission_rules.update', '{"rate_bp": 250}', '{"rate_bp": 275}', '66666666-6666-6666-6666-666666666666'],
        array['money.lender_commission_rules.update', '{"payout_timing": "changed"}', '{"payout_timing": "changed"}', '66666666-6666-6666-6666-666666666666'],
        array['money.lender_commission_rules.delete',
              '{"basis": "funded_amount", "rate_bp": 275, "payout_days": null, "payout_timing": "changed", "renewal_rate_bp": null}', 'null',
              '66666666-6666-6666-6666-666666666666']],
  'payouts, clawbacks, returns and rule changes are audited, changed keys only; a section reference alone is not a money change');
select is(
  (select array_agg(array[action, after::text] order by id) from audit_log where action = 'money.deal_fees.update'), -- Task 36: fee lines made are audited too
  array[array['money.deal_fees.update', '{"invoice_ref": "changed"}'], array['money.deal_fees.update', '{"status": "invoiced", "invoice_ref": "changed"}'],
        array['money.deal_fees.update', '{"status": "paid", "paid_cents": 500000, "late_stops_on": "2026-10-20"}'], array['money.deal_fees.update', '{"status": "void"}']],
  'every fee status change and the paid amount are audited (F2-A: and the day the late count stops)');
select is((select count(*) from audit_log where action like 'money.%' and (concat(before, after) like '%Within%' or concat(before, after) like '%INV-1001%')),
  0::bigint, 'free text (a payout timing, an invoice reference) is audited as "changed", never its words (m8)');
-- m7: the fee's base and the commission's rate and amount are audited (written here as the superuser)
update deal_fees set base_cents = 4000000 where opportunity_id = (select split_deal from fx);
select is((select array[action, before::text, after::text] from audit_log order by id desc limit 1),
  array['money.deal_fees.update', '{"base_cents": 5000000}', '{"base_cents": 4000000}'], 'a change of the fee''s base is audited');
update commissions set rate_bp = 250, expected_cents = 125000 where opportunity_id = (select unsubmitted from fx);
select is((select array[action, before::text, after::text] from audit_log order by id desc limit 1),
  array['money.commissions.update', '{"rate_bp": 300, "expected_cents": 150000}', '{"rate_bp": 250, "expected_cents": 125000}'],
  'a change of the commission''s rate and amount is audited');

-- FR53: one audit row per event, the reason as "changed"; events follow the money rule
select is((select array_agg(array[after::text, actor_user_id::text] order by id) from audit_log where action = 'money.commission_events.insert'),
  array[array['{"kind": "clawback", "cents": 50000, "reason": "changed", "on_date": "2026-12-01"}', '66666666-6666-6666-6666-666666666666'],
        array['{"kind": "returned", "cents": 50000, "reason": null, "on_date": "2027-02-01"}', '66666666-6666-6666-6666-666666666666'],
        array['{"kind": "clawback", "cents": 30000, "reason": "changed", "on_date": "2026-12-15"}', '66666666-6666-6666-6666-666666666666']],
  'every clawback and return writes its own audit row');
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select is((select count(*) from commission_events), 0::bigint, 'staff without the money grant read no events');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select is((select count(*) from commission_events), 3::bigint, 'staff with the money grant read them');
reset role;

-- the Task 18 M4 cascade: an admin removing an agreement removes its rules, and each removal is audited
select pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2');
select lives_ok($$delete from lender_agreements where id = (select agrb from fx)$$, 'an admin removes an agreement with a rule');
reset role;
select is((select count(*) from audit_log where action = 'money.lender_commission_rules.delete' and actor_user_id = '55555555-5555-5555-5555-555555555555'),
  1::bigint, 'the rule removed with its agreement is audited');
select is((select array[(rule_id is null)::text, rate_bp::text, basis] from commissions where opportunity_id = (select greenbox_deal from fx)),
  array['true', '1000', 'net_disbursed'], 'the commission keeps its rate and basis when its rule goes');

-- ---------------------------------------------------------------- deletes are not blocked (carry 5)

create temp table audit_before as select count(*) as n from audit_log where action like 'money.%';
-- as the client-purge job deletes a client: the database owner (EN101: no member deletes a client row)
select isnt_empty($$delete from clients where id = (select a from fx) returning id$$,
  'a client with funded deals, fee lines, commissions and rules is deleted');
reset role;
select is((select count(*) from audit_log where action like 'money.%'), (select n from audit_before), 'a client delete writes no money audit rows');
select lives_ok($$delete from agencies$$, 'an agency delete is not blocked');

select * from finish();
rollback;
