begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

-- Self-contained: every agency goes inside this transaction, and comes back at the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-M (ruling EN956 3): the consent trigger counts a card issuer asked on the deal's links only while the link is on, by the rule the
-- app uses for a link that is no longer on (revoked_at is null and expires_at > now()): an ask on a link past its expiry no longer keeps a
-- lender's task open; an ask on a live link still does.
-- Fixtures (superuser; rolled back): client K (funding) with Dana; card lenders Live Bank and Old Bank; Dana's deal "card". A live link asks
-- Dana's consent to Live Bank for the Discover card; a link that expired yesterday asked it to Old Bank for the Discover card.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'K', 'funding', 'America/Chicago' from agencies;
insert into contacts (client_id, first_name) select id, 'Dana' from clients;
insert into authorization_texts (client_id, kind, title, body, body_sha256)
  select id, 'application', 'Send my application', 'body', sha256(convert_to('body', 'UTF8')) from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 0, 'open' from pipelines;
insert into lenders (client_id, name, class, status) select c.id, v.n, 'card_issuer', 'active' from clients c cross join (values ('Live Bank'), ('Old Bank')) v (n);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select c.id, p.id, s.id, k.id, 'card' from clients c join pipelines p on p.client_id = c.id join pipeline_stages s on s.pipeline_id = p.id
  join contacts k on k.client_id = c.id;
create temp table fx as
select (select id from clients) as k, (select id from contacts) as dana, (select id from opportunities) as deal, (select id from authorization_texts) as text_id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source)
  select k, dana, deal, sha256(v.t::bytea), v.ends, now() - interval '15 days', 'staff' from fx
  cross join (values ('live', now() + interval '14 days'), ('expired', now() - interval '1 day')) v (t, ends);
-- lenders_consent_ask's asks, one per issuer
insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select f.k, l.id, 'authorization', 1, 'Send my application', 'application', f.text_id,
         jsonb_build_object('product', 'Business credit card', 'lender_ids', jsonb_build_array(x.id), 'lender_names', jsonb_build_array(x.name), 'issuer', 'Discover')
  from fx f cross join (values ('live', 'Live Bank'), ('expired', 'Old Bank')) v (t, name)
  join document_links l on l.token_hash = sha256(v.t::bytea) join lenders x on x.name = v.name;
-- package_check's tasks, one per lender
insert into tasks (client_id, contact_id, opportunity_id, title)
  select k, dana, deal, format('Get the client''s application authorization for %s, Business credit card', n) from fx cross join (values ('Live Bank'), ('Old Bank')) v (n);
create function pg_temp.grant_chase(p_lender text) returns void language sql as $$
  insert into public.authorizations (client_id, contact_id, kind, status, text_id, text_sha256, scope, captured_at)
  select f.k, f.dana, 'application', 'granted', t.id, t.body_sha256,
         jsonb_build_object('opportunity_id', f.deal, 'product', 'Business credit card', 'lender_names', jsonb_build_array(p_lender), 'issuer', 'Chase'), now()
  from fx f join public.authorization_texts t on t.id = f.text_id
$$;
create function pg_temp.open(p_lender text) returns boolean language sql stable as $$
  select done_at is null from public.tasks where title = format('Get the client''s application authorization for %s, Business credit card', p_lender)
$$;

select pg_temp.grant_chase('Live Bank');
select is(pg_temp.open('Live Bank'), true, 'the Discover ask sits on a live link: Live Bank''s task stays open on a Chase grant');
select pg_temp.grant_chase('Old Bank');
select is(pg_temp.open('Old Bank'), false, 'the Discover ask sits on a link past its expiry: Old Bank''s own grant closes its task');

select * from finish();
rollback;
