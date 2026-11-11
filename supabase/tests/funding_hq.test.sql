begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(67);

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

-- Funding HQ facts (Funding Task 28; carries 1-9, FR49, FR52): funding_files, funding_lender_stats and funding_money_stats, all security
-- invoker, so row-level security decides what each caller reads.
-- Fixtures (superuser; rolled back at the end). Agency 1 has clients A, B and Z (archived); agency 2 has none.
--   A's time zone is chosen when the test runs, so A's date differs from UTC's (carry 2, as Task 25): Pacific/Kiritimati (UTC+14) when
--   the UTC hour is 10 or later, else Pacific/Pago_Pago (UTC-11). B and Z are on UTC.
--   A's funding deals: F "Bakery file" (Business funding, Docs Needed, open) and W "Bakery personal" (Personal funding, Funded, won,
--   funded 3 days ago, $50,000), plus a Sales deal. B's: "B file" (open; bad custom figures, a stage change dated infinity, an offer
--   expiring at infinity), "B withdrawn" (open, its only sent submission withdrawn) and three funded deals, funded 29, 30 and 40 days
--   ago. Z's: "Z file" (open).
--   A's lenders: L1 Example Capital (manager mgr1, called 31 days ago; review in 10 days; active agreements with minimums $100,000 and
--   $20,000, an ended one with $999,999.99), L2 Sample Funding (manager mgr2, emailed a day ago), L3 Third Capital (no agreement), LP a
--   prospect. B's: LB1 B Capital (minimum $40,000) and LBX Gone Capital (offboarded, one commission still open).
--   F's submissions, by days since sent: s1 L1 in underwriting (5, follow-up due a day ago), s2 L2 declined for credit (6, decided after
--   2 days), s3 L1 withdrawn (6 days 1 hour; with an offer and an overdue condition, neither of which counts), s4 L2 conditions asked
--   (3, follow-up due in 2 days), s5 L3 at offer (4, decided after a day), s7 L1 declined for stacking (40: before the period), s8 L1
--   packaged (never sent), s9 L2 declined for stacking (7, decided after 5 days), and two L3 withdrawn around the period's first day
--   (00:01 on it and 23:59 the day before, in A's zone); W's: s6 L1 funded (10; decided after 2 days, funded after 8; an unanswered
--   offer expires today) and s10 L2 declined (45).
-- M = owner of agency 1   S = staff (assigned to A, no grant)   G = staff (assigned to A, money grant)   M2 = owner of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone, status, created_at)
  select a.id, v.n, 'funding', v.tz, v.st, now() - interval '1 day'
  from agencies a
  join (values ('A', case when extract(hour from now() at time zone 'UTC') >= 10 then 'Pacific/Kiritimati' else 'Pacific/Pago_Pago' end, 'active'),
               ('B', 'UTC', 'active'), ('Z', 'UTC', 'archived')) v (n, tz, st) on a.name = 'agency-1';
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, u.u::uuid from clients, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u)
  where name = 'A';
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients where name = 'A';
insert into contacts (client_id, first_name)
  select cl.id, v.n from clients cl join (values ('A', 'cA'), ('A', 'mgr1'), ('A', 'mgr2'), ('B', 'cB'), ('Z', 'cZ')) v (cn, n) on v.cn = cl.name;
insert into pipelines (client_id, key, name)
  select cl.id, v.k, v.n from clients cl
  join (values ('A', 'business_funding', 'Business funding'), ('A', 'personal_funding', 'Personal funding'), ('A', 'sales', 'Sales'),
               ('B', 'business_funding', 'Business funding'), ('Z', 'business_funding', 'Business funding')) v (cn, k, n) on v.cn = cl.name;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind
  from pipelines p
  join (values ('business_funding', 'docs_needed', 'Docs Needed', 1, 'open'), ('business_funding', 'funded', 'Funded', 2, 'won'),
               ('personal_funding', 'new_application', 'New Application', 1, 'open'), ('personal_funding', 'funded', 'Funded', 2, 'won'),
               ('sales', 'new', 'New', 1, 'open')) v (pk, k, n, pos, kind) on v.pk = p.key;
-- won funding deals come only through Mark funded (CR024), whose switch the superuser sets here
select set_config('trifecta.marking_funded', 'on', true);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, closed_at, custom, created_at)
  select cl.id, p.id, s.id, c.id, v.n, v.status, now() - v.closed, coalesce(v.custom,
           jsonb_build_object('funded_on', to_char((now() at time zone cl.timezone)::date - v.funded_back, 'YYYY-MM-DD'), 'funded_amount', v.cents,
                              'net_disbursed', v.cents)),
         now() - v.age
  from (values ('A', 'business_funding', 'docs_needed', 'Bakery file', 'open', null::interval, '{}'::jsonb, null::int, null::bigint, interval '20 days'),
               ('A', 'personal_funding', 'funded', 'Bakery personal', 'won', interval '2 days', null, 3, 5000000, interval '15 days'),
               ('A', 'sales', 'new', 'Sales deal', 'open', null, '{}', null, null, interval '20 days'),
               ('B', 'business_funding', 'docs_needed', 'B file', 'open', null, '{"funded_on": "2026-02-30", "funded_amount": 1.5}', null, null, interval '3 days'),
               ('B', 'business_funding', 'funded', 'B funded 29', 'won', interval '1 day', null, 29, 3000000, interval '60 days'),
               ('B', 'business_funding', 'funded', 'B funded 30', 'won', interval '1 day', null, 30, 2000000, interval '60 days'),
               ('B', 'business_funding', 'funded', 'B offboarded', 'won', interval '1 day', null, 40, 1000000, interval '60 days'),
               ('B', 'business_funding', 'docs_needed', 'B withdrawn', 'open', null, '{}', null, null, interval '3 days'),
               ('Z', 'business_funding', 'docs_needed', 'Z file', 'open', null, '{}', null, null, interval '3 days'))
         v (cn, pk, sk, n, status, closed, custom, funded_back, cents, age)
  join clients cl on cl.name = v.cn
  join pipelines p on p.client_id = cl.id and p.key = v.pk
  join pipeline_stages s on s.pipeline_id = p.id and s.key = v.sk
  join contacts c on c.client_id = cl.id and c.first_name = 'c' || cl.name;
