-- The lender hub as the first gated module (plans plan Task 8; spec §9.4; preflight PE2, PE7, PE8, R1, R2; rulings PL1, PL2). Earlier
-- migrations stay as committed; each changed function is a create or replace from its newest body, keeping its signature, security mode
-- and search_path, with its revokes and grants restated.
--  * The eleven lender-side tables, checked against F's migrations (FR69), each with client_id:
--      lenders, lender_programs, lender_agreements, lender_commission_rules, lender_criteria, broker_profiles   (20261010020151_lenders.sql)
--      submissions, submission_stips, offers                                                                   (20261010053620_submissions.sql)
--      commissions                                                                                             (20261010094949_funding_money.sql)
--      commission_events, a commission's clawbacks and returns                                                 (20261010122426_commission_events.sql)
--    Each gets a restrictive policy <table>_module for every verb (rows of a client whose plan lacks the lender hub are hidden; nothing is
--    deleted, so adding it back shows them again) and the row guard private.module_row_guard('lender_hub') before insert or update (a
--    signed-in user's write for such a client, through a definer too, is refused with PL001; being a BEFORE trigger, it answers before
--    the RLS check). deal_fees, client_fee_defaults, the vault, the document link, authorizations, tradelines, readiness inputs and
--    registrations stay on the funding and credit-repair packs (spec §9.4), and so does Funding HQ.
--  * The row guard lets through a write caused by another write (pg_trigger_depth() > 1; PL2): a foreign key's on delete set null (a
--    deleted contact, task, deal or vault document a hidden lender row points to), and stip_request_received, which marks a stip received
--    when the client's file for it arrives on the link. Jobs and the service role carry no user and pass too.
--  * package_check and program_mark_submitted check the module after their access check (private.require_module, PL001): each reads lender
--    rows past row-level security and writes only core rows (a task; the tracker deal and its task), so the row guard never sees them.
--    program_mark_submitted is added beside package_check (PL1 named only package_check) because it writes no lender-side row either. The
--    other lender-side definers (lender_set_status, submission_package, submission_mark_sent, submission_set_status, offer_publish,
--    commission_record, commission_clawback, commission_returned, deal_mark_funded) write a lender-side row, so the row guard refuses them
--    with PL001; they are not re-created (R1).
--  * client_plan_set (Task 6 carry): an own account (client_plans.internal) never gets a fee, even with p_use_plan_fee true; this closes
--    the read-then-call race in setClientPlan and a direct call with the user's token.
--  * client_entitlements (Task 3 carry M1): offset 0 in the lateral subquery, so client_setup runs once per listed client, not once per
--    column that reads it.

-- ---------------------------------------------------------------- the eleven lender-side tables

do $$
declare
  t text;
