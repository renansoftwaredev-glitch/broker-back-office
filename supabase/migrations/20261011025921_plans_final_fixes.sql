-- Plans and entitlements, the final review's fixes (rulings PL16, PL1c, PL17). Earlier migrations stay as committed; each changed function
-- is a create or replace from its newest body, keeping its signature, security mode, volatility and search_path, with its revokes and
-- grants restated.
--  * PL16: Mark funded is core on the funding pack. Closing a deal is core (FR62) and the fee line stays on the pack (spec §9.4); the
--    lender, the submissions, the agreements and the commission are the lender hub's. deal_mark_funded checks the lender hub only for its
--    commission part: a lender given without the hub is refused with PL001. Without the hub (and no lender) it records the deal as Funded
--    with its figures and writes the client fee line, judged by the deal's own fields (SBA, card product), and reads or writes no
--    lender-side row; it answers commission 'off'. The won-stage rule is unchanged: a funding deal reaches Funded only through Mark funded
--    (funding_won_guard, CR024). With the hub, and for an own account, it is as before.
--  * PL1c: submission_set_status, submission_mark_sent, offer_publish, commission_record, commission_clawback and commission_returned
--    check the lender hub right after their access check: their own 22023 sentences would tell a hidden row's state before the row guard
--    refuses the write.
--  * PL17: the client's document link follows the lender hub. link_offer_choice and link_disclosure_key (the link's service role) refuse
--    an offer of a client without the hub with PL001, once the offer is found (an offer that is not the link's still reads "offer not
--    found"). public.client_module_on, for the service role only, lets the link's page leave the offers out (src/lib/vault/link.ts): the
--    service role is not limited by the restrictive policies.

-- ---------------------------------------------------------------- PL16: Mark funded

-- As 20261011012605_lender_hub_gate_fixes.sql, except: the lender hub is required only when a lender is given (the commission part), and
-- without it no submission, agreement, rule, lender or commission is read or written. Without the hub the deal counts as already marked
-- when it is won or has its fee line.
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

  -- the fee line, at the rate given, else the client's default, else 10%
  if v_reason is null then
    insert into public.deal_fees (client_id, opportunity_id, base_cents, rate_bp)
    values (v_client_id, p_opportunity_id, p_net_disbursed_cents,
            coalesce(p_fee_bp, (select f.fee_bp from public.client_fee_defaults f where f.client_id = v_client_id), 1000)) -- DEFAULT_FEE_BP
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

-- ---------------------------------------------------------------- PL1c: the lender hub first

-- As 20261010081337_offer_choice.sql, plus the lender hub check after the access check.
create or replace function public.submission_set_status(p_submission_id bigint, p_status text, p_decline_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_status text;
  v_chain text[] := array['submitted', 'acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'accepted', 'funded'];
begin
  select s.client_id into v_client_id from public.submissions s where s.id = p_submission_id;
  perform private.require_client_access(v_client_id);
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4; PL1c): PL001 when the plan lacks it
  select s.status into v_status from public.submissions s where s.id = p_submission_id for update;
  if coalesce(p_status, '') not in ('acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'declined', 'accepted', 'funded', 'withdrawn')
     or (p_status = 'declined') <> (p_decline_code is not null)
     or coalesce(p_decline_code, 'other') not in ('credit', 'cash_flow', 'time_in_business', 'industry', 'state', 'stacking', 'incomplete', 'other') then
    raise exception 'Choose a status after sending; a decline needs its reason code.' using errcode = '22023';
  end if;
  if not coalesce(case
       when p_status = 'declined' then v_status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'accepted')
       when p_status = 'withdrawn' then v_status in ('packaged', 'submitted', 'acknowledged', 'in_underwriting', 'stips_requested')
       when p_status = 'funded' then v_status = 'accepted'
       when p_status = 'in_underwriting' and v_status = 'stips_requested' then true
       else array_position(v_chain, p_status) > array_position(v_chain, v_status)
     end, false) then
    raise exception 'A submission cannot go from % to %.', replace(v_status, '_', ' '), replace(p_status, '_', ' ') using errcode = '22023';
  end if;
  if p_status = 'accepted'
     and not exists (select 1 from public.offers o
                     where o.client_id = v_client_id and o.submission_id = p_submission_id and o.client_choice = 'accepted') then
    raise exception 'Record the client''s choice first: they choose the offer on their link.' using errcode = '22023';
  end if;
  update public.submissions s
  set status = p_status, decline_code = p_decline_code,
      decided_at = case when p_status in ('offer', 'declined', 'accepted', 'funded') then coalesce(s.decided_at, now()) else s.decided_at end,
      offer_at = case when p_status in ('offer', 'accepted', 'funded') then coalesce(s.offer_at, now()) else s.offer_at end,
      funded_at = case when p_status = 'funded' then now() else s.funded_at end
  where s.id = p_submission_id;
end;
$$;

revoke execute on function public.submission_set_status(bigint, text, text) from public, anon;
grant execute on function public.submission_set_status(bigint, text, text) to authenticated;

-- As 20261010061300_submissions_fixes.sql, plus the lender hub check after the access check.
create or replace function public.submission_mark_sent(p_submission_id bigint, p_document_ids bigint[], p_field_keys text[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_sub public.submissions;
  v_check jsonb;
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
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4; PL1c): PL001 when the plan lacks it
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
  v_check := public.package_check(v_sub.opportunity_id, v_sub.lender_id, v_sub.product, v_sub.issuer); -- locks the deal
  if not (v_check -> 'ok')::boolean then
    raise exception 'The package check did not pass. Open the deal to see what is missing.' using errcode = 'CR022';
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
      follow_up_due_at = v_due, follow_up_task_id = v_task_id,
      authorization_ids = array(select e::bigint from jsonb_array_elements_text(v_check -> 'authorization_ids') e)
  where id = p_submission_id;

  if v_to_stage_id is not null and v_from_kind = 'open' and v_from_position < v_to_position then
    update public.opportunities set stage_id = v_to_stage_id where id = v_sub.opportunity_id;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (v_client_id, v_contact_id, v_sub.opportunity_id, 'stage_change',
            jsonb_build_object('from_stage_id', v_from_stage_id, 'to_stage_id', v_to_stage_id), (select auth.uid()));
  end if;
end;
$$;

revoke execute on function public.submission_mark_sent(bigint, bigint[], text[]) from public, anon;
grant execute on function public.submission_mark_sent(bigint, bigint[], text[]) to authenticated;

-- As 20261010171544_funding_polish.sql, plus the lender hub check after the access check.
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
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4; PL1c): PL001 when the plan lacks it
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

-- As 20261010103427_funding_money_fixes.sql, plus the lender hub check after the access check (the money power).
create or replace function public.commission_record(p_commission_id bigint, p_received_cents bigint, p_received_on date) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_clawed_back bigint;
  v_task_id bigint;
begin
  select m.client_id into v_client_id from public.commissions m where m.id = p_commission_id;
  perform private.require_money(v_client_id);
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4; PL1c): PL001 when the plan lacks it
  if p_received_cents is null or p_received_cents not between 1 and 100000000000 or p_received_on is null then
    raise exception 'Enter the amount received and the day it arrived.' using errcode = '22023';
  end if;
  select m.clawed_back_cents into v_clawed_back from public.commissions m where m.id = p_commission_id for update;
  if p_received_cents < coalesce(v_clawed_back, 0) then
    raise exception 'The amount received cannot be less than the clawback.' using errcode = '22023';
  end if;
  update public.commissions m set received_cents = p_received_cents, received_on = p_received_on
  where m.id = p_commission_id
  returning m.late_task_id into v_task_id;
  update public.tasks t set done_at = now() where t.client_id = v_client_id and t.id = v_task_id and t.done_at is null;
end;
$$;

revoke execute on function public.commission_record(bigint, bigint, date) from public, anon;
grant execute on function public.commission_record(bigint, bigint, date) to authenticated;

-- As 20261010122426_commission_events.sql, plus the lender hub check after the access check (the money power).
create or replace function public.commission_clawback(p_commission_id bigint, p_cents bigint, p_on date, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_received bigint;
begin
  select m.client_id into v_client_id from public.commissions m where m.id = p_commission_id;
  perform private.require_money(v_client_id);
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4; PL1c): PL001 when the plan lacks it
  if p_cents is null or p_cents not between 1 and 100000000000 or p_on is null or coalesce(btrim(p_reason), '') = '' then
    raise exception 'Enter the amount clawed back, the day and the reason.' using errcode = '22023';
  end if;
  select m.received_cents into v_received from public.commissions m where m.id = p_commission_id for update;
  if coalesce((select sum(e.cents) from public.commission_events e
               where e.client_id = v_client_id and e.commission_id = p_commission_id and e.kind = 'clawback'), 0) + p_cents > coalesce(v_received, 0) then
    raise exception 'Clawbacks cannot add up to more than the commission received.' using errcode = '22023';
  end if;
  insert into public.commission_events (client_id, commission_id, kind, cents, on_date, reason)
  values (v_client_id, p_commission_id, 'clawback', p_cents, p_on, btrim(p_reason));
  update public.commissions m
  set (clawed_back_cents, clawed_back_on, clawback_reason) = (
    select sum(e.cents), max(e.on_date), (array_agg(e.reason order by e.on_date desc, e.id desc))[1]
    from public.commission_events e
    where e.client_id = v_client_id and e.commission_id = p_commission_id and e.kind = 'clawback')
  where m.id = p_commission_id;
end;
$$;

-- As 20261010122426_commission_events.sql, plus the lender hub check after the access check (the money power).
create or replace function public.commission_returned(p_commission_id bigint, p_cents bigint, p_on date) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_clawed_back bigint;
begin
  select m.client_id into v_client_id from public.commissions m where m.id = p_commission_id;
  perform private.require_money(v_client_id);
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4; PL1c): PL001 when the plan lacks it
  if p_cents is null or p_cents not between 1 and 100000000000 or p_on is null then
    raise exception 'Enter the amount returned and the day.' using errcode = '22023';
  end if;
  select m.clawed_back_cents into v_clawed_back from public.commissions m where m.id = p_commission_id for update;
  if coalesce((select sum(e.cents) from public.commission_events e
               where e.client_id = v_client_id and e.commission_id = p_commission_id and e.kind = 'returned'), 0) + p_cents > coalesce(v_clawed_back, 0) then
    raise exception 'Returns cannot add up to more than the clawbacks.' using errcode = '22023';
  end if;
  insert into public.commission_events (client_id, commission_id, kind, cents, on_date)
  values (v_client_id, p_commission_id, 'returned', p_cents, p_on);
  update public.commissions m
  set (returned_cents, returned_on) = (
    select sum(e.cents), max(e.on_date)
    from public.commission_events e
    where e.client_id = v_client_id and e.commission_id = p_commission_id and e.kind = 'returned')
  where m.id = p_commission_id;
