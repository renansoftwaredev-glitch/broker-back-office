begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(10);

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

-- Task 34b fix round 1 (task-34b-review.md I-1, I-2, I-4). Fixtures (superuser; rolled back at the end): M = owner of agency 1; client A
-- (no pack) with a contact, and FD (funding) with a deal, its contact and a $1,000.00 fee line.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, pack_key, created_at, timezone)
  select a.id, v.c, v.p, now() - interval '1 day', 'America/Chicago' from agencies a cross join (values ('A', null), ('FD', 'funding')) v (c, p);
set local engine.bulk = on;
insert into contacts (client_id, first_name) select id, 'Ana' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name = 'FD';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position) select client_id, id, 'closing', 'Closing', 'open', 1 from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), 'Funding deal' from pipeline_stages s;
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

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from clients where name = 'FD') as fd,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ana,
       (select id from deal_fees) as fee;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- I-1: since, set by the server

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
update payment_settings set late_fee = '{"kind": "flat", "cents": 2500, "grace_days": 0, "since": "2000-01-01T00:00:00Z"}' where client_id = (select a from fx);
reset role;
select is((select (late_fee ->> 'since')::timestamptz from payment_settings where client_id = (select a from fx)), now(), 'since is the server''s now(), whatever the member sent');
-- since backdated past the trigger (as time passing would), so a trigger that stamps now() again cannot pass (C90: now() is the same
-- all through this transaction)
set local session_replication_role = replica;
update payment_settings set late_fee = late_fee || jsonb_build_object('since', now() - interval '1 day') where client_id = (select a from fx);
set local session_replication_role = origin;
update payment_settings set tax_rates = '[{"label": "State", "rate_ppm": 88750}]' where client_id = (select a from fx);
select is((select (late_fee ->> 'since')::timestamptz from payment_settings where client_id = (select a from fx)), now() - interval '1 day',
  'a tax change keeps since');

-- a policy turned on yesterday (backdated past the trigger, as time passing would): an invoice sent before it gets no late fee, one sent
-- after it does
set local session_replication_role = replica;
update payment_settings set late_fee = '{"kind": "flat", "cents": 2500, "grace_days": 0}'::jsonb || jsonb_build_object('since', now() - interval '1 day')
where client_id = (select a from fx);
set local session_replication_role = origin;
insert into invoices (client_id, contact_id, provider, status, total_cents, description, due_on, sent_at)
  select a, ana, 'manual', 'open', 50000, v.d, (now() at time zone 'America/Chicago')::date - 3, now() - v.ago
  from fx cross join (values ('Sent before', interval '30 days'), ('Sent after', interval '2 hours')) v (d, ago);
select is(private.invoice_late_fees(), 1, 'one late fee made');
select is((select string_agg(p.description, ',') from invoices f join invoices p on p.id = f.parent_invoice_id), 'Sent after',
  'only for the invoice sent after the policy took effect');

-- ---------------------------------------------------------------- I-2: a late fee's draft is voided, never removed

set local role service_role;
select throws_ok($$select invoice_remove_draft((select a from fx), (select id from invoices where parent_invoice_id is not null), null)$$, '22023',
  'This draft is a late fee. Void it instead; it is not charged again.', 'a late fee''s draft is not removed');
select is(invoice_void((select a from fx), (select id from invoices where parent_invoice_id is not null), null), true, 'it is voided');
reset role;
select is(private.invoice_late_fees(), 0, 'voided, it is not made again');
select is((select count(*) from notifications), 1::bigint, 'and nobody is told again');

-- ---------------------------------------------------------------- I-4: no tax on a fee invoice

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select fee_invoice((select fee from fx), null);
reset role;
select throws_ok($$update invoices set lines = '[{"description": "Client fee", "quantity": 1, "unit_cents": 100000, "taxable": true}]', subtotal_cents = 100000,
                                      taxes = '[{"label": "State", "rate_ppm": 88750, "cents": 8875}]', tax_cents = 8875, total_cents = 108875
                  where deal_fee_id = (select fee from fx)$$, '22023', 'A fee invoice is not taxed.', 'a fee invoice takes no tax');
select lives_ok($$update invoices set lines = '[{"description": "Client fee", "quantity": 1, "unit_cents": 100000, "taxable": false}]', subtotal_cents = 100000
                  where deal_fee_id = (select fee from fx)$$, 'its lines without tax are kept');

select * from finish();
rollback;
