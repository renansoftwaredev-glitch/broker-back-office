begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(71);

-- Self-contained (as funding_f2_fees.test.sql): every agency goes inside this transaction, and comes back at the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- broker P0 Task 12: no agreement to start with; this file publishes its own (rolled back with the file)
update private.platform_settings set fee_agreement = null where id;
create function pg_temp.acme_clauses() returns text[] language sql as $$
  select array['I agree that Acme Funding LLC has a loan funding contingency fee of 10% of the total loan amount.', 'Clause two.', 'Clause three.',
               'Clause four.', 'Clause five.', 'Clause six.', 'I understand that there will be a late fee of $25.00 per business day.']
$$;

-- F2-B (funding F-2 spec §5.2 (a) to (c), §5.6): the Fee Agreement's text and terms, the request on every applicant link, "Another fee",
-- fee_agreement_ask and the request guard, and C574 (the fee figures behind the money grant). Agency 1: M its owner, S staff with no
-- grant, G staff with the money grant (S and G assigned to K and P). Client K (funding, internal plan): Dana, the business funding deal's
-- contact, and Eli, another contact; a "Fee terms" text (another fee's), the sharing and credit texts. Client P (funding): only its own
-- deals, no fee text at all.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key, timezone) select a.id, v.n, 'funding', 'America/Chicago' from agencies a cross join (values ('K'), ('P')) v (n);
insert into client_plans (client_id, plan_key, addons, internal) select id, null, '{}', true from clients;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u.u::uuid from clients c, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u);
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients;
insert into contacts (client_id, first_name, last_name, email)
  select c.id, v.f, 'Wells', lower(v.f) || '@example.test' from clients c join (values ('K', 'Dana'), ('K', 'Eli'), ('P', 'Pia')) v (cn, f) on v.cn = c.name;
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select c.id, v.k, v.t, v.b, sha256(convert_to(v.b, 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients c cross join (values ('data_sharing', 'Share my application', 'Share it.'), ('credit_pull', 'A soft check', 'Check it.'),
                                    ('fee_terms', 'Fee terms', 'Our fee, as set for you.')) v (k, t, b)
  where c.name = 'K' or v.k <> 'fee_terms';
insert into pipelines (client_id, key, name) select c.id, v.k, v.k from clients c cross join (values ('business_funding'), ('personal_funding')) v (k);
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind from pipelines p cross join (values ('new_application', 1, 'open'), ('funded', 2, 'won')) v (k, pos, kind);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status)
  select c.id, p.id, s.id, case when v.n <> 'nocontact' then k.id end, v.n, v.st
  from (values ('K', 'Dana', 'business_funding', 'biz', 'open'), ('K', 'Dana', 'personal_funding', 'pers', 'open'), ('K', 'Dana', 'business_funding', 'asked', 'open'),
               ('K', 'Dana', 'business_funding', 'closed', 'lost'), ('K', 'Dana', 'business_funding', 'nocontact', 'open'),
               ('P', 'Pia', 'business_funding', 'pbiz', 'open')) v (cn, who, pipe, n, st)
  join clients c on c.name = v.cn
  join pipelines p on p.client_id = c.id and p.key = v.pipe
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'new_application'
  join contacts k on k.client_id = c.id and k.first_name = v.who;

create temp table fx as
select (select id from clients where name = 'K') as k, (select id from clients where name = 'P') as p,
       (select id from contacts where first_name = 'Dana') as dana, (select id from contacts where first_name = 'Eli') as eli,
       (select id from contacts where first_name = 'Pia') as pia;
grant select on fx to authenticated;
create function pg_temp.deal(p_name text) returns bigint language sql as $$ select o.id from public.opportunities o where o.name = p_name $$;
grant execute on function pg_temp.deal(text) to authenticated;
-- the fee requests of a link: their text's title and their scope
create function pg_temp.fees(p_link bigint) returns table (title text, scope jsonb, item_key text) language sql as $$
  select r.title, r.scope, r.item_key from public.document_requests r
  where r.link_id = p_link and r.authorization_kind = 'fee_terms' order by r.id
$$;
create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.m() returns void language sql as $$ select pg_temp.as('11111111-1111-1111-1111-111111111111') $$;
create function pg_temp.s() returns void language sql as $$ select pg_temp.as('44444444-4444-4444-4444-444444444444') $$;
create function pg_temp.g() returns void language sql as $$ select pg_temp.as('66666666-6666-6666-6666-666666666666') $$;
grant execute on function pg_temp.fees(bigint) to authenticated;

-- ---------------------------------------------------------------- (a) the text and the terms

-- Broker P0 Task 12: the agreement is each broker's own; an Acme one is published first, on the fixture's terms
create temp table acme as select public.fee_agreement_publish(pg_temp.acme_clauses(),
  -- fee-agreement-terms.json (tests/unit/funding/fee-agreement.test.ts holds this literal to the file)
  '{ "fee_bp": 1000, "fee_basis": "funded_amount", "due_business_days": 2, "late_cents_per_business_day": 2500, "late_max_business_days": 100, "agreement_version": 1 }'::jsonb) as hex;
select is((select hex from acme), encode(sha256(convert_to(private.fee_agreement_body(), 'UTF8')), 'hex'), 'an Acme agreement is published, and the returned hex is its body''s');
select is(private.fee_agreement_sha256(), encode(sha256(convert_to(private.fee_agreement_body(), 'UTF8')), 'hex'), 'fee_agreement_sha256 is the body''s hex');
select is(private.fee_agreement_body(), array_to_string(pg_temp.acme_clauses(), E'\n\n'), 'the body is the clauses joined by a blank line');
select is(private.fee_agreement_terms(),
  '{ "fee_bp": 1000, "fee_basis": "funded_amount", "due_business_days": 2, "late_cents_per_business_day": 2500, "late_max_business_days": 100, "agreement_version": 1 }'::jsonb,
  'fee_agreement_terms() is the fixture');

select is((select count(*) from authorization_texts where client_id = (select p from fx) and kind = 'fee_terms'), 0::bigint, 'P has no fee text yet');
select is(private.fee_agreement_text_id((select p from fx)), private.fee_agreement_text_id((select p from fx)), 'fee_agreement_text_id called twice gives one text');
select is((select count(*) from authorization_texts where client_id = (select p from fx) and kind = 'fee_terms'), 1::bigint, '... made once, on first use');
select ok(exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted),
  'making it took the per-client transaction lock (so two links made at once share one text)');
