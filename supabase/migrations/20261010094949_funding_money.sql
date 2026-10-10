-- Funding & Credit pack Task 26 (spec §9.1, §9.2; FB §6, §8; rulings FR4, FR46b, FR47): the client fee, the lender's commission, and
-- Mark funded. Earlier migrations stay as committed; every changed function is a create or replace that keeps its security mode and
-- search_path, with its revokes restated.
--  * Money is integer cents and rates basis points. deal_fees.amount_cents is generated half up to the cent, the expression of feeCents
--    (src/lib/funding/money.ts); a commission is rounded the same way. The fee's base is the net disbursed and accepted, never a requested
--    amount or a card limit (spec §9). Nothing is paid automatically (FB §6): the fee is invoiced in the current tool and recorded here.
--  * Both tables follow the money rule (private.money_client_ids, as client_billing): members holding it read, add and change rows; no
--    member deletes one, and a deal with one on record cannot be deleted (guard_deal_delete). A client or agency delete takes them.
--  * Every change of a rate, amount or status is audited (spec §9, DL §9.7) by private.audit_money, changed keys only: money.deal_fees.update,
--    money.commissions.update, and (FR4) money.lender_commission_rules.insert / update / delete, the rule's delete also when an agreement
--    or lender delete cascades to it (Task 18 M4). A client or agency delete writes none (the join on clients finds no client).
--  * CR024: a deal in a business_funding or personal_funding pipeline becomes won (insert or move, the board's move_opportunity included,
--    and the service role too) only through deal_mark_funded, which sets the transaction-local switch trifecta.marking_funded
--    (set_config(..., true); the API cannot call set_config). Rewriting a won deal's own status and stage is not a move. Other pipelines
--    are not touched. Deletes are updates of nothing here, so client, agency and deal deletes pass.
--  * deal_mark_funded: a funding deal, funded by p_lender_id. A deal with any submission needs that lender's submission accepted (FR47: the
--    client's recorded choice), which it moves to funded through submission_set_status (FR46b); a deal with none (a direct deal) skips
--    that and gets no fee line (never_submitted). CR025 without a stored funding_confirmation in the vault on the deal. It writes
--    custom.funded_on (YYYY-MM-DD), custom.funded_amount and custom.net_disbursed (cents, as loadBroker reads them), moves the deal to
--    Funded with the stage_change activity move_opportunity writes, then the fee line, the commission and the renewal date with their
--    tasks. A won deal returns its summary and changes nothing, so a double click or concurrent calls make one of each (the deal row is
--    locked first).
--  * Dates are computed here: due_on = funded + payout_days, late_on = add_business_days(due_on, PAYOUT_LATE_BUSINESS_DAYS = 5 [A]),
--    clawback_ends_on = funded + clawback_days, renewal_check_on = funded + renewal_check_days. An unstated term stays null ("not stated",
--    spec §5.3) and gets no task, except the renewal date: a task asks for it today. Tasks are due at 17:00 in the client's time zone.
--  * The money functions (commission_record, commission_clawback, commission_returned, fee_update) check the money rule before reading
--    anything about the row, so another agency's id, an id that does not exist, and a staff member without the money grant all get
--    42501 "client not found" (no oracle; Task 18 C1).

-- ---------------------------------------------------------------- tables

-- The rule a commission was computed from (composite key: a commission's rule is its client's)
alter table public.lender_commission_rules add constraint lender_commission_rules_client_id_id_key unique (client_id, id);

-- MAX_VALUE_CENTS (100000000000), as opportunities.value_cents
create table public.deal_fees (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  opportunity_id bigint not null,
  base_cents bigint not null check (base_cents > 0 and base_cents <= 100000000000), -- net disbursed and accepted
  rate_bp int not null default 1000 check (rate_bp between 0 and 5000), -- DEFAULT_FEE_BP (thresholds.ts)
  amount_cents bigint generated always as ((base_cents * rate_bp + 5000) / 10000) stored,
  status text not null default 'to_invoice' check (status in ('to_invoice', 'invoiced', 'paid', 'void')),
  invoice_ref text check (char_length(btrim(invoice_ref)) between 1 and 100), -- the invoice made in the current tool
  invoiced_on date,
  paid_on date,
  paid_cents bigint check (paid_cents between 0 and 100000000000),
  created_by uuid default auth.uid(), -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint deal_fees_client_id_id_key unique (client_id, id),
  constraint deal_fees_client_deal_key unique (client_id, opportunity_id),
  constraint deal_fees_paid_check check (paid_cents is null or paid_on is not null),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade
);

