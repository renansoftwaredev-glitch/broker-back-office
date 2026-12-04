begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(47);

-- Self-contained: every agency goes inside this transaction, and comes back at the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- broker P0 Task 12: the fee agreement is each broker's own; this file publishes one (rolled back with the file)
do $$ begin
  update private.platform_settings set fee_agreement = null where id;
  perform public.fee_agreement_publish(array['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.'],
    '{"fee_bp": 1000, "fee_basis": "funded_amount", "due_business_days": 2, "late_cents_per_business_day": 2500, "late_max_business_days": 100, "agreement_version": 1}');
end $$;

-- Task F2-H (ruling EN932): the walk-through's dead ends. Must fix 1: every business funding file gets the applicant's link (application_ask,
-- renewal_start). Must fix 2: one request for the lenders' application consent (lenders_consent_ask) and its email (lenders_consent_ready).
-- Must fix 3: the client's choice opens Mark funded (deal_mark_funded). Fixtures (superuser; rolled back): agency 1, M its owner and S staff
-- assigned to K; agency 2, N its owner. K (funding, internal plan: the lender hub): Acme Bakery LLC with Dana; the sharing, credit and
-- application texts; lenders Harbor Capital and Summit Ridge (active agreements) and Pier Card Co. Deals: "phone" (open, a phone file with no
-- link), "old" (open, whose only link was made by a member 2 minutes ago and never issued), "pers" (personal funding), "closed" (lost),
-- "nocontact", "won" (funded), "pick" (at Closing: Harbor's submission at offer, its offer the client's choice, the funding confirmation),
-- "nopick" (the same with no choice), "gone" (the same, chosen, then declined by Harbor: fix round 1).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (a, u, r) on v.a = a.name;
insert into clients (agency_id, name, pack_key, timezone) select id, 'K', 'funding', 'America/Chicago' from agencies where name = 'agency-1';
insert into client_plans (client_id, plan_key, addons, internal) select id, null, '{}', true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'Acme Bakery LLC' from clients;
insert into contacts (client_id, company_id, first_name, last_name, email) select c.id, co.id, 'Dana', 'Wells', 'dana@example.test' from clients c join companies co on co.client_id = c.id;
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select c.id, v.k, v.t, v.t || ' body', sha256(convert_to(v.t || ' body', 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients c cross join (values ('data_sharing', 'Share my application'), ('credit_pull', 'A soft check'), ('application', 'Send my application')) v (k, t);
insert into pipelines (client_id, key, name) select c.id, v.k, v.k from clients c cross join (values ('business_funding'), ('personal_funding')) v (k);
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind from pipelines p
  cross join (values ('new_application', 0, 'open'), ('closing', 1, 'open'), ('funded', 2, 'won'), ('lost', 3, 'lost')) v (k, pos, kind);
insert into lenders (client_id, name, class, status) select c.id, v.n, v.c, 'active' from clients c cross join (values ('Harbor Capital', 'mca'), ('Summit Ridge', 'mca'), ('Pier Card Co', 'card_issuer')) v (n, c);
insert into lender_agreements (client_id, lender_id, extra_client_fee_allowed, status) select client_id, id, true, 'active' from lenders;
select set_config('trifecta.marking_funded', 'on', true);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name, status, closed_at, custom)
  select c.id, p.id, s.id, case when v.n <> 'nocontact' then k.id end, k.company_id, v.n, v.st, case when v.st <> 'open' then now() end,
         case v.n when 'won' then '{"funded_on": "2026-08-03", "product": "Merchant cash advance"}'::jsonb else '{"product": "Merchant cash advance"}'::jsonb end
  from (values ('phone', 'business_funding', 'new_application', 'open'), ('old', 'business_funding', 'new_application', 'open'),
               ('pers', 'personal_funding', 'new_application', 'open'), ('closed', 'business_funding', 'lost', 'lost'),
               ('nocontact', 'business_funding', 'new_application', 'open'), ('won', 'business_funding', 'funded', 'won'),
               ('pick', 'business_funding', 'closing', 'open'), ('nopick', 'business_funding', 'closing', 'open'),
               ('gone', 'business_funding', 'closing', 'open')) v (n, pipe, stage, st)
  cross join clients c
  join pipelines p on p.client_id = c.id and p.key = v.pipe
  join pipeline_stages s on s.pipeline_id = p.id and s.key = v.stage
  cross join contacts k;
select set_config('trifecta.marking_funded', '', true);
-- "old": a link a member made 2 minutes ago whose token the server never issued (EN154: not the deal's open link any more)
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, created_at, source)
  select o.client_id, o.contact_id, o.id, sha256('old'), now() + interval '14 days', null, now() - interval '2 minutes', 'staff' from opportunities o where o.name = 'old';
insert into document_requests (client_id, link_id, kind, position, title) select client_id, id, 'application', 1, 'Review and sign your application' from document_links;
-- "pick" and "nopick": Harbor's submission with an offer; on "pick" the client chose it (offer_choice_record leaves the submission at offer)
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Merchant cash advance', 'offer', now() - interval '5 days', '{}' from opportunities o, lenders l where o.name in ('pick', 'nopick', 'gone') and l.name = 'Harbor Capital';
insert into offers (client_id, submission_id, opportunity_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_every, no_disclosure_reason,
                    published_at, client_choice, chosen_at)
  select s.client_id, s.id, s.opportunity_id, 6000000, 5800000, 8100000, 60000, 'daily', 'no_state_rule', now() - interval '3 days',
         case when o.name in ('pick', 'gone') then 'accepted' end, case when o.name in ('pick', 'gone') then now() - interval '2 days' end
  from submissions s join opportunities o on o.id = s.opportunity_id;
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, 'funding_confirmation', 'funding-confirmation-1.pdf', 'application/pdf', 1, 'stored', 'staff', current_date, o.client_id || '/' || gen_random_uuid()
  from opportunities o where o.name in ('pick', 'nopick', 'gone');
-- "gone": Harbor declined after the client chose its offer
update submissions s set status = 'declined', decline_code = 'credit', decided_at = now() from opportunities o where o.id = s.opportunity_id and o.name = 'gone';

create temp table fx as
select (select id from clients) as k, (select id from contacts) as dana,
       (select id from lenders where name = 'Harbor Capital') as harbor, (select id from lenders where name = 'Summit Ridge') as summit,
       (select id from lenders where name = 'Pier Card Co') as pier;
grant select on fx to authenticated;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
-- a link's requests, in order: kind, the authorization's kind or the item
create function pg_temp.asks(p_link bigint) returns text language sql stable as $$
  select string_agg(coalesce(r.authorization_kind, r.item_key, r.kind), ',' order by r.position, r.id) from public.document_requests r where r.link_id = p_link
$$;
create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.s() returns void language sql as $$ select pg_temp.as('44444444-4444-4444-4444-444444444444') $$;
grant execute on all functions in schema pg_temp to authenticated;

-- ---------------------------------------------------------------- Must fix 1: application_ask

select pg_temp.s();
create temp table phone as select public.application_ask(pg_temp.deal('phone')) as link;
select is(pg_temp.asks((select link from phone)), 'details,bank_statements,owner_id,data_sharing,credit_pull,fee_terms,application',
  'a phone file''s Send the application makes the applicant''s link, as the online application''s: the numbers, the documents, the two consents, the fee agreement, the signature');
select is((select row(l.contact_id = (select dana from fx), l.opportunity_id = pg_temp.deal('phone'), l.source)::text from document_links l where l.id = (select link from phone)),
  '(t,t,staff)', '... for the deal''s contact, a staff link');
select is(public.application_ask(pg_temp.deal('phone')), (select link from phone), 'pressed again, the same link');
select is((select count(*)::int from document_links l where l.opportunity_id = pg_temp.deal('phone')), 1, '... and no second link');
select isnt(public.application_ask(pg_temp.deal('old')), (select id from document_links where token_hash = sha256('old')),
  'a link never issued and older than a minute is not the deal''s open link (EN154): a link of its own');
select throws_ok($$select public.application_ask(pg_temp.deal('pers'))$$, '22023', 'The application is sent on an open business funding file.', 'a personal funding file is refused');
select throws_ok($$select public.application_ask(pg_temp.deal('closed'))$$, '22023', 'The application is sent on an open business funding file.', 'a closed file is refused');
select throws_ok($$select public.application_ask(pg_temp.deal('nocontact'))$$, '22023', 'Add a contact to this deal first.', 'a deal with no contact is refused');
select pg_temp.as('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.application_ask(pg_temp.deal('phone'))$$, '42501', null, 'someone who does not reach the client is refused');
select pg_temp.s();

-- renewal_start: the renewal is a new application with its own applicant link
create temp table renewal as select public.renewal_start(pg_temp.deal('won')) as id;
select is((select string_agg(pg_temp.asks(l.id) || ':' || l.source, ';') from document_links l where l.opportunity_id = (select id from renewal)),
  'details,bank_statements,owner_id,data_sharing,credit_pull,fee_terms,application:staff', 'Start the renewal makes the renewal''s applicant link');

-- ---------------------------------------------------------------- Must fix 2: lenders_consent_ask

create temp table consent as select public.lenders_consent_ask(pg_temp.deal('phone'), 'Merchant cash advance', array[(select summit from fx), (select harbor from fx)]) as link;
select is((select link from consent), (select link from phone), 'the consent goes on the deal''s newest open link of its contact');
select is((select r.scope from document_requests r where r.link_id = (select link from phone) and r.authorization_kind = 'application'),
  jsonb_build_object('product', 'Merchant cash advance', 'lender_ids', jsonb_build_array((select summit from fx), (select harbor from fx)),
                     'lender_names', jsonb_build_array('Summit Ridge', 'Harbor Capital')),
  'one request names every lender asked, by id and by name, in the order given, with the product');
select is((select row(r.title, r.text_id = t.id, r.status)::text from document_requests r join authorization_texts t on t.kind = 'application'
           where r.link_id = (select link from phone) and r.authorization_kind = 'application'),
  '("Send my application",t,needed)', '... under the client''s newest application text');
select is(public.lenders_consent_ask(pg_temp.deal('phone'), 'Merchant cash advance', array[(select summit from fx), (select harbor from fx)]), (select link from phone),
  'pressed again, the same link');
select is((select count(*)::int from document_requests r where r.link_id = (select link from phone) and r.authorization_kind = 'application'), 1, '... and no second request');
create temp table nopick as select public.lenders_consent_ask(pg_temp.deal('nopick'), 'Merchant cash advance', array[(select harbor from fx)]) as link;
select is(pg_temp.asks((select link from nopick)), 'application', 'with no open link, on a link of its own holding only the consent');
select throws_ok($$select public.lenders_consent_ask(pg_temp.deal('phone'), 'Business credit card', array[(select pier from fx)])$$, '22023',
  'Enter the card issuer: one application per issuer.', 'a card names its issuer');
select lives_ok($$select public.lenders_consent_ask(pg_temp.deal('phone'), 'Business credit card', array[(select pier from fx)], 'Pier Bank')$$, '... and then is asked');
select is((select r.scope ->> 'issuer' from document_requests r where r.link_id = (select link from phone) and r.scope ->> 'product' = 'Business credit card'), 'Pier Bank',
  '... with the issuer, as package_check matches a card');
select throws_ok($$select public.lenders_consent_ask(pg_temp.deal('phone'), 'Merchant cash advance', array[(select harbor from fx), 0])$$, '22023',
  'Choose the lenders again: one is not a lender of this client.', 'a lender that is not the client''s is refused');
select throws_ok($$select public.lenders_consent_ask(pg_temp.deal('phone'), 'Merchant cash advance', '{}')$$, '22023',
  'Choose the lenders again: one is not a lender of this client.', 'so is no lender');
select throws_ok($$select public.lenders_consent_ask(pg_temp.deal('phone'), 'Not a product', array[(select harbor from fx)])$$, '22023', 'Choose a funding product.',
  'a product that is not a funding product is refused');
select throws_ok($$select public.lenders_consent_ask(pg_temp.deal('closed'), 'Merchant cash advance', array[(select harbor from fx)])$$, '22023',
  'The lenders are asked for on an open funding file.', 'a closed file is refused');
select throws_ok($$select public.lenders_consent_ask(pg_temp.deal('nocontact'), 'Merchant cash advance', array[(select harbor from fx)])$$, '22023',
  'Add a contact to this deal first.', 'a deal with no contact is refused');
select pg_temp.as('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.lenders_consent_ask(pg_temp.deal('phone'), 'Merchant cash advance', array[(select harbor from fx)])$$, '42501', null,
  'someone who does not reach the client is refused');
select pg_temp.s();

-- the Send dialog's email of it
create temp table sent as select public.client_message_approve(pg_temp.deal('phone'), 'lenders_consent_ready', '{}', '{}', false) as id;
select is((select row(m.template, m.content_class, m.link_id = (select link from phone), m.fallback_title, m.approval)::text from client_messages m where m.id = (select id from sent)),
  '(lenders_consent_ready,document,t,"Ask Dana to allow the lenders",person)', 'lenders_consent_ready goes on the link that asks the consent, with its own fallback title');
select throws_ok($$select public.client_message_approve(pg_temp.deal('pick'), 'lenders_consent_ready', '{}', '{}', false)$$, 'FN010',
  'No open link of this deal asks Dana to allow the lenders. Press Ask Dana again.', 'with no consent asked, the Ask''s own words');
reset role;
select is((select jsonb_array_length(i) from private.client_message_link_items((select k from fx), (select link from phone), 'lenders_consent_ready', '{}') i), 2,
  '... and the send reads the link''s two consent requests (the advance''s and the card''s)');
-- the client agrees on the link (the capture adds the deal): package_check's application match then finds it for each lender named
insert into authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, captured_at)
  select r.client_id, (select dana from fx), pg_temp.deal('phone'), 'application', t.id, t.body_sha256, 'granted',
         r.scope || jsonb_build_object('opportunity_id', pg_temp.deal('phone')), now()
  from document_requests r join authorization_texts t on t.id = r.text_id
  where r.link_id = (select link from phone) and r.scope ->> 'product' = 'Merchant cash advance';
select is((select count(*)::int from fx, unnest(array[fx.harbor, fx.summit]) l
           where private.authorization_in_force(fx.k, fx.dana, 'application',
                   jsonb_build_object('opportunity_id', pg_temp.deal('phone'), 'product', 'Merchant cash advance', 'lender_ids', jsonb_build_array(l))) is not null), 2,
  'the consent given covers each lender named');
select is((select count(*)::int from fx where private.authorization_in_force(fx.k, fx.dana, 'application',
           jsonb_build_object('opportunity_id', pg_temp.deal('phone'), 'product', 'Merchant cash advance', 'lender_ids', jsonb_build_array(fx.pier))) is not null), 0,
  '... and no lender it does not name (the consent stays per lender)');

-- ---------------------------------------------------------------- fix round 1 (EN933, 1): a link handed out

select pg_temp.s();
select is(public.deal_links_handed_out(pg_temp.deal('phone')), '{}'::bigint[], 'the staff file''s applicant link, never handed out, is not counted');
reset role;
select public.link_token_add((select k from fx), (select link from phone), sha256('handed'), 'email'); -- the email's own token
select pg_temp.s();
select is(public.deal_links_handed_out(pg_temp.deal('phone')), array[(select link from phone)], 'once a token was handed out (the email, Copy link), it is');
select pg_temp.as('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.deal_links_handed_out(pg_temp.deal('phone'))$$, '42501', null, 'someone who does not reach the client reads none');
reset role;
-- fix round 2 (EN935, 2): funding_files (Funding HQ without the lender hub) counts an applicant's link only once a token of it was handed
-- out; a staff link of documents counts from the day it was made, as before
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_at, source)
  select o.client_id, o.contact_id, o.id, sha256('staff-docs'), now() + interval '14 days', now() - interval '9 days', 'staff' from opportunities o where o.name = 'pers';
insert into document_requests (client_id, link_id, kind, position, title, class, item_key)
  select client_id, id, 'document', 1, 'Business bank statements', 'bank_statement', 'bank_statements' from document_links where token_hash = sha256('staff-docs');
select pg_temp.s();
select is((select row(f.link_created_at is null, f.docs_requested)::text from funding_files() f where f.opportunity_id = pg_temp.deal('old')), '(t,0)',
  'the applicant''s link made at the save, never handed out, is no link of the file yet');
select is((select row(f.link_created_at = (select created_at from document_links where id = (select link from phone)), f.docs_requested)::text
           from funding_files() f where f.opportunity_id = pg_temp.deal('phone')), '(t,2)', 'once its token was handed out, it counts from the day it was made');
select is((select row(f.link_created_at = now() - interval '9 days', f.docs_requested)::text from funding_files() f where f.opportunity_id = pg_temp.deal('pers')),
  '(t,1)', 'a staff link of documents counts as before');
reset role;
-- fix round 1 (EN933, 5): each locks the deal only after its access check
select is((select string_agg(p.proname || ':' || (position('require_client_access' in p.prosrc) < position('for update' in p.prosrc))::text, ' | ' order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('application_ask', 'lenders_consent_ask')),
  'application_ask:true | lenders_consent_ask:true', 'the access check comes before the deal''s lock');

-- ---------------------------------------------------------------- Must fix 3: the client's choice opens Mark funded

select pg_temp.s();
select throws_ok($$select public.deal_mark_funded(pg_temp.deal('nopick'), (select harbor from fx), (now() at time zone 'America/Chicago')::date, 6000000, 5800000)$$, '22023',
  'Record the client''s choice first: Mark funded opens once the client has chosen this lender''s offer.', 'with no choice and no acceptance, Mark funded still waits');
-- fix round 1 (EN933, 3): a choice the lender declined since does not open it, in the refusal's own words (never the decline check's)
select throws_ok($$select public.deal_mark_funded(pg_temp.deal('gone'), (select harbor from fx), (now() at time zone 'America/Chicago')::date, 6000000, 5800000)$$, '22023',
  'Record the client''s choice first: Mark funded opens once the client has chosen this lender''s offer.', 'a choice of a declined submission does not open Mark funded');
select is((select s.status from submissions s where s.opportunity_id = pg_temp.deal('gone')), 'declined', '... and the declined submission stays declined');
select lives_ok($$select public.deal_mark_funded(pg_temp.deal('pick'), (select harbor from fx), (now() at time zone 'America/Chicago')::date, 6000000, 5800000)$$,
  'the client''s choice opens Mark funded, with nobody marking the submission accepted');
select is((select row(s.status, s.funded_at is not null)::text from submissions s where s.opportunity_id = pg_temp.deal('pick')), '(funded,t)',
  'Mark funded sets the chosen submission to funded');
select is((select row(o.status, o.custom ->> 'funded_amount')::text from opportunities o where o.id = pg_temp.deal('pick')), '(won,6000000)', '... and the deal is funded');
select is((select row(a.payback_cents, a.source)::text from funding_advances a where a.opportunity_id = pg_temp.deal('pick')), '(8100000,funded_here)',
  '... with our funding''s row from the chosen offer');
reset role;

select is((select string_agg(p.proname || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ','), ''), ' | ' order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('application_ask', 'lenders_consent_ask')),
  'application_ask:true:search_path="" | lenders_consent_ask:true:search_path=""', 'the two new functions are security definers with an empty search_path');
select is((select p.prosecdef::text || ':' || array_to_string(p.proconfig, ',') || ':' || has_function_privilege('anon', p.oid, 'execute')::text || ':' || has_function_privilege('authenticated', p.oid, 'execute')::text
           from pg_proc p where p.oid = 'public.deal_links_handed_out(bigint)'::regprocedure),
  'true:search_path="":false:true', 'deal_links_handed_out: a security definer with an empty search_path, for members, never anon');
select is((select string_agg(p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ':' || has_function_privilege('authenticated', p.oid, 'execute'), ' | ' order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('application_ask', 'lenders_consent_ask')),
  'application_ask:false:true | lenders_consent_ask:false:true', '... for members, never anon');

select * from finish();
rollback;
