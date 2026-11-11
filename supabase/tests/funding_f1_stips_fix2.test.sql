begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(21);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2b fix round 2 (ruling EN706; task-f1-2b-rereview.md RR-I1, RR-M1, RR-M3): reminder chains on different links never stop each
-- other; a reminder gives way only to a chain that is still live; "every item" goes where something still waits.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan). Bayview asks conditions on every deal. Deals, one
-- contact each:
--   Cross (Ada) and Back (Bo): an older link (an hour ago) asking bank statements, a newer one asking an owner ID, both needed;
--   Titles (Cy): an older link asking Bayview's title-only stip "A menu"; a newer link and its stip "A lease" come later in the file;
--   Live (Dot): one link asking bank statements and an owner ID;
--   Wait (Eve): an older link asking bank statements (needed), a newer one asking an owner ID (received).
-- S = staff assigned to A
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into contacts (client_id, first_name, email)
  select c.id, v.f, lower(v.f) || '@example.test' from clients c, (values ('Ada'), ('Bo'), ('Cy'), ('Dot'), ('Eve'), ('Fay'), ('Gus'), ('Hal'), ('Ivy')) v (f);
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, v.d
  from pipeline_stages s join contacts k on k.client_id = s.client_id
  join (values ('Ada', 'Cross'), ('Bo', 'Back'), ('Cy', 'Titles'), ('Dot', 'Live'), ('Eve', 'Wait'),
               ('Fay', 'Ids1'), ('Gus', 'Ids2'), ('Hal', 'Spread'), ('Ivy', 'Gone')) v (f, d) on v.f = k.first_name;
insert into lenders (client_id, name, class, status) select id, 'Bayview', 'term', 'active' from clients;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '2 days', '{}' from opportunities o, lenders l;
insert into submission_stips (client_id, submission_id, title, status)
  select u.client_id, u.id, v.t, 'asked_of_client' from submissions u join opportunities o on o.id = u.opportunity_id
  join (values ('Titles', 'A menu'), ('Titles', 'A lease')) v (d, t) on v.d = o.name;
create function pg_temp.link(p_name text) returns bigint language sql stable as $$
  select id from public.document_links where token_hash = sha256(convert_to('own-' || p_name, 'UTF8'))
$$;
create function pg_temp.make_link(p_deal text, p_name text, p_ago interval) returns void language sql as $$
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || p_name, 'UTF8')), now() + interval '14 days', now() - p_ago
  from public.opportunities o where o.name = p_deal
$$;
create function pg_temp.ask(p_link text, p_pos int, p_kind text, p_title text, p_status text, p_key text) returns void language sql as $$
  insert into public.document_requests (client_id, link_id, kind, position, title, class, status, item_key, stip_id)
  select l.client_id, l.id, p_kind, p_pos, p_title, 'business_document', p_status, p_key,
         (select s.id from public.submission_stips s where s.title = p_title)
  from public.document_links l where l.id = pg_temp.link(p_link)
$$;
select pg_temp.make_link(v.d, v.n, v.ago)
from (values ('Cross', 'Cross-old', interval '1 hour'), ('Cross', 'Cross-new', interval '0'), ('Back', 'Back-old', interval '1 hour'),
             ('Back', 'Back-new', interval '0'), ('Titles', 'Titles-old', interval '1 hour'), ('Live', 'Live', interval '0'),
             ('Wait', 'Wait-old', interval '1 hour'), ('Wait', 'Wait-new', interval '0'),
             ('Ids1', 'Ids1', interval '0'), ('Ids2', 'Ids2', interval '0'), ('Spread', 'Spread-old', interval '1 hour'), ('Gone', 'Gone', interval '0')) v (d, n, ago);
