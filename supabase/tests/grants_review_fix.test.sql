begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(25);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Task 22 fix round 1 (review 1: C-1, I-1, Minors 6, 7, 8): a rejected staff rule reopens its grant's current review (R2),
-- approval needs a complete review, the re-check cron never stalls behind those already told, nobody is told of their own action, and the
-- rules and reviews of a rejected staff grant leave the Review count. Fixtures (superuser; rolled back): agency 1 with O owner, A admin and S
-- staff (assigned to F), client F (funding).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('33333333-3333-3333-3333-333333333333', 'admin'),
               ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r) on true;
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;

create temp table fx as select (select id from agencies) as ag, (select id from clients) as f;
grant select on fx to authenticated;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
-- the people told under one key, as their user ids' first digits in order (the superuser reads them)
create function pg_temp.told(p_key text) returns text language sql security definer as $$
  select coalesce(string_agg(left(n.user_id::text, 1), ',' order by n.user_id), '') from public.notifications n where n.engine_key like p_key || ':%';
$$;
grant execute on function pg_temp.told(text) to authenticated;
create function pg_temp.grant_of(p_title text, p_text text default 'Applicants must be located in Texas.') returns jsonb language sql stable as $$
  select jsonb_build_object('agency_id', (select ag from fx), 'title', p_title, 'official_url', 'https://example.org/' || md5(p_title), 'source_status', 'open',
                            'close_date', '2027-03-01', 'close_date_text', 'March 1, 2027', 'eligibility_text', p_text)
$$;
create function pg_temp.rule(p_grant bigint, p_text text default 'Applicants must be located in Texas.') returns bigint language sql as $$
  select grant_requirement_add(p_grant, jsonb_build_object('agency_id', (select ag from fx), 'kind', 'location', 'rule', '{"states": ["TX"]}'::jsonb,
                                                           'requirement_text', p_text, 'citation_url', 'https://example.org/probe', 'citation_section', 'Eligibility'))
$$;
-- a review as the action saves one, of the version the caller reads: every source read and the text's one sentence sent (or p's keys
-- instead); the database decides whether it is resolved and complete (fix wave A, F-A5)
create function pg_temp.save(p_grant bigint, p jsonb default '{}') returns bigint language sql as $$
  select grant_requirement_review_save(jsonb_build_object('agency_id', (select ag from fx), 'opportunity_id', p_grant,
    'content_hash', (select content_hash from grant_opportunities where id = p_grant),
    'sources_read', jsonb_build_array(jsonb_build_object('url', (select official_url from grant_opportunities where id = p_grant), 'name', 'The grant''s official page',
                                                         'retrieved_on', '2026-11-15')),
    'sentences', (select jsonb_build_array(eligibility_text) from grant_opportunities where id = p_grant)) || p)
$$;
create function pg_temp.review_row(p_id bigint) returns text language sql security definer as $$
  select row(r.outcome, r.eligibility_text_resolved, r.approved_at is not null)::text from public.grant_requirement_reviews r where r.id = p_id
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- ---------------------------------------------------------------- C-1 (R2): the reviewer's probe, now refused
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'g', grant_opportunity_add_staff(pg_temp.grant_of('Probe grant'));
insert into ids select 'r', pg_temp.rule(pg_temp.id('g'));
insert into ids select 'v', pg_temp.save(pg_temp.id('g'));
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_requirement_decide(pg_temp.id('r'), false, 'The page says Oklahoma, not Texas.')$$, 'the owner rejects the only rule');
select is(pg_temp.review_row(pg_temp.id('v')), '(incomplete,f,f)', 'its review is now unresolved, incomplete and unapproved: the sentence must be resolved again');
-- the rule was rejected after the review was saved, so GR013 ("save the review again") comes before GR007 (fix wave A, Minor 3: a
-- rejection in the save's own transaction counts as after it, as it is in time)
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('v'))$$, 'GR013', 'This grant changed after the review was saved. Save the review again before approving it.',
  'so the review cannot be approved (the probe: it was)');
reset role;
select is((select count(*)::int from audit_log where action = 'grant_requirement_review.reopen' and object_id = pg_temp.id('v')::text
           and after ->> 'rule_id' = pg_temp.id('r')::text and after ->> 'outcome' = 'incomplete'), 1, 'the reopening is audited, naming the rule');

-- belt and braces: a rule rejected after the review was saved refuses approval, whatever the stored flags say
update grant_requirement_reviews set eligibility_text_resolved = true, outcome = 'complete', reviewed_at = now() - interval '1 minute' where id = pg_temp.id('v');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('v'))$$, 'GR013', 'This grant changed after the review was saved. Save the review again before approving it.',
  'a rule rejected after the save refuses approval (GR013): save the review again');
