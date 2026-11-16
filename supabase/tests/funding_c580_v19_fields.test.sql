begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- C580 (ruling EN915): private.funding_v19_fields_backfill, which migration funding_c580_v19_fields runs once, gives every existing funding
-- client the 21 field definitions pack funding v19 added (F2-C1) as apply_pack would, and the pack version 19 only where pack v19 is stored.
-- The packs as staging holds them before seed:packs: funding up to v18.
delete from public.packs where key = 'funding' and version >= 19;

-- Old: funding v18, a company field and two deal fields, no contact field (an object with none takes v19's list index, as apply_pack does).
-- Own: funding v18 with its own renewal_of_deal (kept). Shop: HVAC v20. Bare: no pack.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, timezone, pack_key, pack_version)
  select a.id, v.n, 'America/New_York', v.k, v.v from agencies a, (values ('Old', 'funding', 18), ('Own', 'funding', 18), ('Shop', 'hvac', 20), ('Bare', null, null)) v (n, k, v);
insert into field_definitions (client_id, object, key, label, type, options, required, position)
  select c.id, v.o, v.k, v.l, v.t, null, false, v.p from clients c join (values
    ('Old', 'company', 'hq_state', 'HQ state', 'text', 4),
    ('Old', 'opportunity', 'product', 'Product', 'text', 17),
    ('Old', 'opportunity', 'use_of_funds', 'Use of funds', 'text', 19),
    ('Own', 'company', 'hq_state', 'HQ state', 'text', 0),
    ('Own', 'opportunity', 'renewal_of_deal', 'Renewal number', 'text', 3),
    ('Shop', 'contact', 'home_phone', 'Home phone', 'text', 0)) v (n, o, k, l, t, p) on v.n = c.name;

create function pg_temp.c(p_name text) returns bigint language sql stable as $$ select id from public.clients where name = p_name $$;
create function pg_temp.defs(p_name text) returns int language sql stable as $$ select count(*)::int from public.field_definitions where client_id = pg_temp.c(p_name) $$;
create function pg_temp.version(p_name text) returns int language sql stable as $$ select pack_version from public.clients where name = p_name $$;

-- ---------------------------------------------------------------- no API role may run it

select ok(not has_function_privilege('anon', 'private.funding_v19_fields_backfill()', 'execute'), 'anon cannot run the backfill');
select ok(not has_function_privilege('authenticated', 'private.funding_v19_fields_backfill()', 'execute'), 'authenticated cannot run the backfill');
select ok(not has_function_privilege('service_role', 'private.funding_v19_fields_backfill()', 'execute'), 'service_role cannot run the backfill');

-- ---------------------------------------------------------------- a funding client on v18 gets exactly the 21

select is(private.funding_v19_fields_backfill(), 41, '21 definitions for Old, 20 for Own (it has renewal_of_deal), none for any other client');
select results_eq(
  $$select object, key, label, type, required, position from public.field_definitions
    where client_id = pg_temp.c('Old') and key not in ('hq_state', 'product', 'use_of_funds') order by object, position$$,
  $$values
    ('company', 'business_street', 'Business street address', 'text', false, 5),
    ('company', 'business_city', 'Business city', 'text', false, 6),
    ('company', 'business_state', 'Business state', 'dropdown', false, 7),
    ('company', 'business_zip', 'Business ZIP code', 'text', false, 8),
    ('company', 'location_phone', 'Business phone', 'phone', false, 9),
    ('company', 'incorporation_state', 'State where the business was formed', 'dropdown', false, 10),
    ('contact', 'home_street', 'Home street address', 'text', false, 71),
    ('contact', 'home_city', 'Home city', 'text', false, 72),
    ('contact', 'home_state', 'Home state', 'dropdown', false, 73),
    ('contact', 'home_zip', 'Home ZIP code', 'text', false, 74),
    ('contact', 'home_phone', 'Home phone', 'phone', false, 75),
    ('opportunity', 'annual_revenue_stated', 'Sales in the last 12 months (client-stated)', 'money', false, 20),
    ('opportunity', 'monthly_card_sales_stated', 'Card sales in a typical month (client-stated)', 'money', false, 21),
    ('opportunity', 'property_type', 'Place of business', 'dropdown', false, 22),
    ('opportunity', 'property_current', 'Rent or mortgage payments up to date', 'boolean', false, 23),
    ('opportunity', 'property_payment', 'Monthly rent or mortgage payment', 'money', false, 24),
    ('opportunity', 'landlord_name', 'Landlord or mortgage company', 'text', false, 25),
    ('opportunity', 'landlord_contact', 'Landlord contact person', 'text', false, 26),
    ('opportunity', 'landlord_phone', 'Landlord phone', 'phone', false, 27),
    ('opportunity', 'seasonal_business', 'Seasonal sales', 'boolean', false, 28),
    ('opportunity', 'renewal_of_deal', 'Renewal of deal (number)', 'number', false, 29)$$,
  'the 21 with v19''s labels and types, none required; after each object''s last field in pack order, v19''s list index where it had none');
