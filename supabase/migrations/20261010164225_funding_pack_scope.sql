-- Final whole-branch review fixes (base 72edc4f). Earlier migrations stay as committed; each function below is a create or replace of its
-- newest body that keeps its security mode, search_path and signature, with its revokes and grants restated.
--  * I1: the funding rules key on the client's pack, not on the pipeline key alone. Any client may key a pipeline business_funding or
--    personal_funding (Settings names a pipeline "Business funding", the GHL import keys pipelines from their names); only a client on the
--    funding pack has funding deals. funding_won_guard (CR024), funding_pipeline_key_guard, deal_mark_funded's pipeline check and
--    funding_files now also need clients.pack_key = 'funding'. No other function or policy of any migration tests those two keys.
--  * M1: a link sees only its own contact's offers. link_disclosure_key (and link_disclosure_open, which calls it) and link_offer_choice
--    also need the link's deal to still be the link contact's, as link_authorize and document_link_create check: after a deal's contact
--    changes, the old contact's link opens and chooses nothing, with the answer of an offer that does not exist ("offer not found").

-- ---------------------------------------------------------------- I1: the won-stage guard (CR024)

-- As 20261010103427_funding_money_fixes.sql, except that the deal's client must be on the funding pack.
create or replace function private.funding_won_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.status = 'won' or exists (select 1 from public.pipeline_stages s where s.id = new.stage_id and s.kind = 'won'))
     and (tg_op = 'INSERT' or new.status is distinct from old.status or new.stage_id is distinct from old.stage_id)
     and coalesce(current_setting('trifecta.marking_funded', true), '') <> 'on'
     and exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id and c.pack_key = 'funding'
                 where p.id = new.pipeline_id and p.key in ('business_funding', 'personal_funding')) then
    raise exception 'Use Mark funded to close a funding deal.' using errcode = 'CR024';
  end if;
  return new;
end;
$$;

revoke execute on function private.funding_won_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- I1: funding pipeline keys are fixed, on the funding pack

-- As 20261010103427_funding_money_fixes.sql, except that it holds only for a pipeline of a client on the funding pack: another client's
-- pipeline keyed business_funding is no funding pipeline, and its key may change.
create or replace function private.funding_pipeline_key_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.key is distinct from old.key
     and (old.key in ('business_funding', 'personal_funding') or new.key in ('business_funding', 'personal_funding'))
     and exists (select 1 from public.clients c where c.id in (old.client_id, new.client_id) and c.pack_key = 'funding') then
    raise exception 'The key of a funding pipeline cannot change.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.funding_pipeline_key_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- I1: Mark funded, on the funding pack

-- As 20261010111501_funding_money_freeze.sql, except the pipeline check: the deal's client must be on the funding pack too.
create or replace function public.deal_mark_funded(p_opportunity_id bigint, p_lender_id bigint, p_funded_on date, p_funded_cents bigint,
  p_net_disbursed_cents bigint) returns jsonb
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

  -- the fee line
  if v_reason is null then
    insert into public.deal_fees (client_id, opportunity_id, base_cents)
    values (v_client_id, p_opportunity_id, p_net_disbursed_cents)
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

revoke execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint) from public, anon;
grant execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- I1: Funding HQ files, on the funding pack

