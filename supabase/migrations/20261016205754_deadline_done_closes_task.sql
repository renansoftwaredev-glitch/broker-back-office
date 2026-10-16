-- Automation engine Task 92-9, pre-review fix (ruling EN251). EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * public.state_deadline_done (newest: 20261016173943_deadline_audit_and_hq_setup.sql): "Mark as done" also closes the deadline's open
--    deadline:<state>:<kind>:* task in the same transaction, as a skip does (state_deadline_skip, C29). Every other line is unchanged;
--    grants restated.

-- Marks one of a funding client's open state deadlines done: records the registration (or the filing) of that state and kind as active,
-- with the next renewal date for a yearly duty (a year after the date it was due), who marked it and when, closes the deadline's open task,
-- and writes one audit row. Owners and admins of the client's agency, after MFA. Returns false when the deadline is not open (marked a
-- moment ago, or skipped).
create or replace function public.state_deadline_done(p_client_id bigint, p_state text, p_kind text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_due date;
  v_renews date;
begin
  perform private.require_client_admin(p_client_id);
  select o.agency_id, o.due_on, case when d.every_year is not null then (o.due_on + interval '1 year')::date end
  into v_agency, v_due, v_renews
  from private.state_deadlines_open(array[p_client_id], null) o
  join private.state_deadlines d on d.state = o.state and d.kind = o.kind
  where o.state = p_state and o.kind = p_kind;
  if not found then
    return false;
  end if;
  insert into public.registrations as r (client_id, state, kind, status, renews_on, done_by, done_at)
  values (p_client_id, p_state, p_kind, 'active', v_renews, (select auth.uid()), now())
  on conflict (client_id, state, kind) do update
    set status = 'active', renews_on = coalesce(excluded.renews_on, r.renews_on), done_by = excluded.done_by, done_at = excluded.done_at;
  update public.tasks t set done_at = now()
  where t.client_id = p_client_id and starts_with(t.engine_key, 'deadline:' || p_state || ':' || p_kind || ':') and t.done_at is null;
  perform private.audit(v_agency, p_client_id, 'deadline.marked_done', 'state_deadline', p_state || ':' || p_kind, null,
                        jsonb_build_object('due_on', v_due, 'renews_on', v_renews), (select auth.uid()));
  return true;
end;
$$;
revoke execute on function public.state_deadline_done(bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.state_deadline_done(bigint, text, text) to authenticated;