begin
  foreach t in array array['lenders', 'lender_programs', 'lender_agreements', 'lender_commission_rules', 'lender_criteria', 'broker_profiles',
                           'submissions', 'submission_stips', 'offers', 'commissions', 'commission_events'] loop
    execute format('create policy %I on public.%I as restrictive for all to authenticated '
                   'using (client_id = any (array(select private.module_client_ids(''lender_hub'')))) '
                   'with check (client_id = any (array(select private.module_client_ids(''lender_hub''))))', t || '_module', t);
    execute format('create trigger module_row_guard before insert or update on public.%I '
                   'for each row execute function private.module_row_guard(''lender_hub'')', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- the definers the row guard never sees

-- As 20261010065452_credit_pull_recipients.sql, plus the lender hub check after the access check.
create or replace function public.package_check(p_opportunity_id bigint, p_lender_id bigint, p_product text, p_issuer text default null) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_contact_id bigint;
  v_owner uuid;
  v_custom jsonb;
  v_lender public.lenders;
  v_agreement boolean;
  v_bars_fee boolean;
  v_card boolean;
  v_sba boolean;
  v_pull text;
  v_match jsonb;
  v_id bigint;
  v_ids bigint[] := '{}';
  v_problems jsonb := '[]';
  v_message text;
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id); -- null (no such deal) is refused like a client out of reach
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4): PL001 when the plan lacks it
  select o.contact_id, o.owner_user_id, o.custom into v_contact_id, v_owner, v_custom
  from public.opportunities o where o.id = p_opportunity_id
  for update;
  if not coalesce(p_product = any (public.funding_product_options()), false) then
    raise exception 'product is not one of the funding products' using errcode = '22023';
  end if;
  select * into v_lender from public.lenders l where l.client_id = v_client_id and l.id = p_lender_id;
  if not found then
    raise exception 'lender not found' using errcode = '22023';
  end if;
  v_card := p_product in ('Business credit card', '0% card') or coalesce(v_custom -> 'card_product' = 'true'::jsonb, false);
  v_sba := p_product = 'SBA' or coalesce(v_custom -> 'sba_deal' = 'true'::jsonb, false);

  -- 0. lender (FR45): active, with an active agreement
  select count(*) > 0, coalesce(bool_and(a.extra_client_fee_allowed is false), false) into v_agreement, v_bars_fee
  from public.lender_agreements a
  where a.client_id = v_client_id and a.lender_id = v_lender.id and a.status = 'active';
  v_message := case
    when v_lender.status = 'paused' then format('%s is paused. Choose another lender or resume it.', v_lender.name)
    when v_lender.status = 'offboarded' then format('%s is offboarded.', v_lender.name)
    when v_lender.status in ('prospect', 'applying') then format('Sign an agreement with %s before submitting.', v_lender.name)
    when not v_agreement then format('Upload the signed agreement with %s before submitting.', v_lender.name)
  end;
  if v_message is not null then
    v_problems := v_problems || jsonb_build_object('code', 'lender', 'message', v_message);
  end if;

  -- 1. data_sharing: the lender by id, by name (a grant naming no ids), or its class in words
  v_id := coalesce(
    private.authorization_in_force(v_client_id, v_contact_id, 'data_sharing', jsonb_build_object('lender_ids', jsonb_build_array(v_lender.id))),
    (select a.id from public.authorizations a
     where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'data_sharing',
                                                 jsonb_build_object('lender_names', jsonb_build_array(v_lender.name)))
       and not (a.scope ? 'lender_ids')),
    private.authorization_in_force(v_client_id, v_contact_id, 'data_sharing',
                                   jsonb_build_object('lender_classes', jsonb_build_array(private.lender_class_words(v_lender.class)))));
  if v_id is null then
    v_problems := v_problems || jsonb_build_object('code', 'data_sharing', 'message',
      format('Get the client''s authorization to share their file with %s', v_lender.name));
  else
    v_ids := v_ids || v_id;
  end if;

  -- 2. credit_pull: the pull type the lender states for the product, from a grant naming the lender by id, by name (a grant naming no
  --    ids), or naming no lender at all (Task 24)
  select c.pull_type into v_pull from public.lender_criteria c
  where c.client_id = v_client_id and c.lender_id = v_lender.id and c.product = p_product;
  if v_pull is null then
    v_problems := v_problems || jsonb_build_object('code', 'credit_pull', 'message',
      format('Enter %s''s credit pull type for %s first', v_lender.name, p_product));
  else
    v_id := coalesce(
      private.authorization_in_force(v_client_id, v_contact_id, 'credit_pull',
                                     jsonb_build_object('pull_type', v_pull, 'lender_ids', jsonb_build_array(v_lender.id))),
      (select a.id from public.authorizations a
       where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'credit_pull',
                                                   jsonb_build_object('pull_type', v_pull, 'lender_names', jsonb_build_array(v_lender.name)))
         and not (a.scope ? 'lender_ids')),
      (select a.id from public.authorizations a
       where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'credit_pull', jsonb_build_object('pull_type', v_pull))
         and not (a.scope ? 'lender_ids') and not (a.scope ? 'lender_names')));
    if v_id is null then
      v_problems := v_problems || jsonb_build_object('code', 'credit_pull', 'message',
        format('Get the client''s %s credit pull authorization for %s', v_pull, v_lender.name));
    else
      v_ids := v_ids || v_id;
    end if;
  end if;

  -- 3. application: this deal, lender and product; a card's issuer too (one grant per issuer)
  v_match := jsonb_build_object('opportunity_id', p_opportunity_id, 'product', p_product)
             || case when v_card then jsonb_build_object('issuer', p_issuer) else '{}' end;
  v_id := coalesce(
    private.authorization_in_force(v_client_id, v_contact_id, 'application', v_match || jsonb_build_object('lender_ids', jsonb_build_array(v_lender.id))),
    (select a.id from public.authorizations a
     where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'application',
                                                 v_match || jsonb_build_object('lender_names', jsonb_build_array(v_lender.name)))
       and not (a.scope ? 'lender_ids')));
  if v_id is null then
    v_problems := v_problems || jsonb_build_object('code', 'application', 'message',
      format('Get the client''s application authorization for %s, %s', v_lender.name, p_product));
  else
    v_ids := v_ids || v_id;
  end if;

  -- 4. fee_terms: a client fee unless SBA, a card, or every active agreement bars extra fees (not stated does not bar)
  if not v_sba and not v_card and not v_bars_fee then
    v_id := private.authorization_in_force(v_client_id, v_contact_id, 'fee_terms', '{}'::jsonb);
    if v_id is null then
      v_problems := v_problems || jsonb_build_object('code', 'fee_terms', 'message', 'Get the client''s acceptance of the fee terms');
    else
      v_ids := v_ids || v_id;
    end if;
  end if;

  -- 5. sba_form_159 (ruling FR36: no state-registration problem comes before it)
  if v_sba and coalesce(btrim(v_custom ->> 'sba_form_159_done_on'), '') = '' then
    v_problems := v_problems || jsonb_build_object('code', 'sba_form_159', 'message',
      'Complete SBA Form 159: agent, payer, amounts, itemization over $2,500, SAM check');
  end if;

  for v_message in select p ->> 'message' from jsonb_array_elements(v_problems) p loop
    insert into public.tasks (client_id, contact_id, opportunity_id, title, assignee_user_id)
    select v_client_id, v_contact_id, p_opportunity_id, v_message, coalesce(v_owner, (select auth.uid()))
    where not exists (select 1 from public.tasks t
                      where t.client_id = v_client_id and t.opportunity_id = p_opportunity_id and t.title = v_message and t.done_at is null);
  end loop;

  return jsonb_build_object('ok', jsonb_array_length(v_problems) = 0, 'problems', v_problems,
    'authorization_ids', (select coalesce(jsonb_agg(distinct i order by i), '[]') from unnest(v_ids) i));
