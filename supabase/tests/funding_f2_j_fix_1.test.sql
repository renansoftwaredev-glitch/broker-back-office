begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

-- Self-contained: every agency goes inside this transaction, and comes back at the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-J fix round 1 (ruling EN944). (2) The photo IDs a file needs are the applicant's and each other owner's who signs (20% to 100%), of
-- the deal's company, else its contact's. (10) package_check's consent tasks close only on a grant it would honour: the deal's own contact's,
-- and a lender named by name only when the grant names no lender ids. Fixtures (superuser; rolled back): client K (funding), Acme Bakery LLC
-- with Dana (60%, the applicant), Luis (40%) and Ana (10%); lenders Harbor Capital and Summit Ridge; the deal "file", which names no company.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'K', 'funding', 'America/Chicago' from agencies;
insert into companies (client_id, name) select id, 'Acme Bakery LLC' from clients;
insert into contacts (client_id, company_id, first_name, custom)
  select c.id, co.id, v.f, v.custom::jsonb from clients c join companies co on co.client_id = c.id
  cross join (values ('Dana', '{"ownership_percent": 60}'), ('Luis', '{"ownership_percent": 40}'), ('Ana', '{"ownership_percent": 10}')) v (f, custom);
insert into authorization_texts (client_id, kind, title, body, body_sha256)
  select id, 'application', 'Send my application', 'body', sha256(convert_to('body', 'UTF8')) from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'new_application', 'New Application', 0, 'open' from pipelines;
insert into lenders (client_id, name, class, status) select c.id, v.n, 'mca', 'active' from clients c cross join (values ('Harbor Capital'), ('Summit Ridge')) v (n);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select c.id, p.id, s.id, k.id, 'file' from clients c join pipelines p on p.client_id = c.id join pipeline_stages s on s.pipeline_id = p.id
  join contacts k on k.client_id = c.id and k.first_name = 'Dana';
create temp table fx as
select (select id from clients) as k, (select id from contacts where first_name = 'Dana') as dana, (select id from contacts where first_name = 'Luis') as luis,
       (select id from lenders where name = 'Harbor Capital') as harbor, (select id from lenders where name = 'Summit Ridge') as summit,
       (select id from opportunities where name = 'file') as deal;
create function pg_temp.id_file() returns void language sql as $$
  insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k, dana, deal, 'identity', 'identity-' || (select count(*) + 1 from public.vault_documents) || '.pdf', 'application/pdf', 1, 'stored', 'staff', k || '/' || gen_random_uuid() from fx
$$;
create function pg_temp.held() returns boolean language sql stable as $$
  select 'owner_id' = any (private.funding_items_held((select k from fx), (select deal from fx)))
$$;

-- ---------------------------------------------------------------- (2) whose photo IDs a file needs

select is((select row(o.owners, o.ids)::text from fx, private.funding_owner_ids(k, deal) o), '(2,0)',
          'the applicant and Luis (40%) need a photo ID; Ana (10%) signs nothing and needs none; the deal''s contact''s company counts');
select pg_temp.id_file();
select is(pg_temp.held(), false, 'one photo ID of the two needed does not hold the item');
select pg_temp.id_file();
select is(pg_temp.held(), true, 'two photo IDs hold it: Ana''s is never waited for');

-- ---------------------------------------------------------------- (10) the consent tasks close only on a grant package_check honours

insert into tasks (client_id, contact_id, opportunity_id, title)
  select k, dana, deal, format('Get the client''s application authorization for %s, Merchant cash advance', n) from fx cross join (values ('Harbor Capital'), ('Summit Ridge')) v (n);
-- a grant naming Summit by id and Harbor by name: package_check reads its ids, so Harbor's name does not count
insert into authorizations (client_id, contact_id, opportunity_id, kind, status, text_id, text_sha256, scope, captured_at)
  select f.k, f.dana, f.deal, 'application', 'granted', t.id, t.body_sha256,
         jsonb_build_object('opportunity_id', f.deal, 'product', 'Merchant cash advance', 'lender_ids', jsonb_build_array(f.summit), 'lender_names', jsonb_build_array('Harbor Capital')),
         now()
  from fx f join authorization_texts t on t.client_id = f.k;
select is((select done_at is not null from tasks where title = 'Get the client''s application authorization for Summit Ridge, Merchant cash advance'), true,
          'the lender named by id closes its task');
select is((select done_at is null from tasks where title = 'Get the client''s application authorization for Harbor Capital, Merchant cash advance'), true,
          'a name in a grant that names lender ids does not close a task');
-- another contact's grant (Luis's, by name only) is not the deal contact's: package_check never reads it
insert into authorizations (client_id, contact_id, opportunity_id, kind, status, text_id, text_sha256, scope, captured_at)
  select f.k, f.luis, f.deal, 'application', 'granted', t.id, t.body_sha256,
         jsonb_build_object('opportunity_id', f.deal, 'product', 'Merchant cash advance', 'lender_names', jsonb_build_array('Harbor Capital')), now()
  from fx f join authorization_texts t on t.client_id = f.k;
select is((select done_at is null from tasks where title = 'Get the client''s application authorization for Harbor Capital, Merchant cash advance'), true,
          'another contact''s grant closes nothing');
-- Dana's grant naming Harbor by name only closes it
insert into authorizations (client_id, contact_id, opportunity_id, kind, status, text_id, text_sha256, scope, captured_at)
  select f.k, f.dana, f.deal, 'application', 'granted', t.id, t.body_sha256,
         jsonb_build_object('opportunity_id', f.deal, 'product', 'Merchant cash advance', 'lender_names', jsonb_build_array('Harbor Capital')), now()
  from fx f join authorization_texts t on t.client_id = f.k;
select is((select done_at is not null from tasks where title = 'Get the client''s application authorization for Harbor Capital, Merchant cash advance'), true,
          'the deal contact''s grant by name, with no ids, closes it');

select * from finish();
rollback;
