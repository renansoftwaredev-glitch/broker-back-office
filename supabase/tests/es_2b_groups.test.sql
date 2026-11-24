begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(60);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (see signing_expire_batch).
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task ES-2b: parallel signing groups (item 3), the template's revision check (item 2) and each request's latest event (item 4).
-- Fixtures (superuser; rolled back at the end): M owner, S staff of client A, X staff of no client; Ann a contact with an email; cA a stored
-- contract PDF. Bo and Cy sign by name and email.
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'mia@example.com', '{"full_name": "Mia Owner"}'),
  ('44444444-4444-4444-4444-444444444444', 'sam@example.com', '{}'),
  ('77777777-7777-7777-7777-777777777777', 'xen@example.com', '{}');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at, timezone) select id, 'A', now() - interval '1 day', 'America/Chicago' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c;
insert into contacts (client_id, first_name, last_name, email) select id, 'Ann', 'Lee', 'ann@example.com' from clients;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid() from clients c;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients) as a, (select id from contacts) as ann, (select id from vault_documents) as ca,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '77777777-7777-7777-7777-777777777777'::uuid as x;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.tok(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
-- the signers: Ann (the contact), Bo and Cy, with the groups given (null: none given)
create function pg_temp.people(g1 int, g2 int, g3 int) returns jsonb language sql immutable as $$
  select jsonb_build_array(
    jsonb_build_object('position', 1, 'role', 'Owner', 'signer', 'contact') || case when g1 is null then '{}' else jsonb_build_object('group', g1) end,
    jsonb_build_object('position', 2, 'role', 'Owner', 'signer', jsonb_build_object('name', 'Bo Two', 'email', 'bo@example.com')) || case when g2 is null then '{}' else jsonb_build_object('group', g2) end,
    jsonb_build_object('position', 3, 'role', 'Client', 'signer', jsonb_build_object('name', 'Cy Three', 'email', 'cy@example.com')) || case when g3 is null then '{}' else jsonb_build_object('group', g3) end);
$$;
create function pg_temp.send(p_signers jsonb) returns bigint language sql as $$
  select public.signing_create((select a from fx), (select ann from fx), null, 'Owners agreement', 'upload', (select ca from fx), sha256('orig'::bytea), 2,
                               now() + interval '30 days 1 minute', 3, true, p_signers);
$$;
create function pg_temp.signer(p_request bigint, p_position int) returns bigint language sql as $$
  select id from public.signing_signers where request_id = p_request and position = p_position;
$$;
create function pg_temp.begin_doc(p_signer bigint) returns bigint language sql as $$
  select id from public.signing_document_begin((select a from fx), p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), 1000, '\x01', 'v1', 'application/pdf');
$$;
create function pg_temp.consent(p_signer bigint) returns void language sql as $$
  select public.signing_consent((select a from fx), p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), 2, sha256('disclosure'::bytea), '203.0.113.9', 'Browser');
$$;
-- sign as the signer link does (service role, after the consent): p_next the next group's first link, p_copy a signed copy begun for it
create function pg_temp.sign(p_signer bigint, p_name text, p_next text default null, p_copy bigint default null) returns void language sql as $$
  select public.signing_complete((select a from fx), p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), 'typed', p_name, p_copy,
                                 case when p_copy is null then null else sha256('signed'::bytea) end, '203.0.113.9', 'Browser', date_trunc('second', now()),
                                 null, case when p_next is null then null else pg_temp.tok(p_next) end);