select set_config('trifecta.marking_funded', '', true);
insert into activities (client_id, contact_id, opportunity_id, type, created_at)
  select o.client_id, o.contact_id, o.id, v.t, v.at
  from (values ('Bakery file', 'stage_change', now() - interval '15 days'), ('Bakery file', 'stage_change', now() - interval '8 days'),
               ('Bakery file', 'note', now() - interval '1 day'), ('Bakery file', 'stage_change', now() + interval '1 day'),
               ('Bakery personal', 'stage_change', now() - interval '2 days'), ('B file', 'stage_change', 'infinity'::timestamptz)) v (deal, t, at)
  join opportunities o on o.name = v.deal;
insert into activities (client_id, contact_id, type, created_at)
  select c.client_id, c.id, v.t, now() - v.ago
  from (values ('mgr1', 'call', interval '31 days'), ('mgr1', 'note', interval '1 day'), ('mgr2', 'email', interval '1 day')) v (n, t, ago)
  join contacts c on c.first_name = v.n;
insert into lenders (client_id, name, class, status, manager_contact_id, next_review_on)
  select cl.id, v.n, 'term', v.st, c.id, (now() at time zone cl.timezone)::date + v.review
  from (values ('A', 'Example Capital (Demo)', 'active', 'mgr1', 10), ('A', 'Sample Funding (Demo)', 'active', 'mgr2', null),
               ('A', 'Third Capital (Demo)', 'active', null, null), ('A', 'Prospect Capital (Demo)', 'prospect', null, null),
               ('B', 'B Capital (Demo)', 'active', null, null), ('B', 'Gone Capital (Demo)', 'offboarded', null, null)) v (cn, n, st, mgr, review)
  join clients cl on cl.name = v.cn
  left join contacts c on c.client_id = cl.id and c.first_name = v.mgr;
insert into lender_agreements (client_id, lender_id, volume_minimum_cents, status)
  select l.client_id, l.id, v.vm, v.st
  from lenders l
  join (values ('Example Capital (Demo)', 10000000, 'active'), ('Example Capital (Demo)', 2000000, 'active'), ('Example Capital (Demo)', 99999999, 'ended'),
               ('Sample Funding (Demo)', null, 'active'), ('B Capital (Demo)', 4000000, 'active')) v (n, vm, st) on v.n = l.name;
-- each submission is found again by its sent time
insert into submissions (client_id, opportunity_id, lender_id, product, status, decline_code, submitted_at, decided_at, offer_at, funded_at,
                         follow_up_due_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', v.st, v.code, now() - v.sent, now() - v.decided, now() - v.decided, now() - v.funded,
         now() - v.follow, '{}'
  from (values ('Bakery file', 'Example Capital (Demo)', 'in_underwriting', null, interval '5 days', null::interval, null::interval, interval '1 day'),
               ('Bakery file', 'Sample Funding (Demo)', 'declined', 'credit', interval '6 days', interval '4 days', null, null),
               ('Bakery file', 'Example Capital (Demo)', 'withdrawn', null, interval '6 days 1 hour', null, null, null),
               ('Bakery file', 'Sample Funding (Demo)', 'stips_requested', null, interval '3 days', null, null, interval '-2 days'),
               ('Bakery file', 'Third Capital (Demo)', 'offer', null, interval '4 days', interval '3 days', null, null),
               ('Bakery personal', 'Example Capital (Demo)', 'funded', null, interval '10 days', interval '8 days', interval '2 days', null),
               ('Bakery file', 'Example Capital (Demo)', 'declined', 'stacking', interval '40 days', interval '38 days', null, null),
               ('Bakery file', 'Example Capital (Demo)', 'packaged', null, null, null, null, null),
               ('Bakery file', 'Sample Funding (Demo)', 'declined', 'stacking', interval '7 days', interval '2 days', null, null),
               ('B file', 'B Capital (Demo)', 'offer', null, interval '2 days', interval '1 day', null, null),
               ('B funded 29', 'B Capital (Demo)', 'funded', null, interval '35 days', interval '33 days', interval '29 days', null),
               ('B funded 30', 'B Capital (Demo)', 'funded', null, interval '36 days', interval '34 days', interval '30 days', null),
               ('B offboarded', 'Gone Capital (Demo)', 'funded', null, interval '50 days', interval '45 days', interval '40 days', null),
               ('B withdrawn', 'B Capital (Demo)', 'withdrawn', null, interval '5 days 2 hours', null, null, null),
               ('Bakery personal', 'Sample Funding (Demo)', 'declined', 'credit', interval '45 days', interval '44 days', null, null))
         v (deal, lender, st, code, sent, decided, funded, follow)
  join opportunities o on o.name = v.deal
  join lenders l on l.client_id = o.client_id and l.name = v.lender;
-- review m4 (S17): 00:01 on the lender period's first day (A's today - 30) in A's zone counts, 23:59 the day before does not, whichever
-- zone the run picked
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'withdrawn', ((now() at time zone cl.timezone)::date - 30 + v.at) at time zone cl.timezone, '{}'
  from (values (interval '1 minute'), (interval '-1 minute')) v (at)
  join opportunities o on o.name = 'Bakery file'
  join clients cl on cl.id = o.client_id
  join lenders l on l.client_id = o.client_id and l.name = 'Third Capital (Demo)';
insert into submission_stips (client_id, submission_id, title, due_on, status)
  select s.client_id, s.id, 'Bank statement', (now() at time zone c.timezone)::date + v.due, v.st
  from (values (interval '5 days', -1, 'requested'), (interval '5 days', -5, 'received'), (interval '5 days', 0, 'asked_of_client'),
               (interval '6 days', -1, 'requested'), (interval '3 days', null, 'requested'), (interval '6 days 1 hour', -1, 'requested'))
         v (sent, due, st)
  join submissions s on s.submitted_at = now() - v.sent
  join clients c on c.id = s.client_id;
