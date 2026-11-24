begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(72);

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

-- Task FX-0 (funding compliance and bug fixes): the fee set per client and named in the consent, with no automatic percent (C397,
-- C398); the two no-disclosure reasons that rested on staff's word; client uploads closing their checklist tasks.
-- Fixtures (superuser; rolled back at the end). Agency 1 has client A (funding, Chicago time). A's Business funding pipeline has Docs
-- needed and Closing (open) and Funded (won). Each fee deal has its own contact (a fee consent is the contact's), sits at Closing with a
-- submission to L1 "Example Capital (Demo)" (term, its agreement allows a client fee, no commission rule) accepted and a stored funding
-- confirmation. LB "Bank Lender (Demo)" is a bank (class bank_sba). The deal "Offer deal" has an unpublished offer from each lender.
-- M = owner of agency 1   S = staff (assigned to A, no grant)   G = staff (assigned to A, money grant)
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a, (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                           ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key, timezone, created_at) select id, 'A', 'funding', 'America/Chicago', now() - interval '1 day' from agencies;
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, u.u::uuid from clients, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u);
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind
  from pipelines p, (values ('docs_needed', 1, 'open'), ('closing', 2, 'open'), ('funded', 3, 'won')) v (k, pos, kind);
insert into contacts (client_id, first_name)
  select c.id, v.n from clients c,
    unnest(array['none', 'legacy', 'net', 'funded', 'fixed', 'revoked', 'two', 'staff', 'offer', 'docs']) v (n);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select k.client_id, p.id, s.id, k.id, initcap(k.first_name) || ' deal', '{"product": "Term loan"}'
  from contacts k
  join pipelines p on p.client_id = k.client_id
  join pipeline_stages s on s.pipeline_id = p.id and s.key = case when k.first_name = 'docs' then 'docs_needed' else 'closing' end;
-- a second deal of the docs contact, with a checklist task of the same title: an upload closes only its own deal's; and a third, whose
-- contact changes after its link is made (fix round 1, M5)
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select o.client_id, o.pipeline_id, o.stage_id, o.contact_id, v.n, o.custom from opportunities o, unnest(array['Other docs deal', 'Moved docs deal']) v (n)
  where o.name = 'Docs deal';
insert into lenders (client_id, name, class, status)
  select c.id, v.n, v.class, 'active' from clients c, (values ('Example Capital (Demo)', 'term'), ('Bank Lender (Demo)', 'bank_sba')) v (n, class);
insert into lender_agreements (client_id, lender_id, extra_client_fee_allowed) select client_id, id, true from lenders;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', case when o.name = 'Offer deal' then 'offer' else 'accepted' end, now() - interval '3 days', '{}'
  from opportunities o join lenders l on l.client_id = o.client_id
  where l.name = 'Example Capital (Demo)' or o.name = 'Offer deal';
