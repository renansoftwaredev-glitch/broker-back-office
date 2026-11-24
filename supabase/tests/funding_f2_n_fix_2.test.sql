begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-N fix round 2 (re-review I1, M2, M3, M6; Ruling EN968): the offer check catches amounts written without $ or k and the other forms
-- of the named words (private.funding_offer_match, the first match, behind private.funding_offer_words), drops the wider set of hidden
-- characters, the gate names what tripped it, and Send later refuses an offer text when it is scheduled or edited (FN012), so it never
-- fails later. Deliberate dodges (0ffer, Cyrillic letters, spelled-out numbers) are accepted, as ruled.
-- Fixtures (superuser; rolled back): F (funding) and A (no pack), each with a number.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, timezone, pack_key) select a.id, v.n, 'America/Chicago', v.p from agencies a, (values ('F', 'funding'), ('A', null)) v (n, p);
insert into phone_numbers (client_id, provider, e164, provider_ref) select id, 'twilio', case name when 'F' then '+13125550601' else '+13125550602' end,
  'PN' || lpad(id::text, 32, '0') from clients;
create temp table fx as select (select id from clients where name = 'F') as f, (select id from clients where name = 'A') as a;
-- check: Send later's shared check for a text from the client's number, an hour from now
create function pg_temp.check(p_client bigint, p_body text) returns text language plpgsql as $f$
declare
  v_detail text;
begin
  perform private.scheduled_message_check(p_client, 'sms', (select n.e164 from public.phone_numbers n where n.client_id = p_client), '', p_body, '{}', '{}', now() + interval '1 hour');
  return 'ok';
exception when sqlstate 'FN012' then
  get stacked diagnostics v_detail = pg_exception_detail;
  return 'FN012 ' || v_detail;
end
$f$;

-- ---------------------------------------------------------------- what the check catches now
select is((select array_agg(t) from unnest(array[
    '5000 dollars', '50 thousand', '2 million', 'USD 50000', '5000$', 'The lender offered 50,000', 'prequalified', 'preapproval', '5 %',
    '50  k', '12  %', 'about 3 grand', 'a 10 bucks fee', 'a 5 mil line', '250 usd', '1,250,000', 'usd50', 'we are offering it',
    'your business qualifies', 'qualifying for it', 'pre-qualification', 'pre approval', 'we approve it', 'approvals came',
    'the rate', 'two factors', 'payback', 'term sheets']) t
  where not private.funding_offer_words(t)), null, 'every amount and word form the re-review names is caught (I1)');
select is((select array_agg(t) from unnest(array[
    E'o\u202Cffer', E'of\u202Afer', E'of\u2066fer', E'of\u034Ffer', E'of\u180Efer', E'of\uFE0Ffer', E'of\U000E0020fer']) t
  where not private.funding_offer_words(t)), null, '... with the wider hidden-character set dropped first (M2)');
select is((select array_agg(t) from unnest(array[
    'Got your statements, thanks', 'Can you send the June statement?', 'Call me at 555-0187', 'Call me at 3:30', 'Nov 21, 2026',
    'We need page 2 of 4', 'Statement 3 of 6 received', 'Please sign the form we emailed', 'We operate on Fridays', '']) t
  where private.funding_offer_words(t)), null, 'plain file talk still goes');
select is((select array_agg(t) from unnest(array['0ffer', E'\u043Effer', 'fifty thousand dollars']) t where private.funding_offer_words(t)), null,
  'deliberate dodges are accepted, as ruled (0ffer, a Cyrillic o, spelled-out numbers)');

-- ---------------------------------------------------------------- the first match (M3)
select is(private.funding_offer_match('The lender offered 50,000'), 'offered', 'the first match, by its place in the text');
select is(private.funding_offer_match('Wire $50,000. Thanks'), '$50,000', 'an amount without its trailing period');
select is(private.funding_offer_match('We got 50,000 for you'), '50,000', 'a bare comma-thousands number');
select is(private.funding_offer_match('Got your statements, thanks'), null, 'nothing for plain text');

-- ---------------------------------------------------------------- Send later refuses it up front (M6)
select is(pg_temp.check((select f from fx), 'You prequalified for 50 thousand'), 'FN012 prequalified', 'a funding offer text is refused when it is scheduled, naming the match');
select is(pg_temp.check((select f from fx), 'Can you send the June statement?'), 'ok', 'a plain funding text is scheduled');
select is(pg_temp.check((select a from fx), 'Our offer: $50 off'), 'ok', 'another pack''s text is not checked');
select ok(not exists (select 1 from information_schema.routine_privileges p
                      where p.routine_schema = 'private' and p.routine_name in ('funding_offer_match', 'funding_offer_words', 'scheduled_message_check')
                        and p.grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')),
  'no API role runs the check');

select * from finish();
rollback;