insert into offers (client_id, submission_id, opportunity_id, expires_on, published_at, no_disclosure_reason, client_choice, chosen_at)
  select s.client_id, s.id, s.opportunity_id, coalesce(v.at, (now() at time zone c.timezone)::date + v.expires), now() - interval '1 hour', 'bank_financer',
         v.choice, case when v.choice is not null then now() end
  from (values (interval '4 days', 2, null::date, null), (interval '4 days', 5, null, null), (interval '4 days', -1, null, null),
               (interval '10 days', null, null, 'accepted'), (interval '6 days', 1, null, null), (interval '2 days', null, 'infinity'::date, null),
               (interval '6 days 1 hour', 1, null, null), (interval '10 days', 0, null, null))
         v (sent, expires, at, choice)
  join submissions s on s.submitted_at = now() - v.sent
  join clients c on c.id = s.client_id;
-- F's links: an old one (15 days), the newest with documents (9 days: 2 of 3 in, one to replace) and a newer one asking only a
-- condition (1 day); W's (12 days) has both documents in, the last 9 days ago, and a condition still needed
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_at)
  select o.client_id, o.contact_id, o.id, sha256(gen_random_uuid()::text::bytea), now() + interval '5 days', now() - v.age
  from (values ('Bakery file', interval '15 days'), ('Bakery file', interval '9 days'), ('Bakery file', interval '1 day'),
               ('Bakery personal', interval '12 days')) v (deal, age)
  join opportunities o on o.name = v.deal;
insert into document_requests (client_id, link_id, kind, position, title, class, status, reason, received_at)
  select l.client_id, l.id, v.kind, v.pos, 'Bank statements', 'bank_statement', v.st, v.reason, now() - v.got
  from (values (interval '15 days', 'document', 1, 'needed', null, null::interval),
               (interval '9 days', 'document', 1, 'received', null, interval '8 days'), (interval '9 days', 'document', 2, 'accepted', null, interval '7 days'),
               (interval '9 days', 'document', 3, 'replace', 'Blurry', interval '6 days'),
               (interval '1 day', 'stip', 1, 'needed', null, null),
               (interval '12 days', 'document', 1, 'received', null, interval '11 days'), (interval '12 days', 'document', 2, 'accepted', null, interval '9 days'),
               (interval '12 days', 'stip', 3, 'needed', null, null)) v (age, kind, pos, st, reason, got)
  join document_links l on l.created_at = now() - v.age;
-- money: A's fee on W ($4,850 at 10% = $485,000 cents, invoiced 2 days ago, $1,000 paid yesterday) and its commission (due in 20 days);
-- B's fees (paid in full, part paid, to invoice) and commissions (received, its clawback window ending today; late; and the offboarded
-- lender's, due 5 days ago and late only after today), two clawbacks (yesterday, 40 days ago) and a return
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp, status, invoiced_on, paid_on, paid_cents)
  select o.client_id, o.id, v.base, 1000, v.st, t.today + v.invoiced, t.today + v.paid, v.paid_cents
  from (values ('Bakery personal', 4850000, 'invoiced', -2, -1, 100000), ('B funded 29', 3000000, 'paid', -5, -1, null),
               ('B funded 30', 2000000, 'invoiced', -3, -1, 10000), ('B offboarded', 1000000, 'to_invoice', null, null, null)) v (deal, base, st, invoiced, paid, paid_cents)
  join opportunities o on o.name = v.deal
  cross join lateral (select (now() at time zone c.timezone)::date as today from clients c where c.id = o.client_id) t;
insert into commissions (client_id, opportunity_id, lender_id, expected_cents, due_on, late_on, received_cents, received_on, clawback_ends_on)
  select o.client_id, o.id, s.lender_id, v.expected, t.today + v.due, t.today + v.late, v.received, t.today + v.received_on, t.today + v.cb
  from (values ('Bakery personal', 150000, 20, 27, null::bigint, null::int, 90), ('B funded 29', 90000, -10, -3, 90000, -2, 0),
               ('B funded 30', 60000, -10, -1, null, null, null), ('B offboarded', 30000, -5, 0, null, null, null)) v (deal, expected, due, late, received, received_on, cb)
  join opportunities o on o.name = v.deal
  join submissions s on s.opportunity_id = o.id and s.status = 'funded'
  cross join lateral (select (now() at time zone c.timezone)::date as today from clients c where c.id = o.client_id) t;
insert into commission_events (client_id, commission_id, kind, cents, on_date, reason)
  select m.client_id, m.id, v.kind, v.cents, (now() at time zone 'UTC')::date + v.on_day, v.reason
  from (values ('clawback', 10000, -1, 'Client paid off early'), ('clawback', 5000, -40, 'Client paid off early'), ('returned', 3000, -1, null)) v (kind, cents, on_day, reason)
  join commissions m on m.opportunity_id = (select id from opportunities where name = 'B funded 29');

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'Z') as z,
  (select max(id) + 1000 from clients) as fake,
  (select timezone from clients where name = 'A') as tz_a,
  (select (now() at time zone timezone)::date from clients where name = 'A') as today_a,
  (select (now() at time zone timezone)::date from clients where name = 'B') as today_b,
  (now() at time zone 'UTC')::date as today_utc,
  (select id from opportunities where name = 'Bakery file') as deal_f,
  (select id from opportunities where name = 'Bakery personal') as deal_w,
  (select id from opportunities where name = 'B file') as deal_fb,
  (select id from lenders where name = 'Example Capital (Demo)') as l1,
  (select id from lenders where name = 'Sample Funding (Demo)') as l2,
  (select id from lenders where name = 'Third Capital (Demo)') as l3,
  (select id from lenders where name = 'B Capital (Demo)') as lb1,
  (select id from lenders where name = 'Gone Capital (Demo)') as lbx;
grant select on fx to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on function pg_temp.as(uuid, text) to authenticated;

-- ---------------------------------------------------------------- catalog (carry 6)

select ok((select not prosecdef from pg_proc where proname = 'funding_files'), 'security invoker');
select is(
  (select array_agg(array[p.prosecdef, p.proconfig @> array['search_path=""'], has_function_privilege('anon', p.oid, 'execute'),
                          has_function_privilege('authenticated', p.oid, 'execute'),
                          exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0)]::text order by p.proname)
   from pg_proc p
   where p.oid in ('public.funding_files(bigint)'::regprocedure, 'public.funding_lender_stats(bigint, date, date)'::regprocedure,
                   'public.funding_money_stats(bigint, date, date)'::regprocedure)),
  array_fill('{f,t,f,t,f}'::text, array[3]),
  'the three functions are security invoker with an empty search_path, for members only (not public, not anon)');
