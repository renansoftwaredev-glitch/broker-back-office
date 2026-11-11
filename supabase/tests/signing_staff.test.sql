begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(16);

-- Self-contained, as signing.test.sql: the delete runs only inside this file's transaction, and the rollback puts everything back.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Documents & Contracts, the staff side (engine Task 84b): the Task 84a re-review carries N2 (an email whose outcome is not known alerts the
-- sender, and a manual Send again resumes reminders), N3 (the vault power reads any stored contract of the client), N5 (signing needs the
-- signer consented now), and the document events' external ids (once per signer).
-- M = owner   S = staff assigned to A   G = staff assigned to A with a vault grant
-- A: Ann (email) with deal dA. oldA: a contract of A uploaded by M two days ago, never sent.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  cross join (values ('44444444-4444-4444-4444-444444444444'), ('77777777-7777-7777-7777-777777777777')) v (u);
insert into client_grants (client_id, user_id, kind)
  select id, '77777777-7777-7777-7777-777777777777', 'vault' from clients;
insert into contacts (client_id, first_name, last_name, email) select id, 'Ann', 'Lee', 'ann@example.com' from clients;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'dA' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path, created_at)
  select id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', id || '/' || gen_random_uuid(),
         now() - interval '2 days'
  from clients;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients) as a, (select id from contacts) as ann, (select id from opportunities) as da, (select id from vault_documents) as olda,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '77777777-7777-7777-7777-777777777777'::uuid as g;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.signer() returns bigint language sql as $$ select id from public.signing_signers order by id limit 1 $$;
grant execute on function pg_temp.signer() to authenticated, service_role;

-- ---------------------------------------------------------------- N3: the vault power reads an older contract

select is((select count(*) from public.signing_document_key((select a from fx), (select olda from fx), (select m from fx))), 1::bigint,
  'an owner reads an older contract of the client that was never sent (N3)');
select is((select count(*) from public.signing_document_key((select a from fx), (select olda from fx), (select g from fx))), 1::bigint,
  '... and so does staff with the vault grant');
select throws_ok($$select * from public.signing_document_key((select a from fx), (select olda from fx), (select s from fx))$$, 'SG002', null,
  'staff without the vault grant do not');

-- the owner sends it (to Ann, on dA); the server issues the link
select pg_temp.as((select m from fx));
select public.signing_create((select a from fx), (select ann from fx), (select da from fx), 'Service agreement', 'upload', (select olda from fx),
  sha256('orig'::bytea), 2, now() + interval '30 days', 3, true);
reset role;
select public.signing_issue_token((select a from fx), pg_temp.signer(), (select x.email from public.signing_signers x where x.id = (pg_temp.signer())), sha256('tok-1'::bytea), now() + interval '30 days');

-- ---------------------------------------------------------------- the document events, once per signer

select public.signing_viewed((select a from fx), pg_temp.signer(), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer())), null, null);
select pg_temp.as((select m from fx));
select public.signing_renew((select a from fx), (select request_id from signing_signers where id = pg_temp.signer()), now() + interval '30 days');
reset role;
select public.signing_viewed((select a from fx), pg_temp.signer(), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer())), null, null);
select is((select string_agg(external_id || '|' || subject_type, ',') from private.automation_events where kind = 'document.viewed'),
  'signing:' || pg_temp.signer() || ':viewed|opportunity', 'document.viewed starts workflows once per signer, on the deal, even when viewed again after Send again');

-- ---------------------------------------------------------------- N5: consent after the latest link

select public.signing_consent((select a from fx), pg_temp.signer(), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer())), 1, sha256('disclosure'::bytea), null, null);
select pg_temp.as((select m from fx));
select public.signing_renew((select a from fx), (select request_id from signing_signers where id = pg_temp.signer()), now() + interval '30 days');
reset role;
create temp table copy1 as select id from public.signing_document_begin((select a from fx), pg_temp.signer(), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer())), 1000, '\x01', 'v1');
select throws_ok($$select public.signing_complete((select a from fx), pg_temp.signer(), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer())), 'typed', 'Ann Lee', (select id from copy1), sha256('signed'::bytea), null, null, now())$$,
  'SG003', null, 'a consent from before Send again does not sign (N5)');

-- ---------------------------------------------------------------- N2: an email whose outcome is not known

update signing_requests set sent_at = now() - interval '4 days';
create temp table m1 as
select (public.signing_message_begin((select a from fx), pg_temp.signer(), 'signing_request', 'Please sign', 'Hi') ->> 'message_id')::bigint as id;
select public.signing_message_finish((select a from fx), (select id from m1), null, 'OUTCOME_UNKNOWN');
select is((select status || '|' || error_code from messages where id = (select id from m1)), 'unknown|OUTCOME_UNKNOWN', 'a lost outcome leaves the message unknown');
select is((select string_agg(kind || ':' || (detail ->> 'code'), ',') from signing_events where signer_id = pg_temp.signer() and kind like 'email%'),
  'email_unknown:OUTCOME_UNKNOWN', '... with an email_unknown event on the signer (N2)');
select is((select user_id || '|' || text from notifications where engine_key = 'signing:' || (select request_id from signing_signers where id = pg_temp.signer()) || ':unknown:' || (select id from m1)),
  '11111111-1111-1111-1111-111111111111|We could not confirm the email to Ann Lee went out. Use Send again if they did not get it.',
  '... and an alert to the sender');
select ok(not exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer()), 'nothing is sent again after a lost outcome');
-- a manual Send again: its sent event is later than the lost message, so reminders go on
select pg_temp.as((select m from fx));
select public.signing_renew((select a from fx), (select request_id from signing_signers where id = pg_temp.signer()), now() + interval '30 days');
reset role;
-- (Task 85a: a held request email is tried again 15 minutes after the signer's latest link, so that link is 20 minutes old)
update signing_events set at = at - interval '20 minutes' where signer_id = pg_temp.signer() and kind = 'sent';
update messages set created_at = created_at - interval '21 minutes' where id = (select id from m1);
select ok(exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer()), 'a manual Send again resumes reminders');

-- a message a crash left sending for 15 minutes becomes unknown on the hourly sweep
create temp table m2 as
select (public.signing_message_begin((select a from fx), pg_temp.signer(), 'signing_request', 'Please sign', 'Hi') ->> 'message_id')::bigint as id;
select is(private.signing_stuck(), 0, 'a message still being sent is left alone');
update messages set created_at = now() - interval '16 minutes' where id = (select id from m2);
select is(private.signing_stuck(), 1, 'one left sending for 15 minutes is taken');
select is((select status || '|' || error_code || '|' || (select count(*) from signing_events e where e.signer_id = pg_temp.signer() and e.kind = 'email_unknown')
           from messages where id = (select id from m2)),
  'unknown|INTERRUPTED|2', '... as unknown, with its event');
select is((select schedule || ' ' || command from cron.job where jobname = 'signing-stuck'), '47 * * * * select private.signing_stuck()',
  'the sweep runs hourly');
select ok(not has_function_privilege('service_role', 'private.signing_stuck(int)', 'execute')
          and not has_function_privilege('authenticated', 'private.signing_unknown(bigint, text)', 'execute'),
  'no API role runs the sweep or writes an unknown outcome');
select is((select count(*) from audit_log where action like 'signing.%' and coalesce(after::text, '') ~* '(ann|lee|example)'), 0::bigint, 'audit rows hold ids only');

select * from finish();
rollback;
