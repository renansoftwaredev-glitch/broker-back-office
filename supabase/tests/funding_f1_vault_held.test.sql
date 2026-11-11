begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(24);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2g (C463, ruling EN730; funding spec §14.1, §14.3, §13.4; task-f1-6b-review.md I1): an item counts once the deal's vault holds
-- it, whoever put it there and on any link or none, and the deal page (deal_items_held), the portal (link_items_held, link_portal_view) and
-- the send (client_message_items) read the one rule, private.funding_items_held. Only "held" leaves the vault: item keys, never a file
-- name or a value.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan); S = staff assigned to A, without the vault grant;
-- O = a user of no agency. One deal per contact, named for its case; files are put straight into vault_documents.
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into contacts (client_id, first_name, email)
  select c.id, v.d, lower(v.d) || '@example.test' from clients c,
  (values ('Staff3'), ('Staff2'), ('Gone'), ('Waits'), ('Okayed'), ('Swapped'), ('Quarter'), ('Twice'), ('Mixed'), ('NotStatement'), ('Numbers'),
          ('Itin'), ('NoEin'), ('OldEin'), ('BothIds'), ('Photo'), ('OnContact'), ('Later'), ('Moved'), ('Untyped'), ('Other')) v (d);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, k.first_name from pipeline_stages s join contacts k on k.client_id = s.client_id where k.first_name <> 'Other';

create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients $$;
create function pg_temp.held(p_deal text) returns text language sql stable as $$
  select p_deal || ':' || array_to_string(private.funding_items_held(pg_temp.a(), pg_temp.deal(p_deal)), ',')
$$;
-- a file on the deal (or, p_on_deal false, on its contact only), stored unless said otherwise
create function pg_temp.file(p_deal text, p_class text, p_source text default 'staff', p_status text default 'stored', p_on_deal boolean default true)
returns bigint language sql as $$
  insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path, disposed_at)
  select o.client_id, o.contact_id, case when p_on_deal then o.id end, p_class,
         replace(p_class, '_', '-') || '-' || (select count(*) + 1 from public.vault_documents) || '.pdf', 'application/pdf', 100, p_status, p_source,
         o.client_id || '/' || gen_random_uuid(), case when p_status = 'disposed' then now() end
  from public.opportunities o where o.name = p_deal
  returning id
$$;
-- a read of a file: saved ('read', one statement period ending in each month given) or not yet ('queued')
create function pg_temp.read(p_doc bigint, p_status text, p_months date[] default '{}') returns void language plpgsql as $$
declare
  v_read bigint;
begin
  insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, read_at)
  select d.client_id, d.opportunity_id, d.id, p_status, case when p_status = 'read' then now() end from public.vault_documents d where d.id = p_doc
  returning id into v_read;
  insert into public.statement_periods (client_id, read_id, opportunity_id, period_start, period_end)
  select d.client_id, v_read, d.opportunity_id, m, (m + interval '1 month' - interval '1 day')::date from public.vault_documents d, unnest(p_months) m where d.id = p_doc;
end $$;
-- F1-2h (C465): the first day of the month p_back months before the client's month (the item asks for the 3 before it)
create function pg_temp.m(p_back int) returns date language sql stable as $$
  select (date_trunc('month', private.client_today(pg_temp.a())) - p_back * interval '1 month')::date
$$;
create function pg_temp.value(p_deal text, p_kind text, p_disposed boolean default false) returns void language sql as $$
  insert into public.vault_values (client_id, contact_id, kind, last4, disposed_at)
  select o.client_id, o.contact_id, p_kind, '1234', case when p_disposed then now() end from public.opportunities o where o.name = p_deal
$$;
create function pg_temp.link(p_name text) returns bigint language sql stable as $$
  select id from public.document_links where token_hash = sha256(convert_to('own-' || p_name, 'UTF8'))
$$;
create function pg_temp.make_link(p_deal text) returns void language sql as $$
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || p_deal, 'UTF8')), now() + interval '14 days', now()
  from public.opportunities o where o.name = p_deal
$$;
create function pg_temp.ask(p_deal text, p_pos int, p_class text, p_key text, p_status text, p_doc bigint default null) returns void language sql as $$
  insert into public.document_requests (client_id, link_id, kind, position, title, class, status, item_key, vault_document_id, reason)
  select l.client_id, l.id, 'document', p_pos, 'Request ' || p_pos, p_class, p_status, p_key, p_doc, case when p_status = 'replace' then 'Cut off' end
  from public.document_links l where l.id = pg_temp.link(p_deal)