-- The lender's commission as its agreement states it; expected_cents null is "not stated". clawed_back_cents is at most what was
-- received, returned_cents (repaid by the lender after the client repays) at most what was clawed back.
create table public.commissions (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  opportunity_id bigint not null,
  lender_id bigint not null,
  rule_id bigint,
  rate_bp int check (rate_bp between 0 and 10000),
  basis text check (basis in ('funded_amount', 'net_disbursed', 'other')),
  expected_cents bigint check (expected_cents between 0 and 100000000000),
  due_on date,
  late_on date,
  late_task_id bigint,
  received_cents bigint check (received_cents between 0 and 100000000000),
  received_on date,
  clawback_ends_on date,
  clawback_task_id bigint,
  clawed_back_cents bigint check (clawed_back_cents between 0 and 100000000000),
  clawed_back_on date,
  clawback_reason text check (char_length(btrim(clawback_reason)) between 1 and 500),
  returned_cents bigint check (returned_cents between 0 and 100000000000),
  returned_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint commissions_client_id_id_key unique (client_id, id),
  constraint commissions_client_deal_key unique (client_id, opportunity_id),
  constraint commissions_received_check check ((received_cents is null) = (received_on is null)),
  constraint commissions_clawback_check check ((clawed_back_cents is null) = (clawed_back_on is null) and clawed_back_cents <= coalesce(received_cents, 0)),
  constraint commissions_returned_check check ((returned_cents is null) = (returned_on is null) and returned_cents <= coalesce(clawed_back_cents, 0)),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade,
  -- no cascade: a lender with a commission is paused or offboarded, not deleted (FR39), as with submissions
  foreign key (client_id, lender_id) references public.lenders (client_id, id),
  foreign key (client_id, rule_id) references public.lender_commission_rules (client_id, id) on delete set null (rule_id),
  foreign key (client_id, late_task_id) references public.tasks (client_id, id) on delete set null (late_task_id),
  foreign key (client_id, clawback_task_id) references public.tasks (client_id, id) on delete set null (clawback_task_id)
);
create index commissions_lender_idx on public.commissions (client_id, lender_id);
create index commissions_rule_idx on public.commissions (client_id, rule_id);
create index commissions_late_task_idx on public.commissions (client_id, late_task_id);
create index commissions_clawback_task_idx on public.commissions (client_id, clawback_task_id);

create trigger set_updated_at before update on public.deal_fees for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.commissions for each row execute function private.set_updated_at();

-- CR020: the free text of both
create trigger reject_sensitive_invoice_ref before insert or update of invoice_ref on public.deal_fees
  for each row execute function private.reject_sensitive('invoice_ref');
create trigger reject_sensitive_clawback_reason before insert or update of clawback_reason on public.commissions
  for each row execute function private.reject_sensitive('clawback_reason');

alter table public.deal_fees enable row level security;
alter table public.commissions enable row level security;

revoke all on public.deal_fees, public.commissions from anon, authenticated, service_role;
grant select, insert, update on public.deal_fees, public.commissions to authenticated;
grant select, insert, update, delete on public.deal_fees, public.commissions to service_role;

create policy deal_fees_select on public.deal_fees for select to authenticated
  using (client_id = any (array(select private.money_client_ids())));
create policy deal_fees_insert on public.deal_fees for insert to authenticated
  with check (client_id = any (array(select private.money_client_ids())));
create policy deal_fees_update on public.deal_fees for update to authenticated
  using (client_id = any (array(select private.money_client_ids())))
  with check (client_id = any (array(select private.money_client_ids())));
create policy commissions_select on public.commissions for select to authenticated
  using (client_id = any (array(select private.money_client_ids())));
create policy commissions_insert on public.commissions for insert to authenticated
  with check (client_id = any (array(select private.money_client_ids())));
create policy commissions_update on public.commissions for update to authenticated
  using (client_id = any (array(select private.money_client_ids())))
  with check (client_id = any (array(select private.money_client_ids())));

-- ---------------------------------------------------------------- triggers

-- A fee's status moves forward only: to_invoice -> invoiced -> paid, and void from any of them; void is final. Whoever writes.
create function private.deal_fees_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (old.status = 'void' and new.status <> 'void')
     or (new.status is distinct from old.status
         and not (new.status = 'void' or (old.status, new.status) in (('to_invoice', 'invoiced'), ('invoiced', 'paid')))) then
    raise exception 'A fee cannot go from % to %.', replace(old.status, '_', ' '), replace(new.status, '_', ' ') using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.deal_fees_guard() from public, anon, authenticated, service_role;

create trigger deal_fees_guard before update of status on public.deal_fees for each row execute function private.deal_fees_guard();

-- After a change of a money row: one audit row, money.<table>.<insert|update|delete>, with the trigger's arguments (the money columns)
-- before and after: every one on an insert or a delete, only the changed ones on an update, and nothing when none changed.
create function private.audit_money() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_before jsonb := '{}';
  v_after jsonb := '{}';
  v_key text;
