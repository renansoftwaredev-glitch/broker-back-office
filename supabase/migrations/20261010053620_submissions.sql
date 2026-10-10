-- Funding & Credit pack Task 23 (spec §5.4–§5.6; research DL §9.5–9.8, CD §3.1): the send log, its stips and offers, and the package
-- check. Earlier migrations stay as committed; every changed function is a create or replace that keeps its security mode and
-- search_path, with its revokes and grants restated.
--  * package_check names what is missing before a deal goes to a lender, in this order, and adds one open task on the deal per problem
--    (none while one with the same title is open):
--      lender        the lender is not active, or has no active agreement (FR45: matching lists every lender, submitting needs the
--                    relationship; FR37(b))
--      data_sharing  no data-sharing grant in force naming the lender by id, by name, or its class in words (lender_class_words)
--      credit_pull   no credit-pull grant in force of the pull type the lender states for the product; with no type stated, staff
--                    enter it first (never a guess)
--      application   no application grant in force for this deal, lender and product (and issuer, for a card)
--      fee_terms     the deal will carry a client fee (not SBA, not a card, an agreement that does not bar extra fees) and no
--                    fee-terms grant is in force
--      sba_form_159  an SBA deal without its Form 159 date
--    Ruling FR36: no state-registration problem. The registrations register (Task 17) keeps its records; nothing here reads it.
--  * submissions is the send log: what went to which lender, when, by whom, with which documents, answers and consents. Members read
--    it; only the definers below write it (submission_package, submission_mark_sent, submission_set_status).
--  * submission_stips: what a lender asks for after a submission. Members write them (default grants).
--  * offers: members enter the lender's figures while an offer is unpublished; offer_publish publishes it behind the disclosure gate
--    (a lender disclosure on file, or a reason the state rules allow), adds it to the deal's newest open link, and freezes its figures
--    for every writer.
--  * document_requests gains its stip and offer foreign keys. A member may ask for a stip on a link of the stip's deal; an offer request
--    is made only by offer_publish. A data-sharing or application request may name its lender by id or name instead of a class or an
--    issuer (Task 18 carry); a list of lender ids is never empty.
-- Every definer checks access to the row's client before it reads anything else about the row, so another agency's real id and an id
-- that does not exist get the same answer (42501 "client not found"; Task 18 C1).

-- ---------------------------------------------------------------- words for the check

-- LENDER_CLASS_LABELS (src/lib/funding/authorizations.ts), the words a data-sharing consent names a kind of lender in; tests/unit/funding/
-- lenders.test.ts ties the two lists.
create function private.lender_class_words(p_class text) returns text
language sql immutable set search_path = ''
as $$
  select case p_class
    when 'mca' then 'Merchant cash advance providers'
    when 'revenue_based' then 'Revenue-based financing providers'
    when 'term' then 'Term loan lenders'
    when 'equipment' then 'Equipment finance lenders'
    when 'bank_sba' then 'Banks and SBA lenders'
    when 'card_issuer' then 'Card issuers'
    when 'personal' then 'Personal loan lenders'
    when 'marketplace' then 'Lending marketplaces (they pass your file to many lenders)'
  end;
$$;

-- The state_rules product kind (PRODUCTS, src/lib/funding/rules.ts) a funding product falls under, for the offer disclosure gate; null
-- where no commercial-financing rule applies (cards and personal products; personal-loan licensing is a counsel question). Counsel
-- notes, unchanged here: NY's products include lease while its exemptions list leases; LA is stored as sales_based.
create function private.product_kind(p_product text) returns text
language sql immutable set search_path = ''
as $$
  select case p_product
    when 'Merchant cash advance' then 'sales_based'
    when 'Revenue-based financing' then 'sales_based'
    when 'Line of credit' then 'open_end'
    when 'Term loan' then 'commercial_loan'
    when 'SBA' then 'commercial_loan'
    when 'Equipment' then 'commercial_loan'
  end;
$$;

revoke execute on function private.lender_class_words(text), private.product_kind(text) from public, anon, authenticated;

-- ---------------------------------------------------------------- tables

