begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_sources.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(13);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 38 (spec §14, §16.1; ruling T38-f; carry 26b): grant_review_counts gains briefs_waiting and knowledge_waiting. Fixtures
-- (superuser; rolled back): agency P is the platform's own (PO its owner, client FP); agency A has AO (owner), AA (admin) and AS (staff, assigned
-- to FA) and the funding client FA with an active workspace and an archived one; agency B has BA (admin) and FB. Four public grants rc-1 to rc-4.
-- Briefs: FA's ready brief at strategy_approval (the one counted), a stale one at strategy_approval, a ready one still at
-- strategy_in_progress, a ready one at strategy_approval in the archived workspace, and FB's ready one at strategy_approval. Knowledge items:
-- A's own unchecked one (counted for A), A's reviewed, excluded and replaced ones, a shared unchecked one (the platform owner's to check) and
-- B's own unchecked one. A staff-entered grant of A waits for review, so an earlier count is not zero.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-p'), ('agency-a'), ('agency-b');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, 'F' || upper(right(name, 1)), 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
insert into companies (client_id, name) select id, 'K-' || name from clients;
insert into companies (client_id, name) select id, 'K-FA2' from clients where name = 'FA';
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
update grant_workspaces w set status = 'archived', archived_at = now() from companies k where k.id = w.company_id and k.name = 'K-FA2';

select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', v.s, 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'Review counts grant ' || v.s, 'official_url', 'https://grants.gov/search-results-detail/' || v.s,
  'source_status', 'posted'))
from (values ('rc-1'), ('rc-2'), ('rc-3'), ('rc-4')) v (s);
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, review_state)
  select 'staff', 'rc-staff', id, 'live', 'https://example.org', 'A staff-entered grant', 'https://example.org/rc-staff', 'open', 'x', 'pending'
  from agencies where name = 'agency-a';

-- the applications, and each one's brief
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, v.stage
  from (values ('K-FA', 'rc-1', 'strategy_approval'), ('K-FA', 'rc-2', 'strategy_approval'), ('K-FA', 'rc-3', 'strategy_in_progress'),
               ('K-FA2', 'rc-1', 'strategy_approval'), ('K-FB', 'rc-1', 'strategy_approval')) v (company, grant_key, stage)
  join companies k on k.name = v.company join grant_workspaces w on w.company_id = k.id join grant_opportunities o on o.source_id = v.grant_key;
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, stale_reason, submitted_at)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, case o.source_id when 'rc-2' then 'stale' else 'ready' end, repeat('b', 64), now(),
         case o.source_id when 'rc-2' then 'A fact changed after the brief was built.' end, now()
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id;

-- the knowledge items
insert into grant_knowledge_items (owner_agency_id, scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from, excluded_reason)
  select (select id from agencies where name = v.owner), 'global', 'guidance_page', v.title, 'https://example.org/rc/' || v.title, v.licence, 'verified', 'live',
         'https://example.org', case v.licence when 'excluded' then 'Not an official source.' end
  from (values ('agency-a', 'a-unchecked', 'link_only'), ('agency-a', 'a-reviewed', 'link_only'), ('agency-a', 'a-excluded', 'excluded'),
               ('agency-a', 'a-replaced', 'link_only'), (null, 'shared-unchecked', 'link_only'), ('agency-b', 'b-unchecked', 'link_only')) v (owner, title, licence);
update grant_knowledge_items set reviewed_at = now(), reviewed_by = '33333333-3333-3333-3333-333333333333' where title = 'a-reviewed';
update grant_knowledge_items set superseded_by = (select id from grant_knowledge_items where title = 'a-reviewed') where title = 'a-replaced';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.client(p_name text) returns bigint language sql security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.counts(p_client text) returns jsonb language sql as $$ select public.grant_review_counts(pg_temp.client(p_client)) $$;
create function pg_temp.mark_reviewed(p_title text) returns void language sql security definer as $$
  update public.grant_knowledge_items set reviewed_at = now(), reviewed_by = '11111111-1111-1111-1111-111111111111' where title = p_title $$;
create function pg_temp.mark_stale(p_grant text, p_client text) returns void language sql security definer as $$
  update public.grant_strategy_briefs b set status = 'stale', stale_reason = 'The grant changed after the brief was built.'
  from public.grant_opportunities o where o.id = b.opportunity_id and o.source_id = p_grant and b.client_id = pg_temp.client(p_client) $$;

set local role authenticated;

-- ---------------------------------------------------------------- the counts, to an owner or admin of the client's agency

select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(pg_temp.counts('FA'),
  '{"grants": 1, "rules": 0, "reviews": 0, "rechecks": 0, "disposals": 0, "judgements": 0, "research_waiting": 0, "briefs_waiting": 1, "knowledge_waiting": 1,
    "programs_waiting": 0, "programs_flagged": 0, "candidates_waiting": 0}'::jsonb,
  'the owner gets every earlier count, one brief waiting at strategy_approval and the agency''s one document waiting for its licence check (Task 43b adds three counts, each 0 here)');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((pg_temp.counts('FA') ->> 'briefs_waiting')::int, 1, 'an admin counts the same brief: a stale one, one still in strategy work and one in an archived workspace are left out');
select is((pg_temp.counts('FA') ->> 'knowledge_waiting')::int, 1, 'and the same document: reviewed, excluded, replaced and shared ones are left out');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select pg_temp.counts('FA')$$, 'GR004', 'Only owners and admins can do this for grants.', 'staff do not read the counts');

-- ---------------------------------------------------------------- another agency counts its own

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((pg_temp.counts('FB') ->> 'briefs_waiting')::int, 1, 'agency B''s admin counts only agency B''s brief');
select is((pg_temp.counts('FB') ->> 'knowledge_waiting')::int, 1, 'and only agency B''s own document');
select throws_ok($$select pg_temp.counts('FA')$$, '42501', 'client not found', 'agency B''s admin does not reach agency A''s client');

-- ---------------------------------------------------------------- shared documents: the platform owner's to check

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
-- the shared documents seeded by the migrations wait too, so the shared one is counted by its difference
select set_config('rc.before', coalesce(pg_temp.counts('FP') ->> 'knowledge_waiting', ''), true);
select ok(nullif(current_setting('rc.before'), '')::int >= 1, 'the platform owner counts the shared documents waiting for a licence check');
select pg_temp.mark_reviewed('shared-unchecked');
select is((pg_temp.counts('FP') ->> 'knowledge_waiting')::int, nullif(current_setting('rc.before'), '')::int - 1, 'once the shared one is checked, it no longer counts');
select is((pg_temp.counts('FP') ->> 'briefs_waiting')::int, 0, 'the platform''s agency has no brief waiting');

-- ---------------------------------------------------------------- a brief that goes out of date leaves the count

select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.mark_stale('rc-1', 'FA');
select is((pg_temp.counts('FA') ->> 'briefs_waiting')::int, 0, 'a brief out of date waits for no approval');

reset role;

-- ---------------------------------------------------------------- who calls what
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.grant_review_counts(bigint)', 'execute')),
  array['authenticated'], 'the count keeps its grants');
select ok((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'grant_review_counts'), 'it runs as definer with an empty search path');

select * from finish();
rollback;