insert into offers (client_id, submission_id, opportunity_id, amount_cents)
  select s.client_id, s.id, s.opportunity_id, v.cents
  from submissions s join opportunities o on o.id = s.opportunity_id join lenders l on l.id = s.lender_id,
       (values ('term', 5000000), ('bank_sba', 5000000), ('term', 4000000)) v (class, cents)
  where o.name = 'Offer deal' and l.class = v.class;
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, 'funding_confirmation', 'funding-confirmation-1.pdf', 'application/pdf', 1, 'stored', 'staff', '2026-10-09',
         o.client_id || '/' || gen_random_uuid()
  from opportunities o;
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select id, 'fee_terms', 'Fee terms', 'Text of fee terms', sha256(convert_to('Text of fee terms', 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients;
-- the fee consents, as the link writes them when the client agrees (older first): legacy names no fee (made before FX-0)
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select k.client_id, k.id, 'fee_terms', t.id, t.body_sha256, 'granted', v.scope::jsonb, now() - v.age
  from contacts k
  join authorization_texts t on t.client_id = k.client_id
  join (values ('legacy', '{}', interval '2 days'), ('net', '{"fee_bp": 300, "fee_basis": "net_disbursed"}', interval '2 days'),
               ('funded', '{"fee_bp": 250, "fee_basis": "funded_amount"}', interval '2 days'), ('fixed', '{"fee_cents": 150000}', interval '2 days'),
               ('revoked', '{"fee_bp": 300, "fee_basis": "net_disbursed"}', interval '2 days'),
               ('two', '{"fee_bp": 500, "fee_basis": "net_disbursed"}', interval '3 days'), ('two', '{"fee_cents": 99900}', interval '2 days'),
               ('staff', '{"fee_cents": 70000}', interval '2 days')) v (n, scope, age) on v.n = k.first_name;
insert into authorizations (client_id, contact_id, kind, status, revokes_id, scope, captured_at)
  select a.client_id, a.contact_id, 'fee_terms', 'revoked', a.id, '{}', now() - interval '1 day'
  from authorizations a join contacts k on k.id = a.contact_id where k.first_name = 'revoked';
-- the docs deals' checklist tasks, and the link on Docs deal asking for two of them and one more
insert into tasks (client_id, contact_id, opportunity_id, title, checklist_stage_id, checklist_item)
  select o.client_id, o.contact_id, o.id, v.t, o.stage_id, v.n
  from opportunities o,
       (values (1, 'Collect the operating agreement'), (2, 'Collect the EIN confirmation letter'),
               (3, 'SBA deal: collect SBA Forms 1919 and 413 (413 current within 90 days) and the lender''s list')) v (n, t)
  where o.name in ('Docs deal', 'Other docs deal', 'Moved docs deal');
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select client_id, contact_id, id, sha256(convert_to('fx0-' || id, 'UTF8')), now() + interval '14 days' from opportunities
  where name in ('Docs deal', 'Offer deal', 'Moved docs deal');
insert into document_requests (client_id, link_id, kind, position, title, class)
  select l.client_id, l.id, 'document', v.n, v.t, 'business_document'
  from document_links l join opportunities o on o.id = l.opportunity_id and o.name = 'Docs deal',
       (values (1, 'The operating agreement'), (2, 'SBA deal: SBA Forms 1919 and 413 (413 current within 90 days) and the lender''s list'),
               (3, 'Bank statements for March')) v (n, t);
insert into document_requests (client_id, link_id, kind, position, title, class)
  select l.client_id, l.id, 'document', 1, 'The operating agreement', 'business_document'
  from document_links l join opportunities o on o.id = l.opportunity_id and o.name = 'Moved docs deal';
update opportunities set contact_id = (select id from contacts where first_name = 'none') where name = 'Moved docs deal';

create temp table fx as
select
  (select id from clients) as a,
  (select id from lenders where name = 'Example Capital (Demo)') as l1,
  (select id from lenders where name = 'Bank Lender (Demo)') as lb,
  (select id from contacts where first_name = 'offer') as c_offer,
  (select id from opportunities where name = 'Offer deal') as offer_deal,
  (select f.id from offers f join submissions s on s.id = f.submission_id join lenders l on l.id = s.lender_id where l.class = 'term' and f.amount_cents = 5000000) as offer_term,
  (select f.id from offers f where f.amount_cents = 4000000) as offer_open,
  (select f.id from offers f join submissions s on s.id = f.submission_id join lenders l on l.id = s.lender_id where l.class = 'bank_sba') as offer_bank,
  (select l.id from document_links l join opportunities o on o.id = l.opportunity_id where o.name = 'Docs deal') as link,
  (select l.id from document_links l join opportunities o on o.id = l.opportunity_id where o.name = 'Moved docs deal') as moved_link,
  (select l.id from document_links l join opportunities o on o.id = l.opportunity_id where o.name = 'Offer deal') as offer_link;
grant select on fx to authenticated;
create temp table deal as select o.name, o.id from opportunities o;
grant select on deal to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on function pg_temp.as(uuid, text) to authenticated;
-- mark(deal name, fee rate): Mark funded with L1, funded $50,000, net disbursed $48,000
create function pg_temp.mark(p_name text, p_fee_bp int default null) returns text language sql as $$
  select public.deal_mark_funded((select id from deal where name = p_name), (select l1 from fx), (now() at time zone 'America/Chicago')::date - 1,
                                 5000000, 4800000, p_fee_bp) ->> 'fee';
$$;
grant execute on function pg_temp.mark(text, int) to authenticated;
-- a fee consent's request on a new link for the offer contact (the link panel's call)
create function pg_temp.ask_fee(p_scope jsonb) returns bigint language sql as $$
  select public.document_link_create((select a from fx), (select c_offer from fx), null, now() + interval '14 days',
    jsonb_build_array(jsonb_build_object('kind', 'authorization', 'authorization_kind', 'fee_terms', 'scope', p_scope)), now() + interval '3 days');
$$;
grant execute on function pg_temp.ask_fee(jsonb) to authenticated;
-- the fee line of a deal, whoever reads (owned by the superuser, so row-level security does not hide it)
create temp view fee_of as
  select o.name, f.id, f.base_cents, f.rate_bp, to_jsonb(f) ->> 'basis' as basis, (to_jsonb(f) ->> 'fixed_cents')::bigint as fixed_cents,
         f.amount_cents, (to_jsonb(f) ->> 'authorization_id')::bigint as authorization_id
  from deal_fees f join opportunities o on o.id = f.opportunity_id;
grant select on fee_of to authenticated;

-- ---------------------------------------------------------------- the fee consent names the fee (C397)

-- F2-B: and the fee agreement's own 4 keys (authorization_scope_valid takes them only on the agreement's exact terms)
select is(public.authorization_scope_keys('fee_terms'),
  array['agreement_version', 'due_business_days', 'fee_basis', 'fee_bp', 'fee_cents', 'late_cents_per_business_day', 'late_max_business_days'],
  'a fee consent takes an amount, or a rate with what it applies to');

