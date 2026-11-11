begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(78);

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

-- Partner referrals (Task 94b; EN181, EN182; spec §9): the form and the link, the owner's consent (email and voice only, never sms), an
-- existing contact as a claim, the five status words, the limits, the sensitive-number guard, and the staff claims queue.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day:
-- M = owner of agency 1 (funding client A)   S = staff of agency 1, assigned to A   M2 = owner of agency 2
-- A's partners: P1 Lakeshore (Dana, session s1), P2 Meridian (Priya, session s2), P3 Paused Co (paused)
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.c, 'funding', now() - interval '1 day' from agencies a
  join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';

create function pg_temp.h(p text) returns bytea language sql immutable as $$ select extensions.digest(p, 'sha256') $$;
grant execute on function pg_temp.h(text) to authenticated, service_role;

-- the funding pipeline (as the pack makes it, shortened) and another pipeline
insert into pipelines (client_id, key, name, position) select id, 'business_funding', 'Business funding', 0 from clients where name = 'A';
insert into pipelines (client_id, key, name, position) select id, 'renewals', 'Renewals', 1 from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind from pipelines p
  join (values ('business_funding', 'new_application', 'New Application', 0, 'open'), ('business_funding', 'in_review', 'In Review', 1, 'open'),
               ('business_funding', 'offer_accepted', 'Offer Accepted', 2, 'open'), ('business_funding', 'funded', 'Funded', 3, 'won'),
               ('business_funding', 'not_qualified', 'Not Qualified', 4, 'lost'),
               ('renewals', 'secret_stage', 'Secret Stage Name', 0, 'open'), ('renewals', 'renewed', 'Renewed', 1, 'won')) v (p, k, n, pos, kind)
    on v.p = p.key;

insert into partner_programs (client_id, name) select id, 'Trifecta Funding' from clients where name = 'A';
insert into partner_programs (client_id, name) select id, 'Other program' from clients where name = 'C';
insert into partners (client_id, code, name, kind, status)
  select c.id, v.code, v.name, 'iso', v.st from clients c
  join (values ('P-0001', 'Lakeshore', 'active'), ('P-0002', 'Meridian', 'active'), ('P-0003', 'Paused Co', 'paused')) v (code, name, st) on true
  where c.name = 'A';
insert into partner_users (client_id, partner_id, name, email)
  select x.client_id, x.id, v.person, v.email from partners x
  join (values ('P-0001', 'Dana Whitfield', 'dana@example.com'), ('P-0002', 'Priya Raman', 'priya@example.com'), ('P-0003', 'Pat Paused', 'pat@example.com')) v (code, person, email)
    on v.code = x.code;
insert into partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  select pg_temp.h(v.s), u.client_id, u.id, now() + interval '7 days' from partner_users u
  join (values ('dana@example.com', 's1'), ('priya@example.com', 's2')) v (e, s) on v.e = u.email;

select ok((select ref_code ~ '^[a-z0-9]{16}$' from partners where code = 'P-0001') and (select count(distinct ref_code) from partners) = 3,
  'every partner gets its own random 16-character referral code');
-- digits only from here on: a random code is hex and can spell "fee", which the acceptance 9 check refuses (C95)
update partners set ref_code = lpad(substr(code, 3), 16, '1');

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select code from partner_programs p join clients c on c.id = p.client_id where c.name = 'A') as code,
       (select code from partner_programs p join clients c on c.id = p.client_id where c.name = 'C') as code2,
       (select id from partners where code = 'P-0001') as p1, (select id from partners where code = 'P-0002') as p2,
       (select ref_code from partners where code = 'P-0001') as ref1, (select ref_code from partners where code = 'P-0003') as ref3;
grant select on fx to authenticated, service_role;

-- r(first, last, business, email, phone, notes): a referral's fields; k: the consent
create function pg_temp.r(f text, l text, b text, e text, ph text, n text default null) returns jsonb language sql immutable as $$
  select jsonb_build_object('first_name', f, 'last_name', l, 'business_name', b, 'email', e, 'phone', ph, 'purpose', 'Equipment', 'notes', n) $$;
create function pg_temp.k(ip text default '203.0.113.1') returns jsonb language sql immutable as $$
  select jsonb_build_object('version', 'v2', 'sha256', repeat('a', 64), 'ip', ip, 'user_agent', 'Test browser') $$;
