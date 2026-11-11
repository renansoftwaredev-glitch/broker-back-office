begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(129);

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

-- Lender tables (Funding Task 18, spec §5.3): lenders, their programs and agreements (every term nullable: "not stated"), commission
-- rules under the money rule, criteria that each name their source, and the broker profile. An agreement's end date keeps its vault
-- document 5 more years, and no vault recompute shortens that date (Task 7 carry).
-- Fixtures (superuser; rolled back at the end). Agency 1 has client A, agency 2 has client C, both on the funding pack and back-dated a
-- day. Each has a contact and a deal holding two stored vault documents: a lender agreement and a bank statement. A also has a backup
-- contact. Each client has one lender, and that lender one program; A's lender has an agreement (its document A's lender agreement) and
-- one commission rule.
-- M = owner of agency 1   S = staff (assigned to A, no grant)   G = staff (assigned to A, money grant on A)   D = admin of agency 1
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
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.n, 'funding', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, u.u::uuid from clients, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u)
  where name = 'A';
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
insert into contacts (client_id, first_name) select id, 'backup' from clients where name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind)
  select p.client_id, p.id, v.k, v.k, v.k from pipelines p, (values ('open'), ('won')) v (k);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, c.id, 'deal'
  from pipelines p
  join pipeline_stages s on s.pipeline_id = p.id and s.kind = 'open'
  join contacts c on c.client_id = p.client_id and c.first_name like 'c_';
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, v.class, v.f, 'application/pdf', 1, 'stored', 'staff', '2026-10-01', o.client_id || '/' || gen_random_uuid()
  from opportunities o, (values ('lender_agreement', 'lender-agreement-1.pdf'), ('bank_statement', 'bank-statement-1.pdf')) v (class, f);
insert into lenders (client_id, name, class, status, manager_contact_id)
  select c.client_id, case cl.name when 'A' then 'Fora Financial' else 'Lender C' end, 'term', 'active', c.id
  from contacts c join clients cl on cl.id = c.client_id where c.first_name like 'c_';
insert into lender_programs (client_id, lender_id, key, name, type, products) select client_id, id, 'fora_iso', 'ISO program', 'iso', '{Term loan}' from lenders;
insert into lender_agreements (client_id, lender_id, program_id, vault_document_id)
  select l.client_id, l.id, p.id, d.id
  from lenders l
  join lender_programs p on p.lender_id = l.id
  join vault_documents d on d.client_id = l.client_id and d.class = 'lender_agreement'
  where l.name = 'Fora Financial';
insert into lender_commission_rules (client_id, agreement_id, product, position, rate_bp, basis)
  select client_id, id, 'Term loan', 1, 300, 'funded_amount' from lender_agreements;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from lenders where name = 'Fora Financial') as l,
  (select id from lenders where name = 'Lender C') as l_c,
  (select id from lender_agreements) as agr,
  (select d.id from vault_documents d join clients cl on cl.id = d.client_id where cl.name = 'A' and d.class = 'lender_agreement') as agr_doc,
  (select d.id from vault_documents d join clients cl on cl.id = d.client_id where cl.name = 'A' and d.class = 'bank_statement') as statement,
  (select d.id from vault_documents d join clients cl on cl.id = d.client_id where cl.name = 'C' and d.class = 'lender_agreement') as doc_c,
  (select o.id from opportunities o join clients cl on cl.id = o.client_id where cl.name = 'A') as deal,
  (select s.id from pipeline_stages s join clients cl on cl.id = s.client_id where cl.name = 'A' and s.kind = 'open') as open_stage,
  (select s.id from pipeline_stages s join clients cl on cl.id = s.client_id where cl.name = 'A' and s.kind = 'won') as won,
  (select id from contacts where first_name = 'backup') as backup,
  (select id from contacts where first_name = 'cC') as cc;
grant select on fx to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- staff S (assigned to A, no grant; MFA done)
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;

-- the money rule: commission rules are hidden from staff without the money grant (spec §13)
select is((select count(*) from lender_commission_rules), 0::bigint, 'staff without the money grant read no commission rule');
select throws_ok($$insert into lender_commission_rules (client_id, agreement_id, rate_bp) select a, agr, 300 from fx$$, '42501', null,
  'nor write one');
-- fix round 1, M3: no where and no returning, so only the update and delete policies stand in the way (G reads the rule below)
select lives_ok($$update lender_commission_rules set rate_bp = 0$$, 'an update changes no rule');
select lives_ok($$delete from lender_commission_rules$$, 'a delete removes none');
select is((select count(*) from lenders) + (select count(*) from lender_programs) + (select count(*) from lender_agreements), 3::bigint,
  'staff read their client''s lender, program and agreement');