create table public.submissions (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  opportunity_id bigint not null,
  lender_id bigint not null,
  product text not null check (product = any (public.funding_product_options())),
  issuer text check (char_length(btrim(issuer)) between 1 and 120),
  channel text not null default 'portal' check (channel in ('portal', 'email', 'api', 'online_application')),
  status text not null default 'packaged'
    check (status in ('packaged', 'submitted', 'acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'declined', 'accepted', 'funded')),
  decline_code text check (decline_code in ('credit', 'cash_flow', 'time_in_business', 'industry', 'state', 'stacking', 'incomplete', 'other')),
  packaged_at timestamptz not null default now(),
  submitted_at timestamptz,
  submitted_by uuid, -- no foreign key: the record outlives the account
  decided_at timestamptz,
  follow_up_due_at timestamptz,
  follow_up_task_id bigint,
  document_ids bigint[] not null default '{}', -- the vault documents sent
  field_keys text[] not null default '{}', -- the answers given
  authorization_ids bigint[] not null, -- the grants package_check relied on
  stacking_ack_by uuid,
  stacking_ack_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint submissions_client_id_id_key unique (client_id, id),
  constraint submissions_client_deal_id_key unique (client_id, opportunity_id, id),
  constraint submissions_decline_check check ((status = 'declined') = (decline_code is not null)),
  constraint submissions_sent_check check (status = 'packaged' or submitted_at is not null),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade,
  -- no cascade: a lender with a send log is paused or offboarded, not deleted (FR39); a client delete takes both
  foreign key (client_id, lender_id) references public.lenders (client_id, id),
  foreign key (client_id, follow_up_task_id) references public.tasks (client_id, id) on delete set null (follow_up_task_id)
);
create index submissions_lender_idx on public.submissions (client_id, lender_id);
create index submissions_follow_up_task_idx on public.submissions (client_id, follow_up_task_id);

create table public.submission_stips (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  submission_id bigint not null,
  -- the client may read it on the link (Task 25)
  title text not null check (char_length(btrim(title)) between 1 and 200),
  requested_on date not null default current_date,
  due_on date,
  status text not null default 'requested' check (status in ('requested', 'asked_of_client', 'received', 'sent_to_lender', 'cleared')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint submission_stips_client_id_id_key unique (client_id, id),
  foreign key (client_id, submission_id) references public.submissions (client_id, id) on delete cascade
);
create index submission_stips_submission_idx on public.submission_stips (client_id, submission_id);

-- The lender's figures as stated: null is "not stated", never a market figure (spec §5.3, §5.6). basis_amount_cents is the lender's
-- basis for the state threshold, not the client's request. MAX_VALUE_CENTS as opportunities.value_cents.
create table public.offers (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  submission_id bigint not null,
  opportunity_id bigint not null,
  amount_cents bigint check (amount_cents between 0 and 100000000000),
  net_disbursed_cents bigint check (net_disbursed_cents between 0 and 100000000000),
  total_repayment_cents bigint check (total_repayment_cents between 0 and 100000000000),
  term_months int check (term_months between 0 and 1200),
  payment_cents bigint check (payment_cents between 0 and 100000000000),
  payment_frequency text check (char_length(payment_frequency) <= 60),
  fees_text text check (char_length(fees_text) <= 2000),
  prepayment_text text check (char_length(prepayment_text) <= 2000),
  personal_guarantee boolean,
  collateral_text text check (char_length(collateral_text) <= 2000),
  holdback_text text check (char_length(holdback_text) <= 2000),
  rate_text text check (char_length(rate_text) <= 2000), -- as stated
  expires_on date,
  basis_amount_cents bigint check (basis_amount_cents between 0 and 100000000000),
  disclosure_document_id bigint,
  disclosure_sent_at timestamptz,
  no_disclosure_reason text check (no_disclosure_reason in ('bank_financer', 'over_threshold', 'small_provider', 'no_state_rule')),
  published_at timestamptz,
  client_choice text check (client_choice in ('accepted', 'declined')),
  chosen_at timestamptz,
  chosen_user_agent text check (char_length(chosen_user_agent) <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint offers_client_id_id_key unique (client_id, id),
  constraint offers_published_check check (published_at is null or disclosure_sent_at is not null or no_disclosure_reason is not null),
  constraint offers_choice_check check ((client_choice is null) = (chosen_at is null) and (client_choice is null or published_at is not null)),
  -- the offer's deal is its submission's
  foreign key (client_id, opportunity_id, submission_id) references public.submissions (client_id, opportunity_id, id) on delete cascade,
  -- no action: the disclosure a client was shown is not deleted while its offer stands
  foreign key (client_id, disclosure_document_id) references public.vault_documents (client_id, id)
);
create index offers_submission_idx on public.offers (client_id, opportunity_id, submission_id);
create index offers_disclosure_document_idx on public.offers (client_id, disclosure_document_id);

create trigger set_updated_at before update on public.submissions for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.submission_stips for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.offers for each row execute function private.set_updated_at();

-- free text where an SSN or card number could be typed (Task 2's guard, CR020)
create trigger reject_sensitive_title before insert or update of title on public.submission_stips
  for each row execute function private.reject_sensitive('title');
create trigger reject_sensitive_fees_text before insert or update of fees_text on public.offers
  for each row execute function private.reject_sensitive('fees_text');
create trigger reject_sensitive_prepayment_text before insert or update of prepayment_text on public.offers
  for each row execute function private.reject_sensitive('prepayment_text');
create trigger reject_sensitive_collateral_text before insert or update of collateral_text on public.offers
  for each row execute function private.reject_sensitive('collateral_text');
create trigger reject_sensitive_holdback_text before insert or update of holdback_text on public.offers
  for each row execute function private.reject_sensitive('holdback_text');
create trigger reject_sensitive_rate_text before insert or update of rate_text on public.offers
  for each row execute function private.reject_sensitive('rate_text');

alter table public.submissions enable row level security;
alter table public.submission_stips enable row level security;
alter table public.offers enable row level security;

revoke all on public.submissions, public.submission_stips, public.offers from anon, authenticated, service_role;
grant select on public.submissions to authenticated;
grant select, insert, update, delete on public.submissions to service_role;
grant select, insert, update, delete on public.submission_stips to authenticated, service_role;
grant select, insert, update on public.offers to authenticated;
grant select, insert, update, delete on public.offers to service_role;

create policy submissions_select on public.submissions for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
-- No write policy and no write grant for authenticated: the definers below write it.

create policy submission_stips_select on public.submission_stips for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy submission_stips_insert on public.submission_stips for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy submission_stips_update on public.submission_stips for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy submission_stips_delete on public.submission_stips for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

create policy offers_select on public.offers for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy offers_insert on public.offers for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
-- a published offer is not the member's to change: it is not even matched
create policy offers_update on public.offers for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())) and published_at is null)
  with check (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- an offer's columns

-- Any writer: an offer keeps its client, submission and deal, and a published offer's figures never change. Members (role
-- authenticated; a definer keeps the request's role setting) write the figures only: the disclosure, publication and choice columns are
-- offer_publish's, which marks its own write (trifecta.offer_publish, a transaction-local setting no API role can set: set_config is in
-- pg_catalog, which PostgREST does not expose), and the client's choice is the link's (service role, Task 25). 42501 otherwise.
-- Security definer, owned by postgres, called only as a trigger (FC1).
create function private.offers_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := coalesce(current_setting('role', true) = 'authenticated', false);
  v_publishing boolean := coalesce(current_setting('trifecta.offer_publish', true), '') = new.id::text;
begin
  if tg_op = 'INSERT' then
    if v_member and num_nonnulls(new.disclosure_document_id, new.disclosure_sent_at, new.no_disclosure_reason, new.published_at,
                                 new.client_choice, new.chosen_at, new.chosen_user_agent) > 0 then
      raise exception 'An offer is published with offer_publish.' using errcode = '42501';
    end if;
    return new;
  end if;
  if (new.client_id, new.submission_id, new.opportunity_id) is distinct from (old.client_id, old.submission_id, old.opportunity_id)
     or (old.published_at is not null
         and (new.amount_cents, new.net_disbursed_cents, new.total_repayment_cents, new.term_months, new.payment_cents, new.payment_frequency,
              new.fees_text, new.prepayment_text, new.personal_guarantee, new.collateral_text, new.holdback_text, new.rate_text, new.expires_on,
              new.basis_amount_cents)
             is distinct from
             (old.amount_cents, old.net_disbursed_cents, old.total_repayment_cents, old.term_months, old.payment_cents, old.payment_frequency,
              old.fees_text, old.prepayment_text, old.personal_guarantee, old.collateral_text, old.holdback_text, old.rate_text, old.expires_on,
              old.basis_amount_cents))
     or (v_member and not v_publishing
         and (new.disclosure_document_id, new.disclosure_sent_at, new.no_disclosure_reason, new.published_at, new.client_choice, new.chosen_at,
              new.chosen_user_agent)
             is distinct from
             (old.disclosure_document_id, old.disclosure_sent_at, old.no_disclosure_reason, old.published_at, old.client_choice, old.chosen_at,
              old.chosen_user_agent)) then
    raise exception 'A published offer does not change, and an offer is published with offer_publish.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.offers_guard() from public, anon, authenticated, service_role;

create trigger offers_guard before insert or update on public.offers for each row execute function private.offers_guard();

-- ---------------------------------------------------------------- document_requests: stips, offers, recipients

alter table public.document_requests
  add constraint document_requests_stip_fkey foreign key (client_id, stip_id) references public.submission_stips (client_id, id) on delete cascade,
  add constraint document_requests_offer_fkey foreign key (client_id, offer_id) references public.offers (client_id, id) on delete cascade,
  -- a stip request may name its stip; an offer request always names its offer, and nothing else does
  add constraint document_requests_item_check check ((stip_id is null or kind = 'stip') and ((kind = 'offer') = (offer_id is not null)));
create index document_requests_stip_idx on public.document_requests (client_id, stip_id);
create index document_requests_offer_idx on public.document_requests (client_id, offer_id);

-- As 20261009211538_document_link_recipients.sql, plus (Task 18 carry): a data-sharing or application request may name its recipient by
-- lender id or lender name (a non-empty list) instead of a class or an issuer.
alter table public.document_requests drop constraint document_requests_scope_required_check;
alter table public.document_requests
  add constraint document_requests_scope_required_check check (
    authorization_kind is null
    or scope ?& public.authorization_scope_required(authorization_kind)
    or (authorization_kind in ('data_sharing', 'application')
        and (case when jsonb_typeof(scope -> 'lender_ids') = 'array' then jsonb_array_length(scope -> 'lender_ids') > 0 else false end
             or case when jsonb_typeof(scope -> 'lender_names') = 'array' then jsonb_array_length(scope -> 'lender_names') > 0 else false end)));

-- As 20261010020151_lenders.sql, plus: a list of lender ids is never empty (an empty one names no recipient).
create or replace function private.authorization_scope_valid(p_scope jsonb, p_client_id bigint) returns boolean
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
    -- Task 23: a recipient list names someone
    if jsonb_array_length(p_scope -> 'lender_ids') = 0 then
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

-- As 20261010022706_lenders_fixes.sql, except the member insert rule for stip_id and offer_id:
--  * a member may name a stip (on a stip request, document_requests_item_check) of a submission on the link's own deal, else 22023;
--  * an offer request is offer_publish's alone: it marks its insert (trifecta.offer_publish = the offer's id), else 42501.
-- Carry 7: the scope checks still run for every member insert, the requests a member's call to a definer makes included (a definer
-- keeps the request's role setting); offer_publish's request has an empty scope, which document_requests_scope_keys_check holds every
-- writer to for an offer.
create or replace function private.document_requests_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := current_setting('role') = 'authenticated';
begin
  if tg_op = 'INSERT' then
    if v_member and not (new.client_id = any (array(select private.accessible_client_ids()))) then
      raise exception 'new row violates row-level security policy for table "document_requests"' using errcode = '42501';
    end if;
    if v_member and (new.status <> 'needed'
                     or num_nonnulls(new.received_at, new.vault_document_id, new.authorization_id, new.reason) > 0
                     or (new.offer_id is not null
                         and coalesce(current_setting('trifecta.offer_publish', true), '') is distinct from new.offer_id::text)) then
      raise exception 'A request starts as needed.' using errcode = '42501';
    end if;
    if v_member and new.stip_id is not null
       and not exists (select 1
                       from public.submission_stips s
                       join public.submissions u on u.client_id = s.client_id and u.id = s.submission_id
                       join public.document_links l on l.client_id = new.client_id and l.id = new.link_id
                       where s.client_id = new.client_id and s.id = new.stip_id and u.opportunity_id = l.opportunity_id) then
      raise exception 'a stip is asked on a link of its deal' using errcode = '22023';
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

-- ---------------------------------------------------------------- package_check

-- What is missing before this deal goes to this lender for this product (and issuer, for a card), as
-- {"ok", "problems": [{"code", "message"}], "authorization_ids": [the grants in force it relied on, ascending]}. Each problem also adds
-- one open task on the deal, titled with its message, for the deal's owner (else the caller), unless one with that title is open; the
-- deal is locked first, so two checks at once add it once. The grants are the deal's contact's, in force (private.authorization_in_force,
-- ruling FR25), matched on their scope: an empty scope as '{}'. A grant naming lenders by id is matched on the ids only, so a name it
-- also carries (the name each id had) never matches another lender renamed to it since. 42501 "client not found" for a deal the caller
-- cannot reach or that does not exist; 22023 for a product that is not a funding product, or a lender that is not this client's.
create function public.package_check(p_opportunity_id bigint, p_lender_id bigint, p_product text, p_issuer text default null) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_contact_id bigint;
  v_owner uuid;
  v_custom jsonb;
  v_lender public.lenders;
  v_agreement boolean;
  v_bars_fee boolean;
  v_card boolean;
  v_sba boolean;
  v_pull text;
  v_match jsonb;
  v_id bigint;
  v_ids bigint[] := '{}';
  v_problems jsonb := '[]';
  v_message text;
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id); -- null (no such deal) is refused like a client out of reach
  select o.contact_id, o.owner_user_id, o.custom into v_contact_id, v_owner, v_custom
  from public.opportunities o where o.id = p_opportunity_id
  for update;
  if not coalesce(p_product = any (public.funding_product_options()), false) then
    raise exception 'product is not one of the funding products' using errcode = '22023';
  end if;
  select * into v_lender from public.lenders l where l.client_id = v_client_id and l.id = p_lender_id;
  if not found then
    raise exception 'lender not found' using errcode = '22023';
  end if;
  v_card := p_product in ('Business credit card', '0% card') or coalesce(v_custom -> 'card_product' = 'true'::jsonb, false);
  v_sba := p_product = 'SBA' or coalesce(v_custom -> 'sba_deal' = 'true'::jsonb, false);

  -- 0. lender (FR45): active, with an active agreement
  select count(*) > 0, coalesce(bool_and(a.extra_client_fee_allowed is false), false) into v_agreement, v_bars_fee
  from public.lender_agreements a
  where a.client_id = v_client_id and a.lender_id = v_lender.id and a.status = 'active';
  v_message := case
    when v_lender.status = 'paused' then format('%s is paused. Choose another lender or resume it.', v_lender.name)
    when v_lender.status = 'offboarded' then format('%s is offboarded.', v_lender.name)
    when v_lender.status in ('prospect', 'applying') then format('Sign an agreement with %s before submitting.', v_lender.name)
    when not v_agreement then format('Upload the signed agreement with %s before submitting.', v_lender.name)
  end;
  if v_message is not null then
    v_problems := v_problems || jsonb_build_object('code', 'lender', 'message', v_message);
  end if;

  -- 1. data_sharing: the lender by id, by name (a grant naming no ids), or its class in words
  v_id := coalesce(
    private.authorization_in_force(v_client_id, v_contact_id, 'data_sharing', jsonb_build_object('lender_ids', jsonb_build_array(v_lender.id))),
    (select a.id from public.authorizations a
     where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'data_sharing',
                                                 jsonb_build_object('lender_names', jsonb_build_array(v_lender.name)))
       and not (a.scope ? 'lender_ids')),
    private.authorization_in_force(v_client_id, v_contact_id, 'data_sharing',
                                   jsonb_build_object('lender_classes', jsonb_build_array(private.lender_class_words(v_lender.class)))));
  if v_id is null then
    v_problems := v_problems || jsonb_build_object('code', 'data_sharing', 'message',
      format('Get the client''s authorization to share their file with %s', v_lender.name));
  else
    v_ids := v_ids || v_id;
  end if;

  -- 2. credit_pull: the pull type the lender states for the product
  select c.pull_type into v_pull from public.lender_criteria c
  where c.client_id = v_client_id and c.lender_id = v_lender.id and c.product = p_product;
  if v_pull is null then
    v_problems := v_problems || jsonb_build_object('code', 'credit_pull', 'message',
      format('Enter %s''s credit pull type for %s first', v_lender.name, p_product));
  else
    v_id := private.authorization_in_force(v_client_id, v_contact_id, 'credit_pull', jsonb_build_object('pull_type', v_pull));
    if v_id is null then
      v_problems := v_problems || jsonb_build_object('code', 'credit_pull', 'message',
        format('Get the client''s %s credit pull authorization for %s', v_pull, v_lender.name));
    else
      v_ids := v_ids || v_id;
    end if;
  end if;

  -- 3. application: this deal, lender and product; a card's issuer too (one grant per issuer)
  v_match := jsonb_build_object('opportunity_id', p_opportunity_id, 'product', p_product)
             || case when v_card then jsonb_build_object('issuer', p_issuer) else '{}' end;
  v_id := coalesce(
    private.authorization_in_force(v_client_id, v_contact_id, 'application', v_match || jsonb_build_object('lender_ids', jsonb_build_array(v_lender.id))),
    (select a.id from public.authorizations a
     where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'application',
                                                 v_match || jsonb_build_object('lender_names', jsonb_build_array(v_lender.name)))
       and not (a.scope ? 'lender_ids')));
  if v_id is null then
    v_problems := v_problems || jsonb_build_object('code', 'application', 'message',
      format('Get the client''s application authorization for %s, %s', v_lender.name, p_product));
  else
    v_ids := v_ids || v_id;
  end if;

  -- 4. fee_terms: a client fee unless SBA, a card, or every active agreement bars extra fees (not stated does not bar)
  if not v_sba and not v_card and not v_bars_fee then
    v_id := private.authorization_in_force(v_client_id, v_contact_id, 'fee_terms', '{}'::jsonb);
    if v_id is null then
      v_problems := v_problems || jsonb_build_object('code', 'fee_terms', 'message', 'Get the client''s acceptance of the fee terms');
    else
      v_ids := v_ids || v_id;
    end if;
  end if;

  -- 5. sba_form_159 (ruling FR36: no state-registration problem comes before it)
  if v_sba and coalesce(btrim(v_custom ->> 'sba_form_159_done_on'), '') = '' then
    v_problems := v_problems || jsonb_build_object('code', 'sba_form_159', 'message',
      'Complete SBA Form 159: agent, payer, amounts, itemization over $2,500, SAM check');
  end if;

  for v_message in select p ->> 'message' from jsonb_array_elements(v_problems) p loop
    insert into public.tasks (client_id, contact_id, opportunity_id, title, assignee_user_id)
    select v_client_id, v_contact_id, p_opportunity_id, v_message, coalesce(v_owner, (select auth.uid()))
    where not exists (select 1 from public.tasks t
                      where t.client_id = v_client_id and t.opportunity_id = p_opportunity_id and t.title = v_message and t.done_at is null);
  end loop;

  return jsonb_build_object('ok', jsonb_array_length(v_problems) = 0, 'problems', v_problems,
    'authorization_ids', (select coalesce(jsonb_agg(distinct i order by i), '[]') from unnest(v_ids) i));
