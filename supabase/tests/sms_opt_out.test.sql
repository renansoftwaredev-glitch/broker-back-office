begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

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

-- Inbound opt-outs and opt-ins (engine Task 28): sms_opt_out, sms_opt_in, the suppression that outlives its contacts.
-- Fixtures (superuser; rolled back at the end): client A (agency 1) and C (agency 2), back-dated one day (EF10).
-- k1 and k2 are two contacts of A with the same number; k1 had agreed to transactional texts, k2 to both kinds. k3 is C's, same number.
-- k4 is A's, another number.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies where name = 'agency-1';
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into contacts (client_id, first_name, phone)
  select c.id, v.f, v.p from clients c
  join (values ('A', 'k1', '+13125550111'), ('A', 'k2', '+13125550111'), ('C', 'k3', '+13125550111'), ('A', 'k4', '+13125550122')) v (n, f, p)
    on v.n = c.name;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from contacts where first_name = 'k1') as k1, (select id from contacts where first_name = 'k2') as k2,
       (select id from contacts where first_name = 'k3') as k3, (select id from contacts where first_name = 'k4') as k4;

insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
select a, k1, 'sms', 'transactional', 'granted', 'form', now() - interval '1 hour' from fx
union all select a, k2, 'sms', 'marketing', 'granted', 'form', now() - interval '1 hour' from fx
union all select a, k2, 'sms', 'transactional', 'granted', 'form', now() - interval '1 hour' from fx;

-- ---------------------------------------------------------------- sms_opt_out

select ok(sms_opt_out((select a from fx), '+13125550111', 'stop'), 'a first STOP creates the suppression');
select is((select row(source, lifted_at)::text from private.sms_suppressions
           where client_id = (select a from fx) and phone_sha256 = private.phone_hash('+13125550111')), '(stop,)', 'the suppression records its source');
select is((select array_agg(x order by x) from (select row(contact_id = (select k1 from fx), purpose, status, source, evidence)::text as x
           from consents where client_id = (select a from fx) and status = 'revoked') q),
  array['(f,marketing,revoked,sms_stop,"Inbound opt-out")', '(f,transactional,revoked,sms_stop,"Inbound opt-out")', '(t,marketing,revoked,sms_stop,"Inbound opt-out")', '(t,transactional,revoked,sms_stop,"Inbound opt-out")'],
  'both purposes are revoked on every contact of the client with that number, with no message text');
select ok(not sms_opt_out((select a from fx), '+13125550111', 'opt_out_phrase'), 'a second opt-out creates nothing');
select is((select count(*) from consents where client_id = (select a from fx) and status = 'revoked'), 4::bigint, 'and records no second revoke (idempotent)');
select is((select source from private.sms_suppressions where client_id = (select a from fx) and phone_sha256 = private.phone_hash('+13125550111')),
  'stop', 'and keeps the first source');
select is((select count(*) from private.sms_suppressions where client_id = (select c from fx)), 0::bigint, 'another client''s same number is not suppressed');
select is((select count(*) from consents where contact_id = (select k3 from fx)), 0::bigint, 'nor its contact''s consent touched');
select is((select count(*) from consents where contact_id = (select k4 from fx)), 0::bigint, 'nor a contact with another number');

select ok(sms_opt_out((select a from fx), '+13125550122', '21610'), 'a carrier opt-out (21610) suppresses the number');
select is((select array_agg(row(purpose, source, evidence)::text order by purpose) from consents where contact_id = (select k4 from fx)),
  array['(marketing,carrier_opt_out,"Twilio error 21610")', '(transactional,carrier_opt_out,"Twilio error 21610")'],
  'and records it as a carrier opt-out');
select throws_ok($$select sms_opt_out((select a from fx), '+13125550111', 'manual')$$, '22023', null, 'an unknown source is refused');
select throws_ok($$select sms_opt_out((select a from fx), '3125550111', 'stop')$$, '22023', null, 'a number not in E.164 is refused');

-- ---------------------------------------------------------------- sms_opt_in