-- criteria: every stated criterion names its source and the day it was verified (spec §5.3, DL §9.3)
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, min_months) select a, l, 'Term loan', 6 from fx$$, '23514', null, 'a stated criterion needs its source');
select lives_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources) select a, l, 'Term loan', 6, '{"min_months": {"source": "https://www.forafinancial.com/requirements/", "verified_on": "2026-10-08"}}' from fx$$, 'a criterion with its source is accepted');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources)
  select a, l, 'Line of credit', 6, '{"min_months": {"source": "Relationship manager"}}' from fx$$, '23514', null, 'a source names the day it was verified');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources)
  select a, l, 'Line of credit', 6, '{"min_months": {"source": "Relationship manager", "verified_on": "2026-02-30"}}' from fx$$, '23514', null,
  'the verified day is a real day');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources)
  select a, l, 'Line of credit', 6, '{"min_months": {"source": " ", "verified_on": "2026-10-08"}}' from fx$$, '23514', null, 'a source is not blank');
-- fix round 1, M1: nor only a tab, a newline or a no-break space (U+00A0), which btrim let through
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources)
  select a, l, 'Line of credit', 6, '{"min_months": {"source": "\t", "verified_on": "2026-10-08"}}' from fx$$, '23514', null, 'a tab is not a source');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources)
  select a, l, 'Line of credit', 6, '{"min_months": {"source": " \n ", "verified_on": "2026-10-08"}}' from fx$$, '23514', null, 'a newline is not a source');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources)
  select a, l, 'Line of credit', 6, '{"min_months": {"source": "\u00a0", "verified_on": "2026-10-08"}}' from fx$$, '23514', null,
  'a no-break space is not a source');
select throws_ok($$update lender_criteria set min_score = 570 where product = 'Term loan'$$, '23514', null,
  'each stated criterion needs its own source');
select lives_ok($$update lender_criteria set min_score = 570, score_model = null,
  sources = sources || '{"min_score": {"source": "https://www.forafinancial.com/requirements/", "verified_on": "2026-10-08"}}' where product = 'Term loan'$$,
  'a second criterion with its source is accepted');
-- fix round 1, FR43: a stated annual revenue (Fora's "$240,000 a year") is its own column, needs its own source and is a positive amount
select throws_ok($$update lender_criteria set min_annual_revenue_cents = 24000000 where product = 'Term loan'$$, '23514', null,
  'a stated annual revenue needs its source');
select throws_ok($$update lender_criteria set min_annual_revenue_cents = 0,
  sources = sources || '{"min_annual_revenue_cents": {"source": "https://www.forafinancial.com/requirements/", "verified_on": "2026-10-08"}}' where product = 'Term loan'$$,
  '23514', null, 'an annual revenue floor is a positive amount');
select lives_ok($$update lender_criteria set min_annual_revenue_cents = 24000000,
  sources = sources || '{"min_annual_revenue_cents": {"source": "https://www.forafinancial.com/requirements/", "verified_on": "2026-10-08"}}' where product = 'Term loan'$$,
  'an annual revenue with its source is accepted');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product) select a, l, 'Term loan' from fx$$, '23505', null,
  'one criteria row per lender and product');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product) select a, l, 'Factoring' from fx$$, '23514', null,
  'the product is one of the funding pack''s (FR29)');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, excluded_states, sources)
  select a, l, 'SBA', '{nv}', '{"excluded_states": {"source": "Relationship manager", "verified_on": "2026-10-08"}}' from fx$$, '23514', null,
  'an excluded state is its two capital letters');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, required_documents, sources)
  select a, l, 'SBA', '{payslip}', '{"required_documents": {"source": "Relationship manager", "verified_on": "2026-10-08"}}' from fx$$, '23514', null,
  'a required document is a vault class');
-- Task 21 fix round 1, M4: a source written as a web address is an https one, and so is a research page kept with it
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources)
  select a, l, 'Equipment', 6, '{"min_months": {"source": "http://lender.example.com/rules", "verified_on": "2026-10-08"}}' from fx$$, '23514', null,
  'a source starting with http is an https address');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources)
  select a, l, 'Equipment', 6, '{"min_months": {"source": "Lender page", "url": "http://lender.example.com", "verified_on": "2026-10-08"}}' from fx$$, '23514',
  null, 'a research page kept with a source is an https address');
select lives_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources)
  select a, l, 'Equipment', 6, '{"min_months": {"source": "https://lender.example.com/rules", "url": "https://lender.example.com", "verified_on": "2026-10-08"}}'
  from fx$$, 'https sources and pages are accepted');

-- lenders: where the login is kept, never the password (spec §2, DL §9.1)
select throws_ok($$update lenders set credentials_location = 'password: hunter2'$$, '23514', null, 'a password is not a location');
select throws_ok($$update lenders set credentials_location = 'Shared vault, PASSWORD : x'$$, '23514', null, 'in any case and spacing');
select lives_ok($$update lenders set credentials_location = '1Password, entry "Fora portal"'$$, 'a password manager''s name is a location');
select throws_ok($$update lenders set conduct_notes = 'Owner SSN 123-45-6789 on file'$$, 'CR020', null,
  'an SSN typed into the conduct notes is refused (CR020)');
