begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(72);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- the public records and the queue too (agencies' delete takes only their own), under the same guard
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_opportunities;
  delete from public.grant_jobs;
end $$;

-- Grant platform Phase 5 Task 3 (spec §5.3, §5.9, §8; rulings T3-a, T3-b, T3-c): the document checklist and asking the client. Fixtures
-- (superuser; rolled back): agency 1: O owner, A admin, S1 staff (on Wx and Wz), S2 staff (on Wy), both assigned to client F (funding), U staff
-- of the agency not assigned to F; companies Xylo Farms (Wx, contact cX), Yarrow Mills (Wy, contact cY) and Zinnia Co (Wz, no contact).
-- Agency 2: O2 owner of client G. P: signed in with a live session, member of no agency (the nearest a partner comes).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join
  (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
          ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
          ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
  on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('Xylo Farms'), ('Yarrow Mills'), ('Zinnia Co')) v (n)
  where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || left(name, 1) from companies where name <> 'Zinnia Co';

create temp table fx as
select (select id from clients where name = 'F') as f,
       (select id from companies where name = 'Xylo Farms') as x, (select id from companies where name = 'Yarrow Mills') as y,
       (select id from companies where name = 'Zinnia Co') as z,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
create function pg_temp.rec(p_id text, p jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_date', (current_date + 60)::text, 'close_time_basis', 'unknown',
           'applicant_codes', array['22', '23'], 'eligibility_text', 'For-profit businesses.', 'attachments', '[]'::jsonb) || p
$$;
grant execute on function pg_temp.rec(text, jsonb) to service_role;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
insert into ids select 'Wz', grant_workspace_create(f, z, null, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select 'g1', id from grant_opportunity_upsert(pg_temp.rec('g1'));
insert into ids select 'g2', id from grant_opportunity_upsert(pg_temp.rec('g2'));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select 'gfix', id from grant_opportunity_upsert(pg_temp.rec('gfix', '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant"}'));
select set_config('app.grants_seed', '', true);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app', grant_application_start(pg_temp.id('Wx'), pg_temp.id('g1'));
insert into ids select 'app2', grant_application_start(pg_temp.id('Wx'), pg_temp.id('g2'));
insert into ids select 'app_fix', grant_application_start(pg_temp.id('Wx'), pg_temp.id('gfix'));
insert into ids select 'app_z', grant_application_start(pg_temp.id('Wz'), pg_temp.id('g1'));
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
insert into ids select 'app_y', grant_application_start(pg_temp.id('Wy'), pg_temp.id('g1'));
reset role;

-- The customers' files: seven of Xylo Farms in Wx (valid_until as each case needs) and one of Yarrow Mills in Wy (the vault and the link
-- to the workspace are written by their own functions in the product).
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, v.company, 'business_document', v.name, 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid()
  from fx, lateral (values (x, 'x-received-1.pdf'), (x, 'x-accepted-1.pdf'), (x, 'x-expiring-1.pdf'), (x, 'x-expired-1.pdf'), (x, 'x-first-1.pdf'),
                           (x, 'x-second-1.pdf'), (x, 'x-attached-1.pdf'), (y, 'y-file-1.pdf')) v (company, name);
insert into ids select 'd_' || regexp_replace(file_name, '-1.pdf$', ''), id from vault_documents;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, valid_until)
  select f, x, pg_temp.id('Wx'), pg_temp.id('d_' || v.n), 'other', v.valid_until::date
  from fx, (values ('x-received', null), ('x-accepted', '2027-03-15'), ('x-expiring', '2027-03-14'), ('x-expired', '2027-02-28'),
                   ('x-first', null), ('x-second', null), ('x-attached', null)) v (n, valid_until);
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, y, pg_temp.id('Wy'), pg_temp.id('d_y-file'), 'other' from fx;

-- ---------------------------------------------------------------- add (assigned staff, owners, admins)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'i1', grant_package_item_add(pg_temp.id('app'), 'Two years of business tax returns', 'attachment', true,
                    'https://grants.gov/x', 'Attach the last two years of federal tax returns.')$$, 'assigned staff add an item with the funder''s words');
