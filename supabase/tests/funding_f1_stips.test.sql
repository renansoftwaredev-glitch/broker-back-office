begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(77);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2b (funding spec revision 1.7 §14, §15, §17.6 R5, §18.2's F1-2b part; I15, I16, FN003, D22, D23, M9): item keys on lender
-- criteria and stips, person-approved client messages (client_message_approve, client_message_cancel), what a message asks for at send
-- (client_message_items), the skipped outcome, the {link} check, and the offer figures as the lender states them.
-- Fixtures (superuser; rolled back at the end). Agency 1: clients A (funding, an internal plan: the lender hub), N (funding, no plan: no
-- lender hub) and K (no pack, an internal plan). A's deals: Ask (Dana, owner M, with a link asking bank statements (needed), an owner ID
-- (received), the identity numbers (needed), the application (needed) and Harbor's landlord letter (a stip of a declined submission)) and
-- Bare (Eli, no link). Lenders Bayview (submission asking conditions) and Harbor (declined). Agency 2 has nothing of A.
-- M = owner of agency 1   S = staff assigned to A, N and K   T = staff assigned to K only   X = owner of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone)
  select a.id, v.n, v.p, 'America/Chicago' from agencies a
  join (values ('A', 'funding'), ('N', 'funding'), ('K', null)) v (n, p) on a.name = 'agency-1';
insert into client_plans (client_id, internal) select id, true from clients where name in ('A', 'K');
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('A', '44444444-4444-4444-4444-444444444444'), ('N', '44444444-4444-4444-4444-444444444444'), ('K', '44444444-4444-4444-4444-444444444444'),
               ('K', '55555555-5555-5555-5555-555555555555')) v (n, u) on v.n = c.name;
insert into contacts (client_id, first_name, email)
  select c.id, v.f, lower(v.f) || '@example.test' from clients c
  join (values ('A', 'Dana'), ('A', 'Eli'), ('N', 'Nia'), ('K', 'Kai')) v (n, f) on v.n = c.name;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select client_id, id, 'new_application', 'New Application', 10, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, owner_user_id)
  select s.client_id, s.pipeline_id, s.id, k.id, v.d, '11111111-1111-1111-1111-111111111111'
  from pipeline_stages s
  join contacts k on k.client_id = s.client_id
  join (values ('Dana', 'Ask'), ('Eli', 'Bare'), ('Nia', 'Nfile'), ('Kai', 'Kfile')) v (f, d) on v.f = k.first_name;
insert into lenders (client_id, name, class, status) select id, v.n, 'term', 'active' from clients, (values ('Bayview'), ('Harbor')) v (n) where name = 'A';
insert into submissions (client_id, opportunity_id, lender_id, product, status, decline_code, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', v.st, case when v.st = 'declined' then 'credit' end, now() - interval '2 days', '{}'
  from opportunities o
  join lenders l on l.client_id = o.client_id
  join (values ('Bayview', 'stips_requested'), ('Harbor', 'declined')) v (n, st) on v.n = l.name
  where o.name = 'Ask';
insert into lender_criteria (client_id, lender_id, product) select client_id, id, 'Term loan' from lenders where name = 'Bayview';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || o.name, 'UTF8')), now() + interval '14 days'
  from opportunities o where o.name in ('Ask', 'Nfile', 'Kfile');
insert into submission_stips (client_id, submission_id, title, item_key, status)
  select u.client_id, u.id, 'Landlord letter', 'landlord_letter', 'asked_of_client'
  from submissions u join lenders l on l.id = u.lender_id where l.name = 'Harbor';
insert into document_requests (client_id, link_id, kind, position, title, class, status, item_key, stip_id)
  select l.client_id, l.id, v.kind, v.pos, v.title, v.class, v.st, v.item_key,
         case when v.kind = 'stip' then (select id from submission_stips where title = 'Landlord letter') end
  from document_links l
  join opportunities o on o.id = l.opportunity_id and o.name = 'Ask'
  cross join (values ('document', 1, 'Business bank statements', 'bank_statement', 'needed', 'bank_statements'),
                     ('document', 2, 'A photo ID for each owner', 'identity', 'received', 'owner_id'),
                     ('details', 3, null, null, 'needed', 'details'),
                     ('application', 4, null, null, 'needed', null),
                     ('stip', 5, 'Landlord letter', 'business_document', 'needed', 'landlord_letter')) v (kind, pos, title, class, st, item_key);
