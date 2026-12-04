begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(200);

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
-- broker P0 Task 12: the fee agreement is each broker's own; this file publishes one (rolled back with the file)
do $$ begin
  update private.platform_settings set fee_agreement = null where id;
  perform public.fee_agreement_publish(array['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.'],
    '{"fee_bp": 1000, "fee_basis": "funded_amount", "due_business_days": 2, "late_cents_per_business_day": 2500, "late_max_business_days": 100, "agreement_version": 1}');
end $$;

-- Task F1-2a (funding spec §11, §13, §15.5, §18.2, §21): the online application's data and the portal's. Fixtures (superuser; rolled back
-- at the end): agency 1 with owner M and staff S (assigned, no vault grant). Client F (funding, booking slug trifecta-funding, an own
-- account so its plan holds the lender hub), client H (hvac, slug hvac-co). F has the business and personal funding pipelines, the two
-- published texts the portal asks (data sharing, a soft credit check) and these contacts:
--   kim (known@example.test, no deal, a stored SSN), dee (dealt@example.test, an open business deal with an issued staff link),
--   tw1 and tw2 (both twin@example.test: tw1's open deal made 5 days ago, tw2's 1 day ago).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('33333333-3333-3333-3333-333333333333');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a, (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('33333333-3333-3333-3333-333333333333', 'staff')) v (u, r);
insert into clients (agency_id, name, timezone, pack_key, booking_slug, created_at)
  select a.id, v.n, 'America/New_York', v.p, v.s, now() - interval '400 days' from agencies a, (values ('F', 'funding', 'trifecta-funding'), ('H', 'hvac', 'hvac-co')) v (n, p, s);
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '33333333-3333-3333-3333-333333333333' from clients c where c.name = 'F';
insert into pipelines (client_id, key, name) select id, v.k, v.n from clients, (values ('business_funding', 'Business funding'), ('personal_funding', 'Personal funding')) v (k, n) where name = 'F';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind from pipelines p join (values
    ('business_funding', 'new_application', 1, 'open'), ('business_funding', 'pre_qualified', 2, 'open'), ('business_funding', 'docs_needed', 3, 'open'),
    ('business_funding', 'submitted', 7, 'open'), ('business_funding', 'changed_mind', 13, 'lost'), ('business_funding', 'did_not_finish', 15, 'lost'),
    ('personal_funding', 'new_application', 1, 'open'), ('personal_funding', 'changed_mind', 11, 'lost'),
    -- the same keys in personal funding, so only the pipeline's key keeps the sweep out of it
    ('personal_funding', 'submitted', 7, 'open'), ('personal_funding', 'did_not_finish', 15, 'lost')) v (pk, k, pos, kind) on v.pk = p.key;
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select c.id, v.k, v.t, v.t || ' body', sha256(convert_to(v.t || ' body', 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients c, (values ('data_sharing', 'Share my application'), ('credit_pull', 'A soft credit check')) v (k, t) where c.name = 'F';
insert into contacts (client_id, first_name, last_name, email, phone)
  select c.id, v.f, v.l, v.e, v.p from clients c, (values ('Kim', 'Known', 'known@example.test', '+12125550111'), ('Dee', 'Dealt', 'dealt@example.test', '+12125550112'),
    ('tw1', 'Twin', 'twin@example.test', null), ('tw2', 'Twin', 'twin@example.test', null)) v (f, l, e, p) where c.name = 'F';
insert into companies (client_id, name) select id, 'Dee Bakery LLC' from clients where name = 'F';
update contacts set company_id = (select id from companies) where first_name = 'Dee';
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, created_at)
  select k.client_id, p.id, s.id, k.id, k.first_name || '-file', now() - (case k.first_name when 'tw1' then 5 else 1 end) * interval '1 day'
  from contacts k join pipelines p on p.client_id = k.client_id and p.key = 'business_funding' join pipeline_stages s on s.pipeline_id = p.id and s.key = 'docs_needed'
  where k.first_name in ('Dee', 'tw1', 'tw2');
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || o.name, 'UTF8')), now() + interval '14 days' from opportunities o;
-- F2-H (Should fix 4): each is the applicant's link, which asks for the application (the one the submit continues)
insert into document_requests (client_id, link_id, kind, position, title) select client_id, id, 'application', 32, 'Review and sign' from document_links;
-- kim's stored SSN (sealed bytes stand-ins)
insert into vault_values (client_id, contact_id, kind, last4, received_on) select client_id, id, 'ssn', '1111', current_date - 30 from contacts where first_name = 'Kim';
insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version) select client_id, id, '\x01', '\x0a', 'v1' from vault_values;

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from contacts where first_name = 'Kim') as kim,
       (select id from contacts where first_name = 'Dee') as dee, (select id from contacts where first_name = 'tw1') as tw1,
       (select id from contacts where first_name = 'tw2') as tw2, (select id from opportunities where name = 'Dee-file') as dee_deal,
       (select id from document_links where token_hash = sha256('own-Dee-file'::bytea)) as dee_link,
       (select id from document_links where token_hash = sha256('own-tw2-file'::bytea)) as tw2_link;
grant select on fx to authenticated, service_role;

-- the hash a test token stands for
create function pg_temp.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
-- step 1's answers as the send route passes them (the zod output), with changes
create function pg_temp.answers(p_email text, p_change jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('first_name', 'Typed', 'last_name', 'Person', 'email', p_email, 'phone', '+12125550199', 'ownership_percent', 60,
                            'texts', true, 'marketing', true, 'utm_source', 'google', 'utm_medium', 'cpc', 'utm_campaign', 'spring', 'save', false) || p_change
$$;
-- EN662: the submit takes no token hash, so no browser that submits is ever handed one; p_token names the token a caller might hope to
-- hold (the tests check it opens nothing), and it never reaches the database
create function pg_temp.submit(p_email text, p_token text, p_change jsonb default '{}') returns text language sql as $$
  select public.funding_intake_submit('trifecta-funding', pg_temp.answers(p_email, p_change), '203.0.113.9', 'pgTAP browser', 1, sha256('form v1'::bytea))
$$;
-- a member's session: aal2 claims whose amr says TOTP was verified p_mfa_age seconds ago
create function pg_temp.as(p_user uuid, p_mfa_age int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2', 'amr', json_build_array(
    json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - p_mfa_age)))::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- a link found by a token, as every portal route finds it
create function pg_temp.link_of(p_token text) returns bigint language sql as $$ select (public.document_link_resolve(pg_temp.h(p_token))).link_id $$;
-- the queued system emails of a link
create function pg_temp.queued(p_link bigint) returns text language sql as $$
  select string_agg(m.template || ':' || m.approval || ':' || m.contact_id, ',' order by m.id) from public.client_messages m where m.link_id = p_link and m.status = 'queued'
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- grants, definers and the twin

select is((select string_agg(f || ':' || r || ':' || has_function_privilege(r, f, 'execute'), ',' order by f, r)
           from unnest(array['public.document_link_resolve(bytea)', 'public.link_token_add(bigint, bigint, bytea, text)', 'public.funding_intake_view(text)',
                             'public.funding_intake_take(text, text)', 'public.funding_intake_submit(text, jsonb, text, text, integer, bytea)',
                             'public.link_application_answers(bigint, bytea, integer, jsonb)', 'public.link_vault_value_set(bigint, bytea, jsonb)',
                             'public.link_close_file(bigint, bytea)', 'public.link_new_link_request(bytea)', 'public.link_preferences_set(bigint, bytea, boolean, boolean)',
                             'public.link_document_begin(bigint, bytea, bigint, text, integer, bytea, text)', 'public.link_document_complete(bigint, bytea, bigint)',
                             'public.link_authorize(bigint, bytea, bigint, text, text)', 'public.link_disclosure_key(bigint, bytea, bigint)',
                             'public.link_offer_choice(bigint, bytea, bigint, text, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute') <> (r = 'service_role')),
  null, 'every link and intake definer is the service role''s only');
select is((select has_function_privilege('anon', 'public.vault_value_review_decide(bigint, boolean)', 'execute')::text || ':'
                  || has_function_privilege('authenticated', 'public.vault_value_review_decide(bigint, boolean)', 'execute')),
  'false:true', 'a review is decided by members only, never anon');
select is((select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) from pg_proc p
           where p.proname in ('document_link_resolve', 'link_token_add', 'funding_intake_view', 'funding_intake_take', 'funding_intake_submit',
                               'link_application_answers', 'link_vault_value_set', 'vault_value_review_decide', 'link_close_file', 'link_new_link_request',
                               'link_preferences_set', 'link_document_begin', 'link_document_complete', 'link_authorize', 'link_disclosure_key', 'link_offer_choice')
             and not (p.prosecdef and p.proconfig = array['search_path=""'])),
  null, 'each is a definer with an empty search_path');
select is((select string_agg(p.oid::regprocedure::text, ',') from pg_proc p where p.proname = 'funding_intake_submit'),
  'funding_intake_submit(text,jsonb,text,text,integer,bytea)', 'EN662: the one submit takes no token hash: the browser that submits is never handed one');
select is((select string_agg(p.oid::regprocedure::text || ':' || r, ', ') from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
             and p.proname in ('document_link_by_token', 'document_link_take', 'link_token_insert', 'funding_abandoned_sweep', 'funding_intake_trim', 'funding_intake_client')),
  null, 'the private helpers are no API role''s');
