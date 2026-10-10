-- Funding & Credit pack Task 36 (base f6cb19c; rulings FR58, FR59, FR60; final re-review Minor). Earlier migrations stay as committed; each
-- changed function below is re-created from its newest body, keeping its security mode and search_path, with its revokes and grants restated.
--  * FR59: a default client fee per funding client. client_fee_defaults follows the money rule: members holding the money power read it
--    (private.money_client_ids); only client_fee_default_set writes it, for owners and admins (CR007 for staff, MFA through
--    require_client_admin and require_money), 0 to 5000 basis points on a funding client; private.audit_money writes every change
--    (money.client_fee_defaults.insert / update, the rate before and after, FR4). deal_mark_funded takes an optional p_fee_bp, the same range,
--    from money holders only (42501 "client not found" for anyone else, as require_money answers); the fee line is made at p_fee_bp, else at
--    the client's default, else at DEFAULT_FEE_BP (1000). Which deals get a fee line is unchanged.
--  * FR60: clients.pack_key is frozen once it is 'funding' or 'credit-repair' (CR035), for every role, the service role included: Mark
--    funded stays the only way a funding deal is won, so no API call may lift CR024 by moving the client off the pack. apply_pack still
--    gives a client its first pack and re-applies the same one. Switching a client off one of those packs takes a migration.
--  * Task 36 item 6: offer_publish and stip_ask_client use only a live link of the deal's current contact. After a deal's contact
--    changes, the old contact's link gets nothing more of the deal; a new link is made for the current contact (the caller's token).
--  * FR58: vault_access_page, one page of a client's vault access log, newest first, with each item's class (or value kind) and its number
--    among the client's items of that class, never a file name, a path or a value. Security invoker: the log's own policy decides who reads
--    it (owners and admins).

-- ---------------------------------------------------------------- FR59: the default client fee

create table public.client_fee_defaults (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  fee_bp int not null check (fee_bp between 0 and 5000), -- 0% to 50%, as deal_fees.rate_bp
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_fee_defaults_client_id_key unique (client_id)
);

create trigger set_updated_at before update on public.client_fee_defaults for each row execute function private.set_updated_at();
create trigger audit_money after insert or update or delete on public.client_fee_defaults
  for each row execute function private.audit_money('fee_bp');

alter table public.client_fee_defaults enable row level security;
revoke all on public.client_fee_defaults from anon, authenticated, service_role;
grant select on public.client_fee_defaults to authenticated;
grant select, insert, update, delete on public.client_fee_defaults to service_role;
create policy client_fee_defaults_select on public.client_fee_defaults for select to authenticated
  using (client_id = any (array(select private.money_client_ids())));
-- No write policy and no write grant for authenticated: client_fee_default_set (security definer) writes it.

-- Sets the client's default fee rate, in basis points. Saving the rate on file changes nothing and writes no audit row.
create function public.client_fee_default_set(p_client_id bigint, p_fee_bp int) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_money(p_client_id);
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.pack_key = 'funding') then
    raise exception 'The default client fee is for funding clients.' using errcode = '22023';
  end if;
  if p_fee_bp is null or p_fee_bp not between 0 and 5000 then
    raise exception 'Enter a client fee from 0 to 50 percent.' using errcode = '22023';
  end if;
  insert into public.client_fee_defaults as f (client_id, fee_bp) values (p_client_id, p_fee_bp)
  on conflict (client_id) do update set fee_bp = excluded.fee_bp where f.fee_bp is distinct from excluded.fee_bp;
end;
$$;

revoke execute on function public.client_fee_default_set(bigint, int) from public, anon;
grant execute on function public.client_fee_default_set(bigint, int) to authenticated;

-- ---------------------------------------------------------------- FR59: Mark funded at a chosen rate

-- As 20261010164225_funding_pack_scope.sql, plus p_fee_bp: checked after the pipeline, and the fee line's rate. A new argument is a new
-- signature, so the old one goes (a five-argument call still works: p_fee_bp defaults to null).
drop function public.deal_mark_funded(bigint, bigint, date, bigint, bigint);

