begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(16);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2g fix round 1 (ruling EN734; task-f1-2g-review.md I1, M2, M3, M4):
--  * I1: what the vault holds fills the catalogue's own asks, never a lender's condition: a lender asking for the newest statement, a second
--    owner's ID or a newer tax return is emailed and waits on the portal, one condition or several in one press;
--  * M2: the link's "Documents still missing" task counts what the vault holds, and recounts when a file is stored or a read lands;
--  * M3: an approval refused because everything is in hand does not say the client sent it;
--  * M4 (with N1): a several-condition press whose new link was turned off is pressed again and goes on a new link.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan); S = staff assigned to A. One deal per contact, named
-- for its case; Harbor has a submission on every deal; files are put straight into vault_documents, as staff uploads store them.
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into contacts (client_id, first_name, email)
  select c.id, v.d, lower(v.d) || '@example.test' from clients c,
  (values ('Lender1'), ('Lender2'), ('Task1'), ('Task2'), ('Task3'), ('Words'), ('Again')) v (d);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, k.first_name from pipeline_stages s join contacts k on k.client_id = s.client_id;
insert into lenders (client_id, name, class, status) select id, 'Harbor', 'term', 'active' from clients;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '2 days', '{}' from opportunities o, lenders l;
insert into submission_stips (client_id, submission_id, title, item_key, status)
  select u.client_id, u.id, v.t, v.k, 'requested' from submissions u join opportunities o on o.id = u.opportunity_id
  join (values ('Lender1', 'Your newest bank statement', 'bank_statements'), ('Lender2', 'October''s bank statement', 'bank_statements'),
               ('Lender2', 'The second owner''s ID', 'owner_id'), ('Task3', 'Your September statement', 'bank_statements'),
               ('Again', 'A voided business check', 'voided_check'), ('Again', 'A letter from your landlord', 'landlord_letter')) v (d, t, k) on v.d = o.name;

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients $$;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.stip(p_title text) returns bigint language sql stable as $$ select id from public.submission_stips where title = p_title $$;
create function pg_temp.file(p_deal text, p_class text) returns bigint language sql as $$
  insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select o.client_id, o.contact_id, o.id, p_class, replace(p_class, '_', '-') || '-' || (select count(*) + 1 from public.vault_documents) || '.pdf',
         'application/pdf', 100, 'stored', 'staff', o.client_id || '/' || gen_random_uuid()
  from public.opportunities o where o.name = p_deal
  returning id
$$;
-- F1-2h (C465): the first day of the month p_back months before the client's month, and a statement staff stored and the reader read for
-- that month (the worker's order: the period, then the status)
create function pg_temp.m(p_back int) returns date language sql stable as $$
  select (date_trunc('month', private.client_today(pg_temp.a())) - p_back * interval '1 month')::date
$$;
create function pg_temp.statement(p_deal text, p_back int) returns void language plpgsql as $$
declare
  v_doc bigint := pg_temp.file(p_deal, 'bank_statement');
  v_read bigint;
begin
  insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status)
  select d.client_id, d.opportunity_id, d.id, 'reading' from public.vault_documents d where d.id = v_doc returning id into v_read;
  insert into public.statement_periods (client_id, read_id, opportunity_id, period_start, period_end)
  select r.client_id, r.id, r.opportunity_id, pg_temp.m(p_back), (pg_temp.m(p_back) + interval '1 month' - interval '1 day')::date from public.statement_reads r where r.id = v_read;
  update public.statement_reads set status = 'read', read_at = now() where id = v_read;
end $$;
create function pg_temp.link(p_name text) returns bigint language sql stable as $$
  select id from public.document_links where token_hash = sha256(convert_to('own-' || p_name, 'UTF8'))
$$;
create function pg_temp.make_link(p_deal text) returns void language sql as $$
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || p_deal, 'UTF8')), now() + interval '14 days', now()
  from public.opportunities o where o.name = p_deal
$$;
-- the link's "Documents still missing" task, made before its requests as document_link_create makes it (the guard's marker)
create function pg_temp.task(p_deal text) returns void language plpgsql as $$
declare
  v_link bigint := pg_temp.link(p_deal);
  v_task bigint;
begin
  insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at)
  select l.client_id, l.contact_id, l.opportunity_id, 'Documents still missing', now() + interval '2 days' from public.document_links l where l.id = v_link
  returning id into v_task;
  perform set_config('trifecta.link_reminder', v_link::text, true);
  update public.document_links set reminder_task_id = v_task where id = v_link;
  perform set_config('trifecta.link_reminder', '', true);
