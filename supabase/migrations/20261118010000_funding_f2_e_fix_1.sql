-- Task F2-E fix round 1 (ruling EN921). The committed migrations stay as they are; each re-created function starts from its newest body
-- (20261117230000_funding_f2_e_watch.sql), every guard, its security mode, search_path '' and grants kept.
--  * M1: the fee agreement is a business funding document, so private.funding_watch_status opens watches on business funding files only;
--    its early return still covers both funding pipelines (a reopened personal funding file has no watch to cancel).
--  * M6: private.funding_watch_close writes "120-day watch cancelled: the file reopened." to the deal's history when it cancels one.
--  * M3: public.watch_nothing_found pressed again before the last day, once the midway check is saved, writes nothing and returns
--    'already'.
--  * M4, M5: public.watch_fee_record refuses a funded day before that lender first got the file (its first submitted_at, on the client's
--    calendar), and takes the fee on a watch that ended with nothing found (outcome none turns into funded_elsewhere): clause 4 makes the
--    fee due whenever we learn of it, for a funding within the 120 days.
--  * M7: public.funding_watches_list takes an optional p_opportunity_id: with it, that deal's watches not cancelled (the deal page); without
--    it, the open watches only (Funding HQ). The signature changes, so the old function is dropped first.

-- ---------------------------------------------------------------- M1: business funding only

create or replace function private.funding_watch_status() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  select p.key into v_key
  from public.pipelines p join public.clients c on c.id = p.client_id and c.pack_key = 'funding'
  where p.id = new.pipeline_id and p.key in ('business_funding', 'personal_funding');
  if v_key is null then
    return null;
  end if;
  if new.status = 'lost' then
    if v_key = 'business_funding' then -- EN921 (M1): the fee agreement is a business funding document
      perform private.funding_watch_open(new);
    end if;
  elsif old.status = 'lost' then
    perform private.funding_watch_close(new);
  end if;
  return null;
end;
$$;
revoke execute on function private.funding_watch_status() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M6: the reopen line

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
  perform private.funding_watch_activity(w, '120-day watch cancelled: the file reopened.');
end;
$$;
revoke execute on function private.funding_watch_close(public.opportunities) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M3: pressed again

create or replace function public.watch_nothing_found(p_watch_id bigint) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  w public.funding_watches;
  v_today date;
begin
  select x.* into w from public.funding_watches x where x.id = p_watch_id;
  perform private.require_client_access(w.client_id); -- null (no such watch) is refused like a client out of reach
  select x.* into w from public.funding_watches x where x.id = p_watch_id for update;
  if w.outcome is not null or w.cancelled_on is not null then
    raise exception 'This watch has already ended.' using errcode = '22023';
  end if;
  v_today := private.client_today(w.client_id);
  if v_today < w.ends_on then
    if w.mid_done_on is not null then
      return 'already'; -- EN921 (M3): saved before; nothing new until the last day
    end if;
    update public.funding_watches x set mid_done_on = v_today where x.id = w.id;
    update public.tasks t set done_at = now() where t.client_id = w.client_id and t.id = w.mid_task_id and t.done_at is null;
    perform private.funding_watch_activity(w, '120-day watch: nothing found at the midway check. The watch stays open.');
    return 'midway';
  end if;
  update public.funding_watches x set outcome = 'none', outcome_on = v_today where x.id = w.id;
  update public.tasks t set done_at = now() where t.client_id = w.client_id and t.id in (w.mid_task_id, w.end_task_id) and t.done_at is null;
  perform private.funding_watch_activity(w, '120-day watch ended: nothing found.');
  return 'ended';
end;
$$;
revoke execute on function public.watch_nothing_found(bigint) from public, anon;
grant execute on function public.watch_nothing_found(bigint) to authenticated;

-- ---------------------------------------------------------------- M4, M5: the funded day, and a fee after nothing found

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

-- ---------------------------------------------------------------- M7: the list, by deal

drop function public.funding_watches_list(bigint);

-- The client's watches, soonest end first: with p_opportunity_id, that deal's watches not cancelled (the deal page); without it, the open
-- watches only (Funding HQ). Each with the business, the lenders watched now ([{id, name}], read from the submissions), the window and the
-- midway day, the midway check, the outcome with its lender's name and day, and the fee line's id. Any member of the client; no money in it.
create function public.funding_watches_list(p_client_id bigint, p_opportunity_id bigint default null)
returns table (watch_id bigint, opportunity_id bigint, business text, lenders jsonb, starts_on date, ends_on date, mid_on date, mid_done_on date,
               outcome text, outcome_lender text, outcome_on date, fee_id bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  return query
    select w.id, w.opportunity_id, private.funding_deal_business(w.client_id, w.opportunity_id),
           coalesce((select jsonb_agg(jsonb_build_object('id', l.lender_id, 'name', l.name) order by l.n)
                     from private.funding_watch_lenders(w.client_id, w.opportunity_id) with ordinality l (lender_id, name, n)), '[]'::jsonb),
           w.starts_on, w.ends_on, w.starts_on + 60, w.mid_done_on, w.outcome, ol.name, w.outcome_on, w.fee_id
    from public.funding_watches w
    left join public.lenders ol on ol.client_id = w.client_id and ol.id = w.outcome_lender_id
    where w.client_id = p_client_id and w.cancelled_on is null
      and case when p_opportunity_id is null then w.outcome is null else w.opportunity_id = p_opportunity_id end
    order by w.ends_on, w.id;
end;
$$;
revoke execute on function public.funding_watches_list(bigint, bigint) from public, anon;
grant execute on function public.funding_watches_list(bigint, bigint) to authenticated;
