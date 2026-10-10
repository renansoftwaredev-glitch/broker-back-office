-- Funding & Credit pack Task 18: the lender tables (spec §5.3; research DL). Earlier migrations stay as committed; every changed function
-- is a create or replace that keeps its security mode, search_path and grants (restated).
--  * Six client tables, each a funding client's own (Trifecta Funding's lenders): lenders, lender_programs, lender_agreements,
--    lender_commission_rules, lender_criteria and broker_profiles. Members who reach the client read and write them; commission rules,
--    Trifecta's money, need the money rule (private.money_client_ids, as client_billing; spec §13).
--  * lenders.status holds every relationship status (FR37(b)): prospect, applying, active, paused, offboarded. lenders.class is a code
--    (FR36, FR37); LENDER_CLASS_LABELS (src/lib/funding/authorizations.ts) says it in words, and no code reaches a client.
--  * credentials_location says where a lender login is kept, never the password (spec §2 "stored lender passwords" are out; DL §9.1).
--  * An agreement's terms are all nullable: null shows "not stated", never a market figure (spec §5.3; DL §4.2). When it has an end date
--    and a document, the document is kept until ends_on + LENDER_AGREEMENT_RETAIN_YEARS = 5 years [A] (spec §6 table), through a
--    definer trigger (FC1: members cannot update vault_documents). The date only grows: a later end date extends it, an earlier one
--    keeps it, and the vault's own recomputes (vault_documents_retain, vault_deal_retain) keep it too (Task 7 carry).
--  * Each stated criterion of lender_criteria names its source and the day it was verified (lender_criteria_sourced, 23514; spec §5.3,
--    DL §9.3).
--  * broker_profiles has no EIN, date of birth or SSN column: those are vault_values with contact_id null, and the broker kit is vault
--    documents of class broker_kit (spec §5.3). trade_references, as references is a reserved word (FC38).
--  * Free text where a number could be typed refuses a sensitive one (private.reject_sensitive, CR020).
--  * FR28: the lender-sharing kinds of authorization (data_sharing, application) may carry lender_names, the names the client is shown;
--    authorization_scope_valid now takes the request's client: lender_ids must be that client's lenders, and each name that lender's.

-- ---------------------------------------------------------------- tables

create table public.lenders (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  name text not null check (char_length(name) <= 120 and btrim(name) <> ''),
  -- LENDER_CLASS_LABELS says each in words (FR36, FR37)
  class text not null check (class in ('mca', 'revenue_based', 'term', 'equipment', 'bank_sba', 'card_issuer', 'personal')),
  status text not null default 'prospect' check (status in ('prospect', 'applying', 'active', 'paused', 'offboarded')),
  manager_contact_id bigint,
  backup_contact_id bigint,
  support_desk text check (char_length(support_desk) <= 500),
  channel text check (channel in ('portal', 'email', 'api', 'online_application')),
  portal_url text check (char_length(portal_url) <= 500 and portal_url ~* '^https?://'),
  -- where the login is kept, such as a password manager's entry; never the password.
  -- ponytail: a guard against pasting "password: ...", not a detector; a password typed without that word passes
  credentials_location text check (char_length(credentials_location) <= 200 and credentials_location !~* 'password\s*:'),
  turn_time_hours int check (turn_time_hours between 0 and 8760),
  turn_time_source text check (char_length(turn_time_source) <= 500),
  bans_double_funding boolean,
  conduct_notes text check (char_length(conduct_notes) <= 4000),
  next_review_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lenders_client_id_name_key unique (client_id, name),
  constraint lenders_client_id_id_key unique (client_id, id),
  foreign key (client_id, manager_contact_id) references public.contacts (client_id, id) on delete set null (manager_contact_id),
  foreign key (client_id, backup_contact_id) references public.contacts (client_id, id) on delete set null (backup_contact_id)
);
create index lenders_manager_contact_idx on public.lenders (client_id, manager_contact_id);
create index lenders_backup_contact_idx on public.lenders (client_id, backup_contact_id);