grant execute on function pg_temp.r(text, text, text, text, text, text), pg_temp.k(text) to authenticated, service_role;

select is((select pipeline_keys from partner_programs where client_id = (select a from fx)), '{business_funding}'::text[], 'a program''s deals live in business_funding by default');

-- ---------------------------------------------------------------- the partner's form: a new contact

set local role service_role;
create temp table f1 as select public.partner_referral_submit((select code from fx), pg_temp.h('s1'), null,
  pg_temp.r(' Maria ', 'Gonzalez', 'Gonzalez Landscaping', ' Maria@Example.com ', '+13125550101', 'Call after 3 PM.'), pg_temp.k(), pg_temp.h('c1')) as r;
reset role;
select is((select array[r ->> 'result', r ->> 'partner', r ->> 'partner_to', r ->> 'owner_to', r ->> 'owner_first'] from f1),
  array['ok', 'Lakeshore', 'dana@example.com', 'maria@example.com', 'Maria'], 'a form referral of a new person: the partner''s email and the owner''s confirmation go');
create temp table m as select k.id as contact, o.id as deal, x.id as referral from contacts k
  join opportunities o on o.contact_id = k.id join referrals x on x.opportunity_id = o.id where k.email = 'maria@example.com';
grant select on m to authenticated, service_role;
select is((select array[first_name, last_name, source, array_to_string(tags, ','), (select name from companies where id = k.company_id)] from contacts k where id = (select contact from m)),
  array['Maria', 'Gonzalez', 'Partner referral', 'partner_referral', 'Gonzalez Landscaping'], 'the contact is made with the business as its company');
select is((select array[o.name, s.key, p.key, o.custom ->> 'use_of_funds'] from opportunities o join pipeline_stages s on s.id = o.stage_id join pipelines p on p.id = o.pipeline_id
           where o.id = (select deal from m)),
  array['Gonzalez Landscaping', 'new_application', 'business_funding', 'Equipment'], 'and a deal in the program pipeline''s first stage');
select is((select body ->> 'text' from activities where opportunity_id = (select deal from m) and type = 'note'), 'Note from partner Lakeshore: Call after 3 PM.',
  'the partner''s note is a note on the deal');
select is((select array[outcome, source, consent_version, (confirm_hash = pg_temp.h('c1'))::text, (owner_consent_at is null)::text] from referrals where id = (select referral from m)),
  array['created', 'form', 'v2', 'true', 'true'], 'the referral keeps the confirmation link''s hash and no owner consent yet');
select is((select count(*) from consents where contact_id = (select contact from m)), 0::bigint, 'the partner''s word writes no consent');
select is((select array[kind, subject_type, payload -> 'vars' ->> 'partner', payload -> 'vars' ->> 'partner_code', payload -> 'match' ->> 'source']
           from private.automation_events where kind = 'referral.received' and subject_id = (select deal from m)),
  array['referral.received', 'opportunity', 'Lakeshore', 'P-0001', 'form'], 'referral.received starts workflows on the deal, with the partner''s name');
-- acceptance 2: no text can go to it as marketing, and no marketing email before the owner confirms
select is(private.send_gate((select a from fx), (select contact from m), 'sms', 'marketing', null, null, null, false, now()) ->> 'decision', 'block',
  'a marketing text to a funding referral is refused by the send gate');
select is(private.send_gate((select a from fx), (select contact from m), 'email', 'marketing', null, null, null, false, now()) ->> 'reason', 'NO_CONSENT',
  'and so is a marketing email until the owner confirms');

-- ---------------------------------------------------------------- the owner confirms

set local role service_role;
select is(public.partner_referral_confirm_read((select code from fx), pg_temp.h('c1')), '{"partner": "Lakeshore", "program": "Trifecta Funding", "business": "Gonzalez Landscaping"}'::jsonb,
  'the confirmation page reads the program, the partner and the business');
select ok(not public.partner_referral_owner_confirm((select code2 from fx), pg_temp.h('c1'), pg_temp.k('198.51.100.7')), 'another program''s page cannot use the link');
select ok(public.partner_referral_owner_confirm((select code from fx), pg_temp.h('c1'), pg_temp.k('198.51.100.7')), 'the owner''s button records their consent');
select ok(not public.partner_referral_owner_confirm((select code from fx), pg_temp.h('c1'), pg_temp.k()), 'once');
reset role;
select is((select array_agg(channel || ' ' || purpose || ' ' || status || ' ' || source order by channel) from consents where contact_id = (select contact from m)),
  array['email marketing granted partner_referral', 'voice marketing granted partner_referral'], 'email and voice only: never sms (acceptance 2)');