$$;
grant execute on function pg_temp.tok(text), pg_temp.people(int, int, int), pg_temp.send(jsonb), pg_temp.signer(bigint, int), pg_temp.begin_doc(bigint),
  pg_temp.consent(bigint), pg_temp.sign(bigint, text, text, bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- the column, its default and its grants

select col_not_null('public', 'signing_signers', 'signing_group', 'every signer has a signing group');
insert into signing_requests (client_id, contact_id, title, source, original_document_id, original_sha256, page_count)
  select a, ann, 'Seeded', 'upload', ca, sha256('x'::bytea), 1 from fx;
insert into signing_signers (client_id, request_id, position, name, email, status)
  select a, (select id from signing_requests where title = 'Seeded'), 2, 'Seed', 'seed@example.com', 'waiting' from fx;
select is((select signing_group from signing_signers where name = 'Seed'), 2::smallint, 'a signer written without a group is in a group of their own (their position)');
select ok(has_column_privilege('authenticated', 'public.signing_signers', 'signing_group', 'select'), 'members read the group');
select ok(not has_column_privilege('authenticated', 'public.signing_signers', 'signing_group', 'update'), '... and never change it');

-- ---------------------------------------------------------------- the groups a send takes

select pg_temp.as((select m from fx));
select throws_ok($$select pg_temp.send(pg_temp.people(2, 2, 3))$$, '22023', null, 'the groups start at 1');
select throws_ok($$select pg_temp.send(pg_temp.people(1, 3, 3))$$, '22023', null, '... with no gap');
select throws_ok($$select pg_temp.send(pg_temp.people(1, 2, 1))$$, '22023', null, '... and follow the signers'' order');
select throws_ok($$select pg_temp.send(pg_temp.people(1, 11, 2))$$, '22023', null, '... each 1 to 10');
select throws_ok($$select pg_temp.send(jsonb_set(pg_temp.people(1, 1, 2), '{1,group}', '"1"'))$$, '22023', null, '... and a number');

create temp table g as select pg_temp.send(pg_temp.people(1, 1, 2)) as id;
grant select on g to authenticated, service_role;
reset role;
select is((select string_agg(position || ':' || signing_group || ':' || status || ':' || (token_hash is not null) || ':' || (expires_at is not null), ',' order by position)
           from signing_signers where request_id = (select id from g)),
  '1:1:sent:true:true,2:1:sent:true:true,3:2:waiting:false:false', 'two owners in group 1 both get a link at once; the client waits');
select isnt((select token_hash from signing_signers where id = pg_temp.signer((select id from g), 1)), (select token_hash from signing_signers where id = pg_temp.signer((select id from g), 2)),
  '... each a hash of its own, which nobody holds until the server issues it');
select is((select string_agg(s.position::text, ',' order by s.position) from signing_events e join signing_signers s on s.id = e.signer_id
           where s.request_id = (select id from g) and e.kind = 'sent'), '1,2', 'a sent event for each of group 1');

create temp table q as select pg_temp.send(pg_temp.people(null, null, null)) as id; -- no groups: one at a time, as before
reset role;
select is((select string_agg(position || ':' || signing_group || ':' || status, ',' order by position) from signing_signers where request_id = (select id from q)),
  '1:1:sent,2:2:waiting,3:3:waiting', 'without groups every signer is a group of their own, one at a time');

-- ---------------------------------------------------------------- signing in a group

set local role service_role;
select pg_temp.consent(pg_temp.signer((select id from g), 1));
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from g), 1), 'Ann Lee', 'tok-next')$$, '22023', null,
  'while the other owner still has to sign, a signer brings no next link');
select lives_ok($$select pg_temp.sign(pg_temp.signer((select id from g), 1), 'Ann Lee')$$, '... and signs alone');
reset role;
select is((select string_agg(position || ':' || status, ',' order by position) from signing_signers where request_id = (select id from g)),
  '1:signed,2:sent,3:waiting', 'the first owner signed; the second still can; the client waits');
select is((select status from signing_requests where id = (select id from g)), 'partly_signed', 'the request is part signed');
select is((select count(*) from signing_events e where e.signer_id = pg_temp.signer((select id from g), 3)), 0::bigint, 'nothing went to the client yet');

set local role service_role;
select pg_temp.consent(pg_temp.signer((select id from g), 2));
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from g), 2), 'Bo Two')$$, 'SG021', null,
  'the group''s last signer without the next link is told to sign again with it');
reset role;
select is((select status from signing_signers where id = pg_temp.signer((select id from g), 2)), 'consented', '... and nothing of the signing is recorded');
set local role service_role;
select lives_ok($$select pg_temp.sign(pg_temp.signer((select id from g), 2), 'Bo Two', 'tok-cy')$$, 'with it, the group''s last signs');
reset role;
select is((select status || ':' || (token_hash = pg_temp.tok('tok-cy')) from signing_signers where id = pg_temp.signer((select id from g), 3)), 'sent:true',
  'the next group gets its link');
select is((select count(*) from signing_events where signer_id = pg_temp.signer((select id from g), 3) and kind = 'link_sent'), 1::bigint, '... with a link_sent event');
set local role service_role;
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from g), 1), 'Ann Lee')$$, 'SG005', null, 'a signer who signed cannot sign again');
select pg_temp.consent(pg_temp.signer((select id from g), 3));
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from g), 3), 'Cy Three')$$, '22023', null, 'the last signer, alone in the last group, brings the signed copy');
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from g), 3), 'Cy Three', 'tok-none', pg_temp.begin_doc(pg_temp.signer((select id from g), 3)))$$, '22023', null,
  '... and brings no next link');
select lives_ok($$select pg_temp.sign(pg_temp.signer((select id from g), 3), 'Cy Three', null, pg_temp.begin_doc(pg_temp.signer((select id from g), 3)))$$, 'with the copy, the last signs');
reset role;
select is((select status from signing_requests where id = (select id from g)), 'signed', 'everyone signed');