create function public.deal_mark_funded(p_opportunity_id bigint, p_lender_id bigint, p_funded_on date, p_funded_cents bigint,
  p_net_disbursed_cents bigint, p_fee_bp int default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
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
  v_position int;
  v_reason text;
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

  -- already marked: only the same lender and figures
  select m.lender_id, m.fee_reason into v_marked_lender, v_marked_reason
  from public.commissions m where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id;
  v_marked := found;
  if (v_deal.status = 'won' or v_marked)
     and (not v_marked or v_marked_lender is distinct from p_lender_id
          or v_deal.custom ->> 'funded_on' is distinct from to_char(p_funded_on, 'YYYY-MM-DD')
          or v_deal.custom -> 'funded_amount' is distinct from to_jsonb(p_funded_cents)
          or v_deal.custom -> 'net_disbursed' is distinct from to_jsonb(p_net_disbursed_cents)) then
    raise exception 'This deal is already marked funded with other figures.' using errcode = '22023';
  end if;

  -- the facts of the fee rule
  v_submitted := exists (select 1 from public.submissions s where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id);
  select s.id, s.status, s.product into v_submission_id, v_submission_status, v_product
  from public.submissions s
  where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id and s.lender_id = p_lender_id and s.status in ('accepted', 'funded')
  order by s.status = 'accepted' desc, s.id desc
  limit 1
  for update;
  v_product := coalesce(v_product, v_deal.custom ->> 'product');
  v_reason := case
    when not v_submitted then 'never_submitted'
    when v_product = 'SBA' or coalesce(v_deal.custom -> 'sba_deal' = 'true'::jsonb, false) then 'sba'
    when v_product in ('Business credit card', '0% card') or coalesce(v_deal.custom -> 'card_product' = 'true'::jsonb, false) then 'card_product'
    when (select coalesce(bool_and(a.extra_client_fee_allowed is false), false) from public.lender_agreements a
          where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active') then 'lender_bars_fee'
  end;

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
  select l.name into v_lender_name from public.lenders l where l.client_id = v_client_id and l.id = p_lender_id;
  if not found then
    raise exception 'lender not found' using errcode = '22023';
  end if;
  if v_submitted and v_submission_id is null then
    raise exception 'Record the lender''s acceptance first: the client chose the offer, and the submission is marked accepted.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.client_id = v_client_id and d.opportunity_id = p_opportunity_id and d.class = 'funding_confirmation' and d.status = 'stored') then
    raise exception 'Save the lender''s funding confirmation in the vault first.' using errcode = 'CR025';
  end if;
  if v_funded_stage_id is null then
    raise exception 'This pipeline has no Funded stage.' using errcode = '22023';
  end if;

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

  -- the fee line, at the rate given, else the client's default, else 10%
  if v_reason is null then
    insert into public.deal_fees (client_id, opportunity_id, base_cents, rate_bp)
    values (v_client_id, p_opportunity_id, p_net_disbursed_cents,
            coalesce(p_fee_bp, (select f.fee_bp from public.client_fee_defaults f where f.client_id = v_client_id), 1000)) -- DEFAULT_FEE_BP
    on conflict (client_id, opportunity_id) do nothing;
  end if;

  -- the commission, with the no-fee reason (null: the fee line above) and its late-payout and clawback tasks
  insert into public.commissions (client_id, opportunity_id, lender_id, fee_reason, rule_id, rate_bp, basis, expected_cents, due_on, late_on,
    late_task_id, clawback_ends_on, clawback_task_id)
  values (v_client_id, p_opportunity_id, p_lender_id, v_reason, v_rule.id, v_rule.rate_bp, v_rule.basis, v_expected, v_due, v_late,
          case when v_late is not null
               then private.deal_task(v_client_id, p_opportunity_id, format('Check the commission from %s arrived', v_lender_name), v_late) end,
          v_clawback_ends,
          case when v_clawback_ends is not null
               then private.deal_task(v_client_id, p_opportunity_id, format('Clawback window ends for %s', v_deal.name), v_clawback_ends) end)
  on conflict (client_id, opportunity_id) do nothing;

  -- the renewal check
  if v_renewal is not null then
    perform private.deal_task(v_client_id, p_opportunity_id, format('Check renewal for %s', v_deal.name), v_renewal);
  else
    perform private.deal_task(v_client_id, p_opportunity_id, format('Set the renewal check date for %s', v_deal.name), (now() at time zone v_tz)::date);
  end if;

  return jsonb_build_object('fee', coalesce(v_reason, 'created'), 'commission', case when v_expected is null then 'not_stated' else 'created' end);
end;
$$;

revoke execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) from public, anon;
grant execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) to authenticated;