select is((select row(t.title, t.published_by, t.body = private.fee_agreement_body())::text from authorization_texts t where t.client_id = (select p from fx) and t.kind = 'fee_terms'),
  '("Fee agreement",,t)', 'titled Fee agreement, published by nobody, its body the agreement''s');

-- ---------------------------------------------------------------- scope keys (both twins, authorization_scope_valid)

select is(public.authorization_scope_keys('fee_terms'),
  array['agreement_version', 'due_business_days', 'fee_basis', 'fee_bp', 'fee_cents', 'late_cents_per_business_day', 'late_max_business_days'],
  'fee_terms takes the 4 agreement keys');
select ok(private.authorization_scope_valid(private.fee_agreement_terms(), (select k from fx)), 'the agreement''s terms are a valid scope');
select ok(private.authorization_scope_valid('{"fee_bp": 300, "fee_basis": "funded_amount"}', (select k from fx)), 'another fee is a valid scope');
select is(array_agg(private.authorization_scope_valid(v.s, (select k from fx)) order by v.n), array[false, false, false, false, false, false, false, false],
  'any agreement key on another fee, an out-of-bounds or a changed term is refused') from (values
  (1, '{"fee_bp": 300, "fee_basis": "funded_amount", "due_business_days": 2}'::jsonb),
  (2, '{"fee_bp": 1000, "fee_basis": "funded_amount", "agreement_version": 1}'),
  (3, private.fee_agreement_terms() || '{"fee_bp": 300}'),
  (4, private.fee_agreement_terms() || '{"due_business_days": 31}'),
  (5, private.fee_agreement_terms() || '{"late_cents_per_business_day": 0}'),
  (6, private.fee_agreement_terms() || '{"late_max_business_days": 366}'),
  (7, private.fee_agreement_terms() || '{"agreement_version": 2}'),
  (8, private.fee_agreement_terms() || '{"due_business_days": "2"}')) v (n, s);

-- ---------------------------------------------------------------- (b) the request on every applicant link (funding_link_make)

