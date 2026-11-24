-- Task F2-E (funding F-2 spec revision 3, r3.1, §8; ruling EN920; EN870: lost or closed files only): the 120-day watch. The committed
-- migrations stay as they are; the one re-created function starts from its newest body, every guard, its security mode, search_path '' and
-- grants kept.
--  * public.funding_watches (new): one row per watch of a lost funding deal: the agreement grant it bills on, the window (the closing day on
--    the client's calendar and 120 calendar days on, clause 4), the midway and end tasks, the day the midway check was recorded, the outcome
--    (none, or funded_elsewhere with the lender, the day and the deal's fee line) and the day a reopened deal cancelled it. One open watch per
--    deal. Composite keys, each indexed; set-null keys in the column form. Members read their clients' watches; only the functions below
--    write them.
--  * private.funding_watch_lenders: the lenders a file is watched for, read from its submissions each time (never stored): each lender a
--    submission was sent to (submitted_at set) that did not decline, in the order they got it.
--  * An after update of status trigger on public.opportunities (private.funding_watch_status), which returns at once for a deal outside the
--    two funding pipelines; a deal turning lost calls private.funding_watch_open, a lost deal turning open or won private.funding_watch_close.
--    A watch opens only when the deal's contact holds a fee_terms grant in force whose scope has agreement_version, at least one lender is
--    watched, and the deal has no fee line yet (one per deal: a second could never be made). Its two tasks go to the deal's owner (else the
--    agency's owner, as deal_task) and say exactly what to ask. A reopened deal cancels its open watch and closes its open tasks; a watch
--    that ended in a fee line stays as it is, and so does the line.
--  * public.watch_nothing_found (any member of the client): before the last day it records the midway check (closes only the midway task);
--    on or after it the watch ends with nothing found and every open task closes.
--  * public.watch_fee_record (money grant): the client funded with a watched lender; the deal's one fee line on the grant's terms (its rate
--    of the amount funded, due its due_business_days after they funded, its late terms through the grant), which then follows F2-A's Fees
--    owed path. Refuses a lender not watched.
--  * public.funding_watches_list (any member): the client's watches not cancelled, with the business, the watched lenders and the midway day,
--    for Funding HQ's "Closed files we are watching" and the deal's headline. No money in it.
--  * public.deal_mark_funded, re-created from 20261117190000_funding_f2_d_advances.sql (§8.2): a file with a fee line from the watch (void or
--    not) is refused in words, and nothing is written.
--  * No backfill (§8.5).

-- ---------------------------------------------------------------- the table

create table public.funding_watches (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  opportunity_id bigint not null,
  grant_id bigint, -- the fee agreement's grant the watch bills on
  starts_on date not null, -- the closing day, the client's calendar
  ends_on date not null,
  mid_task_id bigint,
  end_task_id bigint,
  mid_done_on date, -- the midway check recorded ("Nothing found" before the last day)
  outcome text check (outcome in ('none', 'funded_elsewhere')),
  outcome_lender_id bigint,
  outcome_on date, -- nothing found: the day it was recorded; funded elsewhere: the day they funded
  fee_id bigint,
  cancelled_on date, -- the deal was reopened
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint funding_watches_window_check check (ends_on = starts_on + 120),
  constraint funding_watches_outcome_day_check check ((outcome is null) = (outcome_on is null) and (outcome is null or cancelled_on is null)),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade,
  foreign key (client_id, grant_id) references public.authorizations (client_id, id) on delete set null (grant_id),
  foreign key (client_id, mid_task_id) references public.tasks (client_id, id) on delete set null (mid_task_id),
  foreign key (client_id, end_task_id) references public.tasks (client_id, id) on delete set null (end_task_id),
  foreign key (client_id, outcome_lender_id) references public.lenders (client_id, id) on delete set null (outcome_lender_id),
  foreign key (client_id, fee_id) references public.deal_fees (client_id, id) on delete set null (fee_id)
);
create index funding_watches_deal_idx on public.funding_watches (client_id, opportunity_id);
create unique index funding_watches_open_key on public.funding_watches (client_id, opportunity_id) where outcome is null and cancelled_on is null;
create index funding_watches_grant_idx on public.funding_watches (client_id, grant_id) where grant_id is not null;
create index funding_watches_mid_task_idx on public.funding_watches (client_id, mid_task_id) where mid_task_id is not null;
create index funding_watches_end_task_idx on public.funding_watches (client_id, end_task_id) where end_task_id is not null;
create index funding_watches_lender_idx on public.funding_watches (client_id, outcome_lender_id) where outcome_lender_id is not null;
create index funding_watches_fee_idx on public.funding_watches (client_id, fee_id) where fee_id is not null;

create trigger set_updated_at before update on public.funding_watches for each row execute function private.set_updated_at();

alter table public.funding_watches enable row level security;
revoke all on public.funding_watches from public, anon, authenticated, service_role;
grant select on public.funding_watches to authenticated, service_role;
create policy funding_watches_select on public.funding_watches for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- the words the tasks use

-- The lenders a file is watched for (§8.2): each lender a submission of the deal was sent to that did not decline, in the order they got it.
create function private.funding_watch_lenders(p_client_id bigint, p_opportunity_id bigint) returns table (lender_id bigint, name text)
language sql stable set search_path = ''
as $$
  select s.lender_id, l.name
  from public.submissions s
  join public.lenders l on l.client_id = s.client_id and l.id = s.lender_id
  where s.client_id = p_client_id and s.opportunity_id = p_opportunity_id and s.submitted_at is not null and s.status <> 'declined'
  group by s.lender_id, l.name
  order by min(s.submitted_at), s.lender_id
$$;

-- "Harbor", "Harbor and Bayview", "Harbor, Bayview or Cedar" (the TS twin is either(), src/lib/funding/watch.ts)
create function private.funding_watch_either(p_names text[], p_word text) returns text
language sql immutable set search_path = ''
as $$
  select case when coalesce(cardinality(p_names), 0) < 2 then coalesce(p_names[1], '')
              else array_to_string(p_names[1:cardinality(p_names) - 1], ', ') || ' ' || p_word || ' ' || p_names[cardinality(p_names)] end
$$;

-- The business a deal is for, as Fees owed names it: its company, else its contact, else the deal's name.
create function private.funding_deal_business(p_client_id bigint, p_opportunity_id bigint) returns text
language sql stable set search_path = ''
as $$
  select coalesce(co.name, nullif(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), o.name)
  from public.opportunities o
  left join public.companies co on co.client_id = o.client_id and co.id = o.company_id
  left join public.contacts ct on ct.client_id = o.client_id and ct.id = o.contact_id
  where o.client_id = p_client_id and o.id = p_opportunity_id
$$;

revoke execute on function private.funding_watch_lenders(bigint, bigint), private.funding_watch_either(text[], text), private.funding_deal_business(bigint, bigint)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- opening and closing

-- A lost deal: the watch with its two tasks, when its contact signed the fee agreement (a grant in force whose scope has agreement_version),
-- at least one lender is watched, and the deal has no open watch and no fee line yet. Called by the status trigger only.
create function private.funding_watch_open(p_deal public.opportunities) returns void
language plpgsql set search_path = ''
as $$
declare
  v_grant bigint;
  v_names text[];
  v_business text;
  v_start date;
  v_tz text;
  v_owner uuid;
  v_mid bigint;
  v_end bigint;
begin
  if p_deal.contact_id is null
     or exists (select 1 from public.funding_watches w
                where w.client_id = p_deal.client_id and w.opportunity_id = p_deal.id and w.outcome is null and w.cancelled_on is null)
     or exists (select 1 from public.deal_fees f where f.client_id = p_deal.client_id and f.opportunity_id = p_deal.id) then
    return;
  end if;
  v_grant := private.authorization_in_force(p_deal.client_id, p_deal.contact_id, 'fee_terms', '{"agreement_version": 1}');
  select array_agg(l.name order by l.n) into v_names
  from private.funding_watch_lenders(p_deal.client_id, p_deal.id) with ordinality l (lender_id, name, n);
  if v_grant is null or v_names is null then
    return;
  end if;
  v_start := private.client_today(p_deal.client_id);
  v_business := private.funding_deal_business(p_deal.client_id, p_deal.id);
  select c.timezone, coalesce(p_deal.owner_user_id,
                              (select m.user_id from public.agency_members m where m.agency_id = c.agency_id and m.role = 'owner' order by m.created_at, m.user_id limit 1))
  into v_tz, v_owner
  from public.clients c where c.id = p_deal.client_id;
  insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
  values (p_deal.client_id, p_deal.contact_id, p_deal.id,
          format('Ask %s whether %s funded with them', private.funding_watch_either(v_names, 'and'), v_business),
          (v_start + 60 + time '17:00') at time zone v_tz, v_owner)
  returning id into v_mid;
  insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
  values (p_deal.client_id, p_deal.contact_id, p_deal.id,
          format('Last check for %s: did it fund with %s? The 120 days end today.', v_business, private.funding_watch_either(v_names, 'or')),
          (v_start + 120 + time '17:00') at time zone v_tz, v_owner)
  returning id into v_end;
  insert into public.funding_watches (client_id, opportunity_id, grant_id, starts_on, ends_on, mid_task_id, end_task_id)
  values (p_deal.client_id, p_deal.id, v_grant, v_start, v_start + 120, v_mid, v_end);
end;
$$;

-- A lost deal reopened (or marked funded): its open watch is cancelled and its open tasks closed. A watch that ended stays as it is.
create function private.funding_watch_close(p_deal public.opportunities) returns void
language sql set search_path = ''
as $$
  with w as (
    update public.funding_watches w set cancelled_on = private.client_today(p_deal.client_id)
    where w.client_id = p_deal.client_id and w.opportunity_id = p_deal.id and w.outcome is null and w.cancelled_on is null
    returning w.client_id, w.mid_task_id, w.end_task_id
  )
  update public.tasks t set done_at = now()
  from w
  where t.client_id = w.client_id and t.id in (w.mid_task_id, w.end_task_id) and t.done_at is null
$$;

-- The status trigger: at once for a deal outside the two funding pipelines (§8.2); writes the watch for any caller (a member's move, the
-- portal's Close my file as the service role), so it is a definer.
create function private.funding_watch_status() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id and c.pack_key = 'funding'
                 where p.id = new.pipeline_id and p.key in ('business_funding', 'personal_funding')) then
    return null;
  end if;
  if new.status = 'lost' then
    perform private.funding_watch_open(new);
  elsif old.status = 'lost' then
    perform private.funding_watch_close(new);
  end if;
  return null;
end;
$$;

revoke execute on function private.funding_watch_open(public.opportunities), private.funding_watch_close(public.opportunities), private.funding_watch_status()
  from public, anon, authenticated, service_role;

create trigger funding_watch after update of status on public.opportunities
  for each row when (old.status is distinct from new.status) execute function private.funding_watch_status();

-- ---------------------------------------------------------------- recording what staff found

-- The watch's activity on its deal, for every member's history: no amount in it (G8).
create function private.funding_watch_activity(w public.funding_watches, p_text text) returns void
language sql set search_path = ''
as $$
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  select w.client_id, o.contact_id, w.opportunity_id, 'system', jsonb_build_object('text', p_text), (select auth.uid())
  from public.opportunities o where o.client_id = w.client_id and o.id = w.opportunity_id
$$;
revoke execute on function private.funding_watch_activity(public.funding_watches, text) from public, anon, authenticated, service_role;

-- "Nothing found" (any member of the client): before the last day, the midway check (only the midway task closes, the watch stays open):
-- 'midway'; on or after it, the watch ends with nothing found and every open task closes: 'ended'.
create function public.watch_nothing_found(p_watch_id bigint) returns text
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
    update public.funding_watches x set mid_done_on = coalesce(x.mid_done_on, v_today) where x.id = w.id;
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

-- "They funded with one of these lenders" (money grant): a watched lender, the day they funded (today or earlier, and no later than the
-- watch's last day) and the amount funded. The deal's one fee line on the watch's grant: its rate of the amount funded (basis
-- funded_amount), due its due_business_days after they funded, its late terms read through the grant (F2-A). The watch keeps the line's
-- id and ends; its tasks close. Returns the fee line's id.
create function public.watch_fee_record(p_watch_id bigint, p_lender_id bigint, p_funded_on date, p_funded_cents bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  w public.funding_watches;
  v_lender text;
  v_scope jsonb;
  v_fee bigint;
begin
  select x.* into w from public.funding_watches x where x.id = p_watch_id;
  perform private.require_money(w.client_id); -- null (no such watch) is refused like a client out of reach
  select x.* into w from public.funding_watches x where x.id = p_watch_id for update;
  if w.outcome is not null or w.cancelled_on is not null then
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

-- ---------------------------------------------------------------- the list

-- The client's watches not cancelled, soonest end first: the deal, the business, the lenders watched now ([{id, name}], read from the
-- submissions), the window and the midway day, the midway check, the outcome with its lender's name and day, and the fee line's id. Any
-- member of the client; no money in it.
create function public.funding_watches_list(p_client_id bigint)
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
    order by w.ends_on, w.id;
end;
$$;
revoke execute on function public.funding_watches_list(bigint) from public, anon;
grant execute on function public.funding_watches_list(bigint) to authenticated;

-- ---------------------------------------------------------------- Mark funded

-- As 20261117190000_funding_f2_d_advances.sql, except (F2-E, §8.2): a file holding a fee line from the 120-day watch (void or not) is refused
-- in words before anything is written, so one fee line per deal stays.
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
    where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id and s.lender_id = p_lender_id and s.status in ('accepted', 'funded')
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
      raise exception 'Record the lender''s acceptance first: the client chose the offer, and the submission is marked accepted.' using errcode = '22023';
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

  -- the renewal check
  if v_renewal is not null then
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