select is(private.funding_item_keys(),
  -- the item keys
  array['bank_statements', 'owner_id', 'details', 'fee_agreement', 'owner_sign', 'articles', 'ein_letter', 'operating_agreement', 'tax_return', 'pnl_ytd', 'balance_sheet', 'debt_schedule',
        'merchant_statements', 'ar_aging', 'equipment_quote', 'sba_1919', 'sba_413', 'voided_check', 'landlord_letter', 'payoff_letter', 'other'],
  'the item keys equal the fixture (tests/fixtures/funding/item-keys.json)');
select is((select string_agg(r || ':' || has_table_privilege(r, 'private.document_link_tokens', 'select,insert,update,delete'), ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  'anon:false,authenticated:false,service_role:false', 'token rows are in schema private: no API role reads or writes them, only the definers');
select is((select has_column_privilege('authenticated', 'public.vault_value_reviews', 'last4', 'select')::text || ':'
                  || has_column_privilege('authenticated', 'public.vault_value_reviews', 'ciphertext', 'select') || ':'
                  || has_column_privilege('authenticated', 'public.vault_value_reviews', 'wrapped_key', 'select')),
  'true:false:false', 'a review''s sealed parts are no member''s, its metadata is');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, class, item_key) select f, dee_link, 'document', 40, 'X', 'business_document', 'nope' from fx$$,
  '23514', null, 'a request''s item key is one of the catalogue''s');
select throws_ok($$insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at, approval, link_id) select f, dee, 'status_update', 'status', 'T', now(), 'system', dee_link from fx$$,
  '23514', null, 'only the two system templates are system messages');
select throws_ok($$insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at, link_id) select f, dee, 'link_new', 'document', 'T', now(), dee_link from fx$$,
  '23514', null, 'a system template is never a person''s message (no member queues one)');

-- ---------------------------------------------------------------- the warnings' summary (§11.3)

-- L1 and L2 are active with an agreement; L3 has none, so it is not counted
insert into lenders (client_id, name, class, status) select f, v.n, 'term', 'active' from fx, (values ('L1'), ('L2'), ('L3')) v (n);
insert into lender_agreements (client_id, lender_id, status) select l.client_id, l.id, 'active' from lenders l where l.name in ('L1', 'L2');
insert into lender_criteria (client_id, lender_id, product, min_months, min_monthly_revenue_cents, min_score, max_positions, excluded_states, excluded_industries, sources)
  select l.client_id, l.id, 'Term loan', v.m, v.r, v.s, v.p, v.st, v.ind,
         (select jsonb_object_agg(k, '{"source": "Rate sheet", "verified_on": "2026-10-01"}'::jsonb)
          from unnest(array['min_months', 'min_monthly_revenue_cents', 'min_score', 'max_positions', 'excluded_states', 'excluded_industries']) k)
  from lenders l join (values
    ('L1', 6, 1000000, 550, 0, '{ND,SD}'::text[], '{Cannabis}'::text[]), ('L2', 24, 2000000, 600, 2, '{ND}', '{Cannabis,Firearms}'),
    ('L3', 1, 1, 300, 9, '{}', '{}')) v (n, m, r, s, p, st, ind) on v.n = l.name;
set local role service_role;
select is(public.funding_intake_view('trifecta-funding'),
  '{"business": "F", "summary": {"lenders": 2, "minMonths": 6, "maxMinMonths": 24, "minMonthlyRevenueCents": 1000000, "minScore": 550, "minMaxPositions": 0,
    "excludedStates": ["ND"], "excludedIndustries": ["Cannabis"]}}'::jsonb,
  'the summary: the lowest bars every lender states, the highest minimum age, the lowest cap, what every lender excludes; no lender named');
select is(public.funding_intake_view('hvac-co'), null, 'no summary for a page that does not exist');
reset role;
insert into lender_criteria (client_id, lender_id, product) select l.client_id, l.id, 'Equipment' from lenders l where l.name = 'L2';
set local role service_role;
select is((select x - 'lenders' from jsonb_extract_path(public.funding_intake_view('trifecta-funding'), 'summary') x),
  '{"minMonths": null, "maxMinMonths": null, "minMonthlyRevenueCents": null, "minScore": null, "minMaxPositions": 0, "excludedStates": [], "excludedIndustries": []}'::jsonb,
  'a criterion a lender leaves unstated never warns');
reset role;
delete from lenders where name in ('L1', 'L2', 'L3');

-- ---------------------------------------------------------------- the take: 5 an hour per IP, 200 a day per client (§11.5)

set local role service_role;
select is(public.funding_intake_take('hvac-co', '203.0.113.1'), 'gone', 'an application exists only for a client on the funding pack');
select is(public.funding_intake_take('no-such-client', '203.0.113.1'), 'gone', 'or an unknown slug');
select is((select array_agg(public.funding_intake_take('trifecta-funding', '198.51.100.7')) from generate_series(1, 6)),
  array[null, null, null, null, null, 'ip'], 'the sixth try in an hour from one IP is refused');
select is(public.funding_intake_take('trifecta-funding', '198.51.100.8'), null, 'another IP still gets in');
-- QF-3 SL4: the per-address cap counts every try; the per-client cap counts only saved applications (a 'funding.intake' audit row from the
-- form), so junk from many addresses can no longer close the form for real applicants
reset role;
insert into private.funding_intake_hits (client_id, ip_hash) select f, sha256(convert_to('ip-' || g, 'UTF8')) from fx, generate_series(1, 300) g;
set local role service_role;
select is(public.funding_intake_take('trifecta-funding', '192.0.2.1'), null, 'SL4: 300 tries today from other addresses that saved nothing leave the form open');
reset role;
insert into audit_log (agency_id, client_id, action, object_type, object_id, after)
  select c.agency_id, c.id, 'funding.intake', 'opportunity', 'qf3-' || g, '{"source": "form", "path": "new"}' from fx join clients c on c.id = fx.f, generate_series(1, 200) g;
set local role service_role;
select is(public.funding_intake_take('trifecta-funding', '192.0.2.2'), 'client', 'the client''s 200 saved applications in a day close it to the 201st');
reset role;
update audit_log set created_at = now() - interval '25 hours' where object_id like 'qf3-%';
set local role service_role;
select is(public.funding_intake_take('trifecta-funding', '192.0.2.3'), null, '... and saved applications older than a day do not count');
reset role;
delete from audit_log where object_id like 'qf3-%';
delete from private.funding_intake_hits;
insert into private.funding_intake_hits (client_id, ip_hash, at) select f, sha256('old'::bytea), now() - interval '2 days' from fx;
set local role service_role;
select is(public.funding_intake_take('trifecta-funding', '192.0.2.50'), null, 'a try is counted');
reset role;
select is((select count(*)::int from private.funding_intake_hits where at < now() - interval '1 day'), 0, 'hits older than a day go with the next take');

-- ---------------------------------------------------------------- a new person: the portal at once (§11.4)

set local role service_role;
select is(pg_temp.submit('nina@example.test', 'tok-nina', '{"first_name": "Nina", "last_name": "New"}'), 'email', 'EN662: a new person is told to check their email, as everyone is');
reset role;
create temp table nina as
select k.id as contact, o.id as deal, l.id as link from contacts k join opportunities o on o.contact_id = k.id join document_links l on l.opportunity_id = o.id
where k.email = 'nina@example.test';
grant select on nina to authenticated, service_role;
select is((select count(*)::int from nina), 1, 'one contact, one deal, one link');
select is((select concat_ws(':', k.first_name, k.last_name, k.phone, k.source, k.custom ->> 'ownership_percent', k.custom ->> 'lead_source_detail') from contacts k, nina where k.id = nina.contact),
  'Nina:New:+12125550199:Online application:60:Online application · google / cpc / spring', 'the contact as typed, with the share and the lead source');
select is((select concat_ws(':', p.key, s.key, o.status, o.name) from opportunities o join pipelines p on p.id = o.pipeline_id join pipeline_stages s on s.id = o.stage_id, nina where o.id = nina.deal),
  'business_funding:new_application:open:Nina New', 'a business funding deal at New Application, named after the person');
select is((select concat_ws(':', l.source, l.contact_id = nina.contact, l.created_by is null, l.expires_at > now() + interval '13 days') from document_links l, nina where l.id = nina.link),
  'online_application:t:t:t', 'the portal link: from the online application, 14 days');
select is((select count(*)::int from private.document_link_tokens t, nina where t.link_id = nina.link), 0,
  'EN662: the browser that submitted holds no token: the link has none until its email is sent');
select is((select string_agg(concat_ws(':', r.kind, r.item_key, r.class, r.authorization_kind, r.scope ->> 'pull_type'), ',' order by r.position) from document_requests r, nina where r.link_id = nina.link),
  'details:details,document:bank_statements:bank_statement,document:owner_id:identity,authorization:data_sharing,authorization:credit_pull:soft,authorization:fee_agreement:fee_terms,application',
  'the portal''s first requests (§14.4): the secure details, statements, an ID, the two permissions, the fee agreement (F2-B) and the application');
select is((select string_agg(concat_ws(':', c.channel, c.purpose, c.status, c.source), ',' order by c.channel, c.purpose) from consents c, nina where c.contact_id = nina.contact),
  'email:transactional:granted:online application,voice:transactional:granted:online application',
  'EN665 (a): at submit only the transactional rows; no marketing and no texts on a browser''s word');
