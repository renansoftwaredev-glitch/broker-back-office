-- Refactor & optimize, batch B1 (audit-db.md F3): private.module_client_ids runs the module rule once per plan combination instead of
-- once per reachable client. 20261010213446_plans_entitlements.sql stays as committed; the function is re-created from its body there,
-- keeping its signature, security mode and search_path, with its revokes and grants restated.
--  * Why: every restrictive <table>_module policy (the eleven lender-hub tables) calls it once per table in each statement, and it ran
--    private.client_setup (the offer merge, the location count) for every client the caller reaches: about 20 ms for an owner of 200
--    clients, paid again by each lender-hub table a statement reads. Grouped, it is about 1 ms (b1-report.md).
--  * Same rows: whether a module is on depends only on the client's agency (its saved offer) and its client_plans row (plan_key, addons,
--    ai_tier, internal). client_has_module's own-account check and client_setup's modules read nothing else; the location count feeds only
--    caps and the fee. So the clients that share all five share the answer, and client_has_module runs on one of them (the lowest id).
--    A client with no plan row groups with its agency's other plan-less clients. Keep this group by in step with client_setup and
--    client_has_module: a new per-client input to the modules must join it (supabase/tests/query_speed.test.sql checks every module key).
--  * Access is unchanged: the ids still come from accessible_client_ids (aal2), so no MFA still means no rows.

create or replace function private.module_client_ids(p_module text) returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select unnest(g.ids)
  from (select array_agg(x.id) as ids, min(x.id) as rep
        from private.accessible_client_ids() as x (id)
        left join public.clients c on c.id = x.id
        left join public.client_plans p on p.client_id = x.id
        group by c.agency_id, p.plan_key, p.addons, p.ai_tier, p.internal) g
  where private.client_has_module(g.rep, p_module);
$$;

revoke execute on function private.module_client_ids(text) from public, anon, authenticated, service_role;
grant execute on function private.module_client_ids(text) to authenticated; -- policies run as the caller
