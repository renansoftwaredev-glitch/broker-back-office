-- Task 86 fix round 1 (review I1, ruling EN166): "Task edited" is written only for a direct edit of a task (a member, the API, the
-- engine's own statement), never for a change another trigger makes. The document reminder's recount (private.document_link_reminder_sync,
-- fired by a request's insert, delete or status) retitles its task on every upload and review; nobody edited it, so no line.
-- As in 20261014001528_owners_and_task_edit.sql, plus the early return when pg_trigger_depth() > 1 (this trigger runs inside another).
create or replace function private.task_timeline() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_changes text[] := array_remove(array[
    case when new.title is distinct from old.title then 'title' end,
    case when new.due_at is distinct from old.due_at then case when new.due_at is null then 'due date removed' else 'due date changed' end end,
    case when new.assignee_user_id is distinct from old.assignee_user_id then
      case when new.assignee_user_id is null then 'nobody assigned' else 'assigned to ' || private.member_words(new.assignee_user_id) end end
  ], null);
begin
  if pg_trigger_depth() > 1 or (new.contact_id is null and new.opportunity_id is null) then
    return null;
  end if;
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (new.client_id, new.contact_id, new.opportunity_id, 'system',
          jsonb_build_object('text', 'Task edited: ' || new.title || ' (' || array_to_string(v_changes, ', ') || ')'), auth.uid());
  return null;
end;
$$;
revoke execute on function private.task_timeline() from public, anon, authenticated, service_role;
