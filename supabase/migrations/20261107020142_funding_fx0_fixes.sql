-- Task FX-0, funding compliance and bug fixes (rulings EN633, EN640, EN641, EN642; the funding inventory §5). Earlier migrations stay as
-- committed; each changed function is a create or replace from its newest body, keeping its signature, security mode, volatility and
-- search_path, with its revokes and grants restated.
--  * C397, C398, Renan 2026-11-06 ("we decide per client what to charge them for all loans"): no fee percent is automatic any more.
--    Staff with the money power (FR59) name the fee in the fee consent before it is sent: an amount (fee_cents), or a rate (fee_bp) with
--    what it applies to (fee_basis: the amount funded or the net disbursed). Mark funded makes the fee line from the newest fee consent in
--    force for the deal's contact, and from nothing else: no consent naming a fee, no line (fee reason no_fee_agreed). A rate typed at
--    Mark funded, a rate changed on the fee line and a fee invoice for another amount are refused with CR039. Fees are billed only after
--    funding: the fee line, and so its invoice, exists only once the deal is marked funded (Florida, Georgia and Kansas ban advance fees).
--    client_fee_defaults and client_fee_default_set stay as committed; nothing reads the default any more.
--  * EN642 (Renan: "lets just leave it out for now since the lender will send it"): the lender disclosure gate goes. An offer reaches the
--    client's link with no disclosure and no reason; staff may still attach the lender's disclosure, which the client opens first (FR48).
--  * The two no-disclosure reasons staff's word alone passed (inventory §5 item 2), now optional records: "bank financer" needs the
--    submission's lender recorded as a bank (lenders.class bank_sba, the evidence the CRM keeps); "small provider" is refused, as nothing in
--    the CRM shows a lender's yearly transactions. The state-rule reasons are checked as before (EN641 dropped C395 and C396).
--  * Inventory §5 item 15: a client's upload closes the deal's checklist task it was asked for (the link panel's document rows are the
--    checklist's "Collect ..." titles, src/lib/vault/files.ts checklistRequests); a title staff changed closes nothing.

-- ---------------------------------------------------------------- C397: the fee consent names the fee

-- As 20261010065452_credit_pull_recipients.sql, plus the fee keys for fee_terms. src/lib/funding/authorizations.ts keeps the copy
-- (AUTH_SCOPE_KEYS), tied by tests/integration/document-link.test.ts. The table check that reads it needs no re-check: the list only grew.
create or replace function public.authorization_scope_keys(p_kind text) returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select case p_kind
    when 'data_sharing' then array['data_classes', 'lender_classes', 'lender_ids', 'lender_names']
    when 'credit_pull' then array['lender_ids', 'lender_names', 'pull_type']
    when 'application' then array['attested', 'issuer', 'lender_ids', 'lender_names', 'product']
    when 'fee_terms' then array['fee_basis', 'fee_bp', 'fee_cents']
    when 'share_summary' then array['reports', 'target_client_id', 'target_name']
    else array[]::text[]
  end;
$$;

revoke execute on function public.authorization_scope_keys(text) from public, anon;
grant execute on function public.authorization_scope_keys(text) to authenticated, service_role;

-- As 20261010053620_submissions.sql, plus the fee keys: an amount in whole cents (0 to MAX_VALUE_CENTS), or a rate in whole basis points
-- (0 to 50%, deal_fees' range) with what it applies to; one of the two.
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
  -- FX-0 (C397): the fee the client agrees to
  if p_scope ? 'fee_cents' and not coalesce(jsonb_typeof(p_scope -> 'fee_cents') = 'number' and (p_scope ->> 'fee_cents') ~ '^(0|[1-9][0-9]{0,11})$'
                                            and (p_scope ->> 'fee_cents')::bigint <= 100000000000, false) then
    return false;
  end if;
  if p_scope ? 'fee_bp' and not coalesce(jsonb_typeof(p_scope -> 'fee_bp') = 'number' and (p_scope ->> 'fee_bp') ~ '^(0|[1-9][0-9]{0,3})$'
                                         and (p_scope ->> 'fee_bp')::int <= 5000, false) then
    return false;
  end if;
  if p_scope ? 'fee_basis' and (p_scope -> 'fee_basis') not in ('"funded_amount"'::jsonb, '"net_disbursed"'::jsonb) then
    return false;
  end if;
  if (p_scope ? 'fee_bp') <> (p_scope ? 'fee_basis') or (p_scope ? 'fee_cents' and p_scope ? 'fee_bp') then
    return false;
  end if;
  return true;
end;
$$;

revoke execute on function private.authorization_scope_valid(jsonb, bigint) from public, anon, authenticated, service_role;


-- As 20261010053620_submissions.sql, plus (FX-0, FR59): a member's fee consent names the fee, and only a holder of the money power (owners,
-- admins, staff with the money grant) asks for one (CR007).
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
    if v_member and new.authorization_kind = 'fee_terms' then
      if not (new.scope ? 'fee_cents' or new.scope ? 'fee_bp') then
        raise exception 'a fee consent names the fee' using errcode = '22023';
      end if;
      if not (new.client_id in (select private.money_client_ids())) then
        raise exception 'Only owners, admins and staff with money access set the client''s fee.' using errcode = 'CR007';
      end if;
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

-- ---------------------------------------------------------------- C397, C398: the fee line is the agreed fee

-- A fee line is an amount (fixed_cents), or a rate (rate_bp) of its base, and names the consent it rests on. base_cents is the amount
-- funded or the net disbursed, as basis says (every line made before FX-0: the net disbursed, on no consent). rate_bp has no default: no
-- percent is automatic.
alter table public.deal_fees
  add column basis text not null default 'net_disbursed' check (basis in ('funded_amount', 'net_disbursed')),
  add column fixed_cents bigint check (fixed_cents between 0 and 100000000000),
  add column authorization_id bigint,
  alter column rate_bp drop default,
  alter column rate_bp drop not null;
alter table public.deal_fees alter column amount_cents set expression as (coalesce(fixed_cents, (base_cents * rate_bp + 5000) / 10000));
alter table public.deal_fees
  add constraint deal_fees_terms_check check ((fixed_cents is null) = (rate_bp is not null)),
  add constraint deal_fees_authorization_fkey foreign key (client_id, authorization_id) references public.authorizations (client_id, id)
    on delete set null (authorization_id);
create index deal_fees_authorization_idx on public.deal_fees (client_id, authorization_id);
comment on column public.deal_fees.authorization_id is 'The fee consent this line is the agreed fee of (deal_mark_funded, FX-0).';

-- the fee's terms are audited with the line (as 20261010103427_funding_money_fixes.sql, plus fixed_cents, basis and authorization_id)
drop trigger audit_money on public.deal_fees;
create trigger audit_money after insert or update on public.deal_fees
  for each row execute function private.audit_money('rate_bp', 'base_cents', 'fixed_cents', 'basis', 'authorization_id', 'status', 'paid_cents', '~invoice_ref');

-- no_fee_agreed: no fee consent in force names a fee
alter table public.commissions drop constraint commissions_fee_reason_check;
alter table public.commissions add constraint commissions_fee_reason_check
  check (fee_reason in ('never_submitted', 'sba', 'card_product', 'lender_bars_fee', 'no_fee_agreed'));

-- As 20261011025921_plans_final_fixes.sql, except the fee line: it is the fee named in the newest fee consent in force for the deal's
-- contact (an amount, or a rate of the base it names), never the client's default or 10%; none names a fee, no line (no_fee_agreed). A
-- rate given by a money holder must be the agreed one (CR039).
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

  -- already marked: only the same lender and figures. With the hub the commission row marks it; without it, the deal won or its fee line.
  if v_hub then
    select m.lender_id, m.fee_reason into v_marked_lender, v_marked_reason
    from public.commissions m where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id;
    v_marked := found;
  else
    v_marked := v_deal.status = 'won'
                or exists (select 1 from public.deal_fees f where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id);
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
    -- any position); the position is the deal's existing positions plus one, when they are on file
    v_position := case when jsonb_typeof(v_deal.custom -> 'positions') = 'number' then (v_deal.custom ->> 'positions')::numeric::int + 1 end;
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

  -- the fee line: the agreed amount, or the agreed rate of the base it names
  if v_reason is null then
    insert into public.deal_fees (client_id, opportunity_id, base_cents, rate_bp, basis, fixed_cents, authorization_id)
    values (v_client_id, p_opportunity_id, case when v_fee ->> 'fee_basis' = 'funded_amount' then p_funded_cents else p_net_disbursed_cents end,
            (v_fee ->> 'fee_bp')::int, coalesce(v_fee ->> 'fee_basis', 'net_disbursed'), (v_fee ->> 'fee_cents')::bigint, v_fee_id)
    on conflict (client_id, opportunity_id) do nothing;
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

  return jsonb_build_object('fee', coalesce(v_reason, 'created'),
                            'commission', case when not v_hub then 'off' when v_expected is null then 'not_stated' else 'created' end);
