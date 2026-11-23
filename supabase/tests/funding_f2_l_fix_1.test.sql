begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

-- Self-contained: every agency goes inside this transaction, and comes back at the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-L fix round 1 (ruling EN953): the consent trigger needs a card lender's issuer only from its packages still waiting to be sent
-- (status 'packaged', the only status submission_mark_sent runs package_check for), on this deal and for this product; and a card grant
-- whose issuer is not a string closes nothing.
-- Fixtures (superuser; rolled back): client K (funding) with Dana; the deals "card" and "other" (Dana's both); one card lender per case,
-- each with its package_check task on "card"; every grant below is Dana's Chase consent for "card" and the Business credit card.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'K', 'funding', 'America/Chicago' from agencies;
insert into contacts (client_id, first_name) select id, 'Dana' from clients;
insert into authorization_texts (client_id, kind, title, body, body_sha256)
  select id, 'application', 'Send my application', 'body', sha256(convert_to('body', 'UTF8')) from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 0, 'open' from pipelines;
insert into lenders (client_id, name, class, status)
  select c.id, v.n, 'card_issuer', 'active' from clients c
  cross join (values ('Null Bank'), ('Open Bank'), ('Sent Bank'), ('Elsewhere Bank'), ('Product Bank'), ('Funded Bank'), ('Withdrawn Bank')) v (n);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select c.id, p.id, s.id, k.id, v.n from clients c join pipelines p on p.client_id = c.id join pipeline_stages s on s.pipeline_id = p.id
  join contacts k on k.client_id = c.id cross join (values ('card'), ('other')) v (n);
create temp table fx as
select (select id from clients) as k, (select id from contacts) as dana, (select id from opportunities where name = 'card') as deal,
       (select id from opportunities where name = 'other') as other, (select id from authorization_texts) as text_id;
-- each lender's Citi package: on "card" for the Business credit card unless the case says otherwise
insert into submissions (client_id, opportunity_id, lender_id, product, issuer, status, submitted_at, authorization_ids)
  select f.k, case when v.n = 'Elsewhere Bank' then f.other else f.deal end, l.id, v.product, 'Citi', v.status, v.at, '{}'
  from fx f cross join (values
    ('Open Bank', 'Business credit card', 'packaged', null::timestamptz),
    ('Sent Bank', 'Business credit card', 'submitted', now()),
    ('Elsewhere Bank', 'Business credit card', 'packaged', null),
    ('Product Bank', '0% card', 'packaged', null),
    ('Funded Bank', 'Business credit card', 'funded', now()),
    ('Withdrawn Bank', 'Business credit card', 'withdrawn', null)) v (n, product, status, at)
  join lenders l on l.name = v.n;
-- package_check's tasks, one per lender (its words name no issuer)
insert into tasks (client_id, contact_id, opportunity_id, title)
  select f.k, f.dana, f.deal, format('Get the client''s application authorization for %s, Business credit card', l.name) from fx f cross join lenders l;
create function pg_temp.grant(p_lender text, p_issuer jsonb) returns void language sql as $$
  insert into public.authorizations (client_id, contact_id, kind, status, text_id, text_sha256, scope, captured_at)
  select f.k, f.dana, 'application', 'granted', t.id, t.body_sha256,
         jsonb_build_object('opportunity_id', f.deal, 'product', 'Business credit card', 'lender_names', jsonb_build_array(p_lender), 'issuer', p_issuer), now()
  from fx f join public.authorization_texts t on t.id = f.text_id
$$;
create function pg_temp.open(p_lender text) returns boolean language sql stable as $$
  select t.done_at is null from public.tasks t join fx f on t.opportunity_id = f.deal
  where t.title = format('Get the client''s application authorization for %s, Business credit card', p_lender)
$$;

-- ---------------------------------------------------------------- item 2: a card grant's issuer must be a string

select pg_temp.grant('Null Bank', 'null');
select is(pg_temp.open('Null Bank'), true, 'a card grant whose issuer is null closes nothing');

-- ---------------------------------------------------------------- item 1: only a package still waiting to be sent needs its issuer

select pg_temp.grant('Open Bank', '"Chase"');
select is(pg_temp.open('Open Bank'), true, 'a Citi package still waiting to be sent keeps the task open');
select pg_temp.grant('Sent Bank', '"Chase"');
select is(pg_temp.open('Sent Bank'), false, 'a Citi package already sent no longer keeps the task open');
select pg_temp.grant('Elsewhere Bank', '"Chase"');
select is(pg_temp.open('Elsewhere Bank'), false, 'a Citi package on another deal does not keep the task open');
select pg_temp.grant('Product Bank', '"Chase"');
select is(pg_temp.open('Product Bank'), false, 'a Citi package for another product does not keep the task open');
select pg_temp.grant('Funded Bank', '"Chase"');
select is(pg_temp.open('Funded Bank'), false, 'a funded Citi package does not keep the task open');
select pg_temp.grant('Withdrawn Bank', '"Chase"');
select is(pg_temp.open('Withdrawn Bank'), false, 'a withdrawn Citi package does not keep the task open');

select * from finish();
rollback;
