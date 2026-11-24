begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(51);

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

-- Invoices you can run (engine Task 34a). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A and FD, no money grant
-- G = staff of agency 1, assigned to FD, with the money grant on FD
-- Agency 1: A (no pack), FD (funding). A contact per client, with a location for A. FD's deal in business_funding with a fee line of
-- $1,000.00 (10% of $10,000.00). A's open invoice inv ($500.00, due yesterday) and draft invoice dr.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  cross join (values
    ('11111111-1111-1111-1111-111111111111', 'owner'),
    ('55555555-5555-5555-5555-555555555555', 'admin'),
    ('44444444-4444-4444-4444-444444444444', 'staff'),
    ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key, created_at, timezone)
  select a.id, v.c, v.p, now() - interval '1 day', 'America/Chicago'
  from agencies a cross join (values ('A', null), ('FD', 'funding')) v (c, p);
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('A', '44444444-4444-4444-4444-444444444444'), ('FD', '44444444-4444-4444-4444-444444444444'), ('FD', '66666666-6666-6666-6666-666666666666')) v (n, u)
    on v.n = c.name;
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients where name = 'FD';
insert into locations (client_id, name, address, phone) select id, 'Main', '1 Main St, Austin, TX 78701', '+15125550100' from clients where name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name, last_name, email) select id, 'Ana', 'Lima', 'ana@example.test' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name = 'FD';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.k, v.n, v.kind, v.pos from pipelines p
  cross join (values ('closing', 'Closing', 'open', 1), ('funded', 'Funded', 'won', 2)) v (k, n, kind, pos);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), 'Funding deal'
  from pipeline_stages s where s.key = 'closing';
set local engine.bulk = off;
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp) select client_id, id, 1000000, 1000 from opportunities;
-- FX-0 fix round 1 (M1): a fee is invoiced only when it rests on the client's fee consent; each fee line gets one (captured over 5 years
-- ago, so no client delete is held by FR26). Written with the triggers off: no audit row, no guard, for fixture rows only.
set local session_replication_role = replica;
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select distinct f.client_id, 'fee_terms', 'Fee terms', 'Fee terms text', sha256(convert_to('Fee terms text', 'UTF8')),
         (select m.user_id from agency_members m join clients c on c.agency_id = m.agency_id where c.id = f.client_id order by m.role = 'owner' desc limit 1)
  from deal_fees f;
insert into authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, captured_at)
  select f.client_id, o.contact_id, f.opportunity_id, 'fee_terms', t.id, t.body_sha256, 'granted', '{"fee_bp": 1000, "fee_basis": "net_disbursed"}', now() - interval '6 years'
  from deal_fees f join opportunities o on o.id = f.opportunity_id join authorization_texts t on t.client_id = f.client_id and t.kind = 'fee_terms';
update deal_fees f set authorization_id = a.id from authorizations a where a.client_id = f.client_id and a.opportunity_id = f.opportunity_id and a.kind = 'fee_terms';
set local session_replication_role = origin;
insert into payment_settings (client_id) select id from clients;
insert into invoices (client_id, contact_id, provider, status, total_cents, description, due_on)
  select c.id, k.id, 'manual', 'open', 50000, 'Job', (now() at time zone 'America/Chicago')::date - 1
  from clients c join contacts k on k.client_id = c.id where c.name = 'A';
insert into invoices (client_id, contact_id, provider, status, total_cents, description)
  select c.id, k.id, 'manual', 'draft', 7000, 'Draft job' from clients c join contacts k on k.client_id = c.id where c.name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'FD') as fd,
       (select id from invoices where description = 'Job') as inv,
       (select id from invoices where description = 'Draft job') as dr,
       (select id from deal_fees) as fee,
       repeat('a', 43) as tok,
       null::bigint as fee_inv;
grant select, update on fx to authenticated, service_role, anon;

