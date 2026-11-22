begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_briefs.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(20);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 37 (task-37-carries.md note 5; ruling T29-b N-3; fix round 1, ruling T37-a): a staff claim writes no number or number word
-- that its cited sources do not write, read label by label as checkBrief reads the model's: a verified fact from the cited facts, findings
-- and award records; an official requirement from one cited rule, statement or section quote; an analysis or a missing item from any cited
-- source (an analysis on a pattern writes none). private.grant_claim_valid refuses it (staff_numbers) and grant_brief_claim_add raises GR031,
-- in words that fit every kind of source. Code's and the model's claims are not held to it here (checkBrief holds them before the save).
-- Fixtures (superuser; rolled back): agency A with AA (admin) and AS (staff, on workspace W1 of the funding client FA); one live grant with its
-- NOFO section, research approved by A (one budget statement quoting the ceiling), an approved rule stating the range, and W1's application
-- with a ready brief and two confirmed facts (its state, and the amount it wants).
-- Task 42a (Gate 3C I-5, eval gap 5; spec §6.1 S8): each whole date a staff claim writes is a whole date of ONE cited source, in every label.
-- Two more confirmed facts (its founding date, and 21 affiliate employees) and an approved rule with a deadline.

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('22222222-2222-2222-2222-222222222222', 'admin'), ('55555555-5555-5555-5555-555555555555', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients;
insert into companies (client_id, name) select id, 'K1' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '55555555-5555-5555-5555-555555555555' from grant_workspaces;

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create temp table ids (name text, id bigint);
grant select on ids to authenticated;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
-- a staff claim as the Strategy page sends it, citing one source
create function pg_temp.claim(p_type text, p_text text, p_kind text, p_id bigint) returns jsonb language sql stable as $$
  select jsonb_build_object('section', 'budget', 'claim_type', p_type, 'text', p_text, 'refs', jsonb_build_array(jsonb_build_object('kind', p_kind, 'id', p_id))) $$;

do $$
declare
  v_text text := 'Awards of up to $50,000 are made to each small business selected. Projects must serve rural communities in the region.';
  v_grant bigint; v_item bigint; v_version bigint; v_section bigint; v_profile bigint; v_app bigint; v_req bigint;
begin
  insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'g-num', 'live', 'https://api.grants.gov', 'Rural Business Grant', 'https://grants.gov/search-results-detail/g-num', 'posted', 'h-g-num')
  returning id into v_grant;
  insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  values ('program', v_grant, 'nofo', 'Num NOFO', 'https://grants.gov/g-num/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://grants.gov')
  returning id into v_item;
  insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://grants.gov', 'live')
  returning id into v_version;
  insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, 1, 'Award Information', 0, char_length(v_text), encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), v_text)
  returning id into v_section;
  update grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  values (v_grant, 1, 'ready', repeat('a', 64), array[v_version], 'live')
  returning id into v_profile;
  insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, page, value)
  values (v_profile, 0, 'extract', 'budget_rule', 'official_requirement', 'Awards are at most $50,000.', v_section,
          'Awards of up to $50,000 are made to each small business selected.', 0, 66, 1, '{"kind": "award_ceiling", "amount_cents": 5000000, "pct": null}')
  returning id into v_item;
  insert into ids values ('item', v_item);
  insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
  select id, v_profile, repeat('a', 64), true, now(), now() from agencies;
  insert into grant_requirements (opportunity_id, kind, requirement_text, citation_url, origin, review_state, derived_from_hash)
  values (v_grant, 'applicant_type', 'Applicants may request between $10,000 and $50,000.', 'https://grants.gov/g-num', 'source_field', 'approved', 'h-g-num')
  returning id into v_req;
  insert into ids values ('req', v_req);
  insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select client_id, id, v_grant, 'strategy_in_progress', 'needs_verification' from grant_workspaces
  returning id into v_app;
  insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap)
  select client_id, workspace_id, id, opportunity_id, 1, 'ready', repeat('b', 64), now(), 'investigate' from grant_applications where id = v_app;
  insert into ids select 'brief', id from grant_strategy_briefs where application_id = v_app;
  insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
  select client_id, id, f.k, f.claim, f.v::jsonb, 'staff_entry', 'confirmed', '22222222-2222-2222-2222-222222222222', now(), 'Seen on the filing'
  from grant_workspaces cross join (values ('state', 'Based in Texas', '"TX"'), ('desired_amount', 'Wants $40,000', '4000000'),
    ('founded_on', 'Founded on June 15, 2009', '"2009-06-15"'), ('affiliate_employees', 'Has 21 affiliate employees', '{"count": 21}')) f (k, claim, v);
  insert into ids select 'fact', id from grant_facts where field_key = 'state';
  insert into ids select 'amount', id from grant_facts where field_key = 'desired_amount';
  insert into ids select 'founded', id from grant_facts where field_key = 'founded_on';
  insert into ids select 'affiliates', id from grant_facts where field_key = 'affiliate_employees';
  insert into grant_requirements (opportunity_id, kind, requirement_text, citation_url, origin, review_state, derived_from_hash)
  values (v_grant, 'applicant_type', 'Applications are due March 3, 2027; the narrative may run to 16 pages.', 'https://grants.gov/g-num', 'source_field',
          'approved', 'h-g-num')
  returning id into v_req;
  insert into ids values ('due', v_req);