end;
$$;

revoke execute on function public.package_check(bigint, bigint, text, text) from public, anon;
grant execute on function public.package_check(bigint, bigint, text, text) to authenticated;

-- As 20261010051306_program_submit_fixes.sql, plus the lender hub check after the access check.
create or replace function public.program_mark_submitted(p_program_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_name text;
  v_deal_id bigint;
  v_reply_hours int;
  v_reply_text text;
  v_contact_id bigint;
  v_owner uuid;
  v_from_stage_id bigint;
  v_from_position int;
  v_from_kind text;
  v_to_stage_id bigint;
  v_to_position int;
  v_tz text;
  v_title text;
  v_task_id bigint;
begin
  select p.client_id, p.name, p.opportunity_id, p.reply_hours, p.reply_text
    into v_client_id, v_name, v_deal_id, v_reply_hours, v_reply_text
  from public.lender_programs p
  where p.id = p_program_id
  for update;
  perform private.require_client_access(v_client_id); -- null (no such program) is refused like a client out of reach
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4): PL001 when the plan lacks it

  select o.contact_id, o.owner_user_id, o.stage_id, cur.position, cur.kind, s.id, s.position
    into v_contact_id, v_owner, v_from_stage_id, v_from_position, v_from_kind, v_to_stage_id, v_to_position
  from public.opportunities o
  join public.pipelines pl on pl.id = o.pipeline_id and pl.key = 'lender_programs'
  join public.pipeline_stages s on s.pipeline_id = pl.id and s.key = 'submitted'
  join public.pipeline_stages cur on cur.pipeline_id = o.pipeline_id and cur.id = o.stage_id
  where o.client_id = v_client_id and o.id = v_deal_id
  for update of o;
  if not found then
    raise exception 'Start the application first.' using errcode = '22023';
  end if;

  v_title := 'Follow up: ' || v_name || ' application';
  if v_from_stage_id = v_to_stage_id then
    select t.id into v_task_id
    from public.tasks t
    where t.client_id = v_client_id and t.opportunity_id = v_deal_id and t.title = v_title and t.done_at is null
    order by t.id desc
    limit 1;
    if found then
      return v_task_id;
    end if;
  elsif v_from_kind <> 'open' or v_from_position > v_to_position then
    raise exception 'This application is already past Submitted.' using errcode = '22023';
  else
    update public.opportunities set stage_id = v_to_stage_id, status = 'open', closed_at = null where id = v_deal_id;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (v_client_id, v_contact_id, v_deal_id, 'stage_change',
            jsonb_build_object('from_stage_id', v_from_stage_id, 'to_stage_id', v_to_stage_id), (select auth.uid()));
  end if;

  select c.timezone into v_tz from public.clients c where c.id = v_client_id;
  insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
  values (
    v_client_id, v_contact_id, v_deal_id, v_title,
    case
      when v_reply_hours is not null then now() + make_interval(hours => v_reply_hours)
      when v_reply_text = '1 business day' then (private.add_business_days((now() at time zone v_tz)::date, 1) + time '17:00') at time zone v_tz
      else (private.add_business_days((now() at time zone v_tz)::date, 3) + time '17:00') at time zone v_tz -- NO_REPLY_BUSINESS_DAYS
    end,
    coalesce(v_owner, (select auth.uid())))
  returning id into v_task_id;
  return v_task_id;