select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select throws_ok($$select pg_temp.ask_fee('{}')$$, '22023', null, 'a fee consent that names no fee is refused');
select lives_ok($$select pg_temp.ask_fee('{"fee_bp": 300, "fee_basis": "funded_amount"}')$$, 'a rate of the amount funded is a fee ...');
select lives_ok($$select pg_temp.ask_fee('{"fee_bp": 300, "fee_basis": "net_disbursed"}')$$, '... so is a rate of the net disbursed ...');
select lives_ok($$select pg_temp.ask_fee('{"fee_cents": 150000}')$$, '... and an amount');
select lives_ok($$select pg_temp.ask_fee('{"fee_cents": 0}')$$, 'staff may agree no fee with the client: $0');
select throws_ok($$select pg_temp.ask_fee('{"fee_bp": 300}')$$, '22023', null, 'a rate must say what it applies to');
select throws_ok($$select pg_temp.ask_fee('{"fee_basis": "net_disbursed"}')$$, '22023', null, 'what a rate applies to is not a fee by itself');
select throws_ok($$select pg_temp.ask_fee('{"fee_cents": 1000, "fee_bp": 300, "fee_basis": "net_disbursed"}')$$, '22023', null, 'an amount or a rate, not both');
select throws_ok($$select pg_temp.ask_fee('{"fee_bp": 5001, "fee_basis": "net_disbursed"}')$$, '22023', null, 'a rate is at most 50%');
select throws_ok($$select pg_temp.ask_fee('{"fee_bp": 2.5, "fee_basis": "net_disbursed"}')$$, '22023', null, 'a rate is whole basis points');
select throws_ok($$select pg_temp.ask_fee('{"fee_bp": 300, "fee_basis": "gross"}')$$, '22023', null, 'a rate applies to the amount funded or the net disbursed');
select throws_ok($$select pg_temp.ask_fee('{"fee_cents": -1}')$$, '22023', null, 'an amount is not negative ...');
select throws_ok($$select pg_temp.ask_fee('{"fee_cents": "1500"}')$$, '22023', null, '... and is a number of cents');
select throws_ok($$select pg_temp.ask_fee('{"fee_cents": 100000000001}')$$, '22023', null, '... at most $1,000,000,000');
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select throws_ok($$select pg_temp.ask_fee('{"fee_cents": 150000}')$$, 'CR007', null, 'staff without the money grant do not set a client''s fee (FR59)');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select pg_temp.ask_fee('{"fee_cents": 150000}')$$, 'an owner sets it');