select pg_temp.ask(v.l, v.pos, v.kind, v.t, v.st, v.k)
from (values ('Cross-old', 1, 'document', 'Bank statements', 'needed', 'bank_statements'), ('Cross-new', 1, 'document', 'An owner ID', 'needed', 'owner_id'),
             ('Back-old', 1, 'document', 'Bank statements', 'needed', 'bank_statements'), ('Back-new', 1, 'document', 'An owner ID', 'needed', 'owner_id'),
             ('Titles-old', 1, 'stip', 'A menu', 'needed', 'other'),
             ('Live', 1, 'document', 'Bank statements', 'needed', 'bank_statements'), ('Live', 2, 'document', 'An owner ID', 'needed', 'owner_id'),
             ('Wait-old', 1, 'document', 'Bank statements', 'needed', 'bank_statements'), ('Wait-new', 1, 'document', 'An owner ID', 'received', 'owner_id'),
             ('Ids1', 1, 'document', 'Bank statements', 'needed', 'bank_statements'), ('Ids2', 1, 'document', 'Bank statements', 'needed', 'bank_statements'),
             ('Spread-old', 1, 'document', 'Bank statements', 'needed', 'bank_statements'), ('Spread-old', 2, 'document', 'An owner ID', 'needed', 'owner_id'),
             ('Gone', 1, 'document', 'Bank statements', 'needed', 'bank_statements'), ('Gone', 2, 'document', 'An owner ID', 'needed', 'owner_id'))
  v (l, pos, kind, t, st, k);

