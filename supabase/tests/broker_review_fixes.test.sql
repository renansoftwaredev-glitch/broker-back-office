begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

-- Broker P0 final review (fix pass): an online application on a copy with no agreement published still saves its link; a republish waits
-- only for requests a client can still sign; "another fee" never takes an old agreement's text; an agreement signed under an earlier
-- version stays in force; no health alert points at Agency HQ or names Trifecta. All rolled back with the file.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
update private.platform_settings set fee_agreement = null where id;

create function pg_temp.clauses(p_company text) returns text[] language sql as $$
  select array[p_company || ' has a fee.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.']
$$;
create function pg_temp.terms(p_fee_bp int) returns jsonb language sql as $$
  select jsonb_build_object('fee_bp', p_fee_bp, 'fee_basis', 'funded_amount', 'due_business_days', 2, 'late_cents_per_business_day', 2500,
                            'late_max_business_days', 100, 'agreement_version', 1)
$$;

insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'K', 'funding', 'America/Chicago' from agencies;
insert into contacts (client_id, first_name, last_name, email)
  select c.id, v.f, 'Wells', lower(v.f) || '@example.test' from clients c cross join (values ('Dana'), ('Eli')) v (f);
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind from pipelines p cross join (values ('new_application', 1, 'open'), ('lost', 2, 'lost')) v (k, pos, kind);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status)
  select c.id, p.id, s.id, k.id, v.n, v.st
  from (values ('Dana', 'biz', 'open'), ('Dana', 'gone', 'lost'), ('Eli', 'eli', 'open')) v (who, n, st)
  cross join clients c
  join pipelines p on p.client_id = c.id
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'new_application'
  join contacts k on k.client_id = c.id and k.first_name = v.who;
create temp table fx as
select (select id from clients) as k, (select id from contacts where first_name = 'Dana') as dana, (select id from contacts where first_name = 'Eli') as eli;
create function pg_temp.deal(p_name text) returns bigint language sql as $$ select o.id from public.opportunities o where o.name = p_name $$;
create function pg_temp.agreement_asks(p_link bigint) returns bigint language sql as $$
  select count(*) from public.document_requests r where r.link_id = p_link and r.authorization_kind = 'fee_terms' and r.scope ? 'agreement_version'
$$;

-- ---------------------------------------------------------------- 1. an online application before any publish

create temp table first_link as select (private.funding_link_make((select k from fx), (select dana from fx), pg_temp.deal('biz'), 'online_application')).id as id;
select ok((select id from first_link) is not null, 'an online application''s link is made with no agreement published (never a rolled-back lead)');
select is(pg_temp.agreement_asks((select id from first_link)), 0::bigint, 'and asks for no agreement until one is published');

-- ---------------------------------------------------------------- 2. a republish waits only for requests a client can still sign

select lives_ok($$ select public.fee_agreement_publish(pg_temp.clauses('Acme'), pg_temp.terms(1000)) $$, 'version 1 is published');
create temp table v1 as select private.fee_agreement_text_id((select k from fx)) as text_id;
-- an unsigned agreement request on an expired link, and one on a lost deal's live link: neither can be signed any more
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  values ((select k from fx), (select dana from fx), pg_temp.deal('biz'), sha256('expired'), now() - interval '1 day'),
         ((select k from fx), (select dana from fx), pg_temp.deal('gone'), sha256('lost-deal'), now() + interval '14 days');
insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select (select k from fx), l.id, 'authorization', 1, 'x', 'fee_terms', (select text_id from v1), private.fee_agreement_terms()
  from document_links l where l.token_hash in (sha256('expired'), sha256('lost-deal'));
select lives_ok($$ select public.fee_agreement_publish(pg_temp.clauses('Acme Two'), pg_temp.terms(1200)) $$,
  'a republish goes ahead past requests on an expired link or a lost deal');
create temp table live_link as select (private.funding_link_make((select k from fx), (select dana from fx), pg_temp.deal('biz'), 'staff')).id as id;
select is(pg_temp.agreement_asks((select id from live_link)), 1::bigint, 'published, the application''s link asks for the agreement');
select throws_ok($$ select public.fee_agreement_publish(pg_temp.clauses('Acme Three'), pg_temp.terms(1300)) $$, 'FN015', null,
  'a republish waits while a live link of an open deal holds an unsigned agreement request');

-- ---------------------------------------------------------------- 3. "another fee" never takes an agreement's text, old or new

select throws_ok($$ insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, scope)
                    select (select k from fx), (select id from live_link), 'authorization', 9, 'x', 'fee_terms', '{"fee_bp": 300, "fee_basis": "funded_amount"}' $$,
  'FN011', null, 'with no other fee text, another fee is refused (FN011), never given version 1''s agreement text');

-- ---------------------------------------------------------------- 4. an agreement signed under version 1 stays in force under version 2

insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select t.client_id, (select eli from fx), 'fee_terms', t.id, t.body_sha256, 'granted', pg_temp.terms(1000), now() - interval '1 day'
  from authorization_texts t where t.id = (select text_id from v1);
select is(pg_temp.agreement_asks((private.funding_link_make((select k from fx), (select eli from fx), pg_temp.deal('eli'), 'staff')).id), 0::bigint,
  'Eli signed version 1: his new link does not ask him to sign version 2');

-- ---------------------------------------------------------------- 6. health alerts

select ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                      where n.nspname in ('public', 'private') and p.prosrc like '%Open Agency HQ%'),
  'no alert points at Agency HQ (the broker product has none)');
select ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace, regexp_split_to_table(p.prosrc, E'\n') l
                      where n.nspname in ('public', 'private') and p.proname in ('health_check', 'webhook_failure_record', 'client_internal_set')
                        and regexp_replace(l, '--.*$', '') ~ 'Trifecta'), -- its words, not its comments
  'the health check, the webhook failure words and the own-account refusals never say Trifecta');

select * from finish();
rollback;