end $$;
create function pg_temp.task_now(p_deal text) returns text language sql stable as $$
  select t.title || case when t.done_at is null then ' (open)' else ' (done)' end
  from public.tasks t join public.document_links l on l.reminder_task_id = t.id where l.id = pg_temp.link(p_deal)
$$;
create function pg_temp.ask(p_deal text, p_pos int, p_class text, p_key text, p_status text, p_stip text default null) returns void language sql as $$
  insert into public.document_requests (client_id, link_id, kind, position, title, class, status, item_key, stip_id)
  select l.client_id, l.id, case when p_stip is null then 'document' else 'stip' end, p_pos, 'Request ' || p_pos, p_class, p_status, p_key, pg_temp.stip(p_stip)
  from public.document_links l where l.id = pg_temp.link(p_deal)
$$;
create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create temp table ids (name text primary key, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.items(p_name text) returns text language sql as $$
  select string_agg(i ->> 'item_key' || ':' || (i ->> 'status'), ',' order by n)
  from jsonb_array_elements(public.client_message_items(pg_temp.a(), (select id from ids where name = p_name)) -> 'items') with ordinality x (i, n)
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- Lender1 and Words: three statements staff uploaded, read for the latest 3 months; Lender1's link asks the statements (the application's
-- own ask, still waiting); Words' too. Lender2: three statements and a photo ID, and no link yet.
select pg_temp.statement(v.d, n) from (values ('Lender1'), ('Lender2'), ('Words')) v (d), generate_series(1, 3) n;
select pg_temp.file('Lender2', 'identity');
select pg_temp.make_link(v.d) from (values ('Lender1'), ('Words'), ('Task1'), ('Task2'), ('Task3')) v (d);
select pg_temp.ask('Lender1', 1, 'bank_statement', 'bank_statements', 'needed'), pg_temp.ask('Words', 1, 'bank_statement', 'bank_statements', 'needed');

-- ---------------------------------------------------------------- I1: a lender's condition is never held

select pg_temp.as_s();
select is(public.stip_ask_client(pg_temp.stip('Your newest bank statement'), now() + interval '14 days', now() + interval '3 days'), null::bigint,
  'Harbor''s condition for the newest statement goes on the deal''s open link');
select lives_ok($$insert into ids select 'one', public.client_message_approve(pg_temp.deal('Lender1'), 'stip_requested', '{}', '{bank_statements}', true)$$,
  'I1: its email is approved, though the deal holds three statements');
select is(public.stips_ask_client(array[pg_temp.stip('October''s bank statement'), pg_temp.stip('The second owner''s ID')], now() + interval '14 days',
                                  now() + interval '3 days') is not null, true, 'in one press: the newest statement and a second owner''s ID, on a new link');
select lives_ok($$insert into ids select 'two', public.client_message_approve(pg_temp.deal('Lender2'), 'stip_requested', '{}', '{bank_statements,owner_id}', true)$$,
  'I1: ... and their one email is approved, though the deal holds statements and a photo ID');
reset role;
set local role service_role;
select is(pg_temp.items('one'), 'bank_statements:needed', 'I1: the send reads the condition as still waiting, so the email goes');
select is(pg_temp.items('two'), 'bank_statements:needed,owner_id:needed', 'I1: and counts both conditions of the press');
select is(public.link_portal_view(pg_temp.a(), sha256(convert_to('own-Lender1', 'UTF8'))) #> '{file,items_accepted_at}', 'null'::jsonb,
  'I1: the portal''s file waits for the condition (the application''s own statements request is held)');
reset role;

-- ---------------------------------------------------------------- M2: the link's staff task reads what the vault holds

-- Task1: the link asks the statements (waiting) and an owner ID (accepted); Task2: the statements; Task3: Harbor's statement condition
select pg_temp.task(v.d) from (values ('Task1'), ('Task2'), ('Task3')) v (d);
select pg_temp.ask('Task1', 1, 'bank_statement', 'bank_statements', 'needed'), pg_temp.ask('Task1', 2, 'identity', 'owner_id', 'accepted'),
       pg_temp.ask('Task2', 1, 'bank_statement', 'bank_statements', 'needed'),
       pg_temp.ask('Task3', 1, 'business_document', 'bank_statements', 'needed', 'Your September statement');