begin
  foreach v_key in array tg_argv loop
    if tg_op <> 'UPDATE' or v_old -> v_key is distinct from v_new -> v_key then
      v_before := v_before || jsonb_build_object(v_key, v_old -> v_key);
      v_after := v_after || jsonb_build_object(v_key, v_new -> v_key);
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

create trigger audit_money after update on public.deal_fees
  for each row execute function private.audit_money('rate_bp', 'base_cents', 'status', 'paid_cents');
create trigger audit_money after update on public.commissions
  for each row execute function private.audit_money('rate_bp', 'expected_cents', 'received_cents', 'clawed_back_cents', 'returned_cents');
create trigger audit_money after insert or update or delete on public.lender_commission_rules
  for each row execute function private.audit_money('rate_bp', 'basis', 'payout_days', 'renewal_rate_bp', 'payout_timing');

-- CR024: a deal of a funding pipeline that is inserted won, becomes won, or moves to another stage while won, without the switch.
create function private.funding_won_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'won'
     and (tg_op = 'INSERT' or old.status <> 'won' or new.stage_id is distinct from old.stage_id)
     and coalesce(current_setting('trifecta.marking_funded', true), '') <> 'on'
     and exists (select 1 from public.pipelines p where p.id = new.pipeline_id and p.key in ('business_funding', 'personal_funding')) then
    raise exception 'Use Mark funded to close a funding deal.' using errcode = 'CR024';
  end if;
  return new;
end;
$$;

revoke execute on function private.funding_won_guard() from public, anon, authenticated, service_role;

create trigger funding_won_guard before insert or update of status, stage_id on public.opportunities
  for each row execute function private.funding_won_guard();

-- As 20261010061300_submissions_fixes.sql, plus a fee line or a commission on record (no member deletes money rows).
create or replace function private.guard_deal_delete() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.clients c where c.id = old.client_id)
     and exists (select 1
                 from public.proposals p
                 join public.proposal_versions v on v.client_id = p.client_id and v.proposal_id = p.id
                 where p.client_id = old.client_id and p.opportunity_id = old.id) then
    raise exception 'This deal has a sent proposal and cannot be deleted' using errcode = 'PR004';
  end if;
  if exists (select 1 from public.clients c where c.id = old.client_id)
     and (exists (select 1 from public.submissions s
                  where s.client_id = old.client_id and s.opportunity_id = old.id and s.status <> 'packaged')
          or exists (select 1 from public.offers o
                     where o.client_id = old.client_id and o.opportunity_id = old.id and o.published_at is not null)) then
    raise exception 'This deal has submissions or a published offer on record and cannot be deleted. Move it to a closed stage instead.'
      using errcode = '55000';
  end if;
  if exists (select 1 from public.clients c where c.id = old.client_id)
     and (exists (select 1 from public.deal_fees f where f.client_id = old.client_id and f.opportunity_id = old.id)
          or exists (select 1 from public.commissions m where m.client_id = old.client_id and m.opportunity_id = old.id)) then
    raise exception 'This deal has a fee or a commission on record and cannot be deleted.' using errcode = '55000';
  end if;
  return old;
end;
$$;

revoke execute on function private.guard_deal_delete() from public, anon, authenticated;

-- ---------------------------------------------------------------- helpers

-- 42501 "client not found" unless the caller holds the money rule on the client (MFA through money_client_ids); null (no such row) too.
create function private.require_money(p_client_id bigint) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(p_client_id in (select private.money_client_ids()), false) then
    raise exception 'client not found' using errcode = '42501';
  end if;
end;
$$;

revoke execute on function private.require_money(bigint) from public, anon, authenticated, service_role;

-- The deal's open task with this title, or a new one for the deal's contact and owner (else the caller), due at 17:00 on p_due_on in the
-- client's time zone (the program_mark_submitted rule). Called by deal_mark_funded only.
create function private.deal_task(p_client_id bigint, p_deal_id bigint, p_title text, p_due_on date) returns bigint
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
    select o.client_id, o.contact_id, o.id, p_title, (p_due_on + time '17:00') at time zone c.timezone, coalesce(o.owner_user_id, (select auth.uid()))
    from public.opportunities o
    join public.clients c on c.id = o.client_id
    where o.client_id = p_client_id and o.id = p_deal_id
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

