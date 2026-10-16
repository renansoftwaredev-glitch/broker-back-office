-- Task 99 (speed): the (app) layout's six reads in one round trip. The sidebar's clients (with tag_options, so a client page can take its
-- client from the same answer, and the agency's demo flag), the pack names (newest version first), the caller's roles, each listed client's
-- plan (client_entitlements), the approvals waiting for the caller (approvals_waiting) and the caller's open tasks.
-- Security invoker: each part reads under the caller's own row-level security, exactly as the separate reads did; the two functions it
-- calls check access themselves. It combines reads only: nothing is written, and no rule changes.
create function public.app_shell() returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with listed as (
    select c.id, c.agency_id, c.name, c.timezone, c.pack_key, c.pack_version, c.status, c.tag_options,
           (select jsonb_build_object('is_demo', a.is_demo) from public.agencies a where a.id = c.agency_id) as agencies
    from public.clients c
  )
  select jsonb_build_object(
    'clients', coalesce((select jsonb_agg(to_jsonb(l) order by l.name) from listed l), '[]'::jsonb),
    'packs', coalesce((select jsonb_agg(jsonb_build_object('key', p.key, 'name', p.name) order by p.version desc) from public.packs p), '[]'::jsonb),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('agency_id', m.agency_id, 'role', m.role))
                       from public.agency_members m where m.user_id = (select auth.uid())), '[]'::jsonb),
    'entitlements', coalesce((select jsonb_agg(to_jsonb(e)) from public.client_entitlements(array(select l.id from listed l)) e), '[]'::jsonb),
    'approvals', coalesce((select jsonb_agg(w.client_id) from public.approvals_waiting() w), '[]'::jsonb),
    'open_tasks', (select count(*) from public.tasks t where t.assignee_user_id = (select auth.uid()) and t.done_at is null)
  );
$$;

revoke execute on function public.app_shell() from public, anon;
grant execute on function public.app_shell() to authenticated;