-- ---------------------------------------------------------------- numbering with a prefix (#6, EN169)
select is((select number from invoices where id = (select inv from fx)), 'INV-0001', 'numbers start at INV-0001 with the default prefix');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
update payment_settings set invoice_prefix = 'S-' where client_id = (select a from fx);
reset role;
select is((select invoice_prefix from payment_settings where client_id = (select a from fx)), 'INV-', 'staff cannot change the prefix');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select throws_ok($$update payment_settings set invoice_prefix = 'inv 1' where client_id = (select a from fx)$$, '23514', null, 'a prefix is capitals, digits and dashes');
select lives_ok($$update payment_settings set invoice_prefix = 'ACME-', invoice_due_days = 14, invoice_title = 'Bill', invoice_terms = 'Pay by check.',
                  business_name = 'Acme Air' where client_id = (select a from fx)$$, 'an admin saves the invoice defaults');
select throws_ok($$update payment_settings set invoice_terms = 'SSN 123-45-6789' where client_id = (select a from fx)$$, 'CR020', null, 'terms refuse a sensitive number');
reset role;
insert into invoices (client_id, provider, status, total_cents, description) select a, 'manual', 'draft', 100, 'Next' from fx;
select is((select number from invoices where description = 'Next'), 'ACME-0003', 'a new prefix numbers only future invoices, on the same sequence');
select is((select number from invoices where id = (select inv from fx)), 'INV-0001', 'an earlier number keeps its prefix');

-- ---------------------------------------------------------------- the /i/ token (EN153/EN154 pattern)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select invoice_issue_link((select a from fx), (select inv from fx), sha256('x'), null)$$, '42501', null, 'a member cannot issue an invoice token');
reset role;
set local role service_role;
select throws_ok($$select invoice_issue_link((select a from fx), (select inv from fx), '\x01', null)$$, '22023', null, 'a token hash is 32 bytes');
select throws_ok($$select invoice_issue_link((select fd from fx), (select inv from fx), sha256('x'), null)$$, '22023', null, 'another client''s invoice gets no token');
select throws_ok($$update invoices set link_token_hash = sha256('y') where id = (select inv from fx)$$, '42501', null, 'the hash changes only in invoice_issue_link');
select lives_ok($$select invoice_issue_link((select a from fx), (select inv from fx), sha256(convert_to((select tok from fx), 'UTF8')), null)$$, 'the server issues the token');
select lives_ok($$select invoice_issue_link((select a from fx), (select dr from fx), sha256(convert_to(repeat('b', 43), 'UTF8')), null)$$, 'a draft can hold a token before it is sent');
reset role;
select is((select link_issued_at is not null from invoices where id = (select inv from fx)), true, 'the issue time is kept');