-- ---------------------------------------------------------------- Mark funded: the agreed fee, never an automatic percent (C397, C398)

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is(pg_temp.mark('None deal'), 'no_fee_agreed', 'no fee consent: Mark funded makes no fee line, and says why ...');
select is((select count(*) from fee_of where name = 'None deal'), 0::bigint, '... no line at any percent');
select is((select fee_reason from commissions where opportunity_id = (select id from deal where name = 'None deal')), 'no_fee_agreed',
  '... and the commission row keeps the reason');
select is(pg_temp.mark('Legacy deal'), 'no_fee_agreed', 'a consent that names no fee (made before FX-0) makes no fee line');
select is(pg_temp.mark('Revoked deal'), 'no_fee_agreed', 'a revoked consent makes no fee line');

select throws_ok($$select pg_temp.mark('Net deal', 1000)$$, 'CR039', null, 'a rate typed at Mark funded that is not the agreed one is refused');
select is((select status from opportunities where name = 'Net deal'), 'open', '... and the deal stays open');
select is(pg_temp.mark('Net deal', 300), 'created', 'the agreed rate typed again is accepted');
select is((select array[base_cents, rate_bp, amount_cents]::bigint[] from fee_of where name = 'Net deal'), array[4800000, 300, 144000]::bigint[],
  '3% of the net disbursed: $1,440 on $48,000');
select is((select basis from fee_of where name = 'Net deal'), 'net_disbursed', '... on the base the client agreed to');
select is((select authorization_id from fee_of where name = 'Net deal'),
  (select a.id from authorizations a join contacts k on k.id = a.contact_id where k.first_name = 'net'), '... and the line names its consent');

select is(pg_temp.mark('Funded deal'), 'created', 'a rate of the amount funded ...');
select is((select array[base_cents, rate_bp, amount_cents]::bigint[] from fee_of where name = 'Funded deal'), array[5000000, 250, 125000]::bigint[],
  '... is figured on the funded amount: 2.5% of $50,000 is $1,250');

select throws_ok($$select pg_temp.mark('Fixed deal', 300)$$, 'CR039', null, 'a rate typed when the client agreed an amount is refused');
select is(pg_temp.mark('Fixed deal'), 'created', 'an agreed amount ...');
select is((select array[fixed_cents, amount_cents]::bigint[] from fee_of where name = 'Fixed deal'), array[150000, 150000]::bigint[], '... is the fee, $1,500');
select is((select rate_bp from fee_of where name = 'Fixed deal'), null::int, '... with no rate');
select is(pg_temp.mark('Two deal'), 'created', 'with two consents ...');
select is((select amount_cents from fee_of where name = 'Two deal'), 99900::bigint, '... the newest one in force is the agreed fee');

select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select is(pg_temp.mark('Staff deal'), 'created', 'staff without the money grant still mark a deal funded ...');
reset role;
select is((select amount_cents from fee_of where name = 'Staff deal'), 70000::bigint, '... and the line is the agreed fee');

-- ---------------------------------------------------------------- the fee line and its invoice keep the agreed fee

select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select throws_ok($$select fee_update((select id from fee_of where name = 'Net deal'), 999, 'to_invoice', null, null, null, null)$$, 'CR039', null,
  'the fee line''s rate is the agreed one: a change is refused');
select lives_ok($$select fee_update((select id from fee_of where name = 'Net deal'), 300, 'to_invoice', 'INV-1', null, null, null)$$,
  'the same rate saves ...');
select lives_ok($$select fee_update((select id from fee_of where name = 'Fixed deal'), null, 'to_invoice', null, null, null, null)$$,
  '... and so does no rate: the other fields change');
select is((select array[rate_bp, amount_cents]::bigint[] from fee_of where name = 'Net deal'), array[300, 144000]::bigint[], 'the fee is unchanged');
select lives_ok($$select fee_update((select id from fee_of where name = 'Net deal'), null, 'to_invoice', null, null, null, null)$$, 'clear the reference');

reset role;
insert into payment_settings (client_id) select a from fx;
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select lives_ok($$select fee_invoice((select id from fee_of where name = 'Fixed deal'), null)$$, 'Invoice this fee ...');
select is((select total_cents from invoices where deal_fee_id = (select id from fee_of where name = 'Fixed deal')), 150000::bigint,
  '... bills the agreed fee');
