-- C580 (ruling EN915): every existing funding client gets the 21 field definitions pack funding v19 added (Task F2-C1: company 6, deal 10,
-- contact 5), so the staff form takes the online application's new fields instead of refusing them as an unknown field. apply_pack would add
-- them, but since QF-3 it needs an owner or admin with a live MFA session and no screen applies a pack to an existing client; this needs
-- neither, nor a key. Additive and safe to run again:
--  * private.funding_v19_fields_backfill(): the fields as apply_pack (20261112000600_qf3_fix_round_1.sql) inserts pack v19's: the same
--    columns, labels, types, options and required, and the same positions (an object with fields: after its last, numbered in pack order
--    among the added ones; an object with none: the field's index in v19's list). A field the client has, by object and key, stays as it is.
--    The pack version goes to 19 as client_pack_mark sets it (only up), only where pack funding v19 is stored: apply_pack refuses without it,
--    and pages read the pack at the client's version. Funding clients only; no other client and no other pack. No API role's (as
--    private.phone_numbers_default_backfill); returns the definitions it added.
--  * New funding clients still start on v19 only once seed:packs stores it (go-live §5).

create function private.funding_v19_fields_backfill() returns int
language plpgsql set search_path = ''
as $$
declare
  -- Pack funding v19's new fields, as packs/overlays/funding.json lists them (tests/unit/funding/staff-apply.test.ts holds them equal).
  -- They are the last 21 of v19's list (b2b's fields, then the overlay's): 55 come before them.
  v_fields constant jsonb := $json$[
    { "object": "company", "key": "business_street", "label": "Business street address", "type": "text", "required": false },
    { "object": "company", "key": "business_city", "label": "Business city", "type": "text", "required": false },
    { "object": "company", "key": "business_state", "label": "Business state", "type": "dropdown", "options": ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"], "required": false },
    { "object": "company", "key": "business_zip", "label": "Business ZIP code", "type": "text", "required": false },
    { "object": "company", "key": "location_phone", "label": "Business phone", "type": "phone", "required": false },
    { "object": "company", "key": "incorporation_state", "label": "State where the business was formed", "type": "dropdown", "options": ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"], "required": false },
    { "object": "opportunity", "key": "annual_revenue_stated", "label": "Sales in the last 12 months (client-stated)", "type": "money", "required": false },
    { "object": "opportunity", "key": "monthly_card_sales_stated", "label": "Card sales in a typical month (client-stated)", "type": "money", "required": false },
    { "object": "opportunity", "key": "property_type", "label": "Place of business", "type": "dropdown", "options": ["Rent", "Mortgage", "Neither"], "required": false },
    { "object": "opportunity", "key": "property_current", "label": "Rent or mortgage payments up to date", "type": "boolean", "required": false },
    { "object": "opportunity", "key": "property_payment", "label": "Monthly rent or mortgage payment", "type": "money", "required": false },
    { "object": "opportunity", "key": "landlord_name", "label": "Landlord or mortgage company", "type": "text", "required": false },
    { "object": "opportunity", "key": "landlord_contact", "label": "Landlord contact person", "type": "text", "required": false },
    { "object": "opportunity", "key": "landlord_phone", "label": "Landlord phone", "type": "phone", "required": false },
    { "object": "opportunity", "key": "seasonal_business", "label": "Seasonal sales", "type": "boolean", "required": false },
    { "object": "opportunity", "key": "renewal_of_deal", "label": "Renewal of deal (number)", "type": "number", "required": false },
    { "object": "contact", "key": "home_street", "label": "Home street address", "type": "text", "required": false },
    { "object": "contact", "key": "home_city", "label": "Home city", "type": "text", "required": false },
    { "object": "contact", "key": "home_state", "label": "Home state", "type": "dropdown", "options": ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"], "required": false },
    { "object": "contact", "key": "home_zip", "label": "Home ZIP code", "type": "text", "required": false },
    { "object": "contact", "key": "home_phone", "label": "Home phone", "type": "phone", "required": false }
  ]$json$;
  v_count int;
begin
  insert into public.field_definitions (client_id, object, key, label, type, options, required, position)
  select c.id, f.value ->> 'object', f.value ->> 'key', f.value ->> 'label', f.value ->> 'type',
         f.value -> 'options', coalesce((f.value ->> 'required')::boolean, false),
         case when m.next_position is null then (54 + f.ordinality)::int
              else m.next_position + (row_number() over (partition by c.id, f.value ->> 'object' order by f.ordinality))::int - 1
         end
  from public.clients c
  cross join jsonb_array_elements(v_fields) with ordinality f (value, ordinality)
  left join lateral (
    select max(e.position) + 1 as next_position
    from public.field_definitions e where e.client_id = c.id and e.object = f.value ->> 'object') m on true
  where c.pack_key = 'funding'
    and not exists (
      select 1 from public.field_definitions e
      where e.client_id = c.id and e.object = f.value ->> 'object' and e.key = f.value ->> 'key')
  on conflict (client_id, object, key) do nothing;
  get diagnostics v_count = row_count;

  update public.clients c set pack_version = 19
  where c.pack_key = 'funding' and (c.pack_version is null or c.pack_version < 19)
    and exists (select 1 from public.packs p where p.key = 'funding' and p.version = 19);
  return v_count;
end;
$$;
revoke execute on function private.funding_v19_fields_backfill() from public, anon, authenticated, service_role;

select private.funding_v19_fields_backfill();
