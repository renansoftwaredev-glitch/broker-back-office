begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(44);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-A0 (funding spec §5.2 h, G5, §5.6; ruling EN881): the four F-2 client messages follow their rows of the table.
--  * renewal_ready and growth_steps (class offer, marketing): a won or lost business funding deal, the deal's contact with email marketing
--    consent, no link; refused on an open deal, on personal funding and without the consent. F2-F (C569): renewal_ready only once the
--    renewal is due (funding_f2_renewals.test.sql has the cases), so the Won deal's balance is confirmed and the Lost deal is refused.
--  * owner_sign_ready: the owner in p_values.contact_id (another contact of the deal's company with 20% or more) is the message's contact,
--    on that owner's open link with an application request; contact_id is not stored.
--  * fee_agreement_ready: the deal's contact, on the open link with an open fee_terms request, else FN010.
--  * The offer class is never texted (the gate's text list), the demo guard blocks every new template, and no member queues an offer email.
-- Fixtures (superuser; rolled back): client A (funding, an internal plan: the lender hub) with staff S; client D, the same, a demo prospect's.
-- Company Co: Dana (the applicant, email marketing consent granted), Luis (40%), Kim (10%), Lia (30%, no link); Out (50%) of another company.
-- Business funding deals of Dana: Open (Dana's link asks the fee agreement; Luis's link asks his signature), Bare (open, Dana's link asks
-- a document only), Won, Lost; Pat's Won deal (no marketing consent); personal funding deals of Dana: POpen, PWon.
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, timezone) select id, v.n, 'funding', 'America/Chicago' from agencies, (values ('A'), ('D')) v (n);
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Comfort Air', 'hvac' from clients where name = 'D';
insert into messaging_settings (client_id, sms_provider, email_provider) select id, 'ghl', 'gmail' from clients;
insert into pipelines (client_id, key, name) select c.id, v.k, v.n from clients c, (values ('business_funding', 'Business funding'), ('personal_funding', 'Personal funding')) v (k, n);
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.p, v.k from pipelines p, (values ('open', 10), ('won', 20), ('lost', 30)) v (k, p);
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select id, 'fee_terms', 'Fee agreement 2026', 'Our fee.', sha256(convert_to('Our fee.', 'UTF8')), '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients where name = 'A' $$;
create function pg_temp.k(p_name text) returns bigint language sql stable as $$ select id from public.contacts where first_name = p_name $$;
create function pg_temp.deal_id(p_deal text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_deal $$;
create function pg_temp.link(p_deal text, p_contact text) returns bigint language sql stable as $$
  select l.id from public.document_links l where l.opportunity_id = pg_temp.deal_id(p_deal) and l.contact_id = pg_temp.k(p_contact)
$$;

insert into companies (client_id, name) select pg_temp.a(), v.n from (values ('Co'), ('Other')) v (n);
insert into contacts (client_id, company_id, first_name, email, phone, custom)
  select pg_temp.a(), (select id from companies where name = v.co), v.n, lower(v.n) || '@example.test', '+16105550' || v.p, v.custom::jsonb
  from (values ('Dana', 'Co', '100', '{}'), ('Luis', 'Co', '101', '{"ownership_percent": 40}'), ('Kim', 'Co', '102', '{"ownership_percent": 10}'),
               ('Lia', 'Co', '103', '{"ownership_percent": 30}'), ('Out', 'Other', '104', '{"ownership_percent": 50}'), ('Pat', 'Co', '105', '{}')) v (n, co, p, custom);
insert into contacts (client_id, first_name, email, phone) select id, 'Demo', 'demo@example.test', '+16105550199' from clients where name = 'D';
insert into consents (client_id, contact_id, channel, purpose, status) values
  (pg_temp.a(), pg_temp.k('Dana'), 'email', 'marketing', 'granted'), (pg_temp.a(), pg_temp.k('Dana'), 'sms', 'transactional', 'granted'),
  (pg_temp.a(), pg_temp.k('Pat'), 'email', 'transactional', 'granted');
select set_config('trifecta.marking_funded', 'on', true); -- the won deals are inserted won (CR024's switch, as Mark funded sets it)
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name, status)
  select pg_temp.a(), s.pipeline_id, s.id, pg_temp.k(v.who), (select id from companies where name = 'Co'), v.n, v.st
  from (values ('Open', 'business_funding', 'open', 'Dana'), ('Bare', 'business_funding', 'open', 'Dana'), ('Won', 'business_funding', 'won', 'Dana'),
               ('Lost', 'business_funding', 'lost', 'Dana'), ('PatWon', 'business_funding', 'won', 'Pat'), ('POpen', 'personal_funding', 'open', 'Dana'),
               ('PWon', 'personal_funding', 'won', 'Dana')) v (n, pipe, st, who)
  join pipelines p on p.client_id = pg_temp.a() and p.key = v.pipe
  join pipeline_stages s on s.pipeline_id = p.id and s.key = v.st;
select set_config('trifecta.marking_funded', '', true);
-- F2-F (C569): the Won deal was funded 100 days ago and Harbor confirmed its balance today, 61% paid down, so its renewal is due
update opportunities set custom = jsonb_build_object('funded_on', to_char((now() at time zone 'America/Chicago')::date - 100, 'YYYY-MM-DD')) where name = 'Won';
insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, payback_cents, payment_cents, payment_every, source, as_of)
  select client_id, id, 'Harbor', 3159000, 8100000, 60000, 'daily', 'funded_here', (now() at time zone 'America/Chicago')::date from opportunities where name = 'Won';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  select pg_temp.a(), pg_temp.k(v.who), pg_temp.deal_id(v.deal), sha256(convert_to('f2a0-' || v.deal || v.who, 'UTF8')), now() + interval '14 days', now()
  from (values ('Open', 'Dana'), ('Open', 'Luis'), ('Bare', 'Dana'), ('POpen', 'Dana')) v (deal, who);
insert into document_requests (client_id, link_id, kind, position, authorization_kind, text_id, scope)
  select pg_temp.a(), pg_temp.link(v.deal, 'Dana'), 'authorization', 1, 'fee_terms', (select id from authorization_texts), '{"fee_bp": 1000, "fee_basis": "funded_amount"}'
  from (values ('Open'), ('POpen')) v (deal);
insert into document_requests (client_id, link_id, kind, position) values (pg_temp.a(), pg_temp.link('Open', 'Luis'), 'application', 1);
insert into document_requests (client_id, link_id, kind, position, title, class, item_key)
  values (pg_temp.a(), pg_temp.link('Bare', 'Dana'), 'document', 1, 'A voided business check', 'business_document', 'voided_check');

create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create temp table messages (name text primary key, id bigint);
grant select, insert on messages to authenticated, service_role;
create function pg_temp.approve(p_name text, p_deal text, p_template text, p_values jsonb default '{}') returns void language sql as $$
  insert into messages select p_name, public.client_message_approve(pg_temp.deal_id(p_deal), p_template, p_values, '{}', false)
$$;
-- the queued row as "template:class:contact:link:fallback title:values"
create function pg_temp.queued(p_name text) returns text language sql stable as $$
  select m.template || ':' || m.content_class || ':' || k.first_name || ':' || coalesce(m.link_id::text, 'no link') || ':' || m.fallback_title || ':' || m."values"::text
  from public.client_messages m join public.contacts k on k.id = m.contact_id where m.id = (select id from messages where name = p_name)
$$;
-- Fix round 1 (EN882, C1): what the send reads for the message (client_message_items, service role): its items' statuses
create function pg_temp.items(p_name text) returns text language sql as $$
  select string_agg(coalesce(i ->> 'item_key', '-') || ':' || (i ->> 'status'), ',' order by n)
  from jsonb_array_elements(public.client_message_items(pg_temp.a(), (select id from messages where name = p_name)) -> 'items') with ordinality x (i, n)
$$;
-- the gate as message_begin calls it for a client message (superuser: it is private): the template key, its class and purpose
create function pg_temp.gate(p_client bigint, p_contact bigint, p_channel text, p_purpose text, p_class text, p_template text) returns jsonb language sql as $$
  select private.send_gate(p_client, p_contact, p_channel, p_purpose, null, null, p_class, true, '2026-11-16 17:00Z', null, p_template)
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

select is((select (p.prosecdef, p.proconfig @> array['search_path=""'], has_function_privilege('anon', p.oid, 'execute'),
                   has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute'))::text
           from pg_proc p where p.oid = 'public.client_message_approve(bigint, text, jsonb, text[], boolean)'::regprocedure),
  '(t,t,f,t,f)', 'client_message_approve: members only, definer, empty search path');

-- ---------------------------------------------------------------- renewal_ready and growth_steps

select pg_temp.as_s();
select lives_ok($$select pg_temp.approve('renewal won', 'Won', 'renewal_ready')$$, 'renewal_ready is accepted on a won business funding deal');
-- F2-F (C569): a renewal email only once the renewal is due, so never on a lost file
select throws_ok($$select pg_temp.approve('renewal lost', 'Lost', 'renewal_ready')$$, '22023', 'A renewal email goes only on a funded file.', '... and refused on a lost one (C569)');
select lives_ok($$select pg_temp.approve('growth lost', 'Lost', 'growth_steps', '{"steps": "Reaches 12 months in business on Mar 1, 2027", "when": "Mar 1, 2027"}')$$,
  'growth_steps is accepted on a lost business funding deal');
select lives_ok($$select pg_temp.approve('growth won', 'Won', 'growth_steps', '{"steps": "Pays down to 1 advance or none", "when": "Mar 1, 2027"}')$$,
  '... and on a won one');
-- fix round 1 (EN882, M6): one offer email of each kind waits per deal
select throws_ok($$select pg_temp.approve('renewal won again', 'Won', 'renewal_ready')$$, '23505', null, 'a second renewal email while one waits on the deal is refused');
select throws_ok($$select pg_temp.approve('growth won again', 'Won', 'growth_steps', '{"steps": "A step", "when": "Mar 1, 2027"}')$$, '23505', null,
  '... and a second growth email');
reset role;
select is(pg_temp.queued('renewal won'), 'renewal_ready:offer:Dana:no link:Call Dana about a renewal:{}',
  'renewal_ready: class offer, to the deal''s contact, no link, its own fallback title');
select is(pg_temp.queued('growth lost'),
  'growth_steps:offer:Dana:no link:Call Dana about the growth steps:{"when": "Mar 1, 2027", "steps": "Reaches 12 months in business on Mar 1, 2027"}',
  'growth_steps: class offer, no link, its own fallback title, the steps and the day stored as typed values');
select is((select approval || ':' || (approved_at is not null)::text from client_messages where id = (select id from messages where name = 'renewal won')),
  'person:true', '... approved by a person');
select pg_temp.as_s();
select throws_ok($$select pg_temp.approve('renewal open', 'Open', 'renewal_ready')$$, '22023', 'This email goes only on a won or lost deal.',
  'renewal_ready is refused on an open deal');
select throws_ok($$select pg_temp.approve('growth open', 'Open', 'growth_steps', '{"steps": "A step", "when": "Mar 1, 2027"}')$$, '22023',
  'This email goes only on a won or lost deal.', '... and so is growth_steps');
select throws_ok($$select pg_temp.approve('renewal personal', 'PWon', 'renewal_ready')$$, '22023', 'This message is for business funding deals only.',
  'renewal_ready is refused on a won personal funding deal');
select throws_ok($$select pg_temp.approve('growth personal', 'PWon', 'growth_steps', '{"steps": "A step", "when": "Mar 1, 2027"}')$$, '22023',
  'This message is for business funding deals only.', '... and so is growth_steps');
select throws_ok($$select pg_temp.approve('renewal pat', 'PatWon', 'renewal_ready')$$, '22023', 'Pat has not agreed to emails about other funding. Call instead.',
  'renewal_ready is refused without the contact''s email marketing consent (a transactional consent does not count)');
select throws_ok($$select pg_temp.approve('growth pat', 'PatWon', 'growth_steps', '{"steps": "A step", "when": "Mar 1, 2027"}')$$, '22023',
  'Pat has not agreed to emails about other funding. Call instead.', '... and so is growth_steps');
reset role;
insert into consents (client_id, contact_id, channel, purpose, status, captured_at) values (pg_temp.a(), pg_temp.k('Dana'), 'email', 'marketing', 'revoked', now() + interval '1 second');
select pg_temp.as_s();
select throws_ok($$select pg_temp.approve('renewal revoked', 'Won', 'renewal_ready')$$, '22023', 'Dana has not agreed to emails about other funding. Call instead.',
  '... and once the newest consent is a revoke');
select throws_ok($$select public.client_message_approve(pg_temp.deal_id('Won'), 'status_update', '{}', '{}', false)$$, '22023',
  'This deal is closed: nothing more goes to the client.', 'every other template keeps the closed-deal refusal');
select throws_ok($$select public.client_message_approve(pg_temp.deal_id('Lost'), 'renewal_ready', '{}', '{}', true)$$, '22023',
  'Reminders go only with documents, a lender''s item or the application.', 'an offer email goes once, with no reminders');
reset role;

-- ---------------------------------------------------------------- owner_sign_ready

select pg_temp.as_s();
select lives_ok($$select pg_temp.approve('owner luis', 'Open', 'owner_sign_ready', format('{"contact_id": %s}', pg_temp.k('Luis'))::jsonb)$$,
  'owner_sign_ready is accepted for an owner of the deal''s company with 20% or more');
reset role;
select is(pg_temp.queued('owner luis'), format('owner_sign_ready:document:Luis:%s:Ask Luis to sign the application:{}', pg_temp.link('Open', 'Luis')),
  '... the queued row''s contact is the owner, on his own link that asks his signature, with no contact_id stored');
set local role service_role;
select is(pg_temp.items('owner luis'), '-:needed', '... and the send reads his open application request, so it goes (C1: never NOTHING_ASKED)');
reset role;
select pg_temp.as_s();
select throws_ok(format($$select pg_temp.approve('owner kim', 'Open', 'owner_sign_ready', '{"contact_id": %s}')$$, pg_temp.k('Kim')), '22023',
  'Only owners with 20% or more are asked.', 'an owner under 20% is refused');
select throws_ok(format($$select pg_temp.approve('owner dana', 'Open', 'owner_sign_ready', '{"contact_id": %s}')$$, pg_temp.k('Dana')), '22023',
  'Only owners with 20% or more are asked.', '... and the deal''s own contact');
select throws_ok(format($$select pg_temp.approve('owner out', 'Open', 'owner_sign_ready', '{"contact_id": %s}')$$, pg_temp.k('Out')), '22023',
  'Only owners with 20% or more are asked.', '... and an owner of another company');
select throws_ok($$select pg_temp.approve('owner none', 'Open', 'owner_sign_ready', '{"contact_id": "Luis"}')$$, '22023',
  'Only owners with 20% or more are asked.', '... and a contact_id that is no id');
select throws_ok(format($$select pg_temp.approve('owner lia', 'Open', 'owner_sign_ready', '{"contact_id": %s}')$$, pg_temp.k('Lia')), 'FN010',
  'No open link of this deal asks Lia to sign the application. Press Ask Lia again.', 'an owner with no open link asking her signature is refused (FN010)');
select throws_ok(format($$select pg_temp.approve('owner won', 'Won', 'owner_sign_ready', '{"contact_id": %s}')$$, pg_temp.k('Luis')), '22023',
  'This deal is closed: nothing more goes to the client.', '... and a closed deal is refused');
reset role;

-- ---------------------------------------------------------------- fee_agreement_ready

select pg_temp.as_s();
select lives_ok($$select pg_temp.approve('fee open', 'Open', 'fee_agreement_ready')$$, 'fee_agreement_ready is accepted on the link that asks the fee agreement');
reset role;
select is(pg_temp.queued('fee open'), format('fee_agreement_ready:document:Dana:%s:Send Dana the fee agreement:{}', pg_temp.link('Open', 'Dana')),
  '... to the deal''s contact, on that link, with its own fallback title');
set local role service_role;
select is(pg_temp.items('fee open'), '-:needed', '... and the send reads the open fee agreement request, so it goes (C1: never NOTHING_ASKED)');
reset role;
select pg_temp.as_s();
select throws_ok($$select pg_temp.approve('fee bare', 'Bare', 'fee_agreement_ready')$$, 'FN010',
  'No open link of this deal asks for the fee agreement. Press Ask Dana again.', 'fee_agreement_ready is refused without a link holding the request (FN010)');
select throws_ok($$select pg_temp.approve('fee personal', 'POpen', 'fee_agreement_ready')$$, '22023', 'This message is for business funding deals only.',
  '... and on a personal funding deal');
reset role;
update document_requests set status = 'done' where link_id = pg_temp.link('Open', 'Dana');
select pg_temp.as_s();
select throws_ok($$select pg_temp.approve('fee done', 'Open', 'fee_agreement_ready')$$, 'FN010',
  'No open link of this deal asks for the fee agreement. Press Ask Dana again.', '... and once the fee agreement is signed (the request done)');
reset role;

-- ---------------------------------------------------------------- the table

select throws_ok(format($$insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at)
                          values (%s, %s, 'renewal_ready', 'offer', 'Call Dana about a renewal', now())$$, pg_temp.a(), pg_temp.k('Dana')),
  '23514', null, 'an offer email row needs a person''s approval');
-- fix round 1 (EN882, M1): the class offer is the two offer emails' own, and theirs only, approved by a person
select throws_ok(format($$insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at)
                          values (%s, %s, 'status_update', 'offer', 'Send the client: An update on your file', now())$$, pg_temp.a(), pg_temp.k('Dana')),
  '23514', null, 'status_update with class offer is refused');
