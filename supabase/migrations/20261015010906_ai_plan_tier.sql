-- Task 33 fix round 1 (EN217, review I1 and M9): a client has AI when its plan gives it an AI tier (private.client_setup: the client's own
-- tier, else its plan's: Starter AI Plus, Growth and Complete AI Pro), or Stripe's AI add-on is set (client_billing.ai_addon, Task 25), or
-- it is the agency's own client. A plan's tier is counted against the plan's written replies (usage_take 'ai_messages', `plan_counts`);
-- the dollar cap stays as Trifecta's backstop, and its month is the client's own (private.usage_month), as usage_counters' is.
-- Re-created from their newest bodies (20261014232947_ai_usage.sql, 20261014234021_ai_status.sql), same signatures, no overloads. They read
-- private.client_setup and private.usage_month, which no API role may execute, so ai_usage_add and ai_step_facts are now definers too
-- (still the service role's only). Grants restated. send_gate, call_record and health_check are untouched.

-- One AI call's cost added to this month's row (the client's month); answers the month's total.
create or replace function public.ai_usage_add(p_client_id bigint, p_model text, p_cost bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_month date;
  v_total bigint;
begin
  if p_client_id is null or p_cost is null or p_cost < 0 or coalesce(p_model, '') !~ '^claude-[a-z0-9-]{1,60}$' then
    raise exception 'ai_usage_add needs a client, a Claude model and a cost of zero or more' using errcode = '22023';
  end if;
  v_month := private.usage_month(p_client_id);
  if v_month is null then
    raise exception 'client not found' using errcode = '22023';
  end if;
  insert into public.ai_usage as u (client_id, month, cost_microcents, calls)
  values (p_client_id, v_month, p_cost, 1)
  on conflict (client_id, month) do update set cost_microcents = u.cost_microcents + excluded.cost_microcents, calls = u.calls + 1
  returning u.cost_microcents into v_total;
  return v_total;
end;
$$;
revoke execute on function public.ai_usage_add(bigint, text, bigint) from public, anon, authenticated;
grant execute on function public.ai_usage_add(bigint, text, bigint) to service_role;

-- What an AI step checks before it calls anything: whether the client has AI (its plan's tier, Stripe's add-on or the agency's own client),
-- the tier's key, whether the plan counts the call (`plan_counts`: a plan tier or an own account, so usage_take caps it), the pack's hipaa
-- flag, its ai_scripts never lines and jobs, this month's dollar use and the cap. Null for no such client.
create or replace function public.ai_step_facts(p_client_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'addon', s.v ->> 'ai_tier' is not null or b.ai_addon is not null or a.alert_client_id is not distinct from c.id,
    'tier', coalesce(s.v ->> 'ai_tier', b.ai_addon),
    'plan_counts', s.v ->> 'ai_tier' is not null or coalesce((s.v ->> 'internal')::boolean, false),
    'hipaa', coalesce(p.definition -> 'compliance_flags', '[]'::jsonb) ? 'hipaa',
    'never', case when jsonb_typeof(p.definition #> '{extensions,ai_scripts,never}') = 'array' then p.definition #> '{extensions,ai_scripts,never}' else '[]'::jsonb end,
    'jobs', case when jsonb_typeof(p.definition #> '{extensions,ai_scripts,jobs}') = 'array' then p.definition #> '{extensions,ai_scripts,jobs}' else '[]'::jsonb end,
    'used_microcents', coalesce(u.cost_microcents, 0),
    'cap_cents', coalesce(m.ai_monthly_cap_cents, 2000))
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  cross join lateral (select private.client_setup(c.id) as v) s
  left join public.client_billing b on b.client_id = c.id
  left join public.packs p on p.key = c.pack_key and p.version = c.pack_version
  left join public.messaging_settings m on m.client_id = c.id
  left join public.ai_usage u on u.client_id = c.id and u.month = private.usage_month(c.id)
  where c.id = p_client_id;
$$;
revoke execute on function public.ai_step_facts(bigint) from public, anon, authenticated;
grant execute on function public.ai_step_facts(bigint) to service_role;

-- What the builder and the sending rules show: whether the client has AI, this month's dollar use and the cap to any member who reaches the
-- client after MFA, and the tier's name as the agency sells it ("AI Plus", "AI Pro") to owners and admins only.
create or replace function public.ai_status(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  perform private.require_client_access(p_client_id);
  select jsonb_build_object(
      'addon', s.v ->> 'ai_tier' is not null or b.ai_addon is not null or a.alert_client_id is not distinct from c.id,
      -- the agency's saved name for the tier, else the default's (offerSetup in src/lib/plans/setup.ts)
      'tier', case when private.is_client_admin(c.id)
                   then coalesce(nullif(btrim(o.addons -> 'ai' -> coalesce(s.v ->> 'ai_tier', b.ai_addon) ->> 'name'), ''),
                                 private.default_setup() -> 'ai' -> coalesce(s.v ->> 'ai_tier', b.ai_addon) ->> 'name') end,
      'used_microcents', coalesce(u.cost_microcents, 0),
      'cap_cents', coalesce(m.ai_monthly_cap_cents, 2000))
    into v
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  cross join lateral (select private.client_setup(c.id) as v) s
  left join public.client_billing b on b.client_id = c.id
  left join public.agency_offer o on o.agency_id = c.agency_id
  left join public.messaging_settings m on m.client_id = c.id
  left join public.ai_usage u on u.client_id = c.id and u.month = private.usage_month(c.id)
  where c.id = p_client_id;
  return v;
end;
$$;
revoke execute on function public.ai_status(bigint) from public, anon, authenticated, service_role;
grant execute on function public.ai_status(bigint) to authenticated;