select is((select array[(evidence::jsonb) ->> 'ip', (evidence::jsonb) ->> 'version', (evidence::jsonb) ->> 'referral_id'] from consents where contact_id = (select contact from m) and channel = 'email'),
  array['198.51.100.7', 'v2', (select referral from m)::text], 'with its evidence');
select is((select array[(owner_consent_at is not null)::text, owner_ip, (confirm_hash is null)::text] from referrals where id = (select referral from m)),
  array['true', '198.51.100.7', 'true'], 'the referral shows the owner confirmed, and the link is gone');
select is(private.send_gate((select a from fx), (select contact from m), 'sms', 'marketing', null, null, null, false, now()) ->> 'decision', 'block',
  'still no marketing text after the owner confirms');
-- an expired confirmation link
update referrals set confirm_hash = pg_temp.h('c-old'), confirm_expires_at = now() - interval '1 second' where id = (select referral from m);
set local role service_role;
select ok(not public.partner_referral_owner_confirm((select code from fx), pg_temp.h('c-old'), pg_temp.k()), 'a confirmation link past its 14 days does nothing');
select is(public.partner_referral_confirm_read((select code from fx), pg_temp.h('c-old')), null, 'and its page reads nothing');
reset role;
update referrals set confirm_hash = null, confirm_expires_at = null where id = (select referral from m);

-- ---------------------------------------------------------------- the referral link: the owner's own consent

set local role service_role;
select is(public.partner_referral_link_read((select code from fx), (select ref1 from fx)), '{"partner": "Lakeshore", "program": "Trifecta Funding"}'::jsonb,
  'the link page names the partner and the program');
select is(public.partner_referral_link_read((select code from fx), (select ref3 from fx)), null, 'a paused partner''s link reads nothing');
select is(public.partner_referral_link_read((select code2 from fx), (select ref1 from fx)), null, 'nor does a link on another program''s address');
select is(public.partner_referral_submit((select code from fx), null, (select ref3 from fx), pg_temp.r('Al', 'Bo', 'Bo Co', 'al@example.com', '+13125550111'), pg_temp.k(), null) ->> 'result',
  'none', 'a paused partner''s link takes no referral');
create temp table l1 as select public.partner_referral_submit((select code from fx), null, (select ref1 from fx),
  pg_temp.r('Tom', 'Brown', 'Brightline Logistics', 'tom@example.com', '+13125550102'), pg_temp.k('203.0.113.9'), pg_temp.h('l1')) as r;
reset role;
select is((select array[r ->> 'result', r ->> 'partner_to', coalesce(r ->> 'owner_to', 'none'), r ->> 'source'] from l1),
  array['ok', 'dana@example.com', 'tom@example.com', 'link'], 'a link referral: the partner''s person is told, and the owner gets the confirmation email too (EN210)');
select is((select array[x.source, x.outcome, (x.partner_user_id is null)::text, x.owner_ip, (x.owner_consent_at is null)::text, (x.confirm_hash = pg_temp.h('l1'))::text]
           from referrals x join contacts k on k.id = x.contact_id where k.email = 'tom@example.com'),
  array['link', 'created', 'true', '203.0.113.9', 'true', 'true'], 'no consent yet: the link referral keeps the confirmation link''s hash');
select is((select count(*) from consents c join contacts k on k.id = c.contact_id where k.email = 'tom@example.com'), 0::bigint,
  'a link referral writes no consent by itself: double opt-in (EN210)');
set local role service_role;
select ok(public.partner_referral_owner_confirm((select code from fx), pg_temp.h('l1'), pg_temp.k('203.0.113.10')), 'the owner confirms with the emailed button');
reset role;
select is((select array_agg(c.channel order by c.channel) from consents c join contacts k on k.id = c.contact_id where k.email = 'tom@example.com'),
  array['email', 'voice'], 'then email and voice consent rows, no sms');

-- ---------------------------------------------------------------- every referral alerts the owners and admins in the app (EN209)

select is((select count(*) from notifications where engine_key = 'referral:' || (select referral from m) || ':11111111-1111-1111-1111-111111111111'), 1::bigint,
  'the owner is alerted in the app for the referral, outside any workflow');