select is(
  (select array_agg(n order by n) from pg_proc p, unnest(p.proargnames) n
   where p.oid = 'public.funding_files(bigint)'::regprocedure and n like '%cents%'),
  array['funded_cents'], 'funding_files has no money column beyond the deal''s own funded amount (carry 4)');
select ok(
  (select pg_get_functiondef('public.funding_files(bigint)'::regprocedure) !~ '(deal_fees|commissions|commission_events|client_billing)'
          and pg_get_functiondef('public.funding_lender_stats(bigint, date, date)'::regprocedure) !~ '(deal_fees|commission_events|client_billing)'),
  'funding_files reads no money table; funding_lender_stats reads none but commissions, for the open count only');
select isnt((select today_a from fx), (select today_utc from fx), 'A''s date differs from UTC''s while this test runs (carry 2)');
select ok(
  (select indexdef like '%(client_id, opportunity_id, created_at DESC) WHERE (type = ''stage_change''::text)'
   from pg_indexes where schemaname = 'public' and indexname = 'activities_stage_change_idx'),
  'a partial index serves the newest stage change of a deal (review m2)');
select ok(obj_description('public.funding_money_stats(bigint, date, date)'::regprocedure, 'pg_proc') like '%on its last payment date%',
  'funding_money_stats says it books collected fees on their last payment date (review m7)');

-- ---------------------------------------------------------------- funding_files as S (staff on A, no grant)

select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');

select is((select count(*) from funding_files()), 2::bigint, 'one row per funding deal of the reachable clients');
select is((select count(*) from funding_files() where client_id = (select b from fx)), 0::bigint, 'staff on client A see no rows of client B');
select is(
  (select array[name, pipeline_key, stage_name, stage_kind, created_on::text, coalesce(closed_on::text, 'none'), today::text, time_zone]
   from funding_files() where opportunity_id = (select deal_f from fx)),
  array['Bakery file', 'business_funding', 'Docs Needed', 'open', ((now() - interval '20 days') at time zone (select tz_a from fx))::date::text, 'none',
        (select today_a from fx)::text, (select tz_a from fx)],
  'the open deal: its pipeline, stage, creation day and today in the client''s zone');
select is((select entered_stage_at from funding_files() where opportunity_id = (select deal_f from fx)), now() - interval '8 days',
  'entered the stage at its newest stage change (a note and a future-dated one do not count)');
select is(
  (select array[follow_up_due_at::text, decided::text] from funding_files() where opportunity_id = (select deal_f from fx)),
  array[(now() - interval '1 day')::text, 'false'],
  'the earliest follow-up of a submission still waiting; not decided while one waits (a decline, an offer and a withdrawal do not end it)');
select is(
  (select array[link_created_at::text, docs_requested::text, docs_received::text, coalesce(docs_complete_at::text, 'none')]
   from funding_files() where opportunity_id = (select deal_f from fx)),
  array[(now() - interval '9 days')::text, '3', '2', 'none'],
  'documents: the newest link asking for documents (a condition-only link does not count), 2 of 3 received, not complete');
select is((select overdue_stips from funding_files() where opportunity_id = (select deal_f from fx)), 1,
  'one condition past due in the client''s zone (due today, received, undated or on a declined or withdrawn submission: not overdue)');
select is(
  (select array[offer_expires_on::text, offer_chosen::text] from funding_files() where opportunity_id = (select deal_f from fx)),
  array[((select today_a from fx) + 2)::text, 'false'],
  'the earliest unanswered offer not yet expired in the client''s zone (expired ones and a declined or withdrawn submission''s do not count)');
select is((select array[coalesce(funded_cents::text, 'none'), coalesce(funded_on::text, 'none')] from funding_files() where opportunity_id = (select deal_f from fx)),
  array['none', 'none'], 'an open deal has no funded figures');
select is(
  (select array[pipeline_key, stage_kind, closed_on::text, entered_stage_at::text, coalesce(follow_up_due_at::text, 'none'), decided::text]
   from funding_files() where opportunity_id = (select deal_w from fx)),
  array['personal_funding', 'won', ((now() - interval '2 days') at time zone (select tz_a from fx))::date::text, (now() - interval '2 days')::text, 'none', 'true'],
  'the funded deal in Personal funding: closed, decided, nothing waiting');
select is(
  (select array[link_created_at::text, docs_requested::text, docs_received::text, docs_complete_at::text]
   from funding_files() where opportunity_id = (select deal_w from fx)),
  array[(now() - interval '12 days')::text, '2', '2', (now() - interval '9 days')::text],
  'complete documents: done when the last one came in (the condition on the link does not count)');
select is(
  (select array[coalesce(offer_expires_on::text, 'none'), offer_chosen::text, funded_cents::text, funded_on::text]
   from funding_files() where opportunity_id = (select deal_w from fx)),
  array[(select today_a from fx)::text, 'true', '5000000', ((select today_a from fx) - 3)::text],
  'the funded deal: an unanswered offer expiring today still counts, the client''s choice, and its own funded amount and date');
select is((select count(*) from funding_files((select b from fx))), 0::bigint, 'staff on client A asking for client B by id read nothing');
create temp table files_as_s as select * from funding_files();
grant select on files_as_s to authenticated;

-- ---------------------------------------------------------------- funding_files as M (owner)

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');

select is((select count(*) from funding_files()), 7::bigint,
  'the owner reads every funding deal of the agency''s active clients (A 2, B 5; archived Z left out, review m3)');
select is(
  (select array[count(*), count(*) filter (where client_id = (select a from fx))] from funding_files((select a from fx))),
  array[2, 2]::bigint[], 'a call with a client id returns only that client''s rows (review m1)');
select is((select array_agg(name) from funding_files((select z from fx))), array['Z file'],
  'a call for an archived client by id still reads its own files');