-- ---------------------------------------------------------------- FR60: pack_key frozen on the funding and credit repair packs

create function private.pack_key_freeze() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.pack_key in ('funding', 'credit-repair') and new.pack_key is distinct from old.pack_key then
    raise exception 'This client''s pack cannot change once it is the funding or credit repair pack.' using errcode = 'CR035';
  end if;
  return new;
end;
$$;

revoke execute on function private.pack_key_freeze() from public, anon, authenticated, service_role;

create trigger pack_key_freeze before update of pack_key on public.clients for each row execute function private.pack_key_freeze();

-- ---------------------------------------------------------------- item 6: links follow the deal's current contact

-- As 20261010092118_offer_choice_fixes.sql, except that the open link it uses must be the deal's current contact's.
create or replace function public.offer_publish(p_offer_id bigint, p_disclosure_document_id bigint, p_no_disclosure_reason text,
  p_token_hash bytea default null, p_expires_at timestamptz default null) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_offer public.offers;
  v_status text;
  v_kind text;
  v_state text;
  v_contact_id bigint;
  v_rule public.state_rules;
  v_link_id bigint;
  v_made boolean := false;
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

  select s.status, private.product_kind(s.product), o.custom ->> 'state', o.contact_id into v_status, v_kind, v_state, v_contact_id
  from public.submissions s
  join public.opportunities o on o.client_id = s.client_id and o.id = s.opportunity_id
  where s.client_id = v_client_id and s.id = v_offer.submission_id;
  if v_status in ('declined', 'withdrawn') then
    raise exception 'This submission was declined or withdrawn: nothing more of it goes to the client.' using errcode = '22023';
  end if;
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

  -- M3: one link per deal, whoever publishes or asks at the same moment
  perform 1 from public.opportunities o where o.client_id = v_client_id and o.id = v_offer.opportunity_id for update;
  select l.id into v_link_id
  from public.document_links l
  where l.client_id = v_client_id and l.opportunity_id = v_offer.opportunity_id and l.contact_id = v_contact_id
    and l.revoked_at is null and l.expires_at > now()
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link_id is null and p_token_hash is not null then
    if v_contact_id is null then
      raise exception 'Add a contact to this deal first: the client sees the offer on a link.' using errcode = '22023';
    end if;
    if not coalesce(p_expires_at > now(), false) then
      raise exception 'a link expires in the future' using errcode = '22023';
    end if;
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_client_id, v_contact_id, v_offer.opportunity_id, p_token_hash, p_expires_at, (select auth.uid()))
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
  return v_made;
end;
$$;

revoke execute on function public.offer_publish(bigint, bigint, text, bytea, timestamptz) from public, anon;
grant execute on function public.offer_publish(bigint, bigint, text, bytea, timestamptz) to authenticated;

-- As 20261010092118_offer_choice_fixes.sql, except that the open link it uses must be the deal's current contact's.
create or replace function public.stip_ask_client(p_stip_id bigint, p_token_hash bytea, p_expires_at timestamptz, p_due_at timestamptz) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  v_stip public.submission_stips;
  v_status text;
  v_deal_id bigint;
  v_contact_id bigint;
  v_link_id bigint;
  v_made boolean := false;
  v_position int;
  v_task_id bigint;
  v_missing bigint;
  v_total bigint;
