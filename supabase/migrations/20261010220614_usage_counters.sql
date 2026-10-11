-- AI usage meter and client_entitlements (plans plan Task 3; spec §7, §9.1, §13; rulings FR62, FR66, FR69, FR73). Earlier migrations stay as
-- committed.
--  * usage_counters: what a client used of a metered metric in a calendar month of its own time zone. Owners and admins read it; only
--    usage_take writes it.
--  * private.usage_take: counts use under a row lock against the cap of the client's AI tier (private.client_setup), answering 'ok' or
--    'limit'. A definer that does AI work calls it after its own checks; public.usage_take is the same for the service role (the engine, the
--    receptionist's call hook).
--  * public.client_entitlements: for each listed client the caller reaches, whether everything is on, the module keys that are on and this
--    month's usage against each cap. No plan name and no price, so staff may read it.

-- ---------------------------------------------------------------- usage_counters

create table public.usage_counters (
  client_id bigint not null references public.clients (id) on delete cascade,
  metric text not null check (metric ~ '^[a-z][a-z0-9_]*$'),
  month date not null check (extract(day from month) = 1), -- the 1st of the calendar month in the client's time zone
  used bigint not null default 0 check (used >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, metric, month)
);

create trigger set_updated_at before update on public.usage_counters for each row execute function private.set_updated_at();

alter table public.usage_counters enable row level security;
revoke all on public.usage_counters from anon, authenticated, service_role;
grant select on public.usage_counters to authenticated;
grant select, insert, update, delete on public.usage_counters to service_role;
create policy usage_counters_select on public.usage_counters for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));
-- No write policy and no write grant for authenticated: usage_take (security definer) writes it.

-- ---------------------------------------------------------------- the month and the take

-- The 1st of the calendar month that p_at falls in, in the client's time zone (clients.timezone is validated on write); null for an
-- unknown client.
create function private.usage_month(p_client_id bigint, p_at timestamptz default now()) returns date
language sql stable security definer set search_path = ''
as $$
  select date_trunc('month', p_at at time zone c.timezone)::date from public.clients c where c.id = p_client_id;
$$;

-- Takes p_qty of p_metric for the client this month (spec §7.2). The caller has made its own access check: no user is involved here, so a
-- definer calls it after its checks and public.usage_take calls it for the service role. 22023 for a quantity outside 1 to 100,000 or a
-- metric that is not a key; 42501 for an unknown client.
-- The counter row is made if missing, then read with `for update`, so two calls at once for the last unit take turns: the second reads
-- the first's count. The cap is client_setup's caps -> metric (spec §9.1), read after the lock so a tier or location change applies at once:
-- an own account or a JSON null is no cap; a metric missing from the caps has none to use (0).
--   'ok'    within the cap; counted.
--   'limit' beyond it; counted only when p_always (minutes after a call that already happened), else not.
create function private.usage_take(p_client_id bigint, p_metric text, p_qty int, p_always boolean) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_month date;
  v_used bigint;
  v_setup jsonb;
  v_cap jsonb;
  v_fits boolean;
begin
  if p_qty is null or p_qty not between 1 and 100000 then
    raise exception 'Choose a quantity from 1 to 100,000.' using errcode = '22023';
  end if;
  if p_metric is null or p_metric !~ '^[a-z][a-z0-9_]*$' then
    raise exception 'Choose a usage metric by its key.' using errcode = '22023';
  end if;
  v_month := private.usage_month(p_client_id);
  if v_month is null then
    raise exception 'client not found' using errcode = '42501';
  end if;

  insert into public.usage_counters (client_id, metric, month) values (p_client_id, p_metric, v_month) on conflict do nothing;
  select u.used into v_used from public.usage_counters u
  where u.client_id = p_client_id and u.metric = p_metric and u.month = v_month
  for update;
  if not found then
    raise exception 'client not found' using errcode = '42501'; -- the client was deleted while this call waited
  end if;

  v_setup := private.client_setup(p_client_id);
  v_cap := v_setup -> 'caps' -> p_metric;
  if coalesce((v_setup ->> 'internal')::boolean, false) or jsonb_typeof(v_cap) = 'null' then
    v_fits := true;
  elsif jsonb_typeof(v_cap) = 'number' then
    v_fits := v_used + p_qty <= (v_cap #>> '{}')::numeric;
  else
    v_fits := false;
  end if;

  if v_fits or coalesce(p_always, false) then
    update public.usage_counters u set used = u.used + p_qty
    where u.client_id = p_client_id and u.metric = p_metric and u.month = v_month;
  end if;
  return case when v_fits then 'ok' else 'limit' end;
end;
$$;

-- The same for the service role only: no member may spend or inflate a client's cap through the API.
create function public.usage_take(p_client_id bigint, p_metric text, p_qty int, p_always boolean default false) returns text
language sql security definer set search_path = ''
as $$
  select private.usage_take(p_client_id, p_metric, p_qty, p_always);
$$;

revoke execute on function private.usage_month(bigint, timestamptz) from public, anon, authenticated, service_role;
revoke execute on function private.usage_take(bigint, text, int, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.usage_take(bigint, text, int, boolean) from public, anon, authenticated;
grant execute on function public.usage_take(bigint, text, int, boolean) to service_role;

-- ---------------------------------------------------------------- client_entitlements

-- For each listed client the caller reaches (aal2, through accessible_client_ids), or every listed client that exists for the service role:
--  * all_modules: the client is Trifecta's own account (everything is on).
--  * modules: the core keys and the keys client_setup lists, sorted.
--  * usage: one entry per metric in the client's caps, {"used": this month's count or 0, "included": the cap}; the cap is null for an own
--    account, 0 for a client with no AI tier.
-- No plan name and no price: the plan is for owners and admins (client_plans). A listed id twice, or an id that is no client, gives no
-- extra row. A client with no plan row reads as no plan and no tier, so only the core keys and a cap of 0.
-- ponytail: computes client_setup (offer merge, location count) once per listed client per call; the app calls it for the clients it lists
-- on each full page load. Fine for today's few clients; a list of hundreds wants one set-based query (one offer read per agency).
create function public.client_entitlements(p_client_ids bigint[])
returns table (client_id bigint, all_modules boolean, modules text[], usage jsonb)
language sql stable security definer set search_path = ''
as $$
  select c.id,
         (s.setup ->> 'internal')::boolean,
         array(select m.key
               from (select unnest(array['crm', 'automations']) union select jsonb_array_elements_text(s.setup -> 'modules')) m (key)
               order by m.key collate "C"),
         coalesce((select jsonb_object_agg(k.key, jsonb_build_object('used', coalesce(u.used, 0), 'included', k.value))
                   from jsonb_each(s.setup -> 'caps') k
                   left join public.usage_counters u on u.client_id = c.id and u.metric = k.key and u.month = s.month), '{}')
  from public.clients c
  cross join lateral (select private.client_setup(c.id) as setup, private.usage_month(c.id) as month) s
  where c.id = any (p_client_ids)
    and ((select auth.role()) = 'service_role' or c.id = any (array(select private.accessible_client_ids())))
  order by c.id;
$$;

revoke execute on function public.client_entitlements(bigint[]) from public, anon;
grant execute on function public.client_entitlements(bigint[]) to authenticated, service_role;
