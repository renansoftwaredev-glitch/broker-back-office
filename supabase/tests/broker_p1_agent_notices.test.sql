begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

-- Broker P1 Task 8 (spec 6.3): the agent's emails go through an outbox. One notice per event on a file the agent sent: received, a stip
-- asked (waiting on), an offer published (its terms, never the lender), funded, a commission paid. A repeat makes none. The tick claims
-- the unsent ones with the agent's address and marks each sent, or counts the try.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'Acme Funding', 'funding', 'America/Chicago' from agencies;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select p.client_id, p.id, 'new_application', 'New', 1, 'open' from pipelines p;
insert into partner_programs (client_id, code, name, pipeline_keys) select id, 'acmeprog1', 'Acme Funding', array['business_funding'] from clients;
insert into partners (client_id, code, name, kind, earns_commission) select id, 'P-0001', 'Lakeshore', 'iso', true from clients;
insert into partner_users (client_id, partner_id, name, email) select client_id, id, 'Lake Agent', 'lake@example.test' from partners;
insert into contacts (client_id, first_name, last_name, email) select id, 'Dana', v.n, lower(v.n) || '@example.test' from clients cross join (values ('Copperline'), ('Linked')) v (n);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select c.client_id, p.id, s.id, c.id, c.last_name from contacts c join pipelines p on p.client_id = c.client_id join pipeline_stages s on s.pipeline_id = p.id;
-- Copperline: sent by the agent (their person on it); Linked: from the agent's public link (no person), which gets no emails
insert into referrals (client_id, partner_id, partner_user_id, source, contact_id, opportunity_id, first_name, last_name, business_name, purpose,
                       outcome, consent_version, consent_sha256)
  select o.client_id, u.partner_id, case when o.name = 'Copperline' then u.id end, case when o.name = 'Copperline' then 'form' else 'link' end,
         o.contact_id, o.id, 'Dana', o.name, o.name, 'Equipment', 'created', 'v2', repeat('a', 64)
  from opportunities o cross join partner_users u;
create temp table fx as select (select id from referrals where business_name = 'Copperline') as cop, (select id from opportunities where name = 'Copperline') as deal;

select results_eq($$ select kind, referral_id from partner_notices $$, $$ values ('received'::text, (select cop from fx)) $$,
  'a file the agent sent gets one "received"; a public-link referral gets none');

do $$ begin perform private.funding_link_make(o.client_id, o.contact_id, o.id, 'partner') from public.opportunities o where o.name = 'Copperline'; end $$;
insert into document_requests (client_id, link_id, kind, position, title, class)
  select l.client_id, l.id, 'stip', 40, 'Voided check', 'business_document' from document_links l where l.opportunity_id = (select deal from fx);
select is((select detail ->> 'title' from partner_notices where kind = 'waiting_on'), 'Voided check', 'a stip asked of the owner: "waiting on" it');

insert into lenders (client_id, name, class) select id, 'ZZ-SECRET-LENDER', 'term' from clients;
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids) select o.client_id, o.id, l.id, 'Term loan', '{}'
  from opportunities o join lenders l on l.client_id = o.client_id where o.id = (select deal from fx);
insert into offers (client_id, submission_id, opportunity_id, amount_cents, term_months, payment_cents, payment_frequency) select client_id, id, opportunity_id, 5000000, 12, 50000, 'weekly' from submissions;
select is((select count(*) from partner_notices where kind = 'offer'), 0::bigint, 'an offer still being entered says nothing');
update offers set published_at = now();
select is((select detail from partner_notices where kind = 'offer'), '{"amount_cents": 5000000, "term_months": 12, "payment_cents": 50000, "payment_frequency": "weekly"}'::jsonb,
  'a published offer: its terms only');
update offers set published_at = published_at; -- a published offer never changes (offer_publish's guard); its row can still be touched
select is((select count(*) from partner_notices where kind = 'offer'), 1::bigint, 'touching the published offer again makes no second email');

update opportunities set custom = jsonb_build_object('funded_amount', 5000000) where id = (select deal from fx);
update referrals set funded_at = now() where id = (select cop from fx);
select is((select detail ->> 'amount_cents' from partner_notices where kind = 'funded'), '5000000', 'funded, with the amount');

insert into payouts (client_id, partner_id, total_cents, paid_on, method) select client_id, partner_id, 50000, '2026-12-03', 'check' from referrals where id = (select cop from fx);
insert into commission_lines (client_id, partner_id, referral_id, opportunity_id, kind, amount_cents, status)
  select client_id, partner_id, id, opportunity_id, 'earned', 50000, 'approved' from referrals where id = (select cop from fx);
update commission_lines set status = 'paid', payout_id = (select id from payouts);
select is((select detail ->> 'amount_cents' from partner_notices where kind = 'commission_paid'), '50000', 'a commission paid, with the amount');

-- ---------------------------------------------------------------- the tick's claim

select is((select count(*) from public.partner_notices_claim(10)), 5::bigint, 'the tick claims the five unsent notices');
select results_eq($$ select distinct to_email, business, program from public.partner_notices_claim(10) $$, $$ select null::text, null::text, null::text where false $$,
  'a claimed notice is not claimed again while its lease runs');
select lives_ok($$ select public.partner_notice_done(n.id, true, null) from partner_notices n $$, 'each is marked sent');

select * from finish();
rollback;
