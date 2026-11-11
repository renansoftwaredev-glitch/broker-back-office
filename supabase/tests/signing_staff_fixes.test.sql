begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(15);

-- Self-contained, as signing.test.sql: the delete runs only inside this file's transaction, and the rollback puts everything back.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task 84b fix round 1 (task-84b-review.md): I2 a signer's latest email outcome read in SQL (signing_email_states), a blocked email not
-- retried and a held one backed off; M1 the signed documents counted per client in SQL; M2 no reminder in a link's last day; M4 the alert
-- links to the request page; M5 the tamper audit names the member who found it.
-- M = owner, S0 = staff of no client. A: Ann (email). B: no contact, one signed request written as the superuser.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at) select id, v.n, now() - interval '1 day' from agencies cross join (values ('A'), ('B')) v (n);
insert into contacts (client_id, first_name, last_name, email) select id, 'Ann', 'Lee', 'ann@example.com' from clients where name = 'A';
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', id || '/' || gen_random_uuid() from clients;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b, (select id from contacts) as ann,
       (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'A') as ca,
       (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'B') as cb,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '66666666-6666-6666-6666-666666666666'::uuid as s0;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- send(n): a request of A to Ann (reminders every 3 days), its link issued as 'tok-<n>', sent 4 days ago
create function pg_temp.send(p_n int) returns bigint language plpgsql as $$
declare v_request bigint;
begin
  perform pg_temp.as((select m from fx));
  v_request := public.signing_create((select a from fx), (select ann from fx), null, 'Service agreement', 'upload', (select ca from fx), sha256('orig'::bytea), 1,
                                     now() + interval '30 days', 3, true);
  reset role;
  perform public.signing_issue_token((select a from fx), s.id, (select x.email from public.signing_signers x where x.id = (s.id)), sha256(convert_to('tok-' || p_n, 'UTF8')), now() + interval '30 days') from signing_signers s where s.request_id = v_request;
  update signing_requests set sent_at = now() - interval '4 days' where id = v_request;
  -- Task 85a: reminders count from the signer's latest link (its sent event), so that is 4 days old too
  update signing_events e set at = now() - interval '4 days' from signing_signers s where s.request_id = v_request and e.signer_id = s.id and e.kind = 'sent';
  return v_request;
end $$;
create function pg_temp.signer(p_n int) returns bigint language sql as $$
  select id from public.signing_signers where token_hash = sha256(convert_to('tok-' || p_n, 'UTF8'));
$$;
-- mail(n): the request email to signer n through the gate, and its provider's answer when it went
create function pg_temp.mail(p_n int) returns void language plpgsql as $$
declare v_message bigint;
begin
  v_message := (public.signing_message_begin((select a from fx), pg_temp.signer(p_n), 'signing_request', 'Please sign', 'Hi') ->> 'message_id')::bigint;
  if v_message is not null then
    perform public.signing_message_finish((select a from fx), v_message, 'p', null);
  end if;
end $$;
-- due(n): whether signer n is due now; the sweep's claims are put back afterwards, so each check sees the same state
create function pg_temp.due(p_n int) returns boolean language plpgsql as $$
declare
  v_due boolean;
  v_saved jsonb;
begin
  select jsonb_object_agg(id, jsonb_build_array(last_reminded_at, reminders_sent)) into v_saved from public.signing_signers;
  v_due := exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer(p_n));
  update public.signing_signers s
  set last_reminded_at = (v_saved -> s.id::text ->> 0)::timestamptz, reminders_sent = (v_saved -> s.id::text ->> 1)::int;
  return v_due;
end $$;

select pg_temp.send(n) from generate_series(1, 5) n;

-- ---------------------------------------------------------------- I2: the latest email outcome, in SQL

select pg_temp.mail(1);
-- 1100 later holds of a reminder: the request was still emailed
insert into signing_events (client_id, signer_id, kind, at, detail)
  select (select a from fx), pg_temp.signer(1), 'email_blocked', now() + make_interval(secs => n), '{"code": "CLOSED_DAY", "decision": "hold"}' from generate_series(1, 1100) n;
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Closed', current_date - 1, current_date + 1 from fx;
select pg_temp.mail(2);
delete from client_closed_days;
select pg_temp.as((select m from fx));
select is((select string_agg(request_id || ':' || emailed || ':' || coalesce(last_kind, '-') || ':' || coalesce(last_code, '-'), ',' order by request_id)
           from public.signing_email_states((select a from fx), array[(select request_id from signing_signers where id = pg_temp.signer(1)),
                                                                       (select request_id from signing_signers where id = pg_temp.signer(2)),
                                                                       (select request_id from signing_signers where id = pg_temp.signer(3))])),
  (select request_id from signing_signers where id = pg_temp.signer(1)) || ':true:email_blocked:CLOSED_DAY,'
  || (select request_id from signing_signers where id = pg_temp.signer(2)) || ':false:email_blocked:CLOSED_DAY,'
  || (select request_id from signing_signers where id = pg_temp.signer(3)) || ':false:-:-',
  'each request''s email outcome since its latest link, read in SQL whatever the number of events');