end;
$$;

revoke execute on function public.commission_clawback(bigint, bigint, date, text), public.commission_returned(bigint, bigint, date) from public, anon;
grant execute on function public.commission_clawback(bigint, bigint, date, text), public.commission_returned(bigint, bigint, date) to authenticated;

-- ---------------------------------------------------------------- PL17: the client's document link

-- As 20261010164225_funding_pack_scope.sql, plus the lender hub check once the offer is found. The link has no user (the service role), so
-- the module is checked explicitly.
create or replace function public.link_disclosure_key(p_client_id bigint, p_token_hash bytea, p_offer_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_doc public.vault_documents;
  v_secret private.vault_secrets;
begin
  select d.* into v_doc
  from public.document_links l
  join public.clients c on c.id = l.client_id
  join public.opportunities deal on deal.client_id = l.client_id and deal.id = l.opportunity_id and deal.contact_id = l.contact_id
  join public.offers o on o.client_id = l.client_id and o.opportunity_id = l.opportunity_id
  join public.submissions u on u.client_id = o.client_id and u.id = o.submission_id
  join public.vault_documents d on d.client_id = o.client_id and d.id = o.disclosure_document_id
  where l.client_id = p_client_id and l.token_hash = p_token_hash and l.revoked_at is null and l.expires_at > now()
    and o.id = p_offer_id and o.published_at is not null
    and u.status not in ('declined', 'withdrawn')
    and (o.expires_on is null or o.expires_on >= (now() at time zone c.timezone)::date)
    and d.status = 'stored';
  select * into v_secret from private.vault_secrets s where s.client_id = p_client_id and s.document_id = v_doc.id;
  if v_secret.id is null then
    raise exception 'offer not found' using errcode = '22023';
  end if;
  perform private.require_module(p_client_id, 'lender_hub'); -- PL17: offers are the lender hub's, on the link too
  return jsonb_build_object('document_id', v_doc.id, 'class', v_doc.class, 'storage_path', v_doc.storage_path,
                            'wrapped_key', encode(v_secret.wrapped_key, 'base64'), 'kek_version', v_secret.kek_version);
end;
$$;

-- As 20261010164225_funding_pack_scope.sql, plus the lender hub check once the offer is found.
create or replace function public.link_offer_choice(p_client_id bigint, p_token_hash bytea, p_offer_id bigint, p_choice text, p_user_agent text) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_offer public.offers;
begin
  select o.* into v_offer
  from public.document_links l
  join public.clients c on c.id = l.client_id
  join public.opportunities deal on deal.client_id = l.client_id and deal.id = l.opportunity_id and deal.contact_id = l.contact_id
  join public.offers o on o.client_id = l.client_id and o.opportunity_id = l.opportunity_id
  join public.submissions u on u.client_id = o.client_id and u.id = o.submission_id
  where l.client_id = p_client_id and l.token_hash = p_token_hash and l.revoked_at is null and l.expires_at > now()
    and o.id = p_offer_id and o.published_at is not null
    and u.status not in ('declined', 'withdrawn')
    and (o.expires_on is null or o.expires_on >= (now() at time zone c.timezone)::date)
  for update of o;
  if v_offer.id is null then
    raise exception 'offer not found' using errcode = '22023';
  end if;
  perform private.require_module(p_client_id, 'lender_hub'); -- PL17: offers are the lender hub's, on the link too
  if coalesce(p_choice, '') not in ('accepted', 'declined') then
    raise exception 'a choice is accepted or declined' using errcode = '22023';
  end if;
  if v_offer.client_choice is not null then
    raise exception 'This offer''s choice is already recorded.' using errcode = '22023';
  end if;
  if v_offer.disclosure_document_id is not null
     and not exists (select 1 from public.vault_access_log g
                     where g.client_id = p_client_id and g.item_kind = 'document' and g.item_id = v_offer.disclosure_document_id
                       and g.action = 'download' and g.user_id is null) then
    raise exception 'Open the disclosure first.' using errcode = '22023';
  end if;
  update public.offers
  set client_choice = p_choice, chosen_at = now(), chosen_user_agent = left(p_user_agent, 300)
  where id = p_offer_id;
end;
$$;

revoke execute on function public.link_disclosure_key(bigint, bytea, bigint), public.link_offer_choice(bigint, bytea, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.link_disclosure_key(bigint, bytea, bigint), public.link_offer_choice(bigint, bytea, bigint, text, text) to service_role;

-- Whether the client's plan holds the module (private.client_has_module), for the service role only: the document link reads with it and
-- is not limited by the restrictive policies, so it asks before it lists a gated module's rows. False for an unknown client.
create function public.client_module_on(p_client_id bigint, p_module text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.client_has_module(p_client_id, p_module);
$$;

revoke execute on function public.client_module_on(bigint, text) from public, anon, authenticated;
grant execute on function public.client_module_on(bigint, text) to service_role;
