begin;
create extension if not exists pgtap with schema extensions;
-- C503: the session keeps A's zone. A time made as now() minus N days then lands on the local day N days back, even across a DST change.
-- In UTC it did not: run in the last hour before midnight in New York after the November change, a submission 109 days back fell on
-- the scorecard's first day (today - 108) and test 47 counted it.
set local time zone 'America/New_York';
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(54);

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

-- Funding HQ's reads (Task F1-2c, funding spec §17.0, §17.2, §18.2): private.funding_phase (the SQL twin of src/lib/funding/phases.ts),
-- public.funding_hq_route, public.funding_hq_money and public.funding_scorecard.
-- Fixtures (superuser; rolled back at the end). Agency 1: clients A (funding, New York time, on an internal plan), N (funding, no plan, so
-- no lender hub), K (no pack) and B (funding, UTC: the 1,001 files). Agency 2: a hundred busy clients (the plans' background) and no access
-- to agency 1.
--   A's business funding pipeline has the pack's fifteen stages plus two of its own: "First call" before New Application and "Our check"
--   after Matching. Its personal funding pipeline has the pack's twelve; a sales pipeline holds a deal that is no funding file.
--   A's open files (owner, dollars asked, days in the stage by the newest stage change): First call (M, none, 1), New online (S, $50,000, 1; an online application's
--   link), New staff (M, $30,000, 2; a staff link), Prequalified (S, $20,000, 3; an online application's link), Docs stuck (S, $40,000, 9),
--   Docs seven (M, $10,000, 7: since 00:30 seven days back on A's calendar), Review stuck (M, $25,000, 8: since 23:30 eight days back),
--   Matching (S, $15,000, 1), Our check (M, $5,000, 1), Submitted (S, $35,000, 2), Deciding (M, $45,000, 1), Accepted (S, $55,000, 1),
--   Closing (M, an asked figure that is no whole number of cents, 1; a renewal check date that does not count, since the file is open),
--   Personal applied (S, $12,000, 2), Personal deciding (M, $8,000, 1).
--   Stuck (INV §2.6): Docs stuck and Review stuck by days in the stage; four files by one other reason each (fix round 1, I1): Submitted
--   (no lender decision after the follow-up time), New staff (documents incomplete 8 days after a link), Personal deciding (an offer
--   expiring in 2 days, not chosen) and Closing (a lender condition overdue).
--   A's lost files: Declined all (business), Did not finish (business) and Personal declined. Sales deal: open, in Sales.
--   A's funded files: Funded now (S, today, $40,000, renewal check 91 days ago), Funded last month (S, the last day of last month, $25,000,
--   renewal check in 10 days), Funded far (M, the first day of last month, $10,000, renewal check in 31 days), Funded old (M, 100 days ago,
--   $20,000, renewal check 5 days ago), Funded paid (M, 100 days ago, $30,000, renewal check 90 days ago), Personal funded (M, today,
--   $10,000, renewal check in 30 days); and Sales won
--   (a won sales deal with funding figures, a renewal check tomorrow), which no read counts.
--   A's lenders: L1 Alpha Capital, L2 Beta Funding, L3 Gamma Lending (active), L4 Delta Prospect (prospect) and L5 Omega Gone (offboarded).
--   Commissions: Funded now L1 $1,200 late since 2 days ago; Funded last month L2 $750, $500 paid and $200 clawed back; Funded far L3 not
--   stated (its dates past); Funded old L1 $600 late since 29 days ago; Funded paid L2 $400, paid in full; Personal funded L2 $300, due in
--   10 days. Fees: Funded now $1,170 to invoice, Funded last month invoiced, Personal funded $300 to invoice, Funded old to invoice (outside
--   the period).
--   Submissions, by days since sent (and days to the decision): Submitted L1 submitted (2); Funded now L1 funded (20, 2) and L3 funded (15,
--   1: funded again with another lender, whose commission L1 keeps); Funded old L1 funded (110: before every period); Funded paid L2 funded
--   (105, 1); Deciding L1 declined (5, 4); Accepted L1 withdrawn (6); Funded last month L2 funded (40, 1); Accepted L2 accepted (6, 3);
--   Personal deciding L2 offer (3, 1); Matching L5 conditions asked after a decision (1, half a day); Matching L2 packaged (never sent);
--   Funded last month L1 declined (109: before every period, and newer than its funded one); Docs seven L5 at 00:30 on the scorecard's
--   first day and L3 at 23:30 the day before, on A's calendar.
--   Client messages that fell back to a task: one on Docs stuck (its task open), one on Review stuck (its task done), one on Deciding
--   (open); and one sent on Deciding (its task open too). The broker profile's address is blank.
-- M = owner of agency 1   S = staff (assigned to A, N and B, no grant)   G = staff (assigned to A, money grant)   X = owner of agency 2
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
insert into clients (agency_id, name, pack_key, timezone)
  select a.id, v.n, v.p, v.tz
  from agencies a
  join (values ('A', 'funding', 'America/New_York'), ('N', 'funding', 'UTC'), ('K', null, 'UTC'), ('B', 'funding', 'UTC')) v (n, p, tz)
    on a.name = 'agency-1';
insert into clients (agency_id, name, pack_key, timezone) select a.id, 'BG' || g, 'funding', 'UTC' from agencies a, generate_series(1, 100) g where a.name = 'agency-2';
insert into client_plans (client_id, internal) select id, name <> 'N' from clients;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u.u::uuid
  from clients c
  join (values ('A', '44444444-4444-4444-4444-444444444444'), ('N', '44444444-4444-4444-4444-444444444444'),
               ('B', '44444444-4444-4444-4444-444444444444'), ('A', '66666666-6666-6666-6666-666666666666')) u (n, u) on u.n = c.name;
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
insert into pipelines (client_id, key, name)
  select c.id, v.k, v.n from clients c
  join (values ('business_funding', 'Business funding'), ('personal_funding', 'Personal funding'), ('sales', 'Sales')) v (k, n)
    on v.k = 'business_funding' or c.name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind
  from pipelines p
  join (values
    ('business_funding', 'first_call', 'First call', 5, 'open'), ('business_funding', 'new_application', 'New Application', 10, 'open'),
    ('business_funding', 'pre_qualified', 'Pre-qualified', 20, 'open'), ('business_funding', 'docs_needed', 'Docs Needed', 30, 'open'),
    ('business_funding', 'docs_complete', 'Docs Complete', 40, 'open'), ('business_funding', 'in_review', 'In Review', 50, 'open'),
    ('business_funding', 'matching', 'Matching', 60, 'open'), ('business_funding', 'our_check', 'Our check', 65, 'open'),
    ('business_funding', 'submitted', 'Submitted', 70, 'open'), ('business_funding', 'decisions_in', 'Decisions In', 80, 'open'),
    ('business_funding', 'offer_accepted', 'Offer Accepted', 90, 'open'), ('business_funding', 'closing', 'Closing', 100, 'open'),
    ('business_funding', 'funded', 'Funded', 110, 'won'), ('business_funding', 'declined_by_all', 'Declined by All Lenders', 120, 'lost'),
    ('business_funding', 'changed_mind', 'Changed Mind', 130, 'lost'), ('business_funding', 'not_qualified', 'Not Qualified', 140, 'lost'),
    ('business_funding', 'did_not_finish', 'Did not finish', 150, 'lost'),
    ('personal_funding', 'new_application', 'New Application', 10, 'open'), ('personal_funding', 'pre_qualified', 'Pre-qualified', 20, 'open'),
    ('personal_funding', 'docs_needed', 'Docs Needed', 30, 'open'), ('personal_funding', 'readiness_review', 'Readiness Review', 40, 'open'),
    ('personal_funding', 'soft_pull_shopping', 'Soft-pull Shopping', 50, 'open'),
    ('personal_funding', 'client_confirmed', 'Client Confirmed Applications', 60, 'open'), ('personal_funding', 'applied', 'Applied', 70, 'open'),
    ('personal_funding', 'decisions_in', 'Decisions In', 80, 'open'), ('personal_funding', 'funded', 'Funded', 90, 'won'),
    ('personal_funding', 'declined', 'Declined', 100, 'lost'), ('personal_funding', 'changed_mind', 'Changed Mind', 110, 'lost'),
    ('personal_funding', 'not_qualified', 'Not Qualified', 120, 'lost'),
    ('sales', 'new', 'New', 10, 'open'), ('sales', 'won', 'Won', 20, 'won')) v (pk, k, n, pos, kind) on v.pk = p.key
  where p.client_id = (select id from clients where name = 'A') or v.k in ('docs_needed', 'funded');

create temp table fx as
  select (select id from clients where name = 'A') as a, (select id from clients where name = 'N') as n, (select id from clients where name = 'K') as k,
         (select id from clients where name = 'B') as b, (now() at time zone 'America/New_York')::date as today,
         date_trunc('month', (now() at time zone 'America/New_York')::date)::date as month_start;
grant select on fx to authenticated;

-- A's open, lost and sales deals; then the days each open one has sat in its stage (the stage clock is the keep-trigger's, so it is set
-- here with the triggers off)
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, closed_at, owner_user_id, custom)
  select fx.a, p.id, s.id, c.id, v.n, v.st, case when v.st = 'lost' then now() end, v.owner::uuid, v.custom::jsonb
  from fx
  cross join (values
    ('business_funding', 'first_call', 'First call', 'open', '11111111-1111-1111-1111-111111111111', '{}'),
    ('business_funding', 'new_application', 'New online', 'open', '44444444-4444-4444-4444-444444444444', '{"amount_requested": 5000000}'),
    ('business_funding', 'new_application', 'New staff', 'open', '11111111-1111-1111-1111-111111111111', '{"amount_requested": 3000000}'),
    ('business_funding', 'pre_qualified', 'Prequalified', 'open', '44444444-4444-4444-4444-444444444444', '{"amount_requested": 2000000}'),
    ('business_funding', 'docs_needed', 'Docs stuck', 'open', '44444444-4444-4444-4444-444444444444', '{"amount_requested": 4000000}'),
    ('business_funding', 'docs_complete', 'Docs seven', 'open', '11111111-1111-1111-1111-111111111111', '{"amount_requested": 1000000}'),
    ('business_funding', 'in_review', 'Review stuck', 'open', '11111111-1111-1111-1111-111111111111', '{"amount_requested": 2500000}'),
    ('business_funding', 'matching', 'Matching', 'open', '44444444-4444-4444-4444-444444444444', '{"amount_requested": 1500000}'),
    ('business_funding', 'our_check', 'Our check', 'open', '11111111-1111-1111-1111-111111111111', '{"amount_requested": 500000}'),
    ('business_funding', 'submitted', 'Submitted', 'open', '44444444-4444-4444-4444-444444444444', '{"amount_requested": 3500000}'),
    ('business_funding', 'decisions_in', 'Deciding', 'open', '11111111-1111-1111-1111-111111111111', '{"amount_requested": 4500000}'),
    ('business_funding', 'offer_accepted', 'Accepted', 'open', '44444444-4444-4444-4444-444444444444', '{"amount_requested": 5500000}'),
    ('business_funding', 'closing', 'Closing', 'open', '11111111-1111-1111-1111-111111111111', '{"amount_requested": 1.5}'),
    ('business_funding', 'declined_by_all', 'Declined all', 'lost', '44444444-4444-4444-4444-444444444444', '{"amount_requested": 9999900}'),
    ('business_funding', 'did_not_finish', 'Did not finish', 'lost', '44444444-4444-4444-4444-444444444444', '{"amount_requested": 8888800}'),
    ('personal_funding', 'applied', 'Personal applied', 'open', '44444444-4444-4444-4444-444444444444', '{"amount_requested": 1200000}'),
    ('personal_funding', 'decisions_in', 'Personal deciding', 'open', '11111111-1111-1111-1111-111111111111', '{"amount_requested": 800000}'),
    ('personal_funding', 'declined', 'Personal declined', 'lost', '11111111-1111-1111-1111-111111111111', '{"amount_requested": 7000000}'),
    ('sales', 'new', 'Sales deal', 'open', '44444444-4444-4444-4444-444444444444', '{"amount_requested": 7777700}')) v (pk, sk, n, st, owner, custom)
  join pipelines p on p.client_id = fx.a and p.key = v.pk
  join pipeline_stages s on s.pipeline_id = p.id and s.key = v.sk
  join contacts c on c.client_id = fx.a;