-- As 20261010134128_funding_hq_fixes.sql, except that only clients on the funding pack are read.
create or replace function public.funding_files(p_client_id bigint default null)
returns table (
  client_id bigint,
  opportunity_id bigint,
  name text,
  pipeline_key text,
  stage_name text,
  stage_kind text,
  created_on date,
  closed_on date,
  entered_stage_at timestamptz,
  today date,
  follow_up_due_at timestamptz,
  decided boolean,
  link_created_at timestamptz,
  docs_requested int,
  docs_received int,
  docs_complete_at timestamptz,
  overdue_stips int,
  offer_expires_on date,
  offer_chosen boolean,
  funded_cents bigint,
  funded_on date,
  time_zone text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with c as (
    select cl.id, cl.timezone, (now() at time zone cl.timezone)::date as today
    from public.clients cl
    where cl.pack_key = 'funding' and ((p_client_id is null and cl.status = 'active') or cl.id = p_client_id)
  )
  select o.client_id, o.id, o.name, p.key, s.name, s.kind,
         case when isfinite(o.created_at) then (o.created_at at time zone c.timezone)::date end,
         case when isfinite(o.closed_at) then (o.closed_at at time zone c.timezone)::date end,
         coalesce(st.entered_at, case when isfinite(o.created_at) and o.created_at <= now() then o.created_at end),
         c.today,
         sub.follow_up_due_at,
         sub.decided,
         lk.created_at,
         coalesce(lk.requested, 0),
         coalesce(lk.received, 0),
         lk.complete_at,
         stp.overdue,
         ofr.expires_on,
         ofr.chosen,
         case when jsonb_typeof(o.custom -> 'funded_amount') = 'number' and pg_input_is_valid(o.custom ->> 'funded_amount', 'bigint')
              then (o.custom ->> 'funded_amount')::bigint end,
         case when o.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(o.custom ->> 'funded_on', 'date')
              then (o.custom ->> 'funded_on')::date end,
         c.timezone
  from c
  join public.opportunities o on o.client_id = c.id
  join public.pipelines p on p.client_id = o.client_id and p.id = o.pipeline_id
  join public.pipeline_stages s on s.pipeline_id = o.pipeline_id and s.id = o.stage_id
  cross join lateral (
    select max(a.created_at) as entered_at
    from public.activities a
    where a.client_id = o.client_id and a.opportunity_id = o.id and a.type = 'stage_change' and a.created_at <= now() and isfinite(a.created_at)
  ) st
  cross join lateral (
    select min(x.follow_up_due_at) filter (where x.status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested')) as follow_up_due_at,
           count(*) filter (where x.status not in ('packaged', 'withdrawn')) > 0
             and count(*) filter (where x.status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested')) = 0 as decided
    from public.submissions x
    where x.client_id = o.client_id and x.opportunity_id = o.id
  ) sub
  left join lateral (
    select l.created_at,
           count(*)::int as requested,
           count(*) filter (where r.status in ('received', 'accepted', 'done'))::int as received,
           case when bool_and(r.status in ('received', 'accepted', 'done')) then max(r.received_at) end as complete_at
    from public.document_links l
    join public.document_requests r on r.client_id = l.client_id and r.link_id = l.id and r.kind = 'document'
    where l.client_id = o.client_id and l.opportunity_id = o.id
    group by l.id, l.created_at
    order by l.created_at desc, l.id desc
    limit 1
  ) lk on true
  cross join lateral (
    select count(*)::int as overdue
    from public.submissions x
    join public.submission_stips t on t.client_id = x.client_id and t.submission_id = x.id
    where x.client_id = o.client_id and x.opportunity_id = o.id and x.status not in ('declined', 'withdrawn')
      and t.status in ('requested', 'asked_of_client') and t.due_on < c.today
  ) stp
  cross join lateral (
    select min(f.expires_on) filter (where f.client_choice is null and x.status not in ('declined', 'withdrawn')
                                       and isfinite(f.expires_on) and f.expires_on >= c.today) as expires_on,
           coalesce(bool_or(f.client_choice = 'accepted'), false) as chosen
    from public.offers f
    join public.submissions x on x.client_id = f.client_id and x.id = f.submission_id
    where f.client_id = o.client_id and f.opportunity_id = o.id
  ) ofr
  where p.key in ('business_funding', 'personal_funding')
$$;

revoke execute on function public.funding_files(bigint) from public, anon;
grant execute on function public.funding_files(bigint) to authenticated;

-- ---------------------------------------------------------------- M1: a link sees only its own contact's offers

-- As 20261010092118_offer_choice_fixes.sql, except that the link's deal must still be the link contact's.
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
  return jsonb_build_object('document_id', v_doc.id, 'class', v_doc.class, 'storage_path', v_doc.storage_path,
                            'wrapped_key', encode(v_secret.wrapped_key, 'base64'), 'kek_version', v_secret.kek_version);
end;
$$;

-- As 20261010092118_offer_choice_fixes.sql, except that the link's deal must still be the link contact's.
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
