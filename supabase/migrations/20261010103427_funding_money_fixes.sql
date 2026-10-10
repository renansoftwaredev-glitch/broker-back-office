-- Funding & Credit pack Task 26, fix round 1 (review of d4e44f1; ruling FR49). 20261010094949_funding_money.sql stays as committed; every
-- changed function is a create or replace that keeps its security mode and search_path, with its revokes restated.
--  * I1 / FR49: fee lines and commissions are written only through the definers (deal_mark_funded, fee_update, commission_record,
--    commission_clawback, commission_returned). Members keep select under the money rule; their insert and update grants and policies go.
--  * m1/m2: a second Mark funded on a deal already marked (won, or moved off Funded since) says what exists, {"fee": "exists" |
--    <NoFeeReason>, "commission": "exists" | "not_stated"}, and changes nothing but putting a moved deal back at Funded. Another lender
--    or any other figure than the ones on file is refused (22023): the fee and the commission never drift from custom.
--  * m3: CR024 also covers a funding deal moved or inserted into a won stage whatever its status.
--  * m4: a business_funding or personal_funding pipeline keeps its key, and no other pipeline takes one of those keys (42501).
--  * m5: the tasks Mark funded makes (commission check, clawback window, renewal) go to the caller when the caller holds the money power on
--    the client, else to the agency's first owner; never to someone without the money power (m6 ruling: titles name the deal or the
--    lender, never an amount).
--  * m8: the money audit writes a free-text column (payout_timing, invoice_ref) as "changed", never its value; null stays null.
--  * m9: the rate and base of a paid or void fee never change (22023).
--  * m10: commission_record refuses a payout below the recorded clawback with a plain 22023 instead of the table check's 23514.

-- ---------------------------------------------------------------- I1: writes only through the definers

drop policy deal_fees_insert on public.deal_fees;
drop policy deal_fees_update on public.deal_fees;
drop policy commissions_insert on public.commissions;
drop policy commissions_update on public.commissions;
revoke all on public.deal_fees, public.commissions from anon, authenticated, service_role;
grant select on public.deal_fees, public.commissions to authenticated;
grant select, insert, update, delete on public.deal_fees, public.commissions to service_role;

-- ---------------------------------------------------------------- m8: free text audited as "changed"

-- As 20261010094949_funding_money.sql, except that an argument starting with "~" names a free-text column: its value is written as
-- "changed" (null stays null).
create or replace function private.audit_money() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_before jsonb := '{}';
  v_after jsonb := '{}';
  v_arg text;
  v_key text;
begin
  foreach v_arg in array tg_argv loop
    v_key := ltrim(v_arg, '~');
    if tg_op <> 'UPDATE' or v_old -> v_key is distinct from v_new -> v_key then
      v_before := v_before || jsonb_build_object(v_key, case when v_arg like '~%' and jsonb_typeof(v_old -> v_key) <> 'null' then '"changed"'::jsonb
                                                             else v_old -> v_key end);
      v_after := v_after || jsonb_build_object(v_key, case when v_arg like '~%' and jsonb_typeof(v_new -> v_key) <> 'null' then '"changed"'::jsonb
                                                           else v_new -> v_key end);
    end if;
  end loop;
  if v_after <> '{}' then
    perform private.audit(c.agency_id, c.id, 'money.' || tg_table_name || '.' || lower(tg_op), tg_table_name, coalesce(v_new, v_old) ->> 'id',
      case when tg_op <> 'INSERT' then v_before end, case when tg_op <> 'DELETE' then v_after end, (select auth.uid()))
    from public.clients c
    where c.id = (coalesce(v_new, v_old) ->> 'client_id')::bigint;
  end if;
  return null;
end;
$$;

revoke execute on function private.audit_money() from public, anon, authenticated, service_role;

drop trigger audit_money on public.deal_fees;
create trigger audit_money after update on public.deal_fees
  for each row execute function private.audit_money('rate_bp', 'base_cents', 'status', 'paid_cents', '~invoice_ref');
drop trigger audit_money on public.lender_commission_rules;
create trigger audit_money after insert or update or delete on public.lender_commission_rules
  for each row execute function private.audit_money('rate_bp', 'basis', 'payout_days', 'renewal_rate_bp', '~payout_timing');

-- ---------------------------------------------------------------- m9: a paid or void fee keeps its rate and base

-- As 20261010094949_funding_money.sql, plus m9; fires on the rate and the base too.
create or replace function private.deal_fees_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.status in ('paid', 'void') and (new.rate_bp is distinct from old.rate_bp or new.base_cents is distinct from old.base_cents) then
    raise exception 'A paid or void fee cannot change. Void it and record a new line if needed.' using errcode = '22023';
  end if;
  if (old.status = 'void' and new.status <> 'void')
     or (new.status is distinct from old.status
         and not (new.status = 'void' or (old.status, new.status) in (('to_invoice', 'invoiced'), ('invoiced', 'paid')))) then
    raise exception 'A fee cannot go from % to %.', replace(old.status, '_', ' '), replace(new.status, '_', ' ') using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.deal_fees_guard() from public, anon, authenticated, service_role;

