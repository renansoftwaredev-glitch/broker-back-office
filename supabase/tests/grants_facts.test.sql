begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(85);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Task 3 (spec §4.2, §6): the evidence library. Fixtures (superuser; rolled back): agency 1: O owner, S1 and S2 staff
-- assigned to client F; companies X and Y in F with contacts cX and cY and vault documents Dx (cX) and Dy (cY). Agency 2: O2 owner of
-- client G. O makes workspaces Wx (staff S1) and Wy (staff S2) and links Dx to Wx and Dy to Wy.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u)
  where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('X'), ('Y')) v (n) where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || name from companies;
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k.client_id, k.id, 'business_document', 'business-document-' || case k.first_name when 'cX' then 1 else 2 end || '.pdf', 'application/pdf', 10, 'stored', 'staff',
         k.client_id || '/' || gen_random_uuid()
  from contacts k;

create temp table fx as
select (select id from clients where name = 'F') as f,
       (select id from companies where name = 'X') as x, (select id from companies where name = 'Y') as y,
       (select id from vault_documents where file_name = 'business-document-1.pdf') as dx,
       (select id from vault_documents where file_name = 'business-document-2.pdf') as dy;
grant select on fx to authenticated, service_role;
-- the workspaces and facts the tests make, by name
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, null, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, null, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
select grant_document_link(pg_temp.id('Wx'), dx, 'financial_statement') from fx;
select grant_document_link(pg_temp.id('Wy'), dy, 'financial_statement') from fx;

-- ---------------------------------------------------------------- adding facts (assigned staff, owners and admins)

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'A', grant_fact_add(pg_temp.id('Wx'), 'state', 'Based in Texas', '"TX"', 'client_statement', false, null)$$,
  'assigned staff add a fact the customer stated');
select is((select state || ' ' || source || ' ' || value::text || ' ' || (created_by = '44444444-4444-4444-4444-444444444444') || ' '
                  || coalesce(valid_until::text, '-') || ' ' || (confirmed_by is null) || ' ' || (checked_on is null)
           from grant_facts where id = pg_temp.id('A')),
  'unconfirmed client_statement "TX" true - true true', 'it waits unconfirmed, says who added it, and has no end date');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), 'state', 'Based in Texas', '"TX"', 'staff_entry', true, null)$$, '22023', null,
  'adding a confirmed fact needs a note');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), 'state', 'Based in Texas', '"TX"', 'staff_entry', true, '   ')$$, '22023', null,
  '... and a blank note is none');
select lives_ok($$insert into ids select 'B', grant_fact_add(pg_temp.id('Wx'), 'entity_type', 'An LLC', '"llc"', 'staff_entry', true,
  'checked against the articles of organization')$$, 'staff add a confirmed fact with a note');
select is((select state || ' ' || (confirmed_by = '44444444-4444-4444-4444-444444444444') || ' ' || (confirmed_at is not null) || ' '
                  || confirm_note || ' ' || (checked_on = current_date)
           from grant_facts where id = pg_temp.id('B')),
  'confirmed true true checked against the articles of organization true', 'the confirmer, the time, the note and the day checked are kept');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), 'employees', 'Twelve staff', '{"count": 12, "basis": "payroll"}', 'document', false, null)$$,
  '23514', null, 'a document fact comes only from a reading: here it has no document, location or quote');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), 'favourite_colour', 'Blue', '"blue"', 'staff_entry', false, null)$$, '23514', null,
  'a key outside the catalogue is refused');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), 'state', 'In some state', null, 'staff_entry', false, null)$$, '23514', null,
  'a catalogue key needs a value');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), null, 'Owns a warehouse', '"yes"', 'staff_entry', false, null)$$, '23514', null,
  'a free claim has no typed value');