create table public.lender_programs (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  lender_id bigint not null,
  key text not null check (key ~ '^[a-z0-9]+(_[a-z0-9]+)*$' and char_length(key) <= 80),
  name text not null check (char_length(name) <= 200 and btrim(name) <> ''),
  type text check (type in ('iso', 'referral', 'marketplace', 'bank_referral')),
  url text check (char_length(url) <= 500 and url ~* '^https?://'),
  verified_on date,
  -- [{kind, value, source, url, verified_on}] (Task 19's Gate)
  gates jsonb not null default '[]' check (jsonb_typeof(gates) = 'array' and octet_length(gates::text) <= 20000),
  -- the funding pack's product options (FR29); a program for merchant cash advances only names that product
  products text[] not null default '{}' check (products <@ public.funding_product_options()),
  reply_hours int check (reply_hours between 0 and 8760),
  reply_text text check (char_length(reply_text) <= 500),
  reply_source text check (char_length(reply_source) <= 500),
  method text check (char_length(method) <= 500),
  -- [{key, label, profile_field}] (Task 19)
  questions jsonb not null default '[]' check (jsonb_typeof(questions) = 'array' and octet_length(questions::text) <= 20000),
  -- the deal that tracks joining the program
  opportunity_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lender_programs_client_id_key_key unique (client_id, key),
  constraint lender_programs_client_id_id_key unique (client_id, id),
  constraint lender_programs_client_lender_id_key unique (client_id, lender_id, id),
  foreign key (client_id, lender_id) references public.lenders (client_id, id) on delete cascade,
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id)
);
create index lender_programs_opportunity_idx on public.lender_programs (client_id, opportunity_id);

