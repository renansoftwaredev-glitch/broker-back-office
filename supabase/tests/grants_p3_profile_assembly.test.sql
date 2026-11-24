begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_research_notice.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(12);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 24 (spec §4.4, §8.3; task-24-carries.md 2 and 5): the worker's research links a sub-criterion to its parent and reviewer
-- guidance to its criterion by position, and grant_profile_save stores the ids; inputs_hash reads a link as a position, so the same research
-- saved again keeps its version. A run stopped at the limit tells owners and admins to raise it and start again, in one whole sentence.
-- Fixtures (superuser; rolled back): agency A has AO (owner) and AA (admin) and the funding client FA; grant pa-pub is public with one NOFO
-- section; grant pa-long has a 300-character title.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('22222222-2222-2222-2222-222222222222', 'admin')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'pa-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A public grant', 'official_url', 'https://grants.gov/search-results-detail/pa-pub',
  'source_status', 'posted'));
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'pa-long', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', repeat('Rural water systems program ', 11) || 'end', 'official_url',
  'https://grants.gov/search-results-detail/pa-long', 'source_status', 'posted'));

insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', id, 'nofo', 'PA NOFO', 'https://grants.gov/pa-pub/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://grants.gov'
  from grant_opportunities where source_id = 'pa-pub';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://grants.gov', 'live' from grant_knowledge_items where title = 'PA NOFO';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, 1, 'Review criteria', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (values ('Criterion 2 covers project design and is worth 30 points. 2.a The approach is worth 15 points of the total. Reviewers will read the design plan closely for every applicant.')) t (body)
  where i.title = 'PA NOFO';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'PA NOFO';

-- a statement as the worker extracts it from the NOFO section (offsets set by code)
create function pg_temp.req(p_pos int, p_part text, p_text text, p_quote text, p_value jsonb) returns jsonb language sql as $$
  select jsonb_build_object('position', p_pos, 'origin', 'extract', 'part', p_part, 'claim_type', 'official_requirement', 'text', p_text,
    'value', p_value, 'section_id', s.id, 'quote', p_quote, 'char_start', strpos(s.text, p_quote) - 1,
    'char_end', strpos(s.text, p_quote) - 1 + char_length(p_quote), 'page', 1, 'occurrences', 1, 'support', 'code')
  from public.grant_knowledge_sections s where s.heading = 'Review criteria';
$$;
create function pg_temp.criterion(p_pos int, p_parent jsonb) returns jsonb language sql as $$
  select case p_pos
    when 0 then pg_temp.req(0, 'criterion', 'Project design is worth 30 points.', 'Criterion 2 covers project design and is worth 30 points',
                            jsonb_build_object('points', 30, 'weight_pct', null, 'parent_item_id', p_parent, 'scored', true))
    else pg_temp.req(p_pos, 'criterion', 'The approach is worth 15 points.', '2.a The approach is worth 15 points of the total',
                     jsonb_build_object('points', 15, 'weight_pct', null, 'parent_item_id', p_parent, 'scored', true)) end;
$$;
create function pg_temp.guidance(p_pos int, p_criterion jsonb) returns jsonb language sql as $$
  select pg_temp.req(p_pos, 'reviewer_guidance', 'Reviewers read the design plan closely.', 'Reviewers will read the design plan closely for every applicant',
                     jsonb_build_object('criterion_item_id', p_criterion));
$$;
create function pg_temp.research(p_items jsonb) returns jsonb language sql as $$
  select jsonb_build_object('opportunity_id', (select id from public.grant_opportunities where source_id = 'pa-pub'), 'data_origin', 'live',
    'items', p_items, 'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where title = 'PA NOFO')),
    'sections_read', 1, 'sections_total', 1, 'client_id', (select id from public.clients where name = 'FA'));
$$;
create function pg_temp.linked() returns jsonb language sql as $$
  select pg_temp.research(jsonb_build_array(pg_temp.criterion(0, 'null'), pg_temp.criterion(1, '0'), pg_temp.guidance(2, '0')));