$$;
create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_o() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '55555555-5555-5555-5555-555555555555', 'session_id', '55555555-5555-5555-5555-555555555555', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create temp table ids (name text primary key, id bigint);
grant select, insert on ids to authenticated, service_role;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- the files and values (F1-2h, C465: a statement counts the months its read covers, so the statements below are read for the latest months)
select pg_temp.read(pg_temp.file('Staff3', 'bank_statement'), 'read', array[pg_temp.m(n)]) from generate_series(1, 3) n;
select pg_temp.read(pg_temp.file('Staff2', 'bank_statement'), 'read', array[pg_temp.m(n)]) from generate_series(1, 2) n;
select pg_temp.file('Gone', 'bank_statement') from generate_series(1, 2);
select pg_temp.file('Gone', 'bank_statement', 'staff', 'disposed');
select pg_temp.file('Gone', 'bank_statement', 'staff', 'pending');
select pg_temp.make_link(v.d) from (values ('Waits'), ('Okayed'), ('Swapped'), ('Later'), ('Moved'), ('Untyped')) v (d);
-- Waits: three statements the client sent, each still waiting for a person; Okayed: three accepted, on an old link's untyped requests
select pg_temp.ask('Waits', n, 'bank_statement', 'bank_statements', 'received', pg_temp.file('Waits', 'bank_statement', 'link')) from generate_series(1, 3) n;
select pg_temp.ask('Okayed', n, 'bank_statement', null, 'accepted', pg_temp.file('Okayed', 'bank_statement', 'link')) from generate_series(1, 3) n;
select pg_temp.read(r.vault_document_id, 'read', array[pg_temp.m(r.position)]) from document_requests r where r.link_id in (pg_temp.link('Waits'), pg_temp.link('Okayed'));
-- Swapped: three the client sent, each asked to replace (one still on its request, two left on none once replaced)
select pg_temp.ask('Swapped', 1, 'bank_statement', 'bank_statements', 'replace', pg_temp.file('Swapped', 'bank_statement', 'link'));
select pg_temp.file('Swapped', 'bank_statement', 'link') from generate_series(1, 2);
select pg_temp.read(pg_temp.file('Quarter', 'bank_statement'), 'read', array[pg_temp.m(3), pg_temp.m(2), pg_temp.m(1)]);
select pg_temp.read(pg_temp.file('Twice', 'bank_statement'), 'read', array[pg_temp.m(n)]) from (values (3), (3), (2)) v (n);
select pg_temp.read(pg_temp.file('Mixed', 'bank_statement'), 'read', array[pg_temp.m(n)]) from (values (3), (2)) v (n);
select pg_temp.read(pg_temp.file('Mixed', 'bank_statement'), 'queued');
select pg_temp.read(pg_temp.file('NotStatement', 'bank_statement'), 'read', array[pg_temp.m(n)]) from (values (3), (2)) v (n);
select pg_temp.read(pg_temp.file('NotStatement', 'bank_statement'), 'read'); -- read: not a statement, no period
select pg_temp.value('Numbers', k) from unnest(array['ssn', 'dob', 'ein']) k;
select pg_temp.value('Itin', k) from unnest(array['itin', 'dob', 'ein']) k;
select pg_temp.value('NoEin', k) from unnest(array['ssn', 'dob', 'account_number']) k;
select pg_temp.value('OldEin', k, k = 'ein') from unnest(array['ssn', 'dob', 'ein']) k;
select pg_temp.value('BothIds', k) from unnest(array['ssn', 'itin', 'dob']) k; -- an SSN and an ITIN are one number, so no EIN
select pg_temp.file('Photo', 'identity'), pg_temp.file('Photo', 'tax_return');
select pg_temp.file('OnContact', c, 'staff', 'stored', false) from unnest(array['identity', 'tax_return', 'bank_statement', 'bank_statement', 'bank_statement']) c;
select pg_temp.file('OnContact', 'business_document');
-- Later: the link asks the statements (waiting) and an owner ID (accepted); the statements arrive in the vault further down
select pg_temp.ask('Later', 1, 'bank_statement', 'bank_statements', 'needed'), pg_temp.ask('Later', 2, 'identity', 'owner_id', 'accepted');
-- Moved: its deal holds three statements, and the deal moved to another contact after the link was made
select pg_temp.read(pg_temp.file('Moved', 'bank_statement'), 'read', array[pg_temp.m(n)]) from generate_series(1, 3) n;
select pg_temp.ask('Moved', 1, 'bank_statement', 'bank_statements', 'needed');
update opportunities set contact_id = (select id from contacts where first_name = 'Other') where name = 'Moved';
-- Untyped: its deal holds three statements; its link asks an owner ID (accepted) and a document with no item key, still waiting
select pg_temp.read(pg_temp.file('Untyped', 'bank_statement'), 'read', array[pg_temp.m(n)]) from generate_series(1, 3) n;
select pg_temp.ask('Untyped', 1, 'identity', 'owner_id', 'accepted'), pg_temp.ask('Untyped', 2, 'business_document', null, 'needed');