select is(array[pg_temp.task_now('Task1'), pg_temp.task_now('Task2'), pg_temp.task_now('Task3')],
  array['Documents still missing: 1 of 2 (open)', 'Documents still missing: 1 of 1 (open)', 'Documents still missing: 1 of 1 (open)'],
  'before: each task counts its waiting request');
select pg_temp.statement(v.d, n) from (values ('Task1'), ('Task3')) v (d), generate_series(1, 3) n;
select is(pg_temp.task_now('Task1'), 'Documents still missing: 0 of 2 (done)',
  'M2: staff upload the three statements and they are read, and the link''s task closes: nothing is left to chase');
select is(pg_temp.task_now('Task3'), 'Documents still missing: 1 of 1 (open)', 'M2, I1: a lender''s condition keeps its task open, whatever the vault holds');
-- Task2: one statement uploaded (one month), then read as a quarter: the read lands as the worker saves it (periods, then the status)
select pg_temp.file('Task2', 'bank_statement');
select is(pg_temp.task_now('Task2'), 'Documents still missing: 1 of 1 (open)', 'M2: one statement not read yet (F1-2h, C465: no month): still open');
with r as (insert into statement_reads (client_id, opportunity_id, vault_document_id, status)
           select d.client_id, d.opportunity_id, d.id, 'reading' from vault_documents d where d.opportunity_id = pg_temp.deal('Task2') returning id, client_id, opportunity_id)
insert into statement_periods (client_id, read_id, opportunity_id, period_start, period_end)
select r.client_id, r.id, r.opportunity_id, m, (m + interval '1 month' - interval '1 day')::date from r, unnest(array[pg_temp.m(3), pg_temp.m(2), pg_temp.m(1)]) m;
update statement_reads set status = 'read', read_at = now() where opportunity_id = pg_temp.deal('Task2');
select is(pg_temp.task_now('Task2'), 'Documents still missing: 0 of 1 (done)', 'M2: once the read shows the latest three months, the task closes');

-- ---------------------------------------------------------------- M3: the refusal says it is in hand, not that the client sent it

select pg_temp.as_s();
select throws_ok($$select public.client_message_approve(pg_temp.deal('Words'), 'documents_missing', '{}', '{bank_statements}', true)$$,
  '22023', 'We already have everything this message asks for.', 'M3: staff hold the statements: the refusal never says the client sent them');

-- ---------------------------------------------------------------- M4 with N1: a press whose new link was turned off, pressed again

insert into ids select 'first', public.stips_ask_client(array[pg_temp.stip('A voided business check'), pg_temp.stip('A letter from your landlord')],
                                                          now() + interval '14 days', now() + interval '3 days');
reset role;
update document_links set revoked_at = now() where id = (select id from ids where name = 'first'); -- the server could not issue it
select pg_temp.as_s();
insert into ids select 'again', public.stips_ask_client(array[pg_temp.stip('A voided business check'), pg_temp.stip('A letter from your landlord')],
                                                          now() + interval '14 days', now() + interval '3 days');
select is((select array[a.id is not null, a.id <> f.id] from ids a, ids f where a.name = 'again' and f.name = 'first'), array[true, true],
  'M4: pressing Ask again asks both conditions on a new link');
select is((select string_agg(r.title || ':' || r.status, ', ' order by r.position) from document_requests r where r.link_id = (select id from ids where name = 'again')),
  'A voided business check:needed, A letter from your landlord:needed', '... where both now wait');
reset role;

-- ---------------------------------------------------------------- fix round 2 (EN735, R1): the lock order on a disposal

-- Triggers on one event fire in name order: the recount (it locks the deal's link tasks) runs after statement_reads_disposed (it locks the
-- deal, then its reads), so a disposal takes the deal first and the task last, as every other path does.
select is(array(select t.tgname::text || ' ' || t.tgfoid::regprocedure::text from pg_trigger t
                where t.tgrelid = 'public.vault_documents'::regclass
                  and t.tgname in ('statement_reads_disposed', 'vault_documents_reminder_recount', 'document_link_reminder_vault')
                order by t.tgname),
  array['statement_reads_disposed private.statement_reads_disposed()', 'vault_documents_reminder_recount private.document_link_reminder_vault()'],
  'R1: the link task''s recount fires after statement_reads_disposed on vault_documents, under its new name only');

select * from finish();
rollback;