end;
$$;

revoke execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) from public, anon;
grant execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) to authenticated;

-- As 20261010094949_funding_money.sql, except the rate: the fee line keeps the agreed fee, so a rate other than the line's own is refused
-- (CR039); a null rate leaves it as it is. The status, invoice and payment fields change as before.
create or replace function public.fee_update(p_fee_id bigint, p_rate_bp int, p_status text, p_invoice_ref text, p_invoiced_on date, p_paid_on date,
  p_paid_cents bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_rate_bp int;
begin
  select f.client_id into v_client_id from public.deal_fees f where f.id = p_fee_id;
  perform private.require_money(v_client_id);
  select f.rate_bp into v_rate_bp from public.deal_fees f where f.id = p_fee_id for update;
  if p_rate_bp is not null and p_rate_bp is distinct from v_rate_bp then
    raise exception 'This is not the fee the client agreed to. Their fee consent names the fee; ask for a new one to change it.' using errcode = 'CR039';
  end if;
  if p_status is null or p_status not in ('to_invoice', 'invoiced', 'paid', 'void') then
    raise exception 'Choose a status.' using errcode = '22023';
  end if;
  if p_paid_cents is not null and (p_paid_on is null or p_paid_cents not between 0 and 100000000000) then
    raise exception 'Enter the day the fee was paid with the amount paid.' using errcode = '22023';
  end if;
  update public.deal_fees f
  set status = p_status, invoice_ref = nullif(btrim(p_invoice_ref), ''), invoiced_on = p_invoiced_on, paid_on = p_paid_on, paid_cents = p_paid_cents
  where f.id = p_fee_id;
end;
$$;

revoke execute on function public.fee_update(bigint, int, text, text, date, date, bigint) from public, anon;
grant execute on function public.fee_update(bigint, int, text, text, date, date, bigint) to authenticated;

-- A fee's invoice bills the fee line's amount, the agreed fee, whoever writes it (fee_invoice makes it so; an edit of its draft, a copy
-- or a direct write must keep it). Security definer, owned by postgres, called only as a trigger.
create function private.fee_invoice_matches_fee() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.total_cents is distinct from (select f.amount_cents from public.deal_fees f where f.client_id = new.client_id and f.id = new.deal_fee_id) then
    raise exception 'A fee''s invoice bills the fee the client agreed to, no more and no less.' using errcode = 'CR039';
  end if;
  return new;
end;
$$;
revoke execute on function private.fee_invoice_matches_fee() from public, anon, authenticated, service_role;

-- named to run after invoices_money_guard and invoices_plan_guard, whose own refusals come first; an estimate never names a fee
-- (invoices_estimate_shape)
create trigger invoices_total_is_fee before insert or update of total_cents, deal_fee_id on public.invoices
  for each row when (new.deal_fee_id is not null and new.kind = 'invoice') execute function private.fee_invoice_matches_fee();

-- ---------------------------------------------------------------- the disclosure (EN642) and the two reasons

-- a published offer needs no disclosure and no reason (the columns stay)
alter table public.offers drop constraint offers_published_check;

-- As 20261013182135_link_tokens_2.sql, except:
--  * EN642 (Renan: "lets just leave it out for now since the lender will send it"): an offer is published with no disclosure and no
--    reason; the lender sends its disclosure to the client itself. A disclosure staff attach is still a stored lender disclosure of the
--    offer's deal, and a reason given must still hold (CR023);
--  * "bank_financer" holds only for a lender recorded as a bank (lenders.class bank_sba); "small_provider" never does, as the CRM keeps
--    nothing that shows a lender's yearly transactions.
create or replace function public.offer_publish(p_offer_id bigint, p_disclosure_document_id bigint, p_no_disclosure_reason text,
  p_expires_at timestamptz default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_offer public.offers;
  v_status text;
  v_kind text;
  v_state text;
  v_contact_id bigint;
  v_lender_class text;
  v_rule public.state_rules;
  v_link_id bigint;
  v_made boolean := false;
  v_position int;
begin
  select o.client_id into v_client_id from public.offers o where o.id = p_offer_id;
  perform private.require_client_access(v_client_id);
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4; PL1c): PL001 when the plan lacks it
  select * into v_offer from public.offers o where o.id = p_offer_id for update;
  if v_offer.published_at is not null then
    raise exception 'This offer is already published.' using errcode = '22023';
  end if;
  if p_disclosure_document_id is not null and p_no_disclosure_reason is not null
     or p_no_disclosure_reason not in ('bank_financer', 'over_threshold', 'small_provider', 'no_state_rule') then
    raise exception 'a disclosure or a reason it is not needed, not both' using errcode = '22023';
  end if;

  select s.status, private.product_kind(s.product), o.custom ->> 'state', o.contact_id, l.class
  into v_status, v_kind, v_state, v_contact_id, v_lender_class
  from public.submissions s
  join public.opportunities o on o.client_id = s.client_id and o.id = s.opportunity_id
  join public.lenders l on l.client_id = s.client_id and l.id = s.lender_id
  where s.client_id = v_client_id and s.id = v_offer.submission_id;
  if v_status in ('declined', 'withdrawn') then
    raise exception 'This submission was declined or withdrawn: nothing more of it goes to the client.' using errcode = '22023';
  end if;
  select r.* into v_rule
  from public.state_rules r
  join public.clients c on c.agency_id = r.agency_id
  where c.id = v_client_id and v_kind is not null and r.state = v_state and r.products @> array[v_kind];

  if (p_disclosure_document_id is not null
         and not exists (select 1 from public.vault_documents d
                         where d.client_id = v_client_id and d.id = p_disclosure_document_id and d.class = 'lender_disclosure'
                           and d.status = 'stored' and d.opportunity_id = v_offer.opportunity_id))
     or (p_no_disclosure_reason = 'over_threshold'
         and (v_rule.id is null or v_rule.max_amount_cents is null or v_offer.basis_amount_cents is null
              or v_offer.basis_amount_cents < v_rule.max_amount_cents
              or (v_offer.basis_amount_cents = v_rule.max_amount_cents and v_rule.max_inclusive)))
     or (p_no_disclosure_reason = 'no_state_rule' and v_kind is not null and (v_state is null or v_rule.id is not null))
     or p_no_disclosure_reason = 'small_provider'
     or (p_no_disclosure_reason = 'bank_financer' and v_lender_class is distinct from 'bank_sba') then
    raise exception 'This disclosure or reason does not fit this offer. Choose another, or leave both blank.' using errcode = 'CR023';
  end if;

  -- M3: one link per deal, whoever publishes or asks at the same moment
  perform 1 from public.opportunities o where o.client_id = v_client_id and o.id = v_offer.opportunity_id for update;
  select l.id into v_link_id
  from public.document_links l
  where l.client_id = v_client_id and l.opportunity_id = v_offer.opportunity_id and l.contact_id = v_contact_id
    and l.revoked_at is null and l.expires_at > now()
    -- EN154: a link the server issued, or one made in the last minute whose issue is on its way (M3: calls at once share it)
    and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link_id is null and p_expires_at is not null then
    if v_contact_id is null then
      raise exception 'Add a contact to this deal first: the client sees the offer on a link.' using errcode = '22023';
    end if;
    if not coalesce(p_expires_at > now(), false) then
      raise exception 'a link expires in the future' using errcode = '22023';
    end if;
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_client_id, v_contact_id, v_offer.opportunity_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), p_expires_at, (select auth.uid()))
    returning id into v_link_id;
    v_made := true;
  end if;

  perform set_config('trifecta.offer_publish', p_offer_id::text, true);
  update public.offers
  set disclosure_document_id = p_disclosure_document_id, disclosure_sent_at = case when p_disclosure_document_id is not null then now() end,
      no_disclosure_reason = p_no_disclosure_reason, published_at = now()
  where id = p_offer_id;

  if v_link_id is not null then
    select coalesce(max(r.position), 0) + 1 into v_position from public.document_requests r where r.client_id = v_client_id and r.link_id = v_link_id;
    if v_position > 50 then -- LINK_MAX_ITEMS
      raise exception 'This link already asks for 50 items. Make a new link for the offer.' using errcode = '22023';
    end if;
    insert into public.document_requests (client_id, link_id, kind, position, offer_id) values (v_client_id, v_link_id, 'offer', v_position, p_offer_id);
  end if;
  perform set_config('trifecta.offer_publish', '', true);
  return case when v_made then v_link_id end;
