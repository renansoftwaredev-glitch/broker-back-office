-- Task F2-H fix round 1 (ruling EN933; the fresh review's Important 1 and Minor 3 and 5). 20261118100000_funding_f2_h.sql is not edited:
-- each function below starts from its body there, every guard, its security mode, search_path '' and grants kept.
--  * public.deal_links_handed_out (new): the deal's links whose token someone was handed, a token row of its own (the email's, Copy
--    link's, the online application's continue email): the deal page counts the applicant's link as asked only then (Important 1).
--  * public.application_ask, public.lenders_consent_ask: the deal is locked only after the access check (Minor 5).
--  * public.deal_mark_funded: a choice of an offer counts only while its submission is not declined or withdrawn (Minor 3).

-- ---------------------------------------------------------------- Important 1: a link handed out

-- The deal's links with a token row (private.document_link_tokens: the email's, Copy link's, the online application's own), for any member
-- who reaches the client. A link the server issued with a token nobody holds (askApplication's, at the staff form's save) has none, so the
-- page reads what it asks as not asked yet.
create function public.deal_links_handed_out(p_opportunity_id bigint) returns bigint[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client_id bigint;
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id); -- null (no such deal) is refused like a client out of reach
  return array(select distinct t.link_id from private.document_link_tokens t
               join public.document_links l on l.client_id = t.client_id and l.id = t.link_id
               where l.client_id = v_client_id and l.opportunity_id = p_opportunity_id
               order by t.link_id);
end;
$$;
revoke execute on function public.deal_links_handed_out(bigint) from public, anon;
grant execute on function public.deal_links_handed_out(bigint) to authenticated;

-- ---------------------------------------------------------------- Minor 5: the access check before the lock

-- As 20261118100000_funding_f2_h.sql, with the deal locked after the access check.
create or replace function public.application_ask(p_opportunity_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_link bigint;
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  -- fix round 1 (EN933, 5): the deal is locked only once its client is reached, as renewal_start does
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  if v_deal.status <> 'open'
     or not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id
                    where p.client_id = v_deal.client_id and p.id = v_deal.pipeline_id and p.key = 'business_funding' and c.pack_key = 'funding') then
    raise exception 'The application is sent on an open business funding file.' using errcode = '22023';
  end if;
  if v_deal.contact_id is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  select l.id into v_link
  from public.document_links l
  where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
    and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
    and exists (select 1 from public.document_requests r where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done')
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link is null then
    v_link := (private.funding_link_make(v_deal.client_id, v_deal.contact_id, v_deal.id, 'staff')).id;
  end if;
  return v_link;
end;
$$;
revoke execute on function public.application_ask(bigint) from public, anon;
grant execute on function public.application_ask(bigint) to authenticated;


-- As 20261118100000_funding_f2_h.sql, with the deal locked after the access check.
create or replace function public.lenders_consent_ask(p_opportunity_id bigint, p_product text, p_lender_ids bigint[], p_issuer text default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_issuer text := nullif(btrim(coalesce(p_issuer, '')), '');
  v_card boolean;
  v_ids bigint[];
  v_names text[];
  v_text_id bigint;
  v_title text;
  v_scope jsonb;
  v_link bigint;
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  -- fix round 1 (EN933, 5): the deal is locked only once its client is reached, as renewal_start does
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  perform private.require_module(v_deal.client_id, 'lender_hub'); -- PL001: the lenders are the lender hub's (plans spec §9.4)
  if v_deal.status <> 'open' or not exists (select 1 from public.clients c where c.id = v_deal.client_id and c.pack_key = 'funding') then
    raise exception 'The lenders are asked for on an open funding file.' using errcode = '22023';
  end if;
  if v_deal.contact_id is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  if not coalesce(p_product = any (public.funding_product_options()), false) then
    raise exception 'Choose a funding product.' using errcode = '22023';
  end if;
  -- each lender once, in the order given, every one this client's
  select array_agg(l.id order by x.n), array_agg(l.name order by x.n) into v_ids, v_names
  from (select distinct on (u.id) u.id, u.n from unnest(p_lender_ids) with ordinality u (id, n) order by u.id, u.n) x
  join public.lenders l on l.client_id = v_deal.client_id and l.id = x.id;
  if coalesce(cardinality(p_lender_ids), 0) not between 1 and 20 or array_position(p_lender_ids, null) is not null
     or coalesce(cardinality(v_ids), 0) <> (select count(distinct u) from unnest(p_lender_ids) u) then
    raise exception 'Choose the lenders again: one is not a lender of this client.' using errcode = '22023';
  end if;
  v_card := p_product in ('Business credit card', '0% card') or coalesce(v_deal.custom -> 'card_product' = 'true'::jsonb, false);
  if v_card and (v_issuer is null or char_length(v_issuer) > 120) then
    raise exception 'Enter the card issuer: one application per issuer.' using errcode = '22023';
  end if;
  select t.id, t.title into v_text_id, v_title from public.authorization_texts t
  where t.client_id = v_deal.client_id and t.kind = 'application' order by t.version desc limit 1;
  if v_text_id is null then
    raise exception 'Publish the application authorization text first, under Settings, Authorizations.' using errcode = '22023';
  end if;
  v_scope := jsonb_build_object('product', p_product, 'lender_ids', to_jsonb(v_ids), 'lender_names', to_jsonb(v_names))
             || case when v_card then jsonb_build_object('issuer', v_issuer) else '{}' end;
  select l.id into v_link
  from public.document_links l
  where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
    and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link is null then
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_deal.client_id, v_deal.contact_id, v_deal.id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), now() + interval '14 days',
            (select auth.uid()))
    returning id into v_link;
  end if;
  if not exists (select 1 from public.document_requests r
                 where r.client_id = v_deal.client_id and r.link_id = v_link and r.kind = 'authorization' and r.authorization_kind = 'application'
                   and r.scope = v_scope and r.status = 'needed') then
    insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
    select v_deal.client_id, v_link, 'authorization', coalesce(max(r.position), 0) + 1, v_title, 'application', v_text_id, v_scope
    from public.document_requests r where r.client_id = v_deal.client_id and r.link_id = v_link;
  end if;
  return v_link;
