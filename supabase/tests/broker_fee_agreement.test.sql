begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

-- Broker P0 Task 12: the fee agreement each broker publishes. Everything here changes the copy's one settings row, so it runs inside this
-- file's transaction and is rolled back (an integration test that published would race the funding tests that read the agreement).
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- broker P0 Task 12: no agreement to start with; this file publishes its own (rolled back with the file)
update private.platform_settings set fee_agreement = null where id;

create function pg_temp.clauses(p_company text) returns text[] language sql as $$
  select array[p_company || ' has a fee.', 'Clause two for ' || p_company || '.', 'Clause three.', 'Clause four.', 'Clause five.',
               'Clause six.', 'Clause seven.']
$$;
create function pg_temp.terms(p_fee_bp int) returns jsonb language sql as $$
  select jsonb_build_object('fee_bp', p_fee_bp, 'fee_basis', 'funded_amount', 'due_business_days', 2, 'late_cents_per_business_day', 2500,
                            'late_max_business_days', 100, 'agreement_version', 1)
$$;

-- ---------------------------------------------------------------- before any publish

select is(public.fee_agreement_current(), null::jsonb, 'no agreement until one is published');
select is(row(private.fee_agreement_body(), private.fee_agreement_sha256(), private.fee_agreement_terms())::text, '(,,)',
  'the private readers say nothing either');

insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'K', 'funding', 'America/Chicago' from agencies;
insert into contacts (client_id, first_name, last_name, email) select id, 'Dana', 'Wells', 'dana@example.test' from clients;
create temp table fx as select (select id from clients) as k, (select id from contacts) as dana;
select throws_ok($$ select private.fee_agreement_text_id((select k from fx)) $$, 'FN014', 'Publish your fee agreement first. Ask support to set it up.',
  'a link cannot ask for an agreement that is not published');
select ok(not private.authorization_scope_valid(pg_temp.terms(1000), (select k from fx)), 'and no scope is the agreement''s');

-- ---------------------------------------------------------------- refused

select throws_ok($$ select public.fee_agreement_publish((pg_temp.clauses('Acme'))[1:6], pg_temp.terms(1000)) $$, '22023', null, '6 clauses are refused');
select throws_ok($$ select public.fee_agreement_publish(pg_temp.clauses('Acme') || array['Eight.'], pg_temp.terms(1000)) $$, '22023', null, '8 clauses are refused');
select throws_ok($$ select public.fee_agreement_publish(array['One.', ' ', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.'], pg_temp.terms(1000)) $$, '22023', null,
  'an empty clause is refused');
select throws_ok($$ select public.fee_agreement_publish(pg_temp.clauses('Acme'), pg_temp.terms(0)) $$, '22023', null, 'a fee of 0 is refused');
select throws_ok($$ select public.fee_agreement_publish(pg_temp.clauses('Acme'), pg_temp.terms(1000) || '{"due_business_days": 0}') $$, '22023', null,
  'due in 0 business days is refused');
select throws_ok($$ select public.fee_agreement_publish(pg_temp.clauses('Acme'), pg_temp.terms(1000) || '{"extra": 1}') $$, '22023', null,
  'an extra terms key is refused');
select throws_ok($$ select public.fee_agreement_publish(pg_temp.clauses('Acme'), pg_temp.terms(1000) - 'late_max_business_days') $$, '22023', null,
  'a missing terms key is refused');
select is(public.fee_agreement_current(), null::jsonb, 'nothing was stored by a refused publish');

-- ---------------------------------------------------------------- published

select is(public.fee_agreement_publish(pg_temp.clauses('Acme'), pg_temp.terms(1000)),
  encode(sha256(convert_to(array_to_string(pg_temp.clauses('Acme'), E'\n\n'), 'UTF8')), 'hex'), 'publish returns the hex of the clauses joined by a blank line');
select is(public.fee_agreement_current() -> 'clauses', to_jsonb(pg_temp.clauses('Acme')), 'current() holds the clauses');
select is(public.fee_agreement_current() -> 'terms', pg_temp.terms(1000), 'and the terms, version 1');
select is(private.fee_agreement_body(), array_to_string(pg_temp.clauses('Acme'), E'\n\n'), 'the private body reads it');
select is(private.fee_agreement_sha256(), public.fee_agreement_current() ->> 'sha256', 'and the hash');
select ok(private.authorization_scope_valid(pg_temp.terms(1000), (select k from fx)), 'its terms are a valid scope');

-- the client's agreement text, made on first use; an open request blocks a republish
create temp table v1 as select private.fee_agreement_text_id((select k from fx)) as text_id;
select is((select row(t.title, t.body = private.fee_agreement_body(), t.body_sha256 = decode(private.fee_agreement_sha256(), 'hex'))::text
           from authorization_texts t where t.id = (select text_id from v1)), '("Fee agreement",t,t)', 'the client''s text: titled Fee agreement, the published body');
insert into document_links (client_id, contact_id, token_hash, expires_at) select k, dana, sha256('k-link'), now() + interval '14 days' from fx;
insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select (select k from fx), (select id from document_links), 'authorization', 1, 'x', 'fee_terms', (select text_id from v1), private.fee_agreement_terms();
select throws_ok($$ select public.fee_agreement_publish(pg_temp.clauses('Acme Two'), pg_temp.terms(1200)) $$, 'FN015', null,
  'a republish waits while a fee agreement request is unsigned');

-- republished: the old text row keeps its body and hash; the version moves on, and only its terms are the agreement's now
update document_requests set status = 'done' where authorization_kind = 'fee_terms';
create temp table old_text as select body, body_sha256 from authorization_texts where id = (select text_id from v1);
select lives_ok($$ select public.fee_agreement_publish(pg_temp.clauses('Acme Two'), pg_temp.terms(1200)) $$, 'with the request closed, it republishes');
select is((select row(t.body = o.body, t.body_sha256 = o.body_sha256)::text from authorization_texts t, old_text o where t.id = (select text_id from v1)),
  '(t,t)', 'the version 1 text keeps its body and hash');
select isnt(private.fee_agreement_text_id((select k from fx)), (select text_id from v1), 'version 2 gets a text row of its own');
select ok(private.authorization_scope_valid(pg_temp.terms(1200) || '{"agreement_version": 2}', (select k from fx))
          and not private.authorization_scope_valid(pg_temp.terms(1000), (select k from fx)),
  'version 2''s terms are the agreement''s scope, version 1''s are not');

select * from finish();
rollback;