reset role;
select throws_ok($$update invoices set total_cents = 160000, subtotal_cents = 160000 where deal_fee_id = (select id from fee_of where name = 'Fixed deal')$$,
  'CR039', null, 'a fee''s invoice cannot bill more than the agreed fee ...');
select lives_ok($$update invoices set total_cents = 140000, subtotal_cents = 140000 where deal_fee_id = (select id from fee_of where name = 'Fixed deal')$$,
  'fix round 1, M7: it may bill less (a discount) ...');
select lives_ok($$update invoices set total_cents = 150000, subtotal_cents = 150000 where deal_fee_id = (select id from fee_of where name = 'Fixed deal')$$,
  '... and the agreed fee again');
select lives_ok($$update invoices set title = 'Fee' where deal_fee_id = (select id from fee_of where name = 'Fixed deal')$$, 'its other fields change');
select throws_ok($$insert into invoices (client_id, contact_id, opportunity_id, provider, status, total_cents, deal_fee_id)
  select f.client_id, o.contact_id, o.id, 'manual', 'draft', 144001, f.id from deal_fees f join opportunities o on o.id = f.opportunity_id where o.name = 'Net deal'$$,
  'CR039', null, 'no writer makes a fee invoice for more than the agreed fee');

-- fix round 1, M1: a fee line that rests on no consent (one made at the old automatic 10%) is never invoiced
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp) select client_id, id, 4800000, 1000 from opportunities where name = 'Legacy deal';
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select throws_ok($$select fee_invoice((select id from fee_of where name = 'Legacy deal'), null)$$, 'CR039', null,
  'a fee line with no fee consent behind it is not invoiced');
reset role;

-- fix round 1, I1: no late fee on a fee invoice, nor on a part of a split one; an ordinary invoice still gets one
update payment_settings set late_fee = '{"kind": "flat", "cents": 2500, "grace_days": 0}' where client_id = (select a from fx);
set local session_replication_role = replica;
update payment_settings set late_fee = late_fee || jsonb_build_object('since', now() - interval '1 day') where client_id = (select a from fx);
set local session_replication_role = origin;
update invoices set status = 'open', sent_at = now(), due_on = (now() at time zone 'America/Chicago')::date - 5
  where deal_fee_id = (select id from fee_of where name = 'Fixed deal');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select lives_ok($$select fee_invoice((select id from fee_of where name = 'Net deal'), null)$$, 'a second fee is invoiced ...');
reset role;
update invoices set split_plan = jsonb_build_object('count', 2, 'every_days', 1, 'first_due', (now() at time zone 'America/Chicago')::date - 5)
  where deal_fee_id = (select id from fee_of where name = 'Net deal');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select is(invoice_installments_make((select id from invoices where deal_fee_id = (select id from fee_of where name = 'Net deal'))), 2, '... and split in two');
reset role;
update invoices set status = 'open', sent_at = now()
  where installment_of = (select id from invoices where deal_fee_id = (select id from fee_of where name = 'Net deal'));
insert into invoices (client_id, contact_id, provider, status, total_cents, description, due_on, sent_at)
  select a, (select id from contacts where first_name = 'net'), 'manual', 'open', 50000, 'Ordinary job', (now() at time zone 'America/Chicago')::date - 6, now() from fx;
select is(private.invoice_late_fees(), 1, 'the hourly pass makes one late fee ...');
select is((select array_agg(coalesce(p.description, 'a fee invoice or part') order by p.id) from invoices f join invoices p on p.id = f.parent_invoice_id),
  array['Ordinary job'], '... on the ordinary invoice only');
-- fix round 2 (EN646, I1): nor does the client's page of a fee invoice or of a part of one say that a late fee is charged
select invoice_issue_link(a, (select id from invoices where deal_fee_id = (select id from fee_of where name = 'Fixed deal')),
                           sha256(convert_to(repeat('f', 43), 'UTF8')), null) from fx;
