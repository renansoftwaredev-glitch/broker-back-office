begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

-- Broker P1 Task 6 (spec 6.2 step 5, 6.4, 6.5): what an agent's file page reads. Only the agent's own file (another agent's reads as
-- nothing); the stage, what is waiting, published offers without the lender, funded, the expected and paid commission, the agent's own
-- stored uploads; "stopped" when the owner closed the file; a known business's file waits as a claim.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'Acme Funding', 'funding', 'America/Chicago' from agencies;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind from pipelines p
  cross join (values ('new_application', 'New Application', 1, 'open'), ('changed_mind', 'Changed their mind', 2, 'lost'), ('funded', 'Funded', 3, 'won')) v (k, n, pos, kind);
insert into partner_programs (client_id, code, name, pipeline_keys) select id, 'acmeprog1', 'Acme Funding', array['business_funding'] from clients;
insert into partners (client_id, code, name, kind, earns_commission)
  select c.id, v.code, v.n, 'iso', true from clients c cross join (values ('P-0001', 'Agent A'), ('P-0002', 'Agent B')) v (code, n);
insert into partner_users (client_id, partner_id, name, email) select client_id, id, name, lower(replace(name, ' ', '.')) || '@example.test' from partners;
create function pg_temp.h(p text) returns bytea language sql immutable as $$ select extensions.digest(p, 'sha256') $$;
insert into partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  select pg_temp.h('s-' || x.code), u.client_id, u.id, now() + interval '7 days' from partner_users u join partners x on x.id = u.partner_id;
insert into commission_rules (client_id, kind, rate_bp) select id, 'percent', 1000 from clients;

-- agent A's two files: Copperline (open, then funded) and Birch (closed by the owner); agent A's claim on a known business
insert into companies (client_id, name) select id, v.n from clients cross join (values ('Copperline'), ('Birch')) v (n);
insert into contacts (client_id, company_id, first_name, last_name, email)
  select k.client_id, k.id, 'Owner', k.name, lower(k.name) || '@example.test' from companies k;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name)
  select k.client_id, p.id, s.id, c.id, k.id, k.name
  from companies k join contacts c on c.company_id = k.id join pipelines p on p.client_id = k.client_id
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'new_application';
insert into referrals (client_id, partner_id, partner_user_id, source, contact_id, opportunity_id, first_name, last_name, business_name, purpose,
                       outcome, consent_version, consent_sha256)
  select o.client_id, u.partner_id, u.id, 'form', o.contact_id, o.id, 'Owner', o.name, o.name, 'Equipment', 'created', 'v2', repeat('a', 64)
  from opportunities o cross join partner_users u join partners x on x.id = u.partner_id where x.code = 'P-0001';
insert into referrals (client_id, partner_id, partner_user_id, source, contact_id, first_name, last_name, business_name, purpose, outcome, consent_version, consent_sha256)
  select c.client_id, u.partner_id, u.id, 'form', c.id, 'Owner', 'Known', 'Known Co', 'Equipment', 'existing_contact', 'v2', repeat('a', 64)
  from contacts c cross join partner_users u join partners x on x.id = u.partner_id where x.code = 'P-0001' and c.last_name = 'Birch';
create temp table fx as select
  (select id from referrals where business_name = 'Copperline') as cop,
  (select id from referrals where business_name = 'Birch') as birch,
  (select id from referrals where business_name = 'Known Co') as known,
  (select id from opportunities where name = 'Copperline') as cop_deal;
do $$ begin perform private.funding_link_make(o.client_id, o.contact_id, o.id, 'partner') from public.opportunities o where o.name = 'Copperline'; end $$;
create function pg_temp.read(p_session text, p_ref bigint) returns jsonb language sql as $$
  select public.partner_file_read('acmeprog1', pg_temp.h(p_session), p_ref)
$$;

-- ---------------------------------------------------------------- whose file

select is(pg_temp.read('s-P-0002', (select cop from fx)), null, 'agent B reads nothing of agent A''s file');
select results_eq($$ select r ->> 'business', r ->> 'state', r ->> 'stage', jsonb_array_length(r -> 'waiting_on') > 0 from (select pg_temp.read('s-P-0001', (select cop from fx)) r) x $$,
  $$ values ('Copperline'::text, 'open'::text, 'New Application'::text, true) $$, 'agent A reads the business, the stage and what is waiting');
select is(pg_temp.read('s-P-0001', (select known from fx)) ->> 'state', 'received_check', 'a known business''s file waits as a claim');

