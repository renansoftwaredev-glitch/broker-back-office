begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task QF-6 (QA-3 row 2, PUBLIC-F04; funding spec §13.5): link_offer_lenders gives the link's server each published offer of the link's
-- deal with its lender's name only where private.link_lender_name allows it for the link's contact, null otherwise, so an offer card names
-- no lender the client has not agreed to share with. Fixtures (superuser; rolled back): clients A and B (funding, an internal plan). A's
-- lenders: Harbor (term), Bayview (mca), Cove (term). A's contacts each have a deal and a live link (hash 'qf6-<name>'): Dee (published offers
-- from Harbor and Bayview, Cove's not published), Ann (a published offer from Harbor), Sam (a link whose deal staff moved to Ann), Ned (a
-- link with no deal). B: Gil, with a published offer from B's lender Birch.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, v.n, 'funding', 'America/Chicago' from agencies, (values ('A'), ('B')) v (n);
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = true;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'decisions_in', 'Decisions in', 80, 'open' from pipelines;
insert into authorization_texts (client_id, kind, title, body, body_sha256)
  select id, 'data_sharing', 'Sharing', 'Sharing v1', sha256('Sharing v1'::bytea) from clients;
insert into lenders (client_id, name, class, status)
  select c.id, v.n, v.k, 'active' from clients c
  join (values ('A', 'Harbor Capital', 'term'), ('A', 'Bayview Revenue Partners', 'mca'), ('A', 'Cove Lending', 'term'), ('B', 'Birch Finance', 'term')) v (c, n, k)
    on v.c = c.name;
insert into contacts (client_id, first_name, email)
  select c.id, v.f, lower(v.f) || '@example.test' from clients c
  join (values ('A', 'Dee'), ('A', 'Ann'), ('A', 'Sam'), ('A', 'Ned'), ('B', 'Gil')) v (c, f) on v.c = c.name;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, s.pipeline_id, s.id, k.id, k.first_name || '-file' from contacts k join pipeline_stages s on s.client_id = k.client_id
  where k.first_name <> 'Ned';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  select k.client_id, k.id, o.id, sha256(convert_to('qf6-' || k.first_name, 'UTF8')), now() + interval '14 days', now()
  from contacts k left join opportunities o on o.contact_id = k.id;
update opportunities set contact_id = (select id from contacts where first_name = 'Ann') where name = 'Sam-file';

-- an offer on the deal from the lender: a submission at "offer", its offer published unless told otherwise
create function pg_temp.offer(p_deal text, p_lender text, p_published boolean default true) returns bigint language plpgsql as $$
declare
  v_submission bigint;
  v_offer bigint;
begin
  insert into public.submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'offer', now() - interval '3 days', '{}'
  from public.opportunities o join public.lenders l on l.client_id = o.client_id and l.name = p_lender where o.name = p_deal
  returning id into v_submission;
  insert into public.offers (client_id, submission_id, opportunity_id, amount_cents, published_at)
  select s.client_id, s.id, s.opportunity_id, 6000000, case when p_published then now() end from public.submissions s where s.id = v_submission
  returning id into v_offer;
  return v_offer;
end $$;
select pg_temp.offer('Dee-file', 'Harbor Capital'), pg_temp.offer('Dee-file', 'Bayview Revenue Partners'), pg_temp.offer('Dee-file', 'Cove Lending', false),
       pg_temp.offer('Ann-file', 'Harbor Capital'), pg_temp.offer('Gil-file', 'Birch Finance');

-- a data-sharing grant the contact gave p_ago ago, with the scope given
create function pg_temp.share(p_contact text, p_scope jsonb, p_ago interval) returns void language sql as $$
  insert into public.authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select k.client_id, k.id, 'data_sharing', t.id, t.body_sha256, 'granted', p_scope, now() - p_ago
  from public.contacts k join public.authorization_texts t on t.client_id = k.client_id and t.kind = 'data_sharing' where k.first_name = p_contact
$$;
create function pg_temp.link(p_name text) returns bigint language sql stable as $$
  select id from public.document_links where token_hash = sha256(convert_to('qf6-' || p_name, 'UTF8'))
$$;
create function pg_temp.c(p_name text) returns bigint language sql stable as $$ select id from public.clients where name = p_name $$;
-- the link's offers as "lender of the offer: name or -", in offer order
create function pg_temp.named(p_link text, p_client text default 'A') returns text language sql stable as $$
  select string_agg(l.name || ':' || coalesce(n.lender, '-'), ', ' order by n.offer_id)
  from public.link_offer_lenders(pg_temp.c(p_client), pg_temp.link(p_link)) n
  join public.offers f on f.id = n.offer_id join public.submissions u on u.id = f.submission_id join public.lenders l on l.id = u.lender_id