select lives_ok($$insert into ids select 'C', grant_fact_add(pg_temp.id('Wx'), null, 'Owns a warehouse', 'null', 'staff_entry', false, null)$$,
  'a free claim whose value is JSON null is taken as having none');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), null, repeat('x', 1001), null, 'staff_entry', false, null)$$, '23514', null,
  'a claim holds at most 1,000 characters');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), null, 'Owns a warehouse', null, 'rumour', false, null)$$, '23514', null,
  'a source not on the list is refused');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), 'activities', 'What it does', to_jsonb(repeat('x', 20000)), 'staff_entry', false, null)$$,
  '23514', null, 'a value over 16 kB is refused');

-- the day a fact stops holding (spec §4.2 valid_until; [A] a financial year ends on Dec 31 of its year)
insert into ids select 'R', grant_fact_add(pg_temp.id('Wx'), 'annual_revenue', 'Revenue last year',
  jsonb_build_object('cents', 50000000, 'fiscal_year', extract(year from current_date)::int - 1), 'staff_entry', false, null);
select is((select valid_until from grant_facts where id = pg_temp.id('R')), make_date(extract(year from current_date)::int, 12, 31),
  'a year''s revenue holds until 12 months after that financial year ends');
insert into ids select 'G', grant_fact_add(pg_temp.id('Wx'), 'registrations', 'Registered with SAM.gov and in good standing',
  jsonb_build_object('sam_gov', jsonb_build_object('yes', true, 'expires_on', current_date + 90),
                     'grants_gov', jsonb_build_object('yes', false, 'expires_on', current_date + 1),
                     'state_good_standing', jsonb_build_object('yes', true, 'expires_on', current_date + 30)), 'staff_entry', false, null);
select is((select valid_until from grant_facts where id = pg_temp.id('G')), current_date + 30,
  'registrations hold until the first date of a yes among them (a no never ends)');

-- ---------------------------------------------------------------- who reaches the facts

select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_facts), 0::bigint, 'staff of Wy cannot read Wx facts');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), 'state', 'Based in Texas', '"TX"', 'staff_entry', false, null)$$, '42501', null,
  '... nor add one');
select throws_ok($$select grant_fact_confirm(pg_temp.id('A'), 'checked')$$, '42501', null, '... nor confirm one');
select throws_ok($$select grant_fact_reject(pg_temp.id('A'), null)$$, '42501', null, '... nor reject one');
select throws_ok($$select grant_fact_edit(pg_temp.id('A'), 'Based in Oklahoma', '"OK"', 'checked')$$, '42501', null, '... nor edit one');
select lives_ok($$insert into ids select 'Y1', grant_fact_add(pg_temp.id('Wy'), 'state', 'Based in Nevada', '"NV"', 'staff_entry', false, null)$$,
  'S2 adds to Wy');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_facts), 0::bigint, 'another agency reads no fact');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), 'state', 'Based in Texas', '"TX"', 'staff_entry', false, null)$$, '42501', null,
  '... and adds none');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select grant_fact_add(pg_temp.id('Wx'), 'state', 'Based in Texas', '"TX"', 'staff_entry', false, null)$$, '42501', null,
  'nor does an owner without MFA');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*) from grant_facts where workspace_id = pg_temp.id('Wy')), 1::bigint, 'the owner reads every workspace''s facts');
select lives_ok($$insert into ids select 'O1', grant_fact_add(pg_temp.id('Wy'), 'naics', 'NAICS 541511', '"541511"', 'staff_entry', false, null)$$,
  '... and adds to a workspace without being on its staff');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select array_agg(id order by id) from grant_facts),
  array[pg_temp.id('A'), pg_temp.id('B'), pg_temp.id('C'), pg_temp.id('R'), pg_temp.id('G')], 'S1 reads Wx''s facts only');
select throws_ok($$insert into grant_facts (client_id, workspace_id, claim, source) select f, pg_temp.id('Wx'), 'x', 'staff_entry' from fx$$,
  '42501', null, 'members write facts only through the functions');
select throws_ok($$update grant_facts set state = 'confirmed'$$, '42501', null, '... and change them only through them');

