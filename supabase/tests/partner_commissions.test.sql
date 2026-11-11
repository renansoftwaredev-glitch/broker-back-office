begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(139);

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

-- Partner commissions and payouts (Task 94d; EN181, EN182, EN212b; spec §11): the rates, a line when a fee from a partner's referral is
-- paid, the reversal when it is voided, approvals, payouts held until the agreement with commission, the W-9 and the taxpayer ID of the
-- person signed in are on file, and the partner's own view (amounts and status only).
-- Fixtures (superuser; rolled back at the end), clients back-dated one day:
-- M = owner of agency 1 (funding client A)   S = staff of agency 1, assigned to A, no money grant   G = staff, assigned, money grant
-- M2 = owner of agency 2 (client C)
-- A's partners: P1 Lakeshore (earns commission; Dana, session s1), P2 Northgate (earns none; Priya, session s2)
-- A's deals d1..d5 each with a referral and a fee of $2,500.00 (base $25,000.00 at 10%): d1, d4, d5 from P1, d2 from P2; d3 has no referral
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.c, 'funding', now() - interval '1 day' from agencies a
  join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, u.u::uuid from clients, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u)
  where name = 'A';
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients where name = 'A';

create function pg_temp.h(p text) returns bytea language sql immutable as $$ select extensions.digest(p, 'sha256') $$;
grant execute on function pg_temp.h(text) to authenticated, service_role;

insert into pipelines (client_id, key, name, position) select id, 'business_funding', 'Business funding', 0 from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, 'open' from pipelines p
  join (values ('new_application', 'New Application', 0), ('closing', 'Closing', 1)) v (k, n, pos) on true;
insert into contacts (client_id, first_name, last_name) select c.id, 'Owner', v.n from clients c cross join generate_series(1, 5) v (n) where c.name = 'A';
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, value_cents)
  select k.client_id, p.id, s.id, k.id, 'Deal ' || k.last_name, 98765432
  from contacts k join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id and s.key = 'closing';
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp) select client_id, id, 2500000, 1000 from opportunities;

insert into partner_programs (client_id, name) select id, 'Trifecta Funding' from clients where name = 'A';
insert into partner_programs (client_id, name) select id, 'Other program' from clients where name = 'C';
insert into partners (client_id, code, name, kind, earns_commission)
  select c.id, v.code, v.name, 'iso', v.earns from clients c
  join (values ('P-0001', 'Lakeshore', true), ('P-0002', 'Northgate', false)) v (code, name, earns) on true
  where c.name = 'A';
insert into partner_users (client_id, partner_id, name, email)
  select x.client_id, x.id, v.person, v.email from partners x
  join (values ('P-0001', 'Dana Whitfield', 'dana@example.com'), ('P-0002', 'Priya Raman', 'priya@example.com')) v (code, person, email) on v.code = x.code;
insert into partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  select pg_temp.h(v.s), u.client_id, u.id, now() + interval '7 days' from partner_users u
  join (values ('dana@example.com', 's1'), ('priya@example.com', 's2')) v (e, s) on v.e = u.email;
insert into referrals (client_id, partner_id, source, contact_id, opportunity_id, first_name, last_name, business_name, purpose, outcome,
                       consent_version, consent_sha256)
  select o.client_id, x.id, 'form', o.contact_id, o.id, 'Owner', o.name, 'Business ' || right(o.name, 1), 'Working capital',
         case when o.name = 'Deal 4' then 'claim_approved' else 'created' end, 'v2', repeat('a', 64)
  from opportunities o join partners x on x.client_id = o.client_id and x.code = case when o.name = 'Deal 2' then 'P-0002' else 'P-0001' end
  where o.name <> 'Deal 3';

-- a stored contract PDF for the templates
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid()
  from clients c where c.name = 'A';
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create function pg_temp.as(p_user uuid, p_aal text default 'aal2', p_mfa_age int default null) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal, 'amr', case when p_mfa_age is not null then
    json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::int - p_mfa_age)) end)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.tpl(p_client bigint, p_name text) returns bigint language sql as $$
  select public.signing_template_save(p_client, null, p_name, p_name, (select id from vault_documents where client_id = p_client),
    sha256('orig'::bytea), 1, '[{"position": 1, "role": "Partner", "signer": "contact"}]',
    30, 3, '[{"signer_position": 1, "kind": "signature", "page": 1, "x": 0.1, "y": 0.8, "w": 0.3, "h": 0.05, "required": true}]', true);
$$;
grant execute on function pg_temp.tpl(bigint, text) to authenticated;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select code from partner_programs p join clients c on c.id = p.client_id where c.name = 'A') as code,
       (select id from partners where code = 'P-0001') as p1, (select id from partners where code = 'P-0002') as p2,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as m2,
       '44444444-4444-4444-4444-444444444444'::uuid as s, '66666666-6666-6666-6666-666666666666'::uuid as g;
grant select on fx to authenticated, service_role;
create function pg_temp.fee(p_deal text) returns bigint language sql stable as $$
  select f.id from deal_fees f join opportunities o on o.id = f.opportunity_id where o.name = p_deal $$;
create function pg_temp.line(p_deal text, p_kind text default 'earned') returns bigint language sql stable as $$
  select l.id from commission_lines l join opportunities o on o.id = l.opportunity_id where o.name = p_deal and l.kind = p_kind $$;
