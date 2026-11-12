begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(14);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task QF-4 (QA-2 SC1, SC3): Deals at volume. Each board column's count and value come from SQL over every deal of the pipeline
-- (pipeline_stage_totals, one group by stage), and each column shows its newest cards, 20 at a time, older ones by keyset on the id
-- (pipeline_board_cards). Fixtures (superuser; rolled back at the end): M = staff of agency 1 on client A, whose pipeline "sales" has four
-- stages and 1,500 deals (past the old 500 limit), 2 of them with a contact; M2 = owner of agency 2 with client C (one deal).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name) select id, case name when 'agency-1' then 'A' else 'C' end from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '11111111-1111-1111-1111-111111111111' from clients where name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.k, v.k, v.kind, v.pos from pipelines p,
  (values ('new', 'open', 0), ('quoted', 'open', 1), ('won', 'won', 2), ('lost', 'lost', 3)) v (k, kind, pos);
set local engine.bulk = on;
insert into opportunities (client_id, pipeline_id, stage_id, name, value_cents, status)
  select s.client_id, s.pipeline_id, s.id, 'Deal ' || g, g * 100, s.kind
  from generate_series(1, 1500) g
  join pipeline_stages s on s.client_id = (select id from clients where name = 'A') and s.position = g % 4;
insert into opportunities (client_id, pipeline_id, stage_id, name, value_cents)
  select s.client_id, s.pipeline_id, s.id, 'Secret', 5 from pipeline_stages s where s.client_id = (select id from clients where name = 'C') and s.key = 'new';
insert into contacts (client_id, first_name, last_name, email) select id, 'Ann', 'Lee', 'ann@example.com' from clients where name = 'A';
update opportunities set contact_id = (select id from contacts where first_name = 'Ann')
  where id in (select max(id) from opportunities where client_id = (select id from clients where name = 'A'));
set local engine.bulk = off;
create temp table fx as
  select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
         (select p.id from pipelines p join clients c on c.id = p.client_id where c.name = 'A') as p,
         (select p.id from pipelines p join clients c on c.id = p.client_id where c.name = 'C') as pc,
         (select s.id from pipeline_stages s join clients c on c.id = s.client_id where c.name = 'A' and s.key = 'new') as s_new;
create temp table truth as
  select stage_id, count(*) as deals, sum(value_cents) as value_cents from opportunities where client_id = (select a from fx) group by stage_id;
grant select on fx, truth to authenticated;

-- ---------------------------------------------------------------- member M (agency 1, MFA done)
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "session_id": "11111111-1111-1111-1111-111111111111", "aal": "aal2"}';
set local role authenticated;

select is((select count(*) from truth), 4::bigint, 'the fixture: 1,500 deals over four stages');
select set_eq($$select stage_id, deals, value_cents from pipeline_stage_totals((select a from fx), (select p from fx))$$,
  $$select stage_id, deals, value_cents from truth$$, 'each stage''s count and value cover every deal of the pipeline, not the newest 500');
select is((select sum(deals) from pipeline_stage_totals((select a from fx), (select p from fx))), 1500::numeric, 'all 1,500 deals are counted');

select is((select count(*) from pipeline_board_cards((select a from fx), (select p from fx))), 80::bigint, 'the board reads 20 cards per column');
select is((select array_agg(id) from pipeline_board_cards((select a from fx), (select p from fx)) where stage_id = (select s_new from fx)),
  (select (array_agg(id order by id desc))[1:20] from opportunities where stage_id = (select s_new from fx)), 'each column''s newest 20, newest first');
select is(
  (select array_agg(id) from pipeline_board_cards((select a from fx), (select p from fx), (select s_new from fx),
     (select min(id) from pipeline_board_cards((select a from fx), (select p from fx)) where stage_id = (select s_new from fx)))),
  (select (array_agg(id order by id desc))[21:40] from opportunities where stage_id = (select s_new from fx)),
  'Show more: the next 20 of one column, older than the last card shown (keyset on the id)');
select is(
  (select array_agg(id) from pipeline_board_cards((select a from fx), (select p from fx), (select s_new from fx),
     (select (array_agg(id order by id desc))[361] from opportunities where stage_id = (select s_new from fx)))),
  (select (array_agg(id order by id desc))[362:375] from opportunities where stage_id = (select s_new from fx)),
  'the last page of a column reaches its oldest deal');
select is((select first_name || ' ' || last_name from pipeline_board_cards((select a from fx), (select p from fx)) where contact_id is not null),
  'Ann Lee', 'a card carries its contact''s name');
select is((select count(*) from pipeline_board_cards((select a from fx), (select p from fx), null, null, 1000)), 400::bigint, 'at most 100 cards per column in one read');

-- tenant isolation: another agency's pipeline shows nothing, its totals included
select is((select count(*) from pipeline_board_cards((select c from fx), (select pc from fx))), 0::bigint, 'another agency''s board reads nothing');
select is((select count(*) from pipeline_stage_totals((select c from fx), (select pc from fx))), 0::bigint, 'nor its totals');

-- ---------------------------------------------------------------- catalog
reset role;
select is(
  (select array_agg(has_function_privilege(r.role, f.sig, 'execute') order by f.sig, r.role)
   from (values ('anon'), ('authenticated')) r (role),
        (values ('public.pipeline_stage_totals(bigint, bigint)'), ('public.pipeline_board_cards(bigint, bigint, bigint, bigint, int)')) f (sig)),
  array[false, true, false, true], 'both run for members only, never anon');
select is((select count(*) from pg_proc where proname in ('pipeline_stage_totals', 'pipeline_board_cards') and not prosecdef and proconfig @> array['search_path=""']),
  2::bigint, 'both are security invoker (row-level security applies) with an empty search_path');
-- QF-4 fix round 1 (Minor 8): the deals list pages a pipeline newest first by id (keyset), straight from an index
select is((select indexdef from pg_indexes where indexname = 'opportunities_pipeline_newest_idx'),
  'CREATE INDEX opportunities_pipeline_newest_idx ON public.opportunities USING btree (pipeline_id, id DESC)', 'the deals list''s order has its index');

select * from finish();
rollback;