-- Task 21 fix round 1, M2: a member adds a lender as a prospect; any other status comes through lender_set_status, which audits it
select throws_ok($$insert into lenders (client_id, name, class, status) select a, 'Active at once', 'term', 'active' from fx$$, '42501', null,
  'a member cannot add a lender with a status other than prospect');
select lives_ok($$insert into lenders (client_id, name, class, status) select a, 'Status prospect', 'term', 'prospect' from fx$$, 'a member adds a prospect');
reset role;
select lives_ok($$insert into lenders (client_id, name, class, status)
  select a, 'Status ' || s, 'term', s from fx, unnest(array['applying', 'active', 'paused', 'offboarded']) s$$,
  'every relationship status is held: prospect, applying, active, paused, offboarded (FR37); a seed writes one at insert');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select lives_ok($$insert into lenders (client_id, name, class)
  select a, 'Class ' || k, k from fx, unnest(array['mca', 'revenue_based', 'term', 'equipment', 'bank_sba', 'card_issuer', 'personal', 'marketplace']) k$$,
  'every lender class is held, a marketplace included (FR36, FR37, FR42)');
select throws_ok($$insert into lenders (client_id, name, class) select a, 'Payday', 'payday' from fx$$, '23514', null, 'no other class');
select throws_ok($$insert into lenders (client_id, name, class) select a, 'Fora Financial', 'term' from fx$$, '23505', null,
  'a lender''s name is unique for the client');
select throws_ok($$update lenders set backup_contact_id = (select cc from fx) where id = (select l from fx)$$, '23503', null,
  'the backup contact is the same client''s');
select lives_ok($$update lenders set backup_contact_id = (select backup from fx) where id = (select l from fx)$$, 'staff name the backup contact');
select lives_ok($$delete from contacts where id = (select backup from fx)$$, 'the backup contact is deleted');
select is((select backup_contact_id from lenders where id = (select l from fx)), null, 'and the lender keeps no pointer to it');

-- programs
select throws_ok($$insert into lender_programs (client_id, lender_id, key, name) select a, l, 'fora_iso', 'Again' from fx$$, '23505', null,
  'a program key is unique for the client');
select throws_ok($$insert into lender_programs (client_id, lender_id, key, name, products) select a, l, 'fora_x', 'X', '{Factoring}' from fx$$,
  '23514', null, 'a program''s products are the funding pack''s');
select throws_ok($$insert into lender_programs (client_id, lender_id, key, name, url) select a, l, 'fora_y', 'Y', 'javascript:alert(1)' from fx$$,
  '23514', null, 'a program URL is a web address');
-- fix round 1, M8: the composite keys keep each row on its own client's lender, and an agreement's program on its own lender
select throws_ok($$insert into lender_programs (client_id, lender_id, key, name) select a, l_c, 'c_iso', 'C' from fx$$, '23503', null,
  'a program cannot name another client''s lender');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product) select a, l_c, 'SBA' from fx$$, '23503', null,
  'nor can criteria');
select throws_ok($$insert into lender_agreements (client_id, lender_id) select a, l_c from fx$$, '23503', null, 'nor an agreement');
select lives_ok($$insert into lender_programs (client_id, lender_id, key, name)
  select a, (select id from lenders where name = 'Status prospect'), 'other_iso', 'Other' from fx$$, 'another lender of A has a program');
select throws_ok($$insert into lender_agreements (client_id, lender_id, program_id)
  select a, l, (select id from lender_programs where key = 'other_iso') from fx$$, '23503', null, 'an agreement''s program is its own lender''s');

-- agreements: every term may be unstated; the document is the same client's lender agreement (FC1)
select throws_ok($$insert into lender_agreements (client_id, lender_id, vault_document_id) select a, l, doc_c from fx$$, '23503', null,
  'an agreement cannot point at another client''s vault document');
select throws_ok($$insert into lender_agreements (client_id, lender_id, vault_document_id) select a, l, statement from fx$$, '22023', null,
  'an agreement''s document is a lender agreement');
select lives_ok($$insert into lender_agreements (client_id, lender_id) select a, l from fx$$, 'an agreement with no term stated is accepted');
select is((select num_nonnulls(signed_on, ends_on, term_months, auto_renew, notice_days, renewal_check_days, clawback_days,
                               clawback_returns_after_repayment, extra_client_fee_allowed, non_circumvention, prospect_protection, exclusivity,
                               insurance_duty, data_security_duty, volume_minimum_cents, section_refs, counsel_reviewed_on)
           from lender_agreements where vault_document_id is null), 0, 'each of its terms is null: "not stated"');