grant execute on function pg_temp.fee(text), pg_temp.line(text, text) to authenticated, service_role;
-- a fee invoiced, then paid (or voided), by a money holder through fee_update (the deal page's way)
create function pg_temp.pay(p_deal text, p_cents bigint default null) returns void language sql as $$
  select public.fee_update(pg_temp.fee(p_deal), 1000, 'invoiced', null, current_date, null, null);
  select public.fee_update(pg_temp.fee(p_deal), 1000, 'paid', null, current_date, current_date, p_cents);
$$;
create function pg_temp.void(p_deal text) returns void language sql as $$
  select public.fee_update(pg_temp.fee(p_deal), 1000, 'void', null, current_date, (select paid_on from deal_fees where id = pg_temp.fee(p_deal)),
                           (select paid_cents from deal_fees where id = pg_temp.fee(p_deal)));
$$;
grant execute on function pg_temp.pay(text, bigint), pg_temp.void(text) to authenticated;
-- the signer signs a request (the e-sign's own service-role steps)
create function pg_temp.sign(p_request bigint) returns void language plpgsql as $$
declare v_signer bigint; v_doc bigint; v_client bigint;
begin
  select x.id, x.client_id into v_signer, v_client from signing_signers x where x.request_id = p_request;
  perform public.signing_consent(v_client, v_signer, (select x.token_hash from public.signing_signers x where x.id = (v_signer)), 2, sha256('d'::bytea), '203.0.113.9', 'Browser');
  select id into v_doc from public.signing_document_begin(v_client, v_signer, (select x.token_hash from public.signing_signers x where x.id = (v_signer)), 1000, '\x01', 'v1', 'application/pdf');
  perform public.signing_complete(v_client, v_signer, (select x.token_hash from public.signing_signers x where x.id = (v_signer)), 'typed', 'Dana Whitfield', v_doc, sha256('signed'::bytea), '203.0.113.9', 'Browser',
                                  date_trunc('second', now()), null, null);
end $$;
grant execute on function pg_temp.sign(bigint) to service_role;

select pg_temp.as((select m from fx));
create temp table t as select pg_temp.tpl((select a from fx), 'Partner agreement') as agree, pg_temp.tpl((select a from fx), 'W-9') as w9,
                              pg_temp.tpl((select a from fx), 'Partner agreement, no commission') as unpaid;
reset role;
grant select on t to authenticated, service_role;
select pg_temp.as((select m from fx));
select public.partner_documents_save((select a from fx), (select agree from t), (select w9 from t), (select unpaid from t));
reset role;

-- ---------------------------------------------------------------- who may call and read what

select is(
  (select array_agg(has_function_privilege(rl, f, 'execute') order by f, rl)
   from unnest(array['public.commission_rule_save(bigint, bigint, text, integer, bigint)', 'public.commission_rule_clear(bigint, bigint)',
                     'public.commission_line_approve(bigint, bigint)', 'public.commission_line_void(bigint, bigint, text)',
                     'public.payout_record(bigint, bigint, bigint[], bigint, date, text, text)', 'public.partner_documents_on_file(bigint)',
                     'public.commission_line_catch_up(bigint, bigint, text)', 'public.commission_line_adjust(bigint, bigint, bigint, text)',
                     'public.payout_void(bigint, bigint, text)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) rl),
  (select array_agg(v order by g, o) from generate_series(1, 9) g, unnest(array[false, true, false]) with ordinality u (v, o)),
  'members call the staff functions; anon and the service role cannot');
select is(
  (select array_agg(has_function_privilege(rl, 'public.partner_earnings_read(text, bytea, text)', 'execute') order by rl)
   from unnest(array['anon', 'authenticated', 'service_role']) rl),
  array[false, false, true], 'the partner''s earnings are read by the service role only');
select is(
  (select array_agg(has_table_privilege(rl, tb, pv) order by tb, rl, pv)
   from unnest(array['public.commission_rules', 'public.commission_lines', 'public.payouts']) tb,
        unnest(array['anon', 'authenticated']) rl, unnest(array['select', 'insert', 'update', 'delete']) pv),
  array[false, false, false, false, false, false, true, false, false, false, false, false, false, false, true, false,
        false, false, false, false, false, false, true, false],
  'members only read the money tables; anon has nothing');
select is((select count(*) from pg_proc where proname in ('commission_rule_save', 'commission_rule_clear', 'commission_line_approve', 'commission_line_void',
                                                         'payout_record', 'partner_documents_on_file', 'partner_earnings_read', 'partner_session_read',
                                                         'partner_on_file', 'commission_from_fee', 'commission_line_catch_up', 'commission_line_adjust',
                                                         'payout_void', 'commission_amount')),
  14::bigint, 'one of each (no overloads)');
select is((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p
           where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosrc ~ 'errcode = ''PT[0-9]{3}'''), null,
  'no function raises a PT code');

-- ---------------------------------------------------------------- rates

select pg_temp.as((select s from fx));
select throws_ok($$select public.commission_rule_save((select a from fx), null, 'percent', 1000, null)$$, '42501', 'client not found',
  'staff without the money grant cannot set a rate');
select pg_temp.as((select m2 from fx));
select throws_ok($$select public.commission_rule_save((select a from fx), null, 'percent', 1000, null)$$, '42501', 'client not found',
  'nor can another agency''s owner');
select pg_temp.as((select g from fx), 'aal1');
select throws_ok($$select public.commission_rule_save((select a from fx), null, 'percent', 1000, null)$$, '42501', 'client not found',
  'the money grant needs MFA');
select pg_temp.as((select g from fx));
select throws_ok($$select public.commission_rule_save((select a from fx), null, 'percent', 0, null)$$, '22023', null, 'a percent of zero is refused');
select throws_ok($$select public.commission_rule_save((select a from fx), null, 'percent', 10001, null)$$, '22023', null, 'above 100 percent is refused');
select throws_ok($$select public.commission_rule_save((select a from fx), null, 'flat', null, null)$$, '22023', null, 'a flat rate needs its amount');
select throws_ok($$select public.commission_rule_save((select a from fx), null, 'percent', 1000, 30000)$$, '22023', null, 'a percent has no amount');
select throws_ok($$select public.commission_rule_save((select a from fx), (select p2 from fx), 'flat', null, 30000)$$, 'PD010', null,
  'a partner who earns no commission gets no rate (EN212b)');
select throws_ok($$select public.commission_rule_save((select a from fx), -1, 'flat', null, 30000)$$, 'P0002', null, 'an unknown partner');
select lives_ok($$select public.commission_rule_save((select a from fx), null, 'percent', 1000, null)$$, 'a money holder sets the program rate: 10%');
select pg_temp.as((select s from fx));
select is((select count(*) from commission_rules), 0::bigint, 'staff without the grant read no rate');
reset role;
select is((select array[kind, rate_bp::text, coalesce(flat_cents::text, 'null'), coalesce(partner_id::text, 'program')] from commission_rules),
  array['percent', '1000', 'null', 'program'], 'the program rate is stored in basis points');

-- ---------------------------------------------------------------- a fee is paid: one pending line

select pg_temp.as((select m from fx));
select pg_temp.pay('Deal 1', 250000);
reset role;
select is((select array[l.kind, l.status, l.amount_cents::text, (l.partner_id = (select p1 from fx))::text, (l.referral_id = r.id)::text]
           from commission_lines l join referrals r on r.opportunity_id = l.opportunity_id where l.opportunity_id = (select opportunity_id from deal_fees where id = pg_temp.fee('Deal 1'))),
  array['earned', 'pending', '25000', 'true', 'true'], '10% of a paid fee of $2,500.00 is one pending line of $250.00 (acceptance 1)');
select pg_temp.as((select m from fx));
select public.fee_update(pg_temp.fee('Deal 1'), 1000, 'paid', null, current_date, current_date - 1, 250000);
reset role;
select is((select count(*) from commission_lines), 1::bigint, 'a second event on the paid fee makes no second line');
select throws_ok($$insert into commission_lines (client_id, partner_id, referral_id, opportunity_id, kind, amount_cents)
                   select client_id, partner_id, referral_id, opportunity_id, 'earned', 1 from commission_lines$$, '23505', null,
  'one earned line per referral, whoever writes');
select is((select array[e.subject_type, (e.subject_id = (select opportunity_id from deal_fees where id = pg_temp.fee('Deal 1')))::text,
                        e.payload -> 'vars' ->> 'partner', e.payload -> 'vars' ->> 'partner_code']
           from private.automation_events e where e.kind = 'partner.commission_earned'),
  array['opportunity', 'true', 'Lakeshore', 'P-0001'], 'partner.commission_earned names the deal and the partner');
select is((select count(*) from private.automation_events e where e.kind = 'partner.commission_earned' and e.payload::text ~ '25000|250\.00|2500'),
  0::bigint, 'the event carries no amount (EN10)');

select pg_temp.as((select m from fx));
select pg_temp.pay('Deal 2');
select pg_temp.pay('Deal 3');
reset role;
select is((select count(*) from commission_lines), 1::bigint, 'no line for a partner who earns no commission (EN212b), nor for a deal without a referral');

-- the partner's own rate: a flat amount
select pg_temp.as((select g from fx));
select lives_ok($$select public.commission_rule_save((select a from fx), (select p1 from fx), 'flat', null, 30000)$$, 'Lakeshore gets its own flat rate');
select pg_temp.as((select m from fx));
select pg_temp.pay('Deal 4');
select pg_temp.pay('Deal 5');
reset role;
select is((select array_agg(amount_cents order by id) from commission_lines where kind = 'earned' and opportunity_id in
             (select opportunity_id from deal_fees where id in (pg_temp.fee('Deal 4'), pg_temp.fee('Deal 5')))),
  array[30000, 30000]::bigint[], 'a flat $300 rule makes $300.00, a claim given credit too (acceptance 2)');

-- a fee voided before the payout: its line is cancelled, with no reversal
select pg_temp.as((select m from fx));
select pg_temp.void('Deal 5');
reset role;
select is((select array_agg(kind || ':' || status) from commission_lines where opportunity_id = (select opportunity_id from deal_fees where id = pg_temp.fee('Deal 5'))),
  array['earned:void'], 'a fee voided before payout cancels its line');

select is((select count(*) from commissions) + (select count(*) from lender_commission_rules), 0::bigint, 'nothing is written to the lender''s money');
select is((select array_agg(f.status order by o.name) from deal_fees f join opportunities o on o.id = f.opportunity_id), array['paid', 'paid', 'paid', 'paid', 'void'],
  'the fees are as their holders left them');

-- ---------------------------------------------------------------- approvals

select pg_temp.as((select s from fx));
select is((select count(*) from commission_lines), 0::bigint, 'staff without the grant read no line');
select throws_ok($$select public.commission_line_approve((select a from fx), pg_temp.line('Deal 1'))$$, '42501', 'client not found',
  'and cannot approve one');
select pg_temp.as((select m2 from fx));
select throws_ok($$select public.commission_line_approve((select a from fx), (select max(id) from commission_lines))$$, '42501', 'client not found',
  'nor can another agency''s owner');
select pg_temp.as((select g from fx));
select throws_ok($$select public.commission_line_approve((select a from fx), -1)$$, '42501', 'client not found', 'an unknown line answers the same (no oracle)');
select throws_ok($$select public.commission_line_approve((select c from fx), -1)$$, '42501', 'client not found', 'as does another client');
select lives_ok($$select public.commission_line_approve((select a from fx), pg_temp.line('Deal 1'))$$, 'a money holder approves a line');
select lives_ok($$select public.commission_line_approve((select a from fx), pg_temp.line('Deal 4'))$$, 'and another');
select is((select array[status, (approved_by = (select g from fx))::text, (approved_at is not null)::text] from commission_lines where id = pg_temp.line('Deal 1')),
  array['approved', 'true', 'true'], 'the line says who approved it and when');
select throws_ok($$select public.commission_line_approve((select a from fx), pg_temp.line('Deal 1'))$$, '22023', null, 'an approved line is not approved twice');
select throws_ok($$select public.commission_line_approve((select a from fx), pg_temp.line('Deal 5'))$$, '22023', null, 'a cancelled line is not approved');

-- ---------------------------------------------------------------- the payout gate

select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 1'), pg_temp.line('Deal 4')], 55000,
                   current_date, 'check', 'Check 1042')$$, 'PD011', null, 'no payout before the agreement and the W-9 (acceptance 6)');
select is((select array[agreement, w9, tin] from public.partner_documents_on_file((select a from fx)) where partner_id = (select p1 from fx)),
  array[false, false, false], 'nothing on file yet');

-- the agreement with commission and the W-9 go out; Dana types her taxpayer ID and signs the agreement
select pg_temp.as((select m from fx));
create temp table rq as select public.partner_document_send((select a from fx), (select p1 from fx), 'agreement', now() + interval '30 days') as agree,
                               public.partner_document_send((select a from fx), (select p1 from fx), 'w9', now() + interval '30 days') as w9;
reset role;
grant select on rq to service_role, authenticated;
set local role service_role;
select is(public.partner_tin_save((select code from fx), pg_temp.h('s1'), (select contact_id from partners where id = (select p1 from fx)), 'ein', '6789',
                                  '\xc1c2', '\x03', 'v1'), 'saved', 'Dana saves her taxpayer ID');
select pg_temp.sign((select agree from rq));
reset role;
select pg_temp.as((select g from fx));
select is((select array[agreement, w9, tin] from public.partner_documents_on_file((select a from fx)) where partner_id = (select p1 from fx)),
  array[true, false, true], 'the agreement and the taxpayer ID are on file, the W-9 is not signed');
select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 1'), pg_temp.line('Deal 4')], 55000,
                   current_date, 'check', 'Check 1042')$$, 'PD011', null, 'still no payout without the signed W-9');
reset role;
set local role service_role;
select pg_temp.sign((select w9 from rq));
reset role;

select pg_temp.as((select s from fx));
select is((select array[agreement, w9, tin] from public.partner_documents_on_file((select a from fx)) where partner_id = (select p1 from fx)),
  array[true, true, true], 'staff without the grant still see what is on file (no money in it)');
select pg_temp.as((select m2 from fx));
select throws_ok($$select * from public.partner_documents_on_file((select a from fx))$$, '42501', 'client not found', 'another agency''s owner does not');

-- ---------------------------------------------------------------- the payout

select pg_temp.as((select s from fx));
select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 1')], 25000, current_date, 'check', null)$$,
  '42501', 'client not found', 'staff without the grant cannot record a payout');
