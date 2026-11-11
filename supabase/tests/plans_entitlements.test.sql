begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(54);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Plans and entitlements (plans plan Task 2, spec §6, §9.1, §10, §12): client_plans, the resolver, the module rule, the plan functions and
-- the launch backfill. Fixtures (superuser; rolled back at the end; clients back-dated so the settings audit sees them as existing).
-- Agency 1: M owner, D admin, S staff assigned to A; clients A (no pack, 2 locations), F (funding), K (credit-repair), T (ai-agency: the
-- overlay may be sold to paying agencies, so the backfill puts it on Complete and an owner marks Trifecta AI Agency by hand, PL6), and A0
-- (made after the backfill, so it has no plan row). Agency 2: M2 owner, client C, no saved offer.
-- The private schema is closed to API roles, so private.* calls run as superuser with the actor's claims (`reset role` after pg_temp.as).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.n, v.p, now() - interval '1 day'
  from agencies a
  join (values ('agency-1', 'A', null), ('agency-1', 'F', 'funding'), ('agency-1', 'K', 'credit-repair'), ('agency-1', 'T', 'ai-agency'),
               ('agency-2', 'C', null)) v (an, n, p) on v.an = a.name;
insert into locations (client_id, name) select id, l from clients, (values ('loc-1'), ('loc-2')) v (l) where name = 'A';
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
-- Agency 1's saved offer: Growth at $297.00 with only courses and no AI tier, Complete at $1,000.00 with AI Plus (includes not saved),
-- Starter saved with no price; the lender hub at $97.00 as an add-on; AI Plus saved with one cap only. Agency 2 has no offer row.
insert into agency_offer (agency_id, plans, addons)
  select id,
    '{"growth": {"monthly_cents": 29700, "includes": ["courses"], "ai_tier": null}, "complete": {"monthly_cents": 100000, "ai_tier": "growth"},
      "starter": {"monthly_cents": null}}',
    '{"modules": {"lender_hub": {"monthly_cents": 9700, "setup_cents": null}}, "ai": {"growth": {"caps": {"ai_messages": 10}}}}'
  from agencies where name = 'agency-1';

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- the launch backfill (superuser, no user)
select is(private.backfill_client_plans(), 5, 'the launch backfill writes one row per client without one');
select is(private.backfill_client_plans(), 0, 'the launch backfill has nothing left to do on its second run');

insert into clients (agency_id, name, created_at) select id, 'A0', now() - interval '1 day' from agencies where name = 'agency-1';

create temp table fx as
select
  (select id from agencies where name = 'agency-1') as ag1,
  (select id from agencies where name = 'agency-2') as ag2,
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'F') as f,
  (select id from clients where name = 'K') as k,
  (select id from clients where name = 'T') as t,
  (select id from clients where name = 'C') as c,
  (select id from clients where name = 'A0') as a0;
grant select on fx to authenticated;

select is((select array_agg(client_id order by client_id) from client_plans where internal),
  (select array(select x from unnest(array[f, k]) x order by x) from fx),
  'the launch backfill makes the funding and credit-repair clients own accounts');
select is((select array_agg(row(plan_key, internal)::text order by client_id) from client_plans where client_id in (select a from fx union all select t from fx)),
  '{"(complete,f)","(complete,f)"}', 'the launch backfill puts every other client on Complete, the ai-agency one included');
select is((select count(*) from audit_log where action = 'plan.assigned' and actor_user_id is null), 5::bigint,
  'the launch backfill audits each client as the system');

-- ---------------------------------------------------------------- the defaults and the saved offer laid over them
-- The same literal as DEFAULT_SETUP in src/lib/plans/setup.ts (tests/unit/plans/default-setup-sql.test.ts ties the two).
select is(private.default_setup(), '{
  "plans": {
    "starter": {"monthly_cents": 49700, "ai_tier": "growth",
                "includes": ["affiliates", "attribution", "billing", "campaigns", "communities", "courses", "gift_cards", "integrations", "online_store", "website_forms"]},
    "growth": {"monthly_cents": 99700, "ai_tier": "unlimited",
               "includes": ["affiliates", "attribution", "billing", "campaigns", "communities", "courses", "gift_cards", "integrations", "online_store", "website_forms"]},
    "complete": {"monthly_cents": 229700, "ai_tier": "unlimited",
                 "includes": ["affiliates", "attribution", "billing", "campaigns", "communities", "courses", "gift_cards", "integrations", "online_store", "website_forms"]}},
  "ai": {
    "growth": {"name": "AI Plus", "monthly_cents": 5000, "includes": ["ai_agents"], "caps": {"ai_messages": 1500, "ai_voice_minutes": 300}},
    "unlimited": {"name": "AI Pro", "monthly_cents": 9700, "includes": ["ai_agents"], "caps": {"ai_messages": 5000, "ai_voice_minutes": 1500}}},
  "addon_prices": {"ai_agents": {"monthly_cents": null, "setup_cents": 49700}, "white_label": {"monthly_cents": 4900, "setup_cents": 29700}}}'::jsonb,
  'the default setup is pinned');