end;
$$;

-- ---------------------------------------------------------------- the send log

-- Packages a submission once the check passes (else CR022): a packaged row with the grants the check relied on. A stacking situation
-- (Task 20's rule, stackingWords in src/lib/funding/match.ts: the lender bans double funding, and the deal shows a position or another
-- lender's open submission) needs p_stacking_ack, recorded with who and when (else CR022). Returns the new row's id.
create function public.submission_package(p_opportunity_id bigint, p_lender_id bigint, p_product text, p_issuer text, p_channel text,
  p_stacking_ack boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_check jsonb;
  v_stacking boolean;
  v_id bigint;
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id);
  if coalesce(p_channel, '') not in ('portal', 'email', 'api', 'online_application') then
    raise exception 'a channel the lenders use' using errcode = '22023';
  end if;
  v_check := public.package_check(p_opportunity_id, p_lender_id, p_product, p_issuer); -- locks the deal
  if not (v_check -> 'ok')::boolean then
    raise exception 'The package check did not pass. Open the deal to see what is missing.' using errcode = 'CR022';
  end if;

  select coalesce(l.bans_double_funding, false)
         and (coalesce(case when jsonb_typeof(o.custom -> 'positions') = 'number' then (o.custom ->> 'positions')::numeric end, 0) > 0
              or exists (select 1 from public.submissions s
                         where s.client_id = o.client_id and s.opportunity_id = o.id and s.lender_id <> l.id
                           and s.status not in ('declined', 'funded')))
    into v_stacking
  from public.opportunities o
  join public.lenders l on l.client_id = o.client_id and l.id = p_lender_id
  where o.id = p_opportunity_id;
  if v_stacking and not coalesce(p_stacking_ack, false) then
    raise exception 'The package check did not pass. Open the deal to see what is missing.' using errcode = 'CR022';
  end if;

  insert into public.submissions (client_id, opportunity_id, lender_id, product, issuer, channel, authorization_ids, stacking_ack_by,
                                  stacking_ack_at)
  values (v_client_id, p_opportunity_id, p_lender_id, p_product, nullif(btrim(p_issuer), ''), p_channel,
          array(select e::bigint from jsonb_array_elements_text(v_check -> 'authorization_ids') e),
          case when v_stacking then (select auth.uid()) end, case when v_stacking then now() end)
  returning id into v_id;
  return v_id;
end;
$$;

-- Records a packaged submission as sent: now, by the caller, with exactly the documents (this client's stored vault files) and the answers
-- (field keys of 1 to 100 characters) used. Its follow-up is due the lender's stated turn time later, else NO_REPLY_BUSINESS_DAYS = 3
-- business days later at 17:00 in the client's time zone (as program_mark_submitted), in a task on the deal for its owner (else the
-- caller). The deal moves to its pipeline's Submitted stage (Applied, in personal funding) when it is at an earlier open stage; a deal
-- already past it, won or lost stays where it is. 22023 for a submission already sent, or a document or field key not as above.
create function public.submission_mark_sent(p_submission_id bigint, p_document_ids bigint[], p_field_keys text[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_sub public.submissions;
  v_lender public.lenders;
  v_tz text;
  v_due timestamptz;
  v_contact_id bigint;
  v_owner uuid;
  v_from_stage_id bigint;
  v_from_position int;
  v_from_kind text;
  v_to_stage_id bigint;
  v_to_position int;
  v_task_id bigint;
begin
  select s.client_id into v_client_id from public.submissions s where s.id = p_submission_id;
  perform private.require_client_access(v_client_id);
  select * into v_sub from public.submissions s where s.id = p_submission_id for update;
  if v_sub.status <> 'packaged' then
    raise exception 'This submission was already sent.' using errcode = '22023';
  end if;
  if p_document_ids is null or p_field_keys is null or cardinality(p_document_ids) > 100 or cardinality(p_field_keys) > 200
     or exists (select 1 from unnest(p_field_keys) k where k is null or char_length(btrim(k)) not between 1 and 100)
     or exists (select 1 from unnest(p_document_ids) i
                where not exists (select 1 from public.vault_documents d where d.client_id = v_client_id and d.id = i and d.status = 'stored')) then
    raise exception 'the documents are this client''s stored files, and each field key 1 to 100 characters' using errcode = '22023';
  end if;

  select * into v_lender from public.lenders l where l.client_id = v_client_id and l.id = v_sub.lender_id;
  select c.timezone into v_tz from public.clients c where c.id = v_client_id;
  v_due := case
    when v_lender.turn_time_hours is not null then now() + make_interval(hours => v_lender.turn_time_hours)
    else (private.add_business_days((now() at time zone v_tz)::date, 3) + time '17:00') at time zone v_tz -- NO_REPLY_BUSINESS_DAYS
  end;

  select o.contact_id, o.owner_user_id, o.stage_id, cur.position, cur.kind, s.id, s.position
    into v_contact_id, v_owner, v_from_stage_id, v_from_position, v_from_kind, v_to_stage_id, v_to_position
  from public.opportunities o
  join public.pipeline_stages cur on cur.pipeline_id = o.pipeline_id and cur.id = o.stage_id
  left join lateral (select st.id, st.position from public.pipeline_stages st
                     where st.pipeline_id = o.pipeline_id and st.key in ('submitted', 'applied')
                     order by st.key = 'submitted' desc
                     limit 1) s on true
  where o.client_id = v_client_id and o.id = v_sub.opportunity_id
  for update of o;

  insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
  values (v_client_id, v_contact_id, v_sub.opportunity_id, format('Follow up: %s, %s submission', v_lender.name, v_sub.product), v_due,
          coalesce(v_owner, (select auth.uid())))
  returning id into v_task_id;

  update public.submissions
  set status = 'submitted', submitted_at = now(), submitted_by = (select auth.uid()), document_ids = p_document_ids, field_keys = p_field_keys,
      follow_up_due_at = v_due, follow_up_task_id = v_task_id
  where id = p_submission_id;

  if v_to_stage_id is not null and v_from_kind = 'open' and v_from_position < v_to_position then
    update public.opportunities set stage_id = v_to_stage_id where id = v_sub.opportunity_id;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (v_client_id, v_contact_id, v_sub.opportunity_id, 'stage_change',
            jsonb_build_object('from_stage_id', v_from_stage_id, 'to_stage_id', v_to_stage_id), (select auth.uid()));
  end if;
end;
$$;

-- Records the lender's progress on a sent submission. A decline needs its reason code, and only a decline carries one; decided_at is the
-- first decision's time (an offer, a decline, an acceptance or the funding) and never moves after. 22023 for packaged or submitted (set
-- by the functions above), a submission not yet sent, or a code that does not fit.
create function public.submission_set_status(p_submission_id bigint, p_status text, p_decline_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_status text;
begin
  select s.client_id into v_client_id from public.submissions s where s.id = p_submission_id;
  perform private.require_client_access(v_client_id);
  select s.status into v_status from public.submissions s where s.id = p_submission_id for update;
  if coalesce(p_status, '') not in ('acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'declined', 'accepted', 'funded')
     or (p_status = 'declined') <> (p_decline_code is not null)
     or coalesce(p_decline_code, 'other') not in ('credit', 'cash_flow', 'time_in_business', 'industry', 'state', 'stacking', 'incomplete', 'other') then
    raise exception 'Choose a status after sending; a decline needs its reason code.' using errcode = '22023';
  end if;
  if v_status = 'packaged' then
    raise exception 'Mark the submission sent first.' using errcode = '22023';
  end if;
  update public.submissions s
  set status = p_status, decline_code = p_decline_code,
      decided_at = case when p_status in ('offer', 'declined', 'accepted', 'funded') then coalesce(s.decided_at, now()) else s.decided_at end
  where s.id = p_submission_id;
end;
$$;

-- ---------------------------------------------------------------- the disclosure gate

-- Publishes an offer for the client: with the lender's disclosure (a stored vault document of class lender_disclosure on the offer's deal;
-- disclosure_sent_at is now), or with the reason none is needed. The state rule is the client's agency's rule for the deal's state
-- covering the product's kind (private.product_kind):
--  * over_threshold: only for an offer whose lender basis (basis_amount_cents, never the client's request; spec §5.6) is over the rule's
--    cap; an offer within the cap (at it, when the cap is inclusive), a rule with no cap, no rule, or no stated basis is refused (CR023);
--  * no_state_rule: refused when a rule covers the product in the deal's state, or the deal has no state while the product has a kind;
--  * bank_financer, small_provider: staff's statement, recorded as given.
-- Neither a disclosure nor a reason, or a document that is not the deal's stored lender disclosure: CR023. Both, an unknown reason, or an
-- offer already published: 22023. Then the offer is a request (kind offer, no scope) on the deal's newest open link, if there is one
-- (22023 when that link already asks for 50 items, LINK_MAX_ITEMS).
create function public.offer_publish(p_offer_id bigint, p_disclosure_document_id bigint, p_no_disclosure_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_offer public.offers;
  v_kind text;
  v_state text;
  v_rule public.state_rules;
  v_link_id bigint;
  v_position int;
begin
  select o.client_id into v_client_id from public.offers o where o.id = p_offer_id;
  perform private.require_client_access(v_client_id);
  select * into v_offer from public.offers o where o.id = p_offer_id for update;
  if v_offer.published_at is not null then
    raise exception 'This offer is already published.' using errcode = '22023';
  end if;
  if p_disclosure_document_id is not null and p_no_disclosure_reason is not null
     or p_no_disclosure_reason not in ('bank_financer', 'over_threshold', 'small_provider', 'no_state_rule') then
    raise exception 'a disclosure or a reason it is not needed, not both' using errcode = '22023';
  end if;

  select private.product_kind(s.product), o.custom ->> 'state' into v_kind, v_state
  from public.submissions s
  join public.opportunities o on o.client_id = s.client_id and o.id = s.opportunity_id
  where s.client_id = v_client_id and s.id = v_offer.submission_id;
  select r.* into v_rule
  from public.state_rules r
  join public.clients c on c.agency_id = r.agency_id
  where c.id = v_client_id and v_kind is not null and r.state = v_state and r.products @> array[v_kind];

  if p_disclosure_document_id is null and p_no_disclosure_reason is null
     or (p_disclosure_document_id is not null
         and not exists (select 1 from public.vault_documents d
                         where d.client_id = v_client_id and d.id = p_disclosure_document_id and d.class = 'lender_disclosure'
                           and d.status = 'stored' and d.opportunity_id = v_offer.opportunity_id))
     or (p_no_disclosure_reason = 'over_threshold'
         and (v_rule.id is null or v_rule.max_amount_cents is null or v_offer.basis_amount_cents is null
              or v_offer.basis_amount_cents < v_rule.max_amount_cents
              or (v_offer.basis_amount_cents = v_rule.max_amount_cents and v_rule.max_inclusive)))
     or (p_no_disclosure_reason = 'no_state_rule' and v_kind is not null and (v_state is null or v_rule.id is not null)) then
    raise exception 'Attach the lender''s disclosure, or choose why none is needed, before the client sees this offer.' using errcode = 'CR023';
  end if;

  perform set_config('trifecta.offer_publish', p_offer_id::text, true);
  update public.offers
  set disclosure_document_id = p_disclosure_document_id, disclosure_sent_at = case when p_disclosure_document_id is not null then now() end,
      no_disclosure_reason = p_no_disclosure_reason, published_at = now()
  where id = p_offer_id;

  select l.id into v_link_id
  from public.document_links l
  where l.client_id = v_client_id and l.opportunity_id = v_offer.opportunity_id and l.revoked_at is null and l.expires_at > now()
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if found then
    select coalesce(max(r.position), 0) + 1 into v_position from public.document_requests r where r.client_id = v_client_id and r.link_id = v_link_id;
    if v_position > 50 then -- LINK_MAX_ITEMS
      raise exception 'This link already asks for 50 items. Make a new link for the offer.' using errcode = '22023';
    end if;
    insert into public.document_requests (client_id, link_id, kind, position, offer_id) values (v_client_id, v_link_id, 'offer', v_position, p_offer_id);
  end if;
  perform set_config('trifecta.offer_publish', '', true);
end;
$$;

revoke execute on function public.package_check(bigint, bigint, text, text),
  public.submission_package(bigint, bigint, text, text, text, boolean), public.submission_mark_sent(bigint, bigint[], text[]),
  public.submission_set_status(bigint, text, text), public.offer_publish(bigint, bigint, text) from public, anon;
grant execute on function public.package_check(bigint, bigint, text, text),
  public.submission_package(bigint, bigint, text, text, text, boolean), public.submission_mark_sent(bigint, bigint[], text[]),
  public.submission_set_status(bigint, text, text), public.offer_publish(bigint, bigint, text) to authenticated;
