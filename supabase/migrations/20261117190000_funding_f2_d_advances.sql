-- Task F2-D (funding F-2 spec revision 3, r3.1, §7; ruling EN914): the deal's current advances and loans. The committed migrations stay as
-- they are; each re-created function starts from its newest body, every guard, its security mode, search_path '' and grants kept.
--  * public.funding_advances (new): one row per advance or loan the business has, per deal: the lender (1 to 120 characters; lender_id when
--    it is a lender of the client), the balance now, the original amount, the payback and the payment (cents, 0 to $1,000,000,000) with how
--    often (the offer form's four), the terms in the lender's words (at most 200), where the figures came from (the client, the statements,
--    a lender's letter, or our own funding, funded_here), the day they are as of, open or paid off (with the offer that paid it off). The
--    client's and a lender's rows hold a balance; a statements row may wait for one, and our funding has none without an offer. Composite
--    keys to the deal, the lender and the offer, each indexed. reject_sensitive on lender_name and terms_text (G7).
--  * Row-level security for the client's members (select, insert, update; no member deletes); the service role in full, as offers (the
--    portal reads step 2's rows; the answers route writes through link_application_answers only). private.funding_advances_guard: a member never adds our funding's
--    row (Mark funded does, under its flag), never turns a row into it or out of it, never moves a row to another deal, and a row names the
--    member who added it.
--  * public.offers.payoff_advance_id (new): the advance an offer pays off, one of its own deal's (the key's set null when the row goes).
--    private.offers_guard, re-created from 20261116053546_funding_f2_2a_offer_choice.sql: a published offer may lose that advance (the set
--    null), never point at another.
--  * public.link_application_answers, re-created from 20261117060000_funding_f2_c2_owners.sql: step 2's loans or advances are rows of the
--    link's own deal, source client, as of the client's today, made by no person; posted again it replaces the rows it made, never a row a
--    person added. existing_advances stays their count (0, 1, 2 or more). The deal no longer keeps advances_stated.
--  * public.deal_mark_funded, re-created from 20261116150000_funding_f2_a_fix_1.sql (§7.2): the advance the funded offer pays off turns paid
--    off on the funded day; the position is the open advances that offer does not pay off, plus 1, when the deal lists any (else as
--    before); our funding is a row (funded_here).
--  * Once: each deal's advances_stated (F2-C1's hand-off) becomes its rows, in their order, and leaves the deal's fields.

-- ---------------------------------------------------------------- the table

create table public.funding_advances (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  opportunity_id bigint not null,
  lender_name text not null check (char_length(lender_name) between 1 and 120 and btrim(lender_name) <> ''),
  lender_id bigint,
  balance_cents bigint check (balance_cents between 0 and 100000000000),
  original_cents bigint check (original_cents between 0 and 100000000000),
  payback_cents bigint check (payback_cents between 0 and 100000000000),
  payment_cents bigint check (payment_cents between 0 and 100000000000),
  payment_every text check (payment_every in ('daily', 'weekly', 'every_2_weeks', 'monthly')),
  terms_text text check (char_length(terms_text) <= 200),
  source text not null check (source in ('client', 'statements', 'lender', 'funded_here')),
  as_of date not null,
  status text not null default 'open' check (status in ('open', 'paid_off')),
  paid_off_offer_id bigint,
  created_by uuid default auth.uid(), -- no foreign key: the record outlives the account; null for the client's own answers
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint funding_advances_deal_id_key unique (client_id, opportunity_id, id),
  constraint funding_advances_balance_check check (balance_cents is not null or source in ('statements', 'funded_here')),
  constraint funding_advances_paid_off_check check (paid_off_offer_id is null or status = 'paid_off'),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade,
  foreign key (client_id, lender_id) references public.lenders (client_id, id) on delete set null (lender_id),
  foreign key (client_id, paid_off_offer_id) references public.offers (client_id, id) on delete set null (paid_off_offer_id)
);
-- the deal's rows: the unique key's leading columns
create index funding_advances_lender_idx on public.funding_advances (client_id, lender_id) where lender_id is not null;
create index funding_advances_paid_off_offer_idx on public.funding_advances (client_id, paid_off_offer_id) where paid_off_offer_id is not null;

create trigger set_updated_at before update on public.funding_advances for each row execute function private.set_updated_at();
create trigger reject_sensitive_lender_name before insert or update of lender_name on public.funding_advances
  for each row execute function private.reject_sensitive('lender_name');
