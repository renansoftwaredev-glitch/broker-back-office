-- Funding F-2, Part 10 (F2-3; spec §13): a short commission payout no longer closes the late-payout task. Earlier migrations stay as
-- committed; commission_record is a create or replace from its newest body (20261011025921_plans_final_fixes.sql), keeping its signature,
-- security mode and search_path, with its revoke and grant restated.
--  * The amount is the total received so far, as before. The task "Check the commission from <lender> arrived" closes only when that
--    total reaches the expected amount, or when nothing is expected. A short payout leaves it open, so Funding HQ's "late or short" keeps
--    counting the file, and a later record of the full total closes it. A task already done stays done.

-- As 20261011025921_plans_final_fixes.sql, except the late-payout task closes only on a payout that reaches the expected amount.
create or replace function public.commission_record(p_commission_id bigint, p_received_cents bigint, p_received_on date) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_clawed_back bigint;
  v_expected bigint;
  v_task_id bigint;
begin
  select m.client_id into v_client_id from public.commissions m where m.id = p_commission_id;
  perform private.require_money(v_client_id);
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4; PL1c): PL001 when the plan lacks it
  if p_received_cents is null or p_received_cents not between 1 and 100000000000 or p_received_on is null then
    raise exception 'Enter the amount received and the day it arrived.' using errcode = '22023';
  end if;
  select m.clawed_back_cents, m.expected_cents into v_clawed_back, v_expected from public.commissions m where m.id = p_commission_id for update;
  if p_received_cents < coalesce(v_clawed_back, 0) then
    raise exception 'The amount received cannot be less than the clawback.' using errcode = '22023';
  end if;
  update public.commissions m set received_cents = p_received_cents, received_on = p_received_on
  where m.id = p_commission_id
  returning m.late_task_id into v_task_id;
  if v_expected is null or p_received_cents >= v_expected then
    update public.tasks t set done_at = now() where t.client_id = v_client_id and t.id = v_task_id and t.done_at is null;
  end if;
end;
$$;

revoke execute on function public.commission_record(bigint, bigint, date) from public, anon;
grant execute on function public.commission_record(bigint, bigint, date) to authenticated;
