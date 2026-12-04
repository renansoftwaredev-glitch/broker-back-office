begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(15);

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

-- Task F2-J (ruling EN941): the walk-through's friction, the database's part. The lenders' consent is read before the press
-- (lender_consents_missing) and package_check's consent tasks close on the consent; each other owner's photo ID is asked on their own link
-- (owner_link_ask), never on the applicant's. Fixtures (superuser; rolled back): agency 1 with M its owner; agency 2 with N its owner. K
-- (funding, internal plan: the lender hub): Acme Bakery LLC with Dana (60%) and Luis (40%, with an email); the sharing, credit and application
-- texts; lenders Harbor Capital and Summit Ridge; the deal "file" (open, business funding, Dana's).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111'), ('agency-2', '22222222-2222-2222-2222-222222222222')) v (a, u) on v.a = a.name;
insert into clients (agency_id, name, pack_key, timezone) select id, 'K', 'funding', 'America/Chicago' from agencies where name = 'agency-1';
insert into client_plans (client_id, plan_key, addons, internal) select id, null, '{}', true from clients;
insert into companies (client_id, name) select id, 'Acme Bakery LLC' from clients;
insert into contacts (client_id, company_id, first_name, last_name, email, custom)
  select c.id, co.id, v.f, v.l, v.e, v.custom::jsonb from clients c join companies co on co.client_id = c.id
  cross join (values ('Dana', 'Wells', 'dana@example.test', '{"ownership_percent": 60}'), ('Luis', 'Ortega', 'luis@example.test', '{"ownership_percent": 40}')) v (f, l, e, custom);
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select c.id, v.k, v.t, v.t || ' body', sha256(convert_to(v.t || ' body', 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients c cross join (values ('data_sharing', 'Share my application'), ('credit_pull', 'A soft check'), ('application', 'Send my application')) v (k, t);
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'new_application', 'New Application', 0, 'open' from pipelines;
insert into lenders (client_id, name, class, status) select c.id, v.n, 'mca', 'active' from clients c cross join (values ('Harbor Capital'), ('Summit Ridge')) v (n);
insert into lender_agreements (client_id, lender_id, extra_client_fee_allowed, status) select client_id, id, true, 'active' from lenders;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name, custom)
  select c.id, p.id, s.id, k.id, k.company_id, 'file', '{"product": "Merchant cash advance"}'
  from clients c join pipelines p on p.client_id = c.id join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = c.id and k.first_name = 'Dana';

create temp table fx as
select (select id from clients) as k, (select id from contacts where first_name = 'Dana') as dana, (select id from contacts where first_name = 'Luis') as luis,
       (select id from lenders where name = 'Harbor Capital') as harbor, (select id from lenders where name = 'Summit Ridge') as summit,
       (select id from opportunities where name = 'file') as deal;
grant select on fx to authenticated;
-- a link's requests, in order: kind, the authorization's kind or the item
create function pg_temp.asks(p_link bigint) returns text language sql stable as $$
  select string_agg(coalesce(r.authorization_kind, r.item_key, r.kind), ',' order by r.position, r.id) from public.document_requests r where r.link_id = p_link
$$;
create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_superuser() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
end $$;

-- ---------------------------------------------------------------- the lenders' consent, before the press

select pg_temp.as('11111111-1111-1111-1111-111111111111');
select is(public.lender_consents_missing((select deal from fx), 'Merchant cash advance', array[(select harbor from fx), (select summit from fx)]),
          array[(select harbor from fx), (select summit from fx)], 'with no application consent, both lenders wait for it');
select pg_temp.as('22222222-2222-2222-2222-222222222222');
select throws_ok(format('select public.lender_consents_missing(%s, %L, array[%s]::bigint[])', (select deal from fx), 'Merchant cash advance', (select harbor from fx)),
                 '42501', null, 'a member of another agency reads nothing');
select pg_temp.as_superuser();
select ok(not has_function_privilege('anon', 'public.lender_consents_missing(bigint, text, bigint[], text)', 'execute'), 'anon cannot ask');

-- package_check's two consent tasks, then Dana's consent to Harbor (by id and by name, as lenders_consent_ask asks it)
insert into tasks (client_id, contact_id, opportunity_id, title)
  select k, dana, deal, format('Get the client''s application authorization for %s, Merchant cash advance', n) from fx cross join (values ('Harbor Capital'), ('Summit Ridge')) v (n);
insert into tasks (client_id, contact_id, opportunity_id, title)
  select k, dana, deal, 'Get the client''s application authorization for Harbor Capital, Term loan' from fx;
insert into authorizations (client_id, contact_id, opportunity_id, kind, status, text_id, text_sha256, scope, captured_at)
  select f.k, f.dana, f.deal, 'application', 'granted', t.id, t.body_sha256,
         jsonb_build_object('opportunity_id', f.deal, 'product', 'Merchant cash advance', 'lender_ids', jsonb_build_array(f.harbor), 'lender_names', jsonb_build_array('Harbor Capital')),
         now()
  from fx f join authorization_texts t on t.client_id = f.k and t.kind = 'application';

select pg_temp.as('11111111-1111-1111-1111-111111111111');
select is(public.lender_consents_missing((select deal from fx), 'Merchant cash advance', array[(select harbor from fx), (select summit from fx)]),
          array[(select summit from fx)], 'Harbor is allowed now; Summit still waits');
select is(public.lender_consents_missing((select deal from fx), 'Term loan', array[(select harbor from fx)]),
          array[(select harbor from fx)], 'a consent for another product does not count');
select pg_temp.as_superuser();
select is((select done_at is not null from tasks where title = 'Get the client''s application authorization for Harbor Capital, Merchant cash advance'), true,
          'the consent closes its lender''s task');
select is((select done_at is null from tasks where title = 'Get the client''s application authorization for Summit Ridge, Merchant cash advance'), true,
          'another lender''s task stays open');
select is((select done_at is null from tasks where title = 'Get the client''s application authorization for Harbor Capital, Term loan'), true,
          'a task for another product stays open');

-- a consent naming its lender by name only (no ids) still closes its task
insert into tasks (client_id, contact_id, opportunity_id, title)
  select k, dana, deal, 'Get the client''s application authorization for Summit Ridge, Merchant cash advance' from fx;
insert into authorizations (client_id, contact_id, opportunity_id, kind, status, text_id, text_sha256, scope, captured_at)
  select f.k, f.dana, f.deal, 'application', 'granted', t.id, t.body_sha256,
         jsonb_build_object('opportunity_id', f.deal, 'product', 'Merchant cash advance', 'lender_names', jsonb_build_array('Summit Ridge')), now()
  from fx f join authorization_texts t on t.client_id = f.k and t.kind = 'application';
select is((select count(*)::int from tasks where title = 'Get the client''s application authorization for Summit Ridge, Merchant cash advance' and done_at is null), 0,
          'a consent by name closes that lender''s open tasks');

-- ---------------------------------------------------------------- each owner's photo ID on their own link

select pg_temp.as('11111111-1111-1111-1111-111111111111');
select set_config('f2j.luis_link', public.owner_link_ask((select deal from fx), (select luis from fx))::text, true);
select pg_temp.as_superuser();
select is(pg_temp.asks(current_setting('f2j.luis_link')::bigint), 'details,owner_id,data_sharing,credit_pull,application',
          'Luis''s own link asks for his own photo ID beside his numbers and his copy');
select is((select title from document_requests r join document_links l on l.id = r.link_id where l.contact_id = (select luis from fx) and r.item_key = 'owner_id'),
          'Your photo ID', 'in his own words');
select hasnt_trigger('public', 'document_requests', 'document_link_owner_ids', 'no other owner''s ID is added to the applicant''s link');

-- the applicant's link: her photo ID accepted adds no "Photo ID, owner 2 of 2" for Luis
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source)
  select k, dana, deal, sha256('dana'), now() + interval '14 days', now(), 'staff' from fx;
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select k, dana, deal, 'identity', 'identity-1.pdf', 'application/pdf', 1, 'stored', 'link', current_date, k || '/' || gen_random_uuid() from fx;
insert into document_requests (client_id, link_id, kind, position, title, class, item_key, status, vault_document_id, received_at)
  select l.client_id, l.id, 'document', 1, 'A photo ID for each owner', 'identity', 'owner_id', 'received', d.id, now()
  from document_links l, vault_documents d where l.token_hash = sha256('dana') and d.class = 'identity';
update document_requests r set status = 'accepted' from document_links l where l.id = r.link_id and l.token_hash = sha256('dana');
select is(pg_temp.asks((select id from document_links where token_hash = sha256('dana'))), 'owner_id', 'her link still asks only her own photo ID');
select is((select count(*)::int from document_requests where title like 'Photo ID, owner %'), 0, 'nobody is asked for another owner''s ID on her link');

-- a new applicant's link (the staff form's, funding_link_make) asks for her own photo ID by that name
create temp table made as select (private.funding_link_make(k, dana, deal, 'staff')).id as link from fx;
select is((select r.title from document_requests r where r.link_id = (select link from made) and r.item_key = 'owner_id'), 'Your photo ID',
  'the applicant''s own link asks for "Your photo ID"');

select * from finish();
rollback;