update opportunities o set custom = o.custom || jsonb_build_object('renewal_check_on', to_char(fx.today + 1, 'YYYY-MM-DD'))
  from fx where o.name = 'Closing';
-- won funding deals come only through Mark funded (CR024), whose switch the superuser sets here
select set_config('trifecta.marking_funded', 'on', true);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, closed_at, owner_user_id, custom)
  select fx.a, p.id, s.id, c.id, v.n, 'won', now() - interval '1 day', v.owner::uuid,
         jsonb_build_object('funded_on', to_char(v.funded_on, 'YYYY-MM-DD'), 'funded_amount', v.cents, 'net_disbursed', v.cents - 100000)
           || case when v.check_on is null then '{}'::jsonb else jsonb_build_object('renewal_check_on', to_char(v.check_on, 'YYYY-MM-DD')) end
  from fx
  cross join lateral (values
    ('business_funding', 'Funded now', '44444444-4444-4444-4444-444444444444', fx.today, 4000000, fx.today - 91),
    ('business_funding', 'Funded last month', '44444444-4444-4444-4444-444444444444', fx.month_start - 1, 2500000, fx.today + 10),
    ('business_funding', 'Funded far', '11111111-1111-1111-1111-111111111111', (fx.month_start - interval '1 month')::date,
     1000000, fx.today + 31),
    ('business_funding', 'Funded old', '11111111-1111-1111-1111-111111111111', fx.today - 100, 2000000, fx.today - 5),
    ('business_funding', 'Funded paid', '11111111-1111-1111-1111-111111111111', fx.today - 100, 3000000, fx.today - 90),
    ('personal_funding', 'Personal funded', '11111111-1111-1111-1111-111111111111', fx.today, 1000000, fx.today + 30),
    ('sales', 'Sales won', '44444444-4444-4444-4444-444444444444', fx.today, 9999900, fx.today + 1)) v (pk, n, owner, funded_on, cents, check_on)
  join pipelines p on p.client_id = fx.a and p.key = v.pk
  join pipeline_stages s on s.pipeline_id = p.id and s.kind = 'won'
  join contacts c on c.client_id = fx.a;
