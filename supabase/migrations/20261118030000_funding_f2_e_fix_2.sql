-- Task F2-E, the re-review's last fixes (ruling EN923). The committed migrations stay as they are; each re-created function starts from its
-- newest body (20261118010000_funding_f2_e_fix_1.sql), every guard, its security mode, search_path '' and grants kept.
--  * N2: public.watch_fee_record takes the fee only while the deal is still lost, its row held for share.
--  * N4: private.funding_watch_close's line names both ways a lost file leaves lost: "120-day watch cancelled: the file was reopened or
--    marked funded."

-- ---------------------------------------------------------------- N4: the cancel line

-- As 20261118010000_funding_f2_e_fix_1.sql, with N4's words.
create or replace function private.funding_watch_close(p_deal public.opportunities) returns void
language plpgsql set search_path = ''
as $$
declare
  w public.funding_watches;
begin
  update public.funding_watches x set cancelled_on = private.client_today(p_deal.client_id)
  where x.client_id = p_deal.client_id and x.opportunity_id = p_deal.id and x.outcome is null and x.cancelled_on is null
  returning x.* into w; -- at most one: one open watch per deal
  if w.id is null then
    return;
  end if;
  update public.tasks t set done_at = now() where t.client_id = w.client_id and t.id in (w.mid_task_id, w.end_task_id) and t.done_at is null;
  perform private.funding_watch_activity(w, '120-day watch cancelled: the file was reopened or marked funded.');
end;
$$;
revoke execute on function private.funding_watch_close(public.opportunities) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- N2: a lost file only

-- As 20261118010000_funding_f2_e_fix_1.sql, except (N2): the deal is still lost, its row held for share.
create or replace function public.watch_fee_record(p_watch_id bigint, p_lender_id bigint, p_funded_on date, p_funded_cents bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  w public.funding_watches;
  v_lender text;
  v_first date;
  v_scope jsonb;
  v_fee bigint;
begin
  select x.* into w from public.funding_watches x where x.id = p_watch_id;
  perform private.require_money(w.client_id); -- null (no such watch) is refused like a client out of reach
  select x.* into w from public.funding_watches x where x.id = p_watch_id for update;
  -- EN921 (M5): a watch that ended with nothing found still takes the fee; one that made its fee line, or was cancelled, does not
  if w.outcome = 'funded_elsewhere' or w.cancelled_on is not null then
    raise exception 'This watch has already ended.' using errcode = '22023';
  end if;
  -- EN923 (N2): only while the file is still closed as lost (a watch that ended with nothing found stays when the file reopens); the
  -- deal's row is held for share, so it cannot reopen or be marked funded under this call
  perform 1 from public.opportunities o where o.client_id = w.client_id and o.id = w.opportunity_id and o.status = 'lost' for share;
  if not found then
    raise exception 'This file is no longer closed as lost, so the watch takes no fee.' using errcode = '22023';
  end if;
  select l.name into v_lender from private.funding_watch_lenders(w.client_id, w.opportunity_id) l where l.lender_id = p_lender_id;
  if v_lender is null then
    raise exception 'That lender is not on this watch: it declined the file or never got it. Pick one of the lenders on the watch.' using errcode = '22023';
  end if;
  if p_funded_on is null or p_funded_on > private.client_today(w.client_id) or p_funded_on > w.ends_on
     or p_funded_cents is null or p_funded_cents not between 1 and 100000000000 then
    raise exception 'Enter the day they funded (today or earlier, and no later than the watch''s last day) and the amount funded.' using errcode = '22023';
  end if;
  -- EN921 (M4): not before the day that lender first got the file, on the client's calendar
  select (min(s.submitted_at) at time zone c.timezone)::date into v_first
  from public.submissions s join public.clients c on c.id = s.client_id
  where s.client_id = w.client_id and s.opportunity_id = w.opportunity_id and s.lender_id = p_lender_id and s.submitted_at is not null
  group by c.timezone;
  if p_funded_on < v_first then
    raise exception 'That lender got this file on %. Enter the day they funded, on or after it.', to_char(v_first, 'Mon FMDD, YYYY') using errcode = '22023';
  end if;
  select a.scope into v_scope from public.authorizations a where a.client_id = w.client_id and a.id = w.grant_id;
  if jsonb_typeof(v_scope -> 'fee_bp') is distinct from 'number' then
    raise exception 'The fee agreement this watch rests on is no longer on file, so no fee line can be made.' using errcode = '22023';
  end if;
  insert into public.deal_fees (client_id, opportunity_id, base_cents, rate_bp, basis, authorization_id, due_on)
  values (w.client_id, w.opportunity_id, p_funded_cents, (v_scope ->> 'fee_bp')::int, 'funded_amount', w.grant_id,
          case when jsonb_typeof(v_scope -> 'due_business_days') = 'number' then private.add_business_days(p_funded_on, (v_scope ->> 'due_business_days')::int) end)
  on conflict (client_id, opportunity_id) do nothing
  returning id into v_fee;
  if v_fee is null then
    raise exception 'This file already has a fee line, so the watch cannot make another.' using errcode = '22023';
  end if;
  update public.funding_watches x set outcome = 'funded_elsewhere', outcome_lender_id = p_lender_id, outcome_on = p_funded_on, fee_id = v_fee where x.id = w.id;
  update public.tasks t set done_at = now() where t.client_id = w.client_id and t.id in (w.mid_task_id, w.end_task_id) and t.done_at is null;
  perform private.funding_watch_activity(w, format('120-day watch: funded with %s on %s. Fee line made.', v_lender, to_char(p_funded_on, 'Mon FMDD, YYYY')));
  return v_fee;
end;
$$;
revoke execute on function public.watch_fee_record(bigint, bigint, date, bigint) from public, anon;
grant execute on function public.watch_fee_record(bigint, bigint, date, bigint) to authenticated;