select throws_ok(format($$insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at, approved_at)
                          values (%s, %s, 'renewal_ready', 'status', 'Call Dana about a renewal', now(), now())$$, pg_temp.a(), pg_temp.k('Dana')),
  '23514', null, '... and an offer email of another class');
select throws_ok(format($$insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at, approved_at, approval)
                          values (%s, %s, 'growth_steps', 'offer', 'Call Dana about the growth steps', now(), now(), 'system')$$, pg_temp.a(), pg_temp.k('Dana')),
  '23514', null, '... and one that is not a person''s approval');
select pg_temp.as_s();
select throws_ok(format($$select public.client_message_queue(%s, %s, %s, 'growth_steps', 'offer', '{"steps": "A step", "when": "Mar 1, 2027"}', 'Call Dana', now(), null)$$,
                        pg_temp.a(), pg_temp.k('Dana'), pg_temp.deal_id('Lost')),
  '23514', null, '... so no member queues one past the Send dialog');
reset role;
select is((select count(*)::int from client_messages where content_class = 'offer'), 3, 'the class offer is allowed (the three approved above; F2-F: no renewal email on the lost file)');

-- ---------------------------------------------------------------- the send gate: never a text, and the demo guard

select is((select string_agg(t || ':' || (pg_temp.gate(pg_temp.a(), pg_temp.k('Dana'), 'sms', p, c, t) - 'first_sms')::text, ' | ' order by t)
           from (values ('growth_steps', 'marketing', 'offer'), ('renewal_ready', 'marketing', 'offer')) v (t, p, c)),
  'growth_steps:{"reason": "SMS_CONTENT_CLASS", "decision": "block", "fallback": "email"} | renewal_ready:{"reason": "SMS_CONTENT_CLASS", "decision": "block", "fallback": "email"}',
  'an offer email is never texted: the gate''s text list holds no offer class, and the email is offered instead');
