-- Automation engine Task 32 fix round 1 (review I1, M2, M6; ruling EN199). 20261014121639_approvals.sql stays as committed.
--  * I1: a decision names the wait it decides. enrollment_approve is dropped and re-created from its newest body
--    (20261014121639_approvals.sql) with one more parameter, p_since: the wait's `since` that approvals_waiting returned to the page
--    (the executor sets it on arrival and keeps it through a re-arm; visit_no moves on every re-arm, so it cannot serve). Another `since`
--    (a stale page deciding a later visit of the same step after a go_to loop) is AP001. The page now sends every draft it shows, so the
--    approved text is exactly what was on screen; `edited` counts only the drafts whose text changed. No overload is left; grants restated.
--  * M6: approvals_waiting is dropped and re-created from its newest body (same file) with p_client_id defaulting to null (every client the
--    caller reaches), so callers need no cast; grants restated.
--  * M2: engine_client_owner names the client's owner (the agency's earliest owner), for the timed-out approval's escalation task.

drop function public.enrollment_approve(bigint, text, boolean, jsonb);

create function public.enrollment_approve(p_enrollment_id bigint, p_node_id text, p_since timestamptz, p_approve boolean, p_edits jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  r public.enrollments;
  v_node jsonb;
  v_edits jsonb := coalesce(p_edits, '{}');
  v_key text;
  v_value jsonb;
  v_text text;
  v_approved jsonb := '{}';
  v_vars jsonb := '{}';
  v_edited int;
begin
  select e.client_id into v_client_id from public.enrollments e where e.id = p_enrollment_id;
  perform private.require_client_access(v_client_id); -- null (no such run) is refused like a client out of reach
  select * into r from public.enrollments e where e.id = p_enrollment_id and e.client_id = v_client_id for update;
  v_node := private.approval_node(r.version_id, p_node_id);
  if v_node is null or not private.approval_waiting(r, p_node_id) or (r.wait ->> 'since')::timestamptz is distinct from p_since then
    raise exception 'this message is no longer waiting for approval' using errcode = 'AP001';
  end if;
  if v_node -> 'approver' ? 'user_id' then
    if v_node #>> '{approver,user_id}' is distinct from (select auth.uid())::text then
      raise exception 'only the person this step names can decide it' using errcode = 'AP002';
    end if;
  else
    perform private.require_client_admin(v_client_id);
  end if;

  if jsonb_typeof(v_edits) <> 'object' then
    raise exception 'only the drafts this step reviews can be edited' using errcode = 'AP003';
  end if;
  for v_key, v_value in select x.key, x.value from jsonb_each(v_edits) x loop
    if not (v_node -> 'reviews') ? v_key then
      raise exception 'only the drafts this step reviews can be edited' using errcode = 'AP003';
    end if;
    if jsonb_typeof(v_value) <> 'string' or btrim(v_value #>> '{}') = '' or char_length(v_value #>> '{}') > 1600
       or (v_value #>> '{}') ~ '[\x01-\x09\x0b-\x1f\x7f]' then
      raise exception 'an edit must be 1 to 1,600 characters with no control characters' using errcode = 'AP004';
    end if;
  end loop;
  -- the drafts whose text the person changed (the page sends every draft it shows)
  select count(*) into v_edited from jsonb_each_text(v_edits) x where x.value is distinct from r.vars ->> ('draft_' || x.key);

  if p_approve then
    for v_key in select jsonb_array_elements_text(v_node -> 'reviews') loop
      v_text := coalesce(v_edits ->> v_key, r.vars ->> ('draft_' || v_key));
      if v_text is not null then
        v_vars := v_vars || jsonb_build_object('draft_' || v_key, v_text);
        v_approved := v_approved || jsonb_build_object(v_key, v_text);
      end if;
    end loop;
    v_vars := v_vars || jsonb_build_object('approved', coalesce(r.vars -> 'approved', '{}') || v_approved);
  end if;

  update public.enrollments e
  set vars = e.vars || v_vars,
      wait = e.wait || case when p_approve then '{"fired": "approval.decided"}'::jsonb else '{"stop": "REJECTED"}'::jsonb end,
      next_run_at = now(),
      locked_until = null -- an executor that holds the run cannot write over the decision
  where e.id = r.id;
  update public.tasks t set done_at = now()
  where t.client_id = v_client_id and t.engine_key like 'approval:' || r.id || ':%' and t.done_at is null;

  perform private.engine_history(r.id, case when p_approve then 'approved' else 'rejected' end, null, (select auth.uid()),
                                 jsonb_build_object('edited', v_edited));
  perform private.audit(c.agency_id, c.id, case when p_approve then 'runs.approved' else 'runs.rejected' end, 'enrollment', r.id::text, null,
                        jsonb_build_object('node_id', p_node_id, 'edited', v_edited), (select auth.uid()))
  from public.clients c where c.id = v_client_id;
end;
$$;

revoke execute on function public.enrollment_approve(bigint, text, timestamptz, boolean, jsonb) from public, anon;
grant execute on function public.enrollment_approve(bigint, text, timestamptz, boolean, jsonb) to authenticated;

drop function public.approvals_waiting(bigint);

-- The approvals waiting for the caller, in one client or (null, the default) in every client they reach.
create function public.approvals_waiting(p_client_id bigint default null)
returns table (enrollment_id bigint, client_id bigint, workflow_id bigint, node_id text, contact_id bigint, subject_type text, subject_id bigint,
               reviews jsonb, drafts jsonb, since timestamptz, timeout_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select e.id, e.client_id, e.workflow_id, e.node_id, e.contact_id, e.subject_type, e.subject_id,
         n.node -> 'reviews',
         coalesce((select jsonb_object_agg(k, e.vars -> ('draft_' || k))
                   from jsonb_array_elements_text(n.node -> 'reviews') k
                   where jsonb_typeof(e.vars -> ('draft_' || k)) = 'string'), '{}'),
         (e.wait ->> 'since')::timestamptz, (e.wait ->> 'timeout_at')::timestamptz
  from public.enrollments e
  cross join lateral (select private.approval_node(e.version_id, e.node_id) as node) n
  where e.client_id = any (array(select private.accessible_client_ids()))
    and (p_client_id is null or e.client_id = p_client_id)
    and e.wait ->> 'event' = 'approval.decided'
    and private.approval_waiting(e, e.node_id)
    and n.node is not null
    and private.approval_decider(e.client_id, n.node)
  order by e.id;
$$;

revoke execute on function public.approvals_waiting(bigint) from public, anon;
grant execute on function public.approvals_waiting(bigint) to authenticated;

-- The client's owner: the earliest owner of its agency (none for a client in Deleted). Service role only (the executor, through scopedDb).
create function public.engine_client_owner(p_client_id bigint) returns uuid
language sql stable security definer set search_path = ''
as $$
  select m.user_id
  from public.agency_members m
  join public.clients c on c.agency_id = m.agency_id
  where c.id = p_client_id and c.deleted_at is null and m.role = 'owner'
  order by m.created_at, m.id
  limit 1;
$$;

revoke execute on function public.engine_client_owner(bigint) from public, anon, authenticated;
grant execute on function public.engine_client_owner(bigint) to service_role;