-- saved again after the rejection (with the sentence resolved another way): approved. One transaction shares now(), so the rejection is
-- dated before this save, as it is in time (fix wave A, Minor 3: a rejection at the save's own moment counts as after it)
reset role;
update grant_requirements set reviewed_at = now() - interval '2 minutes' where id = pg_temp.id('r');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.save(pg_temp.id('g'), '{"no_requirement": [{"quote": "Applicants must be located in Texas."}]}'), pg_temp.id('v'), 'staff resolve the sentence again and save');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_requirement_review_approve(pg_temp.id('v'))$$, 'the review saved after the rejection is approved');

-- a rejection reopens an approved review too: its approval no longer stands
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'r2', pg_temp.rule(pg_temp.id('g'), 'Applicants must serve Texas.');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_requirement_decide(pg_temp.id('r2'), false, 'Not in the text')$$, 'a rule added after the approval is rejected');
select is(pg_temp.review_row(pg_temp.id('v')), '(incomplete,f,f)', 'the approved review is reopened');
-- an approval of a rule reopens nothing
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.save(pg_temp.id('g'), '{"no_requirement": [{"quote": "Applicants must be located in Texas."}]}'), pg_temp.id('v'), 'saved again');
insert into ids select 'r3', pg_temp.rule(pg_temp.id('g'), 'Applicants must work in Texas.');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_requirement_decide(pg_temp.id('r3'), true, null)$$, 'a rule is approved');
select is(pg_temp.review_row(pg_temp.id('v')), '(complete,t,f)', 'and the review stays as saved');
-- only this agency's review of the current version is reopened: one of an older version is void anyway and is left as it was
reset role;
insert into ids select 'old', id from grant_requirement_reviews where id = pg_temp.id('v');
update grant_opportunities set content_hash = 'moved' where id = pg_temp.id('g');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'r4', pg_temp.rule(pg_temp.id('g'), 'Applicants must live in Texas.');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_requirement_decide(pg_temp.id('r4'), false, 'No')$$, 'a rule is rejected after the record changed');
select is(pg_temp.review_row(pg_temp.id('old')), '(complete,t,f)', 'the older version''s review is left as it was');

-- ---------------------------------------------------------------- I-1: only a complete review is approved
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'g2', grant_opportunity_add_staff(pg_temp.grant_of('Unread source grant'));
insert into ids select 'v2', pg_temp.save(pg_temp.id('g2'), '{"sources_read": [], "no_requirement": [{"quote": "Applicants must be located in Texas."}]}');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('v2'))$$, 'GR007', 'This review cannot be approved while official documents are missing.',
  'an incomplete review (a source left unread) is not approved, in GR007''s words');
reset role;
select is(pg_temp.review_row(pg_temp.id('v2')), '(incomplete,t,f)', 'and stays unapproved');

-- ---------------------------------------------------------------- Minor 7: nobody is told of their own action
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'g3', grant_opportunity_add_staff(pg_temp.grant_of('Owner grant'));
insert into ids select 'v3', pg_temp.save(pg_temp.id('g3'));
reset role;
select is(pg_temp.told('grant_review:grant:' || pg_temp.id('g3')), '3', 'an owner who adds a staff grant is not told of it; the admin is');
select is(pg_temp.told('grant_review:review:' || pg_temp.id('v3')), '3', 'nor of the review they save');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'r5', pg_temp.rule(pg_temp.id('g3'), 'Owners write rules too.');
select lives_ok($$select grant_requirement_decide(pg_temp.id('r5'), false, 'My own mistake')$$, 'the owner rejects their own rule');
reset role;
select is(pg_temp.told('grant_review:rule_rejected:' || pg_temp.id('r5')), '', 'and is not told of it');

-- ---------------------------------------------------------------- Minor 8: a rejected staff grant's rules and reviews leave the count
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'r6', pg_temp.rule(pg_temp.id('g2'), 'A rule on the grant about to be rejected.');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select (c ->> 'rules')::int || ' ' || (c ->> 'reviews')::int from (select grant_review_counts((select f from fx)) c) x), '2 2',
  'g2''s rule and review wait (with g''s rule approved for its older version, and g3''s review)');
select lives_ok(format('select grant_opportunity_review(%s, %L, %L)', pg_temp.id('g2'), 'rejected', 'Not a real program'), 'g2 is rejected');
select is((select (c ->> 'rules')::int || ' ' || (c ->> 'reviews')::int from (select grant_review_counts((select f from fx)) c) x), '1 1', 'once g2 is rejected, its rule and review no longer wait');
reset role;

-- ---------------------------------------------------------------- Minor 6: the re-check cron never stalls behind those already told
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, title, official_url, source_status, content_hash, review_state, reviewed_at,
                                 recheck_due, created_by)
select 'staff', 'due-' || n, (select ag from fx), 'live', 'Due grant ' || n, 'https://example.org/due/' || n, 'open', 'h', 'approved', now() - interval '31 days',
       now() - interval '1 day' - n * interval '1 second', '44444444-4444-4444-4444-444444444444'
from generate_series(1, 501) n;
select is(private.grant_staff_recheck_notices(), 500, 'the first run tells 500 authors');
select is(private.grant_staff_recheck_notices(), 1, 'the next run tells the 501st, past the 500 already told');

select * from finish();
rollback;
