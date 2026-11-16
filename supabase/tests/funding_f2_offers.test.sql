begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(58);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- F2-2a (funding F-2 spec §9.2, §9.5, §9.6): staff record the client's choice after a call (offer_choice_record), and take back a
-- staff-recorded one until the lender's acceptance (offer_choice_undo); the portal view says how often each offer is paid and whether its
-- choice was recorded on a call; private.monthly_cents is the twin of monthlyCents, pinned by monthly-cents.json.
-- Fixtures (superuser, no user, so the row guard lets them in; rolled back at the end): agency 1, M its owner; agency 2, N its owner (no
-- access to agency 1's client); K (funding, internal plan: the lender hub) with Dana's deal and its link (token "f2-2a"), lender Harbor.
-- Offers, each on its own submission (status offer unless named): "open" and "link" (published), "draft" (not published), "old" (expired
-- yesterday, the client's day), "closed" (a declined submission), "taken" (an accepted submission), "weekly" (published, paid weekly).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select id, case name when 'agency-1' then '11111111-1111-1111-1111-111111111111'::uuid else '22222222-2222-2222-2222-222222222222'::uuid end, 'owner' from agencies;
insert into clients (agency_id, name, pack_key, timezone, created_at) select id, 'K', 'funding', 'America/Chicago', now() - interval '1 day' from agencies where name = 'agency-1';
insert into client_plans (client_id, plan_key, addons, internal) select id, null, '{}', true from clients;
insert into contacts (client_id, first_name, email) select id, 'Dana', 'dana@example.test' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'offers', 'Offers', 1, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select s.client_id, s.pipeline_id, s.id, ct.id, 'Dana deal', '{"product": "Term loan"}' from pipeline_stages s join contacts ct on ct.client_id = s.client_id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  select client_id, contact_id, id, sha256(convert_to('f2-2a', 'UTF8')), now() + interval '14 days', now() from opportunities;
insert into lenders (client_id, name, class, status) select id, 'Harbor', 'term', 'active' from clients;

-- an offer of the deal on its own Term loan submission at the status (p_name only says which); published unless told otherwise
create function pg_temp.offer(p_name text, p_status text default 'offer', p_published boolean default true, p_expires date default null,
                              p_every text default null) returns bigint language plpgsql as $$
declare
  v_submission bigint;
  v_offer bigint;
begin
  insert into public.submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids, decline_code)
  select o.client_id, o.id, l.id, 'Term loan', p_status, now() - interval '3 days', '{}', case when p_status = 'declined' then 'other' end
  from public.opportunities o join public.lenders l on l.client_id = o.client_id
  returning id into v_submission;
  insert into public.offers (client_id, submission_id, opportunity_id, amount_cents, payment_cents, payment_every, expires_on, published_at)
  select s.client_id, s.id, s.opportunity_id, 6000000, 38900, p_every, p_expires, case when p_published then now() end from public.submissions s where s.id = v_submission
  returning id into v_offer;
  return v_offer;
end $$;

create temp table fx as
select pg_temp.offer('open', p_every => 'daily') as open_o,
       pg_temp.offer('link') as link_o,
       pg_temp.offer('draft', p_published => false) as draft_o,
       pg_temp.offer('old', p_expires => (now() at time zone 'America/Chicago')::date - 1) as old_o,
       pg_temp.offer('today', p_expires => (now() at time zone 'America/Chicago')::date) as today_o,
       pg_temp.offer('closed', 'declined') as closed_o,
       pg_temp.offer('taken', 'accepted') as taken_o,
       pg_temp.offer('weekly', p_every => 'weekly') as weekly_o;
-- the client chose "link" on their link (link_offer_choice's columns)
update offers set client_choice = 'accepted', chosen_at = now(), chosen_user_agent = 'Browser' where id = (select link_o from fx);
grant select on fx to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.view() returns jsonb language sql stable as $$
  select public.link_portal_view(c.id, sha256(convert_to('f2-2a', 'UTF8'))) from public.clients c
$$;
-- the view's offer_terms entry for the offer
create function pg_temp.terms(p_offer bigint) returns jsonb language sql stable as $$
  select x from jsonb_array_elements(pg_temp.view() -> 'offer_terms') x where (x ->> 'offer_id')::bigint = p_offer
$$;
grant execute on all functions in schema pg_temp to service_role;

-- ---------------------------------------------------------------- offer_choice_record refuses

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select throws_ok($$select offer_choice_record(draft_o, 'accepted', 'Said yes on the 2 pm call') from fx$$, '22023',
  'This offer is not on the client''s link or has expired, so a choice cannot be recorded.', 'an offer not published takes no recorded choice');
select throws_ok($$select offer_choice_record(old_o, 'accepted', 'Said yes on the 2 pm call') from fx$$, '22023',
  'This offer is not on the client''s link or has expired, so a choice cannot be recorded.', 'an offer past its expiry day takes none');
select throws_ok($$select offer_choice_record(closed_o, 'accepted', 'Said yes on the 2 pm call') from fx$$, '22023',
  'This submission is no longer open with the lender, so a choice cannot be recorded.', 'nor one whose submission was declined');
select throws_ok($$select offer_choice_record(taken_o, 'declined', 'Said no on the 2 pm call') from fx$$, '22023',
  'This submission is no longer open with the lender, so a choice cannot be recorded.', 'nor one whose submission is already accepted');
select throws_ok($$select offer_choice_record(open_o, 'accepted', '   ') from fx$$, '22023',
  'Say what the client said, and when, in 300 characters or fewer.', 'a blank note is refused');
select throws_ok($$select offer_choice_record(open_o, 'accepted', repeat('x', 301)) from fx$$, '22023',
  'Say what the client said, and when, in 300 characters or fewer.', 'a note over 300 characters is refused');
select throws_ok($$select offer_choice_record(open_o, 'maybe', 'Said yes on the 2 pm call') from fx$$, '22023',
  'Choose what the client decided.', 'a choice is accepted or declined');
select throws_ok($$select offer_choice_record(open_o, 'accepted', 'SSN 123-45-6789') from fx$$, 'CR020', null, 'the note refuses a sensitive number');
select throws_ok($$select offer_choice_record(link_o, 'declined', 'Said no on the 2 pm call') from fx$$, '22023',
  'A choice is already recorded on this offer.', 'a second choice is refused');
reset role;
select pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2');
select throws_ok($$select offer_choice_record(open_o, 'accepted', 'Said yes on the 2 pm call') from fx$$, '42501', null, 'another agency''s member records nothing');
reset role;
set local role anon;
select throws_ok($$select offer_choice_record(1, 'accepted', 'x')$$, '42501', null, 'anon cannot call it');
reset role;
select is((select count(*)::int from offers o join fx on o.id in (fx.open_o, fx.draft_o, fx.old_o, fx.closed_o, fx.taken_o) where o.client_choice is not null), 0,
  'nothing refused was written');

-- ---------------------------------------------------------------- a member's own writes never set a choice

-- a member's update reaches no published offer (offers_update's policy), and a member's new offer carries no choice
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$update offers set client_choice = 'accepted', chosen_at = now(), chosen_by = auth.uid(), chosen_note = 'x', payment_every = 'monthly' where id = (select open_o from fx)$$,
  'a member''s update of a published offer runs');
