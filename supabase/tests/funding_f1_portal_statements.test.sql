begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2h, C470 (ruling EN744; funding spec §13.2's closing line, §13.5; task-f1-10-report.md bar (c); task-f1-10-review.md concern 1):
-- link_portal_view gives `statements`: the first and last month its read statements cover (the newest 3 end months, as the numbers are
-- worked out over them) and when the figures were confirmed, only while all six numbers are confirmed since the deal's newest read was
-- saved or discarded (Funding HQ's rule, figuresWaitingFrom), so the portal never says the team confirmed figures staff see waiting.
-- "Held" facts only: months and a date, never a number. Null with no read statement, or once the deal is no longer the link contact's.
-- Fixtures (superuser; rolled back at the end): client A (funding); one deal and link per contact, named for its case.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into contacts (client_id, first_name, email)
  select c.id, v.d, lower(v.d) || '@example.test' from clients c, (values ('None'), ('Read'), ('Discard'), ('Moved'), ('Other')) v (d);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, k.first_name from pipeline_stages s join contacts k on k.client_id = s.client_id where k.first_name <> 'Other';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || o.name, 'UTF8')), now() + interval '14 days', now() from opportunities o;

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients $$;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.view(p_name text) returns jsonb language sql stable as $$
  select public.link_portal_view(pg_temp.a(), sha256(convert_to('own-' || p_name, 'UTF8'))) -> 'statements'
$$;
-- a statement staff stored on the deal and its read, saved p_ago before now ending in the month p_back months back (or queued: no period)
create function pg_temp.read(p_deal text, p_status text, p_ago interval, p_back int default null) returns bigint language plpgsql as $$
declare
  v_doc bigint;
  v_read bigint;
begin
  insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select o.client_id, o.contact_id, o.id, 'bank_statement', 'statement-' || (select count(*) + 1 from public.vault_documents) || '.pdf', 'application/pdf', 100,
         'stored', 'staff', o.client_id || '/' || gen_random_uuid()
  from public.opportunities o where o.name = p_deal returning id into v_doc;
  insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, read_at, discarded_at)
  -- a discarded read was read before (3 hours ago here) and discarded p_ago before now
  select d.client_id, d.opportunity_id, d.id, p_status, case p_status when 'read' then now() - p_ago when 'discarded' then now() - interval '3 hours' end,
         case when p_status = 'discarded' then now() - p_ago end
  from public.vault_documents d where d.id = v_doc returning id into v_read;
  if p_back is not null then
    insert into public.statement_periods (client_id, read_id, opportunity_id, period_start, period_end)
    select r.client_id, r.id, r.opportunity_id, m, (m + interval '1 month' - interval '1 day')::date
    from public.statement_reads r, (select (date_trunc('month', now()) - p_back * interval '1 month')::date as m) x where r.id = v_read;
  end if;
  return v_read;
end $$;
-- the six numbers (or the first p_count), confirmed p_ago before now
create function pg_temp.confirm(p_deal text, p_ago interval, p_count int default 6) returns void language sql as $$
  insert into public.statement_figures (client_id, opportunity_id, key, value, corrected, confirmed_at)
  select o.client_id, o.id, k, 1, false, now() - p_ago
  from public.opportunities o, unnest((array['avg_monthly_deposits', 'lowest_monthly_deposits', 'avg_daily_balance', 'nsfs_90d', 'negative_days_90d', 'positions'])[1:p_count]) k
  where o.name = p_deal
  on conflict (client_id, opportunity_id, key) do update set confirmed_at = excluded.confirmed_at
$$;
create function pg_temp.month(p_back int) returns text language sql stable as $$ select to_char(date_trunc('month', now()) - p_back * interval '1 month', 'YYYY-MM') $$;

select is(pg_temp.view('None'), 'null'::jsonb, 'no read statement: no statements line');

-- Read: four months read 3 hours ago and one file still waiting to be read
select pg_temp.read('Read', 'read', interval '3 hours', n) from generate_series(1, 4) n;
select pg_temp.read('Read', 'queued', interval '0');
select is(pg_temp.view('Read'), jsonb_build_object('months', jsonb_build_array(pg_temp.month(3), pg_temp.month(2), pg_temp.month(1)), -- fix round 1 (M3)
                                                   'first_month', pg_temp.month(3), 'last_month', pg_temp.month(1), 'confirmed_at', null),
  'the months the newest 3 statement months span, and no confirmation yet');
select pg_temp.confirm('Read', interval '2 hours', 5);
select is(pg_temp.view('Read') -> 'confirmed_at', 'null'::jsonb, 'five of the six numbers confirmed: still no confirmation date');
select pg_temp.confirm('Read', interval '1 hour', 6);
select is((pg_temp.view('Read') ->> 'confirmed_at')::timestamptz, now() - interval '1 hour', 'all six confirmed since the newest read: the newest confirmation''s time');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.view('Read')) k), array['confirmed_at', 'first_month', 'last_month', 'months'],
  'months and a date only: no number, page, file or flag');
select pg_temp.read('Read', 'read', interval '30 minutes', 1);
select is(pg_temp.view('Read') -> 'confirmed_at', 'null'::jsonb, 'a statement read after the confirmations: the numbers wait again, so no date (Funding HQ''s rule)');

-- Discard: three months, all six confirmed after them, then a read discarded after the confirmations
select pg_temp.read('Discard', 'read', interval '3 hours', n) from generate_series(1, 3) n;
select pg_temp.confirm('Discard', interval '2 hours');
select is(pg_temp.view('Discard') -> 'confirmed_at' is not null and pg_temp.view('Discard') -> 'confirmed_at' <> 'null'::jsonb, true, 'Discard: confirmed');
select pg_temp.read('Discard', 'discarded', interval '1 hour', 0); -- its month, this one, would be the newest if it counted
select is(pg_temp.view('Discard'), jsonb_build_object('months', jsonb_build_array(pg_temp.month(3), pg_temp.month(2), pg_temp.month(1)),
                                                      'first_month', pg_temp.month(3), 'last_month', pg_temp.month(1), 'confirmed_at', null),
  'a read discarded after the confirmations: no date; a discarded read''s months are not counted');

-- Moved: the deal moved to another contact after the link was made
select pg_temp.read('Moved', 'read', interval '3 hours', n) from generate_series(1, 3) n;
update opportunities set contact_id = (select id from contacts where first_name = 'Other') where name = 'Moved';
select is(pg_temp.view('Moved'), 'null'::jsonb, 'a link whose deal is no longer its contact''s reads no statements line');

select * from finish();
rollback;