select is((select string_agg(h.channel || ':' || h.purpose || ':' || (h.link_id = nina.link), ',' order by h.channel, h.purpose) from private.funding_intake_held_consents h, nina where h.contact_id = nina.contact),
  'email:marketing:true,sms:transactional:true,voice:marketing:true', 'EN665 (a): the ticked boxes wait for the inbox, held on the file''s link');
select is((select string_agg(r || ':' || has_table_privilege(r, 'private.funding_intake_held_consents', 'select'), ',' order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  'anon:false,authenticated:false,service_role:false', 'EN665 (a): where no API role reads them');
select is((select string_agg(a.body ->> 'text', ' | ') from activities a, nina where a.opportunity_id = nina.deal and a.type = 'note'),
  'Ticked on the online application, waiting for the applicant to continue from the emailed link: other funding options by email and phone; texts.', 'EN667 R2-m2: one deal note names the boxes held, so staff can see them');
select is((select bool_and(c.evidence = 'online application form v1, text sha256 ' || encode(sha256('form v1'::bytea), 'hex') || ', ip 203.0.113.9, browser pgTAP browser')
           from consents c, nina where c.contact_id = nina.contact), true, 'each with its evidence: the form, its text''s SHA-256, the IP and the browser');
select is((select string_agg(concat_ws(':', a.action, a.object_type, a.object_id = nina.deal::text, a.actor_user_id is null, a.after ->> 'source'), ',') from audit_log a, nina where a.action = 'funding.intake'),
  'funding.intake:opportunity:t:t:form', 'one audit row, no actor, source form');
select is((select pg_temp.queued(nina.link) || ':' || (select count(*) from client_messages m where m.contact_id = nina.contact) from nina),
  'application_continue:system:' || (select contact from nina) || ':1', 'EN662: exactly one continue email, to the typed address');
-- the send adds the emailed token (src/lib/connectors/client-messages.ts), which is how Nina gets in
set local role service_role;
select lives_ok($q$select public.link_token_add(f, (select link from nina), pg_temp.h('tok-nina'), 'continue') from fx$q$, 'the continue email''s send adds its token');
select is(pg_temp.link_of('tok-nina'), (select link from nina), 'the emailed token opens the portal');
reset role;

set local role service_role;
select is(pg_temp.submit('sol@example.test', 'tok-sol', '{"first_name": "Sol", "save": true, "texts": false, "marketing": false}'), 'email',
  'Save and finish later: Check your email');
reset role;
select is((select pg_temp.queued(l.id) || ':' || (select count(*) from private.document_link_tokens t where t.link_id = l.id) from document_links l join contacts k on k.id = l.contact_id where k.email = 'sol@example.test'),
  'application_continue:system:' || (select id from contacts where email = 'sol@example.test') || ':0', 'the continue email is queued, and the browser''s token is never stored');
select is((select string_agg(c.channel || ':' || c.purpose, ',' order by c.channel) from consents c join contacts k on k.id = c.contact_id where k.email = 'sol@example.test'),
  'email:transactional,voice:transactional', 'boxes left unticked write no optional consent');
select is((select count(*)::int from activities a join opportunities o on o.id = a.opportunity_id join contacts k on k.id = o.contact_id
           where k.email = 'sol@example.test' and a.type = 'note'), 0, 'EN667 R2-m2: and no note when no box was ticked');

set local role service_role;
select throws_ok($$select pg_temp.submit('not-an-email', 'tok-x')$$, '22023', null, 'the definer re-checks the email');
select throws_ok($$select pg_temp.submit('ssn@example.test', 'tok-x', '{"last_name": "123-45-6789"}')$$, '22023', null, 'and keeps identity numbers out of every text');
select throws_ok($$select pg_temp.submit('share@example.test', 'tok-x', '{"ownership_percent": 0}')$$, '22023', null, 'and the share''s bounds');
select is(public.funding_intake_submit('hvac-co', pg_temp.answers('h@example.test'), '1.2.3.4', 'ua', 1, sha256('x'::bytea)), 'gone',
  'another pack''s slug gets nothing');
reset role;

-- ---------------------------------------------------------------- C1: an email already on file gets the continue email, and no access

-- EN661 m-6: the row version too: xmin, and ctid (inside this one transaction xmin never moves, but any update, even one that changes no
-- value, puts the row at a new ctid)
create function pg_temp.row_of(p_first text) returns jsonb language sql as $$
  select to_jsonb(k) || jsonb_build_object('xmin', k.xmin::text, 'ctid', k.ctid::text) from public.contacts k where k.first_name = p_first
$$;
create temp table kim_before as select pg_temp.row_of('Kim') as row;
set local role service_role;
select is(pg_temp.submit('known@example.test', 'tok-c1-kim', '{"first_name": "Mallory", "last_name": "Other", "phone": "+12125550666"}'), 'email',
  'C1: a contact with no open deal: Check your email');
reset role;
select is(pg_temp.link_of('tok-c1-kim'), null, 'C1: the caller''s token opens nothing');
select is((select count(*)::int from private.document_link_tokens where token_hash = pg_temp.h('tok-c1-kim')), 0, 'C1: and is stored nowhere');
select is(pg_temp.row_of('Kim'), (select row from kim_before), 'C1: nothing on the contact changed, not even its row version (m-6)');
select is((select count(*)::int from contacts where email_key = 'known@example.test'), 1, 'C1: no second contact');
select is((select count(*)::int from consents c, fx where c.contact_id = fx.kim), 0, 'C1: no consent written on that contact');
select is((select concat_ws(':', p.key, s.key, l.source, pg_temp.queued(l.id)) from opportunities o join pipelines p on p.id = o.pipeline_id join pipeline_stages s on s.id = o.stage_id
           join document_links l on l.opportunity_id = o.id, fx where o.contact_id = fx.kim),
  'business_funding:new_application:online_application:application_continue:system:' || (select kim from fx),
  'C1: a new business deal and link for that contact, and the continue email to it');
select is((select a.body ->> 'text' from activities a join opportunities o on o.id = a.opportunity_id, fx where o.contact_id = fx.kim and a.type = 'note'),
  'Typed on the online application, not verified: name Mallory Other, phone +12125550666; texts box ticked; other funding options box ticked.',
  'C1: what was typed is a deal note for staff');

create temp table dee_before as select pg_temp.row_of('Dee') as row;
set local role service_role;
select is(pg_temp.submit('Dealt@Example.TEST', 'tok-c1-dee', '{"phone": "+12125550667"}'), 'email', 'C1: a contact with an open deal, typed in other case: Check your email (m2)');
reset role;
select is(pg_temp.link_of('tok-c1-dee'), null, 'C1: the caller''s token opens nothing');
select is(pg_temp.row_of('Dee'), (select row from dee_before), 'C1: nothing on the contact changed, not even its row version (m-6)');
select is((select count(*)::int || ':' || pg_temp.queued(fx.dee_link) from opportunities o, fx where o.contact_id = fx.dee group by fx.dee_link),
  '1:application_continue:system:' || (select dee from fx), 'C1: no new deal; the continue email goes on the deal''s own link');

set local role service_role;
select is(pg_temp.submit('twin@example.test', 'tok-twin'), 'email', 'm2: two contacts share an email');
reset role;
select is((select string_agg(m.contact_id::text, ',') from client_messages m where m.template = 'application_continue' and m.contact_id in ((select tw1 from fx), (select tw2 from fx))),
  (select tw2::text from fx), 'm2: one continue email, for the contact with the newest open deal');

set local role service_role;
select is((select string_agg(pg_temp.submit('dealt@example.test', 'tok-again-' || g), ',') from generate_series(1, 3) g), 'email,email,email', 'the page says the same each time');
reset role;
select is((select count(*)::int from client_messages m, fx where m.link_id = fx.dee_link), 3, 'the fourth continue or new-link email in 24 hours is not queued');

-- ---------------------------------------------------------------- EN661 C-1, EN662: a stranger who types an email first gets nothing; only the inbox opens the file

-- m-2: the submit takes an advisory lock on (client, email) before it looks the email up, so two first submits of one new email run in turn
create temp table locks_before as select count(*)::int as n from pg_locks where locktype = 'advisory' and pid = pg_backend_pid();
set local role service_role;
select is(pg_temp.submit('victim@example.test', 'tok-mallory', '{"first_name": "Mallory"}'), 'email', 'C-1: a stranger types an email not on file first: Check your email');
reset role;
select is((select count(*)::int from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()) - (select n from locks_before), 1,
  'm-2: the submit held an advisory lock on the client and the email');
select ok(exists (select 1 from pg_locks l, (select hashtextextended('funding_intake:' || (select f from fx) || ':victim@example.test', 0) as k) x
                  where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1 and l.granted
                    and l.classid::text::bigint = (x.k >> 32) & 4294967295 and l.objid::text::bigint = x.k & 4294967295),
  'R-m2: the lock is keyed on the client and the email (another email takes another lock, above, and never waits for this one)');
create temp table locks_mid as select count(*)::int as n from pg_locks where locktype = 'advisory' and pid = pg_backend_pid();
select is((select count(*)::int from private.document_link_tokens t join document_links l on l.id = t.link_id join contacts k on k.id = l.contact_id
           where k.email = 'victim@example.test'), 0, 'C-1: her browser holds no token: the new file has none until its email is sent');
select is(pg_temp.link_of('tok-mallory'), null, 'C-1: whatever she holds opens nothing');
set local role service_role;
select is(pg_temp.submit('victim@example.test', 'tok-victim', '{"first_name": "Vera"}'), 'email', 'C-1: the owner of the address applies: Check your email');
reset role;
select is((select count(*)::int from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()) - (select n from locks_mid), 0,
  'R-m2: a second submit of the same email takes the same lock, so it would wait for the first');
select is(array[pg_temp.link_of('tok-mallory'), pg_temp.link_of('tok-victim')], array[null, null]::bigint[], 'C-1: neither browser holds a way in');
select is((select pg_temp.queued(l.id) from document_links l join contacts k on k.id = l.contact_id where k.email = 'victim@example.test'),
  (select 'application_continue:system:' || id || ',application_continue:system:' || id from contacts where email = 'victim@example.test'),
  'C-1: both continue emails go to the address, one per submit, and to no one else');
set local role service_role;
select lives_ok($q$select public.link_token_add(k.client_id, l.id, pg_temp.h('tok-inbox'), 'continue') from document_links l join contacts k on k.id = l.contact_id
  where k.email = 'victim@example.test'$q$, 'the send adds the emailed token');
select isnt(pg_temp.link_of('tok-inbox'), null, 'C-1: the token in the inbox is the only way in');
reset role;

-- ---------------------------------------------------------------- EN661 I-2: a file whose link staff turned off stays off

insert into contacts (client_id, first_name, last_name, email) select fx.f, v.fn, v.ln, v.em from fx, (values ('Tia', 'Off', 'tia@example.test'), ('Uma', 'Bare', 'uma@example.test')) v (fn, ln, em);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, k.first_name || '-file' from contacts k join pipelines p on p.client_id = k.client_id and p.key = 'business_funding'
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'docs_needed' where k.first_name in ('Tia', 'Uma');
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, revoked_at)
  select o.client_id, o.contact_id, o.id, pg_temp.h('own-Tia-file'), now() + interval '14 days', now() from opportunities o where o.name = 'Tia-file';
insert into document_requests (client_id, link_id, kind, position, title)
  select l.client_id, l.id, 'application', 1, 'Review and sign' from document_links l where l.token_hash = pg_temp.h('own-Tia-file'); -- the applicant's link
set local role service_role;
select is(pg_temp.submit('tia@example.test', 'tok-tia'), 'email', 'I-2: a file whose only link is turned off: Check your email, as always');
select is(pg_temp.submit('uma@example.test', 'tok-uma'), 'email', 'I-2: a file that never had a link: Check your email');
reset role;
select is((select string_agg((l.revoked_at is not null)::text, ',') from document_links l join opportunities o on o.id = l.opportunity_id where o.name = 'Tia-file'), 'true',
  'I-2: the turned-off file gets no new link');
select is((select count(*)::int from client_messages m join opportunities o on o.id = m.opportunity_id where o.name = 'Tia-file'), 0, 'I-2: and no email');
select is((select string_agg(t.title, ',') from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Tia-file'),
  'Someone asked to continue this file on the online application; its link is turned off', 'I-2: a staff task instead');
select is((select count(*)::int from activities a join opportunities o on o.id = a.opportunity_id where o.name = 'Tia-file' and a.type = 'note'), 1, 'I-2: and the deal note');
update tasks t set done_at = now() from opportunities o where o.id = t.opportunity_id and o.name = 'Tia-file' and t.engine_key like 'intake_link_off:%';
set local role service_role;
select is(pg_temp.submit('tia@example.test', 'tok-tia-2'), 'email', 'R-m2: asked again after staff closed the task');
reset role;
select is((select string_agg((t.done_at is null)::text, ',') from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Tia-file'), 'true',
  'R-m2: the one task reopens');
-- R-m1: staff made a link for Ace on a deal whose contact is now Vic; Vic applies online and gets his own link, not a "turned off" task
insert into contacts (client_id, first_name, last_name, email) select fx.f, v.fn, v.ln, v.em from fx, (values ('Ace', 'First', 'ace@example.test'), ('Vic', 'Second', 'vic@example.test')) v (fn, ln, em);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, 'Vic-file' from contacts k join pipelines p on p.client_id = k.client_id and p.key = 'business_funding'
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'docs_needed' where k.first_name = 'Vic';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select o.client_id, (select id from contacts where first_name = 'Ace'), o.id, pg_temp.h('own-Ace-link'), now() + interval '14 days' from opportunities o where o.name = 'Vic-file';
set local role service_role;
select is(pg_temp.submit('vic@example.test', 'tok-vic'), 'email', 'R-m1: the deal''s new contact applies');
reset role;
select is((select concat_ws(':', l.source, pg_temp.queued(l.id)) from document_links l join opportunities o on o.id = l.opportunity_id
           where o.name = 'Vic-file' and l.contact_id = (select id from contacts where first_name = 'Vic')),
  'staff:application_continue:system:' || (select id from contacts where first_name = 'Vic'), 'R-m1: he gets his own link and the continue email');
select is((select count(*)::int from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Vic-file' and t.engine_key like 'intake_link_off:%'), 0,
  'R-m1: and no "its link is turned off" task, since none of his links is');
select is((select concat_ws(':', l.source, l.revoked_at is null, pg_temp.queued(l.id)) from document_links l join opportunities o on o.id = l.opportunity_id where o.name = 'Uma-file'),
  'staff:t:application_continue:system:' || (select id from contacts where first_name = 'Uma'), 'a file that never had a link gets one (a staff file stays one), and the continue email');
-- F2-H (Should fix 4): Fay's file has only a link that asks the fee agreement (fee_agreement_ask's own): the submit makes the application's link
-- and continues there, so the fee-only link never takes the application's place; a turned-off fee-only link is not the application's either
insert into contacts (client_id, first_name, last_name, email) select fx.f, v.fn, 'Fee', v.em from fx, (values ('Fay', 'fay@example.test'), ('Gus', 'gus@example.test')) v (fn, em);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, k.first_name || '-file' from contacts k join pipelines p on p.client_id = k.client_id and p.key = 'business_funding'
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'docs_needed' where k.first_name in ('Fay', 'Gus');
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, revoked_at)
  select o.client_id, o.contact_id, o.id, pg_temp.h('fee-' || o.name), now() + interval '14 days', case o.name when 'Gus-file' then now() end
  from opportunities o where o.name in ('Fay-file', 'Gus-file');
insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select l.client_id, l.id, 'authorization', 1, 'Fee agreement', 'fee_terms', private.fee_agreement_text_id(l.client_id), private.fee_agreement_terms()
  from document_links l where l.token_hash in (pg_temp.h('fee-Fay-file'), pg_temp.h('fee-Gus-file'));
set local role service_role;
select is(pg_temp.submit('fay@example.test', 'tok-fay') || pg_temp.submit('gus@example.test', 'tok-gus'), 'emailemail', 'F2-H: Fay and Gus apply on files with a fee-only link');
reset role;
select is((select string_agg(concat_ws(':', l.source, l.token_hash = pg_temp.h('fee-Fay-file'), coalesce(pg_temp.queued(l.id), '-'),
                                       (select string_agg(r.kind, ',' order by r.position) from document_requests r where r.link_id = l.id)), ' | ' order by l.id)
           from document_links l join opportunities o on o.id = l.opportunity_id where o.name = 'Fay-file'),
  'staff:t:-:authorization | staff:f:application_continue:system:' || (select id from contacts where first_name = 'Fay') || ':details,document,document,authorization,authorization,authorization,application',
  'F2-H: Fay''s fee-only link is left as it is; a link of the application''s own gets the continue email');
select is((select count(*)::int from document_links l join opportunities o on o.id = l.opportunity_id where o.name = 'Gus-file' and l.revoked_at is null
             and exists (select 1 from document_requests r where r.link_id = l.id and r.kind = 'application'))
          || ':' || (select count(*)::int from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'Gus-file' and t.engine_key like 'intake_link_off:%'),
  '1:0', 'F2-H: a turned-off fee-only link is not the application''s turned off: Gus gets the application''s link, no "turned off" task');

-- ---------------------------------------------------------------- tokens (I2, R3)

insert into private.document_link_tokens (client_id, link_id, token_hash, expires_at, reason)
  select f, dee_link, pg_temp.h(v.t), v.e, 'email' from fx, (values ('tok-dee-1', now() + interval '3 days'), ('tok-dee-2', now() + interval '9 days'),
                                                                   ('tok-dee-old', now() - interval '1 day')) v (t, e);
set local role service_role;
select is(array[pg_temp.link_of('tok-dee-1'), pg_temp.link_of('tok-dee-2'), pg_temp.link_of('own-Dee-file')], array_fill((select dee_link from fx), array[3]),
  'two tokens of one link both work, and the link''s own first hash still does');
select is(pg_temp.link_of('tok-dee-old'), null, 'an expired token opens nothing');
select is(pg_temp.link_of('never-issued'), null, 'nor does an unknown one');
reset role;
update document_links l set expires_at = now() + interval '1 day' from fx where l.id = fx.dee_link; -- a link a day from its end
set local role service_role;
select lives_ok($$select public.link_token_add(f, dee_link, pg_temp.h('tok-pushed'), 'email') from fx$$, 'the send path adds a token');
reset role;
select is((select l.expires_at = t.expires_at and t.expires_at > now() + interval '13 days' from document_links l join private.document_link_tokens t on t.link_id = l.id, fx
           where l.id = fx.dee_link and t.token_hash = pg_temp.h('tok-pushed')),
  true, 'R3: the token''s expiry is pushed onto the link''s');
set local role service_role;
select throws_ok($$select public.link_token_add(f, dee_link, pg_temp.h('tok-intake'), 'intake') from fx$$, '22023', null, 'the intake token is the submit''s alone');
select throws_ok($$select public.link_token_add(f, dee_link, '\x01', 'email') from fx$$, '22023', null, 'a token hash is 32 bytes');

-- Email me a new link: any token the link still has a record of, expired or not; only to the email on file (§13.1)
select lives_ok($$select public.link_new_link_request(pg_temp.h('tok-dee-old'))$$, 'an expired token asks for a new link');
reset role;
select is((select count(*)::int from client_messages m, fx where m.link_id = fx.dee_link and m.template = 'link_new'), 0,
  'which waits: this link already had 3 system emails today');
delete from client_messages m using fx where m.link_id = fx.dee_link;
set local role service_role;
select lives_ok($$select public.link_new_link_request(pg_temp.h('tok-dee-old'))$$, 'asked again under the limit');
select lives_ok($$select public.link_new_link_request(pg_temp.h('never-issued'))$$, 'an unknown token says nothing either');
reset role;
select is((select string_agg(m.template || ':' || m.contact_id || ':' || m.approval, ',') from client_messages m where m.template = 'link_new'),
  'link_new:' || (select dee from fx) || ':system', 'one new-link email, to the deal''s contact');
select is((select count(*)::int from audit_log where action = 'funding.link_resend' and actor_user_id is null), 1, 'the resend is audited');

-- R3: a token emailed on day 10 keeps the deal's one link: a stip and an offer asked on day 20 land on it; its own first hash ended on day 14
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select o.client_id, o.pipeline_id, o.stage_id, o.contact_id, 'day20' from opportunities o, fx where o.id = fx.dee_deal;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_at, issued_at)
  select client_id, contact_id, id, pg_temp.h('own-day20'), now() + interval '4 days', now() - interval '20 days', now() - interval '20 days' from opportunities where name = 'day20';
insert into private.document_link_tokens (client_id, link_id, token_hash, expires_at, reason, created_at)
  select l.client_id, l.id, pg_temp.h('tok-day10'), now() + interval '4 days', 'email', now() - interval '10 days' from document_links l where l.token_hash = pg_temp.h('own-day20');
insert into lenders (client_id, name, class, status) select f, 'Example Capital (Demo)', 'term', 'active' from fx;
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at)
  select o.client_id, o.id, l.id, 'Term loan', '{}', 'offer', now() from opportunities o join lenders l on l.client_id = o.client_id where o.name = 'day20';
