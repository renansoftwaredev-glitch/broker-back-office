-- Task F2-D fix round 1 (funding F-2 spec §7; ruling EN918): mistakes on the current advances can be put right. The committed migrations
-- stay as they are; the re-created function starts from its newest body, every guard, its security mode, search_path '' and grants kept.
--  * I2: Remove. Members delete a row a person added (created_by set), never the client's own rows (step 2's), never our funding's
--    (funded_here) and never one an offer pays off (payoff_advance_id); the delete grant and its policy say exactly that.
--  * M7: the offer that paid a row off (paid_off_offer_id) is one of the row's own deal: offers gain unique (client_id, opportunity_id, id)
--    and the key is (client_id, opportunity_id, paid_off_offer_id), still set null when the offer goes, indexed.
--  * M1: public.link_application_answers, re-created from 20261117190000_funding_f2_d_advances.sql: step 2 posted again changes its own
--    rows in place, in order, keeping their ids; adds any more; removes the rest; never touches a row a person added.

-- ---------------------------------------------------------------- Remove (I2)

grant delete on public.funding_advances to authenticated;
create policy funding_advances_delete on public.funding_advances for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())) and created_by is not null and source <> 'funded_here'
         and not exists (select 1 from public.offers o
                         where o.client_id = funding_advances.client_id and o.opportunity_id = funding_advances.opportunity_id
                           and o.payoff_advance_id = funding_advances.id));

-- ---------------------------------------------------------------- the paying-off offer is the row's own deal's (M7)

alter table public.offers add constraint offers_client_id_opportunity_id_id_key unique (client_id, opportunity_id, id);
alter table public.funding_advances
  drop constraint funding_advances_client_id_paid_off_offer_id_fkey,
  add constraint funding_advances_paid_off_offer_fkey foreign key (client_id, opportunity_id, paid_off_offer_id)
    references public.offers (client_id, opportunity_id, id) on delete set null (paid_off_offer_id);
drop index public.funding_advances_paid_off_offer_idx;
create index funding_advances_paid_off_offer_idx on public.funding_advances (client_id, opportunity_id, paid_off_offer_id) where paid_off_offer_id is not null;

-- ---------------------------------------------------------------- step 2's rows kept in place (M1)