drop trigger deal_fees_guard on public.deal_fees;
create trigger deal_fees_guard before update of status, rate_bp, base_cents on public.deal_fees
  for each row execute function private.deal_fees_guard();

-- ---------------------------------------------------------------- m3: a won stage counts, whatever the status

-- As 20261010094949_funding_money.sql, except that the deal is won when its status is won or its stage is a won stage, and a move is
-- a changed status or stage.
create or replace function private.funding_won_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.status = 'won' or exists (select 1 from public.pipeline_stages s where s.id = new.stage_id and s.kind = 'won'))
     and (tg_op = 'INSERT' or new.status is distinct from old.status or new.stage_id is distinct from old.stage_id)
     and coalesce(current_setting('trifecta.marking_funded', true), '') <> 'on'
     and exists (select 1 from public.pipelines p where p.id = new.pipeline_id and p.key in ('business_funding', 'personal_funding')) then
    raise exception 'Use Mark funded to close a funding deal.' using errcode = 'CR024';
  end if;
  return new;
end;
$$;

revoke execute on function private.funding_won_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- m4: funding pipeline keys are fixed

-- Before an update of pipelines.key: a funding pipeline keeps its key and no pipeline takes one (the guard above and deal_mark_funded
-- find funding deals by it). The settings forms resend the same key, which passes.
create function private.funding_pipeline_key_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.key is distinct from old.key
     and (old.key in ('business_funding', 'personal_funding') or new.key in ('business_funding', 'personal_funding')) then
    raise exception 'The key of a funding pipeline cannot change.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.funding_pipeline_key_guard() from public, anon, authenticated, service_role;

create trigger funding_pipeline_key_guard before update of key on public.pipelines
  for each row execute function private.funding_pipeline_key_guard();

-- ---------------------------------------------------------------- m5: money tasks go to a money holder

-- As 20261010094949_funding_money.sql, except the assignee: the caller when the caller holds the money power on the client, else the
-- agency's first owner (owners hold it); never the deal's owner, who may not.
create or replace function private.deal_task(p_client_id bigint, p_deal_id bigint, p_title text, p_due_on date) returns bigint
language plpgsql set search_path = ''
as $$
declare
  v_id bigint;
begin
  select t.id into v_id from public.tasks t
  where t.client_id = p_client_id and t.opportunity_id = p_deal_id and t.title = p_title and t.done_at is null
  order by t.id desc
  limit 1;
  if v_id is null then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    select o.client_id, o.contact_id, o.id, p_title, (p_due_on + time '17:00') at time zone c.timezone,
           coalesce(case when p_client_id in (select private.money_client_ids()) then (select auth.uid()) end,
                    (select m.user_id from public.agency_members m
                     where m.agency_id = c.agency_id and m.role = 'owner'
                     order by m.created_at, m.user_id
                     limit 1))
    from public.opportunities o
    join public.clients c on c.id = o.client_id
    where o.client_id = p_client_id and o.id = p_deal_id
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

revoke execute on function private.deal_task(bigint, bigint, text, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- m1/m2: an honest second call

-- As 20261010094949_funding_money.sql, except a deal already marked (its commission exists, or it is won): the lender and the three
-- figures must be the ones on file (22023 otherwise); a deal moved off Funded goes back to Funded with its stage change; nothing else is
-- written, and the summary says "exists".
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
  if not exists (select 1 from public.pipelines p where p.id = v_deal.pipeline_id and p.key in ('business_funding', 'personal_funding')) then
    raise exception 'Mark funded is for deals in a funding pipeline.' using errcode = '22023';
  end if;

  -- already marked: only the same lender and figures
  select m.lender_id into v_marked_lender from public.commissions m where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id;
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
                  then 'exists' else v_reason end,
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

  -- the commission, with its late-payout and clawback tasks
  insert into public.commissions (client_id, opportunity_id, lender_id, rule_id, rate_bp, basis, expected_cents, due_on, late_on, late_task_id,
    clawback_ends_on, clawback_task_id)
  values (v_client_id, p_opportunity_id, p_lender_id, v_rule.id, v_rule.rate_bp, v_rule.basis, v_expected, v_due, v_late,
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

-- ---------------------------------------------------------------- m10: a payout below the clawback, in words

-- As 20261010094949_funding_money.sql, plus the clawback check under the row lock before the write.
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

revoke execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint), public.commission_record(bigint, bigint, date) from public, anon;
grant execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint), public.commission_record(bigint, bigint, date) to authenticated;