-- ---------------------------------------------------------------- confirming and rejecting (spec §6: a note, owners, admins and assigned staff)

select throws_ok($$select grant_fact_confirm(pg_temp.id('A'), null)$$, '22023', null, 'confirm without a note is refused');
select throws_ok($$select grant_fact_confirm(pg_temp.id('A'), ' ')$$, '22023', null, '... and with a blank one');
select lives_ok($$select grant_fact_confirm(pg_temp.id('A'), 'checked against the 2025 tax return')$$, 'S1 confirms with a note');
select is((select state || ' ' || (confirmed_by = '44444444-4444-4444-4444-444444444444') || ' ' || confirm_note || ' ' || (checked_on = current_date)
           from grant_facts where id = pg_temp.id('A')),
  'confirmed true checked against the 2025 tax return true', 'the fact is confirmed by S1 with the note, checked today');
select throws_ok($$select grant_fact_confirm(pg_temp.id('A'), 'again')$$, '22023', null, 'a confirmed fact is not confirmed twice');
select lives_ok($$select grant_fact_reject(pg_temp.id('C'), 'no warehouse on the lease')$$, 'S1 rejects a claim with a reason');
select is((select state || ' ' || (rejected_by = '44444444-4444-4444-4444-444444444444') || ' ' || (rejected_at is not null) || ' ' || reject_note
           from grant_facts where id = pg_temp.id('C')),
  'rejected true true no warehouse on the lease', 'the rejection keeps who, when and why');
select throws_ok($$select grant_fact_reject(pg_temp.id('C'), null)$$, '22023', null, 'a rejected fact is not rejected again');
select throws_ok($$select grant_fact_reject(pg_temp.id('B'), null)$$, '22023', 'Say why a confirmed fact is wrong to reject it.',
  'rejecting a confirmed fact needs a reason');
select throws_ok($$select grant_fact_reject(pg_temp.id('B'), '  ')$$, '22023', 'Say why a confirmed fact is wrong to reject it.',
  '... and a blank one is none');
select lives_ok($$select grant_fact_reject(pg_temp.id('G'), null)$$, 'an unconfirmed fact is rejected without one');
select is((select state || ' ' || coalesce(reject_note, '-') from grant_facts where id = pg_temp.id('G')), 'rejected -', '... and keeps no reason');
select throws_ok($$select grant_fact_confirm(pg_temp.id('C'), 'it is there after all')$$, '22023', null, '... nor confirmed');

-- ---------------------------------------------------------------- edits supersede (spec §4.2)

select throws_ok($$select grant_fact_edit(pg_temp.id('A'), 'Based in Oklahoma', '"OK"', null)$$, '22023', null, 'an edit needs a note');
select lives_ok($$insert into ids select 'A2', grant_fact_edit(pg_temp.id('A'), 'Based in Oklahoma', '"OK"', 'moved: checked against the new lease')$$,
  'S1 edits a fact');
select is((select state || ' ' || value::text || ' ' || claim from grant_facts where id = pg_temp.id('A')), 'confirmed "TX" Based in Texas',
  'edits keep the old row as it was');
select is((select (supersedes_id = pg_temp.id('A')) || ' ' || state || ' ' || field_key || ' ' || source || ' ' || value::text || ' '
                  || (confirmed_by = '44444444-4444-4444-4444-444444444444') || ' ' || confirm_note
           from grant_facts where id = pg_temp.id('A2')),
  'true confirmed state staff_entry "OK" true moved: checked against the new lease',
  'the new row names the old one in supersedes_id, keeps its key, is a staff entry and is confirmed by the editor with the note');
select throws_ok($$select grant_fact_edit(pg_temp.id('A'), 'Based in Kansas', '"KS"', 'checked')$$, '23505', null,
  'a row is superseded once: the next edit is of its newest version');

-- ---------------------------------------------------------------- document facts: document, location and quote, of the same workspace (R1)