select lives_ok($$insert into ids select 'i2', grant_package_item_add(pg_temp.id('app'), 'Letter of support', 'letter', false)$$,
  'and one without a citation (optional for staff items)');
select throws_ok($$select grant_package_item_add(pg_temp.id('app'), 'Budget', 'spreadsheet', true)$$, '22023', null, 'a kind outside the list');
select throws_ok($$select grant_package_item_add(pg_temp.id('app'), '   ', 'budget', true)$$, '22023', null, 'or a blank title is refused');
select throws_ok($$select grant_package_item_add(pg_temp.id('app'), repeat('x', 201), 'budget', true)$$, '23514', null, 'a title is 200 characters at most');
select throws_ok($$select grant_package_item_add(pg_temp.id('app'), 'Budget', 'budget', true, 'http://grants.gov/x')$$, '23514', null,
  'a citation is a web address that starts with https://');
select throws_ok($$select grant_package_item_add(pg_temp.id('app'), 'SSN 123-45-6789 form', 'form', true)$$, 'CR020', null,
  'a title never holds a sensitive number');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_package_item_add(pg_temp.id('app'), 'Budget', 'budget', true)$$, '42501', null,
  'unassigned staff of the agency cannot add one');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_package_item_add(pg_temp.id('app'), 'Budget', 'budget', true)$$, '42501', null,
  'nor staff of another workspace in the same client account');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$insert into ids select 'i_fix', grant_package_item_add(pg_temp.id('app_fix'), 'Budget', 'budget', true)$$, 'an admin adds one');
reset role;
select is((select row(source, test_data, client_id, workspace_id, created_by)::text from grant_package_items where id = pg_temp.id('i1')),
  (select row('staff', false, f, pg_temp.id('Wx'), '44444444-4444-4444-4444-444444444444'::uuid)::text from fx),
  'a staff item: its client and workspace from the application, live data, the writer recorded');
select is((select test_data from grant_package_items where id = pg_temp.id('i_fix')), true, 'an item of a test-data grant is test data (C-8)');
select is((select count(*) from audit_log where action = 'grant_package_item.add' and object_type = 'grant_package_item'
             and object_id = pg_temp.id('i1')::text), 1::bigint, 'adding is audited');

-- ---------------------------------------------------------------- the seed flag and the citation check

select throws_ok($$insert into grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, test_data)
                   select f, pg_temp.id('Wx'), pg_temp.id('app_fix'), 'Budget', 'budget', true, 'fixture', true from fx$$,
  'GR008', null, 'a fixture item needs the seed flag');
select set_config('app.grants_seed', 'on', true);
select lives_ok($$insert into grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, test_data)
                  select f, pg_temp.id('Wx'), pg_temp.id('app_fix'), 'Budget', 'budget', true, 'fixture', true from fx$$,
  'and is written with it');
select throws_ok($$insert into grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, test_data)
                   select f, pg_temp.id('Wx'), pg_temp.id('app_fix'), 'Budget', 'budget', true, 'fixture', false from fx$$,
  '23514', null, 'a fixture item is always test data (fix round 1, M4)');
select set_config('app.grants_seed', '', true);
select throws_ok($$insert into grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, citation_url, test_data)
                   select f, pg_temp.id('Wx'), pg_temp.id('app'), 'Budget', 'budget', true, 'funder_research', 'https://grants.gov/x', false from fx$$,
  '23514', null, 'a funder_research item without its quote fails its check');
select lives_ok($$insert into grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, citation_url,
                                                   citation_quote, test_data)
                  select f, pg_temp.id('Wx'), pg_temp.id('app'), 'Budget', 'budget', true, 'funder_research', 'https://grants.gov/x',
                         'Include a project budget.', false from fx$$, 'and passes with its link and quote');
select throws_ok($$insert into grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, test_data)
                   select f, pg_temp.id('Wy'), pg_temp.id('app'), 'Budget', 'budget', true, 'staff', false from fx$$,
  '23503', null, 'an item is in its application''s workspace');