create temp table made as
select 'biz' as n, (private.funding_link_make((select k from fx), (select dana from fx), pg_temp.deal('biz'), 'staff')).id as link
union all select 'pers', (private.funding_link_make((select k from fx), (select dana from fx), pg_temp.deal('pers'), 'staff')).id
union all select 'other', (private.funding_link_make((select k from fx), (select eli from fx), pg_temp.deal('biz'), 'staff')).id;
grant select on made to authenticated;
-- what a member's statements below compare with (they cannot name schema private)
create temp table ag as select private.fee_agreement_text_id(k) as text_k, private.fee_agreement_terms() as terms from fx;
grant select on ag to authenticated;

select is((select array_agg(row(f.title, f.scope = (select terms from ag), f.item_key)::text) from pg_temp.fees((select link from made where n = 'biz')) f),
  array['("Fee agreement",t,fee_agreement)'], 'the applicant''s link on a business funding deal asks the agreement, with its terms and its item key');
select is((select r.text_id from document_requests r where r.link_id = (select link from made where n = 'biz') and r.authorization_kind = 'fee_terms'),
  (select text_k from ag), '... on the agreement''s own text');
select ok((select max(r.position) filter (where r.authorization_kind = 'fee_terms') < max(r.position) filter (where r.kind = 'application')
           from document_requests r where r.link_id = (select link from made where n = 'biz')), '... before the application');
select is((select count(*) from pg_temp.fees((select link from made where n = 'pers'))), 0::bigint, 'a personal funding link never asks it');
select is((select count(*) from pg_temp.fees((select link from made where n = 'other'))), 0::bigint, 'nor a link for another contact than the deal''s');

-- ---------------------------------------------------------------- "Another fee" (document_link_create), as M (money)

select pg_temp.m();
select is((select array_agg(f.title) from pg_temp.fees(public.document_link_create((select k from fx), (select dana from fx), pg_temp.deal('biz'), now() + interval '14 days',
            '[{"kind": "authorization", "authorization_kind": "fee_terms", "scope": {"fee_bp": 300, "fee_basis": "funded_amount"}}]', now() + interval '3 days')) f),
  array['Fee terms'], 'another fee takes the newest fee text that is not the agreement''s, though the agreement''s is newer');
select is((select array_agg(row(f.title, f.item_key)::text) from pg_temp.fees(public.document_link_create((select k from fx), (select dana from fx), pg_temp.deal('biz'), now() + interval '14 days',
            jsonb_build_array(jsonb_build_object('kind', 'authorization', 'authorization_kind', 'fee_terms', 'scope', (select terms from ag))), now() + interval '3 days')) f),
  array['("Fee agreement",fee_agreement)'], 'the fee agreement choice carries the agreement''s text and terms');
select throws_ok($$select public.document_link_create((select k from fx), (select dana from fx), pg_temp.deal('biz'), now() + interval '14 days',
  '[{"kind": "authorization", "authorization_kind": "fee_terms", "scope": {"fee_bp": 300, "fee_basis": "funded_amount", "due_business_days": 2}}]', now() + interval '3 days')$$,
  '22023', 'a scope value is not valid', 'another fee refuses an agreement key');
select throws_ok($$select public.document_link_create((select p from fx), (select pia from fx), pg_temp.deal('pbiz'), now() + interval '14 days',
  '[{"kind": "authorization", "authorization_kind": "fee_terms", "scope": {"fee_bp": 300, "fee_basis": "funded_amount"}}]', now() + interval '3 days')$$,
  'FN011', 'No other fee text is published. Ask an owner to publish one in Settings › Authorizations.', 'another fee with only the agreement''s text refuses in plain words');
select lives_ok($$select public.document_link_create((select p from fx), (select pia from fx), pg_temp.deal('pbiz'), now() + interval '14 days',
  jsonb_build_array(jsonb_build_object('kind', 'authorization', 'authorization_kind', 'fee_terms', 'scope', (select terms from ag))), now() + interval '3 days')$$,
  'the agreement needs no fee text published');
reset role;

-- ---------------------------------------------------------------- the request guard, as S (no money grant)

select pg_temp.s();
select throws_ok($$select public.document_link_create((select k from fx), (select dana from fx), pg_temp.deal('biz'), now() + interval '14 days',
  '[{"kind": "authorization", "authorization_kind": "fee_terms", "scope": {"fee_bp": 1000, "fee_basis": "funded_amount"}}]', now() + interval '3 days')$$,
  'CR007', null, 'without the money grant another fee is refused');