insert into offers (client_id, submission_id, opportunity_id, amount_cents) select client_id, id, opportunity_id, 1000000 from submissions;
insert into submission_stips (client_id, submission_id, title) select client_id, id, 'Voided check' from submissions;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 0); end $$;
select is((select stip_ask_client((select id from submission_stips), now() + interval '14 days', now() + interval '2 days')), null, 'R3: a stip on day 20 makes no new link');
select is((select offer_publish((select id from offers), null, null, now() + interval '14 days')), null, 'R3: nor does an offer on day 20');
reset role;
select is((select string_agg(r.kind, ',' order by r.position) from document_requests r join document_links l on l.id = r.link_id where l.token_hash = pg_temp.h('own-day20')),
  'stip,offer', 'R3: both landed on the link the client already has');
set local role service_role;
select is(array[pg_temp.link_of('tok-day10') is not null, pg_temp.link_of('own-day20') is null], array[true, true],
  'R3: the day-10 token works; the link''s own first hash ended 14 days after it was issued');

-- the six link definers find the link through the one check: a token row works, an expired one does not
reset role;
insert into document_requests (client_id, link_id, kind, position, title, class) select f, dee_link, 'document', 30, 'Tax return', 'tax_return' from fx;
set local role service_role;
select is((select count(*)::int from public.link_document_begin((select f from fx), pg_temp.h('tok-dee-2'),
             (select id from document_requests where title = 'Tax return'), 'application/pdf', 1000, '\x01', 'v1')), 1, 'link_document_begin takes a token row');
