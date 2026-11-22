begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(41);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Task 22 (spec §9.7, §9.8; rulings T13-l, T22-a): the rejection note on a staff rule, who is told about the review queue
-- and the Review menu's count. Fixtures (superuser; rolled back): agency 1 with O owner, A admin and S staff (assigned to F and F2), and the
-- clients H (no pack, lowest id), F and F2 (funding); agency 2 with O2 owner of client G (funding).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, 'H', null from agencies where name = 'agency-1';
-- one at a time, so F's id is lower than F2's
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies where name = 'agency-1';
insert into clients (agency_id, name, pack_key) select id, 'F2', 'funding' from agencies where name = 'agency-1';
insert into clients (agency_id, name, pack_key) select id, 'G', 'funding' from agencies where name = 'agency-2';
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name in ('F', 'F2');

create temp table fx as
select (select id from agencies where name = 'agency-1') as ag1, (select id from clients where name = 'F') as f,
       (select id from clients where name = 'F2') as f2, (select id from clients where name = 'G') as g;
grant select on fx to authenticated;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
-- the notices of one key, as "user client text link" lines in user order (the superuser reads them)
create function pg_temp.told(p_key text) returns text language sql security definer as $$
  select coalesce(string_agg(concat_ws(' | ', left(n.user_id::text, 1), c.name, n.text, regexp_replace(n.link, '^/clients/[0-9]+/', '/clients/#/')), E'\n'
                             order by n.user_id), '')
  from public.notifications n join public.clients c on c.id = n.client_id where n.engine_key like p_key || ':%';
$$;
grant execute on function pg_temp.told(text) to authenticated;
create function pg_temp.counts() returns jsonb language sql as $$ select grant_review_counts((select f from fx)) $$;
grant execute on function pg_temp.counts() to authenticated;
create function pg_temp.rule(p_text text) returns jsonb language sql stable as $$
  select jsonb_build_object('agency_id', (select ag1 from fx), 'kind', 'location', 'rule', '{"states": ["TX"]}'::jsonb, 'requirement_text', p_text,
                            'citation_url', 'https://example.org/arts', 'citation_section', 'Eligibility')
$$;
grant execute on function pg_temp.rule(text) to authenticated;

-- ---------------------------------------------------------------- the column (T22-a)
select has_column('public', 'grant_requirements', 'review_note', 'a staff rule keeps its decision note');

-- ---------------------------------------------------------------- a staff-entered grant: its owners and admins are told
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'g1', grant_opportunity_add_staff(jsonb_build_object('agency_id', ag1, 'title', 'Harbor arts grant',
  'official_url', 'https://example.org/arts', 'source_status', 'open', 'close_date', '2027-03-01', 'close_date_text', 'March 1, 2027')) from fx;
insert into ids select 'g2', grant_opportunity_add_staff(jsonb_build_object('agency_id', ag1, 'title', 'Harbor music grant',
  'official_url', 'https://example.org/music', 'source_status', 'open')) from fx;
reset role;

select is(pg_temp.told('grant_review:grant:' || pg_temp.id('g1')),
  '1 | F | A grant is waiting for review: Harbor arts grant. | /clients/#/grants/review' || E'\n'
  || '3 | F | A grant is waiting for review: Harbor arts grant. | /clients/#/grants/review',
  'adding a staff grant tells the owner and the admin, under their first funding client (not H, which has no pack), never the author or another agency');
select is((select link from notifications where engine_key = 'grant_review:grant:' || pg_temp.id('g1') || ':11111111-1111-1111-1111-111111111111'),
  '/clients/' || (select f from fx) || '/grants/review', 'the link is the Review page of that client');

-- ---------------------------------------------------------------- the Review count: owners and admins only
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok('select pg_temp.counts()', 'GR004', 'Only owners and admins can do this for grants.', 'staff do not read the Review count');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok('select pg_temp.counts()', '42501', 'client not found', 'another agency''s owner does not reach the client');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.counts(), '{"grants": 2, "rules": 0, "reviews": 0, "rechecks": 0, "disposals": 0, "judgements": 0, "research_waiting": 0, "briefs_waiting": 0, "knowledge_waiting": 0, "programs_waiting": 0, "programs_flagged": 0, "candidates_waiting": 0}'::jsonb, 'two staff grants wait');

-- ---------------------------------------------------------------- staff rules: the decision note is saved, a rejection tells the author
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'r1', grant_requirement_add(pg_temp.id('g1'), pg_temp.rule('Applicants must be in Texas.'));
insert into ids select 'r2', grant_requirement_add(pg_temp.id('g1'), pg_temp.rule('Applicants serve Texas.'));
insert into ids select 'r3', grant_requirement_add(pg_temp.id('g1'), pg_temp.rule('Applicants are based in Texas.'));
insert into ids select 'r4', grant_requirement_add(pg_temp.id('g1'), pg_temp.rule('Applicants work in Texas.'));
select throws_ok(format('select grant_requirement_decide(%s, false, %L)', pg_temp.id('r1'), 'no'), 'GR004', 'Only owners and admins can do this for grants.',
  'staff do not decide a rule');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.counts() ->> 'rules', '4', 'four staff rules wait for a decision');
