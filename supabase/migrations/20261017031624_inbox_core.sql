-- Ruling EN260 (Task R4a-1 pre-review): Conversations is core. Every client has the inbox, plan or no plan, as every GHL sub-account has
-- Conversations. The core keys become crm, automations and inbox (CORE_MODULE_KEYS in src/lib/plans/setup.ts); a plan no longer lists the
-- inbox among its modules.
--  * client_plans: an add-on of 'inbox' (none is expected: the inbox was never sellable on its own) is dropped, then the column's check also
--    refuses the inbox as an add-on.
--  * private.default_setup: the plans' includes without the inbox (the same literal as DEFAULT_SETUP in setup.ts).
--  * private.client_setup: 'modules' leaves out every core key, the inbox too (a saved offer that still lists it changes nothing).
--  * private.client_has_module: the inbox is on for every client.
--  * public.client_entitlements: the core keys in the list are crm, automations and inbox.
--  * public.client_plan_set: an add-on of a core key, the inbox too, is refused.
-- Each function is re-created from its newest body (default_setup, client_setup: 20261010213446_plans_entitlements.sql; client_has_module:
-- 20261010215531_plans_own_accounts.sql; client_entitlements, client_plan_set: 20261011004306_lender_hub_gate.sql) with that one change;
-- the revokes and grants are restated.

update public.client_plans set addons = array_remove(addons, 'inbox') where 'inbox' = any (addons);
alter table public.client_plans drop constraint client_plans_addons_check;
alter table public.client_plans add constraint client_plans_addons_check check (
  array_position(addons, null) is null
  and cardinality(addons) <= 30
  and addons::text ~ '^\{([a-z][a-z0-9_]*(,[a-z][a-z0-9_]*)*)?\}$'
  and not addons && array['crm', 'automations', 'inbox']);

create or replace function private.default_setup() returns jsonb
language sql immutable set search_path = ''
as $$
  select '{
    "plans": {
      "starter": {"monthly_cents": 49700, "ai_tier": "growth",
                  "includes": ["affiliates", "attribution", "billing", "calendar", "campaigns", "communities", "courses", "gift_cards",
                               "integrations", "online_store", "website_forms"]},
      "growth": {"monthly_cents": 99700, "ai_tier": "unlimited",
                 "includes": ["affiliates", "attribution", "billing", "calendar", "campaigns", "communities", "courses", "gift_cards",
                              "integrations", "online_store", "website_forms"]},
      "complete": {"monthly_cents": 229700, "ai_tier": "unlimited",
                   "includes": ["affiliates", "attribution", "billing", "calendar", "campaigns", "communities", "courses", "gift_cards",
                                "integrations", "online_store", "website_forms"]}},
    "ai": {
      "growth": {"name": "AI Plus", "monthly_cents": 5000, "includes": ["ai_agents"], "caps": {"ai_messages": 1500, "ai_voice_minutes": 300}},
      "unlimited": {"name": "AI Pro", "monthly_cents": 9700, "includes": ["ai_agents"], "caps": {"ai_messages": 5000, "ai_voice_minutes": 1500}}},
    "addon_prices": {"ai_agents": {"monthly_cents": null, "setup_cents": 49700}, "white_label": {"monthly_cents": 4900, "setup_cents": 29700}}
  }'::jsonb;
$$;

