-- Engine Task 36, fix round 1 (task-36-review.md).
--  * C-1: an estimate never holds a provider invoice or a pay link (invoices_estimate_shape gains both), so no path can take money against
--    the estimate itself; "Create a payment link" for an estimate's total links the invoice it made (executors.ts).
--  * I-1: public.estimate_decide re-created from 20261015113101_estimates.sql: an acceptance on a deal that already has another invoice or
--    payment link answers review = true, so the page leaves the made invoice a draft and the owners and admins check it.
--  * I-3: on acceptance the estimate's coupon use moves to the invoice it made; public.coupon_redeem re-created from its newest body
--    (20261015062201_invoice_money.sql) counts only uses that hold (not on a void, declined or expired invoice or estimate). Grants restated.
--  * M-2: a status-only client's decline note leaves the reason (which may name amounts) on the estimate (EN10).

alter table public.invoices drop constraint invoices_estimate_shape;
alter table public.invoices add constraint invoices_estimate_shape check (
  case when kind = 'estimate'
       then status in ('draft', 'open', 'accepted', 'declined', 'expired', 'void') and amount_paid_cents = 0 and repeat_plan is null
            and deal_fee_id is null and estimate_id is null and installment_of is null and parent_invoice_id is null
            and provider_invoice_id is null and hosted_url is null
       else status not in ('accepted', 'declined', 'expired') and expires_on is null and decided_at is null and decline_reason is null end);

