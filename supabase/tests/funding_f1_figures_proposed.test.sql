begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(8);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2h, C471 (ruling EN744; funding spec §16.4; F1-6b M2's remainder, task-f1-10-report.md): statement_figures keeps the proposal each
-- confirmation was made against (`proposed`, the server's p_proposed at confirm time; null when no number was proposed), so the deal page
-- says "Changed" only when a later read truly differs. It is read as the other columns are: by the deal page's members with the vault
-- grant (G1), never by others.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan: the lender hub), deal Ask. S = staff on A without the
-- vault grant; G = staff on A with it.
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select a.id, v.u::uuid, 'staff' from agencies a,
  (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u);
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, v.u::uuid from clients c,
  (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u);
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'vault' from clients;
insert into contacts (client_id, first_name) select id, 'Dana' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'new_application', 'New Application', 10, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name) select s.client_id, s.pipeline_id, s.id, k.id, 'Ask' from pipeline_stages s, contacts k;

create temp table fx as select (select id from opportunities) as ask;
grant select on fx to authenticated;
create function pg_temp.as_user(p_user text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on all functions in schema pg_temp to authenticated;

select is((select format_type(a.atttypid, a.atttypmod) || ' ' || not a.attnotnull from pg_attribute a
           where a.attrelid = 'public.statement_figures'::regclass and a.attname = 'proposed' and not a.attisdropped),
  'bigint true', 'statement_figures.proposed is a bigint, null when no number was proposed');

select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select lives_ok($$select public.statement_figure_confirm(ask, 'avg_monthly_deposits', 8640000, 8640000, false, null, clock_timestamp()) from fx$$,
  'G confirms the proposed revenue');
select lives_ok($$select public.statement_figure_confirm(ask, 'nsfs_90d', 4, 2, true, 'Two more on page 3', clock_timestamp()) from fx$$,
  'G corrects the NSFs: the proposal was 2');
select lives_ok($$select public.statement_figure_confirm(ask, 'positions', 1, null, true, null, clock_timestamp()) from fx$$,
  'G types the open positions where no number was proposed');
select is((select string_agg(f.key || ':' || f.value || ':' || coalesce(f.proposed::text, 'none') || ':' || f.corrected, ',' order by f.key) from statement_figures f),
  'avg_monthly_deposits:8640000:8640000:false,nsfs_90d:4:2:true,positions:1:none:true',
  'each confirmation keeps the proposal it was made against; G reads it');
select lives_ok($$select public.statement_figure_confirm(ask, 'avg_monthly_deposits', 8640000, 8700000, true, null, clock_timestamp()) from fx$$,
  'a later read proposes 8,700,000 and G keeps 8,640,000');
select is((select f.proposed from statement_figures f where f.key = 'avg_monthly_deposits'), 8700000::bigint,
  'confirming again keeps the newer proposal, the one this confirmation was made against');
reset role;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*) from statement_figures), 0::bigint, 'S, without the vault grant, reads no confirmation and no proposal (G1)');
reset role;

select * from finish();
rollback;