end;
$$;

revoke execute on function public.offer_publish(bigint, bigint, text, timestamptz) from public, anon;
grant execute on function public.offer_publish(bigint, bigint, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------- inventory §5 item 15: an upload closes its checklist task

-- After a document request is received (the client's file is in), the open checklist task of the link's deal it was asked for is done:
-- the one whose title is the request's in checklistRequests' form, "Collect <what>" or "<condition>: collect <what>", in any case. A
-- request staff retitled matches nothing, and a link with no deal closes nothing. Security definer, owned by postgres, called only as a
-- trigger.
create function private.checklist_task_received() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.tasks t
  set done_at = now()
  from public.document_links l
  where l.client_id = new.client_id and l.id = new.link_id
    and t.client_id = l.client_id and t.opportunity_id = l.opportunity_id and t.checklist_stage_id is not null and t.done_at is null
    and lower(t.title) in (lower('Collect ' || new.title),
                           case when position(': ' in new.title) > 0 then lower(regexp_replace(new.title, '^(.+?): ', '\1: collect ')) end);
  return null;
end;
$$;
revoke execute on function private.checklist_task_received() from public, anon, authenticated, service_role;

create trigger checklist_task_received after update of status on public.document_requests
  for each row when (new.kind = 'document' and new.status = 'received' and old.status is distinct from new.status)
  execute function private.checklist_task_received();