$$;
create function pg_temp.item(p_profile bigint, p_position int) returns public.grant_profile_items language sql as $$
  select * from public.grant_profile_items where profile_id = p_profile and position = p_position and owner_agency_id is null;
$$;

-- a link names another statement of the same research
select throws_ok($$select public.grant_profile_save(pg_temp.research(jsonb_build_array(pg_temp.criterion(0, 'null'), pg_temp.criterion(1, '7'))))$$,
  '22023', 'A statement links only to another statement of the same research.', 'a link to a position the research does not hold is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research(jsonb_build_array(pg_temp.criterion(0, 'null'), pg_temp.guidance(1, '1'))))$$,
  '22023', 'A statement links only to another statement of the same research.', 'a link to the statement itself is refused');

create temp table saved (round int, id bigint);
insert into saved select 1, public.grant_profile_save(pg_temp.linked());
select is((pg_temp.item((select id from saved where round = 1), 1)).value -> 'parent_item_id',
  to_jsonb((pg_temp.item((select id from saved where round = 1), 0)).id), 'the sub-criterion stores its parent''s id');
select is((pg_temp.item((select id from saved where round = 1), 2)).value -> 'criterion_item_id',
  to_jsonb((pg_temp.item((select id from saved where round = 1), 0)).id), 'the guidance stores its criterion''s id');
select is((pg_temp.item((select id from saved where round = 1), 0)).value -> 'parent_item_id', 'null'::jsonb, 'a criterion with no parent keeps null');
select is((pg_temp.item((select id from saved where round = 1), 1)).value - 'parent_item_id',
  '{"points": 15, "weight_pct": null, "scored": true}'::jsonb, 'the rest of the value is as the worker wrote it');
select is((select inputs_hash from grant_funder_profiles where id = (select id from saved where round = 1)),
  private.grant_profile_inputs_hash((select id from saved where round = 1)), 'its inputs_hash is grant_profile_inputs_hash''s');

-- the same research again: the new statements would take new ids, but the hash reads positions, so no version is written (spec §8.3)
insert into saved select 2, public.grant_profile_save(pg_temp.linked());
select is((select id from saved where round = 2), (select id from saved where round = 1), 'the same research saved again keeps its version');
select is((select count(*)::int from grant_funder_profiles f join grant_opportunities o on o.id = f.opportunity_id where o.source_id = 'pa-pub'), 1,
  'and writes no second one');

-- a value with no link hashes as it did before Task 24 (20261124100057's formula)
insert into saved select 3, public.grant_profile_save(pg_temp.research(jsonb_build_array(pg_temp.criterion(0, 'null'), pg_temp.guidance(1, 'null'))));
select is((select inputs_hash from grant_funder_profiles where id = (select id from saved where round = 3)),
  (select encode(sha256(convert_to(string_agg(x.e, chr(10) order by x.e collate "C"), 'UTF8')), 'hex')
   from (select jsonb_build_array(i.part, i.claim_type, i.text, i.quote, i.value)::text as e from grant_profile_items i
         where i.profile_id = (select id from saved where round = 3) and i.owner_agency_id is null) x),
  'research with no link keeps the hash it had before');

-- carry 5: the notice's words, whole even under a 300-character title
select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workflow', 'profile_infer',
  'step', 'infer', 'prompt_version', 'infer-1', 'opportunity_id', (select id from grant_opportunities where source_id = 'pa-long'),
  'cost_microcents', 0, 'outcome', 'cap_reached', 'error_code', 'cap_reached', 'reserve_microcents', 150000000));
select is((select distinct text from notifications where engine_key like 'grant_research:%'),
  'Research on ' || left((select title from grant_opportunities where source_id = 'pa-long'), 120) || ' paused: its next step may use up to $1.50 of AI, '
    || 'which would pass this client account''s monthly AI limit. Raise the limit, then start the research again.',
  'a stop at the limit tells owners and admins to raise it and start the research again');
select ok((select bool_and(char_length(text) <= 300) and count(*) = 2 from notifications where engine_key like 'grant_research:%'),
  'the sentence fits the notice, for both of them');

select * from finish();
rollback;