select pg_temp.as((select g from fx));
select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 1'), pg_temp.line('Deal 4')], 50000,
                   current_date, 'check', 'Check 1042')$$, '22023', 'The lines changed. Reload and try again.', 'a total that is not the lines'' sum is refused');
select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 5')], 30000,
                   current_date, 'check', null)$$, '22023', null, 'only approved lines are paid');
select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 1')], 25000,
                   current_date, 'cash', null)$$, '22023', null, 'the way it was paid is one of the list');
select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 1')], 25000,
                   current_date, 'check', 'SSN 123-45-6789')$$, 'CR020', null, 'the reference refuses a sensitive number');
select throws_ok($$select public.payout_record((select a from fx), (select p2 from fx), array[pg_temp.line('Deal 1')], 25000,
                   current_date, 'check', null)$$, 'PD011', null, 'a partner who earns no commission is never paid');
select lives_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 1'), pg_temp.line('Deal 4')], 55000,
                  current_date, 'check', 'Check 1042')$$, 'with both signed by the person signed in, the payout is recorded');
select is((select array[p.total_cents, (select sum(l.amount_cents)::bigint from commission_lines l where l.payout_id = p.id), (select count(*) from commission_lines l where l.payout_id = p.id)]
           from payouts p), array[55000, 55000, 2]::bigint[], 'its total equals its lines (acceptance 5)');