select invoice_issue_link(a, (select id from invoices where installment_seq = 1
                                 and installment_of = (select id from invoices where deal_fee_id = (select id from fee_of where name = 'Net deal'))),
                           sha256(convert_to(repeat('p', 43), 'UTF8')), null) from fx;
select invoice_issue_link(a, (select id from invoices where description = 'Ordinary job'), sha256(convert_to(repeat('o', 43), 'UTF8')), null) from fx;
select is(invoice_view(repeat('f', 43), false) -> 'late_fee', 'null'::jsonb, 'a fee invoice''s page names no late fee ...');
select is(invoice_view(repeat('p', 43), false) -> 'late_fee', 'null'::jsonb, '... nor does a part of a split one''s');
select is(invoice_view(repeat('o', 43), false) -> 'late_fee', '{"kind": "flat", "cents": 2500, "grace_days": 0}'::jsonb,
  'an ordinary invoice''s page still names its late fee');

-- ---------------------------------------------------------------- the two no-disclosure reasons need evidence

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select throws_ok($$select offer_publish((select offer_term from fx), null, 'small_provider')$$, 'CR023', null,
  'the small-provider reason is refused: the CRM holds nothing that shows a lender''s yearly transactions');
select throws_ok($$select offer_publish((select offer_term from fx), null, 'bank_financer')$$, 'CR023', null,
  'the bank reason is refused for a lender not recorded as a bank ...');
select lives_ok($$select offer_publish((select offer_bank from fx), null, 'bank_financer')$$, '... and accepted for a lender recorded as a bank');
select is((select no_disclosure_reason from offers where id = (select offer_bank from fx)), 'bank_financer', 'the bank lender''s offer is published');

-- ---------------------------------------------------------------- EN642: no disclosure gate

select lives_ok($$select offer_publish((select offer_open from fx), null, null)$$,
  'an offer with no disclosure and no reason is published (the lender sends its disclosure to the client) ...');
select is((select count(*) from document_requests r where r.link_id = (select offer_link from fx) and r.offer_id = (select offer_open from fx)), 1::bigint,
  '... onto the client''s open link');

-- ---------------------------------------------------------------- a client upload closes its checklist task (inventory §5 item 15)

reset role;
update document_requests set status = 'received', received_at = now() where link_id = (select link from fx);
select is((select array_agg(t.title order by t.checklist_item) from tasks t join opportunities o on o.id = t.opportunity_id
           where o.name = 'Docs deal' and t.done_at is not null),
  array['Collect the operating agreement', 'SBA deal: collect SBA Forms 1919 and 413 (413 current within 90 days) and the lender''s list'],
  'each upload closes the checklist task it was asked for, a conditional one too');
select is((select count(*) from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Docs deal' and t.done_at is null
           and t.title = 'Collect the EIN confirmation letter'), 1::bigint, 'a task nothing was uploaded for stays open');
select is((select count(*) from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Other docs deal' and t.done_at is not null),
  0::bigint, 'the same tasks of another deal stay open');
-- fix round 1, M5
update document_requests set status = 'replace', reason = 'Wrong file' where link_id = (select link from fx) and position = 1;
select is((select t.done_at from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Docs deal' and t.checklist_item = 1), null,
  'asked to replace the file, the task it closed opens again ...');
select isnt((select t.done_at from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Docs deal' and t.checklist_item = 3), null,
  '... and only that one');
update document_requests set status = 'received', received_at = now() where link_id = (select link from fx) and position = 1;
select isnt((select t.done_at from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Docs deal' and t.checklist_item = 1), null,
  'the new upload closes it again');
-- fix round 2 (EN646, M1): sent back by mistake, then accepted: the task is done again
update document_requests set status = 'replace', reason = 'Wrong file' where link_id = (select link from fx) and position = 1;
update document_requests set status = 'accepted', reason = null where link_id = (select link from fx) and position = 1;
select isnt((select t.done_at from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Docs deal' and t.checklist_item = 1), null,
  'a file sent back and then accepted closes the task again');
update document_requests set status = 'received', received_at = now() where link_id = (select moved_link from fx);
select is((select count(*) from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Moved docs deal' and t.done_at is not null), 0::bigint,
  'an upload on a link of the deal''s former contact closes nothing');

select * from finish();
rollback;