select is((select count(*) from funding_files((select fake from fx))), 0::bigint, 'a client id that does not exist returns no files');
select is(
  (select array[decided::text, coalesce(follow_up_due_at::text, 'none')] from funding_files((select b from fx)) where name = 'B withdrawn'),
  array['false', 'none'], 'a deal whose only sent submission was withdrawn is not decided: withdrawn is not a decision (carry 3)');
select is(
  (select array_agg(f::text order by f.opportunity_id) from funding_files() f where f.client_id = (select a from fx)),
  (select array_agg(f::text order by f.opportunity_id) from files_as_s f),
  'staff without the money grant read the same files as the owner: nothing in them depends on money (FR49)');
select is(
  (select array[coalesce(funded_cents::text, 'none'), coalesce(funded_on::text, 'none'), entered_stage_at::text, coalesce(offer_expires_on::text, 'none'),
                today::text]
   from funding_files() where opportunity_id = (select deal_fb from fx)),
  array['none', 'none', (now() - interval '3 days')::text, 'none', (select today_b from fx)::text],
  'bad figures, a stage change dated infinity and an offer expiring at infinity read as nothing, not as an error');

-- final review I1: a client on another pack may key a pipeline business_funding (Settings, the GHL import); its deals are no funding files.
-- Client K (pack b2b) has one open deal there; it is removed again after these tests.
reset role;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select agency_id, 'K', 'b2b', 'UTC', now() - interval '1 day' from clients where name = 'A';
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name = 'K';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, 'docs_needed', 'Docs Needed', 1, 'open' from pipelines p join clients cl on cl.id = p.client_id where cl.name = 'K';
insert into opportunities (client_id, pipeline_id, stage_id, name)
  select s.client_id, s.pipeline_id, s.id, 'K file' from pipeline_stages s join clients cl on cl.id = s.client_id where cl.name = 'K';
create temp table fk as select id as k from clients where name = 'K';
grant select on fk to authenticated;
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is((select count(*) from funding_files()), 7::bigint, 'I1: a b2b client''s Business funding deal is not a funding file ...');
select is((select count(*) from funding_files((select k from fk))), 0::bigint, '... not even when that client is asked for by id');
reset role;
delete from clients where id = (select k from fk);

select pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2');
select is((select count(*) from funding_files()), 0::bigint, 'another agency''s owner reads no file');
select is((select count(*) from funding_lender_stats((select a from fx), '2026-01-01', '2026-12-31')), 0::bigint,
  'another agency''s owner reads no lender row of A');
select is((select count(*) from funding_money_stats((select a from fx), '2026-01-01', '2026-12-31')), 0::bigint,
  'another agency''s owner reads no money row of A');

-- ---------------------------------------------------------------- funding_lender_stats

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');

create temp table period as select (select today_a from fx) - 30 as p_from, (select today_a from fx) as p_to;
grant select on period to authenticated;

select is(
  (select array_agg(name order by name) from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period))),
  array['Example Capital (Demo)', 'Prospect Capital (Demo)', 'Sample Funding (Demo)', 'Third Capital (Demo)'],
  'one row per lender of the client, whatever its status');
select is(
  (select array[submitted, approved, offers, funded, withdrawn]
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) where lender_id = (select l1 from fx)),
  array[2, 1, 1, 1, 1],
  'L1: sent in the period and not withdrawn 2 (one before the period and one never sent do not count), approved 1, with an offer 1, funded 1, withdrawn 1 on its own');
select is(
  (select array[median_days_to_decision, median_days_to_funding, stips_per_deal]
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) where lender_id = (select l1 from fx)),
  array[2.0, 8.0, 1.5]::numeric[], 'L1: 2 days to decision, 8 to funding, 3 conditions over 2 submissions');
select is(
  (select array[decline_codes::text, last_contact_on::text, next_review_on::text]
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) where lender_id = (select l1 from fx)),
  array['{}', ((now() - interval '5 days') at time zone (select tz_a from fx))::date::text, ((select today_a from fx) + 10)::text],
  'L1: no decline in the period; last contact the newest sent submission (newer than the call); its review date');
select is(
  (select array[volume_minimum_cents, funded_30d_cents]
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) where lender_id = (select l1 from fx)),
  array[10000000, 5000000]::bigint[], 'L1: the largest minimum of its active agreements (not the ended one); funded with it in the last 30 days');
select is(
  (select array[status, has_active_agreement::text, open_commissions::text]
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) where lender_id = (select l1 from fx)),
  array['active', 'true', '1'], 'L1: active with an agreement, one commission open');
select is(
  (select array[submitted, approved, offers, funded, withdrawn]
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) where lender_id = (select l2 from fx)),
  array[3, 0, 1, 0, 0], 'L2: 3 sent, none approved, one with an offer on file');
select is(
  (select array[median_days_to_decision, stips_per_deal]
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) where lender_id = (select l2 from fx)),
  array[3.5, 0.7]::numeric[], 'L2: the median of 2 and 5 days; 2 conditions over 3 submissions, to one decimal');
select is(
  (select array[decline_codes::text, last_contact_on::text, coalesce(median_days_to_funding::text, 'none'), coalesce(volume_minimum_cents::text, 'none'),
                funded_30d_cents::text]
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) where lender_id = (select l2 from fx)),
  array['{"credit": 1, "stacking": 1}', ((now() - interval '1 day') at time zone (select tz_a from fx))::date::text, 'none', 'none', '0'],
  'L2: decline reasons counted; last contact the email to its manager; none funded; no minimum stated; no credit for the deal another lender funded');
select is(
  (select array[submitted::text, approved::text, median_days_to_decision::text, has_active_agreement::text, last_contact_on::text, withdrawn::text]
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) where lender_id = (select l3 from fx)),
  array['1', '1', '1.0', 'false', ((now() - interval '4 days') at time zone (select tz_a from fx))::date::text, '1'],
  'L3: an offer after a day, no agreement on file; of its two withdrawals, only the one sent on the period''s first day in the client''s zone counts');
select is(
  (select array[submitted::text, coalesce(median_days_to_decision::text, 'none'), coalesce(stips_per_deal::text, 'none'), coalesce(last_contact_on::text, 'none'),
                funded_30d_cents::text, status]
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) where name = 'Prospect Capital (Demo)'),
  array['0', 'none', 'none', 'none', '0', 'prospect'], 'a prospect with nothing on file');