-- As 20261117190000_funding_f2_d_advances.sql, except (EN918 M1): step 2's own rows are changed in place, in order, so each keeps its id;
-- any more are added and the rest removed; a row a person added is never touched. An open row is as of the client's today; a row marked
-- paid off by hand keeps its day.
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
  v_ids bigint[]; -- F2-D fix round 1 (EN918 M1): the rows step 2 made before, oldest first
  v_n int;
  v_firm jsonb;
  v_on jsonb;
  v_fill jsonb;
  v_wrote jsonb; -- EN897 I1: what step 2 last wrote to the company, kept on the deal (application_company)
  v_had text;
  v_domain text;
  v_typed text[] := '{}';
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
    -- F2-C2 (§6.6): an owner's own link (another contact of the deal's company with 20% or more) gives its own home address and phones
    -- (step 4, on the link's own contact below) and nothing else, on a link that asks their identity numbers
    select * into v_deal from public.opportunities o
    where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.status = 'open'
    for update;
    if v_deal.id is null or not private.deal_owner(p_client_id, v_deal, v_link.contact_id)
       or not exists (select 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = v_link.id and r.kind = 'details') then
      raise exception 'no open file' using errcode = '22023';
    end if;
    if p_step <> 4 then
      raise exception 'an owner gives their own details only' using errcode = '22023';
    end if;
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

  -- F2-C1, step 4: the applicant's home address and home phone, on the link's own contact (the one the deal is for, checked above; F2-C2: or
  -- the owner the link is for)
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
  -- F2-C1: the loans or advances listed now: a yes needs a row, a no keeps none (F2-D: saved as the deal's rows below)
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
        'payment_cents', private.intake_opt_int(v_row, 'payment_cents', 0, 100000000000), 'payment_every', v_row ->> 'payment_every')));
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
    'landlord_phone', case when v_place <> 'Neither' then private.intake_phone(p_answers, 'landlord_phone') end));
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
       or v_domain !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$' -- intake.ts websiteHost's rule
       or private.sensitive_kind(v_domain) is not null then -- EN897 M1: no identity number shaped as a host
      raise exception 'an answer out of bounds: website' using errcode = '22023';
    end if;
  end if;

  v_firm := v_firm || jsonb_strip_nulls(jsonb_build_object('domain', v_domain)); -- the website, beside the company's own answers
  select * into v_contact from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id for update;
  select * into v_company from public.companies x where x.client_id = p_client_id and x.id = v_contact.company_id for update;
  if v_company.id is null then
    insert into public.companies (client_id, name, domain, custom)
    values (p_client_id, v_legal, v_domain, jsonb_strip_nulls(jsonb_build_object('dba', private.intake_text(p_answers, 'dba', 0, 200))) || (v_firm - 'domain'))
    returning * into v_company;
    update public.contacts k set company_id = v_company.id where k.id = v_contact.id;
    v_wrote := v_firm || jsonb_build_object('company_id', v_company.id); -- EN898: remembered for this company only
  else
    if lower(btrim(v_company.name)) <> lower(v_legal) then
      insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
      values (p_client_id, v_contact.id, v_deal.id, left(format('Check the business name: typed %s, on file %s', v_legal, v_company.name), 200), now(), v_deal.owner_user_id,
              'business_name:' || v_deal.id) -- EN661 I-3 (b): one task per deal, naming the newest typed name
      on conflict (client_id, engine_key) do update set title = excluded.title, done_at = null;
    end if;
    -- C1 with EN897 I1: each answer is written where the company holds nothing, or holds what this file's step 2 last wrote (the applicant's
    -- own answer, corrected; one left blank now is taken back); a value anyone else put there is kept, and a typed one that differs goes to
    -- staff. v_fill holds what is written, a JSON null for one taken back.
    -- EN898: what this file wrote counts only for the company it wrote it to; after staff relink the contact, it starts again from nothing
    v_wrote := case when v_deal.custom #>> '{application_company,company_id}' = v_company.id::text then v_deal.custom -> 'application_company' else '{}' end;
    v_on := jsonb_strip_nulls(v_company.custom || jsonb_build_object('domain', v_company.domain));
    v_fill := '{}';
    for v_key in select k from unnest(array['business_city', 'business_state', 'business_street', 'business_zip', 'domain', 'incorporation_state', 'location_phone']) k loop
      v_value := v_firm ->> v_key;
      v_had := nullif(btrim(v_on ->> v_key), '');
      if v_had is null or v_had = v_wrote ->> v_key then
        if v_had is distinct from v_value then
          v_fill := v_fill || jsonb_build_object(v_key, v_value);
        end if;
      elsif v_value is not null and lower(v_had) <> lower(v_value) then
        -- EN897 M6: each value cut on its own, so the typed one and the one on file stay side by side within the title's 200 characters
        v_typed := v_typed || format('%s typed %s, on file %s',
          case v_key when 'business_street' then 'street' when 'business_city' then 'city' when 'business_state' then 'state' when 'business_zip' then 'ZIP code'
                     when 'location_phone' then 'business phone' when 'incorporation_state' then 'state formed' else 'website' end,
          case when char_length(v_value) > 24 then left(v_value, 23) || '…' else v_value end,
          case when char_length(v_had) > 24 then left(v_had, 23) || '…' else v_had end);
      end if;
    end loop;
    if v_fill <> '{}' then
      update public.companies x
      set domain = case when v_fill ? 'domain' then v_fill ->> 'domain' else x.domain end,
          custom = (x.custom - array(select e.key from jsonb_each(v_fill - 'domain') e where jsonb_typeof(e.value) = 'null')) || jsonb_strip_nulls(v_fill - 'domain')
      where x.id = v_company.id;
    end if;
    v_wrote := jsonb_strip_nulls(v_wrote || v_fill) || jsonb_build_object('company_id', v_company.id);
    if cardinality(v_typed) > 0 then
      insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
      values (p_client_id, v_contact.id, v_deal.id, left('Check the business details: ' || array_to_string(v_typed, '; '), 200), now(),
              v_deal.owner_user_id, 'business_details:' || v_deal.id) -- one task per deal, naming the newest typed values
      on conflict (client_id, engine_key) do update set title = excluded.title, done_at = null;
    end if;
  end if;
  update public.opportunities o
  set custom = (o.custom - array['monthly_card_sales_stated', 'property_current', 'property_payment', 'landlord_name', 'landlord_contact', 'landlord_phone', 'advances_stated'])
               || v_set || jsonb_build_object('application_company', v_wrote), -- EN897 I1
      name = v_legal, company_id = coalesce(o.company_id, v_company.id)
  where o.id = v_deal.id;
  -- F2-D (§7.2): the loans or advances listed are rows of this deal, the client's, as of the client's today, in the order typed. Fix round 1
  -- (EN918 M1): posted again, step 2 changes the rows it made (no person's: created_by null) in place, in order, so each keeps its id (an
  -- offer's payoff_advance_id and a hand Mark paid off, with its day, survive); it adds any more and removes the rest. A row a person added
  -- is never touched.
  select coalesce(array_agg(a.id order by a.id), '{}') into v_ids from public.funding_advances a
  where a.client_id = p_client_id and a.opportunity_id = v_deal.id and a.source = 'client' and a.created_by is null;
  for v_n in 1 .. jsonb_array_length(v_rows) loop
    v_row := v_rows -> (v_n - 1);
    if v_n <= cardinality(v_ids) then
      update public.funding_advances a
      set lender_name = v_row ->> 'lender', balance_cents = (v_row ->> 'balance_cents')::bigint, payment_cents = (v_row ->> 'payment_cents')::bigint,
          payment_every = v_row ->> 'payment_every', as_of = case when a.status = 'open' then v_today else a.as_of end
      where a.id = v_ids[v_n];
    else
      insert into public.funding_advances (client_id, opportunity_id, lender_name, balance_cents, payment_cents, payment_every, source, as_of, created_by)
      values (p_client_id, v_deal.id, v_row ->> 'lender', (v_row ->> 'balance_cents')::bigint, (v_row ->> 'payment_cents')::bigint, v_row ->> 'payment_every',
              'client', v_today, null);
    end if;
  end loop;
  delete from public.funding_advances a where a.id = any (v_ids[jsonb_array_length(v_rows) + 1:]);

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