select is(private.offer_setup((select ag1 from fx)) -> 'plans' -> 'starter' -> 'includes', private.default_setup() -> 'plans' -> 'starter' -> 'includes',
  'a plan saved without includes reads the default');
select is(private.offer_setup((select ag1 from fx)) -> 'ai' -> 'growth' -> 'caps', '{"ai_messages": 10, "ai_voice_minutes": 300}'::jsonb,
  'a missing cap takes its default');
select is((private.offer_setup((select ag1 from fx)) -> 'ai' -> 'growth' ->> 'monthly_cents')::int, 5000, 'a tier saved without a price reads the default price');
select is(private.offer_setup((select ag2 from fx)) -> 'plans', private.offer_setup(null) -> 'plans', 'an agency with no saved offer reads the default');
select is((private.offer_setup((select ag2 from fx)) -> 'plans' -> 'starter' ->> 'monthly_cents')::int, 49700,
  'an agency with no saved offer reads the approved launch prices');
update agency_offer set plans = jsonb_set(plans, '{complete,includes}', '"courses"') where agency_id = (select ag1 from fx);
select is(private.offer_setup((select ag1 from fx)) -> 'plans' -> 'complete' -> 'includes', private.default_setup() -> 'plans' -> 'complete' -> 'includes',
  'includes that is not a list reads the default');

-- ---------------------------------------------------------------- the module rule
select ok(private.client_has_module((select a0 from fx), 'crm') and private.client_has_module((select a0 from fx), 'automations')
          and private.client_has_module((select a0 from fx), 'inbox') and private.client_has_module((select a0 from fx), 'calendar'),
  'the core (crm, automations and, by Rulings EN260 and EN368, the inbox and the calendar) is on for a client with no plan');
select ok(not private.client_has_module((select a0 from fx), 'courses'), 'nothing else is on without a plan');
select ok(private.client_has_module((select f from fx), 'lender_hub') and private.client_has_module((select f from fx), 'ai_agents'),
  'an own account has every module');

-- ---------------------------------------------------------------- admin D (MFA done) puts clients on plans
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is(client_plan_set((select a from fx), 'growth', '{}', null, true), true, 'an admin puts A on Growth and the fee follows the plan');
select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 59400::bigint, 'Growth at $297.00 for 2 locations is $594.00');
reset role;
select ok(private.client_has_module((select a from fx), 'courses') and not private.client_has_module((select a from fx), 'communities'),
  'a plan turns on what it includes, and only that');
select is((select modules from client_entitlements(array[(select a from fx)])), '{automations,calendar,courses,crm,inbox}'::text[],
  'the entitlements list the core, the inbox and the calendar too, and what the plan includes');
select ok(not (private.client_setup((select a from fx)) -> 'modules') ? 'inbox', 'the plan''s own modules never list a core key');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is(client_plan_set((select a from fx), 'growth', '{lender_hub}', 'growth', true), true, 'an admin adds the lender hub and AI Plus');
select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 88800::bigint,
  'Growth at $297.00, a $97.00 add-on and AI Plus on a plan without a tier, for 2 locations, is 2 x $444.00 = $888.00');
reset role;
select ok(private.client_has_module((select a from fx), 'lender_hub'), 'an add-on turns its module on');
select ok(private.client_has_module((select a from fx), 'ai_agents'), 'the AI tier turns its modules on');
select is((select array_agg(action order by id) from audit_log where client_id = (select a from fx) and actor_user_id is not null and action like 'plan.%'),
  '{plan.assigned,plan.addon_added,plan.ai_tier_set}', 'plan, add-on and AI tier changes are audited');
select is((select after from audit_log where action = 'plan.addon_added' order by id desc limit 1), '{"module": "lender_hub"}'::jsonb,
  'the audit row holds the key only');

