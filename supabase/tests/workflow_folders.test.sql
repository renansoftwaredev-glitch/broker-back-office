begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(39);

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

-- Task 97 (EN206): workflow folders as records. Fixtures (superuser; rolled back at the end): M = owner of agency 1, D = admin of agency 1,
-- S = staff of agency 1 assigned to A; M2 = owner of agency 2 (client B). Clients back-dated one day. Folders: Leads and Sales of A, Leads of
-- B. Workflows of A: wa, wb (in Leads), wc (in Sales), wd (in none); of B: wx (in Leads).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (ag, u, r)
    on v.ag = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select id, case name when 'agency-1' then 'A' else 'B' end, 'America/Chicago', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

insert into workflow_folders (client_id, name) select id, 'Leads' from clients;
insert into workflow_folders (client_id, name) select id, 'Sales' from clients where name = 'A';
create function pg_temp.wf(p_client text, p_name text, p_folder text) returns bigint language sql as $$
  insert into workflows (client_id, name, draft, folder_id)
  select c.id, p_name, '{"schema": 1, "triggers": [], "settings": {"subject": "contact"}, "goals": [], "nodes": []}',
    (select f.id from workflow_folders f where f.client_id = c.id and f.name = p_folder)
  from clients c where c.name = p_client
  returning id;
$$;
create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
  pg_temp.wf('A', 'wa', 'Leads') as wa, pg_temp.wf('A', 'wb', 'Leads') as wb, pg_temp.wf('A', 'wc', 'Sales') as wc,
  pg_temp.wf('A', 'wd', null) as wd, pg_temp.wf('B', 'wx', 'Leads') as wx;
grant select on fx to authenticated;
create function pg_temp.folder(p_client bigint, p_name text) returns bigint language sql as $$
  select id from workflow_folders where client_id = p_client and name = p_name order by parent_id nulls first limit 1
$$;
grant execute on function pg_temp.folder(bigint, text) to authenticated;

-- ---------------------------------------------------------------- Task 92-10a
-- C65: the label before folders is gone, with the function that made folders from it
select hasnt_column('public', 'workflows', 'folder', 'the old folder label is dropped');
select hasnt_function('private', 'workflow_folders_from_labels', 'and the function that read it once');
-- C61: a delete row-locks the folder and its subfolders before it takes the client's folder lock, the order a move takes them (its row,
-- then the lock in workflow_folders_check), so the two never deadlock (40P01). Two sessions reach the race (the probe in
-- task-92-10a-report.md); one session checks the order.
select ok((select position('for no key update' in d) between 1 and position('pg_advisory_xact_lock' in d)
           from (select pg_get_functiondef('public.workflow_folder_delete(bigint)'::regprocedure) as d) x),
  'a folder delete locks the rows before the client lock');
-- fix round 1 (M1): then it locks the folder fully, so a workflow moving into it waits for the delete instead of losing its place
select ok((select position('for update' in d) > position('pg_advisory_xact_lock' in d) and position('pg_advisory_xact_lock' in d) > 0
           from (select pg_get_functiondef('public.workflow_folder_delete(bigint)'::regprocedure) as d) x),
  'and then locks the folder fully');
-- ids read here as superuser, for the checks across clients below
alter table fx add column bfolder bigint, add column asales bigint;
update fx set bfolder = (select folder_id from workflows where id = fx.wx), asales = pg_temp.folder(fx.a, 'Sales');

-- ---------------------------------------------------------------- staff S: reads folders, moves workflows, manages no folder
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select string_agg(name, ',' order by name) from workflow_folders), 'Leads,Sales', 'staff see their client''s folders only');
select throws_ok($$insert into workflow_folders (client_id, name) values ((select a from fx), 'Mine')$$, '42501', null, 'staff cannot create a folder');
select is_empty($$update workflow_folders set name = 'Renamed' returning id$$, 'nor rename one');
select throws_ok($$select workflow_folder_delete(pg_temp.folder((select a from fx), 'Sales'))$$, 'CR007', null, 'nor delete one');
select throws_ok($$delete from workflow_folders$$, '42501', null, 'no member deletes a folder row directly');
-- whoever may edit a workflow moves it: the folder and nothing else (no version, the draft and its stamp stay)
reset role;
create temp table before as select id, updated_at, draft, (select count(*) from workflow_versions v where v.workflow_id = w.id) as versions from workflows w;
grant select on before to authenticated;
set local role authenticated;
select results_eq($$update workflows set folder_id = pg_temp.folder((select a from fx), 'Sales') where id = (select wd from fx) returning name$$,
  $$values ('wd'::text)$$, 'staff move a workflow into a folder');
select is((select row(w.updated_at = b.updated_at, w.draft = b.draft, (select count(*) from workflow_versions v where v.workflow_id = w.id) = b.versions)::text
           from workflows w join before b on b.id = w.id where w.id = (select wd from fx)),
  '(t,t,t)', 'moving makes no version and leaves the draft and its stamp');
select throws_ok($$update workflows set folder_id = (select bfolder from fx) where id = (select wd from fx)$$,
  '23503', null, 'a workflow never goes into another client''s folder');

-- ---------------------------------------------------------------- an owner without MFA
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select throws_ok($$insert into workflow_folders (client_id, name) values ((select a from fx), 'NoMfa')$$, '42501', null, 'an owner without MFA cannot create a folder');

-- ---------------------------------------------------------------- admin D: create, rename, nest, move
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select lives_ok($$insert into workflow_folders (client_id, name) values ((select a from fx), 'Empty')$$, 'an admin creates an empty folder');
select throws_ok($$insert into workflow_folders (client_id, name) values ((select a from fx), 'leads')$$, '23505', null,
  'two folders at one level never share a name, whatever the case');