select pg_temp.as((select s0 from fx));
select is((select count(*) from public.signing_email_states((select a from fx), array[(select request_id from signing_signers where id = pg_temp.signer(1))])), 0::bigint,
  'a member who does not reach the client reads none');
reset role;
select is((select detail ->> 'decision' from signing_events where signer_id = pg_temp.signer(2) and kind = 'email_blocked'), 'hold', 'a held email records its decision');

-- ---------------------------------------------------------------- I2: a block is not retried; holds back off

insert into contact_dnd (client_id, contact_id, channel, source) select a, ann, 'email', 'manual' from fx;
select pg_temp.mail(3);
delete from contact_dnd;
select is((select (detail ->> 'code') || ':' || (detail ->> 'decision') from signing_events where signer_id = pg_temp.signer(3) and kind = 'email_blocked'), 'DND:block',
  'a blocked email records its decision');
select ok(not pg_temp.due(3), 'a blocked request email is not retried');
select ok(pg_temp.due(2), 'a held one is retried');
update signing_signers set last_reminded_at = now() - interval '2 hours' where id = pg_temp.signer(2);
insert into signing_events (client_id, signer_id, kind, detail)
  select (select a from fx), pg_temp.signer(2), 'email_blocked', '{"code": "CLOSED_DAY", "decision": "hold"}' from generate_series(1, 24);
select ok(not pg_temp.due(2), 'after 24 holds it is retried only daily');
update signing_signers set last_reminded_at = now() - interval '25 hours' where id = pg_temp.signer(2);
select ok(pg_temp.due(2), '... a day after the last try');

-- ---------------------------------------------------------------- M2: no reminder in a link's last day

select pg_temp.mail(4);
update signing_signers set expires_at = now() + interval '20 hours' where id = pg_temp.signer(4);
select ok(not pg_temp.due(4), 'no reminder when the link ends within a day');
update signing_signers set expires_at = now() + interval '3 days' where id = pg_temp.signer(4);
select ok(pg_temp.due(4), '... and one when it has longer');

-- ---------------------------------------------------------------- M4, M5

-- (Task 85a: a paper request kills the link, so signer 5 is kept by id first)
create temp table s5 as select id, request_id from signing_signers where id = pg_temp.signer(5);
select public.signing_paper_requested((select a from fx), (select id from s5), (select x.token_hash from public.signing_signers x where x.id = ((select id from s5))), null, null);
select is((select link from notifications where engine_key = 'signing:' || (select request_id from s5) || ':paper'),
  '/clients/' || (select a from fx) || '/documents/' || (select request_id from s5),
  'the alert opens the request page');
select ok(public.signing_event_note((select a from fx), (select id from s5), (select x.token_hash from public.signing_signers x where x.id = ((select id from s5))), 'tamper_detected', null, null, null, (select m from fx)), 'a tamper found by a member is noted');
select is((select actor_user_id from audit_log where action = 'signing.tamper_detected' and object_id = (select request_id from s5)::text),
  (select m from fx), '... and audited with that member');

-- ---------------------------------------------------------------- M1: signed documents counted in SQL

insert into signing_requests (client_id, title, source, original_document_id, original_sha256, page_count, status, signed_at, signed_document_id, signed_sha256)
  select b, 'Lease', 'upload', cb, sha256('o'::bytea), 1, 'signed', now(), cb, sha256('s'::bytea) from fx, generate_series(1, 3);
select pg_temp.as((select m from fx));
select is((select string_agg(client_id || ':' || signed, ',' order by client_id) from public.signed_document_counts()), (select b from fx) || ':3',
  'an owner reads each client''s signed documents as a count');
select pg_temp.as((select s0 from fx));
select is((select count(*) from public.signed_document_counts()), 0::bigint, 'a member reads only their clients'' counts');

select * from finish();
rollback;
