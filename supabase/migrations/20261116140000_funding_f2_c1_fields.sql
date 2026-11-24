-- Task F2-C1 (funding F-2 spec revision 3, r3.1, §6.2, §6.6; ruling EN893): the online application's missing fields. Pack funding v19
-- (packs/overlays/funding.json) declares them; a client gets the definitions when its pack is applied again. The answers themselves go in
-- the records' own custom values, which the reject_sensitive triggers on contacts, companies and opportunities already guard (G7: no new
-- column, no new table).
--  * public.link_application_answers: re-created from its newest body (20261110062230_funding_f1_client_day.sql), every guard and grant kept
--    (security definer, search_path '', the service role only). Changes:
--    - step 2 takes, checks and saves the new questions: on the company the business address (its state is the file's `state` answer, one
--      question), the business phone, the website as `companies.domain` (the host only) and the state the business was formed; on the deal
--      the sales in the last 12 months, the card sales, the place of business (rent, a mortgage or neither; whether its payments are up to
--      date, the payment and the landlord, none of them kept for Neither), seasonal, and the loans or advances listed now;
--    - C1 is kept: an existing company is never changed where it holds a value. A blank one is filled; a typed value that differs from the
--      one on file is a staff task, one per deal naming the newest typed values ("Check the business details: ..."), as the business name is;
--    - the advances listed (up to 4: lender and balance required, payment and how often optional) are kept on the deal as `advances_stated`,
--      each with the client's today as its day, until F2-D's funding_advances table takes them (§7.2: F2-D owns the table; the hand-off is
--      named in task-f2-c1's report). `existing_advances` is their count (0, 1, 2 or more), so matching keeps working;
--    - step 4 (new): the applicant's home address and home phone, saved on the link's own contact (§6.2, §6.3), on a link that still asks
--      for its application.
--  * private.intake_opt_int, private.intake_phone, private.intake_bool and private.intake_zip: the new answers' checks, beside
--    intake_text and intake_int (no API role's; search_path '').

create function private.intake_opt_int(p jsonb, p_key text, p_min bigint, p_max bigint) returns bigint
language plpgsql immutable set search_path = ''
as $$
begin
  if coalesce(jsonb_typeof(p -> p_key), 'null') = 'null' then
    return null;
  end if;
  return private.intake_int(p, p_key, p_min, p_max);
end;
$$;

-- An optional phone, already normalized by the page's schema to E.164 (as contacts.phone); null when not given
create function private.intake_phone(p jsonb, p_key text) returns text
language plpgsql immutable set search_path = ''
as $$
begin
  if coalesce(jsonb_typeof(p -> p_key), 'null') = 'null' then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) <> 'string' or (p ->> p_key) !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'an answer out of bounds: %', p_key using errcode = '22023';
  end if;
  return p ->> p_key;
end;
$$;

-- A yes or no; null only when not required and not given
create function private.intake_bool(p jsonb, p_key text, p_required boolean) returns boolean
language plpgsql immutable set search_path = ''
as $$
begin
  if coalesce(jsonb_typeof(p -> p_key), 'null') = 'null' and not p_required then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) is distinct from 'boolean' then
    raise exception 'an answer out of bounds: %', p_key using errcode = '22023';
  end if;
  return (p -> p_key)::boolean;
end;
$$;

create function private.intake_zip(p jsonb, p_key text) returns text
language plpgsql immutable set search_path = ''
as $$
begin
  if jsonb_typeof(p -> p_key) is distinct from 'string' or (p ->> p_key) !~ '^\d{5}(-\d{4})?$' then
    raise exception 'an answer out of bounds: %', p_key using errcode = '22023';
  end if;
  return p ->> p_key;
end;
$$;
revoke execute on function private.intake_opt_int(jsonb, text, bigint, bigint), private.intake_phone(jsonb, text), private.intake_bool(jsonb, text, boolean),
  private.intake_zip(jsonb, text) from public, anon, authenticated, service_role;