select is((select array_agg(status order by id) from commission_lines where payout_id is not null), array['paid', 'paid'], 'its lines are paid');
select is((select array[method, reference, (created_by = (select g from fx))::text] from payouts), array['check', 'Check 1042', 'true'], 'how, the reference and who');
select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 1')], 25000, current_date, 'check', null)$$,
  '22023', null, 'a line is in one payout only (acceptance 5)');
select throws_ok($$select public.commission_line_void((select a from fx), pg_temp.line('Deal 1'), 'Paid already')$$, '22023', null, 'a paid line is not cancelled');
select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[]::bigint[], 0, current_date, 'check', null)$$,
  '22023', null, 'a payout needs lines');

-- ---------------------------------------------------------------- a fee voided after the payout

reset role;
select pg_temp.as((select m from fx));
select pg_temp.void('Deal 4');
reset role;
select is((select array_agg(kind || ':' || status || ':' || amount_cents order by id) from commission_lines
           where opportunity_id = (select opportunity_id from deal_fees where id = pg_temp.fee('Deal 4'))),
  array['earned:paid:30000', 'reversal:pending:-30000'], 'a void after payout makes a -$300.00 reversal line (acceptance 3)');
select pg_temp.as((select g from fx));
select lives_ok($$select public.commission_line_approve((select a from fx), pg_temp.line('Deal 4', 'reversal'))$$, 'the reversal is approved');
select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 4', 'reversal')], -30000, current_date, 'check', null)$$,
  '22023', null, 'a payout is above zero');
