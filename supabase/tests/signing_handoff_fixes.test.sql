begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(28);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task 87 fix round 1 (task-87-review.md C1, I1, Minors 4 and 6). C1: every signer-side step names the link it acts for, so a step that
-- started for the earlier person never lands on the place a hand-off or a Replace gave to someone else; signing_issue_token names the
-- address its email goes to. I1: the bulk send's per contact and template lock. Minor 4: signing_bulk_release. Minor 6: another agency's
-- owner is refused by Replace, bulk create and bulk pause.
-- Fixtures (superuser; rolled back at the end), client A back-dated one day (EF10).
-- M = owner of A's agency   O2 = owner of another agency
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'mia@example.com', '{"full_name": "Mia Owner"}'),
  ('22222222-2222-2222-2222-222222222222', 'otto@example.com', '{}');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111'), ('agency-2', '22222222-2222-2222-2222-222222222222')) v (n, u) on v.n = a.name;
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies where name = 'agency-1';
insert into contacts (client_id, first_name, last_name, email) select id, 'Ann', 'Lee', 'ann@example.com' from clients;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid() from clients c;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;
insert into signing_templates (client_id, name, title, document_id, original_sha256, page_count, roles)
  select c.id, 'T', 'Service agreement', d.id, sha256('orig'::bytea), 2, '[{"position": 1, "role": "Client", "signer": "contact"}]'
  from clients c join vault_documents d on d.client_id = c.id;

create temp table fx as
select (select id from clients) as a, (select id from contacts) as ann, (select id from vault_documents) as ca, (select id from signing_templates) as t,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as o2;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.tok(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create function pg_temp.signer(p_request bigint) returns bigint language sql as $$
  select id from public.signing_signers where request_id = p_request and position = 1;
$$;
-- send(n): signing_create for Ann, then the first link issued as 'tok-<n>' for Ann's address (a definer, as the server's step)
create function pg_temp.issue(p_request bigint, p_n int) returns bigint language sql security definer as $$
  select public.signing_issue_token(s.client_id, s.id, s.email, sha256(convert_to('tok-' || p_n, 'UTF8')), now() + interval '30 days')
  from public.signing_signers s where s.request_id = p_request and s.position = 1;
  select p_request;
$$;
create function pg_temp.send(p_n int) returns bigint language sql as $$
  select pg_temp.issue(public.signing_create((select a from fx), (select ann from fx), null, 'Service agreement', 'upload', (select ca from fx),
                                             sha256('orig'::bytea), 2, now() + interval '30 days 1 minute', 3, true), p_n);
$$;
grant execute on function pg_temp.tok(text), pg_temp.signer(bigint), pg_temp.issue(bigint, int), pg_temp.send(int) to authenticated, service_role;

-- ---------------------------------------------------------------- C1: a hand-off, then the earlier person's steps