select lives_ok($$select public.document_link_create((select k from fx), (select dana from fx), pg_temp.deal('biz'), now() + interval '14 days',
  jsonb_build_array(jsonb_build_object('kind', 'authorization', 'authorization_kind', 'fee_terms', 'scope', (select terms from ag))), now() + interval '3 days')$$,
  'without the money grant a member adds exactly the agreement request');
select throws_ok($$select public.document_link_create((select k from fx), (select eli from fx), null, now() + interval '14 days',
  jsonb_build_array(jsonb_build_object('kind', 'authorization', 'authorization_kind', 'fee_terms', 'scope', (select terms from ag))), now() + interval '3 days')$$,
  '22023', 'The fee agreement is asked only of a business funding file''s own contact.', 'the agreement on a link with no deal is refused');
reset role;
-- a link of the deal for another contact (only a definer makes one: document_link_create refuses it)
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  values ((select k from fx), (select eli from fx), pg_temp.deal('biz'), sha256('eli-link'), now() + interval '14 days');
select pg_temp.s();
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select (select k from fx), l.id, 'authorization', 1, 'x', 'fee_terms', (select text_k from ag), (select terms from ag)
  from document_links l where l.token_hash = sha256('eli-link')$$,
  '22023', 'The fee agreement is asked only of a business funding file''s own contact.', 'the request guard refuses the agreement on another contact''s link');
reset role;

-- ---------------------------------------------------------------- fee_agreement_ask (any member, the deal's own contact)

select pg_temp.s();
-- the deal 'asked' has no link yet: the press makes one holding only the agreement
create temp table asked as select public.fee_agreement_ask(pg_temp.deal('asked')) as link;
select is((select array_agg(row(r.kind, r.authorization_kind, r.scope = (select terms from ag), r.item_key, r.status)::text) from document_requests r
           where r.link_id = (select link from asked)),
  array['(authorization,fee_terms,t,fee_agreement,needed)'], 'with no open link, a link holding only the agreement request');
select is((select row(l.contact_id = (select dana from fx), l.opportunity_id = pg_temp.deal('asked'), l.created_by)::text from document_links l where l.id = (select link from asked)),
  '(t,t,44444444-4444-4444-4444-444444444444)', '... for the deal''s contact, made by the member');
select is(public.fee_agreement_ask(pg_temp.deal('asked')), (select link from asked), 'pressed again, the same link and no second request');
select is((select count(*) from document_requests r where r.link_id = (select link from asked)), 1::bigint, '... still one request');
reset role;
-- the deal 'biz': its links are open (made in this transaction, so within the minute); a staff link with no fee request is newer
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, created_at)
  values ((select k from fx), (select dana from fx), pg_temp.deal('biz'), sha256('newest'), now() + interval '14 days', now(), now() + interval '1 second');
select pg_temp.s();
select is(public.fee_agreement_ask(pg_temp.deal('biz')), (select id from document_links where token_hash = sha256('newest')),
  'on the deal''s newest open link of its contact');
select is((select count(*) from pg_temp.fees((select id from document_links where token_hash = sha256('newest')))), 1::bigint, '... which gains exactly the agreement request');
select throws_ok($$select public.fee_agreement_ask(pg_temp.deal('pers'))$$, '22023', 'The fee agreement is asked on an open business funding file.',
  'a personal funding file is refused');
select throws_ok($$select public.fee_agreement_ask(pg_temp.deal('closed'))$$, '22023', 'The fee agreement is asked on an open business funding file.',
  'a closed file is refused');
select throws_ok($$select public.fee_agreement_ask(pg_temp.deal('nocontact'))$$, '22023', 'Add a contact to this deal first.', 'a deal with no contact is refused');
reset role;
insert into auth.users (id) values ('99999999-9999-9999-9999-999999999999');
select pg_temp.as('99999999-9999-9999-9999-999999999999');
select throws_ok($$select public.fee_agreement_ask(pg_temp.deal('biz'))$$, '42501', null, 'someone with no access to the client is refused');
reset role;
-- Dana signs it: a grant in force whose scope has agreement_version
insert into authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope)
  select (select k from fx), (select dana from fx), pg_temp.deal('biz'), 'fee_terms', t.id, t.body_sha256, 'granted', (select terms from ag)
  from authorization_texts t where t.id = (select text_k from ag);
