begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(48);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 43b (spec §4.6, §12.2 step 3, §12.3, §17.1 I4; rulings T43b-a to T43b-d, T43a-e): a staff grant shows Open only with quoted,
-- dated evidence, a deliberate change to Phase 2. Fixtures (superuser; rolled back): agency A has AO (owner), AA (admin) and AS (staff, assigned to
-- FA) and the funding client FA with one workspace; agency B has BA (admin) and FB. A state funder. Every grant is entered by AS on the Phase 2
-- form (grant_opportunity_add_staff), on the official site business.example.gov (the form's address carries www., which a check ignores).
insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'), ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
insert into companies (client_id, name) select id, 'K-' || name from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:t43b-state', 'State Office of Small Business', 'state_agency', 'live', 'tests');

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.agency(p_name text) returns bigint language sql security definer as $$ select id from public.agencies where name = p_name $$;
create function pg_temp.client(p_name text) returns bigint language sql security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.opp(p_title text) returns bigint language sql security definer as $$ select id from public.grant_opportunities where title = p_title $$;
create function pg_temp.state_funder() returns bigint language sql security definer as $$ select id from public.grant_funders where funder_key = 'us:t43b-state' $$;
create function pg_temp.told(p_user text, p_like text) returns text[] language sql security definer as $$
  select coalesce(array_agg(n.text || ' | ' || regexp_replace(n.link, '^/clients/[0-9]+/grants/', '') order by n.id), '{}')
  from public.notifications n where n.user_id = p_user::uuid and n.engine_key like p_like $$;
-- a grant entered on the Phase 2 form by the session's user
create function pg_temp.manual(p_title text, p_status text, p_more jsonb default '{}') returns bigint language sql as $$
  select public.grant_opportunity_add_staff(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'title', p_title,
    'official_url', 'https://www.business.example.gov/' || md5(p_title), 'source_status', p_status) || p_more) $$;
-- a complete check of that grant against its official page, seen two hours ago (p_more replaces top-level keys)
create function pg_temp.check_p(p_title text, p_status text default 'open', p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('opportunity_id', pg_temp.opp(p_title), 'status_set', p_status,
    'evidence', jsonb_build_array(jsonb_build_object('url', 'https://business.example.gov/' || md5(p_title),
      'quote', 'Applications are open now.', 'seen_at', now() - interval '2 hours')),
    'for_profit_quote', 'Small businesses may apply.') || p_more $$;
create function pg_temp.verify(p jsonb) returns bigint language sql as $$ select public.grant_program_verify(p) $$;
create function pg_temp.review(p_title text, p_state text) returns void language sql as $$
  select public.grant_opportunity_review(pg_temp.opp(p_title), p_state, 'Checked the official page.') $$;
create function pg_temp.counts(p_client text) returns jsonb language sql as $$ select public.grant_review_counts(pg_temp.client(p_client)) $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- the Review counts (T43b-b): three new ones, beside every earlier one

-- one grant entered by hand and waiting; one program checked and waiting; one approved program whose page was flagged; a closed grant past its
-- re-check; three leads (new, in review, dismissed)
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.manual('Waiting Grant', 'open');
select pg_temp.manual('Waiting Program', 'open');
select pg_temp.verify(pg_temp.check_p('Waiting Program'));
select pg_temp.manual('Flagged Program', 'open');
select pg_temp.verify(pg_temp.check_p('Flagged Program'));
select pg_temp.manual('Closed Grant', 'closed');
select public.grant_program_candidate_add(jsonb_build_object('client_id', pg_temp.client('FA'), 'title', v.t, 'lead_url', 'https://news.example.com/' || v.t, 'lead_source', 'news'))
  from (values ('lead-new'), ('lead-review'), ('lead-dismissed')) v (t);
select public.grant_program_candidate_set((select id from grant_program_candidates where title = 'lead-review'), '{"status": "in_review"}');
select public.grant_program_candidate_set((select id from grant_program_candidates where title = 'lead-dismissed'), '{"status": "dismissed"}');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.review('Flagged Program', 'approved');
select pg_temp.review('Closed Grant', 'approved');
reset role;
select public.grant_program_flag(pg_temp.opp('Flagged Program'), array['date_changed']);
update grant_opportunities set recheck_due = now() - interval '1 day' where title = 'Closed Grant';

set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(pg_temp.counts('FA'),
  '{"grants": 1, "rules": 0, "reviews": 0, "rechecks": 1, "disposals": 0, "judgements": 0, "research_waiting": 0, "briefs_waiting": 0, "knowledge_waiting": 0,
    "programs_waiting": 1, "programs_flagged": 1, "candidates_waiting": 2}'::jsonb,
  'T43b-b: the owner gets every earlier count and the three new ones; each item counts once (a program waits as a program, not as a grant, and a flagged one not as a re-check)');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(array[(pg_temp.counts('FA') ->> 'programs_waiting')::int, (pg_temp.counts('FA') ->> 'programs_flagged')::int, (pg_temp.counts('FA') ->> 'candidates_waiting')::int],
  array[1, 1, 2], 'the admin counts the same (both are told of programs, T43a-c)');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select pg_temp.counts('FA')$$, 'GR004', 'Only owners and admins can do this for grants.', 'staff do not read the counts');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(array[(pg_temp.counts('FB') ->> 'programs_waiting')::int, (pg_temp.counts('FB') ->> 'programs_flagged')::int, (pg_temp.counts('FB') ->> 'candidates_waiting')::int],
  array[0, 0, 0], 'another agency counts only its own programs and leads');