select set_config('trifecta.marking_funded', '', true);
-- The stage clock is the one stuckReasons and funding_files read: each open file's newest stage_change activity (else when the deal was
-- made), written as the funding demo writes a deal's history (scripts/seed-demo.ts). The deals' own stage_entered_at stays at this
-- insert's now() (the keep-trigger's), so a route that read it would count 0 days (re-review R-I1).
insert into activities (client_id, contact_id, opportunity_id, type, created_at)
  select o.client_id, o.contact_id, o.id, 'stage_change', now() - make_interval(days => v.days)
  from (values ('First call', 1), ('New online', 1), ('New staff', 2), ('Prequalified', 3), ('Docs stuck', 9), ('Matching', 1), ('Our check', 1),
               ('Submitted', 2), ('Deciding', 1), ('Accepted', 1), ('Closing', 1), ('Personal applied', 2), ('Personal deciding', 1)) v (n, days)
  join opportunities o on o.name = v.n;
-- review M3: two clocks at fixed times on A's calendar either side of its midnight, so a stage day read on UTC's calendar is caught at any
-- hour: Review stuck since 23:30 eight days back (8 days: stuck), Docs seven since 00:30 seven days back (7 days: not stuck)
insert into activities (client_id, contact_id, opportunity_id, type, created_at)
  select o.client_id, o.contact_id, o.id, 'stage_change', (fx.today - v.back + v.at) at time zone 'America/New_York'
  from fx, (values ('Review stuck', 8, time '23:30'), ('Docs seven', 7, time '00:30')) v (n, back, at)
  join opportunities o on o.name = v.n;
-- R-I1, the other way round: Matching's stage_entered_at says 20 days in its stage, its newest stage change 1 day (not stuck)
set local session_replication_role = replica;
update opportunities set stage_entered_at = now() - interval '20 days' where name = 'Matching';
set local session_replication_role = origin;

insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, source)
  select o.client_id, o.contact_id, o.id, sha256(convert_to(o.name, 'UTF8')), now() + interval '14 days', v.src
  from (values ('New online', 'online_application'), ('New staff', 'staff'), ('Prequalified', 'online_application')) v (n, src)
  join opportunities o on o.name = v.n;
insert into broker_profiles (client_id, legal_name, address) select a, 'A Funding LLC', E'  \n ' from fx;

insert into lenders (client_id, name, class, status)
  select a, v.n, 'term', v.st from fx,
  (values ('Alpha Capital', 'active'), ('Beta Funding', 'active'), ('Gamma Lending', 'active'), ('Delta Prospect', 'prospect'),
          ('Omega Gone', 'offboarded')) v (n, st);
insert into submissions (client_id, opportunity_id, lender_id, product, status, decline_code, submitted_at, decided_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', v.st, v.code, now() - v.sent, now() - v.decided, '{}'
  from (values ('Submitted', 'Alpha Capital', 'submitted', null, interval '2 days', null::interval),
               ('Funded now', 'Alpha Capital', 'funded', null, interval '20 days', interval '18 days'),
               ('Funded old', 'Alpha Capital', 'funded', null, interval '110 days', interval '108 days'),
               ('Funded now', 'Gamma Lending', 'funded', null, interval '15 days', interval '14 days'),
               ('Funded paid', 'Beta Funding', 'funded', null, interval '105 days', interval '104 days'),
               ('Deciding', 'Alpha Capital', 'declined', 'credit', interval '5 days', interval '1 day'),
               ('Accepted', 'Alpha Capital', 'withdrawn', null, interval '6 days', null),
               ('Funded last month', 'Beta Funding', 'funded', null, interval '40 days', interval '39 days'),
               ('Accepted', 'Beta Funding', 'accepted', null, interval '6 days', interval '3 days'),
               ('Personal deciding', 'Beta Funding', 'offer', null, interval '3 days', interval '2 days'),
               ('Matching', 'Omega Gone', 'stips_requested', null, interval '1 day', interval '12 hours'),
               ('Matching', 'Beta Funding', 'packaged', null, null, null)) v (deal, lender, st, code, sent, decided)
  join opportunities o on o.name = v.deal
  join lenders l on l.client_id = o.client_id and l.name = v.lender;
-- a later submission of a funded file that did not fund it (before every period), so the renewal names the lender that funded it
insert into submissions (client_id, opportunity_id, lender_id, product, status, decline_code, submitted_at, decided_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'declined', 'credit', now() - interval '109 days', now() - interval '108 days', '{}'
  from opportunities o join lenders l on l.client_id = o.client_id and l.name = 'Alpha Capital' where o.name = 'Funded last month';
-- the scorecard's first day on A's calendar: sent at 00:30 on it counts, at 23:30 the day before does not
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'submitted', (fx.today - v.back + v.at) at time zone 'America/New_York', '{}'
  from fx cross join (values ('Omega Gone', 108, time '00:30'), ('Gamma Lending', 109, time '23:30')) v (lender, back, at)
  join opportunities o on o.name = 'Docs seven'
  join lenders l on l.client_id = o.client_id and l.name = v.lender;
insert into commissions (client_id, opportunity_id, lender_id, expected_cents, due_on, late_on, received_cents, received_on, clawed_back_cents,
                         clawed_back_on, clawback_reason)
  select o.client_id, o.id, l.id, v.expected, fx.today + v.due, fx.today + v.late, v.received, fx.today + v.received_back, v.clawed,
         fx.today + v.clawed_back, v.reason
  from fx
  cross join (values ('Funded now', 'Alpha Capital', 120000, -20, -3, null::bigint, null::int, null::bigint, null::int, null),
                     ('Funded last month', 'Beta Funding', 75000, -30, -23, 50000, -10, 20000, -5, 'Client paid off early'),
                     ('Funded far', 'Gamma Lending', null, -40, -33, null, null, null, null, null),
                     ('Funded old', 'Alpha Capital', 60000, -36, -29, null, null, null, null, null),
                     ('Funded paid', 'Beta Funding', 40000, -70, -63, 40000, -60, null, null, null),
                     ('Personal funded', 'Beta Funding', 30000, 10, 17, null, null, null, null, null)) v (deal, lender, expected, due, late, received,
                                                                                                    received_back, clawed, clawed_back, reason)
  join opportunities o on o.name = v.deal
  join lenders l on l.client_id = o.client_id and l.name = v.lender;
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp, status, invoiced_on)
  select o.client_id, o.id, v.base, 300, v.st, case when v.st = 'invoiced' then fx.today end
  from fx
  cross join (values ('Funded now', 3900000, 'to_invoice'), ('Funded last month', 2400000, 'invoiced'), ('Personal funded', 1000000, 'to_invoice'),
                     ('Funded old', 1900000, 'to_invoice')) v (deal, base, st)
  join opportunities o on o.name = v.deal;
insert into tasks (client_id, opportunity_id, title, done_at)
  select o.client_id, o.id, 'Send the client: ' || o.name, case when v.done then now() end
  from (values ('Docs stuck', false), ('Review stuck', true), ('Deciding', false)) v (deal, done)
  join opportunities o on o.name = v.deal;
insert into client_messages (client_id, contact_id, opportunity_id, template, content_class, fallback_title, due_at, status, task_id)
  select o.client_id, o.contact_id, o.id, 'status_update', 'status', 'Send the client: ' || o.name, now(), v.st,
         (select t.id from tasks t where t.opportunity_id = o.id)
  from (values ('Docs stuck', 'task'), ('Review stuck', 'task'), ('Deciding', 'task'), ('Deciding', 'sent')) v (deal, st)
  join opportunities o on o.name = v.deal;
-- fix round 1 (I1): the other four stuck reasons (INV §2.6, stuckReasons in src/lib/funding/hq.ts), each on a file at most 2 days in its
-- stage, so only that reason makes it stuck: Submitted's lender follow-up time passed an hour ago with no decision (Lenders); New staff has
-- a link made at 23:30 eight days back on A's calendar (8 days; 7 on UTC's) whose document is still needed (Apply); Personal deciding has
-- an offer expiring in 2 days that the client has not answered (Offers); Closing has a lender condition due yesterday (Funded), on a
-- submission to Gamma Lending sent 200 days ago (before every period)
update submissions x set follow_up_due_at = now() - interval '1 hour' from opportunities o where o.id = x.opportunity_id and o.name = 'Submitted';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('old link of ' || o.name, 'UTF8')), now() + interval '5 days',
         (fx.today - 8 + time '23:30') at time zone 'America/New_York'
  from fx, opportunities o where o.name = 'New staff';