-- Every term is nullable: null shows "not stated" (spec §5.3).
create table public.lender_agreements (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  lender_id bigint not null,
  program_id bigint, -- one of this lender's programs
  vault_document_id bigint, -- the signed agreement: a vault document of class lender_agreement (lender_agreement_retain)
  signed_on date,
  ends_on date,
  term_months int check (term_months between 0 and 1200),
  auto_renew boolean,
  notice_days int check (notice_days between 0 and 3650),
  renewal_check_days int check (renewal_check_days between 0 and 3650),
  clawback_days int check (clawback_days between 0 and 3650),
  clawback_returns_after_repayment boolean,
  extra_client_fee_allowed boolean,
  non_circumvention text check (char_length(non_circumvention) <= 2000),
  prospect_protection text check (char_length(prospect_protection) <= 2000),
  exclusivity text check (char_length(exclusivity) <= 2000),
  insurance_duty text check (char_length(insurance_duty) <= 2000),
  data_security_duty text check (char_length(data_security_duty) <= 2000),
  -- MAX_VALUE_CENTS, as opportunities.value_cents
  volume_minimum_cents bigint check (volume_minimum_cents between 0 and 100000000000),
  section_refs jsonb check (jsonb_typeof(section_refs) = 'object' and octet_length(section_refs::text) <= 4000),
  counsel_reviewed_on date,
  status text not null default 'active' check (status in ('active', 'ended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lender_agreements_client_id_id_key unique (client_id, id),
  constraint lender_agreements_dates_check check (ends_on >= signed_on),
  foreign key (client_id, lender_id) references public.lenders (client_id, id) on delete cascade,
  foreign key (client_id, lender_id, program_id) references public.lender_programs (client_id, lender_id, id) on delete set null (program_id),
  foreign key (client_id, vault_document_id) references public.vault_documents (client_id, id) on delete set null (vault_document_id)
);
create index lender_agreements_lender_program_idx on public.lender_agreements (client_id, lender_id, program_id);
create index lender_agreements_vault_document_idx on public.lender_agreements (client_id, vault_document_id);

-- The money rule: only members with the money power on the client read or write these (policies below).
create table public.lender_commission_rules (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  agreement_id bigint not null,
  product text check (product = any (public.funding_product_options())), -- null: every product
  position int check (position between 1 and 20), -- the funding position (1st, 2nd, ...); null: any
  rate_bp int check (rate_bp between 0 and 10000),
  basis text check (basis in ('funded_amount', 'net_disbursed', 'other')),
  payout_timing text check (char_length(payout_timing) <= 200),
  payout_days int check (payout_days between 0 and 3650),
  renewal_rate_bp int check (renewal_rate_bp between 0 and 10000),
  section_ref text check (char_length(section_ref) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, agreement_id) references public.lender_agreements (client_id, id) on delete cascade
);
create index lender_commission_rules_agreement_idx on public.lender_commission_rules (client_id, agreement_id);

-- Every stated criterion (a non-null value in p_stated) has its source in p_sources: an object with a non-blank "source" (a lender page
-- URL, an agreement section or the relationship manager; at most 500 characters) and "verified_on", a real day as YYYY-MM-DD (spec §5.3,
-- DL §9.3). lender_criteria's check runs it for every writer, so members and the service role execute it.
create function public.lender_criteria_sourced(p_stated jsonb, p_sources jsonb) returns boolean
language plpgsql immutable parallel safe set search_path = ''
as $$
declare
  v_key text;
  v_entry jsonb;
begin
  for v_key in select jsonb_object_keys(jsonb_strip_nulls(p_stated)) loop
    v_entry := p_sources -> v_key;
    if jsonb_typeof(v_entry) is distinct from 'object'
       or jsonb_typeof(v_entry -> 'source') is distinct from 'string'
       or jsonb_typeof(v_entry -> 'verified_on') is distinct from 'string' then
      return false;
    end if;
    if btrim(v_entry ->> 'source') = '' or char_length(v_entry ->> 'source') > 500
       or (v_entry ->> 'verified_on') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    begin
      perform (v_entry ->> 'verified_on')::date; -- 2026-02-30 and 2026-13-01 raise
    exception when datetime_field_overflow or invalid_datetime_format then
      return false;
    end;
  end loop;
  return true;
end;
$$;

revoke execute on function public.lender_criteria_sourced(jsonb, jsonb) from public, anon;
grant execute on function public.lender_criteria_sourced(jsonb, jsonb) to authenticated, service_role;

-- A lender's box for one product (spec §5.3; BO §3.2, DL §9.3). Null is unstated: the match skips it (Task 20).
create table public.lender_criteria (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  lender_id bigint not null,
  product text not null check (product = any (public.funding_product_options())),
  min_score int check (min_score between 300 and 900),
  score_model text check (char_length(score_model) <= 60),
  min_months int check (min_months between 0 and 1200),
  min_monthly_revenue_cents bigint check (min_monthly_revenue_cents between 0 and 100000000000),
  min_avg_deposits_cents bigint check (min_avg_deposits_cents between 0 and 100000000000),
  max_nsfs_90d int check (max_nsfs_90d between 0 and 1000),
  max_negative_days_90d int check (max_negative_days_90d between 0 and 90),
  min_avg_daily_balance_cents bigint check (min_avg_daily_balance_cents between 0 and 100000000000),
  max_positions int check (max_positions between 0 and 20),
  entity_types text[],
  bankruptcy_rule text check (bankruptcy_rule in ('no_open', 'allowed')),
  excluded_states text[] check (array_to_string(excluded_states, ',', '?') ~ '^([A-Z]{2}(,[A-Z]{2})*)?$'),
  excluded_industries text[],
  min_amount_cents bigint check (min_amount_cents between 0 and 100000000000),
  max_amount_cents bigint check (max_amount_cents between 0 and 100000000000),
  min_term_months int check (min_term_months between 0 and 1200),
  max_term_months int check (max_term_months between 0 and 1200),
  pull_type text check (pull_type in ('soft', 'hard')),
  hard_pull_when text check (char_length(hard_pull_when) <= 500),
  -- vault classes (vault_documents.class)
  required_documents text[] check (required_documents <@ array['identity', 'bank_statement', 'tax_return', 'credit_report', 'business_document',
    'funding_confirmation', 'lender_disclosure', 'broker_file', 'croa_document', 'dispute_letter', 'consent_record', 'lender_agreement', 'broker_kit']),
  max_dti_bp int check (max_dti_bp between 0 and 10000),
  min_annual_income_cents bigint check (min_annual_income_cents between 0 and 100000000000),
  -- { "<criterion>": { "source", "verified_on" } }
  sources jsonb not null default '{}' check (jsonb_typeof(sources) = 'object' and octet_length(sources::text) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lender_criteria_client_lender_product_key unique (client_id, lender_id, product),
  constraint lender_criteria_amounts_check check (min_amount_cents <= max_amount_cents),
  constraint lender_criteria_terms_check check (min_term_months <= max_term_months),
  constraint lender_criteria_sourced_check check (public.lender_criteria_sourced(jsonb_build_object(
    'min_score', min_score, 'score_model', score_model, 'min_months', min_months, 'min_monthly_revenue_cents', min_monthly_revenue_cents,
    'min_avg_deposits_cents', min_avg_deposits_cents, 'max_nsfs_90d', max_nsfs_90d, 'max_negative_days_90d', max_negative_days_90d,
    'min_avg_daily_balance_cents', min_avg_daily_balance_cents, 'max_positions', max_positions, 'entity_types', entity_types,
    'bankruptcy_rule', bankruptcy_rule, 'excluded_states', excluded_states, 'excluded_industries', excluded_industries,
    'min_amount_cents', min_amount_cents, 'max_amount_cents', max_amount_cents, 'min_term_months', min_term_months,
    'max_term_months', max_term_months, 'pull_type', pull_type, 'hard_pull_when', hard_pull_when, 'required_documents', required_documents,
    'max_dti_bp', max_dti_bp, 'min_annual_income_cents', min_annual_income_cents), sources)),
  foreign key (client_id, lender_id) references public.lenders (client_id, id) on delete cascade
);

-- Entered once per funding client (spec §5.3). EIN, owner date of birth and SSN are vault_values with contact_id null; the broker kit is
-- vault documents of class broker_kit.
create table public.broker_profiles (
  id bigint generated always as identity primary key,
  client_id bigint not null unique references public.clients (id) on delete cascade,
  legal_name text check (char_length(legal_name) <= 200),
  dba text check (char_length(dba) <= 200),
  entity_type text check (char_length(entity_type) <= 60),
  formed_on date,
  address text check (char_length(address) <= 500),
  website text check (char_length(website) <= 500 and website ~* '^https?://'),
  privacy_policy_url text check (char_length(privacy_policy_url) <= 500 and privacy_policy_url ~* '^https?://'),
  phone text check (phone ~ '^\+[1-9][0-9]{1,14}$'), -- E.164, as contacts.phone
  email text check (char_length(email) <= 320),
  sales_staff int check (sales_staff between 0 and 100000),
  states_served text[] check (array_to_string(states_served, ',', '?') ~ '^([A-Z]{2}(,[A-Z]{2})*)?$'),
  -- FC38: references is a reserved word
  trade_references jsonb check (jsonb_typeof(trade_references) = 'array' and octet_length(trade_references::text) <= 8000),
  insurance_carrier text check (char_length(insurance_carrier) <= 200),
  insurance_expires_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger set_updated_at before update on public.lenders for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.lender_programs for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.lender_agreements for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.lender_commission_rules for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.lender_criteria for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.broker_profiles for each row execute function private.set_updated_at();

-- free text where an SSN, EIN, card or account number could be typed (Task 2's guard, CR020)
create trigger reject_sensitive_support_desk before insert or update of support_desk on public.lenders
  for each row execute function private.reject_sensitive('support_desk');
create trigger reject_sensitive_credentials_location before insert or update of credentials_location on public.lenders
  for each row execute function private.reject_sensitive('credentials_location');
create trigger reject_sensitive_conduct_notes before insert or update of conduct_notes on public.lenders
  for each row execute function private.reject_sensitive('conduct_notes');
create trigger reject_sensitive_reply_text before insert or update of reply_text on public.lender_programs
  for each row execute function private.reject_sensitive('reply_text');
create trigger reject_sensitive_non_circumvention before insert or update of non_circumvention on public.lender_agreements
  for each row execute function private.reject_sensitive('non_circumvention');
create trigger reject_sensitive_prospect_protection before insert or update of prospect_protection on public.lender_agreements
  for each row execute function private.reject_sensitive('prospect_protection');
create trigger reject_sensitive_exclusivity before insert or update of exclusivity on public.lender_agreements
  for each row execute function private.reject_sensitive('exclusivity');
create trigger reject_sensitive_insurance_duty before insert or update of insurance_duty on public.lender_agreements
  for each row execute function private.reject_sensitive('insurance_duty');
create trigger reject_sensitive_data_security_duty before insert or update of data_security_duty on public.lender_agreements
  for each row execute function private.reject_sensitive('data_security_duty');
create trigger reject_sensitive_hard_pull_when before insert or update of hard_pull_when on public.lender_criteria
  for each row execute function private.reject_sensitive('hard_pull_when');
create trigger reject_sensitive_address before insert or update of address on public.broker_profiles
  for each row execute function private.reject_sensitive('address');

alter table public.lenders enable row level security;
alter table public.lender_programs enable row level security;
alter table public.lender_agreements enable row level security;
alter table public.lender_commission_rules enable row level security;
alter table public.lender_criteria enable row level security;
alter table public.broker_profiles enable row level security;

revoke all on public.lenders, public.lender_programs, public.lender_agreements, public.lender_commission_rules, public.lender_criteria,
  public.broker_profiles from anon, authenticated, service_role;
grant select, insert, update, delete on public.lenders, public.lender_programs, public.lender_agreements, public.lender_commission_rules,
  public.lender_criteria, public.broker_profiles to authenticated, service_role;

create policy lenders_select on public.lenders for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy lenders_insert on public.lenders for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy lenders_update on public.lenders for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy lenders_delete on public.lenders for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

create policy lender_programs_select on public.lender_programs for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy lender_programs_insert on public.lender_programs for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy lender_programs_update on public.lender_programs for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy lender_programs_delete on public.lender_programs for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

create policy lender_agreements_select on public.lender_agreements for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy lender_agreements_insert on public.lender_agreements for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy lender_agreements_update on public.lender_agreements for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy lender_agreements_delete on public.lender_agreements for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

create policy lender_commission_rules_select on public.lender_commission_rules for select to authenticated
  using (client_id = any (array(select private.money_client_ids())));
create policy lender_commission_rules_insert on public.lender_commission_rules for insert to authenticated
  with check (client_id = any (array(select private.money_client_ids())));
create policy lender_commission_rules_update on public.lender_commission_rules for update to authenticated
  using (client_id = any (array(select private.money_client_ids())))
  with check (client_id = any (array(select private.money_client_ids())));
create policy lender_commission_rules_delete on public.lender_commission_rules for delete to authenticated
  using (client_id = any (array(select private.money_client_ids())));

create policy lender_criteria_select on public.lender_criteria for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy lender_criteria_insert on public.lender_criteria for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy lender_criteria_update on public.lender_criteria for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy lender_criteria_delete on public.lender_criteria for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

create policy broker_profiles_select on public.broker_profiles for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy broker_profiles_insert on public.broker_profiles for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy broker_profiles_update on public.broker_profiles for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy broker_profiles_delete on public.broker_profiles for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- an agreement keeps its document

-- After an agreement is written: its document must be a lender agreement (22023), and with an end date that document is kept until
-- ends_on + LENDER_AGREEMENT_RETAIN_YEARS = 5 years [A] (spec §6 table), never less than it already was. A document of another client is
-- refused by the composite foreign key (23503) before anything is written. Security definer, owned by postgres (FC1): members fire it,
-- and they have no write grant on vault_documents.
create function private.lender_agreement_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.vault_document_id is null then
    return null;
  end if;
  if exists (select 1 from public.vault_documents d
             where d.client_id = new.client_id and d.id = new.vault_document_id and d.class <> 'lender_agreement') then
    raise exception 'An agreement''s document is a lender agreement.' using errcode = '22023';
  end if;
  if new.ends_on is not null then
    -- LENDER_AGREEMENT_RETAIN_YEARS = 5
    update public.vault_documents d
    set retain_until = greatest(d.retain_until, (new.ends_on + interval '5 years')::date)
    where d.client_id = new.client_id and d.id = new.vault_document_id;
  end if;
  return null;
end;
$$;

revoke execute on function private.lender_agreement_retain() from public, anon, authenticated, service_role;

create trigger lender_agreement_retain after insert or update of ends_on, vault_document_id on public.lender_agreements
  for each row execute function private.lender_agreement_retain();

-- ---------------------------------------------------------------- the vault's recomputes keep a lender agreement's date (Task 7 carry)

-- As 20261009144235_vault.sql, except that a lender agreement's date never falls: greatest(existing, new). vault_retain_until gives that
-- class no date of its own (null), so its date is lender_agreement_retain's.
create or replace function private.vault_documents_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.retain_until := private.vault_retain_until(new.class,
    private.vault_basis(new.client_id, new.contact_id, new.opportunity_id, new.received_on));
  if tg_op = 'UPDATE' and new.class = 'lender_agreement' then
    new.retain_until := greatest(old.retain_until, new.retain_until);
  end if;
  return new;
end;
$$;

-- As 20261009151253_vault_hardening.sql, except that a lender agreement's date never falls: greatest(existing, new).
create or replace function private.vault_deal_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint := coalesce(new.client_id, old.client_id);
  v_deal_id bigint := coalesce(new.id, old.id);
  v_contacts bigint[] := array_remove(array[old.contact_id, new.contact_id], null);
begin
  if tg_op = 'UPDATE' and (old.status, old.closed_at, old.contact_id) is not distinct from (new.status, new.closed_at, new.contact_id) then
    return null;
  end if;

  update public.vault_documents d
  set retain_until = case when d.class = 'lender_agreement'
    then greatest(d.retain_until, private.vault_retain_until(d.class, private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on)))
    else private.vault_retain_until(d.class, private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on)) end
  where d.client_id = v_client_id
    and (d.opportunity_id = v_deal_id or (d.opportunity_id is null and d.contact_id = any (v_contacts)));

  update public.vault_values v
  set retain_until = private.vault_retain_until('identity', private.vault_basis(v.client_id, v.contact_id, null, v.received_on))
  where v.client_id = v_client_id and v.contact_id = any (v_contacts);
  return null;
end;
$$;

revoke execute on function private.vault_documents_retain(), private.vault_deal_retain() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- FR28: lender names in the consent scope

-- As 20261009211538_document_link_recipients.sql, plus lender_names for the lender-sharing kinds (data_sharing, application).
-- src/lib/funding/authorizations.ts keeps a copy (AUTH_SCOPE_KEYS), tied to this function by tests/integration/document-link.test.ts.
-- The table check that reads it needs no re-check: the lists only grew.
create or replace function public.authorization_scope_keys(p_kind text) returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select case p_kind
    when 'data_sharing' then array['data_classes', 'lender_classes', 'lender_ids', 'lender_names']
    when 'credit_pull' then array['pull_type']
    when 'application' then array['attested', 'issuer', 'lender_ids', 'lender_names', 'product']
    when 'share_summary' then array['reports', 'target_client_id', 'target_name']
    else array[]::text[]
  end;
$$;

revoke execute on function public.authorization_scope_keys(text) from public, anon;
grant execute on function public.authorization_scope_keys(text) to authenticated, service_role;

-- As 20261009233332_mca_on.sql, taking the request's client (p_client_id), plus (FR28, Task 11 round 2 carry):
--  * lender_ids: every id is a lender of p_client_id;
--  * lender_names: a non-empty list of strings; with lender_ids, as many names as ids, each the name of the lender at the same position;
--    without, each the name of one of p_client_id's lenders. Snapshotted now: a later rename does not change the consent.
-- The one-argument version is dropped: it could not know whose lenders an id names.
create function private.authorization_scope_valid(p_scope jsonb, p_client_id bigint) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_key text;
begin
  if p_scope ? 'target_client_id' then
    if jsonb_typeof(p_scope -> 'target_client_id') <> 'number' then
      return false;
    end if;
    if not (p_scope ->> 'target_client_id')::numeric in (select private.accessible_client_ids()) then
      return false;
    end if;
  end if;
  if p_scope ? 'target_name' then
    if jsonb_typeof(p_scope -> 'target_name') <> 'string' or char_length(btrim(p_scope ->> 'target_name')) not between 1 and 200 then
      return false;
    end if;
    -- FR28: the name the client is shown is the receiving client's own (snapshotted now; a later rename does not change the consent)
    if p_scope ? 'target_client_id'
       and not exists (select 1 from public.clients c
                       where c.id = (p_scope ->> 'target_client_id')::bigint and c.name = p_scope ->> 'target_name') then
      return false;
    end if;
  end if;
  if p_scope ? 'reports' and jsonb_typeof(p_scope -> 'reports') <> 'boolean' then
    return false;
  end if;
  if p_scope ? 'pull_type' and (p_scope -> 'pull_type') not in ('"soft"'::jsonb, '"hard"'::jsonb) then
    return false;
  end if;
  if p_scope ? 'lender_ids' then
    if jsonb_typeof(p_scope -> 'lender_ids') <> 'array' then
      return false;
    end if;
    if jsonb_path_exists(p_scope -> 'lender_ids', 'strict $[*] ? (@.type() != "number" || @ < 1 || @.floor() != @)') then
      return false;
    end if;
    -- Task 18: each one of this client's lenders (compared as numeric: an id past bigint is simply no lender)
    if exists (select 1 from jsonb_array_elements(p_scope -> 'lender_ids') e
               where not exists (select 1 from public.lenders l where l.client_id = p_client_id and l.id = (e #>> '{}')::numeric)) then
      return false;
    end if;
  end if;
  -- Task 18, FR28: the lender names the client is shown
  if p_scope ? 'lender_names' then
    if jsonb_typeof(p_scope -> 'lender_names') <> 'array' then
      return false;
    end if;
    if jsonb_array_length(p_scope -> 'lender_names') = 0
       or exists (select 1 from jsonb_array_elements(p_scope -> 'lender_names') e where jsonb_typeof(e) <> 'string') then
      return false;
    end if;
    if p_scope ? 'lender_ids' then
      if jsonb_array_length(p_scope -> 'lender_names') <> jsonb_array_length(p_scope -> 'lender_ids')
         or exists (select 1
                    from jsonb_array_elements(p_scope -> 'lender_ids') with ordinality i (id, n)
                    left join public.lenders l on l.client_id = p_client_id and l.id = (i.id #>> '{}')::numeric
                    where l.name is distinct from (p_scope -> 'lender_names' ->> (i.n - 1)::int)) then
        return false;
      end if;
    elsif exists (select 1 from jsonb_array_elements_text(p_scope -> 'lender_names') e (name)
                  where not exists (select 1 from public.lenders l where l.client_id = p_client_id and l.name = e.name)) then
      return false;
    end if;
  end if;
  foreach v_key in array array['lender_classes', 'data_classes'] loop
    if p_scope ? v_key then
      if jsonb_typeof(p_scope -> v_key) <> 'array' then
        return false;
      end if;
      if jsonb_array_length(p_scope -> v_key) not between 1 and 20
         or exists (select 1 from jsonb_array_elements(p_scope -> v_key) e
                    where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 60 or btrim(e #>> '{}') = '') then
        return false;
      end if;
    end if;
  end loop;
  foreach v_key in array array['product', 'issuer'] loop
    if p_scope ? v_key and (jsonb_typeof(p_scope -> v_key) <> 'string' or char_length(p_scope ->> v_key) not between 1 and 120
                            or btrim(p_scope ->> v_key) = '') then
      return false;
    end if;
  end loop;
  -- FR29
  if p_scope ? 'product' and not ((p_scope ->> 'product') = any (public.funding_product_options())) then
    return false;
  end if;
  if p_scope ? 'attested' then
    if jsonb_typeof(p_scope -> 'attested') <> 'object' then
      return false;
    end if;
    if jsonb_path_exists(p_scope -> 'attested', 'strict $.* ? (@.type() != "number" || @ < 0 || @ > 100000000000 || @.floor() != @)') then
      return false;
    end if;
  end if;
  return true;
end;
$$;

revoke execute on function private.authorization_scope_valid(jsonb, bigint) from public, anon, authenticated, service_role;

-- As 20261009222445_document_link_guards_null_safe.sql, except that the scope check is given the request's client.
create or replace function private.document_requests_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := current_setting('role') = 'authenticated';
begin
  if tg_op = 'INSERT' then
    if v_member and (new.status <> 'needed'
                     or num_nonnulls(new.received_at, new.vault_document_id, new.authorization_id, new.reason, new.stip_id, new.offer_id) > 0) then
      raise exception 'A request starts as needed.' using errcode = '42501';
    end if;
    if v_member and not private.authorization_scope_valid(new.scope, new.client_id) then
      raise exception 'a scope value is not valid' using errcode = '22023';
    end if;
    return new;
  end if;
  if not exists (select 1 from public.clients c where c.id = old.client_id) then
    return new;
  end if;
  if (new.client_id, new.link_id, new.kind, new.position, new.authorization_kind, new.text_id, new.scope)
       is distinct from (old.client_id, old.link_id, old.kind, old.position, old.authorization_kind, old.text_id, old.scope)
     or (old.kind = 'authorization' and (new.class, new.title) is distinct from (old.class, old.title))
     or (v_member
         and (to_jsonb(new) - array['status', 'reason', 'updated_at'] is distinct from to_jsonb(old) - array['status', 'reason', 'updated_at']
              or ((new.status, new.reason) is distinct from (old.status, old.reason)
                  and not (old.kind in ('document', 'stip') and old.status in ('received', 'accepted', 'replace')
                           and new.status in ('accepted', 'replace'))))) then
    raise exception 'What a client is asked does not change; staff review a received file only.' using errcode = '42501';
  end if;
  if v_member and (new.status, new.reason) is distinct from (old.status, old.reason)
     and not (old.client_id in (select private.vault_client_ids())) then
    raise exception 'Only someone who can open the file reviews it.' using errcode = 'CR007';
  end if;
  if v_member and new.status = 'accepted' and old.status is distinct from 'accepted'
     and not exists (select 1 from public.vault_documents d
                     where d.client_id = new.client_id and d.id = new.vault_document_id and d.status = 'stored') then
    raise exception 'accept a stored file' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_requests_guard() from public, anon, authenticated, service_role;

drop function private.authorization_scope_valid(jsonb);
