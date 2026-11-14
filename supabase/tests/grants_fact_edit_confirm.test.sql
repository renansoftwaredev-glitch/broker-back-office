begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(21);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Task 10 fix round 1 (ruling T10-g): grant_fact_edit(p_fact_id, p_claim, p_value, p_note, p_confirm). Unticked
-- (p_confirm false) a changed answer stays unconfirmed, with no confirmer, and needs no note, and only an unconfirmed fact can be replaced
-- so; ticked (the default) it is confirmed by the editor with the note, as before. Either way the new row is a staff entry that keeps the
-- document reference (T3-a). A rejected fact is not edited, and a fact an edit replaced is not confirmed, rejected or edited again.
-- Fixtures (superuser; rolled back): agency 1, owner O, staff S1 assigned to client F; company X, contact cX, vault document Dx; workspace
-- Wx (staff S1) with Dx linked.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
    (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'X' from clients;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies;
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select client_id, id, 'business_document', 'business-document-1.pdf', 'application/pdf', 10, 'stored', 'staff', client_id || '/' || gen_random_uuid()
  from contacts;

create temp table fx as select (select id from clients) as f, (select id from companies) as x, (select id from vault_documents) as dx;
grant select on fx to authenticated;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, null, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
select grant_document_link(pg_temp.id('Wx'), dx, 'financial_statement') from fx;

-- ---------------------------------------------------------------- one signature, for authenticated only

reset role;
select is((select count(*) from pg_proc where proname = 'grant_fact_edit'), 1::bigint, 'grant_fact_edit has one signature');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.grant_fact_edit(bigint, text, jsonb, text, boolean)', 'execute')),
  array['authenticated'], '... executable by authenticated only');
select is((select count(*) from pg_proc where proname in ('grant_fact_edit', 'grant_fact_confirm', 'grant_fact_reject')
             and prosecdef and proconfig @> array['search_path=""']),
  3::bigint, 'the edit, the confirmation and the rejection are security definer with an empty search_path');

-- a fact read from Dx (the extraction's shape), unconfirmed
with d as (
  insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote)
  select f, pg_temp.id('Wx'), 'employees', 'Twelve staff', '{"count": 12, "basis": "payroll"}', 'document', dx, 'page 2', 'We employ 12 people.' from fx
  returning id)
insert into ids select 'D', id from d;

-- ---------------------------------------------------------------- unticked: the new row stays unconfirmed

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'A', grant_fact_add(pg_temp.id('Wx'), 'state', 'State: TX', '"TX"', 'staff_entry', false, null);
select lives_ok($$insert into ids select 'A2', grant_fact_edit(pg_temp.id('A'), 'State: OK', '"OK"', null, false)$$,
  'assigned staff change an unconfirmed answer without confirming it, and without a note');
select is((select state || ' ' || source || ' ' || value::text || ' ' || (supersedes_id = pg_temp.id('A')) || ' ' || (confirmed_by is null) || ' '
                  || (confirmed_at is null) || ' ' || (confirm_note is null) || ' ' || (checked_on is null) || ' '
                  || (created_by = '44444444-4444-4444-4444-444444444444')
           from grant_facts where id = pg_temp.id('A2')),
  'unconfirmed staff_entry "OK" true true true true true true', 'the new row is an unconfirmed staff entry that replaces the old, with no confirmer');
select is((select state || ' ' || value::text from grant_facts where id = pg_temp.id('A')), 'unconfirmed "TX"', 'the old row is kept as it was');
reset role;
select is((select after ->> 'state' from audit_log where action = 'grant_fact.edit' and object_id = pg_temp.id('A2')::text), 'unconfirmed',
  'the edit is audited with the state it wrote');
set local role authenticated;
select lives_ok($$insert into ids select 'D2', grant_fact_edit(pg_temp.id('D'), 'Fourteen staff', '{"count": 14, "basis": "payroll"}', '', false)$$,
  'a fact read from a document is changed unconfirmed too');
select is((select state || ' ' || source || ' ' || (document_id = (select dx from fx)) || ' ' || location || ' ' || quote from grant_facts where id = pg_temp.id('D2')),
  'unconfirmed staff_entry true page 2 We employ 12 people.', '... a staff entry that keeps the document, location and quote (T3-a)');

-- ---------------------------------------------------------------- a fact an edit replaced is not changed again

select throws_ok($$select grant_fact_confirm(pg_temp.id('A'), 'checked')$$, '22023', null, 'a replaced fact is not confirmed');
select throws_ok($$select grant_fact_reject(pg_temp.id('A'), null)$$, '22023', null, '... nor rejected');
select throws_ok($$select grant_fact_edit(pg_temp.id('A'), 'State: KS', '"KS"', null, false)$$, '23505', null, '... nor edited again: edit its newest version');
select is((select state from grant_facts where id = pg_temp.id('A')), 'unconfirmed', '... and stays as it was');

-- ---------------------------------------------------------------- only an unconfirmed fact is replaced unconfirmed; ticked as before

select grant_fact_confirm(pg_temp.id('A2'), 'the state registry');
select throws_ok($$select grant_fact_edit(pg_temp.id('A2'), 'State: KS', '"KS"', 'the lease', false)$$, '22023', null,
  'a confirmed answer is not replaced by an unconfirmed one');
select throws_ok($$select grant_fact_edit(pg_temp.id('A2'), 'State: KS', '"KS"', ' ', true)$$, '22023', null, 'a confirmed edit needs a note');
select lives_ok($$insert into ids select 'A3', grant_fact_edit(pg_temp.id('A2'), 'State: KS', '"KS"', 'the new lease')$$,
  'without p_confirm the edit is confirmed, as before');
select is((select state || ' ' || (confirmed_by = '44444444-4444-4444-4444-444444444444') || ' ' || confirm_note || ' ' || (checked_on = current_date)
           from grant_facts where id = pg_temp.id('A3')),
  'confirmed true the new lease true', '... by the editor, with the note');

-- ---------------------------------------------------------------- a rejected or expired fact

insert into ids select 'R', grant_fact_add(pg_temp.id('Wx'), 'city', 'City: Austin', '"Austin"', 'staff_entry', false, null);
select grant_fact_reject(pg_temp.id('R'), null);
select throws_ok($$select grant_fact_edit(pg_temp.id('R'), 'City: Dallas', '"Dallas"', 'the lease', true)$$, '22023', null,
  'a rejected fact is not edited: the answer is added again');
select throws_ok($$select grant_fact_edit(pg_temp.id('R'), 'City: Dallas', '"Dallas"', null, false)$$, '22023', null, '... confirmed or not');
reset role;
update grant_facts set state = 'expired' where id = pg_temp.id('D2');
set local role authenticated;
select throws_ok($$select grant_fact_edit(pg_temp.id('D2'), 'Fifteen staff', '{"count": 15, "basis": "payroll"}', null, false)$$, '22023', null,
  'an expired fact is not replaced unconfirmed');
select lives_ok($$select grant_fact_edit(pg_temp.id('D2'), 'Fifteen staff', '{"count": 15, "basis": "payroll"}', 'the 2026 payroll', true)$$,
  '... it is replaced with a checked, confirmed answer');

select * from finish();
rollback;
