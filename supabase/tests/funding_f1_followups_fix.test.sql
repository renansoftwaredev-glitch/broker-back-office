begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(20);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2h fix round 1 (ruling EN749; task-f1-2h-review.md):
--  * I1: when the condition that owns a shared request stops waiting (its submission declined, withdrawn or ended by another lender's
--    funding, or staff clear it), the open request passes to a condition that still waits, so the other lender's item stays asked: on the
--    portal, in the email, and Remind works. With no condition left waiting, the request leaves the link as before (C442).
--  * M1: a shared card's due date is the earliest due date among the conditions that still wait.
--  * M3: the statements line gives the months read as a list, and first_month/last_month only when they run without a gap.
--  * M4: a statement counts the month its period ends in (Sep 15 to Oct 14 is October), in the held rule and in the statements line.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan: the lender hub); S = staff on A, with the vault grant.
-- Each deal is named for its case and has its link (token "own-<deal>"); Harbor and Bayview each have a sent submission on every deal.
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into client_grants (client_id, user_id, kind) select id, '44444444-4444-4444-4444-444444444444', 'vault' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into contacts (client_id, first_name, email)
  select c.id, v.d, lower(v.d) || '@example.test' from clients c,
  (values ('Declines'), ('Withdrawn'), ('Cleared'), ('Nobody'), ('Due'), ('Gap'), ('Run'), ('Mid')) v (d);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, k.first_name from pipeline_stages s join contacts k on k.client_id = s.client_id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || o.name, 'UTF8')), now() + interval '14 days', now() from opportunities o;
insert into lenders (client_id, name, class, status) select c.id, v.n, 'term', 'active' from clients c, (values ('Harbor'), ('Bayview')) v (n);
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '2 days', '{}' from opportunities o, lenders l
  where o.name in ('Declines', 'Withdrawn', 'Cleared', 'Nobody', 'Due');
-- each deal's two voided-check conditions, "<deal>:<lender>", Harbor's first; Due's with due dates (Harbor Nov 20, Bayview Nov 12)
insert into submission_stips (client_id, submission_id, title, item_key, status, due_on)
  select u.client_id, u.id, o.name || ':' || l.name, 'voided_check', 'requested',
         case when o.name = 'Due' then case l.name when 'Harbor' then date '2026-11-20' else date '2026-11-12' end end
  from submissions u join opportunities o on o.id = u.opportunity_id join lenders l on l.id = u.lender_id
  order by o.id, l.name desc;

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients $$;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.stip(p_title text) returns bigint language sql stable as $$ select id from public.submission_stips where title = p_title $$;
create function pg_temp.view(p_deal text) returns jsonb language sql stable as $$
  select public.link_portal_view(pg_temp.a(), sha256(convert_to('own-' || p_deal, 'UTF8')))
$$;
-- the portal's cards: "<item key>:<lender>:<due>"
create function pg_temp.cards(p_deal text) returns text language sql stable as $$
  select string_agg((i ->> 'item_key') || ':' || coalesce(i ->> 'lender', '-') || ':' || coalesce(i ->> 'due_on', '-'), ',' order by n)
  from jsonb_array_elements(pg_temp.view(p_deal) -> 'items') with ordinality x (i, n)
$$;
create function pg_temp.status(p_title text) returns text language sql stable as $$ select status from public.submission_stips where title = p_title $$;
create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.ask(p_deal text) returns void language sql as $$
  select public.stips_ask_client(array[pg_temp.stip(p_deal || ':Harbor'), pg_temp.stip(p_deal || ':Bayview')], now() + interval '14 days', now() + interval '3 days')