select pg_temp.as((select m from fx));
create temp table r1 as select pg_temp.send(1) as id;
grant select on r1 to authenticated, service_role;
reset role;
set local role service_role;
-- the earlier person's link reached the route; then the place is handed on to Jo
select public.signing_hand_off((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-1'), 'Jo Lane', 'jo@example.com', 'Jo signs',
                               pg_temp.tok('tok-jo'), null, null);
select throws_ok($$select public.signing_viewed((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-1'), null, null)$$,
  'SG005', null, 'the earlier link''s view is refused on the new person''s place');
select throws_ok($$select public.signing_consent((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-1'), 2, sha256('d'::bytea), null, null)$$,
  'SG005', null, '... its consent');
select throws_ok($$select public.signing_field_fill((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-1'), '{}')$$,
  'SG005', null, '... its fields');
select throws_ok($$select public.signing_document_begin((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-1'), 10, '\x01', 'v1', 'image/png')$$,
  'SG005', null, '... its drawing or signed copy');
select throws_ok($$select public.signing_complete((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-1'), 'typed', 'Chris Executive', null, null, null, null,
                                                  date_trunc('second', now()))$$,
  'SG005', null, '... its signature');
select throws_ok($$select public.signing_decline((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-1'), 'no', null, null)$$,
  'SG005', null, '... its decline');
select throws_ok($$select public.signing_paper_requested((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-1'), null, null)$$,
  'SG005', null, '... its paper request');
select throws_ok($$select public.signing_event_note((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-1'), 'opened', null, null, 'document')$$,
  'SG005', null, '... its opened note');
select throws_ok($$select public.signing_hand_off((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-1'), 'Max Roe', 'max@example.com', 'x',
                                                  pg_temp.tok('tok-max'), null, null)$$,
  'SG005', null, '... and a second hand-off from it');
select throws_ok($$select public.signing_consent((select a from fx), pg_temp.signer((select id from r1)), null, 2, sha256('d'::bytea), null, null)$$,
  'SG005', null, 'a step with no link is refused');
-- the new person's own link works, step by step
select lives_ok($$select public.signing_viewed((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-jo'), null, null)$$, 'Jo''s link views');
select lives_ok($$select public.signing_consent((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-jo'), 2, sha256('d'::bytea), null, null)$$,
  'Jo''s link consents');
select is((select public.signing_event_note((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-jo'), 'opened', null, null, 'document')), true,
  'Jo''s link notes an opening');
select is((select public.signing_event_note((select a from fx), pg_temp.signer((select id from r1)), null, 'tamper_detected', null, null, null, (select m from fx))), true,
  'the staff route''s tamper note (a member, no link) still records');
select lives_ok($$select public.signing_field_fill((select a from fx), pg_temp.signer((select id from r1)), pg_temp.tok('tok-jo'), '{}')$$, 'Jo''s link fills fields');
reset role;

-- ---------------------------------------------------------------- C1: a Replace, then the earlier person's signature; an issue in flight

select pg_temp.as((select m from fx));
create temp table r2 as select pg_temp.send(2) as id;
grant select on r2 to authenticated, service_role;
reset role;
set local role service_role;
select public.signing_consent((select a from fx), pg_temp.signer((select id from r2)), pg_temp.tok('tok-2'), 2, sha256('d'::bytea), null, null);
reset role;
select pg_temp.as((select m from fx));
select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r2)), 'Di Fox', 'di@example.com', 'Ann asked us');
reset role;
set local role service_role;
select throws_ok($$select public.signing_complete((select a from fx), pg_temp.signer((select id from r2)), pg_temp.tok('tok-2'), 'typed', 'Ann Lee', null, null, null, null,
                                                  date_trunc('second', now()))$$,
  'SG005', null, 'after a Replace, the earlier person''s signature is refused');
select throws_ok($$select public.signing_issue_token((select a from fx), pg_temp.signer((select id from r2)), 'ann@example.com', pg_temp.tok('tok-late'), now() + interval '30 days')$$,
  'SG005', null, 'a link for the earlier address (a reminder in flight) is never put on the new person''s place');
select lives_ok($$select public.signing_issue_token((select a from fx), pg_temp.signer((select id from r2)), 'di@example.com', pg_temp.tok('tok-di'), now() + interval '30 days')$$,
  'the new person''s own link is issued');
select is((select status from signing_signers where id = pg_temp.signer((select id from r2))), 'sent', 'Ann''s consent does not count for Di');
-- an in-person link works while its session lasts
reset role;
update signing_signers set in_person_token_hash = pg_temp.tok('tok-ip'), in_person_expires_at = now() + interval '15 minutes', in_person_host = (select m from fx)
where id = pg_temp.signer((select id from r2));
set local role service_role;
select lives_ok($$select public.signing_consent((select a from fx), pg_temp.signer((select id from r2)), pg_temp.tok('tok-ip'), 2, sha256('d'::bytea), null, null)$$,
  'the in-person link acts while its session lasts');
reset role;
update signing_signers set in_person_expires_at = now() - interval '1 minute' where id = pg_temp.signer((select id from r2));
set local role service_role;
select throws_ok($$select public.signing_viewed((select a from fx), pg_temp.signer((select id from r2)), pg_temp.tok('tok-ip'), null, null)$$,
  'SG005', null, '... and not after it ends');
reset role;

-- ---------------------------------------------------------------- grants

select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.signing_bulk_release(bigint, bigint, timestamptz)', 'public.signing_issue_token(bigint, bigint, text, bytea, timestamptz)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true], 'the bulk release and the link issue are the service role''s only');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname in ('signing_viewed', 'signing_consent', 'signing_field_fill', 'signing_document_begin', 'signing_complete', 'signing_decline',
                             'signing_paper_requested', 'signing_event_note', 'signing_issue_token', 'signing_hand_off')),
  10, 'one of each re-created function, no overloads');

-- ---------------------------------------------------------------- I1, Minor 4: bulk send

select ok((select pg_get_functiondef('public.signing_bulk_send(bigint, bigint, timestamptz, bytea)'::regprocedure)
           ~ 'pg_advisory_xact_lock\(hashtextextended\(''signing_bulk:'' \|\| p_client_id \|\| '':'' \|\| k\.id \|\| '':'' \|\| b\.template_id, 0\)\);\s+if private\.signing_bulk_open'),
  'the bulk send locks the contact and template before it looks for an open request');
select pg_temp.as((select m from fx));
create temp table b1 as select public.signing_bulk_create((select a from fx), (select t from fx), jsonb_build_object('ids', jsonb_build_array((select ann from fx))), 'Picked', null) as id;
grant select on b1 to authenticated, service_role;
reset role;
set local role service_role;
create temp table c1 as select * from public.signing_bulk_claim(5);
select public.signing_bulk_release((select a from fx), (select item_id from c1), (select locked_until from c1));
reset role;
select is((select concat_ws('|', status, locked_until is null, attempts) from signing_bulk_items where bulk_id = (select id from b1)), 'queued|t|0',
  'an item the tick did not reach gets its lease back, and the claim is not counted');

-- ---------------------------------------------------------------- Minor 6: another agency

select pg_temp.as((select o2 from fx));
select throws_ok($$select public.signing_replace_signer((select a from fx), pg_temp.signer((select id from r2)), 'Eve', 'eve@example.com', 'x')$$, '42501', null,
  'another agency''s owner cannot replace a signer');
select throws_ok($$select public.signing_bulk_create((select a from fx), (select t from fx), jsonb_build_object('ids', jsonb_build_array((select ann from fx))), 'Picked', null)$$,
  '42501', null, '... start a bulk send');
select throws_ok($$select public.signing_bulk_pause((select a from fx), (select id from b1), true)$$, '42501', null, '... or pause one');
reset role;

select * from finish();
rollback;
