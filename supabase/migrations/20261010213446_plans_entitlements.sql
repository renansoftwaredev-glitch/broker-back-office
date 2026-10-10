-- Plans and entitlements (plans plan Task 2; spec §5.1, §6, §9.1, §10, §12, §13; rulings FR61, FR62, FR67, FR69, FR70, FR72, FR73, FR79,
-- FR81; preflight R2). Earlier migrations stay as committed.
--  * agency_offer.addons: the add-on prices, the two AI tiers and the services (shape in src/lib/proposals/offer.ts), audited with the rest
--    of the offer.
--  * client_plans: one row per client (plan, add-ons, own AI tier, own-account flag). Owners and admins read it; only client_plan_set and
--    client_internal_set write it. Staff never see a plan or a price.
--  * One rule, in SQL: private.default_setup (the GoHighLevel defaults at the approved launch prices), private.offer_setup (the saved offer
--    laid over them, part by part), private.client_setup (everything about one client), private.client_has_module (the module rule),
--    private.module_client_ids (for restrictive policies), private.require_module (for definers) and private.module_row_guard (for
--    tables). A gated module's rows are never deleted: they are hidden and their writes refused.
--  * The launch backfill: the ai-agency, funding and credit-repair clients become own accounts (Trifecta AI Agency, Trifecta Funding,
--    Trifecta Credit Solutions; FR70); every other existing client goes on Complete, its fee kept (FR69).

-- ---------------------------------------------------------------- agency_offer.addons

alter table public.agency_offer
  add column addons jsonb not null default '{}' check (jsonb_typeof(addons) = 'object' and octet_length(addons::text) <= 20000);

-- As in 20261009085602_team_audit_gaps.sql, plus addons in the before and after objects. Security mode, search_path and grants unchanged
-- (restated).
create or replace function private.audit_agency_offer() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb := jsonb_build_object('plans', new.plans, 'guarantee', new.guarantee, 'terms', new.terms,
                                      'annual_discount_bp', new.annual_discount_bp, 'faq', new.faq, 'addons', new.addons);
begin
  if tg_op = 'UPDATE' then
    v_before := jsonb_build_object('plans', old.plans, 'guarantee', old.guarantee, 'terms', old.terms,
                                   'annual_discount_bp', old.annual_discount_bp, 'faq', old.faq, 'addons', old.addons);
    if v_before = v_after then
      return null;
    end if;
  end if;

  perform private.audit(new.agency_id, null, 'settings.agency_offer.' || lower(tg_op), 'agency_offer', new.agency_id::text,
    v_before, v_after, (select auth.uid()));
  return null;
end;
$$;

revoke execute on function private.audit_agency_offer() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- client_plans

create table public.client_plans (
  client_id bigint primary key references public.clients (id) on delete cascade,
  plan_key text check (plan_key in ('starter', 'growth', 'complete')), -- null: no plan yet, only the core is on
  -- module keys bought on their own. In text[]'s output a key of this pattern is never quoted and a null prints as NULL, so the pattern
  -- also refuses quoted or null elements; client_plan_set refuses repeats.
  addons text[] not null default '{}' check (
    array_position(addons, null) is null
    and cardinality(addons) <= 30
    and addons::text ~ '^\{([a-z][a-z0-9_]*(,[a-z][a-z0-9_]*)*)?\}$'
    and not addons && array['crm', 'automations']),
  ai_tier text check (ai_tier in ('growth', 'unlimited')), -- the client's own AI tier; null: the one its plan includes
  internal boolean not null default false,                 -- Trifecta's own account: everything on, no caps (FR61, FR70)
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index client_plans_updated_by_idx on public.client_plans (updated_by);

create trigger set_updated_at before update on public.client_plans for each row execute function private.set_updated_at();

alter table public.client_plans enable row level security;
revoke all on public.client_plans from anon, authenticated, service_role;
grant select on public.client_plans to authenticated;
grant select, insert, update, delete on public.client_plans to service_role;
create policy client_plans_select on public.client_plans for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));
-- No write policy and no write grant for authenticated: client_plan_set and client_internal_set (security definer) write it.

-- ---------------------------------------------------------------- the defaults and the saved offer