-- a later group of two: the first gets the link the signer brings, the other a hash nobody holds (the server issues theirs)
select pg_temp.as((select m from fx));
create temp table h as select pg_temp.send(pg_temp.people(1, 2, 2)) as id;
grant select on h to authenticated, service_role;
set local role service_role;
select pg_temp.consent(pg_temp.signer((select id from h), 1));
select pg_temp.sign(pg_temp.signer((select id from h), 1), 'Ann Lee', 'tok-bo');
reset role;
select is((select string_agg(position || ':' || status || ':' || coalesce((token_hash = pg_temp.tok('tok-bo'))::text, 'none'), ',' order by position) from signing_signers where request_id = (select id from h)),
  '1:signed:false,2:sent:true,3:sent:false', 'the next group of two both get their turn; the first with the link brought');
select is((select count(*) from signing_events e join signing_signers s on s.id = e.signer_id where s.request_id = (select id from h) and e.kind = 'link_sent'), 2::bigint,
  '... each with a link_sent event');
set local role service_role;
select pg_temp.consent(pg_temp.signer((select id from h), 2));
select pg_temp.consent(pg_temp.signer((select id from h), 3));
select lives_ok($$select pg_temp.sign(pg_temp.signer((select id from h), 2), 'Bo Two')$$, 'in the last group of two, the first to sign signs alone');
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from h), 3), 'Cy Three')$$, 'SG021', null,
  '... and the other, who took Bo to be still signing, is told to sign again with the signed copy');
reset role;

-- ---------------------------------------------------------------- Send again, a new deadline and the email state of a group

select pg_temp.as((select m from fx));
create temp table k as select pg_temp.send(pg_temp.people(1, 1, 2)) as id;
grant select on k to authenticated, service_role;
reset role;
create temp table before_renew as select id, token_hash from signing_signers where request_id = (select id from k);
select pg_temp.as((select m from fx));
select is(public.signing_renew((select a from fx), (select id from k), now() + interval '20 days'), pg_temp.signer((select id from k), 1),
  'Send again answers the first signer of the group');
reset role;
select is((select count(*) from signing_signers x join before_renew b on b.id = x.id where x.request_id = (select id from k) and x.status = 'sent' and x.token_hash <> b.token_hash),
  2::bigint, '... and gives both owners a new link');
select is((select status from signing_signers where id = pg_temp.signer((select id from k), 3)), 'waiting', '... never the client, whose turn has not come');
select is((select count(*) from signing_events e join signing_signers s on s.id = e.signer_id where s.request_id = (select id from k) and e.kind = 'sent'), 4::bigint,
  '... with a sent event for each');

-- one owner signs; Send again then goes to the other one only
set local role service_role;
select pg_temp.consent(pg_temp.signer((select id from k), 1));
select pg_temp.sign(pg_temp.signer((select id from k), 1), 'Ann Lee');
reset role;
create temp table before_renew_2 as select id, token_hash from signing_signers where request_id = (select id from k);
select pg_temp.as((select m from fx));
select is(public.signing_renew((select a from fx), (select id from k), now() + interval '20 days'), pg_temp.signer((select id from k), 2),
  'after one owner signed, Send again goes to the other');
reset role;
select is((select string_agg(x.position || ':' || (x.token_hash is distinct from b.token_hash), ',' order by x.position) from signing_signers x join before_renew_2 b on b.id = x.id
           where x.request_id = (select id from k)), '1:false,2:true,3:false', '... alone');

-- a new deadline reaches every signer of the group whose turn it is, and brings an expired one back
update signing_signers set status = 'expired', expires_at = now() - interval '1 minute' where id = pg_temp.signer((select id from k), 2);
update signing_requests set status = 'expired' where id = (select id from k);
select pg_temp.as((select m from fx));
select is(public.signing_deadline((select a from fx), (select id from k), date_trunc('second', now()) + interval '10 days'), pg_temp.signer((select id from k), 2),
  'a new deadline names the first of the group still to sign');
reset role;
select is((select status || ':' || (expires_at = date_trunc('second', now()) + interval '10 days') from signing_signers where id = pg_temp.signer((select id from k), 2)), 'sent:true',
  '... and an expired one works again');
select is((select status from signing_requests where id = (select id from k)), 'partly_signed', '... as does the request');

select pg_temp.as((select m from fx));
create temp table d as select pg_temp.send(pg_temp.people(1, 1, 1)) as id;
grant select on d to authenticated, service_role;
reset role;
update signing_signers set status = 'expired' where id = pg_temp.signer((select id from d), 3);
select pg_temp.as((select m from fx));
select lives_ok($$select public.signing_deadline((select a from fx), (select id from d), now() + interval '12 days')$$, 'all three at once');
reset role;
select is((select count(*) from signing_signers where request_id = (select id from d) and status = 'sent' and expires_at > now() + interval '11 days'), 3::bigint,
  '... each gets the new deadline');
