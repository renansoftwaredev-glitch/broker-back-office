begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2h, C465 (ruling EN746; funding spec §14.1; task-f1-2g-review.md choice 2): the bank statements item asks for the last 3 months,
-- so the deal's vault holds it only when its read statements cover the latest 3: the 3 calendar months before the current one on the
-- client's calendar (private.client_today), each by the month its statement period ends in. Old statements hold nothing, and a file not
-- read yet counts no month (it counts once read). Months below are counted back from the client's month: m(1) is the month before it.
-- Fixtures (superuser; rolled back at the end): client A (funding, America/Chicago); one deal per contact, named for its case.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into contacts (client_id, first_name, email)
  select c.id, v.d, lower(v.d) || '@example.test' from clients c,
  (values ('Latest'), ('OneFile'), ('Old'), ('Unread'), ('Mixed'), ('ThisMonth'), ('Gap'), ('Edge')) v (d);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, k.first_name from pipeline_stages s join contacts k on k.client_id = s.client_id;

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients $$;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.held(p_deal text) returns boolean language sql stable as $$
  select 'bank_statements' = any (private.funding_items_held(pg_temp.a(), pg_temp.deal(p_deal)))
$$;
-- the first day of the month p_back months before the client's month
create function pg_temp.m(p_back int) returns date language sql stable as $$
  select (date_trunc('month', private.client_today(pg_temp.a())) - p_back * interval '1 month')::date
$$;
-- a statement staff stored on the deal
create function pg_temp.file(p_deal text) returns bigint language sql as $$
  insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select o.client_id, o.contact_id, o.id, 'bank_statement', 'statement-' || (select count(*) + 1 from public.vault_documents) || '.pdf', 'application/pdf', 100,
         'stored', 'staff', o.client_id || '/' || gen_random_uuid()
  from public.opportunities o where o.name = p_deal
  returning id
$$;
-- a read of a file: saved ('read', one statement period ending in each month given) or not yet ('queued')
create function pg_temp.read(p_doc bigint, p_status text, p_months date[] default '{}') returns bigint language plpgsql as $$
declare
  v_read bigint;
begin
  insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, read_at)
  select d.client_id, d.opportunity_id, d.id, p_status, case when p_status = 'read' then now() end from public.vault_documents d where d.id = p_doc
  returning id into v_read;
  insert into public.statement_periods (client_id, read_id, opportunity_id, period_start, period_end)
  select d.client_id, v_read, d.opportunity_id, m, (m + interval '1 month' - interval '1 day')::date from public.vault_documents d, unnest(p_months) m where d.id = p_doc;
  return v_read;
end $$;

select pg_temp.read(pg_temp.file('Latest'), 'read', array[pg_temp.m(n)]) from generate_series(1, 3) n;
select pg_temp.read(pg_temp.file('OneFile'), 'read', array[pg_temp.m(3), pg_temp.m(2), pg_temp.m(1)]);
select pg_temp.read(pg_temp.file('Old'), 'read', array[pg_temp.m(n)]) from generate_series(4, 6) n;
select pg_temp.file('Unread') from generate_series(1, 3);
select pg_temp.read(pg_temp.file('Mixed'), 'read', array[pg_temp.m(n)]) from generate_series(1, 2) n;
create temp table queued as select pg_temp.read(pg_temp.file('Mixed'), 'queued') as id;
select pg_temp.read(pg_temp.file('ThisMonth'), 'read', array[pg_temp.m(n)]) from generate_series(0, 2) n;
select pg_temp.read(pg_temp.file('Gap'), 'read', array[pg_temp.m(n)]) from (values (1), (3), (4)) v (n);

select is(array[pg_temp.held('Latest'), pg_temp.held('OneFile')], array[true, true],
  'three read statements for the 3 months before the client''s month hold the item, in three files or in one');
select is(pg_temp.held('Old'), false, 'three read statements of older months hold nothing: the item asks for the latest 3');
select is(pg_temp.held('Unread'), false, 'three statements not read yet count no month');
select is(pg_temp.held('Mixed'), false, 'two months read and a file not read yet: not held');
update statement_reads set status = 'read', read_at = now() where id = (select id from queued);
insert into statement_periods (client_id, read_id, opportunity_id, period_start, period_end)
  select r.client_id, r.id, r.opportunity_id, pg_temp.m(3), (pg_temp.m(3) + interval '1 month' - interval '1 day')::date from statement_reads r where r.id = (select id from queued);
select is(pg_temp.held('Mixed'), true, '... held once that file is read and covers the third month');
select is(pg_temp.held('ThisMonth'), false, 'the current month, and the two before it: not held (the third month back is missing)');
select is(pg_temp.held('Gap'), false, 'a month missing among the latest 3, though three months are read: not held');

-- The latest 3 move with the client's calendar (private.client_today, whose zone C469's file checks): the helper answers a fixed day, so a
-- month's edge is tested whatever the hour of the run. Rolled back with the file.
select pg_temp.read(pg_temp.file('Edge'), 'read', array[v.m]::date[]) from (values (date '2026-12-01'), (date '2027-01-01'), (date '2027-02-01')) v (m);
create or replace function private.client_today(p_client_id bigint) returns date language sql stable set search_path = '' as $$ select date '2027-03-01' $$;
select is(pg_temp.held('Edge'), true, 'on Mar 1, 2027 statements for December to February hold the item');
create or replace function private.client_today(p_client_id bigint) returns date language sql stable set search_path = '' as $$ select date '2027-02-28' $$;
select is(pg_temp.held('Edge'), false, 'on Feb 28, 2027 they do not: the item asks November to January, and November is missing');
create or replace function private.client_today(p_client_id bigint) returns date language sql stable set search_path = '' as $$ select date '2027-04-01' $$;
select is(pg_temp.held('Edge'), false, 'on Apr 1, 2027 they no longer do: March is missing');

select * from finish();
rollback;