select throws_ok($$insert into offers (client_id, submission_id, opportunity_id, chosen_by) select client_id, submission_id, opportunity_id, auth.uid() from offers where id = (select draft_o from fx)$$,
  '42501', null, 'a member''s new offer carries no recorded choice');
select lives_ok($$update offers set payment_every = 'every_2_weeks' where id = (select draft_o from fx)$$, 'an unpublished offer''s How often is the member''s to set');
select throws_ok($$update offers set payment_every = 'yearly' where id = (select draft_o from fx)$$, '23514', null, 'How often is one of the four');
reset role;
select is((select row(client_choice, chosen_by, chosen_note, payment_every)::text from offers where id = (select open_o from fx)), row(null::text, null::uuid, null::text, 'daily')::text,
  'and changes nothing on it');
-- the guard, for every other writer: outside the two functions, no choice is written, none is taken back, and a published offer's figures stay
select throws_ok($$update offers set client_choice = 'accepted', chosen_at = now(), chosen_by = '11111111-1111-1111-1111-111111111111', chosen_note = 'x' where id = (select open_o from fx)$$,
  '42501', null, 'a staff choice is written only by offer_choice_record');
select throws_ok($$update offers set chosen_user_agent = null, client_choice = null, chosen_at = null where id = (select link_o from fx)$$, '42501', null,
  'the client''s own choice is never taken back');