insert into offers (client_id, submission_id, opportunity_id, amount_cents)
  select u.client_id, u.id, u.opportunity_id, 5000000 from submissions u;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'N') as n, (select id from clients where name = 'K') as k,
       (select id from opportunities where name = 'Ask') as ask, (select id from opportunities where name = 'Bare') as bare,
       (select id from opportunities where name = 'Nfile') as nfile, (select id from opportunities where name = 'Kfile') as kfile,
       (select l.id from document_links l join opportunities o on o.id = l.opportunity_id where o.name = 'Ask') as link,
       (select id from submissions where status = 'stips_requested') as bayview, (select id from submissions where status = 'declined') as harbor,
       (select f.id from offers f join submissions u on u.id = f.submission_id where u.status = 'stips_requested') as boffer,
       (select f.id from offers f join submissions u on u.id = f.submission_id where u.status = 'declined') as hoffer,
       (select id from contacts where first_name = 'Dana') as dana;
grant select on fx to authenticated, service_role;
create temp table claimed (id bigint, client_id bigint, locked_until timestamptz, link_id bigint, item_keys text[]);
-- ids: what each call made, by name (a volatile call never sits in a where clause, where it would run once a row)
create temp table ids (name text primary key, id bigint);
grant select, insert on claimed, ids to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated
create function pg_temp.as(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- approve(deal, template, keys, reminders): S's approval of a message on a deal, with no typed values
create function pg_temp.approve(p_deal bigint, p_template text, p_keys text[] default '{}', p_reminders boolean default false) returns bigint
language sql as $$ select public.client_message_approve(p_deal, p_template, '{}', p_keys, p_reminders) $$;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- 1. item keys on lender criteria and stips (§14.2)

select lives_ok($$update lender_criteria set required_items = '{voided_check,tax_return}'$$, 'a lender''s required items are keys of the catalogue');
select throws_ok($$update lender_criteria set required_items = '{voided_check,selfie}'$$, '23514', 'not an item of the catalogue',
  'a word not in the catalogue is refused');
select throws_ok($$update lender_criteria set required_items = '{other}'$$, '23514', 'not an item of the catalogue',
  'other is no required item: it has only the title staff type on a stip');
select is((select phase from submission_stips where title = 'Landlord letter'), 'underwriting', 'a stip''s phase is underwriting unless set');
select throws_ok($$insert into submission_stips (client_id, submission_id, title, item_key) select a, bayview, 'Selfie', 'selfie' from fx$$,
  '23514', 'not an item of the catalogue', 'a stip''s item key is one of the catalogue''s');
select throws_ok($$insert into submission_stips (client_id, submission_id, title, item_key) select a, bayview, 'Note', 'other' from fx$$,
  '23514', 'not an item of the catalogue', 'a stip with a title only has no item key (null), never other');
select throws_ok($$insert into submission_stips (client_id, submission_id, title, phase) select a, bayview, 'Check', 'closing' from fx$$,
  '23514', null, 'a stip''s phase is underwriting or funding');

-- ---------------------------------------------------------------- 2. the offer figures as the lender states them (§17.6 R5)

select lives_ok($$update offers set lender_fees_cents = 150000, payoff_cents = 0, term_text = '140 business days', factor_rate = 1.35,
                                   apr_bp = 4599, apr_basis = 'stated', holdback_bp = 1000 where id = (select hoffer from fx)$$, 'every new figure within its bounds is kept');
select throws_ok($$update offers set factor_rate = 0.99 where id = (select hoffer from fx)$$, '23514', null, 'a factor rate is at least 1');
select throws_ok($$update offers set factor_rate = 10.5 where id = (select hoffer from fx)$$, '23514', null, 'a factor rate is at most 10');
select throws_ok($$update offers set apr_bp = 100001 where id = (select hoffer from fx)$$, '23514', null, 'an APR is at most 1,000%');
select throws_ok($$update offers set apr_basis = null where id = (select hoffer from fx)$$, '23514', null, 'an APR needs its basis');
select throws_ok($$update offers set apr_bp = null where id = (select hoffer from fx)$$, '23514', null, 'a basis needs its APR');
select throws_ok($$update offers set apr_basis = 'disclosure' where id = (select hoffer from fx)$$, '23514', null, 'the basis is stated or estimate');
select throws_ok($$update offers set holdback_bp = 10001 where id = (select hoffer from fx)$$, '23514', null, 'a holdback is at most 100%');
select throws_ok($$update offers set lender_fees_cents = -1 where id = (select hoffer from fx)$$, '23514', null, 'lender fees are not negative');
select throws_ok($$update offers set payoff_cents = 100000000001 where id = (select hoffer from fx)$$, '23514', null, 'a payoff is within the money bounds');
select throws_ok($$update offers set term_text = repeat('x', 61) where id = (select hoffer from fx)$$, '23514', null, 'the term as stated is at most 60 characters');
select throws_ok($$update offers set term_text = 'ssn 123-45-6789' where id = (select hoffer from fx)$$, 'CR020', 'Sensitive number: store it in the vault',
  'the term as stated is free text, so the sensitive-number guard runs on it');
-- M9: a published offer's new figures change for no writer; a member's update does not even match it
select pg_temp.as('11111111-1111-1111-1111-111111111111');
update offers set lender_fees_cents = 175000, term_text = '150 business days' where id = (select hoffer from fx);
reset role;
select is((select array[lender_fees_cents::text, term_text] from offers where id = (select hoffer from fx)), array['175000', '150 business days'],
  'a member saves the new figures on an unpublished offer');
update offers set published_at = now(), no_disclosure_reason = 'bank_financer' where id = (select hoffer from fx);
select throws_ok($$update offers set factor_rate = 1.4 where id = (select hoffer from fx)$$, '42501', null, 'M9: a published offer''s new figures do not change, for any writer');
select pg_temp.as('11111111-1111-1111-1111-111111111111');
update offers set holdback_bp = 2000 where id = (select hoffer from fx);
reset role;
select is((select holdback_bp from offers where id = (select hoffer from fx)), 1000, 'M9: a member''s update matches no published offer');

-- ---------------------------------------------------------------- 3. client_messages: the {link} check (FN003, I16) and skipped

select throws_ok($$insert into client_messages (client_id, contact_id, opportunity_id, template, content_class, fallback_title, due_at)
                   select a, dana, ask, 'stip_requested', 'stip', 'Send the client: One more item', now() from fx$$,
  '23514', null, 'FN003: a {link} message with no link is refused');
select throws_ok($$insert into client_messages (client_id, contact_id, opportunity_id, template, content_class, fallback_title, due_at, link_id)
                   select a, dana, ask, 'documents_missing', 'document', 'Send the client: Documents', now(), link from fx$$,
  '23514', null, 'FN003: a {link} message with its link but no person''s approval is refused');
select lives_ok($$insert into client_messages (client_id, contact_id, opportunity_id, template, content_class, fallback_title, due_at, link_id,
                                               approved_at, status)
                  select a, dana, ask, 'offer_ready', 'status', 'Send the client: Your offer', now() + interval '1 year', link, now(), 'skipped' from fx$$,
  'a person-approved {link} message with its link is kept, and skipped is a status');
delete from client_messages;

-- ---------------------------------------------------------------- 4. grants and definers

select is((select string_agg(f || ':' || r, ', ' order by f, r)
           from unnest(array['public.client_message_approve(bigint, text, jsonb, text[], boolean)', 'public.client_message_cancel(bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute') <> (r = 'authenticated')),
  null, 'approve and cancel are members'' only (never anon, never the service role)');
select is((select string_agg(r, ', ' order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.client_message_items(bigint, bigint)', 'execute') <> (r = 'service_role')),
  null, 'what a message asks for is read by the service role only (the engine''s send)');
select is((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proname in ('client_message_approve', 'client_message_cancel', 'client_message_items', 'client_message_done')
             and not (p.prosecdef and coalesce(p.proconfig, '{}') = array['search_path=""'])),
  null, 'each is a definer with an empty search_path');
select is((select string_agg(r, ', ') from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'private.funding_item_keys_held()', 'execute')),
  null, 'the item key trigger is no API role''s');

-- ---------------------------------------------------------------- 5. who may approve, and what (§15.2, §15.4, I16)

select pg_temp.as('55555555-5555-5555-5555-555555555555');
select throws_ok($$select pg_temp.approve((select ask from fx), 'status_update')$$, '42501', null, 'a member who does not reach the client is refused');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select pg_temp.approve((select ask from fx), 'status_update')$$, '42501', null, 'and a member without MFA');
select pg_temp.as('11111111-1111-1111-1111-111111111111');
select throws_ok($$select pg_temp.approve((select nfile from fx), 'status_update')$$, 'PL001', null, 'a client without the lender hub is refused');
select throws_ok($$select pg_temp.approve((select kfile from fx), 'status_update')$$, '22023',
  'Messages to clients are for deals of clients on the funding pack.', 'a client on no funding pack is refused');
select throws_ok($$select pg_temp.approve((select ask from fx), 'application_continue')$$, '22023', 'The system sends this message itself.',
  'I16: a member cannot queue the continue email');
select throws_ok($$select pg_temp.approve((select ask from fx), 'link_new')$$, '22023', 'The system sends this message itself.',
  'I16: nor the new-link email');
select throws_ok($$select pg_temp.approve((select ask from fx), 'appointment_reminder')$$, '22023', 'not a message staff approve',
  'a template the Send dialog does not send is refused');
select throws_ok($$select pg_temp.approve((select ask from fx), 'status_update', '{}', true)$$, '22023',
  'Reminders go only with documents, a lender''s item or the application.', 'no reminders for a status update or an offer');
select throws_ok($$select pg_temp.approve((select ask from fx), 'documents_missing', '{selfie}')$$, '22023', 'Choose the items this message asks for.',
  'an item key not in the catalogue is refused');
select throws_ok($$select pg_temp.approve((select ask from fx), 'stip_requested')$$, '22023', 'Choose the items this message asks for.',
  'a lender''s item names its item');
select throws_ok($$select pg_temp.approve((select bare from fx), 'documents_missing')$$, '22023',
  'This deal has no open link for its contact. Make one first.', 'a {link} message needs the deal''s open link');
select throws_ok($$select pg_temp.approve((select ask from fx), 'offer_ready')$$, '22023', 'Publish the offer first.',
  '§15.4: an offer email only for a published offer still on the link (Harbor''s is published, but Harbor declined)');
reset role;
select is((select count(*)::int from client_messages), 0, 'the refusals queued nothing');

-- ---------------------------------------------------------------- 6. an approval: the message and its reminders (§15.2, I15)

select pg_temp.as('44444444-4444-4444-4444-444444444444');
insert into ids select 'documents', public.client_message_approve((select ask from fx), 'documents_missing',
                                                                  '{"missing": "9", "stip": "a typed stip", "count": "5", "note": "x"}', '{bank_statements,owner_id}', true);
reset role;
select is((select count(*)::int from client_messages), 4, 'a message with reminders is four rows: now, and day 1, 3 and 7');
select is((select array_agg(round(extract(epoch from m.due_at - m.approved_at) / 86400)::int order by m.id) from client_messages m), array[0, 1, 3, 7],
  'due now and at +1, +3 and +7 days');
select is((select count(*)::int from client_messages m, fx
           where m.approval = 'person' and m.approved_by = '44444444-4444-4444-4444-444444444444' and m.approved_at is not null and m.link_id = fx.link
             and m.item_keys = '{bank_statements,owner_id}' and m.content_class = 'document' and m.status = 'queued'
             and m.assignee_user_id = '11111111-1111-1111-1111-111111111111' and m.opportunity_id = fx.ask and m.contact_id = fx.dana), 4,
  'each holds the person''s approval, the deal''s link, the items, the deal''s contact, and the deal owner for the fallback task');
select is((select array_agg(distinct m."values"::text) from client_messages m), array['{"note": "x"}'],
  'I15: only staff-typed values are stored; missing, total, stip and count are filled at send');
select is((select count(*)::int from audit_log x, fx where x.action = 'funding.message_approve' and x.client_id = fx.a and x.object_id = fx.ask::text
             and x.actor_user_id = '44444444-4444-4444-4444-444444444444' and x.after ->> 'template' = 'documents_missing'), 1,
  'one audit row for the approval');
update offers set published_at = now(), no_disclosure_reason = 'bank_financer' where id = (select boffer from fx); -- as offer_publish leaves it
select pg_temp.as('44444444-4444-4444-4444-444444444444');
insert into ids select 'status', pg_temp.approve((select ask from fx), 'status_update');
insert into ids select 'offer', pg_temp.approve((select ask from fx), 'offer_ready');
insert into ids select 'application', pg_temp.approve((select ask from fx), 'application_ready', '{}', true);
reset role;
select is((select link_id from client_messages where id = pg_temp.id('status'))::text, null, 'a status update carries no link');
select is((select array[template, link_id::text, cardinality(item_keys)::text] from client_messages where id = pg_temp.id('offer')),
  array['offer_ready', (select link::text from fx), '0'], 'an offer email once Bayview''s offer is published, on the deal''s link');
select is((select count(*)::int from client_messages where template = 'application_ready'), 4,
  'the application to sign, with its reminders, while the link asks for it');
update document_requests set status = 'done' where kind = 'application'; -- signed
select pg_temp.as('44444444-4444-4444-4444-444444444444');
select throws_ok($$select pg_temp.approve((select ask from fx), 'application_ready')$$, '22023', 'This deal''s link has no application to sign.',
  'and not once the application is signed');
reset role;

-- ---------------------------------------------------------------- 7. the claim and what a message asks for at send (I15)

set local role service_role;
insert into claimed select c.id, c.client_id, c.locked_until, c.link_id, c.item_keys from engine_claim_client_messages(50) c;
reset role;
select is((select link_id = (select link from fx) and item_keys = '{bank_statements,owner_id}' from claimed where id = pg_temp.id('documents')), true,
  'the claim gives the message''s link and items');
set local role service_role;
select is(client_message_items((select a from fx), pg_temp.id('documents')),
  '{"link_off": false, "deal_open": true, "replaced": false, "items": [{"item_key": "bank_statements", "title": "Business bank statements", "status": "needed"},
    {"item_key": "owner_id", "title": "A photo ID for each owner", "status": "received"}]}'::jsonb,
  'at send: the link, the deal, and each item the message asks for with its status now (received counts as given, I15)');