reset role;

-- ---------------------------------------------------------------- I4: the Phase 2 form cannot reach Open without evidence

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select ok(pg_temp.manual('Main Street Grant', 'open') > 0, 'staff add an Open grant on the Phase 2 form');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select pg_temp.review('Main Street Grant', 'approved')$$, 'GR039',
  'A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.',
  'I4: approving it with no check of its official page raises GR039');
reset role;
select is((select row(review_state, recheck_due, reviewed_at)::text from grant_opportunities where title = 'Main Street Grant'), '(pending,,)',
  'it stays waiting, with no re-check due, so it cannot show Open');

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select ok(pg_temp.verify(pg_temp.check_p('Main Street Grant')) > 0, 'staff check it against its official page');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$select pg_temp.review('Main Street Grant', 'approved')$$, 'I4: with the check, the owner approves it');
reset role;
select is((select row(review_state, recheck_due = now() - interval '2 hours' + interval '7 days', last_verified_at is not null)::text
           from grant_opportunities where title = 'Main Street Grant'),
  '(approved,t,t)', 'it is approved, its re-check due 7 days after the page was seen (spec §12.3), not 30 days after the review');

-- the close date within 14 days of the page being seen: 1 day (spec §12.3)
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.manual('Closing Soon Grant', 'open', jsonb_build_object('close_date', current_date + 5));
select pg_temp.verify(pg_temp.check_p('Closing Soon Grant'));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select pg_temp.review('Closing Soon Grant', 'approved')$$, 'the admin approves a checked program that closes in 5 days');
reset role;
select is((select recheck_due from grant_opportunities where title = 'Closing Soon Grant'), now() - interval '2 hours' + interval '1 day',
  'its re-check is due 1 day after the page was seen');

-- the evidence read is the latest check, on the official page's own site
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.verify(jsonb_build_object('opportunity_id', pg_temp.opp('Closing Soon Grant'), 'status_set', 'unverifiable',
  'contact_note', 'The page now says nothing about the deadline; called the office.'));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select pg_temp.review('Closing Soon Grant', 'approved')$$, 'GR039', null,
  'a try that could not verify it is now its latest check: approving it again waits for a new check (only a person moves a program up)');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.manual('Aggregator Grant', 'open');