begin
  select * into v_stip from public.submission_stips s where s.id = p_stip_id for update;
  if not found then
    raise exception 'stip not found' using errcode = '42501';
  end if;
  if v_stip.status <> 'requested' then
    raise exception 'This condition was already asked of the client.' using errcode = '22023';
  end if;
  select u.status, o.id, o.contact_id into v_status, v_deal_id, v_contact_id
  from public.submissions u
  join public.opportunities o on o.client_id = u.client_id and o.id = u.opportunity_id
  where u.client_id = v_stip.client_id and u.id = v_stip.submission_id;
  if v_status in ('declined', 'withdrawn') then
    raise exception 'This submission was declined or withdrawn: nothing more of it goes to the client.' using errcode = '22023';
  end if;

  -- M3: one link per deal, whoever asks or publishes at the same moment
  perform 1 from public.opportunities o where o.client_id = v_stip.client_id and o.id = v_deal_id for update;
  select l.id into v_link_id
  from public.document_links l
  where l.client_id = v_stip.client_id and l.opportunity_id = v_deal_id and l.contact_id = v_contact_id
    and l.revoked_at is null and l.expires_at > now()
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link_id is null then
    if v_contact_id is null then
      raise exception 'Add a contact to this deal first: the client answers on a link.' using errcode = '22023';
    end if;
    if p_token_hash is null or not coalesce(p_expires_at > now(), false) then
      raise exception 'a new link needs its token and a future expiry' using errcode = '22023';
    end if;
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_stip.client_id, v_contact_id, v_deal_id, p_token_hash, p_expires_at, (select auth.uid()))
    returning id into v_link_id;
    v_made := true;
  end if;

  select coalesce(max(r.position), 0) + 1 into v_position from public.document_requests r where r.client_id = v_stip.client_id and r.link_id = v_link_id;
  if v_position > 50 then -- LINK_MAX_ITEMS
    raise exception 'This link already asks for 50 items. Turn it off and ask again: a new link is made.' using errcode = '22023';
  end if;
  insert into public.document_requests (client_id, link_id, kind, position, title, class, stip_id)
  values (v_stip.client_id, v_link_id, 'stip', v_position, v_stip.title, 'business_document', v_stip.id);

  -- M2: the link's reminder, made as document_link_create makes it (the trifecta.link_reminder marker for the guard)
  select l.reminder_task_id into v_task_id from public.document_links l where l.client_id = v_stip.client_id and l.id = v_link_id;
  if v_task_id is null then
    select count(*) filter (where r.status in ('needed', 'replace')), count(*) into v_missing, v_total
    from public.document_requests r
    where r.client_id = v_stip.client_id and r.link_id = v_link_id and r.kind in ('document', 'stip');
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    values (v_stip.client_id, v_contact_id, v_deal_id, format('Documents still missing: %s of %s', v_missing, v_total), p_due_at, (select auth.uid()))
    returning id into v_task_id;
    perform set_config('trifecta.link_reminder', v_link_id::text, true);
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
    perform set_config('trifecta.link_reminder', '', true);
  end if;

  update public.submission_stips set status = 'asked_of_client' where id = v_stip.id;
  return v_made;
end;
$$;

revoke execute on function public.stip_ask_client(bigint, bytea, timestamptz, timestamptz) from public, anon;
grant execute on function public.stip_ask_client(bigint, bytea, timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------- FR58: the vault access log, a page at a time

-- One page of the client's vault access log, newest first: p_offset rows skipped, then at most p_limit rows (101 at most: a page of 100
-- and one to tell there is a next page). item_class is the document's class or the value's kind. item_number is a document's own number,
-- the one its file name carries (vault_documents_file_name_check: class-n.ext, numbered per deal or contact, as the vault lists show it),
-- and a value's place among the client's values of that kind by id (a value has no file). Both are null for an item no longer on file.
-- ponytail: offset paging re-reads the skipped rows; a keyset on (created_at, id) if a client's log ever grows past what that costs.
create function public.vault_access_page(p_client_id bigint, p_offset int, p_limit int)
returns table (id bigint, created_at timestamptz, user_id uuid, action text, reason text, reason_text text, refusal text, item_kind text,
               item_class text, item_number bigint)
language sql stable security invoker set search_path = ''
as $$
  with page as (
    select g.id, g.created_at, g.user_id, g.action, g.reason, g.reason_text, g.refusal, g.item_kind, g.item_id
    from public.vault_access_log g
    where g.client_id = p_client_id
    order by g.created_at desc, g.id desc
    offset greatest(coalesce(p_offset, 0), 0)
    limit least(greatest(coalesce(p_limit, 0), 0), 101)
  )
  select p.id, p.created_at, p.user_id, p.action, p.reason, p.reason_text, p.refusal, p.item_kind,
         coalesce(d.class, v.kind),
         case when d.id is not null then substring(d.file_name from '-([1-9][0-9]*)\.[a-z]+$')::bigint
              when v.id is not null
                then (select count(*) from public.vault_values x where x.client_id = v.client_id and x.kind = v.kind and x.id <= v.id) end
  from page p
  left join public.vault_documents d on p.item_kind = 'document' and d.client_id = p_client_id and d.id = p.item_id
  left join public.vault_values v on p.item_kind = 'value' and v.client_id = p_client_id and v.id = p.item_id
  order by p.created_at desc, p.id desc
$$;

revoke execute on function public.vault_access_page(bigint, int, int) from public, anon;
grant execute on function public.vault_access_page(bigint, int, int) to authenticated;