create temp table ids (name text primary key, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.approve(p_name text, p_deal text, p_template text, p_keys text[] default '{}', p_reminders boolean default false) returns void
language sql as $$ insert into ids select p_name, public.client_message_approve(pg_temp.deal(p_deal), p_template, '{}', p_keys, p_reminders) $$;
create function pg_temp.items(p_id bigint) returns jsonb language sql as $$ select public.client_message_items((select id from public.clients), p_id) $$;
create function pg_temp.keys(p_id bigint) returns text language sql as $$
  select coalesce(string_agg(i ->> 'item_key' || ':' || (i ->> 'status'), ',' order by n), '') from jsonb_array_elements(pg_temp.items(p_id) -> 'items') with ordinality x (i, n)
$$;
-- replaced(name): each message of that approval, first then reminders, as the send would read "replaced" now
create function pg_temp.replaced(p_name text) returns text language sql as $$
  select string_agg(pg_temp.items(m.id) ->> 'replaced', ',' order by m.id)
  from public.client_messages m join public.client_messages f on f.id = pg_temp.id(p_name)
  where m.opportunity_id = f.opportunity_id and m.template = f.template and m.approved_at = f.approved_at
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- RR-I1: a chain on one link never stops, or gives way to, one on another

-- Cross: the bank statements by name with reminders (they go on the older link), then "every item" with reminders (on the newer link,
-- which asks only the owner ID). Back: the other order.
select pg_temp.as_s();
select pg_temp.approve('cross bank', 'Cross', 'documents_missing', '{bank_statements}', true);
select pg_temp.approve('cross every', 'Cross', 'documents_missing', '{}', true);
select pg_temp.approve('back every', 'Back', 'documents_missing', '{}', true);
select pg_temp.approve('back bank', 'Back', 'documents_missing', '{bank_statements}', true);
reset role;
select is((select array[link_id = pg_temp.link('Cross-old'), (select link_id from client_messages where id = pg_temp.id('cross every')) = pg_temp.link('Cross-new')]
           from client_messages where id = pg_temp.id('cross bank')), array[true, true],
  'the two chains sit on two links: the bank statements on the older, "every item" on the newer');
set local role service_role;
select is(pg_temp.replaced('cross bank') || ' | ' || pg_temp.keys(pg_temp.id('cross bank')), 'false,false,false,false | bank_statements:needed',
  'RR-I1: a newer "every item" chain on another link does not replace the bank statements'' chain: the client is still emailed about them');
select is(pg_temp.replaced('cross every') || ' | ' || pg_temp.keys(pg_temp.id('cross every')), 'false,false,false,false | owner_id:needed',
  'RR-I1: ... and runs its own chain for its own link''s owner ID');
select is(pg_temp.replaced('back bank'), 'false,false,false,false',
  'RR-I1, the other order: the bank statements'' reminders never give way to an older "every item" chain on another link that does not ask for them');
select is(pg_temp.replaced('back every'), 'false,false,false,false', 'RR-I1: ... and that chain runs as well');
reset role;

-- Titles: a title-only stip asked and its email approved on the only link; later staff make a newer link, a second title-only stip is
-- asked there, and its email approved (stip_ask_client uses the newest link)
select pg_temp.as_s();
select pg_temp.approve('menu', 'Titles', 'stip_requested', '{other}', true);
reset role;
select pg_temp.make_link('Titles', 'Titles-new', interval '0');
select pg_temp.ask('Titles-new', 1, 'stip', 'A lease', 'needed', 'other');
select pg_temp.as_s();
select pg_temp.approve('lease', 'Titles', 'stip_requested', '{other}', true);
reset role;
set local role service_role;
select is(pg_temp.keys(pg_temp.id('menu')) || ' | ' || pg_temp.keys(pg_temp.id('lease')), 'other:needed | other:needed',
  'two title-only stips, each on its own link and in its own chain');
select is(pg_temp.replaced('menu') || ' | ' || pg_temp.replaced('lease'), 'false,false,false,false | false,false,false,false',
  'RR-I1: the newer title-only stip''s chain on the newer link does not stop the menu''s reminders on the older one');
reset role;

-- ---------------------------------------------------------------- RR-M1: a reminder gives way only to a chain still live

-- Live, one link: A asks the bank statements and the owner ID with reminders; B asks the same again without reminders (it replaces A),
-- and B's email has gone; then C asks the bank statements alone with reminders. A is replaced and B has nothing left to send, so C's
-- reminders are the only ones about the bank statements: they must go.
select pg_temp.as_s();
select pg_temp.approve('live a', 'Live', 'documents_missing', '{bank_statements,owner_id}', true);
select pg_temp.approve('live b', 'Live', 'documents_missing', '{bank_statements,owner_id}');
reset role;
update client_messages set status = 'sent' where id = pg_temp.id('live b'); -- as the engine's send leaves it
select pg_temp.as_s();
select pg_temp.approve('live c', 'Live', 'documents_missing', '{bank_statements}', true);
reset role;
set local role service_role;
select is(pg_temp.replaced('live a'), 'true,true,true,true', 'B replaces A''s chain (the same items approved again)');
select is(pg_temp.replaced('live c'), 'false,false,false,false',
  'RR-M1: C''s reminders do not give way to A, which is replaced (its rows still queued), so the bank statements are reminded');
reset role;

-- ---------------------------------------------------------------- RR-M3: "every item" goes where something still waits

-- Wait: the newer link's owner ID has arrived; the older link's bank statements still wait
select pg_temp.as_s();
select pg_temp.approve('wait every', 'Wait', 'documents_missing');
reset role;
select is((select link_id from client_messages where id = pg_temp.id('wait every')), pg_temp.link('Wait-old'),
  'RR-M3: "every item" goes on the newest open link that still waits for an item, not on the newest that asks one');
set local role service_role;
select is(pg_temp.keys(pg_temp.id('wait every')), 'bank_statements:needed', 'RR-M3: ... so its email asks for the bank statements');
reset role;
update document_requests set status = 'received' where link_id = pg_temp.link('Wait-old');
select pg_temp.as_s();
select throws_ok($$select pg_temp.approve('wait again', 'Wait', 'documents_missing')$$, '22023', 'We already have everything this message asks for.',
  'RR-M3: "already sent" only once no open link of the deal waits for anything');
select throws_ok($$select pg_temp.approve('wait owner', 'Wait', 'documents_missing', '{owner_id}')$$, '22023',
  'We already have everything this message asks for.', 'naming items keeps today''s rule: the newest link that asks them, all received');
reset role;

-- ---------------------------------------------------------------- RR2-I1: "every item" never covers the identity numbers it never asks

-- Ids1 and Ids2: a link waiting for the bank statements and the identity numbers (the secure step, kind details). "Every item" reads
-- documents and stips only, so it must never replace, or take the reminders of, a chain that names the identity numbers.
insert into document_requests (client_id, link_id, kind, position, status, item_key)
  select l.client_id, l.id, 'details', 2, 'needed', 'details' from document_links l where l.id in (pg_temp.link('Ids1'), pg_temp.link('Ids2'));
select pg_temp.as_s();
select pg_temp.approve('ids1 every', 'Ids1', 'documents_missing', '{}', true);
select pg_temp.approve('ids1 details', 'Ids1', 'documents_missing', '{details}', true);
select pg_temp.approve('ids2 details', 'Ids2', 'documents_missing', '{details}', true);
select pg_temp.approve('ids2 every', 'Ids2', 'documents_missing', '{}', true);
reset role;
set local role service_role;
select is(pg_temp.keys(pg_temp.id('ids1 every')) || ' | ' || pg_temp.keys(pg_temp.id('ids1 details')), 'bank_statements:needed | details:needed',
  '"every item" asks the bank statements; the identity numbers are asked only by name');
select is(pg_temp.replaced('ids1 details'), 'false,false,false,false',
  'RR2-I1: the identity numbers'' reminders never give way to an older "every item" chain, which never asks for them');
select is(pg_temp.replaced('ids2 details'), 'false,false,false,false',
  'RR2-I1, the other order: a newer "every item" chain never replaces the identity numbers'' chain');
select is(pg_temp.replaced('ids1 every') || ' | ' || pg_temp.replaced('ids2 every'), 'false,false,false,false | false,false,false,false',
  'RR2-I1: and each "every item" chain runs for the bank statements');
reset role;

-- ---------------------------------------------------------------- RR2-M1: the "still live" test reads the same link and no cancelled approval

-- Spread: "every item" with reminders on the only link (bank statements, owner ID); later a newer link asking the articles gets its own
-- "every item"; then the bank statements by name on the first link. The first link's "every item" chain is still live there (the newer
-- chain is on another link), so the bank statements' reminders give way to it.
select pg_temp.as_s();
select pg_temp.approve('spread every', 'Spread', 'documents_missing', '{}', true);
reset role;
select pg_temp.make_link('Spread', 'Spread-new', interval '0');
select pg_temp.ask('Spread-new', 1, 'document', 'Articles', 'needed', 'articles');
select pg_temp.as_s();
select pg_temp.approve('spread every new', 'Spread', 'documents_missing', '{}', true);
select pg_temp.approve('spread bank', 'Spread', 'documents_missing', '{bank_statements}', true);
reset role;
select is((select array[link_id = pg_temp.link('Spread-old'), (select link_id from client_messages where id = pg_temp.id('spread every new')) = pg_temp.link('Spread-new'),
                        (select link_id from client_messages where id = pg_temp.id('spread bank')) = pg_temp.link('Spread-old')]
           from client_messages where id = pg_temp.id('spread every')), array[true, true, true], 'the two "every item" chains on two links, the bank statements on the first');
set local role service_role;
select is(pg_temp.replaced('spread bank'), 'false,true,true,true',
  'RR2-M1: the first link''s "every item" chain is live (a newer chain on another link does not end it), so the bank statements'' reminders give way to it');
reset role;

-- Gone: A asks the bank statements and the owner ID with reminders; B asks the same again with reminders, then staff cancel B; then C asks
-- the bank statements alone with reminders. B was cancelled, so A is live again and C's reminders give way to it.
select pg_temp.as_s();
select pg_temp.approve('gone a', 'Gone', 'documents_missing', '{bank_statements,owner_id}', true);
select pg_temp.approve('gone b', 'Gone', 'documents_missing', '{bank_statements,owner_id}', true);
select is(client_message_cancel(pg_temp.id('gone b')), 4, 'B and its reminders are cancelled before any went');
select pg_temp.approve('gone c', 'Gone', 'documents_missing', '{bank_statements}', true);
reset role;
set local role service_role;
select is(pg_temp.replaced('gone a') || ' | ' || pg_temp.replaced('gone c'), 'false,false,false,false | false,true,true,true',
  'RR2-M1: a cancelled approval ends no chain: A runs again, and C''s reminders give way to it');
reset role;

select * from finish();
rollback;
