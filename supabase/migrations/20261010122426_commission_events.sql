-- Funding Task 27, fix round 1 (review I1, ruling FR53): every clawback and every return is kept as its own event, with its amount, date
-- and (for a clawback) reason (spec §9.2 "clawback events (amount, reason, date)"). Before this, a second clawback replaced the first.
--  * commission_events: one row per clawback or return, written only by commission_clawback and commission_returned (FR49: members read
--    them under the money rule and never write them), each insert audited by audit_money (money.commission_events.insert).
--  * commission_clawback and commission_returned (signatures and grants unchanged) add an event, then keep the commission's columns as
--    running totals: clawed_back_cents / returned_cents the sum of its events, clawed_back_on / returned_on the newest event's date, and
--    clawback_reason the newest clawback's reason. The caps hold on the totals: clawed back at most received, returned at most clawed back.
-- No backfill: Task 26 is not deployed, so no clawback predates the table outside local test data.

create table public.commission_events (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  commission_id bigint not null,
  kind text not null check (kind in ('clawback', 'returned')),
  cents bigint not null check (cents between 1 and 100000000000),
  on_date date not null,
  reason text check (char_length(btrim(reason)) between 1 and 500),
  created_by uuid default auth.uid(), -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint commission_events_clawback_reason_check check (kind <> 'clawback' or reason is not null),
  foreign key (client_id, commission_id) references public.commissions (client_id, id) on delete cascade
);
create index commission_events_commission_idx on public.commission_events (client_id, commission_id);

create trigger set_updated_at before update on public.commission_events for each row execute function private.set_updated_at();
-- CR020: the free text
create trigger reject_sensitive_reason before insert or update of reason on public.commission_events
  for each row execute function private.reject_sensitive('reason');
-- every event, as written; the reason as "changed" (m8)
create trigger audit_money after insert on public.commission_events
  for each row execute function private.audit_money('kind', 'cents', 'on_date', '~reason');

alter table public.commission_events enable row level security;
revoke all on public.commission_events from anon, authenticated, service_role;
grant select on public.commission_events to authenticated;
grant select, insert, update, delete on public.commission_events to service_role;
create policy commission_events_select on public.commission_events for select to authenticated
  using (client_id = any (array(select private.money_client_ids())));

-- ---------------------------------------------------------------- the two definers

-- As 20261010094949_funding_money.sql, except: the clawback is an event, and the cap holds on the total.
create or replace function public.commission_clawback(p_commission_id bigint, p_cents bigint, p_on date, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_received bigint;
begin
  select m.client_id into v_client_id from public.commissions m where m.id = p_commission_id;
  perform private.require_money(v_client_id);
  if p_cents is null or p_cents not between 1 and 100000000000 or p_on is null or coalesce(btrim(p_reason), '') = '' then
    raise exception 'Enter the amount clawed back, the day and the reason.' using errcode = '22023';
  end if;
  select m.received_cents into v_received from public.commissions m where m.id = p_commission_id for update;
  if coalesce((select sum(e.cents) from public.commission_events e
               where e.client_id = v_client_id and e.commission_id = p_commission_id and e.kind = 'clawback'), 0) + p_cents > coalesce(v_received, 0) then
    raise exception 'Clawbacks cannot add up to more than the commission received.' using errcode = '22023';
  end if;
  insert into public.commission_events (client_id, commission_id, kind, cents, on_date, reason)
  values (v_client_id, p_commission_id, 'clawback', p_cents, p_on, btrim(p_reason));
  update public.commissions m
  set (clawed_back_cents, clawed_back_on, clawback_reason) = (
    select sum(e.cents), max(e.on_date), (array_agg(e.reason order by e.on_date desc, e.id desc))[1]
    from public.commission_events e
    where e.client_id = v_client_id and e.commission_id = p_commission_id and e.kind = 'clawback')
  where m.id = p_commission_id;
end;
$$;

-- As 20261010094949_funding_money.sql, except: the return is an event, and the cap holds on the totals.
create or replace function public.commission_returned(p_commission_id bigint, p_cents bigint, p_on date) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_clawed_back bigint;
begin
  select m.client_id into v_client_id from public.commissions m where m.id = p_commission_id;
  perform private.require_money(v_client_id);
  if p_cents is null or p_cents not between 1 and 100000000000 or p_on is null then
    raise exception 'Enter the amount returned and the day.' using errcode = '22023';
  end if;
  select m.clawed_back_cents into v_clawed_back from public.commissions m where m.id = p_commission_id for update;
  if coalesce((select sum(e.cents) from public.commission_events e
               where e.client_id = v_client_id and e.commission_id = p_commission_id and e.kind = 'returned'), 0) + p_cents > coalesce(v_clawed_back, 0) then
    raise exception 'Returns cannot add up to more than the clawbacks.' using errcode = '22023';
  end if;
  insert into public.commission_events (client_id, commission_id, kind, cents, on_date)
  values (v_client_id, p_commission_id, 'returned', p_cents, p_on);
  update public.commissions m
  set (returned_cents, returned_on) = (
    select sum(e.cents), max(e.on_date)
    from public.commission_events e
    where e.client_id = v_client_id and e.commission_id = p_commission_id and e.kind = 'returned')
  where m.id = p_commission_id;
end;
$$;

revoke execute on function public.commission_clawback(bigint, bigint, date, text), public.commission_returned(bigint, bigint, date) from public, anon;
grant execute on function public.commission_clawback(bigint, bigint, date, text), public.commission_returned(bigint, bigint, date) to authenticated;
