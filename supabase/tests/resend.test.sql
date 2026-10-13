begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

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

-- The client's own Resend account (engine Task 58, EN139): public.resend_event applies one signed Resend event of one client (deduped on
-- the event id, forward only, a permanent bounce suppresses the address, a complaint revokes marketing email), and the send gate blocks
-- email to a suppressed address until the contact's address changes. Fixtures (superuser; rolled back at the end), clients back-dated
-- one day (EF10): client A with contacts kA and kB, client C with kC; one sent Resend email each (A: two, to kA and kB).
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, created_at) select a.id, v.c, now() - interval '1 day' from agencies a, (values ('A'), ('C')) v (c);
insert into contacts (client_id, first_name, email)
  select c.id, v.f, v.e from clients c
  join (values ('A', 'kA', 'ka@example.test'), ('A', 'kB', 'kb@example.test'), ('C', 'kC', 'kc@example.test')) v (n, f, e) on v.n = c.name;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body)
  select k.client_id, k.id, 'email', 'out', 'marketing', 'sent', 'resend', 'em-' || k.first_name, 'Hi', 'Hello' from contacts k;
create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from contacts where first_name = 'kA') as ka, (select id from contacts where first_name = 'kB') as kb;

create function pg_temp.msg(p_provider_id text) returns text language sql as $$
  select status || coalesce('/' || error_code, '') from public.messages where provider_id = p_provider_id;
$$;
create function pg_temp.gate(p_contact bigint, p_purpose text) returns text language sql as $$
  select coalesce(g ->> 'reason', g ->> 'decision') || coalesce('/' || (g ->> 'fallback'), '')
  from (select private.send_gate((select a from fx), p_contact, 'email', p_purpose, null, null, null, false, now()) as g) q;
$$;

-- ---------------------------------------------------------------- the event

select is(public.resend_event((select a from fx), 'msg_1', 'email.delivered', 'em-kA', 'ka@example.test', null), 'applied', 'a delivered event applies');
select is(pg_temp.msg('em-kA'), 'delivered', '… and the email is delivered');
select is(public.resend_event((select a from fx), 'msg_1', 'email.delivered', 'em-kA', 'ka@example.test', null), 'duplicate', 'the same event id again is a duplicate');
select is((select count(*) from private.automation_events e where e.source = 'resend' and e.external_id = 'msg_1'), 1::bigint,
  'one engine event per Resend event id, with the contact as its subject');
select is(public.resend_event((select a from fx), 'msg_2', 'email.bounced', 'em-kA', 'ka@example.test', 'Transient'), 'applied', 'a temporary bounce applies');
select is(pg_temp.msg('em-kA'), 'delivered', 'a temporary bounce after delivered changes nothing (forward only: delivered = undelivered)');
select is(public.resend_event((select a from fx), 'msg_3', 'email.bounced', 'em-kB', 'kb@example.test', 'Undetermined'), 'applied', 'an undetermined bounce applies');
select is(pg_temp.msg('em-kB'), 'undelivered/RESEND_BOUNCED_SOFT', 'a bounce that is not permanent: undelivered');
select is(pg_temp.gate((select kb from fx), 'transactional'), 'send', '… and nothing is blocked');
select is(public.resend_event((select a from fx), 'msg_4', 'email.bounced', 'em-kA', 'KA@Example.test ', 'Permanent'), 'applied', 'a permanent bounce applies');
select is(pg_temp.msg('em-kA'), 'failed/RESEND_BOUNCED', 'a permanent bounce fails the email, even after delivered');
select is(pg_temp.gate((select ka from fx), 'transactional'), 'EMAIL_BOUNCED/none', 'the gate blocks email to an address that bounced for good, whatever its case');
update contacts set email = 'ka.new@example.test' where first_name = 'kA';
select is(pg_temp.gate((select ka from fx), 'transactional'), 'send', 'a new address goes');
select is(public.resend_event((select a from fx), 'msg_5', 'email.delivered', 'em-kA', null, null), 'applied', 'a late delivered applies…');
select is(pg_temp.msg('em-kA'), 'failed/RESEND_BOUNCED', '… and never moves a failed email back');

select is(public.resend_event((select a from fx), 'msg_6', 'email.complained', 'em-kB', 'kb@example.test', null), 'applied', 'a complaint applies');
select is((select status || '/' || source || '/' || purpose from consents where contact_id = (select kb from fx) order by id desc limit 1), 'revoked/complaint/marketing',
  'a complaint records a revoked email marketing consent');
select is(pg_temp.gate((select kb from fx), 'marketing'), 'OPTED_OUT/none', 'the next marketing email is blocked');
select is(pg_temp.msg('em-kB'), 'undelivered/RESEND_COMPLAINED', 'the email says it was marked as spam');

-- ---------------------------------------------------------------- what writes nothing

select is(public.resend_event((select a from fx), 'msg_7', 'email.bounced', 'em-kC', 'kc@example.test', 'Permanent'), 'unknown',
  'another client''s email is unknown to this client');
select is(pg_temp.msg('em-kC'), 'sent', '… and stays as it was');
update clients set deleted_at = now() where name = 'C';
select is(public.resend_event((select c from fx), 'msg_8', 'email.bounced', 'em-kC', 'kc@example.test', 'Permanent'), 'deleted',
  'a client in Deleted: nothing is written (EN100)');
select throws_ok($$ select public.resend_event((select a from fx), 'bad id!', 'email.delivered', 'em-kA', null, null) $$, '22023', null,
  'an event id of another shape is refused');

select ok(has_function_privilege('service_role', 'public.resend_event(bigint,text,text,text,text,text)', 'execute')
          and not has_function_privilege('authenticated', 'public.resend_event(bigint,text,text,text,text,text)', 'execute')
          and not has_function_privilege('anon', 'public.resend_event(bigint,text,text,text,text,text)', 'execute')
          and (select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner) = 'postgres' from pg_proc
               where oid = 'public.resend_event(bigint,text,text,text,text,text)'::regprocedure)
          and not has_table_privilege('service_role', 'private.email_suppressions', 'select')
          and not has_function_privilege('service_role', 'private.email_hash(text)', 'execute'),
  'resend_event: the service role only, a postgres-owned definer with an empty search_path; the suppressions are closed to every API role');

select * from finish();
rollback;