revoke execute on function private.deal_task(bigint, bigint, text, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- Mark funded

-- Returns {"fee": "created" | <NoFeeReason>, "commission": "created" | "not_stated"}: noFeeReason (src/lib/funding/money.ts) in SQL, in its
-- order, with package_check's SBA, card and agreement rules.
create function public.deal_mark_funded(p_opportunity_id bigint, p_lender_id bigint, p_funded_on date, p_funded_cents bigint,
  p_net_disbursed_cents bigint) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_deal public.opportunities;
  v_tz text;
  v_lender_name text;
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

  if v_deal.status = 'won' then
    return jsonb_build_object(
      'fee', case when exists (select 1 from public.deal_fees f where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id)
                  then 'created' else v_reason end,
      'commission', case when exists (select 1 from public.commissions m
                                      where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id and m.expected_cents is not null)
                         then 'created' else 'not_stated' end);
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
  select s.id into v_funded_stage_id from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.key = 'funded';
  if not found then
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

-- ---------------------------------------------------------------- the money functions (the money rule)

-- A payout received; it closes the late-payout task.
create function public.commission_record(p_commission_id bigint, p_received_cents bigint, p_received_on date) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_task_id bigint;
begin
  select m.client_id into v_client_id from public.commissions m where m.id = p_commission_id;
  perform private.require_money(v_client_id);
  if p_received_cents is null or p_received_cents not between 1 and 100000000000 or p_received_on is null then
    raise exception 'Enter the amount received and the day it arrived.' using errcode = '22023';
  end if;
  update public.commissions m set received_cents = p_received_cents, received_on = p_received_on
  where m.id = p_commission_id
  returning m.late_task_id into v_task_id;
  update public.tasks t set done_at = now() where t.client_id = v_client_id and t.id = v_task_id and t.done_at is null;
end;
$$;

-- A commission taken back by the lender, at most what was received.
create function public.commission_clawback(p_commission_id bigint, p_cents bigint, p_on date, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_received bigint;
begin
  select m.client_id into v_client_id from public.commissions m where m.id = p_commission_id;
  perform private.require_money(v_client_id);
  if p_cents is null or p_cents < 1 or p_on is null or coalesce(btrim(p_reason), '') = '' then
    raise exception 'Enter the amount clawed back, the day and the reason.' using errcode = '22023';
  end if;
  select m.received_cents into v_received from public.commissions m where m.id = p_commission_id for update;
  if p_cents > coalesce(v_received, 0) then
    raise exception 'A clawback cannot be more than the commission received.' using errcode = '22023';
  end if;
  update public.commissions m set clawed_back_cents = p_cents, clawed_back_on = p_on, clawback_reason = btrim(p_reason) where m.id = p_commission_id;
end;
$$;

-- A clawback the lender paid back after the client repaid, at most what was clawed back.
create function public.commission_returned(p_commission_id bigint, p_cents bigint, p_on date) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_clawed_back bigint;
begin
  select m.client_id into v_client_id from public.commissions m where m.id = p_commission_id;
  perform private.require_money(v_client_id);
  if p_cents is null or p_cents < 1 or p_on is null then
    raise exception 'Enter the amount returned and the day.' using errcode = '22023';
  end if;
  select m.clawed_back_cents into v_clawed_back from public.commissions m where m.id = p_commission_id for update;
  if p_cents > coalesce(v_clawed_back, 0) then
    raise exception 'The amount returned cannot be more than the clawback.' using errcode = '22023';
  end if;
  update public.commissions m set returned_cents = p_cents, returned_on = p_on where m.id = p_commission_id;
end;
$$;

-- The fee line as the form saves it: the rate, the status (deal_fees_guard refuses a step back), the invoice and the payment. Audited by
-- audit_money, changed keys only.
create function public.fee_update(p_fee_id bigint, p_rate_bp int, p_status text, p_invoice_ref text, p_invoiced_on date, p_paid_on date,
  p_paid_cents bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
begin
  select f.client_id into v_client_id from public.deal_fees f where f.id = p_fee_id;
  perform private.require_money(v_client_id);
  if p_rate_bp is null or p_rate_bp not between 0 and 5000 or p_status is null or p_status not in ('to_invoice', 'invoiced', 'paid', 'void') then
    raise exception 'Enter a rate from 0%% to 50%% and a status.' using errcode = '22023';
  end if;
  if p_paid_cents is not null and (p_paid_on is null or p_paid_cents not between 0 and 100000000000) then
    raise exception 'Enter the day the fee was paid with the amount paid.' using errcode = '22023';
  end if;
  update public.deal_fees f
  set rate_bp = p_rate_bp, status = p_status, invoice_ref = nullif(btrim(p_invoice_ref), ''), invoiced_on = p_invoiced_on, paid_on = p_paid_on,
      paid_cents = p_paid_cents
  where f.id = p_fee_id;
end;
$$;

revoke execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint), public.commission_record(bigint, bigint, date),
  public.commission_clawback(bigint, bigint, date, text), public.commission_returned(bigint, bigint, date),
  public.fee_update(bigint, int, text, text, date, date, bigint) from public, anon;
grant execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint), public.commission_record(bigint, bigint, date),
  public.commission_clawback(bigint, bigint, date, text), public.commission_returned(bigint, bigint, date),
  public.fee_update(bigint, int, text, text, date, date, bigint) to authenticated;
