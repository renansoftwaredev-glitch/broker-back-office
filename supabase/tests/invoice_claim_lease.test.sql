begin;
create extension if not exists pgtap with schema extensions;
select plan(42);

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

-- Task C166 (Ruling EN343, option A; the C164 review's design points 2 and 3): a send's claim on a draft carries a lease
-- (invoices.claim_until), taken in the same guarded update as the claim on the database's clock. A draft another send holds a live lease
-- on is "being sent" (its lease end is answered); a lapsed lease is taken again under the same claim (the provider's keys and the
-- message's request id stay), except a Manual invoice or an estimate with no message for its request id and no payments made from it,
-- which is let go to the new send as a fresh claim. Fixtures (superuser; rolled back): client A with a contact; client B.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, timezone) select id, v.n, 'America/Chicago' from agencies cross join (values ('A'), ('B')) v (n);
insert into payment_settings (client_id) select id from clients;
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select id, 'Ana', 'ana@example.test' from clients where name = 'A';
set local engine.bulk = off;
insert into invoices (client_id, contact_id, provider, kind, status, total_cents, description)
  select c.id, k.id, v.provider, v.kind, v.status, 1000, v.what from clients c join contacts k on k.client_id = c.id
  cross join (values ('stripe', 'invoice', 'draft', 'stripe'), ('manual', 'invoice', 'draft', 'manual'), ('manual', 'invoice', 'draft', 'manual sent'),
                     ('manual', 'invoice', 'draft', 'manual failed'), ('stripe', 'invoice', 'draft', 'stripe failed'),
                     ('manual', 'invoice', 'draft', 'split'), ('stripe', 'estimate', 'draft', 'estimate'),
                     ('manual', 'invoice', 'open', 'open')) v (provider, kind, status, what);
create temp table fx as
  select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
         (select id from contacts) as ana,
         (select id from invoices where description = 'stripe') as stripe, (select id from invoices where description = 'manual') as manual,
         (select id from invoices where description = 'manual sent') as sent, (select id from invoices where description = 'manual failed') as failed,
         (select id from invoices where description = 'stripe failed') as sfailed,
         (select id from invoices where description = 'split') as split, (select id from invoices where description = 'estimate') as estimate,
         (select id from invoices where description = 'open') as open,
         '11111111-1111-4111-8111-111111111111'::uuid as r1, '22222222-2222-4222-8222-222222222222'::uuid as r2;
create temp table took (what text, r jsonb);

-- ---------------------------------------------------------------- the columns and the function

select has_column('public', 'invoices', 'claim_until', 'invoices have a lease end');
select has_column('public', 'invoices', 'claim_request_id', 'invoices keep the request id of the message their claim sends');
select ok((select prosecdef from pg_proc where oid = 'public.invoice_claim(bigint, bigint, text, timestamptz, uuid)'::regprocedure),
  'invoice_claim runs as its owner');
select ok((select proconfig from pg_proc where oid = 'public.invoice_claim(bigint, bigint, text, timestamptz, uuid)'::regprocedure) @> array['search_path=""'],
  'invoice_claim has an empty search path');
select ok(not has_function_privilege('anon', 'public.invoice_claim(bigint, bigint, text, timestamptz, uuid)', 'execute'), 'anon cannot claim');
select ok(not has_function_privilege('authenticated', 'public.invoice_claim(bigint, bigint, text, timestamptz, uuid)', 'execute'), 'members cannot claim directly');
select ok(has_function_privilege('service_role', 'public.invoice_claim(bigint, bigint, text, timestamptz, uuid)', 'execute'), 'the server claims');
select is((select count(*) from pg_proc where proname = 'invoice_claim'), 1::bigint, 'one invoice_claim (no overloads)');

select throws_ok(format('update public.invoices set claim_until = now() where id = %s', (select open from fx)), '23514', null,
  'a lease only sits on a claim (review m5)');

-- ---------------------------------------------------------------- a fresh claim: the claim and the lease in one update, database clock

insert into took select 'fresh', public.invoice_claim((select a from fx), (select stripe from fx), 'stripe', null, (select r1 from fx));
select is((select r ->> 'taken' from took where what = 'fresh'), 'true', 'a draft not yet tried is claimed');
select is((select r ->> 'fresh' from took where what = 'fresh'), 'true', 'as a fresh claim');
select is((select (provider_tried_at, claim_until, claim_request_id) from invoices where id = (select stripe from fx)),
          (now(), now() + interval '15 minutes', (select r1 from fx)),
  'tried at and leased to the database''s now, plus 15 minutes, for the request id that claimed it');
select is(((select r ->> 'until' from took where what = 'fresh'))::timestamptz, now() + interval '15 minutes', 'the lease end is answered');

-- ---------------------------------------------------------------- a live lease: being sent, nothing changes

insert into took select 'busy', public.invoice_claim((select a from fx), (select stripe from fx), 'stripe', now(), (select r2 from fx));
select is((select r ->> 'taken' from took where what = 'busy'), 'false', 'a second send under the same claim is refused while the lease lives');
select is(((select r ->> 'until' from took where what = 'busy'))::timestamptz, now() + interval '15 minutes', 'and is told when the lease ends');
select is((select r ->> 'request_id' from took where what = 'busy'), (select r1 from fx)::text, 'and whose send holds it (review m3)');
insert into took select 'busy fresh', public.invoice_claim((select a from fx), (select stripe from fx), 'stripe', null, (select r2 from fx));
select is((select r ->> 'until' from took where what = 'busy fresh'), (select r ->> 'until' from took where what = 'busy'),
  'a send that read the draft before the claim is told it is being sent too');
select is((select claim_request_id from invoices where id = (select stripe from fx)), (select r1 from fx), 'the first send keeps its claim');

-- ---------------------------------------------------------------- a lapsed lease: taken again under the same claim

update invoices set provider_tried_at = now() - interval '1 hour', claim_until = now() - interval '1 second' where id = (select stripe from fx);
insert into took select 'lapsed', public.invoice_claim((select a from fx), (select stripe from fx), 'stripe', now() - interval '1 hour', (select r2 from fx));
select is((select (r ->> 'taken', r ->> 'fresh') from took where what = 'lapsed'), ('true'::text, 'false'::text), 'a lapsed lease is taken again, not fresh');
select is((select (provider_tried_at, claim_until, claim_request_id) from invoices where id = (select stripe from fx)),
          (now() - interval '1 hour', now() + interval '15 minutes', (select r1 from fx)),
  'the tried time (the provider''s keys) and the first send''s request id stay; the lease is new');
insert into took select 'changed', public.invoice_claim((select a from fx), (select stripe from fx), 'stripe', now() - interval '2 hours', (select r2 from fx));
select is((select r ->> 'until' from took where what = 'changed')::timestamptz, now() + interval '15 minutes',
  'a send that read another claim''s time is told it is being sent while that lease lives');
update invoices set claim_until = null where id = (select stripe from fx);
insert into took select 'changed free', public.invoice_claim((select a from fx), (select stripe from fx), 'stripe', now() - interval '2 hours', (select r2 from fx));
select is((select r from took where what = 'changed free'), '{"taken": false}'::jsonb, 'and changed meanwhile once no lease lives');

-- ---------------------------------------------------------------- Manual and estimates: let go only when no message went for the claim

update invoices set provider_tried_at = now() - interval '1 hour', claim_until = now() - interval '1 second', claim_request_id = (select r1 from fx)
 where id in ((select manual from fx), (select sent from fx), (select failed from fx), (select sfailed from fx), (select split from fx), (select estimate from fx));
insert into messages (client_id, contact_id, channel, direction, purpose, status, body, request_id)
  select a, ana, 'email', 'out', 'transactional', 'sent', 'Hi', r1 from fx;
update invoices set claim_request_id = '33333333-3333-4333-8333-333333333333' where id = (select manual from fx);
update invoices set claim_request_id = '44444444-4444-4444-8444-444444444444' where id in ((select failed from fx), (select sfailed from fx));
insert into messages (client_id, contact_id, channel, direction, purpose, status, body, request_id)
  select a, ana, 'email', 'out', 'transactional', 'failed', 'Hi', '44444444-4444-4444-8444-444444444444' from fx;
update invoices set claim_request_id = '55555555-5555-4555-8555-555555555555' where id in ((select split from fx), (select estimate from fx));
insert into invoices (client_id, contact_id, provider, kind, status, total_cents, description, installment_of, installment_seq)
  select a, ana, 'manual', 'invoice', 'draft', 500, 'part', split, 1 from fx;

insert into took select 'manual', public.invoice_claim((select a from fx), (select manual from fx), 'manual', now() - interval '1 hour', (select r2 from fx));
select is((select (r ->> 'taken', r ->> 'fresh') from took where what = 'manual'), ('true'::text, 'true'::text), 'a lapsed Manual claim with no message is let go');
select is((select (provider_tried_at, claim_request_id) from invoices where id = (select manual from fx)), (now(), (select r2 from fx)),
  'to the new send, as its own fresh claim (its refusal can let the draft go)');
insert into took select 'sent', public.invoice_claim((select a from fx), (select sent from fx), 'manual', now() - interval '1 hour', (select r2 from fx));
select is((select (r ->> 'fresh', r ->> 'request_id') from took where what = 'sent'), ('false'::text, (select r1 from fx)::text),
  'one whose message exists is kept, and its message''s request id is used again');
insert into took select 'failed', public.invoice_claim((select a from fx), (select failed from fx), 'manual', now() - interval '1 hour', (select r2 from fx));
select is((select (r ->> 'fresh', r ->> 'request_id') from took where what = 'failed'), ('true'::text, (select r2 from fx)::text),
  'one whose only message failed is let go (nothing may have gone; review m2)');
insert into took select 'stripe failed', public.invoice_claim((select a from fx), (select sfailed from fx), 'stripe', now() - interval '1 hour', (select r2 from fx));
select is((select (r ->> 'fresh', r ->> 'request_id') from took where what = 'stripe failed'), ('false'::text, (select r2 from fx)::text),
  'a Stripe one whose message failed is kept (Stripe may hold it) and sends under the new request id (the failed one never sends)');
insert into took select 'split', public.invoice_claim((select a from fx), (select split from fx), 'manual', now() - interval '1 hour', (select r2 from fx));
select is((select (r ->> 'fresh', r ->> 'request_id') from took where what = 'split'), ('false'::text, '55555555-5555-4555-8555-555555555555'::text),
  'one whose payments were made is kept');
insert into took select 'estimate', public.invoice_claim((select a from fx), (select estimate from fx), 'stripe', now() - interval '1 hour', (select r2 from fx));
select is((select r ->> 'fresh' from took where what = 'estimate'), 'true', 'an estimate (it never reaches a provider) with no message is let go');
update invoices set claim_until = now() - interval '1 second', claim_request_id = null where id = (select manual from fx);
insert into took select 'no id', public.invoice_claim((select a from fx), (select manual from fx), 'manual', now(), null);
select is((select (r ->> 'fresh', r ->> 'request_id') from took where what = 'no id'), ('true'::text, null::text), 'a Mark as sent (no message) is let go too');

-- ---------------------------------------------------------------- review m4: Remove refuses a draft under a live lease

select throws_ok(format('select public.invoice_remove_draft(%s, %s, null)', (select a from fx), (select manual from fx)), '22023',
  'This is being sent right now. Try again in a minute.', 'a draft a send holds is not removed');
update invoices set claim_until = now() - interval '1 second' where id = (select manual from fx);
select is(public.invoice_remove_draft((select a from fx), (select manual from fx), null), true, 'once its lease lapsed it is removed');

-- ---------------------------------------------------------------- fix round 2 (re-review I-1): the engine waits for its own lease

select ok((select prosecdef from pg_proc where oid = 'public.invoice_send_wait(bigint, bigint, timestamptz)'::regprocedure), 'invoice_send_wait runs as its owner');
select ok((select proconfig from pg_proc where oid = 'public.invoice_send_wait(bigint, bigint, timestamptz)'::regprocedure) @> array['search_path=""'],
  'invoice_send_wait has an empty search path');
select ok(not has_function_privilege('anon', 'public.invoice_send_wait(bigint, bigint, timestamptz)', 'execute'), 'anon cannot make a send wait');
select ok(not has_function_privilege('authenticated', 'public.invoice_send_wait(bigint, bigint, timestamptz)', 'execute'), 'members cannot make a send wait');
select ok(has_function_privilege('service_role', 'public.invoice_send_wait(bigint, bigint, timestamptz)', 'execute'), 'the engine makes a send wait');
insert into private.invoice_send_queue (invoice_id, client_id, tries, lease_until) select stripe, a, 2, now() from fx;
select is(public.invoice_send_wait((select a from fx), (select stripe from fx), now() + interval '15 minutes'), 1, 'the wait gives the claim''s try back');
select is((select lease_until from private.invoice_send_queue where invoice_id = (select stripe from fx)), now() + interval '15 minutes',
  'and waits until the lease''s end');

-- ---------------------------------------------------------------- nothing else is claimed

insert into took select 'open', public.invoice_claim((select a from fx), (select open from fx), 'manual', null, (select r2 from fx));
select is((select r from took where what = 'open'), '{"taken": false}'::jsonb, 'an open invoice is not claimed');
insert into took select 'other', public.invoice_claim((select b from fx), (select stripe from fx), 'stripe', null, (select r2 from fx));
select is((select r from took where what = 'other'), '{"taken": false}'::jsonb, 'another client''s draft is neither claimed nor described');
select is((select provider_tried_at from invoices where id = (select open from fx)), null, 'and the open one is unchanged');

select * from finish();
rollback;
