-- Task 92-10a: workflow folders polish (rows C61 and C65).
--  * C61: public.workflow_folder_delete row-locks the folder and its subfolders before the client's folder lock. That is the order a move
--    takes them (its row, then the lock in private.workflow_folders_check), so a delete and a move no longer deadlock (40P01). It reads the
--    folder after the locks, so a move of it that commits meanwhile is seen and its contents go where it is now (Task 97 review m6), and
--    locks it fully then, so a workflow moved into it meanwhile goes up with the rest instead of to no folder (fix round 1, M1).
--    Re-created from its newest body (20261014205808_workflow_folders.sql), grants restated.
--  * C65: workflows.folder, the free-text label before folders (Task 97: read only, no longer written), goes, with
--    private.workflow_folders_from_labels, which read it once to make the folders. Nothing else reads it (task-92-10a-report.md).

alter table public.workflows drop column folder;
drop function private.workflow_folders_from_labels();

-- Owners and admins. The folder's subfolders and workflows (those in Deleted too, so a restore lands one level up) move up one level, to the
-- folder's parent or, for a top-level folder, to the top and to no folder; then the folder goes. No workflow is deleted. A subfolder whose
-- name is taken one level up stops it all (23505, unique): nothing has moved.
create or replace function public.workflow_folder_delete(p_folder_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_f public.workflow_folders;
  v_subfolders int;
  v_workflows int;
begin
  -- a folder never changes client, so its client is read before any lock
  select f.client_id into v_client from public.workflow_folders f where f.id = p_folder_id;
  perform private.require_client_admin(v_client); -- null (no such folder) is refused like a client out of reach
  -- the rows first, then the client's lock (C61). "No key": a workflow or a new folder put into one of them meanwhile only key-shares the
  -- row, and must not wait here while it holds the client's lock. In id order, so two deletes take shared rows in one order.
  -- ponytail: a folder moved into this one after these locks and then moved again by a third admin at the same moment can still meet a
  -- 40P01 (said as "try again"); lock its new subfolders in a loop if that is ever seen.
  perform 1 from public.workflow_folders f
  where f.client_id = v_client and (f.id = p_folder_id or f.parent_id = p_folder_id)
  order by f.id
  for no key update;
  perform pg_advisory_xact_lock(hashtextextended('workflow_folders', v_client));
  -- read after the locks: a move of the folder that went through meanwhile is seen. Locked fully now (M1): a workflow moving into it waits,
  -- then is refused (the folder is gone), instead of committing between the moves below and the delete and losing its place to the
  -- foreign key's "set null". Only after the client's lock: a new folder's trigger takes that lock before it key-shares this row.
  select * into v_f from public.workflow_folders f where f.id = p_folder_id for update;
  if not found then
    return; -- another delete took it meanwhile: nothing is left to move
  end if;
  update public.workflow_folders f set parent_id = v_f.parent_id where f.client_id = v_f.client_id and f.parent_id = p_folder_id;
  get diagnostics v_subfolders = row_count;
  update public.workflows w set folder_id = v_f.parent_id where w.client_id = v_f.client_id and w.folder_id = p_folder_id;
  get diagnostics v_workflows = row_count;
  delete from public.workflow_folders f where f.id = p_folder_id;
  perform private.audit(c.agency_id, c.id, 'workflow_folder.deleted', 'workflow_folder', p_folder_id::text, null,
                        jsonb_build_object('workflows', v_workflows, 'subfolders', v_subfolders), (select auth.uid()))
  from public.clients c where c.id = v_f.client_id;
end;
$$;
revoke execute on function public.workflow_folder_delete(bigint) from public, anon;
grant execute on function public.workflow_folder_delete(bigint) to authenticated;