select is(client_message_items((select n from fx), pg_temp.id('documents')), null, 'another client''s message reads nothing');
reset role;
-- a lender's item: Bayview's voided check (an open submission) and Harbor's landlord letter (declined: no lender waits for it)
insert into submission_stips (client_id, submission_id, title, item_key, phase) select a, bayview, 'A voided business check', 'voided_check', 'funding' from fx;
insert into submission_stips (client_id, submission_id, title) select a, bayview, 'A letter about the lease' from fx;
select pg_temp.as('11111111-1111-1111-1111-111111111111');
insert into ids select 'voided ask', stip_ask_client((select id from submission_stips where item_key = 'voided_check'), now() + interval '14 days', now() + interval '1 day');
insert into ids select 'lease ask', stip_ask_client((select id from submission_stips where title = 'A letter about the lease'), now() + interval '14 days', now() + interval '1 day');
reset role;
select is((select count(*)::int from ids where name like '% ask' and id is null), 2, 'both stips go on the deal''s open link');
select is((select array_agg(item_key order by position) from document_requests where title in ('A voided business check', 'A letter about the lease')),
  array['voided_check', 'other'], 'a stip''s request carries its item key, and a stip with a title only is asked as other');
select pg_temp.as('44444444-4444-4444-4444-444444444444');
insert into ids select 'voided', pg_temp.approve((select ask from fx), 'stip_requested', '{voided_check}', true);
insert into ids select 'lease', pg_temp.approve((select ask from fx), 'stip_requested', '{other}');
select throws_ok($$select pg_temp.approve((select ask from fx), 'stip_requested', '{landlord_letter}')$$, 'FN010', null,
  'C442 (fix round 1, I2): a stip only a declined lender asks for is no item a link asks: the approval is refused');
