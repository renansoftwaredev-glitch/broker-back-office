-- Task 97 (ruling EN206): workflow folders as records, with subfolders up to 3 levels, in place of the free-text label workflows.folder.
--  * public.workflow_folders follows the client conventions (client_id cascades with the client, unique (client_id, id), created_at,
--    updated_at with set_updated_at, composite foreign keys, an index on every foreign key). A name is 1 to 60 characters with no space at
--    either end, unique among its siblings whatever the case. `position` orders siblings before their names.
--  * Members of the client read its folders; owners and admins create, rename and move them (policies), and delete them only through
--    public.workflow_folder_delete, which moves the folder's workflows and subfolders up one level first: no workflow is ever deleted with a
--    folder, and no member has a delete grant on the table.
--  * private.workflow_folders_check (before insert, or a move to another parent): a folder never goes inside itself or one of its own
--    subfolders (WF011), and the levels above it, it and the levels below it are 3 at most (WF010). One client's folder changes take turns
--    (a transaction lock per client), so two moves at once cannot make a loop or a fourth level together.
--  * workflows.folder_id: whoever may edit a workflow moves it (the workflows_update policy, as for the old label); moving writes this column
--    only, so no version is made and updated_at stays (its trigger looks at the draft and the name only). A folder that goes leaves its
--    workflows with no folder (set null), never deletes them.
--  * Every existing label becomes a folder (one per client and label, whatever the case) and its workflows point at it. workflows.folder
--    stays readable but is no longer written: members lose its insert and update grant (the column is dropped in a later task).

-- ---------------------------------------------------------------- the folders

create table public.workflow_folders (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  parent_id bigint,
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  position integer not null default 0,
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  foreign key (client_id, parent_id) references public.workflow_folders (client_id, id)
);
comment on table public.workflow_folders is 'Folders of a client''s workflows (Task 97); 3 levels at most. Deleted only through workflow_folder_delete.';

-- siblings never share a name, whatever the case; the top level counts as one parent (nulls not distinct). It also covers the parent key.
create unique index workflow_folders_name_key on public.workflow_folders (client_id, parent_id, lower(name)) nulls not distinct;
create index workflow_folders_created_by_idx on public.workflow_folders (created_by);

create trigger set_updated_at before update on public.workflow_folders for each row execute function private.set_updated_at();

create function private.workflow_folders_check() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_above int;
  v_loop boolean;
  v_below int := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('workflow_folders', new.client_id));
  -- the folders above it: its new parent, that one's parent, and so on (reaching the folder itself is a loop)
  with recursive up (id, parent_id, n) as (
    select f.id, f.parent_id, 1 from public.workflow_folders f where f.client_id = new.client_id and f.id = new.parent_id
    union all
    select f.id, f.parent_id, up.n + 1 from public.workflow_folders f join up on f.id = up.parent_id
    where f.client_id = new.client_id and up.n < 10
  )
  select count(*), coalesce(bool_or(up.id = new.id), false) into v_above, v_loop from up;
  if v_loop then
    raise exception 'a folder cannot go inside itself or one of its own subfolders' using errcode = 'WF011';
  end if;
  -- the levels below it (a new folder has none)
  if tg_op = 'UPDATE' then
    with recursive down (id, n) as (
      select f.id, 1 from public.workflow_folders f where f.client_id = new.client_id and f.parent_id = new.id
      union all
      select f.id, down.n + 1 from public.workflow_folders f join down on f.parent_id = down.id
      where f.client_id = new.client_id and down.n < 10
    )
    select coalesce(max(down.n), 0) into v_below from down;
  end if;
  if v_above + 1 + v_below > 3 then
    raise exception 'folders go 3 levels deep at most' using errcode = 'WF010';
  end if;
  return new;
end;
$$;
revoke execute on function private.workflow_folders_check() from public, anon, authenticated, service_role;

create trigger workflow_folders_check before insert or update of parent_id on public.workflow_folders
  for each row execute function private.workflow_folders_check();

alter table public.workflow_folders enable row level security;
revoke all on public.workflow_folders from anon, authenticated, service_role;
grant select, insert (client_id, parent_id, name, position), update (parent_id, name, position) on public.workflow_folders to authenticated;
grant select, insert, update, delete on public.workflow_folders to service_role;

create policy workflow_folders_select on public.workflow_folders for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy workflow_folders_insert on public.workflow_folders for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy workflow_folders_update on public.workflow_folders for update to authenticated
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select private.admin_client_ids())));

-- ---------------------------------------------------------------- a workflow's folder

alter table public.workflows add column folder_id bigint;
alter table public.workflows add constraint workflows_folder_fkey
  foreign key (client_id, folder_id) references public.workflow_folders (client_id, id) on delete set null (folder_id);
create index workflows_folder_idx on public.workflows (client_id, folder_id);
comment on column public.workflows.folder is 'The folder label before Task 97: read only, kept until a later task drops it. folder_id is the folder now.';

-- As in 20261011050731_engine_tables.sql, restated: members write a draft's name, steps and folder; the old label is no longer written.
revoke insert, update on public.workflows from authenticated;
grant insert (client_id, key, name, draft, folder_id), update (name, draft, folder_id) on public.workflows to authenticated;

-- ---------------------------------------------------------------- the labels become folders

-- Each client's labels, one folder per label whatever the case (spelled as on the oldest workflow that has it), at the top level; each labelled
-- workflow with no folder yet points at its label's folder. Run once below; a second run adds nothing (pgTAP calls it on fixtures).
create function private.workflow_folders_from_labels() returns void
language sql security definer set search_path = ''
as $$
  insert into public.workflow_folders (client_id, name, created_by)
  select w.client_id, (array_agg(btrim(w.folder) order by w.id))[1], null
  from public.workflows w
  where w.folder is not null and btrim(w.folder) <> ''
  group by w.client_id, lower(btrim(w.folder))
  on conflict (client_id, parent_id, lower(name)) do nothing;
  update public.workflows w
  set folder_id = f.id
  from public.workflow_folders f
  where w.folder_id is null and f.client_id = w.client_id and f.parent_id is null and lower(f.name) = lower(btrim(w.folder));
$$;
revoke execute on function private.workflow_folders_from_labels() from public, anon, authenticated, service_role;
select private.workflow_folders_from_labels();

-- ---------------------------------------------------------------- delete a folder

-- Owners and admins. The folder's subfolders and workflows (those in Deleted too, so a restore lands one level up) move up one level, to the
-- folder's parent or, for a top-level folder, to the top and to no folder; then the folder goes. No workflow is deleted. A subfolder whose
-- name is taken one level up stops it all (23505, unique): nothing has moved.
create function public.workflow_folder_delete(p_folder_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_f public.workflow_folders;
  v_subfolders int;
  v_workflows int;
begin
  select * into v_f from public.workflow_folders f where f.id = p_folder_id;
  perform private.require_client_admin(v_f.client_id); -- null (no such folder) is refused like a client out of reach
  perform pg_advisory_xact_lock(hashtextextended('workflow_folders', v_f.client_id));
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