insert into document_requests (client_id, link_id, kind, position, title, class, status)
  select l.client_id, l.id, 'document', 1, 'Bank statements', 'bank_statement', 'needed'
  from document_links l join opportunities o on o.id = l.opportunity_id where o.name = 'New staff' and l.created_at < now();
insert into offers (client_id, submission_id, opportunity_id, expires_on, published_at, no_disclosure_reason)
  select x.client_id, x.id, x.opportunity_id, fx.today + 2, now() - interval '1 hour', 'bank_financer'
  from fx, submissions x join opportunities o on o.id = x.opportunity_id where o.name = 'Personal deciding';
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '200 days', '{}'
  from opportunities o join lenders l on l.client_id = o.client_id and l.name = 'Gamma Lending' where o.name = 'Closing';
insert into submission_stips (client_id, submission_id, title, due_on, status)
  select x.client_id, x.id, 'Bank statement', fx.today - 1, 'requested'
  from fx, submissions x join opportunities o on o.id = x.opportunity_id where o.name = 'Closing';
-- and the edges that are not stuck: Docs seven's link made at 00:30 seven days back (7 days), an unanswered offer on Matching expiring in 3
-- days, and on Accepted an unanswered offer expiring tomorrow beside the one the client accepted
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('old link of ' || o.name, 'UTF8')), now() + interval '5 days',
         (fx.today - 7 + time '00:30') at time zone 'America/New_York'
  from fx, opportunities o where o.name = 'Docs seven';
insert into document_requests (client_id, link_id, kind, position, title, class, status)
  select l.client_id, l.id, 'document', 1, 'Bank statements', 'bank_statement', 'needed'
  from document_links l join opportunities o on o.id = l.opportunity_id where o.name = 'Docs seven';
insert into offers (client_id, submission_id, opportunity_id, expires_on, published_at, no_disclosure_reason, client_choice, chosen_at)
  select x.client_id, x.id, x.opportunity_id, fx.today + v.days, now() - interval '1 hour', 'bank_financer', v.choice, case when v.choice is not null then now() end
  from fx, (values ('Matching', 'stips_requested', 3, null), ('Accepted', 'accepted', 5, 'accepted'), ('Accepted', 'accepted', 1, null)) v (deal, st, days, choice)
  join opportunities o on o.name = v.deal
  join submissions x on x.opportunity_id = o.id and x.status = v.st;

-- B's 1,001 open files and 1,001 funded ones with their commissions, and the background: a hundred clients of agency 2 with 800 open files,
-- 200 funded ones and their commissions each (plain rows, written with the triggers off), then the planner's statistics
set local session_replication_role = replica;
insert into lenders (client_id, name, class, status) select c.id, 'Lender of ' || c.name, 'term', 'active' from clients c where c.name = 'B' or c.name like 'BG%';
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, closed_at, custom)
  select c.id, p.id, s.id, k.id, c.name || ' file ' || g, case when s.kind = 'won' then 'won' else 'open' end, case when s.kind = 'won' then now() end,
         case when s.kind = 'won' then jsonb_build_object('funded_on', to_char((now() at time zone 'UTC')::date, 'YYYY-MM-DD'), 'funded_amount', 1000)
              else jsonb_build_object('amount_requested', 100) end
  from clients c
  join pipelines p on p.client_id = c.id and p.key = 'business_funding'
  join pipeline_stages s on s.pipeline_id = p.id
  join contacts k on k.client_id = c.id
  cross join lateral generate_series(1, case when c.name = 'B' then 1001 when s.kind = 'won' then 200 else 800 end) g
  where c.name = 'B' or c.name like 'BG%';
insert into commissions (client_id, opportunity_id, lender_id, expected_cents, due_on, late_on)
  select o.client_id, o.id, l.id, 100, current_date + 30, current_date + 37
  from opportunities o
  join lenders l on l.client_id = o.client_id
  where o.status = 'won' and o.name like 'B% file %';
set local session_replication_role = origin;
analyze public.opportunities, public.commissions, public.pipelines, public.pipeline_stages, public.submissions, public.deal_fees;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on function pg_temp.as(uuid, text) to authenticated;
-- deal(name): a deal's id
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
grant execute on function pg_temp.deal(text) to authenticated;
-- keys(v): every key anywhere in v, so a test can say which keys a member without the money grant never gets
create function pg_temp.keys(v jsonb) returns text[] language sql immutable as $$
  select coalesce(array_agg(distinct k.key order by k.key), '{}') from jsonb_path_query(v, 'strict $.**') x, jsonb_each(case when jsonb_typeof(x) = 'object' then x end) k
$$;
grant execute on function pg_temp.keys(jsonb) to authenticated;
-- plan(sql): the query's plan as text
create function pg_temp.plan(p_sql text) returns text language plpgsql as $$
declare
  r record;
  v text := '';