reset role;
select throws_ok($$insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location)
  select f, pg_temp.id('Wx'), 'employees', 'Twelve staff', '{"count": 12, "basis": "payroll"}', 'document', dx, 'page 2' from fx$$,
  '23514', null, 'a document fact without quote is refused, whoever writes');
select throws_ok($$insert into grant_facts (client_id, workspace_id, claim, source, document_id, location, quote)
  select f, pg_temp.id('Wx'), 'Twelve staff', 'document', dy, 'page 1', 'We employ 12 people.' from fx; set constraints all immediate$$,
  '23503', null, 'a fact citing Dy from Wx is refused'); -- Task 23b: the key is checked at commit
select throws_ok($$insert into grant_facts (client_id, workspace_id, claim, source, state) select f, pg_temp.id('Wx'), 'x', 'staff_entry', 'confirmed' from fx$$,
  '23514', null, 'a confirmed fact always names its confirmer and note');
select throws_ok($$insert into grant_facts (client_id, workspace_id, claim, source, extraction_confidence) select f, pg_temp.id('Wx'), 'x', 'staff_entry', 0.9 from fx$$,
  '23514', null, 'an extraction confidence belongs to an extraction run');
select throws_ok($$insert into grant_facts (client_id, workspace_id, claim, source, supersedes_id) select f, pg_temp.id('Wy'), 'x', 'staff_entry', pg_temp.id('B') from fx$$,
  '23503', null, 'a row of Wy cannot supersede a fact of Wx');

-- the extraction's save (Task 7's worker): public and the service role's, and the service role reaches it (no usage on private, ruling P7)
select is((select has_schema_privilege('service_role', 'public', 'usage') and not has_schema_privilege('service_role', 'private', 'usage')
                  and (select array_agg(p.pronamespace::regnamespace::text order by p.proname) from pg_proc p
                       where p.proname in ('grant_facts_save_extracted', 'grant_facts_expire')) = array['public', 'public']),
  true, 'the worker''s two functions are in public, the schema the service role reaches (it has no usage on private)');
-- Task 7: a run reads a document linked to its own workspace (R1), and a fact names a real run (T7-c); runs 77 and 78 read Dx in Wx
select throws_ok($$insert into grant_ai_runs (client_id, workspace_id, document_id, outcome) select f, pg_temp.id('Wx'), dy, 'ok' from fx$$,
  '23503', null, 'a run of Wx cannot read Dy');
insert into grant_ai_runs (id, client_id, workspace_id, document_id, outcome) overriding system value
  select r, f, pg_temp.id('Wx'), dx, 'ok' from fx, (values (77), (78)) v (r);
select throws_ok($$insert into grant_facts (client_id, workspace_id, claim, source, ai_run_id) select f, pg_temp.id('Wx'), 'x', 'staff_entry', 79 from fx;
    set constraints all immediate$$, -- Task 23b: the key is checked at commit
  '23503', null, 'a fact cannot name a run that does not exist');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_facts_save_extracted(77, '[]')$$, '42501', null, 'an owner cannot call the extraction''s save');
select throws_ok($$select grant_facts_expire()$$, '42501', null, '... nor the expiry');
set local role service_role;
select is(grant_facts_save_extracted(77, jsonb_build_array(
    jsonb_build_object('field_key', 'employees', 'claim', 'Twelve staff', 'value', jsonb_build_object('count', 12, 'basis', 'payroll'),
                       'location', 'page 2', 'quote', 'We employ 12 people.', 'extraction_confidence', 0.8),
    jsonb_build_object('claim', 'Owns two vans', 'location', 'page 3', 'quote', 'our two vans'))),
  2, 'the extraction saves its facts, from its run''s document into its run''s workspace, and says how many');
select is(grant_facts_save_extracted(77, jsonb_build_array(jsonb_build_object('claim', 'Owns two vans', 'location', 'page 3', 'quote', 'our two vans'))),
  0, 'a second save of the same run saves nothing (T7-c)');