end;
$$;

revoke execute on function public.program_mark_submitted(bigint) from public, anon;
grant execute on function public.program_mark_submitted(bigint) to authenticated;

-- ---------------------------------------------------------------- client_plan_set: an own account is never billed (Task 6 carry)

-- As 20261010213446_plans_entitlements.sql, except that the fee is written only for a client that is not an own account.
-- Puts a client on a plan with its add-ons and own AI tier (owners and admins; CR007 for staff, 42501 for a client out of reach). Audits
-- only what changed, keys only (spec §6.2). With p_use_plan_fee and a priced plan, the monthly fee of a client that is not Trifecta's own
-- account becomes the plan's fee (the existing settings.client_billing audit row records it) and the answer is true; otherwise the fee is
-- left as it is and the answer is false.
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

revoke execute on function public.client_plan_set(bigint, text, text[], text, boolean) from public, anon;
grant execute on function public.client_plan_set(bigint, text, text[], text, boolean) to authenticated;

-- ---------------------------------------------------------------- client_entitlements: client_setup once per client (Task 3 carry M1)

-- As 20261010220614_usage_counters.sql, except offset 0 in the lateral subquery.
-- For each listed client the caller reaches (aal2, through accessible_client_ids), or every listed client that exists for the service role:
--  * all_modules: the client is Trifecta's own account (everything is on).
--  * modules: the core keys and the keys client_setup lists, sorted.
--  * usage: one entry per metric in the client's caps, {"used": this month's count or 0, "included": the cap}; the cap is null for an own
--    account, 0 for a client with no AI tier.
-- No plan name and no price: the plan is for owners and admins (client_plans). A listed id twice, or an id that is no client, gives no
-- extra row. A client with no plan row reads as no plan and no tier, so only the core keys and a cap of 0.
-- ponytail: client_setup (offer merge, location count) runs once per listed client per call (offset 0); the app calls it for the clients it
-- lists on each full page load. Fine for today's few clients; a list of hundreds wants one set-based query (one offer read per agency).
create or replace function public.client_entitlements(p_client_ids bigint[])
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
  -- offset 0 keeps the planner from pulling the subquery up, which would put client_setup back in each of the three columns that read it
  cross join lateral (select private.client_setup(c.id) as setup, private.usage_month(c.id) as month offset 0) s
  where c.id = any (p_client_ids)
    and ((select auth.role()) = 'service_role' or c.id = any (array(select private.accessible_client_ids())))
  order by c.id;
$$;

revoke execute on function public.client_entitlements(bigint[]) from public, anon;
grant execute on function public.client_entitlements(bigint[]) to authenticated, service_role;