select is((select array[text, link] from notifications where engine_key like 'referral:' || (select referral from m) || ':%'),
  array['Lakeshore referred Gonzalez Landscaping. Call the business owner soon.', '/clients/' || (select a from fx) || '/opportunities/' || (select deal from m)],
  'naming the partner and the business, linking to the deal');
select ok((select bool_and(text !~ '@|555') from notifications), 'never the owner''s email or phone');
select is((select count(*) from notifications where user_id in ('44444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222')), 0::bigint,
  'staff and another agency are not alerted');
select private.referral_alert((select a from fx), (select referral from m), 'Again', '/clients/' || (select a from fx) || '/funding/partners');
select is((select count(*) from notifications where engine_key like 'referral:' || (select referral from m) || ':%'), 1::bigint, 'a retry adds nothing');

-- ---------------------------------------------------------------- an existing contact: a claim

create temp table before_k as select * from contacts where id = (select contact from m);
set local role service_role;
create temp table e1 as select public.partner_referral_submit((select code from fx), pg_temp.h('s2'), null,
  pg_temp.r('Mary', 'G', 'Another Name LLC', 'MARIA@example.com', '+13125550199'), pg_temp.k(), pg_temp.h('c2')) as r;
create temp table e2 as select public.partner_referral_submit((select code from fx), pg_temp.h('s2'), null,
  pg_temp.r('Tommy', 'B', 'Phone Match Inc', 'other@example.com', '+13125550102'), pg_temp.k(), pg_temp.h('c3')) as r;
reset role;
select is((select array[r ->> 'result', coalesce(r ->> 'owner_to', 'none')] from e1), array['ok', 'none'], 'the same email: no email to the existing contact');
select is((select array_agg(x.outcome || ' ' || (x.opportunity_id is null)::text || ' ' || (x.confirm_hash is null)::text order by x.id)
           from referrals x where x.partner_id = (select p2 from fx)),
  array['existing_contact true true', 'existing_contact true true'], 'by email, then by phone: claims with no deal and no confirmation link');
select ok((select to_jsonb(k) = (select to_jsonb(b) from before_k b) from contacts k where id = (select contact from m)), 'the existing contact is not changed');
select is((select count(*) from contacts where email in ('other@example.com', 'maria@example.com')), 1::bigint, 'and no contact is added');
-- by type and id: a contact and the deal can share an id number (their sequences are separate)
select is((select count(*) from private.automation_events where kind = 'referral.received' and subject_type = 'contact' and subject_id = (select contact from m)),
  1::bigint, 'a claim starts workflows on the contact');

-- ---------------------------------------------------------------- what the partner sees: words only, own referrals only

set local role service_role;
select is((select jsonb_agg(x -> 'word') from jsonb_array_elements(public.partner_referrals_list((select code from fx), pg_temp.h('s2'), null, 25, 0) -> 'rows') x),
  '["Received", "Received"]'::jsonb, 'an existing contact shows Received only (acceptance 3)');
select is((select array[(l ->> 'total'), l ->> 'ref_code', l ->> 'month_sent', l -> 'rows' -> 0 ->> 'owner', l -> 'rows' -> 0 ->> 'business']
           from public.partner_referrals_list((select code from fx), pg_temp.h('s1'), null, 25, 0) l),
  array['2', (select ref1 from fx), '2', 'Tom B.', 'Brightline Logistics'], 'a partner lists only its own referrals: first name, last initial, business');
select is(public.partner_referrals_list((select code2 from fx), pg_temp.h('s1'), null, 25, 0), null, 'never on another program''s address');
select is(public.partner_referrals_list((select code from fx), pg_temp.h('nope'), null, 25, 0), null, 'nor with an unknown session');
select is((public.partner_referrals_list((select code from fx), pg_temp.h('s1'), 'gonzalez', 25, 0) ->> 'total')::int, 1, 'search by name or business');
reset role;

-- the five words, from the deal (acceptance 5, 6)
create function pg_temp.word() returns text language sql as $$
  select x ->> 'word' from jsonb_array_elements(public.partner_referrals_list((select code from fx), pg_temp.h('s1'), 'gonzalez', 25, 0) -> 'rows') x $$;
grant execute on function pg_temp.word() to service_role;
create function pg_temp.move(p_key text) returns void language sql as $$
  update opportunities o set stage_id = s.id, pipeline_id = s.pipeline_id from pipeline_stages s
  where o.id = (select deal from m) and s.client_id = o.client_id and s.key = p_key $$;