reset role;
-- written as a fixture: the verification writer itself refuses an Open check on another site
insert into grant_program_verifications (owner_agency_id, opportunity_id, status_set, evidence, for_profit_quote, verified_by)
  select owner_agency_id, id, 'open', jsonb_build_array(jsonb_build_object('url', 'https://grants-aggregator.example.com/x', 'quote', 'Applications are open now.',
    'seen_at', now() - interval '1 hour')), 'Small businesses may apply.', '55555555-5555-5555-5555-555555555555'
  from grant_opportunities where title = 'Aggregator Grant';
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select pg_temp.review('Aggregator Grant', 'approved')$$, 'GR039', null,
  'an aggregator''s page does not count: the quote must come from the official page''s site (spec §12.4 step 1)');

-- Upcoming needs its evidence too; its re-check is the open date when that is sooner than 7 days
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.manual('Spring Grant', 'upcoming', jsonb_build_object('open_date', current_date + 3));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select pg_temp.review('Spring Grant', 'approved')$$, 'GR056',
  'A program can be marked upcoming only with its official page, the sentence that gives its dates, and the date you saw it.',
  'fix round 1 (I-2): an Upcoming grant with no check is refused in words of its own (GR056)');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.verify(pg_temp.check_p('Spring Grant', 'upcoming', '{"for_profit_quote": null}'));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select pg_temp.review('Spring Grant', 'approved')$$, 'with the page, its sentence and the date seen, Upcoming is approved (no for-profit sentence needed)');
reset role;
select is((select recheck_due from grant_opportunities where title = 'Spring Grant'), (current_date + 3)::timestamp at time zone 'UTC',
  'its re-check is the open date, sooner than 7 days after the page was seen');

-- fix round 1 (I-1): a check whose re-check is already due is no evidence: approval refuses and leaves the grant as it was (spec §12.3: only a
-- fresh check moves a program up)
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.manual('Stale Grant', 'open');
select pg_temp.verify(pg_temp.check_p('Stale Grant', 'open', jsonb_build_object('evidence', jsonb_build_array(jsonb_build_object(
  'url', 'https://business.example.gov/' || md5('Stale Grant'), 'quote', 'Applications are open now.', 'seen_at', now() - interval '10 days')))));
select pg_temp.manual('Late Spring Grant', 'upcoming', jsonb_build_object('open_date', current_date - 1));
select pg_temp.verify(pg_temp.check_p('Late Spring Grant', 'upcoming', '{"for_profit_quote": null}'));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select pg_temp.review('Stale Grant', 'approved')$$, 'GR039', null,
  'I-1: an Open check seen 10 days ago is past its 7-day window: approval raises GR039');
select throws_ok($$select pg_temp.review('Late Spring Grant', 'approved')$$, 'GR056', null,
  'I-1, I-2: an Upcoming check whose open date has passed is out of date too (GR056)');
reset role;
select is((select array_agg(row(review_state, recheck_due, reviewed_at)::text order by title) from grant_opportunities where title in ('Late Spring Grant', 'Stale Grant')),
  array['(pending,,)', '(pending,,)'], 'both stay waiting as they were: no review written, no re-check set');

-- Closed: approved without evidence, as before
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.manual('Old Closed Grant', 'closed');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select pg_temp.review('Old Closed Grant', 'approved')$$, 'a Closed staff grant is approved without a check, as before');
reset role;
select ok((select recheck_due between now() + interval '29 days' and now() + interval '31 days' from grant_opportunities where title = 'Old Closed Grant'),
  'with its re-check in 30 days, as before');

-- ---------------------------------------------------------------- I4: a flagged program is re-approved only with a newer check