select is((select array_agg(t.s order by t.s)
           from (select state || ' ' || source || ' ' || ai_run_id || ' ' || coalesce(field_key, '-') || ' ' || coalesce(extraction_confidence::text, '-')
                        || ' ' || (created_by is null) as s
                 from grant_facts where ai_run_id = 77) t),
  array['unconfirmed document 77 - - true', 'unconfirmed document 77 employees 0.8 true'], 'each waits unconfirmed, from the document, with its run');
insert into ids select 'E', id from grant_facts where ai_run_id = 77 and field_key = 'employees';
select throws_ok($$select grant_facts_save_extracted(78, (select jsonb_agg(jsonb_build_object('claim', 'x', 'location', 'page 1', 'quote', 'x'))
  from generate_series(1, 61)))$$, '22023', null, 'a run saves at most 60 facts (EXTRACT_MAX_FACTS)');
select throws_ok($$select grant_facts_save_extracted(78, jsonb_build_array(jsonb_build_object('claim', 'Twelve staff', 'location', 'page 1')))$$,
  '23514', null, 'an extraction cannot save a fact without its quote');
select throws_ok($$select grant_facts_save_extracted(79, '[]')$$, '23503', null, '... nor save for a run that does not exist');
select throws_ok($$select grant_facts_save_extracted(78, '{}')$$, '22023', null, 'the facts come as an array');

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'E2', grant_fact_edit(pg_temp.id('E'), 'Fourteen staff', '{"count": 14, "basis": "payroll"}',
  'the table on page 2 says 14')$$, 'staff correct a reading');
select is((select source || ' ' || (document_id = (select dx from fx)) || ' ' || location || ' ' || quote || ' ' || (ai_run_id is null) || ' '
                  || (extraction_confidence is null)
           from grant_facts where id = pg_temp.id('E2')),
  'staff_entry true page 2 We employ 12 people. true true',
  'a corrected reading is a staff entry that keeps the document, location and quote it corrected; the run and its confidence stay on the old row');

-- ---------------------------------------------------------------- expiry (the daily job, Task 18)

reset role;
update grant_facts set valid_until = current_date - 1 where id in (pg_temp.id('R'), pg_temp.id('C'));
update grant_facts set valid_until = current_date where id = pg_temp.id('B');
set local role service_role;
select is(grant_facts_expire(), 1, 'grant_facts_expire() flips a fact past valid_until to expired and returns 1');
select is((select array_agg(state order by id) from grant_facts where id in (pg_temp.id('B'), pg_temp.id('C'), pg_temp.id('R'))),
  array['confirmed', 'rejected', 'expired'], 'a fact on its last day holds, and a rejected one stays rejected');
select is(grant_facts_expire(), 0, 'running it again changes nothing');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_fact_confirm(pg_temp.id('R'), 'checked')$$, '22023', null, 'an expired fact is not confirmed: a new one is added');

-- ---------------------------------------------------------------- an archived workspace takes no change

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_workspace_archive(pg_temp.id('Wy'));
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_fact_add(pg_temp.id('Wy'), 'state', 'Based in Nevada', '"NV"', 'staff_entry', false, null)$$, '22023',
  'This grant workspace is archived.', 'an archived workspace takes no new fact');
select throws_ok($$select grant_fact_confirm(pg_temp.id('Y1'), 'checked')$$, '22023', 'This grant workspace is archived.', '... no confirmation');
select throws_ok($$select grant_fact_reject(pg_temp.id('Y1'), null)$$, '22023', 'This grant workspace is archived.', '... no rejection');
select throws_ok($$select grant_fact_edit(pg_temp.id('Y1'), 'Based in Utah', '"UT"', 'checked')$$, '22023', 'This grant workspace is archived.', '... and no edit');
select is((select count(*) from grant_facts), 2::bigint, 'its facts are still read');
reset role;

-- ---------------------------------------------------------------- audit_log: ids and codes only