select ok(sms_opt_in((select a from fx), '+13125550111'), 'START lifts an active suppression');
select isnt((select lifted_at from private.sms_suppressions where client_id = (select a from fx) and phone_sha256 = private.phone_hash('+13125550111')),
  null, 'the suppression is marked lifted, not deleted');
select is((select array_agg(x order by x) from (select row(contact_id = (select k1 from fx), purpose, source)::text as x
           from consents where client_id = (select a from fx) and status = 'granted' and source = 'sms_start') q),
  array['(f,marketing,sms_start)', '(f,transactional,sms_start)', '(t,transactional,sms_start)'],
  'START records a new grant for each kind of text the contact had agreed to before, never a new kind');
select ok(not sms_opt_in((select a from fx), '+13125550111'), 'a second START lifts nothing');
select is((select count(*) from consents where source = 'sms_start'), 3::bigint, 'and records no grant');
select ok(not sms_opt_in((select a from fx), '+13125550199'), 'START (or YES) with no suppression does nothing');
select ok(sms_opt_out((select a from fx), '+13125550111', 'opt_out_phrase'), 'an opt-out after a START suppresses again');
select is((select row(source, lifted_at)::text from private.sms_suppressions
           where client_id = (select a from fx) and phone_sha256 = private.phone_hash('+13125550111')), '(opt_out_phrase,)',
  'with the new source and no lift');

-- review I1: a kind of text the person withdrew before the STOP stays withdrawn after START
insert into contacts (client_id, first_name, phone) select a, 'k5', '+13125550133' from fx;
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
select a, (select id from contacts where first_name = 'k5'), 'sms', 'marketing', 'granted', 'form', now() - interval '2 hours' from fx
union all select a, (select id from contacts where first_name = 'k5'), 'sms', 'transactional', 'granted', 'form', now() - interval '2 hours' from fx
union all select a, (select id from contacts where first_name = 'k5'), 'sms', 'marketing', 'revoked', 'ghl_import', now() - interval '1 hour' from fx;
select sms_opt_out((select a from fx), '+13125550133', 'stop');
select sms_opt_in((select a from fx), '+13125550133');
select is((select array_agg(purpose order by purpose) from consents where contact_id = (select id from contacts where first_name = 'k5') and source = 'sms_start'),
  array['transactional'], 'START gives back only what was still agreed to when the STOP came: a marketing revoke before it stays');

-- ---------------------------------------------------------------- the suppression outlives its contacts

delete from contacts where client_id = (select a from fx) and phone = '+13125550111';
select is((select count(*) from private.sms_suppressions where client_id = (select a from fx) and phone_sha256 = private.phone_hash('+13125550111')
             and lifted_at is null), 1::bigint, 'the suppression survives the contact''s deletion');
insert into contacts (client_id, first_name, phone) select a, 'again', '+13125550111' from fx;
insert into consents (client_id, contact_id, channel, purpose, status, source)
  select a, (select id from contacts where first_name = 'again'), 'sms', 'transactional', 'granted', 'webhook:Form' from fx;
select is(private.send_gate((select a from fx), (select id from contacts where first_name = 'again'), 'sms', 'transactional', null, null, null, false, now()) ->> 'reason',
  'OPTED_OUT', 'a contact made again with that number, with a new form opt-in, cannot be texted until START');

-- ---------------------------------------------------------------- settings and functions

select is((select column_default from information_schema.columns
           where table_schema = 'public' and table_name = 'messaging_settings' and column_name = 'stop_confirmation'), 'false',
  'no Trifecta confirmation after a one-word keyword by default: Twilio already replied (EN119)');
select is((select count(*) from pg_proc p
           where p.oid in ('public.sms_opt_out(bigint, text, text)'::regprocedure, 'public.sms_opt_in(bigint, text)'::regprocedure)
             and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']),
  2::bigint, 'both are postgres-owned definers with an empty search_path');
select is((select array_agg(f || ':' || r order by f, r)
           from unnest(array['public.sms_opt_out(bigint, text, text)', 'public.sms_opt_in(bigint, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.sms_opt_in(bigint, text):service_role', 'public.sms_opt_out(bigint, text, text):service_role'], 'only the service role calls them');

select * from finish();
rollback;