select lives_ok($$select public.commission_line_void((select a from fx), pg_temp.line('Deal 4', 'reversal'), 'We forgive the amount')$$, 'an approved line can be cancelled');
select is((select status from commission_lines where id = pg_temp.line('Deal 4', 'reversal')), 'void', 'and reads cancelled');

-- the rate changes and the partner's own rate is cleared
select lives_ok($$select public.commission_rule_save((select a from fx), null, 'percent', 1200, null)$$, 'the program rate goes to 12%');
select lives_ok($$select public.commission_rule_clear((select a from fx), (select p1 from fx))$$, 'Lakeshore goes back to the program rate');
reset role;
select is((select array_agg(coalesce(partner_id::text, 'program') || ':' || rate_bp) from commission_rules), array['program:1200'], 'one rate left');

-- ---------------------------------------------------------------- every change audited (acceptance 8)

select is((select array_agg(distinct action order by action) from audit_log where action like 'money.commission%' or action like 'money.payouts%'),
  array['money.commission_lines.insert', 'money.commission_lines.update', 'money.commission_rules.delete', 'money.commission_rules.insert',
        'money.commission_rules.update', 'money.payouts.insert'], 'rates, lines and payouts are audited');
select is((select array[before ->> 'rate_bp', after ->> 'rate_bp', (actor_user_id = (select g from fx))::text] from audit_log where action = 'money.commission_rules.update'),
  array['1000', '1200', 'true'], 'a rate change keeps the old and the new rate and who');
select is((select count(*) from audit_log where action = 'money.commission_lines.update' and before ->> 'status' = 'pending' and after ->> 'status' = 'approved'),
  3::bigint, 'each approval is audited');
select is((select count(*) from audit_log where action = 'money.commission_lines.update' and after ->> 'status' = 'paid'), 2::bigint, 'each paid line is audited');
select is((select after ->> 'reference' from audit_log where action = 'money.payouts.insert'), 'changed', 'the reference is audited as changed, not copied');

-- ---------------------------------------------------------------- the partner's own view (acceptance 7)

set local role service_role;
create temp table e1 as select public.partner_earnings_read((select code from fx), pg_temp.h('s1'), null) as e;
create temp table e2 as select public.partner_earnings_read((select code from fx), pg_temp.h('s2'), null) as e;
select is((select array[(e ->> 'earns'), (e ->> 'ready'), (e ->> 'owed_cents'), (e ->> 'paid_year_cents'), jsonb_array_length(e -> 'lines')::text,
                        jsonb_array_length(e -> 'payouts')::text] from e1),
  array['true', 'true', '0', '55000', '4', '1'], 'Lakeshore reads its lines and its payout');
select is((select array_agg(distinct k order by k) from e1, jsonb_array_elements(e -> 'lines') l, jsonb_object_keys(l) k),
  array['amount_cents', 'business', 'date', 'kind', 'paid_on', 'status'], 'each line is a date, the business, an amount and a status');
select is((select array_agg(distinct k order by k) from e1, jsonb_array_elements(e -> 'payouts') l, jsonb_object_keys(l) k),
  array['method', 'paid_on', 'total_cents'], 'each payout is a date, the way and the total');
select is((select e::text ~* 'rate|fee|base|value|250000|2500000|98765432|Check 1042|1200' from e1), false,
  'no rate, fee, base, deal value or reference');
select is((select array[(e ->> 'earns'), jsonb_array_length(e -> 'lines')::text] from e2), array['false', '0'], 'Northgate earns nothing and reads nothing');
select is((select jsonb_array_length(e -> 'lines') from (select public.partner_earnings_read((select code from fx), pg_temp.h('s1'), '2001-01') as e) x), 0,
  'a month with nothing reads no line');
select is(public.partner_earnings_read((select code from fx), pg_temp.h('nobody'), null), null, 'no session reads nothing');
select is((select public.partner_session_read((select code from fx), pg_temp.h('s1')) ->> 'earns'), 'true', 'the session says whether the partner earns commission');
reset role;

-- ---------------------------------------------------------------- fix round 1 (EN215): every money definer, cancel with a reason, void a payout

