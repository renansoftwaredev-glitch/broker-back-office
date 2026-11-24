begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(14);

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

-- Task 34a fix round 1 (Ruling EN191): a funding fee is always billable again once its invoice is void, never twice; a fee's draft is not
-- removed; a voided invoice's page shows only that it was voided and the business name. Fixtures (superuser; rolled back at the end):
-- G = staff of agency 1, assigned to FD, with the money grant on FD. FD (funding) with three deals at Closing, each with a contact and a
-- fee line of $1,000.00: f1 (to invoice), f2 (invoiced with a reference typed from another tool), f3 (to invoice with a typed reference).
insert into auth.users (id) values ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '66666666-6666-6666-6666-666666666666', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, created_at, timezone) select id, 'FD', 'funding', now() - interval '1 day', 'America/Chicago' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '66666666-6666-6666-6666-666666666666' from clients;
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients;
set local engine.bulk = on;
insert into contacts (client_id, first_name, email, address_street) select id, 'Ana', 'ana@example.test', '9 Elm St' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position) select client_id, id, 'closing', 'Closing', 'open', 1 from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k), v.n from pipeline_stages s cross join (values ('d1'), ('d2'), ('d3')) v (n);
set local engine.bulk = off;
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp, status, invoice_ref, invoiced_on)
  select client_id, id, 1000000, 1000, case name when 'd2' then 'invoiced' else 'to_invoice' end, case name when 'd1' then null else 'QB-77' end,
         case name when 'd2' then current_date end
  from opportunities;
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

create temp table fx as
select (select id from clients) as fd,
       (select f.id from deal_fees f join opportunities o on o.id = f.opportunity_id where o.name = 'd1') as f1,
       (select f.id from deal_fees f join opportunities o on o.id = f.opportunity_id where o.name = 'd2') as f2,
       (select f.id from deal_fees f join opportunities o on o.id = f.opportunity_id where o.name = 'd3') as f3,
       null::bigint as first_inv, null::bigint as second_inv;
grant select, update on fx to authenticated, service_role;

set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
set local role authenticated;
update fx set first_inv = fee_invoice((select f1 from fx), null);
select is((select deal_fee_id from invoices where id = (select first_inv from fx)), (select f1 from fx), 'a fee invoice names its fee line');
select throws_ok($$select fee_invoice((select f1 from fx), null)$$, '22023', 'This fee is already invoiced.', 'no second invoice while the first is not void');
select throws_ok($$select fee_invoice((select f2 from fx), null)$$, '22023', null, 'a fee invoiced in another tool (a typed reference, no invoice here) is not billed again');
select throws_ok($$select fee_invoice((select f3 from fx), null)$$, '22023', null, 'nor is a fee with a typed reference still marked to invoice');
reset role;

set local role service_role;
select throws_ok($$select invoice_remove_draft((select fd from fx), (select first_inv from fx), null)$$, '22023', 'This draft bills a fee. Void it instead; the fee can then be invoiced again.',
  'a fee''s draft is not removed (Void it instead)');
select is(invoice_void((select fd from fx), (select first_inv from fx), null), true, 'the fee''s invoice is voided');
reset role;

set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
set local role authenticated;
update fx set second_inv = fee_invoice((select f1 from fx), null);
select is((select row(f.status, f.invoice_id = (select second_inv from fx), f.invoice_ref = i.number, i.deal_fee_id = f.id)::text
           from deal_fees f join invoices i on i.id = (select second_inv from fx) where f.id = (select f1 from fx)),
  '(invoiced,t,t,t)', 'once its invoice is void, the fee is invoiced again and the new invoice is its own');
select throws_ok($$select fee_invoice((select f1 from fx), null)$$, '22023', 'This fee is already invoiced.', 'and only once');
reset role;
update invoices set status = 'open' where id = (select second_inv from fx);
set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select payment_record_manual((select second_inv from fx), 100000, 'check', null)$$, 'the new invoice is paid');
reset role;
select is((select row(status, paid_cents)::text from deal_fees where id = (select f1 from fx)), '(paid,100000)', 'its payment marks the fee paid');
select is((select count(*) from invoices where deal_fee_id = (select f1 from fx) and status <> 'void'), 1::bigint, 'one live invoice for the fee: no double billing');

-- a voided invoice's page: that it was voided and the business name, nothing of the customer or the line
set local role service_role;
select invoice_issue_link((select fd from fx), (select second_inv from fx), sha256(convert_to(repeat('v', 43), 'UTF8')), null);
reset role;
update invoices set status = 'void' where id = (select second_inv from fx); -- (as a provider's void would; the test only reads the page)
set local role service_role;
select is((select array_agg(k order by k) from jsonb_object_keys(invoice_view(repeat('v', 43), false)) k), array['business', 'status'],
  'a voided invoice''s page has only its status and the business');
select is(invoice_view(repeat('v', 43), false), '{"status": "void", "business": {"name": "FD"}}'::jsonb, 'the status and the business name, nothing else');
select is((select array_agg(has_function_privilege(r, 'public.invoice_view(text, boolean)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'the page is still read by the service role only');
reset role;

select * from finish();
rollback;