update grant_program_verifications set verified_at = now() - interval '2 hours' where opportunity_id = pg_temp.opp('Main Street Grant');
set local role service_role;
select lives_ok($$select public.grant_program_flag(pg_temp.opp('Main Street Grant'), array['status_word'])$$, 'the monitor flags the program''s page as changed');
reset role;
update grant_program_details set flagged_at = now() - interval '1 hour' where opportunity_id = pg_temp.opp('Main Street Grant'); -- an hour ago
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select pg_temp.review('Main Street Grant', 'approved')$$, 'GR039', null,
  'I4: re-approving a flagged program with no check newer than the flag raises GR039');
reset role;
select is((select row(d.flags, d.flagged_at is not null, o.review_state, o.recheck_due <= now())::text
           from grant_program_details d join grant_opportunities o on o.id = d.opportunity_id where o.title = 'Main Street Grant'),
  '({status_word},t,approved,t)', 'it stays flagged, and Unverified: its re-check is due');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.verify(pg_temp.check_p('Main Street Grant'));
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$select pg_temp.review('Main Street Grant', 'approved')$$, 'after a newer check, the owner approves it');
reset role;
select is((select row(d.flags, d.flagged_at, o.review_state, o.recheck_due = now() - interval '2 hours' + interval '7 days')::text
           from grant_program_details d join grant_opportunities o on o.id = d.opportunity_id where o.title = 'Main Street Grant'),
  '({},,approved,t)', 'the approval clears the flag and sets the re-check from the new check');
select is((select count(*)::int from audit_log where action = 'grant_opportunity.review' and object_id = pg_temp.opp('Main Street Grant')::text), 2,
  'each approval is audited; a refused one writes nothing');

-- ---------------------------------------------------------------- T43b-a: grant_funder_of (Task 43a re-created it; pinned here)

update grant_program_details set funder_id = pg_temp.state_funder() where opportunity_id = pg_temp.opp('Main Street Grant');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(public.grant_funder_of(pg_temp.opp('Main Street Grant')), pg_temp.state_funder(), 'T43b-a: grant_funder_of returns the details'' funder for a staff grant');
reset role;

-- ---------------------------------------------------------------- T43b-d: a rejection tells the author what was missing

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.manual('Harbor Grant', 'open');
select pg_temp.manual('Pier Grant', 'open');
select pg_temp.manual('Bay Grant', 'upcoming');
select pg_temp.verify(jsonb_build_object('opportunity_id', pg_temp.opp('Bay Grant'), 'status_set', 'upcoming',
  'evidence', jsonb_build_array(jsonb_build_object('url', 'https://business.example.gov/' || md5('Bay Grant'), 'seen_at', now() - interval '1 hour'))));
select pg_temp.manual('Dock Grant', 'closed');
reset role;
-- a page with its sentence and no date (the verification writer refuses it for Open)
insert into grant_program_verifications (owner_agency_id, opportunity_id, status_set, evidence, for_profit_quote, verified_by)
  select owner_agency_id, id, 'open', jsonb_build_array(jsonb_build_object('url', 'https://business.example.gov/' || md5('Pier Grant'), 'quote', 'Applications are open now.')),
         'Small businesses may apply.', '55555555-5555-5555-5555-555555555555'
  from grant_opportunities where title = 'Pier Grant';
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$select pg_temp.review('Harbor Grant', 'rejected'), pg_temp.review('Pier Grant', 'rejected'), pg_temp.review('Bay Grant', 'rejected'),
                        pg_temp.review('Dock Grant', 'rejected')$$, 'the owner rejects four grants');
reset role;
select is(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_review:grant_rejected:' || pg_temp.opp('Harbor Grant') || ':%'),
  array['Harbor Grant was rejected in review. To show as Open it needs a check of its official page: the sentence saying it is open, the date you saw the page and the sentence on who may apply. Open it to read the reviewer''s note, then check its official page again. | '
        || pg_temp.opp('Harbor Grant')],
  'T43b-d (fix round 1, M-2): a grant entered by hand with no check: its author is told the check is missing and what it holds, and (Task 44 fix round 2, T44-d) the one step its page shows, and the link to the grant');