insert into ids select 'documents again', pg_temp.approve((select ask from fx), 'documents_missing', '{bank_statements,owner_id}');
reset role;
set local role service_role;
select is(client_message_items((select a from fx), pg_temp.id('voided')) -> 'items',
  '[{"item_key": "voided_check", "title": "A voided business check", "status": "needed"}]', 'a lender''s item at send: its open stip');
select is(client_message_items((select a from fx), pg_temp.id('lease')) -> 'items',
  '[{"item_key": "other", "title": "A letter about the lease", "status": "needed"}]', 'a title-only stip at send: its open request, as other');
select is(client_message_items((select a from fx), pg_temp.id('documents')) ->> 'replaced', 'true',
  'I15: a newer approved message of the same template and items replaces it');
select is(client_message_items((select a from fx), pg_temp.id('documents again')) ->> 'replaced', 'false', 'and the newer one is not replaced');
select is(client_message_items((select a from fx), pg_temp.id('voided')) ->> 'replaced', 'false',
  'a newer approval of the same template for other items replaces nothing (the lease letter after the voided check)');
select is(client_message_items((select a from fx), pg_temp.id('offer')) ->> 'replaced', 'false',
  'newer approvals of other templates replace nothing (the offer email, with no items, after the application and the stips)');
reset role;