select throws_ok($$select public.link_document_begin(f, pg_temp.h('tok-dee-old'), (select id from document_requests where title = 'Tax return'), 'application/pdf', 1000, '\x01', 'v1') from fx$$,
  '22023', 'link not found', 'and refuses an expired one');
select lives_ok($$select public.link_document_complete(f, pg_temp.h('tok-dee-2'), (select vault_document_id from document_requests where title = 'Tax return')) from fx$$,
  'link_document_complete takes a token row');
select throws_ok($$select public.link_document_complete(f, pg_temp.h('tok-dee-old'), 1) from fx$$, '22023', 'link not found', 'and refuses an expired one');
reset role;
insert into document_requests (client_id, link_id, kind, position, authorization_kind, text_id, scope)
  select f, dee_link, 'authorization', 31, 'credit_pull', (select id from authorization_texts where kind = 'credit_pull'), '{"pull_type": "soft"}' from fx;
set local role service_role;
select throws_ok($$select public.link_authorize(f, pg_temp.h('tok-dee-old'), (select id from document_requests where position = 31 and link_id = dee_link), '1.2.3.4', 'ua') from fx$$,
  '22023', 'link not found', 'link_authorize refuses an expired token row');
select ok((select public.link_authorize(f, pg_temp.h('tok-dee-2'), (select id from document_requests where position = 31 and link_id = dee_link), '1.2.3.4', 'ua') from fx) > 0,
  'and takes a live one');
select throws_ok($$select public.link_offer_choice(f, pg_temp.h('tok-day20-old'), (select id from offers), 'accepted', 'ua') from fx$$, '22023', 'offer not found',
  'link_offer_choice refuses a token it does not know');
select lives_ok($$select public.link_offer_choice(f, pg_temp.h('tok-day10'), (select id from offers), 'accepted', 'ua') from fx$$, 'and takes a token row');
select throws_ok($$select public.link_disclosure_key(f, pg_temp.h('own-day20'), (select id from offers)) from fx$$, '22023', 'offer not found',
  'link_disclosure_key refuses the expired own hash');
select throws_ok($$select public.link_disclosure_open(f, pg_temp.h('own-day20'), (select id from offers)) from fx$$, '22023', 'offer not found',
  'link_disclosure_open (through link_disclosure_key) too');

-- ---------------------------------------------------------------- the secure details (§13.4, C1)

-- p_values as the details route passes them: kind, last4 and the sealed parts (base64 stand-ins)
create function pg_temp.value(p_kind text, p_last4 text) returns jsonb language sql as $$
  select jsonb_build_object('kind', p_kind, 'last4', p_last4, 'ciphertext', encode('\x0b0c'::bytea, 'base64'), 'wrapped_key', encode('\x02'::bytea, 'base64'), 'kek_version', 'v1')
$$;
grant execute on function pg_temp.value(text, text) to service_role;
set local role service_role;
select is((select public.link_vault_value_set(f, pg_temp.h('tok-nina'), jsonb_build_array(pg_temp.value('ssn', '6789'))) from fx),
  '{"values": [{"kind": "ssn", "last4": "6789", "on_file": false}]}', 'a new number is stored, and answered as its last 4 only');
reset role;
select is((select concat_ws(':', v.kind, v.last4, encode(s.ciphertext, 'hex'), s.kek_version) from vault_values v join private.vault_secrets s on s.value_id = v.id, nina where v.contact_id = nina.contact),
  'ssn:6789:0b0c:v1', 'sealed as the vault seals it');
select is((select string_agg(concat_ws(':', l.item_kind, l.action, l.user_id is null), ',') from vault_access_log l join vault_values v on v.id = l.item_id and v.client_id = l.client_id and l.item_kind = 'value', nina where v.contact_id = nina.contact),
  'value:upload:t', 'and logged as an upload with the link as the actor');
select is((select r.status from document_requests r, nina where r.link_id = nina.link and r.kind = 'details'), 'needed', 'the item stays open until every number is in');
set local role service_role;
select lives_ok($$select public.link_vault_value_set(f, pg_temp.h('tok-nina'), jsonb_build_array(pg_temp.value('dob', '1984'), pg_temp.value('ein', '4321'))) from fx$$, 'the rest');
reset role;
select is((select r.status from document_requests r, nina where r.link_id = nina.link and r.kind = 'details'), 'done', 'every number in: the item is done');

-- C1: a stored number is never replaced from the portal
-- kim's link (made by the C1 submit, with the details item) gets a token, as its continue email would
insert into private.document_link_tokens (client_id, link_id, token_hash, expires_at, reason)
  select l.client_id, l.id, pg_temp.h('tok-kim'), now() + interval '14 days', 'continue' from document_links l join opportunities o on o.id = l.opportunity_id, fx where o.contact_id = fx.kim;
create temp table kim_value as select v.last4, s.ciphertext, s.wrapped_key from vault_values v join private.vault_secrets s on s.value_id = v.id, fx where v.contact_id = fx.kim;
set local role service_role;
select is((select public.link_vault_value_set(f, pg_temp.h('tok-kim'), jsonb_build_array(pg_temp.value('ssn', '9999'))) from fx),
  '{"values": [{"kind": "ssn", "last4": "9999", "on_file": true}]}', 'C1: a number already on file goes to review');