-- ---------------------------------------------------------------- grants and the definers' guards

select ok(not has_function_privilege('anon', 'private.funding_items_held(bigint, bigint)', 'execute')
          and not has_function_privilege('authenticated', 'private.funding_items_held(bigint, bigint)', 'execute')
          and not has_function_privilege('service_role', 'private.funding_items_held(bigint, bigint)', 'execute'),
  'the rule is no API role''s: only the definers read it');
select is(array[has_function_privilege('anon', 'public.deal_items_held(bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.deal_items_held(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.deal_items_held(bigint)', 'execute'),
                has_function_privilege('anon', 'public.link_items_held(bigint, bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.link_items_held(bigint, bigint)', 'execute'),
                has_function_privilege('service_role', 'public.link_items_held(bigint, bigint)', 'execute')],
  array[false, true, false, false, false, true],
  'the deal page''s read is a member''s only, the portal''s the service role''s only');
select is(array(select p.proname || ' ' || p.prosecdef || ' ' || coalesce(array_to_string(p.proconfig, ','), '-') from pg_proc p
                where p.oid in ('public.deal_items_held(bigint)'::regprocedure, 'public.link_items_held(bigint, bigint)'::regprocedure,
                                'public.link_portal_view(bigint, bytea)'::regprocedure,
                                'private.client_message_link_items(bigint, bigint, text, text[])'::regprocedure,
                                'private.funding_items_held(bigint, bigint)'::regprocedure)
                order by p.proname),
  array['client_message_link_items false search_path=""', 'deal_items_held true search_path=""', 'funding_items_held false search_path=""',
        'link_items_held true search_path=""', 'link_portal_view true search_path=""'],
  'the three definers run with an empty search path, and the two helpers too');

-- ---------------------------------------------------------------- the rule

select is(array[pg_temp.held('Staff3'), pg_temp.held('Staff2')], array['Staff3:bank_statements', 'Staff2:'],
  'three statements staff put in the vault, read for the latest 3 months, hold the statements item; two months do not');
select is(pg_temp.held('Gone'), 'Gone:', 'a disposed file and an upload never finished do not count');
select is(array[pg_temp.held('Okayed'), pg_temp.held('Waits'), pg_temp.held('Swapped')], array['Okayed:bank_statements', 'Waits:', 'Swapped:'],
  'a file the client sent counts once a person accepted it, on any request; not while it waits for review, nor once asked to replace');
select is(array[pg_temp.held('Quarter'), pg_temp.held('Twice'), pg_temp.held('Mixed'), pg_temp.held('NotStatement')],
  array['Quarter:bank_statements', 'Twice:', 'Mixed:', 'NotStatement:'],
  'a read statement counts the months it covers (one file of three months holds, three files of two months do not); F1-2h (C465): one not read yet counts no month; one read as no statement counts none');
select is(array[pg_temp.held('Numbers'), pg_temp.held('Itin'), pg_temp.held('NoEin'), pg_temp.held('OldEin'), pg_temp.held('BothIds')],
  array['Numbers:details', 'Itin:details', 'NoEin:', 'OldEin:', 'BothIds:'],
  'the identity numbers hold once the contact has an SSN or ITIN, the date of birth and the EIN, none disposed (the portal''s own done rule)');