-- ---------------------------------------------------------------- 8. skipped, and cancel reminders

set local role service_role;
select ok((select client_message_done(c.client_id, c.id, c.locked_until, 'skipped', null, 'RECEIVED') from claimed c where c.id = pg_temp.id('documents')),
  'the send records a skip under its lease');
reset role;
select is((select array[status, reason_code, coalesce(locked_until::text, 'free')] from client_messages where id = pg_temp.id('documents')),
  array['skipped', 'RECEIVED', 'free'], 'skipped, with its reason, and the lease let go');
select pg_temp.as('55555555-5555-5555-5555-555555555555');
select throws_ok($$select client_message_cancel(pg_temp.id('documents') + 1)$$, '42501', null, 'a member who does not reach the client cancels nothing');
select pg_temp.as('44444444-4444-4444-4444-444444444444');
select is(client_message_cancel(pg_temp.id('documents') + 1), 3, 'Cancel reminders cancels the approval''s queued messages');
reset role;
select is((select array_agg(status order by id) from client_messages
           where approved_at = (select approved_at from client_messages where id = pg_temp.id('documents'))),
  array['skipped', 'cancelled', 'cancelled', 'cancelled'], 'the three reminders, and nothing already done');
select is((select count(*)::int from client_messages where template in ('stip_requested', 'application_ready') and status = 'queued'), 9,
  'other approvals'' messages stay queued (the application and its three reminders, the lender''s item with its three, and the lease letter)');