select throws_ok($$update lender_agreements set signed_on = '2026-10-01', ends_on = '2026-09-30' where id = (select agr from fx)$$, '23514', null,
  'an agreement does not end before it is signed');
select throws_ok($$update lender_agreements set exclusivity = 'Exclusive for 4111 1111 1111 1111' where id = (select agr from fx)$$, 'CR020', null,
  'a card number typed into a term is refused (CR020)');
-- fix round 1, M5: grow-only retention would keep a mistyped far date forever, so dates stop before 2200
select throws_ok($$update lender_agreements set ends_on = '2207-12-31' where id = (select agr from fx)$$, '23514', null, 'an end date is before 2200');
select throws_ok($$update lender_agreements set signed_on = '2200-01-01' where id = (select agr from fx)$$, '23514', null, 'so is a signing date');
select is((select retain_until from vault_documents where id = (select statement from fx)), null, 'before: the statement on the open deal has no date');
select lives_ok($$update lender_agreements set ends_on = '2027-12-31' where id = (select agr from fx)$$, 'staff set the agreement''s end date');
select ok((select retain_until = '2032-12-31' from vault_documents where id = (select agr_doc from fx)), 'an ended agreement keeps its document 5 more years');
select is((select retain_until from vault_documents where id = (select statement from fx)), null,
  'and only its own document: the statement''s date is unchanged (fix round 1, M2)');

-- Task 7 carry: the vault's own recomputes never clear or shorten that date
reset role;
update vault_documents set received_on = '2026-10-05' where id = (select agr_doc from fx);
select is((select retain_until from vault_documents where id = (select agr_doc from fx)), '2032-12-31'::date,
  'the document''s recompute (vault_documents_retain) keeps the agreement''s date');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
update opportunities set stage_id = (select won from fx), status = 'won', closed_at = now() where id = (select deal from fx);
select isnt((select retain_until from vault_documents where id = (select statement from fx)), null,
  'closing the deal dates the bank statement on it (the deal recompute ran)');
select is((select retain_until from vault_documents where id = (select agr_doc from fx)), '2032-12-31'::date,
  'and keeps the agreement''s date');
update opportunities set stage_id = (select open_stage from fx), status = 'open', closed_at = null where id = (select deal from fx);
select is((select array[retain_until, (select retain_until from vault_documents where id = (select agr_doc from fx))]
           from vault_documents where id = (select statement from fx)),
  array[null, '2032-12-31']::date[], 'reopening the deal clears the statement''s date and keeps the agreement''s');
select lives_ok($$update lender_agreements set ends_on = '2027-06-30' where id = (select agr from fx)$$, 'the end date is moved earlier');
select is((select retain_until from vault_documents where id = (select agr_doc from fx)), '2032-12-31'::date, 'and the document keeps the later date');
select lives_ok($$update lender_agreements set ends_on = '2028-12-31' where id = (select agr from fx)$$, 'the end date is moved later');
select is((select retain_until from vault_documents where id = (select agr_doc from fx)), '2033-12-31'::date, 'and the document is kept longer');

-- ---------------------------------------------------------------- staff G (assigned to A, money grant on A; MFA done)
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2'); end $$;

select is((select count(*) from lender_commission_rules), 1::bigint, 'staff with the money grant read it');
select is((select rate_bp from lender_commission_rules), 300, 'unchanged by the staff member without the money grant (fix round 1, M3)');
select lives_ok($$insert into lender_commission_rules (client_id, agreement_id, product, position, rate_bp, basis, renewal_rate_bp)
  select a, agr, 'Merchant cash advance', 2, 800, 'funded_amount', 400 from fx$$, 'and write one');
select throws_ok($$insert into lender_commission_rules (client_id, agreement_id, rate_bp) select a, agr, 10001 from fx$$, '23514', null,
  'a rate is at most 10000 basis points');
select throws_ok($$insert into lender_commission_rules (client_id, agreement_id, basis) select a, agr, 'gross' from fx$$, '23514', null,
  'the basis is the funded amount, the net disbursed or other');
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal1'); end $$;
select is((select count(*) from lender_commission_rules), 0::bigint, 'without MFA the money grant reads nothing');

-- ---------------------------------------------------------------- owner M (MFA done)
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;

select is((select count(*) from lender_commission_rules), 2::bigint, 'an owner reads every commission rule of the agency''s clients');
select lives_ok($$insert into broker_profiles (client_id, legal_name, website, phone, states_served, trade_references)
  select a, 'Trifecta Funding LLC', 'https://trifectafunding.com', '+15555550100', '{FL,NY}', '[{"name": "A lender"}]' from fx$$,
  'the broker profile is entered');