create or replace function public.link_application_answers(p_client_id bigint, p_token_hash bytea, p_step int, p_answers jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities;
  v_contact public.contacts;
  v_company public.companies;
  v_legal text;
  v_started text;
  v_owner jsonb;
  v_email text;
  v_name text;
  v_set jsonb;
  v_today date := private.client_today(p_client_id); -- C469: the client's today, not UTC's
  -- the funding pack's states (EN661 m-3)
  v_states text[] := array['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI',
                           'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT',
                           'VA', 'WA', 'WV', 'WI', 'WY'];
  v_place text;
  v_paying boolean;
  v_rows jsonb := '[]';
  v_row jsonb;
  v_firm jsonb;
  v_on jsonb;
  v_fill jsonb;
  v_domain text;
  v_typed text[] := '{}';
  v_kept text[] := '{}';
  v_key text;
  v_value text;
begin
  if jsonb_typeof(p_answers) is distinct from 'object' or p_step is null or p_step not in (2, 3, 4) then
    raise exception 'not a step' using errcode = '22023';
  end if;
  if not exists (select 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = v_link.id and r.kind = 'application' and r.status <> 'done') then
    raise exception 'no application to answer' using errcode = '22023'; -- none asked, or signed (a change after signing goes through staff)
  end if;
  select * into v_deal from public.opportunities o
  where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.contact_id = v_link.contact_id and o.status = 'open'
  for update;
  if not found then
    raise exception 'no open file' using errcode = '22023';
  end if;

  if p_step = 3 then
    if p_answers -> 'business_purpose' is distinct from 'true'::jsonb
       or (p_answers ->> 'product' is not null and p_answers ->> 'product' not in ('Term loan', 'Line of credit', 'Equipment', 'SBA', 'Business credit card'))
       or (p_answers ->> 'needed_by' is not null and (p_answers ->> 'needed_by' !~ '^\d{4}-\d{2}-\d{2}$' or (p_answers ->> 'needed_by')::date < v_today)) then
      raise exception 'an answer out of bounds: step 3' using errcode = '22023';
    end if;
    v_set := jsonb_build_object('amount_requested', private.intake_int(p_answers, 'amount_cents', 1, 100000000000),
                                'use_of_funds', private.intake_text(p_answers, 'use_of_funds', 1, 500));
    update public.opportunities o
    set custom = (o.custom - 'needed_by' - 'product') || v_set
                 || jsonb_strip_nulls(jsonb_build_object('needed_by', p_answers ->> 'needed_by', 'product', p_answers ->> 'product'))
    where o.id = v_deal.id;
    return;
  end if;

  -- F2-C1, step 4: the applicant's home address and home phone, on the link's own contact (the one the deal is for, checked above)
  if p_step = 4 then
    if not (coalesce(p_answers ->> 'home_state', '') = any (v_states)) then
      raise exception 'an answer out of bounds: home_state' using errcode = '22023';
    end if;
    update public.contacts k
    set custom = (k.custom - 'home_phone')
                 || jsonb_build_object('home_street', private.intake_text(p_answers, 'home_street', 1, 200), 'home_city', private.intake_text(p_answers, 'home_city', 1, 100),
                                       'home_state', p_answers ->> 'home_state', 'home_zip', private.intake_zip(p_answers, 'home_zip'))
                 || jsonb_strip_nulls(jsonb_build_object('home_phone', private.intake_phone(p_answers, 'home_phone')))
    where k.client_id = p_client_id and k.id = v_link.contact_id;
    return;
  end if;

  v_legal := private.intake_text(p_answers, 'legal_name', 1, 200);
  v_started := p_answers ->> 'started';
  if v_started is null or v_started !~ '^\d{4}-(0[1-9]|1[0-2])$' or v_started > to_char(v_today, 'YYYY-MM') or v_started < '1900-01'
     or p_answers ->> 'entity_type' is null or p_answers ->> 'entity_type' not in ('LLC', 'Corporation', 'S corporation', 'Partnership', 'Sole proprietorship', 'Nonprofit')
     or not (coalesce(p_answers ->> 'state', '') = any (v_states))
     or not (coalesce(p_answers ->> 'incorporation_state', '') = any (v_states)) -- F2-C1
     or p_answers ->> 'credit_range' is null or p_answers ->> 'credit_range' not in ('Under 550', '550-599', '600-649', '650-699', '700-749', '750 and up')
     or jsonb_typeof(coalesce(p_answers -> 'owners', '[]')) <> 'array' or jsonb_array_length(coalesce(p_answers -> 'owners', '[]')) > 3
     or coalesce(p_answers ->> 'property_type', '') not in ('Rent', 'Mortgage', 'Neither') -- F2-C1
     or jsonb_typeof(coalesce(p_answers -> 'advances', '[]')) <> 'array' or jsonb_array_length(coalesce(p_answers -> 'advances', '[]')) > 4 then
    raise exception 'an answer out of bounds: step 2' using errcode = '22023';
  end if;

  -- F2-C1: the place of business. Rent or a mortgage asks whether its payments are up to date; Neither keeps no payment and no landlord
  v_place := p_answers ->> 'property_type';
  v_paying := private.intake_bool(p_answers, 'property_current', v_place <> 'Neither');
  -- F2-C1: the loans or advances listed now (F2-D's table takes them, §7.2): a yes needs a row, a no keeps none
  if private.intake_bool(p_answers, 'has_advances', true) then
    if jsonb_array_length(coalesce(p_answers -> 'advances', '[]')) = 0 then
      raise exception 'an answer out of bounds: advances' using errcode = '22023';
    end if;
    for v_row in select e from jsonb_array_elements(p_answers -> 'advances') e loop
      if jsonb_typeof(v_row) <> 'object'
         or (coalesce(jsonb_typeof(v_row -> 'payment_every'), 'null') <> 'null' and v_row ->> 'payment_every' not in ('daily', 'weekly', 'every_2_weeks', 'monthly')) then
        raise exception 'an answer out of bounds: advances' using errcode = '22023';
      end if;
      v_rows := v_rows || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'lender', private.intake_text(v_row, 'lender', 1, 120), 'balance_cents', private.intake_int(v_row, 'balance_cents', 0, 100000000000),
        'payment_cents', private.intake_opt_int(v_row, 'payment_cents', 0, 100000000000), 'payment_every', v_row ->> 'payment_every', 'as_of', v_today)));
    end loop;
  end if;

  v_set := jsonb_build_object(
    'entity_type', p_answers ->> 'entity_type', 'industry', private.intake_text(p_answers, 'industry', 1, 100), 'state', p_answers ->> 'state',
    'business_started_on', v_started || '-01',
    'months_in_business', (extract(year from v_today)::int - left(v_started, 4)::int) * 12 + extract(month from v_today)::int - right(v_started, 2)::int,
    'monthly_revenue_stated', private.intake_int(p_answers, 'monthly_sales_cents', 0, 100000000000),
    'existing_advances', least(jsonb_array_length(v_rows), 2), 'credit_range_stated', p_answers ->> 'credit_range',
    'annual_revenue_stated', private.intake_int(p_answers, 'annual_sales_cents', 0, 100000000000), 'property_type', v_place,
    'seasonal_business', private.intake_bool(p_answers, 'seasonal', true));
  -- the optional answers: each one not given now is removed, so a later post can take one back
  v_set := v_set || jsonb_strip_nulls(jsonb_build_object(
    'monthly_card_sales_stated', private.intake_opt_int(p_answers, 'card_sales_cents', 0, 100000000000),
    'property_current', case when v_place <> 'Neither' then v_paying end,
    'property_payment', case when v_place <> 'Neither' then private.intake_opt_int(p_answers, 'property_payment_cents', 0, 100000000000) end,
    'landlord_name', case when v_place <> 'Neither' then private.intake_text(p_answers, 'landlord_name', 0, 120) end,
    'landlord_contact', case when v_place <> 'Neither' then private.intake_text(p_answers, 'landlord_contact', 0, 100) end,
    'landlord_phone', case when v_place <> 'Neither' then private.intake_phone(p_answers, 'landlord_phone') end,
    'advances_stated', case when jsonb_array_length(v_rows) > 0 then v_rows end));
  perform private.intake_text(p_answers, 'dba', 0, 200);
  perform private.intake_text(p_answers, 'landlord_name', 0, 120), private.intake_text(p_answers, 'landlord_contact', 0, 100),
          private.intake_phone(p_answers, 'landlord_phone'), private.intake_opt_int(p_answers, 'property_payment_cents', 0, 100000000000); -- checked for Neither too

  -- F2-C1: the company's answers (its address's state is the file's state) and the website's host
  v_firm := jsonb_strip_nulls(jsonb_build_object(
    'business_street', private.intake_text(p_answers, 'business_street', 1, 200), 'business_city', private.intake_text(p_answers, 'business_city', 1, 100),
    'business_state', p_answers ->> 'state', 'business_zip', private.intake_zip(p_answers, 'business_zip'),
    'location_phone', private.intake_phone(p_answers, 'location_phone'), 'incorporation_state', p_answers ->> 'incorporation_state'));
  if coalesce(jsonb_typeof(p_answers -> 'website'), 'null') <> 'null' then
    v_domain := p_answers ->> 'website';
    if jsonb_typeof(p_answers -> 'website') <> 'string' or char_length(v_domain) > 253
       or v_domain !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$' then -- intake.ts websiteHost's rule
      raise exception 'an answer out of bounds: website' using errcode = '22023';
    end if;
  end if;

  select * into v_contact from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id for update;
  select * into v_company from public.companies x where x.client_id = p_client_id and x.id = v_contact.company_id for update;
  if v_company.id is null then
    insert into public.companies (client_id, name, domain, custom)
    values (p_client_id, v_legal, v_domain, jsonb_strip_nulls(jsonb_build_object('dba', private.intake_text(p_answers, 'dba', 0, 200))) || v_firm)
    returning * into v_company;
    update public.contacts k set company_id = v_company.id where k.id = v_contact.id;
  else
    if lower(btrim(v_company.name)) <> lower(v_legal) then
      insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
      values (p_client_id, v_contact.id, v_deal.id, left(format('Check the business name: typed %s, on file %s', v_legal, v_company.name), 200), now(), v_deal.owner_user_id,
              'business_name:' || v_deal.id) -- EN661 I-3 (b): one task per deal, naming the newest typed name
      on conflict (client_id, engine_key) do update set title = excluded.title, done_at = null;
    end if;
    -- F2-C1, C1: a blank on the existing company is filled; a value on file is kept, and a typed one that differs goes to staff
    v_firm := v_firm || jsonb_strip_nulls(jsonb_build_object('domain', v_domain));
    v_on := jsonb_strip_nulls(v_company.custom || jsonb_build_object('domain', v_company.domain));
    v_fill := '{}';
    for v_key, v_value in select e.key, e.value #>> '{}' from jsonb_each(v_firm) e order by e.key loop
      if nullif(btrim(v_on ->> v_key), '') is null then
        v_fill := v_fill || jsonb_build_object(v_key, v_value);
      elsif lower(btrim(v_on ->> v_key)) <> lower(v_value) then
        v_typed := v_typed || format('%s %s', case v_key when 'business_street' then 'street' when 'business_city' then 'city' when 'business_state' then 'state'
                                                         when 'business_zip' then 'ZIP code' when 'location_phone' then 'business phone'
                                                         when 'incorporation_state' then 'state formed' else 'website' end, v_value);
        v_kept := v_kept || (v_on ->> v_key);
      end if;
    end loop;
    if v_fill <> '{}' then
      update public.companies x set domain = coalesce(v_fill ->> 'domain', x.domain), custom = x.custom || (v_fill - 'domain') where x.id = v_company.id;
    end if;
    if cardinality(v_typed) > 0 then
      insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
      values (p_client_id, v_contact.id, v_deal.id,
              left(format('Check the business details: typed %s; on file %s', array_to_string(v_typed, ', '), array_to_string(v_kept, ', ')), 200), now(),
              v_deal.owner_user_id, 'business_details:' || v_deal.id) -- one task per deal, naming the newest typed values
      on conflict (client_id, engine_key) do update set title = excluded.title, done_at = null;
    end if;
  end if;
  update public.opportunities o
  set custom = (o.custom - array['monthly_card_sales_stated', 'property_current', 'property_payment', 'landlord_name', 'landlord_contact', 'landlord_phone', 'advances_stated'])
               || v_set,
      name = v_legal, company_id = coalesce(o.company_id, v_company.id)
  where o.id = v_deal.id;

  for v_owner in select e from jsonb_array_elements(coalesce(p_answers -> 'owners', '[]')) e loop
    v_name := private.intake_text(v_owner, 'name', 1, 100);
    v_email := lower(btrim(coalesce(v_owner ->> 'email', '')));
    if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'an answer out of bounds: an owner''s email' using errcode = '22023';
    end if;
    if not exists (select 1 from public.contacts k where k.client_id = p_client_id and k.email_key = v_email) -- C1: a contact on file is left as it is
       -- EN661 I-3 (a): at most 3 other owners made by the online application on the company, however many times step 2 is posted
       and (select count(*) from public.contacts k where k.client_id = p_client_id and k.company_id = v_company.id and k.id <> v_contact.id
            and k.source = 'Online application') < 3 then
      insert into public.contacts (client_id, company_id, first_name, last_name, email, source, custom)
      values (p_client_id, v_company.id, split_part(v_name, ' ', 1), nullif(btrim(substr(v_name, char_length(split_part(v_name, ' ', 1)) + 1)), ''), v_email,
              'Online application', jsonb_build_object('ownership_percent', private.intake_int(v_owner, 'ownership_percent', 1, 100)));
    end if;
  end loop;

  -- EN665 note (a): the first step 2 posted through the emailed link is a person's act (a page open is not: mail scanners open links by
  -- themselves), so it confirms the boxes this link's contact ticked at submit. Each is written once, with the submit's evidence and when
  -- and how it was confirmed, unless a later choice for that channel and purpose is already on file (the portal's preferences).
  with held as (
    delete from private.funding_intake_held_consents h
    where h.client_id = p_client_id and h.link_id = v_link.id and h.contact_id = v_link.contact_id
    returning h.*)
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select h.client_id, h.contact_id, h.channel, h.purpose, 'granted', 'online application',
         left(h.evidence || '; confirmed by the emailed link at ' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || ' (step 2 answers posted)', 1000)
  from held h
  where not exists (select 1 from public.consents k where k.client_id = h.client_id and k.contact_id = h.contact_id and k.channel = h.channel
                    and k.purpose = h.purpose and k.captured_at >= h.created_at);
end;
$$;
revoke execute on function public.link_application_answers(bigint, bytea, int, jsonb) from public, anon, authenticated;
grant execute on function public.link_application_answers(bigint, bytea, int, jsonb) to service_role;
