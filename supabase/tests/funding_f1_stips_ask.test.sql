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

-- Task F1-2g, C464 (ruling EN731; task-f1-6b-rereview.md N2, N1): a lender's conditions asked in one press (stips_ask_client), so one
-- approval runs one email chain that counts the real items; and a condition asked only on links no longer open may be asked again.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan); S = staff assigned to A. Deals, one contact each:
--   Many (Ann): Harbor asks a voided check, a landlord letter, a payoff letter and a title-only letter, none asked yet, and "Asked", asked
--   on the deal's open link; Two (Bo): a condition of its own; Dead (Cy): "A letter about the dip" asked on a link turned off (waiting),
--   "Expired" asked on an expired link (waiting), "Sent" received on that expired link, "Live" asked on an open link.
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into contacts (client_id, first_name, email) select c.id, v.f, lower(v.f) || '@example.test' from clients c, (values ('Ann'), ('Bo'), ('Cy')) v (f);
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, v.d from pipeline_stages s join contacts k on k.client_id = s.client_id
  join (values ('Ann', 'Many'), ('Bo', 'Two'), ('Cy', 'Dead')) v (f, d) on v.f = k.first_name;
insert into lenders (client_id, name, class, status) select id, 'Harbor', 'term', 'active' from clients;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '2 days', '{}' from opportunities o, lenders l;
insert into submission_stips (client_id, submission_id, title, item_key, status)
  select u.client_id, u.id, v.t, v.k, v.st from submissions u join opportunities o on o.id = u.opportunity_id
  join (values ('Many', 'A voided business check', 'voided_check', 'requested'), ('Many', 'A letter from your landlord', 'landlord_letter', 'requested'),
               ('Many', 'A payoff letter', 'payoff_letter', 'requested'), ('Many', 'A letter about the March dip', null, 'requested'),
               ('Many', 'Asked', null, 'asked_of_client'), ('Many', 'Fresh', null, 'requested'), ('Two', 'Two''s own', null, 'requested'), ('Two', 'Two''s second', 'voided_check', 'requested'),
               ('Dead', 'A letter about the dip', null, 'asked_of_client'), ('Dead', 'Expired', null, 'asked_of_client'),
               ('Dead', 'Sent', null, 'asked_of_client'), ('Dead', 'Live', null, 'asked_of_client')) v (d, t, k, st) on v.d = o.name;
create function pg_temp.stip(p_title text) returns bigint language sql stable as $$ select id from public.submission_stips where title = p_title $$;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.link(p_name text) returns bigint language sql stable as $$
  select id from public.document_links where token_hash = sha256(convert_to('own-' || p_name, 'UTF8'))
$$;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, revoked_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || v.n, 'UTF8')), now() + v.exp, now() - interval '20 days', v.off
  from opportunities o join (values ('Many', 'Many-live', interval '14 days', null::timestamptz), ('Dead', 'Dead-off', interval '14 days', now()),
                                    ('Dead', 'Dead-exp', interval '-1 day', null), ('Dead', 'Dead-live', interval '14 days', null)) v (d, n, exp, off) on v.d = o.name;
insert into document_requests (client_id, link_id, kind, position, title, class, status, item_key, stip_id)
  select s.client_id, pg_temp.link(v.l), 'stip', v.pos, s.title, 'business_document', v.st, 'other', s.id
  from submission_stips s join (values ('Asked', 'Many-live', 1, 'needed'), ('A letter about the dip', 'Dead-off', 1, 'needed'),
                                       ('Expired', 'Dead-exp', 1, 'needed'), ('Sent', 'Dead-exp', 2, 'received'),
                                       ('Live', 'Dead-live', 1, 'needed')) v (t, l, pos, st) on v.t = s.title;
-- Many's open link is the deal's: the batch goes on it (no new link). Bo has no link, so Two's own would make one.
create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.asked(p_link bigint) returns text language sql stable as $$
  select string_agg(r.title || ':' || r.status, ', ' order by r.position) from public.document_requests r where r.link_id = p_link
$$;
create temp table ids (name text primary key, id bigint);
grant select, insert on ids to authenticated, service_role;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- grants and guards

select is(array[has_function_privilege('anon', 'public.stips_ask_client(bigint[], timestamptz, timestamptz)', 'execute'),
                has_function_privilege('authenticated', 'public.stips_ask_client(bigint[], timestamptz, timestamptz)', 'execute')],
  array[false, true], 'asking several conditions is a member''s, as asking one is');
select is(array(select p.proname || ' ' || p.prosecdef || ' ' || coalesce(array_to_string(p.proconfig, ','), '-') from pg_proc p
                where p.oid in ('public.stips_ask_client(bigint[], timestamptz, timestamptz)'::regprocedure,
                                'public.stip_ask_client(bigint, timestamptz, timestamptz)'::regprocedure)
                order by p.proname),
  array['stip_ask_client false search_path=""', 'stips_ask_client false search_path=""'],
  'both run as the member, under row-level security, with an empty search path');

-- ---------------------------------------------------------------- N2: several conditions in one press, one approval