select throws_ok($$update offers set payment_every = 'monthly' where id = (select open_o from fx)$$, '42501', null, 'a published offer''s How often does not change');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');

-- ---------------------------------------------------------------- recording, then the lender's acceptance

select lives_ok($$select offer_choice_record(open_o, 'accepted', '  Said yes on the 2 pm call, Nov 6  ') from fx$$, 'staff record the client''s choice from a call');
select lives_ok($$select offer_choice_record(today_o, 'declined', 'Said no: too short') from fx$$, 'an offer expiring today still takes one');
reset role;
select is((select row(client_choice, chosen_by, chosen_note, chosen_at is not null, chosen_user_agent)::text from offers where id = (select open_o from fx)),
  row('accepted', '11111111-1111-1111-1111-111111111111'::uuid, 'Said yes on the 2 pm call, Nov 6', true, null::text)::text,
  'the choice, who recorded it and what they said, trimmed');
select is((select body ->> 'text' from activities where type = 'system' and actor_user_id = '11111111-1111-1111-1111-111111111111' order by id limit 1),
  'Recorded from a call: Dana chose Harbor''s offer. Said yes on the 2 pm call, Nov 6', 'the deal''s activity says it, by the member');
select is((select count(*)::int from activities a join opportunities o on o.id = a.opportunity_id and o.contact_id = a.contact_id where a.type = 'system'), 2,
  'one activity per recorded choice, on the deal and its contact');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select throws_ok($$select offer_choice_record(open_o, 'declined', 'Changed their mind') from fx$$, '22023', 'A choice is already recorded on this offer.',
  'a second choice is refused, the staff one too');
select lives_ok($$select submission_set_status(s.id, 'accepted', null) from offers o join submissions s on s.id = o.submission_id where o.id = (select open_o from fx)$$,
  'with the choice recorded, the lender''s acceptance is recorded (FR47)');

-- ---------------------------------------------------------------- undo

select throws_ok($$select offer_choice_undo(open_o) from fx$$, '22023', 'The lender''s acceptance is recorded, so this choice stays.', 'no undo once accepted');
select throws_ok($$select offer_choice_undo(link_o) from fx$$, '22023',
  'Only a choice recorded from a call can be undone. The client made this choice on their link.', 'the client''s own choice is never undone');
select lives_ok($$select offer_choice_undo(today_o) from fx$$, 'a staff-recorded choice is undone before the acceptance');
reset role;
select is((select row(client_choice, chosen_at, chosen_by, chosen_note)::text from offers where id = (select today_o from fx)), row(null::text, null::timestamptz, null::uuid, null::text)::text,
  'undo takes the whole choice back');
select is((select body ->> 'text' from activities where type = 'system' order by id desc limit 1), 'Undid the choice recorded from a call on Harbor''s offer.', 'and the activity says so');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select throws_ok($$select offer_choice_undo(today_o) from fx$$, '22023',
  'Only a choice recorded from a call can be undone. The client made this choice on their link.', 'nothing left to undo');