select throws_ok($$insert into broker_profiles (client_id) select a from fx$$, '23505', null, 'one broker profile per client');
select throws_ok($$update broker_profiles set address = '1 Main St, owner SSN 123-45-6789'$$, 'CR020', null, 'an SSN typed into the address is refused (CR020)');
select throws_ok($$update broker_profiles set phone = '555-1234'$$, '23514', null, 'the phone is E.164');
select throws_ok($$update broker_profiles set trade_references = '[{"name": "A lender", "note": "SSN 123-45-6789"}]'$$, 'CR020', null,
  'an SSN typed into a trade reference is refused (CR020; fix round 1, M6)');

-- ---------------------------------------------------------------- Task 21: a lender's status changes only through lender_set_status
-- Staff pause or offboard a lender (FR39); the change is audited with the status only. The fixture lender l is active.
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;

select lives_ok($$select lender_set_status((select l from fx), 'paused')$$, 'staff pause a lender');
select is((select status from lenders where id = (select l from fx)), 'paused', 'the lender is paused');
select isnt(coalesce(current_setting('trifecta.lender_status', true), ''), 'on', 'the switch is off again once the status is set');
select throws_ok($$update lenders set status = 'active' where id = (select l from fx)$$, '42501', null, 'status changes only through lender_set_status');
select lives_ok($$update lenders set conduct_notes = 'Paused while its portal is down', status = status where id = (select l from fx)$$,
  'other columns still change directly, and naming the same status is no change');
select throws_ok($$select lender_set_status((select l from fx), 'closed')$$, '22023', null, 'a status outside the list is refused');
select throws_ok($$select lender_set_status((select l from fx), null)$$, '22023', null, 'and so is no status');
select lives_ok($$select lender_set_status((select l from fx), 'paused')$$, 'setting the status it already has is accepted');
reset role;
select is((select action || ':' || (after ->> 'status') from audit_log order by id desc limit 1), 'lender.status_changed:paused', 'the status change is audited');
select is((select array[before::text, after::text, object_type, object_id, actor_user_id::text, client_id::text]
           from audit_log where action = 'lender.status_changed'),
  array['{"status": "active"}', '{"status": "paused"}', 'lender', (select l from fx)::text, '44444444-4444-4444-4444-444444444444', (select a from fx)::text],
  'once, with the status alone before and after, the lender, the actor and the client (an unchanged status writes no row)');

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal1'); end $$;
select throws_ok($$select lender_set_status((select l from fx), 'active')$$, '42501', null, 'without MFA staff cannot change a status');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select lender_set_status((select l from fx), 'active')$$, '42501', 'client not found',
  'the other agency''s owner cannot change A''s lender');
select throws_ok($$select lender_set_status(999999999, 'active')$$, '42501', 'client not found', 'and gets the same answer for a lender that does not exist');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$update lenders set status = 'active' where id = (select l from fx)$$, '42501', null, 'nor does an owner change it directly');
select lives_ok($$select lender_set_status((select l from fx), 'active')$$, 'the owner makes it active again');
select is((select status from lenders where id = (select l from fx)), 'active', 'and it is active');
reset role;
select throws_ok($$update lenders set status = 'offboarded' where id = (select l from fx)$$, '42501', null, 'not even the superuser skips the function');

-- ---------------------------------------------------------------- fix round 1, M4: only owners and admins delete a lender or an agreement
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;

select is_empty($$delete from lender_agreements returning id$$, 'staff delete no agreement');
select is_empty($$delete from lenders returning id$$, 'nor a lender (they pause or offboard it)');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select isnt_empty($$delete from lender_agreements where lender_id = (select l from fx) and vault_document_id is null returning id$$,
  'an admin deletes an agreement');
select isnt_empty($$delete from lenders where id = (select l from fx) returning id$$, 'and a lender');
select is((select count(*) from lender_programs where lender_id = (select l from fx)) + (select count(*) from lender_agreements where lender_id = (select l from fx))
          + (select count(*) from lender_criteria where lender_id = (select l from fx)) + (select count(*) from lender_commission_rules),
  0::bigint, 'which takes its programs, agreements, criteria and commission rules with it');

-- ---------------------------------------------------------------- owner M2 of the other agency (MFA done)
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;

select is((select count(*) from lenders l where l.client_id = (select a from fx))
          + (select count(*) from lender_programs where client_id = (select a from fx))
          + (select count(*) from lender_agreements where client_id = (select a from fx))
          + (select count(*) from lender_commission_rules where client_id = (select a from fx))
          + (select count(*) from lender_criteria where client_id = (select a from fx))
          + (select count(*) from broker_profiles where client_id = (select a from fx)),
  0::bigint, 'the other agency reads nothing of A''s lenders');