set local role service_role;
select is(pg_temp.word(), 'Received', 'the first stage reads Received');
reset role;
select pg_temp.move('in_review');
set local role service_role;
select is(pg_temp.word(), 'In review', 'a later open stage reads In review');
reset role;
select pg_temp.move('offer_accepted');
set local role service_role;
select is(pg_temp.word(), 'Approved', 'an accepted offer reads Approved');
reset role;
select pg_temp.move('not_qualified');
set local role service_role;
select is(pg_temp.word(), 'Not a fit', 'a lost stage reads Not a fit');
reset role;
select pg_temp.move('secret_stage');
set local role service_role;
select is(pg_temp.word(), 'In review', 'a deal moved outside the program pipelines reads In review');
select ok(public.partner_referrals_list((select code from fx), pg_temp.h('s1'), null, 25, 0)::text !~* 'secret|renewals|stage',
  'and its stage and pipeline are never named (acceptance 6)');
reset role;
set local trifecta.marking_funded = 'on';
select pg_temp.move('renewed');
select is((select funded_at from referrals where id = (select referral from m)), null, 'a won stage outside the program pipelines does not fund the referral');
select pg_temp.move('in_review');
-- a member marks it funded: the trigger is a definer (members write no referral)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
update opportunities set stage_id = (select id from pipeline_stages where key = 'funded'), value_cents = 98765432 where id = (select deal from m);
reset role;
set local trifecta.marking_funded = 'off';
set local role service_role;
select is(pg_temp.word(), 'Funded', 'a won deal reads Funded');
reset role;
select pg_temp.move('in_review');
set local role service_role;
select is(pg_temp.word(), 'Funded', 'and stays Funded after a later stage move (acceptance 5)');
select is((public.partner_referrals_list((select code from fx), pg_temp.h('s1'), null, 25, 0) ->> 'month_funded')::int, 1, 'this month''s funded count');
-- acceptance 9: no deal value, fee or rate in what the partner reads
select ok(public.partner_referrals_list((select code from fx), pg_temp.h('s1'), null, 25, 0)::text !~ '98765432|987,654|value|fee|rate|amount',
  'the partner''s list never carries the deal value (acceptance 9)');
reset role;

-- ---------------------------------------------------------------- guards and limits

set local role service_role;
select throws_ok($$select public.partner_referral_submit((select code from fx), pg_temp.h('s1'), null,
  pg_temp.r('Ann', 'Lee', 'Lee Co', 'ann@example.com', '+13125550120', 'Her SSN is 123-45-6789'), pg_temp.k(), null)$$, 'CR020', null,
  'notes with an SSN are refused (acceptance 8)');
select throws_ok($$select public.partner_referral_submit((select code from fx), pg_temp.h('s1'), null,
  pg_temp.r('Ann', 'Lee', 'Lee Co', 'ann@example.com', '555-0120'), pg_temp.k(), null)$$, '22023', null, 'a phone not in +1 form is refused');
select throws_ok($$select public.partner_referral_submit((select code from fx), pg_temp.h('s1'), null,
  pg_temp.r('Ann', 'Lee', '', 'ann@example.com', '+13125550120'), pg_temp.k(), null)$$, '23514', null, 'a missing business name is refused (acceptance 1)');
-- 20 per partner per hour on the form, the link counted apart (Task 92 C36; Lakeshore has 1 from the form and 1 from the link)
select is((select array_agg(public.partner_referral_submit((select code from fx), pg_temp.h('s1'), null,
             pg_temp.r('Owner', 'N' || i, 'Biz ' || i, 'owner' || i || '@example.com', '+1312555' || lpad((200 + i)::text, 4, '0')), pg_temp.k(), null) ->> 'result')
           from generate_series(1, 20) i), array_fill('ok'::text, array[19]) || 'limited'::text, 'the 21st form referral in an hour is refused (acceptance 7)');