select pg_temp.s();
select throws_ok($$select public.fee_agreement_ask(pg_temp.deal('asked'))$$, '22023', 'Dana already signed the fee agreement.', 'refused once a grant is in force');
reset role;
select is((select count(*) from pg_temp.fees((private.funding_link_make((select k from fx), (select dana from fx), pg_temp.deal('asked'), 'staff')).id)), 0::bigint,
  'funding_link_make asks no agreement of a contact whose agreement is in force');
-- Another fee's grant for Dana (3%), given later
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope)
  select (select k from fx), (select dana from fx), 'fee_terms', t.id, t.body_sha256, 'granted', '{"fee_bp": 300, "fee_basis": "funded_amount"}'
  from authorization_texts t where t.client_id = (select k from fx) and t.title = 'Fee terms';

-- ---------------------------------------------------------------- C574: the fee figures behind the money grant

select pg_temp.s();
select is((select array_agg(a.scope ? 'agreement_version') from authorizations a where a.client_id = (select k from fx) and a.kind = 'fee_terms'), array[true],
  'S (no money grant) reads the agreement''s grant (its fixed terms are the published text''s) and not another fee''s');
select is((select count(*) from document_requests r where r.client_id = (select k from fx) and r.authorization_kind = 'fee_terms' and not r.scope ? 'agreement_version'), 0::bigint,
  '... nor another fee''s request');
select ok((select count(*) from document_requests r where r.client_id = (select k from fx) and r.authorization_kind = 'fee_terms' and r.scope ? 'agreement_version') > 0,
  '... while the agreement''s requests stay readable (the Missing band reads them)');
reset role;
select pg_temp.g();
select is((select count(*) from authorizations a where a.client_id = (select k from fx) and a.kind = 'fee_terms'), 2::bigint, 'G (money grant) reads both fee grants');
select ok((select count(*) from document_requests r where r.client_id = (select k from fx) and r.authorization_kind = 'fee_terms' and not r.scope ? 'agreement_version') > 0,
  '... and another fee''s requests');
reset role;
select pg_temp.m();
select is((select count(*) from authorizations a where a.client_id = (select k from fx) and a.kind = 'fee_terms'), 2::bigint, 'the owner reads both');
reset role;
-- a revocation copies its grant's scope, so it is read where its grant is
insert into authorizations (client_id, contact_id, kind, status, revokes_id, scope)
  select a.client_id, a.contact_id, a.kind, 'revoked', a.id, a.scope from authorizations a where a.client_id = (select k from fx) and a.scope ? 'fee_bp' and not a.scope ? 'agreement_version';
select pg_temp.s();
select is((select count(*) from authorizations a where a.client_id = (select k from fx) and a.kind = 'fee_terms'), 1::bigint, 'S still reads only the agreement''s row');
reset role;

-- ---------------------------------------------------------------- (c) signing: the purpose, the portal's definers

select is((select pg_get_constraintdef(c.oid) from pg_constraint c where c.conname = 'signing_requests_purpose_check'),
  'CHECK (((purpose IS NULL) OR (purpose = ANY (ARRAY[''funding_application''::text, ''fee_agreement''::text]))))', 'a signing request''s purpose may be fee_agreement, and nothing else new');
select ok(not has_function_privilege('authenticated', 'public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, integer, bytea)', 'execute')
          and not has_function_privilege('anon', 'public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, integer, bytea)', 'execute')
          and has_function_privilege('service_role', 'public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, integer, bytea)', 'execute'),
  'link_fee_agreement_sign is the service role''s only');
select ok(not has_function_privilege('authenticated', 'public.link_fee_agreement_begin(bigint, bytea, integer, bytea, text)', 'execute')
          and has_function_privilege('service_role', 'public.link_fee_agreement_begin(bigint, bytea, integer, bytea, text)', 'execute'),
  'link_fee_agreement_begin is the service role''s only');
select ok(has_function_privilege('authenticated', 'public.fee_agreement_ask(bigint)', 'execute') and not has_function_privilege('anon', 'public.fee_agreement_ask(bigint)', 'execute'),
  'fee_agreement_ask is any member''s, never anon''s');
select ok(not has_function_privilege('authenticated', 'private.fee_agreement_text_id(bigint)', 'execute'), 'fee_agreement_text_id is no API role''s');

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
-- the portal's agreement-only path: Pia's link (P) asks only the agreement, and she has signed none, so link_fee_agreement_sign, hash first,
-- answers that no request is reused yet; each link gets a token the portal holds
select private.link_token_insert((select p from fx), (select l.id from document_links l join document_requests r on r.link_id = l.id
                                                      where l.client_id = (select p from fx) and r.authorization_kind = 'fee_terms' limit 1), sha256('pia-token'), 'staff');