$$;
create temp table ids (name text primary key, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.items(p_name text) returns text language sql as $$
  select string_agg(i ->> 'item_key' || ':' || (i ->> 'status'), ',' order by n)
  from jsonb_array_elements(public.client_message_items(pg_temp.a(), (select id from ids where name = p_name)) -> 'items') with ordinality x (i, n)
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;
-- the lender is named on the portal only once the client authorized it (C442's view rule): authorize both, for every contact
insert into authorization_texts (client_id, kind, title, body, body_sha256)
  select id, 'data_sharing', 'Share my application', 'Body.', sha256('Body.'::bytea) from clients;
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select k.client_id, k.id, 'data_sharing', t.id, t.body_sha256, 'granted', jsonb_build_object('lender_ids', (select jsonb_agg(l.id) from lenders l)), now() - interval '1 day'
  from contacts k, authorization_texts t;

-- ---------------------------------------------------------------- I1: Declines (Harbor, the request's owner, declines)

select pg_temp.as_s();
select pg_temp.ask(v.d) from (values ('Declines'), ('Withdrawn'), ('Cleared'), ('Nobody'), ('Due')) v (d);
reset role;
select is(pg_temp.cards('Declines'), 'voided_check:Harbor:-', 'before: one voided-check card, Harbor''s request (Bayview shares it)');
update submissions u set status = 'declined', decline_code = 'credit', decided_at = now() from lenders l
where l.id = u.lender_id and l.name = 'Harbor' and u.opportunity_id = pg_temp.deal('Declines');
select is(pg_temp.cards('Declines'), 'voided_check:Bayview:-', 'Harbor declines: the card stays, now Bayview''s (its condition still waits)');
select pg_temp.as_s();
select lives_ok($$insert into ids select 'declines', public.client_message_approve(pg_temp.deal('Declines'), 'stip_requested', '{}', '{voided_check}', true)$$,
  'Remind (an approved stip email for the item) works');
reset role;
set local role service_role;
select is(pg_temp.items('declines'), 'voided_check:needed', 'the email lists the voided check, still waiting');
reset role;
update document_requests r set status = 'received' from document_links l where l.id = r.link_id and l.opportunity_id = pg_temp.deal('Declines');
select is(array[pg_temp.status('Declines:Bayview'), pg_temp.status('Declines:Harbor')], array['received', 'asked_of_client'],
  'one upload marks Bayview''s condition received (Harbor''s ended with its submission)');

-- ---------------------------------------------------------------- I1: Withdrawn (the client picks Bayview; staff withdraw Harbor)

update submissions u set status = 'accepted' from lenders l where l.id = u.lender_id and l.name = 'Bayview' and u.opportunity_id = pg_temp.deal('Withdrawn');
select pg_temp.as_s();
select lives_ok($$select public.submission_set_status((select u.id from submissions u join lenders l on l.id = u.lender_id
                                                           where l.name = 'Harbor' and u.opportunity_id = pg_temp.deal('Withdrawn')), 'withdrawn', null)$$,
  'staff withdraw Harbor after the client picked Bayview''s offer (the action''s definer, in a member''s session)');
select lives_ok($$insert into ids select 'withdrawn', public.client_message_approve(pg_temp.deal('Withdrawn'), 'stip_requested', '{}', '{voided_check}', true)$$,
  'Remind works');
reset role;
select is(pg_temp.cards('Withdrawn'), 'voided_check:Bayview:-', 'the card stays, Bayview''s');
set local role service_role;
select is(pg_temp.items('withdrawn'), 'voided_check:needed', 'the email lists it');
reset role;
update document_requests r set status = 'received' from document_links l where l.id = r.link_id and l.opportunity_id = pg_temp.deal('Withdrawn');
select is(pg_temp.status('Withdrawn:Bayview'), 'received', 'one upload marks Bayview''s condition received');

-- ---------------------------------------------------------------- I1: Cleared (staff clear Harbor's) and Nobody (both end)

select pg_temp.as_s();
update submission_stips set status = 'cleared' where id = pg_temp.stip('Cleared:Harbor');
reset role;
select is(pg_temp.cards('Cleared'), 'voided_check:Bayview:-', 'staff clear Harbor''s condition: the card passes to Bayview''s');
select is((select r.stip_id from document_requests r join document_links l on l.id = r.link_id where l.opportunity_id = pg_temp.deal('Cleared')),
  pg_temp.stip('Cleared:Bayview'), 'the request is Bayview''s condition''s now, which shares no more');
update submissions u set status = 'declined', decline_code = 'credit', decided_at = now() where u.opportunity_id = pg_temp.deal('Nobody');
select is(pg_temp.cards('Nobody'), null, 'both lenders decline: no condition waits, so the request leaves the link, as before (C442)');

-- ---------------------------------------------------------------- M1: the earliest due date of the conditions that still wait

select is(pg_temp.cards('Due'), 'voided_check:Harbor:2026-11-12', 'one card, due Nov 12 (Bayview''s date), not Harbor''s Nov 20');

-- ---------------------------------------------------------------- M3 and M4: the statements line and the month a statement ends in

-- a read whose periods start p_start and end p_end (dates); staff stored the file
create function pg_temp.read(p_deal text, p_start date, p_end date) returns void language sql as $$
  with d as (insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
             select o.client_id, o.contact_id, o.id, 'bank_statement', 'statement-' || (select count(*) + 1 from public.vault_documents) || '.pdf', 'application/pdf', 100,
                    'stored', 'staff', o.client_id || '/' || gen_random_uuid()
             from public.opportunities o where o.name = p_deal returning id, client_id, opportunity_id),
       r as (insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, read_at)
             select d.client_id, d.opportunity_id, d.id, 'read', now() from d returning id, client_id, opportunity_id)
  insert into public.statement_periods (client_id, read_id, opportunity_id, period_start, period_end) select r.client_id, r.id, r.opportunity_id, p_start, p_end from r
$$;
-- the first day of the month p_back months before the client's month
create function pg_temp.m(p_back int) returns date language sql stable as $$
  select (date_trunc('month', private.client_today(pg_temp.a())) - p_back * interval '1 month')::date
$$;
create function pg_temp.ym(p_back int) returns text language sql stable as $$ select to_char(pg_temp.m(p_back), 'YYYY-MM') $$;
select pg_temp.read('Gap', pg_temp.m(n), (pg_temp.m(n) + interval '1 month' - interval '1 day')::date) from (values (4), (3), (1)) v (n);
select pg_temp.read('Run', pg_temp.m(n), (pg_temp.m(n) + interval '1 month' - interval '1 day')::date) from (values (3), (2), (1)) v (n);
-- Mid: three statements running from the 15th to the 14th of the next month (Sep 15 to Oct 14 is October's)
select pg_temp.read('Mid', pg_temp.m(n + 1) + 14, pg_temp.m(n) + 13) from (values (3), (2), (1)) v (n);

select is(pg_temp.view('Gap') -> 'statements', jsonb_build_object('months', jsonb_build_array(pg_temp.ym(4), pg_temp.ym(3), pg_temp.ym(1)),
                                                                   'first_month', null, 'last_month', null, 'confirmed_at', null),
  'M3: three months with a gap: the months as a list, and no first and last month to read as a range');
select is(pg_temp.view('Run') -> 'statements', jsonb_build_object('months', jsonb_build_array(pg_temp.ym(3), pg_temp.ym(2), pg_temp.ym(1)),
                                                                   'first_month', pg_temp.ym(3), 'last_month', pg_temp.ym(1), 'confirmed_at', null),
  'M3: three months in a row: the list, and the first and last month');
select is(pg_temp.view('Mid') -> 'statements' -> 'months', jsonb_build_array(pg_temp.ym(3), pg_temp.ym(2), pg_temp.ym(1)),
  'M4: a statement from the 15th to the 14th counts the month it ends in, on the portal''s line');
select is('bank_statements' = any (private.funding_items_held(pg_temp.a(), pg_temp.deal('Mid'))), true,
  'M4: ... and in the held rule: three such statements ending in the latest 3 months hold the item');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.view('Run') -> 'statements') k),
  array['confirmed_at', 'first_month', 'last_month', 'months'], 'months and a date only: no number');
select is(pg_temp.view('Declines') -> 'statements', 'null'::jsonb, 'no read statement: no statements line');

select * from finish();
rollback;