begin
  for r in execute 'explain (costs off) ' || p_sql loop
    v := v || r."QUERY PLAN" || E'\n';
  end loop;
  return v;
end $$;

-- ---------------------------------------------------------------- the catalog (bar g)

select is(
  (select array_agg(p.proname || ':' || array[p.prosecdef, coalesce(p.proconfig @> array['search_path=""'], false), has_function_privilege('anon', p.oid, 'execute'),
                          has_function_privilege('authenticated', p.oid, 'execute'),
                          exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0)]::text order by p.proname)
   from pg_proc p
   where p.oid in ('public.funding_hq_route(bigint, uuid)'::regprocedure, 'public.funding_hq_money(bigint, date, date)'::regprocedure,
                   'public.funding_scorecard(bigint, date, date)'::regprocedure)),
  array['funding_hq_money:{t,t,f,t,f}', 'funding_hq_route:{t,t,f,t,f}', 'funding_scorecard:{t,t,f,t,f}'],
  'the three reads are definers with an empty search_path, for members only (not public, not anon)');
select is(
  (select string_agg(p.proname || ':' || r, ', ' order by p.proname, r) from pg_proc p, unnest(array['public', 'anon', 'authenticated', 'service_role']) r
   where p.pronamespace = 'private'::regnamespace
     and p.proname in ('funding_phase', 'funding_hq_client', 'funding_hq_period', 'funding_custom_cents', 'funding_custom_date')
     and case when r = 'public' then exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0)
              else has_function_privilege(r, p.oid, 'execute') end),
  null, 'the private helpers are no API role''s');
select is(
  (select string_agg(p.proname || ':' || coalesce(p.proconfig @> array['search_path=""'], false), ', ' order by p.proname) from pg_proc p
   where p.pronamespace = 'private'::regnamespace
     and p.proname in ('funding_phase', 'funding_hq_client', 'funding_hq_period', 'funding_custom_cents', 'funding_custom_date')),
  'funding_custom_cents:true, funding_custom_date:true, funding_hq_client:true, funding_hq_period:true, funding_phase:true',
  'the five private helpers exist, each with an empty search_path');

-- ---------------------------------------------------------------- the phase map (bar a): the twin of phases.ts, checked against the fixture

select is(
  (select string_agg(v.pipeline || '/' || v.stage || ' gives ' || coalesce(private.funding_phase(v.pipeline, v.stage), 'none'), ', ')
   from (values
  -- the phase map
  ('business_funding', 'new_application', 'apply'), ('business_funding', 'pre_qualified', 'apply'), ('business_funding', 'docs_needed', 'documents'),
  ('business_funding', 'docs_complete', 'documents'), ('business_funding', 'in_review', 'review'), ('business_funding', 'matching', 'lenders'),
  ('business_funding', 'submitted', 'lenders'), ('business_funding', 'decisions_in', 'offers'), ('business_funding', 'offer_accepted', 'offers'),
  ('business_funding', 'closing', 'funded'), ('business_funding', 'funded', 'funded'), ('business_funding', 'declined_by_all', null),
  ('business_funding', 'changed_mind', null), ('business_funding', 'not_qualified', null), ('business_funding', 'did_not_finish', null),
  ('personal_funding', 'new_application', 'apply'), ('personal_funding', 'pre_qualified', 'apply'), ('personal_funding', 'docs_needed', 'documents'),
  ('personal_funding', 'readiness_review', 'review'), ('personal_funding', 'soft_pull_shopping', 'lenders'), ('personal_funding', 'client_confirmed', 'lenders'),
  ('personal_funding', 'applied', 'lenders'), ('personal_funding', 'decisions_in', 'offers'), ('personal_funding', 'funded', 'funded'),
  ('personal_funding', 'declined', null), ('personal_funding', 'changed_mind', null), ('personal_funding', 'not_qualified', null)
   ) v (pipeline, stage, phase)
   where private.funding_phase(v.pipeline, v.stage) is distinct from v.phase),
  null, 'funding_phase equals the fixture (tests/fixtures/funding/phases.json) for every stage of both pipelines; lost stages give none');
select is(array[private.funding_phase('sales', 'new'), private.funding_phase('business_funding', 'our_check'), private.funding_phase('personal_funding', 'closing'),
                private.funding_phase(null, 'funded')],
  array[null, null, null, null]::text[], 'another pipeline, a stage the map does not name and a null give none');

-- ---------------------------------------------------------------- refusals (bar g)

select pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2');
select throws_ok($$ select public.funding_hq_route((select a from fx)) $$, '42501', null, 'another agency''s owner reads no route');
select throws_ok($$ select public.funding_hq_money((select a from fx), (select month_start from fx), (select today from fx)) $$, '42501', null,
  'another agency''s owner reads no money');
select throws_ok($$ select public.funding_scorecard((select a from fx), (select today - 108 from fx), (select today from fx)) $$, '42501', null,
  'another agency''s owner reads no scorecard');
reset role;
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$ select public.funding_hq_route((select a from fx)) $$, '42501', null, 'without MFA the owner reads nothing');
reset role;
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select throws_ok($$ select public.funding_hq_route((select n from fx)) $$, 'PL001', null, 'a plan without the lender hub has no route');
select throws_ok($$ select public.funding_hq_money((select n from fx), (select month_start from fx), (select today from fx)) $$, 'PL001', null,
  'a plan without the lender hub has no commissions');
select throws_ok($$ select public.funding_scorecard((select n from fx), (select today - 108 from fx), (select today from fx)) $$, 'PL001', null,
  'a plan without the lender hub has no scorecard');
select throws_ok($$ select public.funding_hq_route((select k from fx)) $$, '22023', null, 'a client on another pack has no Funding HQ');
select throws_ok($$ select public.funding_hq_money((select a from fx), (select today from fx), (select today - 1 from fx)) $$, '22023', null,
  'a period that ends before it starts is refused');
select throws_ok($$ select public.funding_hq_money((select a from fx), null, (select today from fx)) $$, '22023', null, 'a period needs both dates');
select throws_ok($$ select public.funding_hq_money((select a from fx), (select today from fx), 'infinity') $$, '22023', null, 'a period ends on a date');
select throws_ok($$ select public.funding_hq_money((select a from fx), (select today - 3661 from fx), (select today from fx)) $$, '22023', null,
  'a period of more than ten years is refused');
select throws_ok($$ select public.funding_scorecard((select a from fx), (select today from fx), (select today - 1 from fx)) $$, '22023', null,
  'the scorecard checks its period too');
reset role;
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select throws_ok($$ select public.funding_hq_money((select a from fx), (select month_start from fx), (select today from fx)) $$, 'CR007', null,
  'staff without the money grant read no money');
reset role;

-- ---------------------------------------------------------------- the route (bar b), as the owner: every open file, by phase

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
create temp table route_m as select public.funding_hq_route((select a from fx)) as v;
reset role;
select is((select array[v ->> 'today', v ->> 'money'] from route_m), array[(select today from fx)::text, 'true'], 'the client''s today; the owner holds money');
select is((select v -> 'open' from route_m), '{"files": 15, "asked_cents": 35000000}',
  'open files and dollars asked: every open file of both funding pipelines, no lost, Did not finish, funded or sales deal; a bad figure asks nothing');