select is(
  (select submitted from funding_lender_stats((select a from fx), (select today_a from fx) - 3, (select today_a from fx)) where lender_id = (select l2 from fx)),
  1, 'the period counts the days a submission was sent in the client''s zone');
select is(
  (select array[funded_30d_cents::text, volume_minimum_cents::text, open_commissions::text]
   from funding_lender_stats((select b from fx), (select today_b from fx) - 30, (select today_b from fx)) where lender_id = (select lb1 from fx)),
  array['3000000', '4000000', '2'],
  'B Capital: the deal funded 29 days ago counts in the last 30 days, the one 30 days ago does not; open: one unpaid, one whose clawback window ends today');
select is(
  (select array[status, open_commissions::text]
   from funding_lender_stats((select b from fx), (select today_b from fx) - 30, (select today_b from fx)) where lender_id = (select lbx from fx)),
  array['offboarded', '1'], 'an offboarded lender keeps its row and its open commission (carry 5)');
select is((select count(*) from funding_lender_stats((select fake from fx), '2026-01-01', '2026-12-31')), 0::bigint,
  'a client id that does not exist returns no rows, as one out of reach does');
create temp table lenders_as_m as select * from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period));
grant select on lenders_as_m to authenticated;

select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select is(
  (select array_agg(array[s.volume_minimum_cents, s.funded_30d_cents] order by s.lender_id)
   from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period)) s),
  (select array_agg(array[m.volume_minimum_cents, m.funded_30d_cents] order by m.lender_id) from lenders_as_m m),
  'staff without the money grant read the volume minimum and the 30-day funded volume: neither is a money-table value (FR52)');
select is(
  (select array_agg(open_commissions order by lender_id) from funding_lender_stats((select a from fx), (select p_from from period), (select p_to from period))),
  array[0, 0, 0, 0], 'staff without the money grant count no open commission (row-level security on commissions)');
select is((select count(*) from funding_lender_stats((select b from fx), '2026-01-01', '2026-12-31')), 0::bigint,
  'staff on client A read no lender row of client B');

-- ---------------------------------------------------------------- funding_money_stats (FR49)

select is((select fees_collected_cents from funding_money_stats((select a from fx), '2026-10-01', '2026-10-31')), 0::bigint, 'staff without the money grant get zeros');
select is(
  (select array[fees_invoiced_cents, fees_collected_cents, fees_outstanding_cents, commissions_expected_cents, commissions_received_cents,
                commissions_late, clawbacks]
   from funding_money_stats((select a from fx), (select today_a from fx) - 30, (select today_a from fx) + 30)),
  array[0, 0, 0, 0, 0, 0, 0]::bigint[], 'staff without the money grant get one row of zeros, whatever the period');
select is((select count(*) from funding_money_stats((select b from fx), '2026-01-01', '2026-12-31')), 0::bigint,
  'staff on client A read no money row of client B');

select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select is(
  (select array[fees_invoiced_cents, fees_collected_cents, fees_outstanding_cents, commissions_expected_cents, commissions_received_cents,
                commissions_late, clawbacks]
   from funding_money_stats((select a from fx), (select today_a from fx) - 30, (select today_a from fx) + 30)),
  array[485000, 100000, 385000, 150000, 0, 0, 0]::bigint[],
  'staff with the money grant: invoiced, the part paid, the rest outstanding, the commission expected');

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is(
  (select array[fees_invoiced_cents, fees_collected_cents, fees_outstanding_cents, commissions_expected_cents, commissions_received_cents,
                commissions_late, clawbacks]
   from funding_money_stats((select b from fx), (select today_b from fx) - 30, (select today_b from fx) + 30)),
  array[500000, 310000, 290000, 180000, 90000, 1, 1]::bigint[],
  'B: invoiced, collected (a paid fee with no amount counts its amount), outstanding (to invoice plus unpaid invoiced), expected (the offboarded lender''s too), received, late (one whose late date is today is not late yet), clawbacks in the period');
select is((select fees_collected_cents from funding_money_stats((select b from fx), (select today_b from fx) - 1, (select today_b from fx) - 1)), 310000::bigint,
  'collected counts the payments dated in the period');
select is((select count(*) from funding_money_stats((select fake from fx), '2026-01-01', '2026-12-31')), 0::bigint,
  'a client id that does not exist returns no rows, as one out of reach does');
reset role;
update deal_fees set status = 'void' where opportunity_id = (select id from opportunities where name = 'B offboarded');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is((select fees_outstanding_cents from funding_money_stats((select b from fx), (select today_b from fx) - 30, (select today_b from fx))), 190000::bigint,
  'a void fee is not outstanding');

-- ---------------------------------------------------------------- refactor & optimize B1: the same rows as the previous bodies

-- funding_files and funding_lender_stats were rewritten for speed (audit-db.md F1, F2; still security invoker). The previous bodies
-- (20261010164225_funding_pack_scope.sql, 20261010131439_funding_hq.sql) are kept here verbatim as the reference: for every caller below,
-- each call answers exactly the same rows, both ways (except all), for every client (none: all of them; A, B, archived Z, an unknown id)
-- and two periods. D = admin of agency 1, added here.
reset role;
insert into auth.users (id) values ('77777777-7777-7777-7777-777777777777');
insert into agency_members (agency_id, user_id, role) select id, '77777777-7777-7777-7777-777777777777', 'admin' from agencies where name = 'agency-1';