select pg_temp.as_s();
select is(public.stips_ask_client(array[pg_temp.stip('A voided business check'), pg_temp.stip('A letter from your landlord'), pg_temp.stip('A payoff letter'),
                                        pg_temp.stip('A letter about the March dip')], now() + interval '14 days', now() + interval '3 days'),
  null::bigint, 'four conditions asked in one press on the deal''s open link: no new link');
select is(pg_temp.asked(pg_temp.link('Many-live')),
  'Asked:needed, A voided business check:needed, A letter from your landlord:needed, A payoff letter:needed, A letter about the March dip:needed',
  'each is asked on that one link, in the order given');
select is((select string_agg(s.status, ',' order by s.id) from submission_stips s
           where s.title in ('A voided business check', 'A letter from your landlord', 'A payoff letter', 'A letter about the March dip')),
  'asked_of_client,asked_of_client,asked_of_client,asked_of_client', 'and each condition is marked asked of the client');
insert into ids select 'many', public.client_message_approve(pg_temp.deal('Many'), 'stip_requested', '{}',
                                                              '{voided_check,landlord_letter,payoff_letter,other}', true);
reset role;
select is((select count(*) from client_messages where opportunity_id = pg_temp.deal('Many')), 4::bigint,
  'one approval: one email chain (the email and its day 1, 3 and 7 reminders), not one per condition');
set local role service_role;
select is((select string_agg(i ->> 'title', ', ' order by n)
           from jsonb_array_elements(public.client_message_items((select client_id from opportunities where name = 'Many'), (select id from ids where name = 'many')) -> 'items')
                with ordinality x (i, n)),
  'Asked, A voided business check, A letter from your landlord, A payoff letter, A letter about the March dip',
  'the email counts every open condition it names on the link (the title-only ones as other), so it says how many');
reset role;

select pg_temp.as_s();
select throws_ok(format('select public.stips_ask_client(array[%s, %s], now() + interval ''14 days'', now() + interval ''3 days'')',
                        pg_temp.stip('Fresh'), pg_temp.stip('Asked')),
  '22023', 'This condition was already asked of the client.', 'one condition already asked refuses the whole press');
select is((select status from submission_stips where title = 'Fresh'), 'requested', '... and nothing of it is asked: all or nothing');
select throws_ok(format('select public.stips_ask_client(array[%s, %s], now() + interval ''14 days'', now() + interval ''3 days'')',
                        pg_temp.stip('Fresh'), pg_temp.stip('Two''s own')),
  '22023', 'Ask for one deal''s conditions at a time.', 'conditions of two deals are refused: one press is one email to one client');
select throws_ok('select public.stips_ask_client(''{}'', now() + interval ''14 days'', now() + interval ''3 days'')',
  '22023', 'Choose the conditions to ask for.', 'no condition is refused');
select throws_ok(format('select public.stips_ask_client(array[%s, %s], now() + interval ''14 days'', now() + interval ''3 days'')',
                        pg_temp.stip('Fresh'), pg_temp.stip('Fresh')),
  '22023', 'Choose the conditions to ask for.', 'the same condition twice is refused');
select throws_ok('select public.stips_ask_client(array(select g::bigint from generate_series(1, 21) g), now() + interval ''14 days'', now() + interval ''3 days'')',
  '22023', 'Choose the conditions to ask for.', 'more than 20 (the most one approval names) is refused');
insert into ids select 'two', public.stips_ask_client(array[pg_temp.stip('Two''s own'), pg_temp.stip('Two''s second')], now() + interval '14 days', now() + interval '3 days');
select is((select id from ids where name = 'two'), (select l.id from document_links l where l.opportunity_id = pg_temp.deal('Two')),
  'with no open link the first condition makes one and its id comes back, for the server to issue');
select is(pg_temp.asked((select id from ids where name = 'two')), 'Two''s own:needed, Two''s second:needed', '... and the rest go on that same link');

-- ---------------------------------------------------------------- N1: asked only on links no longer open

select is(public.stip_ask_client(pg_temp.stip('A letter about the dip'), now() + interval '14 days', now() + interval '3 days'), null::bigint,
  'a condition asked only on a link turned off, still waiting, is asked again on the deal''s open link');
select is(public.stip_ask_client(pg_temp.stip('Expired'), now() + interval '14 days', now() + interval '3 days'), null::bigint,
  '... and one asked only on an expired link');
select is(pg_temp.asked(pg_temp.link('Dead-live')), 'Live:needed, A letter about the dip:needed, Expired:needed', 'both now wait on the open link');
select throws_ok(format('select public.stip_ask_client(%s, now() + interval ''14 days'', now() + interval ''3 days'')', pg_temp.stip('Live')),
  '22023', 'This condition was already asked of the client.', 'one still asked on an open link is not asked again');
select throws_ok(format('select public.stip_ask_client(%s, now() + interval ''14 days'', now() + interval ''3 days'')', pg_temp.stip('Sent')),
  '22023', 'This condition was already asked of the client.', 'nor one the client already sent on a link no longer open');
reset role;

select * from finish();
rollback;
