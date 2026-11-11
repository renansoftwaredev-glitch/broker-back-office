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

-- Task F1-2b fix round 1 (ruling EN704; task-f1-2b-review.md I1, I2, M1, M2): which approved message runs its reminders, where an
-- approval goes and when it is refused, and what a message asks for at send.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan: the lender hub). Its deals, one contact each:
--   One (Ada) and Two (Bo): a link asking bank statements, an owner ID and the articles, for I1's two orders;
--   Pair (Cy): an older link (an hour ago) asking bank statements (needed) and the tax return (received), and a newer one asking an owner ID
--     and Harbor's landlord letter (Harbor declined), for I2;
--   Shut (Dot): lost, with an open link; Off (Eve): its only link turned off; Moved (Fay): its link is Gus's, the deal's former contact;
--   Stip (Hal): a link asking four lenders' stips, for C442's rule at send and M2: Bayview's voided check, landlord letter and profit and
--     loss, and Pier's payoff letter; Cove holds an offer.
-- M = owner of the agency   S = staff assigned to A
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r) on true;
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into contacts (client_id, first_name, email)
  select c.id, v.f, lower(v.f) || '@example.test' from clients c, (values ('Ada'), ('Bo'), ('Cy'), ('Dot'), ('Eve'), ('Fay'), ('Gus'), ('Hal')) v (f);
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, owner_user_id)
  select s.client_id, s.pipeline_id, s.id, k.id, v.d, '11111111-1111-1111-1111-111111111111'
  from pipeline_stages s
  join contacts k on k.client_id = s.client_id
  join (values ('Ada', 'One'), ('Bo', 'Two'), ('Cy', 'Pair'), ('Dot', 'Shut'), ('Eve', 'Off'), ('Gus', 'Moved'), ('Hal', 'Stip')) v (f, d) on v.f = k.first_name;
-- the links: each deal's own (Gus's for Moved, before Fay takes the deal), Pair's older one an hour back
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_at, revoked_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || v.n, 'UTF8')), now() + interval '14 days', now() - v.ago, x.off
  from opportunities o
  join (values ('One', 'One', interval '0'), ('Two', 'Two', interval '0'), ('Pair', 'Pair-old', interval '1 hour'), ('Pair', 'Pair-new', interval '0'),
               ('Shut', 'Shut', interval '0'), ('Off', 'Off', interval '0'), ('Moved', 'Moved', interval '0'), ('Stip', 'Stip', interval '0')) v (d, n, ago)
    on v.d = o.name
  cross join lateral (select case when v.n = 'Off' then now() end as off) x;