end;
$$;
revoke execute on function public.lenders_consent_ask(bigint, text, bigint[], text) from public, anon;
grant execute on function public.lenders_consent_ask(bigint, text, bigint[], text) to authenticated;


-- ---------------------------------------------------------------- Minor 3: a declined lender's choice does not open Mark funded

-- As 20261118100000_funding_f2_h.sql, except that a choice counts only on a submission not declined or withdrawn.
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
  v_eligible date; -- F2-F: the day of the payment that brings the funded offer to 50% paid down (none without its schedule)
  v_ask date; -- F2-F: when the balance task is due
  v_task bigint;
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
  -- F2-E (§8.2): the watch already made this file's one fee line (void or not); this funding is a new file's
  if exists (select 1 from public.funding_watches w where w.client_id = v_client_id and w.opportunity_id = p_opportunity_id and w.fee_id is not null) then
    raise exception 'This file already has a fee from the 120-day watch. Start a new file for this funding.' using errcode = '22023';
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
    where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id and s.lender_id = p_lender_id
      -- F2-H (Must fix 3): chosen is accepted or funded, or one of its offers the client chose (markFundedState reads the same); fix round 1
      -- (EN933, 3): a choice no longer counts once the lender declined or the file was withdrawn from it
      and (s.status in ('accepted', 'funded')
           or (s.status not in ('declined', 'withdrawn')
               and exists (select 1 from public.offers f where f.client_id = s.client_id and f.submission_id = s.id and f.client_choice = 'accepted')))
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
      raise exception 'Record the client''s choice first: Mark funded opens once the client has chosen this lender''s offer.' using errcode = '22023';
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
    -- F2-F (§10.2): with the funded offer's payment schedule, the renewal check is the day of the payment that reaches 50% paid down; the
    -- agreement's days only without one
    select r.eligible_on, r.ask_on into v_eligible, v_ask
    from private.funding_renewal_dates(v_offer.payment_every, p_funded_on, v_offer.total_repayment_cents, v_offer.payment_cents) r;
    v_renewal := coalesce(v_eligible, v_renewal);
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
  -- F2-H: a submission the client chose but nobody marked accepted is set to funded here, as submission_set_status sets an accepted one
  elsif v_submission_id is not null and v_submission_status <> 'funded' then
    update public.submissions s
    set status = 'funded', decided_at = coalesce(s.decided_at, now()), offer_at = coalesce(s.offer_at, now()), funded_at = now()
    where s.client_id = v_client_id and s.id = v_submission_id;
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

  -- the renewal check. F2-F (§10.2): with the schedule, one task for the deal's owner (while they work on the client) to ask the lender for
  -- the balance 5 business days before, in place of "Check renewal for" and "Set the renewal check date for"; without one, as before
  if v_eligible is not null then
    v_task := private.deal_task(v_client_id, p_opportunity_id,
                                format('Ask %s for %s''s balance', v_lender_name, private.funding_deal_business(v_client_id, p_opportunity_id)), v_ask);
    update public.tasks t set assignee_user_id = v_deal.owner_user_id
    where t.client_id = v_client_id and t.id = v_task and v_client_id in (select private.client_ids_of(v_deal.owner_user_id));
  elsif v_renewal is not null then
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