update client_billing set monthly_fee_cents = 12345 where client_id = (select a from fx);
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is(client_plan_set((select a from fx), 'starter', '{lender_hub}', 'growth', false), false, 'keeping the fee returns false');
select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 12345::bigint, 'keeping the fee leaves it as it was');
select is(client_plan_set((select a0 from fx), 'starter', '{}', null, true), false, 'a plan saved without a price leaves the fee alone, though the default has one');
select is(client_plan_set((select a0 from fx), 'complete', '{}', 'unlimited', true), true, 'a client takes AI Pro on a plan that includes AI Plus');
select is((select monthly_fee_cents from client_billing where client_id = (select a0 from fx)), 104700::bigint,
  'a tier above the plan''s adds only the difference: $1,000.00 + ($97.00 - $50.00)');
select throws_ok($$select client_plan_set((select a from fx), 'gold', '{}', null, false)$$, '22023', null, 'an unknown plan is refused');
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{}', 'gold', false)$$, '22023', null, 'an unknown AI tier is refused');
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{crm}', null, false)$$, '22023', null, 'a core module is not an add-on');
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{inbox}', null, false)$$, '22023', null, 'nor is the inbox (Ruling EN260)');
reset role;
select throws_ok($$update client_plans set addons = '{inbox}' where client_id = (select a from fx)$$, '23514', null, 'the column refuses the inbox as an add-on');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{lender_hub,lender_hub}', null, false)$$, '22023', null, 'an add-on is listed once');
select throws_ok($$select client_internal_set((select a from fx), true)$$, 'PL003', null, 'an admin cannot mark an own account');

-- ---------------------------------------------------------------- staff S, another agency's owner M2
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{}', null, false)$$, 'CR007', null, 'staff cannot change a plan');
select is((select count(*) from client_plans), 0::bigint, 'staff read no plan');

do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{}', null, false)$$, '42501', null, 'another agency cannot reach A');

-- ---------------------------------------------------------------- owner M
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select client_internal_set((select t from fx), true)$$, 'an owner marks an own account (the go-live step for Trifecta AI Agency)');
select is((select after from audit_log where action = 'plan.internal_set' order by id desc limit 1), '{"internal": true}'::jsonb,
  'the own-account change is audited');

reset role;
select is(array(select private.module_client_ids('lender_hub') order by 1), (select array(select x from unnest(array[a, f, k, t]) x order by x) from fx),
  'module_client_ids lists the reachable clients where the module is on');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
reset role;
select is(array(select private.module_client_ids('lender_hub')), '{}'::bigint[], 'no client without MFA');

-- ---------------------------------------------------------------- the row guard, on a stand-in for a gated table
create temp table gated (client_id bigint);
create trigger module_row_guard before insert or update on gated for each row execute function private.module_row_guard('lender_hub');
grant insert on gated to authenticated;

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$insert into gated values ((select a from fx))$$, 'a write passes while the module is on');
do $$ begin
  perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2');
  perform client_plan_set((select a from fx), 'starter', '{}', 'growth', false);
  perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
end $$;
select throws_ok($$insert into gated values ((select a from fx))$$, 'PL001', null, 'a signed-in write is refused once the module is off');

reset role;
set local request.jwt.claims = '{}';
select lives_ok($$insert into gated values ((select a from fx))$$, 'a job without a user still writes');
select is((select count(*) from gated), 2::bigint, 'turning a module off deletes nothing');

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
reset role;
select throws_ok($$insert into gated values ((select a from fx))$$, 'PL001', null, 'a signed-in write through a definer is refused');

-- a foreign key's on delete set null is a write another write set off (trigger depth 2), so a core delete still clears the link
set local request.jwt.claims = '{}';
create temp table gated_parent (id int primary key);
alter table gated add column parent int references gated_parent on delete set null;
insert into gated_parent values (1);
insert into gated (client_id, parent) select a, 1 from fx;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
reset role;
select lives_ok($$delete from gated_parent where id = 1$$, 'a foreign key''s set null on a row whose module is off still runs');
select throws_ok($$select private.require_module((select a from fx), 'lender_hub')$$, 'PL001', null, 'require_module refuses a module that is off');

-- ---------------------------------------------------------------- catalog
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.client_plan_set(bigint,text,text[],text,boolean)', 'public.client_internal_set(bigint,boolean)']) f,
                unnest(array['anon', 'authenticated']) r),
  array[false, true, false, true], 'the plan functions are for authenticated only');
select is((select count(*)
           from unnest(array['private.default_setup()', 'private.offer_setup(bigint)', 'private.client_setup(bigint)', 'private.client_has_module(bigint,text)',
                             'private.require_module(bigint,text)', 'private.module_row_guard()', 'private.backfill_client_plans()']) f,
                unnest(array['anon', 'authenticated']) r
           where has_function_privilege(r, f, 'execute')),
  0::bigint, 'the private helpers are not executable by API roles');

select * from finish();
rollback;
