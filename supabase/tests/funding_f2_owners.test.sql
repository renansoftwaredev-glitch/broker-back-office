begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(69);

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

-- Task F2-C2 (funding F-2 spec §6.3, §6.6, §6.7): every owner with 20% or more gets their own link and signs their own copy. Agency 1: M its
-- owner, S staff who reaches no client. Client K (funding): Brightline Plumbing LLC with Dana (the applicant, 60%), Luis (40%), Ana (15%),
-- Bo (25%, no email) and Kim (a share typed as text); Pat (50%) has no company. Deals: biz (business funding, open, M its owner), pers
-- (personal funding) and lost (business funding, lost).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key, timezone) select id, 'K', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, plan_key, addons, internal) select id, null, '{}', true from clients;
insert into authorization_texts (client_id, kind, title, body, body_sha256, version, published_by)
  select c.id, v.k, v.t, v.b, sha256(convert_to(v.b, 'UTF8')), v.v, '11111111-1111-1111-1111-111111111111'
  from clients c cross join (values ('data_sharing', 'Share my application', 'Share it.', 1), ('data_sharing', 'Share my application', 'Share it, v2.', 2),
                                    ('credit_pull', 'A soft check', 'Trifecta may check my credit.', 1), ('fee_terms', 'Fee terms', 'Our fee.', 1)) v (k, t, b, v);
insert into companies (client_id, name) select id, 'Brightline Plumbing LLC' from clients;
insert into contacts (client_id, first_name, last_name, email, company_id, custom)
  select c.id, v.f, 'Ortiz', case when v.f <> 'Bo' then lower(v.f) || '@example.test' end, case when v.f <> 'Pat' then x.id end, v.custom::jsonb
  from clients c cross join companies x
  cross join (values ('Dana', '{"ownership_percent": 60}'), ('Luis', '{"ownership_percent": 40}'), ('Ana', '{"ownership_percent": 15}'),
                     ('Bo', '{"ownership_percent": 25}'), ('Kim', '{"ownership_percent": "30"}'), ('Pat', '{"ownership_percent": 50}')) v (f, custom);
insert into pipelines (client_id, key, name) select c.id, v.k, v.k from clients c cross join (values ('business_funding'), ('personal_funding')) v (k);
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind from pipelines p cross join (values ('new_application', 1, 'open'), ('lost', 2, 'lost')) v (k, pos, kind);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name, status, owner_user_id)
  select c.id, p.id, s.id, k.id, k.company_id, v.n, v.st, '11111111-1111-1111-1111-111111111111'
  from (values ('biz', 'business_funding', 'open'), ('pers', 'personal_funding', 'open'), ('lost', 'business_funding', 'lost'),
               ('nocontact', 'business_funding', 'open'), ('nocompany', 'business_funding', 'open')) v (n, pipe, st)
  cross join clients c
  join pipelines p on p.client_id = c.id and p.key = v.pipe
  join pipeline_stages s on s.pipeline_id = p.id and s.key = case when v.st = 'lost' then 'lost' else 'new_application' end
  join contacts k on k.client_id = c.id and k.first_name = 'Dana';
update opportunities set contact_id = null where name = 'nocontact'; -- EN908 M3: the company is the same, the deal has no contact
update opportunities set company_id = null where name = 'nocompany'; -- EN912: the New deal form sets no company; the contact's is the deal's

create temp table fx as
select (select id from clients) as k, (select id from opportunities where name = 'biz') as biz,
       (select id from contacts where first_name = 'Dana') as dana, (select id from contacts where first_name = 'Luis') as luis,
       (select id from contacts where first_name = 'Ana') as ana;
grant select on fx to authenticated, service_role;
create function pg_temp.k(p_name text) returns bigint language sql stable as $$ select id from public.contacts where first_name = p_name $$;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
grant execute on function pg_temp.k(text), pg_temp.deal(text) to authenticated;
create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.m() returns void language sql as $$ select pg_temp.as('11111111-1111-1111-1111-111111111111') $$;
create function pg_temp.s() returns void language sql as $$ select pg_temp.as('44444444-4444-4444-4444-444444444444') $$;

-- ---------------------------------------------------------------- the 20% rule (the twins pattern, tests/unit/funding/owner-twin.test.ts)