reset role;
select is((select row(v.last4, s.ciphertext, s.wrapped_key)::text from vault_values v join private.vault_secrets s on s.value_id = v.id, fx where v.contact_id = fx.kim),
  (select row(last4, ciphertext, wrapped_key)::text from kim_value), 'C1: the stored value is unchanged');
select is((select concat_ws(':', r.kind, r.last4, encode(r.ciphertext, 'hex'), r.link_id is not null) from vault_value_reviews r, fx where r.contact_id = fx.kim),
  'ssn:9999:0b0c:t', 'C1: one review row, sealed the same way');
select is((select string_agg(t.title, ',') from tasks t, fx where t.contact_id = fx.kim and t.engine_key like 'vault_review:%'),
  'Check a new SSN given on the portal for Kim Known', 'C1: and a staff task');

-- the details limit: 10 tries an hour per link (m3)
set local role service_role;
select is((select string_agg(coalesce(public.link_vault_value_set(f, pg_temp.h('tok-kim'), jsonb_build_array(pg_temp.value('dob', '1980'))) ->> 'limited', 'ok'), ',' order by g)
           from fx, generate_series(1, 10) g), 'ok,ok,ok,ok,ok,ok,ok,ok,ok,true', 'm3: the eleventh details post in an hour for one link is refused');
select throws_ok($$select public.link_vault_value_set(f, pg_temp.h('tok-day10'), jsonb_build_array(pg_temp.value('ssn', '1234'))) from fx$$, '22023', null,
  'a link that does not ask for the details takes none');
reset role;

-- a person with the vault grant and fresh MFA decides
do $$ begin perform set_config('fx.review', (select id::text from vault_value_reviews where kind = 'ssn'), true); end $$;
do $$ begin perform pg_temp.as('33333333-3333-3333-3333-333333333333', 0); end $$;
select throws_ok($$select vault_value_review_decide(current_setting('fx.review')::bigint, true)$$, 'CR007', null, 'staff without the vault grant cannot decide');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","amr":[{"method":"password","timestamp":1}]}';
set local role authenticated;
select throws_ok($$select vault_value_review_decide(current_setting('fx.review')::bigint, true)$$, '42501', 'Enter a code from your authenticator app first.',
  'nor an owner whose session has no authenticator code, in words that fit C490 (no 5-minute code)');
-- C490 (EN779): the code is needed once per sign-in, so 15 minutes after it is fine
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 900); end $$;
select lives_ok($$select vault_value_review_decide(current_setting('fx.review')::bigint, true)$$, 'Use the new number, 15 minutes after the code (C490)');
reset role;
select is((select concat_ws(':', v.last4, encode(s.ciphertext, 'hex'), (select count(*) from vault_value_reviews r where r.contact_id = v.contact_id and r.kind = 'ssn'))
           from vault_values v join private.vault_secrets s on s.value_id = v.id, fx where v.contact_id = fx.kim and v.kind = 'ssn'),
  '9999:0b0c:0', 'it replaces the stored value, and the review row goes');
select is((select string_agg(a.action, ',' order by a.id) from audit_log a where a.action like 'vault.review%') || ':'
          || (select l.action from vault_access_log l, fx where l.client_id = fx.f order by l.id desc limit 1), 'vault.review_used:replace', 'audited and vault-logged');

-- ---------------------------------------------------------------- answers (steps 2 and 3)

set local role service_role;
select lives_ok($$select public.link_application_answers(f, pg_temp.h('tok-nina'), 2, '{"legal_name": "Nina Bakery LLC", "dba": "Nina''s", "entity_type": "LLC",
  "industry": "Bakery", "state": "FL", "started": "2023-09", "monthly_sales_cents": 4200000, "has_advances": true, "advances": [{"lender": "Summit", "balance_cents": 100}], "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "650-699",
  "owners": [{"name": "Sam Lee", "email": "sam@example.test", "ownership_percent": 40}, {"name": "Kim Again", "email": "known@example.test", "ownership_percent": 5}]}') from fx$$,
  'step 2 is saved');
reset role;
select is((select concat_ws(':', o.name, o.custom ->> 'entity_type', o.custom ->> 'industry', o.custom ->> 'state', o.custom ->> 'business_started_on',
                            o.custom ->> 'monthly_revenue_stated', o.custom ->> 'existing_advances', o.custom ->> 'credit_range_stated', (o.custom ->> 'months_in_business')::int > 30)
           from opportunities o, nina where o.id = nina.deal),
  'Nina Bakery LLC:LLC:Bakery:FL:2023-09-01:4200000:1:650-699:t', 'the deal''s fields and its name');
select is((select string_agg(concat_ws(':', c.channel, c.purpose, c.status, c.source), ',' order by c.channel, c.purpose) from consents c, nina
           where c.contact_id = nina.contact and (c.purpose = 'marketing' or c.channel = 'sms')),
  'email:marketing:granted:online application,sms:transactional:granted:online application,voice:marketing:granted:online application',
  'EN665 (a): the first step 2 posted through the emailed link writes the ticked boxes');
select is((select bool_and(c.evidence like 'online application form v1, text sha256 ' || encode(sha256('form v1'::bytea), 'hex') || ', ip 203.0.113.9, browser pgTAP browser'
                                         || '; confirmed by the emailed link at ____-__-__T__:__:__Z (step 2 answers posted)')
           from consents c, nina where c.contact_id = nina.contact and (c.purpose = 'marketing' or c.channel = 'sms')), true,
  'EN665 (a): with the submit''s evidence, and when and how they were confirmed');
select is((select count(*)::int from private.funding_intake_held_consents h, nina where h.contact_id = nina.contact), 0, 'EN665 (a): and nothing is held any more');
select is((select concat_ws(':', c.name, k.company_id = c.id, o.company_id = c.id) from contacts k join companies c on c.id = k.company_id join opportunities o on o.contact_id = k.id, nina
           where k.id = nina.contact), 'Nina Bakery LLC:t:t', 'a contact with no company gets one, on the deal too');
select is((select string_agg(concat_ws(':', k.first_name, k.last_name, k.custom ->> 'ownership_percent'), ',') from contacts k, nina
           where k.company_id = (select company_id from contacts where id = nina.contact) and k.id <> nina.contact),
  'Sam:Lee:40', 'a new other owner is a contact on the company; an email already on file is left as it is');