-- Same as DEFAULT_SETUP in src/lib/plans/setup.ts; GR §6–7, FR67, FR69, FR79; prices, caps and names from docs/offers/pricing.md (FR72, FR81).
-- Change both or neither: tests/unit/plans/default-setup-sql.test.ts reads this literal from the newest migration that defines it.
create function private.default_setup() returns jsonb
language sql immutable set search_path = ''
as $$
  select '{
    "plans": {
      "starter": {"monthly_cents": 49700, "ai_tier": "growth",
                  "includes": ["affiliates", "attribution", "billing", "calendar", "campaigns", "communities", "courses", "gift_cards", "inbox",
                               "integrations", "online_store", "website_forms"]},
      "growth": {"monthly_cents": 99700, "ai_tier": "unlimited",
                 "includes": ["affiliates", "attribution", "billing", "calendar", "campaigns", "communities", "courses", "gift_cards", "inbox",
                              "integrations", "online_store", "website_forms"]},
      "complete": {"monthly_cents": 229700, "ai_tier": "unlimited",
                   "includes": ["affiliates", "attribution", "billing", "calendar", "campaigns", "communities", "courses", "gift_cards", "inbox",
                                "integrations", "online_store", "website_forms"]}},
    "ai": {
      "growth": {"name": "AI Plus", "monthly_cents": 5000, "includes": ["ai_agents"], "caps": {"ai_messages": 1500, "ai_voice_minutes": 300}},
      "unlimited": {"name": "AI Pro", "monthly_cents": 9700, "includes": ["ai_agents"], "caps": {"ai_messages": 5000, "ai_voice_minutes": 1500}}},
    "addon_prices": {"ai_agents": {"monthly_cents": null, "setup_cents": 49700}, "white_label": {"monthly_cents": 4900, "setup_cents": 29700}}
  }'::jsonb;
$$;

-- The agency's saved offer laid over the defaults, part by part (spec §5.1; offerSetup in src/lib/plans/setup.ts): a saved part wins, even
-- a blank one; a missing or malformed part takes its default. Caps and add-on prices are read key by key. No row: the defaults.
-- {"plans": {<key>: {monthly_cents, includes, ai_tier}}, "ai": {<tier>: {monthly_cents, includes, caps}}, "addon_prices": {<module>: {...}}}
create function private.offer_setup(p_agency_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_default constant jsonb := private.default_setup();
  v_saved_plans jsonb;
  v_saved_addons jsonb;
  v_plans jsonb := '{}';
  v_ai jsonb := '{}';
  v_key text;
  v_part jsonb;
  v_saved jsonb;
begin
  select o.plans, o.addons into v_saved_plans, v_saved_addons from public.agency_offer o where o.agency_id = p_agency_id;

  for v_key, v_part in select d.key, d.value from jsonb_each(v_default -> 'plans') d loop
    v_saved := v_saved_plans -> v_key;
    if jsonb_typeof(v_saved) = 'object' then
      v_part := jsonb_build_object(
        'monthly_cents', case when jsonb_typeof(v_saved -> 'monthly_cents') = 'number' then v_saved -> 'monthly_cents' else 'null' end,
        'includes', case when jsonb_typeof(v_saved -> 'includes') = 'array' then v_saved -> 'includes' else v_part -> 'includes' end,
        'ai_tier', case when v_saved -> 'ai_tier' in ('null', '"growth"', '"unlimited"') then v_saved -> 'ai_tier' else v_part -> 'ai_tier' end);
    end if;
    v_plans := v_plans || jsonb_build_object(v_key, v_part);
  end loop;

  for v_key, v_part in select d.key, d.value - 'name' from jsonb_each(v_default -> 'ai') d loop
    v_saved := v_saved_addons -> 'ai' -> v_key;
    if jsonb_typeof(v_saved) = 'object' then
      v_part := jsonb_build_object(
        'monthly_cents', case when jsonb_typeof(v_saved -> 'monthly_cents') in ('number', 'null') then v_saved -> 'monthly_cents'
                              else v_part -> 'monthly_cents' end,
        'includes', case when jsonb_typeof(v_saved -> 'includes') = 'array' then v_saved -> 'includes' else v_part -> 'includes' end,
        'caps', (v_part -> 'caps') || coalesce(
          (select jsonb_object_agg(c.key, c.value)
           from jsonb_each(case when jsonb_typeof(v_saved -> 'caps') = 'object' then v_saved -> 'caps' end) c
           where jsonb_typeof(c.value) in ('number', 'null')), '{}'));
    end if;
    v_ai := v_ai || jsonb_build_object(v_key, v_part);
  end loop;

  return jsonb_build_object('plans', v_plans, 'ai', v_ai, 'addon_prices', (v_default -> 'addon_prices') || coalesce(
    (select jsonb_object_agg(m.key, m.value)
     from jsonb_each(case when jsonb_typeof(v_saved_addons -> 'modules') = 'object' then v_saved_addons -> 'modules' end) m
     where jsonb_typeof(m.value) = 'object'), '{}'));
end;
$$;

-- ---------------------------------------------------------------- one client

-- Everything about one client (spec §9.1): {internal, plan_key, ai_tier, modules, caps, fee_cents}; null for an unknown client.
--  * ai_tier: the client's own, else its plan's.
--  * modules: the plan's includes, the add-ons and the tier's includes, sorted and distinct; the core is not listed.
--  * caps (FR73): an own account null for every metric; with a tier, the tier's cap per location times the locations (at least 1), a null
--    cap staying null; without a tier, 0 for every metric.
--  * fee_cents (spec §10, clientFeeCents in src/lib/plans/setup.ts; FR73): null without a plan or a plan price; else the locations (at
--    least 1) times the plan price, plus each priced add-on, plus, with the client's own tier, what it costs above the plan's tier (never
--    below 0).
-- ponytail: computes the offer and the location count per call; module_client_ids calls it once per reachable client per statement, fine
-- for today's few clients. An agency with hundreds needs one offer read per agency (preflight risk 5).
create function private.client_setup(p_client_id bigint) returns jsonb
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
                where m.key not in ('crm', 'automations')),
    'caps', case
      when coalesce(v_row.internal, false) then (select jsonb_object_agg(k, 'null'::jsonb) from unnest(v_metrics) k)
      when v_tier is null then (select jsonb_object_agg(k, 0) from unnest(v_metrics) k)
      else (select jsonb_object_agg(c.key, case when jsonb_typeof(c.value) = 'number' then to_jsonb(c.value::numeric * v_locations) else 'null' end)
            from jsonb_each(v_offer -> 'ai' -> v_tier -> 'caps') c)
    end,
    'fee_cents', to_jsonb(v_fee));
