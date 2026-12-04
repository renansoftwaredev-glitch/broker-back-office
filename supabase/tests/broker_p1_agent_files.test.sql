begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- Broker P1 Task 4 (spec 6.2): an agent sends a full file. Refused until the agent's agreement (and, when they earn commission, the W-9 and
-- taxpayer ID) is on file; a paused agent's session reads as no session. A new business becomes company, contact, deal and referral, with the
-- owner's application link (source 'partner') and its system email queued; a known business waits as a claim with no deal; 20 an hour per
-- agent. Uploads go only into the agent's own files, through the deal's open requests or as "From the agent".
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- partner_on_file is checked by the partner tests; here it stands in by name (rolled back with the file): "Paid" partners have everything,
-- "Half" ones only the agreement, "None" nothing
create or replace function private.partner_on_file(p_client_id bigint, p_partner_id bigint, out agreement boolean, out w9 boolean, out tin boolean)
language sql stable set search_path = '' as $$
  select x.name like 'Paid%' or x.name like 'Half%', x.name like 'Paid%', x.name like 'Paid%' from public.partners x where x.id = p_partner_id
$$;

insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'Acme Funding', 'funding', 'America/Chicago' from agencies;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind from pipelines p cross join (values ('new_application', 1, 'open'), ('lost', 2, 'lost')) v (k, pos, kind);
insert into partner_programs (client_id, code, name, pipeline_keys) select id, 'acmeprog1', 'Acme Funding', array['business_funding'] from clients;
insert into partners (client_id, code, name, kind, earns_commission, status)
  select c.id, v.code, v.n, 'iso', v.earns, v.st from clients c
  cross join (values ('P-0001', 'Paid Agent A', true, 'active'), ('P-0002', 'Paid Agent B', true, 'active'), ('P-0003', 'None Agent', false, 'active'),
                     ('P-0004', 'Half Agent', true, 'active'), ('P-0005', 'Paid Paused', true, 'paused')) v (code, n, earns, st);
insert into partner_users (client_id, partner_id, name, email) select client_id, id, name, lower(replace(name, ' ', '.')) || '@example.test' from partners;
create function pg_temp.h(p text) returns bytea language sql immutable as $$ select extensions.digest(p, 'sha256') $$;
insert into partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  select pg_temp.h('s-' || x.code), u.client_id, u.id, now() + interval '7 days' from partner_users u join partners x on x.id = u.partner_id;

create function pg_temp.file(p_email text) returns jsonb language sql as $$
  select jsonb_build_object('business_name', 'Copperline Bakery LLC', 'first_name', 'Dana', 'last_name', 'Copperline', 'email', p_email,
                            'phone', '+12125550187', 'amount_cents', 2500000, 'purpose', 'Equipment')
$$;
create function pg_temp.send(p_partner text, p_email text) returns jsonb language sql as $$
  select public.partner_file_submit('acmeprog1', pg_temp.h('s-' || p_partner), pg_temp.file(p_email),
                                    jsonb_build_object('version', 'v2', 'sha256', repeat('a', 64)), '198.51.100.7')
$$;

-- ---------------------------------------------------------------- the gate

select throws_ok($$ select pg_temp.send('P-0003', 'a@example.test') $$, 'PD012', 'Sign your partner agreement first. It is on your Documents page.',
  'no agreement on file: refused');
select throws_ok($$ select pg_temp.send('P-0004', 'a@example.test') $$, 'PD015',
  'Sign your partner agreement and W-9 first, and add your taxpayer ID. They are on your Documents page.', 'an earning agent without the W-9: refused');
select throws_ok($$ select pg_temp.send('P-0005', 'a@example.test') $$, '22023', null, 'a paused agent''s session reads as no session');
select is((select count(*) from opportunities), 0::bigint, 'nothing was created');

-- ---------------------------------------------------------------- a new business

