begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(7);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 42b (gate-3c-review.md I-1; 20261124000136_grants_gate_fix_two.sql): a brief claim's needs takes 'agency', the agency's own work,
-- and only code's missing-evidence claim may be one. grant_brief_save writes each claim's needs as given into this table, so the check holds
-- for the save too. Fixtures (superuser; rolled back): agency A, its funding client FA with one workspace, one live grant, an application at
-- strategy_in_progress and its ready brief.

insert into agencies (name) values ('agency-a');
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into companies (client_id, name) select id, 'K1' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'g-agency', 'live', 'https://api.grants.gov', 'Grant g-agency', 'https://grants.gov/search-results-detail/g-agency', 'posted', 'h-agency');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'strategy_in_progress', 'needs_verification' from grant_workspaces w, grant_opportunities o;
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'ready', repeat('b', 64), now(), 'investigate'
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id where o.source_id = 'g-agency';
-- this file's brief only: rows other files or runs left behind are never read
create function pg_temp.brief() returns bigint language sql as $$
  select b.id from public.grant_strategy_briefs b join public.grant_opportunities o on o.id = b.opportunity_id where o.source_id = 'g-agency' $$;

create function pg_temp.claim(p_position int, p_section text, p_type text, p_origin text, p_needs text) returns void language sql as $$
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needed_other, needs)
  select b.client_id, b.workspace_id, b.id, p_section, p_position, p_type, 'A source document is past its check date; see the document cited.', p_origin,
         case when p_type = 'missing_evidence' then 'A fresh read of the cited document' end, p_needs
  from public.grant_strategy_briefs b where b.id = pg_temp.brief()
$$;

select lives_ok($$select pg_temp.claim(0, 'risks', 'missing_evidence', 'code', 'agency')$$, 'a code risk of missing evidence is the agency''s work');
select lives_ok($$select pg_temp.claim(0, 'missing_evidence', 'missing_evidence', 'code', 'agency')$$, '... and so is a code missing item (a person''s check of a rule)');
select is((select array_agg(needs order by id) from grant_brief_claims where brief_id = pg_temp.brief()), array['agency', 'agency'], 'needs agency is stored as given');
select throws_ok($$select pg_temp.claim(1, 'risks', 'missing_evidence', 'model', 'agency')$$, '23514', 'new row for relation "grant_brief_claims" violates check constraint "grant_brief_claims_agency_check"',
  'a model''s claim never takes itself off the client''s list');
select throws_ok($$select pg_temp.claim(1, 'risks', 'missing_evidence', 'staff', 'agency')$$, '23514', 'new row for relation "grant_brief_claims" violates check constraint "grant_brief_claims_agency_check"', 'nor a person''s');
select throws_ok($$select pg_temp.claim(1, 'risks', 'reasonable_analysis', 'code', 'agency')$$, '23514', 'new row for relation "grant_brief_claims" violates check constraint "grant_brief_claims_agency_check"', 'only a missing item is one');
select throws_ok($$select pg_temp.claim(1, 'risks', 'missing_evidence', 'code', 'staff')$$, '23514', 'new row for relation "grant_brief_claims" violates check constraint "grant_brief_claims_needs_check"', 'needs is still a closed list');

select * from finish();
rollback;