$$;
grant execute on all functions in schema pg_temp to service_role;

-- ---------------------------------------------------------------- the grants and the definer's form

select is((select string_agg(r, ',' order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.link_offer_lenders(bigint, bigint)', 'execute') <> (r = 'service_role')),
  null, 'the read is the service role''s only (never anon or a member)');
select ok(not has_function_privilege('public', 'public.link_offer_lenders(bigint, bigint)', 'execute'), 'and not public''s');
select is((select p.prosecdef and p.proconfig = array['search_path=""'] and p.provolatile = 's' from pg_proc p where p.oid = 'public.link_offer_lenders(bigint, bigint)'::regprocedure),
  true, 'a stable definer with an empty search_path');
select is(pg_get_function_result('public.link_offer_lenders(bigint, bigint)'::regprocedure), 'TABLE(offer_id bigint, lender text)',
  'it gives each offer''s id and a name, nothing else');

-- ---------------------------------------------------------------- the rule: a name only once the link's contact agreed to share with that lender

set local role service_role;
select is(pg_temp.named('Dee'), 'Harbor Capital:-, Bayview Revenue Partners:-', 'no grant: each published offer, no name (Cove''s unpublished offer is not there)');
reset role;
select pg_temp.share('Ann', jsonb_build_object('lender_ids', jsonb_build_array((select id from lenders where name = 'Harbor Capital')), 'lender_names', '["Harbor Capital"]'::jsonb), '1 hour');
set local role service_role;
select is(pg_temp.named('Dee'), 'Harbor Capital:-, Bayview Revenue Partners:-', 'another contact''s grant naming Harbor names it to no one else');
select is(pg_temp.named('Ann'), 'Harbor Capital:Harbor Capital', 'Ann''s own grant names Harbor on her link');
reset role;
select pg_temp.share('Dee', '{"lender_classes": ["Term loan lenders"]}', '50 minutes');
set local role service_role;
select is(pg_temp.named('Dee'), 'Harbor Capital:Harbor Capital, Bayview Revenue Partners:-', 'a class grant (Term loan lenders) names Harbor, not Bayview');
reset role;
select pg_temp.share('Dee', '{"lender_names": ["Bayview Revenue Partners"]}', '40 minutes');
set local role service_role;
select is(pg_temp.named('Dee'), 'Harbor Capital:Harbor Capital, Bayview Revenue Partners:Bayview Revenue Partners',
  'a second grant naming Bayview (no ids) names Bayview too; the class grant still names Harbor');
reset role; -- the rule itself is no API role's: compared as the superuser
select is((select count(*) filter (where n.lender is distinct from private.link_lender_name(f.client_id, l.contact_id, u.lender_id))::int
           from public.document_links l
           cross join lateral public.link_offer_lenders(l.client_id, l.id) n
           join public.offers f on f.id = n.offer_id join public.submissions u on u.id = f.submission_id
           where l.client_id = pg_temp.c('A')),
  0, 'every name it gives is link_lender_name''s for the link''s contact');
reset role;
insert into authorizations (client_id, contact_id, kind, status, revokes_id, scope, captured_at)
  select k.client_id, k.id, 'data_sharing', 'revoked', (select max(id) from authorizations where kind = 'data_sharing' and contact_id = k.id), '{}', now() - interval '30 minutes'
  from contacts k where k.first_name = 'Dee';
set local role service_role;
select is(pg_temp.named('Dee'), 'Harbor Capital:-, Bayview Revenue Partners:-', 'after Stop sharing with lenders (a revocation recorded by staff) no lender is named');

-- ---------------------------------------------------------------- only the link's own deal, contact and client

select is(pg_temp.named('Sam'), null, 'a link whose deal moved to another contact reads no offer (Ann''s offer is not Sam''s)');
select is(pg_temp.named('Ned'), null, 'a link with no deal reads none');
select is((select count(*)::int from public.link_offer_lenders(pg_temp.c('A'), pg_temp.link('Gil'))), 0, 'client A asking for B''s link reads nothing');
select is((select count(*)::int from public.link_offer_lenders(pg_temp.c('B'), pg_temp.link('Dee'))), 0, 'client B asking for A''s link reads nothing');
select is(pg_temp.named('Gil', 'B'), 'Birch Finance:-', 'B''s own link reads only B''s offer');
reset role;

select * from finish();
rollback;