select pg_temp.as((select s from fx));
select throws_ok($$select public.commission_rule_clear((select a from fx), null)$$, '42501', 'client not found', 'staff without the grant cannot clear a rate (m3)');
select throws_ok($$select public.commission_line_void((select a from fx), (select min(id) from commission_lines), 'x')$$, '42501', 'client not found', 'nor cancel a line (m3)');
select throws_ok($$select public.commission_line_catch_up((select a from fx), (select min(id) from referrals), 'x')$$, '42501', 'client not found', 'nor add a catch-up line');
select throws_ok($$select public.commission_line_adjust((select a from fx), (select p1 from fx), 100, 'x')$$, '42501', 'client not found', 'nor an adjustment');
select throws_ok($$select public.payout_void((select a from fx), (select min(id) from payouts), 'x')$$, '42501', 'client not found', 'nor void a payout');
select pg_temp.as((select m2 from fx));
select throws_ok($$select public.commission_rule_clear((select a from fx), null)$$, '42501', 'client not found', 'another agency''s owner cannot clear a rate (m3)');
select throws_ok($$select public.commission_line_void((select a from fx), -1, 'x')$$, '42501', 'client not found', 'nor cancel a line (m3)');
select throws_ok($$select public.commission_line_catch_up((select a from fx), -1, 'x')$$, '42501', 'client not found', 'nor add a catch-up line');
select throws_ok($$select public.commission_line_adjust((select a from fx), (select p1 from fx), 100, 'x')$$, '42501', 'client not found', 'nor an adjustment');
select throws_ok($$select public.payout_void((select a from fx), -1, 'x')$$, '42501', 'client not found', 'nor void a payout');
select pg_temp.as((select g from fx));
select throws_ok($$select public.commission_line_void((select a from fx), -1, 'x')$$, '42501', 'client not found', 'an unknown line answers the same (m3)');
select throws_ok($$select public.commission_line_catch_up((select a from fx), -1, 'x')$$, '42501', 'client not found', 'an unknown referral too');
select throws_ok($$select public.payout_void((select a from fx), -1, 'x')$$, '42501', 'client not found', 'an unknown payout too');
select throws_ok($$select public.commission_line_void((select a from fx), pg_temp.line('Deal 4', 'reversal'), '  ')$$, '22023', 'Say why the line is cancelled.',
  'cancelling a line needs a reason (I3)');

-- I1: a payout is voided with a reason; it stays, and its lines go back to approved
reset role;
create temp table py as select id from payouts;
grant select on py to authenticated;
select pg_temp.as((select g from fx));
select throws_ok($$select public.payout_void((select a from fx), (select id from py), '')$$, '22023', 'Say why the payout is voided.', 'voiding needs a reason');
select lives_ok($$select public.payout_void((select a from fx), (select id from py), 'The check bounced')$$, 'a money holder voids the payout');
reset role;
select is((select array[(voided_at is not null)::text, (voided_by = (select g from fx))::text, void_reason, total_cents::text] from payouts),
  array['true', 'true', 'The check bounced', '55000'], 'the payout stays, voided, with who and why');
select is((select array_agg(status || ':' || coalesce(payout_id::text, 'none') order by id) from commission_lines where id in (pg_temp.line('Deal 1'), pg_temp.line('Deal 4'))),
  array['approved:none', 'void:none'],
  'its lines are back in no payout: Deal 1 approved; Deal 4, whose fee was voided and whose reversal was cancelled, is cancelled (fix round 2, R1 (c))');
select pg_temp.as((select g from fx));
select throws_ok($$select public.payout_void((select a from fx), (select id from py), 'Again')$$, '22023', 'This payout is already voided.', 'a payout is voided once');
reset role;
set local role service_role;
select is((select array[e ->> 'paid_year_cents', jsonb_array_length(e -> 'payouts')::text, e ->> 'owed_cents']
           from (select public.partner_earnings_read((select code from fx), pg_temp.h('s1'), null) as e) x),
  array['0', '0', '25000'], 'the partner reads no voided payout and nothing paid; only Deal 1 is owed again');
reset role;
select pg_temp.as((select g from fx));
select lives_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 1')], 25000, current_date, 'ach', null)$$,
  'a new payout takes a line again');
reset role;
select is((select count(*) from payouts y where y.voided_at is null
           and y.total_cents <> (select coalesce(sum(l.amount_cents), 0) from commission_lines l where l.payout_id = y.id)), 0::bigint,
  'a payout not voided has a total equal to its lines');
select is((select count(*) from audit_log where action = 'money.payouts.update' and after ->> 'void_reason' = 'changed' and after ? 'voided_at'), 1::bigint,
  'the void is audited, its reason as changed');

-- the Deal 4 line: its fee was voided, so the payout void cancelled it (fix round 2, R1); it cannot be cancelled again
select pg_temp.as((select g from fx));
select throws_ok($$select public.commission_line_void((select a from fx), pg_temp.line('Deal 4'), 'The fee was refunded before we paid')$$, '22023',
  'A paid or cancelled line cannot be cancelled.', 'a cancelled line is not cancelled again');
reset role;
select is((select void_reason from commission_lines where id = pg_temp.line('Deal 4')), 'The fee was voided.', 'staff read why it was cancelled');

-- I2: a catch-up line for a fee already paid; never for a partner who earns no commission
create temp table rr as
select (select r.id from referrals r join deal_fees f on f.opportunity_id = r.opportunity_id where f.id = pg_temp.fee('Deal 2')) as r2,
       (select r.id from referrals r join deal_fees f on f.opportunity_id = r.opportunity_id where f.id = pg_temp.fee('Deal 5')) as r5;
grant select on rr to authenticated;
select pg_temp.as((select g from fx));
select throws_ok($$select public.commission_line_catch_up((select a from fx), (select r2 from rr), 'Credit given late')$$, 'PD010', null,
  'no catch-up for a partner who earns no commission');
select throws_ok($$select public.commission_line_adjust((select a from fx), (select p2 from fx), 1000, 'Bonus')$$, 'PD010', null, 'nor an adjustment');
select throws_ok($$select public.commission_line_catch_up((select a from fx), (select r5 from rr), 'Late')$$, '22023', 'This referral''s fee is not paid.',
  'a voided fee earns nothing');