-- ---------------------------------------------------------------- set and accept

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_package_item_set(pg_temp.id('i1'), pg_temp.id('d_x-first'))$$, 'assigned staff attach the workspace''s document');
select throws_ok($$select grant_package_item_set(pg_temp.id('i1'), pg_temp.id('d_y-file'))$$, '23503', null,
  'never another workspace''s document (R1)');
select throws_ok($$select grant_package_item_accept(pg_temp.id('i2'))$$, '22023', null, 'an item with no document cannot be accepted');
select lives_ok($$select grant_package_item_accept(pg_temp.id('i1'))$$, 'assigned staff accept the attached document');
reset role;
select is((select row(grant_document_id, accepted_by, accepted_at is not null)::text from grant_package_items where id = pg_temp.id('i1')),
  row(pg_temp.id('d_x-first'), '44444444-4444-4444-4444-444444444444'::uuid, true)::text, 'who accepted it is recorded');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_package_item_set(pg_temp.id('i1'), pg_temp.id('d_x-second'))$$, 'another document replaces it');
reset role;
select is((select row(grant_document_id, accepted_by, accepted_at)::text from grant_package_items where id = pg_temp.id('i1')),
  row(pg_temp.id('d_x-second'), null::uuid, null::timestamptz)::text, 'and needs its own acceptance');
select is((select array_agg(action order by id) from audit_log where object_type = 'grant_package_item' and object_id = pg_temp.id('i1')::text
             and action in ('grant_package_item.set', 'grant_package_item.accept')),
  array['grant_package_item.set', 'grant_package_item.accept', 'grant_package_item.set'], 'each set and accept is audited');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_package_item_set(pg_temp.id('i1'), pg_temp.id('d_x-first'))$$, '42501', null, 'unassigned staff cannot attach');
select throws_ok($$select grant_package_item_accept(pg_temp.id('i1'))$$, '42501', null, 'nor accept');

-- ---------------------------------------------------------------- waive (owners and admins, a 10 to 1,000 character note)

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_package_item_waive(pg_temp.id('i2'), 'The funder confirmed it is not needed.')$$, 'GR004', null,
  'staff cannot waive an item');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_package_item_waive(pg_temp.id('i2'), 'Not need.')$$, '22023', null, 'a note under 10 characters is refused');
select throws_ok($$select grant_package_item_waive(pg_temp.id('i2'), repeat('x', 1001))$$, '22023', null, 'and one over 1,000');
select lives_ok($$select grant_package_item_waive(pg_temp.id('i2'), 'The funder confirmed it is not needed.')$$, 'an admin waives it with a reason');
reset role;
select is((select row(waived_by, waived_note)::text from grant_package_items where id = pg_temp.id('i2')),
  row('33333333-3333-3333-3333-333333333333'::uuid, 'The funder confirmed it is not needed.')::text, 'who waived it and why');
select is((select count(*) from audit_log where action = 'grant_package_item.waive' and object_id = pg_temp.id('i2')::text), 1::bigint,
  'waiving is audited');

-- ---------------------------------------------------------------- ask the client (ruling T3-a)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'r' || n, grant_package_item_add(pg_temp.id('app'), 'Request item ' || n, 'form', true) from generate_series(1, 3) n;
insert into ids select 'other', grant_package_item_add(pg_temp.id('app2'), 'Other application item', 'form', true);
select throws_ok($$select grant_package_request(pg_temp.id('app'), array[pg_temp.id('r1'), pg_temp.id('other')], now() + interval '14 days',
                                                 now() + interval '2 days')$$, '22023', null, 'an item of another application is refused');
select throws_ok($$select grant_package_request(pg_temp.id('app'), array[pg_temp.id('r1'), pg_temp.id('i1')], now() + interval '14 days',
                                                 now() + interval '2 days')$$, '22023', null, 'an item that already has its document is refused');
select throws_ok($$select grant_package_request(pg_temp.id('app'), array[pg_temp.id('i2')], now() + interval '14 days', now() + interval '2 days')$$,
  '22023', null, 'and so is a waived one');