select throws_ok(format('select grant_requirement_decide(%s, false, %L)', pg_temp.id('r1'), '  '), '22023',
  'A rule is approved or rejected, and a rejection needs its note.', 'a rejection still needs its note');
select lives_ok(format('select grant_requirement_decide(%s, false, %L)', pg_temp.id('r1'), '  The page says Oklahoma, not Texas.  '), 'the owner rejects one rule');
select lives_ok(format('select grant_requirement_decide(%s, true, %L)', pg_temp.id('r2'), 'Matches the page'), 'and approves one with a note');
select lives_ok(format('select grant_requirement_decide(%s, true, null)', pg_temp.id('r3')), 'and one without');
reset role;
-- the rejection happened before the review saved below (one transaction shares now(); fix wave A, Minor 3 counts a tie as after it)
update grant_requirements set reviewed_at = now() - interval '1 minute' where id = pg_temp.id('r1');

select results_eq(format('select review_state, review_note from grant_requirements where id in (%s, %s, %s, %s) order by id',
                         pg_temp.id('r1'), pg_temp.id('r2'), pg_temp.id('r3'), pg_temp.id('r4')),
  $$ values ('rejected', 'The page says Oklahoma, not Texas.'), ('approved', 'Matches the page'), ('approved', null::text), ('pending', null::text) $$,
  'the decision note is saved on the rule, trimmed (T22-a); a pending rule has none');
select is((select count(*)::int from audit_log where action = 'grant_requirement.decide' and object_id = pg_temp.id('r1')::text
           and after ->> 'note' = 'The page says Oklahoma, not Texas.'), 1, 'and in the audit row as before');
select is(pg_temp.told('grant_review:rule_rejected:' || pg_temp.id('r1')),
  '4 | F | A rule you wrote for Harbor arts grant was rejected. Its requirement review shows why. | /clients/#/grants/' || pg_temp.id('g1') || '/requirements',
  'the rejected rule''s author is told, pointed to the requirement review');
select is((select count(*)::int from notifications where engine_key like 'grant_review:rule_rejected:%'), 1, 'an approval tells nobody');

-- grant_requirement_decide keeps its grants
select ok(has_function_privilege('authenticated', 'public.grant_requirement_decide(bigint, boolean, text)', 'execute'), 'members call decide');
select ok(not has_function_privilege('anon', 'public.grant_requirement_decide(bigint, boolean, text)', 'execute'), 'anon does not');

-- ---------------------------------------------------------------- a requirement review waiting: owners and admins are told, once per review
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v1', grant_requirement_review_save(jsonb_build_object('agency_id', ag1, 'opportunity_id', pg_temp.id('g1'),
  'content_hash', (select content_hash from grant_opportunities where id = pg_temp.id('g1')),
  'sources_read', '[{"url": "https://example.org/arts", "name": "The official page", "retrieved_on": "2026-11-15"}]'::jsonb)) from fx;
reset role;
select is(pg_temp.told('grant_review:review:' || pg_temp.id('v1')),
  '1 | F | A requirement review is waiting for approval: Harbor arts grant. | /clients/#/grants/review' || E'\n'
  || '3 | F | A requirement review is waiting for approval: Harbor arts grant. | /clients/#/grants/review',
  'saving a review tells the owner and the admin');
update notifications set read_at = now() where engine_key like 'grant_review:review:%';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_requirement_review_save(jsonb_build_object('agency_id', ag1, 'opportunity_id', pg_temp.id('g1'),
  'content_hash', (select content_hash from grant_opportunities where id = pg_temp.id('g1')),
  'sources_read', '[{"url": "https://example.org/arts", "name": "The official page", "retrieved_on": "2026-11-15"}]'::jsonb)),
  pg_temp.id('v1'), 'saving it again keeps the one review') from fx;
reset role;
select results_eq($$ select count(*)::int, min(repeats), bool_and(read_at is null) from notifications where engine_key like 'grant_review:review:%' $$,
  $$ values (2, 2, true) $$, 'saving again repeats the same notice and marks it unread, never a second one');

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.counts(), '{"grants": 2, "rules": 1, "reviews": 1, "rechecks": 0, "disposals": 0, "judgements": 0, "research_waiting": 0, "briefs_waiting": 0, "knowledge_waiting": 0, "programs_waiting": 0, "programs_flagged": 0, "candidates_waiting": 0}'::jsonb, 'one rule and one review wait');