select private.link_token_insert((select k from fx), (select link from asked), sha256('asked-token'), 'staff');
select private.link_token_insert((select k from fx), (select link from made where n = 'pers'), sha256('pers-token'), 'staff');
select is(public.link_fee_agreement_sign((select p from fx), sha256('pia-token'), null, sha256('doc'), 1, pg_temp.passed((select p from fx), sha256('pia-token'))),
  '{"request_id": null}'::jsonb, 'hash first: no request reused, so the document is asked for');
select throws_ok($$select public.link_fee_agreement_sign((select k from fx), sha256('pers-token'), null, sha256('doc'), 1, pg_temp.passed((select k from fx), sha256('pers-token')))$$,
  '22023', 'no fee agreement to sign', 'a link with no agreement to sign is refused');
update document_requests set status = 'done' where link_id = (select link from asked);
select throws_ok($$select public.link_fee_agreement_sign((select k from fx), sha256('asked-token'), null, sha256('doc'), 1, pg_temp.passed((select k from fx), sha256('asked-token')))$$,
  '22023', 'already signed', 'one signed is refused as already signed');

-- ---------------------------------------------------------------- the Missing item's key

select ok('fee_agreement' = any (private.funding_item_keys()), 'fee_agreement is an item of the catalogue');

-- ---------------------------------------------------------------- fix round 1 (EN901)

-- M3: an agreement-flagged scope that is not exactly the agreement's terms is refused for every role, the service role and a definer too
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  values ((select k from fx), (select link from made where n = 'biz'), 'authorization', 30, 'x', 'fee_terms', (select text_k from ag),
          (select terms from ag) || '{"fee_bp": 300}')$$,
  '22023', 'a scope value is not valid', 'M3: a changed agreement term is refused even outside a member''s session');
-- M12: the agreement's key is an authorization request's only
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, class, item_key)
  values ((select k from fx), (select link from made where n = 'biz'), 'document', 31, 'Fee agreement', 'business_document', 'fee_agreement')$$,
  '23514', 'not an item of the catalogue', 'M12: a document never takes the fee agreement''s key');
-- M4: a member asks the agreement only on a business funding file
select pg_temp.m();
select throws_ok($$select public.document_link_create((select k from fx), (select dana from fx), pg_temp.deal('pers'), now() + interval '14 days',
  jsonb_build_array(jsonb_build_object('kind', 'authorization', 'authorization_kind', 'fee_terms', 'scope', (select terms from ag))), now() + interval '3 days')$$,
  '22023', 'The fee agreement is asked only of a business funding file''s own contact.', 'M4: never on a personal funding file''s link');
reset role;

-- M8: another fee's texts read only with the money grant (the agreement's text by everyone), and only a money holder revokes another fee
select pg_temp.s();
select is((select array_agg(t.title order by t.title) from authorization_texts t where t.client_id = (select k from fx) and t.kind = 'fee_terms'),
  array['Fee agreement'], 'M8: S reads the agreement''s text and not another fee''s');
reset role;
select pg_temp.g();
select is((select array_agg(t.title order by t.title) from authorization_texts t where t.client_id = (select k from fx) and t.kind = 'fee_terms'),
  array['Fee agreement', 'Fee terms'], '... G reads both');
reset role;
-- I1: Eli's 3% fee (3 days ago) and his fee agreement (2 days ago); the 3% revoked now
create temp table eli as
with other as (insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
               select t.client_id, (select eli from fx), 'fee_terms', t.id, t.body_sha256, 'granted', '{"fee_bp": 300, "fee_basis": "funded_amount"}', now() - interval '3 days'
               from authorization_texts t where t.client_id = (select k from fx) and t.title = 'Fee terms' returning id),
     signed as (insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
                select t.client_id, (select eli from fx), 'fee_terms', t.id, t.body_sha256, 'granted', private.fee_agreement_terms(), now() - interval '2 days'
                from authorization_texts t where t.id = (select text_k from ag) returning id)
select (select id from other) as other, (select id from signed) as signed;
grant select on eli to authenticated;
select pg_temp.s();
select throws_ok($$select public.authorization_revoke((select other from eli), 'client asked')$$, 'CR007', null, 'M8: S cannot revoke another fee''s grant');
reset role;
select pg_temp.g();
select lives_ok($$select public.authorization_revoke((select other from eli), 'client asked')$$, '... G can');
select throws_ok($$select public.authorization_revoke((select other from eli), 'again')$$, '22023', 'only a grant still in force can be revoked',
  '... once');