select is(array[pg_temp.held('Photo'), pg_temp.held('OnContact')], array['Photo:owner_id,tax_return', 'OnContact:'],
  'a photo ID and a tax return each hold their item; files on the contact only, or of a class many items share, hold nothing');
select is(private.funding_items_held(pg_temp.a(), null), '{}'::text[], 'no deal holds nothing');

-- ---------------------------------------------------------------- the deal page's read: a member learns "held" only

insert into ids select 'staff3', pg_temp.deal('Staff3');
select pg_temp.as_s();
select is((select vault from public.client_powers(pg_temp.a())), false, 'S has no vault grant');
select is(public.deal_items_held(pg_temp.deal('Staff3')) || public.deal_items_held(pg_temp.deal('Numbers')) || public.deal_items_held(pg_temp.deal('Photo')),
  '{bank_statements,details,owner_id,tax_return}'::text[],
  'a member without the vault grant reads which items are held, and nothing else: no file name, no value');
reset role;
select pg_temp.as_o();
select throws_ok(format('select public.deal_items_held(%s)', (select id from ids where name = 'staff3')), '42501', 'client not found', 'a user who cannot reach the client is refused');
select pg_temp.as_s();
select throws_ok('select public.deal_items_held(-1)', '42501', 'client not found', 'a deal that does not exist is refused the same way');
reset role;

-- ---------------------------------------------------------------- the send: a reminder already queued skips once the vault holds its item

create function pg_temp.items(p_name text) returns text language sql as $$
  select string_agg(i ->> 'item_key' || ':' || (i ->> 'status'), ',' order by n)
  from jsonb_array_elements(public.client_message_items(pg_temp.a(), (select id from ids where name = p_name)) -> 'items') with ordinality x (i, n)
$$;
grant execute on function pg_temp.items(text) to service_role;
select pg_temp.as_s();
insert into ids select 'later', public.client_message_approve(pg_temp.deal('Later'), 'documents_missing', '{}', '{bank_statements}', true);
reset role;
set local role service_role;
select is(pg_temp.items('later'), 'bank_statements:needed', 'before: the approved reminder chain asks the statements, still waiting');
select is(public.link_items_held(pg_temp.a(), pg_temp.link('Later')), '{}'::text[], 'before: the portal reads nothing held');
select is(public.link_portal_view(pg_temp.a(), sha256(convert_to('own-Later', 'UTF8'))) #> '{file,items_accepted_at}', 'null'::jsonb,
  'before: the portal''s file has not every item accepted');
reset role;
select pg_temp.read(pg_temp.file('Later', 'bank_statement'), 'read', array[pg_temp.m(n)]) from generate_series(1, 3) n; -- staff upload the three statements, read
set local role service_role;
select is(pg_temp.items('later'), 'bank_statements:accepted',
  'after: the send reads the statements as in hand, so the queued email and its reminders skip themselves (RECEIVED), as F1-2b''s skip does');

-- ---------------------------------------------------------------- the portal reads the same answer

select is(public.link_items_held(pg_temp.a(), pg_temp.link('Later')), '{bank_statements}'::text[], 'the portal''s read holds the statements');
select is(public.link_portal_view(pg_temp.a(), sha256(convert_to('own-Later', 'UTF8'))) -> 'held', '["bank_statements"]'::jsonb,
  'the portal''s file view says which items are held');
select isnt(public.link_portal_view(pg_temp.a(), sha256(convert_to('own-Later', 'UTF8'))) #> '{file,items_accepted_at}', 'null'::jsonb,
  'the portal''s file now has every item accepted: the waiting statements request is held');
select is(array[public.link_items_held(pg_temp.a(), pg_temp.link('Moved'))::text,
                public.link_portal_view(pg_temp.a(), sha256(convert_to('own-Moved', 'UTF8'))) ->> 'held'],
  array['{}', '[]'], 'a link whose deal is no longer its contact''s reads nothing held, though the deal holds three statements');
select is(public.link_portal_view(pg_temp.a(), sha256(convert_to('own-Untyped', 'UTF8'))) #> '{file,items_accepted_at}', 'null'::jsonb,
  'a request with no item key still waiting keeps the file from every item accepted, whatever the vault holds');
reset role;
select pg_temp.as_s();
select is(public.deal_items_held(pg_temp.deal('Later')), '{bank_statements}'::text[], 'the deal page reads the same answer as the portal and the send');
reset role;

select * from finish();
rollback;