-- ---------------------------------------------------------------- offers, without the lender

insert into lenders (client_id, name, class) select id, 'ZZ-SECRET-LENDER', 'term' from clients;
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids) select o.client_id, o.id, l.id, 'Term loan', '{}'
  from opportunities o join lenders l on l.client_id = o.client_id where o.name = 'Copperline';
insert into offers (client_id, submission_id, opportunity_id, amount_cents, term_months, payment_cents, payment_frequency, total_repayment_cents, published_at)
  select client_id, id, opportunity_id, 5000000, 12, 50000, 'weekly', 6000000, now() from submissions;
insert into offers (client_id, submission_id, opportunity_id, amount_cents) select client_id, id, opportunity_id, 9900000 from submissions; -- not published
select is(pg_temp.read('s-P-0001', (select cop from fx)) -> 'offers',
  '[{"amount_cents": 5000000, "term_months": 12, "payment_cents": 50000, "payment_frequency": "weekly", "total_repayment_cents": 6000000}]'::jsonb,
  'published offers only, with their terms');
select ok(pg_temp.read('s-P-0001', (select cop from fx))::text not like '%ZZ-SECRET%', 'the lender''s name is nowhere in what the agent reads');

-- ---------------------------------------------------------------- funded, the commission

select is(pg_temp.read('s-P-0001', (select cop from fx)) -> 'commission', '{"expected_cents": null, "paid_cents": 0, "earns": true}'::jsonb,
  'before funding, the expected commission is not set yet');
set local session_replication_role = replica; -- the funded state as Mark funded leaves it, without its checks (they have their own tests)
update opportunities set stage_id = (select id from pipeline_stages where key = 'funded'), status = 'won',
  custom = jsonb_build_object('funded_amount', 5000000, 'funded_on', '2026-12-01') where name = 'Copperline';
set local session_replication_role = origin;
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp) select client_id, id, 5000000, 1000 from opportunities where name = 'Copperline';
select results_eq($$ select r ->> 'state', r -> 'funded', (r -> 'commission' ->> 'expected_cents')::bigint from (select pg_temp.read('s-P-0001', (select cop from fx)) r) x $$,
  $$ values ('funded'::text, '{"amount_cents": 5000000, "on": "2026-12-01"}'::jsonb, 50000::bigint) $$,
  'funded: the amount and the day, and the expected commission from the program rate on the billed fee');
insert into payouts (client_id, partner_id, total_cents, paid_on, method) select client_id, partner_id, 50000, '2026-12-03', 'check' from referrals where id = (select cop from fx);
insert into commission_lines (client_id, partner_id, referral_id, opportunity_id, kind, amount_cents, status, payout_id)
  select r.client_id, r.partner_id, r.id, r.opportunity_id, 'earned', 50000, 'paid', p.id from referrals r join payouts p on p.partner_id = r.partner_id where r.id = (select cop from fx);
select is((pg_temp.read('s-P-0001', (select cop from fx)) -> 'commission' ->> 'paid_cents')::bigint, 50000::bigint, 'a paid payout shows as paid');

-- ---------------------------------------------------------------- uploads; a stopped file

insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select client_id, opportunity_id, 'bank_statement', v.f, 'application/pdf', 10, v.st, 'link', client_id || '/' || gen_random_uuid()
  from referrals cross join (values ('bank-statement-1.pdf', 'stored'), ('bank-statement-2.pdf', 'pending')) v (f, st) where id = (select cop from fx);
insert into partner_uploads (client_id, referral_id, partner_user_id, vault_document_id)
  select r.client_id, r.id, r.partner_user_id, d.id from referrals r join vault_documents d on d.opportunity_id = r.opportunity_id where r.id = (select cop from fx);
select is((select jsonb_agg(u ->> 'name') from jsonb_array_elements(pg_temp.read('s-P-0001', (select cop from fx)) -> 'uploads') u), '["bank-statement-1.pdf"]'::jsonb,
  'the agent''s own uploads that arrived, by name');
update opportunities set stage_id = (select id from pipeline_stages where key = 'changed_mind'), status = 'lost' where name = 'Birch';
select is(pg_temp.read('s-P-0001', (select birch from fx)) ->> 'state', 'stopped', 'a file the owner closed reads as stopped');
select is(pg_temp.read('s-P-0009', (select cop from fx)), null, 'no session reads nothing');

select * from finish();
rollback;