select throws_ok($$insert into workflow_folders (client_id, name) values ((select a from fx), ' Padded')$$, '23514', null, 'a name has no space at either end');
select throws_ok($$insert into workflow_folders (client_id, name) values ((select a from fx), repeat('x', 61))$$, '23514', null, 'a name is 60 characters at most');
select lives_ok($$insert into workflow_folders (client_id, parent_id, name) values ((select a from fx), pg_temp.folder((select a from fx), 'Leads'), 'Facebook ads')$$,
  'a subfolder');
select lives_ok($$insert into workflow_folders (client_id, parent_id, name) values ((select a from fx), pg_temp.folder((select a from fx), 'Leads'), 'Sales')$$,
  'a subfolder may share a name with a folder at another level');
select lives_ok($$insert into workflow_folders (client_id, parent_id, name) values ((select a from fx), pg_temp.folder((select a from fx), 'Facebook ads'), 'Spring promo')$$,
  'a third level');
select throws_ok($$insert into workflow_folders (client_id, parent_id, name) values ((select a from fx), pg_temp.folder((select a from fx), 'Spring promo'), 'Too deep')$$,
  'WF010', null, 'never a fourth level');
select throws_ok($$update workflow_folders set parent_id = pg_temp.folder((select a from fx), 'Empty') where id = pg_temp.folder((select a from fx), 'Leads')$$,
  'WF010', null, 'a folder with two levels below it cannot move under another');
select throws_ok($$update workflow_folders set parent_id = pg_temp.folder((select a from fx), 'Spring promo') where id = pg_temp.folder((select a from fx), 'Facebook ads')$$,
  'WF011', null, 'a folder never goes inside one of its own subfolders');
select throws_ok($$update workflow_folders set parent_id = id where id = pg_temp.folder((select a from fx), 'Empty')$$, 'WF011', null, 'nor inside itself');
select results_eq($$update workflow_folders set parent_id = pg_temp.folder((select a from fx), 'Sales'), name = 'Old leads' where id = pg_temp.folder((select a from fx), 'Empty') returning name$$,
  $$values ('Old leads'::text)$$, 'an admin renames a folder and moves it under another');
select throws_ok($$update workflow_folders set parent_id = (select id from workflow_folders where name = 'Old leads') where id = pg_temp.folder((select a from fx), 'Facebook ads')$$,
  'WF010', null, 'a moved folder keeps the 3-level limit with its subfolders');
select throws_ok($$insert into workflow_folders (client_id, parent_id, name) values ((select a from fx), (select bfolder from fx), 'Theirs')$$,
  '23503', null, 'a parent is always of the same client');
select is((select count(*) from workflow_folders where client_id = (select b from fx)), 0::bigint, 'another client''s folders are out of sight');

-- ---------------------------------------------------------------- delete: contents move up one level, no workflow is deleted
-- Leads holds wa, wb and the subfolders Facebook ads (holding Spring promo) and Sales; wc is moved into Facebook ads first
update workflows set folder_id = pg_temp.folder((select a from fx), 'Facebook ads') where id = (select wc from fx);
select throws_ok($$select workflow_folder_delete(pg_temp.folder((select a from fx), 'Leads'))$$, '23505', null,
  'a subfolder whose name is taken one level up stops the delete');
select is((select count(*) from workflow_folders where client_id = (select a from fx)), 6::bigint, 'and nothing moved or went');
update workflow_folders set name = 'Sales team' where client_id = (select a from fx) and name = 'Sales' and parent_id is not null;
select lives_ok($$select workflow_folder_delete(pg_temp.folder((select a from fx), 'Facebook ads'))$$, 'an admin deletes a folder with a workflow and a subfolder');
select is((select row((select name from workflow_folders f where f.id = w.folder_id), (select f.parent_id = pg_temp.folder((select a from fx), 'Leads') from workflow_folders f where f.name = 'Spring promo'))::text
           from workflows w where w.id = (select wc from fx)),
  '(Leads,t)', 'its workflow and its subfolder move up one level');
select lives_ok($$select workflow_folder_delete(pg_temp.folder((select a from fx), 'Leads'))$$, 'then a top-level folder with contents');
select is((select string_agg(name || ':' || coalesce((select f.name from workflow_folders f where f.id = w.folder_id), '-'), ',' order by name) from workflows w),
  'wa:-,wb:-,wc:-,wd:Sales', 'its workflows have no folder now, and none is deleted');
select is((select string_agg(name || ':' || coalesce(parent_id::text, 'top'), ',' order by name) from workflow_folders where name in ('Sales team', 'Spring promo')),
  'Sales team:top,Spring promo:top', 'its subfolders are at the top');
select lives_ok($$select workflow_folder_delete(pg_temp.folder((select a from fx), 'Spring promo'))$$, 'an empty folder deletes too');
reset role;
select is((select action || ':' || (after ->> 'workflows') || ':' || (after ->> 'subfolders') || ':' || actor_user_id from audit_log
           where action = 'workflow_folder.deleted' order by id desc offset 1 limit 1),
  'workflow_folder.deleted:3:2:55555555-5555-5555-5555-555555555555', 'deleting a folder is audited with what moved');
select is((select count(*) from workflows), 5::bigint, 'every workflow is still there');

-- ---------------------------------------------------------------- the owner of another agency
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select workflow_folder_delete((select asales from fx))$$, '42501', null, 'cannot delete another agency''s folder');
reset role;

select * from finish();
rollback;