create function pg_temp.funding_files_v1(p_client_id bigint default null)
returns table (
  client_id bigint,
  opportunity_id bigint,
  name text,
  pipeline_key text,
  stage_name text,
  stage_kind text,
  created_on date,
  closed_on date,
  entered_stage_at timestamptz,
  today date,
  follow_up_due_at timestamptz,
  decided boolean,
  link_created_at timestamptz,
  docs_requested int,
  docs_received int,
  docs_complete_at timestamptz,
  overdue_stips int,
  offer_expires_on date,
  offer_chosen boolean,
  funded_cents bigint,
  funded_on date,
  time_zone text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with c as (
    select cl.id, cl.timezone, (now() at time zone cl.timezone)::date as today
    from public.clients cl
    where cl.pack_key = 'funding' and ((p_client_id is null and cl.status = 'active') or cl.id = p_client_id)
  )
  select o.client_id, o.id, o.name, p.key, s.name, s.kind,
         case when isfinite(o.created_at) then (o.created_at at time zone c.timezone)::date end,
         case when isfinite(o.closed_at) then (o.closed_at at time zone c.timezone)::date end,
         coalesce(st.entered_at, case when isfinite(o.created_at) and o.created_at <= now() then o.created_at end),
         c.today,
         sub.follow_up_due_at,
         sub.decided,
         lk.created_at,
         coalesce(lk.requested, 0),
         coalesce(lk.received, 0),
         lk.complete_at,
         stp.overdue,
         ofr.expires_on,
         ofr.chosen,
         case when jsonb_typeof(o.custom -> 'funded_amount') = 'number' and pg_input_is_valid(o.custom ->> 'funded_amount', 'bigint')
              then (o.custom ->> 'funded_amount')::bigint end,
         case when o.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(o.custom ->> 'funded_on', 'date')
              then (o.custom ->> 'funded_on')::date end,
         c.timezone
  from c
  join public.opportunities o on o.client_id = c.id
  join public.pipelines p on p.client_id = o.client_id and p.id = o.pipeline_id
  join public.pipeline_stages s on s.pipeline_id = o.pipeline_id and s.id = o.stage_id
  cross join lateral (
    select max(a.created_at) as entered_at
    from public.activities a
    where a.client_id = o.client_id and a.opportunity_id = o.id and a.type = 'stage_change' and a.created_at <= now() and isfinite(a.created_at)
  ) st
  cross join lateral (
    select min(x.follow_up_due_at) filter (where x.status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested')) as follow_up_due_at,
           count(*) filter (where x.status not in ('packaged', 'withdrawn')) > 0
             and count(*) filter (where x.status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested')) = 0 as decided
    from public.submissions x
    where x.client_id = o.client_id and x.opportunity_id = o.id
  ) sub
  left join lateral (
    select l.created_at,
           count(*)::int as requested,
           count(*) filter (where r.status in ('received', 'accepted', 'done'))::int as received,
           case when bool_and(r.status in ('received', 'accepted', 'done')) then max(r.received_at) end as complete_at
    from public.document_links l
    join public.document_requests r on r.client_id = l.client_id and r.link_id = l.id and r.kind = 'document'
    where l.client_id = o.client_id and l.opportunity_id = o.id
    group by l.id, l.created_at
    order by l.created_at desc, l.id desc
    limit 1
  ) lk on true
  cross join lateral (
    select count(*)::int as overdue
    from public.submissions x
    join public.submission_stips t on t.client_id = x.client_id and t.submission_id = x.id
    where x.client_id = o.client_id and x.opportunity_id = o.id and x.status not in ('declined', 'withdrawn')
      and t.status in ('requested', 'asked_of_client') and t.due_on < c.today
  ) stp
  cross join lateral (
    select min(f.expires_on) filter (where f.client_choice is null and x.status not in ('declined', 'withdrawn')
                                       and isfinite(f.expires_on) and f.expires_on >= c.today) as expires_on,
           coalesce(bool_or(f.client_choice = 'accepted'), false) as chosen
    from public.offers f
    join public.submissions x on x.client_id = f.client_id and x.id = f.submission_id
    where f.client_id = o.client_id and f.opportunity_id = o.id
  ) ofr
  where p.key in ('business_funding', 'personal_funding')
$$;

create function pg_temp.funding_lender_stats_v1(p_client_id bigint, p_from date, p_to date)
returns table (
  lender_id bigint,
  name text,
  submitted int,
  approved int,
  offers int,
  funded int,
  median_days_to_decision numeric,
  median_days_to_funding numeric,
  stips_per_deal numeric,
  decline_codes jsonb,
  last_contact_on date,
  next_review_on date,
  volume_minimum_cents bigint,
  funded_30d_cents bigint,
  withdrawn int,
  status text,
  has_active_agreement boolean,
  open_commissions int
)
language sql
stable
security invoker
set search_path = ''
as $$
  with c as (
    select cl.id, cl.timezone, (now() at time zone cl.timezone)::date as today
    from public.clients cl
    where cl.id = p_client_id
  ),
  sent as (
    select x.lender_id, x.status, x.decline_code,
           extract(epoch from x.decided_at - x.submitted_at) / 86400 as decision_days,
           extract(epoch from x.funded_at - x.submitted_at) / 86400 as funding_days,
           (select count(*) from public.submission_stips t where t.client_id = x.client_id and t.submission_id = x.id) as stips,
           exists (select 1 from public.offers f
                   where f.client_id = x.client_id and f.opportunity_id = x.opportunity_id and f.submission_id = x.id) as has_offer
    from c
    join public.submissions x on x.client_id = c.id
    where x.submitted_at is not null and (x.submitted_at at time zone c.timezone)::date between p_from and p_to
  ),
  counts as (
    select s.lender_id,
           count(*) filter (where s.status <> 'withdrawn')::int as submitted,
           count(*) filter (where s.status in ('offer', 'accepted', 'funded'))::int as approved,
           count(*) filter (where s.status <> 'withdrawn' and s.has_offer)::int as offers,
           count(*) filter (where s.status = 'funded')::int as funded,
           count(*) filter (where s.status = 'withdrawn')::int as withdrawn,
           round((percentile_cont(0.5) within group (order by s.decision_days::float8)
                    filter (where s.status in ('offer', 'accepted', 'funded', 'declined')))::numeric, 1) as decision,
           round((percentile_cont(0.5) within group (order by s.funding_days::float8) filter (where s.status = 'funded'))::numeric, 1) as funding,
           round(sum(s.stips) filter (where s.status <> 'withdrawn') / nullif(count(*) filter (where s.status <> 'withdrawn'), 0), 1) as stips_per_deal
    from sent s
    group by s.lender_id
  ),
  declines as (
    select d.lender_id, jsonb_object_agg(d.decline_code, d.n) as codes
    from (select s.lender_id, s.decline_code, count(*)::int as n from sent s where s.status = 'declined' group by s.lender_id, s.decline_code) d
    group by d.lender_id
  ),
  contacted as (
    select l.id as lender_id, max(a.created_at) as at
    from c
    join public.lenders l on l.client_id = c.id
    join public.activities a on a.client_id = l.client_id and a.contact_id in (l.manager_contact_id, l.backup_contact_id)
    where a.type in ('call', 'sms', 'email') and a.created_at <= now() and isfinite(a.created_at)
    group by l.id
  ),
  last_sent as (
    select x.lender_id, max(x.submitted_at) as at
    from c
    join public.submissions x on x.client_id = c.id
    group by x.lender_id
  ),
  agreements as (
    select a.lender_id, max(a.volume_minimum_cents) as volume_minimum_cents
    from c
    join public.lender_agreements a on a.client_id = c.id
    where a.status = 'active'
    group by a.lender_id
  ),
  funded_30d as (
    select x.lender_id, sum(fd.cents)::bigint as cents
    from c
    join public.submissions x on x.client_id = c.id and x.status = 'funded'
    join public.opportunities o on o.client_id = x.client_id and o.id = x.opportunity_id
    cross join lateral (
      select case when jsonb_typeof(o.custom -> 'funded_amount') = 'number' and pg_input_is_valid(o.custom ->> 'funded_amount', 'bigint')
                  then (o.custom ->> 'funded_amount')::bigint end as cents,
             case when o.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(o.custom ->> 'funded_on', 'date')
                  then (o.custom ->> 'funded_on')::date end as funded_on
    ) fd
    where fd.funded_on between c.today - 29 and c.today
    group by x.lender_id
  ),
  open_payouts as (
    select m.lender_id, count(*)::int as n
    from c
    join public.commissions m on m.client_id = c.id
    where m.received_on is null or m.clawback_ends_on >= c.today
    group by m.lender_id
  )
  select l.id, l.name, coalesce(k.submitted, 0), coalesce(k.approved, 0), coalesce(k.offers, 0), coalesce(k.funded, 0), k.decision, k.funding,
         k.stips_per_deal, coalesce(d.codes, '{}'::jsonb), (greatest(ct.at, ls.at) at time zone c.timezone)::date, l.next_review_on,
         ag.volume_minimum_cents, coalesce(f.cents, 0), coalesce(k.withdrawn, 0), l.status, ag.lender_id is not null, coalesce(op.n, 0)
  from c
  join public.lenders l on l.client_id = c.id
  left join counts k on k.lender_id = l.id
  left join declines d on d.lender_id = l.id
  left join contacted ct on ct.lender_id = l.id
  left join last_sent ls on ls.lender_id = l.id
  left join agreements ag on ag.lender_id = l.id
  left join funded_30d f on f.lender_id = l.id
  left join open_payouts op on op.lender_id = l.id
  order by l.name, l.id
$$;

create function pg_temp.files_diff() returns bigint language sql as $$
  select sum((select count(*) from (select * from public.funding_files(c) except all select * from pg_temp.funding_files_v1(c)) d)
           + (select count(*) from (select * from pg_temp.funding_files_v1(c) except all select * from public.funding_files(c)) d))::bigint
  from (select null::bigint union all select a from fx union all select b from fx union all select z from fx union all select fake from fx) ids (c);
$$;
create function pg_temp.stats_diff() returns bigint language sql as $$
  select sum((select count(*) from (select * from public.funding_lender_stats(c, f, t) except all select * from pg_temp.funding_lender_stats_v1(c, f, t)) d)
           + (select count(*) from (select * from pg_temp.funding_lender_stats_v1(c, f, t) except all select * from public.funding_lender_stats(c, f, t)) d))::bigint
  from (select a from fx union all select b from fx union all select fake from fx) ids (c),
       (select today_a - 30, today_a from fx union all select '2000-01-01'::date, '2100-01-01'::date) p (f, t);
$$;
-- the rows compared (the reference's files, A's lenders and B's lenders, over all time), pinned for each caller so an equality over
-- nothing cannot pass
create function pg_temp.compared() returns bigint[] language sql as $$
  select array[(select count(*) from pg_temp.funding_files_v1()),
               (select count(*) from pg_temp.funding_lender_stats_v1((select a from fx), '2000-01-01', '2100-01-01')),
               (select count(*) from pg_temp.funding_lender_stats_v1((select b from fx), '2000-01-01', '2100-01-01'))];
$$;

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is(pg_temp.compared(), array[7, 4, 2]::bigint[], 'owner: the reference reads the fixture''s funding files and lenders');
select is(pg_temp.files_diff(), 0::bigint, 'owner: funding_files answers the same rows as its previous body');
select is(pg_temp.stats_diff(), 0::bigint, 'owner: funding_lender_stats answers the same rows as its previous body');
select pg_temp.as('77777777-7777-7777-7777-777777777777', 'aal2');
select is(array[pg_temp.files_diff(), pg_temp.stats_diff()] || pg_temp.compared(), array[0, 0, 7, 4, 2]::bigint[], 'admin: the same rows (7 files, 4 and 2 lenders)');
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select is(array[pg_temp.files_diff(), pg_temp.stats_diff()] || pg_temp.compared(), array[0, 0, 2, 4, 0]::bigint[], 'staff without the money grant: the same rows (A only: 2 files, 4 lenders)');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select is(array[pg_temp.files_diff(), pg_temp.stats_diff()] || pg_temp.compared(), array[0, 0, 2, 4, 0]::bigint[], 'staff with the money grant: the same rows (A only: 2 files, 4 lenders)');
select pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2');
select is(array[pg_temp.files_diff(), pg_temp.stats_diff()] || pg_temp.compared(), array[0, 0, 0, 0, 0]::bigint[], 'owner of another agency: the same rows (none)');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1');
select is(array[pg_temp.files_diff(), pg_temp.stats_diff()] || pg_temp.compared(), array[0, 0, 0, 0, 0]::bigint[], 'no MFA: the same rows (none)');
reset role;
update client_plans set internal = false, plan_key = 'complete', addons = '{}' where client_id = (select a from fx);
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is(array[pg_temp.files_diff(), pg_temp.stats_diff()] || pg_temp.compared(), array[0, 0, 7, 0, 2]::bigint[], 'client A without the lender hub: the same rows (its files stay, its lenders are hidden)');

select * from finish();
rollback;