-- ---------------------------------------------------------------- the grant's review: a rejection tells its author
-- Task 43b (ruling T43b-c): g1, Open, is approved only with staff's check of its official page (a verification row, as a fixture: no program
-- details, so it stays a grant entered by hand); g2 has none, so its rejection names what was missing (ruling T43b-d)
reset role;
insert into grant_program_verifications (owner_agency_id, opportunity_id, status_set, evidence, for_profit_quote, verified_by)
  select owner_agency_id, id, 'open', jsonb_build_array(jsonb_build_object('url', official_url, 'quote', 'Applications are open until March 1, 2027.',
    'seen_at', now() - interval '1 hour')), 'Arts businesses may apply.', '44444444-4444-4444-4444-444444444444'
  from grant_opportunities where id = pg_temp.id('g1');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok(format('select grant_opportunity_review(%s, %L, %L)', pg_temp.id('g2'), 'rejected', 'Not a real program'), 'the owner rejects g2');
select lives_ok(format('select grant_opportunity_review(%s, %L, %L)', pg_temp.id('g1'), 'approved', 'Checked the official page'), 'and approves g1');
reset role;
select is(pg_temp.told('grant_review:grant_rejected:' || pg_temp.id('g2')),
  '4 | F | Harbor music grant was rejected in review. To show as Open it needs a check of its official page: the sentence saying it is open, the date you saw the page and the sentence on who may apply. Open it to read the reviewer''s note, then add it again with the correction. | /clients/#/grants/' || pg_temp.id('g2'),
  'the rejected grant''s author is told, and (Task 43b, ruling T43b-d) what its evidence lacked');
select is((select count(*)::int from notifications where engine_key like 'grant_review:grant_rejected:%'), 1, 'an approval tells nobody');

-- an approved review of the version saved stops counting; a review of an older version never counts (it is void)
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok(format('select grant_requirement_decide(%s, true, null)', pg_temp.id('r4')), 'the last rule is approved');
select lives_ok(format('select grant_requirement_review_approve(%s)', pg_temp.id('v1')), 'the review is approved');
select is(pg_temp.counts(), '{"grants": 0, "rules": 0, "reviews": 0, "rechecks": 0, "disposals": 0, "judgements": 0, "research_waiting": 0, "briefs_waiting": 0, "knowledge_waiting": 0, "programs_waiting": 0, "programs_flagged": 0, "candidates_waiting": 0}'::jsonb, 'nothing waits');
reset role;
update grant_opportunities set content_hash = 'changed' where id = pg_temp.id('g1');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.counts() ->> 'rules', '3', 'after the record changes, rules approved for the older version wait again (T13-l)');
reset role;
update grant_requirement_reviews set approved_by = null, approved_at = null where id = pg_temp.id('v1');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.counts() ->> 'reviews', '0', 'an unapproved review of an older version does not count');
reset role;

-- ---------------------------------------------------------------- the re-check task: the author, once per due date
update grant_opportunities set recheck_due = now() - interval '1 day' where id = pg_temp.id('g1');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.counts() ->> 'rechecks', '1', 'a staff grant past its re-check counts');
reset role;
select is(private.grant_staff_recheck_notices(), 1, 'the daily run tells one author');
select is(pg_temp.told('grant_review:recheck:' || pg_temp.id('g1')),
  '4 | F | Harbor arts grant is due for its re-check. Staff check its official page again and record what it says; an owner or admin then approves it on Review. | /clients/#/grants/'
  || pg_temp.id('g1'), 'the author is told, linking to the grant (Task 43b fix round 1, M-5: g1 is Open, so a new check of its page comes first)');
select is(private.grant_staff_recheck_notices(), 0, 'the next run tells nobody again for the same due date');
select is((select count(*)::int from cron.job where jobname = 'grants-staff-recheck-due' and command = 'select private.grant_staff_recheck_notices()'), 1,
  'the daily cron runs it');

-- ---------------------------------------------------------------- the client a notice is filed under
select is(private.grant_agency_client((select ag1 from fx), '44444444-4444-4444-4444-444444444444'), (select f from fx), 'the first funding client the person reaches');
update clients set deleted_at = now() where name = 'F';
select is(private.grant_agency_client((select ag1 from fx), '44444444-4444-4444-4444-444444444444'), (select f2 from fx), 'never a deleted one');
select is(private.grant_agency_client((select ag1 from fx), '22222222-2222-2222-2222-222222222222'), null::bigint, 'none for someone outside the agency');

-- ---------------------------------------------------------------- who calls what
select ok(not has_function_privilege('authenticated', 'private.grant_review_notify(bigint, uuid[], text, text, text)', 'execute')
          and not has_function_privilege('authenticated', 'private.grant_staff_recheck_notices()', 'execute')
          and not has_function_privilege('service_role', 'private.grant_agency_client(bigint, uuid)', 'execute'), 'no API role calls the private helpers');
select ok(has_function_privilege('authenticated', 'public.grant_review_counts(bigint)', 'execute')
          and not has_function_privilege('anon', 'public.grant_review_counts(bigint)', 'execute'), 'members call the count; anon does not');

select * from finish();
rollback;