-- ---------------------------------------------------------------- the hosted page (the /i/ page, with the service role)
set local role service_role;
select is(invoice_view('short', false), null, 'not a token: nothing');
select is(invoice_view(repeat('c', 43), false), null, 'an unknown token: nothing');
select is(invoice_view(repeat('b', 43), false), null, 'a draft is not shown');
select is((select array[v ->> 'number', v ->> 'title', v ->> 'status', v ->> 'total_cents', v ->> 'due_cents', v #>> '{business,name}', v #>> '{business,phone}',
                        v #>> '{customer,name}', v ->> 'terms', v #>> '{lines,0,description}']
           from invoice_view((select tok from fx), false) v),
  array['INV-0001', 'Bill', 'open', '50000', '50000', 'Acme Air', '+15125550100', 'Ana Lima', null, 'Job'],
  'the page has the number, status, totals, the business (name from the settings, phone from the first location), the customer and the line');
reset role;
select is((select viewed_at from invoices where id = (select inv from fx)), null, 'reading without p_record writes nothing');
set local role service_role;
select isnt(invoice_view((select tok from fx), true), null, 'a recorded view');
reset role;
select is((select viewed_at is not null and last_viewed_at is not null from invoices where id = (select inv from fx)), true, 'the view time is recorded');
select is((select count(*) from private.automation_events where kind = 'invoice.viewed' and subject_id = (select inv from fx)), 1::bigint, 'invoice.viewed is emitted');
select is((select body ->> 'text' from activities where contact_id = (select contact_id from invoices where id = (select inv from fx)) order by id desc limit 1),
  'Invoice INV-0001 opened', 'the first view is on the timeline, with no amount');
set local role service_role;
select isnt(invoice_view((select tok from fx), true), null, 'a second view at once');
reset role;
select is((select count(*) from private.automation_events where kind = 'invoice.viewed' and subject_id = (select inv from fx)), 1::bigint, 'invoice.viewed only once');
select is((select array_agg(has_function_privilege(r, 'public.invoice_view(text, boolean)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'only the service role opens the page (the /i/ page has no user; a member reads invoices through the app)');

-- ---------------------------------------------------------------- void and remove (service role, after the app's checks)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select invoice_void((select a from fx), (select inv from fx), null)$$, '42501', null, 'a member cannot void through the database (the app voids at the provider first)');
reset role;
set local role service_role;
select is(invoice_void((select a from fx), (select inv from fx), '11111111-1111-1111-1111-111111111111'), true, 'an open invoice with nothing paid is voided');
select is(invoice_void((select a from fx), (select inv from fx), '11111111-1111-1111-1111-111111111111'), false, 'voiding again changes nothing');
select throws_ok($$select invoice_remove_draft((select a from fx), (select inv from fx), null)$$, '22023', null, 'only a draft is removed');
reset role;
select is((select status from invoices where id = (select inv from fx)), 'void', 'the invoice is void');
select is((select count(*) from private.automation_events where kind = 'invoice.voided' and subject_id = (select inv from fx)), 1::bigint, 'invoice.voided once (the chaser''s goal)');
select is((select count(*) from audit_log where action = 'invoice.void' and object_id = (select inv from fx)::text), 1::bigint, 'the void is audited');
set local role service_role;
select is((select array[v ->> 'status', coalesce(v ->> 'pay_url', 'none')] from invoice_view((select tok from fx), false) v), array['void', 'none'], 'a void invoice shows as void, with no pay button');
reset role;
set local role service_role;
select is(invoice_remove_draft((select a from fx), (select dr from fx), '11111111-1111-1111-1111-111111111111'), true, 'a draft is removed');
reset role;
select is((select count(*) from invoices where id = (select dr from fx)), 0::bigint, 'the draft is gone');
select is((select count(*) from audit_log where action = 'invoice.remove' and object_id = (select dr from fx)::text), 1::bigint, 'the removal is audited');

-- ---------------------------------------------------------------- the funding fee to an invoice (#2, EN10)
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select fee_invoice((select fee from fx), null)$$, '42501', null, 'staff without the money grant cannot invoice a fee');
reset role;
set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
set local role authenticated;
update fx set fee_inv = fee_invoice((select fee from fx), '2030-01-15');
select is((select row(i.status, i.kind, i.total_cents, i.provider, i.due_on, i.opportunity_id = f.opportunity_id, i.contact_id is not null)::text
           from invoices i join deal_fees f on f.invoice_id = i.id where i.id = (select fee_inv from fx)),
  '(draft,invoice,100000,manual,2030-01-15,t,t)', 'the fee becomes a draft invoice on the default provider, for the deal and its contact');
select is((select row(f.status, f.invoice_ref = i.number, f.invoiced_on is not null)::text from deal_fees f join invoices i on i.id = f.invoice_id),
  '(invoiced,t,t)', 'the fee line is invoiced, with the invoice''s number');
select throws_ok($$select fee_invoice((select fee from fx), null)$$, '22023', null, 'a fee is invoiced once');
reset role;
-- its invoice voided, the fee is invoiced again
set local role service_role;
select invoice_void((select fd from fx), (select fee_inv from fx), null);
reset role;
set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
set local role authenticated;
update fx set fee_inv = fee_invoice((select fee from fx), null);
select is((select row(f.status, f.invoice_id = (select fee_inv from fx), f.invoice_ref = i.number)::text from deal_fees f join invoices i on i.id = f.invoice_id),
  '(invoiced,t,t)', 'a fee whose invoice was voided is invoiced again');
reset role;
update invoices set status = 'open' where id = (select fee_inv from fx);
set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select payment_record_manual((select fee_inv from fx), 100000, 'check', null)$$, 'the fee invoice is paid');
reset role;
select is((select row(f.status, f.paid_cents, f.paid_on = (now() at time zone 'America/Chicago')::date)::text from deal_fees f),
  '(paid,100000,t)', 'a payment that pays the invoice moves the fee line to paid');
select is((select count(*) from audit_log where action = 'money.deal_fees.update'), 3::bigint, 'every fee change is audited');

-- ---------------------------------------------------------------- the totals (#4)
insert into invoices (client_id, provider, status, total_cents, amount_paid_cents, description, due_on)
  select a, 'manual', v.s, v.t, v.p, 'T', v.d from fx
  cross join (values ('draft', 100, 0, null::date), ('open', 200, 50, (now() at time zone 'America/Chicago')::date + 3),
                     ('partially_paid', 300, 100, (now() at time zone 'America/Chicago')::date - 3), ('paid', 400, 400, null)) v (s, t, p, d);
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select array_agg(t.status || ':' || t.invoices || ':' || t.cents order by t.status) from invoice_totals((select a from fx), null, null) t),
  array['draft:2:200', 'due:1:150', 'overdue:1:200', 'received:3:550'],
  'Draft, Due, Overdue (amounts still due) and Received (amounts paid), with counts');
select is((select count(*) from invoice_totals((select fd from fx), null, null) t where t.invoices > 0), 0::bigint,
  'staff without the money grant read no funding client''s totals (EN10)');
reset role;

-- ---------------------------------------------------------------- the contact's address (#11)
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select lives_ok($$update contacts set address_street = '9 Elm St', address_city = 'Austin', address_state = 'TX', address_zip = '78701',
                  date_of_birth = '1980-02-03', website = 'https://ana.example.test' where client_id = (select a from fx)$$, 'a member saves the address');
select throws_ok($$update contacts set website = 'ana.example.test' where client_id = (select a from fx)$$, '23514', null, 'a website starts with https:// or http://');
reset role;
insert into invoices (client_id, contact_id, provider, status, total_cents, description)
  select c.id, k.id, 'manual', 'open', 900, 'Addressed' from clients c join contacts k on k.client_id = c.id where c.name = 'A';
set local role service_role;
select invoice_issue_link((select a from fx), (select id from invoices where description = 'Addressed'), sha256(convert_to(repeat('d', 43), 'UTF8')), null);
reset role;
set local role service_role;
select is((select v -> 'customer' -> 'address' from invoice_view(repeat('d', 43), false) v), '["9 Elm St", "Austin, TX 78701"]'::jsonb, 'the invoice shows the contact''s address');
reset role;

-- ---------------------------------------------------------------- stored copies (EN14)
select is(private.redact_text('View it: https://app.test/i/' || repeat('e', 43) || ' thanks'), 'View it: [invoice link] thanks', 'an invoice link is masked in stored copies');

select * from finish();
rollback;