reset role;
select pg_temp.as((select m from fx));
select public.partner_set_commission((select a from fx), (select p2 from fx), true);
select pg_temp.as((select g from fx));
select throws_ok($$select public.commission_line_catch_up((select a from fx), (select r2 from rr), '')$$, '22023', 'Say why the line is added.', 'a catch-up needs a reason');
select lives_ok($$select public.commission_line_catch_up((select a from fx), (select r2 from rr), 'Switched to commission after the fee was paid')$$,
  'switched to Yes later: the catch-up line is made');
reset role;
select is((select array[kind, status, amount_cents::text, (rule_id = (select id from commission_rules where partner_id is null))::text]
           from commission_lines where referral_id = (select r2 from rr)),
  array['earned', 'pending', '30000', 'true'], 'at the fee trigger''s own amount: 12% of the $2,500.00 fee');
select pg_temp.as((select g from fx));
select throws_ok($$select public.commission_line_catch_up((select a from fx), (select r2 from rr), 'Again')$$, '22023', 'This referral already has a commission line.',
  'one live line per referral');
select lives_ok($$select public.commission_line_void((select a from fx), (select id from commission_lines where referral_id = (select r2 from rr)), 'Wrong partner')$$,
  'cancelled by mistake');
select lives_ok($$select public.commission_line_catch_up((select a from fx), (select r2 from rr), 'Cancelled by mistake')$$,
  'a cancelled line no longer blocks a new one (I3)');
reset role;
select is((select array_agg(status order by id) from commission_lines where referral_id = (select r2 from rr)), array['void', 'pending'],
  'the cancelled line stays, the new one waits for approval');

-- I2: a plus or minus adjustment with its reason; the partner reads "Adjustment" and the amount only
select pg_temp.as((select g from fx));
select throws_ok($$select public.commission_line_adjust((select a from fx), (select p1 from fx), 0, 'Nothing')$$, '22023', null, 'an adjustment is not zero');
select throws_ok($$select public.commission_line_adjust((select a from fx), (select p1 from fx), -5000, 'SSN 123-45-6789')$$, 'CR020', null,
  'its reason refuses a sensitive number');
select lives_ok($$select public.commission_line_adjust((select a from fx), (select p1 from fx), -5000, 'Fee corrected to $2,000 after a partial refund')$$,
  'a minus adjustment with its reason');
reset role;
select is((select array[status, amount_cents::text, coalesce(referral_id::text, 'none')] from commission_lines where kind = 'adjustment'),
  array['pending', '-5000', 'none'], 'it waits for approval, with no referral');
set local role service_role;
create temp table e3 as select public.partner_earnings_read((select code from fx), pg_temp.h('s1'), null) as e;
reset role;
select is((select array_agg(distinct k order by k) from e3, jsonb_array_elements(e -> 'lines') l, jsonb_object_keys(l) k),
  array['amount_cents', 'business', 'date', 'kind', 'paid_on', 'status'], 'an adjustment adds no key');
select is((select l ->> 'business' from e3, jsonb_array_elements(e -> 'lines') l where l ->> 'kind' = 'adjustment'), null, 'an adjustment names no business');
select is((select e::text ~* 'refund|corrected|mistake|bounced|reason|note|Check 1042|rate|fee' from e3), false, 'the partner never reads a reason, a reference, a rate or a fee');
select is((select count(*) from audit_log where action = 'money.commission_lines.insert' and after ->> 'note' = 'changed'), 3::bigint,
  'catch-ups and adjustments are audited, their reason as changed');

-- ---------------------------------------------------------------- fix round 2 (R1): a payout voided after its fee was voided

-- Three more referrals from Lakeshore (Deals 6-8), each fee paid ($2,500.00 at 12%: $300.00 lines), approved and paid in one payout P; then
-- each fee is voided (a reversal of -$300.00 each). Before P is voided: Deal 6's reversal is approved (a), Deal 7's is paid in a later
-- payout (b), Deal 8's is cancelled (c). The partner was never paid by P and every fee was refunded, so the truth is: nothing owed on Deals 6
-- and 8, and $300.00 owed on Deal 7 (it gives back what its paid reversal took off the later payout).
insert into contacts (client_id, first_name, last_name) select id, 'Owner', v.n from clients c cross join (values ('6'), ('7'), ('8')) v (n) where c.name = 'A';
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, 'Deal ' || k.last_name
  from contacts k join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id and s.key = 'closing'
  where k.last_name in ('6', '7', '8');
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp) select client_id, id, 2500000, 1000 from opportunities where name in ('Deal 6', 'Deal 7', 'Deal 8');
insert into referrals (client_id, partner_id, source, contact_id, opportunity_id, first_name, last_name, business_name, purpose, outcome, consent_version, consent_sha256)
  select o.client_id, (select p1 from fx), 'form', o.contact_id, o.id, 'Owner', o.name, 'Business ' || right(o.name, 1), 'Working capital', 'created', 'v2', repeat('a', 64)
  from opportunities o where o.name in ('Deal 6', 'Deal 7', 'Deal 8');
create function pg_temp.open_cents(p_deal text) returns bigint language sql stable as $$
  select coalesce(sum(l.amount_cents), 0)::bigint from commission_lines l join opportunities o on o.id = l.opportunity_id
  where o.name = p_deal and l.status in ('pending', 'approved') $$;
select pg_temp.as((select m from fx));
select pg_temp.pay('Deal 6'); select pg_temp.pay('Deal 7'); select pg_temp.pay('Deal 8');
select pg_temp.as((select g from fx));
select public.commission_line_approve((select a from fx), pg_temp.line(d)) from unnest(array['Deal 6', 'Deal 7', 'Deal 8']) d;
create temp table pv as select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 6'), pg_temp.line('Deal 7'), pg_temp.line('Deal 8')], 90000,
                                                    current_date, 'check', 'Check 2001') as id;