reset role;
select is(private.authorization_in_force((select k from fx), (select eli from fx), 'fee_terms', '{"agreement_version": 1}'), (select signed from eli),
  'I1: revoking another fee after the agreement leaves the agreement in force');
select is(private.authorization_in_force((select k from fx), (select eli from fx), 'fee_terms', '{}'), (select signed from eli),
  '... and it is the fee consent in force (Mark funded''s)');
select pg_temp.g();
select lives_ok($$select public.authorization_revoke((select signed from eli), 'client asked')$$, '... so it can still be revoked');
reset role;

-- M2: with the agreement in force, a link that still asks it is answered as already signed (Dana signed on another link above)
insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select (select k from fx), l.id, 'authorization', 40, 'x', 'fee_terms', (select text_k from ag), (select terms from ag)
  from document_links l where l.token_hash = sha256('newest') and not exists (select 1 from document_requests r where r.link_id = l.id and r.authorization_kind = 'fee_terms' and r.status = 'needed');
select private.link_token_insert((select k from fx), (select id from document_links where token_hash = sha256('newest')), sha256('newest-token'), 'staff');
select throws_ok($$select public.link_fee_agreement_sign((select k from fx), sha256('newest-token'), null, sha256('doc'), 1, pg_temp.passed((select k from fx), sha256('newest-token')))$$,
  '22023', 'already signed', 'M2: the agreement in force: already signed');

-- ---------------------------------------------------------------- EN904: one signature answers every link that asks it

-- Pia's link A asks the agreement (made above, its token pia-token); staff ask it again on link B; Pia signs on B (link_authorize, the
-- service role's): A's request is done too, pointing at the same grant, so step 5 on A never asks her seven initials again
create temp table pia as
with b as (insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
           values ((select p from fx), (select pia from fx), pg_temp.deal('pbiz'), sha256('pia-b'), now() + interval '14 days') returning id)
select (select id from b) as b,
       (select r.id from document_requests r join document_links l on l.id = r.link_id
        where l.client_id = (select p from fx) and l.token_hash <> sha256('pia-b') and r.authorization_kind = 'fee_terms' and r.status = 'needed' limit 1) as a_request;
insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select (select p from fx), (select b from pia), 'authorization', 1, 'x', 'fee_terms', private.fee_agreement_text_id((select p from fx)), private.fee_agreement_terms();
select private.link_token_insert((select p from fx), (select b from pia), sha256('pia-b-token'), 'staff');
create temp table pia_grant as
select public.link_authorize((select p from fx), sha256('pia-b-token'),
                             (select r.id from document_requests r where r.link_id = (select b from pia) and r.authorization_kind = 'fee_terms'), '203.0.113.9', 'pgTAP') as id;
select is((select row(r.status, r.authorization_id = (select id from pia_grant))::text from document_requests r where r.id = (select a_request from pia)),
  '(done,t)', 'EN904: signed on link B, link A''s waiting agreement request is done too, pointing at the same grant');
select is((select count(*) from document_requests r join document_links l on l.id = r.link_id
           where l.contact_id = (select pia from fx) and r.authorization_kind = 'fee_terms' and r.status = 'needed'), 0::bigint,
  '... and no agreement request of Pia''s still waits');
select throws_ok($$select public.link_fee_agreement_sign((select p from fx), sha256('pia-token'), null, sha256('doc'), 1, pg_temp.passed((select p from fx), sha256('pia-token')))$$,
  '22023', 'already signed', '... while link A itself answers already signed (the backstop)');
-- another fee's grant answers nothing of the agreement's
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope)
  select t.client_id, (select dana from fx), 'fee_terms', t.id, t.body_sha256, 'granted', '{"fee_bp": 300, "fee_basis": "funded_amount"}'
  from authorization_texts t where t.client_id = (select k from fx) and t.title = 'Fee terms';
select ok(exists (select 1 from document_requests r where r.link_id = (select id from document_links where token_hash = sha256('newest'))
                    and r.authorization_kind = 'fee_terms' and r.status = 'needed'),
  'EN904: another fee''s grant leaves a waiting agreement request waiting');

select * from finish();
rollback;