-- ---------------------------------------------------------------- Task 22: Mark submitted moves the tracker deal and adds its follow-up
-- Fixtures (superuser): A's lender programs pipeline (applying 3, submitted 4, onboarding_call 5, declined 10, lost) and nine prospect
-- lenders, each with one program. Greenbox states "1 business day", Fora 4 hours, Celtic Bank about 48 hours, the others no reply time.
-- Tracker deals at applying: Greenbox, OnDeck (owned by M, so its follow-up goes to M), Fora, Biz2Credit and Lendflow. Celtic Bank's
-- tracker deal is at Declined (lost, closed), T Bank's at Onboarding call (past Submitted), and Rapid's "tracker" is a deal of A's business
-- funding pipeline, which has a submitted stage too (fix round 2). Kapitus has none yet. A's time zone is UTC, so its local date is today in UTC. The expected dates are computed here,
-- before any role switch (FC2: authenticated has no usage on private).
reset role;
insert into pipelines (client_id, key, name) select a, 'lender_programs', 'Lender programs' from fx;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind from pipelines p,
    (values ('applying', 'Applying', 3, 'open'), ('submitted', 'Submitted', 4, 'open'), ('onboarding_call', 'Onboarding Call', 5, 'open'),
            ('declined', 'Declined', 10, 'lost')) v (k, n, pos, kind)
  where p.key = 'lender_programs';
insert into lenders (client_id, name, class)
  select a, v.n, 'mca' from fx,
    (values ('Greenbox Capital'), ('OnDeck'), ('Fora'), ('Biz2Credit'), ('Kapitus'), ('Lendflow'), ('Celtic Bank'), ('T Bank'), ('Rapid Finance')) v (n);
insert into lender_programs (client_id, lender_id, key, name, reply_hours, reply_text)
  select l.client_id, l.id, v.k, v.pn, v.h, v.t
  from lenders l
  join (values ('Greenbox Capital', 'greenbox_capital_iso', 'Greenbox Capital ISO', null, '1 business day'),
               ('OnDeck', 'ondeck_partner', 'OnDeck partner program', null, null),
               ('Fora', 'fora_financial_broker', 'Fora Financial broker program', 4, '4 hours'),
               ('Biz2Credit', 'biz2credit_partner', 'Biz2Credit partner program', null, null),
               ('Kapitus', 'kapitus_sales_partner', 'Kapitus Sales Partner', null, null),
               ('Lendflow', 'lendflow', 'Lendflow', null, null),
               ('Celtic Bank', 'celtic_bank_referral', 'Celtic Bank referral', 48, 'about 48 hours'),
               ('T Bank', 't_bank_broker_referral', 'T Bank broker referral', null, null),
               ('Rapid Finance', 'rapid_finance_broker', 'Rapid Finance broker program', null, null)) v (n, k, pn, h, t) on v.n = l.name;
insert into opportunities (client_id, pipeline_id, stage_id, name, owner_user_id, status, closed_at)
  select p.client_id, s.pipeline_id, s.id, p.name,
         case p.key when 'ondeck_partner' then '11111111-1111-1111-1111-111111111111'::uuid end,
         s.kind, case when s.kind = 'open' then null else '2026-10-01 12:00+00'::timestamptz end
  from lender_programs p
  join pipeline_stages s on s.client_id = p.client_id
   and s.key = case p.key when 'celtic_bank_referral' then 'declined' when 't_bank_broker_referral' then 'onboarding_call' else 'applying' end
  where p.key in ('greenbox_capital_iso', 'ondeck_partner', 'fora_financial_broker', 'biz2credit_partner', 'lendflow', 'celtic_bank_referral',
                  't_bank_broker_referral');
update lender_programs p set opportunity_id = o.id from opportunities o where o.client_id = p.client_id and o.name = p.name;
-- fix round 2: another pipeline with its own submitted stage, so only the Lender programs pipeline check refuses Rapid's deal
insert into pipelines (client_id, key, name) select a, 'business_funding', 'Business funding' from fx;
insert into pipeline_stages (client_id, pipeline_id, key, name, position)
  select p.client_id, p.id, v.k, v.n, v.pos from pipelines p, (values ('new_application', 'New Application', 0), ('submitted', 'Submitted', 6)) v (k, n, pos)
  where p.key = 'business_funding';
insert into opportunities (client_id, pipeline_id, stage_id, name)
  select s.client_id, s.pipeline_id, s.id, 'Business funding deal'
  from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.key = 'business_funding' and s.key = 'new_application';
update lender_programs set opportunity_id = (select id from opportunities where name = 'Business funding deal') where key = 'rapid_finance_broker';