insert into client_messages (client_id, contact_id, opportunity_id, template, content_class, fallback_title, due_at, approval, link_id)
  select a, dana, ask, 'link_new', 'document', 'Send the client: Your new link', now() + interval '1 year', 'system', link from fx;
select pg_temp.as('44444444-4444-4444-4444-444444444444');
select throws_ok($$select client_message_cancel((select id from client_messages where approval = 'system'))$$, '22023',
  'Only a message a person approved is cancelled here.', 'the system emails are the applicant''s, never cancelled here');
select is(client_message_cancel(pg_temp.id('documents again')), 1, 'a newer approval without reminders is cancelled alone');
reset role;
set local role service_role;
select is(client_message_items((select a from fx), pg_temp.id('documents')) ->> 'replaced', 'false', 'a cancelled approval replaces nothing');
reset role;

-- ---------------------------------------------------------------- 9. at send: a link turned off, a closed deal

update document_links set revoked_at = now() where id = (select link from fx);
set local role service_role;
select is(client_message_items((select a from fx), pg_temp.id('voided')) ->> 'link_off', 'true', 'a link turned off is said');
reset role;
set local session_replication_role = replica;
update opportunities set status = 'lost' where id = (select ask from fx);
set local session_replication_role = origin;
set local role service_role;
select is(client_message_items((select a from fx), pg_temp.id('voided')) ->> 'deal_open', 'false', 'and a closed deal');
reset role;

-- ---------------------------------------------------------------- 10. a staff link's items (links.ts) and C421's premise

select pg_temp.as('11111111-1111-1111-1111-111111111111');
insert into ids select 'made', document_link_create((select a from fx), (select contact_id from opportunities where name = 'Bare'), (select bare from fx),
                                                    now() + interval '14 days',
                                                    '[{"kind": "document", "title": "Last business tax return", "class": "tax_return", "item_key": "tax_return"},
                                                      {"kind": "document", "title": "A menu", "class": "business_document"}]', now() + interval '1 day');
reset role;
select is((select array_agg(coalesce(item_key, 'none') order by position) from document_requests where link_id = pg_temp.id('made')),
  array['tax_return', 'none'], 'a staff link''s document carries its item key when it has one');
select pg_temp.as('11111111-1111-1111-1111-111111111111');
select throws_ok($$select document_link_create((select a from fx), (select contact_id from opportunities where name = 'Bare'), (select bare from fx),
                                               now() + interval '14 days', '[{"kind": "application"}]', now() + interval '1 day')$$,
  '22023', 'a link asks for documents, stips and authorizations',
  'C421: a staff link cannot ask for the application, so it never needs to drop an e-records box');
select throws_ok($$select document_link_create((select a from fx), (select contact_id from opportunities where name = 'Bare'), (select bare from fx),
                                               now() + interval '14 days', '[{"kind": "document", "title": "Selfie", "class": "identity", "item_key": "selfie"}]',
                                               now() + interval '1 day')$$,
  '23514', 'not an item of the catalogue', 'and an item key it gives is the catalogue''s');
reset role;

select * from finish();
rollback;