-- As in 20261015062201_invoice_money.sql; a use on a void invoice, or on a declined or expired estimate, no longer counts.
create or replace function public.coupon_redeem(p_coupon_id bigint, p_contact_id bigint, p_invoice_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  k public.coupons;
  v_today date;
begin
  select * into k from public.coupons x where x.id = p_coupon_id;
  if not found or not private.has_client_access(k.client_id) or not k.client_id = any (array(select private.payment_reader_ids())) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not exists (select 1 from public.invoices i where i.client_id = k.client_id and i.id = p_invoice_id and i.status = 'draft'
                 and i.contact_id is not distinct from p_contact_id) then
    raise exception 'not a draft invoice of this contact' using errcode = '22023';
  end if;
  select * into k from public.coupons x where x.id = p_coupon_id for update;
  if exists (select 1 from public.coupon_redemptions r where r.coupon_id = k.id and r.invoice_id = p_invoice_id) then
    return true;
  end if;
  select (now() at time zone c.timezone)::date into v_today from public.clients c where c.id = k.client_id;
  if not k.active or k.starts_on > v_today or k.ends_on < v_today
     or k.max_redemptions <= (select count(*) from public.coupon_redemptions r join public.invoices i on i.client_id = r.client_id and i.id = r.invoice_id
                              where r.coupon_id = k.id and i.status not in ('void', 'declined', 'expired'))
     or (p_contact_id is not null
         and k.limit_per_contact <= (select count(*) from public.coupon_redemptions r join public.invoices i on i.client_id = r.client_id and i.id = r.invoice_id
                                     where r.coupon_id = k.id and r.contact_id = p_contact_id and i.status not in ('void', 'declined', 'expired'))) then
    return false;
  end if;
  insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (k.client_id, k.id, p_contact_id, p_invoice_id);
  return true;
end;
$$;
revoke execute on function public.coupon_redeem(bigint, bigint, bigint) from public, anon, service_role;
grant execute on function public.coupon_redeem(bigint, bigint, bigint) to authenticated;

-- As in 20261015113101_estimates.sql, with the review flag (I-1), the coupon's use moved to the made invoice (I-3) and a status-only
-- client's decline note (M-2).
create or replace function public.estimate_decide(p_token text, p_choice text, p_reason text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  e public.invoices;
  c public.clients;
  s public.payment_settings;
  v_today date;
  v_plan jsonb;
  v_inv bigint;
  v_reason text;
  v_deal public.opportunities;
  v_won bigint;
  v_status_only boolean;
  v_review boolean;
begin
  if p_choice is null or p_choice not in ('accept', 'decline') then
    raise exception 'Accept or decline.' using errcode = '22023';
  end if;
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  select * into e from public.invoices x where x.link_token_hash = sha256(convert_to(p_token, 'UTF8')) and x.kind = 'estimate' for update;
  if not found or e.status = 'draft' then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  select * into c from public.clients x where x.id = e.client_id and x.deleted_at is null;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if e.status = 'void' then
    return jsonb_build_object('outcome', 'void');
  end if;
  if e.status <> 'open' then
    return jsonb_build_object('outcome', 'already', 'status', e.status, 'client_id', e.client_id,
                              'invoice_id', (select x.id from public.invoices x where x.client_id = e.client_id and x.estimate_id = e.id));
  end if;
  v_today := (now() at time zone c.timezone)::date;
  if e.expires_on < v_today then
    update public.invoices x set status = 'expired' where x.id = e.id;
    perform private.engine_emit(e.client_id, 'estimate.expired', 'invoice', e.id, e.contact_id, '{"match": {"kind": "estimate"}}'::jsonb);
    return jsonb_build_object('outcome', 'expired');
  end if;
  select * into s from public.payment_settings x where x.client_id = e.client_id;
  v_status_only := c.pack_key in ('funding', 'credit-repair');

  if p_choice = 'decline' then
    v_reason := nullif(left(btrim(private.redact_text(left(coalesce(p_reason, ''), 2000))), 500), '');
    update public.invoices x set status = 'declined', decided_at = now(), decline_reason = v_reason where x.id = e.id;
    perform private.engine_emit(e.client_id, 'estimate.declined', 'invoice', e.id, e.contact_id, '{"match": {"kind": "estimate"}}'::jsonb);
    if e.contact_id is not null or e.opportunity_id is not null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body)
      values (e.client_id, e.contact_id, e.opportunity_id, 'note',
              jsonb_build_object('text', format('Estimate %s declined. %s', e.number,
                case when v_reason is null then 'No reason given.'
                     -- review M-2: every member reads notes; a status-only client's reason (it may name amounts) stays on the estimate (EN10)
                     when v_status_only then 'Their reason is on the estimate.'
                     else 'Their reason: ' || v_reason end)));
    end if;
    perform private.estimate_tell(e, format('Estimate %s was declined', e.number));
    perform private.audit(c.agency_id, e.client_id, 'estimate.declined', 'invoice', e.id::text, null, null, null);
    return jsonb_build_object('outcome', 'declined', 'client_id', e.client_id);
  end if;

  update public.invoices x set status = 'accepted', decided_at = now() where x.id = e.id;
  -- review I-1: the deal already has another payment request (an invoice or payment link, a deposit_on_won link among them): the invoice is
  -- made but held as a draft for the owners to check, never opened by the page, so the customer is not billed twice
  v_review := e.opportunity_id is not null and exists (
    select 1 from public.invoices x where x.client_id = e.client_id and x.opportunity_id = e.opportunity_id and x.kind in ('invoice', 'payment_link')
    and x.status <> 'void' and x.estimate_id is distinct from e.id);
  -- the plan it names counts from the day it is accepted
  v_plan := case when e.split_plan is not null then jsonb_set(e.split_plan, '{first_due}', to_jsonb(v_today::text)) end;
  insert into public.invoices (client_id, contact_id, opportunity_id, provider, status, kind, total_cents, subtotal_cents, lines, description,
                               discount, discount_cents, coupon_id, coupon_code, coupon_cents, taxes, tax_cents, tax_inclusive, due_on, title,
                               terms, split_plan, estimate_id)
  values (e.client_id, e.contact_id, e.opportunity_id, e.provider, 'draft', 'invoice', e.total_cents, e.subtotal_cents, e.lines, e.description,
          e.discount, e.discount_cents, e.coupon_id, e.coupon_code, e.coupon_cents, e.taxes, e.tax_cents, e.tax_inclusive,
          case when v_plan is null then v_today + coalesce(s.invoice_due_days, 30) end, coalesce(s.invoice_title, 'Invoice'), e.terms, v_plan, e.id)
  returning id into v_inv;
  -- review I-3: the coupon's one use follows the money to the invoice
  update public.coupon_redemptions r set invoice_id = v_inv where r.client_id = e.client_id and r.invoice_id = e.id;
  if v_plan is not null then
    perform private.installments_make(v_inv, null);
  end if;
  perform private.engine_emit(e.client_id, 'estimate.accepted', 'invoice', e.id, e.contact_id, '{"match": {"kind": "estimate"}}'::jsonb);

  -- its open deal is won, as a paid invoice's is (payment_effects): never a funding pipeline's; a status-only client's value stays (EN159)
  if e.opportunity_id is not null then
    select * into v_deal from public.opportunities o where o.client_id = e.client_id and o.id = e.opportunity_id for update;
    if v_deal.status = 'open'
       and not exists (select 1 from public.pipelines pl where pl.id = v_deal.pipeline_id and pl.key in ('business_funding', 'personal_funding')) then
      select st.id into v_won from public.pipeline_stages st where st.pipeline_id = v_deal.pipeline_id and st.kind = 'won' order by st.position, st.id limit 1;
      if v_won is not null then
        begin
          update public.opportunities o
          set stage_id = v_won, status = 'won', closed_at = now(), value_cents = case when v_status_only then o.value_cents else e.total_cents end
          where o.id = v_deal.id;
          insert into public.activities (client_id, contact_id, opportunity_id, type, body)
          values (e.client_id, v_deal.contact_id, v_deal.id, 'stage_change', jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_won));
        exception when others then
          -- the acceptance stands and the deal stays where it was; the funding guard's refusal is expected, anything else is said
          if sqlstate <> 'CR024' then
            raise warning 'estimate_decide: the deal % was not moved (%)', v_deal.id, sqlstate;
          end if;
        end;
      end if;
    end if;
  end if;
  if e.contact_id is not null or e.opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (e.client_id, e.contact_id, e.opportunity_id, 'system', jsonb_build_object('text', format('Estimate %s accepted', e.number)));
  end if;
  perform private.estimate_tell(e, format('Estimate %s was accepted', e.number));
  perform private.audit(c.agency_id, e.client_id, 'estimate.accepted', 'invoice', e.id::text, null, jsonb_build_object('invoice_id', v_inv), null);
  return jsonb_build_object('outcome', 'accepted', 'client_id', e.client_id, 'invoice_id', v_inv, 'review', v_review);
end;
$$;
revoke execute on function public.estimate_decide(text, text, text) from public, anon, authenticated;
grant execute on function public.estimate_decide(text, text, text) to service_role;