create or replace function private.client_setup(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency_id bigint;
  v_row public.client_plans;
  v_offer jsonb;
  v_plan jsonb;
  v_tier text;
  v_locations int;
  v_metrics text[];
  v_fee numeric;
begin
  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id;
  if not found then
    return null;
  end if;
  select * into v_row from public.client_plans p where p.client_id = p_client_id;
  v_offer := private.offer_setup(v_agency_id);
  v_plan := v_offer -> 'plans' -> v_row.plan_key;
  v_tier := coalesce(v_row.ai_tier, v_plan ->> 'ai_tier');
  select greatest(1, count(*)) into v_locations from public.locations l where l.client_id = p_client_id;
  v_metrics := array(select distinct c.key from jsonb_each(private.default_setup() -> 'ai') t, jsonb_object_keys(t.value -> 'caps') c (key));

  -- A price is a JSON number; null or missing is no price (it adds nothing).
  if jsonb_typeof(v_plan -> 'monthly_cents') = 'number' then
    v_fee := (v_plan -> 'monthly_cents')::numeric
      + coalesce((select sum((v_offer -> 'addon_prices' -> a -> 'monthly_cents')::numeric)
                  from unnest(v_row.addons) a
                  where jsonb_typeof(v_offer -> 'addon_prices' -> a -> 'monthly_cents') = 'number'), 0);
    -- the client's own tier (none: v_row.ai_tier is null and this is skipped)
    if jsonb_typeof(v_offer -> 'ai' -> v_row.ai_tier -> 'monthly_cents') = 'number' then
      v_fee := v_fee + greatest(0, (v_offer -> 'ai' -> v_row.ai_tier -> 'monthly_cents')::numeric
        - case when jsonb_typeof(v_offer -> 'ai' -> (v_plan ->> 'ai_tier') -> 'monthly_cents') = 'number'
               then (v_offer -> 'ai' -> (v_plan ->> 'ai_tier') -> 'monthly_cents')::numeric else 0 end);
    end if;
    v_fee := v_locations * v_fee;
  end if;

  return jsonb_build_object(
    'internal', coalesce(v_row.internal, false),
    'plan_key', v_row.plan_key,
    'ai_tier', v_tier,
    'modules', (select coalesce(jsonb_agg(m.key order by m.key collate "C"), '[]')
                from (select jsonb_array_elements_text(coalesce(v_plan -> 'includes', '[]')) as key
                      union select unnest(v_row.addons)
                      union select jsonb_array_elements_text(coalesce(v_offer -> 'ai' -> v_tier -> 'includes', '[]'))) m
                where m.key not in ('crm', 'automations', 'inbox')),
    'caps', case
      when coalesce(v_row.internal, false) then (select jsonb_object_agg(k, 'null'::jsonb) from unnest(v_metrics) k)
      when v_tier is null then (select jsonb_object_agg(k, 0) from unnest(v_metrics) k)
      else (select jsonb_object_agg(c.key, case when jsonb_typeof(c.value) = 'number' then to_jsonb(c.value::numeric * v_locations) else 'null' end)
            from jsonb_each(v_offer -> 'ai' -> v_tier -> 'caps') c)
    end,
    'fee_cents', to_jsonb(v_fee));
end;
$$;

create or replace function private.client_has_module(p_client_id bigint, p_module text) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_module is null then
    return false;
  end if;
  if p_module in ('crm', 'automations', 'inbox') then
    return true;
  end if;
  if exists (select 1 from public.client_plans p where p.client_id = p_client_id and p.internal) then
    return true;
  end if;
  return coalesce((select (s.v -> 'modules') ? p_module from private.client_setup(p_client_id) as s (v)), false);
end;
$$;

create or replace function public.client_entitlements(p_client_ids bigint[])
returns table (client_id bigint, all_modules boolean, modules text[], usage jsonb)
language sql stable security definer set search_path = ''
as $$
  select c.id,
         (s.setup ->> 'internal')::boolean,
         array(select m.key
               from (select unnest(array['crm', 'automations', 'inbox']) union select jsonb_array_elements_text(s.setup -> 'modules')) m (key)
               order by m.key collate "C"),
         coalesce((select jsonb_object_agg(k.key, jsonb_build_object('used', coalesce(u.used, 0), 'included', k.value))
                   from jsonb_each(s.setup -> 'caps') k
                   left join public.usage_counters u on u.client_id = c.id and u.metric = k.key and u.month = s.month), '{}')
  from public.clients c
  -- offset 0 keeps the planner from pulling the subquery up, which would put client_setup back in each of the three columns that read it
  cross join lateral (select private.client_setup(c.id) as setup, private.usage_month(c.id) as month offset 0) s
  where c.id = any (p_client_ids)
    and ((select auth.role()) = 'service_role' or c.id = any (array(select private.accessible_client_ids())))
  order by c.id;
$$;

create or replace function public.client_plan_set(p_client_id bigint, p_plan_key text, p_addons text[], p_ai_tier text, p_use_plan_fee boolean)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_agency_id bigint;
  v_old public.client_plans;
  v_addons text[];
  v_key text;
  v_fee jsonb;
begin
  perform private.require_client_admin(p_client_id);
  if p_plan_key is null or p_plan_key not in ('starter', 'growth', 'complete') then
    raise exception 'Choose a plan.' using errcode = '22023';
  end if;
  if p_ai_tier is not null and p_ai_tier not in ('growth', 'unlimited') then
    raise exception 'Choose an AI tier, or none.' using errcode = '22023';
  end if;
  if p_addons is null or array_position(p_addons, null) is not null or cardinality(p_addons) > 30
     or cardinality(p_addons) <> (select count(distinct a) from unnest(p_addons) a)
     or p_addons && array['crm', 'automations', 'inbox']
     or exists (select 1 from unnest(p_addons) a where a !~ '^[a-z][a-z0-9_]*$') then
    raise exception 'Choose each add-on once, from the modules outside the core.' using errcode = '22023';
  end if;

  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id for no key update;
  select * into v_old from public.client_plans p where p.client_id = p_client_id;
  v_addons := array(select a from unnest(p_addons) a order by a collate "C");

  insert into public.client_plans as p (client_id, plan_key, addons, ai_tier, updated_by)
  values (p_client_id, p_plan_key, v_addons, p_ai_tier, v_actor)
  on conflict (client_id) do update set plan_key = excluded.plan_key, addons = excluded.addons, ai_tier = excluded.ai_tier,
    updated_by = excluded.updated_by
  where (p.plan_key, p.addons, p.ai_tier) is distinct from (excluded.plan_key, excluded.addons, excluded.ai_tier);

  if v_old.plan_key is distinct from p_plan_key then
    perform private.audit(v_agency_id, p_client_id, 'plan.assigned', 'client_plans', p_client_id::text,
      jsonb_build_object('plan_key', v_old.plan_key), jsonb_build_object('plan_key', p_plan_key), v_actor);
  end if;
  for v_key in select a from unnest(v_addons) a where a <> all (coalesce(v_old.addons, '{}')) order by a collate "C" loop
    perform private.audit(v_agency_id, p_client_id, 'plan.addon_added', 'client_plans', p_client_id::text,
      null, jsonb_build_object('module', v_key), v_actor);
  end loop;
  for v_key in select a from unnest(v_old.addons) a where a <> all (v_addons) order by a collate "C" loop
    perform private.audit(v_agency_id, p_client_id, 'plan.addon_removed', 'client_plans', p_client_id::text,
      jsonb_build_object('module', v_key), null, v_actor);
  end loop;
  if v_old.ai_tier is distinct from p_ai_tier then
    perform private.audit(v_agency_id, p_client_id, 'plan.ai_tier_set', 'client_plans', p_client_id::text,
      jsonb_build_object('ai_tier', v_old.ai_tier), jsonb_build_object('ai_tier', p_ai_tier), v_actor);
  end if;

  -- an own account is never billed (spec §10; PL10): no fee, whatever p_use_plan_fee says
  if p_use_plan_fee and not coalesce(v_old.internal, false) then
    v_fee := private.client_setup(p_client_id) -> 'fee_cents';
    if jsonb_typeof(v_fee) = 'number' then
      insert into public.client_billing as b (client_id, monthly_fee_cents) values (p_client_id, v_fee::bigint)
      on conflict (client_id) do update set monthly_fee_cents = excluded.monthly_fee_cents
      where b.monthly_fee_cents is distinct from excluded.monthly_fee_cents;
      return true;
    end if;
  end if;
  return false;
end;
$$;

revoke execute on function private.default_setup() from public, anon, authenticated, service_role;
revoke execute on function private.client_setup(bigint) from public, anon, authenticated, service_role;
revoke execute on function private.client_has_module(bigint, text) from public, anon, authenticated, service_role;
revoke execute on function public.client_entitlements(bigint[]) from public, anon;
grant execute on function public.client_entitlements(bigint[]) to authenticated, service_role;
revoke execute on function public.client_plan_set(bigint, text, text[], text, boolean) from public, anon;
grant execute on function public.client_plan_set(bigint, text, text[], text, boolean) to authenticated;