end $$;

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select ok(grant_brief_claim_add(pg_temp.id('brief'), pg_temp.claim('official_requirement', 'Awards go up to $50,000 for each small business.', 'profile_item', pg_temp.id('item'))) > 0,
  'a staff claim whose number its statement''s quote writes is added');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'),
    pg_temp.claim('official_requirement', 'Awards go up to $500,000 for each small business.', 'profile_item', pg_temp.id('item'))),
  'GR031', 'This number is not in the sources you cited. Write each number as a cited source writes it.',
  'a staff claim whose amount its statement''s quote does not write is refused (GR031), in words that fit any source');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'),
    pg_temp.claim('reasonable_analysis', 'The ceiling leaves room for a request of $80,000.', 'profile_item', pg_temp.id('item'))),
  'GR031', null, 'an analysis citing a statement is held to it too');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'),
    pg_temp.claim('reasonable_analysis', 'Two parts of the budget rest on this ceiling.', 'profile_item', pg_temp.id('item'))),
  'GR031', null, 'a number word its quote does not write is refused as well');
select ok(grant_brief_claim_add(pg_temp.id('brief'), pg_temp.claim('official_requirement', 'Requests may be from $10,000 to $50,000.', 'requirement', pg_temp.id('req'))) > 0,
  'a staff claim whose numbers its rule''s text writes is added');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'),
    pg_temp.claim('official_requirement', 'Requests may reach $75,000.', 'requirement', pg_temp.id('req'))),
  'GR031', null, 'a staff claim whose amount its rule''s text does not write is refused');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'),
    pg_temp.claim('verified_fact', 'The customer has been in Texas for 12 years.', 'fact', pg_temp.id('fact'))),
  'GR031', null, 'a number no cited source writes is refused, when only a fact is cited too');
select ok(grant_brief_claim_add(pg_temp.id('brief'), jsonb_build_object('section', 'budget', 'claim_type', 'verified_fact', 'text', 'The customer asks for $40,000.',
    'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.id('amount')), jsonb_build_object('kind', 'profile_item', 'id', pg_temp.id('item'))))) > 0,
  'a number only the cited fact writes is accepted (ruling T37-a)');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'), jsonb_build_object('section', 'budget', 'claim_type', 'verified_fact',
    'text', 'The customer asks for $50,000.',
    'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.id('amount')), jsonb_build_object('kind', 'profile_item', 'id', pg_temp.id('item'))))),
  'GR031', null, 'a verified fact takes its numbers from the cited facts, never from a cited rule (as checkBrief)');
select ok(grant_brief_claim_add(pg_temp.id('brief'), jsonb_build_object('section', 'budget', 'claim_type', 'reasonable_analysis',
    'text', 'The request of $40,000 sits under the $50,000 ceiling.',
    'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.id('amount')), jsonb_build_object('kind', 'profile_item', 'id', pg_temp.id('item'))))) > 0,
  'an analysis takes its numbers from every source it cites, a fact and a statement together');
reset role;
select is((select count(*)::int from grant_brief_claims where brief_id = pg_temp.id('brief')), 4, 'only the four claims that passed were written');
select is(private.grant_claim_valid(jsonb_build_object('brief_id', pg_temp.id('brief'), 'claim_type', 'reasonable_analysis', 'origin', 'model',
    'text', 'The ceiling leaves room for a request of $80,000.'), jsonb_build_array(jsonb_build_object('kind', 'profile_item', 'profile_item_id', pg_temp.id('item'))),
    (select id from agencies)),
  null, 'a model claim is not held to this rule (checkBrief holds it before the save)');

-- Task 42a (I-5): whole dates, one cited source each
create function pg_temp.two(p_type text, p_text text, p_kind_a text, p_a bigint, p_kind_b text, p_b bigint) returns jsonb language sql stable as $$
  select jsonb_build_object('section', 'budget', 'claim_type', p_type, 'text', p_text, 'refs',
    jsonb_build_array(jsonb_build_object('kind', p_kind_a, 'id', p_a), jsonb_build_object('kind', p_kind_b, 'id', p_b))) $$;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'),
    pg_temp.two('verified_fact', 'The customer was founded on June 21, 2009.', 'fact', pg_temp.id('founded'), 'fact', pg_temp.id('affiliates'))),
  'GR031', null, 'a verified fact whose date takes its day from another cited fact is refused');
select ok(grant_brief_claim_add(pg_temp.id('brief'),
    pg_temp.two('verified_fact', 'The customer was founded on June 15, 2009 and has 21 affiliate employees.', 'fact', pg_temp.id('founded'), 'fact', pg_temp.id('affiliates'))) > 0,
  'a date its founding fact writes whole is accepted');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'),
    pg_temp.two('reasonable_analysis', 'The April 3, 2027 deadline leaves time to gather letters under the $50,000 ceiling.', 'profile_item', pg_temp.id('item'), 'requirement', pg_temp.id('due'))),
  'GR031', null, 'an analysis that moves a deadline''s month is refused');