select is((select to_jsonb(k) - 'updated_at' from contacts k where first_name = 'Kim'), (select row - 'updated_at' - 'xmin' - 'ctid' from kim_before), 'C1: the contact on file is untouched');
-- EN661 I-3 (a): at most 3 other owners made by the online application on a company, however many posts; m-3: the pack's states only
set local role service_role;
select lives_ok($q$select public.link_application_answers(f, pg_temp.h('tok-nina'), 2, '{"legal_name": "Nina Bakery LLC", "entity_type": "LLC",
  "industry": "Bakery", "state": "FL", "started": "2023-09", "monthly_sales_cents": 4200000, "has_advances": true, "advances": [{"lender": "Summit", "balance_cents": 100}], "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "650-699",
  "owners": [{"name": "Ann One", "email": "ann@example.test", "ownership_percent": 20}, {"name": "Ben Two", "email": "ben@example.test", "ownership_percent": 20},
             {"name": "Cy Three", "email": "cy@example.test", "ownership_percent": 20}]}') from fx$q$, 'I-3: step 2 posted again with three more owners');
select lives_ok($q$select public.link_application_answers(f, pg_temp.h('tok-nina'), 2, '{"legal_name": "Nina Bakery LLC", "entity_type": "LLC",
  "industry": "Bakery", "state": "FL", "started": "2023-09", "monthly_sales_cents": 4200000, "has_advances": true, "advances": [{"lender": "Summit", "balance_cents": 100}], "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "650-699",
  "owners": [{"name": "Dot Four", "email": "dot@example.test", "ownership_percent": 20}]}') from fx$q$, 'and again with one more');
select throws_ok($q$select public.link_application_answers(f, pg_temp.h('tok-nina'), 2, '{"legal_name": "Nina Bakery LLC", "entity_type": "LLC",
  "industry": "Bakery", "state": "ZZ", "started": "2023-09", "monthly_sales_cents": 4200000, "has_advances": true, "advances": [{"lender": "Summit", "balance_cents": 100}], "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "650-699", "owners": []}') from fx$q$,
  '22023', null, 'm-3: a state outside the pack''s list is refused');
reset role;
select is((select string_agg(k.first_name, ',' order by k.id) from contacts k, nina where k.company_id = (select company_id from contacts where id = nina.contact) and k.id <> nina.contact),
  'Sam,Ann,Ben', 'I-3: at most 3 other owners made by the online application on the company, whatever is posted');
select is((select count(*)::int from consents c, nina where c.contact_id = nina.contact and (c.purpose = 'marketing' or c.channel = 'sms')), 3,
  'EN665 (a): a second step 2 writes them no second time');
-- a box the person changed in the portal before step 2 is not undone by the confirmation
set local role service_role;
select is(pg_temp.submit('pia@example.test', 'tok-pia', '{"first_name": "Pia"}'), 'email', 'EN665 (a): Pia applies, both optional boxes ticked');
select lives_ok($q$select public.link_token_add(k.client_id, l.id, pg_temp.h('tok-pia'), 'continue') from document_links l join contacts k on k.id = l.contact_id
  where k.email = 'pia@example.test'$q$, 'her continue email''s token');
select lives_ok($q$select public.link_preferences_set(f, pg_temp.h('tok-pia'), false, true) from fx$q$, 'she turns other funding options off in the portal first');
select lives_ok($q$select public.link_application_answers(f, pg_temp.h('tok-pia'), 2, '{"legal_name": "Pia Shop LLC", "entity_type": "LLC", "industry": "Bakery", "state": "FL", "started": "2023-09", "monthly_sales_cents": 4200000,
  "has_advances": false, "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "700-749", "owners": []}') from fx$q$, 'then posts step 2');
reset role;
select is((select string_agg(concat_ws(':', c.channel, c.purpose, c.status, c.source), ',' order by c.channel, c.purpose, c.id) from consents c join contacts k on k.id = c.contact_id
           where k.email = 'pia@example.test' and (c.purpose = 'marketing' or c.channel = 'sms')),
  'email:marketing:revoked:portal,sms:transactional:granted:portal,voice:marketing:revoked:portal',
  'EN665 (a): her later choices stand: her no to other funding options also revoked the calls box it held (F1-2e I1), so step 2 confirms nothing');

-- EN667 R2-I1: a box stays held only while every submit of the email ticked it
-- (i) a stranger ticks both boxes for Rue's email; Rue then applies herself and ticks neither; her step 2 confirms nothing
set local role service_role;
select is(pg_temp.submit('rue@example.test', 'tok-x', '{"first_name": "Stranger"}'), 'email', 'R2-I1: a stranger submits Rue''s email with both boxes ticked');
select is(pg_temp.submit('rue@example.test', 'tok-x', '{"first_name": "Rue", "texts": false, "marketing": false}'), 'email', 'R2-I1: Rue applies herself and ticks neither');
reset role;
select is((select count(*)::int from private.funding_intake_held_consents h join contacts k on k.id = h.contact_id where k.email = 'rue@example.test'), 0,
  'R2-I1: nothing she left unticked stays held');
set local role service_role;
select lives_ok($q$select public.link_token_add(k.client_id, l.id, pg_temp.h('tok-rue'), 'continue') from document_links l join contacts k on k.id = l.contact_id
  where k.email = 'rue@example.test'$q$, 'its continue email''s token');
select lives_ok($q$select public.link_application_answers(f, pg_temp.h('tok-rue'), 2, '{"legal_name": "Shop LLC", "entity_type": "LLC", "industry": "Bakery", "state": "FL", "started": "2023-09", "monthly_sales_cents": 4200000,
  "has_advances": false, "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "700-749", "owners": []}') from fx$q$, 'Rue posts step 2');
reset role;
select is((select string_agg(concat_ws(':', c.channel, c.purpose, c.status), ',' order by c.channel, c.purpose) from consents c join contacts k on k.id = c.contact_id
           where k.email = 'rue@example.test' and (c.purpose = 'marketing' or c.channel = 'sms')), null, 'R2-I1: and her step 2 confirms none of the stranger''s boxes');
-- (ii) one person ticks both boxes, then submits again with only other funding options; step 2 confirms only those
set local role service_role;
select is(pg_temp.submit('twice@example.test', 'tok-x'), 'email', 'R2-I1: Tess submits with both boxes ticked');
select is(pg_temp.submit('twice@example.test', 'tok-x', '{"texts": false}'), 'email', 'R2-I1: and again with texts unticked');
select lives_ok($q$select public.link_token_add(k.client_id, l.id, pg_temp.h('tok-twice'), 'continue') from document_links l join contacts k on k.id = l.contact_id
  where k.email = 'twice@example.test'$q$, 'its continue email''s token');
select lives_ok($q$select public.link_application_answers(f, pg_temp.h('tok-twice'), 2, '{"legal_name": "Shop LLC", "entity_type": "LLC", "industry": "Bakery", "state": "FL", "started": "2023-09", "monthly_sales_cents": 4200000,
  "has_advances": false, "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "700-749", "owners": []}') from fx$q$, 'Tess posts step 2');
reset role;
select is((select string_agg(concat_ws(':', c.channel, c.purpose, c.status), ',' order by c.channel, c.purpose) from consents c join contacts k on k.id = c.contact_id
           where k.email = 'twice@example.test' and (c.purpose = 'marketing' or c.channel = 'sms')), 'email:marketing:granted,voice:marketing:granted', 'R2-I1: only the box every submit ticked is confirmed');

-- EN667 R2-m1 (1): step 3 posted before step 2 confirms nothing
set local role service_role;
select is(pg_temp.submit('steps@example.test', 'tok-x'), 'email', 'R2-m1: Stu submits with both boxes ticked');
select lives_ok($q$select public.link_token_add(k.client_id, l.id, pg_temp.h('tok-steps'), 'continue') from document_links l join contacts k on k.id = l.contact_id
  where k.email = 'steps@example.test'$q$, 'its continue email''s token');
select lives_ok($q$select public.link_application_answers(f, pg_temp.h('tok-steps'), 3, '{"amount_cents": 100, "use_of_funds": "Stock", "needed_by": null, "product": null,
  "business_purpose": true}') from fx$q$, 'Stu posts step 3 first');
reset role;
select is((select string_agg(concat_ws(':', c.channel, c.purpose, c.status), ',' order by c.channel, c.purpose) from consents c join contacts k on k.id = c.contact_id
           where k.email = 'steps@example.test' and (c.purpose = 'marketing' or c.channel = 'sms')), null, 'R2-m1: step 3 confirms nothing');
select is((select count(*)::int from private.funding_intake_held_consents h join contacts k on k.id = h.contact_id where k.email = 'steps@example.test'), 3, 'R2-m1: the boxes stay held for step 2');
-- EN667 R2-m1 (2): a link pointed at another contact confirms neither contact's boxes
insert into contacts (client_id, first_name, last_name, email) select f, 'Yon', 'Other', 'yon@example.test' from fx;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, 'Yon-file' from contacts k join pipelines p on p.client_id = k.client_id and p.key = 'business_funding'
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'docs_needed' where k.first_name = 'Yon';
set local role service_role;
select is(pg_temp.submit('moved@example.test', 'tok-x'), 'email', 'R2-m1: Max submits with both boxes ticked');
select lives_ok($q$select public.link_token_add(k.client_id, l.id, pg_temp.h('tok-moved'), 'continue') from document_links l join contacts k on k.id = l.contact_id
  where k.email = 'moved@example.test'$q$, 'its continue email''s token');
reset role;
alter table document_links disable trigger document_links_guard_update; -- the guard refuses a contact change; rolled back with the rest
update document_links l set contact_id = (select id from contacts where first_name = 'Yon'), opportunity_id = (select id from opportunities where name = 'Yon-file')
  from contacts k where k.id = l.contact_id and k.email = 'moved@example.test';
alter table document_links enable trigger document_links_guard_update;
set local role service_role;
select lives_ok($q$select public.link_application_answers(f, pg_temp.h('tok-moved'), 2, '{"legal_name": "Shop LLC", "entity_type": "LLC", "industry": "Bakery", "state": "FL", "started": "2023-09", "monthly_sales_cents": 4200000,
  "has_advances": false, "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "700-749", "owners": []}') from fx$q$, 'step 2 posted on the link, now Yon''s');
reset role;
select is(coalesce((select string_agg(concat_ws(':', c.channel, c.purpose, c.status), ',' order by c.channel, c.purpose) from consents c join contacts k on k.id = c.contact_id
           where k.email = 'moved@example.test' and (c.purpose = 'marketing' or c.channel = 'sms')), '') || coalesce((select string_agg(concat_ws(':', c.channel, c.purpose, c.status), ',' order by c.channel, c.purpose) from consents c join contacts k on k.id = c.contact_id
           where k.email = 'yon@example.test' and (c.purpose = 'marketing' or c.channel = 'sms')), ''), '', 'R2-m1: neither Max''s nor Yon''s boxes are confirmed');
select is((select count(*)::int from private.funding_intake_held_consents h join contacts k on k.id = h.contact_id where k.email = 'moved@example.test'), 3, 'R2-m1: Max''s boxes stay held');

set local role service_role;
select lives_ok($$select public.link_application_answers(f, pg_temp.h('tok-pushed'), 2, '{"legal_name": "Typed Other Name LLC", "entity_type": "LLC", "industry": "Bakery",
  "state": "FL", "started": "2020-01", "monthly_sales_cents": 1, "has_advances": false, "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "750 and up", "owners": []}') from fx$$, 'step 2 on a contact with a company');
reset role;
select is((select c.name from companies c join contacts k on k.company_id = c.id, fx where k.id = fx.dee), 'Dee Bakery LLC', 'C1: an existing company is never edited');
select is((select string_agg(t.title, ',') from tasks t, fx where t.opportunity_id = fx.dee_deal and t.title like 'Check the business name%'),
  'Check the business name: typed Typed Other Name LLC, on file Dee Bakery LLC', 'a different legal name is a staff task');
update tasks t set done_at = now() from fx where t.opportunity_id = fx.dee_deal and t.engine_key = 'business_name:' || fx.dee_deal; -- R-m2: staff close it
set local role service_role;
select lives_ok($q$select public.link_application_answers(f, pg_temp.h('tok-pushed'), 2, '{"legal_name": "Third Name LLC", "entity_type": "LLC", "industry": "Bakery",
  "state": "FL", "started": "2020-01", "monthly_sales_cents": 1, "has_advances": false, "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "750 and up", "owners": []}') from fx$q$,
  'I-3: step 2 posted again with another name');
reset role;
select is((select string_agg(t.title || ':' || (t.done_at is null), ',') from tasks t, fx where t.opportunity_id = fx.dee_deal and t.title like 'Check the business name%'),
  'Check the business name: typed Third Name LLC, on file Dee Bakery LLC:true', 'I-3 (b): one name task per deal, naming the newest typed name, reopened (R-m2)');
select is((select count(*)::int || ':' || (select count(*) from consents c join contacts k on k.id = c.contact_id where k.email = 'victim@example.test'
                                            and (c.purpose = 'marketing' or c.channel = 'sms'))
           from private.funding_intake_held_consents h join contacts k on k.id = h.contact_id where k.email = 'victim@example.test'), '3:0',
  'EN665 (a): another file''s step 2 never confirms a stranger''s boxes, and an applicant who never posts step 2 gets no marketing and no texts');

set local role service_role;
select lives_ok($$select public.link_application_answers(f, pg_temp.h('tok-nina'), 3, '{"amount_cents": 6000000, "use_of_funds": "A second oven", "needed_by": "2027-01-15",
  "product": "Equipment", "business_purpose": true}') from fx$$, 'step 3 is saved');
reset role;
select is((select concat_ws(':', o.custom ->> 'amount_requested', o.custom ->> 'use_of_funds', o.custom ->> 'needed_by', o.custom ->> 'product') from opportunities o, nina where o.id = nina.deal),
  '6000000:A second oven:2027-01-15:Equipment', 'what the business needs');
update document_requests r set status = 'done' from nina where r.link_id = nina.link and r.kind = 'application';
set local role service_role;
select throws_ok($$select public.link_application_answers(f, pg_temp.h('tok-nina'), 3, '{"amount_cents": 1, "use_of_funds": "x", "needed_by": null, "product": null, "business_purpose": true}') from fx$$,
  '22023', null, 'answers are refused once the application is signed');
select throws_ok($$select public.link_application_answers(f, pg_temp.h('tok-day10'), 3, '{"amount_cents": 1, "use_of_funds": "x", "needed_by": null, "product": null, "business_purpose": true}') from fx$$,
  '22023', null, 'and on a link that asks for no application');

-- ---------------------------------------------------------------- preferences and Close my file

select lives_ok($$select public.link_preferences_set(f, pg_temp.h('tok-nina'), false, false) from fx$$, 'the portal''s preferences');
select lives_ok($$select public.link_preferences_set(f, pg_temp.h('tok-nina'), false, false) from fx$$, 'saved again unchanged');
reset role;
select is((select string_agg(concat_ws(':', c.channel, c.purpose, c.status), ',' order by c.id) from consents c, nina where c.contact_id = nina.contact and c.source = 'portal'),
  'email:marketing:revoked,sms:transactional:revoked', 'consent rows from the portal, once each');

insert into client_messages (client_id, contact_id, opportunity_id, template, content_class, fallback_title, due_at)
  select o.client_id, o.contact_id, o.id, 'status_update', 'status', 'Send the client: An update', now() + interval '1 day' from nina, opportunities o where o.id = nina.deal;
set local role service_role;
select lives_ok($$select public.link_close_file(f, pg_temp.h('tok-nina')) from fx$$, 'Close my file');
reset role;
select is((select concat_ws(':', s.key, o.status, (select string_agg(m.status, ',') from client_messages m where m.opportunity_id = o.id),
                            (select l.revoked_at is not null from document_links l where l.id = nina.link))
           from opportunities o join pipeline_stages s on s.id = o.stage_id, nina where o.id = nina.deal),
  'changed_mind:lost:cancelled,cancelled:t', 'the deal is lost as Changed Mind, its queued messages (the status update and, EN662, the continue email) cancelled, its link off');
select is((select count(*)::int from activities a, nina where a.opportunity_id = nina.deal and a.body ->> 'text' = 'Closed by the client') || ':'
          || (select count(*) from audit_log where action = 'funding.client_close') || ':'
          || (select count(*) from tasks t, nina where t.opportunity_id = nina.deal and t.title like 'Withdraw%'),
  '1:1:0', 'with the reason, audited, and no withdraw task before submission');
set local role service_role;
select lives_ok($$select public.link_close_file(f, pg_temp.h('tok-day10')) from fx$$, 'Close my file after a submission');
reset role;
select is((select string_agg(t.title, ',') from tasks t join opportunities o on o.id = t.opportunity_id where o.name = 'day20' and t.title like 'Withdraw%'),
  'Withdraw the open submissions: the client closed the file', 'the deal owner gets the withdraw task');
set local role service_role;
select throws_ok($$select public.link_close_file(f, pg_temp.h('tok-nina')) from fx$$, '22023', 'link not found', 'a closed file''s link is off');
reset role;

-- Turn off ends every token at once
reset role;
update document_links set revoked_at = now() from fx where document_links.id = fx.dee_link;
set local role service_role;
select is(array[pg_temp.link_of('tok-dee-1'), pg_temp.link_of('tok-dee-2'), pg_temp.link_of('own-Dee-file')], array[null, null, null]::bigint[], 'Turn off ends every token');
select lives_ok($$select public.link_new_link_request(pg_temp.h('tok-dee-1'))$$, 'a turned-off link''s token asks for a new link');
reset role;
select is((select count(*)::int from client_messages m, fx where m.link_id = fx.dee_link and m.template = 'link_new'), 1, 'and nothing more is queued for it');

-- ---------------------------------------------------------------- the sweep (I13, G5)

-- four 61-day-old business deals at New Application: one from the online application (swept), one with a staff link, one personal, one
-- at Submitted; and one 59 days old from the online application
alter table opportunities disable trigger stage_entered_at; -- the stage entered so long ago (rolled back with the rest)
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, created_at, updated_at, stage_entered_at)
  select k.client_id, p.id, s.id, k.id, v.n, now() - v.age * interval '1 day', now() - v.age * interval '1 day', now() - v.age * interval '1 day'
  from contacts k, (values ('sweep-online', 'business_funding', 'new_application', 61), ('sweep-staff', 'business_funding', 'new_application', 61),
                           ('sweep-personal', 'personal_funding', 'new_application', 61), ('sweep-submitted', 'business_funding', 'submitted', 61),
                           ('sweep-young', 'business_funding', 'pre_qualified', 59)) v (n, pk, sk, age)
  join pipelines p on p.key = v.pk join pipeline_stages s on s.pipeline_id = p.id and s.key = v.sk
  where k.first_name = 'tw1';
alter table opportunities enable trigger stage_entered_at;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_at, source)
  select o.client_id, o.contact_id, o.id, pg_temp.h('own-' || o.name), now() - interval '40 days', o.created_at, case when o.name = 'sweep-staff' then 'staff' else 'online_application' end
  from opportunities o where o.name like 'sweep-%';
select is(private.funding_abandoned_sweep(), 1, 'the sweep closes one file');
select is((select string_agg(o.name || ':' || s.key || ':' || (select bool_and(l.revoked_at is not null) from document_links l where l.opportunity_id = o.id), ',' order by o.name)
           from opportunities o join pipeline_stages s on s.id = o.stage_id where o.name like 'sweep-%'),
  'sweep-online:did_not_finish:true,sweep-personal:new_application:false,sweep-staff:new_application:false,sweep-submitted:submitted:false,sweep-young:pre_qualified:false',
  'I13: an online-application file at 61 days is Did not finish, link off; 59 days, staff-entered, personal and submitted files untouched');
select is((select count(*)::int from notifications n where n.engine_key like 'funding-sweep:%'), 1, 'the owner is told the count');

-- ---------------------------------------------------------------- the nightly trim

insert into private.document_link_tokens (client_id, link_id, token_hash, expires_at, reason)
  select f, dee_link, pg_temp.h(v.t), now() - v.d * interval '1 day', 'email' from fx, (values ('tok-31', 31), ('tok-29', 29)) v (t, d);
insert into vault_value_reviews (client_id, contact_id, kind, last4, ciphertext, wrapped_key, kek_version, received_at)
  select f, kim, 'ein', '1970', '\x01', '\x01', 'v1', now() - interval '31 days' from fx;
insert into private.funding_intake_held_consents (client_id, contact_id, link_id, channel, purpose, evidence, created_at)
  select k.client_id, k.id, l.id, 'email', 'marketing', 'held ' || v.d, now() - v.d * interval '1 day'
  from contacts k join document_links l on l.contact_id = k.id, (values (31), (29)) v (d) where k.email = 'pia@example.test';
select lives_ok($$select private.funding_intake_trim()$$, 'the nightly trim');
select is((select string_agg(h.evidence, ',') from private.funding_intake_held_consents h where h.evidence like 'held %'), 'held 29', 'EN665 (a): boxes held 30 days and never confirmed go');
select is((select string_agg(t.reason, ',') from private.document_link_tokens t where t.token_hash in (pg_temp.h('tok-31'), pg_temp.h('tok-29'))) || ':'
          || (select count(*) from vault_value_reviews r, fx where r.contact_id = fx.kim and r.kind = 'ein'),
  'email:0', 'tokens 30 days past their expiry go, and reviews left 30 days');

select * from finish();
rollback;
