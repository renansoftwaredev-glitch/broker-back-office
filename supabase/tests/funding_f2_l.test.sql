begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

-- Self-contained: every agency goes inside this transaction, and comes back at the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-L (ruling EN951), C588 (c) and (d): the consent trigger reads a card lender's needed issuers as package_check is called with them:
-- each issuer its consent was asked for on the deal's links that are still on, each issuer of the lender's open packages on the deal
-- (submissions.issuer, which submission_package and submission_mark_sent pass to package_check), and the grant's own. A card grant with no
-- issuer closes nothing; a malformed scope closes nothing and never fails the insert.
-- Fixtures (superuser; rolled back): client K (funding) with Dana; lenders Harbor Capital and Summit Ridge; the deals "card" and "other"
-- (Dana's both). On "card": Dana's open link asks her consent to Harbor for the Chase and the Amex card; a turned-off link asked it to
-- Summit for the Discover card; Harbor's open package names Citi, its declined one Wells.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'K', 'funding', 'America/Chicago' from agencies;
insert into contacts (client_id, first_name) select id, 'Dana' from clients;
insert into authorization_texts (client_id, kind, title, body, body_sha256)
  select id, 'application', 'Send my application', 'body', sha256(convert_to('body', 'UTF8')) from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 0, 'open' from pipelines;
insert into lenders (client_id, name, class, status) select c.id, v.n, 'card_issuer', 'active' from clients c cross join (values ('Harbor Capital'), ('Summit Ridge')) v (n);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select c.id, p.id, s.id, k.id, v.n from clients c join pipelines p on p.client_id = c.id join pipeline_stages s on s.pipeline_id = p.id
  join contacts k on k.client_id = c.id cross join (values ('card'), ('other')) v (n);
create temp table fx as
select (select id from clients) as k, (select id from contacts) as dana, (select id from lenders where name = 'Harbor Capital') as harbor,
       (select id from lenders where name = 'Summit Ridge') as summit, (select id from opportunities where name = 'card') as deal,
       (select id from opportunities where name = 'other') as other, (select id from authorization_texts) as text_id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source, revoked_at)
  select k, dana, deal, sha256(v.t::bytea), now() + interval '14 days', now(), 'staff', v.off from fx cross join (values ('on', null::timestamptz), ('off', now())) v (t, off);
-- lenders_consent_ask's asks, one per issuer (its scope has no deal: the capture adds the link's)
insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select f.k, l.id, 'authorization', v.n, 'Send my application', 'application', f.text_id,
         jsonb_build_object('product', 'Business credit card', 'lender_ids', jsonb_build_array(v.lender), 'lender_names', jsonb_build_array(v.name), 'issuer', v.issuer)
  from fx f cross join lateral (values ('on', 1, f.harbor, 'Harbor Capital', 'Chase'), ('on', 2, f.harbor, 'Harbor Capital', 'Amex'), ('off', 1, f.summit, 'Summit Ridge', 'Discover')) v (t, n, lender, name, issuer)
  join document_links l on l.token_hash = sha256(v.t::bytea);
-- Harbor's packages on "card": Citi's open, Wells's declined
insert into submissions (client_id, opportunity_id, lender_id, product, issuer, status, decline_code, submitted_at, authorization_ids)
  select k, deal, harbor, 'Business credit card', v.issuer, v.status, v.code, v.at, '{}' from fx
  cross join (values ('Citi', 'packaged', null, null::timestamptz), ('Wells', 'declined', 'credit', now())) v (issuer, status, code, at);
-- package_check's tasks, one per lender (its words name no issuer)
insert into tasks (client_id, contact_id, opportunity_id, title)
  select k, dana, d, format('Get the client''s application authorization for %s, Business credit card', n)
  from fx cross join (values ('Harbor Capital'), ('Summit Ridge')) v (n) cross join lateral (values (deal), (other)) o (d);
create function pg_temp.grant(p_scope jsonb) returns void language sql as $$
  insert into public.authorizations (client_id, contact_id, kind, status, text_id, text_sha256, scope, captured_at)
  select f.k, f.dana, 'application', 'granted', t.id, t.body_sha256, p_scope, now() from fx f join public.authorization_texts t on t.id = f.text_id
$$;
create function pg_temp.card(p_deal bigint, p_lender text, p_issuer text) returns jsonb language sql stable as $$
  select jsonb_build_object('opportunity_id', p_deal, 'product', 'Business credit card', 'lender_names', jsonb_build_array(p_lender))
         || case when p_issuer is null then '{}' else jsonb_build_object('issuer', p_issuer) end
$$;
create function pg_temp.open(p_lender text, p_deal bigint) returns boolean language sql stable as $$
  select done_at is null from public.tasks
  where opportunity_id = p_deal and title = format('Get the client''s application authorization for %s, Business credit card', p_lender)
$$;

-- ---------------------------------------------------------------- C588 (c): the issuers package_check is called with

select pg_temp.grant(pg_temp.card((select deal from fx), 'Harbor Capital', 'Chase'));
select pg_temp.grant(pg_temp.card((select deal from fx), 'Harbor Capital', 'Amex'));
select is(pg_temp.open('Harbor Capital', (select deal from fx)), true, 'both issuers asked on the link granted: Harbor''s task stays open, its open Citi package still waits');
select pg_temp.grant(pg_temp.card((select deal from fx), 'Harbor Capital', 'Citi'));
select is(pg_temp.open('Harbor Capital', (select deal from fx)), false, 'Citi granted too: Harbor''s task closes (its declined Wells package needs nothing)');
select pg_temp.grant(pg_temp.card((select deal from fx), 'Summit Ridge', 'Chase'));
select is(pg_temp.open('Summit Ridge', (select deal from fx)), false, 'the Discover ask sits on a turned-off link: Summit''s own grant closes its task');

-- ---------------------------------------------------------------- C588 (d): an issuer-less card grant, and malformed scopes

select pg_temp.grant(pg_temp.card((select other from fx), 'Harbor Capital', null));
select is(pg_temp.open('Harbor Capital', (select other from fx)), true, 'a card grant that names no issuer closes nothing');

select lives_ok($$ select pg_temp.grant((select jsonb_build_object('opportunity_id', other::text, 'product', 'Business credit card', 'lender_ids', summit::text, 'issuer', 'Chase') from fx)) $$,
                'a deal id as text and lender ids that are no list never fail the insert');
select lives_ok($$ select pg_temp.grant((select jsonb_build_object('opportunity_id', other, 'product', 'Business credit card', 'lender_ids', jsonb_build_array(jsonb_build_object('id', summit), '12x', 1.5),
                                                                   'lender_names', jsonb_build_object('Summit Ridge', true), 'issuer', jsonb_build_array('Chase')) from fx)) $$,
                'lender ids of every shape, names as an object and an issuer as a list never fail the insert');
select lives_ok($$ select pg_temp.grant((select jsonb_build_object('opportunity_id', other, 'product', 'Business credit card', 'lender_names', jsonb_build_array('Summit Ridge'), 'issuer', jsonb_build_object('x', 1)) from fx)) $$,
                'a named lender with an issuer as an object never fails the insert');
select is(pg_temp.open('Summit Ridge', (select other from fx)), true, 'a malformed scope closes nothing');

select * from finish();
rollback;