update opportunities set contact_id = (select id from contacts where first_name = 'Fay') where name = 'Moved';
set local session_replication_role = replica; -- a lost deal without a reason (the pipeline's rules are not under test here)
update opportunities set status = 'lost' where name = 'Shut';
set local session_replication_role = origin;
insert into lenders (client_id, name, class, status) select id, v.n, 'term', 'active' from clients, (values ('Bayview'), ('Harbor'), ('Pier'), ('Cove')) v (n);
insert into submissions (client_id, opportunity_id, lender_id, product, status, decline_code, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', v.st, case when v.st = 'declined' then 'credit' end, now() - interval '2 days', '{}'
  from opportunities o
  join (values ('Pair', 'Harbor', 'declined'), ('Stip', 'Bayview', 'stips_requested'), ('Stip', 'Pier', 'stips_requested'), ('Stip', 'Cove', 'offer')) v (d, n, st)
    on v.d = o.name
  join lenders l on l.name = v.n;
insert into submission_stips (client_id, submission_id, title, item_key, status)
  select u.client_id, u.id, v.t, v.k, 'asked_of_client'
  from submissions u join lenders l on l.id = u.lender_id
  join (values ('Harbor', 'A landlord letter', 'landlord_letter'), ('Bayview', 'A voided check', 'voided_check'), ('Bayview', 'A lease letter', 'landlord_letter'),
               ('Bayview', 'Profit and loss', 'pnl_ytd'), ('Pier', 'A payoff letter', 'payoff_letter')) v (n, t, k) on v.n = l.name;
create function pg_temp.link(p_name text) returns bigint language sql stable as $$
  select id from public.document_links where token_hash = sha256(convert_to('own-' || p_name, 'UTF8'))
$$;
insert into document_requests (client_id, link_id, kind, position, title, class, status, item_key, stip_id)
  select (select id from clients), pg_temp.link(v.l), v.kind, v.pos, v.t, 'business_document', v.st, v.k, (select id from submission_stips s where s.title = v.t)
  from (values ('One', 'document', 1, 'Bank statements', 'needed', 'bank_statements'), ('One', 'document', 2, 'An owner ID', 'needed', 'owner_id'),
               ('One', 'document', 3, 'Articles', 'needed', 'articles'),
               ('Two', 'document', 1, 'Bank statements', 'needed', 'bank_statements'), ('Two', 'document', 2, 'An owner ID', 'needed', 'owner_id'),
               ('Two', 'document', 3, 'Articles', 'needed', 'articles'),
               ('Pair-old', 'document', 1, 'Bank statements', 'needed', 'bank_statements'), ('Pair-old', 'document', 2, 'Tax return', 'received', 'tax_return'),
               ('Pair-new', 'document', 1, 'An owner ID', 'needed', 'owner_id'), ('Pair-new', 'stip', 2, 'A landlord letter', 'needed', 'landlord_letter'),
               ('Shut', 'document', 1, 'Bank statements', 'needed', 'bank_statements'), ('Off', 'document', 1, 'Bank statements', 'needed', 'bank_statements'),
               ('Moved', 'document', 1, 'Bank statements', 'needed', 'bank_statements'),
               ('Stip', 'stip', 1, 'A voided check', 'needed', 'voided_check'), ('Stip', 'stip', 2, 'A lease letter', 'needed', 'landlord_letter'),
               ('Stip', 'stip', 3, 'Profit and loss', 'needed', 'pnl_ytd'), ('Stip', 'stip', 4, 'A payoff letter', 'needed', 'payoff_letter')) v (l, kind, pos, t, st, k);

create temp table ids (name text primary key, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- approve(name, deal, template, keys, reminders): S approves; the first message's id is kept by name
create function pg_temp.approve(p_name text, p_deal text, p_template text, p_keys text[] default '{}', p_reminders boolean default false) returns void
language sql as $$ insert into ids select p_name, public.client_message_approve(pg_temp.deal(p_deal), p_template, '{}', p_keys, p_reminders) $$;
-- what the send reads for a message (as the service role, as the engine does)
create function pg_temp.items(p_id bigint) returns jsonb language sql as $$ select public.client_message_items((select id from public.clients), p_id) $$;
create function pg_temp.keys(p_id bigint) returns text language sql as $$
  select coalesce(string_agg(i ->> 'item_key' || ':' || (i ->> 'status'), ',' order by n), '') from jsonb_array_elements(pg_temp.items(p_id) -> 'items') with ordinality x (i, n)
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- replaced(name): each message of that approval (its first, then its reminders), as the send would read "replaced" for it now
create function pg_temp.replaced(p_name text) returns text language sql as $$
  select string_agg(pg_temp.items(m.id) ->> 'replaced', ',' order by m.id)
  from public.client_messages m join public.client_messages f on f.id = pg_temp.id(p_name)
  where m.opportunity_id = f.opportunity_id and m.template = f.template and m.approved_at = f.approved_at
$$;
grant execute on function pg_temp.replaced(text) to service_role;

-- ---------------------------------------------------------------- I1: one reminder chain, and none stopped for the other items

-- One: Monday's "every item" message with reminders, then Tuesday's for the bank statements alone, with reminders. Two: the other order.
select pg_temp.as_s();
select pg_temp.approve('one every', 'One', 'documents_missing', '{}', true);
select pg_temp.approve('one bank', 'One', 'documents_missing', '{bank_statements}', true);
select pg_temp.approve('two bank', 'Two', 'documents_missing', '{bank_statements}', true);
select pg_temp.approve('two every', 'Two', 'documents_missing', '{}', true);
reset role;
set local role service_role;
select is(pg_temp.replaced('one every'), 'false,false,false,false',
  'I1: a newer approval for one item never stops the older "every item" message or its reminders for the other items');
select is(pg_temp.replaced('one bank'), 'false,true,true,true',
  'I1: the newer one-item email goes, but its reminders give way to the older "every item" chain that still runs: never two chains');
select is(pg_temp.replaced('two bank'), 'true,true,true,true', 'I1: the other order: a newer "every item" approval replaces the older one-item chain');
select is(pg_temp.replaced('two every'), 'false,false,false,false', '... and runs its own: one chain');
reset role;
-- the same "every item" message approved again: the newer replaces the older, and its own reminders run (neither stops both)
select pg_temp.as_s();
select pg_temp.approve('two every again', 'Two', 'documents_missing', '{}', true);
reset role;
set local role service_role;
select is(pg_temp.replaced('two every') || ' | ' || pg_temp.replaced('two every again'), 'true,true,true,true | false,false,false,false',
  'I1: an approval of the same items again replaces the older chain and keeps its own: always exactly one chain');
reset role;

-- M1 (d): Cancel reminders never cancels a message the engine holds right now (its lease is live): its send decides
update client_messages set locked_until = now() + interval '2 minutes' where id = pg_temp.id('one every') + 2;
select pg_temp.as_s();
select is(client_message_cancel(pg_temp.id('one every') + 1), 3, 'M1: Cancel reminders cancels the approval''s messages that wait');
reset role;
select is((select array_agg(status order by id) from client_messages where approved_at = (select approved_at from client_messages where id = pg_temp.id('one every'))),
  array['cancelled', 'cancelled', 'queued', 'cancelled'], 'M1 (d): except the one the engine holds right now (a live lease), which stays queued');

-- ---------------------------------------------------------------- I2: an approval goes on a link that asks for its items, or is refused

select pg_temp.as_s();
select pg_temp.approve('pair bank', 'Pair', 'documents_missing', '{bank_statements}');
select pg_temp.approve('pair every', 'Pair', 'documents_missing');
reset role;
select is((select link_id from client_messages where id = pg_temp.id('pair bank')), pg_temp.link('Pair-old'),
  'I2: the bank statements go on the older open link that asks for them, not on the newest');
select is((select link_id from client_messages where id = pg_temp.id('pair every')), pg_temp.link('Pair-new'),
  'I2: "every item" goes on the newest open link that asks for any document');
set local role service_role;
select is(pg_temp.keys(pg_temp.id('pair bank')) || ' | ' || pg_temp.keys(pg_temp.id('pair every')), 'bank_statements:needed | owner_id:needed',
  'I2: so the send reads what each asks for (the declined lender''s stip is no item asked)');
reset role;
select pg_temp.as_s();
select throws_ok($$select pg_temp.approve('x1', 'Pair', 'documents_missing', '{articles}')$$, 'FN010', null,
  'I2: an item no open link of the deal asks for is refused (FN010)');
select throws_ok($$select pg_temp.approve('x2', 'Pair', 'stip_requested', '{landlord_letter}')$$, 'FN010', null,
  'I2: so is an item only a declined lender''s stip asks for');
select throws_ok($$select pg_temp.approve('x3', 'Pair', 'documents_missing', '{tax_return}')$$, '22023', 'We already have everything this message asks for.',
  'I2: a message whose items are all received already would skip itself: refused');
select throws_ok($$select pg_temp.approve('x4', 'Shut', 'documents_missing', '{bank_statements}')$$, '22023', 'This deal is closed: nothing more goes to the client.',
  'I2: a deal that is not open is refused');
select throws_ok($$select pg_temp.approve('x5', 'Shut', 'status_update')$$, '22023', 'This deal is closed: nothing more goes to the client.',
  '... whatever the message');
select throws_ok($$select pg_temp.approve('x6', 'Off', 'documents_missing', '{bank_statements}')$$, '22023', 'This deal has no open link for its contact. Make one first.',
  'M1 (e): a deal whose only link is turned off has no open link');
select throws_ok($$select pg_temp.approve('x7', 'Moved', 'documents_missing', '{bank_statements}')$$, '22023', 'This deal has no open link for its contact. Make one first.',
  'M1 (f): nor one whose link is a former contact''s');
reset role;
select is((select count(*)::int from client_messages m join opportunities o on o.id = m.opportunity_id where o.name in ('Pair', 'Shut', 'Off', 'Moved')), 2,
  'the refusals queued nothing');

-- ---------------------------------------------------------------- C442 at send (M1 a, b, c) and staff's own marks on a stip (M2)

select pg_temp.as_s();
select pg_temp.approve('stip every', 'Stip', 'documents_missing');
reset role;
set local role service_role;
select is(pg_temp.keys(pg_temp.id('stip every')), 'voided_check:needed,landlord_letter:needed,pnl_ytd:needed,payoff_letter:needed',
  'every stip the live lenders ask is an item at send');
reset role;
set local session_replication_role = replica; -- the lender's answers, as staff record them (their own path is not under test here)
update submissions set status = 'withdrawn' from lenders l where l.id = submissions.lender_id and l.name = 'Pier';
set local session_replication_role = origin;
set local role service_role;
select is(pg_temp.keys(pg_temp.id('stip every')), 'voided_check:needed,landlord_letter:needed,pnl_ytd:needed',
  'M1 (a): a withdrawn lender''s stip is no item asked at send');
select is((select string_agg(i ->> 'item_key', ',' order by n)
           from jsonb_array_elements(public.link_portal_view((select id from clients), sha256(convert_to('own-Stip', 'UTF8'))) -> 'items') with ordinality x (i, n)),
  'voided_check,landlord_letter,pnl_ytd', 'M1 (c): and it leaves the client''s link');
reset role;
update submission_stips set status = 'cleared' where title = 'A lease letter';
set local role service_role;
select is(pg_temp.keys(pg_temp.id('stip every')), 'voided_check:needed,pnl_ytd:needed', 'M2: a stip staff cleared is no item asked, though its request still waits');
reset role;
update submission_stips set status = 'received' where title = 'Profit and loss';
update submission_stips set status = 'sent_to_lender' where title = 'A voided check';
set local role service_role;
select is(pg_temp.keys(pg_temp.id('stip every')), 'voided_check:received,pnl_ytd:received',
  'M2: a stip staff marked received, or sent on to the lender, reads as received (so a reminder skips)');
reset role;
set local session_replication_role = replica;
update submissions set status = 'funded' from lenders l where l.id = submissions.lender_id and l.name = 'Cove';
set local session_replication_role = origin;
set local role service_role;
select is(pg_temp.keys(pg_temp.id('stip every')), '', 'M1 (b): once another lender funds the file, the other lenders'' stips are no item asked');
reset role;

select * from finish();
rollback;