select is(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_review:grant_rejected:' || pg_temp.opp('Pier Grant') || ':%'),
  array['Pier Grant was rejected in review. To show as Open it needs the date you saw the page. Open it to read the reviewer''s note, then check its official page again. | '
        || pg_temp.opp('Pier Grant')],
  'a check missing only the date seen names only that');
select is(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_review:grant_rejected:' || pg_temp.opp('Bay Grant') || ':%'),
  array['Bay Grant was rejected in review. To show as Upcoming it needs the sentence giving its dates. Open it to read the reviewer''s note, then check its official page again. | '
        || pg_temp.opp('Bay Grant')],
  'an Upcoming program (checked, so it has program details) with its page and date but no sentence: the sentence, and the program''s next step');
select is(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_review:grant_rejected:' || pg_temp.opp('Dock Grant') || ':%'),
  array['Dock Grant was rejected in review. Open it to read the reviewer''s note, then check its official page again. | ' || pg_temp.opp('Dock Grant')],
  'a Closed grant needs no evidence: its author is told to check its official page again (T44-d), the step its page shows');
-- a flagged program rejected (flagged above, after its one check): the newer check is what is missing
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.review('Flagged Program', 'rejected');
reset role;
select is(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_review:grant_rejected:' || pg_temp.opp('Flagged Program') || ':%'),
  array['Flagged Program was rejected in review. To show as Open it needs a new check, as its official page changed after the last one. Open it to read the reviewer''s note, then check its official page again. | '
        || pg_temp.opp('Flagged Program')],
  'a flagged program with no newer check: the new check is what is missing');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.review('Stale Grant', 'rejected');
reset role;
select is(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_review:grant_rejected:' || pg_temp.opp('Stale Grant') || ':%'),
  array['Stale Grant was rejected in review. To show as Open it needs a new check, as the last one is out of date. Open it to read the reviewer''s note, then check its official page again. | '
        || pg_temp.opp('Stale Grant')],
  'fix round 1 (I-1): a program whose check is past its re-check: a new check is what is missing');