end;
$$;

-- The module rule (FR62, spec §9.1): the core keys (CORE_MODULE_KEYS in src/lib/plans/setup.ts) are on for every client; any other key
-- is on for an own account or when client_setup lists it, and off for a client with no plan row or an unknown client. A null key is off
-- for everyone, so a row guard created without its key refuses rather than lets through.
create function private.client_has_module(p_client_id bigint, p_module text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_module is not null
    and coalesce(p_module in ('crm', 'automations')
                 or (select (s.v ->> 'internal')::boolean or (s.v -> 'modules') ? p_module from private.client_setup(p_client_id) as s (v)), false);
$$;

-- The clients the caller reaches (aal2, through accessible_client_ids) where the module is on: a gated table's restrictive policy is
-- `client_id = any (array(select private.module_client_ids('<key>')))`.
create function private.module_client_ids(p_module text) returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select c.id from private.accessible_client_ids() as c (id) where private.client_has_module(c.id, p_module);
$$;

-- The first check after the access check in a definer of a gated module.
create function private.require_module(p_client_id bigint, p_module text) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.client_has_module(p_client_id, p_module) then
    raise exception 'Not in your plan.' using errcode = 'PL001';
  end if;
end;
$$;

-- before insert or update on a gated table, the module key as its argument: a signed-in user's write for a client where the module is
-- off is refused, through a definer too. Jobs and the service role carry no user and pass, so a downgrade never breaks a background
-- job's bookkeeping. A write another write set off (a foreign key's on delete set null, another table's trigger) passes too, so a core
-- delete never fails on a hidden row that points to what it deletes (FR62; preflight R2). A BEFORE trigger, so on a direct insert it
-- answers PL001 before the RLS check.
create function private.module_row_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or pg_trigger_depth() > 1 then
    return new;
  end if;
  if not private.client_has_module(new.client_id, tg_argv[0]) then
    raise exception 'Not in your plan.' using errcode = 'PL001';
  end if;
  return new;
end;
$$;

revoke execute on function private.default_setup() from public, anon, authenticated, service_role;
revoke execute on function private.offer_setup(bigint) from public, anon, authenticated, service_role;
revoke execute on function private.client_setup(bigint) from public, anon, authenticated, service_role;
revoke execute on function private.client_has_module(bigint, text) from public, anon, authenticated, service_role;
revoke execute on function private.module_client_ids(text) from public, anon, authenticated, service_role;
revoke execute on function private.require_module(bigint, text) from public, anon, authenticated, service_role;
revoke execute on function private.module_row_guard() from public, anon, authenticated, service_role;
grant execute on function private.module_client_ids(text) to authenticated; -- policies run as the caller

-- ---------------------------------------------------------------- the plan functions

-- Puts a client on a plan with its add-ons and own AI tier (owners and admins; CR007 for staff, 42501 for a client out of reach). Audits
-- only what changed, keys only (spec §6.2). With p_use_plan_fee and a priced plan, the monthly fee becomes the plan's fee (the existing
-- settings.client_billing audit row records it) and the answer is true; otherwise the fee is left as it is and the answer is false.
create function public.client_plan_set(p_client_id bigint, p_plan_key text, p_addons text[], p_ai_tier text, p_use_plan_fee boolean)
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
     or p_addons && array['crm', 'automations']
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

  if p_use_plan_fee then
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

