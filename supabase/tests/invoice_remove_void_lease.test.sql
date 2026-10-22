begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task C174 (C170, the C166 re-review's m-1): Remove and Void take the draft's lease through invoice_claim (the claim function the five send
-- paths use) before the provider is asked, and end it after. A Send that claims first makes them "being sent"; one that comes while they
-- hold it is "being sent" itself, and never sends a link to a page they voided. invoice_remove_draft refuses a live lease other than the
-- caller's own (p_lease). Fixtures (superuser; rolled back): client A with a contact and four Stripe drafts made at Stripe, not yet sent.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, timezone) select id, 'A', 'America/Chicago' from agencies;
insert into payment_settings (client_id) select id from clients;
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select id, 'Ana', 'ana@example.test' from clients;
set local engine.bulk = off;
insert into invoices (client_id, contact_id, provider, kind, status, total_cents, description, provider_tried_at, provider_invoice_id)
  select c.id, k.id, 'stripe', 'invoice', 'draft', 1000, v.what, now() - interval '1 hour', 'in_' || v.what
  from clients c join contacts k on k.client_id = c.id cross join (values ('sendvoid'), ('voidsend'), ('removesend'), ('other')) v (what);
create temp table fx as
  select (select id from clients) as a,
         (select id from invoices where description = 'sendvoid') as sendvoid, (select id from invoices where description = 'voidsend') as voidsend,
         (select id from invoices where description = 'removesend') as removesend, (select id from invoices where description = 'other') as other,
         now() - interval '1 hour' as tried, '11111111-1111-4111-8111-111111111111'::uuid as send_id;
create temp table took (what text, r jsonb);

select ok((select prosecdef from pg_proc where oid = 'public.invoice_remove_draft(bigint, bigint, uuid, timestamptz)'::regprocedure),
  'invoice_remove_draft runs as its owner');
select ok((select proconfig from pg_proc where oid = 'public.invoice_remove_draft(bigint, bigint, uuid, timestamptz)'::regprocedure) @> array['search_path=""'],
  'invoice_remove_draft has an empty search path');
select is(
  (select array_agg(r.rolname::text order by r.rolname::text) from pg_roles r
    where r.rolname in ('anon', 'authenticated', 'service_role') and has_function_privilege(r.rolname, 'public.invoice_remove_draft(bigint, bigint, uuid, timestamptz)', 'execute')),
  array['service_role'], 'invoice_remove_draft: the server only (its grants restated)');
select is((select count(*)::int from pg_proc where proname = 'invoice_remove_draft'), 1, 'one invoice_remove_draft, no overload');

-- ---------------------------------------------------------------- Send, then Void: the Void is being sent, nothing changes

insert into took select 'send first', public.invoice_claim((select a from fx), (select sendvoid from fx), 'stripe', (select tried from fx), (select send_id from fx));
select is((select r ->> 'taken' from took where what = 'send first'), 'true', 'a Send claims the draft');
insert into took select 'void second', public.invoice_claim((select a from fx), (select sendvoid from fx), 'stripe', (select tried from fx), null);
select is((select (r ->> 'taken', (r ->> 'until')::timestamptz) from took where what = 'void second'), ('false'::text, now() + interval '15 minutes'),
  'a Void while it is sent takes no lease: being sent, until the Send''s lease ends (before the provider is asked)');
select is((select claim_request_id from invoices where id = (select sendvoid from fx)), (select send_id from fx), 'the Send keeps its claim');
select throws_ok(format('select public.invoice_remove_draft(%s, %s, null, null)', (select a from fx), (select sendvoid from fx)), '22023',
  'This is being sent right now. Try again in a minute.', 'a Remove without the lease is refused under its lock');
select throws_ok(format('select public.invoice_remove_draft(%s, %s, null, %L)', (select a from fx), (select sendvoid from fx), now() + interval '14 minutes'),
  '22023', 'This is being sent right now. Try again in a minute.', 'and so is one naming a lease that is not the live one');

-- ---------------------------------------------------------------- Void, then Send: the Send is being sent, and finds a voided invoice after

insert into took select 'void first', public.invoice_claim((select a from fx), (select voidsend from fx), 'stripe', (select tried from fx), null);
select is((select (r ->> 'taken', r ->> 'fresh') from took where what = 'void first'), ('true'::text, 'false'::text),
  'a Void claims the draft made at Stripe, under its own tried time (nothing about it changes but the lease)');
insert into took select 'send second', public.invoice_claim((select a from fx), (select voidsend from fx), 'stripe', (select tried from fx), (select send_id from fx));
select is((select (r ->> 'taken', r ->> 'until') from took where what = 'send second'),
          ('false'::text, (select r ->> 'until' from took where what = 'void first')),
  'a Send while it is voided is being sent, until the Void''s lease ends');
select is(public.invoice_void((select a from fx), (select voidsend from fx), null), true, 'the Void voids it under its lease');
update invoices set claim_until = null where id = (select voidsend from fx) and claim_until = (select (r ->> 'until')::timestamptz from took where what = 'void first');
insert into took select 'send after', public.invoice_claim((select a from fx), (select voidsend from fx), 'stripe', (select tried from fx), (select send_id from fx));
select is((select r from took where what = 'send after'), '{"taken": false}'::jsonb, 'a Send after it is no claim (changed meanwhile): nothing goes');

-- ---------------------------------------------------------------- Remove, then Send: removed under its own lease

insert into took select 'remove first', public.invoice_claim((select a from fx), (select removesend from fx), 'stripe', (select tried from fx), null);
insert into took select 'send during remove', public.invoice_claim((select a from fx), (select removesend from fx), 'stripe', (select tried from fx), (select send_id from fx));
select is((select r ->> 'taken' from took where what = 'send during remove'), 'false', 'a Send while it is removed is being sent');
select is(public.invoice_remove_draft((select a from fx), (select removesend from fx), null, (select (r ->> 'until')::timestamptz from took where what = 'remove first')),
  true, 'the Remove removes it under its own lease');
select is((select count(*)::int from invoices where id = (select removesend from fx)), 0, 'and it is gone');

-- a lapsed lease is no one's: a Remove with no lease of its own removes the draft as before
update invoices set claim_until = now() - interval '1 second' where id = (select other from fx);
select is(public.invoice_remove_draft((select a from fx), (select other from fx), null), true, 'a draft whose lease lapsed is removed (p_lease left out)');

select * from finish();
rollback;
