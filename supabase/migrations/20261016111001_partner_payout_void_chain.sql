-- Task 92-4 (C57, task-94d-re-review-2.md o1): a chained payout void left two lines that cancel out on a voided fee.
--   An earned line L is paid in payout P1, its fee is voided (a reversal R), R is paid in a later payout P2, P1 is voided (L comes back
--   approved: it gives back what R took off P2), then P2 is voided too. R came back approved while L was still open, so both stayed open
--   (+L, -R): the net was right, but staff and the partner saw two lines for nothing. Now a reversal that comes back from a voided payout
--   while its earned line is open, on a voided fee, is cancelled with that line ("The fee was voided."), as R1 already does in the other
--   order (P2 voided first, then P1).
-- payout_void is re-created from its newest body (20261015010912_partner_payout_void_fee.sql); only the R1 selection gains the returned
-- reversal, and the cancel matches the open lines of those referrals. Same signature (no overload); grants restated.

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
  -- R1: the returned earned lines whose fee is void, unless their reversal was paid;
  -- C57: and the returned reversals whose earned line is open (it came back from an earlier voided payout)
  select array_agg(distinct l.referral_id) into v_refs
  from public.commission_lines l
  join public.deal_fees f on f.client_id = l.client_id and f.opportunity_id = l.opportunity_id
  where l.client_id = p_client_id and l.id = any (coalesce(v_ids, '{}')) and f.status = 'void'
    and ((l.kind = 'earned'
          and not exists (select 1 from public.commission_lines r
                          where r.client_id = l.client_id and r.referral_id = l.referral_id and r.kind = 'reversal' and r.status = 'paid'))
      or (l.kind = 'reversal'
          and exists (select 1 from public.commission_lines e
                      where e.client_id = l.client_id and e.referral_id = l.referral_id and e.kind = 'earned' and e.status in ('pending', 'approved'))));
  if v_refs is not null then
    -- the referral's open earned line (one at most: commission_lines_earned_key) and its unpaid reversal
    update public.commission_lines l set status = 'void', void_reason = 'The fee was voided.'
    where l.client_id = p_client_id and l.referral_id = any (v_refs) and l.kind in ('earned', 'reversal') and l.status in ('pending', 'approved');
  end if;
  update public.payouts y set voided_at = now(), voided_by = (select auth.uid()), void_reason = btrim(p_reason) where y.id = p_payout_id;
end;
$$;

revoke execute on function public.payout_void(bigint, bigint, text) from public, anon, service_role;
grant execute on function public.payout_void(bigint, bigint, text) to authenticated;