select throws_ok($$select grant_package_request(pg_temp.id('app'), '{}', now() + interval '14 days', now() + interval '2 days')$$, '22023', null,
  'and an empty list');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_package_request(pg_temp.id('app'), array[pg_temp.id('r1')], now() + interval '14 days', now() + interval '2 days')$$,
  '42501', null, 'unassigned staff cannot ask');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'link', grant_package_request(pg_temp.id('app'), array[pg_temp.id('r1'), pg_temp.id('r2'), pg_temp.id('r1')],
                                                                        now() + interval '14 days', now() + interval '2 days')$$,
  'assigned staff ask the client for two items (a repeated id counts once)');
reset role;
select is((select row(l.client_id, l.contact_id, l.opportunity_id, l.created_by)::text from document_links l where l.id = pg_temp.id('link')),
  (select row(f, cx, null::bigint, '44444444-4444-4444-4444-444444444444'::uuid)::text from fx), 'one link, for the workspace''s primary contact');
select is((select array_agg(row(kind, title, class)::text order by position) from document_requests where link_id = pg_temp.id('link')),
  array[row('document', 'Request item 1', 'business_document')::text, row('document', 'Request item 2', 'business_document')::text],
  'one document request per item, in the item''s words');
select is((select array_agg(id order by id) from grant_package_items where request_link_id = pg_temp.id('link')),
  array[pg_temp.id('r1'), pg_temp.id('r2')], 'both items point at the link');
select is((select t.title from document_links l join tasks t on t.client_id = l.client_id and t.id = l.reminder_task_id where l.id = pg_temp.id('link')),
  'Documents still missing: 2 of 2', 'the link keeps its own reminder task');
select is((select count(*) from audit_log where action = 'grant_package_item.request'), 1::bigint, 'asking is audited once');
select is((select after from audit_log where action = 'grant_package_item.request'),
  jsonb_build_object('item_ids', array[pg_temp.id('r1'), pg_temp.id('r2')], 'link_id', pg_temp.id('link')), 'with the items and the link');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
-- fix round 1 (I1): a second ask (or a double click) while the link is open makes no second link
select throws_ok($$select grant_package_request(pg_temp.id('app'), array[pg_temp.id('r2'), pg_temp.id('r3')], now() + interval '14 days',
                                                 now() + interval '2 days')$$, '22023', null, 'asking again for an item whose link is open is refused');
reset role;
select is((select row((select count(*) from document_links where client_id = fx.f),
                      (select count(*) from tasks where client_id = fx.f and title like 'Documents still missing:%'),
                      (select request_link_id from grant_package_items where id = pg_temp.id('r2')))::text from fx),
  row(1::bigint, 1::bigint, pg_temp.id('link'))::text, 'and leaves one link and one reminder task, the item still on the first link');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'z1', grant_package_item_add(pg_temp.id('app_z'), 'Request item z', 'form', true);
select throws_ok($$select grant_package_request(pg_temp.id('app_z'), array[pg_temp.id('z1')], now() + interval '14 days', now() + interval '2 days')$$,
  'P0002', null, 'a workspace with no primary contact has no one to ask');
reset role;

-- ---------------------------------------------------------------- the status (the seven cases of checklist.test.ts, ruling T3-b)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 's_' || v.n, grant_package_item_add(pg_temp.id('app'), 'Status ' || v.n, 'attachment', true)
  from (values ('missing'), ('received'), ('accepted'), ('expiring'), ('expired'), ('waived')) v (n);