select pg_temp.as((select m from fx));
select pg_temp.void('Deal 6'); select pg_temp.void('Deal 7'); select pg_temp.void('Deal 8');
select pg_temp.as((select g from fx));
-- (a) approved; (b) paid in a later payout with a +$400.00 adjustment ($100.00 net); (c) cancelled
select public.commission_line_approve((select a from fx), pg_temp.line('Deal 6', 'reversal'));
select public.commission_line_approve((select a from fx), pg_temp.line('Deal 7', 'reversal'));
create temp table adj as select public.commission_line_adjust((select a from fx), (select p1 from fx), 40000, 'Bonus for the quarter') as id;
select public.commission_line_approve((select a from fx), (select id from adj));
select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 7', 'reversal'), (select id from adj)], 10000, current_date, 'check', 'Check 2002');
select public.commission_line_void((select a from fx), pg_temp.line('Deal 8', 'reversal'), 'We forgive the amount');
reset role;
grant select on pv to authenticated;
select is((select pg_temp.open_cents('Deal 6') + pg_temp.open_cents('Deal 7') + pg_temp.open_cents('Deal 8')), -30000::bigint,
  'before the void: only the approved reversal of Deal 6 is open');
select pg_temp.as((select g from fx));
select lives_ok($$select public.payout_void((select a from fx), (select id from pv), 'The check bounced')$$, 'payout P is voided');
reset role;
select is((select array_agg(l.kind || ':' || l.status || ':' || coalesce(l.void_reason, '') order by l.kind) from commission_lines l join opportunities o on o.id = l.opportunity_id where o.name = 'Deal 6'),
  array['earned:void:The fee was voided.', 'reversal:void:The fee was voided.'], '(a) a fee voided, its reversal not paid: the line and the reversal are cancelled');
select is(pg_temp.open_cents('Deal 6'), 0::bigint, '(a) nothing is owed on it');
select is((select array_agg(l.kind || ':' || l.status order by l.kind) from commission_lines l join opportunities o on o.id = l.opportunity_id where o.name = 'Deal 7'),
  array['earned:approved', 'reversal:paid'], '(b) its reversal was paid: the line is approved again');
select is(pg_temp.open_cents('Deal 7'), 30000::bigint, '(b) it gives back the $300.00 the paid reversal took off');
select is((select array_agg(l.kind || ':' || l.status || ':' || coalesce(l.void_reason, '') order by l.kind) from commission_lines l join opportunities o on o.id = l.opportunity_id where o.name = 'Deal 8'),
  array['earned:void:The fee was voided.', 'reversal:void:We forgive the amount'], '(c) its reversal was cancelled: the line is cancelled too, the reversal keeps its reason');
select is(pg_temp.open_cents('Deal 8'), 0::bigint, '(c) nothing is owed on it');
select is((select array[(voided_at is not null)::text, total_cents::text] from payouts where id = (select id from pv)), array['true', '90000'], 'P stays, voided');
set local role service_role;
select is((select (e ->> 'owed_cents')::bigint from (select public.partner_earnings_read((select code from fx), pg_temp.h('s1'), null) as e) x),
  (select coalesce(sum(amount_cents), 0)::bigint from commission_lines where partner_id = (select p1 from fx) and status in ('pending', 'approved')),
  'the partner''s owed total is its open lines');
reset role;
select is((select count(*) from payouts y where y.voided_at is null
           and y.total_cents <> (select coalesce(sum(l.amount_cents), 0) from commission_lines l where l.payout_id = y.id)), 0::bigint,
  'every payout not voided still equals its lines');

-- ---------------------------------------------------------------- Task 92 (C57, T94d re-review 2 o1): a chained void

-- Deal 7 now: its earned line approved again (+$300.00, given back by P's void) and its reversal paid in the later payout (Check 2002,
-- with the +$400.00 adjustment). That payout is voided too: the reversal comes back while its earned line is open on a voided fee, so
-- the two cancel each other and are both cancelled; only the adjustment stays owed.
select pg_temp.as((select g from fx));
select lives_ok($$select public.payout_void((select a from fx), (select payout_id from commission_lines where id = pg_temp.line('Deal 7', 'reversal')), 'That check bounced too')$$,
  'the later payout is voided too');
reset role;
select is((select array_agg(l.kind || ':' || l.status || ':' || coalesce(l.void_reason, '') order by l.kind) from commission_lines l join opportunities o on o.id = l.opportunity_id where o.name = 'Deal 7'),
  array['earned:void:The fee was voided.', 'reversal:void:The fee was voided.'], 'a reversal back from a voided payout cancels with its open earned line on a voided fee');
select is(pg_temp.open_cents('Deal 7'), 0::bigint, 'nothing is owed on Deal 7 and no two lines cancel out on it');
select is((select status from commission_lines where id = (select id from adj)), 'approved', 'the adjustment from that payout stays owed');

-- ---------------------------------------------------------------- after a change of person

select pg_temp.as((select m from fx));
select public.partner_user_update((select a from fx), (select id from partner_users where email = 'dana@example.com'), 'Sam Ortiz', 'sam@example.com');
select is((select array[agreement, w9, tin] from public.partner_documents_on_file((select a from fx)) where partner_id = (select p1 from fx)),
  array[false, false, false], 'the former person''s documents do not count for Sam');
select throws_ok($$select public.payout_record((select a from fx), (select p1 from fx), array[pg_temp.line('Deal 1')], 25000, current_date, 'check', null)$$,
  'PD011', null, 'and no payout is recorded for Sam until he signs');
reset role;

select * from finish();
rollback;