-- a notice holds 300 characters: the words stay whole and a title too long to fit beside them is cut with an ellipsis
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.manual(repeat('Long name ', 15) || 'Grant', 'open');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.review(repeat('Long name ', 15) || 'Grant', 'rejected');
reset role;
select is((select array[char_length(t) <= 300, t like 'Long name Long name %… was rejected in review. To show as Open it needs a check of its official page: the sentence saying it is open, the date you saw the page and the sentence on who may apply. Open it to read the reviewer''s note, then check its official page again.']
           from unnest(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_review:grant_rejected:' || pg_temp.opp(repeat('Long name ', 15) || 'Grant') || ':%')) n
                cross join lateral (select split_part(n, ' | ', 1) as t) x),
  array[true, true], 'a 155-character title is cut with an ellipsis so the whole instruction fits in the notice');

-- ---------------------------------------------------------------- fix round 1 (M-5): the daily re-check of a grant entered by hand

-- as pg_cron runs it (nobody acting): Closed Grant (Closed, past its re-check) keeps the Phase 2 words; an Open one is told a new check comes first
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.manual('Hand Open Grant', 'open');
reset role;
insert into grant_program_verifications (owner_agency_id, opportunity_id, status_set, evidence, for_profit_quote, verified_by)
  select owner_agency_id, id, 'open', jsonb_build_array(jsonb_build_object('url', 'https://business.example.gov/' || md5('Hand Open Grant'), 'quote', 'Applications are open now.',
    'seen_at', now() - interval '1 hour')), 'Small businesses may apply.', '55555555-5555-5555-5555-555555555555'
  from grant_opportunities where title = 'Hand Open Grant';
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.review('Hand Open Grant', 'approved');
reset role;
update grant_opportunities set recheck_due = now() - interval '1 day' where title = 'Hand Open Grant';
select set_config('request.jwt.claims', '', true);
select is(private.grant_staff_recheck_notices(), 2, 'the daily run tells the authors of the grants entered by hand past their re-check');
select is(array[pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_review:recheck:' || pg_temp.opp('Closed Grant') || ':%'),
                pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_review:recheck:' || pg_temp.opp('Hand Open Grant') || ':%')],
  array[array['Closed Grant is due for its 30-day re-check. Check its official page; an owner or admin approves it again on Review. | ' || pg_temp.opp('Closed Grant')],
        array['Hand Open Grant is due for its re-check. Staff check its official page again and record what it says; an owner or admin then approves it on Review. | '
              || pg_temp.opp('Hand Open Grant')]],
  'M-5: a Closed one keeps the Phase 2 words; an Open one is told a new check of its official page comes first');

-- ---------------------------------------------------------------- T43a-e: the funder the build read, compared at the save

insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, pg_temp.opp('Main Street Grant') from grant_workspaces w where w.client_id = pg_temp.client('FA');
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, recommendation_cap, requested_by)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, v, 'building', repeat(chr(96 + v), 64), 'investigate', '22222222-2222-2222-2222-222222222222'
  from grant_applications a, generate_series(1, 3) v where a.opportunity_id = pg_temp.opp('Main Street Grant');
create function pg_temp.brief(p_version int) returns bigint language sql as $$
  select id from public.grant_strategy_briefs where opportunity_id = pg_temp.opp('Main Street Grant') and version = p_version $$;
create function pg_temp.save_p(p_funder bigint) returns jsonb language sql as $$
  select jsonb_build_object('claims', '[]'::jsonb,
    'section_notes', (select jsonb_object_agg(s, 'no_supported_claims') from unnest(array['eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths',
                        'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation']) s),
    'dropped', 0, 'recommendation_proposed', null, 'recommendation_cap', 'investigate', 'prompt_version', 'brief-2', 'schema_version', 's1', 'funder_id', p_funder) $$;
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief(1), pg_temp.save_p(pg_temp.state_funder())), 'a build that read the grant''s funder saves');
select is((select status from grant_strategy_briefs where id = pg_temp.brief(1)), 'ready', 'and is ready');
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief(2), pg_temp.save_p(null)),
  'T43a-e: a build that read another funder (none) is saved, not refused (ruling T42c-d)');
select is((select status || ': ' || stale_reason from grant_strategy_briefs where id = pg_temp.brief(2)), 'stale: The grant''s funder changed while it was built.',
  'and is marked out of date at once');
select throws_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief(3), pg_temp.save_p(pg_temp.state_funder()) || '{"funder_id": "x"}'), '22023', null,
  'the funder the build read is an id or null');
select is((select status from grant_strategy_briefs where id = pg_temp.brief(3)), 'building', 'and a refused save leaves the brief building');

-- ---------------------------------------------------------------- who calls what

select is((select array_agg(p.proname::text || ':' || p.prosecdef || ':' || (p.proconfig @> array['search_path=""']) order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname = 'public' and p.proname in ('grant_opportunity_review', 'grant_review_counts', 'grant_brief_save'))
              or (n.nspname = 'private' and p.proname in ('grant_program_evidence', 'grant_review_notices'))),
  array['grant_brief_save:true:true', 'grant_opportunity_review:true:true', 'grant_program_evidence:true:true', 'grant_review_counts:true:true',
        'grant_review_notices:true:true'],
  'each runs as definer with an empty search path');
select is(array[has_function_privilege('authenticated', 'public.grant_opportunity_review(bigint, text, text)', 'execute'),
                has_function_privilege('anon', 'public.grant_opportunity_review(bigint, text, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_review_counts(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_review_counts(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_brief_save(bigint, jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_brief_save(bigint, jsonb)', 'execute')],
  array[true, false, true, false, true, false], 'the review and the counts keep their callers; the save stays the worker''s');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'private.grant_program_evidence(bigint)', 'execute')), null::text[], 'no API role calls the evidence helper');

select * from finish();
rollback;