select is((select v -> 'phases' from route_m), '[
  {"phase": "apply", "files": 4, "asked_cents": 10000000, "stuck": 1, "oldest_days": 3,
   "stages": [{"key": "first_call", "name": "First call", "files": 1}, {"key": "new_application", "name": "New Application", "files": 2},
              {"key": "pre_qualified", "name": "Pre-qualified", "files": 1}]},
  {"phase": "documents", "files": 2, "asked_cents": 5000000, "stuck": 1, "oldest_days": 9,
   "stages": [{"key": "docs_needed", "name": "Docs Needed", "files": 1}, {"key": "docs_complete", "name": "Docs Complete", "files": 1}]},
  {"phase": "review", "files": 1, "asked_cents": 2500000, "stuck": 1, "oldest_days": 8, "stages": [{"key": "in_review", "name": "In Review", "files": 1}]},
  {"phase": "lenders", "files": 4, "asked_cents": 6700000, "stuck": 1, "oldest_days": 2,
   "stages": [{"key": "matching", "name": "Matching", "files": 1}, {"key": "our_check", "name": "Our check", "files": 1},
              {"key": "applied", "name": "Applied", "files": 1}, {"key": "submitted", "name": "Submitted", "files": 1}]},
  {"phase": "offers", "files": 3, "asked_cents": 10800000, "stuck": 1, "oldest_days": 1,
   "stages": [{"key": "decisions_in", "name": "Decisions In", "files": 2}, {"key": "offer_accepted", "name": "Offer Accepted", "files": 1}]},
  {"phase": "funded", "files": 1, "asked_cents": 0, "stuck": 1, "oldest_days": 1, "stages": [{"key": "closing", "name": "Closing", "files": 1}]}]',
  'per phase: files, dollars asked, the stages'' counts, stuck (by any of the five rules, INV §2.6) and the oldest; a stage of the client''s own takes the phase of the named one before it, else Apply');
select is((select v -> 'funded_month' from route_m), '{"files": 2, "cents": 5000000}', 'funded this month: count and dollars (money), not last month''s');
select is((select v -> 'stuck' from route_m),
  jsonb_build_object('files', 6, 'oldest', jsonb_build_object('opportunity_id', pg_temp.deal('Docs stuck'), 'name', 'Docs stuck', 'stage', 'Docs Needed',
                     'phase', 'documents', 'days', 9, 'reasons', jsonb_build_array('stage'))),
  'the stuck files by the five rules and the oldest (the most days in its stage) with its reasons; 7 days is not stuck');