select is((select count(*) from referrals where partner_id = (select p1 from fx) and source = 'form'), 20::bigint, 'twenty stored from the form');
-- 5 per address per hour on the link (Meridian's link)
select is((select array_agg(public.partner_referral_submit((select code from fx), null, (select ref_code from partners where code = 'P-0002'),
             pg_temp.r('Link', 'N' || i, 'Link Biz ' || i, 'link' || i || '@example.com', '+1312556' || lpad(i::text, 4, '0')), pg_temp.k('192.0.2.50'), null) ->> 'result')
           from generate_series(1, 6) i),
  array['ok', 'ok', 'ok', 'ok', 'ok', 'limited'], 'the referral link takes 5 per address per hour');
reset role;
select is((select count(*) from consents c join referrals x on x.contact_id = c.contact_id where c.channel = 'sms'), 0::bigint, 'no referral ever writes an sms consent');

-- ---------------------------------------------------------------- staff: read, and the claims queue

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select ok((select count(*) from referrals) > 0, 'assigned staff read the client''s referrals');
select throws_ok($$select public.partner_claim_decide((select a from fx), (select min(id) from referrals where outcome = 'existing_contact'), true)$$, 'CR007', null,
  'staff cannot decide a claim');
select throws_ok($$insert into referrals (client_id, partner_id, source, first_name, last_name, business_name, purpose, outcome, consent_version, consent_sha256)
  values ((select a from fx), (select p1 from fx), 'form', 'X', 'Y', 'Z', 'Other', 'created', 'v2', repeat('a', 64))$$, '42501', null, 'nor write a referral');
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from referrals), 0::bigint, 'another agency''s owner reads none');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select public.partner_claim_decide((select a from fx), (select min(id) from referrals where outcome = 'existing_contact'), true)$$, 'the owner gives credit');
select lives_ok($$select public.partner_claim_decide((select a from fx), (select min(id) from referrals where outcome = 'existing_contact'), false)$$, 'and declines the other');
select throws_ok($$select public.partner_claim_decide((select a from fx), (select max(id) from referrals where outcome like 'claim_%'), true)$$, 'P0002', null,
  'a decided claim cannot be decided again');
reset role;
select is((select array_agg(outcome || ' ' || (opportunity_id is not null)::text order by id) from referrals where partner_id = (select p2 from fx) and source = 'form'),
  array['claim_approved true', 'claim_declined false'], 'credit links a deal (a new one: Maria''s only deal is another partner''s); no credit links none');
select is((select array[action, actor_user_id::text] from audit_log order by id desc limit 1), array['partner.claim_declined', '11111111-1111-1111-1111-111111111111'],
  'each decision is audited with the member');

-- ---------------------------------------------------------------- I1: credit is never consent, and an opt-out stays

insert into contacts (client_id, first_name, email, phone) select a, 'Ruth', 'ruth@example.com', '+13125550177' from fx;
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select k.client_id, k.id, 'email', 'marketing', 'revoked', 'unsubscribe', now() - interval '1 day' from contacts k where k.email = 'ruth@example.com';
set local role service_role;
create temp table rv as select public.partner_referral_submit((select code from fx), null, (select ref_code from partners where code = 'P-0002'),
  pg_temp.r('Ruth', 'Lee', 'Lee Bakery', 'ruth@example.com', '+13125550177'), pg_temp.k('203.0.113.50'), pg_temp.h('rv')) as r;
reset role;
grant select on rv to authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select public.partner_claim_decide((select a from fx), (select (r ->> 'referral_id')::bigint from rv), true)$$,
  'the owner gives credit for a link referral of a contact who unsubscribed');
reset role;
select is((select array_agg(channel || ' ' || status order by id) from consents where contact_id = (select id from contacts where email = 'ruth@example.com')),
  array['email revoked'], 'giving credit writes no consent: the opt-out stays (I1)');
select private.referral_consent((select a from fx), (select id from contacts where email = 'ruth@example.com'), 0, '{}');
select is((select array_agg(channel || ' ' || status order by id) from consents where contact_id = (select id from contacts where email = 'ruth@example.com')),
  array['email revoked', 'voice granted'], 'and the consent helper never grants a channel whose newest row is revoked');

-- ---------------------------------------------------------------- grants

set local role anon;
select throws_ok($$select count(*) from referrals$$, '42501', null, 'anon reads no referral');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.partner_referral_submit((select code from fx), pg_temp.h('s1'), null, '{}', '{}', null)$$, '42501', null,
  'members cannot run the partner side');
select throws_ok($$select public.partner_referrals_list((select code from fx), pg_temp.h('s1'), null, 25, 0)$$, '42501', null, 'nor read a partner''s list');
reset role;

select * from finish();
rollback;