revoke execute on function public.client_plan_set(bigint, text, text[], text, boolean) from public, anon;
grant execute on function public.client_plan_set(bigint, text, text[], text, boolean) to authenticated;

-- Marks or unmarks Trifecta's own account (FR69: owners only, any client; PL003 for an admin). Audited only when it changes.
create function public.client_internal_set(p_client_id bigint, p_internal boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency_id bigint;
  v_old boolean;
begin
  perform private.require_client_admin(p_client_id);
  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id for no key update;
  if v_agency_id not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only an owner can mark an account as Trifecta''s own.' using errcode = 'PL003';
  end if;
  if p_internal is null then
    raise exception 'Choose whether this is Trifecta''s own account.' using errcode = '22023';
  end if;

  select coalesce((select p.internal from public.client_plans p where p.client_id = p_client_id), false) into v_old;
  insert into public.client_plans as p (client_id, internal, updated_by) values (p_client_id, p_internal, (select auth.uid()))
  on conflict (client_id) do update set internal = excluded.internal, updated_by = excluded.updated_by
  where p.internal is distinct from excluded.internal;

  if v_old is distinct from p_internal then
    perform private.audit(v_agency_id, p_client_id, 'plan.internal_set', 'client_plans', p_client_id::text,
      jsonb_build_object('internal', v_old), jsonb_build_object('internal', p_internal), (select auth.uid()));
  end if;
end;
$$;

revoke execute on function public.client_internal_set(bigint, boolean) from public, anon;
grant execute on function public.client_internal_set(bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- the launch backfill (spec §6.4, §12; FR69, FR70)

-- For each client without a row: the ai-agency, funding and credit-repair clients (Trifecta AI Agency, Trifecta Funding, Trifecta Credit
-- Solutions) become own accounts with no plan; every other client goes on Complete. Fees are not touched. Each row writes plan.assigned
-- with no actor (the system). Idempotent: returns the number of rows written. No grant: the migration runs it.
create function private.backfill_client_plans() returns int
language plpgsql set search_path = ''
as $$
declare
  r record;
  v_count int := 0;
begin
  for r in
    select c.id, c.agency_id, coalesce(c.pack_key in ('ai-agency', 'funding', 'credit-repair'), false) as internal
    from public.clients c
    where not exists (select 1 from public.client_plans p where p.client_id = c.id)
    order by c.id
  loop
    insert into public.client_plans (client_id, plan_key, internal)
    values (r.id, case when r.internal then null else 'complete' end, r.internal);
    perform private.audit(r.agency_id, r.id, 'plan.assigned', 'client_plans', r.id::text, null,
      jsonb_build_object('plan_key', case when r.internal then null else 'complete' end, 'internal', r.internal), null);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke execute on function private.backfill_client_plans() from public, anon, authenticated, service_role;

select private.backfill_client_plans();