select ok(grant_brief_claim_add(pg_temp.id('brief'),
    pg_temp.two('reasonable_analysis', 'The March 3, 2027 deadline leaves time to gather letters under the $50,000 ceiling.', 'profile_item', pg_temp.id('item'), 'requirement', pg_temp.id('due'))) > 0,
  'the deadline as its rule writes it is accepted');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'),
    pg_temp.claim('official_requirement', 'Applications are due March 16, 2027.', 'requirement', pg_temp.id('due'))),
  'GR031', null, 'an official requirement holds each whole date to a date its one source writes (not 16 and 2027 apart)');
reset role;
-- grant_dates_of and datesIn answer one shared case table: grants_p3_twin_cases.test.sql (fix round 1, M-6)

-- Task 42a fix round 1 (task-42a-review.md M-3, M-4): an award record's words carry its award date, and a date written in words matches the
-- same date written in ISO form, its day "1" read whole against "01": the staff path judges it as checkBrief judges the model's claim
insert into grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin, recipient_name, recipient_state, amount_obligated_cents,
                          fiscal_year, award_date)
values ('num-aw-1', 'https://www.usaspending.gov/award/num-aw-1', 'x', 'https://api.usaspending.gov', 'live', 'Prairie Fiber LLC', 'KS', 18000000, 2024, '2024-05-01');
insert into ids select 'award', id from grant_awards where source_id = 'num-aw-1';
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select ok(grant_brief_claim_add(pg_temp.id('brief'),
    pg_temp.claim('verified_fact', 'Prairie Fiber LLC was awarded $180,000 on May 1, 2024.', 'award', pg_temp.id('award'))) > 0,
  'a staff claim writing an award''s date in words, as its record writes it in ISO form, is accepted');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'),
    pg_temp.claim('verified_fact', 'Prairie Fiber LLC was awarded $180,000 on May 2, 2024.', 'award', pg_temp.id('award'))),
  'GR031', null, 'and one that moves its day is refused');
reset role;
-- an analysis on a pattern writes no number, and so no date either, though a date is read whole (code's pattern claim, written here)
insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, computed)
select client_id, workspace_id, id, 'comparable_awards', 0, 'historical_pattern', 'In the 3 award records retrieved, 2 went to small businesses.', 'code',
       '{"m": 3, "n": 2}'
from grant_strategy_briefs where id = pg_temp.id('brief');
insert into ids select 'pattern', id from grant_brief_claims where brief_id = pg_temp.id('brief') and claim_type = 'historical_pattern';
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.id('brief'),
    jsonb_build_object('section', 'comparable_awards', 'claim_type', 'reasonable_analysis', 'text', 'Since May 1, 2024, these awards have gone to small businesses.',
                       'refs', jsonb_build_array(jsonb_build_object('kind', 'claim', 'id', pg_temp.id('pattern'))))),
  'GR031', null, 'an analysis on a pattern that writes a date is refused');
reset role;

select * from finish();
rollback;