select is((select array[(v #>> '{phases,1,oldest_days}')::int, (v #>> '{phases,1,stuck}')::int, (v #>> '{phases,3,oldest_days}')::int,
                        (v #>> '{phases,3,stuck}')::int] from route_m),
  array[9, 1, 2, 1],
  'R-I1: days in the stage run from the newest stage change, as stuckReasons counts them: Docs stuck (changed 9 days back, its stage_entered_at today) is stuck with 9 days; Matching (changed a day back, its stage_entered_at 20 days back) is not');
-- I1: one case per reason besides the days in the stage, each on a file stuck by that reason only, alone in its phase's stuck count
select is((select array[(v #>> '{phases,3,stuck}')::int, (v #>> '{stuck,files}')::int] from route_m), array[1, 6],
  'stuck with no lender decision after the follow-up time: Submitted, 2 days in its stage, is the Lenders phase''s stuck file');
select is((select array[(v #>> '{phases,0,stuck}')::int, (v #>> '{stuck,files}')::int] from route_m), array[1, 6],
  'stuck with documents incomplete more than 7 days after the link: New staff, 2 days in its stage, is the Apply phase''s stuck file');
select is((select array[(v #>> '{phases,5,stuck}')::int, (v #>> '{stuck,files}')::int] from route_m), array[1, 6],
  'stuck with a lender condition overdue: Closing, 1 day in its stage, is the Funded phase''s stuck file');
select is((select array[(v #>> '{phases,4,stuck}')::int, (v #>> '{stuck,files}')::int] from route_m), array[1, 6],
  'stuck with an offer expiring within 2 days that the client has not chosen: Personal deciding, 1 day in its stage, is the Offers phase''s stuck file');
select is((select v -> 'late_commissions' from route_m),
  jsonb_build_object('files', 2, 'newest', jsonb_build_object('opportunity_id', pg_temp.deal('Funded now'), 'name', 'Funded now', 'lender', 'Alpha Capital',
                     'cents', 120000, 'due_on', (select today - 20 from fx), 'late_on', (select today - 3 from fx))),
  'the late commissions and the newest: not paid, not unstated, not yet due');
select is((select (v -> 'needs') - 'renewals' from route_m),
  '{"new_applications": 1, "message_fallbacks": 2, "broker_address_missing": true, "renewals_older": 1}',
  'needs you: online applications still in New Application, messages whose fallback task is open, a blank business address, the older renewal checks');
select is((select v -> 'needs' -> 'renewals' from route_m),
  jsonb_build_array(
    jsonb_build_object('opportunity_id', pg_temp.deal('Funded paid'), 'name', 'Funded paid', 'check_on', (select today - 90 from fx), 'lender', 'Beta Funding', 'paid_bp', null, 'paid_pct', null, 'basis', null, 'confirmed_on', null),
    jsonb_build_object('opportunity_id', pg_temp.deal('Funded old'), 'name', 'Funded old', 'check_on', (select today - 5 from fx), 'lender', 'Alpha Capital', 'paid_bp', null, 'paid_pct', null, 'basis', null, 'confirmed_on', null),
    jsonb_build_object('opportunity_id', pg_temp.deal('Funded last month'), 'name', 'Funded last month', 'check_on', (select today + 10 from fx), 'lender', 'Beta Funding', 'paid_bp', null, 'paid_pct', null, 'basis', null, 'confirmed_on', null),
    jsonb_build_object('opportunity_id', pg_temp.deal('Personal funded'), 'name', 'Personal funded', 'check_on', (select today + 30 from fx), 'lender', null, 'paid_bp', null, 'paid_pct', null, 'basis', null, 'confirmed_on', null)),
  'renewal checks from the last 90 days and every one due within 30 days, funded files only, soonest first, with the funded submission''s lender (F2-F: and no paid-down figure without our funding''s row)');
select is((select jsonb_build_object('older', v #> '{needs,renewals_older}', 'listed', jsonb_path_query_array(v, '$.needs.renewals[*].name'))
           from route_m),
  '{"older": 1, "listed": ["Funded paid", "Funded old", "Funded last month", "Personal funded"]}',
  'M1: a check 90 days back is listed; one 91 days back (Funded now) is only counted in renewals_older');

-- the owner filter (All processors): S's files only
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
create temp table route_s as select public.funding_hq_route((select a from fx), '44444444-4444-4444-4444-444444444444') as v;
reset role;
select is((select jsonb_build_object('open', v -> 'open', 'files', jsonb_path_query_array(v, '$.phases[*].files'), 'funded_month', v -> 'funded_month',
                                     'stuck', v #> '{stuck,files}', 'oldest', v #>> '{stuck,oldest,name}', 'late', v #> '{late_commissions,files}',
                                     'newest', v #>> '{late_commissions,newest,name}')
           from route_s),
  '{"open": {"files": 7, "asked_cents": 22700000}, "files": [2, 1, 0, 3, 1, 0], "funded_month": {"files": 1, "cents": 4000000}, "stuck": 2,
    "oldest": "Docs stuck", "late": 1, "newest": "Funded now"}',
  'with an owner: the route, the sentence and the late commission follow that owner''s files');
select is((select v -> 'needs' from route_s),
  jsonb_build_object('new_applications', 1, 'message_fallbacks', 1, 'broker_address_missing', true, 'renewals_older', 1, 'renewals',
    jsonb_build_array(jsonb_build_object('opportunity_id', pg_temp.deal('Funded last month'), 'name', 'Funded last month', 'check_on', (select today + 10 from fx),
                                         'lender', 'Beta Funding', 'paid_bp', null, 'paid_pct', null, 'basis', null, 'confirmed_on', null))),
  'with an owner: needs you follows that owner''s files; the business address is the client''s');

-- staff without the money grant: the same counts, no dollar of money anywhere
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
create temp table route_staff as select public.funding_hq_route((select a from fx)) as v;
reset role;
select is((select v - 'money' - 'funded_month' - 'late_commissions' from route_staff), (select v - 'money' - 'funded_month' - 'late_commissions' from route_m),
  'staff without the grant get the same files, phases, stuck and needs');
select is((select array[v ->> 'money', (v -> 'funded_month')::text, (v ? 'late_commissions')::text] from route_staff), array['false', '{"files": 2}', 'false'],
  'staff without the grant: funded this month as a count only, no late commission');
select is((select array(select k from unnest(pg_temp.keys(v)) k where k like '%cents%') from route_staff), array['asked_cents'],
  'staff without the grant: no key with cents but the dollars asked');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select is(public.funding_hq_route((select a from fx)), (select v from route_m), 'staff with the money grant read what the owner reads');
reset role;
update broker_profiles set address = E'1 Main St\nOrlando, FL 32801' where client_id = (select a from fx);
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is(public.funding_hq_route((select a from fx)) #> '{needs,broker_address_missing}', 'false', 'an address on file: nothing missing');
-- M3: the two clocks set either side of A's midnight, read through M's files (Docs seven alone in Documents, Review stuck alone in Review)
select is((select array[(v #>> '{phases,1,oldest_days}')::int, (v #>> '{phases,1,stuck}')::int, (v #>> '{phases,2,oldest_days}')::int,
                        (v #>> '{phases,2,stuck}')::int]
           from (select public.funding_hq_route((select a from fx), '11111111-1111-1111-1111-111111111111') as v) r),
  array[7, 0, 8, 1], 'days in the stage on A''s calendar: since 00:30 seven days back is 7 (not stuck), since 23:30 eight days back is 8 (stuck)');
reset role;
-- I1: with no file over 7 days in its stage, the oldest stuck file is one stuck by another reason (S's files, Docs stuck moved to 3 days by a
-- newer stage change)
insert into activities (client_id, contact_id, opportunity_id, type, created_at)
  select client_id, contact_id, id, 'stage_change', now() - interval '3 days' from opportunities where name = 'Docs stuck';
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is(public.funding_hq_route((select a from fx), '44444444-4444-4444-4444-444444444444') -> 'stuck',
  jsonb_build_object('files', 1, 'oldest', jsonb_build_object('opportunity_id', pg_temp.deal('Submitted'), 'name', 'Submitted', 'stage', 'Submitted',
                     'phase', 'lenders', 'days', 2, 'reasons', jsonb_build_array('no_decision'))),
  'no file over 7 days in its stage: the oldest stuck file is the one stuck by no lender decision');
reset role;
-- M3: today on the client's calendar at any hour of the run: between them, Kiritimati (UTC+14) and UTC-12 differ from UTC's date at every hour
create temp table tz_today (zone text, today text);
grant insert on tz_today to authenticated;
update clients set timezone = 'Pacific/Kiritimati' where id = (select a from fx);
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
insert into tz_today select 'Pacific/Kiritimati', public.funding_hq_route((select a from fx)) ->> 'today';
reset role;
update clients set timezone = 'Etc/GMT+12' where id = (select a from fx);
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
insert into tz_today select 'Etc/GMT+12', public.funding_hq_route((select a from fx)) ->> 'today';
reset role;
update clients set timezone = 'America/New_York' where id = (select a from fx);
select is((select array_agg(today = (now() at time zone zone)::date::text order by zone) from tz_today), array[true, true],
  'the route''s today is the client''s date, not UTC''s');

-- ---------------------------------------------------------------- the money (bar c): by the month the files funded

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
create temp table money_m as select public.funding_hq_money((select a from fx), (select (month_start - interval '2 months')::date from fx),
                                                            (select today from fx)) as v;
reset role;
select is((select v -> 'months' from money_m),
  jsonb_build_array(
    jsonb_build_object('month', (select to_char(month_start - interval '2 months', 'YYYY-MM') from fx), 'files', 0, 'funded_cents', 0, 'promised_cents', 0,
                       'not_stated', 0, 'paid_cents', 0, 'late_files', 0, 'late_cents', 0, 'clawback_cents', 0, 'not_due_cents', 0),
    jsonb_build_object('month', (select to_char(month_start - 1, 'YYYY-MM') from fx), 'files', 2, 'funded_cents', 3500000, 'promised_cents', 75000,
                       'not_stated', 1, 'paid_cents', 50000, 'late_files', 0, 'late_cents', 0, 'clawback_cents', 20000, 'not_due_cents', 0),
    jsonb_build_object('month', (select to_char(today, 'YYYY-MM') from fx), 'files', 2, 'funded_cents', 5000000, 'promised_cents', 150000,
                       'not_stated', 0, 'paid_cents', 0, 'late_files', 1, 'late_cents', 120000, 'clawback_cents', 0, 'not_due_cents', 30000)),
  'each month of the period, one with no file too, by the month the files funded: funded, promised, not stated, paid, late, clawbacks, not due; funding pipelines only');
select is((select v -> 'to_invoice' from money_m), '{"files": 2, "cents": 147000}', 'fees still to invoice, of the files funded in the period');
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select is(public.funding_hq_money((select a from fx), (select (month_start - interval '2 months')::date from fx), (select today from fx)),
  (select v from money_m), 'staff with the money grant read the same');
reset role;

-- ---------------------------------------------------------------- the scorecard (bar d): per lender, over the submissions sent in the period

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
create temp table card_m as select public.funding_scorecard((select a from fx), (select today - 108 from fx), (select today from fx)) as v;
reset role;
select is((select v -> 'lenders' from card_m),
  jsonb_build_array(
    jsonb_build_object('lender_id', (select id from lenders where name = 'Alpha Capital'), 'name', 'Alpha Capital', 'status', 'active', 'sent', 3, 'approved', 1,
                       'median_days_to_decision', 3.0, 'funded_files', 1, 'funded_cents', 4000000, 'promised_cents', 120000, 'not_stated', 0,
                       'paid_cents', 0, 'late_files', 1, 'late_cents', 120000, 'short_files', 0, 'short_cents', 0, 'clawback_cents', 0),
    jsonb_build_object('lender_id', (select id from lenders where name = 'Beta Funding'), 'name', 'Beta Funding', 'status', 'active', 'sent', 4, 'approved', 4,
                       'median_days_to_decision', 1.0, 'funded_files', 2, 'funded_cents', 5500000, 'promised_cents', 115000, 'not_stated', 0,
                       'paid_cents', 90000, 'late_files', 0, 'late_cents', 0, 'short_files', 1, 'short_cents', 25000, 'clawback_cents', 20000),
    jsonb_build_object('lender_id', (select id from lenders where name = 'Gamma Lending'), 'name', 'Gamma Lending', 'status', 'active', 'sent', 1, 'approved', 1,
                       'median_days_to_decision', 1.0, 'funded_files', 1, 'funded_cents', 4000000, 'promised_cents', 0, 'not_stated', 0,
                       'paid_cents', 0, 'late_files', 0, 'late_cents', 0, 'short_files', 0, 'short_cents', 0, 'clawback_cents', 0),
    jsonb_build_object('lender_id', (select id from lenders where name = 'Omega Gone'), 'name', 'Omega Gone', 'status', 'offboarded', 'sent', 2, 'approved', 0,
                       'median_days_to_decision', null, 'funded_files', 0, 'funded_cents', 0, 'promised_cents', 0, 'not_stated', 0,
                       'paid_cents', 0, 'late_files', 0, 'late_cents', 0, 'short_files', 0, 'short_cents', 0, 'clawback_cents', 0)),
  'per lender (active and paused ones, and any sent to), on A''s calendar: sent (not withdrawn, not packaged), approved, median days to decision, funded, and that lender''s commissions on what funded');
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select is(public.funding_scorecard((select a from fx), (select today - 108 from fx), (select today from fx)) -> 'lenders',
  (select jsonb_agg(x - array['funded_cents', 'promised_cents', 'not_stated', 'paid_cents', 'late_files', 'late_cents', 'short_files', 'short_cents', 'clawback_cents'])
   from card_m, jsonb_array_elements(v -> 'lenders') x),
  'staff without the money grant: the same rows with no funded dollars and no commission column, absent and not null');
reset role;

-- ---------------------------------------------------------------- 1,001 files (FX-0's C399 size): no row cap, and the plans (bar f)

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is((select jsonb_build_object('open', v -> 'open', 'documents', v #> '{phases,1,files}') from (select public.funding_hq_route((select b from fx)) as v) r),
  '{"open": {"files": 1001, "asked_cents": 100100}, "documents": 1001}', 'every one of 1,001 open files is counted');
select is((select jsonb_build_object('files', m -> 'files', 'promised', m -> 'promised_cents', 'funded', m -> 'funded_cents')
           from jsonb_array_elements(public.funding_hq_money((select b from fx), (now() at time zone 'UTC')::date, (now() at time zone 'UTC')::date) -> 'months') m),
  '{"files": 1001, "promised": 100100, "funded": 1001000}', 'every one of 1,001 funded files and their commissions is counted');
reset role;
-- review M2: these two cases explain hand-written queries of the reads' shape, not the functions' own statements, so they only guard the
-- indexes those shapes need (a dropped or changed index fails them). The real check of the reads' plans is the auto_explain of the real calls
-- recorded in task-f1-2c-report.md ("The plans"); redo it there when a read's query changes.
select doesnt_match(pg_temp.plan(format($q$
  select o.id from public.opportunities o join public.pipeline_stages s on s.id = o.stage_id join public.pipelines p on p.id = s.pipeline_id
  where o.client_id = %s and o.status = 'open' and p.client_id = %s and p.key in ('business_funding', 'personal_funding') $q$, (select b from fx), (select b from fx))),
  'Seq Scan on opportunities',
  'deals by client, status and stage: read through an index among 102,000 deals (pipelines and stages are small enough to scan)');
select doesnt_match(pg_temp.plan(format($q$
  select k.id from public.opportunities o join public.pipelines p on p.id = o.pipeline_id
  join public.commissions k on k.client_id = o.client_id and k.opportunity_id = o.id
  where o.client_id = %s and o.status = 'won' and p.client_id = %s and p.key in ('business_funding', 'personal_funding')
    and private.funding_custom_date(o.custom, 'funded_on') between current_date - 30 and current_date $q$, (select b from fx), (select b from fx))),
  'Seq Scan on (opportunities|commissions)',
  'commissions by client and funded date: deals and commissions read through indexes among 21,000 commissions');

-- ---------------------------------------------------------------- C439 (F1-2c re-review 2, R2-M1): a stuck file with no stage clock

-- An open deal dated tomorrow (a member's direct insert or an import can carry one, and so does a deal made after the route's now()) with no
-- stage change: funding_files gives it no clock, so it has no days and no stage reason. It is stuck only by Gamma Lending's condition, due
-- yesterday, and it is owned by G, who owns no other file. Written last, so the counts above stay as they are.
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, owner_user_id, created_at)
  select fx.a, p.id, s.id, c.id, 'Dated tomorrow', 'open', '66666666-6666-6666-6666-666666666666', now() + interval '1 day'
  from fx
  join pipelines p on p.client_id = fx.a and p.key = 'business_funding'
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'submitted'
  join contacts c on c.client_id = fx.a;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '3 days', '{}'
  from opportunities o join lenders l on l.client_id = o.client_id and l.name = 'Gamma Lending' where o.name = 'Dated tomorrow';
insert into submission_stips (client_id, submission_id, title, due_on, status)
  select x.client_id, x.id, 'Bank statement', fx.today - 1, 'requested'
  from fx, submissions x join opportunities o on o.id = x.opportunity_id where o.name = 'Dated tomorrow';
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is((select v #>> '{stuck,oldest,name}' from (select public.funding_hq_route((select a from fx)) as v) r), 'Review stuck',
  'C439: a stuck file with no stage clock sorts after the files with days (nulls last): the oldest is still Review stuck (8 days; Docs stuck moved 3 days back above)');
select is((select (v #> '{stuck,oldest}') - 'opportunity_id' from (select public.funding_hq_route((select a from fx), '66666666-6666-6666-6666-666666666666') as v) r),
  '{"name": "Dated tomorrow", "stage": "Submitted", "phase": "lenders", "days": null, "reasons": ["stip"]}'::jsonb,
  'C439: alone (G''s files), it is the oldest stuck file with no days, stuck by the overdue condition only');
reset role;

select * from finish();
rollback;
