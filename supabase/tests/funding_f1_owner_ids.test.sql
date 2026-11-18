begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2h, C466 (ruling EN746; funding spec §14.1; task-f1-2g-review.md choice 3): "A photo ID for each owner" is held only with one
-- photo ID per owner: F2-J fix round 1 (ruling EN944, 2) made them the applicant (the deal's contact) and the company's other contacts who
-- sign (private.owner_signs; the twin's unit test holds this file's literal to tests/fixtures/funding/owner-sign-shares.json). A two-owner
-- deal with one ID still asks for the second.
-- Fixtures (superuser; rolled back at the end): client A (funding). Each deal is named for its case; IDs are staff's, stored on the deal.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients $$;
create function pg_temp.company(p_name text) returns bigint language sql as $$
  insert into public.companies (client_id, name) values (pg_temp.a(), p_name) returning id
$$;
create function pg_temp.person(p_name text, p_company bigint, p_custom jsonb default '{}') returns bigint language sql as $$
  insert into public.contacts (client_id, first_name, email, company_id, custom) values (pg_temp.a(), p_name, lower(p_name) || '@example.test', p_company, p_custom) returning id
$$;
create function pg_temp.deal(p_name text, p_contact bigint) returns bigint language sql as $$
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, p_contact, p_name from public.pipeline_stages s returning id
$$;
create function pg_temp.id_file(p_deal text) returns void language sql as $$
  insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select o.client_id, o.contact_id, o.id, 'identity', 'id-' || (select count(*) + 1 from public.vault_documents) || '.pdf', 'application/pdf', 100, 'stored', 'staff',
         o.client_id || '/' || gen_random_uuid()
  from public.opportunities o where o.name = p_deal
$$;
create function pg_temp.held(p_deal text) returns boolean language sql stable as $$
  select 'owner_id' = any (private.funding_items_held(pg_temp.a(), (select id from public.opportunities where name = p_deal)))
$$;

-- the owner-sign shares
-- (F2-J fix round 1, EN944 (2): a photo ID is needed of each owner who signs, tests/fixtures/funding/owner-sign-shares.json)
create temp table shares as select * from (values
  (1, '{"ownership_percent": 40}', true),
  (2, '{"ownership_percent": 20}', true),
  (3, '{"ownership_percent": 20.0}', true),
  (4, '{"ownership_percent": 100}', true),
  (5, '{"ownership_percent": 19}', false),
  (6, '{"ownership_percent": 20.5}', false),
  (7, '{"ownership_percent": 101}', false),
  (8, '{"ownership_percent": 0}', false),
  (9, '{"ownership_percent": "40"}', false),
  (10, '{"ownership_percent": null}', false),
  (11, '{}', false)
) v (n, custom, signs);

-- one deal per share case: the applicant and one other contact of the company, with that custom; one photo ID on the deal
select pg_temp.deal('Share' || s.n, pg_temp.person('Applicant' || s.n, c.id)), pg_temp.person('Other' || s.n, c.id, s.custom::jsonb)
from shares s cross join lateral (select pg_temp.company('Co' || s.n) as id) c;
select pg_temp.id_file('Share' || n) from shares;
select is(array(select pg_temp.held('Share' || n) from shares order by n), array(select not signs from shares order by n),
  'one photo ID holds the item only when the company''s other contact does not sign; a whole share from 20 to 100 signs, as private.owner_signs reads it');

-- Two: the applicant and a 50% co-owner
select pg_temp.deal('Two', pg_temp.person('Dana', pg_temp.company('Two Co')));
select pg_temp.person('Sam', (select company_id from contacts where first_name = 'Dana'), '{"ownership_percent": 50}');
select pg_temp.id_file('Two');
select is(pg_temp.held('Two'), false, 'a two-owner deal with one photo ID still asks for the second');
select pg_temp.id_file('Two');
select is(pg_temp.held('Two'), true, '... and holds the item with two');

-- Solo: an applicant with no company; Elsewhere: a contact with a share in another company does not count; NoContact: a deal with no contact
select pg_temp.deal('Solo', pg_temp.person('Solo', null));
select pg_temp.id_file('Solo');
select is(pg_temp.held('Solo'), true, 'an applicant with no company is the one owner: one photo ID holds the item');
select pg_temp.deal('Elsewhere', pg_temp.person('Elle', pg_temp.company('Elle Co')));
select pg_temp.person('Stranger', pg_temp.company('Other Co'), '{"ownership_percent": 50}');
select pg_temp.id_file('Elsewhere');
select is(pg_temp.held('Elsewhere'), true, 'a share in another company makes no owner of this deal''s');
select pg_temp.deal('NoContact', null);
select pg_temp.id_file('NoContact');
select is(pg_temp.held('NoContact'), true, 'a deal with no contact needs one photo ID');

select * from finish();
rollback;
