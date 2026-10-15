-- Task 94d fix round 2 (task-94d-re-review-1.md R1). 20261015002441_partner_commissions_fixes.sql stays as committed.
--  * payout_void, re-created from its newest body (20261015002441): a returned earned line whose deal fee was voided (the partner was never
--    paid by this payout, and the fee was refunded) stays approved only when its reversal was paid in a later payout (the line then gives
--    back what that reversal took off). Otherwise the line and any unpaid reversal (pending or approved) are cancelled with "The fee was
--    voided.", so the partner's open lines net to what is truly owed. This runs after the lines are locked and updated, so a reversal made by
--    a fee void that committed first is seen; a fee void that commits after finds the line approved and cancels it itself (no reversal).
-- Grants restated; same signature (no overload).

-- As in 20261015002441_partner_commissions_fixes.sql, plus R1 after the lines go back to approved.
create or replace function public.payout_void(p_client_id bigint, p_payout_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_payout public.payouts;
  v_ids bigint[];
  v_refs bigint[];
begin
  perform private.require_money(p_client_id);
  select y.* into v_payout from public.payouts y where y.client_id = p_client_id and y.id = p_payout_id;
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform 1 from public.partners x where x.client_id = p_client_id and x.id = v_payout.partner_id for update;
  select y.* into v_payout from public.payouts y where y.id = p_payout_id for update;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then
    raise exception 'Say why the payout is voided.' using errcode = '22023';
  end if;
  if v_payout.voided_at is not null then
    raise exception 'This payout is already voided.' using errcode = '22023';
  end if;
  with back as (
    update public.commission_lines l set status = 'approved', payout_id = null where l.client_id = p_client_id and l.payout_id = p_payout_id returning l.id
  )
  select array_agg(id) into v_ids from back;
  -- R1: the returned earned lines whose fee is void, unless their reversal was paid
  select array_agg(l.referral_id) into v_refs
  from public.commission_lines l
  join public.deal_fees f on f.client_id = l.client_id and f.opportunity_id = l.opportunity_id
  where l.client_id = p_client_id and l.id = any (coalesce(v_ids, '{}')) and l.kind = 'earned' and f.status = 'void'
    and not exists (select 1 from public.commission_lines r
                    where r.client_id = l.client_id and r.referral_id = l.referral_id and r.kind = 'reversal' and r.status = 'paid');
  if v_refs is not null then
    update public.commission_lines l set status = 'void', void_reason = 'The fee was voided.'
    where l.client_id = p_client_id and l.referral_id = any (v_refs)
      and ((l.kind = 'earned' and l.id = any (v_ids)) or (l.kind = 'reversal' and l.status in ('pending', 'approved')));
  end if;
  update public.payouts y set voided_at = now(), voided_by = (select auth.uid()), void_reason = btrim(p_reason) where y.id = p_payout_id;
end;
$$;

revoke execute on function public.payout_void(bigint, bigint, text) from public, anon, service_role;
grant execute on function public.payout_void(bigint, bigint, text) to authenticated;
