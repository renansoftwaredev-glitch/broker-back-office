-- Automation engine Task 32: the approval step (spec section 8: "AI drafts, a human approves").
-- The executor (src/lib/automation/step.ts) parks a run at an approval with wait = {node, event: "approval.decided", timeout_at, since} and a
-- task for the approver. A person decides with enrollment_approve:
--  * who: an owner or admin of the client for {"role": "owner_or_admin"} (staff get CR007), or the one person the step names, while they
--    still reach the client; aal2; a client in Deleted is out of reach (client_ids_of), so its approvals are hidden and cannot be decided.
--  * edits: only the drafts the step reviews, each 1 to 1,600 characters with no control characters but line breaks (AP003, AP004).
--  * one decision per wait (AP001): approved, the drafts it reviews go into vars (draft_<name>) and vars.approved.<name> keeps the exact
--    text approved, which the executor compares at send time (EN23); rejected, the run ends at its next claim (REJECTED). Either way the
--    run is due now, an executor's lease is taken away (as a person's Retry does), the approver's task is done, a history line names the
--    person, and the decision is audited (runs.approved, runs.rejected). Texts never go into history or the audit log.
-- approvals_waiting lists the approvals the caller can decide (the Approvals page and the sidebar's count).
-- No function is re-created here; send_gate and call_record are untouched.

-- The approval step `p_node_id` of a version, or null.
create function private.approval_node(p_version_id bigint, p_node_id text) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_path_query_first(v.definition, '$.** ? (@.type == "approval" && @.id == $id)', jsonb_build_object('id', p_node_id))
  from public.workflow_versions v
  where v.id = p_version_id;
$$;

-- A run waiting at its approval `p_node_id`, in time and not decided yet.
create function private.approval_waiting(p_run public.enrollments, p_node_id text) returns boolean
language sql stable set search_path = ''
as $$
  select p_run.status = 'active' and not p_run.test
         and p_run.node_id = p_node_id
         and p_run.wait ->> 'node' = p_node_id
         and p_run.wait ->> 'event' = 'approval.decided'
         and not (p_run.wait ? 'fired') and not (p_run.wait ? 'stop')
         and coalesce((p_run.wait ->> 'timeout_at')::timestamptz > now(), false);
$$;

-- Whether the caller decides this approval: the named person, or an owner or admin of the client; aal2 and a client not in Deleted either way.
create function private.approval_decider(p_client_id bigint, p_node jsonb) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.has_client_access(p_client_id)
         and case when p_node -> 'approver' ? 'user_id' then p_node #>> '{approver,user_id}' = (select auth.uid())::text
                  else private.is_client_admin(p_client_id) end;
$$;

revoke execute on function private.approval_node(bigint, text) from public, anon, authenticated, service_role;
revoke execute on function private.approval_waiting(public.enrollments, text) from public, anon, authenticated, service_role;
revoke execute on function private.approval_decider(bigint, jsonb) from public, anon, authenticated, service_role;

-- The approvals waiting for the caller, in one client or (null) in every client they reach.
create function public.approvals_waiting(p_client_id bigint)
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

-- The runs that wait for a decision, for approvals_waiting and the sidebar's count.
create index enrollments_approval_idx on public.enrollments (client_id) where wait ->> 'event' = 'approval.decided' and status = 'active';

create function public.enrollment_approve(p_enrollment_id bigint, p_node_id text, p_approve boolean, p_edits jsonb) returns void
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
begin
  select e.client_id into v_client_id from public.enrollments e where e.id = p_enrollment_id;
  perform private.require_client_access(v_client_id); -- null (no such run) is refused like a client out of reach
  select * into r from public.enrollments e where e.id = p_enrollment_id and e.client_id = v_client_id for update;
  v_node := private.approval_node(r.version_id, p_node_id);
  if v_node is null or not private.approval_waiting(r, p_node_id) then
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
                                 jsonb_build_object('edited', (select count(*) from jsonb_object_keys(v_edits))));
  perform private.audit(c.agency_id, c.id, case when p_approve then 'runs.approved' else 'runs.rejected' end, 'enrollment', r.id::text, null,
                        jsonb_build_object('node_id', p_node_id, 'edited', (select count(*) from jsonb_object_keys(v_edits))), (select auth.uid()))
  from public.clients c where c.id = v_client_id;
end;
$$;

revoke execute on function public.enrollment_approve(bigint, text, boolean, jsonb) from public, anon;
grant execute on function public.enrollment_approve(bigint, text, boolean, jsonb) to authenticated;