create trigger reject_sensitive_terms_text before insert or update of terms_text on public.funding_advances
  for each row execute function private.reject_sensitive('terms_text');

-- A member's writes: never our own funding's row (Mark funded adds it, with trifecta.marking_funded on for its call), never a row turned
-- into it or out of it, never a row moved to another deal; a row added names the member, and keeps who added it.
create function private.funding_advances_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if not coalesce(current_setting('role', true) = 'authenticated', false) or coalesce(current_setting('trifecta.marking_funded', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.source = 'funded_here' then
      raise exception 'Our own funding is added by Mark funded.' using errcode = '42501';
    end if;
    new.created_by := (select auth.uid());
  else
    if (new.client_id, new.opportunity_id) is distinct from (old.client_id, old.opportunity_id) or (new.source = 'funded_here') <> (old.source = 'funded_here') then
      raise exception 'An advance stays on its deal, and our own funding''s row stays ours.' using errcode = '42501';
    end if;
    new.created_by := old.created_by;
  end if;
  return new;
end;
$$;
revoke execute on function private.funding_advances_guard() from public, anon, authenticated, service_role;
create trigger funding_advances_guard before insert or update on public.funding_advances for each row execute function private.funding_advances_guard();

alter table public.funding_advances enable row level security;
revoke all on public.funding_advances from public, anon, authenticated, service_role;
grant select, insert, update on public.funding_advances to authenticated;
grant select, insert, update, delete on public.funding_advances to service_role; -- server code; the portal reads step 2's rows
create policy funding_advances_select on public.funding_advances for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy funding_advances_insert on public.funding_advances for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy funding_advances_update on public.funding_advances for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- the offer's "Pays off"

alter table public.offers
  add column payoff_advance_id bigint,
  add constraint offers_payoff_advance_fkey foreign key (client_id, opportunity_id, payoff_advance_id)
    references public.funding_advances (client_id, opportunity_id, id) on delete set null (payoff_advance_id);
create index offers_payoff_advance_idx on public.offers (client_id, opportunity_id, payoff_advance_id) where payoff_advance_id is not null;

-- As 20261116053546_funding_f2_2a_offer_choice.sql, except (F2-D): a published offer's payoff_advance_id may go to null (the row it named
-- removed: the key's set null, a client's deletion included), never to another advance.
create or replace function private.offers_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := coalesce(current_setting('role', true) = 'authenticated', false);
  v_publishing boolean := coalesce(current_setting('trifecta.offer_publish', true), '') = new.id::text;
  v_calling boolean := coalesce(current_setting('trifecta.offer_choice', true), '') = new.id::text; -- F2-2a: record or undo
  v_choice text[] := array['client_choice', 'chosen_at', 'chosen_user_agent', 'chosen_by', 'chosen_note', 'updated_at'];
  -- F2-D: the advance it pays off may go to none (its row removed: the key's set null), never to another
  v_kept text[] := v_choice || array['payoff_advance_id'];
begin
  if tg_op = 'INSERT' then
    if v_member and num_nonnulls(new.disclosure_document_id, new.disclosure_sent_at, new.no_disclosure_reason, new.published_at,
                                 new.client_choice, new.chosen_at, new.chosen_user_agent, new.chosen_by, new.chosen_note) > 0 then
      raise exception 'An offer is published with offer_publish.' using errcode = '42501';
    end if;
    return new;
  end if;
  if (new.client_id, new.submission_id, new.opportunity_id) is distinct from (old.client_id, old.submission_id, old.opportunity_id)
     or (old.published_at is not null
         and (to_jsonb(new) - v_kept is distinct from to_jsonb(old) - v_kept
              or (new.payoff_advance_id is distinct from old.payoff_advance_id and new.payoff_advance_id is not null)
              or (not v_calling
                  and ((new.client_choice is distinct from old.client_choice and (old.client_choice is not null or new.client_choice is null))
                       or (new.chosen_at is distinct from old.chosen_at and (old.chosen_at is not null or new.chosen_at is null))
                       or (new.chosen_user_agent is distinct from old.chosen_user_agent
                           and (old.chosen_user_agent is not null or new.chosen_user_agent is null))
                       or (new.chosen_by is distinct from old.chosen_by and new.chosen_by is not null)
                       or (new.chosen_note is distinct from old.chosen_note)))))
     or (v_member and not v_publishing and not v_calling
         and (new.disclosure_document_id, new.disclosure_sent_at, new.no_disclosure_reason, new.published_at, new.client_choice, new.chosen_at,
              new.chosen_user_agent, new.chosen_by, new.chosen_note)
             is distinct from
             (old.disclosure_document_id, old.disclosure_sent_at, old.no_disclosure_reason, old.published_at, old.client_choice, old.chosen_at,
              old.chosen_user_agent, old.chosen_by, old.chosen_note)) then
    raise exception 'A published offer does not change, and an offer is published with offer_publish.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.offers_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- step 2's rows

-- As 20261117060000_funding_f2_c2_owners.sql, except (F2-D): the loans or advances listed are rows of the link's own deal (funding_advances,
-- source client, as of the client's today, created_by null), in their order; posted again, step 2 replaces only the rows it made. The deal
-- no longer keeps them as advances_stated (the key is still taken out, for a deal that held it).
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
  -- F2-D (§7.2): the loans or advances listed are rows of this deal, the client's, as of the client's today, in the order typed. Posted
  -- again, step 2 replaces the rows it made (no person's: created_by null); a row a person added stays.
  delete from public.funding_advances a where a.client_id = p_client_id and a.opportunity_id = v_deal.id and a.source = 'client' and a.created_by is null;
  insert into public.funding_advances (client_id, opportunity_id, lender_name, balance_cents, payment_cents, payment_every, source, as_of, created_by)
  select p_client_id, v_deal.id, e.r ->> 'lender', (e.r ->> 'balance_cents')::bigint, (e.r ->> 'payment_cents')::bigint, e.r ->> 'payment_every', 'client', v_today, null
  from jsonb_array_elements(v_rows) with ordinality e (r, n)
  order by e.n;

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

-- ---------------------------------------------------------------- Mark funded

-- As 20261116150000_funding_f2_a_fix_1.sql, except (F2-D, §7.2): the funded offer (the accepted offer of the funded submission) pays off
-- its advance, which turns paid off on the funded day; the commission rule's position is the open advances that offer does not pay off,
-- plus 1, when the deal lists any (else the positions on file plus 1, as before); our funding is a row of its own (funded_here).
create or replace function public.deal_mark_funded(p_opportunity_id bigint, p_lender_id bigint, p_funded_on date, p_funded_cents bigint,
  p_net_disbursed_cents bigint, p_fee_bp int default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_hub boolean;
  v_deal public.opportunities;
  v_tz text;
  v_lender_name text;
  v_marked_lender bigint;
  v_marked_reason text;
  v_marked boolean;
  v_submitted boolean;
  v_submission_id bigint;
  v_submission_status text;
  v_product text;
  v_bars_fee boolean;
  v_position int;
  v_reason text;
  v_fee_id bigint;
  v_fee jsonb;
  v_rule public.lender_commission_rules;
  v_agreement public.lender_agreements;
  v_funded_stage_id bigint;
  v_expected bigint;
  v_due date;
  v_late date;
  v_clawback_ends date;
  v_renewal date;
  v_fee_made boolean := false;
  v_offer public.offers; -- F2-D: the funded offer (none without the lender hub or an accepted offer)
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id); -- null (no such deal) is refused like a client out of reach
  -- PL16: the lender and its commission are the lender hub's (plans spec §9.4): a lender given without it is refused with PL001
  if p_lender_id is not null then
    perform private.require_module(v_client_id, 'lender_hub');
  end if;
  v_hub := private.client_has_module(v_client_id, 'lender_hub');
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  if not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id and c.pack_key = 'funding'
                 where p.id = v_deal.pipeline_id and p.key in ('business_funding', 'personal_funding')) then
    raise exception 'Mark funded is for deals in a funding pipeline.' using errcode = '22023';
  end if;
  -- FR59: only a holder of the money power chooses the fee rate (no oracle: 42501 "client not found"), within deal_fees' range
  if p_fee_bp is not null then
    perform private.require_money(v_client_id);
    if p_fee_bp not between 0 and 5000 then
      raise exception 'Enter a client fee from 0 to 50 percent.' using errcode = '22023';
    end if;
  end if;

  -- already marked: only the same lender and figures. With the hub the commission row marks it; without it, the deal won or its fee line
  -- (F2-A: a void fee line is no fee)
  if v_hub then
    select m.lender_id, m.fee_reason into v_marked_lender, v_marked_reason
    from public.commissions m where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id;
    v_marked := found;
  else
    v_marked := v_deal.status = 'won'
                or exists (select 1 from public.deal_fees f where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id and f.status <> 'void');
  end if;
  if (v_deal.status = 'won' or v_marked)
     and (not v_marked or v_marked_lender is distinct from p_lender_id
          or v_deal.custom ->> 'funded_on' is distinct from to_char(p_funded_on, 'YYYY-MM-DD')
          or v_deal.custom -> 'funded_amount' is distinct from to_jsonb(p_funded_cents)
          or v_deal.custom -> 'net_disbursed' is distinct from to_jsonb(p_net_disbursed_cents)) then
    raise exception 'This deal is already marked funded with other figures.' using errcode = '22023';
  end if;

  -- the facts of the fee rule: the submissions and the lender's agreements with the hub; the deal's own fields always
  if v_hub then
    v_submitted := exists (select 1 from public.submissions s where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id);
    select s.id, s.status, s.product into v_submission_id, v_submission_status, v_product
    from public.submissions s
    where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id and s.lender_id = p_lender_id and s.status in ('accepted', 'funded')
    order by s.status = 'accepted' desc, s.id desc
    limit 1
    for update;
    -- F2-D: the funded offer is the accepted offer of the funded submission
    select f.* into v_offer from public.offers f
    where f.client_id = v_client_id and f.submission_id = v_submission_id and f.client_choice = 'accepted'
    order by f.id desc
    limit 1;
    v_bars_fee := (select coalesce(bool_and(a.extra_client_fee_allowed is false), false) from public.lender_agreements a
                   where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active');
  end if;
  v_product := coalesce(v_product, v_deal.custom ->> 'product');
  v_reason := case
    when v_hub and not v_submitted then 'never_submitted'
    when v_product = 'SBA' or coalesce(v_deal.custom -> 'sba_deal' = 'true'::jsonb, false) then 'sba'
    when v_product in ('Business credit card', '0% card') or coalesce(v_deal.custom -> 'card_product' = 'true'::jsonb, false) then 'card_product'
    when v_bars_fee then 'lender_bars_fee'
  end;
  -- C397, C398: the fee is the one the client agreed to, named in the newest fee consent in force for the deal's contact; none is figured
  if v_reason is null then
    v_fee_id := private.authorization_in_force(v_client_id, v_deal.contact_id, 'fee_terms', '{}'::jsonb);
    select a.scope into v_fee from public.authorizations a where a.client_id = v_client_id and a.id = v_fee_id;
    if not coalesce(v_fee ? 'fee_cents' or v_fee ? 'fee_bp', false) then
      v_reason := 'no_fee_agreed';
      v_fee := null;
    end if;
  end if;

  select s.id into v_funded_stage_id from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.key = 'funded';
  if v_marked then
    if v_deal.status <> 'won' then -- moved off Funded since: back to Funded, the money rows as they are
      if v_funded_stage_id is null then
        raise exception 'This pipeline has no Funded stage.' using errcode = '22023';
      end if;
      perform set_config('trifecta.marking_funded', 'on', true);
      update public.opportunities o set stage_id = v_funded_stage_id, status = 'won', closed_at = now() where o.id = p_opportunity_id;
      perform set_config('trifecta.marking_funded', 'off', true);
      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (v_client_id, v_deal.contact_id, p_opportunity_id, 'stage_change',
              jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_funded_stage_id), (select auth.uid()));
    end if;
    if not v_hub then
      return jsonb_build_object('fee', 'exists', 'commission', 'off');
    end if;
    return jsonb_build_object(
      'fee', case when exists (select 1 from public.deal_fees f where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id)
                  then 'exists' else v_marked_reason end,
      'commission', case when exists (select 1 from public.commissions m
                                      where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id and m.expected_cents is not null)
                         then 'exists' else 'not_stated' end);
  end if;

  select c.timezone into v_tz from public.clients c where c.id = v_client_id;
  if p_funded_on is null or p_funded_on > (now() at time zone v_tz)::date
     or p_funded_cents is null or p_funded_cents not between 1 and 100000000000
     or p_net_disbursed_cents is null or p_net_disbursed_cents not between 1 and p_funded_cents then
    raise exception 'Enter the funded date (today or earlier), the funded amount and the net disbursed (at most the funded amount).' using errcode = '22023';
  end if;
  if p_fee_bp is not null and p_fee_bp is distinct from (v_fee ->> 'fee_bp')::int then
    raise exception 'This is not the fee the client agreed to. Their fee consent names the fee; ask for a new one to change it.' using errcode = 'CR039';
  end if;
  if v_hub then
    select l.name into v_lender_name from public.lenders l where l.client_id = v_client_id and l.id = p_lender_id;
    if not found then
      raise exception 'lender not found' using errcode = '22023';
    end if;
    if v_submitted and v_submission_id is null then
      raise exception 'Record the lender''s acceptance first: the client chose the offer, and the submission is marked accepted.' using errcode = '22023';
    end if;
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.client_id = v_client_id and d.opportunity_id = p_opportunity_id and d.class = 'funding_confirmation' and d.status = 'stored') then
    raise exception 'Save the lender''s funding confirmation in the vault first.' using errcode = 'CR025';
  end if;
  if v_funded_stage_id is null then
    raise exception 'This pipeline has no Funded stage.' using errcode = '22023';
  end if;

  if v_hub then
    -- the commission rule: the lender's active agreements' rules for this product (else for any product) and this funding position (else
    -- any position); the position is the deal's existing positions plus one, when they are on file. F2-D (§7.2): with advances listed, it is
    -- the open ones the funded offer does not pay off, plus one
    v_position := case when exists (select 1 from public.funding_advances a where a.client_id = v_client_id and a.opportunity_id = p_opportunity_id)
                       then (select count(*)::int + 1 from public.funding_advances a
                             where a.client_id = v_client_id and a.opportunity_id = p_opportunity_id and a.status = 'open'
                               and a.id is distinct from v_offer.payoff_advance_id)
                       when jsonb_typeof(v_deal.custom -> 'positions') = 'number' then (v_deal.custom ->> 'positions')::numeric::int + 1 end;
    select r.* into v_rule
    from public.lender_commission_rules r
    join public.lender_agreements a on a.client_id = r.client_id and a.id = r.agreement_id
    where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active'
      and (r.product is null or r.product = v_product) and (r.position is null or r.position = v_position)
    order by r.product is null, r.position is null, r.id
    limit 1;
    -- its agreement, else the lender's newest active one, states the clawback window and the renewal check
    select a.* into v_agreement
    from public.lender_agreements a
    where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active'
    order by a.id = v_rule.agreement_id desc, a.id desc
    limit 1;
    v_expected := (case v_rule.basis when 'funded_amount' then p_funded_cents when 'net_disbursed' then p_net_disbursed_cents end * v_rule.rate_bp + 5000) / 10000;
    v_due := p_funded_on + v_rule.payout_days;
    v_late := private.add_business_days(v_due, 5); -- PAYOUT_LATE_BUSINESS_DAYS
    v_clawback_ends := p_funded_on + v_agreement.clawback_days;
    v_renewal := p_funded_on + v_agreement.renewal_check_days;
  end if;

  -- the deal: funded, with its figures, at Funded
  perform set_config('trifecta.marking_funded', 'on', true);
  update public.opportunities o
  set stage_id = v_funded_stage_id, status = 'won', closed_at = now(),
      custom = coalesce(o.custom, '{}') || jsonb_build_object('funded_on', to_char(p_funded_on, 'YYYY-MM-DD'), 'funded_amount', p_funded_cents,
                                                              'net_disbursed', p_net_disbursed_cents)
               || case when v_renewal is null then '{}' else jsonb_build_object('renewal_check_on', to_char(v_renewal, 'YYYY-MM-DD')) end
  where o.id = p_opportunity_id;
  perform set_config('trifecta.marking_funded', 'off', true);
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (v_client_id, v_deal.contact_id, p_opportunity_id, 'stage_change',
          jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_funded_stage_id), (select auth.uid()));
  if v_submission_status = 'accepted' then
    perform public.submission_set_status(v_submission_id, 'funded', null);
  end if;

  -- F2-D (§7.2): the advance the funded offer pays off is paid off on the funded day, and our funding is a row of its own (renewals read
  -- its balance, F2-F): the lender (without the lender hub there is none to name), original = funded, payback and payment from the offer,
  -- balance = payback (none without an offer), as of the funded day. The flag lets this function write the row no member may.
  perform set_config('trifecta.marking_funded', 'on', true);
  update public.funding_advances a set status = 'paid_off', paid_off_offer_id = v_offer.id, as_of = p_funded_on
  where a.client_id = v_client_id and a.opportunity_id = p_opportunity_id and a.id = v_offer.payoff_advance_id and a.status = 'open';
  insert into public.funding_advances (client_id, opportunity_id, lender_name, lender_id, balance_cents, original_cents, payback_cents, payment_cents,
                                       payment_every, source, as_of)
  values (v_client_id, p_opportunity_id, coalesce(v_lender_name, 'Our funding'), p_lender_id, v_offer.total_repayment_cents, p_funded_cents,
          v_offer.total_repayment_cents, v_offer.payment_cents, v_offer.payment_every, 'funded_here', p_funded_on);
  perform set_config('trifecta.marking_funded', 'off', true);

  -- the fee line: the agreed amount, or the agreed rate of the base it names; F2-A: due the consent's due_business_days after funding
  if v_reason is null then
    insert into public.deal_fees (client_id, opportunity_id, base_cents, rate_bp, basis, fixed_cents, authorization_id, due_on)
    values (v_client_id, p_opportunity_id, case when v_fee ->> 'fee_basis' = 'funded_amount' then p_funded_cents else p_net_disbursed_cents end,
            (v_fee ->> 'fee_bp')::int, coalesce(v_fee ->> 'fee_basis', 'net_disbursed'), (v_fee ->> 'fee_cents')::bigint, v_fee_id,
            case when jsonb_typeof(v_fee -> 'due_business_days') = 'number'
                 then private.add_business_days(p_funded_on, (v_fee ->> 'due_business_days')::int) end)
    on conflict (client_id, opportunity_id) do nothing;
    v_fee_made := found; -- fix round 1 (EN894, minor 1): no row when the deal's one fee line is already there (void: the no-hub check skips it)
  end if;

  -- the commission, with the no-fee reason (null: the fee line above) and its late-payout and clawback tasks
  if v_hub then
    insert into public.commissions (client_id, opportunity_id, lender_id, fee_reason, rule_id, rate_bp, basis, expected_cents, due_on, late_on,
      late_task_id, clawback_ends_on, clawback_task_id)
    values (v_client_id, p_opportunity_id, p_lender_id, v_reason, v_rule.id, v_rule.rate_bp, v_rule.basis, v_expected, v_due, v_late,
            case when v_late is not null
                 then private.deal_task(v_client_id, p_opportunity_id, format('Check the commission from %s arrived', v_lender_name), v_late) end,
            v_clawback_ends,
            case when v_clawback_ends is not null
                 then private.deal_task(v_client_id, p_opportunity_id, format('Clawback window ends for %s', v_deal.name), v_clawback_ends) end)
    on conflict (client_id, opportunity_id) do nothing;
  end if;

  -- the renewal check
  if v_renewal is not null then
    perform private.deal_task(v_client_id, p_opportunity_id, format('Check renewal for %s', v_deal.name), v_renewal);
  else
    perform private.deal_task(v_client_id, p_opportunity_id, format('Set the renewal check date for %s', v_deal.name), (now() at time zone v_tz)::date);
  end if;

  return jsonb_build_object('fee', case when v_reason is not null then v_reason
                                       when v_fee_made then 'created'
                                       when exists (select 1 from public.deal_fees f
                                                    where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id and f.status = 'void') then 'fee_void'
                                       else 'exists' end,
                            'commission', case when not v_hub then 'off' when v_expected is null then 'not_stated' else 'created' end);
end;
$$;
revoke execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) from public, anon;
grant execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) to authenticated;

-- ---------------------------------------------------------------- once: F2-C1's rows move into the table

insert into public.funding_advances (client_id, opportunity_id, lender_name, balance_cents, payment_cents, payment_every, source, as_of, created_by)
select o.client_id, o.id, e.r ->> 'lender', (e.r ->> 'balance_cents')::bigint, (e.r ->> 'payment_cents')::bigint, e.r ->> 'payment_every', 'client',
       coalesce((e.r ->> 'as_of')::date, private.client_today(o.client_id)), null
from public.opportunities o
cross join lateral jsonb_array_elements(o.custom -> 'advances_stated') with ordinality e (r, n)
where jsonb_typeof(o.custom -> 'advances_stated') = 'array' and jsonb_typeof(e.r -> 'lender') = 'string' and jsonb_typeof(e.r -> 'balance_cents') = 'number'
order by o.id, e.n;
update public.opportunities o set custom = o.custom - 'advances_stated' where o.custom ? 'advances_stated';