create temp table sent as select pg_temp.send('P-0001', 'dana@copperline.test') as r;
select is((select r ->> 'result' from sent), 'ok', 'an agent with everything on file sends a file');
select results_eq($$ select o.name, (o.custom ->> 'amount_requested')::numeric, o.custom ->> 'use_of_funds', k.email, k.source
                     from opportunities o join contacts k on k.id = o.contact_id $$,
  $$ values ('Copperline Bakery LLC'::text, 25000::numeric, 'Equipment'::text, 'dana@copperline.test'::text, 'Partner referral'::text) $$,
  'the deal holds the amount and the use of funds; the contact comes from the agent');
select results_eq($$ select r.outcome, r.source, u.email from referrals r join partner_users u on u.id = r.partner_user_id $$,
  $$ values ('created'::text, 'form'::text, 'paid.agent.a@example.test'::text) $$, 'the referral is the agent''s');
select is((select count(*) from document_links where source = 'partner'), 1::bigint, 'the owner''s application link, made for the partner');
select ok((select count(*) from document_requests r join document_links l on l.id = r.link_id where l.source = 'partner') >= 3,
  'with its requests (identity, bank statements, photo ID and the rest)');
select is((select count(*) from client_messages where template = 'application_from_partner' and approval = 'system'), 1::bigint,
  'the owner''s "Finish your application" email is queued');

-- ---------------------------------------------------------------- a known business; the limit

select is((pg_temp.send('P-0002', 'DANA@copperline.test') ->> 'result'), 'existing', 'a business already known waits as a claim');
select results_eq($$ select (select count(*) from opportunities), (select count(*) from referrals where outcome = 'existing_contact') $$,
  $$ values (1::bigint, 1::bigint) $$, 'with no second deal');
insert into referrals (client_id, partner_id, partner_user_id, source, first_name, last_name, business_name, purpose, outcome, consent_version, consent_sha256)
  select u.client_id, u.partner_id, u.id, 'form', 'X', 'Y', 'Z', 'Equipment', 'created', 'v2', repeat('a', 64)
  from partner_users u join partners x on x.id = u.partner_id cross join generate_series(1, 19) where x.code = 'P-0002';
select is((pg_temp.send('P-0002', 'new@biz.test') ->> 'result'), 'limited', 'the 21st file in an hour is refused');

-- ---------------------------------------------------------------- uploads

create temp table fx as select (sent.r ->> 'referral_id')::bigint as ref,
  (select r.id from document_requests r join document_links l on l.id = r.link_id where l.source = 'partner' and r.class = 'bank_statement' limit 1) as req
from sent;
select throws_ok($$ select * from public.partner_upload_begin('acmeprog1', pg_temp.h('s-P-0002'), (select ref from fx), (select req from fx),
                                                              'application/pdf', 1000, '\x01'::bytea, 'v1') $$,
  '22023', 'file not found', 'agent B cannot upload into agent A''s file');
create temp table up as select * from public.partner_upload_begin('acmeprog1', pg_temp.h('s-P-0001'), (select ref from fx), (select req from fx),
                                                                  'application/pdf', 1000, '\x01'::bytea, 'v1');
select lives_ok($$ select public.partner_upload_complete('acmeprog1', pg_temp.h('s-P-0001'), (select id from up)) $$, 'agent A uploads a bank statement');
select results_eq($$ select r.status, (select count(*) from partner_uploads p where p.vault_document_id = r.vault_document_id)
                     from document_requests r where r.id = (select req from fx) $$,
  $$ values ('received'::text, 1::bigint) $$, 'the request is received and the upload is the agent''s');
create temp table extra as select * from public.partner_upload_begin('acmeprog1', pg_temp.h('s-P-0001'), (select ref from fx), null,
                                                                     'application/pdf', 2000, '\x01'::bytea, 'v1');
do $$ begin perform public.partner_upload_complete('acmeprog1', pg_temp.h('s-P-0001'), (select id from extra)); end $$;
select is((select r.title from document_requests r where r.vault_document_id = (select id from extra)), 'From the agent',
  'a document with no request goes in as "From the agent" once it arrived (final review, Important 2)');

select * from finish();
rollback;
