-- Task 33: the AI step's cost guard. AI runs on Trifecta's own Anthropic key (FR68, PR10) for clients with the AI add-on
-- (client_billing.ai_addon, Task 25; the agency's own alert client counts as having it). Each client's use is kept per calendar month (UTC)
-- in millionths of a cent, and the engine stops AI steps at messaging_settings.ai_monthly_cap_cents [A] ($20.00 by default).
-- No function is re-created here.

-- ---------------------------------------------------------------- the use, per client per month

create table public.ai_usage (
  client_id bigint not null references public.clients (id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  cost_microcents bigint not null default 0 check (cost_microcents >= 0),
  calls int not null default 0 check (calls >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, month)
);
create trigger set_updated_at before update on public.ai_usage for each row execute function private.set_updated_at();

alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated, service_role;
grant select on public.ai_usage to authenticated;
grant select, insert, update, delete on public.ai_usage to service_role;
create policy ai_usage_select on public.ai_usage for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- the cap, with the other sending rules

alter table public.messaging_settings
  add column ai_monthly_cap_cents int not null default 2000 check (ai_monthly_cap_cents >= 0);
-- owners and admins set it (messaging_settings' insert and update policies); the earlier column grants stay
grant insert (ai_monthly_cap_cents), update (ai_monthly_cap_cents) on public.messaging_settings to authenticated;

-- ---------------------------------------------------------------- the engine's two calls (service role)

-- One AI call's cost added to this month's row; answers the month's total. The model is checked so a typo never counts as a call.
create function public.ai_usage_add(p_client_id bigint, p_model text, p_cost bigint) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_total bigint;
begin
  if p_client_id is null or p_cost is null or p_cost < 0 or coalesce(p_model, '') !~ '^claude-[a-z0-9-]{1,60}$' then
    raise exception 'ai_usage_add needs a client, a Claude model and a cost of zero or more' using errcode = '22023';
  end if;
  insert into public.ai_usage as u (client_id, month, cost_microcents, calls)
  values (p_client_id, date_trunc('month', now() at time zone 'utc')::date, p_cost, 1)
  on conflict (client_id, month) do update set cost_microcents = u.cost_microcents + excluded.cost_microcents, calls = u.calls + 1
  returning u.cost_microcents into v_total;
  return v_total;
end;
$$;
revoke execute on function public.ai_usage_add(bigint, text, bigint) from public, anon, authenticated;
grant execute on function public.ai_usage_add(bigint, text, bigint) to service_role;

-- What an AI step checks before it calls anything: the add-on (or the agency's own client), the add-on's tier, the pack's hipaa flag, its
-- ai_scripts never lines and jobs (the guardrails and approved facts of the prompt), this month's use and the cap. Null for no such client.
create function public.ai_step_facts(p_client_id bigint) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'addon', b.ai_addon is not null or a.alert_client_id is not distinct from c.id,
    'tier', b.ai_addon,
    'hipaa', coalesce(p.definition -> 'compliance_flags', '[]'::jsonb) ? 'hipaa',
    'never', case when jsonb_typeof(p.definition #> '{extensions,ai_scripts,never}') = 'array' then p.definition #> '{extensions,ai_scripts,never}' else '[]'::jsonb end,
    'jobs', case when jsonb_typeof(p.definition #> '{extensions,ai_scripts,jobs}') = 'array' then p.definition #> '{extensions,ai_scripts,jobs}' else '[]'::jsonb end,
    'used_microcents', coalesce(u.cost_microcents, 0),
    'cap_cents', coalesce(m.ai_monthly_cap_cents, 2000))
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  left join public.client_billing b on b.client_id = c.id
  left join public.packs p on p.key = c.pack_key and p.version = c.pack_version
  left join public.messaging_settings m on m.client_id = c.id
  left join public.ai_usage u on u.client_id = c.id and u.month = date_trunc('month', now() at time zone 'utc')::date
  where c.id = p_client_id;
$$;
revoke execute on function public.ai_step_facts(bigint) from public, anon, authenticated;
grant execute on function public.ai_step_facts(bigint) to service_role;