-- the owner-sign shares
create temp table sign_shares as select * from (values
  (1, '{"ownership_percent": 40}', true),
  (2, '{"ownership_percent": 20}', true),
  (3, '{"ownership_percent": 20.0}', true),
  (4, '{"ownership_percent": 100}', true),
  (5, '{"ownership_percent": 19}', false),
  (6, '{"ownership_percent": 20.5}', false),
  (7, '{"ownership_percent": 101}', false),
  (8, '{"ownership_percent": 0}', false),
  (9, '{"ownership_percent": "40"}', false),
  (10, '{"ownership_percent": null}', false),
  (11, '{}', false)
) v (n, custom, signs);
select is((select array_agg(private.owner_signs(custom::jsonb) order by n) from sign_shares), (select array_agg(signs order by n) from sign_shares),
  'private.owner_signs: a whole JSON number from 20 to 100, and nothing else, is an owner who signs');

-- ---------------------------------------------------------------- owner_link_ask: the link, its requests, the refusals, the reuse

select pg_temp.m();
create temp table asked as select public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Luis')) as link;
reset role;
select is((select row(l.contact_id = (select luis from fx), l.opportunity_id = (select biz from fx), l.created_by, l.issued_at is null, l.source)::text
           from document_links l where l.id = (select link from asked)),
  '(t,t,11111111-1111-1111-1111-111111111111,t,staff)', 'Luis''s own link on the deal, made by the member, its token not issued until the server sends it');
select is((select string_agg(concat_ws(':', r.position, r.kind, r.authorization_kind, r.item_key, r.status), ',' order by r.position) from document_requests r where r.link_id = (select link from asked)),
  '1:details:needed,2:document:owner_id:needed,3:authorization:data_sharing:needed,4:authorization:credit_pull:needed,5:application:needed',
  'it asks his identity numbers, his own photo ID (F2-J), the two permissions and his signature, and no fee');
select is((select string_agg(t.body, ',' order by r.position) from document_requests r join authorization_texts t on t.id = r.text_id where r.link_id = (select link from asked)),
  'Share it, v2.,Trifecta may check my credit.', 'the permissions are the client''s own newest texts, as the applicant''s link asks them');
select is((select r.scope from document_requests r where r.link_id = (select link from asked) and r.authorization_kind = 'credit_pull'), '{"pull_type": "soft"}'::jsonb,
  'the credit check is the soft one, as the applicant''s');