select is((select array_agg(action order by id) from audit_log where action like 'grant\_fact.%'),
  array['grant_fact.add', 'grant_fact.add', 'grant_fact.add', 'grant_fact.add', 'grant_fact.add', 'grant_fact.add', 'grant_fact.add',
        'grant_fact.confirm', 'grant_fact.reject', 'grant_fact.reject', 'grant_fact.edit', 'grant_fact.extract', 'grant_fact.edit', 'grant_fact.expire'],
  'every add, confirm, reject, edit, extraction and expiry is audited once; a refused call leaves nothing');
select is((select string_agg(object_type || ':' || object_id, ',' order by id) from audit_log
           where action in ('grant_fact.confirm', 'grant_fact.reject', 'grant_fact.edit')),
  'grant_fact:' || pg_temp.id('A') || ',grant_fact:' || pg_temp.id('C') || ',grant_fact:' || pg_temp.id('G') || ',grant_fact:' || pg_temp.id('A2')
    || ',grant_fact:' || pg_temp.id('E2'),
  'confirm and reject name the fact; an edit names the new row');
select is((select (after ->> 'supersedes_id')::bigint from audit_log where action = 'grant_fact.edit' and object_id = pg_temp.id('A2')::text),
  pg_temp.id('A'), '... and the row it supersedes');
select is((select object_id || ' ' || after::text from audit_log where action = 'grant_fact.extract'),
  pg_temp.id('Wx') || ' ' || jsonb_build_object('ai_run_id', 77, 'fact_ids', (select jsonb_agg(id order by id) from grant_facts where ai_run_id = 77))::text,
  'the extraction is audited once per workspace, with its run and fact ids');
select is((select object_id || ' ' || after::text from audit_log where action = 'grant_fact.expire'),
  pg_temp.id('Wx') || ' ' || jsonb_build_object('fact_ids', jsonb_build_array(pg_temp.id('R')))::text, 'the expiry likewise, with the fact ids');
select is((select count(*) from audit_log
           where action like 'grant\_fact.%' and coalesce(before::text, '') || coalesce(after::text, '') ~* 'texas|warehouse|lease|tax return|employ|vans'),
  0::bigint, 'no audit row holds a claim, a value, a quote or a note');

-- ---------------------------------------------------------------- privileges

select is((select array_agg(f || ' ' || r order by f collate "C", r)
           from unnest(array['public.grant_fact_add(bigint, text, text, jsonb, text, boolean, text)', 'public.grant_fact_confirm(bigint, text)',
                             'public.grant_fact_reject(bigint, text)', 'public.grant_fact_edit(bigint, text, jsonb, text, boolean)',
                             'public.grant_facts_save_extracted(bigint, jsonb)', 'public.grant_facts_expire()',
                             'private.grant_fact_valid_until(text, jsonb)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.grant_fact_add(bigint, text, text, jsonb, text, boolean, text) authenticated', 'public.grant_fact_confirm(bigint, text) authenticated',
        'public.grant_fact_edit(bigint, text, jsonb, text, boolean) authenticated', 'public.grant_fact_reject(bigint, text) authenticated',
        'public.grant_facts_expire() service_role', 'public.grant_facts_save_extracted(bigint, jsonb) service_role'],
  'the staff functions are for authenticated only; the extraction save and the expiry for the service role only; the date rule for no API role');
select is((select count(*) from pg_proc p
           where p.proname in ('grant_fact_add', 'grant_fact_confirm', 'grant_fact_reject', 'grant_fact_edit', 'grant_facts_save_extracted', 'grant_facts_expire')
             and p.prosecdef and p.proconfig @> array['search_path=""']),
  6::bigint, 'every writer is security definer with an empty search_path');
select is((select count(*) from pg_proc p where p.proname = 'grant_fact_valid_until' and not p.prosecdef and p.proconfig @> array['search_path=""']),
  1::bigint, 'the date rule is an invoker function with an empty search_path');

select * from finish();
rollback;