create temp table pfx as
select
  (select id from lender_programs where key = 'greenbox_capital_iso') as greenbox,
  (select id from lender_programs where key = 'ondeck_partner') as ondeck,
  (select id from lender_programs where key = 'fora_financial_broker') as fora,
  (select id from lender_programs where key = 'biz2credit_partner') as biz2credit,
  (select id from lender_programs where key = 'lendflow') as lendflow,
  (select id from lender_programs where key = 'kapitus_sales_partner') as kapitus,
  (select id from lender_programs where key = 'celtic_bank_referral') as celtic,
  (select id from lender_programs where key = 't_bank_broker_referral') as tbank,
  (select id from lender_programs where key = 'rapid_finance_broker') as rapid,
  (select opportunity_id from lender_programs where key = 'greenbox_capital_iso') as greenbox_tracker,
  (select opportunity_id from lender_programs where key = 'celtic_bank_referral') as celtic_tracker,
  (select opportunity_id from lender_programs where key = 't_bank_broker_referral') as tbank_tracker,
  private.add_business_days((now() at time zone 'UTC')::date, 1) as due1,
  private.add_business_days((now() at time zone 'UTC')::date, 3) as due3,
  -- fix round 1, M1: UTC+14 and UTC-11; at any moment at least one of their dates differs from UTC's
  private.add_business_days((now() at time zone 'Pacific/Kiritimati')::date, 3) as due3_kiritimati,
  private.add_business_days((now() at time zone 'Pacific/Pago_Pago')::date, 3) as due3_pago;
grant select on pfx to authenticated;
-- each press's task id, written by its own statement: a query does not see rows a function it calls inserts (its snapshot is older)
create temp table marked (program text primary key, task bigint);
grant select, insert on marked to authenticated;
-- fix round 1, I1: the two deals past Submitted as they were before any press
create temp table before_presses as
  select o.id, o.stage_id, o.status, o.closed_at, (select count(*) from tasks t where t.opportunity_id = o.id) as tasks
  from opportunities o where o.id in ((select celtic_tracker from pfx), (select tbank_tracker from pfx));
grant select on before_presses to authenticated;

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;

insert into marked select 'greenbox', program_mark_submitted((select greenbox from pfx));
insert into marked select 'ondeck', program_mark_submitted((select ondeck from pfx));
insert into marked select 'fora', program_mark_submitted((select fora from pfx));
select is((select due_at::date from tasks where id = (select task from marked where program = 'greenbox')), (select due1 from pfx),
  'Greenbox replies within 1 business day');
select is((select due_at::date from tasks where id = (select task from marked where program = 'ondeck')), (select due3 from pfx),
  'no stated reply time: 3 business days');
select is((select s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select greenbox_tracker from pfx)), 'submitted',
  'the tracker deal moves to Submitted');
select is((select array[due_at::text, title, assignee_user_id::text] from tasks where opportunity_id = (select greenbox_tracker from pfx)),
  array[(((select due1 from pfx) + time '17:00') at time zone 'UTC')::text, 'Follow up: Greenbox Capital ISO application', '44444444-4444-4444-4444-444444444444'],
  'the follow-up is due at 17:00 client-local, names the program and goes to whoever marked it when the deal has no owner');
-- fix round 1, M2
select is((select assignee_user_id::text from tasks where id = (select task from marked where program = 'ondeck')), '11111111-1111-1111-1111-111111111111',
  'a deal with an owner: its follow-up goes to the owner, not to whoever marked it');
select is((select due_at from tasks where id = (select task from marked where program = 'fora')), now() + interval '4 hours',
  'a reply time stated in hours: due that many hours from now (Fora, 4 hours)');
select is(program_mark_submitted((select greenbox from pfx)), (select id from tasks where opportunity_id = (select greenbox_tracker from pfx)),
  'pressed again, it returns the open follow-up');
select is((select count(*) from tasks where opportunity_id = (select greenbox_tracker from pfx))
          || ':' || (select count(*) from activities where opportunity_id = (select greenbox_tracker from pfx) and type = 'stage_change'),
  '1:1', 'and adds no second task or stage change');
select throws_ok($$select program_mark_submitted((select kapitus from pfx))$$, '22023', 'Start the application first.',
  'a program with no tracker deal is refused');
select throws_ok($$select program_mark_submitted((select rapid from pfx))$$, '22023', 'Start the application first.',
  'and so is one whose deal is not in the Lender programs pipeline (fix round 1, M2)');
-- fix round 1, I1: a stale button or a direct call never moves a deal back to Submitted or reopens a closed one
select throws_ok($$select program_mark_submitted((select celtic from pfx))$$, '22023', 'This application is already past Submitted.',
  'a tracker deal at Declined (lost) is refused');
select throws_ok($$select program_mark_submitted((select tbank from pfx))$$, '22023', 'This application is already past Submitted.',
  'and so is one at a later open stage (Onboarding call)');
select is((select array_agg(row(o.stage_id, o.status, o.closed_at, (select count(*) from tasks t where t.opportunity_id = o.id))::text order by o.id)
           from opportunities o where o.id in ((select celtic_tracker from pfx), (select tbank_tracker from pfx))),
  (select array_agg(row(b.stage_id, b.status, b.closed_at, b.tasks)::text order by b.id) from before_presses b),
  'both keep their stage, status, closed date and tasks');

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal1'); end $$;
select throws_ok($$select program_mark_submitted((select biz2credit from pfx))$$, '42501', null, 'without MFA staff cannot mark a program submitted');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select program_mark_submitted((select biz2credit from pfx))$$, '42501', 'client not found',
  'the other agency''s owner cannot mark A''s program');