select pg_temp.m();
select is(public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Luis')), (select link from asked), 'asked again within the minute: the same link');
reset role;
select set_config('trifecta.link_token', (select link from asked)::text, true); -- as document_link_issue_token marks its own update
update document_links set issued_at = now() where id = (select link from asked);
select set_config('trifecta.link_token', '', true);
select pg_temp.m();
select is(public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Luis')), (select link from asked), 'once sent: still the same open link');
reset role;
update document_links set revoked_at = now() where id = (select link from asked);
select pg_temp.m();
create temp table asked2 as select public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Luis')) as link;
reset role;
select isnt((select link from asked2), (select link from asked), 'a link turned off is not reused: a new one is made');
select is((select count(*) from document_requests where link_id = (select link from asked2)), 5::bigint, '... with the same five requests');

select pg_temp.m();
select throws_ok($$select public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Ana'))$$, '22023', 'Only owners with 20% or more are asked.', 'Ana (15%) is not asked');
select throws_ok($$select public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Kim'))$$, '22023', 'Only owners with 20% or more are asked.', 'nor a share typed as text');
select throws_ok($$select public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Pat'))$$, '22023', 'Only owners with 20% or more are asked.', 'nor a contact of no company');
select throws_ok($$select public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Dana'))$$, '22023', 'Only owners with 20% or more are asked.',
  'nor the applicant: their signature is the application''s');
select throws_ok($$select public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Bo'))$$, '22023', 'Add Bo''s email to ask them.', 'an owner with no email: add it first');
select throws_ok($$select public.owner_link_ask(pg_temp.deal('lost'), pg_temp.k('Luis'))$$, '22023', 'Owners are asked on an open business funding file.', 'never on a closed file');
select throws_ok($$select public.owner_link_ask(pg_temp.deal('pers'), pg_temp.k('Luis'))$$, '22023', 'Owners are asked on an open business funding file.', 'nor on personal funding');
select throws_ok($$select public.owner_link_ask(pg_temp.deal('nocontact'), pg_temp.k('Luis'))$$, '22023', 'Add a contact to this deal first.',
  'EN908 M3: a deal with no contact asks nobody');
select lives_ok($$select public.owner_link_ask(pg_temp.deal('nocompany'), pg_temp.k('Luis'))$$,
  'EN912: a deal with no company yet reads its contact''s: Luis is an owner of it');
-- EN913: the Send dialog's approval reads the same company, so owner_sign_ready to Luis is queued on that deal too
select lives_ok($$select public.client_message_approve(pg_temp.deal('nocompany'), 'owner_sign_ready', jsonb_build_object('contact_id', pg_temp.k('Luis')), '{}', false)$$,
  'EN913: on a deal with no company, owner_sign_ready to a 20%+ owner of its contact''s company is approved');
select throws_ok($$select public.client_message_approve(pg_temp.deal('nocompany'), 'owner_sign_ready', jsonb_build_object('contact_id', pg_temp.k('Ana')), '{}', false)$$,
  '22023', 'Only owners with 20% or more are asked.', '... and never to one under 20%');
reset role; -- schema private is no member's
select is((select string_agg(m.template || ':' || (m.contact_id = (select luis from fx)) || ':' || (l.contact_id = (select luis from fx)), ',')
           from client_messages m join document_links l on l.id = m.link_id where m.opportunity_id = pg_temp.deal('nocompany')),
  'owner_sign_ready:true:true', '... queued to Luis, on his own link');
select ok(private.deal_owner((select k from fx), (select o from opportunities o where o.name = 'nocompany'), pg_temp.k('Luis'))
          and not private.deal_owner((select k from fx), (select o from opportunities o where o.name = 'nocompany'), pg_temp.k('Ana')),
  '... by the same 20% rule');
select pg_temp.m();
select pg_temp.s();
select throws_ok($$select public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Luis'))$$, '42501', null, 'a member who does not reach the client is refused');
reset role;
select ok(has_function_privilege('authenticated', 'public.owner_link_ask(bigint, bigint)', 'execute')
          and not has_function_privilege('anon', 'public.owner_link_ask(bigint, bigint)', 'execute')
          and (select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.owner_link_ask(bigint, bigint)'::regprocedure),
  'owner_link_ask: members only, a definer with an empty search path');

-- the tokens the portal holds: Luis's link (open), Ana's (a link of hers on the deal, as staff could make one) and Dana's applicant link
select is((select issued_at from document_links where id = (select link from asked2)), null, 'asked but never sent: not issued yet');
select public.link_token_add((select k from fx), (select link from asked2), pg_temp.h('owner-luis'), 'staff');
select isnt((select issued_at from document_links where id = (select link from asked2)), null,
  'EN912: a staff token (Copy link on a demo client) issues the link, so the owner counts as asked');
create temp table ana_link as select (private.funding_link_make((select k from fx), (select ana from fx), (select biz from fx), 'staff')).id as link;
select public.link_token_add((select k from fx), (select link from ana_link), pg_temp.h('owner-ana'), 'staff');
create temp table dana_link as select (private.funding_link_make((select k from fx), (select dana from fx), (select biz from fx), 'staff')).id as link;
select public.link_token_add((select k from fx), (select link from dana_link), pg_temp.h('own-dana'), 'staff');

-- ---------------------------------------------------------------- an owner link writes only its own contact

create function pg_temp.c() returns bigint language sql stable as $$ select k from fx $$;
create function pg_temp.four(p_token text) returns void language sql as $$
  select public.link_application_answers(pg_temp.c(), pg_temp.h(p_token), 4,
    '{"home_street": "2 Oak Lane", "home_city": "Queens", "home_state": "NY", "home_zip": "11375", "home_phone": "+17185550188"}'::jsonb)
$$;
select lives_ok($$select pg_temp.four('owner-luis')$$, 'Luis gives his home address on his own link');
select is((select custom from contacts where id = (select luis from fx)),
  '{"ownership_percent": 40, "home_street": "2 Oak Lane", "home_city": "Queens", "home_state": "NY", "home_zip": "11375", "home_phone": "+17185550188"}'::jsonb,
  '... and it lands on his own contact');
select is((select custom from contacts where id = (select dana from fx)), '{"ownership_percent": 60}'::jsonb, 'the applicant''s contact is untouched');
select throws_ok($$select public.link_application_answers(pg_temp.c(), pg_temp.h('owner-luis'), 2, '{"legal_name": "Other LLC"}')$$, '22023', 'an owner gives their own details only',
  'an owner link never answers the business''s step');
select throws_ok($$select public.link_application_answers(pg_temp.c(), pg_temp.h('owner-luis'), 3, '{"business_purpose": true}')$$, '22023', 'an owner gives their own details only',
  '... nor what the business needs');
select throws_ok($$select pg_temp.four('owner-ana')$$, '22023', 'no open file', 'under 20%: Ana''s link takes nothing');
-- EN908 M8: a link of Luis's on the deal that asks his signature but not his identity numbers takes no address either
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  values ((select k from fx), (select luis from fx), (select biz from fx), pg_temp.h('owner-bare'), now() + interval '14 days', now());
create temp table bare_link as select id as link from document_links where token_hash = pg_temp.h('owner-bare');
insert into document_requests (client_id, link_id, kind, position, title) select (select k from fx), link, 'application', 1, 'Sign' from bare_link;
select throws_ok($$select pg_temp.four('owner-bare')$$, '22023', 'no open file', 'EN908 M8: step 4 needs a link that asks the owner''s identity numbers');
update document_links set revoked_at = now() where id = (select link from bare_link); -- out of the way of what follows
select is((select custom from contacts where id = (select ana from fx)), '{"ownership_percent": 15}'::jsonb, '... and writes nothing');

-- the sealed details: never an EIN on an owner link; his SSN and date of birth are his and end the request
create function pg_temp.sealed(p_kind text) returns jsonb language sql immutable as $$
  select jsonb_build_object('kind', p_kind, 'last4', case when p_kind = 'dob' then '' else '4321' end, 'ciphertext', encode('\x0102'::bytea, 'base64'),
                            'wrapped_key', encode('\x03'::bytea, 'base64'), 'kek_version', 'v1')
$$;
select throws_ok($$select public.link_vault_value_set(pg_temp.c(), pg_temp.h('owner-luis'), jsonb_build_array(pg_temp.sealed('ein')))$$, '22023', 'an owner gives no EIN',
  'an owner link never takes the business''s EIN');
select is((select count(*) from vault_values), 0::bigint, '... and stores nothing');
select lives_ok($$select public.link_vault_value_set(pg_temp.c(), pg_temp.h('owner-luis'), jsonb_build_array(pg_temp.sealed('ssn'), pg_temp.sealed('dob')))$$,
  'his SSN and date of birth go through the sealed route');
select is((select string_agg(kind, ',' order by kind) from vault_values where contact_id = (select luis from fx)), 'dob,ssn', '... stored as his own');
select is((select count(*) from vault_values where contact_id <> (select luis from fx)), 0::bigint, '... and nobody else''s');
select is((select status from document_requests where link_id = (select link from asked2) and kind = 'details'), 'done', 'with no EIN asked, the two end his details request');

-- no fee on an owner link: neither the agreement nor another fee, for any role
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
                   select (select k from fx), (select link from asked2), 'authorization', 9, 'Fee', 'fee_terms',
                          (select id from authorization_texts where kind = 'fee_terms' and title = 'Fee terms'), '{"fee_bp": 300, "fee_basis": "funded_amount"}'$$,
  '22023', 'A fee is agreed only by the file''s own contact.', 'another fee is never asked on an owner link');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
                   select (select k from fx), (select link from asked2), 'authorization', 9, 'Fee agreement', 'fee_terms',
                          private.fee_agreement_text_id((select k from fx)), private.fee_agreement_terms()$$,
  '22023', 'A fee is agreed only by the file''s own contact.', '... nor the fee agreement');
select ok(exists (select 1 from document_requests where link_id = (select link from dana_link) and authorization_kind = 'fee_terms'),
  'the applicant''s own link still asks the fee agreement');

-- ES-2a fix round 1 (item 1): the portal signs only for a browser that passed the emailed code on that link token; this marks the token's
-- link passed for the browser 'browser' and gives that browser's session hash
create function pg_temp.passed(p_client bigint, p_token bytea) returns bytea language sql security definer as $$
  insert into private.link_identities (link_id, client_id, link_hash, session_hash, session_expires_at, passed_at)
  select l.id, l.client_id, p_token, sha256('browser'::bytea), now() + interval '1 hour', now() from private.document_link_by_token(p_client, p_token) l where l.id is not null
  on conflict (link_id) do update set link_hash = excluded.link_hash, session_hash = excluded.session_hash, session_expires_at = excluded.session_expires_at,
    passed_at = excluded.passed_at;
  select sha256('browser'::bytea)
$$;
grant execute on function pg_temp.passed(bigint, bytea) to authenticated, service_role;
-- ---------------------------------------------------------------- Luis signs his own copy (link_application_sign as owner 2)

create temp table doc as select id from public.link_application_document_begin((select k from fx), pg_temp.h('owner-luis'), 1000, '\x01', 'v1');
select is((select row(d.contact_id = (select luis from fx), d.opportunity_id = (select biz from fx), d.status)::text from vault_documents d where d.id = (select id from doc)),
  '(t,t,pending)', 'his copy is begun on the deal, as his');
select is(public.link_application_sign((select k from fx), pg_temp.h('owner-luis'), null, pg_temp.h('copy v1'), 2, pg_temp.h('answers v1'), pg_temp.passed((select k from fx), pg_temp.h('owner-luis'))), '{"request_id": null}'::jsonb,
  'hash first: nothing to reuse yet');
create temp table s1 as select public.link_application_sign((select k from fx), pg_temp.h('owner-luis'), (select id from doc), pg_temp.h('copy v1'), 2, pg_temp.h('answers v1'), pg_temp.passed((select k from fx), pg_temp.h('owner-luis'))) as out;
select is((select row(r.contact_id = (select luis from fx), r.purpose, r.answers_sha256 = pg_temp.h('answers v1'))::text from signing_requests r where r.id = ((select out from s1) ->> 'request_id')::bigint),
  '(t,funding_application,t)', 'the request is his: the same application, with the answers'' digest (C575)');
select is((select string_agg((x.contact_id = (select luis from fx))::text || ':' || x.email, ',') from signing_signers x where x.request_id = ((select out from s1) ->> 'request_id')::bigint),
  'true:luis@example.test', 'he is its one signer');
select is((public.link_application_sign((select k from fx), pg_temp.h('owner-luis'), null, pg_temp.h('copy v1'), 2, pg_temp.h('answers v1'), pg_temp.passed((select k from fx), pg_temp.h('owner-luis'))) ->> 'reused')::boolean, true,
  'the same copy is reused');
select throws_ok($$select id from public.link_application_document_begin((select k from fx), pg_temp.h('owner-ana'), 1000, '\x01', 'v1')$$, '22023', 'no open file',
  'under 20%: Ana''s link signs nothing');
select throws_ok($$select public.link_application_sign((select k from fx), pg_temp.h('owner-luis'), null, pg_temp.h('copy v1'), 2, '\x01', pg_temp.passed((select k from fx), pg_temp.h('owner-luis')))$$, '22023', 'not a digest',
  'a digest is 32 bytes');

-- the portal's view: an owner link has its own stops only (no file view, the applicant's), and once he signs, his own copy
select is((select v -> 'owner' from public.link_portal_view((select k from fx), pg_temp.h('owner-luis')) v),
  '{"open": true, "signs": true, "applicant": "Dana Ortiz", "business": "Brightline Plumbing LLC"}'::jsonb,
  'Luis''s link is an owner''s, on an open file: who listed him, on which business''s application (EN908 M5)');
select is((select v -> 'file' from public.link_portal_view((select k from fx), pg_temp.h('owner-luis')) v), 'null'::jsonb, '... with no file view');
select is((select v -> 'owner' from public.link_portal_view((select k from fx), pg_temp.h('own-dana')) v), 'null'::jsonb, 'the applicant''s link is not an owner''s');
select is((select v -> 'owner' ->> 'signs' from public.link_portal_view((select k from fx), pg_temp.h('owner-ana')) v), 'false',
  'EN908 I2: Ana''s (15%) is another contact''s link that signs nothing: the page says so and shows no box');
select is((select (v -> 'file') = 'null'::jsonb and jsonb_array_length(v -> 'offer_fees') = 0 and jsonb_array_length(v -> 'applications') = 0
           from public.link_portal_view((select k from fx), pg_temp.h('owner-ana')) v), true,
  '... and gives her nothing of the file');

update signing_signers set status = 'signed', signed_at = now(), signed_name = 'Luis Ortiz', method = 'typed' where request_id = ((select out from s1) ->> 'request_id')::bigint;
update signing_requests set status = 'signed', signed_at = now(), signed_document_id = original_document_id, signed_sha256 = pg_temp.h('signed') where id = ((select out from s1) ->> 'request_id')::bigint;
select is((select status from document_requests where link_id = (select link from asked2) and kind = 'application'), 'done', 'signed: his link''s application request ends done');
select is((select status from document_requests where link_id = (select link from dana_link) and kind = 'application'), 'needed', '... and the applicant''s still waits');
select is((select string_agg(n.text || ' ' || n.link, ',') from notifications n where n.user_id = '11111111-1111-1111-1111-111111111111'),
  'Luis signed the application /clients/' || (select k from fx) || '/opportunities/' || (select biz from fx), 'the deal owner''s alert: "Luis signed the application"');
select is((select count(*) from private.notification_keys k where k.engine_key = 'owner_signed:' || ((select out from s1) ->> 'request_id')), 1::bigint,
  'the alert''s key is the copy''s own');
update signing_requests set status = 'sent', signed_at = null, signed_document_id = null, signed_sha256 = null where id = ((select out from s1) ->> 'request_id')::bigint;
update signing_requests set status = 'signed', signed_at = now(), signed_document_id = original_document_id, signed_sha256 = pg_temp.h('signed') where id = ((select out from s1) ->> 'request_id')::bigint;
select is((select count(*)::text || ' alert, ' || coalesce(sum(n.repeats), 0) || ' time' from notifications n where n.user_id = '11111111-1111-1111-1111-111111111111'), '1 alert, 1 time',
  '... so the same copy signed again alerts nobody twice');
select is((select jsonb_array_length(v -> 'applications') from public.link_portal_view((select k from fx), pg_temp.h('owner-luis')) v), 1, 'his link shows his signed copy');
select is((select jsonb_array_length(v -> 'applications') from public.link_portal_view((select k from fx), pg_temp.h('own-dana')) v), 0, '... and the applicant''s shows none of his');
select pg_temp.m();
select throws_ok($$select public.owner_link_ask(pg_temp.deal('biz'), pg_temp.k('Luis'))$$, '22023', 'Luis already signed the application.', 'once he signed, nothing more is asked of him');
reset role;
update opportunities set status = 'lost' where id = (select biz from fx);
select is((select v -> 'owner' ->> 'open' from public.link_portal_view((select k from fx), pg_temp.h('owner-luis')) v), 'false', 'EN908 I2: a closed file reads closed on his link');
select is((select jsonb_array_length(v -> 'applications') from public.link_portal_view((select k from fx), pg_temp.h('owner-luis')) v), 1, '... with his signed copy still his');

-- ---------------------------------------------------------------- the catalogue, C575's column, the privileges

select ok(not ('owner_sign' = any (array_remove(private.funding_item_keys(), 'owner_sign'))) and 'owner_sign' = any (private.funding_item_keys()),
  'owner_sign is in the catalogue');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, class, item_key)
                   select (select k from fx), (select link from dana_link), 'document', 20, 'Signatures', 'business_document', 'owner_sign'$$,
  '23514', 'not an item of the catalogue', 'owner_sign is never a document to upload');
select throws_ok($$insert into signing_requests (client_id, title, source, original_document_id, original_sha256, page_count, purpose, answers_sha256)
                   select (select k from fx), 'X', 'text', (select id from doc), sha256('x'::bytea), 1, 'funding_application', '\x01'$$,
  '23514', null, 'answers_sha256 is a SHA-256 or nothing');
select is((select string_agg(p.oid::regprocedure::text || ':' || r, ', ') from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
             and p.proname in ('owner_signs', 'deal_owner', 'owner_link_fee', 'funding_application_request', 'link_application_check')),
  null, 'the private helpers are no API role''s');

select * from finish();
rollback;