select is((select count(*) from signing_events e join signing_signers s on s.id = e.signer_id where s.request_id = (select id from d) and e.kind = 'deadline_changed'), 3::bigint,
  '... with an event each');

-- the email state: one owner's email went, the other's did not
insert into signing_events (client_id, signer_id, kind, at, email) select (select a from fx), pg_temp.signer((select id from d), 1), 'email_sent', now() + interval '1 second', 'ann@example.com';
select pg_temp.as((select m from fx));
select is((select emailed from public.signing_email_states((select a from fx), array[(select id from d)])), false,
  'a group whose emails did not all go reads as not sent yet');
reset role;
insert into signing_events (client_id, signer_id, kind, at, email) select (select a from fx), s.id, 'email_sent', now() + interval '1 second', s.email
from signing_signers s where s.request_id = (select id from d) and s.position > 1;
select pg_temp.as((select m from fx));
select is((select emailed from public.signing_email_states((select a from fx), array[(select id from d)])), true, '... and as sent once every one went');

-- ---------------------------------------------------------------- templates carry the groups

select pg_temp.as((select m from fx));
create temp table t1 as select public.signing_template_save((select a from fx), null, 'Two owners', 'Owners agreement', (select ca from fx), sha256('orig'::bytea), 1,
  pg_temp.people(1, 1, 2), 30, 3,
  (select jsonb_agg(jsonb_build_object('signer_position', p, 'kind', 'signature', 'page', 1, 'x', 0.1, 'y', p * 0.2, 'w', 0.3, 'h', 0.05)) from generate_series(1, 3) p), true) as id;
grant select on t1 to authenticated, service_role;
create temp table q2 as select public.signing_create_from_template((select a from fx), (select id from t1), (select ann from fx), null, now() + interval '30 days 1 minute', null, true) as id;
grant select on q2 to authenticated, service_role;
reset role;
select is((select string_agg(position || ':' || signing_group || ':' || status, ',' order by position) from signing_signers where request_id = (select id from q2)),
  '1:1:sent,2:1:sent,3:2:waiting', 'a template''s groups are the request''s');

-- ---------------------------------------------------------------- the template's revision

select col_not_null('public', 'signing_templates', 'revision', 'every template has a revision');
select is((select revision from signing_templates where id = (select id from t1)), 1, 'a new template is revision 1');
select pg_temp.as((select m from fx));
create function pg_temp.resave(p_revision int, p_name text) returns bigint language sql as $$
  select public.signing_template_save((select a from fx), (select id from t1), p_name, 'Owners agreement', (select ca from fx), sha256('orig'::bytea), 1,
    pg_temp.people(1, 1, 2), 30, 3,
    (select jsonb_agg(jsonb_build_object('signer_position', p, 'kind', 'signature', 'page', 1, 'x', 0.1, 'y', p * 0.2, 'w', 0.3, 'h', 0.05)) from generate_series(1, 3) p), true,
    null, null, p_revision);
$$;
grant execute on function pg_temp.resave(int, text) to authenticated;
select is(pg_temp.resave(1, 'Two owners, tab 1'), (select id from t1), 'a save from revision 1 saves');
select is((select revision || ':' || name from signing_templates where id = (select id from t1)), '2:Two owners, tab 1', '... and makes it revision 2');
select throws_ok($$select pg_temp.resave(1, 'Two owners, tab 2')$$, 'SG022', null, 'a second tab''s save from revision 1 is refused in words');
select is((select revision || ':' || name from signing_templates where id = (select id from t1)), '2:Two owners, tab 1', '... and overwrites nothing');
select is(pg_temp.resave(null, 'Two owners, no check'), (select id from t1), 'a save that names no revision saves as before');
select is((select revision from signing_templates where id = (select id from t1)), 3, '... and counts one more');
update signing_templates set archived_at = now() where id = (select id from t1);
select throws_ok($$select pg_temp.resave(3, 'Gone')$$, '42501', null, 'an archived template is still not found, revision or not');

-- ---------------------------------------------------------------- each request's latest event

select pg_temp.as((select s from fx));
select is((select kind from public.signing_last_activity((select a from fx), array[(select id from g)])), 'signed', 'the latest event of a request is its kind');
select is((select count(*) from public.signing_last_activity((select a from fx), array[(select id from g), (select id from k), (select id from d)])), 3::bigint,
  '... one row for each request');
select pg_temp.as((select x from fx));
select is((select count(*) from public.signing_last_activity((select a from fx), array[(select id from g)])), 0::bigint, 'a member who does not reach the client reads none');
reset role;
select ok(not has_function_privilege('anon', 'public.signing_last_activity(bigint, bigint[])', 'execute'), 'no anonymous caller');

select * from finish();
rollback;