select grant_package_item_set(pg_temp.id('s_' || v.n), pg_temp.id('d_x-' || v.n)) from (values ('received'), ('accepted'), ('expiring'), ('expired')) v (n);
select grant_package_item_accept(pg_temp.id('s_' || v.n)) from (values ('accepted'), ('expiring'), ('expired')) v (n);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_package_item_waive(pg_temp.id('s_waived'), 'The funder does not need this from us.');
reset role;
create function pg_temp.status(p_item text, p_deadline date default '2027-03-15', p_today date default '2027-03-01') returns text
language sql stable as $$ select private.grant_package_item_status(i, p_deadline, p_today) from grant_package_items i where i.id = pg_temp.id(p_item) $$;
select is(pg_temp.status('s_missing'), 'missing', 'missing: no document and no open request');
select is(pg_temp.status('r1'), 'requested', 'requested: no document, the client link is open');
select is(pg_temp.status('s_received'), 'received', 'received: a document is attached, not yet accepted');
select is(pg_temp.status('s_accepted'), 'accepted', 'accepted: valid through the deadline''s date [A]');
select is(pg_temp.status('s_expiring'), 'expires_before_deadline', 'expires_before_deadline: valid until one day before the deadline');
select is(pg_temp.status('s_expired', null), 'expired', 'expired: valid_until has passed, with no deadline');
select is(pg_temp.status('s_waived'), 'waived', 'waived');
select is(pg_temp.status('s_accepted', '2027-03-16'), 'expires_before_deadline', 'the same document, a day later deadline, expires before it');
update document_links set revoked_at = now() where id = pg_temp.id('link');
select is(pg_temp.status('r1'), 'missing', 'a turned-off link is no open request');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_package_request(pg_temp.id('app'), array[pg_temp.id('r1')], now() + interval '14 days', now() + interval '2 days')$$,
  'once its link is off, the item can be asked again (fix round 1, I1)');
reset role;
update grant_documents set valid_until = '2027-02-28' where vault_document_id = pg_temp.id('d_x-received');
select is(pg_temp.status('s_received'), 'expired', 'a lapsed file is expired before anyone accepts it (ruling T3-c)');

-- ---------------------------------------------------------------- an archived workspace

update grant_workspaces set status = 'archived' where id = pg_temp.id('Wz');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_package_item_add(pg_temp.id('app_z'), 'Budget', 'budget', true)$$, 'GR014', null, 'an archived workspace adds nothing');
select throws_ok($$select grant_package_item_waive(pg_temp.id('z1'), 'The funder does not need this from us.')$$, 'GR014', null, 'nor waives');
select throws_ok($$select grant_package_request(pg_temp.id('app_z'), array[pg_temp.id('z1')], now() + interval '14 days', now() + interval '2 days')$$,
  'GR014', null, 'nor asks the client (fix round 1, M5)');
reset role;

-- ---------------------------------------------------------------- who reads (the five-role read test)

-- fix round 1 (M1): the items of S1's workspaces, counted as the superuser (outside S1's row-level security)
insert into ids select 'n_s1', count(*) from grant_package_items where workspace_id in (pg_temp.id('Wx'), pg_temp.id('Wz'));
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select ok((select count(*) from grant_package_items) = pg_temp.id('n_s1') and pg_temp.id('n_s1') > 0,
  'staff on the workspaces read every item of them');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_package_items), 0::bigint, 'unassigned staff of the agency read none');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_package_items), 0::bigint, 'staff of another workspace in the same client account read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_package_items), 0::bigint, 'a member of another agency reads none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_package_items), 0::bigint, 'a signed-in person of no agency (a partner) reads none');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$update grant_package_items set required = false where id = pg_temp.id('i1')$$, '42501', null, 'members write only through the functions');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_package_items$$, '42501', null, 'anonymous callers read nothing');
reset role;

select is(array[has_function_privilege('anon', 'public.grant_package_item_add(bigint, text, text, boolean, text, text)', 'execute'),
                has_function_privilege('anon', 'public.grant_package_request(bigint, bigint[], timestamptz, timestamptz)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_package_item_add(bigint, text, text, boolean, text, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_package_item_set(bigint, bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_package_item_accept(bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_package_item_waive(bigint, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_package_request(bigint, bigint[], timestamptz, timestamptz)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_package_item_status(public.grant_package_items, date, date)', 'execute'),
                has_function_privilege('service_role', 'private.grant_package_item_status(public.grant_package_items, date, date)', 'execute')],
  array[false, false, true, true, true, true, true, false, false], 'members write the checklist; anonymous callers cannot; the status is SQL''s only');

select * from finish();
rollback;