select is((select string_agg(t || ':' || (pg_temp.gate(pg_temp.a(), pg_temp.k('Dana'), 'sms', 'transactional', 'status', t) ->> 'reason'), ' | ' order by t)
           from unnest(array['fee_agreement_ready', 'growth_steps', 'owner_sign_ready', 'renewal_ready']) t),
  'fee_agreement_ready:FUNDING_TEXT_NOT_ALLOWED | growth_steps:FUNDING_TEXT_NOT_ALLOWED | owner_sign_ready:FUNDING_TEXT_NOT_ALLOWED | renewal_ready:FUNDING_TEXT_NOT_ALLOWED',
  '... nor any new template, even sent as a status text: a funding client texts only status_update and appointment_reminder');
select is((select string_agg(v.who || ':' || (pg_temp.gate(pg_temp.a(), pg_temp.k(v.who), 'email', 'marketing', null, 'renewal_ready') ->> 'reason'), ' | ' order by v.who desc)
           from (values ('Pat'), ('Dana')) v (who)),
  'Pat:NO_CONSENT | Dana:OPTED_OUT', 'an offer email goes as marketing: without the marketing consent, or once revoked, the gate blocks it too');
select is((select string_agg(t || ':' || c || ':' || (pg_temp.gate((select id from clients where name = 'D'), (select id from contacts where first_name = 'Demo'), c, p, null, t) ->> 'reason'), ' | ' order by t, c)
           from (values ('fee_agreement_ready', 'transactional'), ('owner_sign_ready', 'transactional'), ('renewal_ready', 'marketing'), ('growth_steps', 'marketing')) v (t, p),
                unnest(array['email', 'sms']) c),
  'fee_agreement_ready:email:DEMO_CLIENT | fee_agreement_ready:sms:DEMO_CLIENT | growth_steps:email:DEMO_CLIENT | growth_steps:sms:DEMO_CLIENT | '
  'owner_sign_ready:email:DEMO_CLIENT | owner_sign_ready:sms:DEMO_CLIENT | renewal_ready:email:DEMO_CLIENT | renewal_ready:sms:DEMO_CLIENT',
  'the demo guard blocks every new template on a demo client, by email and by text');

select * from finish();
rollback;