select throws_ok($$select program_mark_submitted(999999999)$$, '42501', 'client not found', 'and gets the same answer for a program that does not exist');

-- fix round 1, M1: "today" is the client's own date, and 17:00 is its own time
reset role;
update clients set timezone = 'Pacific/Kiritimati' where id = (select a from fx);
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
insert into marked select 'biz2credit', program_mark_submitted((select biz2credit from pfx));
select is((select due_at from tasks where id = (select task from marked where program = 'biz2credit')),
  ((select due3_kiritimati from pfx) + time '17:00') at time zone 'Pacific/Kiritimati', 'at UTC+14: 3 business days after today there, at 17:00 there');
reset role;
update clients set timezone = 'Pacific/Pago_Pago' where id = (select a from fx);
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
insert into marked select 'lendflow', program_mark_submitted((select lendflow from pfx));
select is((select due_at from tasks where id = (select task from marked where program = 'lendflow')),
  ((select due3_pago from pfx) + time '17:00') at time zone 'Pacific/Pago_Pago', 'at UTC-11: 3 business days after today there, at 17:00 there');

-- ---------------------------------------------------------------- catalog
reset role;

select ok((select p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']
                  and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
                  and not has_function_privilege('service_role', p.oid, 'execute')
           from pg_proc p where p.oid = 'private.lender_agreement_retain()'::regprocedure),
  'the agreement''s retention trigger is a postgres-owned definer that no API role may call (FC1)');
select is((select array_agg(has_function_privilege(r, 'public.lender_criteria_sourced(jsonb, jsonb)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, true, true], 'the source check is executable by members and the service role, whose writes it checks');
select is(array(select g.col from (select c.relname || '.' || substring(pg_get_triggerdef(t.oid) from 'reject_sensitive\(''([a-z_]+)''\)') as col
                                   from pg_trigger t join pg_class c on c.oid = t.tgrelid
                                   where c.relnamespace = 'public'::regnamespace and c.relname ~ '^(lender|broker)'
                                     and t.tgfoid = 'private.reject_sensitive()'::regprocedure) g
                order by g.col collate "C"),
  array['broker_profiles.address', 'broker_profiles.trade_references', 'lender_agreements.data_security_duty', 'lender_agreements.exclusivity',
        'lender_agreements.insurance_duty', 'lender_agreements.non_circumvention', 'lender_agreements.prospect_protection',
        'lender_commission_rules.payout_timing', 'lender_criteria.hard_pull_when', 'lender_programs.method', 'lender_programs.reply_text',
        'lenders.conduct_notes', 'lenders.credentials_location', 'lenders.support_desk', 'lenders.turn_time_source'],
  'every listed free-text column refuses a sensitive number');
select is((select proparallel from pg_proc where oid = 'public.lender_criteria_sourced(jsonb, jsonb)'::regprocedure), 'u'::"char",
  'the source check is parallel unsafe: it opens a subtransaction (fix round 1, M7)');
-- Task 21
select ok((select p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']
                  and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')
           from pg_proc p where p.oid = 'public.lender_set_status(bigint, text)'::regprocedure),
  'lender_set_status is a postgres-owned definer with an empty search_path, executable by members and not by anon');
select ok((select p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']
                  and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
                  and not has_function_privilege('service_role', p.oid, 'execute')
           from pg_proc p where p.oid = 'private.lenders_status_guard()'::regprocedure),
  'the status guard is a postgres-owned definer trigger function that no API role may call (FC1)');
select is((select pg_get_triggerdef(t.oid) ~ 'BEFORE INSERT OR UPDATE OF status ON public\.lenders FOR EACH ROW' from pg_trigger t
           where t.tgrelid = 'public.lenders'::regclass and t.tgfoid = 'private.lenders_status_guard()'::regprocedure),
  true, 'it runs before every insert of a lender and every update of its status (fix round 1, M2)');
-- fix round 1, M3: one read of the lender, locked, before the access check, so the client checked is the row's own
select ok((select position('for update' in prosrc) between 1 and position('require_client_access' in prosrc)
                  and array_length(string_to_array(prosrc, 'from public.lenders'), 1) = 2
           from pg_proc where oid = 'public.lender_set_status(bigint, text)'::regprocedure),
  'lender_set_status locks the lender row before it checks access, and reads it once');
-- Task 22
select ok((select p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']
                  and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')
           from pg_proc p where p.oid = 'public.program_mark_submitted(bigint)'::regprocedure),
  'program_mark_submitted is a postgres-owned definer with an empty search_path, executable by members and not by anon');

select * from finish();
rollback;
