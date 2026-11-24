begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

-- Self-contained: every agency goes inside this transaction, and comes back at the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-K (ruling EN947), C585 (3) and the Release 10.9 gate note: package_check's consent task for a lender closes only when that
-- lender's consent holds by package_check's own rule. For a card, every issuer the lender needs (each one its consent was asked for on the
-- deal's links, and the grant's own) has a grant in force. The deal is the one the grant's scope names, never its opportunity_id column.
-- Fixtures (superuser; rolled back): client K (funding) with Dana; lenders Harbor Capital and Summit Ridge; the deals "card" (Dana's) and
-- "other" (Dana's too); Dana's link on "card" asking her consent to Harbor for the Chase and the Amex card.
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
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source)
  select k, dana, deal, sha256('dana'), now() + interval '14 days', now(), 'staff' from fx;
-- lenders_consent_ask's two asks, one per issuer (its scope has no deal: the capture adds the link's)
insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select f.k, l.id, 'authorization', v.n, 'Send my application', 'application', f.text_id,
         jsonb_build_object('product', 'Business credit card', 'lender_ids', jsonb_build_array(f.harbor), 'lender_names', jsonb_build_array('Harbor Capital'), 'issuer', v.issuer)
  from fx f join document_links l on l.token_hash = sha256('dana') cross join (values (1, 'Chase'), (2, 'Amex')) v (n, issuer);
-- package_check's tasks, one per lender (its words name no issuer)
insert into tasks (client_id, contact_id, opportunity_id, title)
  select k, dana, d, format('Get the client''s application authorization for %s, Business credit card', n)
  from fx cross join (values ('Harbor Capital'), ('Summit Ridge')) v (n) cross join lateral (values (deal), (other)) o (d);
create function pg_temp.grant(p_column bigint, p_scope jsonb) returns void language sql as $$
  insert into public.authorizations (client_id, contact_id, opportunity_id, kind, status, text_id, text_sha256, scope, captured_at)
  select f.k, f.dana, p_column, 'application', 'granted', t.id, t.body_sha256, p_scope, now() from fx f join public.authorization_texts t on t.id = f.text_id
$$;
create function pg_temp.harbor(p_deal bigint, p_issuer text) returns jsonb language sql stable as $$
  select jsonb_build_object('opportunity_id', p_deal, 'product', 'Business credit card', 'lender_ids', jsonb_build_array(f.harbor),
                            'lender_names', jsonb_build_array('Harbor Capital'), 'issuer', p_issuer) from fx f
$$;
create function pg_temp.open(p_lender text, p_deal bigint) returns boolean language sql stable as $$
  select done_at is null from public.tasks
  where opportunity_id = p_deal and title = format('Get the client''s application authorization for %s, Business credit card', p_lender)
$$;

-- ---------------------------------------------------------------- a card: every issuer the lender needs

select pg_temp.grant((select deal from fx), pg_temp.harbor((select deal from fx), 'Chase'));
select is(pg_temp.open('Harbor Capital', (select deal from fx)), true, 'Chase alone: Harbor''s task stays open, its Amex consent still waits');
select pg_temp.grant((select deal from fx), pg_temp.harbor((select deal from fx), 'Amex'));
select is(pg_temp.open('Harbor Capital', (select deal from fx)), false, 'Chase and Amex both granted: Harbor''s task closes');
select is(pg_temp.open('Summit Ridge', (select deal from fx)), true, 'another lender''s task stays open');

-- ---------------------------------------------------------------- the deal from the consent's scope, never the column

-- the column names "other", the scope names "card": package_check reads only the scope, so "other"'s task stays open
select pg_temp.grant((select other from fx),
                     (select jsonb_build_object('opportunity_id', deal, 'product', 'Business credit card', 'lender_names', jsonb_build_array('Summit Ridge'), 'issuer', 'Chase') from fx));
select is(pg_temp.open('Summit Ridge', (select other from fx)), true, 'the column''s deal is not the consent''s: its task stays open');
select is(pg_temp.open('Summit Ridge', (select deal from fx)), false, 'the scope''s deal closes its task (Summit was asked for no issuer, so its grant''s own counts)');
-- a scope with no deal is honoured by no package_check, whatever the column says
select pg_temp.grant((select other from fx), (select jsonb_build_object('product', 'Business credit card', 'lender_ids', jsonb_build_array(harbor), 'issuer', 'Chase') from fx));
select is(pg_temp.open('Harbor Capital', (select other from fx)), true, 'a consent whose scope names no deal closes nothing');

select * from finish();
rollback;