select lives_ok($$select offer_choice_record(today_o, 'accepted', 'Called back: yes') from fx$$, 'after an undo, a choice can be recorded again');
reset role;

-- ---------------------------------------------------------------- the portal view

set local role service_role;
select is(pg_temp.terms((select open_o from fx)) - 'chosen_at', jsonb_build_object('offer_id', (select open_o from fx), 'payment_every', 'daily', 'chosen_on_call', true),
  'the view gives how often and that the choice was recorded on a call');
select isnt(pg_temp.terms((select open_o from fx)) ->> 'chosen_at', null, 'and when');
select is(pg_temp.terms((select link_o from fx)) - 'chosen_at', jsonb_build_object('offer_id', (select link_o from fx), 'payment_every', null, 'chosen_on_call', false),
  'a choice made on the link is not on a call');
select is(pg_temp.terms((select weekly_o from fx)), jsonb_build_object('offer_id', (select weekly_o from fx), 'payment_every', 'weekly', 'chosen_on_call', false, 'chosen_at', null),
  'an offer with no choice yet');
select is((select count(*)::int from jsonb_array_elements(pg_temp.view() -> 'offer_terms')), 6, 'only the published offers the client sees (no draft, no declined)');
select unalike(pg_temp.view()::text, '%11111111-1111-1111-1111-111111111111%', 'never who recorded the choice');
select unalike(pg_temp.view()::text, '%2 pm call%', 'nor what they wrote');
reset role;

-- ---------------------------------------------------------------- fix round 1 (EN883, M2): what they said marks a staff choice

-- a member who records a choice and is then deleted: chosen_by goes to null (its key's set null), the choice stays staff-recorded
insert into auth.users (id) values ('33333333-3333-3333-3333-333333333333');
insert into agency_members (agency_id, user_id, role) select id, '33333333-3333-3333-3333-333333333333', 'admin' from agencies where name = 'agency-1';
create temp table gone as select pg_temp.offer('gone') as gone_o;
grant select on gone to authenticated, service_role;
select pg_temp.as('33333333-3333-3333-3333-333333333333', 'aal2');
select lives_ok($$select offer_choice_record(gone_o, 'accepted', 'Said yes to Sam on the phone') from gone$$, 'a member records a choice, and is later deleted');
reset role;
delete from auth.users where id = '33333333-3333-3333-3333-333333333333';
select is((select row(client_choice, chosen_by, chosen_note)::text from offers where id = (select gone_o from gone)),
  row('accepted', null::uuid, 'Said yes to Sam on the phone')::text, 'a deleted member''s recorded choice keeps its words, with no one named');
set local role service_role;
select is((pg_temp.terms((select gone_o from gone)) ->> 'chosen_on_call')::boolean, true, 'the link still says it was chosen on a call');
reset role;
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select offer_choice_undo(gone_o) from gone$$, 'and it can still be undone');
reset role;

-- ---------------------------------------------------------------- the monthly figure (G3)

-- monthly-cents.json, the twin's fixture (tests/unit/funding/offers.test.ts holds this literal to the file)
select is(private.monthly_cents(v.payment::bigint, v.every::text), v.monthly::bigint, format('%s %s', v.payment, v.every)) from (values
  -- the monthly cents
  (38900, 'daily', 816900),
  (0, 'daily', 0),
  (100000000000, 'daily', 2100000000000),
  (100000, 'weekly', 433333),
  (3, 'weekly', 13),
  (1, 'weekly', 4),
  (2, 'weekly', 9),
  (3, 'every_2_weeks', 7),
  (250000, 'every_2_weeks', 541667),
  (1, 'every_2_weeks', 2),
  (500000, 'monthly', 500000),
  (null, 'weekly', null),
  (38900, null, null)
) v (payment, every, monthly);

select * from finish();
rollback;