select is(
  (select jsonb_object_agg(key, options) from public.field_definitions where client_id = pg_temp.c('Old') and options is not null),
  jsonb_build_object('business_state', s.states, 'incorporation_state', s.states, 'home_state', s.states, 'property_type', '["Rent", "Mortgage", "Neither"]'::jsonb),
  'the four dropdowns carry v19''s options (the states and DC in its order; Rent, Mortgage, Neither); no other field has options')
from (select '["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS",
  "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"]'::jsonb as states) s;
select is(
  (select jsonb_agg(jsonb_build_array(key, label, position) order by object, position) from public.field_definitions
   where client_id = pg_temp.c('Old') and key in ('hq_state', 'product', 'use_of_funds')),
  '[["hq_state", "HQ state", 4], ["product", "Product", 17], ["use_of_funds", "Use of funds", 19]]'::jsonb, 'Old''s own fields are as they were');
select is(pg_temp.defs('Old'), 24, 'Old: its 3 and the 21');

-- ---------------------------------------------------------------- a field the client has is kept as it is

select is((select jsonb_build_array(label, type, position) from public.field_definitions where client_id = pg_temp.c('Own') and key = 'renewal_of_deal'),
  '["Renewal number", "text", 3]'::jsonb, 'Own''s renewal_of_deal keeps its label, type and place');
select is(
  (select array_agg(key || ':' || position order by position) from public.field_definitions where client_id = pg_temp.c('Own') and object = 'opportunity'),
  array['renewal_of_deal:3', 'annual_revenue_stated:4', 'monthly_card_sales_stated:5', 'property_type:6', 'property_current:7', 'property_payment:8', 'landlord_name:9',
        'landlord_contact:10', 'landlord_phone:11', 'seasonal_business:12'],
  'Own''s 9 new deal fields follow its last, numbered among the added ones only');
select is(pg_temp.defs('Own'), 22, 'Own: its 2 and 20');

-- ---------------------------------------------------------------- no other client, and no pack version without pack v19 stored

select is(pg_temp.defs('Shop'), 1, 'the HVAC client is untouched');
select is((select label from public.field_definitions where client_id = pg_temp.c('Shop')), 'Home phone', 'its own home_phone field too');
select is(pg_temp.defs('Bare'), 0, 'the client with no pack gets nothing');
select is(array[pg_temp.version('Old'), pg_temp.version('Own'), pg_temp.version('Shop'), pg_temp.version('Bare')], array[18, 18, 20, null]::int[],
  'pack v19 not stored: apply_pack would refuse it, so every pack version stays');

-- ---------------------------------------------------------------- run again: nothing more

select is(private.funding_v19_fields_backfill(), 0, 'run again: no definition added');
select is((select count(*)::int from public.field_definitions), 47, 'and every client''s definitions stay as they were (24 + 22 + 1 + 0)');

-- ---------------------------------------------------------------- with pack v19 stored: funding clients on v18 go to 19, as apply_pack sets it

insert into packs (key, version, archetype, name, definition) values ('funding', 19, 'b2b', 'Funding', '{}');
update clients set pack_version = 20 where name = 'Own';
select is(private.funding_v19_fields_backfill(), 0, 'pack v19 stored: still no definition added');
select is(array[pg_temp.version('Old'), pg_temp.version('Own'), pg_temp.version('Shop'), pg_temp.version('Bare')], array[19, 20, 20, null]::int[],
  'the v18 funding client goes to 19, a later version stays (the version only goes up), no other client changes');

select * from finish();
rollback;
